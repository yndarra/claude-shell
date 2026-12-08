// Страница «Плагины» (как в десктопе): что установлено, каталог, навыки, коннекторы.
//
// Данные берём с диска — то, что Claude Code уже хранит у себя в ~/.claude:
//   • plugins/installed_plugins.json — установленные плагины (версия, когда поставлены);
//   • plugins/known_marketplaces.json + marketplaces/<имя>/.claude-plugin/marketplace.json —
//     подключённые каталоги («маркетплейсы») и их плагины;
//   • plugins/plugin-catalog-cache.json — статистика официального каталога: число установок,
//     дата обновления, состав (навыки, команды, агенты, хуки, MCP-серверы);
//   • plugins/plugin-directory-cache-v2.json — общий справочник плагинов (тысячи записей);
//   • settings.json → enabledPlugins — какие включены (только читаем);
//   • skills/*/SKILL.md и навыки установленных плагинов; ~/.claude.json → mcpServers — коннекторы.
// Ничего из этого не правим руками: установка, удаление, включение и каталоги — через
// официальный CLI (`claude plugin …`), как это сделал бы терминальный Claude Code.
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';

const readJson = (f, fallback) => {
  try {
    return JSON.parse(fs.readFileSync(f, 'utf8'));
  } catch {
    return fallback;
  }
};

/** Имя и описание навыка из шапки SKILL.md (--- name: … description: … ---). */
function skillMeta(file) {
  try {
    const head = fs.readFileSync(file, 'utf8').slice(0, 4000);
    const fm = /^---\s*([\s\S]*?)\n---/.exec(head)?.[1] ?? '';
    const get = (k) => new RegExp(`^${k}:\\s*(.+)$`, 'm').exec(fm)?.[1]?.trim().replace(/^["']|["']$/g, '') ?? '';
    return { name: get('name') || path.basename(path.dirname(file)), description: get('description') };
  } catch {
    return null;
  }
}

/** Навыки в папке (каждый — подпапка с SKILL.md). */
function skillsIn(dir, source) {
  let names = [];
  try {
    names = fs.readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
  } catch {
    return [];
  }
  return names.map((n) => skillMeta(path.join(dir, n, 'SKILL.md'))).filter(Boolean).map((m) => ({ ...m, source }));
}

/**
 * Всё для страницы «Плагины» одним ответом.
 * @param {string} home домашняя папка
 */
export function readPlugins(home) {
  const root = path.join(home, '.claude');
  const pdir = path.join(root, 'plugins');
  const installedRaw = readJson(path.join(pdir, 'installed_plugins.json'), { plugins: {} }).plugins ?? {};
  const enabled = readJson(path.join(root, 'settings.json'), {}).enabledPlugins ?? {};
  const stats = readJson(path.join(pdir, 'plugin-catalog-cache.json'), { catalog: { plugins: {} } }).catalog?.plugins ?? {};
  const known = readJson(path.join(pdir, 'known_marketplaces.json'), {});

  // Каталоги и их плагины
  const marketplaces = [];
  /** @type {Map<string, any>} ключ «имя@каталог» → плагин */
  const catalog = new Map();
  for (const [mname, m] of Object.entries(known)) {
    const loc = /** @type {any} */ (m).installLocation || path.join(pdir, 'marketplaces', mname);
    const mj = readJson(path.join(loc, '.claude-plugin', 'marketplace.json'), { plugins: [] });
    const list = Array.isArray(mj.plugins) ? mj.plugins : [];
    const src = /** @type {any} */ (m).source ?? {};
    marketplaces.push({ name: mname, count: list.length, repo: src.repo || src.url || src.path || '', official: mname === 'claude-plugins-official' });
    for (const p of list) {
      const key = `${p.name}@${mname}`;
      const st = stats[key] ?? {};
      const c = st.components ?? {};
      catalog.set(key, {
        key,
        name: p.name,
        marketplace: mname,
        description: p.description ?? st.marketplace_entry?.description ?? '',
        category: p.category ?? st.marketplace_entry?.category ?? '',
        author: typeof p.author === 'object' ? p.author?.name ?? '' : p.author ?? '',
        homepage: p.homepage ?? '',
        installs: st.unique_installs ?? 0,
        updated: st.last_updated ? Date.parse(st.last_updated) || 0 : 0,
        parts: {
          skills: c.skills?.length ?? 0,
          commands: c.commands?.length ?? 0,
          agents: c.agents?.length ?? 0,
          hooks: c.hooks?.length ?? 0,
          mcp: c.mcpServers?.length ?? 0,
        },
      });
    }
  }

  // Установленные
  const installed = Object.entries(installedRaw).map(([key, arr]) => {
    const it = Array.isArray(arr) ? arr[0] ?? {} : {};
    const [name, marketplace] = key.split('@');
    const cat = catalog.get(key);
    return {
      key,
      name,
      marketplace: marketplace ?? '',
      version: it.version ?? '',
      installedAt: it.installedAt ? Date.parse(it.installedAt) || 0 : 0,
      description: cat?.description ?? '',
      enabled: enabled[key] !== false,
      installPath: it.installPath ?? '',
    };
  });

  // Общий справочник (тысячи плагинов) — для поиска
  const dir = readJson(path.join(pdir, 'plugin-directory-cache-v2.json'), { listings: [] });
  const directory = (dir.listings ?? []).map((l) => ({
    name: l.name ?? '',
    summary: l.summary ?? '',
    publisher: l.publisher?.name ?? l.publisher ?? '',
    repo: l.source?.repository?.url ?? '',
    reviewed: l.checks?.review?.state === 'done',
  }));

  // Навыки: свои (~/.claude/skills) и из установленных плагинов
  const skills = [...skillsIn(path.join(root, 'skills'), 'user')];
  for (const p of installed) {
    if (!p.installPath) continue;
    skills.push(...skillsIn(path.join(p.installPath, 'skills'), p.name));
    // Команды плагина (commands/*.md) — Claude Code показывает их как навыки «плагин:команда»
    let cmds = [];
    try {
      cmds = fs.readdirSync(path.join(p.installPath, 'commands')).filter((f) => f.endsWith('.md'));
    } catch {}
    for (const f of cmds) {
      const m = skillMeta(path.join(p.installPath, 'commands', f));
      skills.push({ name: `${p.name}:${f.slice(0, -3)}`, description: m?.description ?? '', source: p.name });
    }
  }

  // Коннекторы (MCP-серверы) пользователя: ~/.claude.json → mcpServers
  const cj = readJson(path.join(home, '.claude.json'), {});
  const connectors = Object.entries(cj.mcpServers ?? {}).map(([name, v]) => {
    const s = /** @type {any} */ (v);
    return { name, type: s.type ?? (s.url ? 'http' : 'stdio'), target: s.url ?? [s.command, ...(s.args ?? [])].filter(Boolean).join(' ') };
  });

  return { installed, marketplaces, catalog: [...catalog.values()], directory, skills, connectors };
}

/**
 * Действие с плагином через официальный CLI. Разрешены только эти команды и только
 * «имя@каталог» / источник каталога (репозиторий «владелец/имя», https-адрес или путь).
 * @param {string} cliExe claude.exe из SDK
 * @param {'install' | 'uninstall' | 'enable' | 'disable' | 'marketplace-add' | 'marketplace-remove'} action
 * @param {string} arg
 */
export function pluginCommand(cliExe, action, arg, env) {
  const a = String(arg ?? '').trim();
  /** @type {string[]} */
  let args;
  if (['install', 'uninstall', 'enable', 'disable'].includes(action)) {
    if (!/^[\w.-]+@[\w.-]+$/.test(a)) throw new Error('Неверное имя плагина');
    args = ['plugin', action, a];
  } else if (action === 'marketplace-add') {
    if (!/^([\w.-]+\/[\w.-]+|https:\/\/[^\s]+|[A-Za-z]:\\[^\n]+)$/.test(a)) throw new Error('Источник каталога: «владелец/репозиторий», https-адрес или путь к папке');
    args = ['plugin', 'marketplace', 'add', a];
  } else if (action === 'marketplace-remove') {
    if (!/^[\w.-]+$/.test(a)) throw new Error('Неверное имя каталога');
    args = ['plugin', 'marketplace', 'remove', a];
  } else throw new Error('Неизвестное действие');
  return new Promise((resolve) => {
    execFile(cliExe, args, { windowsHide: true, timeout: 180_000, env, maxBuffer: 4 * 1024 * 1024 }, (err, stdout, stderr) => {
      const out = (String(stdout) + '\n' + String(stderr)).trim();
      resolve(err ? { error: out || String(err.message) } : { ok: true, output: out });
    });
  });
}
