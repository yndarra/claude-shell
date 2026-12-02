// Импорт групп и закреплённых сессий из десктопного Claude (раздел Code).
//
// Где десктоп это хранит (версия 4.29+):
//   %LOCALAPPDATA%\Claude-Data\claude_<…>\claude_desktop_config.json → preferences.epitaxyPrefs:
//     • dframe-code-sections  — разделы боковой панели по аккаунтам: pinned, группы (kind "manual"
//                               с именем, сортировкой, свёрнутостью), sessions (это Recents);
//     • dframe-group-scopes   — кто в какой группе (assignments) и ручной порядок (order);
//     • dframe-local-slice.pinnedOrder — закреплённые сессии.
//   Сессии там названы своими id («code:local_<…>»). Какой .jsonl за ними стоит —
//   написано в карточке claude-code-sessions\<аккаунт>\<проект>\local_<…>.json (поле cliSessionId).
// Читаем только на чтение, десктоп не трогаем. Аккаунтов у десктопа может быть несколько —
// собираем группы всех (одинаковые имена сливаем в одну группу).
import fs from 'node:fs';
import path from 'node:path';

/** Папка данных десктопа (claude_<id пакета> внутри %LOCALAPPDATA%\Claude-Data). */
function desktopDir() {
  const base = path.join(process.env.LOCALAPPDATA ?? '', 'Claude-Data');
  try {
    const sub = fs.readdirSync(base).find((d) => d.startsWith('claude_'));
    return sub ? path.join(base, sub) : null;
  } catch {
    return null;
  }
}

/** { 'local_<id>': cliSessionId } по всем карточкам всех аккаунтов десктопа. */
function cardMap(dir) {
  /** @type {Record<string, string>} */
  const out = {};
  const root = path.join(dir, 'claude-code-sessions');
  let accounts = [];
  try {
    accounts = fs.readdirSync(root);
  } catch {
    return out;
  }
  for (const acc of accounts) {
    let projects = [];
    try {
      projects = fs.readdirSync(path.join(root, acc));
    } catch {
      continue;
    }
    for (const proj of projects) {
      let files = [];
      try {
        files = fs.readdirSync(path.join(root, acc, proj));
      } catch {
        continue;
      }
      for (const f of files) {
        if (!f.startsWith('local_') || !f.endsWith('.json')) continue;
        try {
          const card = JSON.parse(fs.readFileSync(path.join(root, acc, proj, f), 'utf8'));
          if (card.cliSessionId) out[card.sessionId ?? f.slice(0, -5)] = card.cliSessionId;
        } catch {}
      }
    }
  }
  return out;
}

/** Кэш карточек десктопа (читаем не чаще раза в 30 с): { 'local_<id>': карточка } */
let cardsCache = { at: 0, cards: /** @type {Record<string, any>} */ ({}) };

/** Все карточки сессий десктопа (всех аккаунтов), только на чтение. */
function readDesktopCards() {
  if (Date.now() - cardsCache.at < 30_000) return cardsCache.cards;
  /** @type {Record<string, any>} */
  const cards = {};
  const dir = desktopDir();
  if (dir) {
    const root = path.join(dir, 'claude-code-sessions');
    const walk = (p, depth) => {
      let items = [];
      try {
        items = fs.readdirSync(p, { withFileTypes: true });
      } catch {
        return;
      }
      for (const it of items) {
        const full = path.join(p, it.name);
        if (it.isDirectory() && depth < 2) walk(full, depth + 1);
        else if (it.isFile() && it.name.startsWith('local_') && it.name.endsWith('.json')) {
          try {
            const c = JSON.parse(fs.readFileSync(full, 'utf8'));
            if (c.cliSessionId) cards[c.sessionId ?? it.name.slice(0, -5)] = c;
          } catch {}
        }
      }
    };
    walk(root, 0);
  }
  cardsCache = { at: Date.now(), cards };
  return cards;
}

/**
 * Ветки по данным самого десктопа: { cli-id ветки → cli-id родителя }.
 * В карточке ветки есть forkedFromSessionId или spawnedFrom.sessionId (id родителя
 * в десктопе), а priorCliSessionIds — старые файлы той же сессии (продолжения resume
 * в новый файл): их вешаем под текущий файл. Это точнее угадывания по датам файлов:
 * сессия, продолженная в новый файл, выглядит «младше» своих же веток.
 */
export function readDesktopForks() {
  const cards = readDesktopCards();
  /** @type {Record<string, string>} */
  const map = {};
  for (const c of Object.values(cards)) {
    const parentLocal = c.forkedFromSessionId || c.spawnedFrom?.sessionId;
    const parent = parentLocal ? cards[parentLocal]?.cliSessionId : null;
    if (parent && parent !== c.cliSessionId) map[c.cliSessionId] = parent;
    for (const prior of c.priorCliSessionIds ?? []) if (prior && prior !== c.cliSessionId && !map[prior]) map[prior] = c.cliSessionId;
  }
  return map;
}

/**
 * Что знает десктоп о сессиях: { cli-id → { focusedAt, kind?, at? } }.
 *   • focusedAt — когда сессию последний раз открывали в десктопе (lastFocusedAt): всё, что
 *     случилось раньше, ты уже видел — значок не нужен;
 *   • kind/at — значок, который десктоп сам показывает, пока сессию там не открыли:
 *     ход закончился (lastTurnEdgeAt) — по сводке хода postTurnSummary.status_category:
 *     blocked → waiting («Ожидает тебя»), review_ready → review, completed/нет сводки → done.
 *     Ошибку и лимит cs:list берёт из самой переписки (lastTurnState) — она точнее карточки.
 * Архивные пропускаем.
 * @returns {Record<string, { focusedAt: number, kind?: 'waiting' | 'review' | 'done', at?: number }>}
 */
export function readDesktopStatus() {
  /** @type {Record<string, { focusedAt: number, kind?: 'waiting' | 'review' | 'done', at?: number }>} */
  const out = {};
  for (const c of Object.values(readDesktopCards())) {
    if (c.isArchived || !c.cliSessionId) continue;
    const focused = Number(c.lastFocusedAt) || 0;
    const edge = Number(c.lastTurnEdgeAt) || 0;
    /** @type {{ focusedAt: number, kind?: 'waiting' | 'review' | 'done', at?: number }} */
    const entry = { focusedAt: focused };
    if (edge > focused && !c.error) {
      const cat = c.postTurnSummary?.status_category;
      entry.kind = cat === 'blocked' ? 'waiting' : cat === 'review_ready' ? 'review' : 'done';
      entry.at = edge;
    }
    // Одна сессия может жить в нескольких карточках (продолжения) — берём самый свежий просмотр
    const prev = out[c.cliSessionId];
    if (!prev || prev.focusedAt < focused) out[c.cliSessionId] = entry;
  }
  return out;
}

/**
 * Группы и закреплённые сессии десктопа в формате приложения.
 * @returns {{ groups: { id: string, name: string, collapsed: boolean, sortBy: string }[], member: Record<string, string>, order: Record<string, string[]>, pinned: string[] } | null}
 */
export function readDesktopSidebar() {
  const dir = desktopDir();
  if (!dir) return null;
  let prefs;
  try {
    prefs = JSON.parse(fs.readFileSync(path.join(dir, 'claude_desktop_config.json'), 'utf8'))?.preferences?.epitaxyPrefs;
  } catch {
    return null;
  }
  if (!prefs) return null;
  const cards = cardMap(dir);
  const toCli = (key) => cards[String(key).replace(/^code:/, '')];

  /** @type {{ id: string, name: string, collapsed: boolean, sortBy: string }[]} */
  const groups = [];
  /** id группы десктопа → id группы у нас (одинаковые имена у разных аккаунтов — одна группа) */
  const gidMap = {};
  for (const scope of Object.values(prefs['dframe-code-sections'] ?? {})) {
    const sections = [...(/** @type {any} */ (scope).sections ?? [])].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
    for (const s of sections) {
      if (s.kind !== 'manual' || !s.name) continue;
      const same = groups.find((g) => g.name === s.name);
      if (same) gidMap[s.id] = same.id;
      else {
        groups.push({ id: s.id, name: s.name, collapsed: !!s.collapsed, sortBy: s.sortBy === 'alpha' ? 'alpha' : 'recency' });
        gidMap[s.id] = s.id;
      }
    }
  }

  /** @type {Record<string, string>} */
  const member = {};
  /** @type {Record<string, string[]>} */
  const order = {};
  for (const scope of Object.values(prefs['dframe-group-scopes'] ?? {})) {
    const sc = /** @type {any} */ (scope);
    // Группа есть в assignments, но не в разделах (старый формат) — тоже берём
    for (const g of sc.groups ?? []) {
      if (!gidMap[g.id] && g.name) {
        const same = groups.find((x) => x.name === g.name);
        if (same) gidMap[g.id] = same.id;
        else {
          groups.push({ id: g.id, name: g.name, collapsed: false, sortBy: 'recency' });
          gidMap[g.id] = g.id;
        }
      }
    }
    for (const [key, gid] of Object.entries(sc.assignments ?? {})) {
      const cli = toCli(key);
      if (cli && gidMap[gid]) member[cli] = gidMap[gid];
    }
    for (const [gid, keys] of Object.entries(sc.order ?? {})) {
      if (!gidMap[gid]) continue;
      const ids = /** @type {string[]} */ (keys).map(toCli).filter(Boolean);
      if (ids.length) order[gidMap[gid]] = [...new Set([...(order[gidMap[gid]] ?? []), ...ids])];
    }
  }

  const pinned = [...new Set((prefs['dframe-local-slice']?.pinnedOrder ?? []).map(toCli).filter(Boolean))];
  return { groups, member, order, pinned };
}

/**
 * Влить группы десктопа в боковую панель приложения: недостающие группы добавить,
 * сессии без группы — разложить, закреплённые — дополнить. Свой выбор пользователя
 * в приложении не перетирается.
 */
export function mergeDesktopSidebar(sb, desk) {
  const next = JSON.parse(JSON.stringify(sb));
  next.pinned ??= [];
  for (const g of desk.groups) {
    const mine = next.groups.find((x) => x.id === g.id || x.name === g.name);
    if (!mine) next.groups.push(g);
    else if (mine.id !== g.id) {
      // Та же группа под другим id — переводим ссылки десктопа на наш id
      for (const [sid, gid] of Object.entries(desk.member)) if (gid === g.id) desk.member[sid] = mine.id;
      if (desk.order[g.id]) desk.order[mine.id] = desk.order[g.id];
    }
  }
  const pinned = new Set(next.pinned);
  for (const [sid, gid] of Object.entries(desk.member)) if (!next.member[sid] && !pinned.has(sid)) next.member[sid] = gid;
  for (const [gid, ids] of Object.entries(desk.order)) if (!next.order[gid]) next.order[gid] = ids;
  for (const sid of desk.pinned) if (!pinned.has(sid)) next.pinned.push(sid);
  next.desktopImportedAt = Date.now();
  return next;
}
