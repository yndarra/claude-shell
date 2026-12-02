// Язык интерфейса: русский или английский.
//
// Как устроено: строки в коде по-прежнему пишутся по-русски, но через t():
//   t('Новая сессия')                      → «Новая сессия» / «New session»
//   t('Вход «{name}» истекает {when}.', { name, when })   — подстановки в фигурных скобках
//   tn(3, ['команда', 'команды', 'команд'], ['command', 'commands'])  → «3 команды» / «3 commands»
// Ключ перевода — сама русская строка, поэтому код читается как раньше, а если перевода
// нет, строка просто остаётся русской (ничего не ломается). Английские переводы лежат
// в src/i18n/en/*.ts — по файлу на часть интерфейса, собираются в src/i18n/en.ts.
//
// Язык читается из localStorage при запуске окна (чтобы первая же отрисовка была на нужном
// языке) и дублируется в конфиг (главному процессу — для уведомлений и сообщений об ошибках).
// Смена языка перезагружает окно: так все строки, в том числе в запомненных (memo)
// компонентах и вычисленные один раз, гарантированно пересчитываются.

import { EN } from '../i18n/en';

export type Lang = 'ru' | 'en';

const STORAGE_KEY = 'ui-lang';

let lang: Lang = (() => {
  // ?lang=en|ru в адресе окна — для проверочного запуска (electron . --lang=en), не запоминается
  const forced = new URLSearchParams(location.search).get('lang');
  if (forced === 'en' || forced === 'ru') return forced;
  try {
    return localStorage.getItem(STORAGE_KEY) === 'en' ? 'en' : 'ru';
  } catch {
    return 'ru';
  }
})();

/** Текущий язык интерфейса. */
export function getLang(): Lang {
  return lang;
}

/** Сменить язык (запоминается в localStorage; окно после этого перезагружают). */
export function setLang(next: Lang) {
  lang = next;
  try {
    localStorage.setItem(STORAGE_KEY, next);
  } catch {}
}

/** Перевод строки (ключ — русский текст) с подстановками {имя}. */
export function t(ru: string, vars?: Record<string, string | number>): string {
  let s = lang === 'en' ? (EN[ru] ?? ru) : ru;
  if (vars) s = s.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m));
  return s;
}

/** Русское склонение по числу: форма для 1, для 2–4, для 5–20 (как «день, дня, дней»). */
export function ruPlural(n: number, forms: [string, string, string]): string {
  const a = Math.abs(n) % 100;
  const b = a % 10;
  if (a > 10 && a < 20) return forms[2];
  if (b > 1 && b < 5) return forms[1];
  if (b === 1) return forms[0];
  return forms[2];
}

/**
 * Слово, согласованное с числом, на текущем языке.
 * tn(3, ['команда', 'команды', 'команд'], ['command', 'commands']) → «3 команды» / «3 commands»;
 * withNumber = false — только слово («команды» / «commands»).
 */
export function tn(n: number, ru: [string, string, string], en: [string, string], withNumber = true): string {
  const word = lang === 'en' ? (Math.abs(n) === 1 ? en[0] : en[1]) : ruPlural(n, ru);
  return withNumber ? `${n} ${word}` : word;
}

/** Локаль для дат и чисел (toLocaleString). */
export function locale(): string {
  return lang === 'en' ? 'en-US' : 'ru-RU';
}
