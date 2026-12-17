// The sidebar, in columns like the Finder's: one column, one level.
//
//   project switcher
//   rail: the paper's figures,   |  list: what is in the one that is selected:
//   references and rules         |  its versions, the references, or the rules
//
// Nothing is indented, so a long list never hides which level it belongs to.
// The list can be folded away; the rail always stays.
//
// Long lists fold themselves: a figure shows its newest versions and the ones
// that matter (starred, or with unfinished notes). What is open is a view
// preference, kept in app.prefs.tree.

import { h, icon, details } from '../core/ui.js';
import { fold } from '../core/fold.js';
import { thumbImg } from '../core/thumbs.js';
import { figureDialog, archiveFigure, archiveProject } from '../core/figures.js';
import { startDialog } from '../core/start.js';
import { renaming, renameVersion } from '../core/rename.js';

const RECENT = 6;
const pictures = new Map(); // version -> its <img>, used again on every redraw so that the list does not flicker

function picture(app, version) {
  const key = [app.projectId, app.figureId, version.id, version.preview, version.thumb].join('/');
  if (!pictures.has(key)) pictures.set(key, h('span', { class: 'mini' }, app.previewUrl(version) && thumbImg(app, version)));
  return pictures.get(key);
}

export function drawTree(el, app) {
  if (renaming(el)) return;
  const state = (app.prefs.tree ||= {});
  const isOpen = (key, fallback) => state[key] ?? fallback;
  const toggle = (key, fallback) => { state[key] = !isOpen(key, fallback); app.savePrefs(); drawTree(el, app); };
  const project = app.project;
  if (!project) return el.replaceChildren(h('p', { class: 'tree-empty' }, '还没有项目。'));

  const waiting = p => p.figures.reduce((n, f) => n + (f.waiting || 0), 0);
  const badge = (n, title) => (n ? h('span', { class: 'badge', title }, String(n)) : null);
  /** A fold line; returns whether what is under it shows. */
  const foldLine = (rows, key, label, count, fallback) => {
    const open = isOpen(key, fallback);
    rows.push(h('button', { class: `fold${open ? ' open' : ''}`, 'aria-expanded': String(open), onclick: () => toggle(key, fallback) },
      icon('right', 14), h('span', {}, label), h('span', { class: 'n' }, String(count))));
    return open;
  };

  /** Put something away, or bring it back, right where it is listed. */
  const putAway = (what, name, act) => h('button', {
    type: 'button', class: 'icon-btn put-away', onclick: act,
    title: what.archived ? '取消归档' : '归档：从这里收起来，不删除文件', 'aria-label': `${what.archived ? '取消归档' : '归档'} ${name}`,
  }, icon(what.archived ? 'undo' : 'archive', 17));

  // ---- projects

  const elsewhere = app.tree.filter(p => p !== project && !p.archived).reduce((n, p) => n + waiting(p), 0);
  const projectRow = p => h('div', { class: 'project-row' }, h('button', {
    class: `pick${p === project ? ' on' : ''}`, title: p.data,
    onclick: () => { menu.hidePopover(); if (p !== project) app.open({ project: p.id }); },
  }, icon(p === project ? 'check' : 'folder', 16), h('span', {}, p.title), badge(waiting(p), '待你验收的批注')),
  putAway(p, p.title, () => archiveProject(app, p)));
  const away = app.tree.filter(p => p.archived);
  const menu = h('div', { class: 'project-menu', id: 'project-menu', popover: 'auto' },
    h('p', { class: 'hint' }, '一个项目通常是一篇论文'),
    app.tree.filter(p => !p.archived).map(projectRow),
    away.length ? details('projects-away', 'projects-away', `已归档 ${away.length}`, away.map(projectRow)) : null,
    h('p', { class: 'hint' }, '加一个：在论文的文件夹里对 AI 说“用 FigLoop 建一个项目”。'));
  const switcher = h('button', { class: 'project-switch', popovertarget: 'project-menu', title: `${project.title}\n数据在 ${project.data}\n点一下换项目` },
    h('span', {}, project.title), project.archived && h('span', { class: 'chip' }, '已归档'), badge(elsewhere, '别的项目里有批注待你验收'), icon('updown', 15));
  const bar = h('div', { class: 'project-bar' }, switcher, putAway(project, project.title, () => archiveProject(app, project)));

  // ---- the rail

  const at = app.viewId === 'rules' || app.viewId === 'reference' ? app.viewId : 'figure';
  const rail = [];
  const tile = (body, { current, title, onclick, cls = '' }) => h('button', {
    class: `tile ${cls}${current ? ' current' : ''}`, 'aria-current': current ? 'true' : null, title, onclick,
  }, body);
  const aiAt = f => {
    const state = app.assistant.at(f.id);
    return state && h('em', { class: `ai-at ${state}` }, state === 'asking' ? icon('help', 13) : h('span', { class: 'spin' }), state === 'asking' ? '等你回答' : '处理中');
  };
  const figureTile = f => h('div', { class: `figure-tile${at === 'figure' && f.id === app.figureId ? ' current' : ''}` }, tile([
    f.number && h('b', {}, `Fig. ${f.number}`),
    (f.title || !f.number) && h('span', {}, f.title || f.label),
    badge(f.waiting, `${f.waiting} 条批注待你验收`),
    aiAt(f),
  ], {
    current: at === 'figure' && f.id === app.figureId, title: `${f.label}\n${f.versions} 个版本`,
    onclick: () => app.open({ project: project.id, figure: f.id }),
  }), putAway(f, f.label, () => archiveFigure(app, f)));
  const gone = project.figures.filter(f => f.archived);
  if (!project.exists) rail.push(h('p', { class: 'tree-empty', title: project.data }, '找不到数据文件夹'));
  rail.push(...project.figures.filter(f => !f.archived).map(figureTile),
    tile([icon('plus', 16), h('span', {}, '新建图')], { cls: 'add', onclick: () => figureDialog(app, project.id) }));
  if (gone.length && foldLine(rail, `pa:${project.id}`, '已归档', gone.length, gone.some(f => f.id === app.figureId))) rail.push(...gone.map(figureTile));

  const refs = project.references || [];
  const extra = h('div', { class: 'rail-extra' },
    tile([icon('bulb', 20), h('span', {}, '灵感库')], {
      cls: 'page',
      current: at === 'reference', title: '同类好图和读图笔记，画之前先翻一翻', onclick: () => app.open({ view: 'reference', ref: refs[0]?.id }),
    }),
    tile([icon('palette', 20), h('span', {}, '风格 Skills'), badge(project.proposals, `AI 提议了 ${project.proposals} 条，等你确认`)], {
      cls: 'page',
      current: at === 'rules', title: '教 AI 按你的风格画图，画图和改图前它都会先读', onclick: () => app.open({ view: 'rules' }),
    }),
    tile([icon('help', 19), h('span', {}, '使用介绍')], { cls: 'help', title: '看一遍这个画板怎么用', onclick: () => document.getElementById('show-guide').click() }));

  // ---- the list

  const rows = [];
  const row = (label, { current, beside, title, tail, onclick, cls = '' }) => rows.push(h('div', { class: `item ${cls}${current ? ' current' : ''}${beside ? ' beside' : ''}` },
    h('button', { class: 'label', title, 'aria-current': current ? 'true' : null, onclick }, label), tail));

  function versions() {
    const fig = app.figure;
    if (!fig) return;
    const all = app.versions();
    const opened = [app.params.v, app.params.vs].filter(Boolean);
    const { shown, older, archived, busy } = fold(all, app.notes(), { limit: RECENT, keep: opened });
    row([icon('grid', 17), h('span', {}, '全部版本'), h('span', { class: 'n' }, String(all.length))], {
      cls: 'all', current: app.viewId === 'gallery', title: `${fig.label}：看全部版本`, onclick: () => app.open(),
      tail: h('button', { class: 'icon-btn', title: '图的编号、标题、归档', 'aria-label': `${fig.label} 的设置`, onclick: () => app.figureSettings() }, icon('more', 18)),
    });
    const newest = all.find(v => !v.archived)?.id;
    const one = v => {
      const name = h('span', { class: 'name' }, v.name);
      row([picture(app, v), h('span', { class: 'words' },
        h('span', { class: 'top' }, h('b', {}, v.id),
          v.id === newest && h('span', { class: 'new' }, '最新'),
          v.starred && h('span', { class: 'star', title: '已收藏' }, icon('star', 13)),
          busy.has(v.id) && h('span', { class: 'count', title: '还没结束的批注' }, String(busy.get(v.id)))),
        name)], {
        cls: 'version', current: v.id === app.params.v, beside: v.id === app.params.vs, // the two being compared
        title: [`${v.id} · ${v.name}`, v.summary, v.group && `方向：${v.group}`, '双击可以改名'].filter(Boolean).join('\n'),
        // the first click redraws the list, so count clicks instead of waiting for a dblclick event
        onclick: e => (e.detail === 2 ? renameVersion(app, e.currentTarget.querySelector('.name'), v) : app.open({ v: v.id })),
      });
    };
    shown.forEach(one);
    const key = `${project.id}/${fig.id}`;
    if (older.length && foldLine(rows, `o:${key}`, '更早的版本', older.length, false)) older.forEach(one);
    if (archived.length && foldLine(rows, `a:${key}`, '已归档', archived.length, archived.some(v => opened.includes(v.id)))) archived.forEach(one);
    if (!all.length) rows.push(h('p', { class: 'tree-empty' }, '还没有版本。'));
  }

  function references() {
    refs.forEach(r => row([icon('page', 17), h('span', { class: 'name' }, r.title)], {
      cls: 'text', current: r.id === (app.params.ref || refs[0].id), title: [r.title, r.note].filter(Boolean).join('\n'), onclick: () => app.open({ view: 'reference', ref: r.id }),
    }));
    row([icon('search', 17), h('span', {}, '找参考图')], {
      cls: 'text add', title: '让 AI 找同类的好图，写成带读图笔记的参考页', onclick: () => startDialog(app, project, app.figure),
    });
  }

  function rules() {
    const { proposals, paper, me, general, groups } = app.data.rules;
    for (const [id, label, list] of [['proposals', '等你确认', proposals], ['paper', '项目 Skills', paper], ['me', '个人 Skills', me], ['general', '通用 Skills', general]]) {
      if (id === 'proposals' && !list.length) continue;
      const used = groups[id] ? list.filter(r => !r.off).length : 0;
      row([h('span', {}, label), id === 'proposals' ? badge(list.length) : h('span', { class: 'n' }, used < list.length ? `${used} / ${list.length}` : String(list.length))], {
        cls: 'text', title: used < list.length && groups[id] !== undefined ? `${list.length} 条里在用 ${used} 条` : null, onclick: () => document.getElementById(`rules-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }),
      });
    }
  }

  if (app.data) ({ figure: versions, reference: references, rules })[at]();

  const tops = ['.rail-figures', '.items'].map(s => el.querySelector(s)?.scrollTop || 0);
  const sameList = el.dataset.list === `${project.id}/${at}/${app.figureId}`;
  el.dataset.list = `${project.id}/${at}/${app.figureId}`;
  const railEl = h('div', { class: 'rail-figures' }, rail), listEl = h('div', { class: 'items' }, rows);
  const choosing = el.querySelector('#project-menu')?.matches(':popover-open');
  el.replaceChildren(bar, menu, h('div', { class: 'cols' }, h('div', { class: 'rail' }, railEl, extra), listEl));
  if (choosing) menu.showPopover(); // a redraw does not close the list of projects
  railEl.scrollTop = tops[0];
  listEl.scrollTop = sameList ? tops[1] : 0;
}
