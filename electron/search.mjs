// Поиск по тексту всех сессий — поле «Поиск сессий» в боковой панели (как Ctrl+F, но по всем сразу).
//
// Чем ищем: ripgrep, встроенный в claude.exe из SDK (тот же, что у инструмента Grep в Claude Code:
// claude.exe, запущенный с argv0 = "rg", работает как rg). Он проходит гигабайты .jsonl
// в ~/.claude/projects за секунду-две — отдельный индекс и фоновая работа не нужны: ищем только,
// пока в поле что-то набрано, а новый запрос обрывает старый.
//
// Что отбрасываем сразу, ещё в ripgrep (PCRE2 с «взглядом назад»):
//   • совпадения в служебных полях записей — папка (cwd), ветка git, модель, id, время…
//     Иначе слово из пути папки нашлось бы в каждой строке сессии;
//   • для латинских запросов — совпадения внутри картинок в base64 (длинные «слова» из букв и цифр).
//
// ripgrep отдаёт только номер строки и смещение её начала — без текста: строки .jsonl бывают
// по сотне мегабайт (вывод команд, скриншоты). По началу строки решаем, что это за запись:
//   • переписка — твоё сообщение или текст ответа Claude: строку читаем целиком, разбираем JSON
//     и проверяем, что совпадение именно в тексте; вырезаем фрагмент вокруг;
//   • «глубже» — команды и их вывод, правки файлов, размышления, субагенты: такие строки
//     только считаем, а фрагмент достаём из одной на сессию (её начало — сколько надо, по кускам).
// Служебные записи-дубли (последний запрос, очередь сообщений, заголовки) пропускаем: заголовки
// и так ищутся в списке сессий.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

/** Ключи служебных полей: совпадение в их значении — не совпадение по тексту. */
const META_KEYS = [
  'cwd', 'gitBranch', 'version', 'slug', 'model', 'entrypoint', 'userType', 'sessionId', 'uuid', 'parentUuid',
  'logicalParentUuid', 'promptId', 'requestId', 'leafUuid', 'messageId', 'permissionMode', 'mode', 'type', 'role',
  'stop_reason', 'stop_sequence', 'service_tier', 'id', 'tool_use_id', 'toolUseID', 'sourceToolAssistantUUID',
  'sourceToolUseID', 'timestamp', 'name', 'subtype', 'level', 'operation', 'media_type', 'agentId', 'hookName',
  'hookEvent', 'aiTitle', 'customTitle', 'summary', 'lastPrompt', 'teamName', 'atis', 'speed', 'inference_geo',
];
/** Записи, которые не ищем вовсе: дубли реплик и заголовки. */
const SKIP_TYPES = new Set(['last-prompt', 'queue-operation', 'ai-title', 'custom-title', 'summary', 'file-history-snapshot', 'cost-state', 'mode', 'permission-mode', 'atis-latch', 'agent-name', 'tag']);
/** Сколько совпавших строк на файл берёт ripgrep и сколько из них разбираем. */
const MAX_LINES_PER_FILE = 1000;
const MAX_CLASSIFY_PER_FILE = 400;
/** Фрагментов переписки на сессию в ответе. */
const MAX_DIALOG_HITS = 4;
/** Начало строки, по которому понятно, что это за запись. */
const PREFIX_BYTES = 16 * 1024;
/** Строку переписки дочитываем целиком, только если она не больше этого (картинки в сообщении). */
const MAX_DIALOG_LINE = 8 * 1024 * 1024;
/** Для фрагмента «глубже» читаем строку кусками, но не дальше этого. */
const MAX_DEEP_SCAN = 64 * 1024 * 1024;
const CHUNK = 4 * 1024 * 1024;
/** Сколько файлов разбираем одновременно. */
const PARALLEL = 8;

/** Экранирование для регулярных выражений (и PCRE2, и JS понимают одинаково). */
// «-» не экранируем: вне [] он не особый, а в JS с флагом u «\-» — ошибка
const reEscape = (s) => s.replace(/[\\^$.|?*+()[\]{}/]/g, '\\$&');
/** Как запрос выглядит внутри JSON-строки: кавычки и обратные слэши экранированы. */
const jsonInner = (s) => JSON.stringify(s).slice(1, -1);

/**
 * Регулярное выражение запроса для ripgrep (PCRE2) и такое же для JS.
 * @param {string} query
 */
export function buildPattern(query) {
  const inner = jsonInner(query);
  const q = reEscape(inner);
  // Совпадение не в значении служебного поля: «"cwd":"…» не дальше N знаков до него.
  // Проверка стоит ПОСЛЕ слова и включает его само: так PCRE2 делает её только там, где слово
  // уже нашлось. Стоя впереди, она выполнялась бы на каждой первой букве запроса по всем
  // гигабайтам (латинская «s» — через символ) — поиск шёл бы 10+ секунд вместо одной.
  // «Взгляд назад» переменной длины в PCRE2 — до 255 знаков: «"ключ":"» + N + само слово.
  const longestKey = Math.max(...META_KEYS.map((k) => k.length));
  const n = Math.max(40, Math.min(200, 255 - (longestKey + 4) - inner.length));
  const meta = `(?<!"(?:${META_KEYS.join('|')})":"[^"]{0,${n}}${q})`;
  // Латинский запрос мог бы найтись внутри base64 картинки: там длинные сплошные куски из
  // букв, цифр, «+» и «/». Совпадение считаем, только если с одной из сторон в пределах 40 знаков
  // есть что-то другое (пробел, кавычка, знак препинания) — в base64 такого нет.
  const b64 = /^[A-Za-z0-9+/=]+$/.test(query) ? `(?:(?<![A-Za-z0-9+/]{40}${q})|(?![A-Za-z0-9+/=]{40}))` : '';
  return q + meta + b64;
}

/**
 * Запустить ripgrep: { файл → [{ line, offset }] } (offset — начало строки в байтах).
 * @param {string} rgExe claude.exe из SDK
 * @param {string} dir папка проектов
 * @param {string} pattern
 * @param {{ killed: boolean, kill?: () => void }} token
 */
function runRipgrep(rgExe, dir, pattern, token) {
  return new Promise((resolve, reject) => {
    const args = [
      '--no-config', '-P', '-i', // PCRE2, без учёта регистра (и для кириллицы)
      '-n', '-b', // номер строки и смещение её начала
      '-M', '1', // текст строки не выводить — только «[Omitted long line…]»
      '-m', String(MAX_LINES_PER_FILE),
      '--null', // после пути — \0 (в пути есть двоеточие «C:»)
      '--no-messages', '--glob', '*.jsonl',
      '--glob', '!**/subagents/**', // переписка субагентов — не твоя и не ответы Claude: не ищем
      '-e', pattern, '--', dir,
    ];
    const p = spawn(rgExe, args, { argv0: 'rg', windowsHide: true });
    token.kill = () => p.kill();
    /** @type {Map<string, { line: number, offset: number }[]>} */
    const out = new Map();
    let rest = '';
    let err = '';
    p.stdout.setEncoding('utf8');
    p.stdout.on('data', (d) => {
      const lines = (rest + d).split('\n');
      rest = lines.pop() ?? '';
      for (const l of lines) {
        const z = l.indexOf('\0');
        if (z < 0) continue;
        const m = /^(\d+):(\d+):/.exec(l.slice(z + 1));
        if (!m) continue;
        const file = l.slice(0, z);
        let arr = out.get(file);
        if (!arr) out.set(file, (arr = []));
        arr.push({ line: Number(m[1]), offset: Number(m[2]) });
      }
    });
    p.stderr.on('data', (d) => (err += d));
    p.on('error', reject);
    p.on('close', (code) => {
      if (token.killed) return resolve(out);
      // 0 — нашлось, 1 — ничего, 2 — ошибка (но часть файлов могла найтись)
      if (code === 2 && !out.size) return reject(new Error(err.trim() || 'ripgrep: ошибка'));
      resolve(out);
    });
  });
}

/** Прочитать кусок файла. */
async function readAt(fh, offset, length) {
  const buf = Buffer.alloc(length);
  const { bytesRead } = await fh.read(buf, 0, length, offset);
  return buf.subarray(0, bytesRead);
}

/** Строка целиком (если она не длиннее max), иначе null. */
async function readLine(fh, offset, max) {
  const parts = [];
  let pos = offset;
  let total = 0;
  while (total < max) {
    const chunk = await readAt(fh, pos, Math.min(CHUNK, max - total));
    if (!chunk.length) break;
    const nl = chunk.indexOf(10);
    if (nl >= 0) {
      parts.push(chunk.subarray(0, nl));
      return Buffer.concat(parts).toString('utf8');
    }
    parts.push(chunk);
    total += chunk.length;
    pos += chunk.length;
  }
  // Конец файла без перевода строки — тоже строка
  return total < max ? Buffer.concat(parts).toString('utf8') : null;
}

/** Кусок JSON-строки вокруг позиции → обычный текст фрагмента. */
function snippetAround(raw, at, len) {
  // Границы строки JSON: ближайшие неэкранированные кавычки (но не дальше 200 знаков)
  let a = at;
  for (let n = 0; a > 0 && n < 200; a--, n++) if (raw[a - 1] === '"' && raw[a - 2] !== '\\') break;
  let b = at + len;
  for (let n = 0; b < raw.length && n < 300; b++, n++) if (raw[b] === '"' && raw[b - 1] !== '\\') break;
  let piece = raw.slice(a, b).replace(/\\+$/, (m) => (m.length % 2 ? m.slice(1) : m));
  try {
    piece = JSON.parse('"' + piece + '"');
  } catch {
    piece = piece.replace(/\\n/g, '\n').replace(/\\t/g, '\t').replace(/\\"/g, '"').replace(/\\\\/g, '\\');
  }
  return piece;
}

/**
 * Фрагмент вокруг совпадения в обычном тексте, в одну строку. До совпадения — немного (~25 знаков,
 * с начала слова): в узкой боковой панели фрагмент в две строки, само слово должно быть видно.
 * Значки разметки Markdown (**, `) убираем — в панели они только мешают читать.
 */
function cutSnippet(raw, re) {
  const text = raw.replace(/\*\*|__|`+/g, '');
  re.lastIndex = 0;
  const m = re.exec(text);
  if (!m) return null;
  let from = Math.max(0, m.index - 25);
  if (from > 0) {
    const sp = text.indexOf(' ', from);
    if (sp >= 0 && sp < m.index) from = sp + 1;
  }
  const to = Math.min(text.length, m.index + m[0].length + 90);
  const s = text.slice(from, to).replace(/\s+/g, ' ').trim();
  return (from > 0 ? '…' : '') + s + (to < text.length ? '…' : '');
}

/** Служебные вставки CLI в репликах пользователя (как cleanUserText в окне). */
const cleanUser = (s) =>
  s
    .replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, '')
    .replace(/<local-command-caveat>[\s\S]*?<\/local-command-caveat>/g, '')
    .trim();
/** Реплика-команда (/compact, вывод «!»-команд, уведомления задач) — не переписка. */
const isCommandText = (s) => /^\s*<(command-|local-command|bash-|task-notification|user-prompt-submit-hook)/.test(s) || /^Caveat:/.test(s);

/** Все строки внутри значения (входные данные инструмента: команда, путь, текст правки…). */
function stringsOf(v, out = []) {
  if (typeof v === 'string') out.push(v);
  else if (Array.isArray(v)) for (const x of v) stringsOf(x, out);
  else if (v && typeof v === 'object') for (const x of Object.values(v)) stringsOf(x, out);
  return out;
}

/**
 * Разобрать запись-сообщение: где совпадение — в переписке или глубже.
 * @returns {{ kind: 'dialog', role: 'user' | 'assistant', text: string } | { kind: 'deep', where: string, text: string } | null}
 */
function classifyMessage(rec, re) {
  const msg = rec?.message;
  if (!msg || typeof msg !== 'object') return null;
  const role = msg.role === 'assistant' ? 'assistant' : 'user';
  const content = msg.content;
  // Сводка после сжатия контекста («This session is being continued…») — не твоя реплика
  if (rec.isCompactSummary) {
    const text = typeof content === 'string' ? content : stringsOf(content).join('\n');
    re.lastIndex = 0;
    return re.test(text) ? { kind: 'deep', where: 'other', text } : null;
  }
  const dialog = [];
  const deep = []; // [where, text]
  if (typeof content === 'string') {
    if (rec.isMeta || isCommandText(content)) deep.push(['other', content]);
    else dialog.push(cleanUser(content));
  } else if (Array.isArray(content)) {
    for (const b of content) {
      if (!b || typeof b !== 'object') continue;
      if (b.type === 'text' && typeof b.text === 'string') {
        if (rec.isMeta || (role === 'user' && isCommandText(b.text))) deep.push(['other', b.text]);
        else dialog.push(role === 'user' ? cleanUser(b.text) : b.text);
      } else if (b.type === 'thinking' && typeof b.thinking === 'string') deep.push(['thinking', b.thinking]);
      else if (b.type === 'tool_use') deep.push(['tool', stringsOf(b.input).join(' · ')]);
      else if (b.type === 'tool_result') {
        const c = b.content;
        const txt = typeof c === 'string' ? c : Array.isArray(c) ? c.filter((x) => x?.type === 'text').map((x) => x.text).join('\n') : '';
        deep.push(['tool', txt]);
      }
    }
  }
  for (const text of dialog) {
    re.lastIndex = 0;
    if (re.test(text)) return { kind: 'dialog', role, text };
  }
  for (const [where, text] of deep) {
    re.lastIndex = 0;
    if (re.test(text)) return { kind: 'deep', where, text };
  }
  return null;
}

/**
 * По началу строки: что это за запись.
 * @returns {'skip' | 'message' | 'tool' | 'thinking' | 'other'}
 */
function classifyPrefix(prefix) {
  const top = /^\{"type":"([\w-]+)"/.exec(prefix);
  if (top && SKIP_TYPES.has(top[1])) return 'skip';
  if (prefix.includes('"isSidechain":true')) return 'other';
  const msgAt = prefix.indexOf('"message":{');
  if (msgAt < 0) return 'other'; // attachment, system, progress и прочее служебное
  const before = prefix.slice(0, msgAt);
  if (/"type":"(progress|system|attachment)"/.test(before)) return 'other';
  const c = prefix.indexOf('"content":', msgAt);
  if (c < 0) return 'message'; // начало сообщения не влезло — разберём целиком
  const head = prefix.slice(c + 10, c + 60);
  if (head.startsWith('[{"tool_use_id"') || head.startsWith('[{"type":"tool_result"')) return 'tool';
  if (head.startsWith('[{"type":"tool_use"')) return 'tool';
  if (head.startsWith('[{"type":"thinking"') || head.startsWith('[{"type":"redacted_thinking"')) return 'thinking';
  return 'message';
}

/**
 * Найти совпадение в строке «глубже» (без разбора JSON — строка может быть огромной) → фрагмент.
 * @param {import('node:fs/promises').FileHandle} fh
 */
async function deepSnippet(fh, offset, jsRe) {
  let pos = offset;
  let carry = '';
  for (let read = 0; read < MAX_DEEP_SCAN; ) {
    const chunk = await readAt(fh, pos, CHUNK);
    if (!chunk.length) return null;
    const nl = chunk.indexOf(10);
    const part = nl >= 0 ? chunk.subarray(0, nl) : chunk;
    // Кусок кончается посреди символа UTF-8 — неполный хвост переносим в следующий
    let cut = part.length;
    if (nl < 0) while (cut > 0 && cut > part.length - 4 && (part[cut - 1] & 0xc0) === 0x80) cut--;
    if (nl < 0 && cut > 0 && part[cut - 1] >= 0xc0) cut--;
    const text = carry + part.subarray(0, cut).toString('utf8');
    jsRe.lastIndex = 0;
    const m = jsRe.exec(text);
    if (m) return snippetAround(text, m.index, m[0].length);
    if (nl >= 0) return null;
    // Хвост куска оставляем: совпадение и «взгляд назад» могут попасть на стык
    carry = text.slice(-400);
    pos += cut;
    read += cut;
  }
  return null;
}

/**
 * Найти в файле сессии запись твоей реплики по её тексту → { uuid, parentUuid } (или null).
 *
 * Зачем: только что отправленное из окна сообщение окно знает лишь под временным id («local-…»),
 * а действиям «Изменить», «Отмотать», «Ответвить» нужен настоящий uuid записи. Ищем ripgrep'ом
 * начало текста (в JSON-виде) — файл может быть в гигабайт — и проверяем найденные строки с конца.
 * @param {{ rgExe: string, file: string, text: string }} p
 */
export async function findUserRecord({ rgExe, file, text }) {
  const norm = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
  const want = norm(text);
  // Первая строка текста, до 80 знаков: в файле перевод строки — «\n», искать по куску без него
  const needle = jsonInner(String(text).trim().split('\n')[0].slice(0, 80));
  if (!needle) return null;
  const offsets = await new Promise((resolve) => {
    const p = spawn(rgExe, ['--no-config', '-F', '-n', '-b', '-M', '1', '--no-messages', '--', needle, file], { argv0: 'rg', windowsHide: true });
    let out = '';
    p.stdout.setEncoding('utf8');
    p.stdout.on('data', (d) => (out += d));
    p.on('error', () => resolve([]));
    p.on('close', () => resolve([...out.matchAll(/^\d+:(\d+):/gm)].map((m) => Number(m[1]))));
  });
  if (!offsets.length) return null;
  const fh = await fs.promises.open(file, 'r');
  try {
    for (const off of offsets.reverse()) {
      const raw = await readLine(fh, off, MAX_DIALOG_LINE);
      if (!raw) continue;
      let rec;
      try {
        rec = JSON.parse(raw);
      } catch {
        continue;
      }
      if (rec?.type !== 'user' || !rec.uuid) continue;
      const c = rec.message?.content;
      const got = norm(typeof c === 'string' ? c : Array.isArray(c) ? c.filter((b) => b?.type === 'text').map((b) => b.text).join('\n') : '');
      if (got && (got.includes(want) || want.includes(got))) return { uuid: String(rec.uuid), parentUuid: rec.parentUuid ?? null };
    }
  } finally {
    await fh.close().catch(() => {});
  }
  return null;
}

/**
 * Поиск по тексту всех сессий.
 * onHit — по ходу поиска: каждая сессия с совпадениями, как только её файл разобран (окно
 * показывает результаты по мере нахождения; свежие сессии разбираются первыми).
 * @param {{ query: string, rgExe: string, projectsDir: string, token: { killed: boolean, kill?: () => void }, onHit?: (h: SearchHit) => void }} p
 * @returns {Promise<{ hits: SearchHit[], ms: number, cancelled?: boolean }>}
 *
 * @typedef {{ sessionId: string, dialog: { role: 'user' | 'assistant', snippet: string, uuid: string, at: number }[],
 *   dialogCount: number, deepCount: number, more: boolean, deep?: { where: string, snippet: string } }} SearchHit
 */
export async function searchSessionsText({ query, rgExe, projectsDir, token, onHit }) {
  const t0 = Date.now();
  let q = query.trim().slice(0, 100);
  // «Взгляд назад» не длиннее 255 знаков: запрос в JSON-виде (кавычки и \ удваиваются) — до 150
  while (jsonInner(q).length > 150) q = q.slice(0, -1);
  if (q.length < 2) return { hits: [], ms: 0 };
  /** @type {Map<string, SearchHit>} */
  const hits = new Map();

  // Проход 1 — точная фраза
  const exactRe = new RegExp(reEscape(q), 'iu');
  await scanPass({ rgExe, projectsDir, token, onHit, hits, pattern: buildPattern(q), match: (text) => firstMatch(text, exactRe), words: null });

  // Проход 2 — «похоже»: слова по отдельности (в любом порядке, в разных сообщениях сессии)
  // и с одной опечаткой в слове от 4 букв. Если слов несколько или точных совпадений мало.
  const words = [...new Set(q.toLowerCase().split(/\s+/).filter((w) => w.length >= 2))].slice(0, 6);
  if (!token.killed && (words.length > 1 || hits.size < 3)) {
    const res = words.map((w) => new RegExp(fuzzyJs(w), 'iu'));
    await scanPass({
      rgExe,
      projectsDir,
      token,
      onHit,
      hits,
      pattern: buildWordsPattern(words),
      match: (text) => {
        // Какие слова есть в этом тексте; фрагмент — вокруг первого найденного
        const found = [];
        let first = null;
        res.forEach((re, i) => {
          const m = firstMatch(text, re);
          if (m) {
            found.push(i);
            if (!first || m.index < first.index) first = m;
          }
        });
        return first ? { ...first, words: found } : null;
      },
      words: words.length,
    });
  }
  if (token.killed) return { hits: [], ms: Date.now() - t0, cancelled: true };
  return { hits: [...hits.values()].filter(visibleHit), ms: Date.now() - t0 };
}

/** Совпадение в тексте → { index, text: найденный кусок } (для фрагмента и подсветки). */
function firstMatch(text, re) {
  re.lastIndex = 0;
  const m = re.exec(text);
  return m ? { index: m.index, text: m[0] } : null;
}

/**
 * Слово с одной опечаткой (замена или пропуск буквы, кроме первой) — для JS: «слово|сл.во|слво|…».
 * Слово должно начинаться с начала слова в тексте (окончания — любые: «экран» найдёт «экрана»):
 * иначе пропуск буквы в «разбился» находил «выразился». Опечатки — только в словах от 5 букв.
 */
function fuzzyJs(w) {
  const alts = new Set([reEscape(w)]);
  if (w.length >= 5) {
    for (let i = 1; i < w.length; i++) {
      alts.add(reEscape(w.slice(0, i)) + '.' + reEscape(w.slice(i + 1)));
      if (i < w.length - 1) alts.add(reEscape(w.slice(0, i) + w.slice(i + 1)));
    }
  }
  return String.raw`(?<![\p{L}\p{N}])(?:` + [...alts].join('|') + ')';
}

/** То же для ripgrep (PCRE2): слова в JSON-виде, любое из них; служебные поля отсеиваем. */
function buildWordsPattern(words) {
  const alts = new Set();
  for (const w of words) {
    const j = jsonInner(w);
    alts.add(reEscape(j));
    // Первая буква — всегда как есть: так ripgrep быстро отбрасывает строки (иначе — по 10+ секунд);
    // границу слова проверяет уже разбор строки (fuzzyJs)
    if (w.length >= 5) {
      for (let i = 1; i < w.length; i++) {
        alts.add(reEscape(jsonInner(w.slice(0, i))) + '.' + reEscape(jsonInner(w.slice(i + 1))));
        if (i < w.length - 1) alts.add(reEscape(jsonInner(w.slice(0, i) + w.slice(i + 1))));
      }
    }
  }
  const alt = '(?:' + [...alts].join('|') + ')';
  const longestKey = Math.max(...META_KEYS.map((k) => k.length));
  const longest = Math.max(...words.map((w) => jsonInner(w).length)) + 1;
  const n = Math.max(20, Math.min(160, 255 - (longestKey + 4) - longest));
  return alt + `(?<!"(?:${META_KEYS.join('|')})":"[^"]{0,${n}}${alt})`;
}

/** Показывать ли сессию: точная — если есть совпадения; «похоже» — если нашлись все слова. */
const visibleHit = (h) => (h.dialogCount || h.deepCount) > 0 && (!h.fuzzy || (h.wordsFound?.size ?? 0) >= (h.wordsTotal ?? 0));

/**
 * Один проход поиска: ripgrep по всем сессиям → разбор совпавших строк. Берём только переписку
 * (твои сообщения и текст ответов Claude) и размышления; команды, вывод инструментов, файлы,
 * вложения (заметки, напоминания), субагенты — пропускаем.
 * words — второй проход («похоже»): сессия должна содержать все слова (хоть в разных сообщениях).
 */
async function scanPass({ rgExe, projectsDir, token, onHit, hits, pattern, match, words }) {
  const byFile = await runRipgrep(rgExe, projectsDir, pattern, token);
  if (token.killed) return;
  // Свежие сессии — первыми: их результаты появятся в окне раньше
  const mtime = (f) => {
    try {
      return fs.statSync(f).mtimeMs;
    } catch {
      return 0;
    }
  };
  const files = [...byFile.keys()].map((f) => [f, mtime(f)]).sort((a, b) => Number(b[1]) - Number(a[1])).map((x) => String(x[0]));
  const work = async (file) => {
    if (token.killed) return;
    const lines = byFile.get(file) ?? [];
    const sessionId = path.basename(file.replace(/\\/g, '/'), '.jsonl').toLowerCase();
    // Второй проход: сессия уже нашлась точно — не дублируем
    if (words && hits.has(sessionId) && !hits.get(sessionId).fuzzy) return;
    let fh;
    try {
      fh = await fs.promises.open(file, 'r');
    } catch {
      return;
    }
    try {
      let hit = hits.get(sessionId);
      if (!hit) {
        hit = { sessionId, dialog: [], dialogCount: 0, deepCount: 0, more: false };
        if (words) Object.assign(hit, { fuzzy: true, wordsFound: new Set(), wordsTotal: words });
        hits.set(sessionId, hit);
      }
      if (lines.length > MAX_CLASSIFY_PER_FILE) hit.more = true;
      for (const { offset } of lines.slice(0, MAX_CLASSIFY_PER_FILE)) {
        if (token.killed) return;
        const prefix = (await readAt(fh, offset, PREFIX_BYTES)).toString('utf8');
        const kind = classifyPrefix(prefix);
        // Только сообщения и размышления; команды, вывод, вложения, служебное — мимо
        if (kind !== 'message' && kind !== 'thinking') continue;
        const raw = await readLine(fh, offset, MAX_DIALOG_LINE);
        let rec = null;
        try {
          rec = raw ? JSON.parse(raw) : null;
        } catch {
          rec = null;
        }
        if (!rec) continue;
        const r = classifyText(rec, match);
        if (!r) continue;
        if (words) for (const i of r.m.words ?? []) hit.wordsFound.add(i);
        const snippet = cutAt(r.text, r.m);
        if (r.kind === 'dialog') {
          hit.dialogCount++;
          // Одинаковый фрагмент (реплика записана дважды — повтор после ошибки) не повторяем
          if (hit.dialog.length < MAX_DIALOG_HITS && snippet && !hit.dialog.some((d) => d.snippet === snippet))
            hit.dialog.push({ role: r.role, snippet, hl: r.m.text, uuid: String(rec.uuid ?? ''), at: Date.parse(rec.timestamp ?? '') || 0 });
        } else {
          hit.deepCount++;
          if (!hit.deep && snippet) hit.deep = { where: 'thinking', snippet, hl: r.m.text };
        }
      }
      if (visibleHit(hit) && !token.killed) onHit?.({ ...hit, wordsFound: undefined });
    } finally {
      await fh.close().catch(() => {});
    }
  };
  // Несколько файлов одновременно
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(PARALLEL, files.length) }, async () => {
      while (next < files.length && !token.killed) await work(files[next++]);
    }),
  );
}

/**
 * Где совпадение в записи-сообщении: в тексте реплики/ответа (dialog) или в размышлениях.
 * Команды (tool_use), вывод (tool_result), служебные вставки, сводки сжатия — не считаем.
 * @returns {{ kind: 'dialog' | 'thinking', role: 'user' | 'assistant', text: string, m: any } | null}
 */
function classifyText(rec, match) {
  const msg = rec?.message;
  if (!msg || typeof msg !== 'object' || rec.isMeta || rec.isCompactSummary) return null;
  const role = msg.role === 'assistant' ? 'assistant' : 'user';
  const content = msg.content;
  /** @type {[('dialog' | 'thinking'), string][]} */
  const parts = [];
  if (typeof content === 'string') {
    if (!isCommandText(content)) parts.push(['dialog', cleanUser(content)]);
  } else if (Array.isArray(content)) {
    for (const b of content) {
      if (b?.type === 'text' && typeof b.text === 'string' && !(role === 'user' && isCommandText(b.text))) parts.push(['dialog', role === 'user' ? cleanUser(b.text) : b.text]);
      else if (b?.type === 'thinking' && typeof b.thinking === 'string' && b.thinking) parts.push(['thinking', b.thinking]);
    }
  }
  for (const [kind, text] of parts) {
    const m = match(text);
    if (m) return { kind, role, text, m };
  }
  return null;
}

/** Фрагмент вокруг найденного куска (как cutSnippet, но по уже найденному месту). */
function cutAt(raw, m) {
  const text = raw.replace(/\*\*|__|`+/g, '');
  const re = new RegExp(reEscape(m.text), 'iu');
  return cutSnippet(text, re);
}
