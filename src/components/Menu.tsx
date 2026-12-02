// Выпадающее меню (как чипы выбора модели/режима в десктопе) и контекстное меню.
import { Fragment, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { IconCheck, IconChevronDown } from './Icons';

export type MenuOption = { value: string; label: string; hint?: string; danger?: boolean; right?: ReactNode };

/** Закрытие по клику вне и по Esc. */
function useDismiss(open: boolean, close: () => void, ref: React.RefObject<HTMLElement | null>) {
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        close();
      }
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [open, close, ref]);
}

/** Чип с выпадающим списком: показывает текущее значение, по клику — варианты. */
export function Dropdown({
  value,
  options,
  onChange,
  icon,
  label,
  title,
  disabled,
  placement = 'up',
  header,
  footer,
  className = '',
  onOpen,
  onToggle,
}: {
  value: string;
  options: MenuOption[];
  onChange: (v: string) => void;
  icon?: ReactNode;
  label: ReactNode;
  title?: string;
  disabled?: boolean;
  placement?: 'up' | 'down';
  header?: ReactNode;
  footer?: ReactNode;
  className?: string;
  onOpen?: () => void;
  /** Меню открылось/закрылось (например, чтобы спрятать нативный браузер под ним) */
  onToggle?: (open: boolean) => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useDismiss(open, () => setOpen(false), ref);
  useEffect(() => {
    if (onToggle) onToggle(open);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  return (
    <div className={`dropdown ${className}`} ref={ref}>
      <button
        className={`chip ${open ? 'active' : ''}`}
        title={title}
        disabled={disabled}
        onClick={() => {
          if (!open) onOpen?.();
          setOpen(!open);
        }}
      >
        {icon}
        <span className="chip-label">{label}</span>
        <IconChevronDown size={13} className="chip-caret" />
      </button>
      {open && (
        <div className={`menu ${placement}`}>
          {header}
          {options.map((o) => (
            <button
              key={o.value}
              className={`menu-item ${o.danger ? 'danger' : ''}`}
              onClick={() => {
                setOpen(false);
                onChange(o.value);
              }}
            >
              <span className="menu-text">
                <span className="menu-label">{o.label}</span>
                {o.hint && <span className="menu-hint">{o.hint}</span>}
              </span>
              {o.right}
              <span className="menu-check">{o.value === value && <IconCheck size={14} />}</span>
            </button>
          ))}
          {footer}
        </div>
      )}
    </div>
  );
}

export type ContextAction = {
  label: string;
  onClick: () => void;
  danger?: boolean;
  hidden?: boolean;
  /** Пункт виден, но сейчас недоступен (например, «Вставить» при пустом буфере) */
  disabled?: boolean;
  /** Черта перед пунктом */
  sep?: boolean;
  /** Сочетание клавиш справа (Ctrl+V) */
  keys?: string;
};

/** Контекстное меню по правому клику (координаты — от курсора, с поправкой на край окна). */
export function ContextMenu({ x, y, actions, onClose }: { x: number; y: number; actions: ContextAction[]; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ x, y });
  useDismiss(true, onClose, ref);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    setPos({ x: Math.min(x, window.innerWidth - r.width - 8), y: Math.min(y, window.innerHeight - r.height - 8) });
  }, [x, y]);
  return (
    <div className="menu context" ref={ref} style={{ left: pos.x, top: pos.y }}>
      {actions
        .filter((a) => !a.hidden)
        .map((a) => (
          <Fragment key={a.label}>
            {a.sep && <div className="menu-sep" />}
            <button
              className={`menu-item ${a.danger ? 'danger' : ''}`}
              disabled={a.disabled}
              // Фокус остаётся там, где был (в поле ввода): «Вставить» вставит туда, а не в кнопку меню
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                onClose();
                a.onClick();
              }}
            >
              <span className="menu-label">{a.label}</span>
              {a.keys && <span className="menu-keys">{a.keys}</span>}
            </button>
          </Fragment>
        ))}
    </div>
  );
}
