// Общие пути и подготовка окружения для запуска встроенного Claude Code CLI.
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

// Домашняя папка пользователя (C:\Users\<имя>)
export const HOME = os.homedir();

// Папка самого приложения: конфиг, логины аккаунтов, данные Chromium.
// Специально НЕ в %APPDATA%: если приложение запущено из-под десктопного Claude
// (MSIX), %APPDATA% подменяется, и конфиг «терялся» бы между запусками.
export const APP_DIR = path.join(HOME, '.claude-shell');

// Логины дополнительных аккаунтов: у каждого своя папка, как отдельная «установка»
// Claude Code (CLAUDE_CONFIG_DIR). Там CLI сам хранит и продлевает вход
// (.credentials.json) и сведения об аккаунте (.claude.json). Сессии, настройки,
// плагины там НЕ живут — процессы сессий работают с обычной ~/.claude.
export const ACCOUNTS_DIR = path.join(APP_DIR, 'accounts');

// Локальные артефакты (HTML-страницы, которые Claude «публикует» в окно).
export const ARTIFACTS_DIR = path.join(APP_DIR, 'artifacts');

// Установленное приложение (scripts/install-app.mjs): Electron под своим именем «Claude Shell.exe»
// со своим значком — его Windows даёт закрепить на панели задач и в «Пуске» как отдельную
// программу (голый electron.exe она считает программой «Electron»). Путь — от домашней папки,
// а не из %LOCALAPPDATA%: под десктопным Claude (MSIX) переменные окружения подменяются.
export const INSTALL_DIR = path.join(HOME, 'AppData', 'Local', 'Programs', 'Claude Shell');
export const INSTALLED_EXE = path.join(INSTALL_DIR, 'Claude Shell.exe');
// Один идентификатор у процесса, окна и ярлыка: по нему Windows связывает окно с закреплённым значком
export const APP_USER_MODEL_ID = 'ClaudeShell';

// Встроенный в SDK claude.exe: им же выполняем `claude auth login`.
const require = createRequire(import.meta.url);
export const CLI_EXE = path.join(path.dirname(require.resolve('@anthropic-ai/claude-agent-sdk-win32-x64/package.json')), 'claude.exe');

// Метка, под которой CLI записывает наши сессии в .jsonl (поле entrypoint).
// Нельзя оставить метку SDK (sdk-ts/sdk-cli): такие сессии терминальный /resume прячет.
// 'cli' тоже не подходит — в режиме --print CLI сам меняет её на 'sdk-cli'.
// Своя метка сохраняется как есть, и сессии видны в `claude --resume` в Warp (проверено).
export const ENTRYPOINT = 'claude-shell';

/**
 * Собирает окружение для дочернего процесса claude.exe.
 * Убираем все переменные CLAUDE* и ANTHROPIC* — если приложение запущено из
 * сессии десктопного Claude, там лежат его токен, id сессии, сокеты и т.п.,
 * и CLI ошибочно решил бы, что он дочерний процесс десктопа.
 * @param {string | null} oauthToken токен доступа аккаунта или null — тогда вход из ~/.claude
 * @param {string} [configDir] своя папка CLAUDE_CONFIG_DIR (только для входа/продления логина)
 */
export function buildChildEnv(oauthToken, configDir, apiKey) {
  /** @type {Record<string, string>} */
  const env = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value === undefined) continue;
    if (key === 'CLAUDECODE' || key.startsWith('CLAUDE_') || key.startsWith('ANTHROPIC_')) continue;
    // Переменные самого Electron дочернему CLI не нужны
    if (key.startsWith('ELECTRON_')) continue;
    env[key] = value;
  }
  env.CLAUDE_CODE_ENTRYPOINT = ENTRYPOINT;
  // Токен аккаунта перекрывает логин из ~/.claude/.credentials.json
  if (oauthToken) env.CLAUDE_CODE_OAUTH_TOKEN = oauthToken;
  // Аккаунт по API-ключу Anthropic (console.anthropic.com) — оплата по токенам, без подписки
  if (apiKey) env.ANTHROPIC_API_KEY = apiKey;
  if (configDir) env.CLAUDE_CONFIG_DIR = configDir;
  return env;
}

/** Токен из буфера часто вставляется с переносами строк и пробелами — убираем всё лишнее. */
export function cleanToken(token) {
  return String(token ?? '').replace(/\s+/g, '');
}
