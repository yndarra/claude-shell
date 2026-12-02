// Английские переводы: format (ключ — русская строка из кода, см. src/lib/i18n.ts).
const en: Record<string, string> = {
  // ── Относительное время: relTime / untilText (коротко, как в боковой панели) ──
  'Сейчас': 'Now',
  'сейчас': 'now',
  '{n} мин': '{n}m',
  '{n} ч': '{n}h',
  '{n} дн': '{n}d',
  'Вчера': 'Yesterday',

  // ── Группы по дате: dateBucket ──
  'Сегодня': 'Today',
  'Последние 7 дней': 'Previous 7 days',
  'Последние 30 дней': 'Previous 30 days',
  'Ранее': 'Older',

  // ── Когда сбросится лимит: resetText («в 21:00» → «at 9:00 PM») ──
  'в {time}': 'at {time}',

  // ── Время сообщения: timeAgo ──
  'только что': 'Just now',
  '{time} назад': '{time} ago',
  'вчера': 'Yesterday',

  // ── «Обновлено …»: agoText ──
  'нет данных': 'no data',
  '{n} с назад': '{n}s ago',
  '{n} мин назад': '{n}m ago',

  // ── Режимы разрешений: MODES ──
  'Спрашивать': 'Ask permissions',
  'Спрашивать разрешение на правки и команды': 'Ask before edits and commands',
  'Принимать правки': 'Accept edits',
  'Правки файлов без вопросов, команды — с вопросом': 'Edit files without asking, ask before commands',
  'План': 'Plan',
  'Сначала план, без изменений файлов': 'Plan first, no file changes',
  'Авто': 'Auto',
  'Классификатор сам решает, что можно': 'A classifier decides what is allowed',
  'Без ограничений': 'Bypass permissions',
  'Всё без вопросов — осторожно': 'Everything without asking — use with care',

  // ── Глубина размышлений: EFFORTS ──
  'Низкий': 'Low',
  'Средний': 'Medium',
  'Высокий': 'High',
  'Очень высокий': 'Extra high',
  'Максимум': 'Max',

  // ── Модель по умолчанию: FALLBACK_MODELS / modelLabel ──
  'По умолчанию': 'Default',

  // ── Имена инструментов: toolTitle ──
  'Команда': 'Command',
  'Чтение': 'Read',
  'Запись': 'Write',
  'Правка': 'Edit',
  'Правки': 'Edits',
  'Правка блокнота': 'Notebook edit',
  'Поиск файлов': 'Find files',
  'Поиск': 'Search',
  'Страница': 'Web page',
  'Поиск в сети': 'Web search',
  'Агент': 'Agent',
  'Навык': 'Skill',
  'Задачи': 'Tasks',
  'Задача': 'Task',
  'Вопрос': 'Question',
  'Загрузка инструментов': 'Loading tools',
  'Браузер · открыть': 'Browser · open',
  'Браузер · текст': 'Browser · text',
  'Браузер · ссылки': 'Browser · links',
  'Браузер · снимок': 'Browser · screenshot',
  'Браузер · клик': 'Browser · click',
  'Браузер · ввод': 'Browser · type',
  'Браузер · клавиша': 'Browser · key',
  'Браузер · прокрутка': 'Browser · scroll',
  'Браузер · назад': 'Browser · back',
  'Браузер · скрипт': 'Browser · script',
  'Артефакт': 'Artifact',
  'Артефакты': 'Artifacts',

  // ── Суть вызова: toolSubject (поиск по шаблону в папке) ──
  '«{pattern}» в {path}': '“{pattern}” in {path}',
  '«{pattern}»': '“{pattern}”',
};

export default en;
