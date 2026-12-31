// Главный процесс Electron: окно, связь с интерфейсом (IPC), уведомления,
// вход в аккаунты, опрос лимитов, страж сети, встроенный браузер.
import { app, BrowserWindow, ipcMain, dialog, shell, nativeTheme, Notification, powerMonitor, clipboard, nativeImage } from 'electron';
import fs from 'node:fs';
import { execFile } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { APP_DIR, HOME, INSTALLED_EXE, APP_USER_MODEL_ID, CLI_EXE, buildChildEnv } from './env.mjs';
import { searchSessionsText, findUserRecord } from './search.mjs';
import { ClaudeWebPane } from './claudeweb.mjs';
import { readPlugins, pluginCommand } from './plugins.mjs';
import { query } from '@anthropic-ai/claude-agent-sdk';
import {
  loadConfig,
  getConfig,
  publicConfig,
  flushConfig,
  saveConfig,
  addApiKeyAccount,
  removeAccount,
  renameAccount,
  setAccountColor,
  setAccountEverywhere,
  setDefaults,
  setSessionPrefs,
  setAccountInfo,
  setLimits,
  setSidebar,
  forgetSession,
  getAccount,
  setReadOnly,
  setAutoContinue,
  setChapters,
  setInterrupted,
} from './config.mjs';
import {
  listAllSessions,
  loadSessionMessages,
  renameSession,
  setArchived,
  watchProjects,
  listSubagentLinks,
  loadSubagentMessages,
  detectForks,
  forkSession,
  trashSession,
  scanHolders,
  takeOverSession,
  PROJECTS_DIR,
  messageTimes,
  loadSessionLinear,
  sessionFiles,
  lastTurnState,
} from './sessions.mjs';
import { SessionManager } from './runner.mjs';
import { readProfile, removeAccountDir, sessionToken, apiKeyFor } from './auth.mjs';
import { UsagePoller } from './usage.mjs';
import { checkNow, getNetState, onNetChange, setBlockedCountries, setTranslator as setNetTranslator, ensureFresh as ensureFreshNet, netEvent, recheck as recheckNet } from './netguard.mjs';
import { BrowserPane, makeBrowserServer, makeArtifactServer, BROWSER_SAFE_TOOLS, SYSTEM_APPEND, artifacts } from './browser.mjs';
import { Scheduler } from './scheduler.mjs';
import { readDesktopSidebar, mergeDesktopSidebar, readDesktopForks, readDesktopStatus } from './desktop-import.mjs';
import { listDir, readFilePreview } from './files.mjs';
import { Terminals, runBang } from './terminal.mjs';
import { t } from './i18n.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');

// Данные Chromium (кэш, ключ шифрования, профиль встроенного браузера) — в ~/.claude-shell/electron,
// чтобы не зависеть от подмены %APPDATA% при запуске из-под десктопного Claude.
app.setPath('userData', path.join(APP_DIR, 'electron'));
app.setAppUserModelId(APP_USER_MODEL_ID);

// Аргументы для проверки: --open=<id сессии>, --capture=<png>, --capture-delay=<мс>, --quit-after-capture
const args = Object.fromEntries(
  process.argv
    .filter((a) => a.startsWith('--'))
    .map((a) => {
      const [k, ...v] = a.slice(2).split('=');
      return [k, v.length ? v.join('=') : true];
    }),
);
// --install-shortcut — служебный запуск из scripts/install-app.mjs: записать ярлык и выйти
const testRun = !!(args.capture || args.selftest || args['install-shortcut']);

// Журнал: ~/.claude-shell/main.log (перезаписывается при каждом запуске)
fs.mkdirSync(APP_DIR, { recursive: true });
const logStream = fs.createWriteStream(path.join(APP_DIR, testRun ? 'test.log' : 'main.log'), { flags: 'w' });
function log(s) {
  logStream.write(`[${new Date().toISOString()}] ${s}\n`);
}

/** @type {BrowserWindow | null} */
let win = null;
/** Заголовки сессий для уведомлений: id → название */
const titles = new Map();
/** Аккаунт, выбранный в окне сейчас (его лимиты опрашиваем чаще) */
let activeAccountId = 'cli';

// Второй запуск — просто показываем уже открытое окно. Проверочные и служебные запуски
// замок не трогают совсем: иначе открытое окно выпрыгивало бы на передний план.
if (!testRun && !app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
  });
}

/** Подписчики на события (их использует самопроверка). */
const taps = new Set();

/** Отправить событие в окно. */
function emit(ev) {
  if (win && !win.isDestroyed()) win.webContents.send('cs:event', ev);
  for (const tap of taps) tap(ev);
}

/** Снимок окна в PNG. */
async function capture(file) {
  if (!win) return;
  // Снимок скрытого окна иногда не удаётся (UnknownVizError) — это не должно ронять проверку
  try {
    const img = await win.webContents.capturePage();
    fs.writeFileSync(file, img.toPNG());
    log('captured ' + file);
  } catch (e) {
    log('capture skipped: ' + (e?.message ?? e));
  }
}

const pane = new BrowserPane({ getWin: () => win, emit, log });
// Режим «Чат»: claude.ai в окне (свой профиль у каждого аккаунта)
const web = new ClaudeWebPane({ getWin: () => win, emit, log });
// Терминалы справа (по одному на сессию)
const terminals = new Terminals(emit);

const manager = new SessionManager({
  emit,
  log,
  // Ответ готов, а окно не в фокусе — уведомление и мигание на панели задач
  notify(sessionId, result) {
    if (!win || win.isFocused()) return;
    const title = titles.get(sessionId) ?? t('Сессия');
    const failed = result?.is_error || (result?.subtype && result.subtype !== 'success');
    const n = new Notification({ title: failed ? t('Claude: ошибка') : t('Claude ответил'), body: title, silent: false });
    n.on('click', () => {
      win?.show();
      win?.focus();
      emit({ kind: 'open-session', sessionId });
    });
    n.show();
    win.flashFrame(true);
  },
  // Сессия упёрлась в лимит — автопродолжение после сброса
  onLimitHit: (session) => scheduler?.onLimitHit(session),
  // Каждому процессу сессии — свои MCP-серверы браузера и артефактов
  sessionExtras(session) {
    return {
      mcpServers: {
        // Свой браузер у каждой сессии: инструменты Claude этой сессии управляют её вкладкой
        browser: makeBrowserServer(pane.tab(session.sessionId)),
        artifacts: makeArtifactServer(pane.tab(session.sessionId), (r) => emit({ kind: 'artifact', sessionId: session.sessionId, artifact: r })),
      },
      allowedTools: BROWSER_SAFE_TOOLS,
      appendSystemPrompt: SYSTEM_APPEND,
    };
  },
});

// Лимиты всех аккаунтов: HTTP-опрос (текущий — раз в минуту, остальные — раз в 5 мин)
const poller = new UsagePoller({
  accounts: () => getConfig().accounts,
  activeAccountId: () => activeAccountId,
  visible: () => !!win && !win.isDestroyed() && win.isVisible() && !win.isMinimized(),
  save: (accountId, limits, info) => {
    setLimits(accountId, limits);
    emit({ kind: 'limits', accountId, limits: getConfig().limits[accountId] });
    if (info?.email || info?.loginExpiresAt) {
      setAccountInfo(accountId, { ...getConfig().accountInfo[accountId], ...info });
      emit({ kind: 'account-info', accountId, info: getConfig().accountInfo[accountId] });
    }
  },
  log,
});

// Автопродолжение после сброса лимита и задачи по расписанию
/** @type {Scheduler | null} */
let scheduler = null;
scheduler = new Scheduler({
  manager,
  poller,
  emit,
  log,
  sessionCwd: async (id) => (await listAllSessions()).find((s) => s.id === id)?.cwd,
});

// Цвета системной панели кнопок окна (свернуть/развернуть/закрыть) под тему
function overlayColors() {
  return nativeTheme.shouldUseDarkColors ? { color: '#191919', symbolColor: '#c8c8c8', height: 44 } : { color: '#ffffff', symbolColor: '#3d3d3d', height: 44 };
}

function createWindow() {
  const bounds = getConfig().windowBounds ?? { width: 1320, height: 880 };
  win = new BrowserWindow({
    ...bounds,
    minWidth: 760,
    minHeight: 520,
    show: false,
    title: 'Claude Shell',
    icon: path.join(ROOT, 'assets', 'icon.png'),
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#191919' : '#ffffff',
    // Своя шапка, как у десктопного Claude: системные кнопки поверх нашего заголовка
    titleBarStyle: 'hidden',
    titleBarOverlay: overlayColors(),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      spellcheck: false,
      // Окно свёрнуто или скрыто — ответ всё равно должен дорисовываться
      backgroundThrottling: false,
    },
  });
  if (getConfig().windowMaximized) win.maximize();

  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) win.loadURL(devUrl);
  // --lang=en|ru — язык интерфейса для проверочного запуска (без записи в настройки окна)
  else win.loadFile(path.join(ROOT, 'dist', 'index.html'), typeof args.lang === 'string' ? { query: { lang: args.lang } } : undefined);

  win.once('ready-to-show', () => {
    if (!testRun || args.show) win?.show();
  });
  win.on('focus', () => {
    win?.flashFrame(false);
    poller.onFocus();
    emit({ kind: 'focus' });
    // Висит «Нет связи» — вернулся к окну, значит, мог уже починить сеть: проверить сразу
    netEvent({ onlyIfBad: true });
  });
  applyAppDetails();

  // Ссылки из ответов открываем в браузере, а не внутри окна
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (url !== win?.webContents.getURL()) {
      e.preventDefault();
      if (/^https?:/i.test(url)) shell.openExternal(url);
    }
  });

  // Запоминаем размер и положение окна
  win.on('close', () => {
    if (!win) return;
    const cfg = getConfig();
    cfg.windowMaximized = win.isMaximized();
    if (!win.isMaximized() && !win.isMinimized()) cfg.windowBounds = win.getBounds();
    saveConfig();
  });
  win.on('closed', () => (win = null));

  // Снимок окна для проверки без участия пользователя
  if (args.capture) {
    win.webContents.once('did-finish-load', () => {
      setTimeout(async () => {
        // --click=<css> — перед снимком кликнуть по элементу (например, открыть карточку лимитов)
        if (typeof args.click === 'string') await win?.webContents.executeJavaScript(`document.querySelector(${JSON.stringify(args.click)})?.click()`).catch(() => {});
        // --right-click=<css> — настоящий правый клик по середине элемента (меню полей ввода
        // появляется только от настоящего ввода, синтетическое событие из JS его не вызывает)
        if (typeof args['right-click'] === 'string' && win) {
          const at = await win.webContents
            .executeJavaScript(`(() => { const el = document.querySelector(${JSON.stringify(args['right-click'])}); if (!el) return null; el.focus?.(); const b = el.getBoundingClientRect(); return { x: Math.round(b.left + 40), y: Math.round(b.top + b.height / 2) }; })()`)
            .catch(() => null);
          if (at) {
            win.webContents.sendInputEvent({ type: 'mouseDown', x: at.x, y: at.y, button: 'right', clickCount: 1 });
            win.webContents.sendInputEvent({ type: 'mouseUp', x: at.x, y: at.y, button: 'right', clickCount: 1 });
          }
        }
        await new Promise((r) => setTimeout(r, 600));
        // --eval=<js> — записать в журнал результат выражения (проверка по DOM)
        // --eval-file=<js> — то же, но сценарий из файла (длинный JS в командной строке ломается на кавычках)
        const code = typeof args['eval-file'] === 'string' ? fs.readFileSync(args['eval-file'], 'utf8') : typeof args.eval === 'string' ? args.eval : null;
        if (code) log('eval: ' + JSON.stringify(await win?.webContents.executeJavaScript(code).catch((e) => 'ERR ' + e)));
        await capture(String(args.capture)).catch((e) => log('capture failed: ' + e));
        if (args['quit-after-capture']) app.quit();
      }, Number(args['capture-delay'] ?? 2500));
    });
  }

  // Самопроверка живого цикла (см. selftest.mjs)
  if (args.selftest) {
    win.webContents.once('did-finish-load', async () => {
      const { runSelftest } = await import('./selftest.mjs');
      await runSelftest({ manager, emit, taps, capture, log, outDir: String(args.selftest), getWin: () => win, pane });
      app.quit();
    });
  }

  win.webContents.on('console-message', (e) => {
    if (e.level === 'warning' || e.level === 'error') log(`[renderer ${e.level}] ${e.message}`);
  });
  win.webContents.on('render-process-gone', (_e, d) => log('renderer gone: ' + JSON.stringify(d)));
  // Правый клик в поле ввода (вставить, вырезать…), по выделенному тексту, ссылке или картинке.
  // Своих меню окно не отменяет только здесь: у сессий, групп и т. п. оно рисует свои и гасит событие.
  // Само меню рисует окно (в стиле приложения), а что доступно — говорит Chromium (editFlags)
  win.webContents.on('context-menu', (_e, p) => {
    const image = p.mediaType === 'image' && !!p.srcURL;
    if (!p.isEditable && !p.selectionText && !p.linkURL && !image) return;
    emit({
      kind: 'edit-menu',
      x: p.x,
      y: p.y,
      editable: p.isEditable,
      selection: !!p.selectionText,
      link: p.linkURL || '',
      image,
      flags: p.editFlags,
    });
  });
}

nativeTheme.on('updated', () => {
  if (win && !win.isDestroyed()) win.setTitleBarOverlay(overlayColors());
});

// ───────────── IPC: вызовы из окна ─────────────

/** Обёртка: ошибки обработчиков пишем в журнал и отдаём окну как { error }. */
function handle(channel, fn) {
  ipcMain.handle(channel, async (_e, ...a) => {
    try {
      return await fn(...a);
    } catch (e) {
      log(`${channel} failed: ${e?.stack ?? e}`);
      return { error: String(e?.message ?? e) };
    }
  });
}

handle('cs:startup', () => ({ openSessionId: typeof args.open === 'string' ? args.open : null }));

// Список сессий + форки: у ветки поле forkOf — id исходной сессии;
// desk — значок «что нового» из десктопа (ход там кончился лимитом, ошибкой, ждёт тебя…)
handle('cs:list', async () => {
  const list = await listAllSessions();
  for (const s of list) titles.set(s.id, s.title);
  const ids = new Set(list.map((s) => s.id));
  // Связи веток из трёх источников, по убыванию надёжности: созданные в приложении,
  // записанные самим десктопом, угаданные по общему началу переписки (их ищем в фоне)
  const forks = mergeForks(
    [getConfig().sidebar.forkParent, readDesktopForks(), detectForks(list, () => emit({ kind: 'sessions-changed' }))],
    ids,
  );
  const desk = readDesktopStatus();
  const files = sessionFiles();
  const weekAgo = Date.now() - 7 * 86_400_000;
  return list.map((s) => {
    const out = forks[s.id] ? { ...s, forkOf: forks[s.id] } : { ...s };
    const d = desk[s.id];
    const file = files.get(s.id);
    const turn = file ? lastTurnState(file) : null;
    // Время для сортировки и «изменена…» — последней настоящей реплики, а не файла: переименование,
    // служебные записи CLI (стоимость, режим) файл трогают, но сессию не меняют
    if (turn?.lastAt) out.lastModified = turn.lastAt;
    // Последний ход оборвался лимитом или ошибкой — отметка держится, пока сессию не продолжат
    // (даже если её уже открывали), но не для давно брошенных: за 14 дней
    if (turn?.errKind && turn.errAt > Date.now() - 14 * 86_400_000) out.lastErr = { kind: turn.errKind, at: turn.errAt };
    if (turn?.errKind && turn.errAt > weekAgo && turn.errAt > (d?.focusedAt ?? 0)) {
      // Последний ход оборвался лимитом/ошибкой (где угодно), а в десктопе с тех пор не открывали
      out.desk = { kind: turn.errKind, at: turn.errAt };
    } else if (d?.kind && d.at && !turn?.errKind && (turn?.lastAt ?? 0) <= d.at + 120_000) {
      // Значок десктопа («готово», «ждёт тебя»), если переписку с тех пор не продолжали.
      // Запас 2 минуты: десктоп ставит время конца хода чуть раньше последней записи.
      out.desk = { kind: d.kind, at: d.at };
    }
    return out;
  });
});

/**
 * Свести связи «ветка → родитель» из нескольких источников: более надёжный источник
 * побеждает, связь на несуществующую сессию отбрасывается, а связь, которая замкнула бы
 * кольцо (A под B, B под A), — тоже: иначе дерево в боковой панели зациклится.
 * @param {Record<string, string>[]} layers от самого надёжного к наименее
 * @param {Set<string>} ids
 */
function mergeForks(layers, ids) {
  /** @type {Record<string, string>} */
  const out = {};
  const ancestorOf = (node, target) => {
    const seen = new Set();
    for (let x = node; x && !seen.has(x); x = out[x]) {
      if (x === target) return true;
      seen.add(x);
    }
    return false;
  };
  for (const layer of layers) {
    for (const [child, parent] of Object.entries(layer ?? {})) {
      if (out[child] || child === parent || !ids.has(child) || !ids.has(parent)) continue;
      if (ancestorOf(parent, child)) continue; // кольцо
      out[child] = parent;
    }
  }
  return out;
}
// История подряд, как в десктопе (запасной путь — цепочка SDK)
handle('cs:load', async (id) => {
  try {
    return await loadSessionLinear(id, getConfig().hiddenBranches?.[id] ?? []);
  } catch (e) {
    log('linear load failed, fallback to SDK: ' + (e?.message ?? e));
    return loadSessionMessages(id);
  }
});
// «Отмотать сюда»: переписку и/или файлы к моменту перед сообщением
handle('cs:rewind', (payload, target, parent, mode) => manager.rewind(payload, target, parent, mode));
handle('cs:subagent', async (sessionId, toolUseId) => {
  const agentId = listSubagentLinks(sessionId)[toolUseId];
  return agentId ? loadSubagentMessages(sessionId, agentId) : [];
});
handle('cs:rename', async (id, title) => {
  await renameSession(id, title);
  titles.set(id, title);
  return true;
});
handle('cs:archive', async (id, archived) => {
  if (archived) await manager.stop(id);
  await setArchived(id, archived);
  return true;
});
// Удалить сессию: процесс закрываем, файлы — в Корзину Windows
handle('cs:delete-session', async (id) => {
  await manager.stop(id);
  await trashSession(id);
  forgetSession(id);
  return true;
});
// Ответвить (форк): новая сессия с копией переписки, висит под исходной
handle('cs:fork-session', async (id, upToMessageId, title) => {
  const newId = await forkSession(id, title || undefined, upToMessageId);
  const sb = getConfig().sidebar;
  setSidebar({ ...sb, forkParent: { ...sb.forkParent, [newId]: id } });
  const prefs = getConfig().sessionPrefs[id];
  if (prefs) setSessionPrefs(newId, prefs);
  return { id: newId };
});
// Время сообщений (в истории SDK его нет — берём из .jsonl)
handle('cs:message-times', (id) => messageTimes(id));
handle('cs:set-chapters', (id, list) => {
  setChapters(id, list);
  return true;
});

/**
 * Придумать название сессии (как делает сам Claude Code — маленькой моделью):
 * начало и конец переписки → Haiku → 2–6 слов. Без инструментов, сессия не сохраняется.
 */
handle('cs:generate-title', async (id) => {
  const net = await ensureFreshNet();
  if (!net.ok) throw new Error(t('Нет связи с Claude — название придумать не получится'));
  const msgs = await loadSessionMessages(id);
  const textOf = (m) => {
    const c = m.message?.content;
    if (typeof c === 'string') return c;
    if (!Array.isArray(c)) return '';
    return c.map((b) => (b?.type === 'text' ? b.text : '')).join(' ');
  };
  const lines = msgs
    .filter((m) => m.type === 'user' || m.type === 'assistant')
    .map((m) => `${m.type === 'user' ? 'Пользователь' : 'Claude'}: ${textOf(m).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 600)}`)
    .filter((l) => l.length > 14);
  const excerpt = [...lines.slice(0, 6), ...(lines.length > 10 ? ['…'] : []), ...lines.slice(-4)].join('\n').slice(0, 6000);
  const cfg = getConfig();
  const account = getAccount(cfg.sessionPrefs[id]?.accountId ?? cfg.defaultAccountId);
  const token = await sessionToken(account);
  const q = query({
    prompt: `Придумай короткое название (2–6 слов) для этой переписки с ИИ-помощником. Язык — как в переписке. Ответь только названием, без кавычек и точки в конце.\n\n${excerpt}`,
    options: {
      model: 'haiku',
      maxTurns: 1,
      persistSession: false,
      settingSources: [],
      cwd: APP_DIR,
      env: buildChildEnv(token, undefined, apiKeyFor(account)),
      canUseTool: async () => ({ behavior: 'deny', message: 'Инструменты не нужны' }),
    },
  });
  let title = '';
  for await (const m of q) if (m.type === 'result' && m.subtype === 'success') title = String(m.result ?? '');
  title = title.split('\n')[0].replace(/^["«']|["»'.]$/g, '').trim().slice(0, 80);
  if (!title) throw new Error(t('Не удалось придумать название'));
  return { title };
});

handle('cs:set-sidebar', (sb) => {
  setSidebar(sb);
  return true;
});
// Кто ещё держит сессии (десктоп, Warp, claude --bg): { id сессии → [{ pid, where }] }
handle('cs:holders', () => scanHolders());
// Пункт меню правого клика: правка в поле (через webContents — работает в любом поле и с картинками
// из буфера), копирование ссылки, картинки, открытие ссылки
handle('cs:edit-action', (action, arg, x, y) => {
  const wc = win?.webContents;
  if (!wc) return false;
  if (action === 'undo') wc.undo();
  else if (action === 'redo') wc.redo();
  else if (action === 'cut') wc.cut();
  else if (action === 'copy') wc.copy();
  else if (action === 'paste') wc.paste();
  else if (action === 'delete') wc.delete();
  else if (action === 'selectAll') wc.selectAll();
  else if (action === 'copyLink' && typeof arg === 'string') clipboard.writeText(arg);
  else if (action === 'openLink' && /^https?:/i.test(String(arg))) shell.openExternal(String(arg));
  else if (action === 'copyImage' && Number.isFinite(x) && Number.isFinite(y)) wc.copyImageAt(x, y);
  else return false;
  return true;
});

// Микрофон в поле ввода: голосовой ввод Windows (Win+H) — печатает туда, где стоит курсор
// (окно перед этим ставит фокус в поле). Нажатие Win+H — через user32 keybd_event.
handle('cs:dictate', () => {
  const ps =
    "Add-Type -Namespace CS -Name Keys -MemberDefinition '[DllImport(\"user32.dll\")] public static extern void keybd_event(byte b, byte s, int f, int e);';" +
    '[CS.Keys]::keybd_event(0x5B,0,0,0);[CS.Keys]::keybd_event(0x48,0,0,0);[CS.Keys]::keybd_event(0x48,0,2,0);[CS.Keys]::keybd_event(0x5B,0,2,0)';
  return new Promise((resolve) => execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { windowsHide: true, timeout: 10_000 }, (err) => resolve(err ? { error: String(err.message) } : true)));
});

// Кнопка необязательного модуля в шапке боковой панели
handle('cs:extra-action', async (id) => {
  const b = extras.buttons.find((x) => x.id === id);
  if (!b) return false;
  await b.run();
  return true;
});
// «Забрать сюда»: закрыть чужие процессы сессии (десктоп, терминал), чтобы писать здесь без второй ветки
handle('cs:take-over', async (id) => {
  const r = await takeOverSession(id);
  log(`take-over ${id}: closed ${r.closed.map((h) => h.pid).join(',') || '-'}, left ${r.left.map((h) => h.pid).join(',') || '-'}`);
  return r;
});

// Поиск по тексту всех сессий (поле поиска в боковой панели). Новый запрос обрывает предыдущий:
// тот возвращает { cancelled: true }, и окно его ответ не показывает.
/** @type {{ killed: boolean, kill?: () => void } | null} */
let searchToken = null;
// Настоящий uuid только что отправленной реплики (окно знает её как «local-…») — по тексту в файле
handle('cs:resolve-user', async (sessionId, text) => {
  const file = sessionFiles().get(String(sessionId));
  if (!file) return null;
  return findUserRecord({ rgExe: CLI_EXE, file, text: String(text ?? '') });
});

handle('cs:search-text', async (q, reqId) => {
  if (searchToken) {
    searchToken.killed = true;
    searchToken.kill?.();
  }
  const token = (searchToken = { killed: false });
  // Результаты по ходу поиска — окну пачками раз в 150 мс (не на каждый файл)
  /** @type {Map<string, any>} */
  const batch = new Map();
  let timer = /** @type {NodeJS.Timeout | null} */ (null);
  const flush = () => {
    timer = null;
    if (!batch.size || token.killed) return;
    emit({ kind: 'search-progress', reqId, hits: [...batch.values()] });
    batch.clear();
  };
  const onHit = (h) => {
    batch.set(h.sessionId, { ...h, dialog: [...h.dialog] });
    if (!timer) timer = setTimeout(flush, 150);
  };
  try {
    const r = await searchSessionsText({ query: String(q ?? ''), rgExe: CLI_EXE, projectsDir: PROJECTS_DIR, token, onHit });
    if (timer) clearTimeout(timer);
    flush();
    log(`search «${String(q).slice(0, 40)}»: ${r.hits.length} sessions, ${r.ms} ms${r.cancelled ? ' (cancelled)' : ''}`);
    return r;
  } finally {
    if (searchToken === token) searchToken = null;
  }
});

handle('cs:config', () => ({
  ...publicConfig(),
  live: manager.states(),
  pending: manager.pendingList(),
  queue: manager.queueList(),
  net: getNetState(),
  // Что умеет эта сборка: вход через claude.ai есть, только если подключён модуль extras
  features: {
    claudeaiLogin: !!extras.features.claudeaiLogin,
    headerButtons: extras.buttons.map(({ id, title, svg, image }) => ({ id, title, svg, image: image ? imageDataUrl(image) : undefined })),
  },
}));
handle('cs:clear-interrupted', (id) => {
  setInterrupted([], [id]);
  return true;
});
handle('cs:set-defaults', (partial) => {
  setDefaults(partial);
  return true;
});
handle('cs:session-prefs', (id, partial) => {
  setSessionPrefs(id, partial);
  return true;
});

// ───────────── Аккаунты ─────────────

// Вход через claude.ai (cs:login-* и аккаунты по токену setup-token) — в необязательном модуле
// electron/extras/claudeai-login.mjs: он регистрирует свои обработчики при запуске (см. ниже).
// Без него приложение работает с логином самого Claude Code и с аккаунтами по API-ключу.

handle('cs:account-add-apikey', (name, key) => ({ id: addApiKeyAccount(name, key) }));
handle('cs:account-remove', (id) => {
  const acc = removeAccount(id);
  if (acc) removeAccountDir(acc);
  return true;
});
handle('cs:account-color', (id, color) => setAccountColor(id, color));
// Выбор аккаунта под полем ввода — для всех сессий сразу
handle('cs:account-everywhere', (id) => setAccountEverywhere(id));
handle('cs:account-rename', (id, name) => {
  renameAccount(id, name);
  return true;
});
handle('cs:account-refresh', async (id) => {
  const acc = getAccount(id);
  await poller.poll(acc);
  return { info: getConfig().accountInfo[acc.id], limits: getConfig().limits[acc.id] };
});
handle('cs:active-account', (id) => {
  if (id !== activeAccountId) {
    activeAccountId = id;
    poller.tick(false, 30_000);
  }
  return true;
});

// ───────────── Связь ─────────────

handle('cs:net-check', () => recheckNet());
handle('cs:cancel-queued', (localId) => manager.cancelQueued(localId));

handle('cs:pick-folder', async (defaultPath) => {
  if (!win) return null;
  const r = await dialog.showOpenDialog(win, { defaultPath, properties: ['openDirectory'] });
  return r.canceled ? null : r.filePaths[0];
});

handle('cs:send', (payload) => {
  if (payload.title) titles.set(payload.sessionId, payload.title);
  return manager.send(payload);
});
handle('cs:interrupt', (id) => manager.interrupt(id));
// Remote Control: продолжить сессию с телефона / claude.ai (payload — как у отправки, без текста)
handle('cs:remote-control', (payload, enabled, name) => manager.remoteControl(payload, enabled, name));
// Сохранить текст в файл через окно «Сохранить как» (экспорт переписки)
handle('cs:save-text', async (defaultName, text) => {
  if (!win) return null;
  const r = await dialog.showSaveDialog(win, { defaultPath: path.join(app.getPath('documents'), defaultName), filters: [{ name: 'Markdown', extensions: ['md'] }] });
  if (r.canceled || !r.filePath) return null;
  fs.writeFileSync(r.filePath, text, 'utf8');
  return r.filePath;
});
handle('cs:stop', (id) => manager.stop(id));
handle('cs:set-mode', (id, mode) => manager.get(id)?.setPermissionMode(mode));
handle('cs:set-model', (id, model) => manager.get(id)?.setModel(model));
handle('cs:set-effort', (id, effort) => manager.get(id)?.setEffort(effort));
handle('cs:set-active', (id, adopt) => {
  // Панель браузера показывает вкладку открытой сессии
  pane.setActiveKey(id ?? 'none', !!adopt);
  return manager.setActive(id);
});
handle('cs:permission-reply', (reply) => manager.answerPermission(reply));

// ───────────── Встроенный браузер ─────────────

handle('cs:browser-open', (open) => pane.setOpen(!!open));
handle('cs:browser-bounds', (b) => pane.setBounds(b));
handle('cs:browser-occlude', (v) => {
  // Диалог окна поверх — прячем и браузер справа, и claude.ai (нативные виды рисуются поверх всего)
  pane.setOccluded(!!v);
  web.setOccluded(!!v);
});
// Режим «Чат» открыт — браузер справа спрятан (своим флагом: закрытие диалога его не вернёт)
handle('cs:browser-suspend', (v) => pane.setSuspended(!!v));
// Режим «Чат»: claude.ai аккаунта accountId (url — /artifacts, /projects …)
handle('cs:web-show', (accountId, url) => web.show(accountId, url));
handle('cs:web-hide', () => web.hide());
handle('cs:web-bounds', (b) => web.setBounds(b));
handle('cs:web-cmd', (c) => web.cmd(c));
// Страница «Плагины»: всё с диска (кэши Claude Code); действия — официальным CLI
handle('cs:plugins', () => readPlugins(HOME));
handle('cs:plugin-cmd', async (action, arg) => {
  const r = await pluginCommand(CLI_EXE, action, arg, process.env);
  log(`plugin ${action} ${arg}: ${'error' in r ? 'error' : 'ok'}`);
  return r;
});
handle('cs:browser-nav', (url) => pane.navigate(url));
handle('cs:browser-cmd', (cmd) => {
  const wc = pane.view?.webContents;
  if (!wc || wc.isDestroyed()) return false;
  if (cmd === 'back') wc.navigationHistory.goBack();
  if (cmd === 'forward') wc.navigationHistory.goForward();
  if (cmd === 'reload') wc.reload();
  if (cmd === 'external' && /^https?:/i.test(wc.getURL())) shell.openExternal(wc.getURL());
  return true;
});
handle('cs:artifacts', () => artifacts.list());

// ───────────── Группы из десктопа, автопродолжение, задачи, файлы ─────────────

/** Взять группы и закреплённые сессии из десктопного Claude (влить в свои). */
function importDesktop() {
  const desk = readDesktopSidebar();
  if (!desk) return { error: t('Не нашёл настроек десктопного Claude') };
  setSidebar(mergeDesktopSidebar(getConfig().sidebar, desk));
  return { groups: desk.groups.length, pinned: desk.pinned.length, sessions: Object.keys(desk.member).length };
}
handle('cs:import-desktop', () => {
  const r = importDesktop();
  emit({ kind: 'config-changed' });
  return r;
});

handle('cs:auto-continue', (sessionId, on) => {
  const live = manager.get(sessionId);
  const cfg = getConfig();
  const accountId = live?.accountId ?? cfg.sessionPrefs[sessionId]?.accountId ?? cfg.defaultAccountId;
  const lim = cfg.limits[accountId] ?? {};
  scheduler?.setPending(sessionId, on, { accountId, resetsAt: lim.rejected?.resetsAt ?? lim.fiveHour?.resetsAt ?? Date.now(), cwd: live?.cwd });
  return true;
});
handle('cs:auto-continue-settings', (partial) => {
  setAutoContinue(partial);
  return true;
});
handle('cs:tasks-save', (tasks) => scheduler?.saveTasks(tasks));
handle('cs:task-run', (id) => scheduler?.runTask(id));

handle('cs:list-dir', (dir) => listDir(dir));
// Терминал: открыть/подключиться, ввод, размер, закрыть
handle('cs:pty-open', (id, cwd, cols, rows) => terminals.open(id, cwd, cols, rows));
ipcMain.on('cs:pty-write', (_e, id, data) => terminals.write(id, data));
ipcMain.on('cs:pty-resize', (_e, id, cols, rows) => terminals.resize(id, cols, rows));
handle('cs:pty-kill', (id) => terminals.kill(id));
// Команда «!» в поле ввода — выполнить в папке сессии
handle('cs:run-bang', (cwd, command) => runBang(cwd, command));
handle('cs:read-file', (file) => readFilePreview(file));

/** Применить обновление: перезагрузить окно (изменился интерфейс) или перезапустить приложение. */
handle('cs:apply-update', (restart) => {
  if (restart) {
    // Запущены из папки разработки, а приложение уже установлено — перезапуск сразу в него
    // (своё имя и значок на панели задач). Иначе — тот же exe с теми же аргументами.
    if (path.resolve(process.execPath) !== path.resolve(INSTALLED_EXE) && fs.existsSync(INSTALLED_EXE)) app.relaunch({ execPath: INSTALLED_EXE, args: [] });
    else app.relaunch();
    app.quit();
  } else win?.webContents.reloadIgnoringCache();
  return true;
});

/**
 * Слежка за собственными файлами: после `npm run build` (dist) или правки electron/*.mjs
 * окно показывает плашку «Обновление готово». Работает на событиях ОС, без опроса.
 *
 * Событие ОС — ещё не правка: Windows сообщает и о простом чтении файла (время последнего
 * доступа — включено по умолчанию), и о смене атрибутов (резервное копирование, антивирус,
 * grep по исходникам). Поэтому сверяем время изменения и размер с тем, что было при запуске:
 * не поменялись — файл только прочитали, плашку не показываем.
 */
function watchSelf() {
  let mainChanged = false;
  let uiChanged = false;
  let timer = /** @type {NodeJS.Timeout | null} */ (null);
  /** Отпечаток файла: время изменения и размер ('' — файла нет). */
  const stamp = (rel) => {
    try {
      const st = fs.statSync(path.join(ROOT, rel));
      return `${st.mtimeMs}:${st.size}`;
    } catch {
      return '';
    }
  };
  /** @type {Map<string, string>} отпечатки на момент запуска (или последней замеченной правки) */
  const known = new Map();
  const relevant = (f) => (f.startsWith('electron/') && /\.(mjs|cjs)$/.test(f)) || f === 'dist/index.html';
  const scan = (dir) => {
    let names = [];
    try {
      names = fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true });
    } catch {
      return;
    }
    for (const d of names) {
      const rel = `${dir}/${d.name}`;
      if (d.isDirectory()) scan(rel);
      else if (relevant(rel)) known.set(rel, stamp(rel));
    }
  };
  scan('electron');
  known.set('dist/index.html', stamp('dist/index.html'));
  try {
    fs.watch(ROOT, { recursive: true }, (_e, file) => {
      const f = String(file ?? '').replace(/\\/g, '/');
      if (!relevant(f)) return;
      const now = stamp(f);
      if (known.get(f) === now) return; // только прочитали — содержимое то же
      known.set(f, now);
      if (f === 'dist/index.html') uiChanged = true;
      else mainChanged = true;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => emit({ kind: 'update-ready', restart: mainChanged, ui: uiChanged }), 1500);
    });
  } catch (e) {
    log('watchSelf: ' + e);
  }
}

// Открыть файл/папку из ответа (относительный путь — от папки сессии)
handle('cs:open-path', async (cwd, target) => {
  const clean = String(target).replace(/:\d+(:\d+)?$/, '').replace(/^file:\/\/\/?/i, '');
  const full = path.isAbsolute(clean) ? clean : path.join(cwd || '', clean);
  const err = await shell.openPath(full);
  return err ? { error: err } : true;
});
handle('cs:open-external', (url) => {
  if (/^https?:/i.test(url)) shell.openExternal(url);
  return true;
});

// ───────────── Жизненный цикл ─────────────

/** Чем запускать приложение: установленный «Claude Shell.exe», а пока его нет — electron.exe с папкой. */
function launchTarget() {
  if (fs.existsSync(INSTALLED_EXE)) return { target: INSTALLED_EXE, args: '', icon: INSTALLED_EXE };
  return { target: process.execPath, args: `"${ROOT}"`, icon: path.join(ROOT, 'assets', 'icon.ico') };
}

/**
 * Ярлык в меню «Пуск» (Программы): по нему Windows находит приложение в поиске и даёт его
 * закрепить. Ведёт на установленный «Claude Shell.exe» (scripts/install-app.mjs), а пока его
 * нет — на electron.exe с папкой приложения. AppUserModelID — тот же, что у окна, иначе
 * значок на панели задач и уведомления двоятся. Путь «Пуска» — от домашней папки, не из
 * %APPDATA% (под десктопным Claude он подменяется).
 */
function ensureStartMenuShortcut() {
  const lnk = path.join(HOME, 'AppData', 'Roaming', 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Claude Shell.lnk');
  const t = launchTarget();
  const want = { target: t.target, args: t.args, cwd: ROOT, icon: t.icon, iconIndex: 0, appUserModelId: APP_USER_MODEL_ID, description: 'Оболочка над Claude Code' };
  try {
    const cur = fs.existsSync(lnk) ? shell.readShortcutLink(lnk) : null;
    if (cur && cur.target === want.target && (cur.args ?? '') === want.args && cur.icon === want.icon && cur.appUserModelId === want.appUserModelId) return true;
    const ok = shell.writeShortcutLink(lnk, cur ? 'replace' : 'create', want);
    log(`start menu shortcut ${ok ? 'written' : 'NOT written'}: ${lnk} → ${want.target}`);
    return ok;
  } catch (e) {
    log('start menu shortcut failed: ' + e);
    return false;
  }
}

/**
 * Сведения окна для панели задач: «Закрепить» запоминает именно эту команду запуска
 * и это имя — а не голый electron.exe (из-за него раньше закреплялся «Electron»).
 */
function applyAppDetails() {
  if (process.platform !== 'win32' || !win) return;
  const t = launchTarget();
  try {
    win.setAppDetails({
      appId: APP_USER_MODEL_ID,
      appIconPath: t.icon,
      appIconIndex: 0,
      relaunchCommand: t.args ? `"${t.target}" ${t.args}` : `"${t.target}"`,
      relaunchDisplayName: 'Claude Shell',
    });
  } catch (e) {
    log('setAppDetails failed: ' + e);
  }
}

// ───────────── Необязательные модули (папка electron/extras, не в репозитории) ─────────────

// Каждый .mjs в electron/extras, который отдаёт register(ctx), подключается при запуске.
// Модуль может объявить features (что он добавляет — например, { claudeaiLogin: true }:
// окно тогда показывает вход через claude.ai) и вернуть { cancelAll } — его вызовут при выходе.
// Ещё модуль может отдать headerButtons — кнопки в шапке боковой панели, справа от «Claude Shell»:
//   export const headerButtons = [{ id, title: { ru, en }, svg: '<path …/>' (внутренность <svg 0 0 24 24>), run() }]
// Так вход через claude.ai и личные связки живут вне репозитория (см. README).

/** Подключённые модули и то, что они добавляют. */
const extras = {
  mods: /** @type {{ name: string, api: any }[]} */ ([]),
  features: /** @type {Record<string, boolean>} */ ({}),
  buttons: /** @type {{ id: string, title: any, svg: string, run: () => any }[]} */ ([]),
};

/** Значок кнопки модуля (свой .png/.ico программы) → data URL, 32×32 — чётко на 16 px и при масштабе 200 %. */
const iconCache = new Map();
function imageDataUrl(file) {
  if (!iconCache.has(file)) {
    let url = '';
    try {
      const img = nativeImage.createFromPath(file);
      if (!img.isEmpty()) url = img.resize({ width: 32, height: 32, quality: 'best' }).toDataURL();
    } catch {}
    iconCache.set(file, url);
  }
  return iconCache.get(file) || undefined;
}

/** Подключить модули из electron/extras (нет папки — ничего не делаем). */
async function loadExtras(ctx) {
  const dir = path.join(__dirname, 'extras');
  let files = [];
  try {
    files = fs.readdirSync(dir).filter((f) => f.endsWith('.mjs'));
  } catch {
    return;
  }
  for (const f of files) {
    const file = path.join(dir, f);
    // Только модули с register(): скрипты (например, проверочные) не трогаем — их импорт что-то запустил бы
    if (!/export\s+(async\s+)?function\s+register\b/.test(fs.readFileSync(file, 'utf8'))) continue;
    try {
      const mod = await import(pathToFileURL(file).href);
      const api = await mod.register(ctx);
      extras.mods.push({ name: f, api });
      Object.assign(extras.features, mod.features ?? {});
      for (const b of mod.headerButtons ?? []) if (b?.id && typeof b.run === 'function') extras.buttons.push(b);
    } catch (e) {
      log(`extra ${f} failed: ${e?.stack ?? e}`);
    }
  }
  log('extras: ' + (extras.mods.map((m) => m.name).join(', ') || '—'));
}

app.whenReady().then(async () => {
  // Служебный запуск установщика: только ярлык в «Пуске» на установленный exe — и выход
  if (args['install-shortcut']) {
    const ok = ensureStartMenuShortcut();
    app.exit(ok ? 0 : 1);
    return;
  }
  loadConfig();
  // Необязательные модули (electron/extras) — до окна: их обработчики должны быть готовы к его загрузке
  await loadExtras({ handle, emit, getAccount, pollAccount: (acc) => poller.poll(acc), home: HOME, netEvent, log, testRun });
  if (testRun) setReadOnly(true);
  else ensureStartMenuShortcut();
  // Первый запуск новой версии — группы и закреплённые как в десктопе
  if (!getConfig().sidebar.desktopImportedAt) {
    try {
      log('import desktop sidebar: ' + JSON.stringify(importDesktop()));
    } catch (e) {
      log('import desktop failed: ' + e);
    }
  }
  log('start, electron ' + process.versions.electron + ', exe ' + process.execPath);
  // Установленный exe собран из Electron той версии, что была в node_modules при установке.
  // Electron в папке разработки обновили — нативные модули (терминал) могут не загрузиться:
  // нужна переустановка (npm run install-app).
  try {
    const devVer = JSON.parse(fs.readFileSync(path.join(ROOT, 'node_modules', 'electron', 'package.json'), 'utf8')).version;
    if (devVer !== process.versions.electron) log(`WARNING: electron ${process.versions.electron} ≠ node_modules ${devVer} — запусти npm run install-app`);
  } catch {}
  setBlockedCountries(() => getConfig().blockedCountries);
  // Тексты о связи («Нет связи с серверами Claude») — на языке интерфейса
  setNetTranslator(t);
  // Тексты о проблемах со связью — на языке интерфейса (netguard сам i18n.mjs не импортирует)
  setNetTranslator(t);
  onNetChange((s) => emit({ kind: 'net', state: s }));
  activeAccountId = getConfig().defaultAccountId;
  // Почта, тариф и срок входа — прямо из файлов CLI, без запуска claude.exe
  for (const acc of getConfig().accounts) {
    // У токенов почты нет (раньше сюда по ошибке попадала почта логина терминала)
    if (acc.kind === 'token' && getConfig().accountInfo[acc.id]) delete getConfig().accountInfo[acc.id].email;
    const prof = readProfile(acc);
    if (prof.email || prof.loginExpiresAt) setAccountInfo(acc.id, { ...getConfig().accountInfo[acc.id], ...prof });
  }
  createWindow();
  // Папка проектов изменилась (новая сессия, ответ в терминале) — обновить список
  watchProjects(() => emit({ kind: 'sessions-changed' }));
  // --poll — опрашивать лимиты и в проверочном запуске
  if (!testRun || args.poll) {
    checkNow();
    poller.start();
  }
  if (!testRun) {
    // Проснулся компьютер или разблокировали экран — сеть могла смениться
    powerMonitor.on('resume', () => netEvent());
    powerMonitor.on('unlock-screen', () => netEvent());
  }
  if (!testRun) {
    scheduler?.start();
    watchSelf();
  }
});

let quitting = false;
app.on('before-quit', async (e) => {
  if (quitting) return;
  // Закрываем все процессы claude.exe, чтобы сессии освободились для десктопа/Warp
  e.preventDefault();
  quitting = true;
  // Кто сейчас отвечал — ответ оборвётся вместе с процессом: после запуска у сессии будет
  // плашка «Ответ прервался — Продолжить» (проверочные запуски конфиг не пишут)
  if (!testRun) {
    const running = manager.states().filter((s) => s.running).map((s) => s.sessionId);
    if (running.length) setInterrupted(running);
  }
  poller.stop();
  scheduler?.stop();
  terminals.killAll();
  for (const m of extras.mods) m.api?.cancelAll?.();
  try {
    await Promise.race([manager.closeAll(), new Promise((r) => setTimeout(r, 6000))]);
  } finally {
    flushConfig();
    app.quit();
  }
});

app.on('window-all-closed', () => app.quit());
