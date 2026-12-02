// Планировщик: автопродолжение после сброса лимита и задачи по расписанию.
//
// Нагрузки в фоне нет: один таймер до ближайшего события (сброс лимита или запуск
// задачи), без опросов. Всё хранится в конфиге и переживает перезапуск приложения;
// пропущенный, пока приложение было закрыто, запуск выполняется при старте (если
// пропущен не больше чем на 12 часов).
import crypto from 'node:crypto';
import { getAccount, getConfig, setAutoContinue, setTasks } from './config.mjs';
import { waitOnline } from './netguard.mjs';

const MARGIN_MS = 60_000; // продолжаем через минуту после сброса — с запасом
const RECHECK_MS = 10 * 60_000; // лимит ещё не сбросился — проверим снова через 10 минут
const MAX_TIMER_MS = 6 * 3600_000; // таймер не дольше 6 часов: потом пересчитываем
const CATCHUP_MS = 12 * 3600_000; // пропущенный запуск задачи догоняем, если не старше 12 часов

// ───────────── Расписание задач ─────────────

/** "07:30" → [7, 30] */
function hm(time) {
  const [h, m] = String(time || '09:00').split(':').map(Number);
  return [Number.isFinite(h) ? h : 9, Number.isFinite(m) ? m : 0];
}

/**
 * Следующий запуск задачи после момента from.
 * schedule: { kind: 'daily' | 'weekdays' | 'weekly' | 'hourly', time: 'HH:MM', day?: 0..6, every?: часы }
 */
export function nextRunAt(task, from = Date.now()) {
  const s = task.schedule ?? { kind: 'daily', time: '09:00' };
  if (s.kind === 'hourly') {
    const every = Math.max(1, Number(s.every) || 1) * 3600_000;
    const base = task.lastRunAt || task.createdAt || from;
    let t = base + every;
    while (t <= from) t += every;
    return t;
  }
  const [h, m] = hm(s.time);
  const d = new Date(from);
  d.setSeconds(0, 0);
  d.setHours(h, m);
  for (let i = 0; i < 9; i++) {
    const ok =
      d.getTime() > from &&
      (s.kind === 'daily' || (s.kind === 'weekdays' && d.getDay() >= 1 && d.getDay() <= 5) || (s.kind === 'weekly' && d.getDay() === Number(s.day ?? 1)));
    if (ok) return d.getTime();
    d.setDate(d.getDate() + 1);
    d.setHours(h, m);
  }
  return from + 24 * 3600_000;
}

export class Scheduler {
  /**
   * @param {{
   *   manager: any,
   *   poller: any,
   *   emit: (ev: any) => void,
   *   log: (s: string) => void,
   *   sessionCwd: (id: string) => Promise<string | undefined>,
   * }} hooks
   */
  constructor(hooks) {
    this.hooks = hooks;
    /** @type {NodeJS.Timeout | null} */ this.timer = null;
    this.running = false;
  }

  start() {
    // Пересчитать время задач (на случай, если конфиг правили руками или он старый)
    const tasks = getConfig().tasks.map((t) => (t.nextRunAt ? t : { ...t, nextRunAt: nextRunAt(t) }));
    setTasks(tasks);
    this.arm();
  }

  stop() {
    if (this.timer) clearTimeout(this.timer);
  }

  /** Завести таймер до ближайшего события. */
  arm() {
    if (this.timer) clearTimeout(this.timer);
    const cfg = getConfig();
    const times = [
      ...Object.values(cfg.autoContinue.pending ?? {}).map((p) => (p.resetsAt ?? Date.now()) + MARGIN_MS),
      ...cfg.tasks.filter((t) => t.enabled && t.nextRunAt).map((t) => t.nextRunAt),
    ];
    if (!times.length) return;
    const wait = Math.min(MAX_TIMER_MS, Math.max(1000, Math.min(...times) - Date.now()));
    this.timer = setTimeout(() => this.fire(), wait);
  }

  async fire() {
    if (this.running) return;
    this.running = true;
    try {
      const now = Date.now();
      const cfg = getConfig();
      for (const [sid, p] of Object.entries(cfg.autoContinue.pending ?? {})) {
        if ((p.resetsAt ?? 0) + MARGIN_MS <= now) await this.continueSession(sid, p).catch((e) => this.hooks.log('auto-continue: ' + e));
      }
      for (const t of getConfig().tasks) {
        if (!t.enabled || !t.nextRunAt || t.nextRunAt > now) continue;
        // Приложение было закрыто дольше 12 часов — старый запуск не догоняем
        if (now - t.nextRunAt > CATCHUP_MS) this.updateTask(t.id, { nextRunAt: nextRunAt(t, now) });
        else await this.runTask(t.id).catch((e) => this.hooks.log('task: ' + e));
      }
    } finally {
      this.running = false;
      this.arm();
    }
  }

  // ───────────── Автопродолжение ─────────────

  /** Сессия упёрлась в лимит — запомнить, когда продолжить. */
  onLimitHit(session) {
    const cfg = getConfig();
    if (!cfg.autoContinue.enabled) return;
    const lim = cfg.limits[session.accountId] ?? {};
    const resetsAt = lim.rejected?.resetsAt ?? lim.fiveHour?.resetsAt ?? Date.now() + 3600_000;
    const pending = { ...cfg.autoContinue.pending, [session.sessionId]: { accountId: session.accountId, resetsAt, cwd: session.cwd } };
    setAutoContinue({ pending });
    this.hooks.emit({ kind: 'auto-continue', pending });
    this.arm();
  }

  /** Включить/выключить ожидание у одной сессии (кнопки на плашке). */
  setPending(sessionId, on, info) {
    const pending = { ...getConfig().autoContinue.pending };
    if (on && info) pending[sessionId] = info;
    else delete pending[sessionId];
    setAutoContinue({ pending });
    this.hooks.emit({ kind: 'auto-continue', pending });
    this.arm();
  }

  async continueSession(sid, p) {
    await waitOnline();
    // Убеждаемся, что лимит правда сбросился (свежие лимиты аккаунта)
    const acc = getAccount(p.accountId);
    await this.hooks.poller.poll(acc).catch(() => {});
    const lim = getConfig().limits[acc.id] ?? {};
    const stillOut = lim.rejected && (lim.rejected.resetsAt ?? 0) > Date.now();
    if (stillOut || (lim.fiveHour?.utilization ?? 0) >= 100) {
      const resetsAt = Math.max(Date.now() + RECHECK_MS, lim.rejected?.resetsAt ?? 0);
      this.setPending(sid, true, { ...p, resetsAt });
      return;
    }
    this.setPending(sid, false);
    const cfg = getConfig();
    const prefs = cfg.sessionPrefs[sid] ?? {};
    const text = cfg.autoContinue.text || 'Продолжай';
    const localId = 'auto-' + Date.now();
    this.hooks.emit({ kind: 'injected', sessionId: sid, localId, content: text, reason: 'Лимит сбросился — продолжаю' });
    const r = await this.hooks.manager.send({
      sessionId: sid,
      isNew: false,
      cwd: p.cwd || (await this.hooks.sessionCwd(sid)),
      content: text,
      accountId: p.accountId,
      model: prefs.model ?? cfg.model,
      effort: prefs.effort ?? cfg.effort,
      permissionMode: prefs.permissionMode ?? cfg.permissionMode,
      localId,
    });
    this.hooks.emit({ kind: 'queue-sent', sessionId: sid, localId, result: r });
    this.hooks.log(`auto-continue ${sid.slice(0, 8)} → ${JSON.stringify(r)}`);
  }

  // ───────────── Задачи ─────────────

  updateTask(id, partial) {
    setTasks(getConfig().tasks.map((t) => (t.id === id ? { ...t, ...partial } : t)));
    this.hooks.emit({ kind: 'config-changed' });
  }

  /** Интерфейс прислал новый список задач: пересчитать время запусков. */
  saveTasks(tasks) {
    const now = Date.now();
    setTasks(tasks.map((t) => ({ ...t, id: t.id || 'task-' + crypto.randomUUID().slice(0, 8), createdAt: t.createdAt || now, nextRunAt: t.enabled ? nextRunAt(t, now) : null })));
    this.arm();
    return getConfig().tasks;
  }

  /** Запустить задачу сейчас: новая сессия (или та же, если так настроено) с заданием. */
  async runTask(id) {
    const t = getConfig().tasks.find((x) => x.id === id);
    if (!t) throw new Error('Задача не найдена');
    const now = Date.now();
    const same = t.sessionMode === 'same' && t.sessionId;
    const sessionId = same ? t.sessionId : crypto.randomUUID();
    const cfg = getConfig();
    this.updateTask(t.id, { lastRunAt: now, nextRunAt: t.enabled ? nextRunAt({ ...t, lastRunAt: now }, now) : null, sessionId, lastResult: 'Запущена' });
    const localId = 'task-' + now;
    this.hooks.emit({ kind: 'injected', sessionId, localId, content: t.prompt, reason: `Задача «${t.name}»`, isNew: !same, cwd: t.cwd, title: t.name });
    const r = await this.hooks.manager.send({
      sessionId,
      isNew: !same,
      cwd: t.cwd || cfg.lastCwd,
      content: t.prompt,
      accountId: t.accountId || cfg.defaultAccountId,
      model: t.model || cfg.model,
      effort: t.effort || cfg.effort,
      permissionMode: t.permissionMode || 'acceptEdits',
      title: t.name,
      localId,
      force: true,
    });
    this.updateTask(t.id, { lastResult: 'ok' in r ? 'Запущена' : 'queued' in r ? 'Ждёт связь' : 'error' in r ? 'Ошибка: ' + r.error : 'Сессия занята' });
    this.hooks.emit({ kind: 'queue-sent', sessionId, localId, result: r });
    this.hooks.emit({ kind: 'sessions-changed' });
    return { sessionId, result: r };
  }
}
