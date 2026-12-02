// Окно «Задачи по расписанию»: список задач (вкл/выкл, запустить сейчас, изменить, удалить)
// и форма задачи. Запускает их главный процесс (electron/scheduler.mjs), пока приложение открыто.
import { useState } from 'react';
import type { Account, ScheduledTask, TaskSchedule } from '../types';
import { MODES, resetText } from '../lib/format';
import { t, tn } from '../lib/i18n';
import { Modal } from './Dialogs';
import { IconX } from './Icons';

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

export function TasksDialog(props: {
  tasks: ScheduledTask[];
  accounts: Account[];
  defaultCwd: string;
  defaultAccountId: string;
  onClose: () => void;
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
    <Modal title={t('Задачи по расписанию')} onClose={props.onClose} width={640}>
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
      <div className="modal-actions">
        <button className="btn primary" onClick={() => setEdit(blankTask(props.defaultCwd, props.defaultAccountId))}>
          {t('Новая задача')}
        </button>
      </div>
    </Modal>
  );
}
