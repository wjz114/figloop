// What you see when a figure is selected: its versions as cards. Recent and
// important ones first; older and archived ones folded away.

import { h, btn, icon, fill, day } from '../core/ui.js';
import { fold } from '../core/fold.js';
import { thumbImg } from '../core/thumbs.js';
import { renaming, renameFigure, renameVersion } from '../core/rename.js';

const RECENT = 8;

export default {
  mount(el, app) {
    let search = '', group = '';
    const open = { older: false, archived: false };
    const wrap = h('div', { class: 'page-pad' });
    el.append(wrap);

    const searchBox = h('input', { type: 'search', class: 'search', placeholder: '查找编号或名字', 'aria-label': '查找版本' });
    searchBox.addEventListener('input', () => { search = searchBox.value; draw(); });
    const groupBox = h('select', { 'aria-label': '按方向筛选', onchange: e => { group = e.target.value; draw(); } });
    app.bar.replaceChildren(searchBox, groupBox);

    function card(version, busy, newest) {
      const preview = app.previewUrl(version);
      const patch = change => app.call('version.update', { id: version.id, patch: change });
      const top = h('div', { class: 'card-top' },
          h('span', { class: 'chip id' }, version.id),
          version.group && h('span', { class: 'sub' }, version.group),
          version.id === newest && h('span', { class: 'chip latest' }, '最新'),
          h('span', { class: 'grow' }),
          busy.has(version.id) ? h('span', { class: 'chip s-answered', title: '还没结束的批注' }, `批注 ${busy.get(version.id)}`) : null,
          h('button', {
            class: `icon-btn${version.starred ? ' starred' : ''}`, title: version.starred ? '取消收藏' : '收藏。收藏的版本不会被折叠',
            'aria-label': '收藏', onclick: () => patch({ starred: !version.starred }),
          }, icon('star', 19)),
          h('button', {
            class: 'icon-btn', title: version.archived ? '取消归档' : '归档。收进“已归档”，不删除文件',
            'aria-label': version.archived ? '取消归档' : '归档', onclick: () => patch({ archived: !version.archived }),
          }, icon(version.archived ? 'undo' : 'archive', 19)));
      return h('article', { class: 'card' },
        h('button', { class: 'thumb', title: `打开 ${version.id}`, onclick: () => app.open({ v: version.id }) },
          preview ? thumbImg(app, version) : h('span', { class: 'noprev' }, '没有预览图，点开查看')),
        h('div', { class: 'card-body' }, top,
          h('h3', { class: 'can-rename', title: '点一下改名', onclick: e => renameVersion(app, e.currentTarget, version) }, version.name, icon('edit', 13)),
          h('p', { title: version.summary || '' }, h('span', {}, version.summary || '')),
          h('div', { class: 'card-foot' },
            [version.by, day(version.created)].filter(Boolean).join(' · '),
            h('span', { class: 'grow' }),
            version.parent && app.version(version.parent)
              ? h('a', { href: app.hash({ v: version.id, vs: version.parent }) }, `和 ${version.parent} 对比`) : null)));
    }

    function draw() {
      if (renaming(wrap)) return;
      const all = app.versions();
      const groups = [...new Set(all.map(v => v.group).filter(Boolean))];
      if (group && !groups.includes(group)) group = '';
      groupBox.hidden = groups.length < 2;
      groupBox.replaceChildren(h('option', { value: '' }, '全部方向'), ...groups.map(g => h('option', { value: g, selected: g === group }, g)));

      const term = search.trim().toLowerCase();
      const filtering = !!(term || group);
      const matched = all.filter(v => (!group || v.group === group)
        && (!term || [v.id, v.name, v.summary, v.group].join(' ').toLowerCase().includes(term)));
      // while searching, show every match instead of folding
      const { shown, older, archived, busy } = fold(matched, app.notes(), { limit: filtering ? Infinity : RECENT });
      const newest = all.find(v => !v.archived)?.id;
      const grid = list => h('div', { class: 'grid' }, list.map(v => card(v, busy, newest)));

      const folded = (key, list, label) => list.length ? [
        h('button', { class: `fold-bar${open[key] ? ' open' : ''}`, 'aria-expanded': String(open[key]), onclick: () => { open[key] = !open[key]; draw(); } },
          icon('right', 14), `${label}（${list.length}）`),
        ...(open[key] ? [grid(list)] : []),
      ] : [];

      const fig = app.figure;
      fill(wrap,
        h('div', { class: 'head-row' },
          h('div', {},
            h('h1', { class: 'can-rename', title: '点一下改标题', onclick: e => renameFigure(app, e.currentTarget, fig) }, fig.label, icon('edit', 15)),
            h('p', { class: 'sub' }, filtering
              ? `找到 ${matched.length} 个，共 ${all.length} 个版本`
              : `共 ${all.length} 个版本。点图打开，在图上写批注。${older.length ? '收藏的和有批注的版本不会被折叠。' : ''}`)),
          h('span', { class: 'row' },
            btn('图的设置', { icon: 'more', class: 'line', title: '编号、标题、归档', onclick: () => app.figureSettings() }),
            newest && btn(`打开最新版 ${newest}`, { icon: 'note', class: 'primary', title: '看大图，在图上写批注', onclick: () => app.open({ v: newest }) }))),
        shown.length ? grid(shown) : h('div', { class: 'empty' }, filtering ? '没有符合条件的版本。' : '没有未归档的版本。'),
        folded('older', older, '更早的版本'),
        folded('archived', archived, '已归档'));
    }

    draw();
    return { update: draw, route: draw };
  },
};
