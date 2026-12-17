// Dialogs for what the user can change about a figure (number, title, archive)
// and about a version (name, main change, caption, direction).

import { h, btn, toast, openDialog, onEnter } from './ui.js';
import { api } from './api.js';

/** Put a figure away or bring it back, with one click to undo. */
export async function archiveFigure(app, fig, on = !fig.archived) {
  const wasHere = fig.id === app.figureId;
  await app.post('figure.update', { figure: fig.id, patch: { archived: on } });
  await app.reload();
  const next = app.project.figures.find(f => !f.archived);
  if (on && next && wasHere) app.open({ figure: next.id }); // do not stay on what was just put away
  toast(on ? `${fig.label} 已归档，文件都还在。` : `${fig.label} 已取消归档。`, 6000, on ? async () => { await archiveFigure(app, fig, false); if (wasHere) app.open({ figure: fig.id }); } : null);
}

/** The same for a whole project. */
export async function archiveProject(app, project, on = !project.archived) {
  const wasHere = project.id === app.projectId;
  await app.post('project.archive', { project: project.id, archived: on });
  await app.reload();
  const next = app.tree.find(p => !p.archived);
  if (on && next && wasHere) app.open({ project: next.id });
  toast(on ? `“${project.title}”已归档，文件都还在。点左上角的项目名可以找回。` : `“${project.title}”已取消归档。`, 6000, on ? async () => { await archiveProject(app, project, false); if (wasHere) app.open({ project: project.id }); } : null);
}

/** fig: an existing figure, or null to create one in the project. */
export function figureDialog(app, projectId, fig = null) {
  const number = h('input', { type: 'text', value: fig?.number || '', placeholder: '例如 2、S1。海报或草图可以留空' });
  const title = h('input', { type: 'text', value: fig?.title || '', placeholder: '例如 方法总览' });
  const send = async (action, body) => {
    try {
      return await api.post(action, { project: projectId, ...body });
    } catch (err) {
      toast(err.message, 5000);
      throw err;
    }
  };

  const save = async () => {
    if (!number.value.trim() && !title.value.trim()) { number.focus(); return toast('请至少填 Figure 编号或标题。'); }
    dlg.close();
    if (fig) {
      await send('figure.update', { figure: fig.id, patch: { number: number.value, title: title.value } });
      await app.reload();
    } else {
      const made = await send('figure.create', { number: number.value, title: title.value });
      await app.reload();
      app.open({ project: projectId, figure: made.id });
    }
  };
  const archive = () => { dlg.close(); archiveFigure(app, fig); };
  for (const input of [number, title]) onEnter(input, save);

  const dlg = openDialog({
    title: fig ? '图的设置' : '新建图',
    body: [
      h('label', { class: 'field' }, 'Figure 编号', number),
      h('label', { class: 'field' }, '标题', title),
      h('p', { class: 'hint' }, fig
        ? '左侧按 Figure 编号排序。论文里图的顺序变了，在这里改编号即可。'
        : '建好后，对你的 AI 工具说“把这张图放进 FigLoop”。'),
    ],
    actions: [
      fig && btn(fig.archived ? '取消归档' : '归档', { icon: 'archive', class: 'line', title: '收起这张图，不删除任何文件', onclick: archive }),
      btn('取消', { class: 'line', onclick: () => dlg.close() }),
      btn(fig ? '保存' : '新建', { class: 'primary', onclick: save }),
    ].filter(Boolean),
  });
  number.focus();
}

/** Edit a version's name, main change, direction and caption. The snapshot itself never changes. at: the field to start in. */
export function versionDialog(app, version, at = 'name') {
  const directions = [...new Set(app.versions().map(v => v.group).filter(Boolean))];
  const name = h('input', { type: 'text', value: version.name });
  const summary = h('textarea', { value: version.summary || '', placeholder: '一句话：这一版改了什么' });
  const group = h('input', { type: 'text', value: version.group || '', list: 'directions', placeholder: '例如 布局草图、整图试稿' });
  const caption = h('textarea', { class: 'long', value: version.caption || '', placeholder: '论文里的图注，显示在图的下面。可以直接粘贴 LaTeX 里 \\caption 的内容' });
  const save = async () => {
    if (!name.value.trim()) { name.focus(); return toast('名称不能为空。'); }
    dlg.close();
    await app.call('version.update', { id: version.id, patch: { name: name.value, summary: summary.value, group: group.value, caption: caption.value } });
  };
  for (const input of [name, group]) onEnter(input, save);
  const dlg = openDialog({
    title: `版本信息 · ${version.id}`,
    body: [
      h('label', { class: 'field' }, '名称', name),
      h('label', { class: 'field' }, '主要改动', summary),
      h('label', { class: 'field' }, '图注', caption),
      h('label', { class: 'field' }, '方向', group, h('datalist', { id: 'directions' }, directions.map(d => h('option', { value: d })))),
      h('p', { class: 'hint' }, '“画布模式”把同一个方向的版本排在一行。AI 改图时，新版本默认沿用上一版的方向；这里可以改到别的方向，或者写一个新的。'),
    ],
    actions: [btn('取消', { class: 'line', onclick: () => dlg.close() }), btn('保存', { class: 'primary', onclick: save })],
  });
  ({ name, caption })[at].focus();
}
