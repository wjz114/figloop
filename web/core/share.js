// "分享我的 Skills": the user picks rules and gets a small file to send to
// whoever maintains FigLoop (`figboard collect` reads it). Nothing is
// uploaded, nothing is ticked in advance, and the dialog shows the file itself.
// Only the text leaves: no project, note, figure or date of a rule.

import { h, btn, openDialog, copyText, toast } from './ui.js';

const KIND = 'figboard-rules';

export function shareDialog(app) {
  const { me, general } = app.data.rules;
  const off = general.filter(r => r.off !== r.here); // switched off for every paper, not just this one
  const id = (app.prefs.shareId ||= crypto.randomUUID().slice(0, 8)); // lets a newer file replace this one, or be taken back
  app.savePrefs();

  const picks = me.map(rule => ({
    rule,
    on: h('input', { type: 'checkbox', 'aria-label': `分享：${rule.text}` }),
    text: h('textarea', { rows: 2, value: rule.text, 'aria-label': '分享出去的文字' }),
  }));
  const withOff = h('input', { type: 'checkbox' });
  const input = placeholder => h('input', { type: 'text', placeholder });
  const name = input('可以不填，不填就是匿名');
  const venue = input('可以不填。例如：ICML、Nature 子刊');
  const field = input('可以不填。例如：脑机接口、计算机视觉');
  const preview = h('pre', { class: 'share-preview' });

  const build = () => {
    const file = { kind: KIND, id, date: new Date().toISOString() };
    for (const [key, el] of Object.entries({ name, venue, field })) if (el.value.trim()) file[key] = el.value.trim();
    file.rules = picks.filter(p => p.on.checked && p.text.value.trim())
      .map(p => ({ text: p.text.value.trim(), ...(p.rule.when ? { when: p.rule.when } : {}) }));
    if (withOff.checked) file.off = off.map(r => r.id);
    return file;
  };
  const text = () => JSON.stringify(build(), null, 2);
  const empty = () => !build().rules.length && !withOff.checked;
  const save = btn('保存成文件', { class: 'primary', onclick: () => {
    const url = URL.createObjectURL(new Blob([text()], { type: 'application/json' }));
    h('a', { href: url, download: `${KIND}-${id}.json` }).click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    dlg.close();
    toast('已保存到浏览器的下载文件夹。发不发、发给谁，由你决定。', 5000);
  } });
  const copy = btn('复制内容', { class: 'line', onclick: async () => { if (await copyText(text())) toast('已复制。'); } });
  const write = () => {
    for (const p of picks) p.text.hidden = !p.on.checked;
    save.disabled = copy.disabled = empty();
    preview.textContent = empty() ? '还没有勾选。' : text();
  };

  const body = h('div', { class: 'share', oninput: write, onchange: write },
    h('p', { class: 'hint' }, '导出一个小文件，由你自己发给 FigLoop 的维护者，不会自动上传，只用来改进通用 Skills。文件里只有你勾选的文字和自己填的信息，不含论文名、图和批注。'),
    h('h3', {}, '分享哪几条'),
    picks.length
      ? picks.map(p => h('div', { class: 'share-rule' }, h('label', {}, p.on, h('span', {}, p.rule.text)), p.text))
      : h('p', { class: 'hint' }, '“个人 Skills”还是空的。'),
    picks.length ? h('p', { class: 'hint' }, '勾选后可以改字。请看一眼有没有带出还没发表的名词。') : null,
    off.length ? h('label', { class: 'share-off' }, withOff, `告诉维护者我在所有论文里停用了 ${off.length} 条通用 Skills`) : null,
    h('h3', {}, '关于你'),
    h('label', { class: 'field' }, '署名', name),
    h('label', { class: 'field' }, '投稿去向', venue),
    h('label', { class: 'field' }, '研究方向', field),
    h('h3', {}, '文件内容'), preview,
    h('p', { class: 'hint' }, `想撤回时，把编号 ${id} 告诉维护者。已经写进公开版本的内容没法完全抹掉。`));
  const dlg = openDialog({ title: '分享我的 Skills', body, actions: [copy, save] });
  write();
}
