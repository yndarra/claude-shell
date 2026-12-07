// Режим «Чат»: сайт claude.ai прямо в окне приложения — чаты, артефакты, проекты.
//
// Это просто встроенный браузер, который показывает claude.ai: приложение не ходит в закрытые
// API сайта и ничего со страниц не забирает — вход, чаты и артефакты остаются на стороне сайта,
// как в обычном браузере. Поэтому это не нарушает правил Anthropic о сторонних приложениях.
//
// У каждого аккаунта приложения — свой профиль браузера (persist:claudeai-<id>): свой вход
// на claude.ai, свои куки. Какой аккаунт показывать — выбирает окно (внизу боковой панели).
// Страница — нативный вид Electron (WebContentsView) поверх пустого блока в окне; его
// координаты присылает интерфейс, как у панели браузера справа.
//
// Вход через Google во встроенных браузерах Google часто не пускает («небезопасный браузер») —
// поэтому представляемся обычным Chrome той же версии. Окна входа (Google, Apple) открываем
// отдельным окном с тем же профилем; остальные внешние ссылки — в системном браузере.
import { WebContentsView, shell } from 'electron';

const HOME_URL = 'https://claude.ai/new';
/** Адреса, которые можно открывать внутри: сам claude.ai и страницы входа */
const INSIDE = /^https:\/\/([a-z0-9-]+\.)*(claude\.ai|anthropic\.com)(\/|$)/i;
const LOGIN_POPUP = /^https:\/\/(accounts\.google\.com|appleid\.apple\.com|login\.microsoftonline\.com)\//i;

export class ClaudeWebPane {
  /** @param {{ getWin: () => Electron.BrowserWindow | null, emit: (ev: any) => void, log: (s: string) => void }} hooks */
  constructor(hooks) {
    this.hooks = hooks;
    /** @type {Map<string, WebContentsView>} вид по аккаунту */
    this.views = new Map();
    this.accountId = '';
    this.shown = false; // режим «Чат» открыт
    this.occluded = false; // поверх открыт диалог окна — прячем нативный вид
    this.bounds = { x: 0, y: 0, width: 0, height: 0 };
    // Обычный Chrome той же версии, что внутри Electron (без «Electron/…» в строке)
    this.ua = `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${process.versions.chrome} Safari/537.36`;
  }

  get view() {
    const v = this.views.get(this.accountId);
    return v && !v.webContents.isDestroyed() ? v : null;
  }

  /** Вид claude.ai для аккаунта (создаётся при первом показе и открывает claude.ai/new). */
  ensure(accountId) {
    const win = this.hooks.getWin();
    if (!win) throw new Error('Окно приложения закрыто');
    const had = this.views.get(accountId);
    if (had && !had.webContents.isDestroyed()) return had;
    const partition = 'persist:claudeai-' + String(accountId).replace(/[^\w-]/g, '_');
    const view = new WebContentsView({ webPreferences: { partition, sandbox: true, contextIsolation: true, nodeIntegration: false } });
    view.setBackgroundColor('#00000000');
    view.setVisible(false);
    win.contentView.addChildView(view);
    const wc = view.webContents;
    wc.setUserAgent(this.ua);
    const push = () => accountId === this.accountId && this.emitState();
    for (const ev of ['did-navigate', 'did-navigate-in-page', 'page-title-updated', 'did-start-loading', 'did-stop-loading']) wc.on(/** @type {any} */ (ev), push);
    wc.setWindowOpenHandler(({ url }) => {
      // Вход через Google/Apple — отдельным окном с тем же профилем (иначе вход не сохранится)
      if (LOGIN_POPUP.test(url)) return { action: 'allow', overrideBrowserWindowOptions: { width: 520, height: 700, autoHideMenuBar: true, webPreferences: { partition } } };
      if (INSIDE.test(url)) wc.loadURL(url);
      else if (/^https?:/i.test(url)) shell.openExternal(url);
      return { action: 'deny' };
    });
    // Ушли со страницы на сторонний сайт (не вход) — открываем его в системном браузере
    wc.on('will-navigate', (e, url) => {
      if (INSIDE.test(url) || LOGIN_POPUP.test(url)) return;
      e.preventDefault();
      if (/^https?:/i.test(url)) shell.openExternal(url);
    });
    wc.loadURL(HOME_URL).catch((e) => this.hooks.log('claude.ai: ' + e.message));
    this.views.set(accountId, view);
    return view;
  }

  /** Показать claude.ai для аккаунта (и, если задан, открыть адрес: /artifacts, /projects …). */
  show(accountId, url) {
    this.accountId = String(accountId || this.accountId || 'default');
    const view = this.ensure(this.accountId);
    this.shown = true;
    if (url) {
      const full = /^https:/i.test(url) ? url : 'https://claude.ai' + (url.startsWith('/') ? url : '/' + url);
      if (INSIDE.test(full) && view.webContents.getURL() !== full) view.webContents.loadURL(full).catch((e) => this.hooks.log('claude.ai: ' + e.message));
    }
    this.apply();
    this.emitState();
    return true;
  }

  hide() {
    this.shown = false;
    this.apply();
    return true;
  }

  setBounds(b) {
    this.bounds = { x: Math.round(b.x), y: Math.round(b.y), width: Math.max(0, Math.round(b.width)), height: Math.max(0, Math.round(b.height)) };
    this.apply();
  }

  setOccluded(v) {
    this.occluded = !!v;
    this.apply();
  }

  /** Виден только вид выбранного аккаунта — когда режим «Чат» открыт и поверх нет диалога. */
  apply() {
    const show = this.shown && !this.occluded && this.bounds.width > 0;
    for (const [id, v] of this.views) {
      if (v.webContents.isDestroyed()) continue;
      const vis = show && id === this.accountId;
      v.setVisible(vis);
      if (vis) v.setBounds(this.bounds);
    }
  }

  /** Назад / вперёд / обновить. */
  cmd(c) {
    const wc = this.view?.webContents;
    if (!wc) return false;
    if (c === 'back' && wc.navigationHistory.canGoBack()) wc.navigationHistory.goBack();
    else if (c === 'forward' && wc.navigationHistory.canGoForward()) wc.navigationHistory.goForward();
    else if (c === 'reload') wc.reload();
    else return false;
    return true;
  }

  emitState() {
    const wc = this.view?.webContents;
    const alive = wc && !wc.isDestroyed();
    this.hooks.emit({
      kind: 'claude-web',
      state: {
        accountId: this.accountId,
        url: alive ? wc.getURL() : '',
        title: alive ? wc.getTitle() : '',
        loading: alive ? wc.isLoading() : false,
        canBack: alive ? wc.navigationHistory.canGoBack() : false,
        canForward: alive ? wc.navigationHistory.canGoForward() : false,
      },
    });
  }
}
