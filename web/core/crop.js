// Cut the marked region out of a version's preview image, with some context
// around it and the mark drawn in red. The agent reads this PNG to see
// exactly what the user pointed at.

const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));

function load(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('图片加载失败'));
    img.src = url;
  });
}

/**
 * @param url     preview image of the version
 * @param anchor  {x, y, w, h} as fractions of the figure; w = h = 0 is a point
 * @returns PNG data URL, or null if there is no usable image
 */
export async function makeCrop(url, anchor, { mark = true, maxWidth = 1500 } = {}) {
  if (!url) return null;
  let img;
  try { img = await load(url); } catch { return null; }
  const W = img.naturalWidth, H = img.naturalHeight;
  if (!W || !H) return null;

  const isPoint = !anchor.w && !anchor.h;
  const box = isPoint
    ? { x: anchor.x * W, y: anchor.y * H, w: 0, h: 0 }
    : { x: anchor.x * W, y: anchor.y * H, w: anchor.w * W, h: anchor.h * H };
  // context: at least 9% of the figure width on every side, more for big boxes
  const pad = Math.max(W * 0.09, box.w * 0.3, box.h * 0.3);
  const x0 = clamp(box.x - pad, 0, W), y0 = clamp(box.y - pad, 0, H);
  const x1 = clamp(box.x + box.w + pad, 0, W), y1 = clamp(box.y + box.h + pad, 0, H);
  const cw = x1 - x0, ch = y1 - y0;
  if (cw < 2 || ch < 2) return null;

  const scale = Math.min(1, maxWidth / cw);
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(cw * scale);
  canvas.height = Math.round(ch * scale);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, x0, y0, cw, ch, 0, 0, canvas.width, canvas.height);

  if (mark) {
    ctx.strokeStyle = '#e0261b';
    ctx.lineWidth = Math.max(3, canvas.width / 260);
    if (isPoint) {
      const cx = (box.x - x0) * scale, cy = (box.y - y0) * scale, r = Math.max(14, canvas.width / 45);
      ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(cx - r * 1.7, cy); ctx.lineTo(cx - r * 0.4, cy); ctx.moveTo(cx + r * 0.4, cy); ctx.lineTo(cx + r * 1.7, cy);
      ctx.moveTo(cx, cy - r * 1.7); ctx.lineTo(cx, cy - r * 0.4); ctx.moveTo(cx, cy + r * 0.4); ctx.lineTo(cx, cy + r * 1.7);
      ctx.stroke();
    } else {
      ctx.strokeRect((box.x - x0) * scale, (box.y - y0) * scale, box.w * scale, box.h * scale);
    }
  }
  try { return canvas.toDataURL('image/png'); } catch { return null; }
}
