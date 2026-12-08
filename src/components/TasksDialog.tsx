// Страница «Задачи по расписанию» (как Scheduled в десктопе): твои задачи (вкл/выкл, запустить
// сейчас, изменить, удалить), ниже — шаблоны карточками; форма задачи — окном поверх.
// Запускает их главный процесс (electron/scheduler.mjs), пока приложение открыто.
import { useState, type ReactNode } from 'react';
import type { Account, ModelOption, ScheduledTask, TaskSchedule } from '../types';
import { EFFORTS, MODES, resetText } from '../lib/format';
import { t, tn } from '../lib/i18n';
import { Modal } from './Dialogs';
import { IconClock, IconSidebar, IconX } from './Icons';

// Списки вычисляются при загрузке — смена языка всё равно перезагружает окно
const SCHEDULE_KINDS: { value: TaskSchedule['kind']; label: string }[] = [
  { value: 'daily', label: t('Каждый день') },
  { value: 'weekdays', label: t('По будням') },
  { value: 'weekly', label: t('Раз в неделю') },
  { value: 'hourly', label: t('Каждые N часов') },
];
const WEEKDAYS = [t('Воскресенье'), t('Понедельник'), t('Вторник'), t('Среда'), t('Четверг'), t('Пятница'), t('Суббота')];

/** Расписание словами: «Каждый день в 09:00», «Понедельник, 10:30», «Каждые 3 ч». */
export function scheduleText(s: TaskSchedule) {
  // По-русски «Каждые 3 ч» (сокращение не склоняется), по-английски «Every 3 hours» / «Every 1 hour»
  if (s.kind === 'hourly') return t('Каждые {n}', { n: tn(s.every || 1, ['ч', 'ч', 'ч'], ['hour', 'hours']) });
  if (s.kind === 'weekly') return `${WEEKDAYS[s.day ?? 1]}, ${s.time}`;
  return t('{when} в {time}', { when: s.kind === 'weekdays' ? t('По будням') : t('Каждый день'), time: s.time });
}

/** Значок шаблона — линейный, как остальные (24×24, цвет текста) */
const TplIcon = ({ children }: { children: ReactNode }) => (
  <svg width={20} height={20} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round">
    {children}
  </svg>
);

/** Шаблоны задач (как в десктопе): название, описание, расписание, текст задания */
const TEMPLATES: { name: string; desc: string; prompt: string; schedule: TaskSchedule; icon: ReactNode }[] = [
  {
    name: 'Брифинг',
    desc: 'Сводка календаря, почты и сообщений.',
    prompt: 'Сделай утренний брифинг: что у меня сегодня в календаре, важные новые письма и сообщения. Коротко, по пунктам, сначала самое срочное.',
    schedule: { kind: 'weekdays', time: '07:18' },
    icon: <TplIcon><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" /></TplIcon>,
  },
  {
    name: 'Разбор почты',
    desc: 'Разложить входящие по важности и набросать ответы на срочные.',
    prompt: 'Разбери входящие письма: разложи по важности, у срочных набросай черновики ответов. В конце — короткий список, что требует моего решения.',
    schedule: { kind: 'weekdays', time: '07:52' },
    icon: <TplIcon><path d="M4 6h16v12H4zM4 7l8 6 8-6" /></TplIcon>,
  },
  {
    name: 'Проверка системы',
    desc: 'Следить за сервисами: ошибки, сбои и проблемы с производительностью.',
    prompt: 'Проверь состояние моих сервисов и логи за последние сутки: ошибки, сбои, медленные места. Сообщи, что требует внимания, и предложи, что сделать.',
    schedule: { kind: 'daily', time: '07:47' },
    icon: <TplIcon><rect x="3" y="4" width="18" height="16" rx="2" /><path d="m7 15 3-4 3 2 4-5" /></TplIcon>,
  },
  {
    name: 'Разбор задач',
    desc: 'Просмотреть и разложить новые задачи, баги и запросы.',
    prompt: 'Просмотри новые задачи (issues) в репозитории: разложи на баги, запросы и вопросы, оцени срочность, отметь дубли. Итог — таблицей.',
    schedule: { kind: 'weekdays', time: '07:23' },
    icon: <TplIcon><path d="m4 7 2 2 3-3M4 16l2 2 3-3M12 7.5h8M12 16.5h8" /></TplIcon>,
  },
  {
    name: 'Сводка по PR',
    desc: 'Открытые PR, статус ревью и что требует внимания.',
    prompt: 'Сделай сводку по открытым pull request: статус ревью, что висит дольше всего, где нужен мой ответ или ревью.',
    schedule: { kind: 'weekdays', time: '07:49' },
    icon: <TplIcon><circle cx="6" cy="6" r="2" /><circle cx="6" cy="18" r="2" /><circle cx="18" cy="18" r="2" /><path d="M6 8v8M18 16V9a2 2 0 0 0-2-2h-4M14 5l-2 2 2 2" /></TplIcon>,
  },
  {
    name: 'Проверка зависимостей',
    desc: 'Устаревшие пакеты, исправления безопасности и ломающие изменения.',
    prompt: 'Проверь зависимости проекта: что устарело, какие есть исправления безопасности, где обновление ломает совместимость. Предложи порядок обновления.',
    schedule: { kind: 'weekly', time: '09:16', day: 1 },
    icon: <TplIcon><path d="M12 3 5 6v5c0 4.5 3 8 7 10 4-2 7-5.5 7-10V6z" /><path d="m9.5 12 2 2 3.5-4" /></TplIcon>,
  },
  {
    name: 'Заметки к выпуску',
    desc: 'Черновик заметок о выпуске для пользователей по изменениям в main.',
    prompt: 'Посмотри изменения в main за неделю и набросай заметки о выпуске для пользователей: что нового, что исправлено, что изменилось в поведении.',
    schedule: { kind: 'weekly', time: '17:00', day: 5 },
    icon: <TplIcon><path d="M7 3h7l4 4v14H7z" /><path d="M14 3v4h4M10 12h5M10 16h5" /></TplIcon>,
  },
  {
    name: 'Нестабильные тесты',
    desc: 'Тесты, которые то проходят, то падают в последних прогонах CI.',
    prompt: 'Найди нестабильные тесты: те, что в последних прогонах CI то проходят, то падают. Для каждого — вероятная причина и как починить.',
    schedule: { kind: 'weekly', time: '09:54', day: 1 },
    icon: <TplIcon><path d="M9 3h6M10 3v6l-5 9a2 2 0 0 0 1.8 3h10.4a2 2 0 0 0 1.8-3l-5-9V3" /><path d="M7.5 15h9" /></TplIcon>,
  },
];

function blankTask(cwd: string, accountId: string): ScheduledTask {
  return {
    id: '',
    name: '',
    prompt: '',
    cwd,
    accountId,
    permissionMode: 'acceptEdits',
    schedule: { kind: 'daily', time: '09:00', day: 1, every: 3 },
    sessionMode: 'new',
    enabled: true,
  };
}

export function TasksPage(props: {
  tasks: ScheduledTask[];
  accounts: Account[];
  /** Модели для выбора в задаче */
  models: ModelOption[];
  defaultCwd: string;
  defaultAccountId: string;
  sidebarOpen: boolean;
  onShowSidebar: () => void;
  onChanged: () => void;
}) {
  const [edit, setEdit] = useState<ScheduledTask | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState('');

  const save = async (list: ScheduledTask[]) => {
    setError('');
    const r: any = await window.api.saveTasks(list);
    if (r?.error) setError(r.error);
    props.onChanged();
  };
  const upsert = (t: ScheduledTask) => save(t.id ? props.tasks.map((x) => (x.id === t.id ? t : x)) : [...props.tasks, t]);

  if (edit) {
    const s = edit.schedule;
    const set = (patch: Partial<ScheduledTask>) => setEdit({ ...edit, ...patch });
    const setS = (patch: Partial<TaskSchedule>) => setEdit({ ...edit, schedule: { ...s, ...patch } });
    return (
      <Modal title={edit.id ? t('Задача') : t('Новая задача')} onClose={() => setEdit(null)} width={600}>
        <div className="form">
          <label>
            {t('Название')}
            <input className="text-input" value={edit.name} autoFocus placeholder={t('Например: утренняя сводка')} onChange={(e) => set({ name: e.target.value })} />
          </label>
          <label>
            {t('Что сделать (сообщение Claude)')}
            <textarea className="text-input" rows={5} value={edit.prompt} onChange={(e) => set({ prompt: e.target.value })} />
          </label>
          <label>
            {t('Папка')}
            <div className="add-row">
              <input value={edit.cwd} onChange={(e) => set({ cwd: e.target.value })} />
              <button
                className="btn small"
                onClick={async () => {
                  const p = await window.api.pickFolder(edit.cwd);
                  if (p) set({ cwd: p });
                }}
              >
                {t('Выбрать…')}
              </button>
            </div>
          </label>
          <div className="form-row">
            <label>
              {t('Когда')}
              <select value={s.kind} onChange={(e) => setS({ kind: e.target.value as TaskSchedule['kind'] })}>
                {SCHEDULE_KINDS.map((k) => (
                  <option key={k.value} value={k.value}>
                    {k.label}
                  </option>
                ))}
              </select>
            </label>
            {s.kind === 'weekly' && (
              <label>
                {t('День')}
                <select value={s.day ?? 1} onChange={(e) => setS({ day: Number(e.target.value) })}>
                  {WEEKDAYS.map((d, i) => (
                    <option key={i} value={i}>
                      {d}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {s.kind === 'hourly' ? (
              <label>
                {t('Каждые, ч')}
                <input type="number" min={1} max={168} value={s.every ?? 3} onChange={(e) => setS({ every: Number(e.target.value) })} />
              </label>
            ) : (
              <label>
                {t('Время')}
                <input type="time" value={s.time} onChange={(e) => setS({ time: e.target.value })} />
              </label>
            )}
          </div>
          <div className="form-row">
            <label>
              {t('Сессия')}
              <select value={edit.sessionMode} onChange={(e) => set({ sessionMode: e.target.value as 'new' | 'same' })}>
                <option value="new">{t('Новая каждый раз')}</option>
                <option value="same">{t('Продолжать одну и ту же')}</option>
              </select>
            </label>
            <label>
              {t('Аккаунт')}
              <select value={edit.accountId ?? props.defaultAccountId} onChange={(e) => set({ accountId: e.target.value })}>
                {props.accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              {t('Разрешения')}
              <select value={edit.permissionMode ?? 'acceptEdits'} onChange={(e) => set({ permissionMode: e.target.value })}>
                {MODES.map((m) => (
                  <option key={m.value} value={m.value}>
                    {m.label}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="form-row">
            <label>
              {t('Модель')}
              <select value={edit.model ?? ''} onChange={(e) => set({ model: e.target.value || undefined })}>
                <option value="">{t('Как по умолчанию')}</option>
                {props.models.map((m) => (
                  <option key={m.value} value={m.value}>
                    {m.displayName}
                  </option>
                ))}
              </select>
            </label>
            <label>
              {t('Усилие')}
              <select value={edit.effort ?? ''} onChange={(e) => set({ effort: e.target.value || undefined })}>
                <option value="">{t('Как по умолчанию')}</option>
                {EFFORTS.map((x) => (
                  <option key={x.value} value={x.value}>
                    {x.label}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <p className="modal-text muted">
            {t(
              'Задача запускается, пока приложение открыто. Пропущенный запуск (приложение было закрыто) выполнится при следующем старте, если прошло не больше 12 часов. Если Claude спросит разрешение — придёт уведомление, и задача подождёт ответа.',
            )}
          </p>
        </div>
        <div className="modal-actions">
          <button className="btn ghost" onClick={() => setEdit(null)}>
            {t('Отмена')}
          </button>
          <button
            className="btn primary"
            disabled={!edit.name.trim() || !edit.prompt.trim() || !edit.cwd.trim()}
            onClick={async () => {
              await upsert(edit);
              setEdit(null);
            }}
          >
            {t('Сохранить')}
          </button>
        </div>
      </Modal>
    );
  }

  return (
    <main className="main tasks-page">
      <header className="main-head drag">
        {!props.sidebarOpen && (
          <button className="icon-btn no-drag" title={t('Показать панель (Ctrl+B)')} onClick={props.onShowSidebar}>
            <IconSidebar size={17} />
          </button>
        )}
        <span className="head-title plain">{t('Задачи по расписанию')}</span>
        <span className="spacer" />
        <button className="btn small primary no-drag tasks-new" onClick={() => setEdit(blankTask(props.defaultCwd, props.defaultAccountId))}>
          {t('Новая задача')}
        </button>
      </header>
      <div className="tasks-scroll">
        <div className="column">
          {!props.tasks.length && <p className="modal-text muted">{t('Пока нет задач. Например: каждое утро собирать сводку по проекту, раз в неделю чистить логи.')}</p>}
          <div className="tasks">
            {/* Переменная задачи — task, а не t: t — функция перевода */}
            {props.tasks.map((task) => (
              <div key={task.id} className={`task-card ${task.enabled ? '' : 'off'}`}>
                <label className="task-toggle" title={task.enabled ? t('Выключить') : t('Включить')}>
                  <input type="checkbox" checked={task.enabled} onChange={() => upsert({ ...task, enabled: !task.enabled })} />
                </label>
                <div className="task-main">
                  <div className="task-name">{task.name}</div>
                  <div className="task-sub">
                    {scheduleText(task.schedule)}
                    {task.enabled && task.nextRunAt ? ` · ${t('Следующий запуск {when}', { when: resetText(task.nextRunAt) })}` : ''}
                    {task.lastResult ? ` · ${task.lastResult}` : ''}
                  </div>
                </div>
                <button
                  className="btn small"
                  disabled={busy === task.id}
                  onClick={async () => {
                    setBusy(task.id);
                    await window.api.runTask(task.id);
                    setBusy(null);
                    props.onChanged();
                  }}
                >
                  {busy === task.id ? <span className="spinner" /> : t('Запустить сейчас')}
                </button>
                <button className="btn small ghost" onClick={() => setEdit(task)}>
                  {t('Изменить')}
                </button>
                <button className="icon-btn" title={t('Удалить задачу')} onClick={() => save(props.tasks.filter((x) => x.id !== task.id))}>
                  <IconX size={15} />
                </button>
              </div>
            ))}
          </div>
          {error && <div className="form-error">{error}</div>}
          {/* Шаблоны (как в десктопе): клик — форма новой задачи, уже заполненная */}
          <div className="tasks-sep" />
          <div className="tpl-grid">
            {TEMPLATES.map((tp) => (
              <button
                key={tp.name}
                className="tpl-card"
                onClick={() => setEdit({ ...blankTask(props.defaultCwd, props.defaultAccountId), name: t(tp.name), prompt: t(tp.prompt), schedule: { ...tp.schedule } })}
              >
                <span className="tpl-icon">{tp.icon}</span>
                <span className="tpl-text">
                  <span className="tpl-name">{t(tp.name)}</span>
                  <span className="tpl-desc">{t(tp.desc)}</span>
                  <span className="tpl-when">
                    <IconClock size={15} />
                    {scheduleText({ every: 3, ...tp.schedule })}
                  </span>
                </span>
              </button>
            ))}
          </div>
        </div>
      </div>
    </main>
  );
}
