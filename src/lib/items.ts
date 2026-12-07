// Превращает сырые сообщения CLI (история .jsonl + живой поток) в элементы ленты:
// реплики пользователя, текст и размышления Claude, вызовы инструментов с результатами,
// служебные пометки. Логика общая для истории и для живой сессии.
import type { RawMsg } from '../types';
import { t } from './i18n';

export type ToolResult = { content: any; isError: boolean };

export type Item =
  | { kind: 'user'; key: string; text: string; images: string[]; uuid?: string; ts?: number; parentUuid?: string | null; dropped?: boolean }
  | { kind: 'command'; key: string; text: string }
  | { kind: 'text'; key: string; text: string; uuid?: string; ts?: number }
  | { kind: 'thinking'; key: string; text: string }
  | { kind: 'tool'; key: string; id: string; name: string; input: any; result?: ToolResult; children?: RawMsg[] }
  | { kind: 'notice'; key: string; text: string; tone: 'info' | 'error' }
  | { kind: 'summary'; key: string; text: string }
  | { kind: 'divider'; key: string; text: string }
  /** Команда оболочки, набранная через «!» (как bash-режим терминального Claude Code) */
  | { kind: 'bash'; key: string; command: string; stdout: string; stderr: string; running?: boolean; code?: number };

/** Вырезает служебные вставки, которые CLI добавляет в реплики пользователя. */
function cleanUserText(text: string): string {
  return text
    .replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, '')
    .replace(/<local-command-caveat>[\s\S]*?<\/local-command-caveat>/g, '')
    .trim();
}

/** Картинка из блока image → data: URL для <img>. */
function imageUrl(block: any): string | null {
  const src = block?.source;
  if (src?.type === 'base64' && src.data) return `data:${src.media_type || 'image/png'};base64,${src.data}`;
  if (src?.type === 'url' && src.url) return src.url;
  return null;
}

/** Текст результата инструмента (строка или массив блоков). */
export function resultText(content: any): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((b) => (b?.type === 'text' ? b.text : b?.type === 'tool_reference' ? `→ ${b.tool_name}` : ''))
      .filter(Boolean)
      .join('\n');
  }
  return content == null ? '' : JSON.stringify(content, null, 2);
}

/** Картинки в результате инструмента (скриншоты и т.п.). */
export function resultImages(content: any): string[] {
  if (!Array.isArray(content)) return [];
  return content.map((b) => (b?.type === 'image' ? imageUrl(b) : null)).filter((x): x is string => !!x);
}

export function buildItems(messages: RawMsg[]): Item[] {
  // 1) Результаты инструментов: tool_use_id → результат
  const results = new Map<string, ToolResult>();
  for (const m of messages) {
    if (m.type !== 'user' || m.parent_tool_use_id) continue;
    const content = m.message?.content;
    if (!Array.isArray(content)) continue;
    for (const b of content) {
      if (b?.type === 'tool_result') results.set(b.tool_use_id, { content: b.content, isError: !!b.is_error });
    }
  }

  // Сообщения сабагентов по id вызова Agent (приходят в живом потоке)
  const children = new Map<string, RawMsg[]>();
  for (const m of messages) {
    if (!m.parent_tool_use_id) continue;
    const list = children.get(m.parent_tool_use_id) ?? [];
    list.push({ ...m, parent_tool_use_id: null });
    children.set(m.parent_tool_use_id, list);
  }

  // 2) Сами элементы ленты
  const items: Item[] = [];
  messages.forEach((m, i) => {
    const key = m.uuid ?? `m${i}`;
    if (m.parent_tool_use_id) return; // внутренности сабагентов не показываем

    if (m.type === 'user') {
      const content = m.message?.content;
      const blocks: any[] = typeof content === 'string' ? [{ type: 'text', text: content }] : Array.isArray(content) ? content : [];
      if (blocks.length && blocks.every((b) => b?.type === 'tool_result')) return;
      const images: string[] = [];
      let text = '';
      for (const b of blocks) {
        if (b?.type === 'text') text += (text ? '\n' : '') + b.text;
        else if (b?.type === 'image') {
          const url = imageUrl(b);
          if (url) images.push(url);
        }
      }
      // Слэш-команды и их вывод
      const cmd = text.match(/<command-name>([\s\S]*?)<\/command-name>/);
      if (cmd) {
        const argsMatch = text.match(/<command-args>([\s\S]*?)<\/command-args>/);
        items.push({ kind: 'command', key, text: `${cmd[1].trim()} ${argsMatch?.[1]?.trim() ?? ''}`.trim() });
        return;
      }
      const out = text.match(/<local-command-stdout>([\s\S]*?)<\/local-command-stdout>/);
      if (out) {
        const t = out[1].trim();
        if (t) items.push({ kind: 'notice', key, text: t, tone: 'info' });
        return;
      }
      text = cleanUserText(text);
      // Команды «!» (bash-режим): <bash-input>…</bash-input> и вывод <bash-stdout>/<bash-stderr>
      if (text.includes('<bash-input>') || text.includes('<bash-stdout>')) {
        const re = /<bash-input>([\s\S]*?)<\/bash-input>\s*(?:<bash-stdout>([\s\S]*?)<\/bash-stdout>)?\s*(?:<bash-stderr>([\s\S]*?)<\/bash-stderr>)?/g;
        let mm;
        let n = 0;
        while ((mm = re.exec(text))) items.push({ kind: 'bash', key: `${key}:b${n++}`, command: mm[1].trim(), stdout: (mm[2] ?? '').trim(), stderr: (mm[3] ?? '').trim() });
        // Вывод отдельным сообщением (так пишет сам CLI) — приклеиваем к последней команде
        const lone = !n && text.match(/^<bash-stdout>([\s\S]*?)<\/bash-stdout>\s*(?:<bash-stderr>([\s\S]*?)<\/bash-stderr>)?/);
        if (lone) {
          const prev = items[items.length - 1];
          if (prev?.kind === 'bash') {
            prev.stdout = lone[1].trim();
            prev.stderr = (lone[2] ?? '').trim();
          }
        }
        text = text.replace(/<bash-input>[\s\S]*?<\/bash-input>|<bash-stdout>[\s\S]*?<\/bash-stdout>|<bash-stderr>[\s\S]*?<\/bash-stderr>/g, '').trim();
        if (!text && !images.length) return;
      }
      // Служебное уведомление CLI о фоновой задаче (CLI пишет его как реплику пользователя)
      const task = text.match(/^<task-notification>[\s\S]*?<\/task-notification>/);
      if (task) {
        const summary = task[0].match(/<summary>([\s\S]*?)<\/summary>/)?.[1]?.trim();
        const status = task[0].match(/<status>([\s\S]*?)<\/status>/)?.[1]?.trim();
        // Статус и описание пишет CLI — подставляем как есть, переводим только свою подпись
        const what = summary || t('событие');
        items.push({ kind: 'notice', key, text: status ? t('Фоновая задача ({status}): {what}', { status, what }) : t('Фоновая задача: {what}', { what }), tone: 'info' });
        return;
      }
      if (/^\[Request interrupted by user/.test(text)) {
        items.push({ kind: 'notice', key, text: t('Прервано'), tone: 'info' });
        return;
      }
      if (/^This session is being continued from a previous conversation/.test(text)) {
        items.push({ kind: 'summary', key, text });
        return;
      }
      if (!text && !images.length) return;
      // Только что набранная slash-команда (в истории CLI пишет её тегами command-name)
      if (!images.length && /^\/[\w:-]+(\s[^\n]*)?$/.test(text)) {
        items.push({ kind: 'command', key, text });
        return;
      }
      items.push({ kind: 'user', key, text, images, uuid: m.uuid, ts: m.ts, parentUuid: m.parentUuid, ...(m.dropped ? { dropped: true } : {}) });
      return;
    }

    if (m.type === 'assistant') {
      const msg = m.message ?? {};
      const content: any[] = Array.isArray(msg.content) ? msg.content : [];
      // Ошибка API (лимит, перегрузка) приходит «синтетическим» ответом
      if (m.error || msg.model === '<synthetic>') {
        const t = content.map((b) => (b?.type === 'text' ? b.text : '')).join('\n').trim();
        if (t && t !== 'No response requested.') items.push({ kind: 'notice', key, text: t, tone: 'error' });
        return;
      }
      content.forEach((b, j) => {
        const k = `${key}:${j}`;
        if (b?.type === 'text' && b.text?.trim()) items.push({ kind: 'text', key: k, text: b.text, uuid: m.uuid, ts: m.ts });
        else if (b?.type === 'thinking' && b.thinking?.trim()) items.push({ kind: 'thinking', key: k, text: b.thinking });
        else if (b?.type === 'tool_use' || b?.type === 'server_tool_use' || b?.type === 'mcp_tool_use') {
          items.push({ kind: 'tool', key: k, id: b.id, name: b.name, input: b.input ?? {}, result: results.get(b.id), children: children.get(b.id) });
        }
      });
      return;
    }

    if (m.type === 'system') {
      if (m.subtype === 'compact_boundary') items.push({ kind: 'divider', key, text: t('Контекст сжат') });
      // Сообщение записано веткой от более раннего места: отвечая на него, Claude не видел того, что выше
      else if (m.subtype === 'branch') items.push({ kind: 'divider', key, text: t('Ветка от более раннего сообщения — Claude не видел того, что выше') });
      else if (m.subtype === 'local_command_output' && m.content) items.push({ kind: 'notice', key, text: String(m.content), tone: 'info' });
      return;
    }

    if (m.type === 'result') {
      if (m.is_error || (m.subtype && m.subtype !== 'success')) {
        let text = String(m.result || (Array.isArray(m.errors) ? m.errors.join('\n') : '') || t('Ход завершился с ошибкой')).trim();
        // Прерванный ход CLI описывает служебной строкой «[ede_diagnostic] result_type=…» — по-человечески
        if (/^\[ede_diagnostic\]/.test(text)) text = t('Ответ остановлен');
        const prev = items[items.length - 1];
        if (!(prev && (prev.kind === 'notice' || prev.kind === 'text') && prev.text.trim() === text)) items.push({ kind: 'notice', key, text, tone: 'error' });
      }
      return;
    }

    if (m.type === 'local-notice') items.push({ kind: 'notice', key, text: m.text, tone: m.tone ?? 'info' });
    if (m.type === 'local-bash') items.push({ kind: 'bash', key, command: m.command, stdout: m.stdout ?? '', stderr: m.stderr ?? '', running: !!m.running, code: m.code });
  });
  return items;
}
