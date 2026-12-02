// Самопроверка живого цикла без участия пользователя (запуск: electron . --selftest=<папка>):
// новая сессия → запрос разрешения на Bash → разрешаем → ответ → закрываем процесс →
// продолжение той же сессии через resume. На каждом шаге — снимок окна в <папка>.
// Использует модель Haiku и аккаунт «Логин терминала», тратит копейки лимита.
import crypto from 'node:crypto';
import path from 'node:path';
import fs from 'node:fs';
import { getConfig } from './config.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * @param {{ manager: any, emit: (ev: any) => void, taps: Set<(ev: any) => void>, capture: (file: string) => Promise<void>, log: (s: string) => void, outDir: string }} ctx
 */
export async function runSelftest({ manager, emit, taps, capture, log, outDir, getWin, pane }) {
  const ctxWin = getWin;
  fs.mkdirSync(outDir, { recursive: true });
  const cwd = outDir;
  const id = crypto.randomUUID();
  // Аккаунт с самым свободным лимитом за 5 часов (иначе проверка упрётся в лимит)
  const cfg = getConfig();
  const accountId = [...cfg.accounts].sort((a, b) => (cfg.limits[a.id]?.fiveHour?.utilization ?? 50) - (cfg.limits[b.id]?.fiveHour?.utilization ?? 50))[0]?.id ?? 'cli';
  log('selftest account: ' + accountId);
  const base = { cwd, accountId, model: 'haiku', effort: 'low', permissionMode: 'default' };

  // Ожидание события, подходящего под условие
  const waitEvent = (pred, ms = 120_000) =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        taps.delete(tap);
        reject(new Error('timeout'));
      }, ms);
      const tap = (ev) => {
        if (!pred(ev)) return;
        clearTimeout(timer);
        taps.delete(tap);
        resolve(ev);
      };
      taps.add(tap);
    });
  // Журнал всех событий сессии (кроме потока токенов)
  taps.add((ev) => {
    if (ev.kind === 'message' && ev.msg.type === 'stream_event') return;
    log(`[selftest event] ${ev.kind} ${ev.kind === 'message' ? ev.msg.type + (ev.msg.subtype ? ':' + ev.msg.subtype : '') : ev.kind === 'state' ? JSON.stringify(ev.state) : ''}`);
  });
  let currentId = id;
  taps.add((ev) => {
    if (ev.kind === 'moved' && ev.from === currentId) currentId = ev.to;
  });
  const isResult = (ev) => ev.kind === 'message' && ev.msg.type === 'result';

  try {
    emit({ kind: 'open-session', sessionId: id });
    await sleep(1500);

    log('selftest: send #1 (новая сессия)');
    let r = await manager.send({
      ...base,
      sessionId: id,
      isNew: true,
      content: 'Выполни через Bash ровно одну команду `echo hello-shell > hello.txt && cat hello.txt` и скажи, что она вывела. Больше ничего не делай.',
    });
    log('send #1 → ' + JSON.stringify(r));

    const perm = await waitEvent((ev) => ev.kind === 'permission' || isResult(ev));
    if (perm.kind === 'permission') {
      log('permission: ' + perm.request.toolName + ' ' + JSON.stringify(perm.request.input));
      await sleep(800);
      await capture(path.join(outDir, 'selftest-1-permission.png'));
      // Проверка по DOM, а не по снимку: снимок скрытого окна может быть старым кадром
      const card = await ctxWin().webContents.executeJavaScript("document.querySelector('.perm-card')?.innerText ?? 'НЕТ КАРТОЧКИ'");
      log('permission card in DOM: ' + JSON.stringify(card).slice(0, 200));
      await manager.answerPermission({ requestId: perm.request.requestId, behavior: 'allow' });
      await waitEvent(isResult);
    } else log('разрешение не спрашивали');
    await sleep(1200);
    await capture(path.join(outDir, 'selftest-2-answer.png'));

    log('selftest: stop process');
    await manager.stop(currentId);
    log('alive after stop: ' + !!manager.get(currentId)?.alive);

    log('selftest: send #2 (resume)');
    r = await manager.send({ ...base, sessionId: currentId, isNew: false, content: 'Какое слово вывела команда? Ответь одним словом.' });
    log('send #2 → ' + JSON.stringify(r));
    if ('busy' in r) {
      r = await manager.send({ ...base, sessionId: currentId, isNew: false, force: true, content: 'Какое слово вывела команда? Ответь одним словом.' });
    }
    await waitEvent(isResult);
    await sleep(1200);
    await capture(path.join(outDir, 'selftest-3-resume.png'));

    // Remote Control: включить на живой сессии (ссылка на claude.ai/code) и сразу выключить
    const rc = await manager.remoteControl({ ...base, sessionId: currentId, isNew: false, force: true }, true, 'Claude Shell проверка');
    log('remote control on: ' + JSON.stringify(rc) + ' state.remoteUrl=' + manager.get(currentId)?.state().remoteUrl);
    log('remote control off: ' + JSON.stringify(await manager.remoteControl({ ...base, sessionId: currentId }, false)));

    // Отмотка: вернуться к моменту перед вторым сообщением и написать другое
    const { loadSessionLinear } = await import('./sessions.mjs');
    const textOf = (m) => (typeof m.message?.content === 'string' ? m.message.content : (m.message?.content ?? []).map((b) => b?.text ?? '').join(' '));
    const hidden = () => getConfig().hiddenBranches?.[currentId] ?? [];
    let lin = await loadSessionLinear(currentId, hidden());
    const target = lin.find((m) => m.type === 'user' && textOf(m).includes('Какое слово'));
    log('rewind target: ' + (target ? target.uuid.slice(0, 8) + ' parent ' + String(target.parentUuid).slice(0, 8) : 'нет'));
    if (target) {
      const rw = await manager.rewind({ ...base, sessionId: currentId, isNew: false }, target.uuid, target.parentUuid, 'conversation');
      log('rewind → ' + JSON.stringify(rw));
      await manager.send({ ...base, sessionId: currentId, isNew: false, force: true, content: 'Ответь одним словом: ок' });
      await waitEvent(isResult);
      lin = await loadSessionLinear(currentId, hidden());
      log('after rewind: old prompt visible=' + lin.some((m) => m.type === 'user' && textOf(m).includes('Какое слово')) + ', new prompt visible=' + lin.some((m) => m.type === 'user' && textOf(m).includes('Ответь одним словом: ок')));
    }

    // Встроенный браузер и артефакты: инструменты приложения доступны Claude
    log('selftest: send #3 (браузер + артефакт)');
    const toolCalls = [];
    const toolTap = (ev) => {
      if (ev.kind !== 'message' || ev.msg.type !== 'assistant') return;
      for (const b of ev.msg.message?.content ?? []) if (b?.type === 'tool_use') toolCalls.push(b.name);
    };
    taps.add(toolTap);
    r = await manager.send({
      ...base,
      sessionId: currentId,
      isNew: false,
      content:
        'Сделай ровно два шага: 1) открой https://example.com инструментом mcp__browser__navigate; 2) опубликуй артефакт mcp__artifacts__publish с title "Проверка" и html "<h1>ok</h1>". Потом ответь одним словом: готово.',
    });
    log('send #3 → ' + JSON.stringify(r));
    const perm3 = await waitEvent((ev) => ev.kind === 'permission' || isResult(ev), 180_000);
    if (perm3.kind === 'permission') {
      log('permission #3: ' + perm3.request.toolName);
      await manager.answerPermission({ requestId: perm3.request.requestId, behavior: 'allow' });
      await waitEvent(isResult, 180_000);
    }
    taps.delete(toolTap);
    log('tool calls #3: ' + toolCalls.join(', '));
    log('browser url: ' + (pane?.view?.webContents.getURL() ?? 'нет панели'));
    await sleep(1500);
    await capture(path.join(outDir, 'selftest-4-browser.png'));
    await manager.stop(currentId);

    // Режим «Авто» при старте процесса: что сообщает CLI в init
    log('selftest: send #4 (режим auto)');
    const auto = crypto.randomUUID();
    const initP = waitEvent((ev) => ev.kind === 'message' && ev.sessionId === auto && ev.msg.type === 'system' && ev.msg.subtype === 'init');
    await manager.send({ ...base, permissionMode: 'auto', sessionId: auto, isNew: true, content: 'Ответь одним словом: ок' });
    const init = await initP;
    log('init permissionMode (просили auto): ' + init.msg.permissionMode);
    await waitEvent(isResult);
    await manager.stop(auto);
    log('selftest: OK, session ' + currentId + ', auto session ' + auto);
  } catch (e) {
    log('selftest FAILED: ' + (e?.stack ?? e));
    await capture(path.join(outDir, 'selftest-fail.png')).catch(() => {});
  }
}
