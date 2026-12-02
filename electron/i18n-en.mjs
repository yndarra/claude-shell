// Английские переводы сообщений главного процесса: { 'русская строка': 'English string' }.
// Подстановки {имя} в переводе должны совпадать с русской строкой. См. electron/i18n.mjs.

/** @type {Record<string, string>} */
export const EN = {
  // Уведомления Windows
  'Claude ответил': 'Claude replied',
  'Claude: ошибка': 'Claude: error',
  'Сессия': 'Session',
  'Аккаунт': 'Account',

  // Связь (netguard.mjs)
  'Выход в интернет из страны {country}: Claude оттуда недоступен': 'Your internet exit is in {country}: Claude is not available from there',
  'Нет связи с серверами Claude': 'No connection to Claude servers',
  'Нет связи с Claude': 'No connection to Claude',
  'Жду связь с Claude': 'Waiting for a connection to Claude',
  'Нет связи с Claude — название придумать не получится': 'No connection to Claude — can’t generate a title',

  // Ошибки, которые окно показывает как есть
  'Процесс сессии не запущен': 'The session process is not running',
  'Дождись конца ответа или останови его, прежде чем менять аккаунт': 'Wait for the reply to finish or stop it before switching accounts',
  'Не удалось включить Remote Control: {error}': 'Couldn’t turn on Remote Control: {error}',
  'Не удалось придумать название': 'Couldn’t generate a title',
  'Сначала останови ответ (Esc), потом отматывай': 'Stop the reply first (Esc), then rewind',
  'Файлы не откатить: {error}': 'Can’t revert files: {error}',
  'нет контрольной точки для этого сообщения': 'no checkpoint for this message',
  'Это первое сообщение сессии — для пустого разговора набери /clear': 'This is the first message of the session — type /clear for an empty conversation',
  '{email} — это уже «{name}» (логин терминала)': '{email} is already “{name}” (terminal login)',
  'Не нашёл настроек десктопного Claude': 'Couldn’t find the Claude desktop settings',
};
