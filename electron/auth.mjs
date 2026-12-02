// Вход в аккаунты Claude и продление входа — только силами официального CLI.
//
// Виды аккаунтов:
//   • cli   — «Логин терминала»: тот же вход, что у `claude` в Warp (~/.claude/.credentials.json).
//             CLI сам продлевает его, как и в терминале.
//   • oauth — вход через браузер. У аккаунта своя папка ~/.claude-shell/accounts/<id>,
//             в ней `claude auth login` сохраняет вход (как отдельная установка Claude Code).
//             Сессии этого аккаунта работают с обычной ~/.claude (общие сессии, настройки,
//             плагины), а токен доступа получают через переменную CLAUDE_CODE_OAUTH_TOKEN.
//             Когда токен устаревает, CLI сам просит у приложения новый (getOAuthToken),
//             а приложение продлевает вход тем же CLI в папке аккаунта.
//   • token — старый способ: токен `claude setup-token` (живёт год, не продлевается).
//   • apikey — API-ключ Anthropic (console.anthropic.com): процесс получает его в
//             ANTHROPIC_API_KEY; лимитов подписки у такого аккаунта нет — оплата по токенам.
// Аккаунты oauth и token создаёт только необязательный модуль входа через claude.ai.
//
// Так приложение не реализует OAuth само: вход и продление делает официальный claude.exe.
import fs from 'node:fs';
import path from 'node:path';
import { query } from '@anthropic-ai/claude-agent-sdk';
import { safeStorage } from 'electron';
import { ACCOUNTS_DIR, HOME, buildChildEnv, cleanToken } from './env.mjs';
import { waitOnline } from './netguard.mjs';

/** Папка, где лежит вход аккаунта. */
export function accountDir(account) {
  return account.kind === 'oauth' ? path.join(ACCOUNTS_DIR, account.id) : path.join(HOME, '.claude');
}

/** CLAUDE_CONFIG_DIR для запуска CLI от имени аккаунта (для «Логина терминала» — по умолчанию). */
export function configDirFor(account) {
  return account.kind === 'oauth' ? accountDir(account) : undefined;
}

/** Сохранённый вход (accessToken, refreshToken, expiresAt, …) или null. */
export function readCreds(account) {
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(accountDir(account), '.credentials.json'), 'utf8'));
    return raw?.claudeAiOauth?.accessToken ? raw.claudeAiOauth : null;
  } catch {
    return null;
  }
}

/** Сведения об аккаунте из глобального конфига CLI (почта, имя, организация) + тариф. */
export function readProfile(account) {
  // У токена setup-token своих файлов нет — почту и тариф CLI про него не сообщает
  if (account.kind === 'token' || account.kind === 'apikey') return { loggedIn: !!account.tokenEnc, loginExpiresAt: null };
  // У «Логина терминала» глобальный конфиг лежит в ~/.claude.json, у остальных — в своей папке
  const file = account.kind === 'oauth' ? path.join(accountDir(account), '.claude.json') : path.join(HOME, '.claude.json');
  let oa = null;
  try {
    oa = JSON.parse(fs.readFileSync(file, 'utf8'))?.oauthAccount ?? null;
  } catch {}
  const creds = account.kind === 'token' ? null : readCreds(account);
  return {
    email: oa?.emailAddress,
    displayName: oa?.displayName,
    organization: oa?.organizationName,
    plan: creds?.subscriptionType,
    loggedIn: account.kind === 'token' ? !!account.tokenEnc : !!creds,
    // До какого времени вход проживёт без продления (refresh-токен)
    loginExpiresAt: creds?.refreshTokenExpiresAt ?? null,
  };
}

// Вход через браузер (`claude auth login --claudeai`) — в необязательном модуле
// electron/extras/claudeai-login.mjs (в публичный репозиторий не входит, см. README).

// ───────────── Продление входа ─────────────

/** Простой поток ввода для SDK, который ничего не присылает до закрытия. */
function idleInput() {
  let close = () => {};
  const closed = new Promise((r) => (close = () => r(undefined)));
  return {
    close,
    async *[Symbol.asyncIterator]() {
      await closed;
    },
  };
}

/**
 * Короткий запуск CLI от имени аккаунта без запроса к модели: CLI проверяет вход,
 * при необходимости продлевает его (и сохраняет новый токен), отдаёт сведения и лимиты.
 */
export async function touchAccount(account) {
  const input = idleInput();
  const q = query({
    prompt: /** @type {any} */ (input),
    options: { cwd: HOME, env: buildChildEnv(account.kind === 'token' ? cleanToken(decryptToken(account)) : null, configDirFor(account)), persistSession: false, settingSources: [] },
  });
  const drain = (async () => {
    try {
      for await (const _ of q);
    } catch {}
  })();
  try {
    await q.initializationResult();
    const info = await q.accountInfo().catch(() => null);
    const usage = await q.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET({ skipBehaviors: true }).catch(() => null);
    return { info, usage };
  } finally {
    input.close();
    try {
      q.close();
    } catch {}
    await Promise.race([drain, new Promise((r) => setTimeout(r, 3000))]);
  }
}

/** Одно продление на аккаунт за раз (параллельные просьбы ждут общее). */
const refreshLocks = new Map();

/**
 * Продлить вход аккаунта. force — даже если токен ещё не истёк (CLI отклонил его,
 * или refresh-токен скоро кончится). Для «Логина терминала» без force: CLI сам
 * продлит вход, если токен истёк (файл пользователя мы не трогаем).
 */
export function refreshLogin(account, { force = false, signal } = {}) {
  const key = account.id;
  if (refreshLocks.has(key)) return refreshLocks.get(key);
  const p = (async () => {
    await waitOnline(signal);
    const before = readCreds(account);
    if (!before) throw new Error('Аккаунт не залогинен — войди заново');
    if (force && account.kind === 'oauth') {
      // Помечаем токен истёкшим — CLI обменяет refresh-токен на новый вход
      const file = path.join(accountDir(account), '.credentials.json');
      const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
      raw.claudeAiOauth.expiresAt = 0;
      fs.writeFileSync(file + '.tmp', JSON.stringify(raw), 'utf8');
      fs.renameSync(file + '.tmp', file);
    }
    await touchAccount(account);
    const after = readCreds(account);
    if (!after || (after.expiresAt ?? 0) <= Date.now()) throw new Error('Не удалось продлить вход — войди в аккаунт заново');
    return after;
  })().finally(() => refreshLocks.delete(key));
  refreshLocks.set(key, p);
  return p;
}

// ───────────── Токены для процессов сессий ─────────────

export function decryptToken(account) {
  if (!account.tokenEnc) return null;
  return safeStorage.decryptString(Buffer.from(account.tokenEnc, 'base64'));
}

/**
 * Токен доступа, который отдаём процессу сессии (CLAUDE_CODE_OAUTH_TOKEN).
 * cli — null (CLI берёт вход из ~/.claude сам), token — токен setup-token,
 * oauth — свежий токен из папки аккаунта (продлеваем, если жить ему меньше minValidMs).
 */
export async function sessionToken(account, { minValidMs = 15 * 60 * 1000, signal } = {}) {
  if (account.kind === 'cli' || account.kind === 'apikey') return null;
  if (account.kind === 'token') return cleanToken(decryptToken(account));
  const c = readCreds(account);
  if (!c) throw new Error(`Аккаунт «${account.name}» не залогинен — войди через «Аккаунты»`);
  if ((c.expiresAt ?? 0) - Date.now() > minValidMs) return c.accessToken;
  return (await refreshLogin(account, { force: true, signal })).accessToken;
}

/**
 * Токен для запроса лимитов. Для «Логина терминала» читаем файл CLI (только чтение);
 * если токен истёк — даём CLI продлить вход самому.
 */
export async function usageToken(account) {
  if (account.kind === 'apikey') return null; // лимитов подписки у API-ключа нет
  if (account.kind === 'token') return cleanToken(decryptToken(account));
  let c = readCreds(account);
  if (!c) return null;
  if ((c.expiresAt ?? 0) - Date.now() < 60_000) c = await refreshLogin(account, { force: account.kind === 'oauth' });
  return c.accessToken;
}

/** API-ключ аккаунта (для ANTHROPIC_API_KEY процесса) или null. */
export function apiKeyFor(account) {
  return account?.kind === 'apikey' ? cleanToken(decryptToken(account)) : null;
}

/** Удалить папку входа аккаунта (при удалении аккаунта). */
export function removeAccountDir(account) {
  if (account.kind !== 'oauth') return;
  fs.rmSync(accountDir(account), { recursive: true, force: true });
}
