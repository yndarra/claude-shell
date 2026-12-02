// Проверка: под какой меткой CLI записывает сессию при своём CLAUDE_CODE_ENTRYPOINT
import { query, listSessions } from '@anthropic-ai/claude-agent-sdk';
import crypto from 'node:crypto';
const [cwd, ep] = process.argv.slice(2);
const env = {};
for (const [k, v] of Object.entries(process.env)) if (!/^(CLAUDE|ANTHROPIC)/.test(k)) env[k] = v;
env.CLAUDE_CODE_ENTRYPOINT = ep;
const id = crypto.randomUUID();
async function* input() { yield { type: 'user', message: { role: 'user', content: 'Ответь одним словом: ок' }, parent_tool_use_id: null }; }
const q = query({ prompt: input(), options: { cwd, env, model: 'haiku', sessionId: id, systemPrompt: { type: 'preset', preset: 'claude_code' } } });
for await (const m of q) if (m.type === 'result') break;
q.close();
await new Promise((r) => setTimeout(r, 800));
const visible = (await listSessions({ dir: cwd, includeProgrammatic: false })).some((s) => s.sessionId === id);
console.log(JSON.stringify({ ep, id, visibleInResume: visible }));
