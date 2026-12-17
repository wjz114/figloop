// The box a note is written in. It sits on the figure next to the marked spot
// and follows it when the user zooms, so the figure is never covered by a
// dialog. One box at a time. Nothing written gets lost by going on elsewhere:
// that saves a draft. Only Esc and the × throw it away.

import { h, btn, icon, toast, onEnter } from './ui.js';
import { makeCrop } from './crop.js';

const EDGE = 10, TOP = 66, GAP = 13; // px kept free at the sides, above (the tools float there), next to the mark
const clamp = (n, lo, hi) => Math.max(lo, Math.min(n, hi));

const KINDS = {
  fix: { label: '要修改', icon: 'edit', hint: '想怎么改？\n例如：这条线太绕，改成直角折线' },
  keep: { label: '满意，保留', icon: 'lock', hint: '可以不写，直接保存。\n以后改图，这里都保持不动' },
};

let current = null;             // the box on screen
let saving = Promise.resolve(); // the last draft on its way to disk, with its screenshot

/** Put the box on screen away, saving what was written. False if that failed: the box stays. */
export const leaveBox = () => (current ? current.leave() : Promise.resolve(true));

/** Resolves when every draft is on disk, the one in the open box included. */
export async function draftsSaved() {
  await leaveBox();
  await saving;
}

/** What saving needs to know, taken when the box opens: the user may be elsewhere by the time it is saved. */
function saver(app, version, draft) {
  const here = { project: app.projectId, figure: app.figureId }, preview = app.previewUrl(version);
  const first = !draft && !app.notes().some(n => n.status === 'draft');
  return async note => {
    const stored = draft ? app.post('note.update', { ...here, id: draft.id, patch: note })
      : app.post('note.create', { ...here, note: { version: version.id, ...note } });
    saving = stored.then(async ({ id }) => {
      const png = !draft && await makeCrop(preview, note.anchor);
      if (png) await app.post('note.crop', { ...here, id, png });
    }).catch(() => {});
    await stored;
    await app.reload().catch(() => {});
    if (first) toast('已存为草稿，接着圈下一处。都写完后点图上方的“提交”，AI 才会看到。', 5200);
  };
}

/**
 * head, body, foot: what is in the box. field: where the cursor goes.
 * changed(): is there anything to save; missing(): why it cannot be saved yet, or ''; save(): promise.
 */
function openBox({ viewer, anchor, type, number, title, head, body, remove, field, changed, missing, save }) {
  const host = viewer.el.parentElement;
  const done = btn('保存', { class: 'primary', onclick: () => commit() });
  const el = h('div', { class: 'note-box', role: 'dialog', 'aria-label': title },
    h('i', { class: 'tail' }),
    h('div', { class: 'sheet' },
      h('div', { class: 'top' }, head, h('span', { class: 'grow' }),
        remove && h('button', { class: 'icon-btn', title: '删除这条批注', 'aria-label': '删除这条批注', onclick: async () => { close(); await remove(); } }, icon('trash', 17)),
        h('button', { class: 'icon-btn', title: '不保存，关掉（Esc）', 'aria-label': '不保存，关掉', onclick: () => close() }, icon('close', 17))),
      body,
      h('div', { class: 'end' }, h('span', { class: 'keys' }, h('kbd', {}, 'Enter'), ' 保存　', h('kbd', {}, 'Shift+Enter'), ' 换行'), done)));

  // ---- next to the mark, on the first side with room
  let side = '';
  function place(again = true) {
    const W = host.clientWidth, H = host.clientHeight, w = el.offsetWidth, hgt = el.offsetHeight;
    const r = viewer.rect(anchor), half = anchor.w || anchor.h ? 2 : 14; // a point is drawn as a disc
    const mx = r.x + r.w / 2, my = r.y + r.h / 2;
    const spots = {
      right: [r.x + r.w + half + GAP, my - 46], left: [r.x - half - GAP - w, my - 46],
      below: [mx - w / 2, r.y + r.h + half + GAP], above: [mx - w / 2, r.y - half - GAP - hgt],
    };
    const fits = name => (name === 'right' || name === 'left'
      ? spots[name][0] >= EDGE && spots[name][0] + w <= W - EDGE && my > TOP && my < H - EDGE
      : spots[name][1] >= TOP && spots[name][1] + hgt <= H - EDGE && mx > EDGE && mx < W - EDGE);
    if (again) side = Object.keys(spots).find(fits) || 'over'; // growing while the user types does not move it to another side
    const [sx, sy] = spots[side] || [r.x + r.w - w - EDGE, r.y + r.h - hgt - EDGE];
    const x = clamp(sx, EDGE, W - EDGE - w), y = clamp(sy, TOP, H - EDGE - hgt);
    el.dataset.side = side;
    Object.assign(el.style, { left: x + 'px', top: y + 'px' });
    el.style.setProperty('--tail', (side === 'right' || side === 'left' ? clamp(my - y, 22, hgt - 22) : clamp(mx - x, 22, w - 22)) + 'px');
  }

  // ---- saving and closing
  let busy = null;
  function close() {
    if (current !== me) return;
    current = null;
    el.remove();
    grown.disconnect();
    document.removeEventListener('pointerdown', pressed, true);
    document.removeEventListener('click', elsewhere, true);
    viewer.onMove = null;
    viewer.point(null);
    viewer.tryEdit(null);
  }
  function commit() {
    const why = missing();
    if (why) { field.focus(); toast(why, 4200); return Promise.resolve(false); }
    el.classList.add('busy');
    return busy ||= save().then(() => { close(); return true; }, () => { // app.post has said why
      busy = null;
      el.classList.remove('busy');
      return false;
    });
  }
  const me = {
    leave: () => {
      if (busy || (changed() && !missing())) return commit();
      close();
      return Promise.resolve(true);
    },
    type: name => { el.dataset.type = name; viewer.point(anchor, name, number); },
    check: () => done.classList.toggle('off', !!missing()),
  };

  // ---- a click elsewhere puts the box away, but looking around the figure does not
  let from = [0, 0];
  const pressed = e => { from = [e.clientX, e.clientY]; };
  function elsewhere(e) {
    if (el.contains(e.target) || e.target.closest('.zoom-box, dialog')) return;
    if (viewer.el.contains(e.target) && viewer.mode !== 'pan') return; // the tool in hand opens the next box itself
    if (e.detail && Math.hypot(e.clientX - from[0], e.clientY - from[1]) > 4) return; // a drag
    me.leave();
  }
  document.addEventListener('pointerdown', pressed, true);
  document.addEventListener('click', elsewhere, true);
  el.addEventListener('keydown', e => {
    e.stopPropagation(); // the letters are text here, not tools
    if (e.key === 'Escape' && !e.isComposing) close();
  });
  for (const input of el.querySelectorAll('textarea, input')) {
    onEnter(input, commit, { plain: true });
    input.addEventListener('input', me.check);
  }

  current = me;
  toast(''); // it would lie on the box
  host.append(el);
  const grown = new ResizeObserver(() => place(false));
  me.type(type);
  me.check();
  place();
  viewer.onMove = () => place();
  grown.observe(el);
  field.focus({ preventScroll: true });
  if (field.value) field.setSelectionRange(field.value.length, field.value.length);
  return me;
}

/** The texts under the mark, on one line. */
function marked(target, anchor) {
  if (!target?.texts?.length) return null;
  const all = target.texts.map(t => `「${t}」`).join(' ');
  return h('div', { class: 'about', title: all }, anchor.w || anchor.h ? '圈中 ' : '点中 ', all);
}

const remover = (app, draft) => draft && (() => app.call('note.delete', { id: draft.id }));
const numberOf = draft => (draft ? draft.id.slice(1) : '');

/** Write a note about a point or a box, or change one that is still a draft. */
export async function writeNote(app, viewer, version, anchor, draft = null) {
  const target = draft?.target || viewer.probe(anchor);
  if (!await leaveBox()) return;
  const save = saver(app, version, draft);
  let type = draft?.type || 'fix';
  const words = h('textarea', { rows: 2, value: draft?.comment || '', placeholder: KINDS[type].hint, 'aria-label': '意见' });
  const kinds = h('div', { class: 'seg', role: 'group', 'aria-label': '这一处怎么样' }, Object.entries(KINDS).map(([id, kind]) => h('button', {
    type: 'button', class: id === type ? 'on' : '', 'aria-pressed': String(id === type), onclick: e => {
      type = id;
      for (const b of kinds.children) { b.classList.toggle('on', b === e.currentTarget); b.setAttribute('aria-pressed', String(b === e.currentTarget)); }
      words.placeholder = kind.hint;
      box.type(type);
      box.check();
      words.focus();
    },
  }, icon(kind.icon, 15), kind.label)));
  const text = () => words.value.trim();
  const box = openBox({
    viewer, anchor, type, number: numberOf(draft), title: draft ? '修改批注' : '新批注', head: kinds, field: words,
    body: [marked(target, anchor), words], remove: remover(app, draft),
    changed: () => (draft ? type !== draft.type || text() !== draft.comment : !!text() || type === 'keep'),
    missing: () => (type === 'fix' && !text() ? '写一句要怎么改。没有要改的，就点“满意，保留”。' : ''),
    save: () => save(draft ? { type, comment: text() } : { type, anchor, target, comment: text() }),
  });
}

/** Change a text of an HTML or SVG figure where it stands; the figure shows the new words as they are typed. */
export async function writeText(app, viewer, version, point, draft = null) {
  const hit = draft ? { text: draft.edit.old, anchor: draft.anchor, ...draft.target } : viewer.textAt(point);
  if (!hit) {
    return toast(version.kind === 'image'
      ? '图片里的文字不能直接改。请用“框选”，写上要改成什么。'
      : '这里没有找到文字。点在文字正上方再试一次。', 4200);
  }
  if (!await leaveBox()) return;
  // this text may have been changed a moment ago: go on with that draft
  const same = !draft && app.notes().find(n => n.type === 'text' && n.status === 'draft' && n.version === version.id && n.target?.selector === hit.selector);
  if (same) return writeText(app, viewer, version, null, same);

  const save = saver(app, version, draft);
  const words = h('textarea', { rows: 1, class: 'new-text', value: draft?.edit.new ?? hit.text, 'aria-label': '改成' });
  const extra = h('input', { type: 'text', value: draft?.comment || '', placeholder: '补充说明，可以不写', 'aria-label': '补充说明' });
  const text = () => words.value.replace(/\s+/g, ' ').trim();
  const show = e => { if (!e?.isComposing) viewer.tryEdit(text() ? { selector: hit.selector, from: hit.text, to: text() } : null); };
  for (const event of ['input', 'compositionend']) words.addEventListener(event, show);
  openBox({
    viewer, anchor: hit.anchor, type: 'text', number: numberOf(draft), title: '改字', field: words,
    head: h('b', { class: 'kind' }, icon('text', 16), '改字'),
    body: [h('div', { class: 'about', title: hit.text }, '原文 ', `「${hit.text}」`), words, extra], remove: remover(app, draft),
    changed: () => text() !== (draft?.edit.new ?? hit.text) || extra.value.trim() !== (draft?.comment || ''),
    missing: () => (!text() ? '想删掉这处文字，请用“点选”写一句“删掉”。' : text() === hit.text ? '文字还没有变化。' : ''),
    save: () => save({
      ...(draft ? {} : { type: 'text', anchor: hit.anchor, target: { texts: [hit.text], selector: hit.selector, part: hit.part } }),
      comment: extra.value, edit: { old: hit.text, new: text() },
    }),
  });
  if (draft) show(); else words.select();
}

/** Open the box on a draft, to change or delete it. */
export const editDraft = (app, viewer, version, note) => (note.type === 'text'
  ? writeText(app, viewer, version, null, note) : writeNote(app, viewer, version, note.anchor, note));
