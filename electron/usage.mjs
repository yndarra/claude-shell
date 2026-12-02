// Лимиты аккаунтов «в реальном времени».
//
// Источники:
//   1) событие rate_limit_event приходит с каждым ответом модели (см. runner.mjs);
//   2) лёгкий HTTP-запрос к тому же адресу, откуда берёт лимиты сам Claude Code
//      (/api/oauth/usage): ~0.5 с и пара килобайт, без запуска claude.exe.
//      Текущий аккаунт — раз в минуту, остальные — раз в 5 минут, и только пока
//      окно открыто (свёрнутое окно лимиты не опрашивает). Сервер ограничивает частоту
//      (ответ 429) — тогда аккаунт ждёт сколько попросили, с удвоением паузы.
// Попутно истёкший токен доступа продлевается официальным CLI (вход не слетает).
import { readCreds, readProfile, refreshLogin, usageToken } from './auth.mjs';
import { ensureFresh } from './netguard.mjs';

const USAGE_URL = 'https://api.anthropic.com/api/oauth/usage';
const ACTIVE_EVERY_MS = 60_000;
const OTHERS_EVERY_MS = 5 * 60_000;
// Чаще этого не спрашиваем даже при просмотре лимитов (сервер отвечает 429 на частые запросы)
const MIN_GAP_MS = 10_000;

/** Ответ /api/oauth/usage → формат приложения (проценты 0..100, время в мс). */
export function limitsFromUsage(u) {
  const win = (x) =>
    x && x.utilization !== null && x.utilization !== undefined
      ? { utilization: Math.round(x.utilization), resetsAt: x.resets_at ? Date.parse(x.resets_at) : null }
      : undefined;
  const out = {
    fiveHour: win(u?.five_hour) ?? { utilization: 0, resetsAt: null },
    sevenDay: win(u?.seven_day),
    // Отдельные недельные лимиты по моделям (есть не у всех тарифов)
    opusWeek: win(u?.seven_day_opus),
    sonnetWeek: win(u?.seven_day_sonnet),
    plan: u?.subscription_type ?? undefined,
  };
  // На что ушла неделя: Claude Code, чаты, Cowork…
  const rows = u?.seven_day_breakdown?.rows;
  if (Array.isArray(rows)) out.breakdown = rows.filter((r) => r.percent_of_limit > 0 || r.percent > 0).map((r) => ({ name: r.display_name, percent: r.percent, ofLimit: r.percent_of_limit }));
  const ex = u?.extra_usage;
  if (ex) out.extra = { enabled: !!ex.is_enabled, utilization: ex.utilization ?? null, used: ex.used_credits ?? null, limit: ex.monthly_limit ?? null, currency: ex.currency ?? null };
  // Лимит исчерпан, если какое-то окно на 100%
  const full = [out.fiveHour, out.sevenDay].find((w) => w && w.utilization >= 100);
  out.rejected = full ? { type: full === out.fiveHour ? 'five_hour' : 'seven_day', resetsAt: full.resetsAt } : null;
  return out;
}

async function fetchUsage(token) {
  const r = await fetch(USAGE_URL, {
    headers: { authorization: 'Bearer ' + token, 'anthropic-beta': 'oauth-2025-04-20', 'user-agent': 'claude-shell' },
    signal: AbortSignal.timeout(12_000),
  });
  if (!r.ok) {
    const err = new Error('usage HTTP ' + r.status);
    /** @type {any} */ (err).status = r.status;
    /** @type {any} */ (err).retryAfter = Number(r.headers.get('retry-after')) || 0;
    throw err;
  }
  return r.json();
}

export class UsagePoller {
  /**
   * @param {{
   *   accounts: () => any[],
   *   activeAccountId: () => string,
   *   visible: () => boolean,
   *   save: (accountId: string, limits: any, info: any) => void,
   *   log: (s: string) => void,
   * }} hooks
   */
  constructor(hooks) {
    this.hooks = hooks;
    /** @type {Map<string, number>} */ this.last = new Map();
    /** @type {Map<string, number>} */ this.pausedUntil = new Map();
    /** Сколько раз подряд сервер ответил 429 (для удвоения паузы) */
    /** @type {Map<string, number>} */ this.strikes = new Map();
    /** @type {Set<string>} */ this.busy = new Set();
    this.timer = null;
  }

  start() {
    // Тик каждые 15 с — сам по себе ничего не делает, только решает, кого пора опросить
    this.timer = setInterval(() => this.tick(), 15_000);
    setTimeout(() => this.tick(true), 1500);
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
  }

  /** Окно снова в фокусе — обновить сразу, если данные старше 30 с. */
  onFocus() {
    this.tick(false, 30_000);
  }

  async tick(all = false, maxAge) {
    if (!this.hooks.visible() && !all) return;
    const active = this.hooks.activeAccountId();
    for (const acc of this.hooks.accounts()) {
      const every = maxAge ?? (acc.id === active ? ACTIVE_EVERY_MS : OTHERS_EVERY_MS);
      if (!all && Date.now() - (this.last.get(acc.id) ?? 0) < every) continue;
      if ((this.pausedUntil.get(acc.id) ?? 0) > Date.now()) continue;
      this.poll(acc).catch((e) => this.hooks.log(`usage ${acc.id}: ${e?.message ?? e}`));
    }
  }

  /** Опросить один аккаунт сейчас (кнопка «Обновить», клик по кружкам). */
  async poll(acc) {
    if (this.busy.has(acc.id)) return;
    // Только что спрашивали или сервер попросил подождать — отдаём то, что есть
    if (Date.now() - (this.last.get(acc.id) ?? 0) < MIN_GAP_MS) return;
    if ((this.pausedUntil.get(acc.id) ?? 0) > Date.now()) return;
    this.busy.add(acc.id);
    try {
      // Без нужной связи не ходим — ни за лимитами, ни продлевать вход
      const net = await ensureFresh();
      if (!net.ok) return;
      this.last.set(acc.id, Date.now());
      let token = await usageToken(acc);
      if (!token) return;
      let u;
      try {
        u = await fetchUsage(token);
      } catch (e) {
        const status = /** @type {any} */ (e).status;
        if (status === 401 && acc.kind !== 'token') {
          // Токен отклонён: терминал мог уже обновить вход (перечитываем), иначе продлеваем
          const fresh = readCreds(acc);
          token = fresh && fresh.accessToken !== token ? fresh.accessToken : (await refreshLogin(acc, { force: acc.kind === 'oauth' })).accessToken;
          u = await fetchUsage(token);
        } else if (status === 401 || status === 403) {
          // Токен setup-token без доступа к лимитам: берём их только из ответов модели
          this.pausedUntil.set(acc.id, Date.now() + 30 * 60_000);
          return;
        } else if (status === 429) {
          // Слишком часто: ждём, сколько попросил сервер (не меньше 2 мин), с удвоением
          const n = (this.strikes.get(acc.id) ?? 0) + 1;
          this.strikes.set(acc.id, n);
          const wait = Math.min(30 * 60_000, Math.max(/** @type {any} */ (e).retryAfter * 1000, 120_000 * 2 ** (n - 1)));
          this.pausedUntil.set(acc.id, Date.now() + wait);
          this.hooks.log(`usage ${acc.id}: 429, пауза ${Math.round(wait / 1000)} с`);
          return;
        } else throw e;
      }
      this.strikes.delete(acc.id);
      this.hooks.save(acc.id, limitsFromUsage(u), readProfile(acc));
    } finally {
      this.busy.delete(acc.id);
    }
  }
}
