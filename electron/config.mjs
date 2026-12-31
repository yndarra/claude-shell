// Конфиг приложения: аккаунты, выбранные по умолчанию модель/режим/effort,
// настройки каждой сессии, группы боковой панели. Хранится в ~/.claude-shell/config.json.
// Сами входы аккаунтов здесь не лежат: они в папках CLI (см. auth.mjs);
// только старые токены setup-token хранятся тут, зашифрованные DPAPI Windows.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { safeStorage } from 'electron';
import { APP_DIR, HOME, cleanToken } from './env.mjs';
import { DEFAULT_BLOCKED } from './netguard.mjs';

const FILE = path.join(APP_DIR, 'config.json');

/**
 * @typedef {{ id: string, name: string, kind: 'cli' | 'oauth' | 'token' | 'apikey', tokenEnc?: string }} Account
 * @typedef {{ accountId?: string, model?: string, effort?: string, permissionMode?: string, updatedAt?: number }} SessionPrefs
 */

/** Значения по умолчанию. Первый аккаунт — логин терминала (~/.claude/.credentials.json). */
function defaults() {
  return {
    /** @type {Account[]} */
    accounts: [{ id: 'cli', name: 'Логин терминала', kind: 'cli' }],
    defaultAccountId: 'cli',
    lastCwd: HOME,
    model: 'default',
    effort: 'high',
    permissionMode: 'default',
    /** Выбор аккаунта/модели/режима для каждой сессии: { [sessionId]: SessionPrefs } */
    /** @type {Record<string, SessionPrefs>} */
    sessionPrefs: {},
    /** Что CLI сообщил об аккаунте (почта, тариф): { [accountId]: {...} } */
    /** @type {Record<string, any>} */
    accountInfo: {},
    /** Последние известные лимиты: { [accountId]: { fiveHour, sevenDay, updatedAt } } */
    /** @type {Record<string, any>} */
    limits: {},
    /** Список моделей из CLI (кэш, чтобы меню работало до первого запуска) */
    /** @type {any[] | null} */
    models: null,
    /** Папки, недавно выбранные для новых сессий */
    /** @type {string[]} */
    recentCwds: [],
    /**
     * Боковая панель: свои группы, кто в какой группе, ручной порядок,
     * форки, созданные в приложении (ребёнок → родитель), свёрнутые ветки.
     */
    sidebar: { groups: [], member: {}, order: {}, forkParent: {}, collapsed: {}, pinned: [] },
    /** Страны, из которых сообщения в Claude не отправляются (ждут нужную связь) */
    blockedCountries: DEFAULT_BLOCKED,
    /**
     * Автопродолжение после сброса лимита: enabled — по умолчанию для всех сессий;
     * pending — какие сессии ждут сброса: { [sessionId]: { accountId, resetsAt, cwd, text } }
     */
    autoContinue: { enabled: true, text: 'Продолжай', pending: {} },
    /** Задачи по расписанию (см. scheduler.mjs) */
    /** @type {any[]} */
    tasks: [],
    /** Главы сессий (сообщения, закреплённые «как глава»): { [sessionId]: [{ uuid, title }] } */
    /** @type {Record<string, { uuid: string, title: string }[]>} */
    chapters: {},
    /** Отмотанные ветки: { [sessionId]: [uuid сообщений, с которых отмотали] } — их не показываем */
    /** @type {Record<string, string[]>} */
    hiddenBranches: {},
    /** Slash-команды, которые знает CLI (кэш для подсказки при вводе «/») */
    /** @type {any[]} */
    commands: [],
    /** Ответы, оборванные выходом из приложения: { [sessionId]: когда } — у сессии плашка «Продолжить» */
    /** @type {Record<string, number>} */
    interrupted: {},
    /** Язык интерфейса и сообщений: 'ru' | 'en' (окно хранит свою копию в localStorage) */
    language: 'ru',
  };
}

// Проверочный запуск (--selftest, --capture) не должен перезаписывать конфиг
// работающего рядом приложения своим старым снимком
let readOnly = false;
/**
 * Панель браузера справа — своя у каждой сессии: открыта ли и какой адрес был открыт.
 * По умолчанию закрыта. Храним последние 60 сессий, старые записи выбрасываем.
 * @param {string} key id сессии
 * @param {{ open?: boolean, url?: string } | null} patch null — забыть
 */
export function setBrowserTab(key, patch) {
  if (!key || key === 'none') return;
  const all = { ...(config.browserTabs ?? {}) };
  if (patch === null) delete all[key];
  else all[key] = { ...(all[key] ?? {}), ...patch, at: Date.now() };
  const keys = Object.keys(all);
  if (keys.length > 60) for (const k of keys.sort((a, b) => (all[a].at ?? 0) - (all[b].at ?? 0)).slice(0, keys.length - 60)) delete all[k];
  config.browserTabs = all;
  saveConfig();
}

export function setReadOnly(v) {
  readOnly = v;
}

let config = defaults();
let saveTimer = /** @type {NodeJS.Timeout | null} */ (null);

/** Читает конфиг с диска (один раз при старте). Битый файл не роняет приложение. */
export function loadConfig() {
  try {
    const raw = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    config = { ...defaults(), ...raw };
    config.sidebar = { ...defaults().sidebar, ...(raw.sidebar ?? {}) };
    config.autoContinue = { ...defaults().autoContinue, ...(raw.autoContinue ?? {}) };
    // Раньше модель/effort/режим записывались в сессию при её создании — и потом не менялись
    // вместе с выбором по умолчанию. Теперь в сессии хранится только ручной выбор: старые записи сбрасываем.
    if (!config.prefsV2) {
      for (const p of Object.values(config.sessionPrefs)) {
        delete p.model;
        delete p.effort;
        delete p.permissionMode;
      }
      config.prefsV2 = true;
    }
    // Аккаунт «Логин терминала» должен быть всегда
    if (!config.accounts.some((a) => a.kind === 'cli')) config.accounts.unshift(defaults().accounts[0]);
  } catch {
    config = defaults();
  }
  return config;
}

/** Текущий конфиг (живой объект — менять через функции ниже). */
export function getConfig() {
  return config;
}

/** Отложенная запись на диск: много мелких изменений подряд пишутся одним разом. */
export function saveConfig() {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(flushConfig, 300);
}

/** Немедленная запись (при выходе). Пишем во временный файл и переименовываем — без полузаписанных файлов. */
export function flushConfig() {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = null;
  if (readOnly) return;
  fs.mkdirSync(APP_DIR, { recursive: true });
  const tmp = FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(config, null, 2), 'utf8');
  fs.renameSync(tmp, FILE);
}

/** Версия конфига для интерфейса: без зашифрованных токенов. */
export function publicConfig() {
  return {
    sidebar: config.sidebar,
    blockedCountries: config.blockedCountries,
    autoContinue: config.autoContinue,
    tasks: config.tasks,
    chapters: config.chapters,
    commands: config.commands,
    interrupted: config.interrupted ?? {},
    language: config.language === 'en' ? 'en' : 'ru',
    accounts: config.accounts.map(({ tokenEnc, ...rest }) => ({ ...rest, hasToken: !!tokenEnc })),
    defaultAccountId: config.defaultAccountId,
    lastCwd: config.lastCwd,
    model: config.model,
    effort: config.effort,
    permissionMode: config.permissionMode,
    sessionPrefs: config.sessionPrefs,
    accountInfo: config.accountInfo,
    limits: config.limits,
    models: config.models,
    recentCwds: config.recentCwds,
    home: HOME,
  };
}

/** Найти аккаунт по id (или аккаунт по умолчанию). */
export function getAccount(id) {
  return config.accounts.find((a) => a.id === id) ?? config.accounts.find((a) => a.id === config.defaultAccountId) ?? config.accounts[0];
}

/** Новый id аккаунта. */
export function newAccountId() {
  return 'acc-' + crypto.randomUUID().slice(0, 8);
}

/** Добавить аккаунт, вошедший через браузер (вход уже лежит в его папке). */
export function addOAuthAccount(id, name) {
  config.accounts.push({ id, name: String(name).trim() || 'Аккаунт ' + (config.accounts.length + 1), kind: 'oauth' });
  saveConfig();
  return id;
}

/**
 * Добавить аккаунт по токену из `claude setup-token` (старый способ). Токен сразу шифруется.
 * Из буфера он часто приходит с переносом строки посередине — пробелы и переносы убираем,
 * а форму проверяем: иначе CLI молча скажет «Not logged in».
 */
export function addAccount(name, token) {
  const clean = cleanToken(token);
  if (!clean) throw new Error('Пустой токен');
  if (!/^sk-ant-oat01-[A-Za-z0-9_-]{20,}$/.test(clean)) throw new Error('Это не похоже на токен claude setup-token (должен начинаться с sk-ant-oat01-)');
  if (!safeStorage.isEncryptionAvailable()) throw new Error('Шифрование Windows недоступно — токен не сохранён');
  const account = {
    id: 'acc-' + crypto.randomUUID().slice(0, 8),
    name: String(name).trim() || 'Аккаунт ' + (config.accounts.length + 1),
    kind: /** @type {const} */ ('token'),
    tokenEnc: safeStorage.encryptString(clean).toString('base64'),
  };
  config.accounts.push(account);
  saveConfig();
  return account.id;
}

/** Добавить аккаунт по API-ключу Anthropic (хранится зашифрованным средствами Windows). */
export function addApiKeyAccount(name, key) {
  const clean = cleanToken(key);
  if (!clean) throw new Error('Пустой ключ');
  if (!/^sk-ant-api\d\d-[A-Za-z0-9_-]{20,}$/.test(clean)) throw new Error('Это не похоже на API-ключ Anthropic (должен начинаться с sk-ant-api)');
  if (!safeStorage.isEncryptionAvailable()) throw new Error('Шифрование Windows недоступно — ключ не сохранён');
  const account = {
    id: 'acc-' + crypto.randomUUID().slice(0, 8),
    name: String(name).trim() || 'API ' + (config.accounts.length + 1),
    kind: /** @type {const} */ ('apikey'),
    tokenEnc: safeStorage.encryptString(clean).toString('base64'),
  };
  config.accounts.push(account);
  saveConfig();
  return account.id;
}

/** Удалить аккаунт (кроме «Логина терминала»). Возвращает удалённый аккаунт. */
export function removeAccount(id) {
  const acc = config.accounts.find((a) => a.id === id);
  if (!acc || acc.kind === 'cli') return null;
  config.accounts = config.accounts.filter((a) => a.id !== id);
  delete config.accountInfo[id];
  delete config.limits[id];
  if (config.defaultAccountId === id) config.defaultAccountId = 'cli';
  for (const p of Object.values(config.sessionPrefs)) if (p.accountId === id) delete p.accountId;
  saveConfig();
  return acc;
}

/** Переименовать аккаунт. */
export function renameAccount(id, name) {
  const acc = config.accounts.find((a) => a.id === id);
  if (acc && String(name).trim()) {
    acc.name = String(name).trim();
    saveConfig();
  }
}

/**
 * Цвет аккаунта (кружок у его имени): цвет «#rrggbb» или градиент «linear-gradient(…)» из цветов.
 * Пустая строка — без цвета. Что-то другое не принимаем: значение попадает в стиль окна.
 */
export function setAccountColor(id, color) {
  const acc = config.accounts.find((a) => a.id === id);
  if (!acc) return false;
  const c = String(color ?? '').trim();
  const ok = !c || /^#[0-9a-f]{3,8}$/i.test(c) || /^linear-gradient\(\d{1,3}deg(, ?#[0-9a-f]{3,8}){2,4}\)$/i.test(c);
  if (!ok) throw new Error('Неверный цвет');
  if (c) acc.color = c;
  else delete acc.color;
  saveConfig();
  return true;
}

/** Общие настройки по умолчанию (модель, effort, режим, аккаунт, последняя папка). */
export function setDefaults(partial) {
  for (const key of ['defaultAccountId', 'model', 'effort', 'permissionMode', 'lastCwd', 'language']) {
    if (partial[key] !== undefined) config[key] = partial[key];
  }
  if (partial.lastCwd) {
    config.recentCwds = [partial.lastCwd, ...config.recentCwds.filter((c) => c.toLowerCase() !== partial.lastCwd.toLowerCase())].slice(0, 8);
  }
  saveConfig();
}

/** Запомнить выбор для конкретной сессии. Храним последние 500 сессий. */
export function setSessionPrefs(sessionId, partial) {
  config.sessionPrefs[sessionId] = { ...config.sessionPrefs[sessionId], ...partial, updatedAt: Date.now() };
  const entries = Object.entries(config.sessionPrefs);
  if (entries.length > 500) {
    entries.sort((a, b) => (b[1].updatedAt ?? 0) - (a[1].updatedAt ?? 0));
    config.sessionPrefs = Object.fromEntries(entries.slice(0, 500));
  }
  saveConfig();
}

/**
 * Аккаунт для всех сессий: он становится основным, а свои аккаунты у сессий снимаются —
 * дальше все сессии идут от него (уже запущенные переключатся со следующего сообщения).
 */
export function setAccountEverywhere(accountId) {
  if (!config.accounts.some((a) => a.id === accountId)) return false;
  config.defaultAccountId = accountId;
  for (const p of Object.values(config.sessionPrefs ?? {})) delete p.accountId;
  saveConfig();
  return true;
}

/** Сохранить сведения об аккаунте (почта, тариф) — их сообщает CLI после старта. */
export function setAccountInfo(accountId, info) {
  config.accountInfo[accountId] = { ...info, updatedAt: Date.now() };
  saveConfig();
}

/** Сохранить лимиты аккаунта: { fiveHour: {utilization, resetsAt}, sevenDay: {...} } */
export function setLimits(accountId, limits) {
  config.limits[accountId] = { ...config.limits[accountId], ...limits, updatedAt: Date.now() };
  saveConfig();
}

/** Боковая панель (группы, порядок, форки) — интерфейс присылает её целиком. */
export function setSidebar(sidebar) {
  config.sidebar = { ...defaults().sidebar, ...sidebar };
  saveConfig();
}

/** Автопродолжение: запомнить/снять ожидание сброса лимита у сессии, общий переключатель. */
export function setAutoContinue(partial) {
  config.autoContinue = { ...config.autoContinue, ...partial };
  saveConfig();
}

/** Главы одной сессии (список целиком). */
export function setChapters(sessionId, list) {
  if (list?.length) config.chapters[sessionId] = list;
  else delete config.chapters[sessionId];
  saveConfig();
}

/** Отметить ответы, оборванные выходом из приложения (или снять отметку: ids пустой, clear — кого снять). */
export function setInterrupted(ids, clear = []) {
  config.interrupted ??= {};
  for (const id of ids) config.interrupted[id] = Date.now();
  for (const id of clear) delete config.interrupted[id];
  saveConfig();
}

/** Запомнить отмотанную ветку сессии (с этого сообщения и всё, что от него шло, не показываем). */
export function addHiddenBranch(sessionId, uuid) {
  const list = config.hiddenBranches[sessionId] ?? [];
  if (!list.includes(uuid)) config.hiddenBranches[sessionId] = [...list, uuid];
  saveConfig();
}

/** Кэш slash-команд CLI. */
export function setCommands(list) {
  config.commands = list;
  saveConfig();
}

/** Задачи по расписанию: интерфейс присылает список целиком. */
export function setTasks(tasks) {
  config.tasks = tasks;
  saveConfig();
}

/** Удалить всё, что приложение помнит о сессии (после удаления самой сессии). */
export function forgetSession(id) {
  delete config.sessionPrefs[id];
  const sb = config.sidebar;
  delete sb.member[id];
  delete sb.forkParent[id];
  delete sb.collapsed[id];
  sb.pinned = (sb.pinned ?? []).filter((x) => x !== id);
  delete config.autoContinue.pending[id];
  for (const k of Object.keys(sb.order)) sb.order[k] = sb.order[k].filter((x) => x !== id);
  saveConfig();
}

/** Кэш списка моделей. */
export function setModels(models) {
  config.models = models;
  saveConfig();
}
