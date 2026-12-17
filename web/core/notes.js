// What the panel shows of a note: what was said on it, the before/after block
// used when checking the AI's reply, and the controls for that check. Notes
// are written in notebox.js.

import { h, btn, toast, copyText, onEnter, details, RESULT_LABEL, day } from './ui.js';
import { makeCrop } from './crop.js';
import { draftsSaved } from './notebox.js';

export const lastReply = note => [...(note.thread || [])].reverse().find(t => t.role === 'agent') || null;

export function editPair(edit) {
  return h('div', { class: 'edit-pair' }, '把 ', h('del', {}, edit.old), ' 改成 ', h('ins', {}, edit.new));
}

/** What was said on a note. `brief`: only the latest exchange, earlier ones behind a line that opens. */
export function threadView(note, { brief = false } = {}) {
  if (!note.thread?.length) return null;
  let said = ''; // what the AI last said: sending back a finished change is a rejection, answering a question is not
  const turns = note.thread.map(t => {
    const reject = said === 'done' ? '你退回了' : '你的答复';
    said = t.result || said;
    const who = t.role === 'agent'
      ? `AI ${RESULT_LABEL[t.result] || ''}${t.version ? ` → ${t.version}` : ''}`
      : ({ accept: '你通过了', reject }[t.verdict] || '你');
    return h('div', { class: `turn ${t.role === 'agent' ? 'ai' : 'you'}` },
      h('div', { class: 'who' }, h('b', {}, who), [t.by, day(t.at)].filter(Boolean).join(' · ')),
      t.text && h('p', {}, t.text));
  });
  const earlier = brief ? turns.splice(0, Math.max(0, turns.length - 2)) : [];
  return h('div', { class: 'thread' },
    earlier.length ? details(`thread:${note.id}/${note.created}`, 'earlier', `之前的 ${earlier.length} 条往来`, earlier) : null,
    turns);
}

const crops = new Map(); // the same crop is asked for on every redraw

function cropOnce(url, anchor) {
  const key = `${url}|${Object.values(anchor).join(',')}`;
  if (!crops.has(key)) crops.set(key, makeCrop(url, anchor));
  return crops.get(key);
}

/** Before/after screenshots for a note the AI has answered. */
export function shots(app, note) {
  const reply = lastReply(note);
  const before = h('div', { class: 'shot' }, h('span', {}, `改前 · ${note.version}`));
  const after = h('div', { class: 'shot' }, h('span', {}, reply?.version ? `改后 · ${reply.version}` : '改后'));
  const fill = (holder, src, missing) => holder.append(src ? h('img', { src, alt: '' }) : h('div', { class: 'noprev' }, missing));

  if (note.crop) fill(before, app.noteFileUrl(note.crop));
  else cropOnce(app.previewUrl(app.version(note.version)), note.anchor).then(src => fill(before, src, '这个版本没有预览图'));

  const next = reply?.version && app.version(reply.version);
  if (!next) return h('div', { class: 'shots' }, before);
  cropOnce(app.previewUrl(next), note.anchor).then(src => fill(after, src, '新版本没有预览图，请点“并排看整图”'));
  return h('div', { class: 'shots' }, before, after);
}

// What the two buttons mean depends on what the AI said.
const VERDICT = {
  done: { close: '通过', back: '退回', hint: '哪里还不对？写一句再退回', need: '退回时请写一句原因，AI 才知道该怎么改。' },
  question: { close: '不用改了', back: '答复 AI', hint: '写下你的回答', need: '请先写下你的回答。' },
  disagree: { close: '同意，不改了', back: '坚持要改', hint: '坚持要改时写一句理由', need: '请写一句理由，AI 才知道你为什么坚持。' },
};

const unsent = new Map(); // replies being written, kept while the panel is redrawn: "figure/note/turn" -> text

/** Controls for a note the AI has answered: close it, or send it back with a comment.
    What is written belongs to sending back, so writing makes that the main button and
    the keyboard can only send back. A closed note can still be sent back. */
export function verdictControls(app, note, onDone) {
  const reply = lastReply(note);
  const words = VERDICT[reply?.result] || VERDICT.done;
  const closed = note.status === 'done';
  const key = `${app.projectId}/${app.figureId}/${note.id}/${note.thread.length}`;
  const reason = h('textarea', { class: 'reply', rows: 1, 'data-reply': key, value: unsent.get(key) || '', placeholder: words.hint, 'aria-label': words.hint, title: `Ctrl+Enter：${words.back}` });
  const close = closed ? null : btn(words.close, { icon: 'check', onclick: () => send(true) });
  const back = btn(words.back, { icon: 'undo', onclick: () => send(false) });

  async function send(accept) {
    const comment = reason.value.trim();
    if (!accept && !comment) { reason.focus(); return toast(words.need); }
    for (const b of [close, back]) if (b) b.disabled = true; // one click, one verdict
    try {
      await app.post('note.verdict', { id: note.id, accept, comment });
    } catch {
      return app.reload(); // already said why; show how the note stands now
    }
    unsent.delete(key);
    await app.reload();
    toast(accept ? `#${note.id.slice(1)} 已通过。想反悔，在最下面的“已通过”里可以再退回。` : `#${note.id.slice(1)} 已退回给 AI，在它的待处理列表里。`, accept ? 3600 : 2800);
    onDone?.();
  }
  const show = () => {
    const writing = !!reason.value.trim();
    const main = writing || (reply && reply.result !== 'done') ? back : close || back;
    for (const b of [close, back]) if (b) b.className = `btn ${b === main ? 'primary' : 'line'}`;
  };
  reason.addEventListener('input', () => { unsent.set(key, reason.value); show(); });
  onEnter(reason, () => send(false), { ctrl: true });
  show();
  return h('div', { class: 'verdict' }, reason, h('div', { class: 'row' }, close, back,
    !closed && reply?.version && btn('并排看整图', {
      icon: 'split', onclick: () => app.open({ v: reply.version, vs: note.version, at: Object.values(note.anchor).join(',') }),
    })));
}

/** Hand all drafts to the AI as one round. `quiet`: the board starts the AI itself right after. */
export async function submitRound(app, quiet = false) {
  await draftsSaved(); // the button may have been pressed with a note still open
  const result = await app.call('round.submit', {});
  if (!result.submitted) return toast('没有草稿可以提交。');
  if (!quiet) toast(`已提交 ${result.submitted} 条（第 ${result.round} 轮）。到你的 AI 工具里说一句“处理 FigLoop 批注”。`, 5200);
}

/** Copy the inbox as a prompt, for AI tools that cannot read the files themselves. */
export async function copyInbox(app) {
  const { text } = await app.get('inbox');
  if (await copyText(text)) toast('已复制。粘贴到任何 AI 工具里即可。');
}
