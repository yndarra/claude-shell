// Панель файлов справа (как в десктопе): «Изменения» — какие файлы Claude правил
// в этой сессии, с диффами; «Папка» — дерево папки сессии с предпросмотром файлов.
import { useEffect, useMemo, useState } from 'react';
import { diffLines } from 'diff';
import type { DirEntry, FilePreview, RawMsg } from '../types';
import { t, tn } from '../lib/i18n';
import { DiffView } from './Transcript';
import { IconChevronRight, IconExternal, IconFile, IconFolder, IconRefresh, IconX } from './Icons';

type Op = { kind: 'edit' | 'write'; old: string; new: string; at: number };
type Change = { file: string; ops: Op[]; add: number; del: number };

/** Собрать правки файлов из переписки: Edit / MultiEdit / Write / NotebookEdit (неудачные пропускаем). */
function collectChanges(messages: RawMsg[]): Change[] {
  const failed = new Set<string>();
  for (const m of messages) {
    if (m.type !== 'user' || !Array.isArray(m.message?.content)) continue;
    for (const b of m.message.content) if (b?.type === 'tool_result' && b.is_error) failed.add(b.tool_use_id);
  }
  const map = new Map<string, Change>();
  let n = 0;
  for (const m of messages) {
    if (m.type !== 'assistant' || !Array.isArray(m.message?.content)) continue;
    for (const b of m.message.content) {
      if (b?.type !== 'tool_use' || failed.has(b.id)) continue;
      const inp = b.input ?? {};
      const file: string | undefined = inp.file_path || inp.notebook_path;
      if (!file) continue;
      const ops: Op[] = [];
      if (b.name === 'Edit') ops.push({ kind: 'edit', old: inp.old_string ?? '', new: inp.new_string ?? '', at: n++ });
      else if (b.name === 'MultiEdit') for (const e of inp.edits ?? []) ops.push({ kind: 'edit', old: e.old_string ?? '', new: e.new_string ?? '', at: n++ });
      else if (b.name === 'Write') ops.push({ kind: 'write', old: '', new: inp.content ?? '', at: n++ });
      else if (b.name === 'NotebookEdit') ops.push({ kind: 'edit', old: '', new: inp.new_source ?? '', at: n++ });
      else continue;
      const c = map.get(file) ?? { file, ops: [], add: 0, del: 0 };
      for (const op of ops) {
        for (const p of diffLines(op.old, op.new)) {
          const lines = p.value.replace(/\n$/, '').split('\n').length;
          if (p.added) c.add += lines;
          else if (p.removed) c.del += lines;
        }
      }
      c.ops.push(...ops);
      map.set(file, c);
    }
  }
  // Свежие изменения сверху
  return [...map.values()].sort((a, b) => b.ops[b.ops.length - 1].at - a.ops[a.ops.length - 1].at);
}

function rel(file: string, cwd: string) {
  return cwd && file.toLowerCase().startsWith(cwd.toLowerCase()) ? file.slice(cwd.length).replace(/^[\\/]/, '') : file;
}

function sizeText(n: number) {
  if (n < 1024) return t('{n} Б', { n });
  if (n < 1024 * 1024) return t('{n} КБ', { n: (n / 1024).toFixed(1) });
  return t('{n} МБ', { n: (n / 1024 / 1024).toFixed(1) });
}

export function FilesPanel({ cwd, messages, onClose }: { cwd: string; messages: RawMsg[]; onClose: () => void }) {
  const [tab, setTab] = useState<'changes' | 'tree'>('changes');
  const [width, setWidth] = useState(() => {
    try {
      return Number(localStorage.getItem('files-width')) || 520;
    } catch {
      return 520;
    }
  });
  const changes = useMemo(() => collectChanges(messages), [messages]);
  const [openFile, setOpenFile] = useState<string | null>(null);
  // Дерево папки: раскрытые папки и их содержимое
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [dirs, setDirs] = useState<Record<string, DirEntry[] | string>>({});
  const [preview, setPreview] = useState<{ path: string; data: FilePreview | { error: string } } | null>(null);

  const loadDir = async (dir: string) => {
    const r = await window.api.listDir(dir);
    setDirs((d) => ({ ...d, [dir]: Array.isArray(r) ? r : r.error }));
  };
  useEffect(() => {
    if (tab === 'tree' && cwd && !dirs[cwd]) loadDir(cwd);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, cwd]);
  useEffect(() => {
    setDirs({});
    setExpanded(new Set());
    setPreview(null);
  }, [cwd]);

  const showFile = async (path: string) => setPreview({ path, data: await window.api.readFile(path) });

  // Ширина панели — перетаскиванием левого края
  const startResize = (e: React.MouseEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startW = width;
    const move = (ev: MouseEvent) => setWidth(Math.max(320, Math.min(window.innerWidth - 480, startW + (startX - ev.clientX))));
    const up = () => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
      setWidth((w) => {
        try {
          localStorage.setItem('files-width', String(w));
        } catch {}
        return w;
      });
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  };

  const renderDir = (dir: string, depth: number): React.ReactNode => {
    const list = dirs[dir];
    if (list === undefined) return <div className="tree-note" style={{ paddingLeft: 12 + depth * 14 }}>{t('Загружаю…')}</div>;
    if (typeof list === 'string') return <div className="tree-note error" style={{ paddingLeft: 12 + depth * 14 }}>{list}</div>;
    if (!list.length) return <div className="tree-note" style={{ paddingLeft: 12 + depth * 14 }}>{t('Пусто')}</div>;
    return list.map((e) => (
      <div key={e.path}>
        <button
          className={`tree-row ${e.heavy ? 'heavy' : ''} ${preview?.path === e.path ? 'active' : ''}`}
          style={{ paddingLeft: 8 + depth * 14 }}
          title={e.path}
          onClick={() => {
            if (!e.dir) return showFile(e.path);
            const next = new Set(expanded);
            if (next.has(e.path)) next.delete(e.path);
            else {
              next.add(e.path);
              if (!dirs[e.path]) loadDir(e.path);
            }
            setExpanded(next);
          }}
          onDoubleClick={() => !e.dir && window.api.openPath('', e.path)}
        >
          {e.dir ? <IconChevronRight size={11} className={`tree-caret ${expanded.has(e.path) ? 'open' : ''}`} /> : <span className="tree-caret-space" />}
          {e.dir ? <IconFolder size={13} /> : <IconFile size={13} />}
          <span className="tree-name">{e.name}</span>
          {!e.dir && <span className="tree-size">{sizeText(e.size)}</span>}
        </button>
        {e.dir && expanded.has(e.path) && renderDir(e.path, depth + 1)}
      </div>
    ));
  };

  return (
    <section className="side-panel files-panel" style={{ width }}>
      <div className="browser-resize" onMouseDown={startResize} />
      <div className="browser-bar">
        <div className="seg">
          <button className={tab === 'changes' ? 'on' : ''} onClick={() => setTab('changes')}>
            {t('Изменения')}
            {changes.length ? ` · ${changes.length}` : ''}
          </button>
          <button className={tab === 'tree' ? 'on' : ''} onClick={() => setTab('tree')}>
            {t('Папка')}
          </button>
        </div>
        <span className="spacer" />
        {tab === 'tree' && (
          <button className="icon-btn small" title={t('Обновить')} onClick={() => (setDirs({}), loadDir(cwd), [...expanded].forEach(loadDir))}>
            <IconRefresh size={14} />
          </button>
        )}
        <button className="icon-btn small" title={t('Закрыть панель')} onClick={onClose}>
          <IconX size={15} />
        </button>
      </div>

      {tab === 'changes' ? (
        <div className="panel-body">
          {!changes.length && <div className="browser-empty static">{t('В этой сессии Claude пока не менял файлы')}</div>}
          {changes.map((c) => (
            <div key={c.file} className={`change ${openFile === c.file ? 'open' : ''}`}>
              <button className="change-row" title={c.file} onClick={() => setOpenFile(openFile === c.file ? null : c.file)}>
                <IconChevronRight size={12} className="tree-caret" />
                <span className="change-name">{rel(c.file, cwd)}</span>
                <span className="tool-stats">
                  {c.add > 0 && <span className="add">+{c.add}</span>}
                  {c.del > 0 && <span className="del">−{c.del}</span>}
                </span>
              </button>
              {openFile === c.file && (
                <div className="change-body">
                  <div className="change-actions">
                    <button className="link-btn" onClick={() => window.api.openPath('', c.file)}>
                      {t('Открыть файл')}
                    </button>
                    <button className="link-btn" onClick={() => window.api.openPath('', c.file.replace(/[\\/][^\\/]+$/, ''))}>
                      {t('Показать папку')}
                    </button>
                    <span className="muted">{tn(c.ops.length, ['правка', 'правки', 'правок'], ['edit', 'edits'])}</span>
                  </div>
                  {c.ops.map((op, i) => (
                    <DiffView key={i} oldStr={op.old} newStr={op.new} max={op.kind === 'write' ? 200 : 400} />
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      ) : (
        <div className="panel-body split">
          <div className="tree">{cwd ? renderDir(cwd, 0) : <div className="tree-note">{t('У сессии нет папки')}</div>}</div>
          {preview && (
            <div className="file-preview">
              <div className="file-preview-head">
                <span className="change-name" title={preview.path}>
                  {rel(preview.path, cwd)}
                </span>
                <button className="icon-btn small" title={t('Открыть в программе по умолчанию')} onClick={() => window.api.openPath('', preview.path)}>
                  <IconExternal size={13} />
                </button>
                <button className="icon-btn small" title={t('Закрыть')} onClick={() => setPreview(null)}>
                  <IconX size={13} />
                </button>
              </div>
              {'error' in preview.data ? (
                <div className="tree-note error">{preview.data.error}</div>
              ) : preview.data.kind === 'text' ? (
                <pre className="file-text">
                  {preview.data.text}
                  {preview.data.truncated && '\n' + t('…[дальше не показано]')}
                </pre>
              ) : preview.data.kind === 'image' ? (
                <img className="file-image" src={preview.data.url} alt="" />
              ) : (
                <div className="tree-note">
                  {preview.data.kind === 'big' ? t('Файл слишком большой для предпросмотра') : t('Двоичный файл')} ({sizeText(preview.data.size)})
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
