// Change a name where it is shown: the text turns into an input, Enter or a
// click elsewhere saves, Esc gives up. Only names change; a version's
// snapshot and its id (N03) stay as they are.

import { h, toast, onEnter } from './ui.js';

/** True while a name inside `el` is being edited: a redraw must not wipe the input. */
export const renaming = el => !!el.querySelector('input.rename');

function edit(app, el, value, label, save) {
  const input = h('input', { type: 'text', class: 'rename', value, 'aria-label': label });
  let over = false;
  const finish = async keep => {
    if (over) return;
    over = true;
    const next = input.value.trim();
    input.replaceWith(el);
    // reload either way: redraws were skipped while the input was open
    if (keep && next !== value) await save(next).catch(() => {});
    await app.reload();
  };
  input.addEventListener('keydown', e => {
    e.stopPropagation();
    if (e.key === 'Escape' && !e.isComposing) finish(false);
  });
  onEnter(input, () => finish(true));
  input.addEventListener('blur', () => finish(true));
  el.replaceWith(input);
  input.focus();
  input.select();
}

/** where: { project, figure } when it is not the current one. */
export function renameVersion(app, el, version, where = {}) {
  edit(app, el, version.name, `${version.id} 的名字`, async name => {
    if (!name) return toast('名字不能为空，保留原来的。');
    await app.post('version.update', { ...where, id: version.id, patch: { name } });
  });
}

export function renameFigure(app, el, fig, where = {}) {
  edit(app, el, fig.title || '', `${fig.label} 的标题`, async title => {
    if (!title && !fig.number) return toast('没有编号的图要有标题，保留原来的。');
    await app.post('figure.update', { figure: fig.id, ...where, patch: { title } });
  });
}
