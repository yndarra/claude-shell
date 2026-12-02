# Claude Shell

Приложение для Windows поверх [Claude Code](https://code.claude.com) в стиле вкладки Code десктопного Claude. Внутри работает официальный Claude Code CLI через [Agent SDK](https://code.claude.com/docs/en/agent-sdk/overview), у SDK свой `claude.exe`. Сессии — обычные сессии Claude Code в `~/.claude/projects`: одну и ту же переписку можно продолжать здесь, в терминале или в десктопе.

[English version](README.md)

> Неофициальный проект, не связан с Anthropic и не одобрен ею. «Claude» — товарный знак Anthropic.

## Возможности

- **Список сессий как в десктопе.** Закреплённые, свои группы и Recents. Ответвления висят под родителем. Перетаскивание с «фантомом» на месте, где сессия встанет, своя сортировка у каждой группы, переименование двойным кликом. Группы и закреплённые можно перенести из десктопного Claude.
- **Несколько аккаунтов, свой у каждой сессии.** Логин самого Claude Code и сколько угодно API-ключей Anthropic. При смене аккаунта процесс сессии перезапускается и продолжает ту же переписку с полной памятью.
- **Лимиты.** Кольца «5 часов» и «неделя» у аккаунтов с лимитами подписки, обновляются в фоне.
- **Страж связи.** Перед обращением к Claude приложение проверяет, что серверы доступны и выход в интернет идёт из поддерживаемой страны. Если нет — сообщения ждут в очереди и уходят сами, когда связь вернётся.
- **Переписка как в десктопе.** Пачки инструментов одной строкой («Выполнено 3 команды, изменён 1 файл») с превью картинок и просмотрщиком, действия под сообщениями (копировать, ответвить, глава, вслух, отмотать, изменить), Esc Esc — отмотка, боковой чат и цитата для выделенного текста, поиск Ctrl+F, очередь сообщений, пока Claude работает.
- **Панели.** Файлы (изменения сессии и дерево папки), терминал PowerShell, встроенный браузер, которым может управлять Claude, локальные артефакты (HTML-страницы, которые публикует Claude).
- **Remote Control.** Продолжить сессию с телефона (приложение Claude) или на claude.ai/code.
- **Автоматизация.** Автопродолжение после сброса лимита, задачи по расписанию.
- **Мелочи.** Черновики и очередь переживают перезапуск, место чтения не сбивается при изменении ширины окна, значки состояния как в десктопе (работает, ждёт тебя, готово, лимит, прервался).
- **Интерфейс на русском или английском** (кнопка в шапке боковой панели).

## Что нужно

- Windows 10 или 11.
- Node.js 20+ и npm.
- Одно из двух:
  - Claude Code, залогиненный на этом компьютере (`claude` в терминале) — Claude Shell использует его вход;
  - API-ключ Anthropic с [console.anthropic.com](https://console.anthropic.com).

## Запуск

```bash
npm install
node node_modules/electron/install.js   # новые версии npm не запускают install-скрипты
npm run build
npm start
```

`ClaudeShell.bat` при первом запуске сделает то же самое. Отдельное приложение со своим именем и значком, которое можно закрепить на панели задач и в «Пуске», ставит `npm run install-app`: появятся `%LOCALAPPDATA%\Programs\Claude Shell\Claude Shell.exe` и ярлык в «Пуске». Код остаётся в папке проекта, поэтому после правок переустанавливать не нужно. Переустановка нужна только после обновления пакета `electron`.

После правок интерфейса — `npm run build`. Плашка в окне предложит перезагрузить окно или перезапустить приложение, если поменялся главный процесс. Для разработки с перезагрузкой на лету — `npm run dev`.

## Вход и правила Anthropic

Claude Shell никогда не спрашивает данные входа claude.ai. Он работает с:

- **логином терминала** — тем, чем залогинен сам Claude Code на этом компьютере;
- **аккаунтами по API-ключу** — ключи хранятся зашифрованными средствами Windows (Electron `safeStorage`).

Кнопки «Войти через claude.ai» нет намеренно. В документации Agent SDK Anthropic пишет: *«Unless previously approved, Anthropic does not allow third party developers to offer claude.ai login or rate limits for their products, including agents built on the Claude Agent SDK. Use the API key authentication methods described in the Quickstart instead.»* ([Agent SDK overview](https://code.claude.com/docs/en/agent-sdk/overview)) («Без предварительного одобрения Anthropic не разрешает сторонним разработчикам предлагать вход claude.ai или его лимиты в своих продуктах, включая агентов на Claude Agent SDK. Используйте вместо этого API-ключ».) См. также [Legal and compliance](https://code.claude.com/docs/en/legal-and-compliance).

Если вход через claude.ai нужен для личного использования, его можно добавить необязательным модулем (ниже). Соответствие такого использования правилам Anthropic — на тебе.

## Необязательные модули

Каждый `.mjs` в папке `electron/extras/` (она в `.gitignore`), который отдаёт `register(ctx)`, подключается при запуске:

```js
// electron/extras/my-module.mjs
export const features = { /* например, claudeaiLogin: true */ };

export function register(ctx) {
  // ctx: { handle, emit, getAccount, pollAccount, home, netEvent, log, testRun }
  //   handle(channel, fn) — обработчик IPC для окна
  //   emit(event)         — событие в окно
  //   netEvent()          — сообщить стражу связи, что сеть могла измениться
  return { cancelAll() { /* вызывается при выходе */ } };
}
```

Модуль входа через claude.ai объявляет `features = { claudeaiLogin: true }`. Тогда окно «Аккаунты» показывает раздел «Вход через claude.ai», который вызывает эти каналы IPC — модуль должен их обработать:

| Канал | Аргументы | Ответ |
|---|---|---|
| `cs:login-start` | `{ accountId?, email? }` | `{ loginId }`, дальше события `{ kind: 'login', loginId, url \| error \| done, accountId, email }` |
| `cs:login-code` | `loginId, code` | — |
| `cs:login-cancel` | `loginId` | — |
| `cs:account-add` | `name, token` | `{ id }` (аккаунт по токену `claude setup-token`) |

Созданные им аккаунты хранятся с `kind: 'oauth'` (отдельный `CLAUDE_CONFIG_DIR` в `~/.claude-shell/accounts/<id>`, см. `electron/auth.mjs`) или `kind: 'token'`. Сам вход лучше поручить официальному CLI, например `claude auth login --claudeai` с `CLAUDE_CONFIG_DIR` на папку аккаунта.

## Команды через «/»

Набери «/» — появится подсказка. Команды Claude Code (`/compact`, `/context`, `/usage`, `/mcp`, навыки и команды плагинов) уходят в CLI и выполняются там. Свои команды приложения: `/remote-control [название | off]`, `/rename [название]`, `/clear`, `/model`, `/effort`, `/status`, `/export`, `/resume`, `/memory`, `/exit`, `/login`, `/help`.

## Проверка

- `electron . --selftest=<папка>` — живой цикл на Haiku (новая сессия, разрешение, ответ, resume, Remote Control, отмотка, браузер и артефакт, режим «Авто»). Журнал — `~/.claude-shell/test.log`.
- `electron . --show --capture=<png> --eval-file=<js> --quit-after-capture` — снимок окна и проверка по DOM. Проверочные запуски не пишут конфиг.
- `electron . --show --lang=en` — английский интерфейс без смены сохранённого языка.
- `scripts/align/` — пиксельная проверка, что иконки стоят ровно по середине цифр соседнего текста.

## Лицензия

[MIT](LICENSE)
