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

/** Вопрос Claude с вариантами ответа. Ответ уходит как answers: { текст вопроса: выбранные метки }. */
function QuestionCard({ req, onReply }: { req: PermissionRequest; onReply: (r: Reply) => void }) {
  const questions: any[] = req.input?.questions ?? [];
  const [answers, setAnswers] = useState<Record<string, string[]>>({});
  const [other, setOther] = useState<Record<string, string>>({});

  const toggle = (q: any, label: string) => {
    setAnswers((prev) => {
      const cur = prev[q.question] ?? [];
      if (q.multiSelect) return { ...prev, [q.question]: cur.includes(label) ? cur.filter((x) => x !== label) : [...cur, label] };
      return { ...prev, [q.question]: [label] };
    });
  };
  const finalAnswer = (q: any) => {
    const picked = [...(answers[q.question] ?? [])];
    if (other[q.question]?.trim()) picked.push(other[q.question].trim());
    return picked.join(', ');
  };
  const ready = questions.every((q) => finalAnswer(q));
  const submit = () => {
    const out: Record<string, string> = {};
    for (const q of questions) out[q.question] = finalAnswer(q);
    onReply({ requestId: req.requestId, behavior: 'allow', updatedInput: { ...req.input, answers: out } });
  };

  return (
    <div className="perm-card question">
      {questions.map((q, i) => (
        <div key={i} className="question-block">
          {q.header && <div className="question-header">{q.header}</div>}
          <div className="perm-title">{q.question}</div>
          <div className="question-options">
            {(q.options ?? []).map((o: any) => {
              const on = (answers[q.question] ?? []).includes(o.label);
              return (
                <button key={o.label} className={`option ${on ? 'on' : ''}`} onClick={() => toggle(q, o.label)}>
                  <span className="option-label">{o.label}</span>
                  {o.description && <span className="option-desc">{o.description}</span>}
                </button>
              );
            })}
            <input
              className="option-other"
              placeholder={t('Свой вариант…')}
              value={other[q.question] ?? ''}
              onChange={(e) => setOther({ ...other, [q.question]: e.target.value })}
              onKeyDown={(e) => e.key === 'Enter' && ready && submit()}
            />
          </div>
        </div>
      ))}
      <div className="perm-actions">
        <button className="btn primary" disabled={!ready} onClick={submit}>
          {t('Ответить')}
        </button>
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
