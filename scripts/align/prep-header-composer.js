(async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  await sleep(2500);
  document.querySelectorAll('.lightbox').forEach((e) => e.remove());
  const pairs = [];
  const rect = (el) => {
    const r = el.getBoundingClientRect();
    return [Math.floor(r.left), Math.floor(r.top), Math.ceil(r.right), Math.ceil(r.bottom)];
  };
  // Текст элемента → цифры (текстовые узлы заменяем на один span с цифрами, иконки остаются)
  const toDigits = (el, n = 6) => {
    for (const node of [...el.childNodes]) if (node.nodeType === 3) node.remove();
    let span = el.querySelector(':scope > .__dig');
    if (!span) {
      span = document.createElement('span');
      span.className = '__dig';
      el.appendChild(span);
    }
    span.textContent = '0123456789'.slice(0, n);
    return span;
  };
  const ns = document.querySelector('.new-session');
  if (ns) { const t = ns.querySelector('span'); t.textContent = '012345'; pairs.push({ name: 'новая сессия', text: t, icon: ns.querySelector('svg') }); }
  const hh = document.querySelector('.head-held');
  if (hh) pairs.push({ name: 'замок в заголовке', text: toDigits(hh), icon: hh.querySelector('svg') });
  const bh = document.querySelector('.banner.held');
  if (bh) { const t = bh.querySelector('.banner-text'); t.textContent = '0123456789'; pairs.push({ name: 'плашка-замок', text: t, icon: bh.querySelector(':scope > svg') }); }
  const bar = document.querySelector('.composer-bar');
  if (bar) {
    const chip = bar.querySelector('.chip');
    const label = chip && (chip.querySelector('span') || chip);
    if (label) {
      label.textContent = '012345';
      pairs.push({ name: 'скрепка', text: label, icon: bar.querySelector('.icon-btn svg') });
      const ring = bar.querySelector('.ring');
      if (ring) pairs.push({ name: 'кольцо у поля ввода', text: label, icon: ring });
      const caret = chip.querySelector('svg');
      if (caret) pairs.push({ name: 'стрелка чипа', text: label, icon: caret });
    }
  }
  await sleep(300);
  return JSON.stringify(pairs.map((p) => ({ name: p.name, text: rect(p.text), icon: rect(p.icon) })));
})()
