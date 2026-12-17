// "Keep" notes are promises: the marked region must look the same in every
// later version. For the version on screen, this checks each promise made on
// one of its ancestors and shows the result on the note's card.

import { h, btn, fill, toast } from './ui.js';
import { compareRegion } from './compare.js';
import { makeCrop } from './crop.js';

/** Keep notes a version has to respect: those on the versions it was revised from (same rule as store.keeps_for). */
export function keepsFor(app, version) {
  const line = new Set();
  for (let id = version?.parent; id && !line.has(id); id = app.version(id)?.parent) line.add(id);
  return app.notes().filter(n => n.status === 'standing' && line.has(n.version));
}

const results = new Map(); // both versions are immutable, so a result never changes

export function checkKeep(app, version, note) {
  const before = app.previewUrl(app.version(note.version)), after = app.previewUrl(version);
  if (!before || !after) return Promise.resolve({ result: 'unknown' });
  const key = [before, after, ...Object.values(note.anchor)].join('|');
  if (!results.has(key)) results.set(key, compareRegion(before, after, note.anchor));
  return results.get(key);
}

/** From now on the region as it looks in `version` is the one to keep. */
async function accept(app, version, note) {
  await app.post('note.rebase', { id: note.id, version: version.id });
  const png = await makeCrop(app.previewUrl(version), note.anchor);
  if (png) await app.post('note.crop', { id: note.id, png }).catch(() => {});
  await app.reload();
  toast(`#${note.id.slice(1)} 以后按 ${version.id} 的样子保留。`);
}

/** The check, as a block for the note's card. It fills itself in when the comparison is done. */
export function keepResult(app, version, note) {
  const el = h('div', { class: 'keep-check' }, h('span', { class: 'sub' }, `正在和 ${version.id} 比对……`));
  checkKeep(app, version, note).then(async ({ result, box }) => {
    if (result === 'same') return fill(el, h('span', { class: 'chip s-done' }, `${version.id} 里没有变`));
    if (result === 'unknown') return fill(el, h('span', { class: 'sub' }, '有一版没有预览图，没法自动比对。'));
    const side = h('div', { class: 'row' },
      btn('并排看', { icon: 'split', class: 'small line', onclick: () => app.open({ v: version.id, vs: note.version, at: Object.values(note.anchor).join(',') }) }),
      btn('以这一版为准', { icon: 'check', class: 'small line', title: `认可这个变化，以后按 ${version.id} 的样子保留`, onclick: () => accept(app, version, note) }));
    if (result === 'size') {
      return fill(el, h('span', { class: 'chip s-answered' }, '要你看一下'),
        h('p', { class: 'hint' }, `${version.id} 的画布比例变了，位置对不上，没法自动比对。`), side);
    }
    const shot = (label, src) => h('div', { class: 'shot' }, h('span', {}, label), src ? h('img', { src, alt: '' }) : null);
    const [a, b] = await Promise.all([app.version(note.version), version].map(v => makeCrop(app.previewUrl(v), box)));
    fill(el, h('span', { class: 'chip t-fix' }, `${version.id} 里有变化`),
      h('div', { class: 'shots' }, shot(`原来 · ${note.version}`, a), shot(`现在 · ${version.id}`, b)),
      h('p', { class: 'hint' }, '红框是变化的地方。不该变的话，用“框选”写一条批注让 AI 改回来。'), side);
  });
  return el;
}
