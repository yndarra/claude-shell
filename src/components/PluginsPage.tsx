// Страница «Плагины» (как в десктопе): поиск, вкладки «Все / Коннекторы / Навыки», фильтр по
// категории, «Добавить» каталог. Ниже — твои плагины, популярные, рабочие процессы, в тренде,
// новые, категории и «На этом компьютере» (подключённые каталоги и сколько в них плагинов).
// Данные — с диска (кэши Claude Code, см. electron/plugins.mjs); установка, удаление,
// включение — официальным CLI (`claude plugin …`). Изменения вступают в силу в новых процессах
// сессий (уже открытые подхватят после перезапуска сессии).
import { useEffect, useMemo, useState } from 'react';
import type { PluginInfo, PluginsData } from '../types';
import { relTime } from '../lib/format';
import { t } from '../lib/i18n';
import { IconChevronRight, IconSearch, IconSidebar } from './Icons';

type Tab = 'all' | 'connectors' | 'skills';
type Section = 'yours' | 'used' | 'workflows' | 'trending' | 'new' | null;

const fmtInstalls = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(n >= 10000 ? 0 : 1)}k` : String(n));

export function PluginsPage(props: { sidebarOpen: boolean; onShowSidebar: () => void }) {
  const [data, setData] = useState<PluginsData | null>(null);
  const [error, setError] = useState('');
  const [tab, setTab] = useState<Tab>('all');
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('');
  const [expanded, setExpanded] = useState<Section>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [menu, setMenu] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [adding, setAdding] = useState(false);
  const [addSrc, setAddSrc] = useState('');

  const load = async () => {
    const r = await window.api.plugins();
    if (r && 'error' in r) setError(String(r.error));
    else setData(r as PluginsData);
  };
  useEffect(() => {
    load();
  }, []);

  /** Действие через CLI: пока идёт — кнопка ждёт; потом список перечитывается. */
  const run = async (action: Parameters<typeof window.api.pluginCmd>[0], arg: string) => {
    setBusy(arg);
    setMenu(null);
    const r = await window.api.pluginCmd(action, arg);
    setBusy(null);
    setNote('error' in r ? t('Не получилось: {error}', { error: r.error.slice(0, 300) }) : t('Готово. Новые сессии увидят изменения сразу, открытые — после перезапуска.'));
    window.setTimeout(() => setNote(''), 6000);
    load();
  };

  const installed = useMemo(() => new Map((data?.installed ?? []).map((p) => [p.key, p])), [data]);
  const q = query.trim().toLowerCase();
  const catalog = useMemo(() => (data?.catalog ?? []).filter((p) => !category || p.category === category), [data, category]);
  const byInstalls = (a: PluginInfo, b: PluginInfo) => b.installs - a.installs;
  const sections = useMemo(() => {
    // «Сейчас» для «В тренде» — самая свежая дата в самом каталоге: статистику Claude Code обновляет
    // не каждый день (файл может быть месячной давности), иначе раздел бывал бы пустым
    const now = Math.max(0, ...catalog.map((p) => p.updated)) || Date.now();
    return {
      used: [...catalog].sort(byInstalls),
      // «Рабочие процессы» — плагины с командами или агентами (готовые сценарии работы)
      workflows: catalog.filter((p) => p.parts.commands + p.parts.agents > 0).sort(byInstalls),
      // «В тренде» — обновлялись за последние полтора месяца, по числу установок
      trending: catalog.filter((p) => p.updated > now - 45 * 86400_000).sort(byInstalls),
      new: [...catalog].sort((a, b) => b.updated - a.updated),
    };
  }, [catalog]);
  const categories = useMemo(() => {
    const m = new Map<string, number>();
    for (const p of data?.catalog ?? []) if (p.category) m.set(p.category, (m.get(p.category) ?? 0) + 1);
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  }, [data]);

  // Поиск: каталог (можно поставить) и общий справочник (тысячи плагинов, для ориентира)
  const found = useMemo(() => {
    if (!q) return { cat: [] as PluginInfo[], dir: [] as PluginsData['directory'] };
    const cat = catalog.filter((p) => (p.name + ' ' + p.description + ' ' + p.category).toLowerCase().includes(q)).sort(byInstalls);
    const names = new Set(cat.map((p) => p.name.toLowerCase()));
    const dir = (data?.directory ?? []).filter((d) => !names.has(d.name.toLowerCase()) && (d.name + ' ' + d.summary).toLowerCase().includes(q)).slice(0, 60);
    return { cat, dir };
  }, [q, catalog, data]);

  /** Строка плагина каталога: название, описание, установки/категория, кнопка или «⋯». */
  const row = (p: PluginInfo) => {
    const inst = installed.get(p.key);
    return (
      <div key={p.key} className="plg-row">
        <div className="plg-main">
          <div className="plg-name">
            {p.name}
            {inst && !inst.enabled && <span className="plg-off">{t('выключен')}</span>}
          </div>
          <div className="plg-desc">{p.description}</div>
          <div className="plg-meta">
            {[p.installs ? t('Установок: {n}', { n: fmtInstalls(p.installs) }) : '', p.category, p.marketplace !== 'claude-plugins-official' ? p.marketplace : '', p.updated ? relTime(p.updated) : ''].filter(Boolean).join(' · ')}
          </div>
        </div>
        {inst ? (
          <span className="plg-actions">
            <button className="icon-btn small" title={t('Ещё')} onClick={() => setMenu(menu === p.key ? null : p.key)}>
              ···
            </button>
            {menu === p.key && (
              <div className="menu plg-menu">
                <button className="menu-item" onClick={() => run(inst.enabled ? 'disable' : 'enable', p.key)}>
                  <span className="menu-label">{inst.enabled ? t('Выключить') : t('Включить')}</span>
                </button>
                <button className="menu-item danger" onClick={() => run('uninstall', p.key)}>
                  <span className="menu-label">{t('Удалить')}</span>
                </button>
              </div>
            )}
          </span>
        ) : (
          <button className="btn small" disabled={busy === p.key} onClick={() => run('install', p.key)}>
            {busy === p.key ? <span className="spinner" /> : t('Установить')}
          </button>
        )}
      </div>
    );
  };

  /** Раздел: заголовок со «Показать все →» и первые n строк (или все, если раскрыт). */
  const section = (id: Exclude<Section, null>, title: string, items: PluginInfo[], n = 5) =>
    items.length > 0 && (
      <section className="plg-section" key={id}>
        <div className="plg-sec-head">
          <span>{title}</span>
          {items.length > n && (
            <button className="link-btn" onClick={() => setExpanded(expanded === id ? null : id)}>
              {expanded === id ? t('Свернуть') : t('Показать все')} <IconChevronRight size={12} />
            </button>
          )}
        </div>
        {(expanded === id ? items : items.slice(0, n)).map(row)}
      </section>
    );

  const yours = (data?.installed ?? []).map((i) => data?.catalog.find((p) => p.key === i.key) ?? ({ key: i.key, name: i.name, marketplace: i.marketplace, description: i.description, category: '', author: '', homepage: '', installs: 0, updated: i.installedAt, parts: { skills: 0, commands: 0, agents: 0, hooks: 0, mcp: 0 } } as PluginInfo));

  return (
    <main className="main plugins-page">
      <header className="main-head drag">
        {!props.sidebarOpen && (
          <button className="icon-btn no-drag" title={t('Показать панель (Ctrl+B)')} onClick={props.onShowSidebar}>
            <IconSidebar size={17} />
          </button>
        )}
        <span className="head-title plain">{t('Плагины')}</span>
        <span className="spacer" />
      </header>
      <div className="tasks-scroll">
        <div className="column">
          <div className="plg-top">
            <div className="search plg-search">
              <IconSearch size={14} />
              <input value={query} placeholder={t('Поиск плагинов')} onChange={(e) => setQuery(e.target.value)} />
            </div>
            <span className="seg">
              {(['all', 'connectors', 'skills'] as Tab[]).map((x) => (
                <button key={x} className={`seg-btn ${tab === x ? 'on' : ''}`} onClick={() => setTab(x)}>
                  {x === 'all' ? t('Все') : x === 'connectors' ? t('Коннекторы') : t('Навыки')}
                </button>
              ))}
            </span>
            <select className="plg-filter" value={category} onChange={(e) => setCategory(e.target.value)} title={t('Фильтр по категории')}>
              <option value="">{t('Все категории')}</option>
              {categories.map(([c, n]) => (
                <option key={c} value={c}>
                  {c} ({n})
                </option>
              ))}
            </select>
            <button className="btn small primary" onClick={() => setAdding(!adding)}>
              {t('Добавить')}
            </button>
          </div>
          {adding && (
            <div className="plg-add">
              <input placeholder={t('Каталог: владелец/репозиторий, https-адрес или путь к папке')} value={addSrc} onChange={(e) => setAddSrc(e.target.value)} />
              <button
                className="btn small"
                disabled={!addSrc.trim() || !!busy}
                onClick={async () => {
                  await run('marketplace-add', addSrc.trim());
                  setAddSrc('');
                  setAdding(false);
                }}
              >
                {t('Подключить каталог')}
              </button>
            </div>
          )}
          {note && <div className="plg-note">{note}</div>}
          {error && <div className="form-error">{error}</div>}
          {!data && !error && <div className="loading-line">{t('Загружаю…')}</div>}

          {data && tab === 'connectors' && (
            <section className="plg-section">
              <div className="plg-sec-head">
                <span>{t('Коннекторы (MCP-серверы)')}</span>
              </div>
              {data.connectors.filter((c) => !q || c.name.toLowerCase().includes(q)).map((c) => (
                <div key={c.name} className="plg-row">
                  <div className="plg-main">
                    <div className="plg-name">{c.name}</div>
                    <div className="plg-meta">
                      {c.type} · {c.target}
                    </div>
                  </div>
                </div>
              ))}
              {!data.connectors.length && <div className="empty-list">{t('Своих коннекторов нет (их добавляют командой claude mcp add)')}</div>}
            </section>
          )}

          {data && tab === 'skills' && (
            <section className="plg-section">
              <div className="plg-sec-head">
                <span>{t('Навыки')}</span>
              </div>
              {data.skills.filter((s) => !q || (s.name + ' ' + s.description).toLowerCase().includes(q)).map((s) => (
                <div key={s.source + s.name} className="plg-row">
                  <div className="plg-main">
                    <div className="plg-name">{s.name}</div>
                    <div className="plg-desc">{s.description}</div>
                    <div className="plg-meta">{s.source === 'user' ? t('Свой навык') : t('Из плагина {name}', { name: s.source })}</div>
                  </div>
                </div>
              ))}
              {!data.skills.length && <div className="empty-list">{t('Навыков нет')}</div>}
            </section>
          )}

          {data && tab === 'all' && q && (
            <>
              <section className="plg-section">
                <div className="plg-sec-head">
                  <span>{t('В каталогах')}</span>
                </div>
                {found.cat.map(row)}
                {!found.cat.length && <div className="empty-list">{t('Ничего не найдено')}</div>}
              </section>
              {found.dir.length > 0 && (
                <section className="plg-section">
                  <div className="plg-sec-head">
                    <span>{t('В общем справочнике (из подключённых каталогов их нет — нужен свой каталог)')}</span>
                  </div>
                  {found.dir.map((d) => (
                    <div key={d.name + d.repo} className="plg-row">
                      <div className="plg-main">
                        <div className="plg-name">{d.name}</div>
                        <div className="plg-desc">{d.summary}</div>
                        <div className="plg-meta">{[d.publisher, d.repo].filter(Boolean).join(' · ')}</div>
                      </div>
                    </div>
                  ))}
                </section>
              )}
            </>
          )}

          {data && tab === 'all' && !q && (
            <>
              {section('yours', t('Твои плагины'), yours, 5)}
              {section('used', t('Популярные'), sections.used)}
              {section('workflows', t('Рабочие процессы'), sections.workflows)}
              {section('trending', t('В тренде'), sections.trending)}
              {section('new', t('Новые'), sections.new)}
              <section className="plg-section">
                <div className="plg-sec-head">
                  <span>{t('Категории')}</span>
                </div>
                <div className="plg-chips">
                  {categories.map(([c, n]) => (
                    <button key={c} className={`pal-kind ${category === c ? 'on' : ''}`} onClick={() => setCategory(category === c ? '' : c)}>
                      {c} <span className="muted">{n}</span>
                    </button>
                  ))}
                </div>
              </section>
              <section className="plg-section">
                <div className="plg-sec-head">
                  <span>{t('На этом компьютере')}</span>
                </div>
                {data.marketplaces
                  .filter((m) => !m.official)
                  .map((m) => (
                    <div key={m.name} className="plg-row">
                      <div className="plg-main">
                        <div className="plg-name">
                          {m.name} <span className="plg-count">{m.count}</span>
                        </div>
                        <div className="plg-meta">{m.repo}</div>
                      </div>
                    </div>
                  ))}
              </section>
            </>
          )}
        </div>
      </div>
    </main>
  );
}
