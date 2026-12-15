// Окно поиска (Ctrl+K), как в десктопе: поле сверху, результаты, снизу — подсказки клавиш.
//
// Ищет и по названиям сессий (совпавшая часть подсвечена), и по тексту переписки: главный
// процесс прогоняет ripgrep по всем .jsonl и присылает результаты по ходу (событие
// search-progress) — свежие сессии первыми, до самых давних. Под названием — до 4 фрагментов
// с совпадением; если их больше — «ещё совпадений: N».
// Порядок: совпадения в названии → в переписке → «глубже» (команды, вывод, размышления).
//
// Клавиши: ↑↓ — выбор, Enter — открыть (сразу на совпадении, с Ctrl+F), ← → — тип результатов
// (при пустом поле или у края текста), / — фильтры (при пустом поле), Alt+Enter — действия
// с выбранной сессией, Tab — новая сессия с этим текстом, Esc — закрыть.
import { useEffect, useMemo, useRef, useState } from 'react';
import type { SearchHit, SessionInfo } from '../types';
import { baseName, relTime } from '../lib/format';
import { t } from '../lib/i18n';
import { IconSearch } from './Icons';
import { Marked, deepLabel } from './Sidebar';

// Ищем только в названиях, переписке (твои сообщения и ответы Claude) и размышлениях —
// команды, вывод, прочитанные файлы и заметки не нужны
type Kind = 'all' | 'titles' | 'dialog' | 'thinking';
const KINDS: { value: Kind; label: string }[] = [
  { value: 'all', label: 'Всё' },
  { value: 'titles', label: 'Названия' },
  { value: 'dialog', label: 'Переписка' },
  { value: 'thinking', label: 'Размышления' },
];
type Filter = 'folder' | 'pinned' | 'archived';

export function SearchPalette(props: {
  sessions: SessionInfo[];
  pinned: string[];
  /** Папка открытой сейчас сессии — для фильтра «Эта папка» */
  cwd: string;
  initialQuery?: string;
  onOpen: (id: string, query: string, uuid?: string) => void;
  /** Tab — новая сессия с текстом запроса */
  onCompose: (text: string) => void;
  onPin: (id: string) => void;
  onRename: (s: SessionInfo) => void;
  onFork: (s: SessionInfo) => void;
  onArchive: (s: SessionInfo, archived: boolean) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState(props.initialQuery ?? '');
  const [kind, setKind] = useState<Kind>('all');
  const [filters, setFilters] = useState<Set<Filter>>(new Set());
  const [showFilters, setShowFilters] = useState(false);
  const [sel, setSel] = useState(0);
  const [actions, setActions] = useState(false);
  const [hits, setHits] = useState<Map<string, SearchHit>>(new Map());
  // Порядок появления: новые найденные — в конец списка, уже показанные не прыгают
  const [order, setOrder] = useState<string[]>([]);
  const addHits = (list: SearchHit[]) => {
    setHits((prev) => {
      const next = new Map(prev);
      for (const h of list) next.set(h.sessionId, h);
      return next;
    });
    setOrder((prev) => {
      const seen = new Set(prev);
      const add = list.map((h) => h.sessionId).filter((id) => !seen.has(id) && (seen.add(id), true));
      return add.length ? [...prev, ...add] : prev;
    });
  };
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const reqRef = useRef(0);

  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
  }, []);

  // Поиск по тексту: после паузы в наборе; результаты приходят по ходу (search-progress)
  useEffect(() => {
    const q = query.trim();
    const req = ++reqRef.current;
    setHits(new Map());
    setOrder([]);
    if (q.length < 2) {
      setBusy(false);
      return;
    }
    setBusy(true);
    const id = window.setTimeout(async () => {
      const r = await window.api.searchText(q, req);
      if (reqRef.current !== req) return;
      if (r && !('error' in r) && !r.cancelled) addHits(r.hits);
      setBusy(false);
    }, 250);
    return () => window.clearTimeout(id);
  }, [query]);
  useEffect(
    () =>
      window.api.onEvent((ev) => {
        if (ev.kind !== 'search-progress' || ev.reqId !== reqRef.current) return;
        addHits(ev.hits);
      }),
    [],
  );

  const q = query.trim().toLowerCase();
  const results = useMemo(() => {
    const pinned = new Set(props.pinned);
    const pass = (s: SessionInfo) =>
      (filters.has('archived') ? s.archived : !s.archived) && (!filters.has('folder') || s.cwd === props.cwd) && (!filters.has('pinned') || pinned.has(s.id));
    const byRecency = (a: SessionInfo, b: SessionInfo) => b.lastModified - a.lastModified;
    const list = props.sessions.filter(pass);
    if (!q) return list.sort(byRecency).slice(0, 30).map((s) => ({ s, title: false, hit: undefined as SearchHit | undefined }));
    const titled = list.filter((s) => s.title.toLowerCase().includes(q)).sort(byRecency);
    const tIds = new Set(titled.map((s) => s.id));
    // Совпадения в тексте — в порядке появления (точные приходят раньше «похожих»)
    const byId = new Map(list.map((s) => [s.id, s]));
    const found = order.filter((id) => !tIds.has(id) && byId.has(id) && hits.has(id)).map((id) => ({ s: byId.get(id)!, title: false, hit: hits.get(id) }));
    const all = [...titled.map((s) => ({ s, title: true, hit: hits.get(s.id) })), ...found];
    if (kind === 'titles') return all.filter((r) => r.title);
    if (kind === 'dialog') return all.filter((r) => (r.hit?.dialogCount ?? 0) > 0);
    if (kind === 'thinking') return all.filter((r) => (r.hit?.deepCount ?? 0) > 0);
    return all;
  }, [props.sessions, props.pinned, props.cwd, q, hits, order, kind, filters]);

  useEffect(() => setSel(0), [query, kind, filters]);
  useEffect(() => {
    listRef.current?.querySelector('.pal-item.on')?.scrollIntoView({ block: 'nearest' });
  }, [sel]);
  const cur = results[Math.min(sel, results.length - 1)];

  const open = (r = cur) => {
    if (!r) return;
    // Нашлось в тексте — открыть на совпадении (с Ctrl+F); только по названию — просто открыть
    props.onOpen(r.s.id, r.hit ? query.trim() : '', r.hit?.dialog[0]?.uuid);
    props.onClose();
  };
  const toggleFilter = (f: Filter) =>
    setFilters((prev) => {
      const n = new Set(prev);
      if (n.has(f)) n.delete(f);
      else n.add(f);
      return n;
    });

  const onKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    const el = e.currentTarget;
    const atStart = el.selectionStart === 0 && el.selectionEnd === 0;
    const atEnd = el.selectionStart === el.value.length;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      if (actions) setActions(false);
      else if (showFilters) setShowFilters(false);
      else props.onClose();
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      setActions(false);
      setSel((i) => Math.max(0, Math.min(results.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1))));
    } else if (e.key === 'Enter' && e.altKey) {
      e.preventDefault();
      if (cur) setActions((a) => !a);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      open();
    } else if ((e.key === 'ArrowRight' && (atEnd || !el.value)) || (e.key === 'ArrowLeft' && (atStart || !el.value))) {
      e.preventDefault();
      const i = KINDS.findIndex((k) => k.value === kind);
      setKind(KINDS[(i + (e.key === 'ArrowRight' ? 1 : KINDS.length - 1)) % KINDS.length].value);
    } else if (e.key === '/' && !el.value) {
      e.preventDefault();
      setShowFilters((v) => !v);
    } else if (e.key === 'Tab') {
      e.preventDefault();
      props.onCompose(query.trim());
      props.onClose();
    }
  };

  return (
    <div className="overlay pal-overlay" onMouseDown={(e) => e.target === e.currentTarget && props.onClose()}>
      <div className="modal pal">
        <div className="pal-input">
          <IconSearch size={16} />
          <input ref={inputRef} value={query} placeholder={t('Поиск по сессиям и переписке')} onChange={(e) => setQuery(e.target.value)} onKeyDown={onKey} />
          {busy && <span className="spinner" title={t('Ищу в тексте сессий…')} />}
        </div>
        <div className="pal-kinds">
          {KINDS.map((k) => (
            <button key={k.value} className={`pal-kind ${kind === k.value ? 'on' : ''}`} onMouseDown={(e) => e.preventDefault()} onClick={() => setKind(k.value)}>
              {t(k.label)}
            </button>
          ))}
          {(showFilters || filters.size > 0) && (
            <span className="pal-filters">
              <button className={`pal-kind ${filters.has('folder') ? 'on' : ''}`} onMouseDown={(e) => e.preventDefault()} onClick={() => toggleFilter('folder')} title={props.cwd}>
                {t('Эта папка')}
              </button>
              <button className={`pal-kind ${filters.has('pinned') ? 'on' : ''}`} onMouseDown={(e) => e.preventDefault()} onClick={() => toggleFilter('pinned')}>
                {t('Закреплённые')}
              </button>
              <button className={`pal-kind ${filters.has('archived') ? 'on' : ''}`} onMouseDown={(e) => e.preventDefault()} onClick={() => toggleFilter('archived')}>
                {t('Архив')}
              </button>
            </span>
          )}
        </div>
        <div className="pal-list" ref={listRef}>
          {results.map((r, i) => {
            const hit = r.hit;
            const shown = hit ? Math.min(4, hit.dialog.length) : 0;
            const more = hit ? (hit.dialog.length ? hit.dialogCount - shown : hit.deep ? hit.deepCount - 1 : 0) : 0;
            return (
              <div key={r.s.id} className={`pal-item ${r === cur ? 'on' : ''}`} onMouseEnter={() => setSel(i)} onClick={() => open(r)}>
                <div className="pal-head">
                  <span className="pal-title">{r.title ? <Marked text={r.s.title} q={q} /> : r.s.title}</span>
                  {hit?.fuzzy && <span className="pal-fuzzy" title={t('Нашлось нестрого: слова по отдельности или с опечаткой')}>{t('похоже')}</span>}
                  <span className="pal-meta">
                    {baseName(r.s.cwd)} · {relTime(r.s.lastModified)}
                  </span>
                </div>
                {hit?.dialog.slice(0, 4).map((d, k) => (
                  <div
                    key={k}
                    className="pal-snip"
                    onClick={(e) => {
                      e.stopPropagation();
                      props.onOpen(r.s.id, query.trim(), d.uuid);
                      props.onClose();
                    }}
                  >
                    <span className="hit-who">{d.role === 'user' ? t('Ты') : 'Claude'}:</span> <Marked text={d.snippet} q={d.hl || q} />
                  </div>
                ))}
                {hit && !hit.dialog.length && hit.deep && (
                  <div className="pal-snip deep">
                    <span className="hit-who">{deepLabel(hit.deep.where)}:</span> <Marked text={hit.deep.snippet} q={hit.deep.hl || q} />
                  </div>
                )}
                {more > 0 && <div className="pal-more">{t('Ещё совпадений: {n}', { n: more + (hit?.more ? '+' : '') })}</div>}
                {/* Alt+Enter — действия с выбранной сессией */}
                {actions && r === cur && (
                  <div className="pal-actions" onClick={(e) => e.stopPropagation()}>
                    <button className="btn small" onClick={() => open(r)}>
                      {t('Открыть')}
                    </button>
                    <button className="btn small ghost" onClick={() => props.onPin(r.s.id)}>
                      {props.pinned.includes(r.s.id) ? t('Открепить') : t('Закрепить')}
                    </button>
                    <button
                      className="btn small ghost"
                      onClick={() => {
                        props.onRename(r.s);
                        props.onClose();
                      }}
                    >
                      {t('Переименовать')}
                    </button>
                    <button
                      className="btn small ghost"
                      onClick={() => {
                        props.onFork(r.s);
                        props.onClose();
                      }}
                    >
                      {t('Ответвить (форк)')}
                    </button>
                    <button className="btn small ghost" onClick={() => props.onArchive(r.s, !r.s.archived)}>
                      {r.s.archived ? t('Вернуть из архива') : t('В архив')}
                    </button>
                  </div>
                )}
              </div>
            );
          })}
          {!results.length && !busy && <div className="empty-list">{q ? t('Ничего не найдено') : t('Сессий нет')}</div>}
          {busy && q.length >= 2 && <div className="search-status">{t('Ищу в тексте сессий…')}</div>}
        </div>
        {/* Подсказки клавиш — как в десктопе; «Написать» прижато вправо */}
        <div className="pal-foot">
          <span>
            {t('Закрыть')} <kbd>Esc</kbd>
          </span>
          <span>
            {t('Тип')} <kbd>←</kbd>
            <kbd>→</kbd>
          </span>
          <span>
            {t('Фильтры')} <kbd>/</kbd>
          </span>
          <span>
            {t('Действия')} <kbd>Alt</kbd>
            <kbd>Enter</kbd>
          </span>
          <span className="spacer" />
          <span>
            {t('Написать')} <kbd>Tab</kbd>
          </span>
        </div>
      </div>
    </div>
  );
}
