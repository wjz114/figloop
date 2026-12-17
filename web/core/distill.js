// Learning rules from notes is the AI tool's job: it watches for habits while it
// works through a round. The board shows what it proposes, and hands over the
// sentence to say when the user wants all notes looked through.

import { h, btn, icon, openDialog, copyText, toast } from './ui.js';

export function distillDialog(app) {
  const { settled } = app.data.rules;
  const prompt = h('textarea', { class: 'prompt', readonly: true, rows: 2,
    value: `从 FigLoop 批注里提炼我的画图习惯，提议到画板的“风格 Skills”（项目 ${app.projectId}）。` });
  const dlg = openDialog({
    title: '从批注里提炼 Skills',
    body: [
      h('p', {}, settled
        ? `上次提炼之后，又有 ${settled} 条批注定下来了。把下面这句话发给你的 AI 工具，它会从里面找出你的习惯。`
        : '上次提炼之后还没有新定下来的批注。先批几处图，通过或退回之后再来。'),
      settled ? prompt : null,
      settled ? h('p', { class: 'hint' }, 'AI 只提议，最多 3 条。你在“风格 Skills”里点“记下”才会生效。') : null,
    ],
    actions: settled ? [btn('复制', { icon: 'copy', class: 'primary', onclick: async () => {
      dlg.close();
      if (await copyText(prompt.value)) toast('已复制，粘贴到你的 AI 工具里。', 4000);
    } })] : [btn('知道了', { class: 'primary', onclick: () => dlg.close() })],
  });
}

/** In the notes panel: the AI noticed a habit and waits for an answer. */
export function proposalHint(app) {
  const waiting = app.data.rules.proposals;
  if (!waiting.length) return null;
  return h('button', { type: 'button', class: 'nudge', title: '打开“风格 Skills”', onclick: () => app.open({ view: 'rules' }) },
    h('span', {}, waiting.length === 1 ? `AI 注意到一个习惯：${waiting[0].text}` : `AI 提议了 ${waiting.length} 条 Skills，去确认`), icon('right', 14));
}
