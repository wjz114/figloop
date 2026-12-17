// The plain way of drawing: words, lines, boxes and arrows placed by hand.
// Always loaded by `figboard draw`. Every function adds to the figure where `root` points.
const plate = document.querySelector('#plate');
const SVG = 'http://www.w3.org/2000/svg', SERIF = 'Times New Roman, Times, serif';
/** The type sizes of a figure, at most four. Change them in the figure script: Object.assign(TYPE, { body: 20 }). */
const TYPE = { small: 18, body: 22, head: 24, main: 27, font: 'Arial, Helvetica, sans-serif' };
const ink = '#182432', slate = '#4d6175', steel = '#7d97ae', soft = '#b9c8d4', white = '#ffffff';
let root = plate, made = 0;

const n1 = v => +(+v).toFixed(1);
function el(tag, at = {}, parent = root) { const a = document.createElementNS(SVG, tag); for (const k in at) if (at[k] !== undefined) a.setAttribute(k, at[k]); parent.appendChild(a); return a; }
const defs = el('defs');
function group(at, draw) { const before = root; root = el('g', at); const here = root; draw(); root = before; return here; }
/** A named piece. The name reaches the AI together with the user's note; the title shows on hover. */
function part(id, title, draw) { return group({ 'data-part': id }, () => { if (title) el('title').textContent = title; draw(); }); }
const at = (x, y, draw) => group({ transform: `translate(${n1(x)} ${n1(y)})` }, draw);
function clip(shape, size, draw) { const id = 'clip' + ++made; el(shape, size, el('clipPath', { id }, defs)); return group({ 'clip-path': `url(#${id})` }, draw); }

// ---- words
/** In `t`, *x* is a symbol in italics and ~2~ stands below the line: 'Winner *x*~2~'. a: start, middle or end. */
function txt(x, y, t, { size = TYPE.body, w = 400, c = ink, a = 'middle', ...more } = {}) {
  const line = el('text', { x: n1(x), y: n1(y), 'font-size': size, 'font-family': TYPE.font, 'font-weight': w, fill: c, 'text-anchor': a, ...more });
  const pieces = t.split(/(\*[^*]+\*|~[^~]+~)/).filter(Boolean);
  if (pieces.length === 1 && pieces[0] === t && !/^[*~]/.test(t)) { line.textContent = t; return line; }
  let below = false;
  const add = (s, how) => { el('tspan', how, line).textContent = s; };
  for (const s of pieces) {
    if (s[0] === '~') { s.slice(1, -1).match(/[a-z]+|[^a-z]+/gi).forEach((c, i) => add(c, { 'font-family': SERIF, 'font-style': /[a-z]/i.test(c) ? 'italic' : undefined, 'font-weight': 400, 'font-size': TYPE.small, dy: i ? undefined : 5 })); below = true; continue; }
    const symbol = s[0] === '*';
    add(symbol ? s.slice(1, -1) : s, { dy: below ? -5 : undefined, ...(symbol ? { 'font-family': SERIF, 'font-style': 'italic', 'font-weight': 400, 'font-size': size === TYPE.body ? TYPE.head : size } : {}) }); below = false;
  }
  return line;
}
const label = (x, y, t, c = ink, a) => txt(x, y, t, { w: 700, c, a });
const note = (x, y, t, c = slate, a) => txt(x, y, t, { c, a });
const math = (x, y, t, c = ink, a) => txt(x, y, t, { size: TYPE.main, c, a });

// ---- shapes
const box = (x, y, w, h, fill = 'none', stroke = 'none', sw = 1.3, more = {}) => el('rect', { x: n1(x), y: n1(y), width: n1(w), height: n1(h), fill, stroke, 'stroke-width': stroke === 'none' ? undefined : sw, ...more });
const dot = (x, y, r, fill = white, stroke = 'none', sw = 1.4) => el('circle', { cx: n1(x), cy: n1(y), r, fill, stroke, 'stroke-width': stroke === 'none' ? undefined : sw });
const path = (d, c = ink, w = 1.6, dash, more = {}) => el('path', { d, stroke: c, 'stroke-width': w, fill: 'none', 'stroke-dasharray': dash || undefined, 'stroke-linejoin': 'round', 'stroke-linecap': dash ? undefined : 'round', ...more });
const fill = (d, c, opacity) => el('path', { d, fill: c, 'fill-opacity': opacity });
const ln = (x, y, X, Y, c, w, dash) => path(`M${n1(x)} ${n1(y)}L${n1(X)} ${n1(Y)}`, c, w, dash, { 'stroke-linecap': undefined });
/** An arrow through the points given, with corners as they are. The head is a shape, so every viewer shows the same one. */
function route(points, c = slate, w = 2, { dash, head = 4.6 + w * 2.5 } = {}) {
  const [x, y] = points.at(-2), [X, Y] = points.at(-1), a = Math.atan2(Y - y, X - x), p = (d, o) => `${n1(X - d * Math.cos(a) - o * Math.sin(a))} ${n1(Y - d * Math.sin(a) + o * Math.cos(a))}`;
  path('M' + points.slice(0, -1).map(q => q.map(n1).join(' ')).join('L') + 'L' + p(head * .7, 0), c, w, dash, { 'stroke-linecap': undefined, 'stroke-linejoin': 'miter' });
  fill(`M${n1(X)} ${n1(Y)}L${p(head, head * .43)}L${p(head * .74, 0)}L${p(head, -head * .43)}Z`, c);
}
const go = (x, y, X, Y, c, w, how) => route([[x, y], [X, Y]], c, w, how);
/** Slanted lines that fill a box: marks an area without relying on colour. */
function hatch(x, y, w, h, c = steel, gap = 6, sw = 1.3) {
  let d = ''; for (let k = gap / 2; k < w + h; k += gap) { const a = Math.min(k, w), b = Math.min(k, h); d += `M${n1(x + a)} ${n1(y + k - a)}L${n1(x + k - b)} ${n1(y + b)}`; }
  path(d, c, sw, '', { 'stroke-linecap': undefined });
}
/** A module: white inside, with a dark bar for its name. */
function panel(x, y, w, h, title, { bar = '#1f3f66', line = bar, high = 50, size = TYPE.head } = {}) { box(x, y, w, h, white, line, 1.85); box(x, y, w, high, bar); if (title) txt(x + w / 2, y + high / 2 + size * .35, title, { size, w: 700, c: white }); }
