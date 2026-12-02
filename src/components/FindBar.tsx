// Поиск по текущей переписке (Ctrl+F): поле справа сверху над лентой.
//
// Ищем по видимому тексту ленты (сообщения, ответы, строки инструментов), без учёта регистра.
// Совпадения подсвечиваются через CSS Custom Highlight API (::highlight(find)), то есть разметку
// ленты не трогаем — ни прокрутка, ни перерисовка ответа не ломаются. Текущее совпадение —
// ярче (::highlight(find-current)) и прокручивается в видимую часть.
// Enter — следующее, Shift+Enter — предыдущее, Esc — закрыть. Текст свёрнутых блоков
// (вывод команд, раскрываемые пачки) в ленте не показан — его поиск не видит.

import { useEffect, useRef, useState } from 'react';
import { t } from '../lib/i18n';
import { IconArrowDown, IconArrowUp, IconSearch, IconX } from './Icons';

export function FindBar(props: {
  /** Лента: в ней ищем (.column внутри) и её прокручиваем */
  scrollEl: HTMLElement | null;
  /** Меняется, когда в ленте поменялись записи, — поиск пересчитывается без прыжков */
  contentKey: unknown;
  /** Сколько ранних записей скрыто (лента показывает только последние) */
  hiddenCount: number;
  onShowAll: () => void;
  /** Перед прокруткой к совпадению — отлепить ленту от низа */
  onJump: () => void;
  onClose: () => void;
  /** Открыли из поиска по всем сессиям: сразу этот запрос… */
  initialQuery?: string;
  /** …и встать на совпадение внутри этого сообщения (data-uuid записи ленты) */
  focusUuid?: string;
}) {
  const [query, setQuery] = useState(props.initialQuery ?? '');
  // Сообщение из поиска по всем сессиям — только для первого поиска, дальше обычный порядок
  const focusRef = useRef(props.focusUuid);
  const [info, setInfo] = useState({ i: 0, n: 0 });
  const inputRef = useRef<HTMLInputElement>(null);
  const ranges = useRef<Range[]>([]);
  const cur = useRef(0);

  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
  }, []);

  // Подсветка убирается при закрытии
  useEffect(
    () => () => {
      CSS.highlights?.delete('find');
      CSS.highlights?.delete('find-current');
    },
    [],
  );

  /** Прокрутить к текущему совпадению (в верхнюю треть ленты), если оно не видно. */
  const reveal = (r: Range) => {
    const sc = props.scrollEl;
    if (!sc) return;
    const rect = r.getBoundingClientRect();
    const box = sc.getBoundingClientRect();
    if (rect.top >= box.top + 40 && rect.bottom <= box.bottom - 40) return;
    props.onJump();
    sc.scrollTop += Math.round(rect.top - box.top - box.height / 3);
  };

  const paintCurrent = () => {
    const r = ranges.current[cur.current];
    if (r) CSS.highlights?.set('find-current', new Highlight(r));
    else CSS.highlights?.delete('find-current');
  };

  /**
   * Найти все вхождения. keep — пересчёт после изменения ленты: стараемся остаться на том же
   * по счёту совпадении и никуда не прокручивать; иначе — первое совпадение не выше видимой части.
   */
  const run = (q: string, keep: boolean) => {
    const col = props.scrollEl?.querySelector(':scope > .column');
    CSS.highlights?.delete('find');
    CSS.highlights?.delete('find-current');
    ranges.current = [];
    const needle = q.trim().toLowerCase();
    if (!col || !needle) {
      setInfo({ i: 0, n: 0 });
      return;
    }
    const found: Range[] = [];
    const walker = document.createTreeWalker(col, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n && found.length < 5000; n = walker.nextNode()) {
      const text = (n.textContent ?? '').toLowerCase();
      for (let i = text.indexOf(needle); i !== -1; i = text.indexOf(needle, i + needle.length)) {
        const r = new Range();
        r.setStart(n, i);
        r.setEnd(n, i + needle.length);
        found.push(r);
      }
    }
    ranges.current = found;
    if (!found.length) {
      setInfo({ i: 0, n: 0 });
      return;
    }
    CSS.highlights?.set('find', new Highlight(...found));
    const focusEl = !keep && focusRef.current ? col.querySelector(`[data-uuid="${CSS.escape(focusRef.current)}"]`) : null;
    focusRef.current = undefined;
    const focusIdx = focusEl ? found.findIndex((r) => focusEl.contains(r.startContainer)) : -1;
    if (keep) cur.current = Math.min(cur.current, found.length - 1);
    else if (focusIdx >= 0) cur.current = focusIdx;
    else {
      const top = props.scrollEl!.getBoundingClientRect().top;
      const idx = found.findIndex((r) => r.getBoundingClientRect().bottom > top);
      cur.current = idx === -1 ? found.length - 1 : idx;
    }
    paintCurrent();
    setInfo({ i: cur.current + 1, n: found.length });
    if (!keep) reveal(found[cur.current]);
  };

  const step = (d: 1 | -1) => {
    const n = ranges.current.length;
    if (!n) return;
    cur.current = (cur.current + d + n) % n;
    paintCurrent();
    setInfo({ i: cur.current + 1, n });
    reveal(ranges.current[cur.current]);
  };

  // Набор текста — искать заново (с небольшой паузой, чтобы не на каждую букву в длинной ленте)
  useEffect(() => {
    const id = window.setTimeout(() => run(query, false), 120);
    return () => window.clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query]);

  // Лента поменялась (дописался ответ, показали ранние) — пересчитать на месте
  useEffect(() => {
    if (!query.trim()) return;
    const id = window.setTimeout(() => run(query, true), 200);
    return () => window.clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.contentKey]);

  return (
    <div className="find-bar" onMouseDown={(e) => e.stopPropagation()}>
      <IconSearch size={14} />
      <input
        ref={inputRef}
        value={query}
        placeholder={t('Найти в переписке')}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            step(e.shiftKey ? -1 : 1);
          } else if (e.key === 'Escape') {
            e.preventDefault();
            props.onClose();
          }
        }}
      />
      <span className="find-count">{query.trim() ? (info.n ? `${info.i}/${info.n}` : t('Нет совпадений')) : ''}</span>
      <button className="icon-btn small" title={t('Предыдущее (Shift+Enter)')} disabled={!info.n} onClick={() => step(-1)}>
        <IconArrowUp size={14} />
      </button>
      <button className="icon-btn small" title={t('Следующее (Enter)')} disabled={!info.n} onClick={() => step(1)}>
        <IconArrowDown size={14} />
      </button>
      <button className="icon-btn small" title={t('Закрыть (Esc)')} onClick={props.onClose}>
        <IconX size={14} />
      </button>
      {props.hiddenCount > 0 && (
        <button className="find-more" onClick={props.onShowAll}>
          {t('Искать и в ранних ({n})', { n: props.hiddenCount })}
        </button>
      )}
    </div>
  );
}
