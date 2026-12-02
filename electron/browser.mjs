// Встроенный браузер и артефакты.
//
// Браузер — панель справа в окне приложения (WebContentsView поверх интерфейса).
// Claude управляет им через свои инструменты (MCP-сервер внутри приложения):
// открыть страницу, прочитать текст, снимок, клик, ввод, прокрутка, назад.
// Пользователь видит то же самое и может сам входить на сайты: куки и входы
// хранятся в отдельном профиле (persist:claude-shell-browser) и переживают перезапуск.
//
// Артефакты — HTML-страницы, которые Claude «публикует»: отчёты, дашборды,
// мини-приложения. Лежат в ~/.claude-shell/artifacts/<id>/ (каждая версия отдельно)
// и открываются в той же панели. Наружу ничего не уходит.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { WebContentsView } from 'electron';
import { createSdkMcpServer, tool } from '@anthropic-ai/claude-agent-sdk';
import { z } from 'zod';
import { ARTIFACTS_DIR } from './env.mjs';

const PARTITION = 'persist:claude-shell-browser';
const LOAD_TIMEOUT_MS = 20_000;
const MAX_TEXT = 40_000;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export class BrowserPane {
  /** @param {{ getWin: () => Electron.BrowserWindow | null, emit: (ev: any) => void, log: (s: string) => void }} hooks */
  constructor(hooks) {
    this.hooks = hooks;
    /** @type {WebContentsView | null} */ this.view = null;
    this.open = false; // панель показана в интерфейсе
    this.occluded = false; // поверх открыт диалог — прячем нативный вид
    this.bounds = { x: 0, y: 0, width: 0, height: 0 };
  }

  /** Создать вид браузера (один на окно) при первом обращении. */
  ensure() {
    const win = this.hooks.getWin();
    if (!win) throw new Error('Окно приложения закрыто');
    if (this.view && !this.view.webContents.isDestroyed()) return this.view;
    const view = new WebContentsView({ webPreferences: { partition: PARTITION, sandbox: true, contextIsolation: true, nodeIntegration: false } });
    view.setBackgroundColor('#ffffff');
    win.contentView.addChildView(view);
    const wc = view.webContents;
    const push = () => this.emitState();
    wc.on('did-navigate', push);
    wc.on('did-navigate-in-page', push);
    wc.on('page-title-updated', push);
    wc.on('did-start-loading', push);
    wc.on('did-stop-loading', push);
    // Ссылки «в новом окне» открываем в этой же панели
    wc.setWindowOpenHandler(({ url }) => {
      wc.loadURL(url);
      return { action: 'deny' };
    });
    this.view = view;
    this.applyBounds();
    return view;
  }

  emitState() {
    const wc = this.view?.webContents;
    const alive = wc && !wc.isDestroyed();
    this.hooks.emit({
      kind: 'browser',
      state: {
        open: this.open,
        url: alive ? wc.getURL() : '',
        title: alive ? wc.getTitle() : '',
        loading: alive ? wc.isLoading() : false,
        canBack: alive ? wc.navigationHistory.canGoBack() : false,
        canForward: alive ? wc.navigationHistory.canGoForward() : false,
      },
    });
  }

  /** Положение панели в окне (присылает интерфейс). */
  setBounds(b) {
    this.bounds = { x: Math.round(b.x), y: Math.round(b.y), width: Math.max(0, Math.round(b.width)), height: Math.max(0, Math.round(b.height)) };
    this.applyBounds();
  }

  applyBounds() {
    if (!this.view) return;
    const show = this.open && !this.occluded && this.bounds.width > 0;
    this.view.setVisible(show);
    if (show) this.view.setBounds(this.bounds);
  }

  setOpen(open) {
    this.open = open;
    if (open) this.ensure();
    this.applyBounds();
    this.emitState();
  }

  setOccluded(v) {
    this.occluded = v;
    this.applyBounds();
  }

  /** Открыть адрес (без схемы — https://, похоже на поиск — в DuckDuckGo). */
  async navigate(raw) {
    let url = String(raw).trim();
    if (!/^[a-z][a-z0-9+.-]*:/i.test(url)) url = /\s/.test(url) || !/\./.test(url) ? 'https://duckduckgo.com/?q=' + encodeURIComponent(url) : 'https://' + url;
    if (!this.open) this.setOpen(true);
    const wc = this.ensure().webContents;
    await Promise.race([wc.loadURL(url).catch((e) => this.hooks.log('browser load: ' + e.message)), sleep(LOAD_TIMEOUT_MS)]);
    await sleep(300);
    this.emitState();
    return { url: wc.getURL(), title: wc.getTitle() };
  }

  wc() {
    const v = this.view;
    if (!v || v.webContents.isDestroyed() || !v.webContents.getURL()) throw new Error('В браузере ничего не открыто — сначала navigate');
    return v.webContents;
  }

  async text(max = MAX_TEXT) {
    const wc = this.wc();
    const t = await wc.executeJavaScript('document.body ? document.body.innerText : ""');
    const s = String(t ?? '');
    return `${wc.getTitle()}\n${wc.getURL()}\n\n` + (s.length > max ? s.slice(0, max) + `\n…[обрезано, всего ${s.length} символов]` : s);
  }

  async links() {
    const wc = this.wc();
    return wc.executeJavaScript(`[...document.querySelectorAll('a[href]')].filter(a => a.offsetParent !== null).slice(0, 150).map(a => (a.innerText || a.getAttribute('aria-label') || '').trim().slice(0, 80) + ' → ' + a.href).join('\\n')`);
  }

  async screenshot() {
    const wc = this.wc();
    let img = await wc.capturePage();
    const size = img.getSize();
    if (size.width > 1280) img = img.resize({ width: 1280 });
    return img.toJPEG(75).toString('base64');
  }

  /** Найти элемент по CSS-селектору или видимому тексту и вернуть центр (с прокруткой к нему). */
  async locate(selector, text) {
    const wc = this.wc();
    const js = `(() => {
      const sel = ${JSON.stringify(selector ?? '')}, txt = ${JSON.stringify((text ?? '').toLowerCase())};
      let el = null;
      if (sel) el = document.querySelector(sel);
      if (!el && txt) {
        const cands = [...document.querySelectorAll('a,button,input,textarea,select,label,summary,[role=button],[role=link],[role=tab],[role=menuitem],[onclick],li,span,div')]
          .filter(e => e.offsetParent !== null && ((e.innerText || e.value || e.getAttribute('aria-label') || e.placeholder || '') + '').toLowerCase().includes(txt));
        cands.sort((a, b) => (a.innerText || '').length - (b.innerText || '').length);
        el = cands[0] || null;
      }
      if (!el) return null;
      el.scrollIntoView({ block: 'center', inline: 'center' });
      const r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2, tag: el.tagName.toLowerCase(), label: ((el.innerText || el.value || el.getAttribute('aria-label') || '') + '').trim().slice(0, 80) };
    })()`;
    return wc.executeJavaScript(js);
  }

  /** Настоящий клик мышью (как у человека), а не el.click(). */
  async clickAt(x, y) {
    const wc = this.wc();
    const p = { x: Math.round(x), y: Math.round(y) };
    wc.sendInputEvent({ type: 'mouseMove', ...p });
    wc.sendInputEvent({ type: 'mouseDown', ...p, button: 'left', clickCount: 1 });
    wc.sendInputEvent({ type: 'mouseUp', ...p, button: 'left', clickCount: 1 });
    await sleep(500);
    this.emitState();
  }

  async press(key) {
    const wc = this.wc();
    wc.sendInputEvent({ type: 'keyDown', keyCode: key });
    if (key.length === 1) wc.sendInputEvent({ type: 'char', keyCode: key });
    wc.sendInputEvent({ type: 'keyUp', keyCode: key });
    await sleep(300);
  }
}

// ───────────── Артефакты ─────────────

/** Короткий id из названия: «Отчёт по продажам» → otchet-po-prodazham-3f2a */
function slug(title) {
  const map = { а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'h', ц: 'c', ч: 'ch', ш: 'sh', щ: 'sch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya' };
  const base = String(title || 'artifact')
    .toLowerCase()
    .split('')
    .map((c) => map[c] ?? c)
    .join('')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40);
  return (base || 'artifact') + '-' + crypto.randomUUID().slice(0, 4);
}

export const artifacts = {
  /** Сохранить страницу (новую или новую версию существующей). */
  publish({ id, title, html }) {
    const aid = id && /^[a-z0-9-]+$/.test(id) && fs.existsSync(path.join(ARTIFACTS_DIR, id)) ? id : slug(title);
    const dir = path.join(ARTIFACTS_DIR, aid);
    fs.mkdirSync(dir, { recursive: true });
    const metaFile = path.join(dir, 'meta.json');
    let meta = { title, versions: 0, createdAt: Date.now() };
    try {
      meta = { ...meta, ...JSON.parse(fs.readFileSync(metaFile, 'utf8')) };
    } catch {}
    meta.versions = (meta.versions ?? 0) + 1;
    meta.title = title || meta.title;
    meta.updatedAt = Date.now();
    // Каждая версия — отдельным файлом, index.html — последняя
    fs.writeFileSync(path.join(dir, `v${meta.versions}.html`), html, 'utf8');
    fs.writeFileSync(path.join(dir, 'index.html'), html, 'utf8');
    fs.writeFileSync(metaFile, JSON.stringify(meta, null, 2), 'utf8');
    return { id: aid, title: meta.title, version: meta.versions, file: path.join(dir, 'index.html'), url: pathToFileURL(path.join(dir, 'index.html')).href };
  },
  list() {
    let dirs = [];
    try {
      dirs = fs.readdirSync(ARTIFACTS_DIR);
    } catch {
      return [];
    }
    return dirs
      .map((d) => {
        try {
          const meta = JSON.parse(fs.readFileSync(path.join(ARTIFACTS_DIR, d, 'meta.json'), 'utf8'));
          return { id: d, title: meta.title, version: meta.versions, updatedAt: meta.updatedAt, url: pathToFileURL(path.join(ARTIFACTS_DIR, d, 'index.html')).href };
        } catch {
          return null;
        }
      })
      .filter(Boolean)
      .sort((a, b) => b.updatedAt - a.updatedAt);
  },
};

// ───────────── Инструменты для Claude ─────────────

const text = (t) => ({ content: [{ type: 'text', text: String(t) }] });
const fail = (e) => ({ content: [{ type: 'text', text: 'Ошибка: ' + (e?.message ?? e) }], isError: true });

/** Инструменты, которые не меняют страниц и не вводят данные, — без вопроса. */
export const BROWSER_SAFE_TOOLS = ['navigate', 'get_page_text', 'get_links', 'screenshot', 'scroll', 'back'].map((t) => 'mcp__browser__' + t).concat(['mcp__artifacts__publish', 'mcp__artifacts__list']);

/** MCP-сервер браузера. Новый на каждый процесс сессии (один сервер — одно подключение). */
export function makeBrowserServer(pane) {
  const wrap = (fn) => async (args) => {
    try {
      return await fn(args);
    } catch (e) {
      return fail(e);
    }
  };
  return createSdkMcpServer({
    name: 'browser',
    version: '1.0.0',
    tools: [
      tool('navigate', 'Открыть адрес во встроенном браузере приложения (пользователь видит его справа). Без схемы — https://; слова — поиск.', { url: z.string() }, wrap(async ({ url }) => {
        const r = await pane.navigate(url);
        return text(`Открыто: ${r.title}\n${r.url}`);
      })),
      tool('get_page_text', 'Текст текущей страницы браузера (innerText), с заголовком и адресом.', { max_chars: z.number().int().positive().optional() }, wrap(async ({ max_chars }) => text(await pane.text(max_chars)))),
      tool('get_links', 'Видимые ссылки текущей страницы: «текст → адрес».', {}, wrap(async () => text(await pane.links()))),
      tool('screenshot', 'Снимок видимой части страницы браузера.', {}, wrap(async () => ({ content: [{ type: 'image', data: await pane.screenshot(), mimeType: 'image/jpeg' }] }))),
      tool(
        'click',
        'Кликнуть по элементу: по CSS-селектору, по видимому тексту или по координатам (x, y в пикселях страницы, как на снимке).',
        { selector: z.string().optional(), text: z.string().optional(), x: z.number().optional(), y: z.number().optional() },
        wrap(async ({ selector, text: t, x, y }) => {
          if (x !== undefined && y !== undefined) {
            await pane.clickAt(x, y);
            return text(`Клик в (${x}, ${y})`);
          }
          const at = await pane.locate(selector, t);
          if (!at) return fail(new Error('Элемент не найден'));
          await pane.clickAt(at.x, at.y);
          return text(`Клик: <${at.tag}> «${at.label}»`);
        }),
      ),
      tool(
        'type',
        'Ввести текст: в поле по CSS-селектору или видимому тексту (подписи/placeholder), иначе — в поле с фокусом. clear — сначала очистить, submit — нажать Enter.',
        { text: z.string(), selector: z.string().optional(), field_text: z.string().optional(), clear: z.boolean().optional(), submit: z.boolean().optional() },
        wrap(async ({ text: value, selector, field_text, clear, submit }) => {
          if (selector || field_text) {
            const at = await pane.locate(selector, field_text);
            if (!at) return fail(new Error('Поле не найдено'));
            await pane.clickAt(at.x, at.y);
          }
          const wc = pane.wc();
          if (clear) {
            wc.selectAll();
            wc.delete();
          }
          await wc.insertText(value);
          if (submit) await pane.press('Return');
          return text('Введено' + (submit ? ' и отправлено' : ''));
        }),
      ),
      tool('press_key', 'Нажать клавишу в браузере (Return, Tab, Escape, Up, Down, PageDown, …).', { key: z.string() }, wrap(async ({ key }) => {
        await pane.press(key);
        return text('Нажато: ' + key);
      })),
      tool('scroll', 'Прокрутить страницу на dy пикселей (отрицательное — вверх).', { dy: z.number() }, wrap(async ({ dy }) => {
        await pane.wc().executeJavaScript(`window.scrollBy(0, ${Number(dy)})`);
        return text('Прокручено');
      })),
      tool('back', 'Назад по истории браузера.', {}, wrap(async () => {
        pane.wc().navigationHistory.goBack();
        await sleep(800);
        return text('Назад: ' + pane.wc().getURL());
      })),
      tool('eval_js', 'Выполнить JavaScript на текущей странице и вернуть результат (JSON).', { code: z.string() }, wrap(async ({ code }) => {
        const r = await pane.wc().executeJavaScript(code);
        return text(JSON.stringify(r, null, 2)?.slice(0, MAX_TEXT) ?? 'undefined');
      })),
    ],
  });
}

/** MCP-сервер артефактов. */
export function makeArtifactServer(pane, onPublished) {
  return createSdkMcpServer({
    name: 'artifacts',
    version: '1.0.0',
    tools: [
      tool(
        'publish',
        'Опубликовать HTML-страницу как артефакт: отчёт, дашборд, схема, мини-приложение — то, что удобнее смотреть, чем читать в чате. Страница самодостаточная (стили и скрипты внутри; внешние библиотеки — с CDN). Откроется у пользователя в панели справа. Чтобы обновить уже опубликованную — передай её id.',
        { title: z.string(), html: z.string(), id: z.string().optional() },
        async ({ title, html, id }) => {
          try {
            const r = artifacts.publish({ id, title, html });
            await pane.navigate(r.url).catch(() => {});
            onPublished?.(r);
            return text(`Опубликовано: «${r.title}» (id ${r.id}, версия ${r.version})\n${r.file}`);
          } catch (e) {
            return fail(e);
          }
        },
      ),
      tool('list', 'Список опубликованных артефактов (id, название, версия).', {}, async () => text(artifacts.list().map((a) => `${a.id} · ${a.title} · v${a.version}`).join('\n') || 'Пока нет')),
    ],
  });
}

/** Добавка к системному промпту: о браузере и артефактах. */
export const SYSTEM_APPEND = [
  'Ты работаешь в приложении Claude Shell (оболочка над Claude Code).',
  'У пользователя справа есть встроенный браузер: инструменты mcp__browser__* (navigate, get_page_text, screenshot, click, type, …). Пользователь видит этот браузер и может сам входить в нём на сайты.',
  'Для отчётов, дашбордов, схем, мини-приложений и других HTML-страниц, которые удобнее смотреть, чем читать в чате, используй mcp__artifacts__publish — страница откроется у пользователя справа.',
].join('\n');
