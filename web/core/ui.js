// Small DOM helpers shared by the whole front-end. No framework, no build step.

const SVG_NS = 'http://www.w3.org/2000/svg';
const PROPS = new Set(['value', 'checked', 'disabled', 'hidden', 'selected', 'draggable']);

/** h('button', { class: 'btn', onclick: fn }, 'text', child) -> element */
export function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs || {})) {
    if (value == null || value === false) continue;
    if (key === 'class') el.className = value;
    else if (key === 'style' && typeof value === 'object') Object.assign(el.style, value);
    else if (key.startsWith('on')) el.addEventListener(key.slice(2), value);
    else if (PROPS.has(key)) el[key] = value;
    else el.setAttribute(key, value === true ? '' : value);
  }
  el.append(...kids.flat(Infinity).filter(k => k != null && k !== false));
  return el;
}

/** Replace an element's children; like h(), it accepts nested arrays and skips null and false. */
export function fill(el, ...kids) {
  el.replaceChildren(...kids.flat(Infinity).filter(k => k != null && k !== false));
  return el;
}

const ICONS = {
  layers: 'M2 8 12 3 22 8 12 13Z M2 12l10 5 10-5M2 16l10 5 10-5',
  grid: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  focus: 'M3 3h18v18H3ZM7 7h10v10H7Z',
  split: 'M2 4h20v16H2zM12 4v16',
  note: 'M3 4h18v13H9l-5 4v-4H3zM7 9h10M7 12h7',
  star: 'M12 2l3 6.4 7 1-5 5 1.3 7L12 18l-6.3 3.4 1.3-7-5-5 7-1Z',
  left: 'M15 5l-7 7 7 7',
  right: 'M9 5l7 7-7 7',
  plus: 'M5 12h14M12 5v14',
  minus: 'M5 12h14',
  fit: 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5',
  hand: 'M8 11.500V5.500a1.700 1.700 0 0 1 3.400 0V11M11.400 10.500V4a1.700 1.700 0 0 1 3.400 0v7M14.800 11V6a1.700 1.700 0 0 1 3.400 0v8.500c0 4-2.400 7-6.200 7-3 0-4.500-1.300-6-4l-2.600-4.700a1.600 1.600 0 0 1 2.700-1.700L8 13.500',
  pin: 'M12 21s-6-5.3-6-10a6 6 0 1 1 12 0c0 4.7-6 10-6 10zM12 13a2 2 0 1 0 0-4 2 2 0 0 0 0 4z',
  box: 'M4 4h4M10 4h4M16 4h4v4M20 10v4M20 16v4h-4M14 20h-4M8 20H4v-4M4 14v-4M4 8V4',
  text: 'M5 7V4h14v3M12 4v16M9 20h6',
  check: 'M4 12l5 5L20 6',
  undo: 'M9 14l-5-5 5-5M4 9h10a6 6 0 0 1 0 12h-3',
  copy: 'M8 8h12v12H8zM4 16V4h12',
  out: 'M13 3h8v8m0-8L10 14M9 5H4v15h15v-6',
  swap: 'M3 8h17l-4-4M21 16H4l4 4',
  link: 'M9 15l6-6M10 6l2-2a5 5 0 0 1 7 7l-2 2M14 18l-2 2a5 5 0 0 1-7-7l2-2',
  send: 'M3 11l18-8-8 18-2-8z',
  in: 'M12 3v12m-5-5l5 5 5-5M4 17v4h16v-4',
  trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13',
  close: 'M5 5l14 14M19 5 5 19',
  stack: 'M3 4h18v7H3zM3 13h18v7H3z',
  archive: 'M3 4h18v5H3zM5 9v11h14V9M10 13h4',
  branch: 'M6 9v6M6 3a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM6 15a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM18 6a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM18 12c0 4-12 1-12 3',
  edit: 'M4 20h4L19 9l-4-4L4 16zM13 7l4 4',
  lock: 'M5 11h14v10H5zM8 11V8a4 4 0 0 1 8 0v3',
  more: 'M5 11a1 1 0 1 0 0 2 1 1 0 0 0 0-2zM12 11a1 1 0 1 0 0 2 1 1 0 0 0 0-2zM19 11a1 1 0 1 0 0 2 1 1 0 0 0 0-2z',
  sidebar: 'M3 4h18v16H3zM9 4v16',
  help: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM9.4 9.6a2.6 2.6 0 1 1 3.700 2.400c-.8.4-1.100.9-1.100 1.700M12 16.700v.1',
  page: 'M6 3h9l4 4v14H6zM15 3v4h4M9 12h7M9 16h7',
  stop: 'M6 6h12v12H6z',
  folder: 'M3 6a2 2 0 0 1 2-2h4l2.500 3H19a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z',
  updown: 'M8 9l4-4 4 4M8 15l4 4 4-4',
  book: 'M12 6.500C10 5 7 4.500 3 4.500v14c4 0 7 .5 9 2 2-1.500 5-2 9-2v-14c-4 0-7 .5-9 2zM12 6.500v14',
  bulb: 'M9 18h6M10 21h4M12 3a6 6 0 0 0-3.700 10.700c.8.700 1.200 1.400 1.200 2.300h5c0-.9.4-1.600 1.200-2.300A6 6 0 0 0 12 3z',
  palette: 'M12 3a9 9 0 1 0 0 18c1.300 0 2-.9 2-1.900 0-1.300-1-1.600-1-2.700 0-.9.7-1.400 1.600-1.400H17a4 4 0 0 0 4-4c0-4.400-4-8-9-8zM7.500 12.500h.01M9.500 8h.01M14.500 8h.01',
  rules: 'M3.500 6l1.500 1.500L8 4.500M3.500 12.500L5 14l3-3M3.500 19L5 20.500l3-3M12 6h9M12 12.500h9M12 19h9',
  search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM20 20l-4-4',
};

export function icon(name, size = 16) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  for (const [k, v] of Object.entries({
    class: 'icon', width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor',
    'stroke-width': 1.7, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true',
  })) svg.setAttribute(k, v);
  const path = document.createElementNS(SVG_NS, 'path');
  path.setAttribute('d', ICONS[name] || '');
  svg.append(path);
  return svg;
}

/** btn('保存', { icon: 'check', class: 'primary', onclick }) */
export function btn(label, opts = {}) {
  const { icon: name, class: cls = '', ...rest } = opts;
  return h('button', { type: 'button', class: `btn ${cls}`.trim(), ...rest }, name && icon(name), label);
}

/** Run `act` on Enter, on Ctrl+Enter with { ctrl: true }, or on Enter but not Shift+Enter with
    { plain: true }. The Enter that only confirms a word in a Chinese input method is left alone
    (229: how Safari marks it). */
export function onEnter(input, act, { ctrl = false, plain = false } = {}) {
  input.addEventListener('keydown', e => {
    if (e.key !== 'Enter' || e.isComposing || e.keyCode === 229 || (ctrl && !e.ctrlKey && !e.metaKey) || (plain && e.shiftKey)) return;
    e.preventDefault();
    act();
  });
}

/** A redraw replaces every element in `el`, which would swallow a click that is
    half done or break a word being composed. The returned function waits for those. */
export function whenIdle(el, draw) {
  let busy = false, missed = false;
  const free = () => setTimeout(() => {
    busy = false;
    if (missed) { missed = false; draw(); }
  });
  for (const start of ['pointerdown', 'compositionstart']) el.addEventListener(start, () => { busy = true; });
  for (const end of ['pointerup', 'pointercancel', 'compositionend']) window.addEventListener(end, free);
  return () => { if (busy) missed = true; else draw(); };
}

const unfolded = new Set();
/** <details> that stays the way the user left it when its surroundings are drawn again. */
export function details(key, cls, summary, ...kids) {
  return h('details', {
    class: cls, open: unfolded.has(key), ontoggle: e => unfolded[e.currentTarget.open ? 'add' : 'delete'](key),
  }, h('summary', {}, summary), ...kids);
}

let toastTimer;
/** A line at the bottom for a moment, with a way back if `undo` is given. toast('') takes it away. */
export function toast(message, ms = 2800, undo = null) {
  const el = document.getElementById('toast');
  clearTimeout(toastTimer);
  fill(el, message, undo && h('button', { type: 'button', onclick: () => { toast(''); undo(); } }, '撤销'));
  el.hidden = !message;
  toastTimer = setTimeout(() => { el.hidden = true; }, ms);
}

/** One shared modal. Returns { close }. */
export function openDialog({ title, body, actions = [], wide = false }) {
  const dlg = document.getElementById('dialog');
  dlg.className = wide ? 'wide' : '';
  fill(dlg,
    h('div', { class: 'dlg-head' }, h('h2', {}, title),
      h('button', { class: 'icon-btn', 'aria-label': '关闭', onclick: () => dlg.close() }, icon('close', 18))),
    h('div', { class: 'dlg-body' }, body),
    actions.length ? h('div', { class: 'dlg-foot' }, actions) : null,
  );
  if (!dlg.open) dlg.showModal();
  return { close: () => dlg.close() };
}

export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    openDialog({ title: '请手动复制', body: h('textarea', { style: { minHeight: '300px' }, value: text }) });
    return false;
  }
}

export const TYPE_LABEL = { fix: '修改', keep: '保留', text: '改字' };
export const RESULT_LABEL = { done: '已改', disagree: '有异议', question: '需要你确认' };

export const day = stamp => (stamp || '').slice(5, 16).replace('T', ' ');
