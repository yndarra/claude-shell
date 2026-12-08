// Цвет аккаунта: кружок у имени (в боковой панели, под полем ввода, в окне аккаунтов) и выбор цвета —
// готовые цвета, готовые градиенты и свой градиент из двух цветов.
import { useRef, useState } from 'react';
import { t } from '../lib/i18n';
import { IconUsers } from './Icons';

const SOLID = ['#e5484d', '#f76b15', '#ffc53d', '#46a758', '#12a594', '#0090ff', '#8e4ec6', '#d6409f'];
const GRADIENTS = [
  'linear-gradient(135deg, #f76b15, #e5484d)',
  'linear-gradient(135deg, #0090ff, #8e4ec6)',
  'linear-gradient(135deg, #46a758, #12a594)',
  'linear-gradient(135deg, #ffc53d, #f76b15)',
  'linear-gradient(135deg, #d6409f, #8e4ec6)',
  'linear-gradient(135deg, #12a594, #0090ff)',
];

/** Кружок цвета аккаунта (нет цвета — значок человечка, как раньше). */
export function AccountDot({ color, size = 10 }: { color?: string; size?: number }) {
  if (!color) return <IconUsers size={13} />;
  return <span className="acc-dot" style={{ width: size, height: size, background: color }} />;
}

/** Выбор цвета аккаунта (кружок в окне аккаунтов; по клику — палитра). */
export function AccountColorPicker({ color, onChange }: { color?: string; onChange: (c: string) => void }) {
  const [open, setOpen] = useState(false);
  const [a, setA] = useState('#0090ff');
  const [b, setB] = useState('#8e4ec6');
  const ref = useRef<HTMLSpanElement>(null);
  const pick = (c: string) => {
    onChange(c);
    setOpen(false);
  };
  return (
    <span className="acc-color" ref={ref}>
      <button className="acc-color-btn" title={t('Цвет аккаунта')} onClick={() => setOpen(!open)}>
        <span className="acc-dot" style={{ width: 16, height: 16, background: color || 'transparent', borderStyle: color ? 'none' : 'dashed' }} />
      </button>
      {open && (
        <div className="menu acc-color-pop" onMouseLeave={() => setOpen(false)}>
          <div className="acc-swatches">
            {SOLID.map((c) => (
              <button key={c} className={`acc-swatch ${c === color ? 'on' : ''}`} style={{ background: c }} title={c} onClick={() => pick(c)} />
            ))}
          </div>
          <div className="acc-swatches">
            {GRADIENTS.map((c) => (
              <button key={c} className={`acc-swatch ${c === color ? 'on' : ''}`} style={{ background: c }} onClick={() => pick(c)} />
            ))}
          </div>
          {/* Свой градиент: два цвета */}
          <div className="acc-custom">
            <input type="color" value={a} onChange={(e) => setA(e.target.value)} title={t('Первый цвет')} />
            <input type="color" value={b} onChange={(e) => setB(e.target.value)} title={t('Второй цвет')} />
            <button className="acc-swatch" style={{ background: `linear-gradient(135deg, ${a}, ${b})` }} title={t('Свой градиент')} onClick={() => pick(`linear-gradient(135deg, ${a}, ${b})`)} />
            <button className="acc-swatch" style={{ background: a }} title={t('Только первый цвет')} onClick={() => pick(a)} />
            <button className="btn small ghost" onClick={() => pick('')}>
              {t('Без цвета')}
            </button>
          </div>
        </div>
      )}
    </span>
  );
}
