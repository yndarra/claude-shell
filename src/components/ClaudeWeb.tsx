// Режим «Чат»: claude.ai на месте ленты — чаты, артефакты, проекты.
// Сама страница — нативный вид Electron (главный процесс, claudeweb.mjs), который кладётся ровно
// поверх пустого блока .claude-web-view: его координаты отправляем при каждом изменении.
// Сверху — тонкая строка: назад/вперёд/обновить, заголовок страницы и быстрые переходы.
import { useEffect, useLayoutEffect, useRef } from 'react';
import type { ClaudeWebState } from '../types';
import { t } from '../lib/i18n';
import { IconArrowLeft, IconArrowRight, IconRefresh, IconSidebar } from './Icons';

/** Быстрые переходы по claude.ai (как пункты боковой панели десктопа) */
export const CHAT_LINKS: { path: string; label: string }[] = [
  { path: '/new', label: 'Новый чат' },
  { path: '/recents', label: 'Чаты' },
  { path: '/projects', label: 'Проекты' },
  { path: '/artifacts', label: 'Артефакты' },
];

export function ClaudeWeb(props: { state: ClaudeWebState | null; accountName: string; sidebarOpen: boolean; onShowSidebar: () => void; onNav: (path: string) => void }) {
  const holder = useRef<HTMLDivElement>(null);
  const last = useRef('');

  // Где рисовать страницу — главному процессу
  const report = () => {
    const el = holder.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const key = [r.left, r.top, r.width, r.height].map(Math.round).join(',');
    if (key === last.current) return;
    last.current = key;
    window.api.webBounds({ x: r.left, y: r.top, width: r.width, height: r.height });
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
    const timer = window.setInterval(report, 500);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', report);
      window.clearInterval(timer);
      last.current = '';
    };
  }, []);

  const s = props.state;
  const path = (() => {
    try {
      return s?.url ? new URL(s.url).pathname : '';
    } catch {
      return '';
    }
  })();

  return (
    <main className="main claude-web">
      <header className="main-head drag">
        {!props.sidebarOpen && (
          <button className="icon-btn no-drag" title={t('Показать панель (Ctrl+B)')} onClick={props.onShowSidebar}>
            <IconSidebar size={17} />
          </button>
        )}
        <button className="icon-btn no-drag" title={t('Назад')} disabled={!s?.canBack} onClick={() => window.api.webCmd('back')}>
          <IconArrowLeft size={15} />
        </button>
        <button className="icon-btn no-drag" title={t('Вперёд')} disabled={!s?.canForward} onClick={() => window.api.webCmd('forward')}>
          <IconArrowRight size={15} />
        </button>
        <button className={`icon-btn no-drag ${s?.loading ? 'spin' : ''}`} title={t('Обновить')} onClick={() => window.api.webCmd('reload')}>
          <IconRefresh size={15} />
        </button>
        <span className="head-title plain claude-web-title" title={s?.url}>
          {s?.title?.replace(/\s*[-–|]\s*Claude\s*$/, '') || 'claude.ai'}
        </span>
        <span className="spacer" />
        <span className="claude-web-links no-drag">
          {CHAT_LINKS.map((l) => (
            <button key={l.path} className={`link-btn ${path.startsWith(l.path) ? 'on' : ''}`} onClick={() => props.onNav(l.path)}>
              {t(l.label)}
            </button>
          ))}
        </span>
        <span className="claude-web-account" title={t('Аккаунт claude.ai — выбирается в боковой панели')}>
          {props.accountName}
        </span>
      </header>
      {/* Место под страницу claude.ai (нативный вид рисуется поверх) */}
      <div className="claude-web-view" ref={holder}>
        <div className="claude-web-hint">{t('Загружаю claude.ai… Первый раз войди в аккаунт — вход запомнится для этого аккаунта приложения.')}</div>
      </div>
    </main>
  );
}
