// Английские переводы: transcript (ключ — русская строка из кода, см. src/lib/i18n.ts).
// Лента сессии, карточка разрешения, панели файлов / браузера / терминала, Markdown, items.ts.
const en: Record<string, string> = {
  // ── Transcript.tsx: просмотр картинок ──
  'Предыдущая (←)': 'Previous (←)',
  'Следующая (→)': 'Next (→)',
  'Закрыть (Esc)': 'Close (Esc)',

  // ── Transcript.tsx: подпись пачки инструментов («Выполнено 5 команд, прочитано 2 файла…»).
  // Первая буква делается заглавной в коде, поэтому здесь со строчной
  'выполнена 1 команда': 'ran 1 command',
  'выполнено {n} {commands}': 'ran {n} {commands}',
  'прочитан 1 файл': 'read 1 file',
  'прочитано {n} {files}': 'read {n} {files}',
  'изменён 1 файл': 'edited 1 file',
  'изменено {n} {files}': 'edited {n} {files}',
  '{n} {requests} в сети': '{n} web {requests}',
  '{n} {actions} в браузере': '{n} browser {actions}',
  '{n} с ошибкой': '{n} failed',
  'Есть ошибки': 'Some calls failed',

  // ── Transcript.tsx: команда «!» ──
  'Без вывода': 'No output',
  'Без вывода · код {code}': 'No output · exit code {code}',

  // ── Transcript.tsx: действия под сообщениями ──
  'Ответвить отсюда (новая сессия с перепиской до этого сообщения)': 'Fork from here (new session with the conversation up to this message)',
  'Ответвить отсюда (новая сессия с перепиской до этого места)': 'Fork from here (new session with the conversation up to this point)',
  'Отмотать сюда (как Esc Esc в терминале)': 'Rewind to here (like Esc Esc in the terminal)',
  'Переписку и файлы': 'Conversation and files',
  'Только переписку': 'Conversation only',
  'Только файлы': 'Files only',
  'Изменить сообщение (переписка отмотается к нему)': 'Edit message (rewinds the conversation to it)',
  'Копировать': 'Copy',
  'Убрать из глав': 'Remove from chapters',
  'Закрепить как главу': 'Pin as chapter',
  'Остановить чтение': 'Stop reading',
  'Прочитать вслух': 'Read aloud',

  // ── Transcript.tsx: диффы, вывод инструментов, свёрнутые блоки ──
  '…ещё {n} {lines}': '…{n} more {lines}',
  'Показать всё ({lines})': 'Show all ({lines})',
  'Ошибка': 'Error',
  'Размышления': 'Thinking',
  'Сводка предыдущей части разговора': 'Summary of the earlier conversation',

  // ── Transcript.tsx: карточка артефакта и работа сабагента ──
  'Артефакт': 'Artifact',
  'Публикую…': 'Publishing…',
  'HTML-страница': 'HTML page',
  'HTML-страница · версия {version}': 'HTML page · version {version}',
  'Открыть': 'Open',
  'Загружаю работу агента…': 'Loading agent activity…',
  'Работа агента · {actions}': 'Agent activity · {actions}',

  // ── PermissionCard.tsx ──
  'Claude хочет: {tool}': 'Claude wants to use: {tool}',
  'Путь: {path}': 'Path: {path}',
  'Что Claude сделать иначе?': 'What should Claude do instead?',
  'Разрешить': 'Allow',
  'Разрешать всегда': 'Always allow',
  'Ответить иначе': 'Reply differently',
  'Отклонить': 'Deny',
  'Свой вариант…': 'Other…',
  'Ответить': 'Submit',
  'Пропустить': 'Skip',
  'План готов. Приступать?': 'Plan ready. Proceed?',
  'Что поправить в плане? (необязательно)': 'What should change in the plan? (optional)',
  'Да, правки без вопросов': 'Yes, auto-accept edits',
  'Да, но спрашивать': 'Yes, manually approve edits',
  // Уходит Claude как причина отказа, если пояснение не написали
  'Доработай план': 'Revise the plan',
  'Доработать': 'Keep planning',

  // ── FilesPanel.tsx ──
  '{n} Б': '{n} B',
  '{n} КБ': '{n} KB',
  '{n} МБ': '{n} MB',
  'Загружаю…': 'Loading…',
  'Пусто': 'Empty',
  'Изменения': 'Changes',
  'Папка': 'Folder',
  'Обновить': 'Refresh',
  'Закрыть панель': 'Close panel',
  'В этой сессии Claude пока не менял файлы': "Claude hasn't changed any files in this session yet",
  'Открыть файл': 'Open file',
  'Показать папку': 'Show in folder',
  'У сессии нет папки': 'This session has no folder',
  'Открыть в программе по умолчанию': 'Open in default app',
  'Закрыть': 'Close',
  '…[дальше не показано]': '…[rest not shown]',
  'Файл слишком большой для предпросмотра': 'File is too large to preview',
  'Двоичный файл': 'Binary file',

  // ── BrowserPanel.tsx ──
  'Назад': 'Back',
  'Вперёд': 'Forward',
  'Адрес или поиск': 'Address or search',
  'Артефакты': 'Artifacts',
  'Артефактов пока нет': 'No artifacts yet',
  'Открыть в обычном браузере': 'Open in external browser',
  'Введи адрес сверху — или попроси Claude открыть страницу': 'Enter an address above, or ask Claude to open a page',

  // ── TerminalPanel.tsx ──
  'Процесс завершён — нажми Enter, чтобы открыть заново': 'Process exited — press Enter to restart',
  'Терминал': 'Terminal',
  'Перезапустить терминал': 'Restart terminal',
  'Закрыть панель (терминал продолжит работать)': 'Close panel (the terminal keeps running)',

  // ── Markdown.tsx: подпись блока кода без языка (как названия языков — со строчной) ──
  'код': 'code',

  // ── items.ts: служебные пометки в ленте ──
  'событие': 'event',
  'Фоновая задача ({status}): {what}': 'Background task ({status}): {what}',
  'Фоновая задача: {what}': 'Background task: {what}',
  'Прервано': 'Interrupted',
  'Контекст сжат': 'Context compacted',
  'Ветка от более раннего сообщения — Claude не видел того, что выше': "Branched from an earlier message — Claude didn't see what's above",
  'Ход завершился с ошибкой': 'Turn ended with an error',
  'Не дошло до Claude: ответ остановили до начала. Скопируй и отправь снова.': "Didn't reach Claude: the reply was stopped before it began. Copy it and send again.",
};

export default en;
