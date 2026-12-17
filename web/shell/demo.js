// The moving picture on the welcome page: one small figure is drawn, marked and
// corrected, over and over. The scenes are classes (s1, s2, s3) on the drawing;
// all movement is CSS, at the end of style.css.

import { h } from '../core/ui.js';

const LENGTH = [4800, 4600, 4600]; // ms per scene

const HEAT = [ // how full each cell is, row by row
  [.15, .3, .55, .3, .1], [.3, .65, .95, .6, .25], [.2, .5, .8, .9, .4], [.1, .25, .45, .55, .2],
];
const LAYERS = [[286, [108, 136, 164]], [324, [94, 122, 150, 178]], [362, [122, 150]]];

function drawing() {
  const text = (x, y, words, more = '') => `<text x="${x}" y="${y}" text-anchor="middle" font-size="13" fill="#1d1d1f" ${more}>${words}</text>`;
  let n = 0;
  const piece = (body, cls = '') => `<g class="piece ${cls}" style="--i:${n++}">${body}</g>`; // appears in turn
  const arrow = (d, cls = '') => `<path class="${cls}" d="${d}" pathLength="1" fill="none" stroke="#3a3a3f" stroke-width="2" marker-end="url(#tip)"/>`;

  const heat = HEAT.flatMap((row, y) => row.map((v, x) =>
    `<rect x="${52 + x * 24}" y="${92 + y * 24}" width="22" height="22" rx="3" fill="color-mix(in srgb, #0064e1 ${Math.round(v * 100)}%, #e8f1fe)"/>`)).join('');
  const links = LAYERS.slice(1).flatMap(([x, ys], i) => LAYERS[i][1].flatMap(a => ys.map(b => `M${LAYERS[i][0]} ${a}L${x} ${b}`))).join('');
  const nodes = LAYERS.flatMap(([x, ys], i) => ys.map(y => `<circle cx="${x}" cy="${y}" r="7.5" fill="${['#5e8581', '#8fb0ac', '#1c3444'][i]}" stroke="#fff" stroke-width="2"/>`)).join('');
  const chart = `<path d="M480 88v100h114" fill="none" stroke="#8a8a90" stroke-width="1.6"/>
    <path d="M482 170c24-4 40-22 58-38s34-24 52-27v22c-18 3-36 9-52 20s-36 24-58 29z" fill="#0064e1" opacity=".13"/>
    <path d="M482 174c26-4 42-24 58-40s34-22 52-26" fill="none" stroke="#0064e1" stroke-width="2.8" stroke-linecap="round"/>
    <path d="M482 176c30-2 50-12 66-18s30-8 44-9" fill="none" stroke="#b0b0b6" stroke-width="2.4" stroke-linecap="round" stroke-dasharray="1 6"/>`;
  const pointer = (cls, name, color) => `<g class="pointer ${cls}"><path d="M0 0l5.500 18 4.200-7.400 8.300-1.900z" fill="${color}" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/>
    <rect x="15" y="15" width="${name.length > 1 ? 32 : 28}" height="22" rx="11" fill="${color}"/><text x="${name.length > 1 ? 31 : 29}" y="30.500" text-anchor="middle" font-size="13" font-weight="600" fill="#fff">${name}</text></g>`;

  const el = h('div', {});
  el.innerHTML = `<svg viewBox="0 0 644 300" aria-hidden="true">
    <defs><marker id="tip" viewBox="0 0 8 8" refX="6" refY="4" markerWidth="6" markerHeight="6" orient="auto"><path d="M0 .6 7.500 4 0 7.400z" fill="#3a3a3f"/></marker></defs>
    ${piece(heat + text(111, 214, 'Data'))}
    ${piece(arrow('M180 139h78', 'line'))}
    ${piece(`<path class="line" d="${links}" pathLength="1" stroke="#c3cfce" stroke-width="1.3"/>${nodes}${text(324, 214, 'Model')}`)}
    ${piece(`<g class="wrong">${arrow('M382 139h24V72h30v67h30', 'line')}</g>`)}
    ${piece(chart + text(538, 214, 'Result'))}
    ${piece(arrow('M538 224v34H111v-34', 'line') + `<rect x="288" y="248" width="72" height="20" fill="#fff"/>${text(324, 262.500, 'feedback', 'font-style="italic"')}`)}
    <g class="right">${arrow('M382 139h84', 'line')}</g>
    <rect class="frame" x="396" y="60" width="50" height="92" rx="5" fill="#e8590c14" stroke="#e8590c" stroke-width="2.2"/>
    <g class="bubble"><path d="M410 30h132a9 9 0 0 1 9 9v22a9 9 0 0 1-9 9h-86l-9 8v-8" fill="none"/><rect x="452" y="38" width="128" height="36" rx="11" fill="#e8590c"/><path d="M462 70l-13 11 22-7z" fill="#e8590c"/>
      ${text(516, 61, '这条线改直', 'class="said" font-weight="600" style="fill:#fff;font-size:15px"')}</g>
    <g class="stamp"><circle class="ring" cx="424" cy="139" r="22" fill="none" stroke="#1f9d55" stroke-width="3"/><circle cx="424" cy="139" r="17" fill="#1f9d55" stroke="#fff" stroke-width="3"/>
      <path d="M416 139.500l6 6 10.500-12" fill="none" stroke="#fff" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/></g>
    ${pointer('ai', 'AI', '#0064e1')}${pointer('you', '你', '#e8590c')}
  </svg>`;
  return el.firstElementChild;
}

/** onScene(i, ms): scene i (0, 1, 2) starts and lasts ms. */
export function demo(onScene) {
  const svg = drawing(), tag = h('b', {}, 'N01');
  const el = h('div', { class: 'window' },
    h('div', { class: 'window-bar' }, h('i', {}), h('i', {}), h('i', {}), h('span', {}, 'Figure 2 · 方法总览'), tag), svg);
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let timer = 0, tagTimer = 0;
  function show(i) {
    clearTimeout(timer);
    clearTimeout(tagTimer);
    svg.setAttribute('class', '');
    svg.getBoundingClientRect(); // so that the same scene can start over
    svg.setAttribute('class', `s${i + 1}`);
    tag.textContent = i === 2 && still ? 'N02' : 'N01';
    if (i === 2) tagTimer = setTimeout(() => { tag.textContent = 'N02'; }, 1500);
    onScene(i, still ? 0 : LENGTH[i]);
    if (!still) timer = setTimeout(show, LENGTH[i], (i + 1) % 3);
  }
  return { el, show, stop() { clearTimeout(timer); clearTimeout(tagTimer); } };
}
