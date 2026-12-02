// Markdown ответа Claude: таблицы (GFM), подсветка кода, кнопка «Копировать»,
// ссылки на сайты — в браузер, ссылки на файлы — открыть файл (путь от папки сессии).
import { memo, useState, type ReactNode } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import rehypeHighlight from 'rehype-highlight';
import { t } from '../lib/i18n';
import { IconCheck, IconCopy } from './Icons';

/** Достаёт текст из дерева React-узлов (для кнопки «Копировать»). */
function nodeText(node: ReactNode): string {
  if (node == null || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(nodeText).join('');
  if (typeof node === 'object' && 'props' in node) return nodeText((node as any).props.children);
  return '';
}

export function CopyButton({ text, label = t('Копировать') }: { text: string; label?: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      className="icon-btn small"
      title={label}
      onClick={() => {
        navigator.clipboard.writeText(text);
        setDone(true);
        setTimeout(() => setDone(false), 1200);
      }}
    >
      {done ? <IconCheck size={14} /> : <IconCopy size={14} />}
    </button>
  );
}

/** Блок кода: язык сверху, кнопка копирования. */
function CodeBlock({ children }: { children?: ReactNode }) {
  const child: any = Array.isArray(children) ? children[0] : children;
  const className: string = child?.props?.className ?? '';
  const lang = /language-([\w+-]+)/.exec(className)?.[1] ?? '';
  const text = nodeText(child?.props?.children).replace(/\n$/, '');
  return (
    <div className="code-block">
      <div className="code-head">
        <span>{lang || t('код')}</span>
        <CopyButton text={text} />
      </div>
      <pre>{children}</pre>
    </div>
  );
}

function MarkdownImpl({ text, cwd }: { text: string; cwd: string }) {
  return (
    <div className="md">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        rehypePlugins={[[rehypeHighlight, { detect: false, ignoreMissing: true }]]}
        components={{
          pre: ({ children }) => <CodeBlock>{children}</CodeBlock>,
          a: ({ href, children }) => (
            <a
              href={href}
              onClick={(e) => {
                e.preventDefault();
                if (!href) return;
                if (/^https?:/i.test(href)) window.api.openExternal(href);
                else window.api.openPath(cwd, decodeURIComponent(href));
              }}
            >
              {children}
            </a>
          ),
          table: ({ children }) => (
            <div className="table-wrap">
              <table>{children}</table>
            </div>
          ),
        }}
      >
        {text}
      </ReactMarkdown>
    </div>
  );
}

// Перерисовываем только при изменении текста — важно для длинных лент
export const Markdown = memo(MarkdownImpl);
