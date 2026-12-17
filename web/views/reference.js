// A reference: a page, picture or PDF the user looks at while drawing.
// References belong to the project, not to a figure, and take no notes.

import { h, btn, icon, fill } from '../core/ui.js';
import { startDialog, stepStrip } from '../core/start.js';

// Inside srcdoc a link like "#part-2" would load the board's own address, so
// links within the page scroll to their target instead.
const JUMPS = `<script>document.addEventListener('click', e => {
  const a = e.target.closest && e.target.closest('a[href^="#"]');
  if (!a) return;
  e.preventDefault();
  const id = decodeURIComponent(a.getAttribute('href').slice(1));
  const to = document.getElementById(id) || document.getElementsByName(id)[0];
  if (to) to.scrollIntoView(); else if (!id) scrollTo(0, 0);
});<\/script>`;

/** A saved web page. It may run its own scripts, but the sandbox keeps it away
 *  from the board. The text is passed in with srcdoc because some embedded
 *  browsers refuse to load an address into a sandboxed frame. */
function page(url, title) {
  const frame = h('iframe', { class: 'ref-page', title, sandbox: 'allow-scripts allow-popups allow-popups-to-escape-sandbox' });
  fetch(url)
    .then(r => { if (!r.ok) throw new Error(); return r.text(); })
    .then(text => { frame.srcdoc = text + JUMPS; })
    .catch(() => frame.replaceWith(h('div', { class: 'empty' }, h('h2', {}, '读不到这一份的文件'))));
  return frame;
}

export default {
  mount(el, app) {
    function draw() {
      const refs = app.project?.references || [];
      const ref = app.params.ref ? refs.find(r => r.id === app.params.ref) : refs[0];
      if (!ref && !refs.length) { // nothing collected yet: say what this is for
        fill(app.bar);
        fill(el, h('div', { class: 'start' },
          h('h2', {}, '灵感库'),
          h('p', { class: 'about' }, '收着同类论文的好图和读图笔记，画之前先翻一翻。', h('br'), '自己看到喜欢的图，对 AI 工具说“把这张图放进 FigLoop 灵感库”。'),
          h('section', {},
            h('h3', {}, '让 AI 帮你找'),
            stepStrip(),
            btn('找参考图', { icon: 'search', class: 'primary', onclick: () => startDialog(app, app.project, app.figure) }))));
        return;
      }
      if (!ref) {
        fill(app.bar);
        fill(el, h('div', { class: 'empty' }, h('h2', {}, '灵感库里找不到这一份')));
        return;
      }
      const url = `/files/${encodeURIComponent(app.projectId)}/references/${encodeURIComponent(ref.id)}/${ref.entry}`;
      const type = ref.entry.split('.').pop();
      fill(app.bar,
        h('b', { class: 'ref-title' }, ref.title),
        ref.note && h('span', { class: 'sub ref-note', title: ref.note }, ref.note),
        h('a', { class: 'btn line', href: url, target: '_blank', rel: 'noopener', title: '在新标签页打开' }, icon('out'), '单独打开'));
      fill(el, type === 'html'
        ? page(url, ref.title)
        : type === 'pdf'
          ? h('iframe', { class: 'ref-page', src: url, title: ref.title })
          : h('div', { class: 'ref-picture' }, h('img', { src: url, alt: ref.title })));
    }
    draw();
    const key = () => `${app.params.ref} ${(app.project?.references || []).find(r => r.id === app.params.ref)?.updated || ''}`;
    let shown = key();
    return {
      route() { shown = key(); draw(); },
      update() { if (shown !== key()) { shown = key(); draw(); } }, // a poll must not reload a page being read
    };
  },
};
