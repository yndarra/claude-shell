// Боковой чат (как «Ask in side chat» в десктопном Claude): вопрос о выделенном куске
// ответа, не засоряя основную переписку.
//
// Как устроен: при открытии приложение ответвляет текущую сессию (форк по тот ход, где
// выделен текст) — боковой чат видит весь контекст до этого места, но всё, что в нём
// обсуждается, остаётся в ветке, а не в основной сессии. Здесь показываются только реплики
// самого бокового чата (история до развилки — та же, что в основной сессии). Ветка видна
// в списке сессий под родителем — её можно открыть целиком кнопкой в шапке.

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { RawMsg } from '../types';
import { buildItems } from '../lib/items';
import { t } from '../lib/i18n';
import { Transcript } from './Transcript';
import { Markdown } from './Markdown';
import { IconArrowUp, IconExternal, IconSparkle, IconStop, IconX } from './Icons';

export function SideChat(props: {
  sessionId: string;
  title: string;
  /** Выделенный текст — уходит в поле цитатой при открытии */
  quote: string;
  messages: RawMsg[];
  streaming: string;
  running: boolean;
  cwd: string;
  /** Запросы разрешений этой ветки (карточки рисует родитель) */
  perms: React.ReactNode;
  onSend: (text: string) => void;
  onStop: () => void;
  onOpenFull: () => void;
  onClose: () => void;
}) {
  // Поле ввода: при открытии — цитата выделенного и пустая строка для вопроса
  const [text, setText] = useState(() => quoteBlock(props.quote));
  const taRef = useRef<HTMLTextAreaElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const items = useMemo(() => buildItems(props.messages), [props.messages]);

  // Курсор — в конец, под цитату
  useEffect(() => {
    const ta = taRef.current;
    if (!ta) return;
    ta.focus();
    ta.setSelectionRange(ta.value.length, ta.value.length);
  }, [props.sessionId]);

  // Новая цитата в уже открытом чате (выделил ещё кусок) — дописать в поле
  const lastQuote = useRef(props.quote);
  useEffect(() => {
    if (props.quote === lastQuote.current) return;
    lastQuote.current = props.quote;
    setText((t) => (t.trim() ? t.replace(/\s*$/, '') + '\n\n' : '') + quoteBlock(props.quote));
    requestAnimationFrame(() => {
      const ta = taRef.current;
      if (!ta) return;
      ta.focus();
      ta.setSelectionRange(ta.value.length, ta.value.length);
    });
  }, [props.quote]);

  // Ответ печатается — держим низ (если не ушёл вверх сам)
  const stick = useRef(true);
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [items, props.streaming, props.running]);

  // Как в основном поле: первую секунду после отправки «Стоп» (он встаёт под курсор) не срабатывает
  const sentAt = useRef(0);
  const send = () => {
    sentAt.current = Date.now();
    const t = text.trim();
    if (!t) return;
    props.onSend(t);
    setText('');
    stick.current = true;
  };

  return (
    <aside className="side-panel side-chat">
      <div className="side-chat-head">
        <span className="side-chat-title" title={props.title}>
          {t('Боковой чат')}
        </span>
        <span className="spacer" />
        <button className="icon-btn small" title={t('Открыть ветку целиком в окне')} onClick={props.onOpenFull}>
          <IconExternal size={14} />
        </button>
        <button className="icon-btn small" title={t('Закрыть (ветка останется в списке сессий)')} onClick={props.onClose}>
          <IconX size={14} />
        </button>
      </div>
      <div
        className="side-chat-scroll"
        ref={scrollRef}
        onScroll={(e) => {
          const el = e.currentTarget;
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight <= 4;
        }}
      >
        {!items.length && !props.streaming && (
          <div className="side-chat-empty muted">
            {t('Спроси о выделенном — ответ останется здесь и не попадёт в основную переписку. Claude видит всё, что было до этого места.')}
          </div>
        )}
        <Transcript items={items} cwd={props.cwd} running={props.running} sessionId={props.sessionId} />
        {props.streaming && (
          <div className="item item-text">
            <div className="assistant-text streaming">
              <Markdown text={props.streaming} cwd={props.cwd} />
            </div>
          </div>
        )}
        {props.perms}
      </div>
      {props.running && (
        <div className="status-line side-chat-status">
          <IconSparkle size={16} className="spin-slow" />
          <span>{t('Работаю…')}</span>
        </div>
      )}
      <div className="side-chat-input composer">
        <div className="composer-input">
          <textarea
            ref={taRef}
            rows={1}
            value={text}
            placeholder={t('Вопрос о выделенном…')}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                send();
              } else if (e.key === 'Escape' && props.running) {
                e.preventDefault();
                props.onStop();
              }
            }}
          />
          {props.running && !text.trim() ? (
            <button className="send-btn stop" title={t('Остановить (Esc)')} onClick={() => Date.now() - sentAt.current >= 1000 && props.onStop()}>
              <IconStop size={14} />
            </button>
          ) : (
            <button className="send-btn" title={props.running ? t('В очередь (Enter)') : t('Отправить (Enter)')} disabled={!text.trim()} onClick={send}>
              <IconArrowUp size={16} />
            </button>
          )}
        </div>
      </div>
    </aside>
  );
}

/** Выделенный текст → цитата Markdown («> » перед каждой строкой) и пустая строка под ответ. */
export function quoteBlock(text: string): string {
  const t = text.replace(/\r/g, '').trim();
  if (!t) return '';
  return (
    t
      .split('\n')
      .map((l) => (l.trim() ? '> ' + l : '>'))
      .join('\n') + '\n\n'
  );
}
