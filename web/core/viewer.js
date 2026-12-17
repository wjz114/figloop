// The figure viewer: shows one version, zooms and pans, draws note marks on
// top, and (for HTML/SVG figures) finds the text under a mark. Such a figure
// sits in a sandboxed frame; inside.js tells us which texts it has and where.
//
// Positions are always fractions of the figure, origin at the top-left corner,
// so a mark stays in place whatever the zoom or the format.

import { h } from './ui.js';
import { framePage } from './inside.js';

const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));

/** pad: free space kept around the figure, in px; head, foot: more of it above and below, for the controls that float there;
    caption: from captionBelow(), shown under the figure while the whole figure is in view;
    level: for two figures side by side: same size and height whatever their captions, which get this much room (px). */
export function createViewer(host, { app, version, pad = 16, head = 0, foot = 0, caption = null, level = 0 }) {
  const framed = version.kind !== 'image';
  const size = version.size ? [...version.size] : framed ? [1600, 900] : null;
  let ratio = size ? size[0] / size[1] : 16 / 9;

  const content = framed // at its natural size from the start: the figure measures its texts as soon as it has loaded
    ? h('iframe', { class: 'content', sandbox: 'allow-scripts', tabindex: '-1', scrolling: 'no', 'aria-hidden': 'true', style: { width: size[0] + 'px', height: size[1] + 'px' } })
    : h('img', { class: 'content', src: app.fileUrl(version), alt: version.id, draggable: false });
  const marks = h('div', { class: 'marks' });
  const fresh = h('div', { hidden: true }); // the spot a note is being written about
  const paper = h('div', { class: 'paper' }, content, marks, fresh);
  const band = h('div', { class: 'band', hidden: true });
  const stage = h('div', { class: 'stage mode-pan' }, paper, band, caption?.el);
  host.replaceChildren(stage);
  let below = 0, measured = ''; // height the caption takes, and for which size of the stage that was found
  if (caption) caption.changed = () => { measured = ''; layout(); };

  const v = {
    el: stage, version, mode: 'pan',
    cam: { z: 1, x: 0.5, y: 0.5 }, // zoom, and which point of the figure sits at the stage centre
    onCam: null,   // (cam) user moved the view — used to link two viewers
    onZoom: null,  // (z) for the percentage readout
    onPick: null,  // (anchor) user placed a point or a box
    onText: null,  // ({x, y}) user clicked in text mode
    onStuck: null, // () user dragged while the whole figure is in view, so nothing could move
    onMove: null,  // () the figure now sits elsewhere on the stage: zoom, pan, resize
  };

  let texts = [];  // what inside.js reported, positions as fractions of the figure
  let edits = [];  // text edits to show on the figure
  let trial = null; // the one being typed right now
  let heard = () => {};

  function onMessage(e) {
    if (e.source !== content.contentWindow || e.data?.figboard !== 'texts') return;
    const [W, H] = size;
    texts = e.data.texts.map(t => ({ ...t, x: t.x / W, y: t.y / H, w: t.w / W, h: t.h / H }));
    heard();
  }
  const showEdits = () => content.contentWindow?.postMessage({
    figboard: 'edits', edits: trial ? [...edits.filter(e => e.selector !== trial.selector), trial] : edits,
  }, '*');

  v.ready = new Promise(resolve => {
    content.addEventListener('error', () => resolve(), { once: true });
    if (!framed) {
      content.addEventListener('load', () => {
        if (!size && content.naturalWidth) { ratio = content.naturalWidth / content.naturalHeight; layout(); }
        resolve();
      }, { once: true });
      return;
    }
    heard = () => { heard = () => {}; if (edits.length) showEdits(); resolve(); };
    window.addEventListener('message', onMessage);
    // srcdoc, because some embedded browsers refuse to load an address into a sandboxed frame
    fetch(app.fileUrl(version)).then(r => (r.ok ? r.text() : Promise.reject())).then(text => {
      content.addEventListener('load', () => setTimeout(resolve, 3000), { once: true }); // a figure that blocks our script still shows
      content.srcdoc = framePage(text, version.kind);
    }).catch(() => resolve());
  });

  // ---------------------------------------------------------------- layout

  function layout() {
    const w = stage.clientWidth, hgt = stage.clientHeight, free = hgt - head - foot;
    if (!w || !hgt) return;
    const room = free - pad * 2;
    if (caption && measured !== `${w} ${free} ${ratio}`) {
      measured = `${w} ${free} ${ratio}`;
      below = caption.fit(w - pad * 2, room, ratio, level);
    }
    const base = Math.max(40, Math.min(w - pad * 2, (room - (level || below)) * ratio));
    const ww = base * v.cam.z, hh = ww / ratio;
    const left = ww > w ? clamp(w / 2 - v.cam.x * ww, w - ww, 0) : (w - ww) / 2;
    const top = hh > free ? clamp(hgt / 2 - v.cam.y * hh, hgt - foot - hh, head) : head + (level ? Math.min(pad, (free - hh) / 2) : Math.max(0, free - hh - below) / 2);
    if (ww > w) v.cam.x = (w / 2 - left) / ww;   // keep the camera equal to what is shown,
    if (hh > free) v.cam.y = (hgt / 2 - top) / hh; // so dragging never has a dead zone
    Object.assign(paper.style, { width: ww + 'px', height: hh + 'px', left: left + 'px', top: top + 'px' });
    if (below) {
      const fits = top + hh + below <= hgt - foot + 1; // zoomed in, the figure needs the room
      caption.el.classList.toggle('away', !fits);
      if (fits) Object.assign(caption.el.style, { left: (w - caption.el.offsetWidth) / 2 + 'px', top: top + hh + 12 + 'px' });
    }
    if (framed) content.style.transform = `scale(${ww / size[0]})`;
    v.onZoom?.(v.cam.z);
    v.onMove?.();
  }

  v.setCam = (cam, silent = false) => {
    v.cam = { z: clamp(cam.z, 1, 12), x: clamp(cam.x, 0, 1), y: clamp(cam.y, 0, 1) };
    layout();
    if (!silent) v.onCam?.(v.cam);
  };
  v.fit = () => v.setCam({ z: 1, x: 0.5, y: 0.5 });

  /** Zoom by a factor, keeping the point under (clientX, clientY) still. */
  v.zoomBy = (factor, clientX, clientY) => {
    const r = stage.getBoundingClientRect(), p = paper.getBoundingClientRect();
    const z0 = v.cam.z, z = clamp(z0 * factor, 1, 12);
    if (z === 1) return v.fit();
    const cx = clientX ?? r.left + r.width / 2, cy = clientY ?? r.top + r.height / 2;
    const fx = (cx - p.left) / p.width, fy = (cy - p.top) / p.height;
    v.setCam({
      z,
      x: fx - (cx - r.left - r.width / 2) / (p.width * z / z0),
      y: fy - (cy - r.top - r.height / 2) / (p.height * z / z0),
    });
  };

  /** Zoom so that a note's region is comfortably in view. */
  v.focus = anchor => {
    const z = clamp(0.42 / Math.max(anchor.w, anchor.h, 0.07), 1, 6);
    v.setCam({ z, x: anchor.x + anchor.w / 2, y: anchor.y + anchor.h / 2 });
  };

  v.setMode = mode => {
    v.mode = mode;
    stage.className = `stage mode-${mode}`;
  };

  // ---------------------------------------------------------------- pointer

  const frac = e => {
    const p = paper.getBoundingClientRect();
    return { x: (e.clientX - p.left) / p.width, y: (e.clientY - p.top) / p.height };
  };
  const inside = f => f.x >= 0 && f.x <= 1 && f.y >= 0 && f.y <= 1;
  let drag = null;

  stage.addEventListener('wheel', e => {
    if (e.ctrlKey || e.metaKey) return;
    e.preventDefault();
    v.zoomBy(Math.exp(-e.deltaY * 0.0016), e.clientX, e.clientY);
  }, { passive: false });

  stage.addEventListener('dblclick', e => {
    if (v.mode === 'pan' && !e.target.closest('.mark')) v.zoomBy(v.cam.z === 1 ? 2.5 : 0, e.clientX, e.clientY);
  });

  stage.addEventListener('pointerdown', e => {
    if (e.target.closest('.mark') || (e.button !== 0 && e.button !== 1)) return;
    const f = frac(e);
    if (v.mode === 'pan' || e.button === 1) { // the middle button pans in every mode
      e.preventDefault();
      drag = { kind: 'pan', id: e.pointerId, sx: e.clientX, sy: e.clientY, cam: { ...v.cam }, pw: paper.offsetWidth, ph: paper.offsetHeight };
      stage.setPointerCapture(e.pointerId);
      stage.classList.add('grabbing');
    } else if (v.mode === 'box' && inside(f)) {
      drag = { kind: 'box', id: e.pointerId, a: f, b: f };
      stage.setPointerCapture(e.pointerId);
    }
  });

  // Point and text tools act on click, not on press: a dialog opened during
  // the press would lose focus to the browser's own mouse-down handling.
  stage.addEventListener('click', e => {
    if (e.target.closest('.mark') || (v.mode !== 'pin' && v.mode !== 'text')) return;
    const f = frac(e);
    if (!inside(f)) return;
    if (v.mode === 'pin') v.onPick?.({ x: f.x, y: f.y, w: 0, h: 0 });
    else v.onText?.(f);
  });

  stage.addEventListener('pointermove', e => {
    if (!drag || e.pointerId !== drag.id) return;
    if (drag.kind === 'pan') {
      v.setCam({ z: drag.cam.z, x: drag.cam.x - (e.clientX - drag.sx) / drag.pw, y: drag.cam.y - (e.clientY - drag.sy) / drag.ph });
    } else {
      const f = frac(e);
      drag.b = { x: clamp(f.x, 0, 1), y: clamp(f.y, 0, 1) };
      const p = paper.getBoundingClientRect(), s = stage.getBoundingClientRect(), r = rectOf(drag);
      Object.assign(band.style, {
        left: p.left - s.left + r.x * p.width + 'px', top: p.top - s.top + r.y * p.height + 'px',
        width: r.w * p.width + 'px', height: r.h * p.height + 'px',
      });
      band.hidden = false;
    }
  });

  const rectOf = d => ({ x: Math.min(d.a.x, d.b.x), y: Math.min(d.a.y, d.b.y), w: Math.abs(d.a.x - d.b.x), h: Math.abs(d.a.y - d.b.y) });

  function endDrag(e) {
    if (!drag || e.pointerId !== drag.id) return;
    const done = drag;
    drag = null;
    stage.classList.remove('grabbing');
    band.hidden = true;
    if (done.kind === 'pan' && done.cam.z <= 1 && Math.hypot(e.clientX - done.sx, e.clientY - done.sy) > 14) v.onStuck?.();
    if (done.kind !== 'box' || e.type === 'pointercancel') return;
    const r = rectOf(done);
    // a drag too small to be a box counts as a point
    v.onPick?.(r.w < 0.006 && r.h < 0.006 ? { x: done.a.x, y: done.a.y, w: 0, h: 0 } : r);
  }
  stage.addEventListener('pointerup', endDrag);
  stage.addEventListener('pointercancel', endDrag);

  // ---------------------------------------------------------------- marks

  const spot = a => { // a point has the size its style sheet gives it
    const isBox = a.w > 0 || a.h > 0;
    return { left: a.x * 100 + '%', top: a.y * 100 + '%', width: isBox ? a.w * 100 + '%' : '', height: isBox ? a.h * 100 + '%' : '' };
  };
  const shape = a => (a.w > 0 || a.h > 0 ? 'box' : 'pin');

  /** Where an anchor is on the stage, in px. */
  v.rect = a => ({
    x: paper.offsetLeft + a.x * paper.offsetWidth, y: paper.offsetTop + a.y * paper.offsetHeight,
    w: a.w * paper.offsetWidth, h: a.h * paper.offsetHeight,
  });

  /** Show the spot a note is being written about, or with null take it away. */
  v.point = (a, type, label = '') => {
    fresh.hidden = !a;
    if (!a) return;
    fresh.className = `fresh mark ${shape(a)} t-${type}`;
    Object.assign(fresh.style, spot(a));
    fresh.replaceChildren(h('span', { class: 'tag' }, label));
  };

  /** Draw notes on the figure. `active` is the id of the highlighted note. */
  v.drawMarks = (notes, { onClick, active } = {}) => {
    marks.replaceChildren(...notes.map(n => {
      return h('button', {
        class: `mark ${shape(n.anchor)} t-${n.type} s-${n.status}${n.id === active ? ' active' : ''}`,
        title: n.comment || (n.edit ? `改成：${n.edit.new}` : ''), style: spot(n.anchor),
        onclick: e => { e.stopPropagation(); onClick?.(n); },
      }, h('span', { class: 'tag' }, n.id.slice(1)));
    }));
  };

  // ---------------------------------------------------------------- texts in HTML/SVG figures

  /** Natural width of the figure, in the units textSizes() uses. */
  Object.defineProperty(v, 'width', { get: () => (size ? size[0] : content.naturalWidth) });

  /** Every text with its height on the figure: { text, px, x, y, w, h }, px in the figure's natural size. */
  v.textSizes = () => texts.filter(t => t.px > 0).map(({ own, px, x, y, w, h }) => ({ text: own, px, x, y, w, h }));

  const around = t => { // the texts whose element contains this one
    const out = [];
    for (let i = t.up; i >= 0; i = texts[i].up) out.push(texts[i]);
    return out;
  };

  /** What is under a mark: the texts it touches and the named part they belong to. */
  v.probe = anchor => {
    const slack = anchor.w || anchor.h ? 0 : 0.012; // a point also catches text right next to it
    const a = { x: anchor.x - slack, y: anchor.y - slack, w: anchor.w + slack * 2, h: anchor.h + slack * 2 };
    const hits = texts.filter(t => t.x < a.x + a.w && t.x + t.w > a.x && t.y < a.y + a.h && t.y + t.h > a.y);
    // drop containers whose text is just their children's text repeated
    const repeated = new Set(hits.flatMap(around));
    const leaves = hits.filter(t => !repeated.has(t));
    return {
      texts: [...new Set(leaves.map(t => t.text))].slice(0, 30),
      part: leaves[0]?.part || '', selector: leaves[0]?.selector || '',
    };
  };

  /** The smallest text element under a point, for a text edit. */
  v.textAt = f => {
    const hits = texts.filter(t => f.x >= t.x && f.x <= t.x + t.w && f.y >= t.y && f.y <= t.y + t.h);
    if (!hits.length) return null;
    const { text, selector, part, x, y, w, h } = hits.reduce((best, cur) => (cur.w * cur.h < best.w * best.h ? cur : best));
    return { text, selector, part, anchor: { x, y, w, h } };
  };

  /** Show pending text edits in place. Only a preview: the file is not changed. */
  v.applyEdits = notes => {
    if (!framed) return;
    edits = notes
      .filter(n => n.type === 'text' && n.edit && ['draft', 'open'].includes(n.status) && n.target?.selector)
      .map(n => ({ selector: n.target.selector, from: n.edit.old, to: n.edit.new }));
    showEdits();
  };

  /** The same for an edit the user is typing. null: take it back. */
  v.tryEdit = edit => {
    if (!framed || (!edit && !trial)) return;
    trial = edit;
    showEdits();
  };

  const observer = new ResizeObserver(layout);
  observer.observe(stage);
  v.destroy = () => { observer.disconnect(); window.removeEventListener('message', onMessage); };
  layout();
  return v;
}
