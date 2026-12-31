// Мост между окном и главным процессом: окно видит только эти функции (window.api).
const { contextBridge, ipcRenderer } = require('electron');

const invoke = (channel, ...args) => ipcRenderer.invoke(channel, ...args);

contextBridge.exposeInMainWorld('api', {
  // Сессии на диске
  startup: () => invoke('cs:startup'),
  listSessions: () => invoke('cs:list'),
  loadSession: (id) => invoke('cs:load', id),
  loadSubagent: (sessionId, toolUseId) => invoke('cs:subagent', sessionId, toolUseId),
  renameSession: (id, title) => invoke('cs:rename', id, title),
  archiveSession: (id, archived) => invoke('cs:archive', id, archived),
  deleteSession: (id) => invoke('cs:delete-session', id),
  forkSession: (id, upToMessageId, title) => invoke('cs:fork-session', id, upToMessageId, title),
  messageTimes: (id) => invoke('cs:message-times', id),
  setChapters: (id, list) => invoke('cs:set-chapters', id, list),
  generateTitle: (id) => invoke('cs:generate-title', id),
  setSidebar: (sb) => invoke('cs:set-sidebar', sb),
  holders: () => invoke('cs:holders'),
  takeOver: (id) => invoke('cs:take-over', id),
  searchText: (query, reqId) => invoke('cs:search-text', query, reqId),
  resolveUser: (id, text) => invoke('cs:resolve-user', id, text),
  extraAction: (id) => invoke('cs:extra-action', id),
  editAction: (action, arg, x, y) => invoke('cs:edit-action', action, arg, x, y),
  dictate: () => invoke('cs:dictate'),
  importDesktop: () => invoke('cs:import-desktop'),

  // Настройки и аккаунты
  getConfig: () => invoke('cs:config'),
  setDefaults: (partial) => invoke('cs:set-defaults', partial),
  setSessionPrefs: (id, partial) => invoke('cs:session-prefs', id, partial),
  loginStart: (opts) => invoke('cs:login-start', opts),
  loginCode: (loginId, code) => invoke('cs:login-code', loginId, code),
  loginCancel: (loginId) => invoke('cs:login-cancel', loginId),
  addAccount: (name, token) => invoke('cs:account-add', name, token),
  removeAccount: (id) => invoke('cs:account-remove', id),
  renameAccount: (id, name) => invoke('cs:account-rename', id, name),
  setAccountColor: (id, color) => invoke('cs:account-color', id, color),
  setAccountEverywhere: (id) => invoke('cs:account-everywhere', id),
  refreshAccount: (id) => invoke('cs:account-refresh', id),
  setActiveAccount: (id) => invoke('cs:active-account', id),
  pickFolder: (defaultPath) => invoke('cs:pick-folder', defaultPath),

  // Связь с Claude
  netCheck: () => invoke('cs:net-check'),
  addApiKeyAccount: (name, key) => invoke('cs:account-add-apikey', name, key),
  clearInterrupted: (id) => invoke('cs:clear-interrupted', id),
  cancelQueued: (localId) => invoke('cs:cancel-queued', localId),

  // Живые сессии
  send: (payload) => invoke('cs:send', payload),
  interrupt: (id) => invoke('cs:interrupt', id),
  rewind: (payload, target, parent, mode) => invoke('cs:rewind', payload, target, parent, mode),
  remoteControl: (payload, enabled, name) => invoke('cs:remote-control', payload, enabled, name),
  saveText: (defaultName, text) => invoke('cs:save-text', defaultName, text),
  stop: (id) => invoke('cs:stop', id),
  setMode: (id, mode) => invoke('cs:set-mode', id, mode),
  setModel: (id, model) => invoke('cs:set-model', id, model),
  setEffort: (id, effort) => invoke('cs:set-effort', id, effort),
  setActive: (id, adopt) => invoke('cs:set-active', id, adopt),
  answerPermission: (reply) => invoke('cs:permission-reply', reply),

  // Автопродолжение после сброса лимита, задачи по расписанию
  setAutoContinue: (sessionId, on) => invoke('cs:auto-continue', sessionId, on),
  autoContinueSettings: (partial) => invoke('cs:auto-continue-settings', partial),
  saveTasks: (tasks) => invoke('cs:tasks-save', tasks),
  runTask: (id) => invoke('cs:task-run', id),

  // Файлы и обновление приложения
  listDir: (dir) => invoke('cs:list-dir', dir),
  ptyOpen: (id, cwd, cols, rows) => invoke('cs:pty-open', id, cwd, cols, rows),
  ptyWrite: (id, data) => ipcRenderer.send('cs:pty-write', id, data),
  ptyResize: (id, cols, rows) => ipcRenderer.send('cs:pty-resize', id, cols, rows),
  ptyKill: (id) => invoke('cs:pty-kill', id),
  runBang: (cwd, command) => invoke('cs:run-bang', cwd, command),
  readFile: (file) => invoke('cs:read-file', file),
  applyUpdate: (restart) => invoke('cs:apply-update', restart),

  // Встроенный браузер и артефакты
  browserOpen: (open) => invoke('cs:browser-open', open),
  browserBounds: (b) => invoke('cs:browser-bounds', b),
  browserOcclude: (v) => invoke('cs:browser-occlude', v),
  browserNav: (url) => invoke('cs:browser-nav', url),
  browserSuspend: (v) => invoke('cs:browser-suspend', v),
  webShow: (accountId, url) => invoke('cs:web-show', accountId, url),
  webHide: () => invoke('cs:web-hide'),
  webBounds: (b) => invoke('cs:web-bounds', b),
  webCmd: (c) => invoke('cs:web-cmd', c),
  plugins: () => invoke('cs:plugins'),
  pluginCmd: (action, arg) => invoke('cs:plugin-cmd', action, arg),
  browserCmd: (cmd) => invoke('cs:browser-cmd', cmd),
  artifacts: () => invoke('cs:artifacts'),

  // Ссылки и файлы
  openPath: (cwd, target) => invoke('cs:open-path', cwd, target),
  openExternal: (url) => invoke('cs:open-external', url),

  // Поток событий из главного процесса; возвращает функцию отписки
  onEvent: (cb) => {
    const handler = (_e, ev) => cb(ev);
    ipcRenderer.on('cs:event', handler);
    return () => ipcRenderer.removeListener('cs:event', handler);
  },
});
