// needs: data
// For brain signals. An example of shapes for one field: copy it to ~/.figboard/shapes/<name>.js and write your own.

/** A recording: 'mu' (a 10 Hz rhythm that drops halfway), 'fast', 'slow' (slow waves with a spindle) or 'raw'. */
function signal(kind, seconds, seed) {
  const r = random(seed), out = []; let a = 0, b = 0;
  for (let i = 0; i < seconds * 95; i++) {
    const t = i / 95, u = t / seconds, g = r(), wave = f => Math.sin(2 * Math.PI * f * t); a = .9 * a + g * .22; b = .35 * b + g * .55;
    out.push(kind === 'mu' ? (u < .52 ? 1 - .25 * Math.cos(9 * t) : .26) * 1.05 * Math.sin(2 * Math.PI * 9.6 * t + .5 * Math.sin(3 * t)) + a * .55 + b * .2
      : kind === 'fast' ? (.55 + .4 * Math.sin(5.1 * t) ** 2) * (wave(21) * .5 + wave(29) * .35) + b * .45 + a * .5
      : kind === 'slow' ? 1.05 * Math.sin(2 * Math.PI * 1.05 * t + .5 * Math.sin(1.7 * t)) + .5 * Math.exp(-(((u - .6) / .075) ** 2)) * wave(13) + a * .28 + b * .06
      : a * 1.1 + b * .4 + .45 * Math.sin(2 * Math.PI * 10 * t + seed));
  }
  return out;
}
function trace(x, y, w, h, kind, { seed = 1, c = ink, sw = 1.35, seconds = 2.6 } = {}) { const s = signal(kind, seconds, seed); path(d3.line().digits(1)(s.map((v, i) => [x + w * i / (s.length - 1), y - Math.max(-1.5, Math.min(1.5, v)) * h / 2.6])), c, sw); }

const SITES = [[-.27, -.83], [.27, -.83], [-.68, -.52], [-.36, -.45], [0, -.43], [.36, -.45], [.68, -.52], [-.58, -.24], [-.2, -.22], [.2, -.22], [.58, -.24], [-.85, 0], [-.43, 0], [0, 0], [.43, 0], [.85, 0], [-.58, .24], [-.2, .22], [.2, .22], [.58, .24], [-.68, .52], [-.36, .45], [0, .43], [.36, .45], [.68, .52], [-.27, .83], [0, .86], [.27, .83]];
/** A scalp map seen from above, nose up. sources: [x, y, strength, width] with the head as the unit circle. over: drawn on top, inside the head. */
function scalp(cx, cy, r, sources, { levels = 11, electrodes = 2, line = .7, outline = 2.1, c = '#1f3f66', over } = {}) {
  path(`M${n1(cx - r * .17)} ${n1(cy - r * .97)}L${cx} ${n1(cy - r * 1.17)}L${n1(cx + r * .17)} ${n1(cy - r * .97)}`, c, outline, '', { fill: white });
  for (const s of [-1, 1]) path(`M${n1(cx + s * r * .985)} ${n1(cy - r * .2)}c${n1(s * r * .16)} ${n1(-r * .06)} ${n1(s * r * .17)} ${n1(r * .13)} ${n1(s * r * .12)} ${n1(r * .2)}s${n1(s * r * .03)} ${n1(r * .26)} ${n1(-s * r * .12)} ${n1(r * .2)}`, c, outline, '', { fill: white });
  clip('circle', { cx, cy, r }, () => { surface(cx - r * 1.05, cy - r * 1.05, r * 2.1, (u, v) => d3.sum(sources, ([a, b, k, s]) => k * Math.exp(-((u * 1.05 - a) ** 2 + (v * 1.05 - b) ** 2) / (2 * s * s))), { levels, line }); over?.(); });
  dot(cx, cy, r, 'none', c, outline);
  if (electrodes) for (const [x, y] of SITES) dot(cx + x * r, cy + y * r, electrodes, ink, white, .7);
}
