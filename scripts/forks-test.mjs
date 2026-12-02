// Проверка определения форков на реальных данных (electron scripts/forks-test.mjs)
import { app } from 'electron';
import { listAllSessions, detectForks } from '../electron/sessions.mjs';
app.whenReady().then(async () => {
  const list = await listAllSessions();
  const title = (id) => list.find((s) => s.id === id)?.title.slice(0, 32);
  const report = (forks) => {
    const byParent = {};
    for (const [c, p] of Object.entries(forks)) (byParent[p] ??= []).push(c);
    for (const [p, cs] of Object.entries(byParent)) if (cs.length > 1 || Object.keys(forks).includes(p)) console.log('  ', title(p), '=>', cs.map(title).join(' | '));
  };
  const t = Date.now();
  const first = detectForks(list, () => {
    console.log('precise ready in', Date.now() - t, 'ms');
    report(detectForks(list));
    app.quit();
  });
  console.log('quick', Object.keys(first).length, 'ms', Date.now() - t);
  setTimeout(() => { console.log('timeout'); app.quit(); }, 120000);
});
