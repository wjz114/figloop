// 印刷预览: the figure at the width it will have in the paper, next to body
// text of the usual size, with the lettering measured in points.
//
// The width belongs to the figure (`print_width` in figure.json, in mm), so
// the agent sees it too and can choose font sizes by it.

import { h, btn, fill, toast, openDialog, onEnter } from '../core/ui.js';
import { createViewer } from '../core/viewer.js';
import { captionParts } from '../core/caption.js';

const IN = 25.4;
// width of the figure, of the page's text block, its columns and the body size
const LAYOUTS = [
  { id: 'icml1', label: 'ICML 单栏（3.25 英寸）', width: 3.25, text: 6.75, cols: 2, gap: 0.25, body: 10 },
  { id: 'icml2', label: 'ICML 通栏（6.75 英寸）', width: 6.75, text: 6.75, cols: 2, gap: 0.25, body: 10 },
  { id: 'neurips', label: 'NeurIPS / ICLR（5.5 英寸）', width: 5.5, text: 5.5, cols: 1, gap: 0, body: 10 },
  { id: 'nature1', label: 'Nature 系列单栏（89 毫米）', width: 89 / IN, text: 183 / IN, cols: 2, gap: 5 / IN, body: 9 },
  { id: 'nature2', label: 'Nature 系列双栏（183 毫米）', width: 183 / IN, text: 183 / IN, cols: 2, gap: 5 / IN, body: 9 },
  { id: 'ieee1', label: 'IEEE 单栏（3.5 英寸）', width: 3.5, text: 7.16, cols: 2, gap: 0.16, body: 10 },
  { id: 'ieee2', label: 'IEEE 双栏（7.16 英寸）', width: 7.16, text: 7.16, cols: 2, gap: 0.16, body: 10 },
];
const SMALL = 6, TINY = 5;  // pt: below these, lettering is hard to read on paper
const ZOOMS = [1, 1.5, 2];
const FILLER = 'This is body text at the size used in the paper. Compare it with the lettering in the figure: labels should be easy to read without leaning in, and no label should look larger than this text. ';

export default {
  mount(el, app) {
    let version, viewer, zoom = 1, grey = false, shown = '';
    const desk = h('div', { class: 'print-desk' });
    const side = h('aside', { class: 'print-side' });
    el.append(h('div', { class: 'print' }, desk, side));

    /** The figure's layout: one of LAYOUTS, or a plain one-column page for any other width. */
    function layoutOf(fig) {
      const inches = fig.print_width / IN;
      if (!inches) return null;
      return LAYOUTS.find(l => Math.abs(l.width - inches) < 0.005)
        || { id: 'custom', width: inches, text: inches, cols: 1, gap: 0, body: 10 };
    }
    const setWidth = mm => app.call('figure.update', { patch: { print_width: mm } });

    function askWidth() {
      const current = app.figure.print_width;
      const input = h('input', { type: 'text', inputmode: 'decimal', value: current ? String(Math.round(current * 100) / 100) : '', placeholder: '例如 120' });
      const save = () => {
        const mm = Number(input.value);
        if (!(mm >= 10 && mm <= 1500)) { input.focus(); return toast('请填 10 到 1500 之间的数字。'); }
        dlg.close();
        setWidth(mm);
      };
      onEnter(input, save);
      const dlg = openDialog({
        title: '图在论文里的宽度',
        body: h('label', { class: 'field' }, '毫米（1 英寸 = 25.4 毫米）', input),
        actions: [btn('取消', { class: 'line', onclick: () => dlg.close() }), btn('保存', { class: 'primary', onclick: save })],
      });
      drawBar(layoutOf(app.figure)); // the list goes back to the current choice
      input.focus();
      input.select();
    }

    function drawBar(layout) {
      const list = app.versions();
      fill(app.bar,
        h('select', { 'aria-label': '版本', onchange: e => app.open({ view: 'print', v: e.target.value }) },
          list.map(v => h('option', { value: v.id, selected: v.id === version.id }, `${v.id} · ${v.name}${v.archived ? '（已归档）' : ''}`))),
        h('select', {
          'aria-label': '图在论文里的宽度',
          onchange: e => (e.target.value === 'custom' ? askWidth() : setWidth(LAYOUTS.find(l => l.id === e.target.value).width * IN)),
        },
          !layout && h('option', { value: '', selected: true, disabled: true }, '选择论文版面…'),
          LAYOUTS.map(l => h('option', { value: l.id, selected: layout?.id === l.id }, l.label)),
          h('option', { value: 'custom', selected: layout?.id === 'custom' }, layout?.id === 'custom' ? `自定义（${Math.round(app.figure.print_width * 10) / 10} 毫米）` : '自定义宽度…')),
        layout?.id === 'custom' && btn('改宽度', { class: 'small line', onclick: askWidth }),
        layout && h('div', { class: 'zooms', role: 'group', 'aria-label': '放大' }, ZOOMS.map(z => btn(`${z * 100}%`, {
          class: z === zoom ? 'on' : '', title: z === 1 ? '接近纸上的实际大小' : '放大看，图和正文一起放大', onclick: () => { zoom = z; draw(); },
        }))),
        layout && btn('黑白', { class: grey ? 'on' : 'line', title: '模拟黑白打印，看颜色去掉后还分不分得清', onclick: () => { grey = !grey; draw(); } }));
    }

    function drawSide(layout, sizes) {
      const [w, hgt] = version.size || [];
      const inches = layout.width;
      const facts = [h('p', {}, `印出来 ${(inches * 2.54).toFixed(1)}${w && hgt ? ` × ${(inches * 2.54 * hgt / w).toFixed(1)}` : ''} 厘米`)];
      if (version.kind === 'image') {
        const dpi = w ? Math.round(w / inches) : 0;
        return fill(side, h('h3', {}, '成图'), facts,
          dpi ? h('p', {}, `分辨率 ${dpi} dpi，`, h('b', { class: dpi < 300 ? 'bad' : 'good' }, dpi < 300 ? '低于常见要求的 300 dpi' : '够用')) : null,
          h('h3', {}, '文字大小'),
          h('p', { class: 'hint' }, '这一版是图片，量不出字号。请拿图里的字和旁边的正文比大小；登记 HTML 或 SVG 版本可以自动量。'));
      }
      const small = sizes.filter(t => t.pt < SMALL);
      const look = t => {
        viewer.drawMarks([{ id: 't', type: 'fix', status: 'open', anchor: t }]);
        desk.querySelector('.mark')?.scrollIntoView({ block: 'center', behavior: 'smooth' });
      };
      const line = t => h('button', { class: 'print-text', title: '点一下，在图上标出来', onclick: () => look(t) },
        h('b', { class: t.pt < TINY ? 'bad' : t.pt < SMALL ? 'warn' : '' }, `${t.pt.toFixed(1)} pt`), h('span', {}, t.text));
      fill(side, h('h3', {}, '成图'), facts,
        h('h3', {}, '文字大小'),
        !sizes.length ? h('p', { class: 'hint' }, '没有读到文字。文字可能已经转成路径，或者画在 canvas 里。')
          : [
            h('p', {}, small.length
              ? [h('b', { class: 'bad' }, `${small.length} 处小于 ${SMALL} pt`), `，共 ${sizes.length} 处文字`]
              : [h('b', { class: 'good' }, `都不小于 ${SMALL} pt`), `，共 ${sizes.length} 处文字`]),
            h('p', { class: 'hint' }, `正文是 ${layout.body} pt。在这个宽度下，图里的字号乘以 ${(inches * 72 / viewer.width).toFixed(3)} 就是印出来的 pt。`),
            h('div', { class: 'print-texts' }, (small.length ? small : sizes).slice(0, 60).map(line)),
            !small.length && sizes.length > 60 ? h('p', { class: 'hint' }, '只列出最小的 60 处。') : null,
          ]);
    }

    function draw() {
      const list = app.versions();
      version = app.version(app.params.v) || list.find(v => !v.archived) || list[0];
      const layout = layoutOf(app.figure);
      drawBar(layout);
      viewer?.destroy();
      viewer = null;
      if (!layout) {
        side.hidden = true;
        return fill(desk, h('div', { class: 'empty' }, h('h2', {}, '这张图在论文里多宽？'),
          h('p', {}, '选好后会按实际大小摆在正文旁边，并量出印出来太小的字。宽度记在这张图上，AI 改图时也会看到。'),
          h('div', { class: 'print-choices' }, LAYOUTS.map(l => btn(l.label, { class: 'line', onclick: () => setWidth(l.width * IN) })),
            btn('自定义宽度…', { class: 'line', onclick: askWidth }))));
      }
      side.hidden = false;
      const px = inches => inches * 96 * zoom + 'px'; // 96 CSS px to the inch
      const size = version.size || [1600, 900];
      const host = h('div', { class: 'print-figure', style: { width: px(layout.width), height: px(layout.width * size[1] / size[0]) } });
      const caption = h('p', { class: 'print-caption', style: { width: px(layout.width) } }, version.caption ? captionParts(app.figure, version.caption)
        : [h('i', {}, `Figure ${app.figure.number || 'X'}.`), ' Caption text, usually one point smaller than the body.']);
      const single = layout.cols > 1 && layout.width < layout.text * 0.75; // the figure sits inside the first column
      const text = h('div', { class: 'print-body', style: { columnCount: layout.cols, columnGap: px(layout.gap) } },
        single ? [host, caption] : null, h('p', {}, FILLER.repeat(layout.cols * (single ? 7 : 4))));
      fill(desk, h('div', {
        class: `print-page${grey ? ' grey' : ''}`,
        style: { width: `calc(${px(layout.text)} + ${px(1.2)})`, padding: px(0.6), fontSize: layout.body * 96 / 72 * zoom + 'px' },
      }, single ? null : [host, caption], text));
      viewer = createViewer(host, { app, version, pad: 0 });
      const mine = viewer;
      fill(side, h('p', { class: 'hint' }, '正在量文字大小……'));
      viewer.ready.then(() => {
        if (mine !== viewer) return; // redrawn meanwhile
        const scale = layout.width * 72 / viewer.width;
        drawSide(layout, viewer.textSizes().map(t => ({ ...t, pt: t.px * scale })).sort((a, b) => a.pt - b.pt));
      });
      shown = key();
    }

    const key = () => `${app.figureId}|${version.id}|${app.figure.print_width}|${version.caption || ''}`;
    draw();
    return {
      route: draw,
      update() { // another file changed: keep the page as it is unless this figure's did
        const list = app.versions();
        version = app.version(app.params.v) || list.find(v => !v.archived) || list[0];
        if (key() !== shown) draw();
      },
      unmount() { viewer?.destroy(); },
    };
  },
};
