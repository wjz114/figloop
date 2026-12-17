// FigLoop front-end shell. One workspace:
//
//   sidebar (projects › figures › versions)  |  main view  |  notes panel
//
// The shell keeps the current project's data in memory, routes, and reloads
// when files change. What the main area shows is a *view*, a module listed in
// views.json:
//
//   export default {
//     mount(el, app) {                  // draw into el; put controls in app.bar
//       return {
//         update() {},                  // optional: data on disk changed
//         route() {},                   // optional: only the address changed
//         unmount() {},                 // optional
//       };
//     },
//   };
//
// Without `update` or `route` the view is simply mounted again. Built in:
// "gallery" (a figure is selected) and "version" (a version is open). Any other
// view in views.json gets a button in the top bar and is opened with
// app.open({ view: id }). `"panel": false` hides the notes panel while it is shown;
// `"project": true` is for a view about the whole project, not one figure.

import { api } from './core/api.js';
import { h, icon, fill, toast, whenIdle } from './core/ui.js';
import { newestFirst } from './core/fold.js';
import { figureDialog } from './core/figures.js';
import { startDialog, stepStrip } from './core/start.js';
import { renaming } from './core/rename.js';
import { drawTree } from './shell/tree.js';
import { drawPanel, nextStep } from './shell/panel.js';
import { assistant } from './shell/assistant.js';
import { guide } from './shell/guide.js';

const PREFS_KEY = 'figboard:prefs';
const enc = encodeURIComponent;
const $ = id => document.getElementById(id);

export const app = {
  views: [],        // [{ id, title, icon, module, menu, impl }]
  tree: [],         // every project with its figures (see store.tree)
  data: null,       // full state of the current project (see Project.state)
  projectId: null,
  figureId: null,
  viewId: 'gallery',
  params: {},       // the rest of the address: { v, vs, note, at, view }
  mounted: null,
  bar: null,        // where the current view puts its controls
  panelToggle: h('span', { class: 'panel-toggle' }), // the notes list and the next step; a view may put them in its bar or on itself, else they sit at the right
  prefs: JSON.parse(localStorage.getItem(PREFS_KEY) || '{}'), // view preferences only; real data lives in files

  savePrefs() { localStorage.setItem(PREFS_KEY, JSON.stringify(this.prefs)); },

  // ---- data access
  get project() { return this.tree.find(p => p.id === this.projectId) || null; },
  get figure() { return this.data?.figures.find(f => f.id === this.figureId) || null; },
  /** Versions of the current figure, newest first. */
  versions() { return newestFirst(this.figure?.versions || []); },
  version(id) { return this.figure?.versions.find(v => v.id === id) || null; },
  notes() { return (this.figure?.notes || []).filter(n => n.status !== 'withdrawn'); },

  // ---- file URLs
  fileUrl(version, name) {
    return `/files/${enc(this.projectId)}/figures/${enc(this.figureId)}/versions/${enc(version.id)}/${name || version.entry}`;
  },
  /** An image of the version that can be drawn on a canvas, or null. */
  previewUrl(version) {
    if (!version) return null;
    if (version.preview) return this.fileUrl(version, version.preview);
    return version.kind === 'svg' ? this.fileUrl(version) : null;
  },
  noteFileUrl(name) { return `/files/${enc(this.projectId)}/figures/${enc(this.figureId)}/notes/${name}`; },

  // ---- server calls, scoped to the current project and figure
  async post(action, body) {
    try {
      return await api.post(action, { project: this.projectId, figure: this.figureId, ...body });
    } catch (err) {
      toast(err.message, 5000);
      throw err;
    }
  },
  async call(action, body) {
    const result = await this.post(action, body);
    await this.reload();
    return result;
  },
  get(what) { return api[what](this.projectId, this.figureId); },

  // ---- routing:  #project=..&figure=..&v=..&vs=..
  hash(params = {}) {
    const elsewhere = params.project && params.project !== this.projectId;
    const all = { project: this.projectId, figure: elsewhere ? null : this.figureId, ...params };
    return '#' + Object.entries(all).filter(([, v]) => v != null && v !== '').map(([k, v]) => `${k}=${enc(v)}`).join('&');
  },
  /** Go somewhere: app.open() is the figure's gallery, app.open({ v }) a version, app.open({ v, vs }) a comparison. */
  open(params = {}) {
    const next = this.hash(params);
    if (location.hash === next) route(); else location.hash = next;
  },
  /** Change the address without telling the view, e.g. to remember the selected note. */
  setParams(patch) {
    for (const [key, value] of Object.entries(patch)) {
      if (value == null) delete this.params[key]; else this.params[key] = value;
    }
    history.replaceState(null, '', this.hash(this.params));
    drawShell();
  },

  async reload() {
    if (!this.projectId) { // the first project has just been made: go there
      this.tree = await api.tree();
      return route();
    }
    [this.tree, this.data] = await Promise.all([api.tree(), api.state(this.projectId)]);
    if (this.data && !this.figure) this.figureId = firstFigure(this.data.figures);
    drawShell();
    if (this.mounted?.update) this.mounted.update(); else mount();
  },

  /** Leave an added view for wherever the user was before it. */
  back() {
    const here = this.hash(); // the current figure's own address
    const to = cameFrom && (cameFrom === here || cameFrom.startsWith(here + '&')) ? cameFrom : here;
    if (location.hash === to) route(); else location.hash = to;
  },
  redraw: () => drawShell(),
  /** The notes panel and the sidebar's list. In a narrow window they lie over the figure and are closed again
      by themselves; only in a wide one is what the user chose remembered. */
  setPanel(on) { if (window.innerWidth >= PANEL_FITS) { this.prefs.panel = on; this.savePrefs(); } else over.panel = on; drawShell(); },
  setList(on) { if (window.innerWidth >= LIST_FITS) { this.prefs.sidebar = on; this.savePrefs(); } else over.list = on; drawShell(); },
  /** Close what lies over the figure in a narrow window. */
  clear() { over.panel = over.list = false; drawShell(); },
  /** Which tab of the right panel is shown: 'notes' or 'ai'. */
  assistant, // the AI tab, see shell/assistant.js
  setTab(id) { this.prefs.tab = id; this.setPanel(true); assistant.refresh(); },
  drawPanel() { if (!$('panel').hidden) redrawPanel(); },
  newFigure() { figureDialog(this, this.projectId); },
  figureSettings() { figureDialog(this, this.projectId, this.figure); },
};

const redrawPanel = whenIdle($('panel'), () => drawPanel($('panel'), app));
let cameFrom = null; // address shown before an added view was opened
/** A view about the whole project ("project": true), shown without a figure. */
const ofProject = (id = app.viewId) => !!app.views.find(v => v.id === id)?.project;
const LIST_FITS = 1100, PANEL_FITS = 1340; // px: in a narrower window these lie over the figure, and are closed until asked for
const over = { panel: false, list: false };
const firstFigure = figures => (figures.find(f => !f.archived) || figures[0])?.id || null;

// ---------------------------------------------------------------- shell

function drawShell() {
  const fig = app.figure;
  const listFits = window.innerWidth >= LIST_FITS, panelFits = window.innerWidth >= PANEL_FITS;
  const list = listFits ? app.prefs.sidebar !== false : over.list;
  const withNotes = !!fig && app.views.find(v => v.id === app.viewId)?.panel !== false; // a view can do without the notes
  const panel = withNotes && (panelFits ? app.prefs.panel !== false : over.panel);
  $('sidebar').className = [!list && 'slim', list && !listFits && 'over'].filter(Boolean).join(' ');
  $('panel').classList.toggle('over', !panelFits);
  const label = list ? '收起列表，只留图号' : '展开列表';
  fill($('toggle-list'), icon('sidebar', 18), list ? '收起' : '展开');
  Object.assign($('toggle-list'), { title: label, ariaLabel: label, ariaExpanded: String(list), onclick: () => app.setList(!list) });
  drawTree($('tree'), app);
  document.title = fig && !ofProject() ? `${fig.label} · FigLoop` : 'FigLoop';

  // a version leads back to all of them; an added view says its name (its "返回" is at the right); the rest have their own title
  const added = !['gallery', 'version'].includes(app.viewId) && !ofProject();
  fill($('crumb'), !fig ? null
    : app.viewId === 'version' ? app.params.vs ? null : h('button', { type: 'button', class: 'btn line back', title: `${fig.label}：看全部版本`, onclick: () => app.open() }, icon('left'), '全部版本')
    : added ? h('b', { class: 'crumb' }, app.views.find(v => v.id === app.viewId).title) : null);

  const waiting = app.notes().filter(n => n.status === 'answered').length;
  const drafts = app.notes().filter(n => n.status === 'draft').length;
  const extra = fig?.versions.length && !ofProject() ? app.views.filter(v => v.impl && v.menu !== false) : [];
  fill($('shell-tools'),
    // an added view's button opens it; while it is open the same button leads back
    extra.map(v => app.viewId === v.id
      ? h('button', { type: 'button', class: 'btn primary', title: `离开${v.title}，回到刚才的地方`, onclick: () => app.back() }, icon('left'), '返回')
      : h('button', { type: 'button', class: 'btn line', title: v.hint, onclick: () => app.open({ view: v.id, v: app.params.v }) }, v.icon && icon(v.icon), v.title)),
    app.bar.contains(app.panelToggle) || $('view').contains(app.panelToggle) ? null : app.panelToggle);
  const next = withNotes && nextStep(app);
  fill(app.panelToggle, withNotes ? h('button', {
    type: 'button', class: `btn list ${panel ? 'on' : ''}`, title: panel ? '收起右栏' : '打开右栏：批注列表和 AI 对话',
    onclick: () => app.setPanel(!panel),
  }, icon('note'), '批注列表',
    waiting ? h('span', { class: 'badge', title: '待你验收' }, String(waiting))
      : drafts ? h('span', { class: 'badge quiet', title: '还没提交的草稿' }, String(drafts)) : null) : null,
    // with the panel open, replies are listed there already, and any other step is the large button at its foot
    next && !(panel && next.review) && h('button', { type: 'button', class: `btn next ${panel ? 'soft' : 'primary'}`, title: next.hint, onclick: next.act }, icon(next.icon), next.label));

  $('panel').hidden = !panel;
  app.drawPanel();
}

function empty(title, ...lines) {
  return h('div', { class: 'empty' }, h('h2', {}, title), lines);
}

function mount() {
  const el = $('view');
  app.mounted?.unmount?.();
  app.mounted = null;
  el.replaceChildren();
  el.className = '';
  app.bar.replaceChildren();
  $('shell-tools').append(app.panelToggle);
  if (!app.tree.length) {
    return el.append(empty('还没有项目',
      h('p', {}, '一个项目通常对应一篇论文。在论文的文件夹里，对你的 AI 工具说：'),
      h('code', {}, '把这篇论文的图放进 FigLoop。'),
      h('p', {}, 'AI 会列出论文里的图，问你数据放在哪，再按编号连同图注一起放进来。还没有图就说“用 FigLoop 给这篇论文画一张方法图”。')));
  }
  if (!ofProject() && !app.figure) {
    return el.append(empty('这个项目还没有图',
      h('p', {}, '论文里已经有图，就对你的 AI 工具说“把这篇论文的图放进 FigLoop”。想自己来，先建一张图，例如 Figure 1。'),
      h('button', { type: 'button', class: 'btn primary', onclick: () => app.newFigure() }, icon('plus'), '新建图')));
  }
  if (!ofProject() && !app.figure.versions.length) {
    return el.append(h('div', { class: 'start' },
      h('h2', {}, `${app.figure.label}，从哪里开始？`),
      h('section', {},
        h('h3', {}, '还没有图：先看看别人怎么画'),
        stepStrip(),
        h('button', { type: 'button', class: 'btn primary', onclick: () => startDialog(app, app.project, app.figure) }, '从参考图开始')),
      h('section', {},
        h('h3', {}, '已经有图了'),
        h('p', {}, '在画图的那个 AI 会话里说：'),
        h('code', { class: 'cmd' }, `把这张图放进 FigLoop 的 ${app.figure.label}。`))));
  }
  const view = app.views.find(v => v.id === app.viewId && v.impl) || app.views.find(v => v.id === 'gallery');
  el.className = `view-${view.id}`;
  app.mounted = view.impl.mount(el, app) || {};
  if (!app.panelToggle.isConnected) $('shell-tools').append(app.panelToggle); // the view did not place it
}

async function route() {
  const { project, figure, ...rest } = Object.fromEntries(new URLSearchParams(location.hash.slice(1)));
  const known = id => app.tree.find(p => p.id === id)?.id;
  const before = `${app.projectId}/${app.figureId}/${app.viewId}`;
  const builtIn = id => ['gallery', 'version'].includes(id) || ofProject(id);
  const wasAt = app.hash(app.params), wasBuiltIn = builtIn(app.viewId) && !!app.projectId;

  const wanted = known(project) || app.projectId || known(app.prefs.project) || (app.tree.find(p => !p.archived) || app.tree[0])?.id || null;
  if (wanted && (wanted !== app.projectId || !app.data)) {
    app.projectId = wanted;
    app.figureId = null;
    try {
      app.data = await api.state(wanted);
    } catch (err) {
      app.data = { figures: [] };
      toast(err.message, 6000);
    }
  }
  if (app.data) {
    const figs = app.data.figures;
    app.figureId = (figs.find(f => f.id === figure) || figs.find(f => f.id === app.figureId)
      || figs.find(f => f.id === app.prefs.figures?.[app.projectId]))?.id || firstFigure(figs);
  }
  // the list over the figure has been used: give the figure its room back, unless a second click follows to rename
  if (over.list) setTimeout(() => { if (!renaming($('tree'))) { over.list = false; drawShell(); } }, 350);
  app.viewId = app.views.some(v => v.id === rest.view && v.impl) ? rest.view : rest.ref ? 'reference' : rest.v ? 'version' : 'gallery';
  if (wasBuiltIn && !builtIn(app.viewId)) cameFrom = wasAt;
  app.params = rest;
  if (app.projectId) {
    app.prefs.project = app.projectId;
    (app.prefs.figures ||= {})[app.projectId] = app.figureId;
    app.savePrefs();
  }
  drawShell();
  assistant.refresh();
  const same = before === `${app.projectId}/${app.figureId}/${app.viewId}`;
  if (same && app.mounted?.route) app.mounted.route(); else mount();
}

/** Ask the server every few seconds whether files changed (new version, AI reply, new project). */
function watch() {
  let seen = null;
  setInterval(async () => {
    if (document.hidden) return;
    try {
      const asked = app.projectId, { stamp, tree, assistant: talk, working = {} } = await api.stamp(asked);
      $('sync').textContent = '';
      const changed = (app.data && stamp !== app.data.stamp) || (seen !== null && tree !== seen);
      seen = tree;
      if (changed) await app.reload();
      guide.check();
      if (asked === app.projectId && assistant.elsewhere(asked, working)) drawShell();
      await assistant.refresh(talk);
    } catch {
      $('sync').textContent = '连不上画板服务。请重新启动：figboard serve';
    }
  }, 2500);
}

async function start() {
  app.bar = $('tools');
  assistant.init(app);

  app.views = await api.views();
  await Promise.all(app.views.map(async v => {
    try { v.impl = (await import(v.module)).default; } catch (err) { console.error(`视图 ${v.id} 加载失败`, err); }
  }));
  app.tree = await api.tree();
  window.addEventListener('hashchange', route);
  $('main').addEventListener('pointerdown', () => { if (over.list) { over.list = false; drawShell(); } });
  const fits = () => [LIST_FITS, PANEL_FITS].filter(w => window.innerWidth >= w).length;
  let before = fits();
  window.addEventListener('resize', () => {
    if (before !== (before = fits())) drawShell();
  });
  await route();
  watch();
  guide.init(app);
}

start();
