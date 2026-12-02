// Живая проверка SDK: один короткий запрос без сохранения сессии
import { query } from '@anthropic-ai/claude-agent-sdk';
import os from 'node:os';

// Чистим окружение от переменных десктопного Claude, чтобы CLI взял свой логин
const env = {};
for (const [k, v] of Object.entries(process.env)) {
  if (/^(CLAUDE|ANTHROPIC_API_KEY|ANTHROPIC_BASE_URL)/.test(k) || k === 'CLAUDECODE') continue;
  env[k] = v;
}

async function* input() {
  yield { type: 'user', message: { role: 'user', content: 'Ответь одним словом: ок' }, parent_tool_use_id: null };
}

const q = query({
  prompt: input(),
  options: {
    cwd: os.tmpdir(), env, model: 'haiku', persistSession: false,
    systemPrompt: { type: 'preset', preset: 'claude_code' },
    includePartialMessages: true, permissionMode: 'default',
    canUseTool: async (name) => ({ behavior: 'deny', message: 'test' }),
  },
});
const types = {};
let t0 = Date.now();
for await (const m of q) {
  const k = m.type + (m.subtype ? ':' + m.subtype : '') + (m.type === 'stream_event' ? ':' + m.event.type : '');
  types[k] = (types[k] ?? 0) + 1;
  if (m.type === 'system' && m.subtype === 'init') {
    console.log('init after', Date.now() - t0, 'ms; model', m.model, 'mode', m.permissionMode, 'apiKeySource', m.apiKeySource);
    try { const a = await q.accountInfo(); console.log('account:', a.subscriptionType, a.tokenSource, a.email ? a.email.replace(/^(.).*@/, '$1***@') : '-'); } catch (e) { console.log('accountInfo err', e.message); }
    try { const ms = await q.supportedModels(); console.log('models:', ms.map(x => x.value + '=' + x.displayName + (x.supportedEffortLevels ? '[' + x.supportedEffortLevels.join('/') + ']' : '')).join(' | ')); } catch (e) { console.log('models err', e.message); }
    try { const u = await q.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET({ skipBehaviors: true }); console.log('usage:', JSON.stringify({ sub: u.subscription_type, avail: u.rate_limits_available, rl: u.rate_limits }).slice(0, 600)); } catch (e) { console.log('usage err', e.message); }
  }
  if (m.type === 'rate_limit_event') console.log('rate_limit', JSON.stringify(m.rate_limit_info));
  if (m.type === 'assistant') console.log('assistant:', JSON.stringify(m.message.content).slice(0, 200));
  if (m.type === 'result') { console.log('result', m.subtype, m.result, 'cost', m.total_cost_usd, 'ms', Date.now() - t0); break; }
}
console.log(types);
q.close?.();
