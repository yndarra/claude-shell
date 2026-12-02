// Проверка slash-команд и Remote Control в режиме SDK (node scripts/commands-test.mjs <папка>):
// список команд CLI, включение/выключение Remote Control, поведение /context и /clear.
import crypto from 'node:crypto';
import { query } from '@anthropic-ai/claude-agent-sdk';

const cwd = process.argv[2] || process.cwd();
const env = {};
for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !/^(CLAUDE|ANTHROPIC|ELECTRON)/.test(k) && k !== 'CLAUDECODE') env[k] = v;
env.CLAUDE_CODE_ENTRYPOINT = 'claude-shell';

// Поток ввода, в который можно подкладывать сообщения
const queue = [];
let wake = null;
let closed = false;
const input = {
  async *[Symbol.asyncIterator]() {
    for (;;) {
      if (queue.length) yield queue.shift();
      else if (closed) return;
      else await new Promise((r) => (wake = r));
    }
  },
};
const push = (text) => {
  queue.push({ type: 'user', message: { role: 'user', content: text }, parent_tool_use_id: null });
  wake?.();
};

const sessionId = crypto.randomUUID();
const q = query({ prompt: input, options: { cwd, env, sessionId, model: 'haiku', settingSources: ['user', 'project', 'local'] } });
let onResult = null;
const seen = [];
(async () => {
  try {
    for await (const m of q) {
      if (m.type === 'system' && m.subtype === 'init') console.log('init session', m.session_id.slice(0, 8), 'slash_commands', m.slash_commands?.length);
      else if (m.type === 'system') console.log('system', m.subtype, String(m.content ?? '').slice(0, 300));
      else if (m.type === 'result') {
        console.log('result', m.subtype, m.is_error, String(m.result ?? '').slice(0, 400).replace(/\n/g, ' | '));
        onResult?.();
      } else if (m.type === 'assistant') console.log('assistant', JSON.stringify(m.message?.content ?? '').slice(0, 200));
      else if (m.type === 'user') console.log('user-echo', JSON.stringify(m.message?.content ?? '').slice(0, 300));
      seen.push(m.type);
    }
  } catch (e) {
    console.log('stream error', e.message);
  }
})();
const waitResult = () => new Promise((r) => (onResult = r));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

await q.initializationResult();
const cmds = await q.supportedCommands();
console.log('COMMANDS', cmds.length);
for (const c of cmds) console.log(' /' + c.name, '—', (c.description ?? '').slice(0, 90), c.argumentHint ? `[${c.argumentHint}]` : '');

try {
  const rc = await q.enableRemoteControl(true, 'Claude Shell проверка');
  console.log('REMOTE CONTROL ON', JSON.stringify(rc).slice(0, 600));
  await sleep(2500);
  const off = await q.enableRemoteControl(false);
  console.log('REMOTE CONTROL OFF', JSON.stringify(off).slice(0, 300));
} catch (e) {
  console.log('remote control error', e.message);
}

for (const cmd of ['/context', '/clear']) {
  console.log('>>> send', cmd);
  push(cmd);
  await Promise.race([waitResult(), sleep(20000)]);
}
closed = true;
wake?.();
q.close();
console.log('session', sessionId);
process.exit(0);
