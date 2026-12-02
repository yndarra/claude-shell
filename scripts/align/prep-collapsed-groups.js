(async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  await sleep(2500);
  document.querySelectorAll('.lightbox').forEach((e) => e.remove());
  const rect = (el) => { const r = el.getBoundingClientRect(); return [Math.floor(r.left), Math.floor(r.top), Math.ceil(r.right), Math.ceil(r.bottom)]; };
  const pairs = [];
  const heads = [...document.querySelectorAll('[data-head]')].filter((h) => h.querySelector('.group-count')).slice(0, 2);
  if (heads[0]) heads[0].scrollIntoView({ block: 'center' });
  await sleep(300);
  heads.forEach((h, i) => {
    const t = h.querySelector('.group-label');
    t.textContent = '012345';
    pairs.push({ name: 'свёрнутая' + i + ' стрелка', text: t, icon: h.querySelector('.group-caret') });
    pairs.push({ name: 'свёрнутая' + i + ' число', text: t, icon: h.querySelector('.group-count') });
  });
  await sleep(300);
  return JSON.stringify(pairs.map((p) => ({ name: p.name, text: rect(p.text), icon: rect(p.icon) })));
})()
