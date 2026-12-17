// One version, large, with the tools to mark it up. With a second version in
// the address (vs=) it becomes a side-by-side comparison with linked zoom.

import { h, btn, fill, icon, toast } from '../core/ui.js';
import { createViewer } from '../core/viewer.js';
import { writeNote, writeText, editDraft, leaveBox } from '../core/notebox.js';
import { keepsFor, checkKeep } from '../core/keeps.js';
import { renaming, renameVersion } from '../core/rename.js';
import { captionBelow } from '../core/caption.js';
import { versionDialog } from '../core/figures.js';

const TOOLS = [
  { id: 'pan', label: '浏览', icon: 'hand', key: 'v', tip: '只看不标注：滚轮或双击放大，放大后拖动可以平移（V）' },
  { id: 'pin', label: '点选', icon: 'pin', key: 'p', tip: '点一下图上任何地方，在旁边写批注（P）' },
  { id: 'box', label: '框选', icon: 'box', key: 'b', tip: '拖出一个框，在旁边写批注（B）' },
  { id: 'text', label: '改字', icon: 'text', key: 't', tip: '点图上的文字，直接改（T）' },
];
const MARKED = ['draft', 'open', 'answered', 'standing'];
const STEP = 1.35;

export default {
  mount(el, app) {
    let version, other;           // `other` set = comparing: other on the left, version on the right
    let viewers = [];
    let mode = 'pan', linked = true, stacked = false;
    const body = h('div', {});
    const zoom = h('span', { class: 'pct' }, '100%');
    // zoom controls float over the figure, so the top bar stays on one line
    const zoomBox = h('div', { class: 'zoom-box' },
      btn('', { icon: 'minus', title: '缩小（-）', onclick: () => viewers[0].zoomBy(1 / STEP) }),
      zoom,
      btn('', { icon: 'plus', title: '放大（+）', onclick: () => viewers[0].zoomBy(STEP) }),
      btn('适应', { icon: 'fit', class: 'fit', title: '回到整图（0）', onclick: () => viewers.forEach(v => v.fit()) }));
    const dock = h('div', { class: 'dock', role: 'group', 'aria-label': '批注工具' }); // the tools, right above the figure
    const alarm = h('div', { class: 'alarm', hidden: true });
    const wrap = h('div', { class: 'stage-wrap' }, body, dock, zoomBox, alarm);
    el.append(wrap);

    // The tools are in the middle and stay there: the count and the button that
    // come with the first draft make the dock grow to the right, not under the mouse.
    const settle = new ResizeObserver(() => {
      const extra = [...dock.querySelectorAll('.next, .badge')].reduce((sum, part) => sum + part.offsetWidth + 5, 0);
      const middle = (wrap.clientWidth - dock.offsetWidth + extra) / 2;
      dock.style.left = Math.max(8, Math.min(middle, wrap.clientWidth - dock.offsetWidth - 8)) + 'px';
    });
    for (const part of [dock, wrap]) settle.observe(part);

    function pick() {
      const list = app.versions();
      version = app.version(app.params.v) || list.find(v => !v.archived) || list[0];
      other = app.params.vs ? app.version(app.params.vs) : null;
      if (other?.id === version.id) other = null;
    }

    const picker = (current, label, onPick, cls) => h('select', { class: cls, 'aria-label': label, onchange: e => onPick(e.target.value) },
      app.versions().map(v => h('option', { value: v.id, selected: v.id === current.id }, `${v.id} · ${v.name}${v.archived ? '（已归档）' : ''}`)));

    function pane(v, index) {
      const host = h('div', { class: 'viewer' });
      const caption = captionBelow(app, v, () => versionDialog(app, app.version(v.id), 'caption'));
      const viewer = createViewer(host, { app, version: v, head: other ? 0 : 60, foot: 52, caption, level: other && (other.caption || version.caption) ? 90 : 0 });
      viewer.caption = caption;
      viewer.onZoom = z => { zoom.textContent = Math.round(z * 100) + '%'; };
      viewer.onStuck = () => toast('现在显示的是整张图，没有可以移动的余地。先用滚轮或双击放大，再拖动。', 4200);
      viewers[index] = viewer;
      return host;
    }

    /** cam: keep looking at the same spot after switching versions. */
    function build(cam) {
      leaveBox();
      viewers.forEach(v => v.destroy());
      viewers = [];
      if (other) {
        body.className = `compare-body${stacked ? ' stack' : ''}`;
        const head = (v, right) => h('div', { class: 'pane-head' },
          picker(v, right ? '右边的版本' : '左边的版本', id => app.open(right ? { v: id, vs: other.id } : { v: version.id, vs: id })),
          btn('只看这一版', { class: 'small', onclick: () => app.open({ v: v.id }) }));
        body.replaceChildren(
          h('div', { class: 'pane' }, head(other, false), pane(other, 0)),
          h('div', { class: 'pane' }, head(version, true), pane(version, 1)));
        viewers.forEach((viewer, i) => { viewer.onCam = c => { if (linked) viewers[1 - i]?.setCam(c, true); }; });
      } else {
        body.className = 'single-body';
        body.replaceChildren(pane(version, 0));
        const viewer = viewers[0];
        viewer.setMode(mode);
        viewer.onPick = anchor => writeNote(app, viewer, version, anchor);
        viewer.onText = point => writeText(app, viewer, version, point);
      }
      if (cam) viewers.forEach(v => v.setCam(cam, true));
      drawBar();
      refresh();
      checkKeeps();
      const built = viewers;
      Promise.all(built.map(v => v.ready)).then(() => {
        if (built !== viewers) return; // switched again before this one loaded
        refresh();
        focus();
      });
    }

    function refresh() {
      for (const viewer of viewers) {
        if (viewer.caption.set(app.version(viewer.version.id)?.caption)) viewer.caption.changed();
        const notes = app.notes().filter(n => n.version === viewer.version.id);
        viewer.drawMarks(notes.filter(n => MARKED.includes(n.status)), {
          active: app.params.note,
          onClick: n => {
            app.setParams({ note: n.id });
            refresh();
            if (n.status === 'draft' && !other) editDraft(app, viewer, version, n);
          },
        });
        if (!other) viewer.applyEdits(notes);
      }
    }

    /** Warn when this version touched something the user asked to keep. */
    async function checkKeeps() {
      alarm.hidden = true;
      if (other) return;
      const at = version, notes = keepsFor(app, at);
      const results = await Promise.all(notes.map(n => checkKeep(app, at, n)));
      const broken = notes.filter((n, i) => results[i].result === 'changed');
      if (at !== version || other || !broken.length) return;
      fill(alarm, `你要求保留的地方有变化：${broken.map(n => '#' + n.id.slice(1)).join('、')}`,
        btn('查看', { class: 'small line', onclick: () => {
          app.setPanel(true);
          app.setParams({ note: broken[0].id });
          viewers[0].focus(broken[0].anchor);
        } }));
      alarm.hidden = false;
    }

    /** Zoom to what the address points at: a region (at=) or a note (note=), with edit= to change that draft. */
    function focus() {
      if (app.params.at) {
        const [x, y, w, hgt] = app.params.at.split(',').map(Number);
        viewers.forEach(v => v.focus({ x, y, w, h: hgt }));
      } else if (app.params.note) {
        const note = app.notes().find(n => n.id === app.params.note);
        const viewer = viewers.find(v => v.version.id === note?.version);
        viewer?.focus(note.anchor);
        if (!app.params.edit) return;
        app.setParams({ edit: null });
        if (viewer && !other && note.status === 'draft') editDraft(app, viewer, version, note);
      }
    }

    function setMode(next) {
      if (other) return;
      mode = next;
      viewers[0].setMode(next);
      drawBar();
    }

    function step(delta) {
      const list = app.versions().filter(v => !v.archived || v.id === version.id);
      const i = list.findIndex(v => v.id === version.id);
      app.open({ v: list[(i + delta + list.length) % list.length].id });
    }

    function compare() {
      const list = app.versions();
      const partner = app.version(version.parent) || list[list.findIndex(v => v.id === version.id) + 1] || list.find(v => v.id !== version.id);
      if (!partner) return toast('这张图只有一个版本，没有可以对比的。');
      app.open({ v: version.id, vs: partner.id });
    }

    const swap = () => app.open({ v: other.id, vs: version.id });
    const patch = change => app.call('version.update', { id: version.id, patch: change });

    function drawBar() {
      if (renaming(app.bar)) return;
      const sep = () => h('span', { class: 'sep' });
      if (other) {
        fill(dock);
        return fill(app.bar,
          btn('退出对比', { icon: 'close', class: 'line', title: '回到单独看右边这一版（Esc）', onclick: () => app.open({ v: version.id }) }),
          btn('互换', { icon: 'swap', class: 'tight', title: '左右互换（X）', onclick: swap }),
          btn(stacked ? '左右排列' : '上下排列', { icon: stacked ? 'split' : 'stack', class: 'tight', title: stacked ? '左右排列' : '上下排列', onclick: () => { stacked = !stacked; build({ ...viewers[0].cam }); } }),
          btn(linked ? '同步缩放' : '独立缩放', { icon: 'link', class: linked ? 'tight on' : 'tight', title: linked ? '两边一起缩放和平移。点一下分开' : '两边各自缩放。点一下同步', onclick: () => { linked = !linked; drawBar(); } }),
          app.panelToggle);
      }
      const choose = picker(version, '切换版本（← → 键也可以）', id => app.open({ v: id }), 'pick');
      fill(app.bar,
        choose,
        h('button', { class: 'icon-btn pick', title: '给这一版改名', 'aria-label': '给这一版改名', onclick: () => renameVersion(app, choose, version) }, icon('edit', 17)),
        btn('对比', { icon: 'split', class: 'line', title: '和它的上一版并排看（C）', onclick: compare }),
        btn(version.starred ? '已收藏' : '收藏', {
          icon: 'star', class: version.starred ? 'minor starred' : 'minor', title: version.starred ? '取消收藏' : '收藏的版本不会被折叠',
          onclick: () => patch({ starred: !version.starred }),
        }),
        btn(version.archived ? '取消归档' : '归档', {
          icon: 'archive', class: version.archived ? 'minor on' : 'minor', title: version.archived ? '放回版本列表' : '收进“已归档”，不删除文件',
          onclick: async () => {
            const archiving = !version.archived;
            await patch({ archived: archiving });
            toast(archiving ? `${version.id} 已归档。在左侧“已归档”里可以找到，再点一次取消。` : `${version.id} 已取消归档。`, 4200);
          },
        }));
      fill(dock,
        TOOLS.map(t => btn(t.label, {
          icon: t.icon, class: mode === t.id ? 'tool on' : 'tool', title: t.tip, 'aria-pressed': String(mode === t.id), onclick: () => setMode(t.id),
        })),
        sep(), app.panelToggle); // the list of notes, and the button that hands them over, next to the tools that make them
    }

    function onKey(e) {
      if (e.target.matches('input, textarea, select') || document.querySelector('dialog[open], .tour-card') || e.ctrlKey || e.metaKey || e.altKey) return;
      const key = e.key.toLowerCase();
      const tool = !other && TOOLS.find(t => t.key === key);
      if (tool) setMode(tool.id);
      else if (e.key === 'Escape' && mode !== 'pan') setMode('pan');
      else if (e.key === 'Escape' && other) app.open({ v: version.id });
      else if (key === 'x' && other) swap();
      else if (key === 'c' && !other) compare();
      else if (e.key === 'ArrowLeft' && !other) step(-1);
      else if (e.key === 'ArrowRight' && !other) step(1);
      else if (e.key === '+' || e.key === '=') viewers[0].zoomBy(STEP);
      else if (e.key === '-') viewers[0].zoomBy(1 / STEP);
      else if (e.key === '0') viewers.forEach(v => v.fit());
      else return;
      e.preventDefault();
    }
    document.addEventListener('keydown', onKey);

    const shown = () => `${version.id}|${other?.id || ''}`;
    pick();
    build();

    return {
      /** The address changed: another version, another note. */
      route() {
        const before = shown();
        const cam = viewers[0] && !app.params.note && !app.params.at ? { ...viewers[0].cam } : null;
        pick();
        if (before !== shown()) return build(cam);
        refresh();
        focus();
      },
      /** Files changed on disk. */
      update() {
        const before = shown();
        pick();
        if (before !== shown()) return build();
        drawBar();
        refresh();
        checkKeeps();
      },
      unmount() {
        leaveBox();
        settle.disconnect();
        document.removeEventListener('keydown', onKey);
        viewers.forEach(v => v.destroy());
      },
    };
  },
};
