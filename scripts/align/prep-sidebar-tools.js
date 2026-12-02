(async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  await sleep(2500);
  const DIG = '0123456789';
  const pairs = [];
  const rect = (el) => {
    const r = el.getBoundingClientRect();
    return [Math.floor(r.left), Math.floor(r.top), Math.ceil(r.right), Math.ceil(r.bottom)];
  };
  // Текст заменяем цифрами (длину ограничиваем, чтобы не вылезал), иконку оставляем
  const digits = (el, n) => {
    el.textContent = DIG.slice(0, n);
    return el;
  };
  const add = (name, row, textSel, iconSels, n = 6) => {
    const t = row.querySelector(textSel);
    if (!t) return;
    digits(t, n);
    for (const sel of iconSels) {
      const el = row.querySelector(sel);
      if (el) pairs.push({ name: name + ' ' + sel, text: t, icon: el });
    }
  };
  const allHeads = [...document.querySelectorAll('[data-head]')];
  const heads = [...allHeads.slice(0, 2), allHeads.find((h) => h.querySelector('.group-count'))].filter(Boolean);
  heads.forEach((h, i) => add('группа' + i, h, '.group-label', ['.group-caret', '.group-count']));
  [...document.querySelectorAll('.session-item')].filter((r) => r.querySelector('.fork-caret')).slice(0, 2).forEach((r, i) => add('ветки' + i, r, '.session-title', ['.fork-caret svg', '.fork-count']));
  [...document.querySelectorAll('.session-item')].filter((r) => r.querySelector('.st')).slice(0, 2).forEach((r, i) => add('точка' + i, r, '.session-title', ['.st']));
  [...document.querySelectorAll('.account-line')].slice(0, 1).forEach((r, i) => add('аккаунт' + i, r, '.account-name', ['.account-open svg']));
  [...document.querySelectorAll('.ring-pair')].slice(0, 2).forEach((r, i) => {
    const t = r.querySelector('.ring-text');
    if (t) {
      t.textContent = '45';
      pairs.push({ name: 'кольцо' + i, text: t, icon: r.querySelector('.ring') });
    }
  });
  // Строку с превью — в видимую часть ленты, остальные строки берём только видимые
  const all = [...document.querySelectorAll('.tool-row')];
  const th = all.filter((r) => r.querySelector('.thumbs img')).pop();
  if (th) th.scrollIntoView({ block: 'center' });
  await sleep(500);
  const vis = (r) => { const b = r.getBoundingClientRect(); return b.top > 60 && b.bottom < innerHeight - 160; };
  const rows = all.filter(vis);
  const pick = [rows.find((r) => r.querySelector('.thumbs img')), rows.find((r) => r.querySelector('.tool-stats')), rows.find((r) => /Команда/.test(r.textContent)), rows.find((r) => !r.querySelector('.tool-subject')?.textContent.trim())].filter(Boolean);
  pick.forEach((r, i) => {
    const sub = r.querySelector('.tool-subject');
    if (sub && sub.textContent.trim()) sub.textContent = '0123456789';
    add('инструмент' + i, r, '.tool-name', ['.tool-icon svg', '.tool-caret', '.thumbs img', '.tool-stats', '.tool-subject'], 5);
  });
  await sleep(300);
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  document.querySelectorAll('.lightbox').forEach((e) => e.remove());
  await sleep(200);
  // Для текста-«иконки» (число, описание) — прямоугольник самого текста
  return JSON.stringify(pairs.map((p) => ({ name: p.name, text: rect(p.text), icon: rect(p.icon) })));
})()
