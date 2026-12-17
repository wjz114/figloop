// The panel on the right. First tab: every note of the current figure, grouped
// by whose turn it is, plus the button that hands a round to the AI. Second
// tab: the AI itself, see assistant.js.

import { h, btn, icon, fill, day, details, TYPE_LABEL } from '../core/ui.js';
import { versionDialog } from '../core/figures.js';
import { keepsFor, keepResult } from '../core/keeps.js';
import { proposalHint } from '../core/distill.js';
import { assistant, HANDLE } from './assistant.js';
import { editPair, threadView, shots, verdictControls, submitRound, copyInbox } from '../core/notes.js';

const GROUPS = [
  ['answered', '待你验收', 'AI 已回复。看改前改后，决定通过还是退回。'],
  ['draft', '草稿', '只有你能看到。提交后 AI 才会处理。'],
  ['open', '等 AI 处理', '到你的 AI 工具里说一句“处理 FigLoop 批注”。'],
  ['standing', '保留约束', '你标为满意的地方。AI 每次改图前都会看到。'],
];

/** What the user can do next with the notes of this figure, or null. It sits next to the tools as well as under the list. */
export function nextStep(app) {
  const count = status => app.notes().filter(n => n.status === status).length;
  const drafts = count('draft'), waiting = count('open'), answered = app.notes().find(n => n.status === 'answered');
  const handOver = () => { app.setTab('ai'); assistant.say(HANDLE); };
  const free = assistant.on && !assistant.running;
  if (drafts) {
    return free
      ? { icon: 'send', label: `提交 ${drafts} 条，让 AI 处理`, hint: '提交草稿，并让 AI 开始改图', act: async () => { await submitRound(app, true); handOver(); } }
      : { icon: 'send', label: `提交 ${drafts} 条`, hint: '把草稿交给 AI。提交后到你的 AI 工具里说“处理 FigLoop 批注”', act: () => submitRound(app) };
  }
  if (answered) {
    return { review: true, icon: 'check', label: `验收 ${count('answered')} 条`, hint: 'AI 已回复，看改前改后', act: () => { app.setTab('notes'); app.open({ v: answered.version, note: answered.id }); } };
  }
  return waiting && free ? { icon: 'send', label: `让 AI 处理 ${waiting} 条`, hint: '让 AI 开始改图', act: handOver } : null;
}

export function drawPanel(el, app) {
  // a reply the user is in the middle of writing keeps its text (see verdictControls) and the cursor
  const typing = el.contains(document.activeElement) && document.activeElement.matches('[data-reply]') ? document.activeElement : null;
  const cursor = typing && [typing.dataset.reply, typing.selectionStart, typing.selectionEnd];

  const tab = app.prefs.tab === 'ai' ? 'ai' : 'notes';
  const answered = app.notes().filter(n => n.status === 'answered').length;
  const tabButton = (id, label, badge) => h('button', {
    type: 'button', role: 'tab', 'aria-selected': String(tab === id), class: tab === id ? 'on' : '', onclick: () => app.setTab(id),
  }, label, badge);
  const head = h('div', { class: 'panel-head' },
    h('div', { class: 'tabs', role: 'tablist' },
      tabButton('notes', '批注', answered ? h('span', { class: 'badge', title: '待你验收' }, String(answered)) : null),
      tabButton('ai', 'AI 对话', assistant.asking ? h('span', { class: 'badge', title: '等你决定' }, String(assistant.asking))
        : assistant.running ? h('span', { class: 'spin', title: '正在处理' }) : null)),
    h('span', { class: 'grow' }),
    h('button', { class: 'icon-btn', title: '收起右栏', 'aria-label': '收起右栏', onclick: () => app.setPanel(false) }, icon('close')));
  if (tab === 'ai') {
    if (el.contains(assistant.el)) el.querySelector('.panel-head').replaceWith(head);
    else fill(el, head, assistant.el);
    return;
  }

  const notes = app.notes();
  const active = app.params.note;
  const shown = app.viewId === 'version' && !app.params.vs ? app.version(app.params.v) : null;
  const promised = new Set(keepsFor(app, shown).map(n => n.id)); // keep notes the version on screen must respect
  const by = status => notes.filter(n => n.status === status);

  function card(note) {
    const locate = () => app.open({ v: note.version, note: note.id });
    const editHere = () => {
      if (el.classList.contains('over')) app.setPanel(false); // in a small window the panel lies on the figure
      app.open({ v: note.version, note: note.id, edit: 1 });
    };
    const withdraw = async () => { await app.call('note.delete', { id: note.id }); };
    const action = note.status === 'draft' ? btn('编辑', { class: 'small', title: '在图上改这一条，或者删掉', onclick: editHere })
      : note.status === 'open' || note.status === 'standing' ? btn('撤回', { class: 'small', title: '不再要求 AI 处理这一条', onclick: withdraw })
      : null;
    return h('div', {
      class: `note-card${note.id === active ? ' active' : ''}`, 'data-note': note.id, title: '点一下，在图上定位',
      onclick: e => { if (!e.target.closest('button, input, a, textarea, select, details')) locate(); },
    },
      h('div', { class: 'row' },
        h('span', { class: 'chip id' }, '#' + note.id.slice(1)),
        h('span', { class: `chip t-${note.type}` }, TYPE_LABEL[note.type]),
        h('span', { class: 'sub' }, note.version),
        h('span', { class: 'grow' }),
        action),
      note.edit ? editPair(note.edit) : null,
      note.comment ? h('p', {}, note.comment) : null,
      threadView(note, { brief: true }),
      promised.has(note.id) ? keepResult(app, shown, note) : null,
      note.status === 'answered' ? [shots(app, note), verdictControls(app, note)] : null,
      note.status === 'done' && note.thread.length ? details(`again:${app.figureId}/${note.id}`, 'again', '还要改，重新退回', verdictControls(app, note)) : null);
  }

  function versionInfo() {
    const v = app.viewId === 'version' && app.version(app.params.v);
    if (!v) return null;
    const parent = v.parent && app.version(v.parent);
    return h('div', { class: 'vinfo' },
      h('div', { class: 'row' }, h('span', { class: 'chip id' }, v.id), h('b', {}, v.name),
        v.id === app.versions()[0]?.id && h('span', { class: 'chip latest' }, '最新'),
        v.archived && h('span', { class: 'chip' }, '已归档')),
      v.summary && h('p', {}, v.summary),
      h('p', { class: 'meta' }, [`方向：${v.group || '未归类'}`, v.by && `由 ${v.by} 登记`, day(v.created)].filter(Boolean).join(' · ')),
      parent && h('p', { class: 'meta' }, '改自 ', h('a', { href: app.hash({ v: parent.id }) }, `${parent.id} · ${parent.name}`),
        '　', h('a', { href: app.hash({ v: v.id, vs: parent.id }) }, '对比')),
      v.mix?.length ? h('p', { class: 'meta' }, '借用了 ' + v.mix.join('、')) : null,
      v.attachments?.length ? h('p', { class: 'meta' }, '附件：', v.attachments.map((file, i) => [i ? '、' : '',
        h('a', { href: app.fileUrl(v, file), target: '_blank', rel: 'noopener' }, file.split('/').pop())])) : null,
      h('div', { class: 'row' },
        btn('改信息', { icon: 'edit', class: 'small line', title: '名称、主要改动、图注、方向', onclick: () => versionDialog(app, v) }),
        h('a', { class: 'btn small line', href: app.fileUrl(v), target: '_blank', rel: 'noopener', title: '在新标签页打开这一版的文件' }, '打开文件')));
  }

  const sections = GROUPS.map(([status, title, hint]) => {
    const list = by(status);
    const say = status !== 'open' || !assistant.on ? hint : assistant.running ? `${assistant.name} 正在处理。` : '点最下面的按钮，让 AI 处理。';
    return list.length ? h('section', {}, h('h3', {}, `${title}（${list.length}）`), h('p', { class: 'hint' }, say), list.map(card)) : null;
  });
  const done = by('done');
  const drafts = by('draft').length, waiting = by('open').length;

  const howto = h('div', { class: 'howto' },
    h('h3', {}, '还没有批注'),
    h('ol', {},
      h('li', {}, shown ? '用图上方的“点选”“框选”“改字”，在图上标出要改的地方，或者标“满意，保留”。'
        : '点开一个版本，用图上方的“点选”“框选”“改字”，标出要改的地方，或者标“满意，保留”。'),
      h('li', {}, '批完点“提交”。'),
      h('li', {}, '回到你的 AI 工具，说一句“处理 FigLoop 批注”。AI 改完后，这里会列出改前改后，等你通过或退回。')));

  const scroll = h('div', { class: 'panel-scroll' },
    versionInfo(),
    proposalHint(app),
    notes.length ? sections : howto,
    done.length ? details(`done:${app.figureId}`, 'done', `已通过（${done.length}）`, done.map(card)) : null);

  const next = nextStep(app);
  const foot = [
    next && !next.review && btn(next.label, { icon: next.icon, class: 'primary big', title: next.hint, onclick: next.act }),
    drafts && assistant.on && !assistant.running ? btn('只提交，先不处理', { class: 'line', onclick: () => submitRound(app) }) : null,
    waiting && !assistant.on ? [h('p', { class: 'hint' }, `${waiting} 条在等 AI 处理。AI 工具读不了文件时：`),
      btn('复制成提示词', { icon: 'copy', class: 'line', onclick: () => copyInbox(app) })] : null,
  ].filter(Boolean);

  const top = el.querySelector('.panel-scroll')?.scrollTop || 0;
  fill(el,
    head, scroll, foot.length ? h('div', { class: 'panel-foot' }, foot) : null);
  scroll.scrollTop = top;
  const same = cursor && el.querySelector(`[data-reply="${CSS.escape(cursor[0])}"]`);
  if (same) {
    same.focus({ preventScroll: true });
    same.setSelectionRange(cursor[1], cursor[2]);
  }
  if (active && el.dataset.active !== active) scroll.querySelector('.note-card.active')?.scrollIntoView({ block: 'nearest' });
  el.dataset.active = active || '';
}
