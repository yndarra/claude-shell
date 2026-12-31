// Главный компонент: состояние приложения (сессии, живые процессы, разрешения,
// черновики, очередь на время пропажи связи, группы), обработка событий из главного
// процесса и раскладка окна (боковая панель · переписка · браузер справа).
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  UnseenKind,
  BrowserState,
  Holder,
  LiveState,
  NetState,
  PermissionRequest,
  PublicConfig,
  QueueItem,
  RawMsg,
  ClaudeWebState,
  SendPayload,
  SessionInfo,
  ShellEvent,
  SidebarGroup,
  SidebarState,
} from './types';
import { buildItems, type Item } from './lib/items';
import { FALLBACK_MODELS, baseName, resetText, shortPath, timeAgo, toolTitle } from './lib/format';
import { Sidebar } from './components/Sidebar';
import { Transcript } from './components/Transcript';
import { Markdown } from './components/Markdown';
import { Composer, type Draft } from './components/Composer';
import { PermissionCard } from './components/PermissionCard';
import { SideChat, quoteBlock } from './components/SideChat';
import { FindBar } from './components/FindBar';
import { ClaudeWeb } from './components/ClaudeWeb';
import { SearchPalette } from './components/SearchPalette';
import { SessionRail } from './components/SessionRail';
import { PluginsPage } from './components/PluginsPage';
import { AccountsDialog, BusyDialog, ConfirmDialog, Modal, RenameDialog } from './components/Dialogs';
import { BrowserPanel } from './components/BrowserPanel';
import { FilesPanel } from './components/FilesPanel';
import { TerminalPanel } from './components/TerminalPanel';
import { TasksPage } from './components/TasksDialog';
import { IconArrowDown, IconBookmark, IconChat, IconFile, IconFolder, IconGlobe, IconLock, IconQuote, IconSidebar, IconSparkle, IconStop, IconTerminal, IconX, IconGrip, IconRail } from './components/Icons';
import { ContextMenu, Dropdown } from './components/Menu';
import { getLang, t } from './lib/i18n';

/** Что показано для одной сессии. */
type View = {
  messages: RawMsg[];
  loaded: boolean;
  loading: boolean;
  loadedAt: number;
  streaming: string; // текст, который сейчас печатается
  thinking: boolean; // Claude сейчас размышляет
  status: string; // «Сжимаю контекст…», «Повтор запроса…»
  turnStartedAt: number;
};

type DialogState =
  | null
  | { kind: 'accounts'; loginFor?: string }
  | { kind: 'rename'; session: SessionInfo }
  | { kind: 'delete'; session: SessionInfo }
  | { kind: 'group-new'; sessionId?: string }
  | { kind: 'group-rename'; group: SidebarGroup }
  | { kind: 'rewind' }
  | { kind: 'busy'; holders: Holder[]; payload: SendPayload; local: string; draft?: Draft };

const NEW = '__new'; // ключ черновика на странице новой сессии
const emptyView = (): View => ({ messages: [], loaded: false, loading: false, loadedAt: 0, streaming: '', thinking: false, status: '', turnStartedAt: 0 });
const emptyDraft = (): Draft => ({ text: '', images: [] });
const emptySidebar = (): SidebarState => ({ groups: [], member: {}, order: {}, forkParent: {}, collapsed: {}, pinned: [] });
const noBrowser: BrowserState = { open: false, url: '', title: '', loading: false, canBack: false, canForward: false };
/** Сообщение, отправленное, пока Claude ещё отвечает: ждёт конца ответа (как очередь в десктопе). */
/** Сообщение в очереди «пока Claude отвечает»; now — нажато «Отправить сейчас», ждёт склейки с соседними нажатиями */
/**
 * Сообщение в очереди «пока Claude отвечает». round — с него начинается следующий круг: оно и всё,
 * что ниже, уйдёт только когда Claude ответит на сообщения выше (по кругу за ответ).
 */
type Pending = { id: string; draft: Draft; now?: boolean; round?: boolean };

/** Команды, которые выполняет само приложение (остальные «/…» уходят в CLI). */
const APP_COMMANDS = [
  // Подсказки и описания видны в меню «/» — через t() (язык известен уже при загрузке модуля)
  { name: 'remote-control', hint: t('[название | off]'), description: t('Продолжить сессию с телефона или claude.ai/code') },
  { name: 'rename', hint: t('[название]'), description: t('Переименовать сессию; без названия — придумает Claude') },
  { name: 'clear', description: t('Новый разговор с пустым контекстом (старый остаётся в списке)') },
  { name: 'model', hint: t('[модель]'), description: t('Сменить модель') },
  { name: 'effort', hint: '[low|medium|high|xhigh|max]', description: t('Глубина размышлений') },
  { name: 'status', description: t('Аккаунт, модель, режим, папка, id сессии') },
  { name: 'export', description: t('Сохранить переписку в файл .md') },
  { name: 'resume', description: t('Найти сессию в списке') },
  { name: 'memory', description: t('Открыть общий CLAUDE.md') },
  { name: 'exit', description: t('Освободить сессию (закрыть процесс claude.exe)') },
  { name: 'login', description: t('Аккаунты и вход') },
  { name: 'help', description: t('Список команд') },
];

const DRAFTS_KEY = 'drafts-v1';

/** Прочитать небольшое состояние окна из localStorage (нет или испорчено — значение по умолчанию). */
function readStored<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}
/** Записать небольшое состояние окна в localStorage (ошибки хранилища не мешают работе). */
function writeStored(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {}
}
const MAX_DRAFT_IMAGES = 3_000_000; // символов base64 на черновик — больше в хранилище не кладём

/** Текст реплики пользователя (строка или блоки text) — для сравнения, без лишних пробелов. */
const userTextOf = (m: RawMsg) => {
  const c = m.message?.content;
  const s = typeof c === 'string' ? c : Array.isArray(c) ? c.map((b: any) => (b?.type === 'text' ? b.text : '')).join('\n') : '';
  return s.replace(/\s+/g, ' ').trim();
};

/**
 * История перечитана с диска — но файл могли прочитать раньше, чем CLI записал в него только что
 * отправленную реплику. Так бывало при смене аккаунта: старый процесс закрывается, окно на миг
 * видит «процесса нет» и перечитывает файл, а реплика ещё не записана — она пропадала из ленты,
 * и оставалась одна ошибка (или сразу ответ без твоего сообщения).
 * Поэтому твою реплику, которой в файле ещё нет (uuid «local-…», такого текста среди последних
 * реплик файла нет), и всё, что пришло после неё потоком, дописываем в конец прочитанного.
 */
function keepUnwritten(disk: RawMsg[], current: RawMsg[]): RawMsg[] {
  const onDisk = new Set(disk.map((m) => m.uuid).filter(Boolean));
  const diskTexts = disk
    .filter((m) => m.type === 'user')
    .map(userTextOf)
    .filter(Boolean);
  const isLocal = (m: RawMsg) => m.type === 'user' && typeof m.uuid === 'string' && m.uuid.startsWith('local-');
  // «Уже записана» — если в файле есть реплика с тем же текстом (или содержащая его: к отправленному
  // могли добавиться вывод «!»-команд или склеенная очередь)
  const written = (m: RawMsg) => {
    const s = userTextOf(m);
    return !s || diskTexts.some((d) => d.includes(s) || s.includes(d));
  };
  // Последнее место в ленте, которое уже есть в файле (по uuid или записанная реплика). Не записанной
  // может быть только реплика ПОСЛЕ него. Раньше сравнивали лишь с пятью последними репликами файла —
  // и в длинной живой сессии все старые «local-…» казались не записанными: после перечитывания
  // (например, при переименовании) в конец ленты дописывались все твои сообщения без ответов.
  let known = -1;
  current.forEach((m, i) => {
    if ((m.uuid && onDisk.has(m.uuid)) || (isLocal(m) && written(m))) known = i;
  });
  const first = current.findIndex((m, i) => i > known && isLocal(m) && !written(m));
  if (first < 0) return disk;
  return [...disk, ...current.slice(first).filter((m) => !(m.uuid && onDisk.has(m.uuid)))];
}

/** Непустой ли черновик. */
const hasDraft = (d?: Draft) => !!d && (!!d.text.trim() || d.images.length > 0);

/** Неотправленные сообщения из очередей («пока Claude отвечает» и «ждёт связь»): { [sessionId]: Draft[] } */
const UNSENT_KEY = 'unsent-v1';

/**
 * Черновики из хранилища (после перезапуска приложения). Сообщения, которые ждали в очередях
 * и не успели уйти до перезапуска, возвращаются в поле ввода своей сессии (дописываются
 * к черновику) — сами по себе после запуска не отправляются.
 */
function loadDrafts(): Record<string, Draft> {
  const out: Record<string, Draft> = {};
  try {
    const raw = JSON.parse(localStorage.getItem(DRAFTS_KEY) ?? '{}');
    for (const [k, v] of Object.entries(raw ?? {})) {
      const d = v as Draft;
      if (d && typeof d.text === 'string') out[k] = { text: d.text, images: Array.isArray(d.images) ? d.images : [] };
    }
  } catch {}
  try {
    const unsent = JSON.parse(localStorage.getItem(UNSENT_KEY) ?? '{}') as Record<string, Draft[]>;
    for (const [sid, list] of Object.entries(unsent ?? {})) {
      if (!Array.isArray(list) || !list.length) continue;
      const cur = out[sid] ?? { text: '', images: [] };
      const texts = [...list.map((d) => (d?.text ?? '').trim()), cur.text.trim()].filter(Boolean);
      out[sid] = { text: texts.join('\n\n'), images: [...list.flatMap((d) => (Array.isArray(d?.images) ? d.images : [])), ...cur.images] };
    }
    localStorage.removeItem(UNSENT_KEY);
  } catch {}
  return out;
}

/** Сохранить непустые черновики. Слишком большие картинки не храним (только текст). */
function saveDrafts(drafts: Record<string, Draft>) {
  try {
    const out: Record<string, Draft> = {};
    for (const [k, d] of Object.entries(drafts)) {
      if (!hasDraft(d)) continue;
      const size = d.images.reduce((n, i) => n + i.data.length, 0);
      out[k] = size > MAX_DRAFT_IMAGES ? { text: d.text, images: [] } : d;
    }
    localStorage.setItem(DRAFTS_KEY, JSON.stringify(out));
  } catch {}
}

/**
 * Окно «Отмотать к…» (Esc Esc, как в терминале): твои сообщения — свежие сверху;
 * выбираешь сообщение и что вернуть: переписку и файлы, только переписку или только файлы.
 */
function RewindPicker({ items, onPick, onClose }: { items: Item[]; onPick: (it: Extract<Item, { kind: 'user' }>, mode: 'conversation' | 'files' | 'both') => void; onClose: () => void }) {
  // Все твои реплики, свежие сверху (и только что отправленные: их uuid найдётся при выборе)
  const list = items.filter((x): x is Extract<Item, { kind: 'user' }> => x.kind === 'user' && !!x.uuid && !x.dropped).reverse();
  const [sel, setSel] = useState(0);
  const cur = list[sel];
  const listRef = useRef<HTMLDivElement>(null);
  // Стрелки — выбор, Enter — отмотать переписку и файлы (как Esc Esc в терминале)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        setSel((k) => Math.max(0, Math.min(list.length - 1, k + (e.key === 'ArrowDown' ? 1 : -1))));
      } else if (e.key === 'Enter' && list[sel]) {
        e.preventDefault();
        onPick(list[sel], 'both');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [list, sel, onPick]);
  useEffect(() => {
    listRef.current?.querySelector('.rewind-item.on')?.scrollIntoView({ block: 'nearest' });
  }, [sel]);
  return (
    <Modal title={t('Отмотать к…')} onClose={onClose} width={620}>
      {!list.length && <p className="modal-text muted">{t('Нет сообщений, к которым можно отмотать.')}</p>}
      <div className="rewind-list" ref={listRef}>
        {list.map((it, k) => (
          <button key={it.uuid} className={`rewind-item ${k === sel ? 'on' : ''}`} onClick={() => setSel(k)} onDoubleClick={() => onPick(it, 'both')}>
            <span className="rewind-text">{it.text || t('Картинка')}</span>
            {it.ts ? <span className="rewind-time">{timeAgo(it.ts)}</span> : null}
          </button>
        ))}
      </div>
      {cur && (
        <div className="modal-actions">
          <button className="btn ghost" onClick={onClose}>
            {t('Отмена')}
          </button>
          <button className="btn" onClick={() => onPick(cur, 'files')}>
            {t('Только файлы')}
          </button>
          <button className="btn" onClick={() => onPick(cur, 'conversation')}>
            {t('Только переписку')}
          </button>
          <button className="btn primary" onClick={() => onPick(cur, 'both')}>
            {t('Переписку и файлы')}
          </button>
        </div>
      )}
    </Modal>
  );
}

/** Черновик (текст + картинки) → содержимое сообщения для CLI. */
function draftContent(d: Draft): string | any[] {
  const text = d.text.trim();
  return d.images.length
    ? [...d.images.map((i) => ({ type: 'image', source: { type: 'base64', media_type: i.mediaType, data: i.data } })), ...(text ? [{ type: 'text', text }] : [])]
    : text;
}

export function App() {
  const [sessions, setSessions] = useState<SessionInfo[]>([]);
  const [config, setConfig] = useState<PublicConfig | null>(null);
  const [live, setLive] = useState<Record<string, LiveState>>({});
  const [perms, setPerms] = useState<PermissionRequest[]>([]);
  const [views, setViews] = useState<Record<string, View>>({});
  const [activeId, setActiveId] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Record<string, Draft>>(loadDrafts);
  // Сохраняем черновики через 0.4 с после последнего изменения (не на каждую букву)
  useEffect(() => {
    const t = window.setTimeout(() => saveDrafts(drafts), 400);
    return () => window.clearTimeout(t);
  }, [drafts]);
  // Что нового в сессии, пока ты её не открыл: review — Claude закончил и есть что посмотреть
  // (правил файлы или спрашивает), done — просто закончил, error/limit — ошибка или кончился лимит.
  // Пропадает при первом открытии сессии, вместо значка снова показывается время.
  // Помнится между запусками (localStorage), чтобы значок «лимит кончился» не пропадал после перезапуска.
  const [unseen, setUnseen] = useState<Record<string, UnseenKind>>(() => readStored('unseen-v1', {}));
  // Когда ты последний раз открывал сессию здесь: значки из десктопа (s.desk) старше этого — уже видел
  const [seenAt, setSeenAt] = useState<Record<string, number>>(() => readStored('seen-v1', {}));
  useEffect(() => writeStored('unseen-v1', unseen), [unseen]);
  useEffect(() => writeStored('seen-v1', seenAt), [seenAt]);
  // По ходу ответа: правил ли Claude файлы, чем закончился его последний текст
  const turnEdits = useRef<Set<string>>(new Set());
  const lastText = useRef<Record<string, string>>({});
  const [limitHit, setLimitHit] = useState<Set<string>>(new Set());
  const [holders, setHolders] = useState<Record<string, Holder[]>>({});
  const [net, setNet] = useState<NetState | null>(null);
  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [authError, setAuthError] = useState<{ accountId: string; error?: string } | null>(null);
  const [browser, setBrowser] = useState<BrowserState>(noBrowser);
  // Режим окна, как переключатель «Chat / Code» в десктопе: «code» — сессии Claude Code,
  // «chat» — claude.ai прямо в окне (чаты, артефакты, проекты) под аккаунтом chatAccount
  const [viewMode, setViewMode] = useState<'code' | 'chat'>(() => readStored('ui-mode', 'code'));
  // Страница на месте ленты (в режиме «Code»): задачи по расписанию; null — сессия
  const [page, setPage] = useState<null | 'tasks' | 'plugins'>(null);
  // Окно поиска (Ctrl+K): null — закрыто, строка — с каким текстом открыть
  const [palette, setPalette] = useState<string | null>(null);
  // Полоса сессии справа от ленты (Show session rail в десктопе) — запоминается
  const [rail, setRail] = useState<boolean>(() => readStored('session-rail', false));
  useEffect(() => writeStored('session-rail', rail), [rail]);
  const [chatAccount, setChatAccount] = useState<string>(() => readStored('chat-account', ''));
  const [webState, setWebState] = useState<ClaudeWebState | null>(null);
  useEffect(() => writeStored('ui-mode', viewMode), [viewMode]);
  useEffect(() => writeStored('chat-account', chatAccount), [chatAccount]);
  const [panel, setPanel] = useState<'files' | 'terminal' | 'side' | null>(null);
  // Поиск по переписке (Ctrl+F)
  const [findOpen, setFindOpen] = useState(false);
  // Отмена хода до начала ответа: Esc (реплика вернулась в поле) или «стоп» (пометка под репликой)
  const cancelMode = useRef<Record<string, 'esc' | 'stop'>>({});
  // Поиск по всем сессиям → открыть сессию и поиск по ней: запрос ждёт загрузки сессии
  const [findReq, setFindReq] = useState<{ sid: string; query: string; uuid?: string; n: number } | null>(null);
  // С чем открыть поле Ctrl+F (из поиска по всем сессиям); n — чтобы поле открылось заново
  const [findInit, setFindInit] = useState<{ query: string; uuid?: string; n: number } | null>(null);
  // Поле закрылось (Esc, другая сессия) — следующий Ctrl+F откроет его пустым
  useEffect(() => {
    if (!findOpen) setFindInit(null);
  }, [findOpen]);
  // Боковой чат: ветка текущей сессии справа (id ветки, родитель, заголовок, выделенный текст)
  const [sideChat, setSideChat] = useState<{ id: string; parent: string; title: string; quote: string } | null>(null);
  // Кнопки у выделенного текста в ленте: «Цитировать» и «Спросить в боковом чате»
  const [selBar, setSelBar] = useState<{ x: number; y: number; text: string; uuid?: string } | null>(null);
  // Ветки боковых чатов, у которых в виде только боковые реплики (не вся история)
  const sideIds = useRef<Set<string>>(new Set());
  // Вывод команд «!», который Claude ещё не видел: уйдёт вместе со следующим сообщением сессии
  const shellCtx = useRef<Record<string, string[]>>({});
  const [pending, setPending] = useState<Record<string, Pending[]>>({});
  const [update, setUpdate] = useState<{ restart: boolean; ui: boolean } | null>(null);
  const [toast, setToast] = useState('');
  // Меню правого клика в поле ввода / по выделению, ссылке, картинке (что доступно — от Chromium)
  const [editMenu, setEditMenu] = useState<Extract<ShellEvent, { kind: 'edit-menu' }> | null>(null);
  // Сессия, которую сейчас забираем из другого места (кнопка ждёт)
  const [taking, setTaking] = useState<string | null>(null);
  const [dialog, setDialog] = useState<DialogState>(null);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [newCwd, setNewCwd] = useState('');
  // Новые сессии, которых ещё нет в списке с диска (файл .jsonl создаётся не сразу)
  const placeholders = useRef<Map<string, SessionInfo>>(new Map());
  // Сообщения в очереди: localId → что отправляли (на случай ошибки — вернуть текст)
  const queuedPayloads = useRef<Map<string, { payload: SendPayload; draft?: Draft }>>(new Map());
  const activeRef = useRef<string | null>(null);
  activeRef.current = activeId;
  const localCounter = useRef(0);

  // ───────────── Загрузка данных ─────────────

  const reloadConfig = useCallback(async () => {
    const c = await window.api.getConfig();
    setConfig(c);
    return c;
  }, []);

  const reloadSessions = useCallback(async () => {
    const list = await window.api.listSessions();
    if (!Array.isArray(list)) return;
    for (const s of list) placeholders.current.delete(s.id);
    setSessions([...placeholders.current.values(), ...list]);
  }, []);

  // Кто ещё держит сессии (десктоп, Warp, claude --bg) — для замков в списке
  const reloadHolders = useCallback(async () => {
    const h = await window.api.holders();
    if (h && typeof h === 'object' && !('error' in h)) setHolders(h as Record<string, Holder[]>);
  }, []);

  const updateView = useCallback((id: string, fn: (v: View) => View) => {
    setViews((prev) => ({ ...prev, [id]: fn(prev[id] ?? emptyView()) }));
  }, []);

  const loadView = useCallback(
    /** exact — ровно как в файле (после отмотки: спрятанное не должно вернуться из ленты) */
    async (id: string, exact = false) => {
      updateView(id, (v) => ({ ...v, loading: true }));
      const msgs = await window.api.loadSession(id);
      updateView(id, (v) => ({
        ...v,
        messages: Array.isArray(msgs) ? (exact ? msgs : keepUnwritten(msgs, v.messages)) : [{ type: 'local-notice', text: t('Не удалось прочитать сессию: {error}', { error: String((msgs as any)?.error) }), tone: 'error' }],
        loaded: true,
        loading: false,
        loadedAt: Date.now(),
      }));
      // Время сообщений (для «2 дня назад» под репликами) — отдельно, файл может быть большим
      const times = await window.api.messageTimes(id);
      if (times && !('error' in times)) {
        const t = times as Record<string, number>;
        updateView(id, (v) => ({ ...v, messages: v.messages.map((m) => (m.uuid && t[m.uuid] && !m.ts ? { ...m, ts: t[m.uuid] } : m)) }));
      }
    },
    [updateView],
  );

  // Первый запуск: конфиг, живые процессы (если окно перезагрузили), список, сессия из --open
  useEffect(() => {
    (async () => {
      const c = await reloadConfig();
      setLive(Object.fromEntries(c.live.map((s) => [s.sessionId, s])));
      setPerms(c.pending);
      setQueue(c.queue ?? []);
      setNet(c.net ?? null);
      setNewCwd(c.lastCwd);
      await reloadSessions();
      reloadHolders();
      const st = await window.api.startup();
      if (st.openSessionId) selectSession(st.openSessionId);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Замки «открыта в другой программе»: раз в 30 с, пока окно в фокусе
  useEffect(() => {
    const t = window.setInterval(() => document.hasFocus() && reloadHolders(), 30_000);
    return () => window.clearInterval(t);
  }, [reloadHolders]);

  // ───────────── События из главного процесса ─────────────

  const holdersTimer = useRef<number | null>(null);
  useEffect(() => {
    return window.api.onEvent((ev: ShellEvent) => {
      switch (ev.kind) {
        case 'message':
          handleMessage(ev.sessionId, ev.msg);
          break;
        case 'state':
          setLive((prev) => ({ ...prev, [ev.state.sessionId]: ev.state }));
          if (ev.state.running) updateView(ev.state.sessionId, (v) => (v.turnStartedAt ? v : { ...v, turnStartedAt: Date.now() }));
          else updateView(ev.state.sessionId, (v) => ({ ...v, turnStartedAt: 0, streaming: '', thinking: false, status: '' }));
          break;
        case 'permission':
          setPerms((prev) => [...prev.filter((p) => p.requestId !== ev.request.requestId), ev.request]);
          break;
        case 'permission-cancel':
          setPerms((prev) => prev.filter((p) => p.requestId !== ev.requestId));
          break;
        case 'error':
          updateView(ev.sessionId, (v) => ({ ...v, messages: [...v.messages, { type: 'local-notice', text: ev.error, tone: 'error' }] }));
          markUnseen(ev.sessionId, 'error');
          break;
        case 'moved':
          moveSession(ev.from, ev.to);
          break;
        case 'limits':
          setConfig((c) => (c ? { ...c, limits: { ...c.limits, [ev.accountId]: ev.limits } } : c));
          break;
        case 'account-info':
          setConfig((c) => (c ? { ...c, accountInfo: { ...c.accountInfo, [ev.accountId]: ev.info } } : c));
          break;
        case 'models':
          setConfig((c) => (c ? { ...c, models: ev.models } : c));
          break;
        case 'sessions-changed':
          reloadSessions();
          // Кто-то пишет в сессии — заодно проверим замки (не чаще раза в 3 с)
          if (holdersTimer.current) window.clearTimeout(holdersTimer.current);
          holdersTimer.current = window.setTimeout(reloadHolders, 3000);
          break;
        case 'open-session':
          selectSession(ev.sessionId);
          break;
        case 'net':
          setNet(ev.state);
          break;
        case 'queue':
          setQueue(ev.items);
          break;
        case 'queue-sent':
          onQueueSent(ev.sessionId, ev.localId, ev.result);
          break;
        case 'auth-error':
          setAuthError({ accountId: ev.accountId, error: ev.error });
          break;
        case 'config-changed':
          reloadConfig();
          break;
        case 'focus':
          reloadHolders();
          // Вернулся в окно — открытая сессия просмотрена
          if (activeRef.current) clearUnseen(activeRef.current);
          break;
        case 'claude-web':
          setWebState(ev.state);
          break;
        case 'external-turn':
          // Ответ на сообщение с телефона (Remote Control) готов — перечитать, чтобы реплика встала на место
          loadView(ev.sessionId);
          break;
        case 'browser':
          setBrowser(ev.state);
          // Браузер занимает правую часть окна — панель файлов уступает место
          if (ev.state.open) setPanel(null);
          break;
        case 'auto-continue':
          setConfig((c) => (c ? { ...c, autoContinue: { ...c.autoContinue, pending: ev.pending } } : c));
          break;
        case 'injected':
          onInjected(ev);
          break;
        case 'commands':
          setConfig((c) => (c ? { ...c, commands: ev.commands } : c));
          break;
        case 'update-ready':
          setUpdate({ restart: ev.restart, ui: ev.ui });
          break;
        case 'edit-menu':
          setEditMenu(ev);
          break;
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** Пометить «что нового», если сессию сейчас не видно (не открыта или окно не в фокусе). */
  const markUnseen = (id: string, kind: UnseenKind) => {
    if (id === activeRef.current && document.hasFocus()) return;
    setUnseen((prev) => (prev[id] === kind ? prev : { ...prev, [id]: kind }));
  };
  const clearUnseen = (id: string) =>
    setUnseen((prev) => {
      if (!prev[id]) return prev;
      const n = { ...prev };
      delete n[id];
      return n;
    });

  const markSet = (setter: typeof setLimitHit, id: string, on: boolean) =>
    setter((prev) => {
      if (prev.has(id) === on) return prev;
      const n = new Set(prev);
      if (on) n.add(id);
      else n.delete(id);
      return n;
    });

  /** Сообщение из живого потока CLI. */
  function handleMessage(id: string, msg: RawMsg) {
    if (msg.type === 'stream_event') {
      const e = msg.event ?? {};
      updateView(id, (v) => {
        if (e.type === 'message_start') return { ...v, streaming: '', thinking: false };
        if (e.type === 'content_block_start') {
          // Тип блока (переменная не «t» — так называется функция перевода)
          const bt = e.content_block?.type;
          if (bt === 'thinking' || bt === 'redacted_thinking') return { ...v, thinking: true };
          if (bt === 'tool_use') return { ...v, thinking: false, status: t('Готовлю: {tool}', { tool: toolTitle(e.content_block?.name ?? '') }) };
          return { ...v, thinking: false };
        }
        if (e.type === 'content_block_delta') {
          if (e.delta?.type === 'text_delta') return { ...v, streaming: v.streaming + (e.delta.text ?? ''), thinking: false, status: '' };
          if (e.delta?.type === 'thinking_delta') return v.thinking ? v : { ...v, thinking: true };
        }
        return v;
      });
      return;
    }
    if (msg.type === 'assistant') {
      if (msg.error === 'rate_limit') markSet(setLimitHit, id, true);
      // Запоминаем для значка «есть что посмотреть»: правки файлов и последний текст ответа
      if (!msg.parent_tool_use_id && Array.isArray(msg.message?.content)) {
        for (const b of msg.message.content) {
          if (b?.type === 'tool_use' && ['Edit', 'MultiEdit', 'Write', 'NotebookEdit'].includes(b.name)) turnEdits.current.add(id);
          if (b?.type === 'text' && b.text?.trim()) lastText.current[id] = b.text;
        }
      }
      // Ответ сабагента не сбрасывает печатающийся текст основного Claude
      const stamped = { ...msg, ts: Date.now() };
      if (msg.parent_tool_use_id) updateView(id, (v) => ({ ...v, messages: [...v.messages, stamped] }));
      else updateView(id, (v) => ({ ...v, loaded: true, messages: [...v.messages, stamped], streaming: '', thinking: false, status: '' }));
      return;
    }
    if (msg.type === 'user') {
      // Наш собственный текст CLI не присылает обратно; приходят результаты инструментов
      const c = msg.message?.content;
      if (msg.remote) {
        updateView(id, (v) => ({ ...v, messages: [...v.messages, { ...msg, ts: Date.now() }] }));
        return;
      }
      if (msg.isReplay || !Array.isArray(c) || (!msg.parent_tool_use_id && !c.some((b: any) => b?.type === 'tool_result'))) return;
      updateView(id, (v) => ({ ...v, messages: [...v.messages, msg] }));
      return;
    }
    if (msg.type === 'system') {
      if (msg.subtype === 'compact_boundary' || msg.subtype === 'local_command_output') updateView(id, (v) => ({ ...v, messages: [...v.messages, msg] }));
      else if (msg.subtype === 'status') updateView(id, (v) => ({ ...v, status: msg.status === 'compacting' ? t('Сжимаю контекст…') : '' }));
      else if (msg.subtype === 'api_retry') updateView(id, (v) => ({ ...v, status: t('Повтор запроса (попытка {n})…', { n: String(msg.attempt ?? '') }) }));
      return;
    }
    if (msg.type === 'result') {
      // Ход отменён до начала ответа (Esc / «стоп»): служебную ошибку CLI не показываем
      const cancelled = cancelMode.current[id];
      if (cancelled) {
        delete cancelMode.current[id];
        const note: RawMsg = { type: 'local-notice', text: t('Остановлено до ответа: Claude не получил это сообщение. Отправь его снова или нажми «Изменить».'), tone: 'info' };
        updateView(id, (v) => ({ ...v, messages: cancelled === 'stop' ? [...v.messages, note] : v.messages, streaming: '', thinking: false, status: '' }));
        return;
      }
      updateView(id, (v) => ({ ...v, messages: [...v.messages, msg], streaming: '', thinking: false, status: '' }));
      // Значки в боковой панели: лимит кончился / ошибка / всё хорошо
      const failed = msg.is_error || (msg.subtype && msg.subtype !== 'success');
      const limit = failed && /limit|лимит/i.test(String(msg.result ?? ''));
      markSet(setLimitHit, id, !!limit);
      // Синий — есть что посмотреть или ответить (правил файлы / в конце вопрос), серый — просто закончил
      const asks = /\?\s*$/.test((lastText.current[id] ?? '').trim());
      markUnseen(id, limit ? 'limit' : failed ? 'error' : turnEdits.current.has(id) || asks ? 'review' : 'done');
      turnEdits.current.delete(id);
      delete lastText.current[id];
    }
  }

  /** CLI продолжил сессию в новом файле: переносим всё на новый id. */
  function moveSession(from: string, to: string) {
    setViews((prev) => {
      const next = { ...prev, [to]: prev[from] ?? emptyView() };
      delete next[from];
      return next;
    });
    setLive((prev) => {
      const next = { ...prev };
      delete next[from];
      return next;
    });
    setDrafts((prev) => ({ ...prev, [to]: prev[from] ?? emptyDraft() }));
    setPerms((prev) => prev.map((p) => (p.sessionId === from ? { ...p, sessionId: to } : p)));
    if (activeRef.current === from) setActiveId(to);
    reloadSessions();
  }

  /** Сообщение из очереди ушло (или не ушло) после возвращения связи. */
  function onQueueSent(sessionId: string, localId: string, r: any) {
    const saved = queuedPayloads.current.get(localId);
    queuedPayloads.current.delete(localId);
    if (r?.busy && saved) setDialog({ kind: 'busy', holders: r.busy, payload: saved.payload, local: localId, draft: saved.draft });
    else if (r?.error) {
      updateView(sessionId, (v) => ({
        ...v,
        turnStartedAt: 0,
        messages: [...v.messages.filter((m) => m.uuid !== localId), { type: 'local-notice', text: r.error, tone: 'error' }],
      }));
      if (saved?.draft) setDrafts((prev) => ({ ...prev, [sessionId]: saved.draft! }));
    }
  }

  /** Приложение само отправило сообщение (автопродолжение после лимита, задача по расписанию). */
  function onInjected(ev: Extract<ShellEvent, { kind: 'injected' }>) {
    if (ev.isNew && !placeholders.current.has(ev.sessionId)) {
      const ph: SessionInfo = {
        id: ev.sessionId,
        title: ev.title || ev.content.slice(0, 80),
        firstPrompt: ev.content,
        cwd: ev.cwd ?? '',
        lastModified: Date.now(),
        createdAt: Date.now(),
        fileSize: 0,
        archived: false,
        gitBranch: '',
      };
      placeholders.current.set(ev.sessionId, ph);
      setSessions((prev) => [ph, ...prev.filter((x) => x.id !== ev.sessionId)]);
    }
    updateView(ev.sessionId, (v) => ({
      ...v,
      loaded: ev.isNew ? true : v.loaded,
      messages: [...v.messages, { type: 'local-notice', text: ev.reason, tone: 'info' }, { type: 'user', uuid: ev.localId, message: { role: 'user', content: ev.content } }],
      turnStartedAt: Date.now(),
    }));
    markSet(setLimitHit, ev.sessionId, false);
  }

  // ───────────── Действия ─────────────

  function selectSession(id: string, adopt = false) {
    setPage(null);
    setActiveId(id);
    window.api.setActive(id, adopt);
    clearUnseen(id);
    setSeenAt((prev) => ({ ...prev, [id]: Date.now() }));
  }

  /**
   * «Забрать сюда»: закрыть процессы Claude, которые держат сессию в другом месте (десктоп,
   * терминал, фоновая claude --bg), — чтобы писать здесь и переписка не разошлась на две ветки.
   * Если там как раз шёл ответ, он оборвётся. Возвращает, получилось ли.
   */
  async function takeOver(sid: string): Promise<boolean> {
    setTaking(sid);
    const r = await window.api.takeOver(sid);
    setTaking(null);
    reloadHolders();
    if (!r || 'error' in r) {
      setToast(t('Не удалось забрать сессию: {error}', { error: r?.error ?? '' }));
      window.setTimeout(() => setToast(''), 5000);
      return false;
    }
    if (r.left.length) {
      setToast(t('Не удалось закрыть: {where}', { where: [...new Set(r.left.map((h) => t(h.where)))].join(', ') }));
      window.setTimeout(() => setToast(''), 5000);
      return false;
    }
    if (r.closed.length) {
      setToast(t('Закрыто: {where}. Сессия теперь только здесь', { where: [...new Set(r.closed.map((h) => t(h.where)))].join(', ') }));
      window.setTimeout(() => setToast(''), 4000);
    }
    return true;
  }

  /**
   * Настоящий uuid реплики. Только что отправленную окно знает как «local-…» — ищем её запись
   * в файле по тексту (CLI пишет реплику сразу, как начинает ход). Не нашлась — подсказка.
   */
  async function realUuid(uuid: string, parentUuid: string | null, text: string): Promise<{ uuid: string; parentUuid: string | null } | null> {
    if (!uuid.startsWith('local-')) return { uuid, parentUuid };
    const r = activeId ? await window.api.resolveUser(activeId, text) : null;
    if (r && !('error' in r)) return r;
    setToast(t('Сообщение ещё не записано в сессию — попробуй, когда Claude начнёт отвечать'));
    window.setTimeout(() => setToast(''), 4000);
    return null;
  }

  /**
   * Прервать ответ (Esc или кнопка «стоп»). Если Claude ещё не начал отвечать, Claude Code
   * выбрасывает только что отправленную реплику целиком (в файле остаётся «[Request interrupted
   * by user]»), — и следующий ход её уже не видит. Поэтому:
   *   • Esc — как в десктопе: реплика возвращается в поле ввода, её можно поправить и отправить;
   *   • «стоп» — реплика остаётся в ленте, а под ней понятная пометка, что Claude её не получил
   *     (вместо служебного «[ede_diagnostic] result_type=user …»).
   */
  function cancelTurn(sid: string, via: 'esc' | 'stop') {
    const v = views[sid];
    const msgs = v?.messages ?? [];
    let last = -1;
    msgs.forEach((m, i) => {
      if (m.type === 'user' && typeof m.uuid === 'string' && m.uuid.startsWith('local-')) last = i;
    });
    // «Ещё не начал»: после твоей последней реплики нет ни одного ответа и ничего не печатается
    const early = last >= 0 && !msgs.slice(last + 1).some((m) => m.type === 'assistant' && !m.error) && !v?.streaming;
    window.api.interrupt(sid);
    if (!early) return;
    cancelMode.current[sid] = via;
    if (via === 'esc') {
      const bubble = msgs[last];
      const c = bubble.message?.content;
      const text = typeof c === 'string' ? c : Array.isArray(c) ? c.filter((b: any) => b?.type === 'text').map((b: any) => b.text).join('\n') : '';
      const images = Array.isArray(c)
        ? c
            .filter((b: any) => b?.type === 'image' && b.source?.data)
            .map((b: any) => ({ mediaType: b.source.media_type || 'image/png', data: b.source.data, url: `data:${b.source.media_type || 'image/png'};base64,${b.source.data}` }))
        : [];
      updateView(sid, (x) => ({ ...x, messages: x.messages.filter((m) => m !== bubble), turnStartedAt: 0 }));
      setDrafts((prev) => ({ ...prev, [sid]: { text, images } }));
    }
  }

  /** Из поиска по всем сессиям: открыть сессию и поиск по её переписке с тем же запросом. */
  function openFound(id: string, query: string, uuid?: string) {
    setFindReq({ sid: id, query, uuid, n: Date.now() });
    if (id !== activeId) selectSession(id);
  }

  // Подгрузка истории при открытии (и перечитывание, если сессию продолжили в терминале)
  useEffect(() => {
    if (!activeId) return;
    const v = views[activeId];
    const info = sessions.find((s) => s.id === activeId);
    const isLive = live[activeId]?.alive;
    // Ветка бокового чата: в её виде только реплики самого бокового чата — открыли её в окне,
    // значит, нужна вся история (и панель справа с ней больше не нужна)
    if (sideIds.current.has(activeId)) {
      sideIds.current.delete(activeId);
      if (sideChat?.id === activeId) {
        setPanel(null);
        setSideChat(null);
      }
      loadView(activeId);
      return;
    }
    if (!v || (!v.loaded && !v.loading)) loadView(activeId);
    else if (!isLive && !v.loading && info && info.lastModified > v.loadedAt + 1500 && !live[activeId]?.running) loadView(activeId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeId, sessions]);

  const newSession = useCallback(() => {
    setPage(null);
    setActiveId(null);
    window.api.setActive(null);
  }, []);

  // Esc — где бы ни был фокус (как в десктопе): идёт ответ — прервать его (до начала ответа —
  // вернуть реплику в поле); ответа нет — Esc Esc за 0,6 с открывает «Отмотать к…».
  // Открытое окно, меню, просмотрщик картинок, поиск Ctrl+F закрываются своим Esc — ход не трогаем
  const escRef = useRef<() => void>(() => {});
  const lastEsc = useRef(0);
  escRef.current = () => {
    const sid = activeId;
    if (!sid) return;
    if (live[sid]?.running || views[sid]?.turnStartedAt) {
      cancelTurn(sid, 'esc');
      return;
    }
    const now = Date.now();
    if (now - lastEsc.current < 600) {
      lastEsc.current = 0;
      setDialog({ kind: 'rewind' });
    } else lastEsc.current = now;
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || e.repeat) return;
      if (document.querySelector('.overlay, .menu, .lightbox, .find-bar input:focus, .cmd-menu')) return;
      escRef.current();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Горячие клавиши окна: Ctrl+N — новая сессия, Ctrl+B — панель, Ctrl+F — поиск по переписке
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey && !e.shiftKey && e.code === 'KeyF') {
        // по коду клавиши — работает и в русской раскладке (Ctrl+А)
        if (!activeRef.current) return;
        e.preventDefault();
        setFindOpen(true);
        document.querySelector<HTMLInputElement>('.find-bar input')?.select();
      } else if (e.ctrlKey && !e.shiftKey && e.code === 'KeyK') {
        // Ctrl+K — окно поиска (по коду клавиши: работает и в русской раскладке)
        e.preventDefault();
        setPalette('');
      } else if (e.ctrlKey && e.key.toLowerCase() === 'n') {
        e.preventDefault();
        newSession();
      } else if (e.ctrlKey && e.key.toLowerCase() === 'b') {
        e.preventDefault();
        setSidebarOpen((o) => !o);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [newSession]);

  // ───────────── Текущая сессия и её настройки ─────────────

  const active = activeId ? sessions.find((s) => s.id === activeId) ?? placeholders.current.get(activeId) : undefined;
  const activeLive = activeId ? live[activeId] : undefined;
  // Ручной выбор в этой сессии; всё, что не выбрано вручную, — общие значения по умолчанию
  const prefs = (activeId && config?.sessionPrefs[activeId]) || {};
  const models = config?.models?.length ? config.models : FALLBACK_MODELS;
  const accounts = config?.accounts ?? [];

  const accountId = prefs.accountId ?? config?.defaultAccountId ?? 'cli';
  const model = prefs.model ?? config?.model ?? 'default';
  const effort = prefs.effort ?? config?.effort ?? 'high';
  // Режим живого процесса важнее: Claude сам переходит в план, после утверждения плана режим меняется
  const mode = (activeLive?.alive ? activeLive.permissionMode : undefined) ?? prefs.permissionMode ?? config?.permissionMode ?? 'default';

  // Лимиты текущего аккаунта опрашиваются чаще
  useEffect(() => {
    window.api.setActiveAccount(accountId);
  }, [accountId]);

  /**
   * Изменение настройки в чипе: становится новым значением по умолчанию для всех сессий,
   * где не выбрано иное вручную, а для открытой сессии — её ручным выбором.
   */
  function changeSetting(key: 'accountId' | 'model' | 'effort' | 'permissionMode', value: string) {
    // Аккаунт — сразу для всех сессий: основной, а свои аккаунты у сессий снимаются. Отвечающие сейчас
    // сессии доделают ответ со старого и переключатся со следующего сообщения (см. runner.ensureLive)
    if (key === 'accountId') {
      setConfig((c) => {
        if (!c) return c;
        const prefs = Object.fromEntries(Object.entries(c.sessionPrefs).map(([id, p]) => [id, { ...p, accountId: undefined }]));
        return { ...c, defaultAccountId: value, sessionPrefs: prefs };
      });
      window.api.setAccountEverywhere(value);
      return;
    }
    if (activeId) {
      setConfig((c) => (c ? { ...c, sessionPrefs: { ...c.sessionPrefs, [activeId]: { ...c.sessionPrefs[activeId], [key]: value } } } : c));
      window.api.setSessionPrefs(activeId, { [key]: value });
      if (activeLive?.alive) {
        if (key === 'model') window.api.setModel(activeId, value);
        if (key === 'effort') window.api.setEffort(activeId, value);
        if (key === 'permissionMode') window.api.setMode(activeId, value);
      }
    }
    const defKey = key;
    setConfig((c) => (c ? { ...c, [defKey]: value } : c));
    window.api.setDefaults({ [defKey]: value });
  }

  // Другая сессия — поиск закрывается (совпадения были в прежней ленте)
  useEffect(() => setFindOpen(false), [activeId]);

  const draftKey = activeId ?? NEW;
  const draft = drafts[draftKey] ?? emptyDraft();
  const setDraft = (d: Draft) => setDrafts((prev) => ({ ...prev, [draftKey]: d }));

  /** Отправка сообщения (в новую или существующую сессию). retry — повтор после окна «сессия занята». */
  async function send(retry?: { payload: SendPayload; local: string; draft?: Draft }) {
    if (!config) return;
    let payload: SendPayload;
    let localId: string;
    let savedDraft: Draft | undefined;
    if (retry) {
      payload = { ...retry.payload, force: true };
      localId = retry.local;
      savedDraft = retry.draft;
    } else {
      const text = draft.text.trim();
      if (!text && !draft.images.length) return;
      // Команды приложения (CLI в режиме SDK их не умеет): /login, /rename, /clear, /remote-control
      if (await runAppCommand(text)) {
        setDrafts((prev) => ({ ...prev, [draftKey]: emptyDraft() }));
        return;
      }
      // «!команда» — выполнить в папке сессии, как bash-режим терминального Claude Code
      if (text.startsWith('!') && !draft.images.length) {
        setDrafts((prev) => ({ ...prev, [draftKey]: emptyDraft() }));
        await runBangCommand(text.slice(1).trim());
        return;
      }
      // Claude ещё отвечает — сообщение ждёт конца ответа (можно отправить сразу кнопкой «Отправить сейчас»)
      if (activeId && live[activeId]?.running) {
        const item: Pending = { id: 'p-' + ++localCounter.current, draft };
        setPending((prev) => ({ ...prev, [activeId]: [...(prev[activeId] ?? []), item] }));
        setDrafts((prev) => ({ ...prev, [draftKey]: emptyDraft() }));
        return;
      }
      const shown = draftContent(draft);
      // fresh — со страницы новой сессии; isNew — сессии ещё нет на диске (в том числе заглушка после «!»)
      const fresh = !activeId;
      const isNew = fresh || (placeholders.current.has(activeId!) && !live[activeId!]?.alive);
      const sessionId = activeId ?? crypto.randomUUID();
      const cwd = fresh ? newCwd || config.lastCwd : active?.cwd || activeLive?.cwd || config.lastCwd;
      // Вывод команд «!» — Claude увидит его вместе с этим сообщением
      const ctx = shellCtx.current[sessionId];
      delete shellCtx.current[sessionId];
      const content = ctx?.length
        ? typeof shown === 'string'
          ? ctx.join('\n') + '\n\n' + shown
          : [{ type: 'text', text: ctx.join('\n') }, ...shown]
        : shown;
      localId = 'local-' + ++localCounter.current;
      payload = { sessionId, isNew, cwd, content, accountId, model, effort, permissionMode: mode, title: active?.title ?? text.slice(0, 80), localId };
      savedDraft = draft;

      // Сразу показываем реплику и очищаем поле
      setDrafts((prev) => ({ ...prev, [draftKey]: emptyDraft() }));
      updateView(sessionId, (v) => ({
        ...v,
        loaded: isNew ? true : v.loaded,
        messages: [...v.messages, { type: 'user', uuid: localId, ts: Date.now(), message: { role: 'user', content: shown } }],
        turnStartedAt: Date.now(),
      }));
      clearUnseen(sessionId);
      markSet(setLimitHit, sessionId, false);
      if (fresh) {
        const placeholder: SessionInfo = {
          id: sessionId,
          title: text.slice(0, 80) || t('Новая сессия'),
          firstPrompt: text,
          cwd,
          lastModified: Date.now(),
          createdAt: Date.now(),
          fileSize: 0,
          archived: false,
          gitBranch: '',
        };
        placeholders.current.set(sessionId, placeholder);
        setSessions((prev) => [placeholder, ...prev]);
        window.api.setDefaults({ lastCwd: cwd });
        selectSession(sessionId, true); // вкладка браузера со страницы новой сессии переходит к ней
      }
    }

    // Написал сам — автопродолжение этой сессии больше не нужно, отметка «прервался» — тоже
    if (config.autoContinue?.pending?.[payload.sessionId]) window.api.setAutoContinue(payload.sessionId, false);
    clearInterrupted(payload.sessionId);
    delete cancelMode.current[payload.sessionId]; // новая отправка — прошлая отмена уже не про неё
    const r = await window.api.send(payload);
    if ('queued' in r) {
      // Связи нет — сообщение ждёт в очереди главного процесса и уйдёт само
      queuedPayloads.current.set(localId, { payload, draft: savedDraft });
      return;
    }
    if ('busy' in r) {
      setDialog({ kind: 'busy', holders: r.busy, payload, local: localId, draft: savedDraft });
      return;
    }
    if ('error' in r) {
      // Не отправилось — убираем реплику и возвращаем текст в поле
      updateView(payload.sessionId, (v) => ({
        ...v,
        turnStartedAt: 0,
        messages: [...v.messages.filter((m) => m.uuid !== localId), { type: 'local-notice', text: r.error, tone: 'error' }],
      }));
      if (savedDraft) setDrafts((prev) => ({ ...prev, [payload.sessionId]: savedDraft! }));
    }
  }

  /**
   * Команда «!»: выполнить в папке сессии и показать вывод в ленте. Если сессии ещё нет
   * (страница новой сессии) — заводим её заглушкой: первое сообщение создаст её на диске.
   */
  async function runBangCommand(command: string) {
    if (!command || !config) return;
    let sid = activeId;
    let cwd = active?.cwd || activeLive?.cwd || config.lastCwd;
    if (!sid) {
      sid = crypto.randomUUID();
      cwd = newCwd || config.lastCwd;
      const ph: SessionInfo = { id: sid, title: '!' + command.slice(0, 70), firstPrompt: '!' + command, cwd, lastModified: Date.now(), createdAt: Date.now(), fileSize: 0, archived: false, gitBranch: '' };
      placeholders.current.set(sid, ph);
      setSessions((prev) => [ph, ...prev]);
      window.api.setDefaults({ lastCwd: cwd });
      selectSession(sid, true);
    }
    const localId = 'bash-' + ++localCounter.current;
    const id = sid;
    updateView(id, (v) => ({ ...v, loaded: true, messages: [...v.messages, { type: 'local-bash', uuid: localId, command, running: true, ts: Date.now() }] }));
    const r: any = await window.api.runBang(cwd, command);
    const stdout = String(r?.stdout ?? '');
    const stderr = String(r?.stderr ?? r?.error ?? '');
    updateView(id, (v) => ({ ...v, messages: v.messages.map((m) => (m.uuid === localId ? { ...m, running: false, stdout, stderr, code: r?.code ?? 0 } : m)) }));
    // Для Claude — в том же виде, как это записывает терминальный Claude Code (вывод обрезаем)
    const cut = (t: string) => (t.length > 30000 ? t.slice(0, 30000) + '\n…[обрезано]' : t);
    shellCtx.current[id] = [...(shellCtx.current[id] ?? []), `<bash-input>${command}</bash-input>\n<bash-stdout>${cut(stdout)}</bash-stdout><bash-stderr>${cut(stderr)}</bash-stderr>`];
  }

  /** Строка-пометка в ленте открытой сессии (ответ на команду приложения). */
  const notice = (text: string, tone: 'info' | 'error' = 'info') => activeId && updateView(activeId, (v) => ({ ...v, messages: [...v.messages, { type: 'local-notice', text, tone }] }));

  /**
   * Команды, которые выполняет само приложение. Возвращает true, если команда своя
   * (тогда в Claude ничего не уходит). Остальные «/…» уходят в CLI как есть (/compact и т.п.).
   */
  async function runAppCommand(text: string): Promise<boolean> {
    const m = /^\/([a-z-]+)\s*([\s\S]*)$/i.exec(text);
    if (!m) return false;
    const cmd = m[1].toLowerCase();
    const arg = m[2].trim();
    if (cmd === 'login' || cmd === 'logout') {
      // Без модуля входа через claude.ai — просто окно аккаунтов (API-ключ, логин терминала)
      if (config?.features?.claudeaiLogin) setDialog({ kind: 'accounts', loginFor: accounts.find((a) => a.id === accountId)?.kind === 'token' ? '' : accountId });
      else setDialog({ kind: 'accounts' });
      return true;
    }
    if (cmd === 'clear' || cmd === 'new') {
      // Как в Claude Code: чистый разговор — новая сессия в той же папке (старая остаётся в списке)
      if (active?.cwd) setNewCwd(active.cwd);
      newSession();
      return true;
    }
    if (cmd === 'rename') {
      if (!activeId) return true;
      let title = arg;
      if (!title) {
        notice(t('Придумываю название…'));
        const r: any = await window.api.generateTitle(activeId);
        if (r?.error) {
          notice(t('Не удалось придумать название: {error}', { error: String(r.error) }), 'error');
          return true;
        }
        title = r.title;
      }
      setSessions((prev) => prev.map((x) => (x.id === activeId ? { ...x, title } : x)));
      const ph = placeholders.current.get(activeId);
      if (ph) ph.title = title;
      await window.api.renameSession(activeId, title);
      notice(t('Сессия переименована: «{title}»', { title }));
      return true;
    }
    if (cmd === 'remote-control' || cmd === 'rc') {
      if (!activeId || !active) {
        notice(t('Сначала открой сессию (или начни новую) — Remote Control включается для неё'));
        return true;
      }
      await toggleRemote(active, !/^(off|выкл|stop)$/i.test(arg), arg && !/^(off|выкл|stop)$/i.test(arg) ? arg : undefined);
      return true;
    }
    if (cmd === 'help') {
      const all = [...APP_COMMANDS, ...(config?.commands ?? []).filter((c) => !APP_COMMANDS.some((a) => a.name === c.name))];
      notice(t('Команды (набери «/» — появится подсказка):') + '\n' + all.map((c) => `/${c.name}${(c as any).hint ? ' ' + (c as any).hint : ''} — ${c.description ?? ''}`).join('\n'));
      return true;
    }
    if (cmd === 'status') {
      const acc = accounts.find((a) => a.id === accountId);
      const lim = config?.limits[accountId];
      notice(
        [
          t('Аккаунт: {name}', { name: `${acc?.name ?? accountId}${config?.accountInfo[accountId]?.email ? ' (' + config.accountInfo[accountId].email + ')' : ''}` }),
          t('Модель: {model} · effort: {effort} · режим: {mode}', { model, effort, mode }),
          lim ? t('Лимиты: 5 часов {h}%, неделя {w}%', { h: lim.fiveHour?.utilization ?? '—', w: lim.sevenDay?.utilization ?? '—' }) : '',
          active ? t('Папка: {cwd}', { cwd: active.cwd }) : '',
          activeId ? `${t('Сессия: {id}', { id: activeId })}${activeLive?.alive ? ' ' + t('(процесс запущен)') : ''}${activeLive?.remoteUrl ? ' · ' + t('Remote Control включён') : ''}` : '',
        ]
          .filter(Boolean)
          .join('\n'),
      );
      return true;
    }
    if (cmd === 'model') {
      if (!arg) {
        notice(t('Модели: {list}. Пример: /model opus', { list: models.map((x) => x.value).join(', ') }));
        return true;
      }
      const found = models.find((x) => x.value.toLowerCase() === arg.toLowerCase() || x.displayName.toLowerCase() === arg.toLowerCase());
      changeSetting('model', found?.value ?? arg);
      notice(t('Модель: {name}', { name: found?.displayName ?? arg }));
      return true;
    }
    if (cmd === 'effort') {
      const ok = ['low', 'medium', 'high', 'xhigh', 'max'];
      if (!ok.includes(arg.toLowerCase())) {
        notice(t('Уровни: {list}. Пример: /effort high', { list: ok.join(', ') }));
        return true;
      }
      changeSetting('effort', arg.toLowerCase());
      notice('Effort: ' + arg.toLowerCase());
      return true;
    }
    if (cmd === 'export') {
      if (!activeId || !view) return true;
      const md = buildItems(view.messages)
        .map((it) => (it.kind === 'user' ? `**${t('Я')}:** ${it.text}` : it.kind === 'text' ? it.text : it.kind === 'command' ? `\`${it.text}\`` : ''))
        .filter(Boolean)
        .join('\n\n');
      const file = await window.api.saveText(`${(active?.title ?? 'session').replace(/[\\/:*?"<>|]+/g, '_').slice(0, 60)}.md`, `# ${active?.title ?? ''}\n\n${md}\n`);
      if (file) notice(t('Сохранено: {file}', { file: String(file) }));
      return true;
    }
    if (cmd === 'resume') {
      if (!sidebarOpen) setSidebarOpen(true);
      window.setTimeout(() => (document.querySelector('.search input') as HTMLInputElement | null)?.focus(), 50);
      return true;
    }
    if (cmd === 'memory') {
      window.api.openPath('', `${config?.home}\\.claude\\CLAUDE.md`);
      return true;
    }
    if (cmd === 'exit' || cmd === 'quit') {
      if (activeId) window.api.stop(activeId);
      notice(t('Процесс сессии закрыт — её можно продолжить здесь, в десктопе или в терминале'));
      return true;
    }
    return false;
  }

  /** Данные для запуска процесса сессии (как при отправке, только без текста). */
  function sessionPayload(s: SessionInfo): SendPayload {
    const p = config?.sessionPrefs[s.id] ?? {};
    return {
      sessionId: s.id,
      isNew: false,
      cwd: s.cwd || live[s.id]?.cwd || config!.lastCwd,
      content: '',
      accountId: p.accountId ?? config!.defaultAccountId,
      model: p.model ?? config!.model,
      effort: p.effort ?? config!.effort,
      permissionMode: live[s.id]?.permissionMode ?? p.permissionMode ?? config!.permissionMode,
    };
  }

  /** Включить/выключить Remote Control: сессию можно продолжить с телефона (приложение Claude) или на claude.ai/code. */
  async function toggleRemote(s: SessionInfo, enable: boolean, name?: string) {
    const show = (text: string, tone: 'info' | 'error' = 'info') => updateView(s.id, (v) => ({ ...v, messages: [...v.messages, { type: 'local-notice', text, tone }] }));
    if (!enable) {
      await window.api.remoteControl(sessionPayload(s), false);
      show(t('Remote Control выключен'));
      return;
    }
    show(t('Включаю Remote Control…'));
    let r: any = await window.api.remoteControl(sessionPayload(s), true, name || s.title);
    if (r?.busy) {
      const where = [...new Set(r.busy.map((h: any) => t(h.where)))].join(', ');
      if (!window.confirm(t('Сессию сейчас держит: {where}. Если включить Remote Control здесь, переписка может разойтись. Всё равно включить?', { where }))) return;
      r = await window.api.remoteControl({ ...sessionPayload(s), force: true }, true, name || s.title);
    }
    if (r?.error) show(r.error, 'error');
    else if (r?.url) show(t('Remote Control включён: продолжай с телефона (приложение Claude → Code) или по ссылке {url}', { url: String(r.url) }));
  }

  /** Ответвить сессию с сообщения (кнопка под сообщением): новая сессия с перепиской до этого места. */
  async function forkFrom(uuid: string) {
    if (!activeId) return;
    const r: any = await window.api.forkSession(activeId, uuid);
    if (r?.error) return notice(t('Не удалось ответвить: {error}', { error: String(r.error) }), 'error');
    await reloadSessions();
    selectSession(r.id);
  }

  /**
   * Отмотать к моменту перед сообщением (кнопка под репликой, Esc Esc): переписку
   * (следующий ответ пойдёт с этого места, текст сообщения вернётся в поле ввода),
   * файлы (правки Claude после него отменяются) или всё сразу.
   */
  /** Короткая всплывающая подсказка (плашка внизу окна) на 4 секунды. */
  const flash = (text: string) => {
    setToast(text);
    window.setTimeout(() => setToast((cur) => (cur === text ? '' : cur)), 4000);
  };

  async function doRewind(uuid: string, parentUuid: string | null, mode: 'conversation' | 'files' | 'both', text: string) {
    if (!activeId || !active) return;
    if (live[activeId]?.running) return notice(t('Сначала останови ответ (Esc), потом отматывай'), 'error');
    const r: any = await window.api.rewind(sessionPayload(active), uuid, parentUuid, mode);
    if (r?.error) return notice(r.error, 'error');
    if (mode !== 'files') {
      // Как Esc Esc в Claude Code: выбранное сообщение и всё после него исчезает из ленты, а его текст —
      // в поле ввода. Перечитываем ровно как в файле: «защита незаписанных реплик» здесь вредна —
      // она вернула бы спрятанные реплики этого запуска обратно (и казалось, что ничего не отмоталось)
      await loadView(activeId, true);
      setDrafts((prev) => ({ ...prev, [activeId]: { text, images: [] } }));
    }
    const nFiles = r?.files?.filesChanged?.length;
    // Не строкой в переписке, а всплывающей подсказкой на пару секунд — в ленте после отмотки ничего лишнего.
    // Каждый вариант — целой фразой (с числом файлов и без), чтобы перевод не склеивался из кусков
    flash(
      mode === 'files'
        ? nFiles !== undefined
          ? t('Файлы откачены ({n})', { n: nFiles })
          : t('Файлы откачены')
        : mode === 'both' && nFiles !== undefined
          ? t('Отмотано, файлы откачены ({n}) — следующий ответ пойдёт отсюда, текст сообщения в поле ввода', { n: nFiles })
          : t('Отмотано — следующий ответ пойдёт отсюда, текст сообщения в поле ввода'),
    );
  }

  /**
   * Лимит аккаунта кончился — продолжить эту сессию с другого аккаунта: аккаунт сессии меняется
   * (процесс перезапустится с resume под ним, переписка сохранится), автопродолжение снимается,
   * уходит «Продолжай».
   */
  function continueWithAccount(sid: string, accountId: string) {
    if (!config) return;
    setConfig((c) => (c ? { ...c, sessionPrefs: { ...c.sessionPrefs, [sid]: { ...c.sessionPrefs[sid], accountId } } } : c));
    window.api.setSessionPrefs(sid, { accountId });
    if (config.autoContinue?.pending?.[sid]) window.api.setAutoContinue(sid, false);
    markSet(setLimitHit, sid, false);
    sendPending(sid, [{ id: 'acc-' + Date.now(), draft: { text: config.autoContinue?.text || 'Продолжай', images: [] } }], { accountId });
  }

  /** Кнопка (или список, если аккаунтов несколько) «Продолжить с другого аккаунта» — сначала самые свободные. */
  function otherAccountsButton(sid: string) {
    if (!config) return null;
    const current = config.sessionPrefs[sid]?.accountId ?? config.defaultAccountId;
    const used = (id: string) => config.limits[id]?.fiveHour?.utilization ?? 0;
    const others = accounts.filter((a) => a.id !== current).sort((a, b) => used(a.id) - used(b.id));
    if (!others.length) return null;
    const hint = t('Сессия продолжится с этого аккаунта: процесс перезапустится, переписка сохранится');
    if (others.length === 1)
      return (
        <button className="btn small primary" title={hint} onClick={() => continueWithAccount(sid, others[0].id)}>
          {t('Продолжить с «{name}»', { name: others[0].name })}
        </button>
      );
    return (
      <Dropdown
        className="banner-dropdown"
        value=""
        title={hint}
        label={t('Продолжить с другого аккаунта')}
        options={others.map((a) => ({ value: a.id, label: `${a.name} · ${Math.round(used(a.id))}%` }))}
        onChange={(id) => continueWithAccount(sid, id)}
      />
    );
  }

  /** «Цитировать»: выделенный текст — цитатой в поле ввода (после того, что там уже написано). */
  function quoteToComposer(text: string) {
    const q = quoteBlock(text);
    if (!q) return;
    setDraft({ ...draft, text: (draft.text.trim() ? draft.text.replace(/\s*$/, '') + '\n\n' : '') + q });
    requestAnimationFrame(() => {
      const ta = document.querySelector<HTMLTextAreaElement>('.composer:not(.side-chat-input) textarea');
      if (!ta) return;
      ta.focus();
      ta.setSelectionRange(ta.value.length, ta.value.length);
    });
  }

  /**
   * «Спросить в боковом чате»: ответвить сессию по тот ход, где выделен текст, и открыть
   * ветку справа с цитатой в поле. Основная переписка не меняется. Если боковой чат этой
   * сессии уже открыт — цитата просто дописывается в его поле.
   */
  async function openSideChat(text: string, uuid?: string) {
    if (!activeId || !active || !config) return;
    if (sideChat && sideChat.parent === activeId && panel === 'side') {
      setSideChat({ ...sideChat, quote: text });
      return;
    }
    const title = t('Боковой чат: {text}', { text: text.replace(/\s+/g, ' ').trim().slice(0, 50) });
    const r = await window.api.forkSession(activeId, uuid, title);
    if ('error' in r) return notice(t('Не удалось открыть боковой чат: {error}', { error: String(r.error) }), 'error');
    // Настройки ветки — как у родителя (аккаунт, модель, режим), а пока список не обновился — заглушка с папкой
    const prefs = config.sessionPrefs[activeId] ?? {};
    setConfig((c) => (c ? { ...c, sessionPrefs: { ...c.sessionPrefs, [r.id]: prefs } } : c));
    placeholders.current.set(r.id, { ...active, id: r.id, title, forkOf: activeId, createdAt: Date.now(), lastModified: Date.now() });
    updateView(r.id, (v) => ({ ...v, messages: [] }));
    sideIds.current.add(r.id);
    setSideChat({ id: r.id, parent: activeId, title, quote: text });
    if (browser.open) window.api.browserOpen(false);
    setPanel('side');
    reloadSessions();
  }

  // Выделение текста в ленте → кнопки над ним; клик мимо, прокрутка или пустое выделение — убрать
  const onTranscriptMouseUp = () => {
    window.setTimeout(() => {
      const sel = window.getSelection();
      const text = sel?.toString().trim() ?? '';
      const scroll = scrollRef.current;
      if (!sel || !text || !sel.rangeCount || !scroll || !scroll.contains(sel.anchorNode)) return setSelBar(null);
      const range = sel.getRangeAt(0);
      const rect = range.getBoundingClientRect();
      // Ход, к которому относится выделение: ближайший конец хода (у него id «msg-<uuid>») не выше выделения
      let uuid: string | undefined;
      let item = (range.startContainer instanceof Element ? range.startContainer : range.startContainer.parentElement)?.closest('.item') as HTMLElement | null;
      for (let el = item; el; el = el.nextElementSibling as HTMLElement | null) {
        if (el.id?.startsWith('msg-')) {
          uuid = el.id.slice(4);
          break;
        }
      }
      setSelBar({ x: Math.round(rect.left + rect.width / 2), y: Math.round(rect.top), text, uuid });
    }, 0);
  };
  useEffect(() => {
    if (!selBar) return;
    const hide = (e: Event) => {
      if (e.target instanceof Element && e.target.closest('.sel-bar')) return;
      setSelBar(null);
    };
    const onSel = () => {
      if (!window.getSelection()?.toString().trim()) setSelBar(null);
    };
    document.addEventListener('mousedown', hide, true);
    document.addEventListener('selectionchange', onSel);
    scrollRef.current?.addEventListener('scroll', hide, { passive: true });
    const el = scrollRef.current;
    return () => {
      document.removeEventListener('mousedown', hide, true);
      document.removeEventListener('selectionchange', onSel);
      el?.removeEventListener('scroll', hide);
    };
  }, [selBar]);

  /** Закрепить сообщение как главу (или убрать из глав). */
  function togglePin(uuid: string, text: string) {
    if (!activeId || !config) return;
    const list = config.chapters?.[activeId] ?? [];
    const next = list.some((c) => c.uuid === uuid) ? list.filter((c) => c.uuid !== uuid) : [...list, { uuid, title: text.replace(/\s+/g, ' ').trim().slice(0, 70) || t('Глава') }];
    setConfig((c) => (c ? { ...c, chapters: { ...c.chapters, [activeId]: next } } : c));
    window.api.setChapters(activeId, next);
  }

  /**
   * Отправить сообщения из очереди «пока Claude отвечает» в сессию sid
   * (после конца ответа — все вместе одним сообщением, или одно — сразу).
   */
  async function sendPending(sid: string, items: Pending[], overrides?: Partial<SendPayload>) {
    if (!config || !items.length) return;
    setPending((prev) => ({ ...prev, [sid]: (prev[sid] ?? []).filter((p) => !items.some((i) => i.id === p.id)).map((p, k) => (k === 0 && p.round ? { ...p, round: false } : p)) }));
    const merged: Draft = { text: items.map((i) => i.draft.text.trim()).filter(Boolean).join('\n\n'), images: items.flatMap((i) => i.draft.images) };
    const content = draftContent(merged);
    const info = sessions.find((x) => x.id === sid) ?? placeholders.current.get(sid);
    const p = config.sessionPrefs[sid] ?? {};
    const localId = 'local-' + ++localCounter.current;
    const payload: SendPayload = {
      sessionId: sid,
      isNew: false,
      cwd: info?.cwd || live[sid]?.cwd || config.lastCwd,
      content,
      accountId: p.accountId ?? config.defaultAccountId,
      model: p.model ?? config.model,
      effort: p.effort ?? config.effort,
      permissionMode: live[sid]?.permissionMode ?? p.permissionMode ?? config.permissionMode,
      localId,
      ...overrides,
    };
    updateView(sid, (v) => ({ ...v, messages: [...v.messages, { type: 'user', uuid: localId, ts: Date.now(), message: { role: 'user', content } }], turnStartedAt: v.turnStartedAt || Date.now() }));
    clearInterrupted(sid);
    delete cancelMode.current[sid];
    const r = await window.api.send(payload);
    if ('queued' in r) queuedPayloads.current.set(localId, { payload, draft: merged });
    else if ('busy' in r) setDialog({ kind: 'busy', holders: r.busy, payload, local: localId, draft: merged });
    else if ('error' in r) {
      // Не ушло: реплику убираем, текст — в поле; ход не начался — следующие круги очереди не должны ждать
      updateView(sid, (v) => ({ ...v, turnStartedAt: 0, messages: [...v.messages.filter((m) => m.uuid !== localId), { type: 'local-notice', text: r.error, tone: 'error' }] }));
      setDrafts((prev) => ({ ...prev, [sid]: merged }));
    }
  }

  // Неотправленное (очередь «пока Claude отвечает» и «ждёт связь») — в хранилище, чтобы
  // пережило перезапуск: при следующем запуске вернётся в поле ввода своей сессии
  useEffect(() => {
    const unsent: Record<string, Draft[]> = {};
    for (const [sid, items] of Object.entries(pending)) for (const it of items) (unsent[sid] ??= []).push(it.draft);
    for (const q of queue) {
      const d = queuedPayloads.current.get(q.localId)?.draft;
      if (d) (unsent[q.sessionId] ??= []).push(d);
    }
    try {
      if (Object.keys(unsent).length) localStorage.setItem(UNSENT_KEY, JSON.stringify(unsent));
      else localStorage.removeItem(UNSENT_KEY);
    } catch {}
  }, [pending, queue]);

  /** Сессия снова пошла в работу — снять отметку «ответ прервался перезапуском». */
  const clearInterrupted = (sid: string) => {
    if (!config?.interrupted?.[sid]) return;
    setConfig((c) => {
      if (!c?.interrupted) return c;
      const { [sid]: _, ...rest } = c.interrupted;
      return { ...c, interrupted: rest };
    });
    window.api.clearInterrupted(sid);
  };

  // «Отправить сейчас» у нескольких сообщений подряд: нажатия в пределах секунды собираются и
  // уходят одним сообщением — не полагаемся на то, как склеит свою очередь Claude Code.
  // Каждое нажатие продлевает ожидание ещё на секунду; если ответ кончится раньше —
  // вся очередь и так уйдёт одним сообщением (ниже).
  const nowTimers = useRef<Record<string, number>>({});
  const pendingRef = useRef(pending);
  pendingRef.current = pending;
  function sendNow(sid: string, p: Pending) {
    setPending((prev) => ({ ...prev, [sid]: (prev[sid] ?? []).map((x) => (x.id === p.id ? { ...x, now: true } : x)) }));
    window.clearTimeout(nowTimers.current[sid]);
    nowTimers.current[sid] = window.setTimeout(() => {
      delete nowTimers.current[sid];
      const items = (pendingRef.current[sid] ?? []).filter((x) => x.now);
      if (items.length) sendPending(sid, items);
    }, 1000);
  }

  // Ответ закончился — отправить то, что ждало в очереди
  const flushing = useRef<Set<string>>(new Set());
  useEffect(() => {
    for (const [sid, items] of Object.entries(pending)) {
      // Ход ещё идёт (или только что отправили предыдущий круг и он не начался) — ждём
      if (!items.length || live[sid]?.running || views[sid]?.turnStartedAt || flushing.current.has(sid)) continue;
      // Первый круг: от начала до следующего сообщения с пометкой «Отдельно»
      const k = items.findIndex((p, i) => i > 0 && p.round);
      const batch = k > 0 ? items.slice(0, k) : items;
      flushing.current.add(sid);
      sendPending(sid, batch).finally(() => flushing.current.delete(sid));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [live, pending, views]);

  /** Очередь: перетащить сообщение на место другого (до или после него). */
  const dragPending = useRef<string | null>(null);
  const [dropAt, setDropAt] = useState<{ id: string; after: boolean } | null>(null);
  function movePending(sid: string, fromId: string, toId: string, after: boolean) {
    setPending((prev) => {
      const list = [...(prev[sid] ?? [])];
      const from = list.findIndex((x) => x.id === fromId);
      if (from < 0 || fromId === toId) return prev;
      const [item] = list.splice(from, 1);
      let to = list.findIndex((x) => x.id === toId);
      if (to < 0) return prev;
      if (after) to++;
      list.splice(to, 0, item);
      // Первому пометка круга не нужна
      if (list[0]?.round) list[0] = { ...list[0], round: false };
      return { ...prev, [sid]: list };
    });
  }
  /** «Отдельно»: с этого сообщения начинается следующий круг (и обратно). */
  const toggleRound = (sid: string, id: string) =>
    setPending((prev) => ({ ...prev, [sid]: (prev[sid] ?? []).map((x) => (x.id === id ? { ...x, round: !x.round } : x)) }));

  /** «Не отправлять» сообщение из очереди: убрать реплику, вернуть текст в поле. */
  async function cancelQueued(item: QueueItem) {
    await window.api.cancelQueued(item.localId);
    const saved = queuedPayloads.current.get(item.localId);
    queuedPayloads.current.delete(item.localId);
    updateView(item.sessionId, (v) => ({ ...v, turnStartedAt: 0, messages: v.messages.filter((m) => m.uuid !== item.localId) }));
    if (saved?.draft) setDrafts((prev) => ({ ...prev, [item.sessionId]: saved.draft! }));
  }

  /** Отмена из окна «сессия занята»: убрать реплику, вернуть текст. */
  function cancelBusy(d: Extract<DialogState, { kind: 'busy' }>) {
    updateView(d.payload.sessionId, (v) => ({ ...v, turnStartedAt: 0, messages: v.messages.filter((m) => m.uuid !== d.local) }));
    if (d.draft) setDrafts((prev) => ({ ...prev, [d.payload.sessionId]: d.draft! }));
    setDialog(null);
  }

  /** Боковая панель изменилась (группы, порядок, свёрнутые ветки) — сохранить. */
  function saveSidebar(sb: SidebarState) {
    setConfig((c) => (c ? { ...c, sidebar: sb } : c));
    window.api.setSidebar(sb);
  }

  // ───────────── Прокрутка ленты ─────────────

  const scrollRef = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const [atBottom, setAtBottom] = useState(true);
  const view = activeId ? views[activeId] : undefined;
  const items = useMemo(() => buildItems(view?.messages ?? []), [view?.messages]);
  // В длинных сессиях (тысячи записей) рисуем хвост, ранние — по кнопке
  const [shownCount, setShownCount] = useState(300);
  useEffect(() => setShownCount(300), [activeId]);

  // Переход из поиска по всем сессиям (боковая панель): сессия открыта и загружена — показать
  // ранние записи, если нужное сообщение среди них, и открыть поиск по переписке с тем же запросом,
  // встав на совпадение в этом сообщении
  useEffect(() => {
    if (!findReq || findReq.sid !== activeId || !view?.loaded) return;
    if (findReq.uuid) {
      const idx = items.findIndex((it) => (it.kind === 'user' || it.kind === 'text') && it.uuid === findReq.uuid);
      if (idx >= 0 && idx < items.length - shownCount) setShownCount(items.length - idx + 20);
    }
    setFindInit({ query: findReq.query, uuid: findReq.uuid, n: findReq.n });
    setFindOpen(true);
    setFindReq(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [findReq, activeId, view?.loaded, items]);
  // Сколько ранних записей спрятано. Пока ты не внизу, окно не сдвигается: новые записи снизу
  // не выталкивают верхние — иначе всё содержимое уезжало вверх на высоту выпавшей записи
  // и казалось, что ленту «переносит» на каждой строке ответа
  const hiddenPrev = useRef({ id: '', n: 0 });
  const hiddenNatural = Math.max(0, items.length - shownCount);
  const hiddenCount = !atBottom && hiddenPrev.current.id === (activeId ?? '') ? Math.min(hiddenPrev.current.n, hiddenNatural) : hiddenNatural;
  hiddenPrev.current = { id: activeId ?? '', n: hiddenCount };
  const visibleItems = useMemo(() => (hiddenCount ? items.slice(hiddenCount) : items), [items, hiddenCount]);

  // Прилипание к низу. Решает только пользователь: прокрутил колесом (клавишами, ползунком)
  // вверх хоть немного — прилипание выключено; докрутил до самого низа — снова включено.
  // Пока прилипло, лента держится внизу при ЛЮБОМ изменении высоты (новые записи, печатающийся
  // текст, строка «Работаю…», плашки, раскрытые блоки, догрузившиеся картинки) — за этим следит
  // ResizeObserver, а не только смена списка. Свою прокрутку окно помечает и не путает с ручной.
  const lastTop = useRef(0);
  const ownTop = useRef<number | null>(null);
  const setStick = (v: boolean) => {
    stick.current = v;
    setAtBottom((prev) => (prev === v ? prev : v));
  };
  const toBottom = useCallback(() => {
    const el = scrollRef.current;
    if (!el || !stick.current) return;
    const target = el.scrollHeight - el.clientHeight;
    if (Math.abs(el.scrollTop - target) < 1) return;
    ownTop.current = target;
    el.scrollTop = target;
  }, []);

  useEffect(() => {
    setStick(true);
    requestAnimationFrame(toBottom);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeId]);
  useEffect(() => {
    toBottom();
  }, [items, view?.streaming, perms.length, toBottom]);

  // ── Место чтения при изменении ширины (окно уже/шире, открылась боковая панель) ──
  // Строки перестраиваются, высота текста меняется, и при том же scrollTop видна уже другая
  // часть — ленту «подбрасывало». Поэтому постоянно помним, что стоит у верхнего края: самый
  // глубокий блок (абзац, пункт списка, код), пересекающий «строку чтения» чуть ниже края, и
  // долю, на которую он прокручен. После перестройки возвращаем ту же точку текста к краю.
  // Прилипшая к низу лента так и остаётся внизу (toBottom).
  // Якорь: символ текста у строки чтения (узел + позиция и его отступ от строки) — точнее всего,
  // даже в огромном абзаце; если у строки чтения нет текста (картинка, промежуток) — блок и доля
  // atEnd — ты стоял у самого низа: после изменения ширины — снова вниз (надёжнее признака
  // прилипания, который в редкий момент может ещё не успеть выставиться)
  const readAnchor = useRef<{ el?: Element; ratio: number; text?: { node: Text; offset: number; dy: number }; atEnd?: boolean } | null>(null);
  const READ_LINE = 8; // px от верхнего края ленты
  const LEAF = /^(P|LI|PRE|H[1-6]|TD|TH|BLOCKQUOTE|IMG|TABLE)$/;
  const rememberAnchor = () => {
    const sc = scrollRef.current;
    if (!sc) return;
    if (sc.scrollHeight - sc.scrollTop - sc.clientHeight <= 4) {
      readAnchor.current = { ratio: 0, atEnd: true };
      return;
    }
    const line = sc.getBoundingClientRect().top + READ_LINE;
    let parent: Element | null = sc.querySelector(':scope > .column');
    let found: Element | null = null;
    for (let depth = 0; parent && depth < 8; depth++) {
      let next: Element | null = null;
      for (const ch of parent.children) {
        const r = ch.getBoundingClientRect();
        if (r.height > 0 && r.bottom > line) {
          if (r.top <= line) next = ch; // пересекает строку чтения — спускаемся в него
          break; // начинается ниже строки — якорем остаётся родитель
        }
      }
      if (!next) break;
      found = next;
      parent = LEAF.test(next.tagName) ? null : next; // в абзац/пункт/код глубже не идём
    }
    if (!found) {
      readAnchor.current = null;
      return;
    }
    const r = found.getBoundingClientRect();
    readAnchor.current = { el: found, ratio: r.height ? (line - r.top) / r.height : 0 };
    // Символ текста у строки чтения — у левого края найденного блока (пузырь твоего сообщения
    // прижат вправо: у левого края колонки там пусто)
    const pos = document.caretRangeFromPoint(r.left + Math.min(24, r.width / 4), line);
    const node = pos?.startContainer;
    if (node && node.nodeType === Node.TEXT_NODE && sc.contains(node) && (node as Text).length) {
      const offset = Math.min(pos!.startOffset, (node as Text).length - 1);
      const rr = document.createRange();
      rr.setStart(node, offset);
      rr.setEnd(node, offset + 1);
      const rect = rr.getClientRects()[0] ?? rr.getBoundingClientRect();
      if (rect && rect.height) readAnchor.current.text = { node: node as Text, offset, dy: rect.top - line };
    }
  };
  const restoreAnchor = () => {
    const sc = scrollRef.current;
    const a = readAnchor.current;
    if (!sc || !a) return;
    if (a.atEnd) {
      setStick(true);
      toBottom();
      return;
    }
    if (!a.el || !a.el.isConnected) return;
    const line = sc.getBoundingClientRect().top + READ_LINE;
    let delta: number;
    const tx = a.text;
    if (tx && tx.node.isConnected && tx.offset < tx.node.length) {
      // Тот же символ — снова на том же расстоянии от строки чтения
      const rr = document.createRange();
      rr.setStart(tx.node, tx.offset);
      rr.setEnd(tx.node, tx.offset + 1);
      const rect = rr.getClientRects()[0] ?? rr.getBoundingClientRect();
      delta = Math.round(rect.top - line - tx.dy);
    } else {
      const r = a.el.getBoundingClientRect();
      delta = Math.round(r.top + a.ratio * r.height - line);
    }
    if (!delta) return;
    ownTop.current = sc.scrollTop + delta;
    sc.scrollTop += delta;
    lastTop.current = sc.scrollTop;
  };
  // Пока ширина меняется (тянешь край окна — много шагов подряд), якорь не перезаписываем:
  // иначе он «съезжал» бы на строку за каждый шаг, и после «уже → как было» место сдвигалось
  const resizingUntil = useRef(0);
  const anchorRaf = useRef(0);
  const rememberAnchorSoon = () => {
    if (anchorRaf.current) return;
    anchorRaf.current = requestAnimationFrame(() => {
      anchorRaf.current = 0;
      if (!stick.current) rememberAnchor();
    });
  };

  // Любое изменение размеров ленты или окна — снова вниз (если прилипло); изменилась ширина,
  // а лента не прилипла — вернуть место чтения
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    let lastW = el.clientWidth;
    const ro = new ResizeObserver(() => {
      const w = el.clientWidth;
      if (w !== lastW) {
        lastW = w;
        resizingUntil.current = Date.now() + 400;
        if (!stick.current) restoreAnchor();
      }
      toBottom();
      if (!stick.current && Date.now() > resizingUntil.current) rememberAnchor();
    });
    ro.observe(el);
    if (el.firstElementChild) ro.observe(el.firstElementChild);
    return () => ro.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeId, !!view, toBottom]);

  // Прокрутка вверх отлипает ленту, только если это сделал ты: колесо, клавиши в ленте или
  // ползунок (зажатая кнопка мыши). Раньше любое уменьшение scrollTop считалось твоим —
  // а его делает и сам браузер: поле ввода при подстройке высоты на миг сжималось, лента
  // становилась выше, прокрутка урезалась — и прилипание слетало (тем чаще, чем больше
  // строк в поле). Теперь такие «сами собой» сдвиги ничего не выключают.
  const userScrollAt = useRef(0);
  const pointerInScroll = useRef(false);
  useEffect(() => {
    const up = () => (pointerInScroll.current = false);
    window.addEventListener('mouseup', up);
    return () => window.removeEventListener('mouseup', up);
  }, []);
  const onScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const top = el.scrollTop;
    const atEnd = el.scrollHeight - top - el.clientHeight <= 4;
    // Своя прокрутка (toBottom) — не решение пользователя
    if (ownTop.current !== null && Math.abs(top - ownTop.current) < 2) {
      ownTop.current = null;
      lastTop.current = top;
      return;
    }
    const byUser = pointerInScroll.current || Date.now() - userScrollAt.current < 700;
    if (atEnd) setStick(true);
    else if (byUser && top < lastTop.current - 1) setStick(false); // ушёл вверх ползунком или клавишами
    else if (!byUser && stick.current) toBottom(); // браузер сдвинул сам — вернуть вниз
    lastTop.current = top;
    if (Date.now() > resizingUntil.current) rememberAnchorSoon(); // где читаешь — на случай, если сейчас изменится ширина
  };
  // Колесо вверх — сразу отлипнуть (даже если до низа пара пикселей)
  const onWheel = (e: React.WheelEvent) => {
    userScrollAt.current = Date.now();
    if (e.deltaY < 0) setStick(false);
  };
  // Клавиши прокрутки в ленте (после клика в ней): PageUp, ↑, Home и т. п.
  const onScrollKey = (e: React.KeyboardEvent) => {
    if (['PageUp', 'PageDown', 'ArrowUp', 'ArrowDown', 'Home', 'End', ' '].includes(e.key)) userScrollAt.current = Date.now();
  };

  // Заголовок окна
  useEffect(() => {
    document.title = active ? `${active.title} — Claude Shell` : 'Claude Shell';
  }, [active?.title]);

  // Тик раз в секунду для таймера ответа (только пока идёт ответ)
  const running = !!activeLive?.running;
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => setTick((x) => x + 1), 1000);
    return () => clearInterval(t);
  }, [running]);

  // Значки «что нового» для боковой панели (хук — до раннего return ниже): свои (unseen) важнее; дальше — из десктопа, если
  // событие там случилось позже, чем ты открывал сессию здесь. Открытая сейчас сессия — без значка.
  const sidebarUnseen = useMemo(() => {
    const out: Record<string, UnseenKind> = {};
    for (const s of sessions) {
      if (s.desk && s.id !== activeId && s.desk.at > (seenAt[s.id] ?? 0)) out[s.id] = s.desk.kind;
    }
    // Ответ оборвал выход из приложения — красная точка «прервался», пока не откроешь сессию
    for (const [sid, at] of Object.entries(config?.interrupted ?? {})) if (sid !== activeId && at > (seenAt[sid] ?? 0)) out[sid] = 'interrupted';
    return { ...out, ...unseen };
  }, [sessions, seenAt, unseen, activeId, config?.interrupted]);

  // Язык: окно хранит его у себя (localStorage — чтобы первая же отрисовка была на нужном языке),
  // главному процессу (уведомления, тексты ошибок) — копия в конфиге; разошлись — выровнять
  useEffect(() => {
    if (config && (config.language ?? 'ru') !== getLang()) window.api.setDefaults({ language: getLang() });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [config?.language, !!config]);

  // Режим «Чат»: claude.ai выбранного аккаунта на месте ленты; браузер справа на это время спрятан
  const chatAcc = config ? (config.accounts.some((a) => a.id === chatAccount) ? chatAccount : config.defaultAccountId) : '';
  useEffect(() => {
    if (!chatAcc) return;
    if (viewMode === 'chat') {
      window.api.browserSuspend(true);
      window.api.webShow(chatAcc);
    } else {
      window.api.webHide();
      // Страница задач на месте ленты — браузер справа тоже прячем (нативный вид рисуется поверх)
      window.api.browserSuspend(!!page);
    }
  }, [viewMode, chatAcc, page]);
  /** Открыть страницу claude.ai (новый чат, артефакты …) — в режиме «Чат». */
  const openChat = (path?: string) => {
    setViewMode('chat');
    if (chatAcc) window.api.webShow(chatAcc, path);
  };

  if (!config) return <div className="app loading" />;

  const sidebar = config.sidebar ?? emptySidebar();
  const waiting = new Set(perms.map((p) => p.sessionId));
  const queuedIds = new Set(queue.map((q) => q.sessionId));
  const activePerms = perms.filter((p) => p.sessionId === activeId);
  const activeQueue = queue.filter((q) => q.sessionId === activeId);
  const accountName = (id: string) => accounts.find((a) => a.id === id)?.name ?? id;
  const home = config.home;
  const refreshLimits = (id: string) => window.api.refreshAccount(id);
  // Вход через claude.ai — только если подключён его модуль (electron/extras); иначе просто окно аккаунтов
  const canLogin = !!config.features?.claudeaiLogin;
  const openLogin = (id: string) =>
    setDialog(canLogin ? { kind: 'accounts', loginFor: accounts.find((a) => a.id === id)?.kind === 'token' ? '' : id } : { kind: 'accounts' });

  // Лимит текущего аккаунта исчерпан — предложить другой
  const lim = config.limits[accountId];
  const exhausted = lim?.rejected && (!lim.rejected.resetsAt || lim.rejected.resetsAt > Date.now()) ? lim.rejected : null;
  const otherAccount = accounts.find((a) => a.id !== accountId && !config.limits[a.id]?.rejected);
  const pendingSwitch = activeLive?.alive && activeLive.accountId !== accountId;
  // Сессию держит другая программа (а не наш процесс)
  const heldBy = activeId && !activeLive?.alive ? holders[activeId] : undefined;
  // Вход скоро истекает (меньше 3 дней) — напоминание
  const expiring = accounts.find((a) => {
    const exp = config.accountInfo[a.id]?.loginExpiresAt;
    return a.kind !== 'token' && exp && exp - Date.now() < 3 * 86400_000;
  });

  const composer = (
    <Composer
      draft={draft}
      setDraft={setDraft}
      onSend={() => send()}
      onStop={() => activeId && cancelTurn(activeId, 'stop')}
      running={running}
      placeholder={activeId ? t('Ответить Claude…') : t('Опиши задачу…')}
      autoFocusKey={draftKey}
      mode={mode}
      onMode={(v) => changeSetting('permissionMode', v)}
      model={model}
      models={models}
      onModel={(v) => changeSetting('model', v)}
      effort={effort}
      onEffort={(v) => changeSetting('effort', v)}
      accountId={accountId}
      accounts={accounts}
      limits={config.limits}
      accountInfo={config.accountInfo}
      onRefreshLimits={refreshLimits}
      onLogin={openLogin}
      onAccount={(v) => changeSetting('accountId', v)}
      onManageAccounts={() => setDialog({ kind: 'accounts' })}
      cwd={activeId ? active?.cwd || activeLive?.cwd || '' : newCwd}
      home={home}
      recentCwds={config.recentCwds.length ? config.recentCwds : [config.lastCwd]}
      remoteUrl={activeLive?.remoteUrl ?? null}
      onRemote={(action) => {
        if (!active || !activeLive?.remoteUrl) return;
        if (action === 'open') window.api.openExternal(activeLive.remoteUrl);
        else if (action === 'copy') navigator.clipboard.writeText(activeLive.remoteUrl);
        else toggleRemote(active, false);
      }}
      onOpenFolder={(cwd) => cwd && window.api.openPath('', cwd)}
      commands={[...APP_COMMANDS, ...(config.commands ?? []).filter((c) => !APP_COMMANDS.some((a) => a.name === c.name))]}
      {...(activeId
        ? {}
        : {
            onCwd: async (v: string) => {
              if (v === '__pick') {
                const picked = await window.api.pickFolder(newCwd);
                if (picked) setNewCwd(picked);
              } else setNewCwd(v);
            },
          })}
    />
  );

  // Автопродолжение этой сессии после сброса лимита
  const autoPending = config.autoContinue?.pending ?? {};
  // Сессии, куда приходят задачи по расписанию (режим «в той же сессии»): у них синие часы
  const scheduledSessions = new Set((config.tasks ?? []).filter((x) => x.enabled && x.sessionMode === 'same' && x.sessionId).map((x) => x.sessionId!));
  const activeAuto = activeId ? autoPending[activeId] : undefined;
  const activePending = activeId ? pending[activeId] ?? [] : [];

  // Плашки над полем ввода: связь, вход, лимит, смена аккаунта, сессия занята
  const banners = (
    <>
      {activeAuto && (
        <div className="banner">
          <span className="banner-text">
            {activeAuto.resetsAt
              ? t('Лимит кончился. Продолжу сам {when}.', { when: resetText(activeAuto.resetsAt) })
              : t('Лимит кончился. Продолжу сам после сброса.')}
          </span>
          <span className="banner-actions">
            <button className="btn small ghost" onClick={() => activeId && window.api.setAutoContinue(activeId, false)}>
              {t('Не продолжать')}
            </button>
            {activeId && otherAccountsButton(activeId)}
          </span>
        </div>
      )}
      {!activeAuto && activeId && limitHit.has(activeId) && (
        <div className="banner warn">
          <span className="banner-text">{t('Лимит кончился.')}</span>
          <span className="banner-actions">
            <label className="banner-check">
              <input
                type="checkbox"
                checked={!!config.autoContinue?.enabled}
                onChange={(e) => {
                  const enabled = e.target.checked;
                  setConfig((c) => (c ? { ...c, autoContinue: { ...c.autoContinue, enabled } } : c));
                  window.api.autoContinueSettings({ enabled });
                }}
              />
              {t('Всегда продолжать сам')}
            </label>
            <button className="btn small" onClick={() => window.api.setAutoContinue(activeId, true)}>
              {t('Продолжить самому после сброса')}
            </button>
            {otherAccountsButton(activeId)}
          </span>
        </div>
      )}
      {net?.ok === false && (
        <div className="banner warn">
          <span className="banner-text">
            {net.reason === 'country' ? t('Выход в интернет из страны {country} — Claude оттуда недоступен.', { country: net.country }) : t('Нет связи с серверами Claude.')}{' '}
            {t('Сообщения подождут и уйдут сами, когда связь вернётся.')}
          </span>
          <span className="banner-actions">
            <button className="btn small" onClick={() => window.api.netCheck()}>
              {t('Проверить')}
            </button>
          </span>
        </div>
      )}
      {activeQueue.map((q) => (
        <div key={q.localId} className="banner">
          <span className="banner-text">{t('Сообщение ждёт связь с Claude…')}</span>
          <span className="banner-actions">
            <button className="btn small ghost" onClick={() => cancelQueued(q)}>
              {t('Не отправлять')}
            </button>
          </span>
        </div>
      ))}
      {authError && (
        <div className="banner warn">
          <span className="banner-text">{t('Аккаунт «{name}» не залогинен или вход истёк.', { name: accountName(authError.accountId) })}</span>
          <span className="banner-actions">
            <button className="btn small primary" onClick={() => (openLogin(authError.accountId), setAuthError(null))}>
              {canLogin ? t('Войти через браузер') : t('Аккаунты')}
            </button>
            <button className="btn small ghost" onClick={() => setAuthError(null)}>
              {t('Скрыть')}
            </button>
          </span>
        </div>
      )}
      {!authError && expiring && (
        <div className="banner">
          <span className="banner-text">
            {t('Вход «{name}» истекает {when}.', { name: expiring.name, when: resetText(config.accountInfo[expiring.id]?.loginExpiresAt) })}
          </span>
          <span className="banner-actions">
            <button className="btn small" onClick={() => openLogin(expiring.id)}>
              {canLogin ? t('Войти заново') : t('Аккаунты')}
            </button>
          </span>
        </div>
      )}
      {activeId && config.interrupted?.[activeId] && !running && (
        <div className="banner">
          <span className="banner-text">{t('Ответ прервался: приложение закрыли или перезапустили, пока Claude работал.')}</span>
          <span className="banner-actions">
            {/* «Продолжай» уходит Claude как сообщение — не переводится */}
            <button className="btn small" onClick={() => sendPending(activeId, [{ id: 'resume-' + Date.now(), draft: { text: config.autoContinue?.text || 'Продолжай', images: [] } }])}>
              {t('Продолжить')}
            </button>
            <button className="btn small ghost" onClick={() => clearInterrupted(activeId)}>
              {t('Скрыть')}
            </button>
          </span>
        </div>
      )}
      {heldBy?.length ? (
        <div className="banner held">
          {/* 12 px: замок 9 строк пикселей, как цифры текста плашки — ровно по середине */}
          <IconLock size={12} />
          <span className="banner-text">
            {t('Сессия открыта: {where}. Если писать здесь, переписка может разойтись на две ветки.', { where: [...new Set(heldBy.map((h) => t(h.where)))].join(', ') })}
          </span>
          <span className="banner-actions">
            <button className="btn small ghost" onClick={reloadHolders}>
              {t('Проверить')}
            </button>
            <button className="btn small primary" disabled={taking === activeId} onClick={() => activeId && takeOver(activeId)}>
              {taking === activeId ? t('Забираю…') : t('Забрать сюда')}
            </button>
          </span>
        </div>
      ) : null}
    </>
  );

  return (
    <div className="app">
      {sidebarOpen && (
        <Sidebar
          sessions={sessions}
          activeId={activeId}
          live={live}
          waiting={waiting}
          unseen={sidebarUnseen}
          drafts={new Set(Object.keys(drafts).filter((k) => hasDraft(drafts[k])))}
          newDraft={hasDraft(drafts[NEW])}
          mainAccountId={config.defaultAccountId}
          tasksOpen={viewMode === 'code' && page === 'tasks'}
          onSearch={() => setPalette('')}
          onPlugins={() => {
            setViewMode('code');
            setPage('plugins');
          }}
          pluginsOpen={viewMode === 'code' && page === 'plugins'}
          queued={queuedIds}
          limitHit={limitHit}
          autoPending={new Set(Object.keys(autoPending))}
          scheduled={scheduledSessions}
          onOpenFound={openFound}
          mode={viewMode}
          onMode={setViewMode}
          chatAccount={chatAcc}
          onChatAccount={(id) => {
            setChatAccount(id);
            setViewMode('chat');
          }}
          onChatNav={openChat}
          headerButtons={config.features?.headerButtons ?? []}
          holders={holders}
          net={net}
          accounts={accounts}
          accountInfo={config.accountInfo}
          limits={config.limits}
          sidebar={sidebar}
          onSidebar={saveSidebar}
          onSelect={selectSession}
          onNew={newSession}
          onRenameSession={async (s, title) => {
            setSessions((prev) => prev.map((x) => (x.id === s.id ? { ...x, title } : x)));
            await window.api.renameSession(s.id, title);
          }}
          onArchive={async (s, archived) => {
            await window.api.archiveSession(s.id, archived);
            if (archived && s.id === activeId) newSession();
            reloadSessions();
          }}
          onDelete={(s) => setDialog({ kind: 'delete', session: s })}
          onFork={async (s) => {
            const r: any = await window.api.forkSession(s.id);
            if (r?.id) {
              await reloadSessions();
              selectSession(r.id);
            }
          }}
          onRemoteControl={(sess, enable) => {
            selectSession(sess.id);
            toggleRemote(sess, enable);
          }}
          onStop={(id) => window.api.stop(id)}
          onMarkUnread={(id, unread) => {
            // Непрочитана — серая точка «Claude закончил (не прочитано)», пока не откроешь сессию
            // (у открытой сейчас — до следующего клика по ней). Прочитана — как будто открыл.
            if (unread) setUnseen((prev) => ({ ...prev, [id]: 'done' }));
            else {
              clearUnseen(id);
              setSeenAt((prev) => ({ ...prev, [id]: Date.now() }));
            }
          }}
          onOpenFolder={(cwd) => window.api.openPath('', cwd)}
          onNewGroup={(sessionId) => setDialog({ kind: 'group-new', sessionId })}
          onImportDesktop={async () => {
            const r: any = await window.api.importDesktop();
            await reloadConfig();
            setToast(r?.error ? r.error : t('Из десктопа: групп {groups}, сессий в группах {sessions}, закреплённых {pinned}', { groups: r.groups, sessions: r.sessions, pinned: r.pinned }));
            window.setTimeout(() => setToast(''), 5000);
          }}
          onTasks={() => {
            // Задачи — страница на месте ленты (как Scheduled в десктопе)
            setViewMode('code');
            setPage('tasks');
          }}
          onAccounts={() => setDialog({ kind: 'accounts' })}
          onRefreshLimits={refreshLimits}
          onLogin={openLogin}
          onCollapse={() => setSidebarOpen(false)}
        />
      )}

      {viewMode === 'chat' && (
        <ClaudeWeb
          state={webState}
          accountName={accounts.find((a) => a.id === chatAcc)?.name ?? ''}
          sidebarOpen={sidebarOpen}
          onShowSidebar={() => setSidebarOpen(true)}
          onNav={(path) => openChat(path)}
        />
      )}
      {viewMode === 'code' && page === 'tasks' && (
        <TasksPage
          tasks={config.tasks ?? []}
          accounts={accounts}
          models={config.models ?? []}
          defaultCwd={active?.cwd || config.lastCwd}
          defaultAccountId={config.defaultAccountId}
          sidebarOpen={sidebarOpen}
          onShowSidebar={() => setSidebarOpen(true)}
          onChanged={reloadConfig}
        />
      )}
      {viewMode === 'code' && page === 'plugins' && <PluginsPage sidebarOpen={sidebarOpen} onShowSidebar={() => setSidebarOpen(true)} />}
      {/* Режим «Чат» или страница задач — лента и панели спрятаны, но не разобраны: вернёшься — всё на месте */}
      <main className="main" style={viewMode === 'chat' || page ? { display: 'none' } : undefined}>
        <header className="main-head drag">
          {!sidebarOpen && (
            <button className="icon-btn no-drag" title={t('Показать панель (Ctrl+B)')} onClick={() => setSidebarOpen(true)}>
              <IconSidebar size={17} />
            </button>
          )}
          {active ? (
            <>
              <button className="head-title no-drag" title={t('Переименовать')} onClick={() => setDialog({ kind: 'rename', session: active })}>
                {active.title}
              </button>
              {heldBy?.length ? (
                <span className="head-held no-drag" title={heldBy.map((h) => `${t(h.where)} (PID ${h.pid})`).join('\n')}>
                  {/* 11 px: замок 8 строк пикселей, как цифры подписи (12 px) — ровно по середине */}
                  <IconLock size={11} /> {t(heldBy[0].where)}
                </span>
              ) : null}
            </>
          ) : (
            <span className="head-title plain">{t('Новая сессия')}</span>
          )}
          <span className="spacer" />
          {/* «Освободить» — справа, в группе кнопок шапки (закрыть процесс claude.exe этой сессии) */}
          {active && activeLive?.alive && (
            <span className="head-live no-drag" title={t('Процесс claude.exe этой сессии запущен в приложении')}>
              <button className="link-btn" title={t('Закрыть процесс и освободить сессию для десктопа/терминала')} onClick={() => window.api.stop(active.id)}>
                {t('Освободить')}
              </button>
            </span>
          )}
          {/* Полоса сессии: шкала твоих сообщений у правого края ленты */}
          {activeId && (
            <button className={`icon-btn no-drag ${rail ? 'on' : ''}`} title={rail ? t('Скрыть полосу сессии') : t('Показать полосу сессии: твои сообщения на шкале у края ленты')} onClick={() => setRail(!rail)}>
              <IconRail size={16} />
            </button>
          )}
          {/* Сессию держит другая программа — забрать её сюда (закрыть там) */}
          {active && !activeLive?.alive && heldBy?.length ? (
            <span className="head-live no-drag">
              <button
                className="link-btn"
                disabled={taking === active.id}
                title={t('Закрыть сессию в: {where} — и писать здесь без второй ветки. Если там идёт ответ, он оборвётся', {
                  where: [...new Set(heldBy.map((h) => t(h.where)))].join(', '),
                })}
                onClick={() => takeOver(active.id)}
              >
                {taking === active.id ? t('Забираю…') : t('Забрать сюда')}
              </button>
            </span>
          ) : null}
          {activeId && (config.chapters?.[activeId]?.length ?? 0) > 0 && (
            <Dropdown
              className="chapters no-drag"
              placement="down"
              value=""
              title={t('Главы этой сессии')}
              icon={<IconBookmark size={14} />}
              label={t('Главы · {n}', { n: config.chapters[activeId].length })}
              options={config.chapters[activeId].map((c) => ({ value: c.uuid, label: c.title }))}
              onChange={(uuid) => {
                // Переход к главе — это уход вверх по твоей воле: прилипание к низу выключить,
                // иначе лента вернулась бы вниз
                setStick(false);
                document.getElementById('msg-' + uuid)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
              }}
            />
          )}
          <button
            className={`icon-btn no-drag ${panel === 'terminal' && !browser.open ? 'on' : ''}`}
            title={t('Терминал (PowerShell в папке сессии)')}
            onClick={() => {
              if (browser.open) window.api.browserOpen(false);
              setPanel(panel === 'terminal' && !browser.open ? null : 'terminal');
            }}
          >
            <IconTerminal size={16} />
          </button>
          {active && (
            <button
              className={`icon-btn no-drag ${panel === 'files' && !browser.open ? 'on' : ''}`}
              title={t('Файлы: изменения сессии и папка')}
              onClick={() => {
                if (browser.open) window.api.browserOpen(false);
                setPanel(panel === 'files' && !browser.open ? null : 'files');
              }}
            >
              <IconFile size={16} />
            </button>
          )}
          <button
            className={`icon-btn no-drag ${browser.open ? 'on' : ''}`}
            title={t('Браузер и артефакты')}
            onClick={() => {
              setPanel(null);
              window.api.browserOpen(!browser.open);
            }}
          >
            <IconGlobe size={16} />
          </button>
        </header>

        {update && (
          <div className="update-bar">
            <span className="banner-text">
              {update.restart ? t('Приложение обновлено — нужен перезапуск.') : t('Интерфейс обновлён.')}
              {update.restart && Object.values(live).some((l) => l.running) && <span className="muted"> {t('Идущие ответы прервутся.')}</span>}
            </span>
            <span className="banner-actions">
              <button className="btn small primary" onClick={() => window.api.applyUpdate(update.restart)}>
                {update.restart ? t('Перезапустить') : t('Перезагрузить окно')}
              </button>
              <button className="icon-btn small" title={t('Позже')} onClick={() => setUpdate(null)}>
                <IconX size={13} />
              </button>
            </span>
          </div>
        )}
        {toast && <div className="update-bar toast">{toast}</div>}
        {findOpen && activeId && (
          <FindBar
            scrollEl={scrollRef.current}
            contentKey={visibleItems}
            hiddenCount={hiddenCount}
            onShowAll={() => setShownCount(items.length)}
            onJump={() => setStick(false)}
            onClose={() => {
              setFindOpen(false);
              setFindInit(null);
            }}
            key={findInit?.n ?? 0}
            initialQuery={findInit?.query}
            focusUuid={findInit?.uuid}
          />
        )}
        {activeId ? (
          <>
            {rail && viewMode === 'code' && !page && <SessionRail scrollEl={scrollRef.current} contentKey={visibleItems} onJump={() => setStick(false)} />}
            <div
              className={`scroll ${atBottom ? '' : 'free'}`}
              ref={scrollRef}
              onScroll={onScroll}
              onWheel={onWheel}
              onKeyDown={onScrollKey}
              onMouseDown={() => (pointerInScroll.current = true)}
              onMouseUp={onTranscriptMouseUp}
            >
              <div className="column">
                {view?.loading && !view.messages.length && <div className="loading-line">{t('Загружаю историю…')}</div>}
                {hiddenCount > 0 && (
                  <button className="show-earlier" onClick={() => setShownCount((c) => c + 300)}>
                    {t('Показать ранние ({n})', { n: hiddenCount })}
                  </button>
                )}
                <Transcript
                  items={visibleItems}
                  cwd={active?.cwd ?? ''}
                  running={running}
                  sessionId={activeId}
                  actions={{
                    onFork: async (uuid, text) => {
                      const r = await realUuid(uuid, null, text ?? '');
                      if (r) forkFrom(r.uuid);
                    },
                    onPin: togglePin,
                    onRewind: async (uuid, parent, mode, text) => {
                      const r = await realUuid(uuid, parent, text);
                      if (r) doRewind(r.uuid, r.parentUuid, mode, text);
                    },
                    onEdit: async (uuid, parent, text) => {
                      const r = await realUuid(uuid, parent, text);
                      if (r) doRewind(r.uuid, r.parentUuid, 'conversation', text);
                    },
                    pinned: new Set((config.chapters?.[activeId] ?? []).map((c) => c.uuid)),
                  }}
                />
                {view?.streaming && (
                  <div className="item item-text">
                    <div className="assistant-text streaming">
                      <Markdown text={view.streaming} cwd={active?.cwd ?? ''} />
                    </div>
                  </div>
                )}
              </div>
            </div>
            {!atBottom && (
              <button
                className="to-bottom"
                title={t('Вниз')}
                onClick={() => {
                  setStick(true);
                  toBottom();
                }}
              >
                <IconArrowDown size={16} />
              </button>
            )}
            <div className="bottom">
              <div className="column">
                {running && !activePerms.length && (
                  <div className="status-line">
                    <IconSparkle size={16} className="spin-slow" />
                    <span>{view?.status || (view?.thinking ? t('Размышляю') : view?.streaming ? t('Пишу') : t('Работаю'))}…</span>
                    {view?.turnStartedAt ? <span className="muted">{t('{n} с', { n: Math.floor((Date.now() - view.turnStartedAt) / 1000) })}</span> : null}
                    <span className="muted">{t('· Esc — остановить')}</span>
                  </div>
                )}
                {banners}
                {activePerms.map((p) => (
                  <PermissionCard
                    key={p.requestId}
                    req={p}
                    cwd={active?.cwd ?? ''}
                    onReply={(r) => {
                      // Режим после утверждения плана — ручной выбор этой сессии
                      if (r.setMode && activeId) {
                        setConfig((c) => (c ? { ...c, sessionPrefs: { ...c.sessionPrefs, [activeId]: { ...c.sessionPrefs[activeId], permissionMode: r.setMode } } } : c));
                        window.api.setSessionPrefs(activeId, { permissionMode: r.setMode });
                      }
                      window.api.answerPermission(r);
                    }}
                  />
                ))}
                {activePending.length > 0 && (
                  <div className="pending-list">
                    {activePending.map((p, i) => (
                      <Fragment key={p.id}>
                      {/* С этого сообщения — следующий круг: уйдёт, когда Claude ответит на сообщения выше */}
                      {i > 0 && p.round && (
                        <div className="pending-round">{t('Круг {n} — уйдёт, когда Claude ответит на сообщения выше', { n: 1 + activePending.slice(1, i + 1).filter((x) => x.round).length })}</div>
                      )}
                      <div
                        className={`pending-item ${dropAt?.id === p.id ? (dropAt.after ? 'drop-after' : 'drop-before') : ''}`}
                        draggable={activePending.length > 1}
                        onDragStart={(e) => {
                          dragPending.current = p.id;
                          e.dataTransfer.effectAllowed = 'move';
                        }}
                        onDragOver={(e) => {
                          if (!dragPending.current) return;
                          e.preventDefault();
                          const r = e.currentTarget.getBoundingClientRect();
                          const after = e.clientY > r.top + r.height / 2;
                          if (dropAt?.id !== p.id || dropAt.after !== after) setDropAt({ id: p.id, after });
                        }}
                        onDrop={(e) => {
                          e.preventDefault();
                          if (dragPending.current && dropAt) movePending(activeId, dragPending.current, p.id, dropAt.after);
                          dragPending.current = null;
                          setDropAt(null);
                        }}
                        onDragEnd={() => {
                          dragPending.current = null;
                          setDropAt(null);
                        }}
                      >
                        {activePending.length > 1 && (
                          <span className="pending-grip" title={t('Перетащи, чтобы поменять порядок')}>
                            <IconGrip size={14} />
                          </span>
                        )}
                        <span className="pending-text">{p.draft.text || t('Картинки: {n}', { n: p.draft.images.length })}</span>
                        {i > 0 && (
                          <button
                            className={`btn small ghost ${p.round ? 'on' : ''}`}
                            title={p.round ? t('Вернуть в один круг с сообщениями выше') : t('Отправить отдельным кругом: когда Claude ответит на сообщения выше')}
                            onClick={() => toggleRound(activeId, p.id)}
                          >
                            {p.round ? t('Вместе') : t('Отдельно')}
                          </button>
                        )}
                        {/* Это сообщение — прямо сейчас (нажатые подряд в пределах секунды уйдут одним); остальные ждут конца ответа */}
                        <button className="btn small" disabled={p.now} title={t('Отправить это сообщение прямо сейчас, не дожидаясь конца ответа')} onClick={() => sendNow(activeId, p)}>
                          {p.now ? t('Отправляю…') : t('Отправить сейчас')}
                        </button>
                        <button
                          className="btn small ghost"
                          title={t('Вернуть в поле ввода')}
                          onClick={() => {
                            setPending((prev) => ({ ...prev, [activeId]: (prev[activeId] ?? []).filter((x) => x.id !== p.id) }));
                            setDraft(p.draft);
                          }}
                        >
                          {t('Изменить')}
                        </button>
                        <button className="icon-btn small" title={t('Убрать из очереди')} onClick={() => setPending((prev) => ({ ...prev, [activeId]: (prev[activeId] ?? []).filter((x) => x.id !== p.id) }))}>
                          <IconX size={13} />
                        </button>
                      </div>
                      </Fragment>
                    ))}
                  </div>
                )}
                {!activePerms.length && composer}
              </div>
            </div>
          </>
        ) : (
          <div className="new-page">
            <div className="column">
              <div className="greeting">
                <IconSparkle size={30} className="greeting-mark" />
                <h1>{t('Чем займёмся?')}</h1>
                <p className="muted">{t('Папка: {folder} · Аккаунт: {account}', { folder: shortPath(newCwd, home), account: accountName(accountId) })}</p>
              </div>
              {banners}
              {composer}
            </div>
          </div>
        )}
      </main>

      {viewMode === 'code' && !page && browser.open && <BrowserPanel state={browser} layoutKey={`${sidebarOpen}`} onClose={() => window.api.browserOpen(false)} />}
      {viewMode === 'code' && !page && !browser.open && panel === 'terminal' && (
        <TerminalPanel id={activeId ?? 'new'} cwd={active?.cwd || activeLive?.cwd || newCwd || config.lastCwd} onClose={() => setPanel(null)} />
      )}
      {viewMode === 'code' && !page && !browser.open && panel === 'files' && active && <FilesPanel cwd={active.cwd} messages={view?.messages ?? []} onClose={() => setPanel(null)} />}
      {viewMode === 'code' && !page && !browser.open && panel === 'side' && sideChat && (
        <SideChat
          key={sideChat.id}
          sessionId={sideChat.id}
          title={sideChat.title}
          quote={sideChat.quote}
          messages={views[sideChat.id]?.messages ?? []}
          streaming={views[sideChat.id]?.streaming ?? ''}
          running={!!live[sideChat.id]?.running}
          cwd={sessions.find((s) => s.id === sideChat.parent)?.cwd ?? ''}
          perms={perms
            .filter((p) => p.sessionId === sideChat.id)
            .map((p) => (
              <PermissionCard key={p.requestId} req={p} cwd={sessions.find((s) => s.id === sideChat.parent)?.cwd ?? ''} onReply={(r) => window.api.answerPermission(r)} />
            ))}
          onSend={(text) => {
            const sid = sideChat.id;
            const item: Pending = { id: 'side-' + Date.now(), draft: { text, images: [] } };
            // Ветка ещё отвечает — в очередь (уйдёт после ответа), иначе сразу
            if (live[sid]?.running) setPending((prev) => ({ ...prev, [sid]: [...(prev[sid] ?? []), item] }));
            else sendPending(sid, [item]);
          }}
          onStop={() => window.api.interrupt(sideChat.id)}
          onOpenFull={() => selectSession(sideChat.id)}
          onClose={() => {
            setPanel(null);
            setSideChat(null);
          }}
        />
      )}
      {selBar && (
        <div className="sel-bar" style={{ left: selBar.x, top: selBar.y }} onMouseDown={(e) => e.preventDefault()}>
          <button
            className="sel-bar-btn"
            onClick={() => {
              quoteToComposer(selBar.text);
              setSelBar(null);
            }}
          >
            <IconQuote size={14} />
            {t('Цитировать')}
          </button>
          <button
            className="sel-bar-btn"
            onClick={() => {
              const { text, uuid } = selBar;
              setSelBar(null);
              openSideChat(text, uuid);
            }}
          >
            <IconChat size={14} />
            {t('Спросить в боковом чате')}
          </button>
        </div>
      )}

      {dialog?.kind === 'accounts' && (
        <AccountsDialog
          accounts={accounts}
          accountInfo={config.accountInfo}
          limits={config.limits}
          defaultAccountId={config.defaultAccountId}
          loginFor={dialog.loginFor}
          claudeaiLogin={!!config.features?.claudeaiLogin}
          onClose={() => setDialog(null)}
          onChanged={reloadConfig}
        />
      )}
      {dialog?.kind === 'rename' && (
        <RenameDialog
          title={dialog.session.title}
          onClose={() => setDialog(null)}
          onSave={async (t) => {
            const id = dialog.session.id;
            setDialog(null);
            setSessions((prev) => prev.map((s) => (s.id === id ? { ...s, title: t } : s)));
            await window.api.renameSession(id, t);
          }}
        />
      )}
      {(dialog?.kind === 'group-new' || dialog?.kind === 'group-rename') && (
        <RenameDialog
          heading={dialog.kind === 'group-new' ? t('Новая группа') : t('Переименовать группу')}
          title={dialog.kind === 'group-rename' ? dialog.group.name : ''}
          onClose={() => setDialog(null)}
          onSave={(name) => {
            const d = dialog;
            setDialog(null);
            const next: SidebarState = JSON.parse(JSON.stringify(sidebar));
            if (d.kind === 'group-rename') {
              const g = next.groups.find((x) => x.id === d.group.id);
              if (g) g.name = name;
            } else {
              const id = 'g-' + crypto.randomUUID().slice(0, 8);
              next.groups.push({ id, name });
              if (d.sessionId) {
                next.member[d.sessionId] = id;
                next.order[id] = [d.sessionId];
              }
            }
            saveSidebar(next);
          }}
        />
      )}
      {dialog?.kind === 'rewind' && (
        <RewindPicker
          items={items}
          onClose={() => setDialog(null)}
          onPick={async (it, mode) => {
            setDialog(null);
            const r = await realUuid(it.uuid!, it.parentUuid ?? null, it.text);
            if (r) doRewind(r.uuid, r.parentUuid, mode, it.text);
          }}
        />
      )}
      {dialog?.kind === 'delete' && (
        <ConfirmDialog
          heading={t('Удалить сессию?')}
          danger
          confirm={t('Удалить')}
          text={
            <>
              {/* Текст разбит на две фразы вокруг <code> — элемент нельзя вставить внутрь строки перевода */}
              {t('«{title}» пропадёт отовсюду: здесь, в десктопе и в', { title: dialog.session.title })} <code>claude --resume</code>.{' '}
              {t('Файл переписки уйдёт в Корзину Windows — оттуда его можно вернуть.')}
              {sessions.some((s) => s.forkOf === dialog.session.id) && <p className="muted">{t('Её ветки (форки) останутся отдельными сессиями.')}</p>}
            </>
          }
          onClose={() => setDialog(null)}
          onConfirm={async () => {
            const id = dialog.session.id;
            setDialog(null);
            const r: any = await window.api.deleteSession(id);
            if (r?.error) alert(t('Не удалось удалить: {error}', { error: String(r.error) }));
            if (id === activeId) newSession();
            reloadSessions();
          }}
        />
      )}
      {palette !== null && (
        <SearchPalette
          sessions={sessions}
          pinned={config.sidebar?.pinned ?? []}
          cwd={active?.cwd || config.lastCwd}
          initialQuery={palette}
          onOpen={(id, q, uuid) => {
            setViewMode('code');
            if (q) openFound(id, q, uuid);
            else selectSession(id);
          }}
          onCompose={(text) => {
            // Tab — новая сессия с этим текстом в поле ввода
            setViewMode('code');
            newSession();
            setDrafts((prev) => ({ ...prev, [NEW]: { text, images: [] } }));
          }}
          onPin={(id) => {
            const sb = config.sidebar ?? emptySidebar();
            const pinned = sb.pinned ?? [];
            saveSidebar({ ...sb, pinned: pinned.includes(id) ? pinned.filter((x) => x !== id) : [...pinned, id] });
          }}
          onRename={(s) => setDialog({ kind: 'rename', session: s })}
          onFork={async (s) => {
            const r: any = await window.api.forkSession(s.id);
            if (r?.id) {
              await reloadSessions();
              selectSession(r.id);
            }
          }}
          onArchive={async (s, archived) => {
            await window.api.archiveSession(s.id, archived);
            if (archived && s.id === activeId) newSession();
            reloadSessions();
          }}
          onClose={() => setPalette(null)}
        />
      )}
      {editMenu && (
        <ContextMenu
          x={editMenu.x}
          y={editMenu.y}
          onClose={() => setEditMenu(null)}
          actions={
            editMenu.editable
              ? [
                  { label: t('Отменить'), keys: 'Ctrl+Z', disabled: !editMenu.flags.canUndo, onClick: () => window.api.editAction('undo') },
                  { label: t('Повторить'), keys: 'Ctrl+Y', disabled: !editMenu.flags.canRedo, onClick: () => window.api.editAction('redo') },
                  { label: t('Вырезать'), keys: 'Ctrl+X', sep: true, disabled: !editMenu.flags.canCut, onClick: () => window.api.editAction('cut') },
                  { label: t('Копировать'), keys: 'Ctrl+C', disabled: !editMenu.flags.canCopy, onClick: () => window.api.editAction('copy') },
                  { label: t('Вставить'), keys: 'Ctrl+V', disabled: !editMenu.flags.canPaste, onClick: () => window.api.editAction('paste') },
                  { label: t('Удалить'), keys: 'Del', disabled: !editMenu.flags.canDelete, onClick: () => window.api.editAction('delete') },
                  { label: t('Выделить всё'), keys: 'Ctrl+A', sep: true, disabled: !editMenu.flags.canSelectAll, onClick: () => window.api.editAction('selectAll') },
                ]
              : [
                  { label: t('Копировать'), keys: 'Ctrl+C', hidden: !editMenu.selection, onClick: () => window.api.editAction('copy') },
                  { label: t('Копировать картинку'), hidden: !editMenu.image, onClick: () => window.api.editAction('copyImage', '', editMenu.x, editMenu.y) },
                  { label: t('Открыть ссылку'), hidden: !editMenu.link, sep: editMenu.selection || editMenu.image, onClick: () => window.api.editAction('openLink', editMenu.link) },
                  { label: t('Копировать ссылку'), hidden: !editMenu.link, onClick: () => window.api.editAction('copyLink', editMenu.link) },
                ]
          }
        />
      )}
      {dialog?.kind === 'busy' && (
        <BusyDialog
          holders={dialog.holders}
          onClose={() => cancelBusy(dialog)}
          onForce={() => {
            const d = dialog;
            setDialog(null);
            send({ payload: d.payload, local: d.local, draft: d.draft });
          }}
          onTakeOver={async () => {
            const d = dialog;
            setDialog(null);
            if (d.payload.sessionId && (await takeOver(d.payload.sessionId))) send({ payload: d.payload, local: d.local, draft: d.draft });
            else cancelBusy(d);
          }}
        />
      )}
    </div>
  );
}
