// Карточка запроса разрешения над полем ввода — как в десктопе:
// обычные инструменты (Разрешить / Всегда / Отклонить с пояснением),
// вопрос Claude (AskUserQuestion) с вариантами и утверждение плана (ExitPlanMode).
import { useEffect, useRef, useState } from 'react';
import type { PermissionRequest } from '../types';
import { toolSubject, toolTitle } from '../lib/format';
import { t } from '../lib/i18n';
import { DiffView } from './Transcript';
import { Markdown } from './Markdown';
import { IconShield, ToolIcon } from './Icons';

type Reply = Parameters<Window['api']['answerPermission']>[0];

export function PermissionCard({ req, cwd, onReply }: { req: PermissionRequest; cwd: string; onReply: (r: Reply) => void }) {
  if (req.toolName === 'AskUserQuestion') return <QuestionCard req={req} onReply={onReply} />;
  if (req.toolName === 'ExitPlanMode') return <PlanCard req={req} cwd={cwd} onReply={onReply} />;
  return <ToolPermission req={req} cwd={cwd} onReply={onReply} />;
}

/** Обычный запрос на инструмент. */
function ToolPermission({ req, cwd, onReply }: { req: PermissionRequest; cwd: string; onReply: (r: Reply) => void }) {
  const [feedback, setFeedback] = useState('');
  const [showFeedback, setShowFeedback] = useState(false);
  const allowRef = useRef<HTMLButtonElement>(null);
  const denyRef = useRef<HTMLButtonElement>(null);
  const input = req.input ?? {};

  // Фокус на кнопку по умолчанию: опасные запросы открываются на «Отклонить»
  useEffect(() => {
    (req.defaultToNo ? denyRef : allowRef).current?.focus();
  }, [req.requestId, req.defaultToNo]);

  const title = req.title || t('Claude хочет: {tool}', { tool: toolTitle(req.toolName) });
  return (
    <div className="perm-card">
      <div className="perm-head">
        <span className="perm-icon">
          <ToolIcon name={req.toolName} size={15} />
        </span>
        <div className="perm-titles">
          <div className="perm-title">{title}</div>
          {(req.description || req.decisionReason) && <div className="perm-sub">{req.description || req.decisionReason}</div>}
        </div>
      </div>

      <div className="perm-body">
        {(req.toolName === 'Bash' || req.toolName === 'PowerShell') && <pre className="perm-code">{input.command}</pre>}
        {req.toolName === 'Edit' && <DiffView oldStr={input.old_string ?? ''} newStr={input.new_string ?? ''} max={120} />}
        {req.toolName === 'Write' && <DiffView oldStr="" newStr={input.content ?? ''} max={120} />}
        {!['Bash', 'PowerShell', 'Edit', 'Write'].includes(req.toolName) && (
          <div className="perm-subject">
            <b>{toolTitle(req.toolName)}</b> {toolSubject(req.toolName, input, cwd)}
            {req.blockedPath && <div className="perm-sub">{t('Путь: {path}', { path: req.blockedPath })}</div>}
          </div>
        )}
        {(req.toolName === 'Edit' || req.toolName === 'Write') && <div className="perm-path">{input.file_path}</div>}
      </div>

      {showFeedback && (
        <textarea
          className="perm-feedback"
          autoFocus
          placeholder={t('Что Claude сделать иначе?')}
          value={feedback}
          onChange={(e) => setFeedback(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              onReply({ requestId: req.requestId, behavior: 'deny', message: feedback });
            }
          }}
        />
      )}

      <div className="perm-actions">
        <button ref={allowRef} className="btn primary" onClick={() => onReply({ requestId: req.requestId, behavior: 'allow' })}>
          {t('Разрешить')}
        </button>
        {req.canAlwaysAllow && (
          <button className="btn" onClick={() => onReply({ requestId: req.requestId, behavior: 'allow', always: true })}>
            {t('Разрешать всегда')}
          </button>
        )}
        <span className="spacer" />
        {!showFeedback && (
          <button className="btn ghost" onClick={() => setShowFeedback(true)}>
            {t('Ответить иначе')}
          </button>
        )}
        <button
          ref={denyRef}
          className="btn ghost"
          onClick={() => onReply({ requestId: req.requestId, behavior: 'deny', message: showFeedback ? feedback : undefined })}
        >
          {t('Отклонить')}
        </button>
      </div>
    </div>
  );
}

/**
 * Вопрос Claude с вариантами ответа (AskUserQuestion) — как в десктопе: по одному вопросу за раз.
 * Сверху вкладки с заголовками вопросов (у отвеченных — галочка) и стрелки ‹ ›; можно ходить
 * туда-обратно. Выбор варианта в вопросе с одним ответом сразу ведёт к следующему вопросу.
 * Повторный клик по выбранному варианту снимает выбор. «Свой вариант»: начал вписывать — выбор
 * снимается; выбрал вариант — свой текст очищается (в вопросах с одним ответом). В вопросах с
 * несколькими ответами свой вариант добавляется к выбранным.
 * Клавиши (когда курсор не в поле «Свой вариант»): 1–9 — вариант, ← → — соседний вопрос.
 * Ответ уходит как answers: { текст вопроса: выбранные метки через запятую }.
 */
function QuestionCard({ req, onReply }: { req: PermissionRequest; onReply: (r: Reply) => void }) {
  const questions: any[] = req.input?.questions ?? [];
  const [answers, setAnswers] = useState<Record<string, string[]>>({});
  const [other, setOther] = useState<Record<string, string>>({});
  const [idx, setIdx] = useState(0);
  const q = questions[Math.min(idx, questions.length - 1)];

  const finalAnswer = (x: any) => {
    const picked = [...(answers[x.question] ?? [])];
    if (other[x.question]?.trim()) picked.push(other[x.question].trim());
    return picked.join(', ');
  };
  const ready = questions.every((x) => finalAnswer(x));
  const submit = () => {
    const out: Record<string, string> = {};
    for (const x of questions) out[x.question] = finalAnswer(x);
    onReply({ requestId: req.requestId, behavior: 'allow', updatedInput: { ...req.input, answers: out } });
  };
  const go = (i: number) => setIdx(Math.max(0, Math.min(questions.length - 1, i)));

  const toggle = (x: any, label: string) => {
    const cur = answers[x.question] ?? [];
    const on = cur.includes(label);
    if (x.multiSelect) {
      setAnswers({ ...answers, [x.question]: on ? cur.filter((y) => y !== label) : [...cur, label] });
      return;
    }
    // Один ответ: повторный клик снимает выбор; новый выбор заменяет старый и стирает свой текст
    setAnswers({ ...answers, [x.question]: on ? [] : [label] });
    if (!on) {
      setOther({ ...other, [x.question]: '' });
      // Выбрал — следующий вопрос (если он есть), как в десктопе
      if (idx < questions.length - 1) window.setTimeout(() => go(idx + 1), 140);
    }
  };
  const typeOther = (x: any, text: string) => {
    setOther({ ...other, [x.question]: text });
    // Один ответ: свой текст вместо выбранного варианта
    if (!x.multiSelect && text.trim() && (answers[x.question] ?? []).length) setAnswers({ ...answers, [x.question]: [] });
  };

  // Клавиши, пока карточка на экране и курсор не в поле «Свой вариант» (и не в поле ввода сообщения)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (document.activeElement as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || e.ctrlKey || e.altKey || e.metaKey) return;
      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        e.preventDefault();
        go(idx + (e.key === 'ArrowRight' ? 1 : -1));
      } else if (/^[1-9]$/.test(e.key) && q?.options?.[Number(e.key) - 1]) {
        e.preventDefault();
        toggle(q, q.options[Number(e.key) - 1].label);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  if (!q) return null;
  const last = idx === questions.length - 1;
  return (
    <div className="perm-card question">
      {questions.length > 1 && (
        <div className="question-tabs">
          <button className="icon-btn small" disabled={idx === 0} title={t('Предыдущий вопрос (←)')} onClick={() => go(idx - 1)}>
            ‹
          </button>
          {questions.map((x, i) => (
            <button key={i} className={`question-tab ${i === idx ? 'on' : ''} ${finalAnswer(x) ? 'done' : ''}`} onClick={() => go(i)} title={x.question}>
              {finalAnswer(x) ? '✓ ' : ''}
              {x.header || t('Вопрос {n}', { n: i + 1 })}
            </button>
          ))}
          <button className="icon-btn small" disabled={last} title={t('Следующий вопрос (→)')} onClick={() => go(idx + 1)}>
            ›
          </button>
          <span className="spacer" />
          <span className="question-count">{t('{i} из {n}', { i: idx + 1, n: questions.length })}</span>
        </div>
      )}
      <div className="question-block" key={idx}>
        {questions.length === 1 && q.header && <div className="question-header">{q.header}</div>}
        <div className="perm-title">{q.question}</div>
        <div className="question-options">
          {(q.options ?? []).map((o: any, k: number) => {
            const on = (answers[q.question] ?? []).includes(o.label);
            return (
              <button key={o.label} className={`option ${on ? 'on' : ''}`} onClick={() => toggle(q, o.label)} title={on ? t('Нажми ещё раз, чтобы снять выбор') : undefined}>
                <span className="option-label">
                  <span className="option-num">{k + 1}</span>
                  {o.label}
                </span>
                {o.description && <span className="option-desc">{o.description}</span>}
              </button>
            );
          })}
          <input
            className={`option-other ${other[q.question]?.trim() ? 'on' : ''}`}
            placeholder={q.multiSelect ? t('Свой вариант (добавится к выбранным)…') : t('Свой вариант…')}
            value={other[q.question] ?? ''}
            onChange={(e) => typeOther(q, e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== 'Enter') return;
              e.preventDefault();
              if (!last) go(idx + 1);
              else if (ready) submit();
            }}
          />
        </div>
      </div>
      <div className="perm-actions">
        {last ? (
          <button className="btn primary" disabled={!ready} onClick={submit} title={ready ? undefined : t('Ответь на все вопросы')}>
            {t('Ответить')}
          </button>
        ) : (
          <button className="btn primary" onClick={() => go(idx + 1)}>
            {t('Далее')}
          </button>
        )}
        {idx > 0 && (
          <button className="btn ghost" onClick={() => go(idx - 1)}>
            {t('Назад')}
          </button>
        )}
        <span className="spacer" />
        <button className="btn ghost" onClick={() => onReply({ requestId: req.requestId, behavior: 'deny' })}>
          {t('Пропустить')}
        </button>
      </div>
    </div>
  );
}

/** Утверждение плана: с автоправками, с вопросами, или доработать. */
function PlanCard({ req, cwd, onReply }: { req: PermissionRequest; cwd: string; onReply: (r: Reply) => void }) {
  const [feedback, setFeedback] = useState('');
  return (
    <div className="perm-card plan">
      <div className="perm-head">
        <span className="perm-icon">
          <IconShield size={15} />
        </span>
        <div className="perm-titles">
          <div className="perm-title">{t('План готов. Приступать?')}</div>
        </div>
      </div>
      <div className="plan-box scroll">
        <Markdown text={req.input?.plan ?? ''} cwd={cwd} />
      </div>
      <textarea className="perm-feedback" placeholder={t('Что поправить в плане? (необязательно)')} value={feedback} onChange={(e) => setFeedback(e.target.value)} />
      <div className="perm-actions">
        <button className="btn primary" onClick={() => onReply({ requestId: req.requestId, behavior: 'allow', setMode: 'acceptEdits' })}>
          {t('Да, правки без вопросов')}
        </button>
        <button className="btn" onClick={() => onReply({ requestId: req.requestId, behavior: 'allow', setMode: 'default' })}>
          {t('Да, но спрашивать')}
        </button>
        <span className="spacer" />
        <button className="btn ghost" onClick={() => onReply({ requestId: req.requestId, behavior: 'deny', message: feedback || t('Доработай план') })}>
          {t('Доработать')}
        </button>
      </div>
    </div>
  );
}
