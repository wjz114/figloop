// The "AI 对话" tab: the user's own Codex or Claude Code, started by the board.
// See figboard/assistant.py for what runs and what it may do. Off until the
// user picks a tool; the round through their own AI window works either way.
//
// The tab keeps one element for its whole life, so a redraw of the panel does
// not disturb the message being typed.

import { h, btn, fill, icon, toast, openDialog, day, onEnter, whenIdle } from '../core/ui.js';
import { api } from '../core/api.js';

export const HANDLE = '处理这张图的 FigLoop 批注。';

const el = h('div', { class: 'ai' });
const input = h('textarea', { rows: 2, 'aria-label': '对 AI 说的话' });
const drafts = {};      // figure -> message not sent yet
let app = null, data = null, at = '';   // `at`: the figure `data` belongs to
let begin = null;       // 'branch' | 'new' once the user chose how the conversation starts
const offers = {};      // tool -> { models, efforts } it offers, once it has said so
let timer = 0, seen = '', asked = new Set();
let work = {}, workOf = ''; // figure -> what the AI is doing there, in project `workOf`

const here = () => `${app.projectId}/${app.figureId}`;
const toolName = () => data?.tools?.find(t => t.id === data.tool)?.name || 'AI';
const running = () => at === here() && data?.state === 'running';

export const assistant = {
  el,
  /** What other parts of the board may want to know. */
  get on() { return at === here() && !!data?.tool; },
  get running() { return running(); },
  get asking() { return at === here() ? data?.asks?.length || 0 : 0; },
  get name() { return toolName(); },
  /** 'running' | 'asking' | '' for any figure of the project. The open one is known sooner than the rest. */
  at(figure) {
    if (at === here() && figure === app.figureId) return running() ? (data.asks.length ? 'asking' : 'running') : '';
    const state = workOf === app.projectId ? work[figure] : '';
    return ['running', 'asking'].includes(state) ? state : '';
  },
  /** The server's word on all figures. Says what happened out of sight; returns whether anything did. */
  elsewhere(project, now) {
    const was = workOf === project ? work : now;
    const changed = workOf !== project || JSON.stringify(was) !== JSON.stringify(now);
    [work, workOf] = [now, project];
    const news = { asking: '在等你决定一步操作', done: '处理完了', failed: '没有做完，出错了' };
    const said = Object.entries(now).filter(([fig, state]) => fig !== app.figureId && state !== was[fig] && news[state])
      .map(([fig, state]) => `${app.data?.figures.find(f => f.id === fig)?.label || fig} ${news[state]}`);
    if (said.length) toast(`${said.join('；')}。点左侧的图去看。`, 7000);
    return changed;
  },

  init(theApp) { app = theApp; },

  /** The figure may have changed, or the server says something happened. */
  async refresh(stamp) {
    if (!app.figure) return;
    if (stamp !== undefined) { if (stamp === seen && at === here()) return; seen = stamp; }
    const asking = here(), was = at === asking ? data : null;
    let next;
    try { next = await api.assistant(app.projectId, app.figureId); } catch { return; }
    if (asking !== here()) return; // moved on meanwhile
    if (at !== asking) { // another figure: its own unsent message and choices
      if (at) drafts[at] = input.value;
      input.value = drafts[asking] || '';
      begin = null;
    }
    [data, at] = [{ full: [], ...next }, asking]; // a board not restarted after an update does not say `full`
    clearTimeout(timer);
    if (running()) timer = setTimeout(() => this.refresh(), 1000);
    for (const ask of data.asks || []) {
      if (asked.has(ask.id)) continue;
      asked.add(ask.id);
      if (!el.isConnected) toast(`${toolName()} 在等你决定一步操作，见右栏“AI 对话”。`, 6000);
    }
    if (was?.state === 'running' && !running()) {
      if (data.state === 'done' && !el.isConnected) toast(`${toolName()} 处理完了。`, 5000);
      await app.reload();
    }
    // asked every second while the AI works: redraw only what changed
    if (!running() || JSON.stringify(was) !== JSON.stringify(data)) draw();
    const look = d => d && [d.tool, d.state, d.asks?.length].join();
    if (look(was) !== look(data)) app.redraw(); // also the figure's own line in the sidebar
    learn(data.tool);
  },

  /** Hand over a message. The first one waits in the box: the user decides how the conversation starts. */
  async say(text) {
    if (data.chat || !data.origin || begin) return send(text);
    input.value = text;
    draw();
    input.focus();
    toast('先选这段对话从哪里开始，再点“发送”。', 4200);
  },

  setup: () => setupDialog(),
};

async function send(text) {
  if (!text.trim()) return input.focus();
  const how = data.chat && !begin ? '' : begin || (data.origin ? 'branch' : 'new');
  try { await app.post('assistant.start', { text, begin: how }); } catch { return; }
  begin = null;
  input.value = drafts[here()] = '';
  await assistant.refresh();
}

// ---------------------------------------------------------------- model and effort

/** Ask the tool once which models it has. */
async function learn(tool) {
  if (!tool || offers[tool]) return;
  offers[tool] = { models: [], efforts: [] };
  try { offers[tool] = await api.assistantModels(tool); } catch { delete offers[tool]; return; }
  if (data?.tool === tool) draw();
}

const EFFORT = { minimal: '很低', low: '低', medium: '中', high: '高', xhigh: '更高', max: '最高', ultra: '最高并自动分工' };

function pickers(live) {
  const { models, efforts } = offers[data.tool] || { models: [], efforts: [] };
  const model = models.find(m => m.id === data.model);
  const levels = model ? model.efforts : efforts;
  const save = async patch => {
    try {
      const saved = await app.post('assistant.prefer', { model: data.model, effort: data.effort, ...patch });
      Object.assign(data, saved);
    } catch { /* already said why */ }
    draw();
  };
  const option = (id, label, current, title) => h('option', { value: id, selected: id === current, title }, label);
  const list = older => models.filter(m => m.older === older).map(m => option(m.id, m.name, data.model, m.about));
  const own = `不指定，用你在 ${toolName()} 里的设置`;
  const unknown = data.model && !model; // picked earlier, no longer offered
  return [
    h('select', { 'aria-label': '模型', title: model?.about || own, disabled: live, onchange: e => save({ model: e.target.value }) },
      option('', '默认模型', data.model, own), unknown && option(data.model, data.model, data.model), list(false),
      models.some(m => m.older) && h('optgroup', { label: '较早的模型' }, list(true))),
    h('select', { 'aria-label': '思考强度', title: '越高想得越久，用的额度越多', disabled: live || (!levels.length && !data.effort), onchange: e => save({ effort: e.target.value }) },
      option('', '默认强度', data.effort, own),
      [...new Set([...levels, data.effort])].filter(Boolean).map(e => option(e, `思考：${EFFORT[e] || e}`, data.effort)))];
}

// ---------------------------------------------------------------- turning it on

function setupDialog() {
  const pick = async tool => {
    dlg.close();
    try { await app.post('assistant.choose', { tool }); } catch { return; }
    await assistant.refresh();
    if (!tool) toast('已关闭。批注照旧可以到你自己的 AI 窗口里处理。', 4200);
  };
  const what = { codex: '它可以增删改论文文件夹里的文件，别处写不进去（由它自带的沙箱限制）。', 'claude-code': '它可以增删改论文文件夹里的文件、运行 figboard 命令；做别的事之前，会在这里问你。' };
  const dlg = openDialog({
    title: '让 AI 在画板里干活',
    body: [
      h('p', {}, '画板会启动你电脑上已经装好、登录好的 AI 工具，用的是你自己的账号和额度。画板不经手你的账号。'),
      h('div', { class: 'ai-tools' }, data.tools.map(t => h('button', {
        type: 'button', class: t.id === data.tool ? 'on' : '', disabled: !t.found, onclick: () => pick(t.id),
      }, h('b', {}, t.name), t.id === data.tool && h('span', { class: 'chip latest' }, '正在用'),
        h('span', {}, t.found ? what[t.id] : '这台电脑上没找到它的命令行版本。装好并登录后再打开这里。')))),
    ],
    actions: [data.tool && btn('关闭这个功能', { class: 'danger', onclick: () => pick('') }), btn('取消', { class: 'line', onclick: () => dlg.close() })],
  });
}

// ---------------------------------------------------------------- drawing

/** The little Markdown an AI uses in a reply. Built as elements, never as HTML. */
function prose(text) {
  const inline = s => s.split(/(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\([^)\s]+\)|https?:\/\/[^\s<>()（），。；、]+)/g).map(part => {
    let m;
    if (/^\*\*.+\*\*$/.test(part)) return h('b', {}, part.slice(2, -2));
    if (/^`.+`$/.test(part)) return h('code', {}, part.slice(1, -1));
    if ((m = part.match(/^\[([^\]]+)\]\(([^)]+)\)$/))) return link(m[2], m[1]);
    return /^https?:/.test(part) ? link(part, part) : part;
  });
  const link = (url, label) => {
    const own = url.match(/^http:\/\/(?:127\.0\.0\.1|localhost):(\d+)\/(#.*)$/);
    if (own?.[1] === location.port) return h('a', { href: own[2] }, label === url ? '在画板里打开' : label);
    return /^https?:/.test(url) ? h('a', { href: url, target: '_blank', rel: 'noopener noreferrer' }, label) : label;
  };
  const out = [];
  for (const line of text.split('\n')) {
    const item = line.match(/^\s*(?:[-*]|\d+[.、])\s+(.*)/);
    if (item) {
      if (out.at(-1)?.localName !== 'ul') out.push(h('ul', {}));
      out.at(-1).append(h('li', {}, inline(item[1])));
    } else if (line.trim()) {
      out.push(h('p', {}, inline(line.replace(/^#+\s*/, ''))));
    }
  }
  return out;
}

/** Steps in a row become one line that can be opened. */
function steps(list, live) {
  const last = list.at(-1);
  return h('details', { class: 'ai-steps' },
    h('summary', {}, live ? h('span', { class: 'spin' }) : null, live ? `第 ${list.length} 步：${last.text}…` : `做了 ${list.length} 步`),
    h('ol', {}, list.map(s => h('li', { title: s.detail || '' }, s.text, s.detail && h('code', {}, s.detail.split('\n')[0].slice(0, 120))))));
}

function talk() {
  const out = [], live = running();
  for (let i = 0; i < data.log.length; i++) {
    const entry = data.log[i];
    if (entry.kind === 'do') {
      const group = [];
      while (data.log[i]?.kind === 'do') group.push(data.log[i++]);
      out.push(steps(group, live && i === data.log.length && !data.asks.length));
      i--;
    } else {
      out.push(h('div', { class: `ai-${entry.kind}`, title: day(entry.at) }, entry.kind === 'say' ? prose(entry.text) : entry.text));
    }
  }
  if (!live && ['user', 'do'].includes(data.log.at(-1)?.kind)) out.push(h('div', { class: 'ai-note' }, '画板中途关掉了，这一次没有做完。再说一句就能继续。'));
  if (live && data.log.at(-1)?.kind !== 'do' && !data.asks.length) out.push(h('div', { class: 'ai-wait' }, h('span', { class: 'spin' }), '在想…'));
  return out;
}

/** A step the AI may not take on its own. */
function askCard(ask) {
  const answer = (allow, again) => async () => {
    try { await app.post('assistant.answer', { id: ask.id, allow, again }); } catch { /* already said why */ }
    await assistant.refresh();
  };
  return h('div', { class: 'ai-ask' },
    h('b', {}, `${toolName()} ${ask.text}`),
    ask.purpose && h('p', {}, `它说的用途：${ask.purpose}`),
    h('pre', {}, ask.detail),
    h('div', { class: 'row' },
      btn('允许', { class: 'primary small', onclick: answer(true, false) }),
      btn('不允许', { class: 'line small', onclick: answer(false, false) }),
      ask.again && btn('允许，以后不再问', { class: 'small', title: `在这次处理里，这一类都不再问：${ask.again}`, onclick: answer(true, true) })));
}

/** What came out of the last message: new versions to look at, replies to check. */
function results() {
  if (data.state === 'running' || !data.log.length) return null;
  const since = data.log.findLast(e => e.kind === 'user')?.at || '';
  const made = app.versions().filter(v => v.created >= since);
  const waiting = app.notes().filter(n => n.status === 'answered').length;
  if (!made.length && !waiting) return null;
  return h('div', { class: 'row ai-results' },
    made.slice(0, 3).map(v => btn(`看 ${v.id}`, { class: 'small line', onclick: () => app.open(v.parent ? { v: v.id, vs: v.parent } : { v: v.id }), title: v.parent ? `和 ${v.parent} 并排看` : v.summary })),
    waiting ? btn(`去验收（${waiting} 条）`, { class: 'small primary', onclick: () => app.setTab('notes') }) : null);
}

/** How a conversation starts, in terms of what the AI will know. */
function opening() {
  const reads = '它会自己读这张图的批注和截图、所有版本、你的风格 Skills 和论文文件夹。';
  const origin = data.origin;
  if (!origin) {
    return h('div', { class: 'howto' }, h('h3', {}, 'AI 知道什么'),
      h('p', {}, reads),
      h('p', {}, `你在别处口头说过、没写成批注的要求，它不知道，请在这里再说一遍。`),
      h('p', { class: 'hint' }, `想接着 ${toolName()} 里已有的对话：到那段对话里说一句“把这段对话接到 FigLoop 的 ${app.figure.label}”。`));
  }
  const of = origin.figure === app.figureId ? '画这张图的' : `画 ${app.data.figures.find(f => f.id === origin.figure)?.label || origin.figure} 的`;
  const choice = begin || 'branch';
  const option = (id, title, text) => h('label', { class: id === choice ? 'on' : '' },
    h('input', { type: 'radio', name: 'ai-begin', checked: id === choice, onchange: () => { begin = id; draw(); } }),
    h('span', {}, h('b', {}, title), text));
  return h('div', { class: 'howto ai-begin' }, h('h3', {}, '这段对话从哪里开始？'),
    option('branch', `接着${of}那段对话`, `${toolName()}，${day(origin.at)}。之前说过的它都记得。从那里分出一支，原来的对话不受影响。那段对话越长，第一次用的额度越多。`),
    option('new', '开一段新对话', `${reads}你在别处口头说过的，它不知道。`));
}

const draw = whenIdle(el, () => {
  if (at !== here()) return;
  if (!data.tool) {
    fill(el, h('div', { class: 'panel-scroll' }, h('div', { class: 'howto' },
      h('h3', {}, '不想切窗口？'),
      h('p', {}, '画板可以直接启动你电脑上的 Codex 或 Claude Code：在这里说话、处理批注、看它做到哪一步。'),
      h('p', {}, '不开也不影响：在你自己的 AI 窗口里说“处理 FigLoop 批注”，效果一样。'),
      h('div', { class: 'row' }, btn('选一个 AI 工具', { class: 'primary', onclick: setupDialog })))));
    return;
  }
  const live = running(), choosing = !data.chat || begin;
  const open = app.notes().filter(n => n.status === 'open').length;
  const old = el.querySelector('.panel-scroll');
  const bottom = !old || old.scrollTop + old.clientHeight > old.scrollHeight - 40; // follow the talk unless the user scrolled up
  const top = old?.scrollTop || 0;
  const opened = [...el.querySelectorAll('.ai-steps')].map(d => d.open);

  const scroll = h('div', { class: 'panel-scroll' },
    data.chat && begin ? null : talk(),
    data.asks.map(askCard), results(),
    data.full.length ? h('p', { class: 'hint' }, `已经有 ${data.full.length} 张图在处理：${data.full.map(id => app.data.figures.find(f => f.id === id)?.label || id).join('、')}。等一张做完，再开始这一张。`) : null,
    choosing && !live ? opening() : null);
  scroll.querySelectorAll('.ai-steps').forEach((d, i) => { d.open = !!opened[i]; });

  input.placeholder = live ? '等它做完再说下一句' : '例如：把回线改成直角折线，其余不动';
  input.disabled = live;
  const bar = h('div', { class: 'row ai-bar' }, // what it runs on, and a fresh start
    h('button', { type: 'button', class: 'btn small', title: '换一个 AI 工具，或者关闭这个功能', disabled: live, onclick: setupDialog }, toolName(), icon('more')),
    data.chat && !live ? btn(begin ? '回到刚才的对话' : '重新开始', {
      class: 'small', title: begin ? '' : '换一段对话。已登记的版本和批注都不受影响',
      onclick: () => { begin = begin ? null : data.origin ? 'branch' : 'new'; draw(); },
    }) : null);
  const go = live ? btn('停下', { icon: 'stop', class: 'line small', onclick: async () => { await app.post('assistant.stop', {}).catch(() => {}); await assistant.refresh(); } })
    : btn('发送', { icon: 'send', class: 'primary small', title: 'Ctrl+Enter', disabled: !!data.full.length, onclick: () => send(input.value) });
  const typing = document.activeElement === input;
  fill(el, scroll, h('div', { class: 'panel-foot' },
    open && !live ? btn(`处理 ${open} 条批注`, { icon: 'note', class: 'line', disabled: !!data.full.length, onclick: () => send(HANDLE) }) : null,
    h('div', { class: 'composer' }, input, h('div', { class: 'row' }, pickers(live), h('span', { class: 'grow' }), go)), bar));
  if (typing && !live) input.focus();
  scroll.scrollTop = bottom && !(choosing && !live) ? scroll.scrollHeight : top;
});
onEnter(input, () => send(input.value), { ctrl: true });
