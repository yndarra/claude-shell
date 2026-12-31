// Боковая панель как в десктопе: новая сессия, поиск, разделы — Pinned, свои группы,
// Recents (всё без группы, по свежести). Порядок разделов меняется (перетаскиванием
// заголовка или из меню), названия — двойным кликом, в том числе у Pinned и Recents;
// удалить можно только свои группы.
// Сессия — одна строка: название (длинное сокращается многоточием), справа — значок,
// пока есть что показать (времени нет — лишняя информация):
//   серый мигающий — Claude работает; оранжевый — ждёт тебя (разрешение, вопрос);
//   синий — закончил, есть что посмотреть или ответить; серый — просто закончил (не прочитано);
//   красный — ошибка или кончился лимит; часы — ждёт связь или сброс лимита;
//   серый полый — есть черновик (самый слабый, от клика не гаснет).
// «Новое» гаснет при первом открытии сессии. Двойной клик по сессии — переименовать.
// Форки висят деревом под исходной сессией. Перетаскивание как в десктопе: там, куда
// сессия ляжет, раздвигается место (выше середины строки — перед ней, ниже — после неё,
// так что можно положить и в конец группы); у края список прокручивается сам, колесо работает.
// Ширина панели — перетаскиванием правого края.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Account, AccountInfo, HeaderButton, Holder, Limits, LiveState, NetState, SearchHit, SessionInfo, SidebarGroup, SidebarState, SortMode, UnseenKind } from '../types';
import { baseName, relTime } from '../lib/format';
import { getLang, setLang, t } from '../lib/i18n';
import { ContextMenu, type ContextAction } from './Menu';
import { CHAT_LINKS } from './ClaudeWeb';
import { AccountDot } from './AccountColor';
import { LimitRings } from './Limits';
import { IconArchive, IconChat, IconCode, IconChevronRight, IconClock, IconFolderPlus, IconLock, IconPlus, IconSearch, IconSidebar, IconUsers, IconWarn, IconX, IconPuzzle, IconMore } from './Icons';

type Status = 'waiting' | 'running' | 'queued' | 'auto' | UnseenKind | 'scheduled' | 'draft' | '';

/** Куда ляжет перетаскиваемая сессия: место в разделе или среди веток одного родителя. */
/** Место фантома. hidden — фантом невидим, но держит место (цель — свёрнутая группа: иначе
 *  разделы ниже съехали бы на строку вверх, и под курсором оказалась бы уже другая группа). */
type DropTarget = ({ kind: 'section'; section: string; index: number } | { kind: 'fork'; parent: string; index: number }) & { hidden?: boolean };

/** Положение строки для перетаскивания: раздел, корень её дерева и родитель (у веток). */
type RowCtx = { sec: string; root: string; parent?: string };

export type SidebarProps = {
  sessions: SessionInfo[];
  activeId: string | null;
  live: Record<string, LiveState>;
  waiting: Set<string>;
  unseen: Record<string, UnseenKind>;
  /** Сессии с непустым черновиком в поле ввода */
  drafts: Set<string>;
  queued: Set<string>;
  limitHit: Set<string>;
  autoPending: Set<string>;
  /** Сессии, в которых идёт задача по расписанию (режим «в той же сессии») */
  scheduled: Set<string>;
  holders: Record<string, Holder[]>;
  net: NetState | null;
  accounts: Account[];
  accountInfo: Record<string, AccountInfo>;
  limits: Record<string, Limits>;
  sidebar: SidebarState;
  onSidebar: (sb: SidebarState) => void;
  onSelect: (id: string) => void;
  onNew: () => void;
  onRenameSession: (s: SessionInfo, title: string) => void;
  onArchive: (s: SessionInfo, archived: boolean) => void;
  onDelete: (s: SessionInfo) => void;
  onFork: (s: SessionInfo) => void;
  onRemoteControl: (s: SessionInfo, enable: boolean) => void;
  onStop: (id: string) => void;
  /** «Пометить непрочитанным» / «…прочитанным» (меню сессии) */
  onMarkUnread: (id: string, unread: boolean) => void;
  onOpenFolder: (cwd: string) => void;
  onNewGroup: (sessionId?: string) => void;
  onImportDesktop: () => void;
  onTasks: () => void;
  onAccounts: () => void;
  onRefreshLimits: (accountId: string) => Promise<unknown> | void;
  onLogin: (accountId: string) => void;
  onCollapse: () => void;
  /** На странице новой сессии есть черновик */
  newDraft: boolean;
  /** Основной аккаунт — его видно, когда аккаунты внизу свёрнуты */
  mainAccountId: string;
  /** Открыта страница «Задачи по расписанию» (кнопка с часами подсвечена) */
  tasksOpen: boolean;
  /** Открыть окно поиска (Ctrl+K) */
  onSearch: () => void;
  /** Страница «Плагины» */
  onPlugins: () => void;
  pluginsOpen: boolean;
  /** Режим окна: «code» — сессии Claude Code, «chat» — claude.ai в окне */
  mode: 'code' | 'chat';
  onMode: (m: 'code' | 'chat') => void;
  /** Аккаунт, чей claude.ai показан в режиме «Чат» */
  chatAccount: string;
  onChatAccount: (id: string) => void;
  /** Открыть страницу claude.ai (/new, /recents, /projects, /artifacts) */
  onChatNav: (path: string) => void;
  /** Поиск по тексту всех сессий: открыть сессию и поиск по её переписке (uuid — нужное сообщение) */
  onOpenFound: (id: string, query: string, uuid?: string) => void;
  /** Кнопки необязательных модулей в шапке (справа от «Claude Shell») */
  headerButtons: HeaderButton[];
};

// Варианты сортировки раздела (для меню по правому клику).
// t() здесь вычисляется один раз при загрузке модуля — это нормально: смена языка перезагружает окно.
const SORTS: { mode: SortMode; label: string }[] = [
  { mode: 'manual', label: t('Свободная (перетаскиванием)') },
  { mode: 'recent', label: t('По времени: новые сверху') },
  { mode: 'oldest', label: t('По времени: старые сверху') },
  { mode: 'alpha', label: t('По алфавиту: А → Я') },
  { mode: 'alpha-desc', label: t('По алфавиту: Я → А') },
];

// «Системные» разделы: их можно переименовать и переставить, но не удалить
const PINNED = '__pinned';
const RECENTS = '__recents';

/** Порядок разделов: сохранённый + новые группы (перед Recents), без исчезнувших. */
function sectionOrder(sb: SidebarState): string[] {
  const groups = sb.groups.map((g) => g.id);
  const order = (sb.sectionOrder ?? [PINNED, ...groups, RECENTS]).filter((id) => id === PINNED || id === RECENTS || groups.includes(id));
  if (!order.includes(PINNED)) order.unshift(PINNED);
  if (!order.includes(RECENTS)) order.push(RECENTS);
  for (const g of groups) if (!order.includes(g)) order.splice(order.indexOf(RECENTS), 0, g);
  return order;
}

/** Поле для переименования прямо в строке: Enter — сохранить, Esc — отмена, клик мимо — сохранить. */
function InlineEdit({ value, onSave, onCancel }: { value: string; onSave: (v: string) => void; onCancel: () => void }) {
  const [v, setV] = useState(value);
  const done = useRef(false);
  const finish = (save: boolean) => {
    if (done.current) return;
    done.current = true;
    if (save && v.trim() && v.trim() !== value) onSave(v.trim());
    else onCancel();
  };
  return (
    <input
      className="inline-edit"
      autoFocus
      value={v}
      onFocus={(e) => e.target.select()}
      onChange={(e) => setV(e.target.value)}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Enter') finish(true);
        if (e.key === 'Escape') finish(false);
      }}
      onBlur={() => finish(true)}
    />
  );
}

export function Sidebar(props: SidebarProps) {
  const [query, setQuery] = useState('');
  // Свёрнутое запоминается: аккаунты внизу (виден только основной) и «Ещё» (задачи, плагины, группа)
  const stored = (k: string, d: boolean) => {
    try {
      const v = localStorage.getItem(k);
      return v === null ? d : v === '1';
    } catch {
      return d;
    }
  };
  const [accFolded, setAccFolded] = useState(() => stored('accounts-folded', false));
  const [moreOpen, setMoreOpen] = useState(() => stored('nav-more-open', false));
  useEffect(() => {
    try {
      localStorage.setItem('accounts-folded', accFolded ? '1' : '0');
      localStorage.setItem('nav-more-open', moreOpen ? '1' : '0');
    } catch {}
  }, [accFolded, moreOpen]);
  const [showArchived, setShowArchived] = useState(false);
  const [menu, setMenu] = useState<{ x: number; y: number; s?: SessionInfo; section?: string } | null>(null);
  const [drag, setDrag] = useState<string | null>(null);
  const [dragSection, setDragSection] = useState<string | null>(null);
  // Подсветка заголовка (бросить в свёрнутый раздел / в Recents, переставить раздел)
  const [dropAt, setDropAt] = useState<string | null>(null);
  // Место, которое раздвигается под перетаскиваемую сессию
  const [target, setTargetState] = useState<DropTarget | null>(null);
  const [renaming, setRenaming] = useState<{ kind: 'session' | 'section'; id: string } | null>(null);
  // Одиночный клик по заголовку сворачивает раздел — но с задержкой, чтобы двойной клик успел стать переименованием
  const clickTimer = useRef<number | null>(null);
  useEffect(() => () => void (clickTimer.current && window.clearTimeout(clickTimer.current)), []);
  const [width, setWidth] = useState(() => {
    try {
      return Number(localStorage.getItem('sidebar-width')) || 276;
    } catch {
      return 276;
    }
  });
  const sb = props.sidebar;

  // Ширина панели — перетаскиванием правого края
  const startResize = (e: React.MouseEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startW = width;
    const move = (ev: MouseEvent) => setWidth(Math.max(200, Math.min(560, startW + ev.clientX - startX)));
    const up = () => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
      document.body.classList.remove('resizing');
      setWidth((w) => {
        try {
          localStorage.setItem('sidebar-width', String(w));
        } catch {}
        return w;
      });
    };
    document.body.classList.add('resizing');
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  };
  const pinnedList = sb.pinned ?? [];

  // Видимые сессии (архив отдельно) и дерево форков: родитель → дети
  //
  // Связи «ветка → родитель» бывают неустойчивыми: часть их угадывается по общему началу переписки,
  // часть берётся из карточек десктопа, а десктоп их переписывает. Если сессию ты сам положил
  // в группу или закрепил, она не уходит веткой под родителя из другого раздела — остаётся корнем
  // в своём разделе (вместе со своими ветками). Иначе дерево целиком «переезжало» в Recents,
  // стоило связи смениться.
  const { visible, children, nested } = useMemo(() => {
    const visible = props.sessions.filter((s) => s.archived === showArchived);
    const byId = new Map(visible.map((s) => [s.id, s]));
    const groupIds = new Set(sb.groups.map((g) => g.id));
    const pinned = new Set(sb.pinned ?? []);
    /** Раздел, куда сессию положили явно (закрепили / в группу), или null */
    const explicit = (id: string) => (pinned.has(id) ? PINNED : sb.member[id] && groupIds.has(sb.member[id]) ? sb.member[id] : null);
    /** Раздел ветки по родителям: первый явно положенный предок (или null — Recents) */
    const sectionUp = (id: string) => {
      const seen = new Set<string>();
      for (let cur: string | undefined = id; cur && byId.has(cur) && !seen.has(cur); cur = byId.get(cur)?.forkOf) {
        seen.add(cur);
        const e = explicit(cur);
        if (e) return e;
      }
      return null;
    };
    const nested = new Set<string>();
    const children = new Map<string, SessionInfo[]>();
    for (const s of visible) {
      if (!s.forkOf || !byId.has(s.forkOf)) continue;
      const own = explicit(s.id);
      if (own && own !== sectionUp(s.forkOf)) continue; // своя группа — не под чужого родителя
      nested.add(s.id);
      if (!children.has(s.forkOf)) children.set(s.forkOf, []);
      children.get(s.forkOf)!.push(s);
    }
    // Дети: сначала ручной порядок, остальные — по времени создания
    for (const [pid, list] of children) children.set(pid, ordered(list, sb.order['fork:' + pid], (a, b) => a.createdAt - b.createdAt));
    return { visible, children, nested };
  }, [props.sessions, showArchived, sb.order, sb.member, sb.groups, sb.pinned]);

  const visibleIds = useMemo(() => new Set(visible.map((s) => s.id)), [visible]);
  const isChild = (s: SessionInfo) => nested.has(s.id);
  const roots = visible.filter((s) => !isChild(s));

  // Поиск — плоский список без дерева
  const q = query.trim().toLowerCase();
  const found = q ? visible.filter((s) => s.title.toLowerCase().includes(q) || s.firstPrompt.toLowerCase().includes(q) || s.cwd.toLowerCase().includes(q)) : [];

  // Поиск по тексту всех сессий (как Ctrl+F, но по всем сразу). Ищет главный процесс (ripgrep по
  // .jsonl), с паузой после набора; новый запрос обрывает прошлый. Пока ищем, прошлые результаты
  // остаются на месте. Сначала — совпадения в переписке; в командах, выводах и размышлениях —
  // «глубже»: сами, если в переписке ничего нет, иначе по кнопке.
  const [text, setText] = useState<{ q: string; hits: Map<string, SearchHit>; busy: boolean; error?: string }>({ q: '', hits: new Map(), busy: false });
  const [showDeep, setShowDeep] = useState(false);
  const [textLimit, setTextLimit] = useState(30);
  const latestQ = useRef('');
  useEffect(() => {
    const qq = query.trim();
    latestQ.current = qq;
    setShowDeep(false);
    setTextLimit(30);
    if (qq.length < 2) {
      setText({ q: '', hits: new Map(), busy: false });
      return;
    }
    setText((r) => ({ ...r, busy: true }));
    const id = window.setTimeout(async () => {
      const r = await window.api.searchText(qq);
      if (latestQ.current !== qq) return; // уже ищем другое
      if (!r || 'error' in r) return setText({ q: qq, hits: new Map(), busy: false, error: r?.error ?? '' });
      if (r.cancelled) return;
      setText({ q: qq, hits: new Map(r.hits.map((h) => [h.sessionId, h])), busy: false });
    }, 350);
    return () => window.clearTimeout(id);
  }, [query]);
  const byId = useMemo(() => new Map(visible.map((s) => [s.id, s])), [visible]);
  const foundIds = new Set(found.map((s) => s.id));
  const recency = (h: SearchHit) => byId.get(h.sessionId)?.lastModified ?? 0;
  // Совпадения только в тексте (по названию сессия уже есть выше — у неё фрагмент под названием)
  const textHits = q && text.q ? [...text.hits.values()].filter((h) => byId.has(h.sessionId) && !foundIds.has(h.sessionId)) : [];
  const dialogHits = textHits.filter((h) => h.dialogCount).sort((a, b) => recency(b) - recency(a));
  const deepHits = textHits.filter((h) => !h.dialogCount).sort((a, b) => recency(b) - recency(a));
  const hitOf = (id: string) => (q && text.q ? text.hits.get(id) : undefined);

  // Раздел сессии: закреплена → Pinned, в группе → группа, иначе Recents
  const groupIds = new Set(sb.groups.map((g) => g.id));
  const isPinned = (s: SessionInfo) => pinnedList.includes(s.id);
  const inGroup = (s: SessionInfo) => (!isPinned(s) && sb.member[s.id] && groupIds.has(sb.member[s.id]) ? sb.member[s.id] : null);
  const sectionOf = (s: SessionInfo) => (isPinned(s) ? PINNED : inGroup(s) ?? RECENTS);

  const byRecency = (a: SessionInfo, b: SessionInfo) => b.lastModified - a.lastModified;
  const byAlpha = (a: SessionInfo, b: SessionInfo) => a.title.localeCompare(b.title, 'ru', { numeric: true });

  /** Сортировка раздела: у групп и Pinned по умолчанию свободная, у Recents — новые сверху. */
  const sortOf = (id: string): SortMode => {
    if (id === PINNED) return sb.pinnedSort ?? 'manual';
    if (id === RECENTS) return sb.recentsSort ?? 'recent';
    const g = sb.groups.find((x) => x.id === id);
    return !g?.sortBy || g.sortBy === 'recency' ? 'manual' : g.sortBy;
  };
  const sortList = (list: SessionInfo[], mode: SortMode, manual: string[] | undefined) => {
    if (mode === 'manual') return ordered(list, manual, byRecency); // ещё не расставленные — новые сверху
    const cmp: Record<Exclude<SortMode, 'manual'>, (a: SessionInfo, b: SessionInfo) => number> = {
      recent: byRecency,
      oldest: (a, b) => a.lastModified - b.lastModified,
      alpha: byAlpha,
      'alpha-desc': (a, b) => byAlpha(b, a),
    };
    return [...list].sort(cmp[mode]);
  };
  const manualOrder = (id: string) => (id === PINNED ? pinnedList : sb.order[id === RECENTS ? RECENTS : id]);
  const sectionMembers = (id: string) =>
    sortList(
      roots.filter((s) => sectionOf(s) === id),
      sortOf(id),
      manualOrder(id),
    );
  const pinnedRoots = sectionMembers(PINNED);

  const archivedCount = props.sessions.filter((s) => s.archived).length;

  // ───────────── Состояние сессии → значок справа ─────────────
  const statusOf = (s: SessionInfo): Status => {
    // Сначала то, что длится (пока правда), потом «новое с прошлого просмотра»
    if (props.waiting.has(s.id)) return 'waiting';
    if (props.live[s.id]?.running) return 'running';
    if (props.queued.has(s.id)) return 'queued';
    // Лимит кончился и включено автопродолжение — значок лимита (не часы), пока лимит не сбросится
    if (props.autoPending.has(s.id)) return 'auto';
    const unseen = props.unseen[s.id];
    if (unseen) return unseen;
    // Последний ход оборвался лимитом/ошибкой — значок держится, пока сессию не продолжат
    if (s.lastErr) return s.lastErr.kind;
    // Синие часы — только у сессий с задачей по расписанию
    if (props.scheduled.has(s.id)) return 'scheduled';
    // Черновик — самый слабый значок: уступает остальным и не гаснет от клика
    return props.drafts.has(s.id) ? 'draft' : '';
  };

  // ───────────── Изменения панели ─────────────
  const update = (fn: (draft: SidebarState) => void) => {
    const next: SidebarState = JSON.parse(JSON.stringify(sb));
    next.pinned ??= [];
    fn(next);
    props.onSidebar(next);
  };
  const setPinned = (s: SessionInfo, on: boolean) =>
    update((n) => {
      n.pinned = n.pinned.filter((x) => x !== s.id);
      if (on) n.pinned.push(s.id);
    });

  // Разделы: название, свёрнутость, порядок
  const sections = sectionOrder(sb);
  const sectionName = (id: string) => (id === PINNED ? sb.pinnedName || 'Pinned' : id === RECENTS ? sb.recentsName || 'Recents' : sb.groups.find((g) => g.id === id)?.name ?? '');
  const isCollapsed = (id: string) => (id === PINNED ? !!sb.pinnedCollapsed : id === RECENTS ? !!sb.recentsCollapsed : !!sb.groups.find((g) => g.id === id)?.collapsed);
  // Свернуть/развернуть раздел — с анимацией: строки ниже плавно съезжают, новые проявляются
  const toggleSection = (id: string) => {
    snapshot();
    update((n) => {
      if (id === PINNED) n.pinnedCollapsed = !n.pinnedCollapsed;
      else if (id === RECENTS) n.recentsCollapsed = !n.recentsCollapsed;
      else {
        const g = n.groups.find((x) => x.id === id);
        if (g) g.collapsed = !g.collapsed;
      }
    });
  };
  const renameSection = (id: string, name: string) =>
    update((n) => {
      if (id === PINNED) n.pinnedName = name;
      else if (id === RECENTS) n.recentsName = name;
      else {
        const g = n.groups.find((x) => x.id === id);
        if (g) g.name = name;
      }
    });
  const moveSection = (id: string, dir: -1 | 1) =>
    update((n) => {
      const order = sectionOrder(n);
      const i = order.indexOf(id);
      const j = i + dir;
      if (i < 0 || j < 0 || j >= order.length) return;
      [order[i], order[j]] = [order[j], order[i]];
      n.sectionOrder = order;
    });
  const moveSectionBefore = (id: string, before: string) =>
    update((n) => {
      const order = sectionOrder(n).filter((x) => x !== id);
      order.splice(order.indexOf(before), 0, id);
      n.sectionOrder = order;
    });

  const dragged = drag ? props.sessions.find((s) => s.id === drag) : undefined;

  // ───────────── Перетаскивание мышью (своё, без HTML5 drag-and-drop) ─────────────
  // Встроенное перетаскивание Windows на время забирает мышь себе: колесо не крутит
  // список, а у края он сам не прокручивается. Поэтому тащим на обычных событиях мыши:
  // зажал и сдвинул на 5 px — началось; у верхнего/нижнего края список едет сам,
  // колесо работает; Esc — отмена.
  //
  // Сессия: курсор прячется, сама строка едет за мышкой по вертикали (мышь — её середина).
  // Там, куда она встанет, — бледная «фантомная» копия; остальные строки плавно расступаются.
  // Фантом переезжает, когда середина зажатой строки переходит середину соседней (над
  // заголовком группы или верхней половиной первой строки — в начало группы). Свёрнутая
  // группа подсвечивается — отпустил, и сессия ложится по сортировке группы (при ручной —
  // в конец). Ветка двигается только среди веток своего родителя. У сессии с ветками
  // ветки на время перетаскивания сворачиваются.

  const listRef = useRef<HTMLDivElement>(null);
  /** Нажатие, которое может стать перетаскиванием */
  const press = useRef<{ kind: 'session' | 'section'; id: string; x: number; y: number; label: string } | null>(null);
  const active = useRef(false);
  const lastPos = useRef({ x: 0, y: 0 });
  /** После перетаскивания браузер всё равно пришлёт click — его игнорируем */
  const justDragged = useRef(false);
  /** Подпись у курсора — только при перестановке разделов */
  const [ghost, setGhost] = useState<{ x: number; y: number; label: string } | null>(null);
  /** Зажатая сессия, которая едет за мышкой: где строка стояла (левый край, ширина, высота, отступ) и где мышь */
  const floatRef = useRef<{ left: number; width: number; height: number; pad: number } | null>(null);
  const [float, setFloat] = useState<{ left: number; width: number; height: number; pad: number; y: number } | null>(null);
  /** Текущее место фантома и подсвеченный свёрнутый раздел — без ожидания перерисовки */
  const targetRef = useRef<DropTarget | null>(null);
  const dropAtRef = useRef<string | null>(null);

  // ── Плавные перестановки (FLIP) ──
  // Перед каждой сменой места запоминаем, где на экране стоял каждый элемент списка; после
  // отрисовки ставим его на старое место (transform) и отпускаем — за 150 мс он доезжает
  // до нового. Так фантом и соседние строки меняются местами с анимацией, а не прыжком.
  // Элементы, которых раньше не было (раскрыли группу или ветки), плавно проявляются
  // сверху вниз с небольшой задержкой друг за другом.
  const flipSnap = useRef<Map<string, number> | null>(null);
  const snapshot = () => {
    const list = listRef.current;
    if (!list) return;
    const m = new Map<string, number>();
    list.querySelectorAll<HTMLElement>('[data-flip]').forEach((el) => m.set(el.dataset.flip!, el.getBoundingClientRect().top));
    flipSnap.current = m;
  };
  useLayoutEffect(() => {
    const snap = flipSnap.current;
    const list = listRef.current;
    if (!snap || !list) return;
    flipSnap.current = null;
    let appearing = 0;
    list.querySelectorAll<HTMLElement>('[data-flip]').forEach((el) => {
      const old = snap.get(el.dataset.flip!);
      // Новое место — без недоигранного сдвига прошлой анимации
      el.style.transition = 'none';
      el.style.transform = '';
      if (old === undefined) {
        el.animate([{ opacity: 0, transform: 'translateY(-6px)' }, { opacity: 1, transform: 'none' }], {
          duration: 180,
          delay: Math.min(appearing, 10) * 18,
          easing: 'ease-out',
          fill: 'backwards',
        });
        appearing++;
        return;
      }
      const d = Math.round(old - el.getBoundingClientRect().top);
      if (!d) return;
      el.style.transform = `translateY(${d}px)`;
      void el.offsetHeight; // зафиксировать старое место, прежде чем включить переход
      el.style.transition = 'transform 150ms ease';
      el.style.transform = '';
    });
  });

  /** Новое место фантома / подсветка свёрнутого раздела — только если правда другое (с плавным переездом). */
  const place = (t: DropTarget | null, into: string | null) => {
    const prev = targetRef.current;
    const same =
      (!prev && !t) ||
      (!!prev &&
        !!t &&
        prev.kind === t.kind &&
        prev.index === t.index &&
        !!prev.hidden === !!t.hidden &&
        (prev.kind === 'section' ? prev.section === (t as any).section : prev.parent === (t as any).parent));
    if (same && dropAtRef.current === into) return;
    snapshot();
    targetRef.current = t;
    dropAtRef.current = into;
    setTargetState(t);
    setDropAt(into);
  };

  /** Корни раздела и ветки родителя — без перетаскиваемой сессии (индексы места считаются по ним). */
  const sectionExcl = (sec: string) =>
    sectionMembers(sec)
      .map((x) => x.id)
      .filter((id) => id !== drag);
  const siblingsExcl = (parent: string) => (children.get(parent) ?? []).map((x) => x.id).filter((id) => id !== drag);

  const endDrag = () => {
    setDrag(null);
    setDragSection(null);
    setDropAt(null);
    setTargetState(null);
    setGhost(null);
    setFloat(null);
    targetRef.current = null;
    dropAtRef.current = null;
    floatRef.current = null;
    layoutSnap.current = null;
    document.body.classList.remove('dnd-session');
  };

  /**
   * Начало перетаскивания сессии: запомнить строку (она поедет за мышкой), поставить фантом
   * на её же место, свернуть её ветки.
   */
  const startDragRef = useRef<(id: string) => void>(() => {});
  /** Раздел, из которого тащим сессию: другой раздел под ней подсвечивается целиком */
  const originSec = useRef<string | null>(null);
  startDragRef.current = (id: string) => {
    const s = props.sessions.find((x) => x.id === id);
    const row = listRef.current?.querySelector<HTMLElement>(`[data-sid="${CSS.escape(id)}"]`);
    if (!s || !row) return;
    originSec.current = isChild(s) ? null : sectionOf(s);
    const r = row.getBoundingClientRect();
    floatRef.current = { left: Math.round(r.left), width: Math.round(r.width), height: Math.round(r.height), pad: parseFloat(row.style.paddingLeft) || 20 };
    snapshot();
    let t: DropTarget | null = null;
    if (isChild(s)) {
      const sibs = (children.get(s.forkOf!) ?? []).map((x) => x.id);
      t = { kind: 'fork', parent: s.forkOf!, index: Math.max(0, sibs.indexOf(id)) };
    } else {
      const sec = sectionOf(s);
      t = { kind: 'section', section: sec, index: Math.max(0, sectionMembers(sec).findIndex((x) => x.id === id)) };
    }
    targetRef.current = t;
    dropAtRef.current = null;
    setTargetState(t);
    setDropAt(null);
    setDrag(id);
    // Тащим сессию с ветками — ветки сворачиваются
    if ((children.get(id)?.length ?? 0) > 0 && !sb.collapsed[id])
      update((n) => {
        n.collapsed[id] = true;
      });
    document.body.classList.add('dnd-session');
  };

  /** Отпустили сессию: положить на раздвинутое место (или в подсвеченный раздел). */
  const applyDrop = () => {
    const d = dragged;
    const t = target;
    const into = dropAt?.startsWith('g:') ? dropAt.slice(2) : null;
    if (!d) return;
    if (t?.kind === 'fork') {
      update((n) => {
        const list = siblingsExcl(t.parent);
        list.splice(Math.min(t.index, list.length), 0, d.id);
        n.order['fork:' + t.parent] = list;
      });
      return;
    }
    const sec = into ?? (t?.kind === 'section' ? t.section : null);
    if (!sec || isChild(d)) return;
    const manual = sortOf(sec) === 'manual';
    update((n) => {
      n.pinned = n.pinned.filter((x) => x !== d.id);
      for (const k of Object.keys(n.order)) if (!k.startsWith('fork:')) n.order[k] = n.order[k].filter((id) => id !== d.id);
      if (sec === RECENTS) delete n.member[d.id];
      else if (sec !== PINNED) n.member[d.id] = sec;
      // Место в списке важно только при свободной сортировке; иначе сессия встанет по сортировке раздела
      const list = sectionExcl(sec);
      const at = manual && !into && t?.kind === 'section' ? Math.min(t.index, list.length) : list.length;
      list.splice(at, 0, d.id);
      if (sec === PINNED) n.pinned = list;
      else if (manual) n.order[sec] = list;
    });
  };

  /** Отпустили раздел: переставить перед/после раздела под курсором. */
  const applySectionDrop = () => {
    if (!dragSection || !dropAt) return;
    const [mode, id] = [dropAt.slice(0, dropAt.indexOf(':')), dropAt.slice(dropAt.indexOf(':') + 1)];
    if (id === dragSection) return;
    update((n) => {
      const order = sectionOrder(n).filter((x) => x !== dragSection);
      const i = order.indexOf(id);
      order.splice(mode === 'ha' ? i + 1 : i, 0, dragSection);
      n.sectionOrder = order;
    });
  };

  /** Что под курсором — туда и раздвинуть место (или подсветить раздел). */
  const compute = (x: number, y: number) => {
    const el = document.elementFromPoint(x, y) as HTMLElement | null;
    if (!el || !listRef.current?.contains(el)) return;
    // Перестановка разделов: перед или после раздела под курсором
    if (dragSection) {
      const box = el.closest('[data-secbox]') as HTMLElement | null;
      if (!box) return;
      const r = box.getBoundingClientRect();
      setDropAt((y < r.top + r.height / 2 ? 'h:' : 'ha:') + box.dataset.secbox);
      return;
    }
    if (!drag || !dragged) return;
    computeSession(y);
  };

  /**
   * Место для зажатой сессии — по геометрии, а не по элементу под курсором: середина едущей
   * строки (= мышь, но не дальше краёв списка) против середин строк. Позиции берём из
   * offsetTop (на них не влияют transform плавных перестановок) в координатах списка.
   */
  /**
   * Раскладка на момент начала перетаскивания (координаты внутри списка): верх и высота
   * заголовка каждого раздела, середины строк. Границы перестановок берутся из неё и не
   * сдвигаются вместе со строками — как в Claude Code: поменялся с соседом, пересёк ту же
   * границу обратно — вернулся на место, а не на высоту строки позже. На своей группе это
   * исходное место зажатой сессии (там стоит фантом), на чужих — их вид до начала.
   */
  const layoutSnap = useRef<{
    boxes: { id: string; top: number; headH: number }[];
    rows: Record<string, number[]>;
    forks: number[];
  } | null>(null);
  const takeLayout = (list: HTMLElement) => {
    const topIn = (el: HTMLElement) => {
      let t = 0;
      for (let e: HTMLElement | null = el; e && e !== list; e = e.offsetParent as HTMLElement | null) t += e.offsetTop;
      return t;
    };
    const boxes = [...list.querySelectorAll<HTMLElement>('[data-secbox]')].map((b) => ({
      id: b.dataset.secbox!,
      top: topIn(b),
      headH: b.querySelector<HTMLElement>('[data-head]')?.offsetHeight ?? 32,
    }));
    const rows: Record<string, number[]> = {};
    for (const r of list.querySelectorAll<HTMLElement>('[data-sid]')) {
      if (r.dataset.sid !== r.dataset.root || r.dataset.sid === drag) continue;
      (rows[r.dataset.sec!] ??= []).push(topIn(r) + r.offsetHeight / 2);
    }
    const parent = dragged?.forkOf;
    const forks = parent
      ? [...list.querySelectorAll<HTMLElement>('[data-sid]')].filter((r) => r.dataset.parent === parent && r.dataset.sid !== drag).map((r) => topIn(r) + r.offsetHeight / 2)
      : [];
    return { boxes, rows, forks };
  };

  const computeSession = (y: number) => {
    const list = listRef.current;
    if (!list || !dragged) return;
    const lr = list.getBoundingClientRect();
    const h = floatRef.current?.height ?? 32;
    const mid = Math.min(Math.max(y, lr.top + h / 2), lr.bottom - h / 2);
    const yl = mid - lr.top + list.scrollTop;
    // Раскладка — живая, на каждое движение: границы перестановок едут вместе со строками и фантомом.
    // Был вариант «как в Claude Code» — границы из снимка на момент начала (layoutSnap), — но так
    // понравилось меньше; снимок больше не берём (takeLayout просто читает текущее положение строк)
    const snap = takeLayout(list);
    // Сколько строк своей середины уже «перешагнула» зажатая — столько и стоит над фантомом
    const passed = (mids: number[]) => mids.filter((m) => m < yl).length;

    // Ветка — только среди веток своего родителя
    if (isChild(dragged)) {
      place({ kind: 'fork', parent: dragged.forkOf!, index: passed(snap.forks) }, null);
      return;
    }
    // Раздел под серединой: последний, чей верх (с заголовком) выше неё.
    // Верхняя четверть заголовка следующего раздела ещё относится к предыдущему: так проще
    // положить сессию последней в группу (нижняя половина последней строки «растёт» вниз)
    if (!snap.boxes.length) return;
    let box = snap.boxes[0];
    for (const b of snap.boxes) {
      const extra = b === snap.boxes[0] ? 0 : Math.round(b.headH / 4);
      if (b.top + extra <= yl) box = b;
    }
    const id = box.id;
    // Свёрнутый — подсветить его заголовок, фантома нет
    if (isCollapsed(id)) {
      const prev = targetRef.current;
      place(prev ? { ...prev, hidden: true } : null, 'g:' + id);
      return;
    }
    // Автоматическая сортировка — фантом там, где сессию поставит сортировка
    if (sortOf(id) !== 'manual') {
      const sorted = sortList([...sectionMembers(id).filter((s) => s.id !== drag), dragged], sortOf(id), manualOrder(id));
      place({ kind: 'section', section: id, index: Math.max(0, sorted.findIndex((s) => s.id === drag)) }, null);
      return;
    }
    // Свободная — по середине: над заголовком и верхней половиной первой строки — в начало
    place({ kind: 'section', section: id, index: passed(snap.rows[id] ?? []) }, null);
  };

  // Свежие версии функций для обработчиков окна (они вешаются один раз)
  const computeRef = useRef(compute);
  computeRef.current = compute;
  const dropRef = useRef(() => {});
  dropRef.current = () => (dragSection ? applySectionDrop() : applyDrop());

  useEffect(() => {
    let raf = 0;
    // Автопрокрутка у края списка: чем ближе к краю, тем быстрее
    const tick = () => {
      const list = listRef.current;
      if (!active.current || !list) return;
      const r = list.getBoundingClientRect();
      const { x, y } = lastPos.current;
      const EDGE = 48;
      let dy = 0;
      if (y < r.top + EDGE) dy = -Math.ceil((r.top + EDGE - y) / 3) - 2;
      else if (y > r.bottom - EDGE) dy = Math.ceil((y - (r.bottom - EDGE)) / 3) + 2;
      if (dy) {
        list.scrollTop += dy;
        computeRef.current(x, y);
      }
      raf = requestAnimationFrame(tick);
    };
    const stop = () => {
      active.current = false;
      press.current = null;
      cancelAnimationFrame(raf);
      document.body.classList.remove('dnd');
    };
    const onMove = (e: MouseEvent) => {
      const p = press.current;
      if (!p) return;
      lastPos.current = { x: e.clientX, y: e.clientY };
      if (!active.current) {
        if (Math.abs(e.clientX - p.x) + Math.abs(e.clientY - p.y) < 6) return;
        active.current = true;
        document.body.classList.add('dnd');
        if (p.kind === 'session') startDragRef.current(p.id);
        else setDragSection(p.id);
        raf = requestAnimationFrame(tick);
      }
      // Сессия едет сама (по вертикали за мышкой), раздел — подписью у курсора
      if (p.kind === 'session') {
        if (floatRef.current) setFloat({ ...floatRef.current, y: e.clientY });
      } else setGhost({ x: e.clientX, y: e.clientY, label: p.label });
      computeRef.current(e.clientX, e.clientY);
    };
    const onUp = () => {
      if (active.current) {
        dropRef.current();
        justDragged.current = true;
        window.setTimeout(() => (justDragged.current = false), 0);
        endDrag();
      }
      stop();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && active.current) {
        stop();
        endDrag();
      }
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      window.removeEventListener('keydown', onKey);
      stop();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** Нажатие левой кнопкой — возможное начало перетаскивания. */
  const startPress = (e: React.MouseEvent, kind: 'session' | 'section', id: string, label: string) => {
    if (e.button !== 0) return;
    press.current = { kind, id, x: e.clientX, y: e.clientY, label };
  };

  /** Фантом — бледная копия зажатой сессии на месте, куда она встанет, если отпустить. */
  const phantom = (s: SessionInfo, depth: number) => (
    <div key="phantom" className={`session-item phantom ${target?.hidden ? 'phantom-hidden' : ''}`} data-flip="phantom" style={{ paddingLeft: 20 + depth * 16 }}>
      <span className="session-title">{s.title}</span>
    </div>
  );

  /** Строки без зажатой сессии (она едет за мышкой) и с фантомом в позиции `at`. */
  const withPlaceholder = (rows: SessionInfo[], render: (s: SessionInfo) => React.ReactNode, at: number | null, _key: string, depth = 0) => {
    const out = (drag ? rows.filter((r) => r.id !== drag) : rows).map(render);
    if (at !== null && dragged) out.splice(Math.min(at, out.length), 0, phantom(dragged, depth));
    return out;
  };

  // ───────────── Отрисовка ─────────────
  const renderRow = (s: SessionInfo, depth: number, ctx: RowCtx | null, hit?: SearchHit): React.ReactNode => {
    const flat = !ctx;
    const kids = flat ? [] : children.get(s.id) ?? [];
    const collapsed = !!sb.collapsed[s.id];
    const st = statusOf(s);
    const editing = renaming?.kind === 'session' && renaming.id === s.id;
    // По-русски время со строчной («изменена: вчера»); по-английски не трогаем — иначе «Dec 12» стал бы «dec 12»
    const when = getLang() === 'ru' ? relTime(s.lastModified).toLowerCase() : relTime(s.lastModified);
    const tip = [s.title, s.cwd && t('Папка: {name}', { name: baseName(s.cwd) }), t('Изменена: {when}', { when }), t('Двойной клик — переименовать')].filter(Boolean).join('\n');
    return (
      <div key={s.id} className="session-node">
        <div
          className={`session-item ${s.id === props.activeId ? 'active' : ''} ${drag === s.id ? 'dragging' : ''}`}
          style={{ paddingLeft: 20 + depth * 16 }}
          data-flip={ctx ? 'r:' + s.id : undefined}
          data-sid={ctx ? s.id : undefined}
          data-sec={ctx?.sec}
          data-root={ctx?.root}
          data-parent={ctx?.parent}
          onMouseDown={(e) => !flat && !editing && startPress(e, 'session', s.id, s.title)}
          onClick={() => {
            if (justDragged.current || editing) return;
            // Нашлась по тексту — открыть сразу на совпадении (с поиском по переписке)
            if (hit) props.onOpenFound(s.id, text.q, hit.dialog[0]?.uuid);
            else props.onSelect(s.id);
          }}
          onDoubleClick={() => setRenaming({ kind: 'session', id: s.id })}
          onContextMenu={(e) => {
            e.preventDefault();
            setMenu({ x: e.clientX, y: e.clientY, s });
          }}
          title={editing || drag ? undefined : tip}
        >
          {editing ? (
            <InlineEdit
              value={s.title}
              onSave={(v) => {
                setRenaming(null);
                props.onRenameSession(s, v);
              }}
              onCancel={() => setRenaming(null)}
            />
          ) : (
            <span className="session-title">{s.title}</span>
          )}
          {kids.length > 0 && !editing && (
            <button
              className={`fork-caret ${collapsed ? '' : 'open'}`}
              title={collapsed ? t('Показать ветки ({n})', { n: kids.length }) : t('Свернуть ветки')}
              onMouseDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                snapshot(); // ветки появляются/убираются с анимацией
                update((n) => {
                  if (collapsed) delete n.collapsed[s.id];
                  else n.collapsed[s.id] = true;
                });
              }}
              onDoubleClick={(e) => e.stopPropagation()}
            >
              <IconChevronRight size={12} />
            </button>
          )}
          {!editing && <span className="row-spacer" />}
          {!editing &&
            (st ? (
              <StatusIcon status={st} />
            ) : props.holders[s.id]?.length ? (
              // h.where приходит из главного процесса по-русски (describeHolder) — переводим здесь
              <span className="held-mark" title={t('Открыта в другой программе: {where}', { where: props.holders[s.id].map((h) => t(h.where)).join(', ') })}>
                <IconLock size={11} />
              </span>
            ) : null)}
        </div>
        {/* Поиск по тексту: где нашлось — фрагменты переписки (клик — открыть на этом месте) */}
        {hit && (hit.dialog.length > 0 || hit.deep) && (
          <div className="hit-snippets" style={{ paddingLeft: 20 + depth * 16 }}>
            {hit.dialog.length > 0
              ? hit.dialog.slice(0, 2).map((d, i) => (
                  <div key={i} className="hit-snippet" title={t('Открыть на этом месте')} onClick={() => props.onOpenFound(s.id, text.q, d.uuid)}>
                    <span className="hit-who">{d.role === 'user' ? t('Ты') : 'Claude'}:</span> <Marked text={d.snippet} q={text.q} />
                  </div>
                ))
              : hit.deep && (
                  <div className="hit-snippet deep" onClick={() => props.onOpenFound(s.id, text.q)}>
                    <span className="hit-who">{deepLabel(hit.deep.where)}:</span> <Marked text={hit.deep.snippet} q={text.q} />
                  </div>
                )}
            {(hit.dialogCount || hit.deepCount) > 2 && (
              <div className="hit-count">
                {hit.dialogCount
                  ? t('Совпадений в переписке: {n}', { n: hit.dialogCount + (hit.more ? '+' : '') })
                  : t('Совпадений: {n}', { n: hit.deepCount + (hit.more ? '+' : '') })}
              </div>
            )}
          </div>
        )}
        {kids.length > 0 &&
          !collapsed &&
          withPlaceholder(
            kids,
            (k) => renderRow(k, depth + 1, ctx ? { sec: ctx.sec, root: ctx.root, parent: s.id } : null),
            target?.kind === 'fork' && target.parent === s.id ? target.index : null,
            'ph-fork-' + s.id,
            depth + 1,
          )}
      </div>
    );
  };

  /**
   * Заголовок раздела: клик — свернуть, двойной клик — переименовать, правый клик — меню,
   * перетаскивание заголовка — переставить раздел.
   */
  const header = (id: string, count: number) => {
    const collapsed = isCollapsed(id);
    const editing = renaming?.kind === 'section' && renaming.id === id;
    return (
      <div
        className={`group-name group-head ${dropAt === 'g:' + id ? 'drop-into' : ''}`}
        data-head={id}
        data-flip={'h:' + id}
        title={editing || drag || dragSection ? undefined : t('Двойной клик — переименовать, перетащи — переставить')}
        onMouseDown={(e) => !editing && startPress(e, 'section', id, sectionName(id))}
        onClick={() => {
          if (justDragged.current || editing || clickTimer.current) return;
          clickTimer.current = window.setTimeout(() => {
            clickTimer.current = null;
            toggleSection(id);
          }, 230);
        }}
        onDoubleClick={() => {
          if (clickTimer.current) window.clearTimeout(clickTimer.current);
          clickTimer.current = null;
          setRenaming({ kind: 'section', id });
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          setMenu({ x: e.clientX, y: e.clientY, section: id });
        }}
      >
        {editing ? (
          <InlineEdit
            value={sectionName(id)}
            onSave={(v) => {
              setRenaming(null);
              renameSection(id, v);
            }}
            onCancel={() => setRenaming(null)}
          />
        ) : (
          <span className="group-label">{sectionName(id)}</span>
        )}
        {/* 12 px, как у стрелки веток: и свёрнутая (6 строк пикселей), и раскрытая (4) — чётной высоты, как цифры заголовка (8), поэтому встают ровно по середине */}
        {!editing && <IconChevronRight size={12} className={`group-caret ${collapsed ? '' : 'open'}`} />}
      </div>
    );
  };

  const emptyText = (id: string) => (id === PINNED ? t('Перетащи сюда, чтобы закрепить') : id === RECENTS ? t('Сессий без группы нет') : t('Перетащи сюда сессию'));

  return (
    <aside className="sidebar" style={{ width }}>
      <div className="sidebar-resize" onMouseDown={startResize} title={t('Потяни, чтобы изменить ширину')} />
      <div className="sidebar-top drag">
        <button className="icon-btn no-drag" title={t('Скрыть панель (Ctrl+B)')} onClick={props.onCollapse}>
          <IconSidebar size={17} />
        </button>
        <span className="app-name">Claude Shell</span>
        <span className="sidebar-top-spacer" />
        {/* Кнопки необязательных модулей (electron/extras): например, открыть свои программы */}
        {props.headerButtons.map((b) => (
          <button
            key={b.id}
            className="icon-btn no-drag head-extra"
            title={typeof b.title === 'string' ? b.title : b.title[getLang()] ?? b.title.ru}
            onClick={() => window.api.extraAction(b.id)}
          >
            {b.image ? (
              // Свой значок программы — как в её окне и на панели задач
              <img src={b.image} width={16} height={16} alt="" draggable={false} />
            ) : (
              <svg width={16} height={16} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" dangerouslySetInnerHTML={{ __html: b.svg ?? '' }} />
            )}
          </button>
        ))}
        {/* Как «Chat / Code» в десктопе: сессии Claude Code или claude.ai прямо в окне */}
        <span className="seg mode-switch no-drag">
          <button className={`seg-btn ${props.mode === 'chat' ? 'on' : ''}`} onClick={() => props.onMode('chat')} title={t('Чат — claude.ai прямо в окне')}>
            <IconChat size={15} />
          </button>
          <button className={`seg-btn ${props.mode === 'code' ? 'on' : ''}`} onClick={() => props.onMode('code')} title={t('Code — сессии Claude Code')}>
            <IconCode size={15} />
          </button>
        </span>
      </div>

      {props.mode === 'chat' ? (
        <div className="chat-nav">
          {CHAT_LINKS.map((l) => (
            <button key={l.path} className="new-session" onClick={() => props.onChatNav(l.path)}>
              <span>{t(l.label)}</span>
            </button>
          ))}
          <div className="group-name">{t('Аккаунт claude.ai')}</div>
          {props.accounts.map((acc) => (
            <button key={acc.id} className={`session-item ${acc.id === props.chatAccount ? 'active' : ''}`} onClick={() => props.onChatAccount(acc.id)}>
              <AccountDot color={acc.color} />
              <span className="session-title">{acc.name}</span>
            </button>
          ))}
          <div className="empty-list chat-note">{t('У каждого аккаунта приложения свой вход на claude.ai — первый раз войди на странице справа.')}</div>
        </div>
      ) : (
      <>
      <button className={`new-session ${props.activeId || props.tasksOpen || props.pluginsOpen ? '' : 'active'}`} onClick={props.onNew} title={t('Новая сессия (Ctrl+N)')}>
        <IconPlus size={16} />
        <span>{t('Новая сессия')}</span>
        {/* В поле новой сессии что-то написано — та же отметка черновика, что у сессий */}
        {props.newDraft && <StatusIcon status="draft" />}
      </button>

      {/* Навигация, как в десктопе: строки в стиле «Новой сессии» — поиск (окном, Ctrl+K),
          задачи по расписанию, плагины, новая группа (она же — в меню заголовка группы) */}
      <nav className="side-nav">
        <button className="side-nav-item" onClick={props.onSearch} title={t('Поиск по сессиям и переписке (Ctrl+K)')}>
          <IconSearch size={16} />
          <span>{t('Поиск')}</span>
          <kbd>Ctrl+K</kbd>
        </button>
        {/* Задачи, плагины и новая группа — под «Ещё»: нажал — раскрылись (запоминается) */}
        <button className={`side-nav-item ${!moreOpen && (props.tasksOpen || props.pluginsOpen) ? 'active' : ''}`} onClick={() => setMoreOpen(!moreOpen)} title={moreOpen ? t('Свернуть') : t('Задачи, плагины, новая группа')}>
          <IconMore size={16} />
          <span>{t('Ещё')}</span>
          <IconChevronRight size={12} className={`nav-caret ${moreOpen ? 'open' : ''}`} />
        </button>
        {moreOpen && (
          <div className="side-nav-more">
            <button className={`side-nav-item ${props.tasksOpen ? 'active' : ''}`} onClick={props.onTasks}>
              <IconClock size={16} />
              <span>{t('Задачи по расписанию')}</span>
            </button>
            <button className={`side-nav-item ${props.pluginsOpen ? 'active' : ''}`} onClick={props.onPlugins}>
              <IconPuzzle size={16} />
              <span>{t('Плагины')}</span>
            </button>
            <button className="side-nav-item" onClick={() => props.onNewGroup()}>
              <IconFolderPlus size={16} />
              <span>{t('Новая группа')}</span>
            </button>
          </div>
        )}
      </nav>

      <div
        className="session-list"
        ref={listRef}
        onScroll={() => (drag || dragSection) && computeRef.current(lastPos.current.x, lastPos.current.y)}
      >
        {q ? (
          <div className="session-group">
            {found.map((s) => renderRow(s, 0, null, hitOf(s.id)))}
            {dialogHits.length > 0 && <div className="group-name search-sub">{t('В тексте сессий')}</div>}
            {dialogHits.slice(0, textLimit).map((h) => renderRow(byId.get(h.sessionId)!, 0, null, h))}
            {dialogHits.length > textLimit && (
              <button className="search-more" onClick={() => setTextLimit((n) => n + 50)}>
                {t('Показать ещё ({n})', { n: dialogHits.length - textLimit })}
              </button>
            )}
            {deepHits.length > 0 &&
              (showDeep || (!found.length && !dialogHits.length) ? (
                <>
                  <div className="group-name search-sub">{t('Глубже: команды, выводы, размышления')}</div>
                  {deepHits.slice(0, 60).map((h) => renderRow(byId.get(h.sessionId)!, 0, null, h))}
                </>
              ) : (
                <button className="search-more" onClick={() => setShowDeep(true)}>
                  {t('Глубже: ещё {n} — в командах, выводах, размышлениях', { n: deepHits.length })}
                </button>
              ))}
            {text.busy && <div className="search-status">{t('Ищу в тексте сессий…')}</div>}
            {!text.busy && text.error && <div className="search-status">{t('Не удалось искать по тексту: {error}', { error: text.error })}</div>}
            {!text.busy && !found.length && !dialogHits.length && !deepHits.length && <div className="empty-list">{t('Ничего не найдено')}</div>}
          </div>
        ) : showArchived ? (
          <div className="session-group">
            <div className="group-name">{t('Архив')}</div>
            {roots.sort(byRecency).map((s) => renderRow(s, 0, null))}
            {!roots.length && <div className="empty-list">{t('Архив пуст')}</div>}
          </div>
        ) : (
          sections.map((id) => {
            const members = sectionMembers(id);
            // Сессия едет в другой раздел (на любое место) — он подсвечивается целиком
            const dropHere = !!drag && target?.kind === 'section' && !target.hidden && target.section === id && originSec.current !== null && id !== originSec.current;
            // Пустой Pinned не занимает места (но появляется, пока что-то тащишь)
            if (id === PINNED && !members.length && !drag && !dragSection && !(renaming?.kind === 'section' && renaming.id === id)) return null;
            return (
              <div
                key={id}
                data-secbox={id}
                className={`session-group ${id !== PINNED && id !== RECENTS ? 'user-group' : ''} ${(dropAt === 'g:' + id && !isCollapsed(id)) || dropHere ? 'drop-into-group' : ''} ${
                  dragSection && dropAt === 'h:' + id ? 'sec-drop-before' : dragSection && dropAt === 'ha:' + id ? 'sec-drop-after' : ''
                } ${dragSection === id ? 'dragging' : ''}`}
              >
                {header(id, members.length)}
                {!isCollapsed(id) &&
                  withPlaceholder(members, (m) => renderRow(m, 0, { sec: id, root: m.id }), target?.kind === 'section' && target.section === id ? target.index : null, 'ph-' + id)}
                {!isCollapsed(id) && !members.length && !(target?.kind === 'section' && target.section === id) && <div className="empty-group" data-flip={'e:' + id}>{emptyText(id)}</div>}
              </div>
            );
          })
        )}
        {(archivedCount > 0 || showArchived) && (
          <button className="archive-toggle" data-flip="archive" onClick={() => setShowArchived(!showArchived)}>
            <IconArchive size={14} />
            {showArchived ? t('Назад к сессиям') : t('Архив ({n})', { n: archivedCount })}
          </button>
        )}
      </div>

      </>
      )}

      {/* Аккаунты внизу — одна кнопка на всю область: клик где угодно открывает «Аккаунты и настройки».
          Кольца лимитов — без процентов (подробности — в окне); на 100 % кольцо закрашено целиком */}
      <div className="accounts-wrap">
      <button className="accounts-box" onClick={props.onAccounts} title={t('Аккаунты, лимиты и настройки')}>
        {props.net?.ok === false && (
          <span className="net-line" title={t('Сообщения подождут и уйдут сами, когда связь вернётся')}>
            <IconWarn size={13} />
            {props.net.reason === 'country' ? t('Выход из страны {country} — Claude ждёт', { country: props.net.country }) : t('Нет связи с Claude — ждём')}
          </span>
        )}
        {(accFolded ? props.accounts.filter((a) => a.id === props.mainAccountId) : props.accounts).map((a) => (
          <span key={a.id} className="account-line">
            <AccountDot color={a.color} />
            <span className="account-name">{a.name}</span>
            <LimitRings limits={props.limits[a.id]} info={props.accountInfo[a.id]} name={a.name} passive />
          </span>
        ))}
      </button>
        {/* Свернуть все аккаунты до основного (и обратно) */}
        {props.accounts.length > 1 && (
          <button className="acc-fold icon-btn small" title={accFolded ? t('Показать все аккаунты') : t('Оставить только основной аккаунт')} onClick={() => setAccFolded(!accFolded)}>
            <IconChevronRight size={12} className={`nav-caret ${accFolded ? '' : 'open-up'}`} />
          </button>
        )}
      </div>

      {ghost && (
        <div className="drag-ghost" style={{ left: ghost.x + 14, top: ghost.y + 10 }}>
          {ghost.label}
        </div>
      )}
      {float &&
        dragged &&
        (() => {
          // Зажатая сессия: середина — на уровне мыши, но не выезжает за края списка
          const lr = listRef.current?.getBoundingClientRect();
          const raw = float.y - float.height / 2;
          const top = lr ? Math.min(Math.max(raw, lr.top), lr.bottom - float.height) : raw;
          return (
            <div
              className="session-item drag-float"
              style={{
                left: float.left + Math.round(float.width * 0.05),
                width: float.width - 2 * Math.round(float.width * 0.05),
                top: Math.round(top + (float.height - 26) / 2),
                paddingLeft: Math.max(10, float.pad - Math.round(float.width * 0.05)),
              }}
            >
              <span className="session-title">{dragged.title}</span>
            </div>
          );
        })()}
      {menu?.s && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          onClose={() => setMenu(null)}
          actions={sessionActions(menu.s, props, isChild(menu.s), isPinned(menu.s), inGroup(menu.s), setPinned, update, () => setRenaming({ kind: 'session', id: menu.s!.id }))}
        />
      )}
      {menu?.section && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          onClose={() => setMenu(null)}
          actions={sectionActions(menu.section)}
        />
      )}
    </aside>
  );

  /** Меню раздела (правый клик по заголовку). */
  function sectionActions(id: string): ContextAction[] {
    const g = sb.groups.find((x) => x.id === id);
    const order = sections;
    return [
      { label: t('Переименовать'), onClick: () => setRenaming({ kind: 'section', id }) },
      ...SORTS.map((o) => ({
        label: (sortOf(id) === o.mode ? '✓ ' : '\u2003 ') + t('Сортировка: {mode}', { mode: o.label.charAt(0).toLowerCase() + o.label.slice(1) }),
        onClick: () =>
          update((n) => {
            if (id === PINNED) n.pinnedSort = o.mode;
            else if (id === RECENTS) n.recentsSort = o.mode;
            else {
              const x = n.groups.find((y) => y.id === id);
              if (x) x.sortBy = o.mode;
            }
            // Переход на свободную: текущий вид становится начальным порядком
            if (o.mode === 'manual' && id !== PINNED) n.order[id === RECENTS ? RECENTS : id] = sectionMembers(id).map((m) => m.id);
            if (o.mode === 'manual' && id === PINNED) n.pinned = sectionMembers(PINNED).map((m) => m.id);
          }),
      })),
      { label: t('Поднять выше'), hidden: order.indexOf(id) <= 0, onClick: () => moveSection(id, -1) },
      { label: t('Опустить ниже'), hidden: order.indexOf(id) >= order.length - 1, onClick: () => moveSection(id, 1) },
      { label: t('Новая группа…'), onClick: () => props.onNewGroup() },
      { label: t('Взять группы из десктопа'), onClick: props.onImportDesktop },
      {
        label: t('Удалить группу (сессии уйдут в Recents)'),
        danger: true,
        hidden: !g,
        onClick: () =>
          update((n) => {
            n.groups = n.groups.filter((x) => x.id !== id);
            for (const [sid, gid] of Object.entries(n.member)) if (gid === id) delete n.member[sid];
            delete n.order[id];
            if (n.sectionOrder) n.sectionOrder = n.sectionOrder.filter((x) => x !== id);
          }),
      },
    ];
  }
}

/** Упорядочить: сначала по ручному порядку, остальные — по cmp. */
function ordered(list: SessionInfo[], manual: string[] | undefined, cmp: (a: SessionInfo, b: SessionInfo) => number): SessionInfo[] {
  const pos = new Map((manual ?? []).map((id, i) => [id, i]));
  return [...list].sort((a, b) => {
    const pa = pos.get(a.id);
    const pb = pos.get(b.id);
    if (pa !== undefined && pb !== undefined) return pa - pb;
    if (pa !== undefined) return -1;
    if (pb !== undefined) return 1;
    return cmp(a, b);
  });
}

/** Текст фрагмента с подсвеченными вхождениями запроса (без учёта регистра). */
export function Marked({ text, q }: { text: string; q: string }) {
  const parts: React.ReactNode[] = [];
  const low = text.toLowerCase();
  const needle = q.toLowerCase();
  let i = 0;
  if (needle)
    for (let j = low.indexOf(needle); j !== -1; j = low.indexOf(needle, i)) {
      if (j > i) parts.push(text.slice(i, j));
      parts.push(<mark key={j}>{text.slice(j, j + needle.length)}</mark>);
      i = j + needle.length;
    }
  parts.push(text.slice(i));
  return <>{parts}</>;
}

/** Где нашлось «глубже» — подпись перед фрагментом. */
export function deepLabel(where: string) {
  if (where === 'thinking') return t('Размышления');
  if (where === 'agent') return t('Субагент');
  if (where === 'tool') return t('Инструменты');
  return t('Служебное');
}

/** Значок состояния справа от сессии (вместо времени). */
function StatusIcon({ status }: { status: Status }) {
  switch (status) {
    case 'running':
      return <span className="st st-running" title={t('Claude работает')} />;
    case 'waiting':
      return <span className="st st-waiting" title={t('Ожидает тебя: разрешение или вопрос')} />;
    case 'review':
      return <span className="st st-review" title={t('Готово — есть что посмотреть или ответить')} />;
    case 'done':
      return <span className="st st-done" title={t('Claude закончил (не прочитано)')} />;
    case 'error':
      return <span className="st st-error" title={t('Ответ завершился ошибкой')} />;
    case 'limit':
      return <span className="st st-error" title={t('Лимит аккаунта кончился')} />;
    case 'interrupted':
      return <span className="st st-interrupted" title={t('Ответ прервался: приложение закрыли или перезапустили, пока Claude работал')} />;
    case 'draft':
      return <span className="st st-draft" title={t('Есть черновик')} />;
    case 'queued':
      return (
        <span className="st-icon" title={t('Сообщение ждёт связь с Claude')}>
          <IconClock size={13} />
        </span>
      );
    case 'auto':
      // Тот же значок, что у «лимит кончился»: автопродолжение — подробность, о ней говорит подсказка
      return <span className="st st-error" title={t('Лимит кончился — продолжу сам после сброса')} />;
    case 'scheduled':
      return (
        <span className="st-icon scheduled" title={t('В этой сессии идёт задача по расписанию')}>
          <IconClock size={13} />
        </span>
      );
    default:
      return null;
  }
}

function sessionActions(
  s: SessionInfo,
  props: SidebarProps,
  child: boolean,
  pinned: boolean,
  group: string | null,
  setPinned: (s: SessionInfo, on: boolean) => void,
  update: (fn: (n: SidebarState) => void) => void,
  rename: () => void,
): ContextAction[] {
  return [
    { label: pinned ? t('Открепить') : t('Закрепить'), hidden: child, onClick: () => setPinned(s, !pinned) },
    { label: t('Переименовать'), onClick: rename },
    // Как в десктопе: вернуть точку «не прочитано», чтобы не забыть вернуться к сессии
    props.unseen[s.id]
      ? { label: t('Пометить прочитанным'), onClick: () => props.onMarkUnread(s.id, false) }
      : { label: t('Пометить непрочитанным'), onClick: () => props.onMarkUnread(s.id, true) },
    { label: t('Ответвить (форк)'), onClick: () => props.onFork(s) },
    props.live[s.id]?.remoteUrl
      ? { label: t('Выключить Remote Control'), onClick: () => props.onRemoteControl(s, false) }
      : { label: t('Remote Control (продолжить с телефона)'), onClick: () => props.onRemoteControl(s, true) },
    // Пунктов «В группу «…»» по одному на каждую группу больше нет: при десятке групп они
    // раздували меню, а переносить в группу удобнее перетаскиванием сессии мышкой.
    { label: t('В новую группу…'), hidden: child, onClick: () => props.onNewGroup(s.id) },
    { label: t('Убрать из группы'), hidden: !group, onClick: () => update((n) => void delete n.member[s.id]) },
    { label: t('Открыть папку'), onClick: () => props.onOpenFolder(s.cwd), hidden: !s.cwd },
    { label: t('Копировать id сессии'), onClick: () => navigator.clipboard.writeText(s.id) },
    { label: t('Копировать команду для Warp'), onClick: () => navigator.clipboard.writeText(`claude --resume ${s.id}`) },
    { label: t('Освободить (закрыть процесс)'), onClick: () => props.onStop(s.id), hidden: !props.live[s.id]?.alive },
    s.archived ? { label: t('Вернуть из архива'), onClick: () => props.onArchive(s, false) } : { label: t('В архив'), onClick: () => props.onArchive(s, true) },
    { label: t('Удалить…'), danger: true, onClick: () => props.onDelete(s) },
  ];
}
