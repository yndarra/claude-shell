// Английские переводы: sidebar (ключ — русская строка из кода, см. src/lib/i18n.ts).
// Файлы: Sidebar.tsx, Composer.tsx, SideChat.tsx, Limits.tsx (в Menu.tsx своих строк нет).
const en: Record<string, string> = {
  'Очистить поиск (Esc)': 'Clear search (Esc)',
  'Язык интерфейса: русский. Нажми — переключить на английский': 'Interface language: English. Click to switch to Russian',
  // ───────────── Sidebar.tsx ─────────────
  // Сортировка раздела (меню по правому клику на заголовке)
  'Свободная (перетаскиванием)': 'Manual (drag and drop)',
  'По времени: новые сверху': 'By date: newest first',
  'По времени: старые сверху': 'By date: oldest first',
  'По алфавиту: А → Я': 'Alphabetical: A → Z',
  'По алфавиту: Я → А': 'Alphabetical: Z → A',
  'Сортировка: {mode}': 'Sort: {mode}',

  // Подсказка строки сессии и кнопка веток
  'Папка: {name}': 'Folder: {name}',
  'Изменена: {when}': 'Modified: {when}',
  'Двойной клик — переименовать': 'Double-click to rename',
  'Показать ветки ({n})': 'Show forks ({n})',
  'Свернуть ветки': 'Collapse forks',
  'Открыта в другой программе: {where}': 'Open in another program: {where}',
  // Где ещё открыта сессия (строки приходят из главного процесса, describeHolder в electron/sessions.mjs)
  'Фоновая сессия терминала (claude --bg)': 'Background terminal session (claude --bg)',
  'Десктоп Claude': 'Claude desktop app',
  'Терминал (Warp)': 'Terminal (Warp)',
  'Другой процесс claude.exe': 'Another claude.exe process',

  // Заголовки разделов и пустые разделы
  'Двойной клик — переименовать, перетащи — переставить': 'Double-click to rename, drag to reorder',
  'Перетащи сюда, чтобы закрепить': 'Drag here to pin',
  'Сессий без группы нет': 'No ungrouped sessions',
  'Перетащи сюда сессию': 'Drag a session here',

  // Верх панели, поиск, архив
  'Потяни, чтобы изменить ширину': 'Drag to resize',
  'Скрыть панель (Ctrl+B)': 'Hide sidebar (Ctrl+B)',
  'Новая сессия (Ctrl+N)': 'New session (Ctrl+N)',
  'Новая сессия': 'New session',
  'Поиск сессий': 'Search sessions',
  'Новая группа': 'New group',
  'Задачи по расписанию': 'Scheduled tasks',
  'Ничего не найдено': 'No results',
  'Архив': 'Archive',
  'Архив пуст': 'Archive is empty',
  'Назад к сессиям': 'Back to sessions',
  'Архив ({n})': 'Archive ({n})',

  // Низ панели: связь и аккаунты
  'Сообщения подождут и уйдут сами, когда связь вернётся': 'Messages will wait and send automatically once the connection is back',
  'Выход из страны {country} — Claude ждёт': 'Exit IP in {country} — Claude is waiting',
  'Нет связи с Claude — ждём': 'No connection to Claude — waiting',
  'Аккаунты и лимиты': 'Accounts and limits',

  // Меню раздела
  'Переименовать': 'Rename',
  'Поднять выше': 'Move up',
  'Опустить ниже': 'Move down',
  'Новая группа…': 'New group…',
  'Взять группы из десктопа': 'Import groups from desktop app',
  'Удалить группу (сессии уйдут в Recents)': 'Delete group (sessions move to Recents)',

  // Значки состояния сессии
  'Claude работает': 'Claude is working',
  'Ожидает тебя: разрешение или вопрос': 'Waiting for you: permission or question',
  'Готово — есть что посмотреть или ответить': 'Done — something to review or reply to',
  'Claude закончил (не прочитано)': 'Claude finished (unread)',
  'Ответ завершился ошибкой': 'Response ended with an error',
  'Лимит аккаунта кончился': 'Account limit reached',
  'Ответ прервался: приложение закрыли или перезапустили, пока Claude работал': 'Response interrupted: the app was closed or restarted while Claude was working',
  'Есть черновик': 'Unsent draft',
  'Сообщение ждёт связь с Claude': 'Message is waiting for a connection to Claude',
  'Лимит кончился — продолжу сам после сброса': 'Limit reached — will continue automatically after reset',
  'В этой сессии идёт задача по расписанию': 'A scheduled task runs in this session',

  // Меню сессии
  'Открепить': 'Unpin',
  'Закрепить': 'Pin',
  'Ответвить (форк)': 'Fork',
  'Выключить Remote Control': 'Turn off Remote Control',
  'Remote Control (продолжить с телефона)': 'Remote Control (continue on phone)',
  'В новую группу…': 'Move to new group…',
  'Убрать из группы': 'Remove from group',
  'Открыть папку': 'Open folder',
  'Копировать id сессии': 'Copy session ID',
  'Копировать команду для Warp': 'Copy command for Warp',
  'Освободить (закрыть процесс)': 'Release (close process)',
  'Вернуть из архива': 'Unarchive',
  'В архив': 'Archive',
  'Удалить…': 'Delete…',

  // ───────────── Composer.tsx ─────────────
  // Чип папки и его меню
  'Папка': 'Folder',
  'Поиск папок': 'Search folders',
  'Папка этой сессии': "This session's folder",
  'Этот компьютер': 'This computer',
  'Ничего не нашлось': 'No matches',
  'Выбрать папку…': 'Choose folder…',
  'Открыть в проводнике': 'Show in Explorer',
  'Копировать путь': 'Copy path',
  'У начатой сессии папку не сменить — для другой папки начни новую сессию': "A started session's folder can't be changed — start a new session to use another folder",

  // Поле ввода
  'Команда оболочки — выполнится в папке сессии, вывод увидит Claude со следующим сообщением': 'Shell command — runs in the session folder; Claude will see the output with your next message',
  'Убрать': 'Remove',
  'Остановить (Esc)': 'Stop (Esc)',
  'В очередь (Enter)': 'Queue (Enter)',
  'Отправить (Enter)': 'Send (Enter)',

  // Строка чипов
  'Прикрепить картинку': 'Attach image',
  'Аккаунт, с которого идут сообщения': 'Account used to send messages',
  'Аккаунт': 'Account',
  'Управление аккаунтами…': 'Manage accounts…',
  'Режим разрешений (Shift+Tab)': 'Permission mode (Shift+Tab)',
  'Модель': 'Model',
  'По умолчанию': 'Default',
  'Глубина размышлений (effort)': 'Thinking effort',

  // ───────────── SideChat.tsx ─────────────
  'Боковой чат': 'Side chat',
  'Открыть ветку целиком в окне': 'Open the full fork in the main view',
  'Закрыть (ветка останется в списке сессий)': 'Close (the fork stays in the session list)',
  'Спроси о выделенном — ответ останется здесь и не попадёт в основную переписку. Claude видит всё, что было до этого места.':
    "Ask about the selection — the answer stays here and won't end up in the main conversation. Claude sees everything up to this point.",
  'Работаю…': 'Working…',
  'Вопрос о выделенном…': 'Ask about the selection…',

  // ───────────── Limits.tsx ─────────────
  'Сброс через {left} ({at})': 'Resets in {left} ({at})',
  'Окно не начато': 'Window not started',
  '5 часов': '5 hours',
  'Неделя': 'Week',
  'Opus, неделя': 'Opus, week',
  'Sonnet, неделя': 'Sonnet, week',
  'Неделя ушла на: {list}': 'Weekly usage: {list}',
  'Доп. использование: включено{pct}': 'Extra usage: on{pct}',
  'Доп. использование: выключено': 'Extra usage: off',
  'Вход действует ещё {left}': 'Login expires in {left}',
  'Войти заново': 'Log in again',
  'Не залогинен': 'Not logged in',
  'Войти': 'Log in',
  'Обновляю…': 'Updating…',
  'Обновлено {ago}': 'Updated {ago}',
  'Обновить сейчас': 'Refresh now',
  'Лимиты — нажми для подробностей': 'Limits — click for details',
  'Открыть на этом месте': 'Open at this place',
  'Ты': 'You',
  'Совпадений в переписке: {n}': 'Matches in the conversation: {n}',
  'Совпадений: {n}': 'Matches: {n}',
  'В тексте сессий': 'In session text',
  'Показать ещё ({n})': 'Show more ({n})',
  'Глубже: команды, выводы, размышления': 'Deeper: commands, outputs, thinking',
  'Глубже: ещё {n} — в командах, выводах, размышлениях': 'Deeper: {n} more — in commands, outputs, thinking',
  'Ищу в тексте сессий…': 'Searching session text…',
  'Не удалось искать по тексту: {error}': "Couldn't search the text: {error}",
  'Субагент': 'Subagent',
  'Инструменты': 'Tools',
  'Служебное': 'Internal',
  'Пометить непрочитанным': 'Mark as unread',
  'Пометить прочитанным': 'Mark as read',
  'Чат': 'Chat',
  'Чаты claude.ai прямо в окне': 'claude.ai chats right in the window',
  'Сессии Claude Code': 'Claude Code sessions',
  'Аккаунт claude.ai': 'claude.ai account',
  'У каждого аккаунта приложения свой вход на claude.ai — первый раз войди на странице справа.': 'Each app account has its own claude.ai sign-in — sign in on the page on the right the first time.',
  'Чат — claude.ai прямо в окне': 'Chat — claude.ai right in the window',
  'Code — сессии Claude Code': 'Code — Claude Code sessions',
  'Задачи, плагины, новая группа': 'Tasks, plugins, new group',
  'Показать все аккаунты': 'Show all accounts',
  'Оставить только основной аккаунт': 'Show only the main account',
};

export default en;
