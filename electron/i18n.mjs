// Язык сообщений главного процесса (уведомления Windows, тексты ошибок и плашек, которые
// окно показывает как есть). Устроено как в интерфейсе (src/lib/i18n.ts): строки в коде
// русские, t('…') возвращает английский перевод из electron/i18n-en.mjs, если в настройках
// выбран английский; нет перевода — остаётся русский. Подстановки — {имя}.
import { getConfig } from './config.mjs';
import { EN } from './i18n-en.mjs';

/** Текущий язык: из конфига (меняется переключателем в окне). */
export function lang() {
  return getConfig()?.language === 'en' ? 'en' : 'ru';
}

/**
 * Перевод строки (ключ — русский текст) с подстановками {имя}.
 * @param {string} ru
 * @param {Record<string, string | number>} [vars]
 */
export function t(ru, vars) {
  let s = lang() === 'en' ? (EN[ru] ?? ru) : ru;
  if (vars) s = s.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m));
  return s;
}

/** Русское склонение по числу: форма для 1, для 2–4, для 5–20. */
function ruPlural(n, forms) {
  const a = Math.abs(n) % 100;
  const b = a % 10;
  if (a > 10 && a < 20) return forms[2];
  if (b > 1 && b < 5) return forms[1];
  if (b === 1) return forms[0];
  return forms[2];
}

/**
 * Число со словом на текущем языке: tn(3, ['минута', 'минуты', 'минут'], ['minute', 'minutes']).
 * @param {number} n
 * @param {[string, string, string]} ru
 * @param {[string, string]} en
 */
export function tn(n, ru, en) {
  const word = lang() === 'en' ? (Math.abs(n) === 1 ? en[0] : en[1]) : ruPlural(n, ru);
  return `${n} ${word}`;
}
