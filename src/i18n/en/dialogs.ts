// Английские переводы: dialogs (ключ — русская строка из кода, см. src/lib/i18n.ts).
const en: Record<string, string> = {
  // Аккаунты по API-ключу и сборка без входа через claude.ai
  'API-ключ Anthropic': 'Anthropic API key',
  'API-ключ sk-ant-api…': 'API key sk-ant-api…',
  'Ключ создаётся на console.anthropic.com: оплата по токенам, без лимитов подписки. Хранится зашифрованным средствами Windows.':
    'Create a key at console.anthropic.com: pay per token, no subscription limits. Stored encrypted by Windows.',
  'Вход через claude.ai (подписка Pro/Max) в эту сборку не входит — правила Anthropic не разрешают сторонним приложениям его предлагать. «Логин терминала» использует то, чем залогинен сам Claude Code (claude в терминале).':
    'Sign-in with claude.ai (Pro/Max subscription) is not part of this build — Anthropic’s rules don’t allow third-party apps to offer it. “Terminal login” uses whatever Claude Code itself is signed in with (claude in a terminal).',
  'Вход через claude.ai': 'Sign in with claude.ai',
  // ── Общее для окон ──
  'Закрыть': 'Close',
  'Отмена': 'Cancel',
  'Сохранить': 'Save',
  'Ок': 'OK',

  // ── Аккаунты и лимиты (AccountsDialog) ──
  'Аккаунты и лимиты': 'Accounts and limits',
  'Логин терминала — общий с claude в Warp': 'Terminal login — shared with claude in Warp',
  'Вход через браузер': 'Browser sign-in',
  'Токен setup-token (старый способ)': 'Setup-token token (legacy method)',
  'готово': 'done',
  'новый аккаунт': 'new account',
  'Вход выполнен:': 'Signed in:',
  'Не получилось войти': "Couldn't sign in",
  'Попробовать ещё раз': 'Try again',
  'Вход: {name}': 'Signing in: {name}',
  'В браузере открылась страница claude.ai — войди нужным аккаунтом (Google, почта) и нажми «Authorize».':
    'A claude.ai page has opened in your browser — sign in with the right account (Google, email) and click “Authorize”.',
  'Если там уже открыт другой аккаунт — переключись на нужный в меню claude.ai и обнови страницу входа.':
    'If another account is already signed in there, switch to the right one in the claude.ai menu and reload the sign-in page.',
  'Открыть страницу входа ещё раз': 'Open the sign-in page again',
  'Код со страницы (только если она его показала)': 'Code from the page (only if it showed one)',
  'Отправить код': 'Send code',
  'Аккаунт для новых сессий': 'Account for new sessions',
  'По умолчанию': 'Default',
  'Войти в этот аккаунт заново через браузер': 'Sign in to this account again in the browser',
  'Войти заново': 'Sign in again',
  'Точно удалить': 'Yes, delete',
  'Удалить аккаунт из приложения': 'Remove the account from the app',
  'Добавить аккаунт': 'Add account',
  'Вход как в обычном Claude Code: откроется браузер, войдёшь в claude.ai — и всё. Вход хранится в отдельной папке аккаунта (~/.claude-shell/accounts) и сам продлевается; примерно раз в месяц claude.ai просит войти заново — приложение напомнит заранее.':
    'Same sign-in as in regular Claude Code: a browser opens, you sign in to claude.ai, and that’s it. The sign-in is stored in a separate account folder (~/.claude-shell/accounts) and renews itself; about once a month claude.ai asks you to sign in again — the app will remind you in advance.',
  'Почта (необязательно — подставится на странице входа)': 'Email (optional — prefilled on the sign-in page)',
  'Войти через браузер': 'Sign in with browser',
  'Скрыть': 'Hide',
  'Старый способ: токен claude setup-token': 'Legacy method: claude setup-token token',
  'Название': 'Name',
  'Токен sk-ant-oat01-…': 'Token sk-ant-oat01-…',
  'Добавить': 'Add',

  // ── Переименование (RenameDialog) ──
  'Переименовать сессию': 'Rename session',

  // ── Сессия занята (BusyDialog) ──
  'Сессия открыта в другом месте': 'Session is open elsewhere',
  'Эту сессию сейчас держит другой процесс Claude:': 'This session is currently held by another Claude process:',
  'Если продолжить здесь, переписка может разойтись на две ветки. Лучше сначала архивировать сессию в десктопе (или выйти из неё в терминале, или':
    'If you continue here, the conversation may split into two branches. It’s better to archive the session in the desktop app first (or exit it in the terminal, or run',
  'для фоновой).': 'for a background one).',
  'Продолжить здесь': 'Continue here',

  // ── Задачи по расписанию (TasksDialog) ──
  'Задачи по расписанию': 'Scheduled tasks',
  'Пока нет задач. Например: каждое утро собирать сводку по проекту, раз в неделю чистить логи.':
    'No tasks yet. For example: put together a project summary every morning, or clean up logs once a week.',
  'Каждый день': 'Every day',
  'По будням': 'Weekdays',
  'Раз в неделю': 'Once a week',
  'Каждые N часов': 'Every N hours',
  'Воскресенье': 'Sunday',
  'Понедельник': 'Monday',
  'Вторник': 'Tuesday',
  'Среда': 'Wednesday',
  'Четверг': 'Thursday',
  'Пятница': 'Friday',
  'Суббота': 'Saturday',
  // «Каждые 3 ч» → «Every 3 hours» (число со словом подставляет tn)
  'Каждые {n}': 'Every {n}',
  // «Каждый день в 09:00» / «По будням в 09:00»
  '{when} в {time}': '{when} at {time}',
  'Следующий запуск {when}': 'Next run {when}',
  'Выключить': 'Disable',
  'Включить': 'Enable',
  'Запустить сейчас': 'Run now',
  'Изменить': 'Edit',
  'Удалить задачу': 'Delete task',
  'Новая задача': 'New task',
  'Задача': 'Task',
  'Например: утренняя сводка': 'For example: Morning summary',
  'Что сделать (сообщение Claude)': 'What to do (message to Claude)',
  'Папка': 'Folder',
  'Выбрать…': 'Choose…',
  'Когда': 'When',
  'День': 'Day',
  'Каждые, ч': 'Every, hours',
  'Время': 'Time',
  'Сессия': 'Session',
  'Новая каждый раз': 'New each time',
  'Продолжать одну и ту же': 'Continue the same one',
  'Аккаунт': 'Account',
  'Разрешения': 'Permissions',
  'Задача запускается, пока приложение открыто. Пропущенный запуск (приложение было закрыто) выполнится при следующем старте, если прошло не больше 12 часов. Если Claude спросит разрешение — придёт уведомление, и задача подождёт ответа.':
    'Tasks run while the app is open. A missed run (the app was closed) runs at the next start if no more than 12 hours have passed. If Claude asks for permission, you’ll get a notification and the task will wait for your answer.',
  'Всё равно здесь': 'Continue here anyway',
  'Закрыть сессию там и отправить здесь. Если там идёт ответ, он оборвётся': 'Close the session there and send here. A reply in progress there will be cut off',
  'Аккаунты и настройки': 'Accounts and settings',
  'Язык интерфейса': 'Interface language',
  'Аккаунты, лимиты и настройки': 'Accounts, limits and settings',
};

export default en;
