// Did a region of the figure change between two versions? Pixels of the two
// previews are compared, so this works for every format.
//
// No imports here: figboard/keeps.py also runs this file in a headless
// browser, so the board and `figboard check` always agree.

// Two pictures of the same size are compared pixel by pixel. A picture exported
// again at another size differs in every thin line, so there only the average
// colour of small blocks counts. Blocks also catch what single pixels are too
// faint to show: a pale fill that turned another pale colour.
// The numbers were measured on real figures. Known limit: after a re-export at
// another size, a change as small as one label going from 26.5 to 28 px can be missed.
const PIXEL = 40, FEW = 12;  // a pixel differs by more than this; up to FEW of them are noise
// block side in pixels; how far one block, or at least 4 of them, must move to count
const SAME_SIZE = { side: 12, one: 255, several: 8 }, RESIZED = { side: 20, one: 12, several: 8 };

/**
 * @param before, after  image URLs
 * @param anchor         { x, y, w, h } as fractions of the figure; w = h = 0 is a point
 * @returns { result: 'same' | 'changed' | 'size' | 'unknown', box }
 *          'size': the figure's proportions changed, so positions do not match;
 *          box: what differs, as fractions of the figure
 */
export async function compareRegion(before, after, anchor) {
  // wait for `load`, not decode(): a headless browser's clock does not wait for decoding
  const load = url => new Promise((ok, fail) => {
    const img = new Image();
    img.onload = () => ok(img);
    img.onerror = fail;
    img.src = url;
  });
  let a, b;
  try { [a, b] = await Promise.all([load(before), load(after)]); } catch { return { result: 'unknown' }; }
  const ratio = i => i.naturalWidth / i.naturalHeight;
  if (!ratio(a) || !ratio(b)) return { result: 'unknown' };
  if (Math.abs(ratio(a) / ratio(b) - 1) > 0.01) return { result: 'size' };

  let r = { ...anchor };
  if (!r.w && !r.h) r = { x: r.x - 0.05, y: r.y - 0.05, w: 0.1, h: 0.1 }; // a point stands for what is around it
  const x1 = Math.min(1, r.x + r.w), y1 = Math.min(1, r.y + r.h);
  r.x = Math.max(0, r.x); r.y = Math.max(0, r.y); r.w = x1 - r.x; r.h = y1 - r.y;
  const width = Math.max(8, Math.round(Math.min(900, r.w * a.naturalWidth, r.w * b.naturalWidth)));
  const height = Math.max(8, Math.round(width * (r.h * a.naturalHeight) / (r.w * a.naturalWidth)));
  const pixels = (img, width, height) => {
    const canvas = document.createElement('canvas');
    canvas.width = width; canvas.height = height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, width, height);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, r.x * img.naturalWidth, r.y * img.naturalHeight, r.w * img.naturalWidth, r.h * img.naturalHeight, 0, 0, width, height);
    return ctx.getImageData(0, 0, width, height).data;
  };
  let left = width, top = height, right = 0, bottom = 0;
  const mark = (x, y, size) => {
    left = Math.min(left, x); top = Math.min(top, y);
    right = Math.max(right, Math.min(width, x + size)); bottom = Math.max(bottom, Math.min(height, y + size));
  };

  const sameSize = a.naturalWidth === b.naturalWidth && a.naturalHeight === b.naturalHeight;
  const apart = [];
  if (sameSize) {
    const p = pixels(a, width, height), q = pixels(b, width, height);
    for (let i = 0; i < p.length; i += 4) {
      if (Math.max(Math.abs(p[i] - q[i]), Math.abs(p[i + 1] - q[i + 1]), Math.abs(p[i + 2] - q[i + 2])) > PIXEL) apart.push(i / 4);
    }
  }
  const pixelsDiffer = apart.length > FEW;
  if (pixelsDiffer) for (const i of apart) mark(i % width, Math.floor(i / width), 1);

  // averages come from the pictures' own pixels: scaling them first is not exact enough
  const { side, one, several } = sameSize ? SAME_SIZE : RESIZED;
  const cols = Math.max(1, Math.round(width / side)), rows = Math.max(1, Math.round(height / side));
  const averages = img => {
    const w = Math.max(cols, Math.round(r.w * img.naturalWidth)), h = Math.max(rows, Math.round(r.h * img.naturalHeight));
    const data = pixels(img, w, h), sums = new Float64Array(cols * rows * 4);
    for (let y = 0, i = 0; y < h; y++) {
      const row = Math.floor(y * rows / h) * cols;
      for (let x = 0; x < w; x++, i += 4) {
        const k = (row + Math.floor(x * cols / w)) * 4;
        sums[k] += data[i]; sums[k + 1] += data[i + 1]; sums[k + 2] += data[i + 2]; sums[k + 3]++;
      }
    }
    return k => [0, 1, 2].map(c => sums[k * 4 + c] / sums[k * 4 + 3]);
  };
  const was = averages(a), is = averages(b);
  const blocks = Array.from({ length: cols * rows }, (_, k) => {
    const m = was(k), n = is(k);
    return { x: (k % cols) * width / cols, y: Math.floor(k / cols) * height / rows, d: Math.max(...m.map((value, c) => Math.abs(value - n[c]))) };
  });
  const over = blocks.filter(k => k.d > several);
  const hit = over.length >= 4 ? over : blocks.filter(k => k.d > one);
  for (const k of hit) mark(k.x, k.y, side);

  if (!pixelsDiffer && !hit.length) return { result: 'same' };
  return {
    result: 'changed',
    box: { x: r.x + left / width * r.w, y: r.y + top / height * r.h, w: (right - left) / width * r.w, h: (bottom - top) / height * r.h },
  };
}
