// «Страж сети»: перед любым обращением к серверам Claude проверяем, что связь есть
// и что выход в интернет идёт из разрешённой страны.
//
// Зачем: при смене сети (другой Wi-Fi, переподключение, выход из сна) связь на секунды пропадает
// или трафик идёт другим маршрутом. Если в этот момент CLI полезет продлевать
// вход, запрос может оборваться посреди обмена токенами — и логин слетает. Поэтому
// сообщения, продление входа и опрос лимитов ждут, пока связь «нужная» и устойчивая.
//
// Как проверяем: GET https://api.anthropic.com/cdn-cgi/trace — служебная страница
// Cloudflare на том же адресе, что и API Claude. Значит, она идёт тем же маршрутом,
// что и сами запросы к Claude, а в ответе есть loc= — страна, которую видит сервер.
// Запрос без авторизации и без данных аккаунта.
//
// Нагрузки в фоне нет: пока связь в порядке, проверки идут только перед отправкой (если
// прошлая устарела) и по событиям (необязательный модуль сообщил о смене сети, выход из сна). Пока связи НЕТ —
// сами перепроверяем с нарастающей паузой (3 с → … → минута), иначе плашка «Нет связи»
// висела бы, пока не отправишь сообщение, даже когда сеть давно вернулась.

const TRACE_URL = 'https://api.anthropic.com/cdn-cgi/trace';
// Страны и регионы, где Claude недоступен (их нет в списке поддерживаемых Anthropic):
// запросы оттуда не отправляем. Список можно поменять в конфиге.
export const DEFAULT_BLOCKED = ['RU', 'BY', 'CN', 'HK', 'MO', 'IR', 'KP', 'SY', 'CU'];
// Сколько считать свежим результат проверки
const FRESH_MS = 15_000;
// Пауза между проверками, пока связи нет
const RETRY_MS = 3_000;
// После восстановления связи — ещё одна проверка через эту паузу (скачки при смене сервера)
const STABLE_MS = 2_000;
// Паузы между проверками, когда никто не ждёт, но связи нет (плашка висит): растут до минуты
const RECOVER_STEPS = [3_000, 5_000, 10_000, 20_000, 30_000, 60_000];

/** @typedef {{ ok: boolean | null, reason: '' | 'offline' | 'country', country: string, checkedAt: number, error?: string }} NetState */

/** @type {NetState} */
let state = { ok: null, reason: '', country: '', checkedAt: 0 };
/** @type {Set<(s: NetState) => void>} */
const listeners = new Set();
/** @type {() => string[]} */
let blockedList = () => DEFAULT_BLOCKED;
/** @type {Promise<NetState> | null} */
let inflight = null;
/** Сколько сейчас ждущих (пока > 0 — крутится цикл проверок) */
let waiters = 0;
/** @type {Promise<void> | null} */
let loop = null;

export function setBlockedCountries(fn) {
  blockedList = fn;
}

/**
 * Перевод текстов о связи (t из i18n.mjs). Его передаёт main.mjs, как и список стран:
 * импорт i18n.mjs отсюда замкнул бы цикл netguard → i18n → config → netguard, а config.mjs
 * берёт DEFAULT_BLOCKED уже при загрузке — упал бы, если netguard загрузится первым
 * (как в scripts/auth-test.mjs). Пока не передали — русский текст с подстановками.
 * @type {(ru: string, vars?: Record<string, string | number>) => string}
 */
let tr = (ru, vars) => ru.replace(/\{(\w+)\}/g, (m, k) => (vars && k in vars ? String(vars[k]) : m));

export function setTranslator(fn) {
  tr = fn;
}

export function onNetChange(cb) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

export function getNetState() {
  return state;
}

function setState(next) {
  const changed = next.ok !== state.ok || next.reason !== state.reason || next.country !== state.country;
  state = next;
  if (changed) for (const cb of listeners) cb(state);
  // Связь пропала — сами ждём её возвращения (цикл сам остановится, когда она вернётся)
  if (next.ok === false) runLoop();
}

/** Одна проверка (параллельные вызовы делят один запрос). */
export function checkNow() {
  if (inflight) return inflight;
  inflight = (async () => {
    try {
      const r = await fetch(TRACE_URL, { signal: AbortSignal.timeout(6000), headers: { 'user-agent': 'claude-shell' } });
      const text = await r.text();
      const country = (/^loc=([A-Z]{2})$/m.exec(text)?.[1] ?? '').toUpperCase();
      const blocked = blockedList().map((c) => c.toUpperCase());
      if (country && blocked.includes(country)) setState({ ok: false, reason: 'country', country, checkedAt: Date.now() });
      else setState({ ok: true, reason: '', country, checkedAt: Date.now() });
    } catch (e) {
      // Нет сети, брандмауэр стража стран закрыл адрес, таймаут — всё это «нет связи»
      setState({ ok: false, reason: 'offline', country: '', checkedAt: Date.now(), error: String(/** @type {any} */ (e)?.cause?.code ?? e?.message ?? e) });
    } finally {
      inflight = null;
    }
    return state;
  })();
  return inflight;
}

/** Состояние сети не старше FRESH_MS (проверяет, если устарело). */
export async function ensureFresh() {
  if (state.ok !== null && Date.now() - state.checkedAt < FRESH_MS) return state;
  return checkNow();
}

/** Разбудить паузу цикла (событие «сеть могла измениться»); null — цикл не спит. */
/** @type {(() => void) | null} */
let wakeNap = null;
/** Номер шага в RECOVER_STEPS; событие сбрасывает паузы к началу */
let recoverStep = 0;

/** Пауза цикла, которую можно прервать событием. */
function nap(ms) {
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      wakeNap = null;
      resolve(undefined);
    };
    const timer = setTimeout(done, ms);
    wakeNap = done;
  });
}

/**
 * Цикл проверок: пока есть ждущие (сообщение в очереди, продление входа) или пока связи нет.
 * Для ждущих связь считается вернувшейся после двух удачных проверок подряд.
 */
function runLoop() {
  if (loop) return;
  loop = (async () => {
    let okStreak = state.ok ? 1 : 0;
    recoverStep = 0;
    while (waiters > 0 || state.ok === false) {
      const s = await checkNow();
      okStreak = s.ok ? okStreak + 1 : 0;
      if (okStreak >= 2) {
        stableAt = Date.now();
        for (const cb of stableCbs) cb();
        stableCbs.clear();
      }
      // Никто не ждёт, связь есть — плашка уже снята, дальше проверять незачем
      if (s.ok && waiters === 0) break;
      const pause = waiters > 0 ? (s.ok ? STABLE_MS : RETRY_MS) : RECOVER_STEPS[Math.min(recoverStep++, RECOVER_STEPS.length - 1)];
      await nap(pause);
    }
    loop = null;
  })();
}

let lastEventAt = 0;
/**
 * Событие «сеть могла измениться»: модуль сообщил о смене сети, выход из сна, окно получило фокус
 * при плашке. Проверяем сразу (не чаще раза в секунду), паузы цикла — снова с короткой.
 * @param {{ onlyIfBad?: boolean }} [opts] onlyIfBad — только если сейчас связи нет (фокус окна)
 */
export function netEvent(opts = {}) {
  if (opts.onlyIfBad && state.ok !== false) return;
  const now = Date.now();
  if (now - lastEventAt < 1_000) return;
  lastEventAt = now;
  recoverStep = 0;
  if (wakeNap) wakeNap(); // цикл спит — проснётся и проверит
  else checkNow(); // плохо — setState сам запустит цикл
}

/** Кнопка «Проверить»: проверка прямо сейчас, паузы цикла — снова с короткой. */
export function recheck() {
  recoverStep = 0;
  return checkNow();
}

let stableAt = 0;
/** @type {Set<() => void>} */
const stableCbs = new Set();

/**
 * Дождаться нужной связи. Сразу возвращается, если свежая проверка в порядке.
 * @param {AbortSignal} [signal]
 */
export async function waitOnline(signal) {
  const s = await ensureFresh();
  if (s.ok) return;
  if (signal?.aborted) throw new Error('aborted');
  waiters++;
  try {
    await new Promise((resolve, reject) => {
      const done = () => {
        signal?.removeEventListener('abort', onAbort);
        resolve(undefined);
      };
      const onAbort = () => {
        stableCbs.delete(done);
        reject(new Error('aborted'));
      };
      stableCbs.add(done);
      signal?.addEventListener('abort', onAbort, { once: true });
      runLoop();
    });
  } finally {
    waiters--;
  }
}

/** Человеческое описание проблемы со связью. */
export function netProblemText(s = state) {
  if (s.ok !== false) return '';
  if (s.reason === 'country') return tr('Выход в интернет из страны {country}: Claude оттуда недоступен', { country: s.country });
  return tr('Нет связи с серверами Claude');
}

/** Последняя устойчивая связь (для отладки). */
export function lastStableAt() {
  return stableAt;
}
