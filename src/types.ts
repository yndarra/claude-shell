// Общие типы интерфейса и описание моста window.api (см. electron/preload.cjs).

export type SessionInfo = {
  id: string;
  title: string;
  firstPrompt: string;
  cwd: string;
  lastModified: number;
  createdAt: number;
  fileSize: number;
  archived: boolean;
  gitBranch: string;
  /** Ветка (форк) какой сессии — висит под ней в боковой панели */
  forkOf?: string;
  /** Значок из десктопного Claude: ход там кончился лимитом/ошибкой, ждёт тебя или готов, а сессию ещё не открывали */
  desk?: { kind: UnseenKind; at: number };
  /** Последний ход оборвался лимитом или ошибкой — пока сессию не продолжат */
  lastErr?: { kind: 'limit' | 'error'; at: number };
};

/** Сообщение из истории или из живого потока CLI (форма как у Agent SDK). */
export type RawMsg = {
  /** Реплика выброшена прерыванием до начала ответа (восстановлена из записи очереди) */
  dropped?: boolean;
  type: string;
  subtype?: string;
  uuid?: string;
  message?: any;
  parent_tool_use_id?: string | null;
  [key: string]: any;
};

export type LiveState = {
  sessionId: string;
  alive: boolean;
  running: boolean;
  accountId: string;
  model: string;
  effort: string;
  permissionMode: string;
  cwd: string;
  /** Remote Control включён — ссылка на сессию в claude.ai/code */
  remoteUrl?: string | null;
};

export type PermissionRequest = {
  requestId: string;
  sessionId: string;
  toolName: string;
  input: any;
  title?: string;
  description?: string;
  displayName?: string;
  decisionReason?: string;
  blockedPath?: string;
  canAlwaysAllow: boolean;
  defaultToNo: boolean;
  toolUseID?: string;
};

export type LimitWindow = { utilization: number; resetsAt: number | null; status?: string };
export type Limits = {
  fiveHour?: LimitWindow;
  sevenDay?: LimitWindow;
  opusWeek?: LimitWindow;
  sonnetWeek?: LimitWindow;
  /** На что ушла неделя: Claude Code, чаты, … */
  breakdown?: { name: string; percent: number; ofLimit: number }[];
  extra?: { enabled: boolean; utilization: number | null; used: number | null; limit: number | null; currency: string | null };
  plan?: string;
  rejected?: { type?: string; resetsAt: number | null } | null;
  updatedAt?: number;
};

export type Account = { id: string; name: string; kind: 'cli' | 'oauth' | 'token' | 'apikey'; hasToken: boolean; /** Цвет кружка: «#rrggbb» или «linear-gradient(…)» */ color?: string };
export type AccountInfo = {
  email?: string;
  displayName?: string;
  plan?: string;
  organization?: string;
  loggedIn?: boolean;
  /** Когда вход истечёт без повторного входа (мс) */
  loginExpiresAt?: number | null;
  updatedAt?: number;
};
export type ModelOption = { value: string; displayName: string; description?: string; efforts?: string[] };
export type SessionPrefs = { accountId?: string; model?: string; effort?: string; permissionMode?: string };

/** Боковая панель: свои группы, участники, ручной порядок, форки, свёрнутые ветки. */
/**
 * Сортировка раздела: manual — свободная (перетаскиванием), recent — новые сверху,
 * oldest — старые сверху, alpha / alpha-desc — по алфавиту А→Я / Я→А.
 * 'recency' — старое значение (из десктопа), считается свободной.
 */
export type SortMode = 'manual' | 'recent' | 'oldest' | 'alpha' | 'alpha-desc';
export type SidebarGroup = { id: string; name: string; collapsed?: boolean; sortBy?: SortMode | 'recency' };
export type SidebarState = {
  groups: SidebarGroup[];
  member: Record<string, string>;
  order: Record<string, string[]>;
  forkParent: Record<string, string>;
  collapsed: Record<string, boolean>;
  /** Закреплённые сессии (раздел Pinned сверху), по порядку */
  pinned: string[];
  /** Свёрнутые разделы Pinned / Recents */
  pinnedCollapsed?: boolean;
  recentsCollapsed?: boolean;
  /** Свои названия «системных» разделов (удалить их нельзя, переименовать — можно) */
  pinnedName?: string;
  recentsName?: string;
  /** Сортировка Pinned (по умолчанию свободная) и Recents (по умолчанию новые сверху) */
  pinnedSort?: SortMode;
  recentsSort?: SortMode;
  /** Порядок разделов: '__pinned', id групп, '__recents' */
  sectionOrder?: string[];
  desktopImportedAt?: number;
};

/** Сессия ждёт сброса лимита, чтобы продолжить сама. */
export type AutoPending = { accountId: string; resetsAt: number | null; cwd?: string };
export type AutoContinue = { enabled: boolean; text: string; pending: Record<string, AutoPending> };

/** Задача по расписанию. */
export type TaskSchedule = { kind: 'daily' | 'weekdays' | 'weekly' | 'hourly'; time: string; day?: number; every?: number };
export type ScheduledTask = {
  id: string;
  name: string;
  prompt: string;
  cwd: string;
  accountId?: string;
  model?: string;
  effort?: string;
  permissionMode?: string;
  schedule: TaskSchedule;
  sessionMode: 'new' | 'same';
  sessionId?: string;
  enabled: boolean;
  createdAt?: number;
  lastRunAt?: number;
  nextRunAt?: number | null;
  lastResult?: string;
};

export type DirEntry = { name: string; path: string; dir: boolean; size: number; mtime: number; heavy: boolean };
export type FilePreview =
  | { kind: 'text'; size: number; text: string; truncated: boolean; ext: string }
  | { kind: 'image'; size: number; url: string }
  | { kind: 'binary' | 'big'; size: number };

/** Глава сессии — сообщение, закреплённое для быстрого перехода. */
export type Chapter = { uuid: string; title: string };
/** Slash-команда CLI (для подсказки при вводе «/»). */
export type SlashCommand = { name: string; description?: string; hint?: string };

/** Что нового в сессии с прошлого просмотра (значок вместо времени в боковой панели). */
export type UnseenKind = 'review' | 'done' | 'error' | 'limit' | 'waiting' | 'interrupted';

export type NetState = { ok: boolean | null; reason: '' | 'offline' | 'country'; country: string; checkedAt: number; error?: string };
export type QueueItem = { sessionId: string; localId: string; queuedAt: number };
export type Holder = { pid: number; where: string };
/** Что можно сделать в поле ввода (от Chromium, по правому клику) */
export type EditFlags = { canUndo: boolean; canRedo: boolean; canCut: boolean; canCopy: boolean; canPaste: boolean; canDelete: boolean; canSelectAll: boolean };
/** Совпадение поиска по тексту сессий: фрагменты переписки и (если там пусто) — «глубже» */
export type SearchHit = {
  sessionId: string;
  dialog: { role: 'user' | 'assistant'; snippet: string; uuid: string; at: number; /** что именно нашлось (для подсветки) */ hl?: string }[];
  dialogCount: number;
  /** Совпадений в командах, выводе инструментов, размышлениях, субагентах */
  deepCount: number;
  /** Совпавших строк больше, чем разобрали (числа — «не меньше») */
  more: boolean;
  deep?: { where: string; snippet: string; hl?: string };
  /** Найдено нестрого: слова по отдельности / с опечаткой */
  fuzzy?: boolean;
};
export type SearchResult = { hits: SearchHit[]; ms: number; cancelled?: boolean };
/** Кнопка в шапке боковой панели от необязательного модуля (electron/extras) */
/** Страница «Плагины» */
export type PluginInfo = {
  key: string;
  name: string;
  marketplace: string;
  description: string;
  category: string;
  author: string;
  homepage: string;
  installs: number;
  updated: number;
  parts: { skills: number; commands: number; agents: number; hooks: number; mcp: number };
};
export type PluginsData = {
  installed: { key: string; name: string; marketplace: string; version: string; installedAt: number; description: string; enabled: boolean }[];
  marketplaces: { name: string; count: number; repo: string; official: boolean }[];
  catalog: PluginInfo[];
  directory: { name: string; summary: string; publisher: string; repo: string; reviewed: boolean }[];
  skills: { name: string; description: string; source: string }[];
  connectors: { name: string; type: string; target: string }[];
};
export type HeaderButton = { id: string; title: string | { ru: string; en: string }; svg?: string; /** Свой значок программы (data URL) — вместо svg */ image?: string };
export type BrowserState = { open: boolean; url: string; title: string; loading: boolean; canBack: boolean; canForward: boolean };
/** Режим «Чат»: состояние встроенного claude.ai */
export type ClaudeWebState = { accountId: string; url: string; title: string; loading: boolean; canBack: boolean; canForward: boolean };
export type Artifact = { id: string; title: string; version: number; url: string; file?: string; updatedAt?: number };

export type PublicConfig = {
  accounts: Account[];
  defaultAccountId: string;
  lastCwd: string;
  model: string;
  effort: string;
  permissionMode: string;
  sessionPrefs: Record<string, SessionPrefs>;
  accountInfo: Record<string, AccountInfo>;
  limits: Record<string, Limits>;
  models: ModelOption[] | null;
  recentCwds: string[];
  home: string;
  sidebar: SidebarState;
  blockedCountries: string[];
  autoContinue: AutoContinue;
  tasks: ScheduledTask[];
  chapters: Record<string, Chapter[]>;
  commands: SlashCommand[];
  /** Ответы, оборванные выходом из приложения: { [sessionId]: когда } */
  interrupted?: Record<string, number>;
  /** Язык интерфейса и сообщений главного процесса */
  language?: 'ru' | 'en';
  live: LiveState[];
  /** Что умеет эта сборка: claudeaiLogin — подключён необязательный модуль входа через claude.ai;
   *  headerButtons — кнопки модулей в шапке боковой панели */
  features?: { claudeaiLogin?: boolean; headerButtons?: HeaderButton[] };
  pending: PermissionRequest[];
  queue: QueueItem[];
  net: NetState;
};

export type SendPayload = {
  sessionId: string;
  isNew: boolean;
  cwd: string;
  content: string | any[];
  accountId: string;
  model: string;
  effort: string;
  permissionMode: string;
  force?: boolean;
  title?: string;
  localId?: string;
};

export type SendResult =
  | { ok: true; sessionId: string }
  | { busy: Holder[] }
  | { queued: true; reason: string }
  | { error: string };

/** События из главного процесса. */
export type ShellEvent =
  | { kind: 'message'; sessionId: string; msg: RawMsg }
  | { kind: 'state'; state: LiveState }
  | { kind: 'permission'; request: PermissionRequest }
  | { kind: 'permission-cancel'; requestId: string; sessionId: string }
  | { kind: 'error'; sessionId: string; error: string }
  | { kind: 'moved'; from: string; to: string }
  | { kind: 'limits'; accountId: string; limits: Limits }
  | { kind: 'account-info'; accountId: string; info: AccountInfo }
  | { kind: 'models'; models: ModelOption[] }
  | { kind: 'sessions-changed' }
  | { kind: 'open-session'; sessionId: string }
  | { kind: 'net'; state: NetState }
  | { kind: 'queue'; items: QueueItem[] }
  | { kind: 'queue-sent'; sessionId: string; localId: string; result: SendResult }
  | { kind: 'login'; loginId: string; url?: string; done?: boolean; accountId?: string; email?: string; error?: string }
  | { kind: 'auth-error'; accountId: string; sessionId?: string; error?: string }
  | { kind: 'config-changed' }
  | { kind: 'focus' }
  | { kind: 'browser'; state: BrowserState }
  | { kind: 'claude-web'; state: ClaudeWebState }
  | { kind: 'search-progress'; reqId: number; hits: SearchHit[] }
  /** Ход начался не из окна (Remote Control) и закончился — перечитать сессию */
  | { kind: 'external-turn'; sessionId: string }
  | { kind: 'auto-continue'; pending: Record<string, AutoPending> }
  | { kind: 'injected'; sessionId: string; localId: string; content: string; reason: string; isNew?: boolean; cwd?: string; title?: string }
  | { kind: 'update-ready'; restart: boolean; ui: boolean }
  /** Правый клик в поле ввода, по выделению, ссылке или картинке — окно рисует меню */
  | { kind: 'edit-menu'; x: number; y: number; editable: boolean; selection: boolean; link: string; image: boolean; flags: EditFlags }
  | { kind: 'commands'; commands: SlashCommand[] }
  | { kind: 'pty-data'; id: string; data: string }
  | { kind: 'pty-exit'; id: string }
  | { kind: 'artifact'; sessionId: string; artifact: Artifact };

export type Api = {
  startup(): Promise<{ openSessionId: string | null }>;
  listSessions(): Promise<SessionInfo[]>;
  loadSession(id: string): Promise<RawMsg[] | { error: string }>;
  loadSubagent(sessionId: string, toolUseId: string): Promise<RawMsg[] | { error: string }>;
  renameSession(id: string, title: string): Promise<unknown>;
  archiveSession(id: string, archived: boolean): Promise<unknown>;
  deleteSession(id: string): Promise<true | { error: string }>;
  forkSession(id: string, upToMessageId?: string, title?: string): Promise<{ id: string } | { error: string }>;
  messageTimes(id: string): Promise<Record<string, number> | { error: string }>;
  setChapters(id: string, list: Chapter[]): Promise<unknown>;
  generateTitle(id: string): Promise<{ title: string } | { error: string }>;
  setSidebar(sb: SidebarState): Promise<unknown>;
  holders(): Promise<Record<string, Holder[]>>;
  /** Закрыть чужие процессы сессии (десктоп, терминал), чтобы продолжить её здесь */
  takeOver(id: string): Promise<{ closed: Holder[]; left: Holder[] } | { error: string }>;
  /** Поиск по тексту всех сессий */
  /** reqId — его несут события search-progress (результаты по ходу поиска) */
  searchText(query: string, reqId?: number): Promise<SearchResult | { error: string }>;
  /** Настоящий uuid реплики по её тексту (для только что отправленной «local-…») */
  resolveUser(id: string, text: string): Promise<{ uuid: string; parentUuid: string | null } | null | { error: string }>;
  /** Нажата кнопка модуля в шапке */
  extraAction(id: string): Promise<boolean | { error: string }>;
  /** Пункт меню правого клика: правка в поле, копирование ссылки/картинки, открыть ссылку */
  editAction(action: string, arg?: string, x?: number, y?: number): Promise<boolean | { error: string }>;
  /** Голосовой ввод Windows (Win+H) в поле с курсором */
  dictate(): Promise<boolean | { error: string }>;
  importDesktop(): Promise<{ groups: number; pinned: number; sessions: number } | { error: string }>;
  setAutoContinue(sessionId: string, on: boolean): Promise<unknown>;
  autoContinueSettings(partial: Partial<Pick<AutoContinue, 'enabled' | 'text'>>): Promise<unknown>;
  saveTasks(tasks: ScheduledTask[]): Promise<ScheduledTask[] | { error: string }>;
  runTask(id: string): Promise<unknown>;
  listDir(dir: string): Promise<DirEntry[] | { error: string }>;
  readFile(file: string): Promise<FilePreview | { error: string }>;
  applyUpdate(restart: boolean): Promise<unknown>;
  getConfig(): Promise<PublicConfig>;
  setDefaults(partial: Partial<Pick<PublicConfig, 'defaultAccountId' | 'model' | 'effort' | 'permissionMode' | 'lastCwd' | 'language'>>): Promise<unknown>;
  setSessionPrefs(id: string, partial: SessionPrefs): Promise<unknown>;
  loginStart(opts: { accountId?: string; email?: string }): Promise<{ loginId: string } | { error: string }>;
  loginCode(loginId: string, code: string): Promise<unknown>;
  loginCancel(loginId: string): Promise<unknown>;
  addAccount(name: string, token: string): Promise<{ id: string } | { error: string }>;
  addApiKeyAccount(name: string, key: string): Promise<{ id: string } | { error: string }>;
  removeAccount(id: string): Promise<unknown>;
  renameAccount(id: string, name: string): Promise<unknown>;
  setAccountColor(id: string, color: string): Promise<boolean | { error: string }>;
  /** Аккаунт для всех сессий (основной; свои аккаунты у сессий снимаются) */
  setAccountEverywhere(id: string): Promise<boolean | { error: string }>;
  refreshAccount(id: string): Promise<{ info?: AccountInfo; limits?: Limits } | { error: string }>;
  setActiveAccount(id: string): Promise<unknown>;
  pickFolder(defaultPath?: string): Promise<string | null>;
  netCheck(): Promise<NetState>;
  clearInterrupted(id: string): Promise<boolean>;
  cancelQueued(localId: string): Promise<boolean>;
  send(payload: SendPayload): Promise<SendResult>;
  interrupt(id: string): Promise<unknown>;
  rewind(payload: SendPayload, target: string, parent: string | null, mode: 'conversation' | 'files' | 'both'): Promise<{ ok: true; files?: any } | { busy: Holder[] } | { error: string }>;
  remoteControl(payload: SendPayload, enabled: boolean, name?: string): Promise<{ url: string } | { off: true } | { busy: Holder[] } | { error: string }>;
  saveText(defaultName: string, text: string): Promise<string | null>;
  ptyOpen(id: string, cwd: string, cols: number, rows: number): Promise<{ buffer: string; reused: boolean } | { error: string }>;
  ptyWrite(id: string, data: string): void;
  ptyResize(id: string, cols: number, rows: number): void;
  ptyKill(id: string): Promise<unknown>;
  runBang(cwd: string, command: string): Promise<{ stdout: string; stderr: string; code: number; shell: string } | { error: string }>;
  stop(id: string): Promise<unknown>;
  setMode(id: string, mode: string): Promise<unknown>;
  setModel(id: string, model: string): Promise<unknown>;
  setEffort(id: string, effort: string): Promise<unknown>;
  /** adopt: только что созданная сессия со страницы «Новая сессия» — забрать вкладку браузера той страницы */
  setActive(id: string | null, adopt?: boolean): Promise<unknown>;
  answerPermission(reply: {
    requestId: string;
    behavior: 'allow' | 'deny';
    always?: boolean;
    updatedInput?: any;
    message?: string;
    setMode?: string;
  }): Promise<unknown>;
  browserOpen(open: boolean): Promise<unknown>;
  browserBounds(b: { x: number; y: number; width: number; height: number }): Promise<unknown>;
  browserOcclude(v: boolean): Promise<unknown>;
  browserNav(url: string): Promise<unknown>;
  /** Режим «Чат» открыт — браузер справа спрятан */
  browserSuspend(v: boolean): Promise<unknown>;
  /** Режим «Чат»: показать claude.ai аккаунта (path — /artifacts, /projects …) */
  webShow(accountId: string, path?: string): Promise<unknown>;
  webHide(): Promise<unknown>;
  webBounds(b: { x: number; y: number; width: number; height: number }): Promise<unknown>;
  webCmd(c: 'back' | 'forward' | 'reload'): Promise<unknown>;
  /** Страница «Плагины»: установленные, каталоги, справочник, навыки, коннекторы */
  plugins(): Promise<PluginsData | { error: string }>;
  pluginCmd(action: 'install' | 'uninstall' | 'enable' | 'disable' | 'marketplace-add' | 'marketplace-remove', arg: string): Promise<{ ok: true; output: string } | { error: string }>;
  browserCmd(cmd: 'back' | 'forward' | 'reload' | 'external'): Promise<unknown>;
  artifacts(): Promise<Artifact[]>;
  openPath(cwd: string, target: string): Promise<unknown>;
  openExternal(url: string): Promise<unknown>;
  onEvent(cb: (ev: ShellEvent) => void): () => void;
};

declare global {
  interface Window {
    api: Api;
  }
}
