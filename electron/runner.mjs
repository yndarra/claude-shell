// Живые сессии: каждая открытая в работе сессия — это один процесс claude.exe,
// которым управляет Agent SDK (query в режиме потокового ввода).
// Здесь же: запросы разрешений, смена аккаунта «на лету», лимиты из ответов модели,
// очередь сообщений на время пропажи связи, автоматическое закрытие простаивающих процессов.
import crypto from 'node:crypto';
import { query } from '@anthropic-ai/claude-agent-sdk';
import { buildChildEnv, HOME } from './env.mjs';
import { getAccount, setAccountInfo, setLimits, setModels, setCommands, getConfig, addHiddenBranch } from './config.mjs';
import { slimMessage, findSessionHolders } from './sessions.mjs';
import { readCreds, readProfile, refreshLogin, sessionToken, apiKeyFor } from './auth.mjs';
import { ensureFresh, netProblemText, waitOnline } from './netguard.mjs';
import { t } from './i18n.mjs';

// Сколько держать процесс фоновой (не открытой в окне) сессии после ответа.
// Потом он закрывается: освобождает память и саму сессию для десктопа/Warp.
const IDLE_CLOSE_MS = 10 * 60 * 1000;

/** Асинхронная очередь сообщений пользователя: SDK читает её как поток ввода. */
class InputQueue {
  constructor() {
    /** @type {any[]} */ this.items = [];
    /** @type {((v: IteratorResult<any>) => void) | null} */ this.waiter = null;
    this.closed = false;
  }
  push(item) {
    if (this.closed) return;
    if (this.waiter) {
      const w = this.waiter;
      this.waiter = null;
      w({ value: item, done: false });
    } else this.items.push(item);
  }
  close() {
    this.closed = true;
    if (this.waiter) {
      const w = this.waiter;
      this.waiter = null;
      w({ value: undefined, done: true });
    }
  }
  [Symbol.asyncIterator]() {
    return {
      next: () => {
        if (this.items.length) return Promise.resolve({ value: this.items.shift(), done: false });
        if (this.closed) return Promise.resolve({ value: undefined, done: true });
        return new Promise((resolve) => (this.waiter = resolve));
      },
    };
  }
}

/** Перевод лимитов из события rate_limit_event (доли 0..1, секунды) в проценты и миллисекунды. */
function limitsFromEvent(info) {
  const w = info?.unifiedWindows ?? {};
  const pick = (x) => (x ? { utilization: Math.round((x.utilization ?? 0) * 100), resetsAt: x.resetsAt ? x.resetsAt * 1000 : null, status: x.status } : undefined);
  const out = {};
  if (w.five_hour) out.fiveHour = pick(w.five_hour);
  if (w.seven_day) out.sevenDay = pick(w.seven_day);
  // Старый формат события — одно окно в корне
  if (!w.five_hour && !w.seven_day && info?.rateLimitType && info.utilization !== undefined) {
    const key = info.rateLimitType === 'five_hour' ? 'fiveHour' : info.rateLimitType === 'seven_day' ? 'sevenDay' : null;
    if (key) out[key] = { utilization: Math.round(info.utilization * 100), resetsAt: info.resetsAt ? info.resetsAt * 1000 : null, status: info.status };
  }
  // Лимит исчерпан — запоминаем до какого времени; иначе снимаем старую пометку
  out.rejected = info?.status === 'rejected' ? { type: info.rateLimitType, resetsAt: info.resetsAt ? info.resetsAt * 1000 : null } : null;
  return out;
}

/** Похоже ли сообщение CLI на «не залогинен / вход отклонён». */
function isAuthFailure(m) {
  if (m.type === 'assistant' && (m.error === 'authentication_failed' || m.error === 'oauth_org_not_allowed')) return true;
  const text = m.type === 'result' ? String(m.result ?? '') : '';
  return /Not logged in|Please run \/login|OAuth token (has )?expired|Invalid bearer token/i.test(text);
}

/** Одна живая сессия (один процесс claude.exe). */
class LiveSession {
  /**
   * @param {SessionManager} manager
   * @param {{ sessionId: string, isNew: boolean, cwd: string, accountId: string, model: string, effort: string, permissionMode: string }} opts
   */
  constructor(manager, opts) {
    this.manager = manager;
    this.sessionId = opts.sessionId;
    this.isNew = opts.isNew;
    this.cwd = opts.cwd;
    this.accountId = opts.accountId;
    this.model = opts.model;
    this.effort = opts.effort;
    this.permissionMode = opts.permissionMode;
    /** Продолжить с этого сообщения (после «Отмотать сюда»), а не с последнего */
    this.resumeAt = opts.resumeAt ?? null;
    this.input = new InputQueue();
    this.running = false; // идёт ход (Claude отвечает)
    this.alive = false; // процесс запущен
    /** @type {NodeJS.Timeout | null} */ this.idleTimer = null;
    /** @type {Promise<void>} */ this.exited = Promise.resolve();
    /** @type {any} */ this.q = null;
    /** uuid сообщений, отправленных из окна */
    this.sentUuids = new Set();
    /** Remote Control: { url, id } или null */
    /** @type {{ url: string, id: string } | null} */ this.remote = null;
  }

  async start() {
    const account = getAccount(this.accountId);
    this.abort = new AbortController();
    // Токен доступа аккаунта (для «Логина терминала» — null: CLI возьмёт вход из ~/.claude)
    this.token = await sessionToken(account, { signal: this.abort.signal });
    // Встроенный браузер и артефакты (свои MCP-серверы на каждый процесс), добавка к промпту
    const extra = this.manager.hooks.sessionExtras?.(this) ?? {};
    this.q = query({
      prompt: this.input,
      options: {
        cwd: this.cwd,
        env: buildChildEnv(this.token, undefined, apiKeyFor(account)),
        // Токен устарел или отклонён — CLI сам попросит новый; продлеваем вход официальным CLI
        // в папке аккаунта, но только когда связь «нужная» (иначе вход может слететь)
        ...(account.kind === 'oauth' ? { getOAuthToken: (req) => this.freshToken(account, req) } : {}),
        ...(extra.mcpServers ? { mcpServers: extra.mcpServers } : {}),
        ...(extra.allowedTools ? { allowedTools: extra.allowedTools } : {}),
        // Новая сессия — с заранее известным id, старая — продолжение по id
        ...(this.isNew ? { sessionId: this.sessionId } : { resume: this.sessionId }),
        ...(!this.isNew && this.resumeAt ? { resumeSessionAt: this.resumeAt } : {}),
        // Контрольные точки файлов: можно откатить правки к любому сообщению (rewindFiles)
        enableFileCheckpointing: true,
        model: this.model && this.model !== 'default' ? this.model : undefined,
        effort: /** @type {any} */ (this.effort || undefined),
        permissionMode: /** @type {any} */ (this.permissionMode || 'default'),
        // Разрешаем режим «Без ограничений», если пользователь выберет его в меню
        allowDangerouslySkipPermissions: true,
        // Тот же системный промпт, что у терминального Claude Code (+ пара строк о браузере и артефактах)
        systemPrompt: { type: 'preset', preset: 'claude_code', ...(extra.appendSystemPrompt ? { append: extra.appendSystemPrompt } : {}) },
        // Поток токенов — чтобы текст печатался по мере ответа, как в десктопе
        includePartialMessages: true,
        canUseTool: (toolName, input, options) => this.manager.askPermission(this, toolName, input, options),
        abortController: this.abort,
        stderr: (data) => this.manager.log(`[${this.sessionId.slice(0, 8)} stderr] ${String(data).trim()}`),
      },
    });
    this.alive = true;
    this.isNew = false; // при перезапуске это уже продолжение
    this.resumeAt = null; // точка продолжения нужна только при первом запуске после отмотки
    this.exited = this.pump();
    this.manager.emitState(this);
  }

  /**
   * CLI просит свежий токен (старый истёк или отклонён). Если в папке аккаунта уже
   * лежит другой живой токен — отдаём его, иначе продлеваем вход.
   */
  async freshToken(account, req) {
    try {
      await waitOnline(req?.signal);
      const c = readCreds(account);
      if (c && c.accessToken !== this.token && (c.expiresAt ?? 0) - Date.now() > 5 * 60_000) return (this.token = c.accessToken);
      const n = await refreshLogin(account, { force: true, signal: req?.signal });
      return (this.token = n.accessToken);
    } catch (e) {
      this.manager.log(`[${this.sessionId.slice(0, 8)}] token refresh failed: ${/** @type {any} */ (e)?.message ?? e}`);
      this.manager.emit({ kind: 'auth-error', accountId: this.accountId, error: String(/** @type {any} */ (e)?.message ?? e) });
      return null;
    }
  }

  /** Читает сообщения от CLI до конца процесса и пересылает их в окно. */
  async pump() {
    try {
      for await (const m of this.q) this.handle(m);
    } catch (e) {
      const msg = String(/** @type {any} */ (e)?.message ?? e);
      // Процесс закрыли мы сами (смена аккаунта, «Освободить», простой) — CLI при этом может выйти
      // с кодом 1, и SDK сообщает «Claude Code process exited with code 1». Это не ошибка: в ленту
      // не пишем, только в журнал. Ошибкой считаем лишь неожиданный выход.
      if (this.closing || /abort/i.test(msg)) this.manager.log(`[${this.sessionId.slice(0, 8)}] closed: ${msg}`);
      else this.manager.emit({ kind: 'error', sessionId: this.sessionId, error: msg });
    } finally {
      this.alive = false;
      this.running = false;
      this.remote = null;
      this.clearIdle();
      this.manager.cancelPermissionsFor(this);
      this.manager.emitState(this);
      this.manager.onExit(this);
    }
  }

  handle(m) {
    // Служебные события хуков окну не нужны
    if (m.type === 'system' && (m.subtype === 'hook_started' || m.subtype === 'hook_response' || m.subtype === 'hook_progress')) return;

    if (m.type === 'system' && m.subtype === 'init') {
      // CLI может продолжить в НОВЫЙ файл (continued-in) — тогда у сессии новый id
      if (m.session_id && m.session_id !== this.sessionId) {
        const from = this.sessionId;
        this.sessionId = m.session_id;
        this.manager.moveSession(from, this);
      }
      if (m.permissionMode) this.permissionMode = m.permissionMode;
      this.manager.afterInit(this);
    }
    if (m.type === 'system' && m.subtype === 'status' && m.permissionMode) {
      this.permissionMode = m.permissionMode;
      this.manager.emitState(this);
    }
    if (m.type === 'rate_limit_event') {
      const limits = limitsFromEvent(m.rate_limit_info);
      setLimits(this.accountId, limits);
      this.manager.emit({ kind: 'limits', accountId: this.accountId, limits: getConfig().limits[this.accountId] });
      return;
    }
    if (isAuthFailure(m)) this.manager.emit({ kind: 'auth-error', accountId: this.accountId, sessionId: this.sessionId });
    // Лимит кончился посреди работы — запомнить сессию для автопродолжения после сброса
    if (m.type === 'assistant' && m.error === 'rate_limit' && !m.parent_tool_use_id) this.limitHit = true;
    if (m.type === 'result') {
      // Ход начался не из окна: реплику с телефона живой поток окну не всегда отдаёт (а в файл она
      // записана) — после ответа пусть окно перечитает сессию, и реплика встанет на место
      if (this.externalTurn) {
        this.externalTurn = false;
        this.manager.emit({ kind: 'external-turn', sessionId: this.sessionId });
      }
      const failed = m.is_error || (m.subtype && m.subtype !== 'success');
      if (this.limitHit || (failed && /hit your limit|usage limit|limit reached|rate.?limit|лимит/i.test(String(m.result ?? '')))) this.manager.hooks.onLimitHit?.(this);
      this.limitHit = false;
      this.running = false;
      this.manager.emitState(this);
      this.manager.onTurnDone(this, m);
      this.scheduleIdle();
    }
    // Сабагенты: их поток токенов не нужен, а готовые сообщения окно вложит в блок Agent
    if (m.parent_tool_use_id && m.type === 'stream_event') return;

    // Ход начался не из окна (сообщение пришло через Remote Control с телефона или claude.ai)
    if (!this.running && !m.parent_tool_use_id && (m.type === 'assistant' || m.type === 'stream_event')) {
      this.running = true;
      this.externalTurn = true; // по окончании окно перечитает сессию (см. ниже)
      this.clearIdle();
      this.manager.emitState(this);
    }

    const out = m.type === 'assistant' || m.type === 'user' ? { ...m, message: slimMessage(m.message) } : m;
    // Реплика пользователя, которую отправили не мы (с телефона через Remote Control) — окну её надо показать.
    // Только при включённом Remote Control: без него чужих реплик не бывает. И никогда — служебные
    // сообщения, которые CLI сам вставляет от имени пользователя (текст навыка после вызова Skill,
    // напоминания): у них isSynthetic / isMeta / sourceToolUseID. Раньше текст навыка claude-api
    // так и показался «твоим» сообщением.
    const synthetic = m.isSynthetic || m.isMeta || m.sourceToolUseID;
    if (m.type === 'user' && this.remote && !synthetic && !m.parent_tool_use_id && !m.isReplay && m.uuid && !this.sentUuids.has(m.uuid)) {
      const c = m.message?.content;
      const hasText = typeof c === 'string' ? !!c.trim() : Array.isArray(c) && c.some((b) => b?.type === 'text' && !String(b.text ?? '').startsWith('<'));
      if (hasText && !(Array.isArray(c) && c.some((b) => b?.type === 'tool_result'))) out.remote = true;
    }
    this.manager.emit({ kind: 'message', sessionId: this.sessionId, msg: out });
  }

  /** Отправить сообщение пользователя (content — строка или массив блоков text/image). */
  send(content) {
    this.clearIdle();
    this.running = true;
    // Свои сообщения помечаем uuid — чтобы отличать их от пришедших через Remote Control
    const uuid = crypto.randomUUID();
    this.sentUuids.add(uuid);
    this.input.push({ type: 'user', message: { role: 'user', content }, parent_tool_use_id: null, uuid });
    this.manager.emitState(this);
  }

  /**
   * Remote Control: сессию можно продолжить с телефона (приложение Claude) или на claude.ai/code.
   * Это тот же мост, что у `/remote-control` в терминале и переключателя в десктопе.
   * Пока он включён, процесс не закрывается по простою.
   */
  async setRemoteControl(enabled, name) {
    if (!this.alive) throw new Error(t('Процесс сессии не запущен'));
    const r = await this.q.enableRemoteControl(enabled, enabled ? name : undefined);
    this.remote = enabled ? { url: r?.session_url ?? r?.connect_url ?? '', id: r?.bridge_session_id ?? '', name } : null;
    if (enabled) this.clearIdle();
    else this.scheduleIdle();
    this.manager.emitState(this);
    return this.remote;
  }

  async interrupt() {
    try {
      await this.q?.interrupt();
    } catch (e) {
      this.manager.log('interrupt error: ' + e);
    }
  }

  async setPermissionMode(mode) {
    this.permissionMode = mode;
    if (this.alive) await this.q.setPermissionMode(mode).catch((e) => this.manager.log('setPermissionMode: ' + e));
    this.manager.emitState(this);
  }

  async setModel(model) {
    this.model = model;
    if (this.alive) await this.q.setModel(model === 'default' ? undefined : model).catch((e) => this.manager.log('setModel: ' + e));
    this.manager.emitState(this);
  }

  async setEffort(effort) {
    this.effort = effort;
    if (this.alive) await this.q.applyFlagSettings({ effortLevel: effort }).catch((e) => this.manager.log('setEffort: ' + e));
    this.manager.emitState(this);
  }

  /** Закрыть процесс: сначала мягко (конец ввода), через 4 с — принудительно. */
  async close() {
    this.clearIdle();
    if (!this.alive) return;
    this.closing = true; // выход процесса после этого — наш, не ошибка (см. pump)
    this.input.close();
    const timeout = new Promise((r) => setTimeout(r, 4000));
    await Promise.race([this.exited, timeout]);
    if (this.alive) {
      try {
        this.q.close();
      } catch {}
      await Promise.race([this.exited, new Promise((r) => setTimeout(r, 2000))]);
    }
  }

  scheduleIdle() {
    this.clearIdle();
    if (this.manager.activeSessionId === this.sessionId) return; // открытую в окне не трогаем
    if (this.remote) return; // включён Remote Control — сессию ждут с телефона
    this.idleTimer = setTimeout(() => {
      if (!this.running && !this.manager.hasPendingPermissions(this)) this.close();
    }, IDLE_CLOSE_MS);
  }

  clearIdle() {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = null;
  }

  state() {
    return {
      sessionId: this.sessionId,
      alive: this.alive,
      running: this.running,
      accountId: this.accountId,
      model: this.model,
      effort: this.effort,
      permissionMode: this.permissionMode,
      cwd: this.cwd,
      remoteUrl: this.remote?.url ?? null,
    };
  }
}

/** Диспетчер всех живых сессий. */
export class SessionManager {
  /**
   * @param {{ emit: (ev: any) => void, log: (s: string) => void, notify: (sessionId: string, result: any) => void }} hooks
   */
  constructor(hooks) {
    this.hooks = hooks;
    /** @type {Map<string, LiveSession>} */ this.live = new Map();
    /** @type {Map<string, { session: LiveSession, resolve: (r: any) => void, input: any, suggestions: any[], toolName: string }>} */
    this.pending = new Map();
    /** @type {string | null} */ this.activeSessionId = null;
    /** После «Отмотать сюда»: с какого сообщения продолжить при следующем запуске процесса */
    /** @type {Map<string, string>} */
    this.pendingResumeAt = new Map();
    /** Сообщения, которые ждут нужную связь: [{ p, queuedAt }] (в порядке отправки) */
    /** @type {{ p: any, queuedAt: number }[]} */
    this.netQueue = [];
    this.draining = false;
  }

  emit(ev) {
    this.hooks.emit(ev);
  }
  log(s) {
    this.hooks.log(s);
  }
  emitState(session) {
    this.emit({ kind: 'state', state: session.state() });
  }

  /** Состояния всех живых сессий — окно запрашивает их после перезагрузки. */
  states() {
    return [...this.live.values()].map((s) => s.state());
  }

  /** Ожидающие запросы разрешений (для восстановления окна после перезагрузки). */
  pendingList() {
    return [...this.pending.entries()].map(([requestId, p]) => ({ requestId, sessionId: p.session.sessionId, toolName: p.toolName, input: p.input, ...p.meta }));
  }

  /**
   * Отправка сообщения. Сначала — проверка связи: если Claude сейчас недоступен
   * (нет интернета, сеть переключается, страна выхода не та), сообщение встаёт
   * в очередь и уйдёт само, когда связь станет нужной и устойчивой.
   */
  async send(p) {
    const net = await ensureFresh();
    if (!net.ok || this.netQueue.length) return this.enqueue(p);
    return this.sendNow(p);
  }

  enqueue(p) {
    this.netQueue.push({ p, queuedAt: Date.now() });
    this.emitQueue();
    this.drainQueue();
    return { queued: true, reason: netProblemText() || t('Жду связь с Claude') };
  }

  emitQueue() {
    this.emit({ kind: 'queue', items: this.queueList() });
  }

  queueList() {
    return this.netQueue.map((q) => ({ sessionId: q.p.sessionId, localId: q.p.localId, queuedAt: q.queuedAt }));
  }

  /** Связь вернулась — отправляем очередь по порядку. */
  async drainQueue() {
    if (this.draining) return;
    this.draining = true;
    try {
      while (this.netQueue.length) {
        await waitOnline();
        const item = this.netQueue.shift();
        if (!item) break;
        // Всё, что ждало связь для этой же сессии, уходит вместе с первым — одним сообщением
        // (как очередь «пока Claude отвечает»): содержимое склеиваем по порядку
        const same = this.netQueue.filter((q) => q.p.sessionId === item.p.sessionId);
        this.netQueue = this.netQueue.filter((q) => q.p.sessionId !== item.p.sessionId);
        this.emitQueue();
        const p = same.length ? { ...item.p, content: [item.p.content, ...same.map((q) => q.p.content)].flatMap((c) => (Array.isArray(c) ? c : [{ type: 'text', text: String(c) }])) } : item.p;
        const r = await this.sendNow(p).catch((e) => ({ error: String(e?.message ?? e) }));
        for (const q of [item, ...same]) this.emit({ kind: 'queue-sent', sessionId: q.p.sessionId, localId: q.p.localId, result: r });
      }
    } finally {
      this.draining = false;
    }
  }

  /** Убрать сообщение из очереди (кнопка «Не отправлять»). */
  cancelQueued(localId) {
    const before = this.netQueue.length;
    this.netQueue = this.netQueue.filter((q) => q.p.localId !== localId);
    if (this.netQueue.length !== before) this.emitQueue();
    return before !== this.netQueue.length;
  }

  /**
   * Отправка без проверки связи. Если процесса нет — запускаем (новая сессия или resume).
   * Если выбран другой аккаунт или папка — перезапускаем процесс с resume под новым аккаунтом.
   * @returns {Promise<{ ok: true, sessionId: string } | { busy: { pid: number, where: string }[] } | { error: string }>}
   */
  async sendNow(p) {
    const r = await this.ensureLive(p);
    if (!('session' in r)) return r;
    r.session.send(p.content);
    return { ok: true, sessionId: r.session.sessionId };
  }

  /**
   * Включить/выключить Remote Control у сессии. Если процесса нет — запускаем его
   * (resume) без сообщения: сессия просто ждёт, пока напишут с телефона или из окна.
   * @returns {Promise<{ url: string } | { off: true } | { busy: any[] } | { error: string }>}
   */
  async remoteControl(p, enabled, name) {
    if (!enabled) {
      const s = this.live.get(p.sessionId);
      if (s?.alive && s.remote) await s.setRemoteControl(false);
      return { off: true };
    }
    const net = await ensureFresh();
    if (!net.ok) return { error: netProblemText() || t('Нет связи с Claude') };
    const r = await this.ensureLive(p);
    if (!('session' in r)) return r;
    try {
      const rc = await r.session.setRemoteControl(true, name);
      return { url: rc?.url ?? '' };
    } catch (e) {
      return { error: t('Не удалось включить Remote Control: {error}', { error: String(/** @type {any} */ (e)?.message ?? e) }) };
    }
  }

  /**
   * Живой процесс сессии: существующий или новый (новая сессия или resume).
   * Если выбран другой аккаунт или папка — перезапуск с resume под новым аккаунтом.
   * @returns {Promise<{ session: LiveSession } | { busy: { pid: number, where: string }[] } | { error: string }>}
   */
  async ensureLive(p) {
    let session = this.live.get(p.sessionId);
    const accountId = getAccount(p.accountId).id;

    // Смена аккаунта (или папки) — нужен новый процесс. Был включён Remote Control — включим
    // его снова уже под новым аккаунтом (мост привязан к аккаунту процесса: на телефоне сессия
    // появится в приложении, где вошёл этот аккаунт)
    /** @type {string | null} */
    let carryRemote = null;
    // Идёт ответ — не обрываем его: сообщение уходит в тот же процесс (со старого аккаунта),
    // а аккаунт сменится со следующего сообщения, когда ход закончится
    if (session && session.alive && session.running && (session.accountId !== accountId || (p.cwd && session.cwd !== p.cwd))) return { session };
    if (session && session.alive && (session.accountId !== accountId || (p.cwd && session.cwd !== p.cwd))) {
      if (session.remote) carryRemote = session.remote.name ?? '';
      await session.close();
      session = undefined;
    }

    if (!session || !session.alive) {
      // Перед продолжением старой сессии проверяем, не держит ли её десктоп/терминал
      if (!p.isNew && !p.force) {
        const holders = await findSessionHolders(p.sessionId);
        if (holders.length) return { busy: holders };
      }
      session = new LiveSession(this, {
        sessionId: p.sessionId,
        isNew: !!p.isNew,
        cwd: p.cwd || HOME,
        accountId,
        model: p.model,
        effort: p.effort,
        permissionMode: p.permissionMode,
        resumeAt: this.pendingResumeAt.get(p.sessionId),
      });
      this.live.set(session.sessionId, session);
      try {
        await session.start();
        this.pendingResumeAt.delete(p.sessionId);
        if (carryRemote !== null) {
          try {
            await session.setRemoteControl(true, carryRemote || undefined);
          } catch (e) {
            this.log('remote control after account switch failed: ' + e);
          }
        }
      } catch (e) {
        this.live.delete(session.sessionId);
        const msg = String(/** @type {any} */ (e)?.message ?? e);
        // Ошибки входа из auth.mjs — на языке интерфейса: узнаём и русский, и английский текст
        if (/залогинен|войди|not logged in|log in/i.test(msg)) this.emit({ kind: 'auth-error', accountId, sessionId: p.sessionId, error: msg });
        return { error: msg };
      }
    } else {
      // Процесс уже жив: модель и effort берём из текущего выбора (вдруг поменяли «по умолчанию»).
      // Режим разрешений не трогаем: Claude мог сам перейти в план, а после плана режим меняется.
      if (p.model && p.model !== session.model) await session.setModel(p.model);
      if (p.effort && p.effort !== session.effort) await session.setEffort(p.effort);
    }
    return { session };
  }

  get(sessionId) {
    return this.live.get(sessionId);
  }

  /**
   * «Отмотать сюда» (как Esc Esc в терминале): вернуть переписку и/или файлы к моменту
   * перед сообщением target. Переписка: процесс закрывается, следующий запуск продолжит
   * с сообщения parent (resumeSessionAt), а отмотанная ветка больше не показывается.
   * Файлы: откат по контрольным точкам (rewindFiles) — правки после этого сообщения отменяются.
   * @param {any} p данные сессии (как при отправке, без текста)
   * @param {'conversation' | 'files' | 'both'} mode
   */
  async rewind(p, target, parent, mode) {
    const cur = this.live.get(p.sessionId);
    if (cur?.running) return { error: t('Сначала останови ответ (Esc), потом отматывай') };
    let files = null;
    if (mode === 'files' || mode === 'both') {
      const r = await this.ensureLive({ ...p, force: true });
      if (!('session' in r)) return r;
      try {
        files = await r.session.q.rewindFiles(target);
        if (files && files.canRewind === false) return { error: t('Файлы не откатить: {error}', { error: files.error ?? t('нет контрольной точки для этого сообщения') }) };
      } catch (e) {
        return { error: t('Файлы не откатить: {error}', { error: String(/** @type {any} */ (e)?.message ?? e) }) };
      }
    }
    if (mode === 'conversation' || mode === 'both') {
      if (!parent) return { error: t('Это первое сообщение сессии — для пустого разговора набери /clear'), files };
      await this.live.get(p.sessionId)?.close();
      this.pendingResumeAt.set(p.sessionId, parent);
      addHiddenBranch(p.sessionId, target);
    }
    return { ok: true, files };
  }

  async interrupt(sessionId) {
    await this.live.get(sessionId)?.interrupt();
  }

  /** Закрыть процесс сессии (освободить её для десктопа/терминала). */
  async stop(sessionId) {
    await this.live.get(sessionId)?.close();
  }

  async closeAll() {
    await Promise.all([...this.live.values()].map((s) => s.close()));
  }

  /** Какая сессия сейчас открыта в окне — её процесс не закрываем по простою. */
  setActive(sessionId) {
    const prev = this.activeSessionId;
    this.activeSessionId = sessionId;
    if (prev && prev !== sessionId) this.live.get(prev)?.scheduleIdle();
    this.live.get(sessionId ?? '')?.clearIdle();
  }

  /** CLI продолжил сессию в новом файле — переносим ключ и сообщаем окну. */
  moveSession(from, session) {
    this.live.delete(from);
    this.live.set(session.sessionId, session);
    if (this.activeSessionId === from) this.activeSessionId = session.sessionId;
    this.emit({ kind: 'moved', from, to: session.sessionId });
  }

  onExit(session) {
    if (this.live.get(session.sessionId) === session) this.live.delete(session.sessionId);
  }

  onTurnDone(session, result) {
    this.hooks.notify(session.sessionId, result);
  }

  /** После старта процесса: узнаём аккаунт, лимиты и список моделей (не мешая работе). */
  afterInit(session) {
    const q = session.q;
    const accountId = session.accountId;
    (async () => {
      // Почта/тариф — из файлов CLI; лимиты опрашивает UsagePoller (usage.mjs)
      try {
        const prof = readProfile(getAccount(accountId));
        if (prof.email) {
          setAccountInfo(accountId, prof);
          this.emit({ kind: 'account-info', accountId, info: getConfig().accountInfo[accountId] });
        }
      } catch {}
      try {
        // Slash-команды, которые понимает CLI (для подсказки при вводе «/»)
        const cmds = await q.supportedCommands();
        setCommands(cmds.map((c) => ({ name: c.name, description: c.description, hint: c.argumentHint })));
        this.emit({ kind: 'commands', commands: getConfig().commands });
      } catch {}
      try {
        const models = await q.supportedModels();
        setModels(models.map((m) => ({ value: m.value, displayName: m.displayName, description: m.description, efforts: m.supportedEffortLevels ?? [] })));
        this.emit({ kind: 'models', models: getConfig().models });
      } catch {}
    })();
  }

  // ───────────── Разрешения ─────────────

  /** Вызывается SDK, когда CLI спрашивает разрешение на инструмент. Ждём ответа из окна. */
  askPermission(session, toolName, input, options) {
    const requestId = crypto.randomUUID();
    return new Promise((resolve) => {
      const meta = {
        title: options.title,
        description: options.description,
        displayName: options.displayName,
        decisionReason: options.decisionReason,
        blockedPath: options.blockedPath,
        canAlwaysAllow: !!options.suggestions?.length && !options.suppressAlwaysAllowRule,
        defaultToNo: !!options.defaultToNo,
        toolUseID: options.toolUseID,
      };
      this.pending.set(requestId, { session, resolve, input, suggestions: options.suggestions ?? [], toolName, meta });
      // CLI отменил запрос (прервали ход) — убираем карточку
      options.signal?.addEventListener('abort', () => {
        if (this.pending.delete(requestId)) {
          resolve({ behavior: 'deny', message: 'Запрос отменён' });
          this.emit({ kind: 'permission-cancel', requestId, sessionId: session.sessionId });
        }
      });
      this.emit({ kind: 'permission', request: { requestId, sessionId: session.sessionId, toolName, input, ...meta } });
    });
  }

  /**
   * Ответ из окна.
   * @param {{ requestId: string, behavior: 'allow' | 'deny', always?: boolean, updatedInput?: any, message?: string, setMode?: string }} reply
   */
  async answerPermission(reply) {
    const p = this.pending.get(reply.requestId);
    if (!p) return;
    this.pending.delete(reply.requestId);
    if (reply.behavior === 'allow') {
      p.resolve({
        behavior: 'allow',
        updatedInput: reply.updatedInput ?? p.input,
        ...(reply.always && p.suggestions.length ? { updatedPermissions: p.suggestions } : {}),
      });
      // Например, после утверждения плана — переключить режим
      if (reply.setMode) await p.session.setPermissionMode(reply.setMode);
    } else {
      const message = reply.message?.trim();
      p.resolve(
        message
          ? { behavior: 'deny', message: 'Пользователь отклонил это действие и сказал: ' + message }
          : { behavior: 'deny', message: 'Пользователь отклонил это действие', interrupt: true },
      );
    }
    this.emit({ kind: 'permission-cancel', requestId: reply.requestId, sessionId: p.session.sessionId });
  }

  hasPendingPermissions(session) {
    for (const p of this.pending.values()) if (p.session === session) return true;
    return false;
  }

  cancelPermissionsFor(session) {
    for (const [id, p] of this.pending) {
      if (p.session !== session) continue;
      this.pending.delete(id);
      p.resolve({ behavior: 'deny', message: 'Сессия закрыта' });
      this.emit({ kind: 'permission-cancel', requestId: id, sessionId: session.sessionId });
    }
  }
}
