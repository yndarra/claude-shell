// Установка Claude Shell как отдельного приложения Windows.
//
// Зачем. Из папки разработки окно запускается как node_modules\electron\dist\electron.exe,
// а для Windows это программа «Electron»: так она подписана на панели задач, так её и
// закрепляет (и закреплённый значок потом запускает голый Electron без нашего кода).
// Свой exe с нашим именем, значком и описанием Windows считает самостоятельным приложением:
// его можно закрепить на панели задач и в «Пуске», он находится в поиске как «Claude Shell».
//
// Что делает:
//  1. Собирает Electron из node_modules в %LOCALAPPDATA%\Programs\Claude Shell. Файлы —
//     жёсткими ссылками: на диске ничего не дублируется (~320 МБ остаются общими).
//  2. electron.exe → «Claude Shell.exe» (настоящая копия, не ссылка) и прошивает в него
//     значок, название, описание и версию (rcedit — тот же, что у electron-packager).
//  3. resources\app — заглушка: package.json с именем «Claude Shell» и main.mjs, который
//     просто подключает electron\main.mjs из папки разработки. Код остаётся один: правки
//     подхватываются как раньше (плашка «Перезапустить»), переустанавливать не нужно.
//     Переустановка нужна только после обновления самого Electron (npm-пакет electron):
//     нативные модули (терминал) собраны под его версию.
//  4. Запускает «Claude Shell.exe --install-shortcut»: он пишет ярлык в «Пуске» на себя с тем
//     же AppUserModelID, что у окна (ClaudeShell), и сразу выходит. Открытое окно не трогает.
//
// Запуск: npm run install-app. Если установленный Claude Shell уже открыт — сначала закрыть
// его (файлы запущенного exe Windows заменить не даст). Окно из папки разработки не мешает.

import fs from 'node:fs';
import path from 'node:path';
import { spawnSync, execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import rcedit from 'rcedit';
import { INSTALL_DIR, INSTALLED_EXE, APP_USER_MODEL_ID } from '../electron/env.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC = path.join(ROOT, 'node_modules', 'electron', 'dist');
const EXE_NAME = path.basename(INSTALLED_EXE);
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const electronVersion = JSON.parse(fs.readFileSync(path.join(ROOT, 'node_modules', 'electron', 'package.json'), 'utf8')).version;

function fail(msg) {
  console.error('Ошибка: ' + msg);
  process.exit(1);
}

if (!fs.existsSync(path.join(SRC, 'electron.exe'))) fail('нет node_modules\\electron\\dist\\electron.exe — сначала npm install');
if (!fs.existsSync(path.join(ROOT, 'dist', 'index.html'))) fail('интерфейс не собран — сначала npm run build');

// Установленное приложение запущено? Его файлы заменить нельзя — просим закрыть.
// (tasklist пишет в кодировке консоли, но имя exe латиницей — для поиска хватает)
const running = execFileSync('tasklist', ['/FI', `IMAGENAME eq ${EXE_NAME}`, '/NH'], { encoding: 'latin1' });
if (running.toLowerCase().includes(EXE_NAME.toLowerCase())) fail(`закрой открытый ${EXE_NAME} и запусти установку снова`);

// Собираем рядом, во временной папке, и только потом подменяем старую установку целиком:
// если что-то пойдёт не так, рабочая версия останется как была.
const STAGE = INSTALL_DIR + '.new';
fs.rmSync(STAGE, { recursive: true, force: true });

let linked = 0;
let copied = 0;
/** Скопировать папку: файлы жёсткими ссылками (на другом диске — обычной копией). */
function mirror(from, to, skip) {
  fs.mkdirSync(to, { recursive: true });
  for (const e of fs.readdirSync(from, { withFileTypes: true })) {
    const rel = path.relative(SRC, path.join(from, e.name)).replace(/\\/g, '/');
    if (skip.has(rel)) continue;
    const a = path.join(from, e.name);
    const b = path.join(to, e.name);
    if (e.isDirectory()) mirror(a, b, skip);
    else {
      try {
        fs.linkSync(a, b);
        linked++;
      } catch {
        fs.copyFileSync(a, b);
        copied++;
      }
    }
  }
}

console.log(`Electron ${electronVersion} → ${INSTALL_DIR}`);
// electron.exe — отдельно (его меняем, ссылка испортила бы и оригинал);
// default_app.asar — «пустое» приложение Electron, у нас вместо него resources\app
mirror(SRC, STAGE, new Set(['electron.exe', 'resources/default_app.asar']));
const exe = path.join(STAGE, EXE_NAME);
fs.copyFileSync(path.join(SRC, 'electron.exe'), exe);

// Название, описание, значок и версия — то, что Windows показывает на панели задач,
// в «Пуске», в диспетчере задач и в свойствах файла
const version = /^\d+\.\d+\.\d+/.exec(pkg.version)?.[0] ?? '0.1.0';
await rcedit(exe, {
  icon: path.join(ROOT, 'assets', 'icon.ico'),
  'file-version': version,
  'product-version': version,
  'version-string': {
    FileDescription: 'Claude Shell',
    ProductName: 'Claude Shell',
    InternalFilename: 'Claude Shell',
    OriginalFilename: EXE_NAME,
    CompanyName: 'yndarra',
    LegalCopyright: '',
    Comments: `Оболочка над Claude Code (Electron ${electronVersion})`,
  },
});

// Заглушка приложения: весь код — в папке разработки
const appDir = path.join(STAGE, 'resources', 'app');
fs.mkdirSync(appDir, { recursive: true });
fs.writeFileSync(
  path.join(appDir, 'package.json'),
  JSON.stringify(
    {
      name: 'claude-shell',
      productName: 'Claude Shell',
      version: pkg.version,
      description: pkg.description,
      type: 'module',
      main: 'main.mjs',
      // Где живёт код (для справки; main.mjs ниже подключает его напрямую)
      shellRoot: ROOT,
      electronVersion,
    },
    null,
    2,
  ),
);
fs.writeFileSync(
  path.join(appDir, 'main.mjs'),
  [
    '// Установленный Claude Shell: здесь только переход к коду в папке разработки.',
    '// Файл создан scripts/install-app.mjs — правки делаются там, а не здесь.',
    '// Статический import выполняется до события ready, поэтому app.setPath и',
    '// AppUserModelID в electron/main.mjs успевают примениться вовремя.',
    `import ${JSON.stringify(pathToFileURL(path.join(ROOT, 'electron', 'main.mjs')).href)};`,
    '',
  ].join('\n'),
);

// Подмена: старая установка → в сторону, новая → на её место, старая — удаляется
const OLD = INSTALL_DIR + '.old';
fs.rmSync(OLD, { recursive: true, force: true });
if (fs.existsSync(INSTALL_DIR)) {
  try {
    fs.renameSync(INSTALL_DIR, OLD);
  } catch (e) {
    fs.rmSync(STAGE, { recursive: true, force: true });
    fail(`не удалось заменить старую установку (${e.code ?? e}) — закрой Claude Shell и попробуй снова`);
  }
}
fs.renameSync(STAGE, INSTALL_DIR);
fs.rmSync(OLD, { recursive: true, force: true });
console.log(`Файлов: ${linked} ссылками, ${copied} копиями; ${EXE_NAME} — со своим значком и названием`);

// Ярлык в «Пуске» пишет само приложение: у Electron есть запись AppUserModelID в ярлык
const r = spawnSync(INSTALLED_EXE, ['--install-shortcut'], { timeout: 60_000, encoding: 'utf8' });
if (r.status !== 0) fail(`ярлык в «Пуске» не записан (код ${r.status ?? r.error})`);
console.log(`Ярлык «Claude Shell» в «Пуске» ведёт на ${INSTALLED_EXE} (AppUserModelID ${APP_USER_MODEL_ID})`);
console.log('Готово. Закрепить: «Пуск» → Claude Shell → ПКМ → «Закрепить на начальном экране» / «на панели задач».');
