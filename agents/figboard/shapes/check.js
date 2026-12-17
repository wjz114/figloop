// Run by `figboard draw` after the figure: texts that leave their box, overlap, or have a line through them.
// One unit of the figure is one pixel here. A text with paint-order (a halo) may sit on lines.
function checkLayout() {
  const size = e => { const b = e.getBoundingClientRect(); return { l: b.left, r: b.right, t: b.top + b.height * .2, b: b.bottom - b.height * .22, w: b.width, h: b.height }; };
  const hit = (a, b, m) => a.l < b.r - m && b.l < a.r - m && a.t < b.b - m && b.t < a.b - m, whole = plate.getBoundingClientRect(), found = new Map();
  const tell = (kind, a, more = '') => found.set(kind + a.s + more, { kind, text: a.s, part: a.part, more });
  const texts = [...plate.querySelectorAll('text')].map(e => ({ s: e.textContent, part: e.closest('[data-part]')?.dataset.part || '', halo: e.hasAttribute('paint-order'), ...size(e) }));
  const boxes = [...plate.querySelectorAll('rect')].filter(e => e.getAttribute('stroke') !== 'none' && !e.closest('defs')).map(size).filter(b => b.w > 40 && b.h > 24);
  texts.forEach((a, i) => {
    if (a.l < whole.left + 3 || a.r > whole.right - 3 || a.t < whole.top || a.b > whole.bottom) tell('outside', a);
    for (const b of texts.slice(i + 1)) if (hit(a, b, .5)) tell('overlap', a, b.s);
    const x = (a.l + a.r) / 2, y = (a.t + a.b) / 2, home = boxes.filter(b => x > b.l && x < b.r && y > b.t && y < b.b).sort((p, q) => p.w * p.h - q.w * q.h)[0];
    if (home && Math.min(a.l - home.l, home.r - a.r) < 3) tell('wide', a);
  });
  for (const p of plate.querySelectorAll('path')) {
    if (p.closest('defs') || !p.getAttribute('stroke') || p.getAttribute('stroke') === 'none') continue;
    const m = p.getScreenCTM(), n = p.getTotalLength(), b = p.getBoundingClientRect(), near = texts.filter(a => !a.halo && a.l < b.right + 1 && a.r > b.left - 1 && a.t < b.bottom + 1 && a.b > b.top - 1);
    if (near.length) for (let d = 0; d <= n; d += 2) { const q = p.getPointAtLength(d).matrixTransform(m); for (const a of near) if (q.x > a.l + 1 && q.x < a.r - 1 && q.y > a.t && q.y < a.b) tell('line', a); }
  }
  const sizes = [...new Set([...plate.querySelectorAll('text, tspan')].map(e => parseFloat(getComputedStyle(e).fontSize)))].sort((a, b) => a - b);
  return { found: [...found.values()], texts: texts.length, shapes: plate.querySelectorAll('*').length, sizes };
}
