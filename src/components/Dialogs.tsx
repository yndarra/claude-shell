// Модальные окна: аккаунты и вход через браузер, переименование/название,
// подтверждение (удаление), «сессия занята».
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { Account, AccountInfo, Holder, Limits, ShellEvent } from '../types';
import { getLang, setLang, t } from '../lib/i18n';
import { LimitsDetails } from './Limits';
import { AccountColorPicker } from './AccountColor';
import { IconX } from './Icons';

export function Modal({ title, onClose, children, width = 560 }: { title: string; onClose: () => void; children: ReactNode; width?: number }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    // Нативный браузер справа рисуется поверх интерфейса — прячем его, пока открыто окно
    window.api.browserOcclude(true);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.api.browserOcclude(false);
    };
  }, [onClose]);
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" style={{ width }}>
        <div className="modal-head">
          <span>{title}</span>
          <button className="icon-btn" onClick={onClose} title={t('Закрыть')}>
            <IconX size={16} />
          </button>
        </div>
        <div className="modal-body">{children}</div>
      </div>
    </div>
  );
}

// Вычисляется при загрузке — смена языка всё равно перезагружает окно
const KIND_LABEL: Record<Account['kind'], string> = {
  cli: t('Логин терминала — общий с claude в Warp'),
  oauth: t('Вход через браузер'),
  token: t('Токен setup-token (старый способ)'),
  apikey: t('API-ключ Anthropic'),
};

/** Состояние идущего входа через браузер. */
type LoginState = { loginId: string; accountId?: string; url?: string; error?: string; done?: string } | null;

export function AccountsDialog(props: {
  accounts: Account[];
  accountInfo: Record<string, AccountInfo>;
  limits: Record<string, Limits>;
  defaultAccountId: string;
  /** Сразу начать вход для этого аккаунта ('' — новый аккаунт) */
  loginFor?: string;
  /** Подключён модуль входа через claude.ai (electron/extras) — иначе вход через браузер не предлагаем */
  claudeaiLogin: boolean;
  onClose: () => void;
  onChanged: () => void;
}) {
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [email, setEmail] = useState('');
  const [login, setLogin] = useState<LoginState>(null);
  const [code, setCode] = useState('');
  const [showToken, setShowToken] = useState(false);
  const [name, setName] = useState('');
  const [token, setToken] = useState('');
  const [addError, setAddError] = useState('');
  const [keyName, setKeyName] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [keyError, setKeyError] = useState('');
  const loginRef = useRef<LoginState>(null);
  loginRef.current = login;

  // События входа из главного процесса
  useEffect(() => {
    return window.api.onEvent((ev: ShellEvent) => {
      if (ev.kind !== 'login' || ev.loginId !== loginRef.current?.loginId) return;
      if (ev.url) setLogin((l) => (l ? { ...l, url: ev.url } : l));
      if (ev.error) setLogin((l) => (l ? { ...l, error: ev.error } : l));
      if (ev.done) {
        setLogin((l) => (l ? { ...l, done: ev.email || t('готово') } : l));
        props.onChanged();
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const startLogin = async (accountId?: string) => {
    if (loginRef.current && !loginRef.current.error && !loginRef.current.done) await window.api.loginCancel(loginRef.current.loginId);
    setCode('');
    const r: any = await window.api.loginStart({ accountId, email: accountId ? undefined : email.trim() || undefined });
    if (r?.error) setLogin({ loginId: '', error: r.error });
    else setLogin({ loginId: r.loginId, accountId });
  };

  // Открыли окно ради входа (кнопка «Войти заново», /login, ошибка входа)
  useEffect(() => {
    if (props.claudeaiLogin && props.loginFor !== undefined) startLogin(props.loginFor || undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const close = () => {
    if (login && !login.error && !login.done) window.api.loginCancel(login.loginId);
    props.onClose();
  };

  const addToken = async () => {
    setAddError('');
    const r: any = await window.api.addAccount(name, token);
    if (r?.error) return setAddError(r.error);
    setName('');
    setToken('');
    setShowToken(false);
    props.onChanged();
  };

  /** Аккаунт по API-ключу Anthropic (console.anthropic.com) */
  const addApiKey = async () => {
    setKeyError('');
    const r: any = await window.api.addApiKeyAccount(keyName, apiKey);
    if (r?.error) return setKeyError(r.error);
    setKeyName('');
    setApiKey('');
    props.onChanged();
  };

  const loginName = login?.accountId ? props.accounts.find((a) => a.id === login.accountId)?.name : t('новый аккаунт');

  return (
    <Modal title={t('Аккаунты и настройки')} onClose={close} width={640}>
      {/* Язык интерфейса: окно перезагружается — все строки пересчитываются сразу */}
      <div className="settings-row">
        <span className="settings-label">{t('Язык интерфейса')}</span>
        <span className="seg">
          {(['ru', 'en'] as const).map((l) => (
            <button
              key={l}
              className={`seg-btn ${getLang() === l ? 'on' : ''}`}
              onClick={() => {
                if (getLang() === l) return;
                setLang(l);
                window.api.setDefaults({ language: l });
                window.location.reload();
              }}
            >
              {l === 'ru' ? 'Русский' : 'English'}
            </button>
          ))}
        </span>
      </div>
      {login && (
        <div className={`login-box ${login.error ? 'error' : login.done ? 'done' : ''}`}>
          {login.done ? (
            <>
              <b>{t('Вход выполнен:')}</b> {login.done}
              <button className="btn small" onClick={() => setLogin(null)}>
                {t('Ок')}
              </button>
            </>
          ) : login.error ? (
            <>
              <b>{t('Не получилось войти')}</b> ({loginName}): {login.error}
              <div className="login-actions">
                <button className="btn small primary" onClick={() => startLogin(login.accountId)}>
                  {t('Попробовать ещё раз')}
                </button>
                <button className="btn small ghost" onClick={() => setLogin(null)}>
                  {t('Закрыть')}
                </button>
              </div>
            </>
          ) : (
            <>
              <div className="login-title">
                {/* ?? '' — чтобы для удалённого аккаунта не вывелось «undefined» (раньше JSX просто ничего не рисовал) */}
                <span className="spinner" /> {t('Вход: {name}', { name: loginName ?? '' })}
              </div>
              <ol className="add-steps">
                <li>{t('В браузере открылась страница claude.ai — войди нужным аккаунтом (Google, почта) и нажми «Authorize».')}</li>
                <li>{t('Если там уже открыт другой аккаунт — переключись на нужный в меню claude.ai и обнови страницу входа.')}</li>
              </ol>
              <div className="login-actions">
                {login.url && (
                  <button className="btn small" onClick={() => window.api.openExternal(login.url!)}>
                    {t('Открыть страницу входа ещё раз')}
                  </button>
                )}
                <button className="btn small ghost" onClick={() => window.api.loginCancel(login.loginId).then(() => setLogin(null))}>
                  {t('Отмена')}
                </button>
              </div>
              <div className="add-row">
                <input placeholder={t('Код со страницы (только если она его показала)')} value={code} onChange={(e) => setCode(e.target.value)} />
                <button className="btn small" disabled={!code.trim()} onClick={() => window.api.loginCode(login.loginId, code)}>
                  {t('Отправить код')}
                </button>
              </div>
            </>
          )}
        </div>
      )}

      <div className="accounts">
        {props.accounts.map((a) => {
          const info = props.accountInfo[a.id];
          const lim = props.limits[a.id];
          return (
            <div key={a.id} className="account-card">
              <div className="account-head">
                <AccountColorPicker color={a.color} onChange={(c) => window.api.setAccountColor(a.id, c).then(props.onChanged)} />
                <input
                  className="account-name-input"
                  defaultValue={a.name}
                  onBlur={(e) => e.target.value !== a.name && window.api.renameAccount(a.id, e.target.value).then(props.onChanged)}
                />
                <label className="default-radio" title={t('Аккаунт для новых сессий')}>
                  <input type="radio" checked={props.defaultAccountId === a.id} onChange={() => window.api.setDefaults({ defaultAccountId: a.id }).then(props.onChanged)} />
                  {t('По умолчанию')}
                </label>
                {props.claudeaiLogin && (a.kind === 'cli' || a.kind === 'oauth') && (
                  <button className="btn small ghost" title={t('Войти в этот аккаунт заново через браузер')} onClick={() => startLogin(a.id)}>
                    {t('Войти заново')}
                  </button>
                )}
                {a.kind !== 'cli' &&
                  (confirmDelete === a.id ? (
                    <button className="btn danger small" onClick={() => window.api.removeAccount(a.id).then(props.onChanged)}>
                      {t('Точно удалить')}
                    </button>
                  ) : (
                    <button className="icon-btn" title={t('Удалить аккаунт из приложения')} onClick={() => setConfirmDelete(a.id)}>
                      <IconX size={15} />
                    </button>
                  ))}
              </div>
              <div className="account-sub">
                {KIND_LABEL[a.kind]}
                {info?.email && <> · {info.email}</>}
              </div>
              {a.kind !== 'apikey' && (
                <LimitsDetails
                  limits={lim}
                  info={info}
                  onRefresh={() => window.api.refreshAccount(a.id).then(props.onChanged)}
                  onLogin={props.claudeaiLogin ? () => startLogin(a.id) : undefined}
                />
              )}
            </div>
          );
        })}
      </div>

      <div className="add-account">
        <div className="add-title">{t('Добавить аккаунт')}</div>
        {/* API-ключ — способ, который Anthropic предусматривает для сторонних приложений */}
        <div className="add-row">
          <input placeholder={t('Название')} value={keyName} onChange={(e) => setKeyName(e.target.value)} />
          <input type="password" placeholder={t('API-ключ sk-ant-api…')} value={apiKey} onChange={(e) => setApiKey(e.target.value)} />
          <button className="btn" disabled={!apiKey.trim()} onClick={addApiKey}>
            {t('Добавить')}
          </button>
        </div>
        {keyError && <div className="form-error">{keyError}</div>}
        <p className="modal-text muted small-note">{t('Ключ создаётся на console.anthropic.com: оплата по токенам, без лимитов подписки. Хранится зашифрованным средствами Windows.')}</p>
        {!props.claudeaiLogin && (
          <p className="modal-text muted small-note">
            {t('Вход через claude.ai (подписка Pro/Max) в эту сборку не входит — правила Anthropic не разрешают сторонним приложениям его предлагать. «Логин терминала» использует то, чем залогинен сам Claude Code (claude в терминале).')}
          </p>
        )}
      </div>
      {props.claudeaiLogin && (
      <div className="add-account">
        <div className="add-title">{t('Вход через claude.ai')}</div>
        <p className="modal-text muted">
          {t(
            'Вход как в обычном Claude Code: откроется браузер, войдёшь в claude.ai — и всё. Вход хранится в отдельной папке аккаунта (~/.claude-shell/accounts) и сам продлевается; примерно раз в месяц claude.ai просит войти заново — приложение напомнит заранее.',
          )}
        </p>
        <div className="add-row">
          <input placeholder={t('Почта (необязательно — подставится на странице входа)')} value={email} onChange={(e) => setEmail(e.target.value)} />
          <button className="btn primary" disabled={!!login && !login.error && !login.done} onClick={() => startLogin()}>
            {t('Войти через браузер')}
          </button>
        </div>
        <button className="link-btn small-note" onClick={() => setShowToken(!showToken)}>
          {showToken ? t('Скрыть') : t('Старый способ: токен claude setup-token')}
        </button>
        {showToken && (
          <>
            <div className="add-row">
              <input placeholder={t('Название')} value={name} onChange={(e) => setName(e.target.value)} />
              <input type="password" placeholder={t('Токен sk-ant-oat01-…')} value={token} onChange={(e) => setToken(e.target.value)} />
              <button className="btn" disabled={!token.trim()} onClick={addToken}>
                {t('Добавить')}
              </button>
            </div>
            {addError && <div className="form-error">{addError}</div>}
          </>
        )}
      </div>
      )}
    </Modal>
  );
}

/** Ввод строки (переименовать сессию, назвать группу). */
export function RenameDialog({ title, heading = t('Переименовать сессию'), onSave, onClose }: { title: string; heading?: string; onSave: (t: string) => void; onClose: () => void }) {
  const [value, setValue] = useState(title);
  return (
    <Modal title={heading} onClose={onClose} width={460}>
      <input
        className="text-input"
        autoFocus
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onFocus={(e) => e.target.select()}
        onKeyDown={(e) => e.key === 'Enter' && value.trim() && onSave(value.trim())}
      />
      <div className="modal-actions">
        <button className="btn ghost" onClick={onClose}>
          {t('Отмена')}
        </button>
        <button className="btn primary" disabled={!value.trim()} onClick={() => onSave(value.trim())}>
          {t('Сохранить')}
        </button>
      </div>
    </Modal>
  );
}

/** Подтверждение действия (удаление сессии и т.п.). */
export function ConfirmDialog(props: { heading: string; text: ReactNode; confirm: string; danger?: boolean; onConfirm: () => void; onClose: () => void }) {
  return (
    <Modal title={props.heading} onClose={props.onClose} width={480}>
      <div className="modal-text">{props.text}</div>
      <div className="modal-actions">
        <button className="btn ghost" onClick={props.onClose}>
          {t('Отмена')}
        </button>
        <button className={`btn ${props.danger ? 'danger' : 'primary'}`} autoFocus onClick={props.onConfirm}>
          {props.confirm}
        </button>
      </div>
    </Modal>
  );
}

/** Предупреждение: сессию держит десктоп или терминал. */
export function BusyDialog({ holders, onForce, onTakeOver, onClose }: { holders: Holder[]; onForce: () => void; onTakeOver: () => void; onClose: () => void }) {
  return (
    <Modal title={t('Сессия открыта в другом месте')} onClose={onClose} width={500}>
      <p className="modal-text">{t('Эту сессию сейчас держит другой процесс Claude:')}</p>
      <ul className="holders">
        {holders.map((h) => (
          <li key={h.pid}>
            {t(h.where)} <span className="muted">(PID {h.pid})</span>
          </li>
        ))}
      </ul>
      <p className="modal-text muted">
        {/* Текст разбит на две части вокруг команды <code>claude stop</code> — её не переводим */}
        {t('Если продолжить здесь, переписка может разойтись на две ветки. Лучше сначала архивировать сессию в десктопе (или выйти из неё в терминале, или')}{' '}
        <code>claude stop</code> {t('для фоновой).')}
      </p>
      <div className="modal-actions">
        <button className="btn ghost" onClick={onClose}>
          {t('Отмена')}
        </button>
        {/* Всё равно здесь — риск двух веток; «Забрать сюда» закрывает сессию там и отправляет */}
        <button className="btn ghost" onClick={onForce}>
          {t('Всё равно здесь')}
        </button>
        <button className="btn primary" onClick={onTakeOver} title={t('Закрыть сессию там и отправить здесь. Если там идёт ответ, он оборвётся')}>
          {t('Забрать сюда')}
        </button>
      </div>
    </Modal>
  );
}
