// title: Adaptive EEG decoding with a stopping policy
// size: 1815 x 926
// shapes: data
// Takeaway: the decoder reads EEG in 0.5 s steps and decides at each step to wait, predict or abstain.
// Signals and cell values are synthetic and only illustrate the method.
Object.assign(TYPE, { small: 20, body: 22, head: 27, main: 36 });
const blue = '#2f6196', deep = '#3b68a6', purple = '#66509a', green = '#217a62', rust = '#b65524', grey = '#55595d', rule = '#dcdfe2', none = '#e9eaeb';
const blues = ramp(['#c3d0de', '#8fb0cd', '#6891b7', '#3a68a4']), purples = ramp(['#cbbfdd', '#a893c4', '#8a6bae', '#6c4b99']);

// ---- helpers of this figure
const word = (x, y, s, c = ink, a = 'middle') => txt(x, y, s, { size: TYPE.small, c, a });
const strong = (x, y, s, c, a = 'start') => txt(x, y, s, { w: 700, c, a });
const title = (x, y, s) => txt(x, y, s, { size: TYPE.head, w: 700, a: 'start', c: '#15191d' });
/** A solid triangle that points from (x, y) to (X, Y). */
function tip(x, y, X, Y, c, long = 11.5) { const a = Math.atan2(Y - y, X - x), p = o => `${n1(X - long * Math.cos(a) - o * Math.sin(a))} ${n1(Y - long * Math.sin(a) + o * Math.cos(a))}`; fill(`M${n1(X)} ${n1(Y)}L${p(long * .46)}L${p(-long * .46)}Z`, c); }
function arrow(x, y, X, Y, c = blue, w = 2) { const a = Math.atan2(Y - y, X - x); ln(x, y, X - 8 * Math.cos(a), Y - 8 * Math.sin(a), c, w); tip(x, y, X, Y, c, 9.5 + w); }
/** An arrow with round corners. */
function bend(points, c, r = 14) {
  const [p, q] = points.slice(-2), a = Math.atan2(q[1] - p[1], q[0] - p[0]);
  let d = `M${points[0]}`;
  points.slice(1, -1).forEach((b, i) => {
    const toward = (t, k) => { const l = Math.hypot(t[0] - b[0], t[1] - b[1]); return `${n1(b[0] + (t[0] - b[0]) * k / l)} ${n1(b[1] + (t[1] - b[1]) * k / l)}`; };
    const o = points[i], n = points[i + 2], k = Math.min(r, Math.hypot(o[0] - b[0], o[1] - b[1]) * .5, Math.hypot(n[0] - b[0], n[1] - b[1]) * .5);
    d += `L${toward(o, k)}Q${b.join(' ')} ${toward(n, k)}`;
  });
  path(d + `L${n1(q[0] - 8 * Math.cos(a))} ${n1(q[1] - 8 * Math.sin(a))}`, c, 2, '', { 'stroke-linecap': undefined });
  tip(...p, ...q, c);
}
/** A table of coloured cells with white gaps. values: 0 to 1 for a shade, or a colour. */
const grid = (x, y, columns, w, h, gap, values, shade = blues) => values.forEach((v, i) => box(x + (i % columns) * (w + gap), y + Math.floor(i / columns) * (h + gap), w, h, typeof v === 'string' ? v : shade(v)));
/** The same mix of light and dark on every run, with no two equal neighbours. */
function mixed(n, seed, columns = n) { const g = d3.randomLcg(seed / 997), steps = [0, .33, .62, .95], out = []; for (let i = 0; i < n; i++) { let v; do v = steps[Math.floor(g() * 4)]; while ((i % columns && v === out[i - 1]) || v === out[i - columns]); out.push(v); } return out; }
/** An EEG-like line: a few slow rhythms, a wandering part and small sharp noise. rough: how much of it wanders. */
function wave(x, y, w, h, seed, c, sw = 1.5, { slow = 9, rough = .6, n = Math.round(w / 2) } = {}) {
  const g = random(seed), f = d3.range(5).map(i => [slow * (.45 + i * .42 + .12 * g()), 6.28 * g(), 1 / (1 + i * .25)]); let a = 0;
  const v = d3.range(n + 1).map(i => { a = .86 * a + .5 * g(); return d3.sum(f, ([k, s, m]) => m * Math.sin(6.283 * k * i / n + s)) * .5 + rough * (a + .4 * g()); });
  const [lo, hi] = d3.extent(v);
  path(curve(v.map((q, i) => [x + w * i / n, y + h * (.5 - (q - lo) / (hi - lo))]), d3.curveLinear), c, sw);
}
const ring = (x, y, r = 7.6, c = green, fill = white) => dot(x, y, r, fill, c, 2.6);
const diamond = (x, y, c = green, r = 10) => fill(`M${x} ${y - r}L${x + r} ${y}L${x} ${y + r}L${x - r} ${y}Z`, c);
const stop = (x, y, r = 8.2) => { dot(x, y, r, white, grey, 2.2); ln(x - r * .68, y + r * .68, x + r * .68, y - r * .68, grey, 2.2); };
function histogram(x, y, values, c, { w = 20, gap = 6.5, tall = 46 } = {}) { values.forEach((v, i) => box(x + i * (w + gap), y - v * tall, w, v * tall, c)); ln(x - 3, y, x + 4 * w + 3 * gap + 3, y, '#a9b7c4', 1.2); }

// ---- a. from EEG to a decision
title(13, 45, 'a');
part('eeg-input', 'EEG cut into windows of 0.5 s', () => {
  word(155, 37, '0.5 s windows', blue);
  for (let k = 0; k < 8; k++) {
    const x = 57.5 + k * 24.5;
    box(x, 49, 22, 92, k % 2 ? '#f5f9fc' : '#dbe7f1');
    for (let j = 0; j < 4; j++) wave(x, 60 + j * 24, 22, 22, 11 + k * 7 + j * 31, blue, 1.5, { slow: 3.4, rough: .7, n: 22 });
    ln(x, 144, x + 22, 144, '#7b97b3', 1.4);
  }
  word(155, 171, 'EEG');
});
arrow(264, 96.5, 336, 96.5);
part('cnn-tokenizer', 'The windows become tokens', () => {
  const sheet = (x, y, face) => el('path', { d: `M${x} ${y}l74 8.5v80l-74 -9.5z`, fill: face, stroke: blue, 'stroke-width': 1.9, 'stroke-linejoin': 'round' });
  sheet(376, 41, '#dce8f5'); sheet(364, 50, '#dce8f5'); sheet(351.5, 59.5, white);
  const v = mixed(24, 71, 4), w = 15.4, h = 10.3;
  v.forEach((s, i) => { const X = 355 + (i % 4) * 17.4, Y = 62.6 + Math.floor(i / 4) * 12.9 + (i % 4) * 2.05; el('path', { d: `M${n1(X)} ${n1(Y)}l${w} 1.8v${h}l${-w} -1.8z`, fill: blues(s) }); });
  word(399, 171, 'CNN tokenizer');
});
arrow(339, 131, 222, 210);
part('causal-transformer', 'Each token sees only the past', () => {
  box(106, 191.5, 103, 103, '#e6f0f8', '#8fb0cb', 1.5, { rx: 4 });
  box(97.5, 199, 104, 104, white, blue, 2.2, { rx: 5 });
  grid(105.5, 207, 8, 10, 9.7, 1.1, d3.range(64).map(i => i % 8 <= Math.floor(i / 8) ? '#355f9c' : '#eff1f3'));
  word(155, 335, 'Causal Transformer');
});
arrow(222, 250, 309, 250);
part('eeg-tokens', 'Tokens of the EEG seen so far', () => { grid(322.5, 203.5, 8, 17, 13.8, 2.5, mixed(48, 205, 8)); word(399, 335, 'EEG tokens'); });
arrow(489, 250, 587, 250);
part('language-model', 'A frozen language model reads the task and the labels', () => {
  word(648, 74, 'Task instruction', purple); arrow(735, 67.5, 815, 67.5, purple);
  word(1254, 74, 'Candidate labels', purple); arrow(1167, 67.5, 1000, 67.5, purple);
  box(828, 46, 159, 42.5, white, purple, 1.6, { rx: 5 });
  path('M850 67v-4.5a4.7 4.7 0 0 1 9.4 0V67', purple, 2.1); box(847, 66, 15.4, 11.5, purple, 'none', 0, { rx: 2 }); dot(854.7, 70.6, 1.6); ln(854.7, 71, 854.7, 74.6, white, 1.4);
  word(920, 74, 'Qwen3', purple);
  bend([[868, 89], [868, 109.5], [648, 109.5], [648, 136]], purple); bend([[947, 89], [947, 109.5], [1254, 109.5], [1254, 136]], purple);
  grid(603.5, 144, 7, 11.8, 21, 1.2, [0, .4, .7, .15, .38, .9, .22], purples);
  grid(1209, 141.5, 7, 11.8, 10.8, 1.2, mixed(21, 33, 7), purples);
});
arrow(648, 171, 648, 208, purple); arrow(1254, 183, 1254, 208, purple);
part('film', 'The task scales and shifts the EEG features', () => {
  const v = mixed(24, 18, 6); for (const i of [2, 9, 16, 18]) v[i] = '#74489b';
  grid(601, 215.5, 6, 14, 14.8, 2.3, v); word(648, 335, 'FiLM');
});
arrow(709, 250, 770, 250);
part('q-former', 'A fixed number of queries collects the tokens', () => {
  word(852, 148, 'Learnable queries', grey);
  [[0, .35, .75], [.35, .62, 1], [.5, .82, .25], [.85, .2, .55]].forEach((v, k) => grid(791 + k * 32, 160.5, 3, 8.3, 18, .7, v));
  arrow(852, 184, 852, 208);
  const pale = '#e1e8ee', peak = [.1, 1.6, 3.5, 5.3];
  grid(783, 215.5, 8, 15.3, 14.8, 2.3, d3.range(32).map(i => { const s = Math.exp(-(((i % 8) - peak[Math.floor(i / 8)]) ** 2) / 1.9); return s < .06 ? pale : d3.interpolateRgb(pale, '#3a68a4')(s); }));
  word(852, 335, 'Q-Former');
});
arrow(926, 250, 944, 250);
const features = [.62, .95, .35, .6, 1, .4];
part('eeg-embedding', 'One vector for the EEG so far', () => {
  grid(950, 235.5, 6, 8.5, 29, .8, features);
  arrow(1011, 250, 1034, 250);
  grid(1040, 203.5, 1, 42, 13.6, 2.4, [0, .18, .42, .62, .85, 1]);
  word(1061, 335, 'EEG embedding');
});
arrow(1096, 250, 1183, 250);
part('cosine-similarity', 'Compared with every candidate label', () => {
  arrow(1198.5, 281.5, 1288, 281.5, blue, 2.8); arrow(1198.5, 281.5, 1254, 215, purple, 3);
  path('M1222 254.5A34 34 0 0 1 1233 281', grey, 1.6); dot(1198.5, 281.5, 4.2, '#15191d');
  word(1243.5, 335, 'Cosine similarity');
});
bend([[1280, 250], [1328, 250], [1328, 78], [1395, 78]], blue, 20);
part('policy-inputs', 'What the policy looks at', () => {
  histogram(1405, 102, [.15, 1, .17, .08], '#3a64a3', { w: 15.5, gap: 4.1 });
  word(1441.5, 134.5, 'Class probabilities');
  dot(1592.5, 78, 26.8, white, grey, 2.2); path('M1592.5 60v18.5l12.5 7.5', grey, 2.6); word(1592.5, 134.5, 'Elapsed time');
  grid(1710.5, 63.5, 6, 8.6, 29, .8, features); word(1738, 134.5, 'Query features');
});
arrow(1441, 144, 1502, 168, grey); arrow(1592.5, 144, 1592.5, 168, grey); arrow(1739, 144, 1680, 168, grey);
part('stopping-policy', 'Decides after every window', () => {
  box(1481.5, 170, 222.5, 77, '#f0f8f7', green, 2, { rx: 5 });
  const t = txt(1592.5, 210, '', { size: TYPE.main, w: 700, c: '#1c2f4d' }); t.textContent = 'LEAF'; el('tspan', { fill: green }, t).textContent = '2';
  word(1592.5, 237, 'Stopping policy', green);
});
arrow(1502, 248, 1441, 279, green); arrow(1592.5, 248, 1592.5, 279, green); arrow(1681, 248, 1739, 279, grey);
part('actions', 'The three actions', () => {
  ring(1441.5, 295); diamond(1592.5, 295); stop(1738, 295);
  word(1441.5, 335, 'Wait', green); word(1592.5, 335, 'Predict', green); word(1738, 335, 'Abstain', grey);
});
ln(13, 350, 1802, 350, rule, 1.6);

// ---- b. the same policy on two trials
const X = t => 283 + t * 370.5;
title(13, 388, 'b'); title(53, 388, 'Adaptive decisions across EEG trials');
part('legend', '', () => { ring(1219.5, 379); strong(1241, 386.5, 'Wait', green); diamond(1426, 379); strong(1447, 386.5, 'Predict', green); stop(1650.5, 379); strong(1672, 386.5, 'Abstain', grey); });
part('time-axis', '', () => {
  word(11, 420.5, 'Time (s)', grey, 'start');
  for (let t = 0; t <= 4; t += .5) { const marked = t === 1.5 ? green : t === 4 ? rust : null; marked ? strong(X(t), 420.5, t.toFixed(1), marked, 'middle') : word(X(t), 420.5, t ? t.toFixed(1) : '0', grey); ln(X(t), 427, X(t), 434, '#8b9095', 1.4); }
});
part('fixed-baseline', 'The baseline always reads 4 s', () => {
  strong(11, 455, 'Fixed 4 s baseline', rust);
  ln(X(0), 448, 1606, 448, rust, 2.6); ln(X(0), 441, X(0), 455, rust, 2.2); strong(1670, 455, 'Predict', rust, 'middle'); ln(1730, 448, 1758, 448, rust, 2.6); diamond(X(4), 448, rust);
});
part('early-trial', 'Clear evidence: stop at 1.5 s', () => {
  for (let j = 0; j < 3; j++) wave(13, 481 + j * 15, 117, 10, 5 + j, '#55789a', 1.3, { slow: 5, rough: .6, n: 50 });
  arrow(153, 495.5, 256, 495.5);
  box(X(0), 464, X(1.5) - X(0), 64, '#eff8fa'); box(X(1.5), 464, X(4) - X(1.5), 64, '#f8f8f8');
  for (let t = 0; t <= 4; t += .5) if (t !== 1.5) ln(X(t), 464, X(t), 528, t < 1.5 ? '#d3e2e8' : '#e6e6e6', 1.2);
  for (let j = 0; j < 3; j++) { const y = 476.5 + j * 21; wave(X(0), y, X(1.5) - X(0), 20, 41 + j, blue, 2.1, { slow: 9, rough: .42, n: 180 }); wave(X(1.5), y, X(4) - X(1.5), 20, 61 + j, '#cdcfd1', 1.4, { slow: 15, rough: .42, n: 300 }); }
  ln(X(1.5), 464, X(1.5), 538, green, 2.6);
  strong(11, 553, 'Enough evidence', green);
  ln(X(0), 546, X(.5) - 8, 546, green, 2.6); ring(X(.5), 546); strong(524, 553, 'Wait', green, 'middle'); arrow(569, 546, X(1) - 12, 546, green);
  ring(X(1), 546); strong(709, 553, 'Wait', green, 'middle'); arrow(754, 546, X(1.5) - 13, 546, green); diamond(X(1.5), 546); strong(860, 553, 'Predict at 1.5 s', green);
  word(1394, 558, '2.5 s of EEG skipped', grey); path('M1061 541.5v9.5h164', '#85898d', 1.4); path(`M1564 551H${X(4)}v-9.5`, '#85898d', 1.4);
});
part('noisy-trial', 'Noise: wait to the end, then abstain', () => {
  word(13, 605.5, 'Noise and', grey, 'start'); word(13, 632, 'channel loss', grey, 'start'); arrow(159, 612, 256, 612, grey);
  for (let t = 0; t <= 4; t += .5) ln(X(t), 580, X(t), 652, '#e6e8ea', 1.2);
  wave(X(0), 592.5, X(4) - X(0), 26, 83, '#5f84ad', 1.6, { slow: 14, rough: 1, n: 560 }); ln(X(0), 614.5, X(4), 614.5, '#7089a5', 1.5); wave(X(0), 637, X(4) - X(0), 26, 97, '#5f84ad', 1.6, { slow: 13, rough: 1, n: 560 });
  strong(11, 672, 'Still uncertain', grey);
  ln(X(0), 665, 1606, 665, green, 2.6); for (let t = .5; t < 4; t += .5) ring(X(t), 665); strong(1669, 672, 'Abstain', grey, 'middle'); ln(1730, 665, 1757, 665, grey, 2.4); stop(X(4), 665);
});
ln(13, 694, 1802, 694, rule, 1.6);

// ---- c. training
title(13, 732, 'c'); title(53, 732, 'Full-to-partial knowledge distillation');
word(1801, 730, 'Full trials provide supervision during training. Only observed EEG is available at inference.', grey, 'end');
const rows = [763, 805, 847.5, 890], probs = [[.14, 1, .16, .07], [.4, .45, .38, .28], [.27, .68, .34, .2], [.2, .86, .23, .14]];
part('trials', 'One trial, cut at four lengths', () => rows.forEach((y, r) => {
  const c = r ? green : rust, seen = r ? 2 * r : 8;
  strong(13, y + 7, r ? `Partial trial (${r}.0 s)` : 'Full trial (4.0 s)', c);
  for (let k = 0; k < 8; k++) { const x = 246 + k * 71.7; box(x, y - 13, 67, 26, k < seen ? c : none); if (k < seen) wave(x + 1.5, y, 64, 16, 120 + k, white, 1.5, { slow: 2.4, rough: .5, n: 40 }); }
  if (!r) return arrow(820, y, 910, y, rust);
  const x = 246 + seen * 71.7 - 12; bend([[x, y + 13], [x, y + 21], [852, y + 21], [852, y], [910, y]], green, 10);
}));
part('shared-decoder', 'Teacher and students share the weights', () => { box(918, 744, 243.5, 164, white, '#5c8bbf', 2, { rx: 5 }); strong(1040, 817, 'Shared LEAF2', deep, 'middle'); strong(1040, 849, 'decoder', deep, 'middle'); });
part('distillation', 'The students learn from the full trial', () => {
  rows.forEach((y, r) => { arrow(1170, y, 1241, y, r ? green : rust); histogram(1257, y + 14, probs[r], r ? green : rust, { tall: 27 }); });
  path(`M1370 763H1438Q1452 763 1452 777V876Q1452 890 1438 890`, rust, 2); arrow(1439, 890, 1371, 890, rust); arrow(1452, 805, 1371, 805, rust); arrow(1452, 847.5, 1371, 847.5, rust);
  strong(1488, 770, 'Teacher', rust); strong(1488, 815, 'KL distillation', rust); word(1487, 849, 'Stop-gradient on teacher', grey, 'start');
  box(1487.5, 880, 25, 20, none); word(1530, 897, 'Unavailable EEG', grey, 'start');
});
