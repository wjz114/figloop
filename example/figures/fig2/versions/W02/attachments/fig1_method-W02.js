// title: Figure 1 · Method overview
// size: 1100 x 524
// shapes: data

// What a reader should keep after one look:
// a predicted difficulty map sends only the hardest 20% of tiles to the diffusion refiner, the rest is
// upsampled bilinearly, and each refined tile is rescaled so that its mean rainfall equals the coarse cell.
// Printed 5.5 in wide: 17 / 19 / 21 in the figure are 6.1 / 6.8 / 7.6 pt on paper.

Object.assign(TYPE, { small: 17, body: 19, head: 21, main: 21 });
const NAVY = '#1f3f66', FRAME = '#93a5b5', GRID = '#dfe5ea', MODULE = '#f4f7fa';
const rainTone = ramp(['#e6f0f9', '#c5dcef', '#97c1e2', '#5f9fd0', '#3378b6', '#1c5494', '#11336a']);
const hardTone = ramp(['#fbe6c8', '#f9cf9b', '#f5b06d', '#ec8a47', '#d9602f', '#b53a22', '#872016']);
const landTone = ramp(['#f6f6f3', '#e3e3de', '#cbcbc5', '#aeaea7', '#8e8e87', '#6d6d67']);

// ---------- one worked example; every picture below is computed from it
const N = 10, S = 5, F = N * S, clamp = v => Math.max(0, Math.min(1, v));
const bump = (u, v, a, b, sa, sb = sa, turn = 0) => {
  const c = Math.cos(turn), s = Math.sin(turn), p = (u - a) * c + (v - b) * s, q = (v - b) * c - (u - a) * s;
  return Math.exp(-(p * p) / (2 * sa * sa) - (q * q) / (2 * sb * sb));
};
// terrain: the mountain range sits where it did in W01 (the narrow rain band below lies on its slope);
// on top of that come the bends, crests and valleys that real relief has
const massif = (u, v) => .95 * bump(u, v, .68, .40, .30, .10, -1.05) + .5 * bump(u, v, .22, .82, .13, .10, .4) + .35 * bump(u, v, .92, .88, .09) + .1 * u;
const dice = d3.randomLcg(.417), SLOT = d3.shuffler(dice)(d3.range(256)), TURN = d3.range(256).map(() => dice() * 2 * Math.PI);
const ease = t => t * t * t * (t * (t * 6 - 15) + 10);
/** Smooth noise between about -0.7 and 0.7, the same on every run. */
function noise(x, y) {
  const X = Math.floor(x), Y = Math.floor(y), a = x - X, b = y - Y, s = ease(a), t = ease(b);
  const g = (i, j) => { const q = TURN[SLOT[(SLOT[(X + i) & 255] + Y + j) & 255]]; return Math.cos(q) * (a - i) + Math.sin(q) * (b - j); };
  return (g(0, 0) * (1 - s) + g(1, 0) * s) * (1 - t) + (g(0, 1) * (1 - s) + g(1, 1) * s) * t;
}
function height(u, v) {
  // nothing in nature is straight: bend the ground at two scales before anything is placed on it
  const p = u + .06 * noise(2.1 * u + 7.1, 2.1 * v + 1.3) + .015 * noise(7 * u + 4.2, 7 * v + 6.6), q = v + .06 * noise(2.1 * u + 2.7, 2.1 * v + 9.4) + .015 * noise(7 * u + 8.3, 7 * v + 2.9);
  let crest = 0, gain = 1, f = 2.7, keep = 1;                                                                // sharp crests, the finer ones only on high ground
  for (let o = 0; o < 6; o++) { const r = (1 - Math.abs(1.4 * noise(f * p + 17 * o, f * q + 5 * o))) ** 2 * keep; crest += r * gain; keep = clamp(2 * r); gain *= .45; f *= 2.07; }
  return massif(p, q) * (.2 + .65 * crest) + .03 * noise(4 * u + 3, 4 * v + 8);
}
const storms = [[.20, .22, 1, .030], [.29, .29, .85, .024], [.25, .13, .6, .02], [.13, .33, .7, .026], [.36, .18, .55, .02],
  [.47, .62, .9, .028], [.40, .72, .7, .022], [.55, .70, .5, .02], [.33, .52, .45, .02]];
const front = (u, v) => { const d = (u - .40) * .82 + (v - .50) * .57; return Math.exp(-(d * d) / (2 * .2 * .2)); };
const rain = (u, v) => .42 * front(u, v) * (1 + .12 * Math.sin(23 * u + 5 * v))                       // a broad rain band
  + .55 * bump(u, v, .60, .43, .30, .035, -1.05) * (.7 + .3 * Math.sin(31 * v + 9 * u))             // a narrow band on the slope
  + d3.sum(storms, ([a, b, k, s]) => k * bump(u, v, a, b, s));                                      // small storm cells

const truth = d3.range(F).map(j => d3.range(F).map(i => rain((i + .5) / F, (j + .5) / F)));
const inTile = (I, J, f) => d3.mean(d3.range(S * S), k => f(I * S + k % S, J * S + (k / S | 0)));
const coarse = d3.range(N).map(J => d3.range(N).map(I => inTile(I, J, (i, j) => truth[j][i])));
const smooth = (i, j) => {                                                                            // bilinear upsampling
  const x = Math.max(0, Math.min(N - 1, (i + .5) / S - .5)), y = Math.max(0, Math.min(N - 1, (j + .5) / S - .5));
  const I = Math.min(N - 2, Math.floor(x)), J = Math.min(N - 2, Math.floor(y)), a = x - I, b = y - J;
  return coarse[J][I] * (1 - a) * (1 - b) + coarse[J][I + 1] * a * (1 - b) + coarse[J + 1][I] * (1 - a) * b + coarse[J + 1][I + 1] * a * b;
};
// difficulty of a tile = error of the bilinear baseline on it
const tiles = d3.range(N * N).map(t => { const I = t % N, J = t / N | 0; return { I, J, error: inTile(I, J, (i, j) => Math.abs(truth[j][i] - smooth(i, j))) }; });
const ranked = [...tiles].sort((a, b) => b.error - a.error), worst = ranked[0].error, CUT = N * N / 5;
ranked.forEach((t, k) => { t.hard = k < CUT; });
const hard = (I, J) => I >= 0 && J >= 0 && I < N && J < N && tiles[J * N + I].hard;
const hardAt = (i, j) => hard(i / S | 0, j / S | 0);
const Z = d3.greatest(ranked.slice(0, CUT), t => d3.deviation(d3.range(S * S), k => truth[t.J * S + (k / S | 0)][t.I * S + k % S]));   // the tile shown enlarged
const drift = (I, J) => I === Z.I && J === Z.J ? .58 : 1 + .28 * Math.sin(1.7 * I + 2.9 * J + .6);   // the refiner does not keep the mean
const refined = (i, j) => truth[j][i] * drift(i / S | 0, j / S | 0);
const merged = (i, j) => hardAt(i, j) ? truth[j][i] : smooth(i, j);                                   // refined tiles after the conservation step
const top = d3.max(truth.flat()), wet = v => clamp(v / (top * 1.05)) ** .6, warm = e => clamp(e / worst) ** .75;

// ---------- shapes used only here
/** A grid of values as flat cells, joined into one outline per colour so that it stays light and sharp. */
function field(x, y, side, n, value, colour, skip) {
  const p = side / n, LV = 32, runs = new Map(), level = (i, j) => Math.round(clamp(value(i, j)) * LV);
  for (let j = 0; j < n; j++) for (let i = 0; i < n;) {
    if (skip?.(i, j)) { i++; continue; }
    const q = level(i, j); let k = i + 1;
    while (k < n && !skip?.(k, j) && level(k, j) === q) k++;
    runs.set(q, (runs.get(q) || '') + `M${n1(x + i * p)} ${n1(y + j * p)}h${n1((k - i) * p)}v${n1(p)}h${n1((i - k) * p)}z`);
    i = k;
  }
  for (const [q, d] of [...runs].sort((a, b) => a[0] - b[0])) el('path', { d, fill: colour(q / LV), stroke: colour(q / LV), 'stroke-width': .4 });
}
function lattice(x, y, side, c = GRID, w = .8) { let d = ''; for (let k = 1; k < N; k++) d += `M${n1(x + k * side / N)} ${y}v${side}M${x} ${n1(y + k * side / N)}h${side}`; path(d, c, w, '', { 'stroke-linecap': 'butt' }); }
/** The border around the tiles that go to the refiner. */
function outline(x, y, side, c = ink, w = 1.3) {
  const p = side / N; let d = '';
  for (const t of tiles) if (t.hard) {
    const X = n1(x + t.I * p), Y = n1(y + t.J * p), X2 = n1(x + (t.I + 1) * p), Y2 = n1(y + (t.J + 1) * p);
    if (!hard(t.I, t.J - 1)) d += `M${X} ${Y}H${X2}`;
    if (!hard(t.I, t.J + 1)) d += `M${X} ${Y2}H${X2}`;
    if (!hard(t.I - 1, t.J)) d += `M${X} ${Y}V${Y2}`;
    if (!hard(t.I + 1, t.J)) d += `M${X2} ${Y}V${Y2}`;
  }
  path(d, c, w, '', { 'stroke-linecap': 'square' });
}
/** Shaded relief in the square x, y, side, the way elevation data is usually shown: light from the upper left, higher ground
 *  a little darker, and a few level lines. f(u, v) takes 0 to 1. The shading is a picture with `fine` points per unit; the lines stay lines. */
function relief(x, y, side, f, { fine = 2, lines = 5, steep = .125, colour = landTone } = {}) {
  const n = side * fine, z = new Float64Array(n * n), at = (i, j) => z[Math.max(0, Math.min(n - 1, j)) * n + Math.max(0, Math.min(n - 1, i))];
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) z[j * n + i] = f((i + .5) / n, (j + .5) / n);
  const [lo, hi] = d3.extent(z), slope = steep * n / 2 / (hi - lo), sun = [-.52, -.6, .61];
  const sheet = document.createElement('canvas'); sheet.width = sheet.height = n;
  const pen = sheet.getContext('2d'), dots = pen.createImageData(n, n), lit = d3.rgb(white), shadow = d3.rgb(ink);
  for (let j = 0, q = 0; j < n; j++) for (let i = 0; i < n; i++, q++) {
    const gx = (at(i + 1, j) - at(i - 1, j)) * slope, gy = (at(i, j + 1) - at(i, j - 1)) * slope;
    const shade = (-gx * sun[0] - gy * sun[1] + sun[2]) / Math.hypot(gx, gy, 1) / sun[2] - 1;          // 0 on flat ground
    const c = d3.rgb(colour((z[q] - lo) / (hi - lo))), to = shade > 0 ? lit : shadow, k = shade > 0 ? Math.min(1, 1.5 * shade) : Math.min(.78, -.8 * shade);
    dots.data.set([c.r + (to.r - c.r) * k, c.g + (to.g - c.g) * k, c.b + (to.b - c.b) * k, 255], 4 * q);
  }
  pen.putImageData(dots, 0, 0);
  el('image', { x, y, width: side, height: side, preserveAspectRatio: 'none', href: sheet.toDataURL('image/png') });
  // level lines from a coarser, calmer copy of the heights, without the specks
  const step = 4, m = n / step, calm = d3.range(m * m).map(q => d3.mean(d3.range(step * step), k => z[((q / m | 0) * step + (k / step | 0)) * n + q % m * step + k % step]));
  d3.blur2({ data: calm, width: m, height: m }, .6);
  const draw = d3.geoPath(d3.geoIdentity().scale(side / m).translate([x, y])).digits(1), big = r => Math.abs(d3.polygonArea(r)) > 24;
  clip('rect', { x, y, width: side, height: side }, () => d3.contours().size([m, m]).thresholds(d3.range(1, lines).map(i => lo + i * (hi - lo) / lines))(calm)
    .forEach(g => el('path', { d: draw({ ...g, coordinates: g.coordinates.filter(p => big(p[0])).map(p => p.filter((r, i) => !i || big(r))) }), fill: 'none', stroke: ink, 'stroke-opacity': .3, 'stroke-width': .5, 'stroke-linejoin': 'round' })));
}
const frame = (x, y, side, c = FRAME, w = 1) => box(x, y, side, side, 'none', c, w);
/** One contribution: numbered as in the paper's list. */
function stage(x, y, w, h, number, title) {
  box(x, y, w, h, white, NAVY, 1.6); box(x, y, w, 38, NAVY);
  dot(x + 21, y + 19, 11.5, white);
  txt(x + 21, y + 26.4, String(number), { size: TYPE.head, w: 700, c: NAVY });
  txt(x + 40, y + 26.4, title, { size: TYPE.head, w: 700, c: white, a: 'start' });
}
const small = (x, y, t, c = slate, a) => txt(x, y, t, { size: TYPE.small, c, a });
const module = (x, y, w, h) => box(x, y, w, h, MODULE, FRAME, 1.3, { rx: 6 });

// ---------- the three contributions (frames first, so that everything else sits on top)
part('stage-1', 'Contribution 1: a difficulty map predicts where the coarse forecast will be wrong', () => stage(190, 14, 216, 496, 1, 'Difficulty map'));
part('stage-2', 'Contribution 2: only the hardest 20% of tiles go to the diffusion refiner', () => stage(426, 14, 412, 496, 2, 'Selective refinement'));
part('stage-3', 'Contribution 3: each refined tile is rescaled to the mean of its coarse cell', () => stage(856, 14, 230, 246, 3, 'Conservation step'));

// ---------- inputs
part('coarse-rainfall', 'Input: coarse rainfall field on a 25 km grid', () => {
  field(14, 64, 150, N, (I, J) => wet(coarse[J][I]), rainTone);
  lattice(14, 64, 150, white, .7); frame(14, 64, 150);
  txt(89, 236, 'coarse rainfall'); small(89, 256, '25 km grid');
});
part('terrain', 'Input: static terrain height', () => {
  relief(14, 284, 150, height, { colour: t => landTone(.2 + .32 * t) });
  frame(14, 284, 150);
  txt(89, 456, 'terrain height'); small(89, 476, 'static');
});

// ---------- 1 difficulty map
part('unet', 'A small U-Net reads the coarse rainfall and the terrain', () => { module(228, 129, 140, 44); txt(298, 157.6, 'small U-Net'); });
part('difficulty-map', 'Difficulty map: the expected error per tile', () => {
  const before = tone; tone = hardTone;
  cells(208, 207, N, N, 18, 18, (I, J) => warm(tiles[J * N + I].error), 1.2);
  small(298, 409, 'expected error per tile');
  cells(256, 425, 21, 1, 4, 10, c => c / 20);
  tone = before;
  small(249, 435, 'easy', slate, 'end'); small(347, 435, 'hard', slate, 'start');
});

// ---------- 2 selective refinement
part('ranking', 'Tiles ranked by difficulty; the threshold lets the hardest 20% through', () => {
  small(444, 76, 'tiles ranked', slate, 'start'); small(444, 96, 'by difficulty', slate, 'start');
  ranked.forEach((t, k) => box(444, 110 + k * 3.6, Math.max(2.4, 92 * t.error / worst), 2.6, hardTone(warm(t.error))));
  ln(443, 107, 443, 472, slate, 1.2);
  ln(436, 181.5, 549, 181.5, ink, 1.4, '5 3');
  path('M541 110h5v69h-5M541 184h5v285h-5', slate, 1.5, '', { 'stroke-linecap': 'butt', 'stroke-linejoin': 'miter' });
  small(554, 187, 'threshold *τ*', slate, 'start');
  txt(595, 116, 'hardest', { size: TYPE.small, w: 700 }); txt(595, 135, '20%', { size: TYPE.small, w: 700 });
  small(595, 367, 'other 80%', ink);
});
part('refiner', 'Tiles above the threshold: conditional diffusion refiner, 50 steps, conditioned on terrain', () => {
  module(644, 64, 182, 208); txt(735, 88, 'diffusion refiner');
  box(675, 98, 120, 120, white); lattice(675, 98, 120);
  field(675, 98, 120, F, (i, j) => wet(refined(i, j)), rainTone, (i, j) => !hardAt(i, j));
  outline(675, 98, 120, ink, 1.1); frame(675, 98, 120);
  small(735, 239, '50 steps'); small(735, 259, 'conditioned on terrain');
});
part('bilinear', 'Tiles below the threshold: bilinear upsampling', () => {
  module(644, 292, 182, 170); txt(735, 316, 'bilinear upsampling');
  box(675, 326, 120, 120, white); lattice(675, 326, 120);
  field(675, 326, 120, F, (i, j) => wet(smooth(i, j)), rainTone, hardAt);
  outline(675, 326, 120, FRAME, 1); frame(675, 326, 120);
});

// ---------- 3 conservation step
part('conservation', 'Each refined tile is multiplied by the ratio of the coarse mean to the refined mean', () => {
  const close = (x, y, value) => { field(x, y, 66, S, (i, j) => wet(value(Z.I * S + i, Z.J * S + j)), rainTone); frame(x, y, 66, ink, 1.3); };
  small(872, 74, 'refined tile', slate, 'start');
  close(872, 82, refined);
  txt(951, 122.5, '×', { size: TYPE.head });
  small(1018, 109, 'coarse mean', ink); ln(968, 115.5, 1068, 115.5, ink, 1.2); small(1018, 134, 'refined mean', ink);
  close(872, 180, (i, j) => truth[j][i]);
  small(1018, 208, 'mean rainfall', ink); small(1018, 229, '= coarse cell', ink);
});

// ---------- output
part('output', 'The tiles are merged into a 5 km rainfall field', () => {
  field(883, 290, 176, F, (i, j) => wet(merged(i, j)), rainTone);
  outline(883, 290, 176, ink, 1.1); frame(883, 290, 176);
  txt(971, 490, '5 km rainfall field');
});

// ---------- flow
part('flow', '', () => {
  path('M166 359H178V151', slate, 2, '', { 'stroke-linecap': 'butt', 'stroke-linejoin': 'miter' }); dot(178, 151, 3.2, slate);
  go(166, 151, 225, 151);            // inputs -> U-Net
  go(298, 175, 298, 204);            // U-Net -> difficulty map
  go(391, 297, 439, 297);            // difficulty map -> ranking
  go(549, 144, 641, 144);            // hardest 20% -> refiner
  go(549, 377, 641, 377);            // other 80% -> bilinear
  go(828, 115, 868, 115);            // refiner -> conservation step
  go(905, 151, 905, 177);            // refined tile -> rescaled tile
  go(971, 262, 971, 287);            // conservation step -> merged field
  go(828, 377, 879, 377);            // bilinear -> merged field
});
