// Лимиты аккаунта как в десктопе: два кружка рядом (5 часов и неделя), цвет плавно
// меняется от зелёного через жёлтый к красному. При наведении и по клику — карточка
// с подробностями: проценты, когда сброс, на что ушла неделя, срок входа.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { AccountInfo, LimitWindow, Limits } from '../types';
import { agoText, limitColor, resetText, untilText } from '../lib/format';
import { t } from '../lib/i18n';
import { IconRefresh } from './Icons';

/** Один кружок заполненности. */
export function Ring({ w, size = 18 }: { w?: LimitWindow; size?: number }) {
  const r = (size - 4) / 2;
  const len = 2 * Math.PI * r;
  const used = Math.min(100, Math.max(0, w?.utilization ?? 0));
  return (
    <svg className={`ring ${w ? '' : 'empty'}`} width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
      <circle className="ring-track" cx={size / 2} cy={size / 2} r={r} />
      {/* Лимит кончился полностью (ровно 100 %) — кольцо, как обычно, целиком красное, а внутри,
          с зазором, ещё красная точка: видно издалека, что этот лимит исчерпан */}
      {w && used >= 100 && <circle cx={size / 2} cy={size / 2} r={Math.max(1.5, r - 4)} style={{ fill: limitColor(100) }} />}
      {w && used > 0 && (
        <circle
          className="ring-fill"
          cx={size / 2}
          cy={size / 2}
          r={r}
          style={{ stroke: limitColor(used) }}
          strokeDasharray={`${(used / 100) * len} ${len}`}
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
        />
      )}
    </svg>
  );
}

/** Полоска с процентом и временем сброса (в карточке подробностей и в окне аккаунтов). */
export function LimitBar({ label, w }: { label: string; w?: LimitWindow }) {
  const used = Math.min(100, Math.max(0, w?.utilization ?? 0));
  return (
    <div className="limit-row">
      <span className="limit-label">{label}</span>
      <div className="limit-bar">
        <div className="limit-fill" style={{ width: `${used}%`, background: limitColor(used) }} />
      </div>
      <span className="limit-value">{w ? `${w.utilization}%` : '—'}</span>
      <span className="limit-reset">{w?.resetsAt ? t('Сброс через {left} ({at})', { left: untilText(w.resetsAt), at: resetText(w.resetsAt) }) : w ? t('Окно не начато') : ''}</span>
    </div>
  );
}

/** Подробности лимитов одного аккаунта. */
export function LimitsDetails({
  name,
  limits,
  info,
  onRefresh,
  onLogin,
  refreshing,
}: {
  name?: string;
  limits?: Limits;
  info?: AccountInfo;
  onRefresh?: () => Promise<unknown> | void;
  onLogin?: () => void;
  /** Идёт обновление (открыли карточку — лимиты запрашиваются заново) */
  refreshing?: boolean;
}) {
  const [busyBtn, setBusy] = useState(false);
  const busy = busyBtn || !!refreshing;
  const plan = limits?.plan || info?.plan;
  const exp = info?.loginExpiresAt ?? null;
  const expSoon = !!exp && exp - Date.now() < 3 * 86400_000;
  return (
    <div className="limits-details">
      {name && (
        <div className="ld-head">
          <span className="ld-name">{name}</span>
          {plan && <span className="ld-plan">{String(plan).replace(/^claude\s*/i, '')}</span>}
        </div>
      )}
      <LimitBar label={t('5 часов')} w={limits?.fiveHour} />
      <LimitBar label={t('Неделя')} w={limits?.sevenDay} />
      {limits?.opusWeek && <LimitBar label={t('Opus, неделя')} w={limits.opusWeek} />}
      {limits?.sonnetWeek && <LimitBar label={t('Sonnet, неделя')} w={limits.sonnetWeek} />}
      {!!limits?.breakdown?.length && (
        <div className="ld-line muted">{t('Неделя ушла на: {list}', { list: limits.breakdown.map((b) => `${b.name} — ${b.ofLimit}%`).join(', ') })}</div>
      )}
      {limits?.extra && (
        <div className="ld-line muted">
          {limits.extra.enabled
            ? t('Доп. использование: включено{pct}', { pct: limits.extra.utilization !== null ? `, ${Math.round(limits.extra.utilization)}%` : '' })
            : t('Доп. использование: выключено')}
        </div>
      )}
      {exp && (
        <div className={`ld-line ${expSoon ? 'warn-text' : 'muted'}`}>
          {t('Вход действует ещё {left}', { left: untilText(exp) })}
          {expSoon && onLogin && (
            <button className="link-btn" onClick={onLogin}>
              {t('Войти заново')}
            </button>
          )}
        </div>
      )}
      {info && info.loggedIn === false && (
        <div className="ld-line warn-text">
          {t('Не залогинен')}
          {onLogin && (
            <button className="link-btn" onClick={onLogin}>
              {t('Войти')}
            </button>
          )}
        </div>
      )}
      <div className="ld-foot">
        <span className="muted">{busy ? t('Обновляю…') : t('Обновлено {ago}', { ago: agoText(limits?.updatedAt) })}</span>
        {onRefresh && (
          <button
            className="icon-btn small"
            title={t('Обновить сейчас')}
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              await onRefresh();
              setBusy(false);
            }}
          >
            {busy ? <span className="spinner" /> : <IconRefresh size={13} />}
          </button>
        )}
      </div>
    </div>
  );
}

/**
 * Два кружка рядом: 5 часов и неделя. withText — проценты рядом.
 * Подробности — только по клику (повторный клик, клик мимо или Esc убирает карточку).
 * Открытие карточки сразу запрашивает свежие лимиты.
 */
export function LimitRings(props: {
  limits?: Limits;
  info?: AccountInfo;
  name?: string;
  withText?: boolean;
  /** Только показ (в списке аккаунтов): без карточки подробностей, клик проходит к пункту списка */
  passive?: boolean;
  /** Размер кольца: подбирается под шрифт соседнего текста, чтобы кольцо встало ровно по середине цифр */
  ringSize?: number;
  onRefresh?: () => Promise<unknown> | void;
  onLogin?: () => void;
}) {
  const { limits, withText = false, ringSize = 18 } = props;
  const anchor = useRef<HTMLSpanElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);

  // Карточка — над кружками, но не за краем окна
  useLayoutEffect(() => {
    if (!open || !anchor.current || !pop.current) return;
    const a = anchor.current.getBoundingClientRect();
    const p = pop.current.getBoundingClientRect();
    let left = a.left + a.width / 2 - p.width / 2;
    left = Math.max(8, Math.min(left, window.innerWidth - p.width - 8));
    let top = a.top - p.height - 8;
    if (top < 8) top = a.bottom + 8;
    setPos({ left, top });
  }, [open, limits, props.info, refreshing]);

  // Клик мимо карточки или Esc — закрыть
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (anchor.current?.contains(e.target as Node) || pop.current?.contains(e.target as Node)) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const text = (w?: LimitWindow) => (
    <span className="ring-text" style={w ? { color: limitColor(w.utilization) } : undefined}>
      {w ? w.utilization + '%' : '—'}
    </span>
  );

  return (
    <span
      ref={anchor}
      className={`limit-rings ${withText ? 'with-text' : ''} ${open ? 'pinned' : ''} ${props.passive ? 'passive' : ''}`}
      title={open || props.passive ? undefined : t('Лимиты — нажми для подробностей')}
      onClick={async (e) => {
        if (props.passive) return; // клик дойдёт до пункта списка — выберется аккаунт
        e.stopPropagation();
        if (open) return setOpen(false);
        setOpen(true);
        if (props.onRefresh) {
          setRefreshing(true);
          await Promise.resolve(props.onRefresh()).catch(() => {});
          setRefreshing(false);
        }
      }}
    >
      <span className="ring-pair">
        <Ring w={limits?.fiveHour} size={ringSize} />
        {withText && text(limits?.fiveHour)}
      </span>
      <span className="ring-pair">
        <Ring w={limits?.sevenDay} size={ringSize} />
        {withText && text(limits?.sevenDay)}
      </span>
      {open &&
        createPortal(
          <div
            ref={pop}
            className="limits-pop"
            style={pos ? { left: pos.left, top: pos.top } : { left: -9999, top: -9999 }}
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
          >
            <LimitsDetails name={props.name} limits={limits} info={props.info} onRefresh={props.onRefresh} onLogin={props.onLogin} refreshing={refreshing} />
          </div>,
          document.body,
        )}
    </span>
  );
}
