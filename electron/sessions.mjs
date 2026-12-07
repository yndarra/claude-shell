// Работа с сохранёнными сессиями Claude Code: список, история, переименование,
// архив, слежение за папкой ~/.claude/projects и проверка «кто ещё держит сессию».
// Сессии общие для десктопа, терминала (Warp) и этого приложения — это одни и те же .jsonl.
import fs from 'node:fs';
import readline from 'node:readline';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { shell } from 'electron';
import {
  forkSession as sdkForkSession,
  listSessions as sdkListSessions,
  getSessionMessages,
  getSubagentMessages,
  renameSession as sdkRenameSession,
  archiveSession,
  unarchiveSession,
} from '@anthropic-ai/claude-agent-sdk';
import { APP_DIR, HOME } from './env.mjs';

export const PROJECTS_DIR = path.join(HOME, '.claude', 'projects');

// Ограничения на размер того, что уходит в окно: в .jsonl бывают PDF и
// скриншоты в base64 по десятку мегабайт, окну они не нужны целиком.
const MAX_IMAGE_BASE64 = 3_000_000; // ~2.2 МБ картинка
const MAX_TEXT = 200_000; // символов в одном результате инструмента

/**
 * Список сессий для боковой панели (свежие сверху).
 * includeProgrammatic: false — как терминальный /resume: без служебных headless-сессий.
 */
export async function listAllSessions() {
  const list = await sdkListSessions({ includeProgrammatic: false });
  return list.map((s) => ({
    id: s.sessionId,
    title: (s.customTitle || s.summary || s.firstPrompt || 'Без названия').trim(),
    firstPrompt: s.firstPrompt ?? '',
    cwd: s.cwd ?? '',
    lastModified: s.lastModified,
    createdAt: s.createdAt ?? s.lastModified,
    fileSize: s.fileSize ?? 0,
    archived: !!s.archived,
    gitBranch: s.gitBranch ?? '',
  }));
}

/**
 * История сессии: сообщения user/assistant по цепочке parentUuid (как её видит CLI
 * при resume). Тяжёлые вложения заменяем пометками.
 */
export async function loadSessionMessages(sessionId) {
  const messages = await getSessionMessages(sessionId);
  return messages.map((m) => ({
    type: m.type,
    uuid: m.uuid,
    parent_tool_use_id: m.parent_tool_use_id,
    message: slimMessage(m.message),
  }));
}

/**
 * История сессии «подряд», как её показывает десктоп: все реплики и ответы в порядке
 * записи в .jsonl, а не только цепочка от последнего сообщения (так делает SDK и
 * `claude --resume`, и тогда сообщение, записанное веткой от более раннего места,
 * прячет всё, что было между). Где сообщение ответвилось от более раннего места —
 * ставим пометку. Ветки, которые пользователь сам отмотал в приложении (hidden —
 * uuid сообщений, с которых отмотали), не показываем вместе со всем, что от них шло.
 * Файлы бывают по гигабайту, поэтому читаем построчно потоком.
 * @param {string} sessionId
 * @param {string[]} [hidden]
 */
export async function loadSessionLinear(sessionId, hidden = []) {
  const file = sessionFiles().get(sessionId);
  if (!file) throw new Error('Файл сессии не найден');
  const hiddenSet = new Set(hidden);
  const out = [];
  const seen = new Set();
  let last = null; // uuid последней записи (любого типа) — от него обычно идёт следующая
  let lastMsg = null; // uuid последнего показанного сообщения
  // Прерванная в самом начале реплика: если ответ остановили до того, как Claude начал отвечать,
  // Claude Code выбрасывает реплику из переписки — в файле от неё остаётся только запись очереди
  // («queue-operation» enqueue с текстом) и следом «[Request interrupted by user]». Такие реплики
  // показываем в ленте с пометкой «не дошло до Claude» — иначе текст пропадал бесследно.
  /** @type {string[]} тексты, поставленные в очередь, но ещё не встреченные репликой */
  let enqueued = [];
  let dropped = 0;
  const textOfContent = (c) => (typeof c === 'string' ? c : Array.isArray(c) ? c.filter((b) => b?.type === 'text').map((b) => b.text).join('\n') : '');
  const rl = readline.createInterface({ input: fs.createReadStream(file, { encoding: 'utf8' }), crlfDelay: Infinity });
  for await (const line of rl) {
    if (!line || line.charCodeAt(0) !== 123) continue;
    // Быстрый отсев служебных записей без разбора всей строки
    const head = line.slice(0, 400);
    if (head.startsWith('{"type":"queue-operation"')) {
      try {
        const q = JSON.parse(line);
        if (q.operation === 'enqueue' && typeof q.content === 'string' && q.content.trim()) enqueued.push(q.content);
        else if (q.operation === 'remove' || q.operation === 'popAll') enqueued = [];
      } catch {}
      continue;
    }
    if (/"type":"(progress|file-history-snapshot|last-prompt|mode|permission-mode|queue-operation|summary|custom-title|tag|agent-name|continued-in)"/.test(head) && !/"type":"(user|assistant)"/.test(head)) {
      const u = /"uuid":"([0-9a-f-]{36})"/.exec(head)?.[1];
      if (u) {
        const p = /"parentUuid":"([0-9a-f-]{36})"/.exec(head)?.[1];
        if (p && hiddenSet.has(p)) hiddenSet.add(u);
        seen.add(u);
        last = u;
      }
      continue;
    }
    let o;
    try {
      o = JSON.parse(line);
    } catch {
      continue;
    }
    if (!o.uuid) continue;
    // Отмотанная ветка: само сообщение и всё, что от него шло
    if (hiddenSet.has(o.uuid) || (o.parentUuid && hiddenSet.has(o.parentUuid))) {
      hiddenSet.add(o.uuid);
      continue;
    }
    const prevLast = last;
    seen.add(o.uuid);
    last = o.uuid;
    if (o.isSidechain) continue;
    if (o.type === 'system' && o.subtype === 'compact_boundary') {
      out.push({ type: 'system', subtype: 'compact_boundary', uuid: o.uuid });
      continue;
    }
    // Сообщение, отправленное посреди хода, Claude Code вкладывает в ход вложением queued_command —
    // оно дошло, из очереди «не дошедших» его убираем
    if (o.type === 'attachment' && o.attachment?.type === 'queued_command' && enqueued.length) {
      const p = String(o.attachment.prompt ?? '').replace(/\s+/g, ' ').trim();
      enqueued = enqueued.filter((c) => c.replace(/\s+/g, ' ').trim() !== p);
    }
    if (o.type !== 'user' && o.type !== 'assistant') continue;
    if (o.isMeta) continue;
    // Реплика пользователя ответвилась от более раннего места (не от предыдущей записи)
    const isPrompt = o.type === 'user' && !(Array.isArray(o.message?.content) && o.message.content.every((b) => b?.type === 'tool_result'));
    if (isPrompt && o.parentUuid && prevLast && o.parentUuid !== prevLast && o.parentUuid !== lastMsg && seen.has(o.parentUuid) && out.length) {
      out.push({ type: 'system', subtype: 'branch', uuid: 'branch-' + o.uuid });
    }
    const ts = o.timestamp ? Date.parse(o.timestamp) : undefined;
    if (isPrompt && enqueued.length) {
      const text = textOfContent(o.message?.content).trim();
      if (/^\[Request interrupted by user/.test(text)) {
        // Всё, что стояло в очереди и не стало репликой, — выброшено прерыванием
        for (const c of enqueued) out.push({ type: 'user', uuid: `dropped-${++dropped}`, parentUuid: null, parent_tool_use_id: null, ts, dropped: true, message: { role: 'user', content: c } });
        enqueued = [];
      } else {
        // Обычная реплика: убираем из очереди её текст (и всё до него — оно уже разобрано)
        const norm = (s) => s.replace(/\s+/g, ' ').trim();
        const k = enqueued.findIndex((c) => norm(text).includes(norm(c)) || norm(c).includes(norm(text)));
        enqueued = k >= 0 ? enqueued.slice(k + 1) : enqueued;
      }
    }
    lastMsg = o.uuid;
    out.push({
      type: o.type,
      uuid: o.uuid,
      parentUuid: o.parentUuid ?? null,
      parent_tool_use_id: null,
      ts,
      ...(o.isCompactSummary ? { isCompactSummary: true } : {}),
      ...(o.type === 'assistant' && o.error ? { error: o.error } : {}),
      message: slimMessage(o.message),
    });
  }
  return out;
}

/** Убирает из сообщения то, что окну не нужно: подписи размышлений, гигантские вложения. */
export function slimMessage(message) {
  if (!message || typeof message !== 'object') return message;
  const content = message.content;
  if (!Array.isArray(content)) return message;
  return { ...message, content: content.map(slimBlock) };
}

function slimBlock(block) {
  if (!block || typeof block !== 'object') return block;
  switch (block.type) {
    case 'thinking': {
      // Подпись (signature) — служебный шифр на килобайты, для показа не нужна
      const { signature, ...rest } = block;
      return rest;
    }
    case 'redacted_thinking':
      return { type: 'thinking', thinking: '' };
    case 'image': {
      const data = block.source?.data;
      if (typeof data === 'string' && data.length > MAX_IMAGE_BASE64) {
        return { type: 'text', text: '[Картинка не показана: слишком большая]' };
      }
      return block;
    }
    case 'document':
      return { type: 'text', text: `[Вложенный документ${block.title ? ': ' + block.title : ''}]` };
    case 'text':
      return typeof block.text === 'string' && block.text.length > MAX_TEXT
        ? { ...block, text: block.text.slice(0, MAX_TEXT) + '\n…[обрезано]' }
        : block;
    case 'tool_result': {
      if (typeof block.content === 'string') {
        return block.content.length > MAX_TEXT ? { ...block, content: block.content.slice(0, MAX_TEXT) + '\n…[обрезано]' } : block;
      }
      if (Array.isArray(block.content)) return { ...block, content: block.content.map(slimBlock) };
      return block;
    }
    default:
      return block;
  }
}

/**
 * Сабагенты сессии: { [id вызова Agent]: agentId }.
 * Связь лежит в ~/.claude/projects/<папка>/<сессия>/subagents/agent-*.meta.json (поле toolUseId).
 */
export function listSubagentLinks(sessionId) {
  const out = {};
  let dirs = [];
  try {
    dirs = fs.readdirSync(PROJECTS_DIR);
  } catch {
    return out;
  }
  for (const d of dirs) {
    const sub = path.join(PROJECTS_DIR, d, sessionId, 'subagents');
    let files = [];
    try {
      files = fs.readdirSync(sub);
    } catch {
      continue;
    }
    for (const f of files) {
      if (!f.endsWith('.meta.json')) continue;
      try {
        const meta = JSON.parse(fs.readFileSync(path.join(sub, f), 'utf8'));
        const agentId = f.replace(/^agent-/, '').replace(/\.meta\.json$/, '');
        if (meta.toolUseId) out[meta.toolUseId] = agentId;
      } catch {}
    }
  }
  return out;
}

/** Переписка сабагента (для раскрытого блока Agent в истории). */
export async function loadSubagentMessages(sessionId, agentId) {
  const messages = await getSubagentMessages(sessionId, agentId);
  return messages.map((m) => ({ type: m.type, uuid: m.uuid, parent_tool_use_id: null, message: slimMessage(m.message) }));
}

// ───────────── Файлы сессий, форки, удаление ─────────────

/** Где лежат .jsonl сессий: { id → путь }. Читаем только имена файлов. */
export function sessionFiles() {
  /** @type {Map<string, string>} */
  const out = new Map();
  let dirs = [];
  try {
    dirs = fs.readdirSync(PROJECTS_DIR);
  } catch {
    return out;
  }
  for (const d of dirs) {
    let files = [];
    try {
      files = fs.readdirSync(path.join(PROJECTS_DIR, d));
    } catch {
      continue;
    }
    for (const f of files) if (f.endsWith('.jsonl')) out.set(f.slice(0, -6), path.join(PROJECTS_DIR, d, f));
  }
  return out;
}

/** Кэш «чем кончилась переписка» по файлу: перечитываем, только если файл изменился. */
const lastTurnCache = new Map();
/** Сколько байт с конца файла смотрим: последняя реплика почти всегда в последних 256 КБ */
const TAIL_BYTES = 256 * 1024;

/**
 * Чем кончилась переписка: время последней настоящей реплики (user/assistant — служебные записи
 * вроде last-prompt, cost-state, mode, которые CLI дописывает позже, не в счёт) и, если ход
 * оборвался ошибкой API, — её вид: «You've hit your … limit» → limit, иначе error.
 * Так значок «лимит кончился» видно у сессии, где бы это ни случилось: в десктопе, в Warp, здесь.
 * @param {string} file путь к .jsonl
 * @returns {{ lastAt: number, errKind: 'limit' | 'error' | null, errAt: number }}
 */
export function lastTurnState(file) {
  let st;
  try {
    st = fs.statSync(file);
  } catch {
    return { lastAt: 0, errKind: null, errAt: 0 };
  }
  const hit = lastTurnCache.get(file);
  if (hit && hit.size === st.size && hit.mtime === st.mtimeMs) return hit.res;
  /** @type {{ lastAt: number, errKind: 'limit' | 'error' | null, errAt: number }} */
  let res = { lastAt: 0, errKind: null, errAt: 0 };
  let fd = null;
  try {
    fd = fs.openSync(file, 'r');
    const len = Math.min(TAIL_BYTES, st.size);
    const buf = Buffer.alloc(len);
    fs.readSync(fd, buf, 0, len, st.size - len);
    const lines = buf.toString('utf8').split('\n');
    // С конца — до первой настоящей реплики (первая строка может быть обрезана — её пропустит JSON.parse)
    for (let i = lines.length - 1; i >= 0; i--) {
      const ln = lines[i];
      if (!ln.startsWith('{') || !/"type":"(?:user|assistant)"/.test(ln)) continue;
      let r;
      try {
        r = JSON.parse(ln);
      } catch {
        continue;
      }
      if (r.type !== 'user' && r.type !== 'assistant') continue;
      const at = Date.parse(r.timestamp ?? '') || 0;
      res = { lastAt: at, errKind: null, errAt: 0 };
      if (r.type === 'assistant' && r.isApiErrorMessage) {
        const c = r.message?.content;
        const text = Array.isArray(c) ? c.map((b) => b?.text ?? '').join(' ') : String(c ?? '');
        res = { lastAt: at, errKind: /limit/i.test(text) ? 'limit' : 'error', errAt: at };
      }
      break;
    }
  } catch {
    // файл пишется прямо сейчас или недоступен — в следующий раз
  } finally {
    if (fd !== null) fs.closeSync(fd);
  }
  lastTurnCache.set(file, { size: st.size, mtime: st.mtimeMs, res });
  return res;
}

/** Кэш «uuid первого сообщения» по файлу: он не меняется после создания сессии. */
const firstUuidCache = new Map();

/** uuid первого сообщения переписки (читаем только начало файла). */
function firstMessageUuid(file) {
  if (firstUuidCache.has(file)) return firstUuidCache.get(file);
  let uuid = null;
  try {
    const fd = fs.openSync(file, 'r');
    const buf = Buffer.alloc(256 * 1024);
    const n = fs.readSync(fd, buf, 0, buf.length, 0);
    fs.closeSync(fd);
    for (const line of buf.subarray(0, n).toString('utf8').split('\n')) {
      if (!line.includes('"uuid"')) continue;
      try {
        const o = JSON.parse(line);
        if ((o.type === 'user' || o.type === 'assistant') && o.uuid) {
          uuid = o.uuid;
          break;
        }
      } catch {}
    }
  } catch {}
  // Пустой ещё файл не кэшируем — первое сообщение может появиться позже
  if (uuid) firstUuidCache.set(file, uuid);
  return uuid;
}

// Точные родители веток (ветка от ветки): { id ветки → id родителя }. Однажды найденный
// родитель не меняется (файлы только дописываются), поэтому храним на диске.
const FORKS_FILE = path.join(APP_DIR, 'forks.json');
/** @type {Record<string, string>} */
let preciseParents = {};
try {
  preciseParents = JSON.parse(fs.readFileSync(FORKS_FILE, 'utf8'));
} catch {}
let resolving = false;

/**
 * Форки: { id форка → id исходной сессии }.
 * Форк (и продолжение resume в новом файле) копирует переписку вместе с uuid
 * сообщений, поэтому у всех веток одной сессии общий uuid первого сообщения.
 * Если веток больше одной, точного родителя ищем в фоне (onUpdate — когда нашли),
 * а пока вешаем ветку под самую раннюю сессию.
 * @param {{ id: string, createdAt: number }[]} list
 * @param {() => void} [onUpdate]
 */
export function detectForks(list, onUpdate) {
  const files = sessionFiles();
  /** @type {Map<string, { id: string, createdAt: number }[]>} */
  const byFirst = new Map();
  for (const s of list) {
    const f = files.get(s.id);
    if (!f) continue;
    const u = firstMessageUuid(f);
    if (!u) continue;
    if (!byFirst.has(u)) byFirst.set(u, []);
    byFirst.get(u).push(s);
  }
  /** @type {Record<string, string>} */
  const parent = {};
  /** @type {{ group: { id: string }[], i: number }[]} */
  const pending = [];
  for (const group of byFirst.values()) {
    if (group.length < 2) continue;
    group.sort((a, b) => a.createdAt - b.createdAt);
    const ids = new Set(group.map((s) => s.id));
    for (let i = 1; i < group.length; i++) {
      const known = preciseParents[group[i].id];
      if (group.length === 2) parent[group[i].id] = group[0].id;
      else if (known && ids.has(known)) parent[group[i].id] = known;
      else {
        parent[group[i].id] = group[0].id;
        pending.push({ group, i });
      }
    }
  }
  if (pending.length && !resolving) {
    resolving = true;
    resolveParents(pending, files)
      .then((changed) => {
        if (!changed) return;
        fs.mkdirSync(APP_DIR, { recursive: true });
        fs.writeFileSync(FORKS_FILE, JSON.stringify(preciseParents), 'utf8');
        onUpdate?.();
      })
      .catch(() => {})
      .finally(() => (resolving = false));
  }
  return parent;
}

/**
 * Настоящий родитель ветки — та более ранняя сессия, с которой у неё самое
 * длинное общее начало переписки. Файлы читаем потоково и только до расхождения.
 */
async function resolveParents(pending, files) {
  let changed = false;
  for (const { group, i } of pending) {
    let best = group[0].id;
    let bestLen = -1;
    for (let j = 0; j < i; j++) {
      const len = await commonPrefixLen(files.get(group[i].id), files.get(group[j].id));
      if (len >= bestLen) {
        bestLen = len;
        best = group[j].id;
      }
    }
    preciseParents[group[i].id] = best;
    changed = true;
  }
  return changed;
}

/** Сколько первых сообщений у двух переписок совпадает (читаем оба файла параллельно). */
async function commonPrefixLen(fileA, fileB) {
  if (!fileA || !fileB) return 0;
  const a = uuidIter(fileA);
  const b = uuidIter(fileB);
  let n = 0;
  try {
    for (;;) {
      const [x, y] = await Promise.all([a.next(), b.next()]);
      if (x.done || y.done || x.value !== y.value) break;
      n++;
    }
  } finally {
    await a.return?.(undefined);
    await b.return?.(undefined);
  }
  return n;
}

/**
 * uuid сообщений user/assistant по порядку, потоково (файлы бывают по гигабайту,
 * отдельные строки — по сотне мегабайт из-за картинок). Строки целиком не собираем:
 * ищем в куске три метки — перенос строки, «"type":"user|assistant","message"»
 * и «"uuid":"…","timestamp"» — и помним, в строке сообщения ли мы сейчас.
 */
async function* uuidIter(file) {
  const fh = await fs.promises.open(file, 'r');
  const CHUNK = 4 << 20;
  const CARRY = 160; // хвост прошлого куска — для меток на стыке кусков
  const buf = Buffer.alloc(CHUNK);
  const re = /\n|"type":"(?:user|assistant)","message"|"uuid":"([0-9a-f-]{36})","timestamp"/g;
  let pos = 0;
  let carry = '';
  let inMsg = false;
  let got = false;
  try {
    for (;;) {
      const { bytesRead } = await fh.read(buf, 0, CHUNK, pos);
      if (!bytesRead) return;
      pos += bytesRead;
      const s = carry + buf.toString('latin1', 0, bytesRead);
      re.lastIndex = 0;
      /** @type {RegExpExecArray | null} */
      let m;
      const found = [];
      while ((m = re.exec(s))) {
        // Метку, целиком лежащую в хвосте прошлого куска, уже учли
        if (m.index + m[0].length <= carry.length) continue;
        if (m[0] === '\n') {
          inMsg = false;
          got = false;
        } else if (m[1]) {
          if (inMsg && !got) found.push(m[1]);
          got = true;
        } else inMsg = true;
      }
      carry = s.slice(-CARRY);
      for (const u of found) yield u;
    }
  } finally {
    await fh.close();
  }
}

/**
 * Ответвить сессию (форк): новая сессия с копией переписки.
 * upToMessageId — ответвить с этого сообщения (включительно), иначе — всю переписку.
 */
export async function forkSession(sessionId, title, upToMessageId) {
  const r = await sdkForkSession(sessionId, { ...(title ? { title } : {}), ...(upToMessageId ? { upToMessageId } : {}) });
  return r.sessionId;
}

/** Кэш времени сообщений: файл → { size, map } (файлы только дописываются — читаем лишь новый хвост). */
const timesCache = new Map();

/**
 * Время каждого сообщения сессии: { uuid → мс }. В истории SDK времени нет, поэтому
 * берём его из .jsonl: у каждой записи после uuid идёт timestamp. Файл читаем потоково
 * (бывают по гигабайту), а у растущей сессии — только дописанный хвост.
 */
export async function messageTimes(sessionId) {
  const file = sessionFiles().get(sessionId);
  if (!file) return {};
  const st = await fs.promises.stat(file);
  const cached = timesCache.get(file);
  if (cached && cached.size === st.size) return cached.map;
  const from = cached && cached.size < st.size ? cached.size : 0;
  /** @type {Record<string, number>} */
  const map = from ? { ...cached.map } : {};
  const fh = await fs.promises.open(file, 'r');
  const CHUNK = 4 << 20;
  const buf = Buffer.alloc(CHUNK);
  const re = /"uuid":"([0-9a-f-]{36})","timestamp":"([^"]{10,40})"/g;
  let pos = from;
  let carry = '';
  try {
    for (;;) {
      const { bytesRead } = await fh.read(buf, 0, CHUNK, pos);
      if (!bytesRead) break;
      pos += bytesRead;
      const s = carry + buf.toString('latin1', 0, bytesRead);
      re.lastIndex = 0;
      let m;
      while ((m = re.exec(s))) {
        const t = Date.parse(m[2]);
        if (t) map[m[1]] = t;
      }
      carry = s.slice(-120);
    }
  } finally {
    await fh.close();
  }
  timesCache.set(file, { size: st.size, map });
  return map;
}

/**
 * Удалить сессию: .jsonl и папку с её сабагентами — в Корзину Windows
 * (можно восстановить). Сессия пропадёт и из десктопа, и из терминала.
 */
export async function trashSession(sessionId) {
  const file = sessionFiles().get(sessionId);
  if (!file) throw new Error('Файл сессии не найден');
  await shell.trashItem(file);
  const dir = file.slice(0, -6);
  if (fs.existsSync(dir)) await shell.trashItem(dir).catch(() => {});
  firstUuidCache.delete(file);
}

/** Переименовать сессию (пишет custom-title в .jsonl — видно и в терминале). */
export async function renameSession(sessionId, title) {
  await sdkRenameSession(sessionId, title);
}

/** Архив/разархив (стандартная метка CLI в .jsonl; новый запрос сам разархивирует). */
export async function setArchived(sessionId, archived) {
  if (archived) await archiveSession(sessionId);
  else await unarchiveSession(sessionId);
}

/**
 * Следит за папкой проектов и зовёт onChange (с задержкой, чтобы пачка записей
 * превращалась в одно обновление). Работает на событиях ОС, без опроса диска.
 */
export function watchProjects(onChange) {
  let timer = /** @type {NodeJS.Timeout | null} */ (null);
  try {
    const watcher = fs.watch(PROJECTS_DIR, { recursive: true }, (_event, file) => {
      if (file && !String(file).endsWith('.jsonl')) return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(onChange, 1200);
    });
    return () => watcher.close();
  } catch {
    return () => {};
  }
}

/**
 * Все чужие процессы claude.exe с id сессии в командной строке: { id сессии → [{ pid, where }] }.
 * Один запрос к Windows на все сессии сразу (для значков в боковой панели).
 * @returns {Promise<Record<string, { pid: number, where: string }[]>>}
 */
export function scanHolders() {
  const script =
    "Get-CimInstance Win32_Process -Filter \"Name='claude.exe'\" | " +
    'ForEach-Object { "$($_.ProcessId)|$($_.ParentProcessId)|$($_.CommandLine)" }';
  return new Promise((resolve) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true, timeout: 10_000, maxBuffer: 4 * 1024 * 1024 }, (err, stdout) => {
      if (err) return resolve({});
      /** @type {Record<string, { pid: number, where: string }[]>} */
      const out = {};
      for (const line of String(stdout).split(/\r?\n/)) {
        const [pidStr, parentStr, ...rest] = line.split('|');
        const pid = Number(pidStr);
        if (!pid || Number(parentStr) === process.pid) continue; // наш собственный процесс
        const cmd = rest.join('|');
        for (const id of new Set(cmd.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi) ?? [])) {
          (out[id.toLowerCase()] ??= []).push({ pid, where: describeHolder(cmd) });
        }
      }
      resolve(out);
    });
  });
}

/**
 * Ищет чужие процессы claude.exe, которые держат эту сессию открытой
 * (десктоп держит каждую открытую сессию отдельным `claude.exe --resume <id>`,
 * фоновые `claude --bg` — тоже). Свои дочерние процессы пропускаем.
 * @returns {Promise<{ pid: number, where: string }[]>}
 */
export function findSessionHolders(sessionId) {
  const script =
    "Get-CimInstance Win32_Process -Filter \"Name='claude.exe'\" | " +
    'ForEach-Object { "$($_.ProcessId)|$($_.ParentProcessId)|$($_.CommandLine)" }';
  return new Promise((resolve) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', script],
      { windowsHide: true, timeout: 10_000, maxBuffer: 4 * 1024 * 1024 },
      (err, stdout) => {
        if (err) return resolve([]);
        const holders = [];
        for (const line of String(stdout).split(/\r?\n/)) {
          if (!line.includes(sessionId)) continue;
          const [pidStr, parentStr, ...rest] = line.split('|');
          const pid = Number(pidStr);
          const parent = Number(parentStr);
          if (parent === process.pid) continue; // наш собственный процесс
          const cmd = rest.join('|');
          holders.push({ pid, where: describeHolder(cmd) });
        }
        resolve(holders);
      },
    );
  });
}

/**
 * «Забрать сюда»: закрыть чужие процессы Claude Code, которые держат сессию (десктоп, терминал,
 * фоновая claude --bg), чтобы продолжить её здесь без второй ветки переписки.
 *
 * Закрываем только процессы CLI: claude.exe, у которого в командной строке id этой сессии и признак
 * CLI (--resume, --session-id, --bg, stream-json). Окна десктопа (тоже claude.exe, но без id сессии)
 * и наши собственные процессы не трогаем. taskkill /T — вместе с дочерними (MCP-серверы, команды).
 * Если там как раз шёл ответ — он оборвётся; сама переписка в файле остаётся как есть.
 * Потом ждём, пока процессы действительно исчезнут (до 6 с).
 * @returns {Promise<{ closed: { pid: number, where: string }[], left: { pid: number, where: string }[] }>}
 */
export function takeOverSession(sessionId) {
  const id = String(sessionId).toLowerCase();
  if (!/^[0-9a-f-]{36}$/.test(id)) return Promise.resolve({ closed: [], left: [] });
  const script =
    "Get-CimInstance Win32_Process -Filter \"Name='claude.exe'\" | " +
    'ForEach-Object { "$($_.ProcessId)|$($_.ParentProcessId)|$($_.CommandLine)" }';
  const list = () =>
    new Promise((resolve) => {
      execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true, timeout: 10_000, maxBuffer: 4 * 1024 * 1024 }, (err, stdout) => {
        if (err) return resolve([]);
        const out = [];
        for (const line of String(stdout).split(/\r?\n/)) {
          const [pidStr, parentStr, ...rest] = line.split('|');
          const pid = Number(pidStr);
          const cmd = rest.join('|');
          if (!pid || Number(parentStr) === process.pid || !cmd.toLowerCase().includes(id)) continue;
          if (!/--resume|--session-id|--bg|stream-json/i.test(cmd)) continue;
          out.push({ pid, where: describeHolder(cmd) });
        }
        resolve(out);
      });
    });
  const kill = (pid) => new Promise((resolve) => execFile('taskkill.exe', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, timeout: 10_000 }, () => resolve(undefined)));
  return (async () => {
    const found = await list();
    for (const h of found) await kill(h.pid);
    let left = found;
    for (let i = 0; i < 20 && left.length; i++) {
      await new Promise((r) => setTimeout(r, 300));
      left = await list();
    }
    return { closed: found.filter((h) => !left.some((l) => l.pid === h.pid)), left };
  })();
}

/** Человеческое описание, кто держит сессию, по пути к claude.exe. */
function describeHolder(cmd) {
  const c = cmd.toLowerCase();
  if (c.includes('--bg-pty-host') || c.includes(' --bg')) return 'Фоновая сессия терминала (claude --bg)';
  if (c.includes('claude-data') || c.includes('windowsapps') || c.includes('\\roaming\\claude\\')) return 'Десктоп Claude';
  if (c.includes('.local\\bin')) return 'Терминал (Warp)';
  return 'Другой процесс claude.exe';
}
