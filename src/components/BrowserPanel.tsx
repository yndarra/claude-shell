// Панель встроенного браузера справа: адресная строка, назад/вперёд/обновить,
// список артефактов. Сама страница — нативный вид Electron, который главный процесс
// кладёт ровно поверх пустого блока .browser-view (его координаты отправляем при каждом изменении).
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Artifact, BrowserState } from '../types';
import { t } from '../lib/i18n';
import { Dropdown } from './Menu';
import { IconArrowLeft, IconArrowRight, IconExternal, IconLayout, IconRefresh, IconX } from './Icons';

export function BrowserPanel({ state, layoutKey, onClose }: { state: BrowserState; layoutKey: string; onClose: () => void }) {
  const holder = useRef<HTMLDivElement>(null);
  const last = useRef('');
  const [url, setUrl] = useState(state.url);
  const [editing, setEditing] = useState(false);
  const [width, setWidth] = useState(() => {
    try {
      return Number(localStorage.getItem('browser-width')) || 560;
    } catch {
      return 560;
    }
  });
  const [arts, setArts] = useState<Artifact[]>([]);

  useEffect(() => {
    if (!editing) setUrl(state.url.startsWith('file:') ? state.title : state.url);
  }, [state.url, state.title, editing]);

  // Сообщаем главному процессу, где рисовать страницу
  const report = () => {
    const el = holder.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const key = [r.left, r.top, r.width, r.height].map(Math.round).join(',');
    if (key === last.current) return;
    last.current = key;
    window.api.browserBounds({ x: r.left, y: r.top, width: r.width, height: r.height });
  };
  useLayoutEffect(() => {
    report();
  });
  useEffect(() => {
    const el = holder.current;
    if (!el) return;
    const ro = new ResizeObserver(report);
    ro.observe(el);
    window.addEventListener('resize', report);
    // Положение может сдвинуться без смены размера (свернули боковую панель) — догоняем
    const t = window.setInterval(report, 500);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', report);
      window.clearInterval(t);
    };
  }, []);
  useEffect(report, [layoutKey, width]);

  // Ширина панели — перетаскиванием левого края
  const startResize = (e: React.MouseEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startW = width;
    window.api.browserOcclude(true); // пока тянем, нативный вид не перехватывает мышь
    const move = (ev: MouseEvent) => setWidth(Math.max(320, Math.min(window.innerWidth - 480, startW + (startX - ev.clientX))));
    const up = () => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
      window.api.browserOcclude(false);
      setWidth((w) => {
        try {
          localStorage.setItem('browser-width', String(w));
        } catch {}
        return w;
      });
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  };

  return (
    <section className="browser-panel" style={{ width }}>
      <div className="browser-resize" onMouseDown={startResize} />
      <div className="browser-bar">
        <button className="icon-btn small" title={t('Назад')} disabled={!state.canBack} onClick={() => window.api.browserCmd('back')}>
          <IconArrowLeft size={15} />
        </button>
        <button className="icon-btn small" title={t('Вперёд')} disabled={!state.canForward} onClick={() => window.api.browserCmd('forward')}>
          <IconArrowRight size={15} />
        </button>
        <button className="icon-btn small" title={t('Обновить')} onClick={() => window.api.browserCmd('reload')}>
          {state.loading ? <span className="spinner" /> : <IconRefresh size={14} />}
        </button>
        <input
          className="browser-url"
          value={url}
          placeholder={t('Адрес или поиск')}
          onFocus={(e) => {
            setEditing(true);
            setUrl(state.url);
            e.target.select();
          }}
          onBlur={() => setEditing(false)}
          onChange={(e) => setUrl(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && url.trim()) {
              window.api.browserNav(url.trim());
              (e.target as HTMLInputElement).blur();
            }
          }}
        />
        <Dropdown
          className="browser-arts"
          placement="down"
          value=""
          title={t('Артефакты')}
          icon={<IconLayout size={14} />}
          label=""
          onOpen={() => window.api.artifacts().then((a) => setArts(Array.isArray(a) ? a : []))}
          onToggle={(o) => window.api.browserOcclude(o)}
          options={arts.length ? arts.map((a) => ({ value: a.url, label: a.title, hint: `v${a.version} · ${a.id}` })) : [{ value: '', label: t('Артефактов пока нет') }]}
          onChange={(v) => v && window.api.browserNav(v)}
        />
        <button className="icon-btn small" title={t('Открыть в обычном браузере')} onClick={() => window.api.browserCmd('external')}>
          <IconExternal size={14} />
        </button>
        <button className="icon-btn small" title={t('Закрыть панель')} onClick={onClose}>
          <IconX size={15} />
        </button>
      </div>
      <div className="browser-view" ref={holder}>
        {!state.url && <div className="browser-empty">{t('Введи адрес сверху — или попроси Claude открыть страницу')}</div>}
      </div>
    </section>
  );
}
