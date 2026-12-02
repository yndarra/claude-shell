// Форматирование для интерфейса: время, папки, лимиты, подписи инструментов и меню.
// Все подписи идут через t()/tn() (src/lib/i18n.ts): по-русски — как раньше, по-английски —
// из словаря src/i18n/en/format.ts. Даты — через locale(), а не жёсткое 'ru-RU'.
import type { LimitWindow, ModelOption } from '../types';
import { getLang, locale, t, tn } from './i18n';

/** Последняя часть пути: C:\Users\me\dev\app → app */
export function baseName(p: string): string {
  if (!p) return '';
  const parts = p.replace(/[\\/]+$/, '').split(/[\\/]/);
  return parts[parts.length - 1] || p;
}

/** Путь покороче: домашняя папка → ~ */
export function shortPath(p: string, home?: string): string {
  if (!p) return '';
  if (home && p.toLowerCase().startsWith(home.toLowerCase())) return '~' + p.slice(home.length);
  return p;
}

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

/** «5 мин», «3 ч», «вчера», «12 нояб.» (по-английски: «5m», «3h», «Yesterday», «Dec 12») */
export function relTime(ts: number): string {
  const diff = Date.now() - ts;
  if (diff < MIN) return t('Сейчас');
  if (diff < HOUR) return t('{n} мин', { n: Math.floor(diff / MIN) });
  if (diff < DAY) return t('{n} ч', { n: Math.floor(diff / HOUR) });
  if (diff < 2 * DAY) return t('Вчера');
  if (diff < 7 * DAY) return t('{n} дн', { n: Math.floor(diff / DAY) });
  return new Date(ts).toLocaleDateString(locale(), { day: 'numeric', month: 'short' });
}

/** Группа в боковой панели по дате последнего изменения. */
export function dateBucket(ts: number): string {
  const now = new Date();
  const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  if (ts >= startToday) return t('Сегодня');
  if (ts >= startToday - DAY) return t('Вчера');
  if (ts >= startToday - 6 * DAY) return t('Последние 7 дней');
  if (ts >= startToday - 29 * DAY) return t('Последние 30 дней');
  return t('Ранее');
}

/** Время «часы:минуты» на текущем языке: «21:00» / «9:00 PM». */
function clockTime(d: Date): string {
  // По-английски час без ведущего нуля («9:00 PM», а не «09:00 PM»); по-русски — как раньше, «09:00»
  return d.toLocaleTimeString(locale(), { hour: getLang() === 'en' ? 'numeric' : '2-digit', minute: '2-digit' });
}

/** Когда сбросится лимит: «в 21:00» или «6 дек, 07:59» (по-английски: «at 9:00 PM» или «Dec 6, 7:59 AM») */
export function resetText(ts: number | null | undefined): string {
  if (!ts) return '';
  const d = new Date(ts);
  const sameDay = d.toDateString() === new Date().toDateString();
  const time = clockTime(d);
  if (sameDay) return t('в {time}', { time });
  return `${d.toLocaleDateString(locale(), { day: 'numeric', month: 'short' })}, ${time}`;
}

/**
 * Цвет кружка лимита: плавно от зелёного (пусто) через жёлтый (середина) к красному (конец).
 * Оттенок HSL: 130° → 50° → 0°.
 */
export function limitColor(utilization: number | undefined): string {
  const u = Math.min(100, Math.max(0, utilization ?? 0)) / 100;
  const hue = u <= 0.5 ? 130 - (130 - 50) * (u / 0.5) : 50 - 50 * ((u - 0.5) / 0.5);
  return `hsl(${Math.round(hue)}, 72%, 50%)`;
}

/** Сколько осталось до момента: «2 ч 14 мин», «3 дн 5 ч», «12 мин» (по-английски: «2h 14m», «3d 5h», «12m»). */
export function untilText(ts: number | null | undefined): string {
  if (!ts) return '';
  const diff = ts - Date.now();
  if (diff <= 0) return t('сейчас');
  const d = Math.floor(diff / DAY);
  const h = Math.floor((diff % DAY) / HOUR);
  const m = Math.floor((diff % HOUR) / MIN);
  if (d) return t('{n} дн', { n: d }) + (h ? ' ' + t('{n} ч', { n: h }) : '');
  if (h) return t('{n} ч', { n: h }) + (m ? ' ' + t('{n} мин', { n: m }) : '');
  return t('{n} мин', { n: Math.max(1, m) });
}

// Склонение по числу — tn()/ruPlural() из src/lib/i18n.ts (раньше здесь был свой plural())

/** Время сообщения: «только что», «5 минут назад», «вчера», «2 дня назад», «12 нояб.» */
export function timeAgo(ts: number): string {
  const diff = Date.now() - ts;
  if (diff < MIN) return t('только что');
  if (diff < HOUR) {
    const m = Math.floor(diff / MIN);
    // tn даёт «5 минут» / «5 minutes», t добавляет «назад» / «ago» на нужное место
    return t('{time} назад', { time: tn(m, ['минуту', 'минуты', 'минут'], ['minute', 'minutes']) });
  }
  if (diff < DAY) {
    const h = Math.floor(diff / HOUR);
    return t('{time} назад', { time: tn(h, ['час', 'часа', 'часов'], ['hour', 'hours']) });
  }
  if (diff < 2 * DAY) return t('вчера');
  if (diff < 30 * DAY) {
    const d = Math.floor(diff / DAY);
    return t('{time} назад', { time: tn(d, ['день', 'дня', 'дней'], ['day', 'days']) });
  }
  return new Date(ts).toLocaleDateString(locale(), { day: 'numeric', month: 'short', year: 'numeric' });
}

/** «обновлено 12 с назад» */
export function agoText(ts: number | undefined): string {
  if (!ts) return t('нет данных');
  const s = Math.round((Date.now() - ts) / 1000);
  if (s < 60) return t('{n} с назад', { n: s });
  if (s < 3600) return t('{n} мин назад', { n: Math.floor(s / 60) });
  return relTime(ts);
}

/** Цветовой уровень заполненности лимита. */
export function limitLevel(w?: LimitWindow): 'ok' | 'warn' | 'full' {
  if (!w) return 'ok';
  if (w.utilization >= 95 || w.status === 'rejected') return 'full';
  if (w.utilization >= 75) return 'warn';
  return 'ok';
}

// ───────────── Подписи меню ─────────────
// Списки вычисляются один раз при загрузке — это нормально: смена языка перезагружает окно.

export const MODES: { value: string; label: string; hint: string }[] = [
  { value: 'default', label: t('Спрашивать'), hint: t('Спрашивать разрешение на правки и команды') },
  { value: 'acceptEdits', label: t('Принимать правки'), hint: t('Правки файлов без вопросов, команды — с вопросом') },
  { value: 'plan', label: t('План'), hint: t('Сначала план, без изменений файлов') },
  { value: 'auto', label: t('Авто'), hint: t('Классификатор сам решает, что можно') },
  { value: 'bypassPermissions', label: t('Без ограничений'), hint: t('Всё без вопросов — осторожно') },
];

export const EFFORTS: { value: string; label: string }[] = [
  { value: 'low', label: t('Низкий') },
  { value: 'medium', label: t('Средний') },
  { value: 'high', label: t('Высокий') },
  { value: 'xhigh', label: t('Очень высокий') },
  { value: 'max', label: t('Максимум') },
];

export const FALLBACK_MODELS: ModelOption[] = [
  { value: 'default', displayName: t('По умолчанию') },
  { value: 'opus', displayName: 'Opus' },
  { value: 'sonnet', displayName: 'Sonnet' },
  { value: 'haiku', displayName: 'Haiku' },
];

export function modeLabel(v: string): string {
  return MODES.find((m) => m.value === v)?.label ?? v;
}
export function effortLabel(v: string): string {
  return EFFORTS.find((e) => e.value === v)?.label ?? v;
}
export function modelLabel(v: string, models: ModelOption[]): string {
  const m = models.find((x) => x.value === v);
  if (!m) return v;
  return m.value === 'default' ? t('По умолчанию') : m.displayName;
}

// ───────────── Инструменты ─────────────

/** Короткое имя инструмента для строки в ленте. */
export function toolTitle(name: string): string {
  const map: Record<string, string> = {
    Bash: t('Команда'),
    PowerShell: 'PowerShell',
    Read: t('Чтение'),
    Write: t('Запись'),
    Edit: t('Правка'),
    MultiEdit: t('Правки'),
    NotebookEdit: t('Правка блокнота'),
    Glob: t('Поиск файлов'),
    Grep: t('Поиск'),
    WebFetch: t('Страница'),
    WebSearch: t('Поиск в сети'),
    Agent: t('Агент'),
    Task: t('Агент'),
    Skill: t('Навык'),
    TodoWrite: t('Задачи'),
    TaskCreate: t('Задача'),
    TaskUpdate: t('Задача'),
    AskUserQuestion: t('Вопрос'),
    ExitPlanMode: t('План'),
    EnterPlanMode: t('План'),
    ToolSearch: t('Загрузка инструментов'),
    // Встроенный браузер и артефакты приложения
    mcp__browser__navigate: t('Браузер · открыть'),
    mcp__browser__get_page_text: t('Браузер · текст'),
    mcp__browser__get_links: t('Браузер · ссылки'),
    mcp__browser__screenshot: t('Браузер · снимок'),
    mcp__browser__click: t('Браузер · клик'),
    mcp__browser__type: t('Браузер · ввод'),
    mcp__browser__press_key: t('Браузер · клавиша'),
    mcp__browser__scroll: t('Браузер · прокрутка'),
    mcp__browser__back: t('Браузер · назад'),
    mcp__browser__eval_js: t('Браузер · скрипт'),
    mcp__artifacts__publish: t('Артефакт'),
    mcp__artifacts__list: t('Артефакты'),
  };
  if (map[name]) return map[name];
  if (name.startsWith('mcp__')) {
    const [, server, ...tool] = name.split('__');
    return `${server.replace(/^[0-9a-f-]{20,}$/, 'MCP')} · ${tool.join('__')}`;
  }
  return name;
}

/** Главное содержимое вызова одной строкой: путь, команда, запрос. */
export function toolSubject(name: string, input: any, cwd?: string): string {
  if (!input || typeof input !== 'object') return '';
  const rel = (p: string) => (cwd && p?.toLowerCase().startsWith(cwd.toLowerCase()) ? p.slice(cwd.length).replace(/^[\\/]/, '') : p);
  switch (name) {
    case 'Bash':
    case 'PowerShell':
      return input.description || firstLine(input.command);
    case 'Read':
    case 'Write':
    case 'Edit':
    case 'MultiEdit':
    case 'NotebookEdit':
      return rel(input.file_path || input.notebook_path || '');
    case 'Glob':
      return input.pattern;
    case 'Grep':
      // Сам шаблон и путь не переводятся — только кавычки и предлог «в»
      return input.path ? t('«{pattern}» в {path}', { pattern: input.pattern, path: rel(input.path) }) : t('«{pattern}»', { pattern: input.pattern });
    case 'WebFetch':
      return input.url;
    case 'WebSearch':
      return input.query;
    case 'Agent':
    case 'Task':
      return input.description || '';
    case 'Skill':
      return input.skill || '';
    case 'TaskCreate':
      return input.subject || input.title || '';
    case 'TaskUpdate':
      return [input.subject, input.status].filter(Boolean).join(' → ');
    case 'ToolSearch':
      return input.query || '';
    default: {
      const firstString = Object.values(input).find((v) => typeof v === 'string' && v.length < 300) as string | undefined;
      return firstString ? firstLine(firstString) : '';
    }
  }
}

function firstLine(s: string | undefined): string {
  if (!s) return '';
  const line = s.split('\n')[0];
  return line.length > 160 ? line.slice(0, 160) + '…' : line;
}
