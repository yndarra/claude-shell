// Панель терминала справа (как в десктопе): PowerShell в папке сессии.
// Экран рисует xterm.js, сам терминал живёт в главном процессе (псевдотерминал),
// поэтому при переключении сессий и закрытии панели он не теряется.
import { useEffect, useRef, useState } from 'react';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';
import type { ShellEvent } from '../types';
import { baseName } from '../lib/format';
import { t } from '../lib/i18n';
import { IconRefresh, IconX } from './Icons';

/** Цвет из CSS-переменной темы (xterm нужны настоящие значения, а не var(--…)). */
const cssVar = (name: string, fallback: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;

export function TerminalPanel({ id, cwd, onClose }: { id: string; cwd: string; onClose: () => void }) {
  const holder = useRef<HTMLDivElement>(null);
  const [gen, setGen] = useState(0); // смена — перезапуск терминала
  const [width, setWidth] = useState(() => {
    try {
      return Number(localStorage.getItem('terminal-width')) || 560;
    } catch {
      return 560;
    }
  });

  useEffect(() => {
    const el = holder.current;
    if (!el) return;
    const term = new Terminal({
      fontFamily: "'Cascadia Mono', 'Cascadia Code', Consolas, monospace",
      fontSize: 13,
      cursorBlink: true,
      scrollback: 5000,
      allowProposedApi: false,
      theme: {
        background: cssVar('--bg', '#191919'),
        foreground: cssVar('--text', '#efefef'),
        cursor: cssVar('--text', '#efefef'),
        selectionBackground: 'rgba(120, 160, 255, 0.35)',
      },
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(el);
    try {
      fit.fit();
    } catch {}
    let exited = false;
    let disposed = false;

    const start = async () => {
      exited = false;
      const r: any = await window.api.ptyOpen(id, cwd, term.cols, term.rows);
      if (!disposed && r?.buffer) term.write(r.buffer);
    };
    start();

    const off = window.api.onEvent((ev: ShellEvent) => {
      if (ev.kind === 'pty-data' && ev.id === id) term.write(ev.data);
      if (ev.kind === 'pty-exit' && ev.id === id) {
        exited = true;
        term.write('\r\n\x1b[90m[' + t('Процесс завершён — нажми Enter, чтобы открыть заново') + ']\x1b[0m\r\n');
      }
    });
    const sub = term.onData((d) => {
      if (exited) {
        if (d === '\r') {
          term.clear();
          start();
        }
        return;
      }
      window.api.ptyWrite(id, d);
    });
    const ro = new ResizeObserver(() => {
      try {
        fit.fit();
        window.api.ptyResize(id, term.cols, term.rows);
      } catch {}
    });
    ro.observe(el);
    term.focus();
    return () => {
      disposed = true;
      off();
      sub.dispose();
      ro.disconnect();
      term.dispose();
    };
  }, [id, cwd, gen]);

  // Ширина панели — перетаскиванием левого края
  const startResize = (e: React.MouseEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startW = width;
    document.body.classList.add('resizing');
    const move = (ev: MouseEvent) => setWidth(Math.max(320, Math.min(window.innerWidth - 480, startW + (startX - ev.clientX))));
    const up = () => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
      document.body.classList.remove('resizing');
      setWidth((w) => {
        try {
          localStorage.setItem('terminal-width', String(w));
        } catch {}
        return w;
      });
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  };

  return (
    <section className="side-panel terminal-panel" style={{ width }}>
      <div className="browser-resize" onMouseDown={startResize} />
      <div className="browser-bar">
        <span className="panel-title" title={cwd}>
          {t('Терминал')} · {baseName(cwd) || '~'}
        </span>
        <span className="spacer" />
        <button
          className="icon-btn small"
          title={t('Перезапустить терминал')}
          onClick={async () => {
            await window.api.ptyKill(id);
            setGen((g) => g + 1);
          }}
        >
          <IconRefresh size={14} />
        </button>
        <button className="icon-btn small" title={t('Закрыть панель (терминал продолжит работать)')} onClick={onClose}>
          <IconX size={15} />
        </button>
      </div>
      <div className="terminal-view" ref={holder} />
    </section>
  );
}
