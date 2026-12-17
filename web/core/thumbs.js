// Small pictures of versions. A preview is thousands of pixels wide, and a
// screen full of them is slow, so the first time a version is listed the
// board shrinks its preview, shows that, and hands it to the server to keep
// next to the version (thumb.jpg, a cache that is safe to delete).

import { h } from './ui.js';
import { api } from './api.js';

const WIDTH = 520;
const made = new Map();          // version -> Promise<url>, for this session
let queue = Promise.resolve();   // one at a time: decoding many large images at once uses a lot of memory

async function shrink(src) {
  const img = new Image();
  img.src = src;
  await img.decode();
  if (!img.naturalWidth) return null; // e.g. an SVG without a size
  const scale = Math.min(1, WIDTH / img.naturalWidth);
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(img.naturalWidth * scale);
  canvas.height = Math.round(img.naturalHeight * scale);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', 0.86);
}

/** URL of a small picture of the version, or null when it has no preview. */
export function thumbUrl(app, version) {
  if (version.thumb) return Promise.resolve(app.fileUrl(version, version.thumb));
  const src = app.previewUrl(version);
  if (!src) return Promise.resolve(null);
  const where = { project: app.projectId, figure: app.figureId, id: version.id };
  const key = Object.values(where).join('/');
  if (!made.has(key)) {
    const job = queue.then(() => shrink(src)).then(url => {
      if (url) api.post('version.thumb', { ...where, jpg: url }).catch(() => {});
      return url || src;
    }, () => src);
    queue = job;
    made.set(key, job);
  }
  return made.get(key);
}

/** An <img> that fills itself with the version's small picture. */
export function thumbImg(app, version) {
  const img = h('img', { alt: version.name, draggable: false });
  thumbUrl(app, version).then(url => { if (url) img.src = url; else img.replaceWith(h('span', { class: 'noprev' }, '没有预览图')); });
  return img;
}
