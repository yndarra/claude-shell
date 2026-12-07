// Лента сессии: реплики, ответы, сворачиваемые вызовы инструментов с диффами,
// размышления, служебные пометки. Плюс «печатающийся» текст во время ответа.
import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { RawMsg } from '../types';
import { buildItems } from '../lib/items';
import { diffLines } from 'diff';
import type { Item, ToolResult } from '../lib/items';
import { resultImages, resultText } from '../lib/items';
import { timeAgo, toolSubject, toolTitle } from '../lib/format';
import { locale, t, tn } from '../lib/i18n';
import { Markdown, CopyButton } from './Markdown';
import { IconArrowLeft, IconArrowRight, IconBookmark, IconBranch, IconBrain, IconCheck, IconChevronRight, IconCopy, IconPencil, IconRefresh, IconSpeaker, IconStop, IconX, ToolIcon } from './Icons';

// ───────────── Картинки из инструментов: превью и просмотрщик ─────────────

/** Просмотр картинок: стрелки/клавиши ← → листают, колесо или клик — приближение, Esc — закрыть. */
function Lightbox({ images, start, onClose }: { images: string[]; start: number; onClose: () => void }) {
  const [i, setI] = useState(start);
  // Масштаб s и сдвиг (x, y) картинки. Приближение идёт в точку под курсором: она остаётся
  // на месте, а всё вокруг растёт (transform-origin в левом верхнем углу + пересчёт сдвига).
  const [view, setView] = useState({ s: 1, x: 0, y: 0 });
  const [panning, setPanning] = useState(false);
  const imgRef = useRef<HTMLImageElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  /** Нажатие на картинку: двинул — перетаскиваем приближенную, не двинул — это клик */
  const press = useRef<{ x: number; y: number; vx: number; vy: number; moved: boolean } | null>(null);
  const go = (d: number) => {
    setI((x) => (x + d + images.length) % images.length);
    setView({ s: 1, x: 0, y: 0 });
  };

  /** Изменить масштаб в `factor` раз (или до `abs`) так, чтобы точка экрана (cx, cy) осталась на месте. */
  const zoomAt = (cx: number, cy: number, factor: number, abs?: number) => {
    const img = imgRef.current;
    const stage = stageRef.current;
    if (!img || !stage) return;
    // Где картинка стоит без масштаба и сдвига (offsetLeft/Top не зависят от transform)
    const sr = stage.getBoundingClientRect();
    const L = sr.left + img.offsetLeft;
    const T = sr.top + img.offsetTop;
    setView((v) => {
      const s = Math.min(8, Math.max(1, abs ?? v.s * factor));
      if (s === 1) return { s: 1, x: 0, y: 0 };
      // Точка картинки под курсором: (cx − L − x) / s; после нового масштаба она должна остаться в cx
      const k = s / v.s;
      return { s, x: cx - L - k * (cx - L - v.x), y: cy - T - k * (cy - T - v.y) };
    });
  };

  // Перетаскивание приближенной картинки и клик (приблизить в точку / вернуть как было)
  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      const p = press.current;
      if (!p) return;
      const dx = e.clientX - p.x;
      const dy = e.clientY - p.y;
      if (!p.moved && Math.abs(dx) + Math.abs(dy) < 4) return;
      if (!p.moved) {
        p.moved = true;
        setPanning(true);
      }
      setView((v) => (v.s > 1 ? { ...v, x: p.vx + dx, y: p.vy + dy } : v));
    };
    const onUp = (e: MouseEvent) => {
      const p = press.current;
      if (!p) return;
      press.current = null;
      setPanning(false);
      if (!p.moved) {
        // Клик: приближено — вернуть целиком, иначе приблизить в 2,5 раза в точку клика
        setView((v) => (v.s > 1 ? { s: 1, x: 0, y: 0 } : v));
        if (view.s === 1) zoomAt(e.clientX, e.clientY, 1, 2.5);
      }
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view.s]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      else if (e.key === 'ArrowLeft') go(-1);
      else if (e.key === 'ArrowRight') go(1);
    };
    window.addEventListener('keydown', onKey, true);
    window.api.browserOcclude(true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.api.browserOcclude(false);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return createPortal(
    <div className="lightbox" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        ref={stageRef}
        className="lightbox-stage"
        onWheel={(e) => zoomAt(e.clientX, e.clientY, e.deltaY < 0 ? 1.15 : 1 / 1.15)}
        onMouseDown={(e) => e.target === e.currentTarget && onClose()}
      >
        <img
          ref={imgRef}
          src={images[i]}
          alt=""
          draggable={false}
          style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.s})` }}
          className={`${view.s > 1 ? 'zoomed' : ''} ${panning ? 'panning' : ''}`}
          onMouseDown={(e) => {
            if (e.button !== 0) return;
            e.preventDefault();
            press.current = { x: e.clientX, y: e.clientY, vx: view.x, vy: view.y, moved: false };
          }}
        />
      </div>
      {images.length > 1 && (
        <>
          <button className="lightbox-nav left" title={t('Предыдущая (←)')} onClick={() => go(-1)}>
            <IconArrowLeft size={20} />
          </button>
          <button className="lightbox-nav right" title={t('Следующая (→)')} onClick={() => go(1)}>
            <IconArrowRight size={20} />
          </button>
        </>
      )}
      <div className="lightbox-bar">
        {i + 1} / {images.length}
        <button className="icon-btn small" title={t('Закрыть (Esc)')} onClick={onClose}>
          <IconX size={15} />
        </button>
      </div>
    </div>,
    document.body,
  );
}

/** Превью картинок справа в строке: последние 3, остальные — «+N» слева от них. */
function Thumbs({ images }: { images: string[] }) {
  const [open, setOpen] = useState<number | null>(null);
  if (!images.length) return null;
  const shown = images.slice(-3);
  const offset = images.length - shown.length;
  return (
    <span className="thumbs" onClick={(e) => e.stopPropagation()}>
      {offset > 0 && <span className="thumbs-more">+{offset}</span>}
      {shown.map((src, k) => (
        <img key={k} src={src} alt="" onClick={() => setOpen(offset + k)} />
      ))}
      {open !== null && <Lightbox images={images} start={open} onClose={() => setOpen(null)} />}
    </span>
  );
}

// ───────────── Пачки инструментов ─────────────

// Эти вызовы всегда видны отдельно (их нужно видеть без раскрытия)
const STANDALONE = new Set(['mcp__artifacts__publish', 'ExitPlanMode', 'AskUserQuestion', 'TodoWrite']);

type ToolItem = Extract<Item, { kind: 'tool' }>;

/**
 * Подпись пачки: «Выполнено 5 команд, прочитано 2 файла, изменён 1 файл, 1 с ошибкой»
 * (по-английски — «Ran 5 commands, read 2 files, edited 1 file, 1 failed»).
 * Число и слово подставляются в перевод отдельно ({n} и слово из tn без числа): так
 * в каждом языке свой порядок слов («2 запроса в сети» / «2 web requests»), а русское
 * причастие для одной штуки — отдельной строкой («выполнена 1 команда», «изменён 1 файл»).
 */
function groupSummary(tools: ToolItem[]) {
  const count = (pred: (n: string) => boolean) => tools.filter((t) => pred(t.name)).length;
  const cmd = count((n) => n === 'Bash' || n === 'PowerShell');
  const read = count((n) => n === 'Read');
  const edit = count((n) => ['Edit', 'MultiEdit', 'Write', 'NotebookEdit'].includes(n));
  const search = count((n) => ['Glob', 'Grep', 'ToolSearch'].includes(n));
  const web = count((n) => n === 'WebFetch' || n === 'WebSearch');
  const agent = count((n) => n === 'Agent' || n === 'Task');
  const browser = count((n) => n.startsWith('mcp__browser__'));
  const other = tools.length - cmd - read - edit - search - web - agent - browser;
  const failed = tools.filter((t) => t.result?.isError).length;
  const parts: string[] = [];
  // Слово без числа, согласованное с числом: «файла» / «files»
  const files = (n: number) => tn(n, ['файл', 'файла', 'файлов'], ['file', 'files'], false);
  const actions = (n: number) => tn(n, ['действие', 'действия', 'действий'], ['action', 'actions'], false);
  if (cmd) parts.push(cmd === 1 ? t('выполнена 1 команда') : t('выполнено {n} {commands}', { n: cmd, commands: tn(cmd, ['команда', 'команды', 'команд'], ['command', 'commands'], false) }));
  if (read) parts.push(read === 1 ? t('прочитан 1 файл') : t('прочитано {n} {files}', { n: read, files: files(read) }));
  if (edit) parts.push(edit === 1 ? t('изменён 1 файл') : t('изменено {n} {files}', { n: edit, files: files(edit) }));
  if (search) parts.push(tn(search, ['поиск', 'поиска', 'поисков'], ['search', 'searches']));
  if (web) parts.push(t('{n} {requests} в сети', { n: web, requests: tn(web, ['запрос', 'запроса', 'запросов'], ['request', 'requests'], false) }));
  if (agent) parts.push(tn(agent, ['агент', 'агента', 'агентов'], ['agent', 'agents']));
  if (browser) parts.push(t('{n} {actions} в браузере', { n: browser, actions: actions(browser) }));
  if (other) parts.push(tn(other, ['действие', 'действия', 'действий'], ['action', 'actions']));
  if (failed) parts.push(t('{n} с ошибкой', { n: failed }));
  const text = parts.join(', ');
  return { text: text.charAt(0).toUpperCase() + text.slice(1), failed };
}

/** Несколько вызовов подряд — одной строкой; по клику раскрываются. */
function ToolGroup({ tools, cwd, running, sessionId }: { tools: ToolItem[]; cwd: string; running: boolean; sessionId: string }) {
  const [open, setOpen] = useState(false);
  const pendingTool = running ? [...tools].reverse().find((t) => !t.result) : undefined;
  const { text, failed } = groupSummary(tools);
  const images = useMemo(() => tools.flatMap((t) => (t.result ? resultImages(t.result.content) : [])), [tools]);
  const stats = useMemo(
    () =>
      tools.reduce(
        (acc, t) => {
          const d = diffStats(t.name, t.input);
          return d ? { add: acc.add + d.add, del: acc.del + d.del } : acc;
        },
        { add: 0, del: 0 },
      ),
    [tools],
  );
  return (
    <div className={`tool tool-group ${open ? 'open' : ''}`}>
      <button className="tool-row" onClick={() => setOpen(!open)}>
        <span className="tool-icon">{pendingTool ? <span className="spinner" /> : <ToolIcon name={tools[tools.length - 1].name} />}</span>
        <span className="tool-name">{text}</span>
        <span className="tool-subject">{pendingTool ? `${toolTitle(pendingTool.name)} ${toolSubject(pendingTool.name, pendingTool.input, cwd)}` : ''}</span>
        {(stats.add > 0 || stats.del > 0) && (
          <span className="tool-stats">
            {stats.add > 0 && <span className="add">+{stats.add}</span>}
            {stats.del > 0 && <span className="del">−{stats.del}</span>}
          </span>
        )}
        <Thumbs images={images} />
        <IconChevronRight size={14} className="tool-caret" />
      </button>
      {open && (
        <div className="tool-group-body">
          {tools.map((t) => (
            <ToolRow key={t.key} item={t} cwd={cwd} running={running} sessionId={sessionId} />
          ))}
        </div>
      )}
    </div>
  );
}

/** Команда «!» и её вывод (как bash-режим в терминале). */
function BashBlock({ item }: { item: Extract<Item, { kind: 'bash' }> }) {
  const failed = !!item.stderr && !item.stdout && !item.running;
  return (
    <div className="bash-block">
      <div className="bash-cmd">
        <span className="bash-bang">!</span>
        <pre>{item.command}</pre>
        {item.running && <span className="spinner" />}
      </div>
      {!item.running && (item.stdout || item.stderr) && (
        <ResultBlock result={{ content: [item.stdout, item.stderr].filter(Boolean).join('\n'), isError: failed || (item.code ?? 0) !== 0 }} />
      )}
      {!item.running && !item.stdout && !item.stderr && <div className="muted small-note">{item.code ? t('Без вывода · код {code}', { code: item.code }) : t('Без вывода')}</div>}
    </div>
  );
}

/** Действия под сообщениями (только в основной ленте, не во вложенной работе агента). */
export type MessageActionsApi = {
  onFork: (uuid: string, text?: string) => void;
  onPin: (uuid: string, text: string) => void;
  /** Отмотать к моменту перед этим сообщением: переписку, файлы или всё */
  onRewind: (uuid: string, parentUuid: string | null, mode: 'conversation' | 'files' | 'both', text: string) => void;
  /** Изменить сообщение: отмотать переписку и вернуть текст в поле ввода */
  onEdit: (uuid: string, parentUuid: string | null, text: string) => void;
  pinned: Set<string>;
};

/**
 * Полоска под твоей репликой (как в Claude Code): время, ответвить отсюда, отмотать сюда,
 * изменить, копировать. Место под ней есть всегда, кнопки видны при наведении.
 */
function UserActions({ text, uuid, parentUuid, ts, api }: { text: string; uuid?: string; parentUuid?: string | null; ts?: number; api: MessageActionsApi }) {
  const [copied, setCopied] = useState(false);
  const [menu, setMenu] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  // Только что отправленная («local-…») — тоже со всеми действиями: настоящий uuid окно найдёт
  // в файле по тексту при нажатии. Без действий — только служебные (автопродолжение, задачи)
  const real = !!uuid && !uuid.startsWith('auto-') && !uuid.startsWith('task-') && !uuid.startsWith('dropped-');
  useEffect(() => {
    if (!menu) return;
    const close = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setMenu(false);
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [menu]);
  const rw = (mode: 'conversation' | 'files' | 'both') => {
    setMenu(false);
    api.onRewind(uuid!, parentUuid ?? null, mode, text);
  };
  return (
    <div className={`msg-actions ${menu ? 'keep' : ''}`} ref={ref}>
      {ts ? (
        <span className="msg-time" title={new Date(ts).toLocaleString(locale())}>
          {timeAgo(ts)}
        </span>
      ) : null}
      {real && (
        <button className="icon-btn small" title={t('Ответвить отсюда (новая сессия с перепиской до этого сообщения)')} onClick={() => api.onFork(uuid!, text)}>
          <IconBranch size={14} />
        </button>
      )}
      {real && (
        <span className="rewind-wrap">
          <button className={`icon-btn small ${menu ? 'on' : ''}`} title={t('Отмотать сюда (как Esc Esc в терминале)')} onClick={() => setMenu(!menu)}>
            <IconRefresh size={14} />
          </button>
          {menu && (
            <div className="menu rewind-menu">
              <button className="menu-item" onClick={() => rw('both')}>
                <span className="menu-label">{t('Переписку и файлы')}</span>
              </button>
              <button className="menu-item" onClick={() => rw('conversation')}>
                <span className="menu-label">{t('Только переписку')}</span>
              </button>
              <button className="menu-item" onClick={() => rw('files')}>
                <span className="menu-label">{t('Только файлы')}</span>
              </button>
            </div>
          )}
        </span>
      )}
      {real && (
        <button className="icon-btn small" title={t('Изменить сообщение (переписка отмотается к нему)')} onClick={() => api.onEdit(uuid!, parentUuid ?? null, text)}>
          <IconPencil size={14} />
        </button>
      )}
      <button
        className="icon-btn small"
        title={t('Копировать')}
        onClick={() => {
          navigator.clipboard.writeText(text);
          setCopied(true);
          window.setTimeout(() => setCopied(false), 1200);
        }}
      >
        {copied ? <IconCheck size={14} /> : <IconCopy size={14} />}
      </button>
    </div>
  );
}

/** Текст для чтения вслух: без кода, разметки и ссылок. */
function speakable(text: string) {
  return text
    .replace(/```[\s\S]*?```/g, ' (фрагмент кода) ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/[*_#>|~]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Полоска под сообщением (как в Claude Code): копировать, ответвить отсюда, закрепить
 * как главу, прочитать вслух, время. Место под ней есть всегда, а кнопки видны при наведении.
 */
function MessageActions({ text, uuid, ts, api }: { text: string; uuid?: string; ts?: number; api: MessageActionsApi }) {
  const [copied, setCopied] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const real = !!uuid && !uuid.startsWith('local-') && !uuid.startsWith('auto-') && !uuid.startsWith('task-');
  const pinned = !!uuid && api.pinned.has(uuid);
  useEffect(() => () => void (speaking && window.speechSynthesis.cancel()), [speaking]);
  const speak = () => {
    const synth = window.speechSynthesis;
    if (speaking) {
      synth.cancel();
      setSpeaking(false);
      return;
    }
    synth.cancel();
    const clean = speakable(text);
    const u = new SpeechSynthesisUtterance(clean);
    u.lang = /[а-яё]/i.test(clean) ? 'ru-RU' : 'en-US';
    const voice = synth.getVoices().find((v) => v.lang.toLowerCase().startsWith(u.lang.slice(0, 2)));
    if (voice) u.voice = voice;
    u.onend = () => setSpeaking(false);
    u.onerror = () => setSpeaking(false);
    setSpeaking(true);
    synth.speak(u);
  };
  return (
    <div className={`msg-actions ${pinned || speaking ? 'keep' : ''}`}>
      <button
        className="icon-btn small"
        title={t('Копировать')}
        onClick={() => {
          navigator.clipboard.writeText(text);
          setCopied(true);
          window.setTimeout(() => setCopied(false), 1200);
        }}
      >
        {copied ? <IconCheck size={14} /> : <IconCopy size={14} />}
      </button>
      {real && (
        <button className="icon-btn small" title={t('Ответвить отсюда (новая сессия с перепиской до этого места)')} onClick={() => api.onFork(uuid!, text)}>
          <IconBranch size={14} />
        </button>
      )}
      {real && (
        <button className={`icon-btn small ${pinned ? 'on' : ''}`} title={pinned ? t('Убрать из глав') : t('Закрепить как главу')} onClick={() => api.onPin(uuid!, text)}>
          <IconBookmark size={14} />
        </button>
      )}
      <button className={`icon-btn small ${speaking ? 'on' : ''}`} title={speaking ? t('Остановить чтение') : t('Прочитать вслух')} onClick={speak}>
        {speaking ? <IconStop size={13} /> : <IconSpeaker size={14} />}
      </button>
      {ts ? (
        <span className="msg-time" title={new Date(ts).toLocaleString(locale())}>
          {timeAgo(ts)}
        </span>
      ) : null}
    </div>
  );
}

// ───────────── Дифф правки ─────────────

type DiffLine = { kind: 'add' | 'del' | 'ctx'; text: string };

function computeDiff(oldStr: string, newStr: string): DiffLine[] {
  const lines: DiffLine[] = [];
  for (const part of diffLines(oldStr ?? '', newStr ?? '')) {
    const kind: DiffLine['kind'] = part.added ? 'add' : part.removed ? 'del' : 'ctx';
    const rows = part.value.replace(/\n$/, '').split('\n');
    // Длинный неизменённый кусок сворачиваем до краёв
    if (kind === 'ctx' && rows.length > 6) {
      lines.push(...rows.slice(0, 2).map((t) => ({ kind, text: t })));
      lines.push({ kind: 'ctx', text: '⋯' });
      lines.push(...rows.slice(-2).map((t) => ({ kind, text: t })));
    } else lines.push(...rows.map((t) => ({ kind, text: t })));
  }
  return lines;
}

/** Сколько строк добавлено/удалено — для заголовка строки инструмента. */
function diffStats(name: string, input: any): { add: number; del: number } | null {
  const count = (o: string, n: string) => {
    let add = 0;
    let del = 0;
    for (const p of diffLines(o ?? '', n ?? '')) {
      const c = p.value.replace(/\n$/, '').split('\n').length;
      if (p.added) add += c;
      else if (p.removed) del += c;
    }
    return { add, del };
  };
  if (name === 'Edit') return count(input.old_string, input.new_string);
  if (name === 'MultiEdit' && Array.isArray(input.edits)) {
    return input.edits.reduce((acc: any, e: any) => {
      const s = count(e.old_string, e.new_string);
      return { add: acc.add + s.add, del: acc.del + s.del };
    }, { add: 0, del: 0 });
  }
  if (name === 'Write' && typeof input.content === 'string') return { add: input.content.split('\n').length, del: 0 };
  return null;
}

export function DiffView({ oldStr, newStr, max = 400 }: { oldStr: string; newStr: string; max?: number }) {
  const lines = useMemo(() => computeDiff(oldStr, newStr), [oldStr, newStr]);
  const shown = lines.slice(0, max);
  return (
    <div className="diff">
      {shown.map((l, i) => (
        <div key={i} className={`diff-line ${l.kind}`}>
          <span className="diff-sign">{l.kind === 'add' ? '+' : l.kind === 'del' ? '−' : ' '}</span>
          <span className="diff-text">{l.text || ' '}</span>
        </div>
      ))}
      {lines.length > max && (
        <div className="diff-more">
          {t('…ещё {n} {lines}', { n: lines.length - max, lines: tn(lines.length - max, ['строка', 'строки', 'строк'], ['line', 'lines'], false) })}
        </div>
      )}
    </div>
  );
}

// ───────────── Результат инструмента ─────────────

function ResultBlock({ result, maxLines = 40 }: { result: ToolResult; maxLines?: number }) {
  const [all, setAll] = useState(false);
  const text = resultText(result.content);
  const images = resultImages(result.content);
  const lines = text.split('\n');
  const cut = !all && lines.length > maxLines;
  return (
    <>
      {text && (
        <div className={`tool-output ${result.isError ? 'error' : ''}`}>
          <pre>{cut ? lines.slice(0, maxLines).join('\n') : text}</pre>
          {cut && (
            <button className="link-btn" onClick={() => setAll(true)}>
              {t('Показать всё ({lines})', { lines: tn(lines.length, ['строка', 'строки', 'строк'], ['line', 'lines']) })}
            </button>
          )}
        </div>
      )}
      {images.map((src, i) => (
        <img key={i} className="tool-image" src={src} alt="" />
      ))}
    </>
  );
}

/** Подробности вызова: у каждого инструмента — своё представление. */
function ToolDetails({ name, input, result, cwd, sessionId, toolUseId, children }: { name: string; input: any; result?: ToolResult; cwd: string; sessionId: string; toolUseId: string; children?: RawMsg[] }) {
  switch (name) {
    case 'Bash':
    case 'PowerShell':
      return (
        <>
          <div className="tool-command">
            <pre>{input.command}</pre>
            <CopyButton text={input.command ?? ''} />
          </div>
          {result && <ResultBlock result={result} />}
        </>
      );
    case 'Edit':
      return (
        <>
          <DiffView oldStr={input.old_string ?? ''} newStr={input.new_string ?? ''} />
          {result?.isError && <ResultBlock result={result} />}
        </>
      );
    case 'MultiEdit':
      return (
        <>
          {(input.edits ?? []).map((e: any, i: number) => (
            <DiffView key={i} oldStr={e.old_string ?? ''} newStr={e.new_string ?? ''} />
          ))}
          {result?.isError && <ResultBlock result={result} />}
        </>
      );
    case 'Write':
      return (
        <>
          <DiffView oldStr="" newStr={input.content ?? ''} max={300} />
          {result?.isError && <ResultBlock result={result} />}
        </>
      );
    case 'TodoWrite':
      return (
        <ul className="todo-list">
          {(input.todos ?? []).map((t: any, i: number) => (
            <li key={i} className={t.status}>
              <span className="todo-box">{t.status === 'completed' ? '✓' : t.status === 'in_progress' ? '•' : ''}</span>
              {t.content}
            </li>
          ))}
        </ul>
      );
    case 'ExitPlanMode':
      return <div className="plan-box"><Markdown text={input.plan ?? ''} cwd={cwd} /></div>;
    case 'Agent':
    case 'Task':
      return (
        <>
          {input.prompt && <div className="tool-prompt">{input.prompt}</div>}
          <SubagentView sessionId={sessionId} toolUseId={toolUseId} live={children} cwd={cwd} />
          {result && (
            <div className="tool-agent-result">
              <Markdown text={resultText(result.content)} cwd={cwd} />
            </div>
          )}
        </>
      );
    default:
      return (
        <>
          <pre className="tool-input">{JSON.stringify(input, null, 2)}</pre>
          {result && <ResultBlock result={result} />}
        </>
      );
  }
}

/** Одна строка инструмента: иконка, название, предмет, статус; по клику — подробности. */
const ToolRow = memo(function ToolRow({ item, cwd, running, sessionId }: { item: Extract<Item, { kind: 'tool' }>; cwd: string; running: boolean; sessionId: string }) {
  const [open, setOpen] = useState(false);
  const stats = useMemo(() => diffStats(item.name, item.input), [item.name, item.input]);
  const pending = !item.result && running;
  const failed = item.result?.isError;
  const images = useMemo(() => (item.result ? resultImages(item.result.content) : []), [item.result]);
  return (
    <div className={`tool ${open ? 'open' : ''}`}>
      <button className="tool-row" onClick={() => setOpen(!open)}>
        <span className="tool-icon">{pending ? <span className="spinner" /> : <ToolIcon name={item.name} />}</span>
        <span className="tool-name">{toolTitle(item.name)}</span>
        <span className="tool-subject">{toolSubject(item.name, item.input, cwd)}</span>
        {stats && (
          <span className="tool-stats">
            {stats.add > 0 && <span className="add">+{stats.add}</span>}
            {stats.del > 0 && <span className="del">−{stats.del}</span>}
          </span>
        )}
        <Thumbs images={images} />
        <IconChevronRight size={14} className="tool-caret" />
      </button>
      {open && (
        <div className="tool-details">
          <ToolDetails name={item.name} input={item.input} result={item.result} cwd={cwd} sessionId={sessionId} toolUseId={item.id} children={item.children} />
        </div>
      )}
    </div>
  );
});

function Collapsible({ icon, title, children, className = '' }: { icon: React.ReactNode; title: string; children: React.ReactNode; className?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div className={`collapsible ${className} ${open ? 'open' : ''}`}>
      <button className="tool-row" onClick={() => setOpen(!open)}>
        <span className="tool-icon">{icon}</span>
        <span className="tool-name">{title}</span>
        <span className="tool-subject" />
        <IconChevronRight size={14} className="tool-caret" />
      </button>
      {open && <div className="tool-details">{children}</div>}
    </div>
  );
}

// ───────────── Лента ─────────────

function ItemView({ item, cwd, running, sessionId }: { item: Item; cwd: string; running: boolean; sessionId: string }) {
  switch (item.kind) {
    case 'user':
      return (
        <div className="user-msg">
          <div className="user-bubble">
            {item.images.length > 0 && (
              <div className="user-images">
                {item.images.map((src, i) => (
                  <img key={i} src={src} alt="" />
                ))}
              </div>
            )}
            {item.text && <div className="user-text">{item.text}</div>}
          </div>
          {/* Ответ остановили до начала — Claude Code выбросил эту реплику, Claude её не видел */}
          {item.dropped && <div className="user-dropped">{t('Не дошло до Claude: ответ остановили до начала. Скопируй и отправь снова.')}</div>}
        </div>
      );
    case 'command':
      return (
        <div className="user-msg">
          <div className="command-chip">{item.text}</div>
        </div>
      );
    case 'text':
      return (
        <div className="assistant-text">
          <Markdown text={item.text} cwd={cwd} />
        </div>
      );
    case 'thinking':
      return (
        <Collapsible icon={<IconBrain size={14} />} title={t('Размышления')} className="thinking">
          <div className="thinking-text">{item.text}</div>
        </Collapsible>
      );
    case 'tool':
      if (item.name === 'mcp__artifacts__publish') return <ArtifactCard item={item} running={running} />;
      return <ToolRow item={item} cwd={cwd} running={running} sessionId={sessionId} />;
    case 'summary':
      return (
        <Collapsible icon={<IconBrain size={14} />} title={t('Сводка предыдущей части разговора')} className="summary">
          <div className="thinking-text">{item.text}</div>
        </Collapsible>
      );
    case 'divider':
      return <div className="divider"><span>{item.text}</span></div>;
    case 'notice':
      return <div className={`notice ${item.tone}`}>{item.text}</div>;
    case 'bash':
      return <BashBlock item={item} />;
  }
}

/**
 * Опубликованный артефакт — карточка как в десктопе: название, версия, «Открыть»
 * (во встроенном браузере справа). Путь к файлу берём из результата инструмента.
 */
function ArtifactCard({ item, running }: { item: Extract<Item, { kind: 'tool' }>; running: boolean }) {
  const text = item.result ? resultText(item.result.content) : '';
  const file = text.split('\n').find((l) => /^[a-z]:\\/i.test(l.trim()))?.trim();
  // Номер версии — из ответа инструмента публикации («…, версия 3)»); «version» — на случай,
  // если этот ответ когда-нибудь станет английским
  const version = /(?:версия|version) (\d+)/.exec(text)?.[1];
  const url = file ? 'file:///' + file.replace(/\\/g, '/') : '';
  return (
    <div className={`artifact-card ${item.result?.isError ? 'error' : ''}`}>
      <span className="artifact-icon">
        <ToolIcon name={item.name} size={18} />
      </span>
      <span className="artifact-text">
        <span className="artifact-title">{item.input?.title || t('Артефакт')}</span>
        <span className="artifact-sub">
          {!item.result && running
            ? t('Публикую…')
            : item.result?.isError
              ? resultText(item.result.content)
              : version
                ? t('HTML-страница · версия {version}', { version })
                : t('HTML-страница')}
        </span>
      </span>
      {url && (
        <button className="btn small" onClick={() => window.api.browserNav(url)}>
          {t('Открыть')}
        </button>
      )}
    </div>
  );
}

/**
 * Что делал сабагент: в живой сессии сообщения уже пришли в потоке,
 * в истории — подгружаем его отдельный .jsonl при раскрытии блока.
 */
function SubagentView({ sessionId, toolUseId, live, cwd }: { sessionId: string; toolUseId: string; live?: RawMsg[]; cwd: string }) {
  const [loaded, setLoaded] = useState<RawMsg[] | null>(null);
  useEffect(() => {
    if (live?.length || !sessionId) return;
    window.api.loadSubagent(sessionId, toolUseId).then((r) => setLoaded(Array.isArray(r) ? r : []));
  }, [sessionId, toolUseId, live?.length]);
  const msgs = live?.length ? live : loaded;
  // Первая реплика сабагента — это его задание, оно уже показано выше
  const items = useMemo(() => buildItems(msgs ?? []).filter((it, i) => !(i === 0 && it.kind === 'user')), [msgs]);
  if (!msgs) return <div className="muted small-note">{t('Загружаю работу агента…')}</div>;
  if (!items.length) return null;
  const toolCount = items.filter((i) => i.kind === 'tool').length;
  return (
    <div className="subagent">
      <div className="subagent-title">{t('Работа агента · {actions}', { actions: tn(toolCount, ['действие', 'действия', 'действий'], ['action', 'actions']) })}</div>
      <Transcript items={items} cwd={cwd} running={false} sessionId={sessionId} />
    </div>
  );
}

export function Transcript({
  items,
  cwd,
  running,
  sessionId,
  actions,
}: {
  items: Item[];
  cwd: string;
  running: boolean;
  sessionId: string;
  actions?: MessageActionsApi;
}) {
  // Конец ответа Claude — последний текст перед следующей репликой пользователя:
  // под ним полоска действий, а копируется весь текст ответа
  const turnEnd = useMemo(() => {
    const map = new Map<number, string>();
    if (!actions) return map;
    let texts: string[] = [];
    let last = -1;
    const flush = () => {
      if (last >= 0) map.set(last, texts.join('\n\n'));
      texts = [];
      last = -1;
    };
    items.forEach((it, i) => {
      if (it.kind === 'user') flush();
      else if (it.kind === 'text') {
        texts.push(it.text);
        last = i;
      }
    });
    if (!running) flush();
    return map;
  }, [items, actions, running]);

  // Подряд идущие инструменты (2 и больше) — одной строкой-пачкой
  const units = useMemo(() => {
    const out: ({ type: 'item'; item: Item; i: number } | { type: 'group'; tools: ToolItem[]; key: string })[] = [];
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      if (it.kind === 'tool' && !STANDALONE.has(it.name)) {
        let j = i;
        const run: ToolItem[] = [];
        while (j < items.length && items[j].kind === 'tool' && !STANDALONE.has((items[j] as ToolItem).name)) run.push(items[j++] as ToolItem);
        if (run.length >= 2) {
          out.push({ type: 'group', tools: run, key: 'g:' + run[0].key });
          i = j - 1;
          continue;
        }
      }
      out.push({ type: 'item', item: it, i });
    }
    return out;
  }, [items]);

  return (
    <div className="transcript">
      {units.map((u) => {
        if (u.type === 'group')
          return (
            <div key={u.key} className="item item-tool">
              <ToolGroup tools={u.tools} cwd={cwd} running={running} sessionId={sessionId} />
            </div>
          );
        const { item, i } = u;
        const uuid = item.kind === 'user' || item.kind === 'text' ? item.uuid : undefined;
        const footer =
          actions && item.kind === 'user' ? (
            <UserActions text={item.text} uuid={item.uuid} parentUuid={item.parentUuid} ts={item.ts} api={actions} />
          ) : actions && item.kind === 'text' && turnEnd.has(i) ? (
            <MessageActions text={turnEnd.get(i)!} uuid={item.uuid} ts={item.ts} api={actions} />
          ) : null;
        return (
          <div key={item.key} id={uuid && footer ? `msg-${uuid}` : undefined} data-uuid={uuid} className={`item item-${item.kind} ${footer ? 'has-actions' : ''}`}>
            <ItemView item={item} cwd={cwd} running={running} sessionId={sessionId} />
            {footer}
          </div>
        );
      })}
    </div>
  );
}
