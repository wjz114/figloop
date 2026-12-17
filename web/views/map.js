// 画布模式: every version of the figure on one large canvas, to see the road
// travelled at a glance.
//
// How it is laid out — the two rules a reader needs:
//   * each row is a direction (the version's `group`), rows in the order the
//     directions were started;
//   * an arrow means "revised from" (the version's `parent`); a dashed line
//     means "borrowed from" (`mix`).
// Inside a row, time runs left to right; versions registered together stack,
// and a long run of revisions wraps onto the next line like text.

import { h, btn, fill, icon, day } from '../core/ui.js';
import { thumbImg } from '../core/thumbs.js';
import { lastReply } from '../core/notes.js';

const NODE_W = 212, NODE_H = 230, // same size as .map-node in style.css
  GAP_X = 52, GAP_Y = 20;
const LABEL_W = 156, LANE_PAD = 18, HEAD_H = 136, EDGE = 24;
const WRAP = 6;                 // a long line of revisions continues on the next line of its row
const TOGETHER = 3 * 60 * 1000; // versions registered within 3 minutes share a column
const COLOURS = ['#2b5fb3', '#1f7a6d', '#b3501f', '#7547b0', '#8f6a10', '#4a7a33', '#a0406a', '#56616e'];
const UNNAMED = '未归类';

/** Place every version: which lane, which column and row inside it. */
export function layout(versions) {
  const list = [...versions].sort((a, b) => (a.created || '').localeCompare(b.created || '') || a.id.localeCompare(b.id));
  const byId = new Map(list.map(v => [v.id, v]));
  const lanes = new Map(); // direction -> { name, nodes, cols, rows, taken, bucket, col }
  const place = new Map(); // version id -> { lane, col, row }

  for (const v of list) {
    const name = v.group || UNNAMED;
    if (!lanes.has(name)) lanes.set(name, { name, nodes: [], taken: new Set(), bucket: null, col: -1, cols: 0, lines: [] });
    const lane = lanes.get(name);
    const time = Date.parse(v.created) || 0;
    if (lane.bucket === null || time - lane.bucket > TOGETHER) { lane.col += 1; lane.bucket = time; }
    const parent = place.get(v.parent);
    const inLane = parent && parent.lane === lane;
    const col = inLane ? Math.max(lane.col, parent.col + 1) : lane.col; // a revision sits to the right of its parent
    lane.col = Math.max(lane.col, col);
    let row = inLane ? parent.row : 0;                                  // and on the same line when it can
    while (lane.taken.has(`${col}/${row}`)) row += 1;
    lane.taken.add(`${col}/${row}`);
    const line = Math.floor(col / WRAP);
    lane.cols = Math.max(lane.cols, Math.min(col + 1, WRAP));
    lane.lines[line] = Math.max(lane.lines[line] || 0, row + 1); // how many cards stack on this line
    lane.nodes.push(v);
    place.set(v.id, { lane, col, row });
  }

  const pitch = NODE_H + GAP_Y;
  let y = HEAD_H;
  for (const lane of lanes.values()) {
    lane.y = y;
    lane.tops = [];             // where each wrapped line starts inside the lane
    let top = LANE_PAD;
    for (let i = 0; i < lane.lines.length; i++) {
      lane.tops[i] = top;
      top += (lane.lines[i] || 1) * pitch;
    }
    lane.height = top - GAP_Y + LANE_PAD;
    y += lane.height;
  }
  const cols = Math.max(1, ...[...lanes.values()].map(l => l.cols));
  const box = id => {
    const p = place.get(id);
    return p && {
      x: LABEL_W + EDGE + (p.col % WRAP) * (NODE_W + GAP_X),
      y: p.lane.y + p.lane.tops[Math.floor(p.col / WRAP)] + p.row * pitch,
      lane: p.lane,
    };
  };
  return {
    list, byId, lanes: [...lanes.values()], box,
    width: LABEL_W + EDGE * 2 + cols * NODE_W + (cols - 1) * GAP_X,
    height: y + 24,
  };
}

/** A smooth line from one card to another. */
function link(a, b) {
  if (b.x > a.x + NODE_W - 1) { // to the right: side to side
    const x1 = a.x + NODE_W, y1 = a.y + NODE_H / 2, x2 = b.x, y2 = b.y + NODE_H / 2, bend = (x2 - x1) / 2;
    return `M${x1} ${y1} C${x1 + bend} ${y1} ${x2 - bend} ${y2} ${x2} ${y2}`;
  }
  const down = b.y > a.y;       // otherwise: bottom to top (or top to bottom)
  const x1 = a.x + NODE_W / 2, y1 = a.y + (down ? NODE_H : 0), x2 = b.x + NODE_W / 2, y2 = b.y + (down ? 0 : NODE_H), bend = (y2 - y1) / 2;
  return `M${x1} ${y1} C${x1} ${y1 + bend} ${x2} ${y2 - bend} ${x2} ${y2}`;
}

const svg = (tag, attrs) => {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  return el;
};

export default {
  mount(el, app) {
    let showArchived = false;
    let cam = null;               // { z, x, y }: scale and offset of the canvas; null = fit it
    let size = { width: 1, height: 1 };
    const world = h('div', { class: 'map-world' });
    const stage = h('div', { class: 'map' }, world);
    const pct = h('span', { class: 'pct' }, '100%');
    const zoomBox = h('div', { class: 'zoom-box' },
      btn('', { icon: 'minus', title: '缩小', onclick: () => zoomBy(1 / 1.25) }),
      pct,
      btn('', { icon: 'plus', title: '放大', onclick: () => zoomBy(1.25) }),
      btn('适应', { icon: 'fit', class: 'fit', title: '回到全貌', onclick: () => { cam = null; apply(); } }));
    el.append(h('div', { class: 'stage-wrap' }, stage, zoomBox, h('span', { class: 'map-hint' }, '滚轮移动，按住拖动，Ctrl + 滚轮缩放')));

    // ---- camera
    function fit() {
      const z = Math.min(1, (stage.clientWidth - 24) / size.width);
      return { z, x: Math.max(12, (stage.clientWidth - size.width * z) / 2), y: 12 };
    }
    function apply() {
      const c = cam || fit();
      world.style.transform = `translate(${c.x}px, ${c.y}px) scale(${c.z})`;
      pct.textContent = Math.round(c.z * 100) + '%';
    }
    function zoomBy(factor, at) {
      const c = cam || fit();
      const rect = stage.getBoundingClientRect();
      const px = at ? at.clientX - rect.left : rect.width / 2, py = at ? at.clientY - rect.top : rect.height / 2;
      const z = Math.max(0.08, Math.min(2, c.z * factor));
      cam = { z, x: px - (px - c.x) * (z / c.z), y: py - (py - c.y) * (z / c.z) };
      apply();
    }
    // wheel scrolls; Ctrl+wheel (and a trackpad pinch) zooms
    stage.addEventListener('wheel', e => {
      e.preventDefault();
      if (e.ctrlKey || e.metaKey) return zoomBy(Math.exp(-e.deltaY * 0.01), e);
      const c = cam || fit();
      cam = { z: c.z, x: c.x - (e.shiftKey ? e.deltaY : e.deltaX), y: c.y - (e.shiftKey ? 0 : e.deltaY) };
      apply();
    }, { passive: false });
    // drag to move; a drag must not count as a click on a card
    let drag = null, dragged = false;
    stage.addEventListener('pointerdown', e => {
      if (e.button !== 0) return;
      const c = cam || fit();
      drag = { x: e.clientX, y: e.clientY, cx: c.x, cy: c.y, z: c.z };
      dragged = false;
    });
    stage.addEventListener('pointermove', e => {
      if (!drag) return;
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      if (!dragged && Math.hypot(dx, dy) < 5) return;
      if (!dragged) { dragged = true; stage.setPointerCapture(e.pointerId); stage.classList.add('grabbing'); }
      cam = { z: drag.z, x: drag.cx + dx, y: drag.cy + dy };
      apply();
    });
    const drop = () => { drag = null; stage.classList.remove('grabbing'); };
    stage.addEventListener('pointerup', drop);
    stage.addEventListener('pointercancel', drop);
    stage.addEventListener('click', e => { if (dragged) { e.stopPropagation(); e.preventDefault(); dragged = false; } }, true);
    const observer = new ResizeObserver(() => { if (!cam) apply(); });
    observer.observe(stage);

    // ---- drawing
    function card(v, at, order, colour, info) {
      const busy = info.busy.get(v.id), solved = info.solved.get(v.id);
      return h('button', {
        class: `map-node${v.id === info.newest ? ' newest' : ''}${v.archived ? ' archived' : ''}${v.starred ? ' starred' : ''}`,
        style: `left:${at.x}px; top:${at.y}px; --i:${order}; --c:${colour}`,
        title: [v.summary, v.parent && `改自 ${v.parent}`, v.mix?.length && `借用了 ${v.mix.join('、')}`, '点一下打开'].filter(Boolean).join('\n'),
        onclick: () => app.open({ v: v.id }),
      },
        h('span', { class: 'map-thumb' }, thumbImg(app, v)),
        h('span', { class: 'map-title' }, h('span', { class: 'chip id' }, v.id), h('b', {}, v.name),
          v.starred && h('span', { class: 'star' }, icon('star', 13))),
        h('span', { class: 'map-summary' }, v.summary || ''),
        h('span', { class: 'map-foot' }, day(v.created),
          v.id === info.newest && h('span', { class: 'chip latest' }, '最新'),
          v.archived && h('span', { class: 'chip' }, '已归档'),
          solved ? h('span', { class: 'chip s-done', title: '这一版回应并解决的批注' }, `解决 ${solved} 条`) : null,
          busy ? h('span', { class: 'chip s-answered', title: '这一版上还没结束的批注' }, `批注 ${busy}`) : null));
    }

    function draw() {
      const all = app.versions();
      const hidden = all.filter(v => v.archived).length;
      const shown = showArchived ? all : all.filter(v => !v.archived);
      const map = layout(shown);
      size = map;

      const notes = app.notes();
      const info = { newest: all.find(v => !v.archived)?.id, busy: new Map(), solved: new Map() };
      for (const n of notes) {
        if (['draft', 'open', 'answered'].includes(n.status)) info.busy.set(n.version, (info.busy.get(n.version) || 0) + 1);
        const reply = lastReply(n);
        if (n.status === 'done' && reply?.version) info.solved.set(reply.version, (info.solved.get(reply.version) || 0) + 1);
      }

      const order = new Map(map.list.map((v, i) => [v.id, i]));
      const colour = new Map(map.lanes.map((lane, i) => [lane, COLOURS[i % COLOURS.length]]));
      const lines = svg('svg', { class: 'map-lines', width: map.width, height: map.height, viewBox: `0 0 ${map.width} ${map.height}` });
      for (const v of map.list) {
        const to = map.box(v.id);
        const from = map.box(v.parent);
        if (from) lines.append(svg('path', { d: link(from, to), class: 'rev', pathLength: 1, style: `--i:${order.get(v.id)}; --c:${colour.get(to.lane)}` }));
        for (const id of v.mix || []) {
          const other = map.box(id);
          if (other) lines.append(svg('path', { d: link(other, to), class: 'mix', style: `--i:${order.get(v.id)}` }));
        }
      }

      const first = map.list[0], last = map.list[map.list.length - 1];
      const span = lane => {
        const a = day(lane.nodes[0].created), b = day(lane.nodes[lane.nodes.length - 1].created);
        return a === b ? a : a.slice(0, 5) === b.slice(0, 5) ? `${a} – ${b.slice(6)}` : `${a} – ${b}`;
      };
      world.style.width = map.width + 'px';
      world.style.height = map.height + 'px';
      fill(world,
        h('div', { class: 'map-head' },
          h('h1', {}, app.figure.label),
          h('p', {}, `${map.list.length} 个版本，${map.lanes.length} 个方向` + (first ? `，${day(first.created)} 到 ${day(last.created)}` : '')),
          h('p', { class: 'sub' }, '每一行是一个方向，从上到下按开始的先后排。箭头表示“改自”，虚线表示“借用了”。')),
        map.lanes.map(lane => h('div', { class: 'map-lane', style: `top:${lane.y}px; height:${lane.height}px; --c:${colour.get(lane)}` },
          h('div', { class: 'map-lane-name' }, h('b', {}, lane.name), h('span', {}, `${lane.nodes.length} 个版本`), h('span', {}, span(lane))))),
        lines,
        map.list.map(v => card(v, map.box(v.id), order.get(v.id), colour.get(map.box(v.id).lane), info)));

      fill(app.bar,
        btn('回放', { icon: 'right', class: 'line', title: '按时间先后，把这张图的版本重新走一遍', onclick: replay }),
        hidden ? btn(showArchived ? `隐藏已归档（${hidden}）` : `显示已归档（${hidden}）`, { class: showArchived ? 'on' : '', onclick: () => { showArchived = !showArchived; draw(); } }) : null);
      apply();
    }

    function replay() {
      world.classList.remove('replay');
      void world.offsetWidth; // restart the animation
      world.classList.add('replay');
    }

    draw();
    return {
      update: draw,
      route: draw,
      unmount() { observer.disconnect(); },
    };
  },
};
