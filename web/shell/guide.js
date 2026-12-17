// For someone who opens the board for the first time: a welcome page that says
// what the board is for, and a short walk through it with pop-ups.
//
// The server remembers who has seen what ("guide" in config.json), so it shows
// once per person and not once per browser. Both can be opened again with
// “使用介绍” above the tree.

import { h, btn, icon, fill } from '../core/ui.js';
import { api } from '../core/api.js';
import { demo } from './demo.js';

let app = null;
let seen = null; // null: not known yet; '' nothing; 'welcome': the page, the walk still to come; 'tour': both

const $ = id => document.getElementById(id);
const anyVersion = () => app.data?.figures.find(f => f.id === app.figureId && f.versions.length) || app.data?.figures.find(f => !f.archived && f.versions.length);

function remember(what) {
  seen = what;
  api.post('guide.seen', { seen: what }).catch(() => {}); // at worst it shows once more
}

export const guide = {
  async init(theApp) {
    app = theApp;
    $('show-guide').append(icon('help', 17), '使用介绍');
    $('show-guide').onclick = welcome;
    try { seen = (await api.guide()).seen; } catch { return; }
    if (!seen) welcome();
  },
  /** Something changed on disk. Whoever had no figure at the first visit gets the walk when there is one. */
  check() {
    if (seen === 'welcome' && anyVersion() && !document.querySelector('dialog[open]')) tour();
  },
};

// ---------------------------------------------------------------- the welcome page

const ROUND = [
  ['AI 画出一版', '图登记到画板，每一版都会留着。'],
  ['你在图上写意见', '点一下或框出来，写要怎么改。文字可以直接改。'],
  ['AI 改好，你验收', '改前改后放在一起看，满意就通过。'],
];

/** What to say to the AI. Keep these in step with the description in agents/figboard/SKILL.md, which is what makes a tool react to them. */
const SAY = [
  ['论文里已经有图', '把这篇论文的图放进 FigLoop。'],
  ['想画一张新图', '用 FigLoop 给这篇论文画一张方法图。'],
  ['写完批注以后', '处理 FigLoop 批注。'],
];

/** A sentence for the AI; a click copies it. */
function sentence([when, text]) {
  const mark = h('span', { class: 'mark-copy' }, icon('copy', 16));
  return h('button', { type: 'button', class: 'sentence', title: '点一下复制', onclick: async () => {
    try { await navigator.clipboard.writeText(text); } catch { return; }
    fill(mark, icon('check', 16), '已复制');
    setTimeout(() => fill(mark, icon('copy', 16)), 1600);
  } }, h('span', { class: 'when' }, when), h('span', { class: 'what' }, text), mark);
}

function welcome() {
  const ready = anyVersion();
  let walk = false;
  const leave = () => dlg.close();
  const steps = ROUND.map(([title, text], i) => h('li', {}, h('button', { type: 'button', onclick: () => film.show(i) },
    h('span', { class: 'no' }, String(i + 1)), h('span', {}, h('b', {}, title), h('span', { class: 'sub' }, text)), h('i', { class: 'bar' }))));
  const film = demo((now, ms) => steps.forEach((li, i) => {
    li.className = i === now ? 'on' : '';
    li.style.setProperty('--ms', `${ms}ms`);
  }));
  const dlg = h('dialog', { class: 'welcome', 'aria-labelledby': 'welcome-title' }, h('div', { class: 'sky', 'aria-hidden': 'true' }, h('i', {}), h('i', {}), h('i', {})),
    h('div', { class: 'welcome-page' },
      h('div', { class: 'hero' },
        h('div', { class: 'pitch' },
          h('img', { class: 'logo', src: '/web/brand/figloop.svg', alt: 'FigLoop' }),
          h('h1', { id: 'welcome-title' }, 'AI 来画，你来圈，', h('br'), '一轮一轮改到满意'),
          h('p', { class: 'lead' }, '和你的 AI 工具一起画论文插图。'),
          h('ol', { class: 'round' }, steps)),
        film.el),
      h('section', { class: 'say' },
        h('h2', {}, '对你的 AI 工具这样说'),
        h('p', { class: 'sub' }, '在论文的文件夹里打开 Codex 或 Claude Code，说其中一句就行。AI 每次改完会自己登记成新版本，不用你提醒。'),
        h('div', { class: 'sentences' }, SAY.map(sentence))),
      h('div', { class: 'row go' },
        ready ? btn('带我看一圈', { class: 'primary', onclick: () => { walk = true; leave(); } }) : null,
        btn(ready ? '直接开始' : '知道了', { class: ready ? 'line' : 'primary', onclick: leave }),
        h('span', { class: 'sub' }, ready ? '六步，不到一分钟。' : '登记了第一张图以后，会再带你看一圈。'))));
  dlg.addEventListener('close', () => {
    film.stop();
    dlg.remove();
    if (seen !== 'tour') remember(ready ? 'tour' : 'welcome'); // skipping the walk is an answer too
    if (walk) tour();
  });
  document.body.append(dlg);
  dlg.showModal();
  film.show(0);
  dlg.querySelector('.go .btn').focus({ preventScroll: true });
  dlg.scrollTop = 0;
}

// ---------------------------------------------------------------- the walk

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

/** Each step: what it points at, what to say, and how to get there. */
const STEPS = [
  {
    at: () => $('sidebar'), title: '图和它的版本',
    text: ['左边一列是论文里的图，按编号排。右边一列是这张图的版本，AI 每登记一版就多一行，旧版本一直都在。', '黄色数字是等你处理的事，比如 AI 改好了等你验收。'],
    go() { app.setList(true); },
  },
  {
    at: () => document.querySelector('.dock'), title: '在图上写意见',
    text: ['“点选”和“框选”写哪里要改，“改字”直接写出新文字。满意的地方也可以框出来，标成“保留”。', '看细节时，滚轮放大，按住拖动。'],
    go() { app.clear(); },
  },
  {
    at: () => $('panel'), title: '写完一起交给 AI',
    text: ['批注先存成草稿。点“提交”，再到你的 AI 工具里说“处理 FigLoop 批注”。', 'AI 改完后，这里会列出改前改后，由你决定通过还是退回。'],
    go() { app.setTab('notes'); },
  },
  {
    at: () => document.querySelector('#panel .tabs button:last-child'), title: '不想切换窗口',
    text: ['画板可以直接启动你电脑上的 Codex 或 Claude Code，在这里说话、看进度。默认关闭，需要时再开。'],
    go() { app.setTab('ai'); },
  },
  {
    at: () => $('shell-tools'), title: '回头看，和印出来看',
    text: ['“画布模式”把所有版本摆在一起，看这张图是怎么一步步改过来的。', '“印刷预览”按论文里的实际宽度显示，检查字会不会太小。'],
    go() { app.clear(); },
  },
  {
    at: () => document.querySelector('.rail-extra'), title: '越用越合你的习惯',
    text: ['“灵感库”收着 AI 找来的同类好图，画之前先翻一翻。“风格 Skills”教 AI 按你的风格画：它从你的批注里提炼，你点头才生效。', '想再看一遍介绍，点左上角的“使用介绍”。'],
    go() { app.clear(); document.querySelector('.rail-extra')?.scrollIntoView({ block: 'nearest' }); },
  },
];

/** The area a step points at, as one rectangle; null if it is not on screen. */
function area(at) {
  const boxes = [at() || []].flat().map(el => el.getBoundingClientRect()).filter(r => r.width && r.height);
  if (!boxes.length) return null;
  const left = Math.min(...boxes.map(r => r.left)), top = Math.min(...boxes.map(r => r.top));
  return { left, top, width: Math.max(...boxes.map(r => r.right)) - left, height: Math.max(...boxes.map(r => r.bottom)) - top };
}

async function tour() {
  if (document.querySelector('.tour-card')) return;
  remember('tour');
  const before = { panel: app.prefs.panel, tab: app.prefs.tab };
  const fig = anyVersion();
  if (fig && (app.viewId !== 'version' || app.params.vs)) { // the tools are there only when a version is open
    const newest = fig.versions.filter(v => !v.archived).sort((a, b) => (a.created < b.created ? 1 : -1))[0] || fig.versions[0];
    app.open({ figure: fig.id, v: newest.id });
    await wait(250);
  }

  let step = 0;
  const shade = h('div', { class: 'tour-shade' }), hole = h('div', { class: 'tour-hole' });
  const card = h('div', { class: 'tour-card', role: 'dialog', 'aria-labelledby': 'tour-title' });
  document.body.append(shade, hole, card);

  function place() {
    const r = area(STEPS[step].at), W = window.innerWidth, H = window.innerHeight, gap = 14, edge = 12;
    const w = card.offsetWidth, hgt = card.offsetHeight;
    if (!r) {
      Object.assign(hole.style, { left: W / 2 + 'px', top: H / 2 + 'px', width: 0, height: 0 });
      return Object.assign(card.style, { left: (W - w) / 2 + 'px', top: (H - hgt) / 2 + 'px' });
    }
    const pad = 5, l = Math.max(3, r.left - pad), t = Math.max(3, r.top - pad);
    const right = Math.min(W - 3, r.left + r.width + pad), bottom = Math.min(H - 3, r.top + r.height + pad);
    Object.assign(hole.style, { left: l + 'px', top: t + 'px', width: right - l + 'px', height: bottom - t + 'px' });
    const fit = (value, size, max) => Math.max(edge, Math.min(value, max - size - edge));
    const tall = r.height > H * 0.6;
    const spots = [ // beside, above, below; the first one with room
      right + gap + w < W && [right + gap, tall ? 96 : fit(t, hgt, H)],
      l - gap - w > 0 && (tall || t < hgt) && [l - gap - w, tall ? 96 : fit(t, hgt, H)],
      t - gap - hgt > 0 && [fit((l + right - w) / 2, w, W), t - gap - hgt],
      [fit((l + right - w) / 2, w, W), fit(bottom + gap, hgt, H)],
    ];
    const wide = r.width > r.height * 2; // a bar of tools reads better with the card above or below it
    const [x, y] = (wide ? [spots[2], spots[3]] : spots).find(Boolean);
    Object.assign(card.style, { left: x + 'px', top: y + 'px' });
  }

  function show(next) {
    step = next;
    const { title, text, go } = STEPS[step], last = step === STEPS.length - 1;
    go();
    card.replaceChildren(
      h('h2', { id: 'tour-title' }, title), ...text.map(t => h('p', {}, t)),
      h('div', { class: 'row' },
        h('span', { class: 'count' }, `${step + 1} / ${STEPS.length}`),
        last ? null : btn('跳过', { class: 'small', onclick: end }),
        step ? btn('上一步', { class: 'small line', onclick: () => show(step - 1) }) : null,
        btn(last ? '完成' : '下一步', { class: 'small primary', onclick: forward })));
    place();
    card.querySelector('.primary').focus({ preventScroll: true });
  }
  const forward = () => (step === STEPS.length - 1 ? end() : show(step + 1));

  function onKey(e) {
    const act = { Escape: end, ArrowRight: forward, ArrowLeft: () => step && show(step - 1) }[e.key];
    if (act) act();
    else if (!['Enter', ' ', 'Tab'].includes(e.key)) return;
    else if (card.contains(document.activeElement) && e.key !== 'Tab') return; // the focused button handles it
    e.preventDefault();
    e.stopPropagation();
    if (e.key === 'Tab') { // stay inside the card
      const all = [...card.querySelectorAll('button')], i = all.indexOf(document.activeElement);
      all[(i + (e.shiftKey ? -1 : 1) + all.length) % all.length].focus();
    }
  }
  const timer = setInterval(place, 200); // the board goes on redrawing underneath
  window.addEventListener('resize', place);
  document.addEventListener('keydown', onKey, true);

  function end() {
    clearInterval(timer);
    window.removeEventListener('resize', place);
    document.removeEventListener('keydown', onKey, true);
    for (const el of [shade, hole, card]) el.remove();
    app.prefs.tab = before.tab; // leave the panel as it was
    if (before.panel === undefined) delete app.prefs.panel; else app.prefs.panel = before.panel;
    app.savePrefs();
    app.clear();
  }
  show(0);
}
