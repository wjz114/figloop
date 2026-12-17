// "Start from references": tells a new user that the AI can do this, collects
// what it needs to know, and hands over one sentence to say to the AI tool.
// The work itself follows agents/figboard/new-figure.md.

import { h, btn, openDialog, copyText, toast } from './ui.js';

const STEPS = [
  ['确认要求', 'AI 先读论文，把要求填好给你改'],
  ['检索', '找 5 到 8 张同类的好图，逐张看过'],
  ['规划', '借什么、避开什么，给出两三个布局方向'],
  ['出参考页', '原图加读图笔记，放进左侧“灵感库”'],
];

export const stepStrip = () => h('ol', { class: 'steps' }, STEPS.map(([name, text]) =>
  h('li', { title: text }, h('b', {}, name), h('span', {}, text))));

export function startDialog(app, project, fig = null) {
  const input = placeholder => h('input', { type: 'text', placeholder });
  const figures = project.figures.filter(f => !f.archived);
  const which = h('select', {}, figures.map(f => h('option', { value: f.label, selected: f.id === fig?.id }, f.label)),
    h('option', { value: '', selected: !fig }, figures.length ? '还没建的新图' : '一张新图'));
  const message = input('例如：两层循环各自什么时候触发');
  const scope = input('例如：近三年 NeurIPS、ICML 的框架图；Nature 子刊');
  const taste = input('例如：喜欢某篇论文的 Figure 1；不要卡通图标');
  const prompt = h('textarea', { class: 'prompt', readonly: true, rows: 5 });

  const write = () => {
    const known = [
      message.value.trim() && `要讲清的是：${message.value.trim()}`,
      scope.value.trim() && `参考范围：${scope.value.trim()}`,
      taste.value.trim() && `喜欢和不要：${taste.value.trim()}`,
    ].filter(Boolean);
    prompt.value = [
      `用 FigLoop 给${which.value ? `「${which.value}」` : '一张新图'}做一页参考页（项目 ${project.id}）。`,
      '按“确认要求、检索、规划、出参考页”四步走，要求先和我确认，再开始检索。',
      ...known,
    ].join('\n');
  };
  for (const el of [which, message, scope, taste]) el.addEventListener('input', write);
  write();

  const dlg = openDialog({
    title: '从参考图开始',
    body: [
      stepStrip(),
      h('label', { class: 'field' }, '给哪张图', which),
      h('label', { class: 'field' }, '这张图要讲清什么（可以不填）', message),
      h('label', { class: 'field' }, '参考哪些论文（可以不填）', scope),
      h('label', { class: 'field' }, '喜欢的和不想要的（可以不填）', taste),
      h('label', { class: 'field' }, '把这段话发给你的 AI 工具', prompt),
      h('p', { class: 'hint' }, '没填的，AI 会读论文后给出建议，再向你确认。'),
    ],
    actions: [
      btn('取消', { class: 'line', onclick: () => dlg.close() }),
      app.assistant.on && fig?.id === app.figureId ? btn('在画板里开始', {
        class: 'primary', icon: 'send',
        onclick: () => { dlg.close(); app.setTab('ai'); app.assistant.say(prompt.value); },
      }) : null,
      btn('复制', {
        class: app.assistant.on ? 'line' : 'primary', icon: 'copy',
        onclick: async () => {
          if (await copyText(prompt.value)) { dlg.close(); toast('已复制。到你的 AI 工具里粘贴发送，做好后会出现在左侧“灵感库”。', 5200); }
        },
      }),
    ],
  });
  message.focus();
}
