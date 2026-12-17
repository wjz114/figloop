// needs: d3
// The detailed way of drawing: shapes that are worked out from values, for anything that has data in it.

/** Same numbers on every run, so a figure changes only where you change it. */
const random = seed => d3.randomNormal.source(d3.randomLcg((seed * .61803398875) % 1))(0, 1);
/** A colour scale for values from 0 to 1. Replace the default one with: tone = ramp(['#fff', '#123']). */
const ramp = colours => d3.scaleLinear(colours.map((_, i) => i / (colours.length - 1)), colours).clamp(true);
let tone = ramp(['#f4cf80', '#e6efd9', '#a6d8d4', '#66adcb', '#3b80be', '#2458a0', '#17345f']);

/** Points to an outline. bend: d3.curveMonotoneX (default), d3.curveStepAfter, d3.curveLinear ... */
const curve = (points, bend = d3.curveMonotoneX) => d3.line().digits(1).curve(bend)(points);
const band = (points, half, bend = d3.curveMonotoneX) => d3.area().digits(1).curve(bend).x(p => p[0]).y0((p, i) => p[1] - half(i)).y1((p, i) => p[1] + half(i))(points);
/** One line of a chart with the spread around it. mark: every how many points a dot is drawn; kind: dot, open, square. */
function series(points, c, { spread, w = 2.4, dash, mark = 0, first = 0, kind = 'dot', r = 3.6, bend } = {}) {
  if (spread) fill(band(points, spread, bend), c, .19);
  path(curve(points, bend), c, w, dash);
  if (mark) points.forEach(([x, y], i) => { if (i % mark !== first) return; if (kind === 'square') box(x - r, y - r, 2 * r, 2 * r, c, white, .9); else dot(x, y, r, kind === 'open' ? white : c, kind === 'open' ? c : white, kind === 'open' ? 1.9 : .9); });
  return points.at(-1);
}
function axes(x, y, w, h, nx = 4, ny = 3, c = slate) { let d = `M${x} ${y}V${y + h}H${x + w}`; for (let i = 1; i <= nx; i++) d += `M${n1(x + w * i / nx)} ${y + h}v4`; for (let i = 0; i < ny; i++) d += `M${x} ${n1(y + h * i / ny)}h-4`; path(d, c, 1.5, '', { 'stroke-linecap': 'square' }); }
/** A table of values as coloured cells; f(column, row) gives 0 to 1. */
function cells(x, y, columns, rows, w, h, f, gap = 0) { for (let r = 0; r < rows; r++) for (let c = 0; c < columns; c++) { const colour = tone(f(c, r)); box(x + c * w, y + r * h, w - gap, h - gap, colour, gap ? 'none' : colour, .3); } }
/** Distributions one below the other. Each is { at, wide, tail } in 0 to 1 of the width. */
function ridges(x, y, w, h, list, { tall = 1.45, line = ink } = {}) {
  const step = h / list.length;
  list.forEach(({ at: m, wide: s, tail = .24, c }, k) => { const base = y + (k + 1) * step, p = d3.range(0, 1.001, 1 / 30).map(t => [x + t * w, base - step * tall * (Math.exp(-((t - m) ** 2) / (2 * s * s)) + tail * Math.exp(-((t - m - 2.6 * s) ** 2) / (s * s)))]); el('path', { d: curve(p) + `L${n1(x + w)} ${n1(base)}L${x} ${n1(base)}Z`, fill: c || tone(.3 + .6 * k / list.length), stroke: white, 'stroke-width': 1.2 }); path(curve(p), line, 1.2); });
}
/** Bars with error bars, values 0 to 1. Each is { v, err, c, hatched, after } ; after: extra room behind it. */
function bars(x, y, w, h, list, { gap = 3 } = {}) {
  const wide = (w - gap * (list.length - 1) - d3.sum(list, b => b.after || 0)) / list.length; let X = x;
  for (const { v, err = 0, c, hatched, after = 0 } of list) { const top = y + h * (1 - v), m = X + wide / 2, e = h * err; box(X, top, wide, h * v, hatched ? white : c); if (hatched) { hatch(X, top, wide, h * v, c, 4.6, 1.2); box(X, top, wide, h * v, 'none', c, 1.1); } if (err) path(`M${n1(m)} ${n1(top - e)}V${n1(top + e)}M${n1(m - 3)} ${n1(top - e)}h6M${n1(m - 3)} ${n1(top + e)}h6`, ink, 1.2); X += wide + gap + after; }
}
/** A layered network with lines of different strength. */
function network(x, y, w, h, sizes, { seed = 31, r = 4.7, line = '#1f3f66' } = {}) {
  const g = d3.randomLcg(seed / 1e4), layers = sizes.map((n, i) => d3.range(n).map(k => [x + w * i / (sizes.length - 1), y + h * (k + .5) / n]));
  layers.slice(1).forEach((to, i) => layers[i].forEach(a => to.forEach(b => { const v = g(); ln(...a, ...b, tone(.35 + .65 * v), n1(.5 + 1.5 * v * v)); root.lastChild.setAttribute('stroke-opacity', n1(.35 + .6 * v)); })));
  layers.forEach(l => l.forEach(([a, b]) => dot(a, b, r, tone(.1 + .85 * g()), line, 1.5)));
}
/** A smooth surface as filled level lines in the square x, y, side. f(u, v) takes -1 to 1 in both directions. */
function surface(x, y, side, f, { levels = 11, line = .7 } = {}) {
  const n = 72, v = []; for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) v.push(f(i / (n - 1) * 2 - 1, j / (n - 1) * 2 - 1));
  const [lo, hi] = d3.extent(v), k = side / (n - 1), draw = d3.geoPath(d3.geoIdentity().scale(k).translate([x - k / 2, y - k / 2])).digits(1);
  box(x, y, side, side, tone(0));
  d3.contours().size([n, n]).thresholds(d3.range(1, levels).map(i => lo + i * (hi - lo) / levels))(v).forEach((g, i) => el('path', { d: draw(g), fill: tone((i + 1) / (levels - 1)), stroke: white, 'stroke-opacity': .55, 'stroke-width': line }));
}
