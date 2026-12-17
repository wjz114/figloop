// 风格 Skills: what the AI follows when it draws. Proposals distilled from notes
// wait at the top until the user decides; below are the three layers, most
// specific first (see figboard/rules.py). A switch speaks for this paper; the
// line under a rule then offers the same for all papers.

import { h, btn, fill, toast, openDialog } from '../core/ui.js';
import { distillDialog } from '../core/distill.js';
import { shareDialog, importDialog } from '../core/share.js';

const LAYERS = [
  ['paper', '项目 Skills', '只管这篇论文，例如某个概念固定用什么颜色、叫什么名字。'],
  ['me', '个人 Skills', '你的审美和习惯。你画任何一篇论文的图，AI 都会照着做。'],
  ['general', '通用 Skills', 'FigLoop 自带，什么风格的图都用得上。不同意哪一条，关掉就行，只影响你自己。'],
];
const SCOPE = { me: '所有论文（个人 Skills）', paper: '只这篇论文（项目 Skills）' };

export default {
  mount(el, app) {
    const box = h('div', { class: 'rules' });
    el.append(box);

    /** Write or change a rule. `save` receives { text, when, layer }. */
    function edit(title, rule, save) {
      const text = h('textarea', { value: rule.text || '', placeholder: '一句能照着做的话，例如：模块标题用深色底白字，不用浅色底。' });
      const when = h('input', { type: 'text', value: rule.when || '', placeholder: '可以不填。例如：有反馈回路的图' });
      const layer = h('select', {}, Object.entries(SCOPE).map(([id, label]) => h('option', { value: id, selected: id === rule.layer }, label)));
      const done = async () => {
        if (!text.value.trim()) { text.focus(); return toast('请写一句要求。'); }
        await save({ text: text.value, when: when.value, layer: layer.value });
        dlg.close();
      };
      const dlg = openDialog({
        title,
        body: [h('label', { class: 'field' }, '要 AI 怎么画', text), h('label', { class: 'field' }, '只适合哪类图', when), h('label', { class: 'field' }, '用在', layer)],
        actions: [btn('取消', { class: 'line', onclick: () => dlg.close() }), btn('保存', { class: 'primary', onclick: done })],
      });
      text.focus();
    }

    /** Links back to the notes a rule was learned from; notes of other projects have none. */
    function sources(rule) {
      const links = (rule.from || []).map(ref => {
        const [fid, nid] = ref.split(':');
        const fig = app.data.figures.find(f => f.id === fid);
        const note = fig?.notes.find(n => n.id === nid);
        return note && h('a', { href: app.hash({ figure: fid, v: note.version, note: nid }), title: note.comment }, `${fig.number ? `Figure ${fig.number}` : fig.label} #${nid.slice(1)}`);
      }).filter(Boolean);
      return links.length ? h('span', { class: 'meta' }, '来自批注 ', links.map((a, i) => [i ? '、' : '', a])) : null;
    }

    const body = rule => h('div', { class: 'rule-text' },
      h('p', {}, rule.when && h('span', { class: 'chip' }, rule.when), rule.text), sources(rule));

    const proposal = q => h('div', { class: 'rule proposal' }, body(q),
      h('div', { class: 'row' },
        btn(q.layer === 'me' ? '记下，所有论文都用' : '记下，只用在这篇论文', { icon: 'check', class: 'soft small', onclick: () => app.call('rule.decide', { id: q.id, accept: true }) }),
        btn('改一改再记', { class: 'small', onclick: () => edit('改一改再记', q, changes => app.call('rule.decide', { id: q.id, accept: true, ...changes })) }),
        btn('不要', { class: 'small', title: '以后也不再提这一条', onclick: () => app.call('rule.decide', { id: q.id, accept: false }) })));

    /** A switch for a rule, or for a whole layer by its name. */
    const toggle = (id, on, label, disabled) => h('input', {
      type: 'checkbox', role: 'switch', class: 'switch', id: `switch-${id}`, checked: on, disabled, 'aria-label': label,
      onchange: async ({ target }) => {
        try { await app.call('rule.switch', { id, off: !target.checked }); } catch { target.checked = !target.checked; }
        document.getElementById(`switch-${id}`)?.focus({ preventScroll: true }); // the page was drawn anew
      },
    });

    /** Which papers the state of a personal or general rule holds for. */
    function scope(rule) {
      const word = rule.off ? '停用' : '启用';
      if (!rule.here) return rule.off ? h('span', { class: 'scope' }, '所有论文都停用了') : null;
      return h('span', { class: 'scope' }, `只在这篇论文${word}`,
        h('button', { type: 'button', onclick: () => app.call('rule.switch', { id: rule.id, off: rule.off, everywhere: true }) }, `改成所有论文都${word}`));
    }

    const row = layer => rule => {
      const used = app.data.rules.groups[layer];
      return h('div', { class: `rule${rule.off || !used ? ' off' : ''}` },
        h('div', { class: 'rule-main' }, body(rule), layer !== 'paper' && used ? scope(rule) : null),
        h('div', { class: 'row' }, layer !== 'general' ? own(rule, layer) : null,
          toggle(rule.id, !rule.off, `使用这条：${rule.text}`, !used)));
    };

    const own = (rule, layer) => [
      btn('修改', { class: 'small', onclick: () => edit('修改这条 Skill', { ...rule, layer }, changes => app.call('rule.save', { id: rule.id, ...changes })) }),
      btn('删除', { class: 'small', onclick: async () => {
        await app.call('rule.drop', { id: rule.id });
        toast('已删除这条 Skill。');
      } }),
    ];

    function section([id, title, hint]) {
      const list = app.data.rules[id], used = app.data.rules.groups[id], on = list.filter(r => !r.off).length;
      return h('section', { id: `rules-${id}` },
        h('div', { class: 'rules-head' }, h('h2', {}, title),
          list.length ? h('label', { class: 'whole' }, !used ? '这篇论文不用这一组' : on === list.length ? `${on} 条都在用` : on ? `在用 ${on} / ${list.length} 条` : '都停用了', toggle(id, used, `这篇论文使用整组${title}`)) : null),
        h('p', { class: 'hint' }, hint),
        h('div', { class: 'group' }, list.length ? list.map(row(id)) : h('p', { class: 'none' }, '还没有。')));
    }

    function draw() {
      const rules = app.data.rules;
      fill(app.bar,
        btn('加一条', { icon: 'plus', class: 'line', onclick: () => edit('加一条 Skill', { layer: 'me' }, rule => app.call('rule.save', rule)) }),
        btn('从批注里提炼', { icon: 'search', class: 'line', title: '让 AI 从你通过、退回和要求保留的批注里找出习惯', onclick: () => distillDialog(app) }),
        btn('分享我的 Skills', { icon: 'send', class: 'line', title: '挑几条导出成文件，自己发给同学或 FigLoop 的维护者', onclick: () => shareDialog(app) }),
        btn('导入', { icon: 'in', class: 'line', title: '用同学分享的 Skills：选文件，勾选想要的几条', onclick: () => importDialog(app) }));
      fill(box,
        h('h1', {}, '风格 Skills'),
        h('p', { class: 'sub' }, '教 AI 按你的风格画图，画图和改图前它都会先读这一页。每条都能单独开关，关掉的它不会照做。互相冲突时，以靠上的为准；你当场说的话最优先。'),
        rules.proposals.length ? h('section', { id: 'rules-proposals' }, h('h2', {}, `等你确认（${rules.proposals.length}）`),
          h('p', { class: 'hint' }, 'AI 提议的，依据是你的批注和说过的要求。你点“记下”之前不会生效。'), rules.proposals.map(proposal)) : null,
        LAYERS.map(section));
    }
    draw();
    return { update: draw, route: draw };
  },
};
