// Английские переводы: app (ключ — русская строка из кода, см. src/lib/i18n.ts).
const en: Record<string, string> = {
  'Аккаунты и вход': 'Accounts and sign-in',
  'Аккаунты': 'Accounts',
  // Поиск по переписке (FindBar.tsx)
  'Найти в переписке': 'Find in conversation',
  'Нет совпадений': 'No matches',
  'Предыдущее (Shift+Enter)': 'Previous (Shift+Enter)',
  'Следующее (Enter)': 'Next (Enter)',
  'Закрыть (Esc)': 'Close (Esc)',
  'Искать и в ранних ({n})': 'Also search earlier ({n})',
  'Продолжить с «{name}»': 'Continue with “{name}”',
  'Продолжить с другого аккаунта': 'Continue with another account',
  'Сессия продолжится с этого аккаунта: процесс перезапустится, переписка сохранится': 'The session continues on this account: the process restarts, the conversation is kept',
  // Команды приложения в меню «/» (подсказки к аргументам и описания)
  '[название | off]': '[name | off]',
  '[название]': '[name]',
  '[модель]': '[model]',
  'Продолжить сессию с телефона или claude.ai/code': 'Continue the session from your phone or claude.ai/code',
  'Переименовать сессию; без названия — придумает Claude': 'Rename the session; without a name, Claude comes up with one',
  'Новый разговор с пустым контекстом (старый остаётся в списке)': 'New conversation with an empty context (the old one stays in the list)',
  'Сменить модель': 'Switch model',
  'Глубина размышлений': 'Thinking depth',
  'Аккаунт, модель, режим, папка, id сессии': 'Account, model, mode, folder, session ID',
  'Сохранить переписку в файл .md': 'Save the conversation to a .md file',
  'Найти сессию в списке': 'Find a session in the list',
  'Открыть общий CLAUDE.md': 'Open the global CLAUDE.md',
  'Освободить сессию (закрыть процесс claude.exe)': 'Release the session (close the claude.exe process)',
  'Войти в аккаунт через браузер': 'Sign in to an account in the browser',
  'Список команд': 'List commands',

  // Окно «Отмотать к…»
  'Отмотать к…': 'Rewind to…',
  'Нет сообщений, к которым можно отмотать (новые появятся после перезагрузки сессии).':
    'No messages to rewind to (new ones will appear after the session reloads).',
  'Картинка': 'Image',
  'Отмена': 'Cancel',
  'Только файлы': 'Files only',
  'Только переписку': 'Conversation only',
  'Переписку и файлы': 'Conversation and files',

  // Ошибки и строки состояния в ленте
  'Не удалось прочитать сессию: {error}': "Couldn't read the session: {error}",
  'Готовлю: {tool}': 'Preparing: {tool}',
  'Сжимаю контекст…': 'Compacting context…',
  'Повтор запроса (попытка {n})…': 'Retrying request (attempt {n})…',
  'Новая сессия': 'New session',

  // Ответы на команды приложения (/rename, /help, /status, /model, /effort, /export, /exit)
  'Придумываю название…': 'Coming up with a title…',
  'Не удалось придумать название: {error}': "Couldn't come up with a title: {error}",
  'Сессия переименована: «{title}»': 'Session renamed: “{title}”',
  'Сначала открой сессию (или начни новую) — Remote Control включается для неё':
    'Open a session first (or start a new one) — Remote Control is turned on for a specific session',
  'Команды (набери «/» — появится подсказка):': 'Commands (type “/” to see suggestions):',
  'Аккаунт: {name}': 'Account: {name}',
  'Модель: {model} · effort: {effort} · режим: {mode}': 'Model: {model} · effort: {effort} · mode: {mode}',
  'Лимиты: 5 часов {h}%, неделя {w}%': 'Limits: 5-hour {h}%, weekly {w}%',
  'Папка: {cwd}': 'Folder: {cwd}',
  'Сессия: {id}': 'Session: {id}',
  '(процесс запущен)': '(process running)',
  'Remote Control включён': 'Remote Control on',
  'Модели: {list}. Пример: /model opus': 'Models: {list}. Example: /model opus',
  'Модель: {name}': 'Model: {name}',
  'Уровни: {list}. Пример: /effort high': 'Levels: {list}. Example: /effort high',
  'Я': 'Me',
  'Сохранено: {file}': 'Saved: {file}',
  'Процесс сессии закрыт — её можно продолжить здесь, в десктопе или в терминале':
    'Session process closed — you can continue it here, in the desktop app or in the terminal',

  // Remote Control
  'Remote Control выключен': 'Remote Control off',
  'Включаю Remote Control…': 'Turning on Remote Control…',
  'Сессию сейчас держит: {where}. Если включить Remote Control здесь, переписка может разойтись. Всё равно включить?':
    'This session is currently open in: {where}. If you turn on Remote Control here, the conversation may diverge. Turn it on anyway?',
  'Remote Control включён: продолжай с телефона (приложение Claude → Code) или по ссылке {url}':
    'Remote Control is on: continue from your phone (Claude app → Code) or via the link {url}',

  // Ответвление и откат
  'Не удалось ответвить: {error}': "Couldn't fork the session: {error}",
  'Сначала останови ответ (Esc), потом отматывай': 'Stop the response first (Esc), then rewind',
  'Файлы откачены ({n})': 'Files reverted ({n})',
  'Файлы откачены': 'Files reverted',
  'Отмотано, файлы откачены ({n}) — следующий ответ пойдёт отсюда, текст сообщения в поле ввода':
    'Rewound, files reverted ({n}) — the next response will continue from here; the message text is back in the input box',
  'Отмотано — следующий ответ пойдёт отсюда, текст сообщения в поле ввода':
    'Rewound — the next response will continue from here; the message text is back in the input box',

  // Боковой чат и главы
  'Боковой чат: {text}': 'Side chat: {text}',
  'Не удалось открыть боковой чат: {error}': "Couldn't open the side chat: {error}",
  'Глава': 'Chapter',

  // Поле ввода
  'Ответить Claude…': 'Reply to Claude…',
  'Опиши задачу…': 'Describe a task…',

  // Плашки над полем ввода
  'Remote Control включён — продолжай с телефона (приложение Claude → Code) или в браузере.':
    'Remote Control is on — continue from your phone (Claude app → Code) or in the browser.',
  'Открыть': 'Open',
  'Копировать ссылку': 'Copy link',
  'Выключить': 'Turn off',
  'Лимит кончился. Продолжу сам {when}.': "Limit reached. I'll continue {when}.",
  'Лимит кончился. Продолжу сам после сброса.': "Limit reached. I'll continue after the reset.",
  'Не продолжать': "Don't continue",
  'Лимит кончился.': 'Limit reached.',
  'Всегда продолжать сам': 'Always continue automatically',
  'Продолжить самому после сброса': 'Continue automatically after reset',
  'Выход в интернет из страны {country} — Claude оттуда недоступен.': "Your internet connection goes out through {country} — Claude isn't available from there.",
  'Нет связи с серверами Claude.': 'No connection to Claude servers.',
  'Сообщения подождут и уйдут сами, когда связь вернётся.': 'Messages will wait and send automatically once the connection is back.',
  'Проверить': 'Check',
  'Сообщение ждёт связь с Claude…': 'Message is waiting for a connection to Claude…',
  'Не отправлять': "Don't send",
  'Аккаунт «{name}» не залогинен или вход истёк.': 'Account “{name}” is not signed in or the sign-in has expired.',
  'Войти через браузер': 'Sign in with browser',
  'Скрыть': 'Dismiss',
  'Вход «{name}» истекает {when}.': 'Sign-in for “{name}” expires {when}.',
  'Войти заново': 'Sign in again',
  'Следующее сообщение уйдёт с аккаунта «{name}» — процесс перезапустится, переписка сохранится.':
    'The next message will be sent from the “{name}” account — the process will restart, the conversation will be kept.',
  'Ответ прервался: приложение закрыли или перезапустили, пока Claude работал.':
    'Response interrupted: the app was closed or restarted while Claude was working.',
  'Продолжить': 'Continue',
  'Сессия открыта: {where}. Если писать здесь, переписка может разойтись на две ветки.':
    'Session is open in: {where}. If you write here, the conversation may split into two branches.',

  // Импорт из десктопа (всплывающее сообщение)
  'Из десктопа: групп {groups}, сессий в группах {sessions}, закреплённых {pinned}':
    'Imported from the desktop app — groups: {groups}, sessions in groups: {sessions}, pinned: {pinned}',

  // Шапка окна
  'Показать панель (Ctrl+B)': 'Show sidebar (Ctrl+B)',
  'Переименовать': 'Rename',
  'Процесс claude.exe этой сессии запущен в приложении': "This session's claude.exe process is running in the app",
  'Закрыть процесс и освободить сессию для десктопа/терминала': 'Close the process and release the session for the desktop app/terminal',
  'Освободить': 'Release',
  'Главы этой сессии': 'Chapters in this session',
  'Главы · {n}': 'Chapters · {n}',
  'Терминал (PowerShell в папке сессии)': 'Terminal (PowerShell in the session folder)',
  'Файлы: изменения сессии и папка': 'Files: session changes and folder',
  'Браузер и артефакты': 'Browser and artifacts',

  // Обновление приложения
  'Приложение обновлено — нужен перезапуск.': 'App updated — restart required.',
  'Интерфейс обновлён.': 'Interface updated.',
  'Идущие ответы прервутся.': 'Responses in progress will be interrupted.',
  'Перезапустить': 'Restart',
  'Перезагрузить окно': 'Reload window',
  'Позже': 'Later',

  // Лента, строка состояния и очередь сообщений
  'Загружаю историю…': 'Loading history…',
  'Показать ранние ({n})': 'Show earlier ({n})',
  'Вниз': 'Scroll to bottom',
  'Размышляю': 'Thinking',
  'Пишу': 'Writing',
  'Работаю': 'Working',
  '{n} с': '{n}s',
  '· Esc — остановить': '· Esc to stop',
  'Картинки: {n}': 'Images: {n}',
  'Отправить это сообщение прямо сейчас, не дожидаясь конца ответа': 'Send this message right now without waiting for the response to finish',
  'Отправляю…': 'Sending…',
  'Отправить сейчас': 'Send now',
  'Вернуть в поле ввода': 'Move back to the input box',
  'Изменить': 'Edit',
  'Убрать из очереди': 'Remove from queue',

  // Страница новой сессии
  'Чем займёмся?': 'What are we working on?',
  'Папка: {folder} · Аккаунт: {account}': 'Folder: {folder} · Account: {account}',

  // Кнопки у выделенного текста
  'Цитировать': 'Quote',
  'Спросить в боковом чате': 'Ask in side chat',

  // Диалоги групп и удаления сессии
  'Новая группа': 'New group',
  'Переименовать группу': 'Rename group',
  'Удалить сессию?': 'Delete session?',
  'Удалить': 'Delete',
  '«{title}» пропадёт отовсюду: здесь, в десктопе и в': '“{title}” will be removed everywhere: here, in the desktop app and in',
  'Файл переписки уйдёт в Корзину Windows — оттуда его можно вернуть.':
    'The conversation file will go to the Windows Recycle Bin — you can restore it from there.',
  'Её ветки (форки) останутся отдельными сессиями.': 'Its branches (forks) will remain separate sessions.',
  'Не удалось удалить: {error}': "Couldn't delete: {error}",
  'Не удалось забрать сессию: {error}': "Couldn't take the session over: {error}",
  'Не удалось закрыть: {where}': "Couldn't close: {where}",
  'Закрыто: {where}. Сессия теперь только здесь': 'Closed: {where}. The session is now only here',
  'Забираю…': 'Taking over…',
  'Забрать сюда': 'Take over here',
  'Закрыть сессию в: {where} — и писать здесь без второй ветки. Если там идёт ответ, он оборвётся': 'Close the session in: {where} — and continue here without a second branch. A reply in progress there will be cut off',
  'Отменить': 'Undo',
  'Повторить': 'Redo',
  'Вырезать': 'Cut',
  'Вставить': 'Paste',
  'Выделить всё': 'Select all',
  'Копировать картинку': 'Copy image',
  'Открыть ссылку': 'Open link',
  'Нет сообщений, к которым можно отмотать.': 'No messages to rewind to.',
  'Сообщение ещё не записано в сессию — попробуй, когда Claude начнёт отвечать': "The message isn't in the session yet — try again once Claude starts replying",
  'Остановлено до ответа: Claude не получил это сообщение. Отправь его снова или нажми «Изменить».': "Stopped before a reply: Claude didn't get this message. Send it again or click Edit.",
  'Ответ остановлен': 'Response stopped',
  'Добавить картинку': 'Add an image',
  'Диктовка — голосовой ввод Windows (Win+H)': 'Dictation — Windows voice typing (Win+H)',
  'Новый чат': 'New chat',
  'Чаты': 'Chats',
  'Проекты': 'Projects',
  'Аккаунт claude.ai — выбирается в боковой панели': 'claude.ai account — pick it in the sidebar',
  'Загружаю claude.ai… Первый раз войди в аккаунт — вход запомнится для этого аккаунта приложения.': 'Loading claude.ai… Sign in the first time — it is remembered for this app account.',
  'Круг {n} — уйдёт, когда Claude ответит на сообщения выше': 'Round {n} — sent once Claude answers the messages above',
  'Перетащи, чтобы поменять порядок': 'Drag to reorder',
  'Вернуть в один круг с сообщениями выше': 'Put back into one round with the messages above',
  'Отправить отдельным кругом: когда Claude ответит на сообщения выше': 'Send as a separate round: after Claude answers the messages above',
  'Вместе': 'Together',
  'Отдельно': 'Separately',
  'Всё': 'All',
  'Названия': 'Titles',
  'Переписка': 'Conversation',
  'Команды и вывод': 'Commands & output',
  'Поиск по сессиям и переписке': 'Search sessions and conversations',
  'Эта папка': 'This folder',
  'Закреплённые': 'Pinned',
  'Ещё совпадений: {n}': 'More matches: {n}',
  'Сессий нет': 'No sessions',
  'Тип': 'Type',
  'Фильтры': 'Filters',
  'Действия': 'Actions',
  'Написать': 'Compose',
  'Поиск по сессиям и переписке (Ctrl+K)': 'Search sessions and conversations (Ctrl+K)',
  'Скрыть полосу сессии': 'Hide session rail',
  'Показать полосу сессии: твои сообщения на шкале у края ленты': 'Show session rail: your messages on a strip along the edge',
};

export default en;
