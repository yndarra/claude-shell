// «Полоса сессии» (Show session rail в десктопе): узкая шкала у правого края ленты — метки твоих
// сообщений по их месту в переписке и рамка видимой сейчас части. Наведи на метку — текст сообщения,
// клик — перейти к нему. Помогает быстро найти место в длинной сессии.
// Шкала стоит поверх ленты (position: fixed по её прямоугольнику) и пересчитывается при прокрутке,
// изменении размера и новых записях. Ранние записи, ещё не показанные лентой, на ней не видны.
import { useEffect, useState } from 'react';

type Mark = { pos: number; text: string; el: HTMLElement };

export function SessionRail({ scrollEl, contentKey, onJump }: { scrollEl: HTMLElement | null; contentKey: unknown; onJump: () => void }) {
  const [marks, setMarks] = useState<Mark[]>([]);
  const [box, setBox] = useState<{ top: number; left: number; height: number } | null>(null);
  const [vp, setVp] = useState({ top: 0, h: 1 });
  const [hover, setHover] = useState<number | null>(null);

  useEffect(() => {
    const sc = scrollEl;
    if (!sc) return;
    const measure = () => {
      const r = sc.getBoundingClientRect();
      setBox({ top: r.top + 10, left: r.right - 20, height: Math.max(0, r.height - 20) });
      const H = sc.scrollHeight || 1;
      const base = r.top - sc.scrollTop;
      const items = [...sc.querySelectorAll<HTMLElement>('.item-user')];
      setMarks(
        items.map((el) => ({
          pos: Math.min(1, Math.max(0, (el.getBoundingClientRect().top - base) / H)),
          text: (el.querySelector('.user-text')?.textContent ?? '').trim(),
          el,
        })),
      );
      setVp({ top: sc.scrollTop / H, h: Math.min(1, sc.clientHeight / H) });
    };
    const onScroll = () => {
      const H = sc.scrollHeight || 1;
      setVp({ top: sc.scrollTop / H, h: Math.min(1, sc.clientHeight / H) });
    };
    measure();
    sc.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', measure);
    const ro = new ResizeObserver(measure);
    ro.observe(sc);
    if (sc.firstElementChild) ro.observe(sc.firstElementChild);
    return () => {
      sc.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', measure);
      ro.disconnect();
    };
  }, [scrollEl, contentKey]);

  if (!box || box.height < 60) return null;
  return (
    <div className="session-rail" style={{ top: box.top, left: box.left, height: box.height }}>
      <div className="rail-vp" style={{ top: `${vp.top * 100}%`, height: `${vp.h * 100}%` }} />
      {marks.map((m, i) => (
        <button
          key={i}
          className="rail-mark"
          style={{ top: `${m.pos * 100}%` }}
          onMouseEnter={() => setHover(i)}
          onMouseLeave={() => setHover(null)}
          onClick={() => {
            onJump();
            m.el.scrollIntoView({ block: 'start', behavior: 'smooth' });
          }}
        />
      ))}
      {hover !== null && marks[hover] && (
        <div className="rail-tip" style={{ top: `${marks[hover].pos * 100}%` }}>
          {marks[hover].text.slice(0, 160) || '…'}
        </div>
      )}
    </div>
  );
}
