// "分享我的 Skills": the user picks rules and gets a small file to send to a
// colleague, who takes it in with "导入", or to whoever maintains FigLoop
// (`figboard collect` reads it). Nothing is uploaded, nothing is ticked in
// advance, and the dialog shows the file itself. Only the text leaves: no
// project, note, figure or date of a rule.
//
// "导入" is the way back in. Every Skill is an instruction the AI will follow,
// so the reader sees each one in full and ticks it; nothing is taken unseen.

import { h, btn, fill, openDialog, copyText, toast } from './ui.js';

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
    h('p', { class: 'hint' }, '导出一个小文件，由你自己发出去，不会自动上传。同学收到后点“导入”就能用；发给 FigLoop 的维护者，可以帮着改进通用 Skills。文件里只有你勾选的文字和自己填的信息，不含论文名、图和批注。'),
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
    h('p', { class: 'hint' }, `发给维护者以后想撤回，把编号 ${id} 告诉对方。已经写进公开版本的内容没法完全抹掉。`));
  const dlg = openDialog({ title: '分享我的 Skills', body, actions: [copy, save] });
  write();
}

const tidy = text => String(text ?? '').replace(/\s+/g, ' ').trim(); // as rules.py stores it

/** What somebody shared, or null if this is not such a file. */
function read(text) {
  try {
    const data = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)); // a chat may add words around it
    if (data.kind !== KIND || !Array.isArray(data.rules)) return null;
    const rules = data.rules.map(r => ({ text: tidy(r?.text), when: tidy(r?.when) })).filter(r => r.text);
    return { from: [data.name, data.venue, data.field].map(tidy).filter(Boolean).join(' · '), rules };
  } catch { return null; }
}

export function importDialog(app) {
  const file = h('input', { type: 'file', accept: '.json,application/json', hidden: true, onchange: async () => {
    if (file.files[0]) show(await file.files[0].text());
    file.value = ''; // so that the same file can be chosen again
  } });
  const paste = h('textarea', { rows: 3, placeholder: '也可以把对方发来的内容粘贴到这里', 'aria-label': '粘贴对方发来的内容', oninput: () => { show(paste.value); } });
  const scope = h('select', {}, h('option', { value: 'me' }, '所有论文（个人 Skills）'), h('option', { value: 'paper' }, '只这篇论文（项目 Skills）'));
  const found = h('div', { class: 'share' });
  let picks = [];
  const save = btn('记下勾选的', { class: 'primary', disabled: true, onclick: take });
  const count = () => {
    const n = picks.filter(p => p.on.checked).length;
    save.disabled = !n;
    save.textContent = n ? `记下 ${n} 条` : '记下勾选的';
  };

  function show(text) {
    const data = read(text);
    picks = [];
    if (!text.trim()) { fill(found); return count(); }
    if (!data?.rules.length) {
      fill(found, h('p', { class: 'problem', role: 'alert' }, data ? '这个文件里没有 Skills。' : '读不出来。要的是在 FigLoop 里点“分享我的 Skills”得到的文件或内容。'));
      return count();
    }
    const { paper, me, general } = app.data.rules;
    const have = new Set([...paper, ...me, ...general].map(r => r.text));
    const rows = data.rules.map(rule => {
      const known = have.has(rule.text);
      const on = h('input', { type: 'checkbox', disabled: known });
      if (!known) picks.push({ rule, on });
      have.add(rule.text); // the same one twice in the file
      return h('div', { class: 'share-rule' }, h('label', {}, on, h('span', {}, rule.when && h('span', { class: 'chip' }, rule.when), rule.text, known && h('small', {}, '已经有了'))));
    });
    fill(found,
      h('div', { class: 'found' }, h('h3', {}, `${data.rules.length} 条 Skills`), data.from && h('span', { class: 'hint' }, `来自 ${data.from}`),
        picks.length > 1 && btn('全选', { class: 'small', onclick: () => { const all = picks.every(p => p.on.checked); picks.forEach(p => { p.on.checked = !all; }); count(); } })),
      rows,
      picks.length ? h('p', { class: 'hint' }, '记下后，AI 画图和改图前都会照着做。请看一遍再勾选。') : null,
      picks.length ? h('label', { class: 'field' }, '用在', scope) : null);
    count();
  }

  async function take() {
    save.disabled = true;
    const ids = [], project = app.projectId; // undo belongs to this one, wherever the user is by then
    try {
      for (const { rule } of picks.filter(p => p.on.checked)) ids.push((await app.post('rule.save', { ...rule, layer: scope.value, project })).id);
      dlg.close();
    } catch { count(); } // app.post has said what went wrong
    await app.reload();
    if (ids.length) toast(`${ids.length} 条已记到${scope.value === 'me' ? '个人' : '项目'} Skills。`, 6000, async () => {
      for (const id of ids) await app.post('rule.drop', { id, project });
      await app.reload();
      toast('已撤销导入。');
    });
  }

  const body = h('div', { class: 'share', onchange: count },
    h('p', { class: 'hint' }, '同学在 FigLoop 里点“分享我的 Skills”，会得到一个 figboard-rules 开头的文件。选中它，再勾选你想要的。'),
    h('div', {}, btn('选择文件', { icon: 'folder', class: 'line', onclick: () => file.click() }), file),
    paste, found);
  const dlg = openDialog({ title: '导入 Skills', body, actions: [btn('取消', { class: 'line', onclick: () => dlg.close() }), save] });
}
