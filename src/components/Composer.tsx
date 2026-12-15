// Поле ввода как в Claude Code (десктоп): в рамке — вложенные картинки, текст и кнопка
// «Отправить / Стоп»; под рамкой — строка чипов только текстом: скрепка, аккаунт, режим
// разрешений, … папка сессии (меню как у выбора окружения в десктопе), модель, effort,
// и с самого правого края — кружки лимитов.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Account, AccountInfo, Limits, ModelOption, SlashCommand } from '../types';
import { EFFORTS, MODES, baseName, effortLabel, modeLabel, modelLabel, shortPath } from '../lib/format';
import { t } from '../lib/i18n';
import { Dropdown } from './Menu';
import { LimitRings } from './Limits';
import { AccountDot } from './AccountColor';
import { IconCheck, IconChevronDown, IconCopy, IconEnter, IconExternal, IconMic, IconPlus, IconSearch, IconStop, IconX, IconPhone } from './Icons';

export type Attachment = { mediaType: string; data: string; url: string };
export type Draft = { text: string; images: Attachment[] };

/** Читает файл картинки в base64 для отправки в Claude. */
function readImage(file: File): Promise<Attachment> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const url = String(reader.result);
      resolve({ mediaType: file.type || 'image/png', data: url.split(',')[1] ?? '', url });
    };
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

/**
 * Чип папки сессии и меню над ним (как «Choose environment» в десктопе):
 * поиск, список недавних папок с галочкой у текущей, «Выбрать папку…».
 * У уже начатой сессии папку не сменить (CLI ищет переписку по папке) —
 * тогда в меню только «Открыть в проводнике» и «Копировать путь».
 */
function FolderChip(props: { cwd: string; home?: string; recent: string[]; locked: boolean; onPick?: (v: string) => void; onOpen: () => void }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const ref = useRef<HTMLDivElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; bottom: number } | null>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current?.contains(e.target as Node) || pop.current?.contains(e.target as Node)) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [open]);

  // Меню — над чипом, не за краем окна
  useLayoutEffect(() => {
    if (!open || !ref.current || !pop.current) return;
    const a = ref.current.getBoundingClientRect();
    const w = pop.current.getBoundingClientRect().width;
    setPos({ left: Math.max(8, Math.min(a.left, window.innerWidth - w - 8)), bottom: window.innerHeight - a.top + 6 });
  }, [open]);

  const all = [...new Set([props.cwd, ...props.recent].filter(Boolean))];
  const list = q ? all.filter((c) => c.toLowerCase().includes(q.toLowerCase())) : all;
  const pick = (v: string) => {
    setOpen(false);
    setQ('');
    props.onPick?.(v);
  };

  return (
    <div className="dropdown folder-chip" ref={ref}>
      <button className={`chip ${open ? 'active' : ''}`} title={props.cwd} onClick={() => setOpen(!open)}>
        <span className="chip-label">{baseName(props.cwd) || t('Папка')}</span>
        <IconChevronDown size={13} className="chip-caret" />
      </button>
      {open && (
        <div className="menu folder-menu" ref={pop} style={pos ? { position: 'fixed', left: pos.left, bottom: pos.bottom } : { position: 'fixed', left: -9999, bottom: 0 }}>
          {!props.locked && (
            <div className="folder-search">
              <IconSearch size={13} />
              <input autoFocus placeholder={t('Поиск папок')} value={q} onChange={(e) => setQ(e.target.value)} />
            </div>
          )}
          <div className="menu-section">{props.locked ? t('Папка этой сессии') : t('Этот компьютер')}</div>
          {(props.locked ? [props.cwd] : list).map((c) => (
            <button key={c} className={`menu-item ${props.locked ? 'static' : ''}`} title={c} onClick={() => !props.locked && pick(c)}>
              <span className="menu-text">
                <span className="menu-label">{baseName(c)}</span>
                <span className="menu-hint">{shortPath(c, props.home)}</span>
              </span>
              <span className="menu-check">{c === props.cwd && <IconCheck size={14} />}</span>
            </button>
          ))}
          {!props.locked && !list.length && <div className="menu-empty">{t('Ничего не нашлось')}</div>}
          <div className="menu-sep" />
          {!props.locked && (
            <button className="menu-item" onClick={() => pick('__pick')}>
              <IconPlus size={14} />
              <span className="menu-label">{t('Выбрать папку…')}</span>
            </button>
          )}
          <button
            className="menu-item"
            onClick={() => {
              setOpen(false);
              props.onOpen();
            }}
          >
            <IconExternal size={14} />
            <span className="menu-label">{t('Открыть в проводнике')}</span>
          </button>
          <button
            className="menu-item"
            onClick={() => {
              setOpen(false);
              navigator.clipboard.writeText(props.cwd);
            }}
          >
            <IconCopy size={14} />
            <span className="menu-label">{t('Копировать путь')}</span>
          </button>
          {props.locked && <div className="menu-note">{t('У начатой сессии папку не сменить — для другой папки начни новую сессию')}</div>}
        </div>
      )}
    </div>
  );
}

export function Composer(props: {
  draft: Draft;
  setDraft: (d: Draft) => void;
  onSend: () => void;
  onStop: () => void;
  running: boolean;
  placeholder: string;
  autoFocusKey: string;
  // Чипы
  mode: string;
  onMode: (v: string) => void;
  model: string;
  models: ModelOption[];
  onModel: (v: string) => void;
  effort: string;
  onEffort: (v: string) => void;
  accountId: string;
  accounts: Account[];
  limits: Record<string, Limits>;
  accountInfo: Record<string, AccountInfo>;
  onRefreshLimits: (accountId: string) => Promise<unknown> | void;
  onLogin: (accountId: string) => void;
  onAccount: (v: string) => void;
  onManageAccounts: () => void;
  // Папка: у новой сессии выбирается (onCwd), у начатой — только показывается
  cwd: string;
  home?: string;
  recentCwds: string[];
  /** Remote Control включён: ссылка и действия (значок с меню слева от папки) */
  remoteUrl?: string | null;
  onRemote?: (action: 'open' | 'copy' | 'off') => void;
  onCwd?: (v: string) => void;
  onOpenFolder: (cwd: string) => void;
  /** Команды для подсказки при вводе «/» */
  commands: SlashCommand[];
  /** Двойной Esc (как в терминале) — выбрать сообщение, к которому отмотать */
}) {
  const { draft, setDraft } = props;
  const taRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  // Подсказка команд: поле начинается с «/» и пробела ещё нет
  const [cmdIndex, setCmdIndex] = useState(0);
  const [cmdClosed, setCmdClosed] = useState(false);
  const cmdQuery = /^\/([\w:-]*)$/.exec(draft.text)?.[1]?.toLowerCase();
  const cmdList = cmdQuery === undefined || cmdClosed ? [] : props.commands.filter((c) => c.name.toLowerCase().startsWith(cmdQuery)).slice(0, 12);
  useEffect(() => {
    setCmdIndex(0);
    if (!draft.text.startsWith('/')) setCmdClosed(false);
  }, [draft.text]);
  const pickCommand = (c: SlashCommand) => {
    setDraft({ ...draft, text: `/${c.name} ` });
    taRef.current?.focus();
  };

  // Автовысота поля — средствами CSS (field-sizing: content, до 40 % окна). Раньше высоту
  // подгоняли так: height = auto → замер → высота. На миг поле сжималось в одну строку,
  // лента сверху становилась выше, браузер урезал её прокрутку — и прилипание ленты к низу
  // слетало при наборе текста, пока Claude отвечает.

  // Фокус при переключении сессии
  useEffect(() => {
    taRef.current?.focus();
  }, [props.autoFocusKey]);

  // Одна строка или несколько — как в десктопе. Пока текст влезает в строку: слева «+», текст,
  // справа кнопка. Не влез (или есть перенос Shift+Enter) — текст уходит наверх (минимум две
  // строки: текущая и пустая под перенос), а «+» и кнопка — отдельным рядом снизу, в котором
  // писать уже нельзя. Обратно в одну строку — когда текст снова влезает в ширину строки.
  const [multi, setMulti] = useState(false);
  const singleW = useRef(0);
  const measure = useRef<CanvasRenderingContext2D | null>(null);
  useLayoutEffect(() => {
    const ta = taRef.current;
    if (!ta) return;
    const text = draft.text;
    if (!multi) {
      singleW.current = ta.clientWidth;
      if (text.includes('\n') || ta.scrollHeight > ta.clientHeight + 2) setMulti(true);
    } else if (!text.includes('\n')) {
      const cs = getComputedStyle(ta);
      measure.current ??= document.createElement('canvas').getContext('2d');
      const ctx = measure.current;
      if (!ctx) return;
      ctx.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
      const pad = parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight);
      if (!text || ctx.measureText(text).width < singleW.current - pad - 6) setMulti(false);
    }
  }, [draft.text, multi]);
  // Высота поля меняется плавно (строки добавились, перешли в «несколько строк» и обратно)
  const boxRef = useRef<HTMLDivElement>(null);
  const lastH = useRef(0);
  useLayoutEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const h = el.offsetHeight;
    if (lastH.current && Math.abs(h - lastH.current) > 1) {
      el.style.overflow = 'hidden';
      const a = el.animate([{ height: lastH.current + 'px' }, { height: h + 'px' }], { duration: 140, easing: 'cubic-bezier(.2,.7,.3,1)' });
      a.onfinish = a.oncancel = () => (el.style.overflow = '');
    }
    lastH.current = h;
  });
  // Длинный черновик: вернулся к сессии — поле прокручено туда же, где было (по умолчанию — в самый низ)
  const scrollPos = useRef<Record<string, number>>({});
  useLayoutEffect(() => {
    const ta = taRef.current;
    if (!ta) return;
    const key = String(props.autoFocusKey ?? '');
    ta.scrollTop = scrollPos.current[key] ?? ta.scrollHeight;
    return () => {
      scrollPos.current[key] = ta.scrollTop;
    };
  }, [props.autoFocusKey]);

  const addFiles = async (files: FileList | File[]) => {
    const imgs = await Promise.all([...files].filter((f) => f.type.startsWith('image/')).map(readImage));
    if (imgs.length) setDraft({ ...draft, images: [...draft.images, ...imgs] });
  };

  const canSend = !!draft.text.trim() || draft.images.length > 0;
  // После отправки кнопка «Отправить» сразу становится «Стоп» — прямо под курсором. Второй клик
  // (двойной клик, дрогнула рука) останавливал ход, а Claude Code при такой ранней остановке
  // выбрасывает только что отправленную реплику. Поэтому первую секунду после отправки «Стоп» молчит.
  const sentAt = useRef(0);
  const sendNow = () => {
    sentAt.current = Date.now();
    props.onSend();
  };
  const stopClick = () => {
    if (Date.now() - sentAt.current < 1000) return;
    props.onStop();
  };
  const modelInfo = props.models.find((m) => m.value === props.model);
  const efforts = modelInfo?.efforts?.length ? EFFORTS.filter((e) => modelInfo.efforts!.includes(e.value)) : EFFORTS;
  const cycleMode = () => {
    const order = ['default', 'acceptEdits', 'plan'];
    const i = order.indexOf(props.mode);
    props.onMode(order[(i + 1) % order.length]);
  };

  // «!» в начале — команда оболочки (как bash-режим терминального Claude Code)
  const bashMode = draft.text.startsWith('!');

  return (
    <div
      className="composer-wrap"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        if (e.dataTransfer.files.length) addFiles(e.dataTransfer.files);
      }}
    >
      <div className={`composer ${bashMode ? 'bash-mode' : ''}`} ref={boxRef}>
        {bashMode && <div className="bash-hint">{t('Команда оболочки — выполнится в папке сессии, вывод увидит Claude со следующим сообщением')}</div>}
        {draft.images.length > 0 && (
          <div className="attachments">
            {draft.images.map((img, i) => (
              <div key={i} className="attachment">
                <img src={img.url} alt="" />
                <button className="attachment-x" title={t('Убрать')} onClick={() => setDraft({ ...draft, images: draft.images.filter((_, j) => j !== i) })}>
                  <IconX size={12} />
                </button>
              </div>
            ))}
          </div>
        )}
        {cmdList.length > 0 && (
          <div className="cmd-menu">
            {cmdList.map((c, i) => (
              <button
                key={c.name}
                className={`cmd-item ${i === cmdIndex ? 'on' : ''}`}
                onMouseEnter={() => setCmdIndex(i)}
                onMouseDown={(e) => {
                  e.preventDefault();
                  pickCommand(c);
                }}
              >
                <span className="cmd-name">/{c.name}</span>
                {c.hint && <span className="cmd-hint">{c.hint}</span>}
                {c.description && <span className="cmd-desc">{c.description}</span>}
              </button>
            ))}
          </div>
        )}
        <div className={`composer-input ${multi ? 'multi' : ''}`}>
          {/* «+» внутри поля слева (как в десктопе) — добавить картинку */}
          <button className="comp-btn comp-plus" title={t('Добавить картинку')} onClick={() => fileRef.current?.click()}>
            <IconPlus size={17} />
          </button>
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            multiple
            hidden
            onChange={(e) => {
              if (e.target.files) addFiles(e.target.files);
              e.target.value = '';
            }}
          />
          <textarea
            ref={taRef}
            rows={1}
            value={draft.text}
            placeholder={props.placeholder}
            onChange={(e) => setDraft({ ...draft, text: e.target.value })}
            onPaste={(e) => {
              const files = [...e.clipboardData.files].filter((f) => f.type.startsWith('image/'));
              if (files.length) {
                e.preventDefault();
                addFiles(files);
              }
            }}
            onKeyDown={(e) => {
              // Подсказка команд: стрелки — выбор, Tab — подставить, Enter — подставить (или выполнить уже набранную), Esc — закрыть
              if (cmdList.length) {
                if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                  e.preventDefault();
                  setCmdIndex((i) => (i + (e.key === 'ArrowDown' ? 1 : -1) + cmdList.length) % cmdList.length);
                  return;
                }
                const sel = cmdList[cmdIndex];
                if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey && sel && draft.text !== '/' + sel.name)) {
                  e.preventDefault();
                  pickCommand(sel);
                  return;
                }
                if (e.key === 'Escape') {
                  e.preventDefault();
                  setCmdClosed(true);
                  return;
                }
              }
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                if (canSend) sendNow();
              // Esc (прервать ответ) и Esc Esc («Отмотать к…») — общий обработчик окна в App:
              // работают, где бы ни был фокус, а не только в поле ввода
              } else if (e.key === 'Tab' && e.shiftKey) {
                e.preventDefault();
                cycleMode();
              }
            }}
          />
          {/* Справа: идёт ответ и поле пустое — стоп; есть текст — отправить (стрелка как на Enter);
              пусто — микрофон (голосовой ввод Windows). Без цветной подложки, как в десктопе */}
          {props.running && !canSend ? (
            <button className="comp-btn comp-stop" title={t('Остановить (Esc)')} onClick={stopClick}>
              <IconStop size={17} />
            </button>
          ) : canSend ? (
            <button className="comp-btn comp-send" title={props.running ? t('В очередь (Enter)') : t('Отправить (Enter)')} onClick={sendNow}>
              <IconEnter size={17} />
            </button>
          ) : (
            <button
              className="comp-btn comp-mic"
              title={t('Диктовка — голосовой ввод Windows (Win+H)')}
              onClick={() => {
                taRef.current?.focus();
                window.api.dictate();
              }}
            >
              <IconMic size={17} />
            </button>
          )}
        </div>
      </div>

      <div className="composer-bar">
        <Dropdown
          value={props.accountId}
          title={t('Аккаунт, с которого идут сообщения')}
          label={props.accounts.find((a) => a.id === props.accountId)?.name ?? t('Аккаунт')}
          // Цвет аккаунта — кружком перед именем (если выбран)
          icon={props.accounts.find((a) => a.id === props.accountId)?.color ? <AccountDot color={props.accounts.find((a) => a.id === props.accountId)?.color} size={9} /> : undefined}
          className="account-chip"
          options={[
            ...props.accounts.map((a) => ({
              value: a.id,
              label: a.name,
              right: <LimitRings passive limits={props.limits[a.id]} info={props.accountInfo[a.id]} name={a.name} withText />,
            })),
            { value: '__manage', label: t('Управление аккаунтами…') },
          ]}
          onChange={(v) => (v === '__manage' ? props.onManageAccounts() : props.onAccount(v))}
        />
        <Dropdown
          value={props.mode}
          title={t('Режим разрешений (Shift+Tab)')}
          label={modeLabel(props.mode)}
          className={props.mode === 'bypassPermissions' ? 'danger' : props.mode === 'plan' ? 'plan' : ''}
          options={MODES.map((m) => ({ value: m.value, label: m.label, hint: m.hint, danger: m.value === 'bypassPermissions' }))}
          onChange={props.onMode}
        />
        <span className="spacer" />
        {/* Remote Control включён — маленький значок вместо постоянной плашки; меню: открыть, ссылка, выключить */}
        {props.remoteUrl && (
          <Dropdown
            className="rc-chip"
            value=""
            title={t('Remote Control включён — продолжай с телефона (приложение Claude → Code) или в браузере.')}
            icon={<IconPhone size={13} />}
            label="Remote"
            options={[
              { value: 'open', label: t('Открыть') },
              { value: 'copy', label: t('Копировать ссылку') },
              { value: 'off', label: t('Выключить') },
            ]}
            onChange={(v) => props.onRemote?.(v as 'open' | 'copy' | 'off')}
          />
        )}
        <FolderChip cwd={props.cwd} home={props.home} recent={props.recentCwds} locked={!props.onCwd} onPick={props.onCwd} onOpen={() => props.onOpenFolder(props.cwd)} />
        <Dropdown
          value={props.model}
          title={t('Модель')}
          label={modelLabel(props.model, props.models)}
          options={props.models.map((m) => ({ value: m.value, label: m.value === 'default' ? t('По умолчанию') : m.displayName, hint: m.description }))}
          onChange={props.onModel}
        />
        <Dropdown value={props.effort} title={t('Глубина размышлений (effort)')} label={effortLabel(props.effort)} options={efforts} onChange={props.onEffort} />
        {/* 17 px: кольцо рисуется 15 строками пикселей — нечётно, как цифры чипов (9), и встаёт ровно по середине */}
        <LimitRings
          ringSize={17}
          limits={props.limits[props.accountId]}
          info={props.accountInfo[props.accountId]}
          name={props.accounts.find((a) => a.id === props.accountId)?.name}
          onRefresh={() => props.onRefreshLimits(props.accountId)}
          onLogin={() => props.onLogin(props.accountId)}
        />
      </div>
    </div>
  );
}
