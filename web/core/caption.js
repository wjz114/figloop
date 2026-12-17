// Captions. A version can carry the caption it has in the paper; it is shown
// under the figure, and in 印刷预览 at its real size.
//
// The text is kept as it was given, usually copied from the paper, so both
// LaTeX (\textbf, \emph, $x_i$) and Markdown (**bold**, *italic*) are read here.
// This is not a TeX engine: what it does not know, it shows as plain text.

import { h } from './ui.js';

const SYMBOLS = {
  alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ϵ', varepsilon: 'ε', zeta: 'ζ', eta: 'η', theta: 'θ', iota: 'ι', kappa: 'κ', lambda: 'λ',
  mu: 'μ', nu: 'ν', xi: 'ξ', pi: 'π', rho: 'ρ', sigma: 'σ', tau: 'τ', phi: 'ϕ', varphi: 'φ', chi: 'χ', psi: 'ψ', omega: 'ω',
  Gamma: 'Γ', Delta: 'Δ', Theta: 'Θ', Lambda: 'Λ', Xi: 'Ξ', Pi: 'Π', Sigma: 'Σ', Phi: 'Φ', Psi: 'Ψ', Omega: 'Ω',
  times: ' × ', cdot: '·', pm: ' ± ', mp: ' ∓ ', le: ' ≤ ', leq: ' ≤ ', ge: ' ≥ ', geq: ' ≥ ', neq: ' ≠ ', ne: ' ≠ ', approx: ' ≈ ', sim: ' ∼ ', ll: ' ≪ ', gg: ' ≫ ',
  to: ' → ', rightarrow: ' → ', leftarrow: ' ← ', leftrightarrow: ' ↔ ', Rightarrow: ' ⇒ ', uparrow: '↑', downarrow: '↓', in: ' ∈ ', infty: '∞', sum: '∑', prod: '∏',
  partial: '∂', nabla: '∇', ell: 'ℓ', dagger: '†', ddagger: '‡', circ: '∘', degree: '°', ldots: '…', dots: '…', cdots: '⋯', prime: '′', quad: '  ', qquad: '   ', S: '§',
};
const STYLES = { textbf: 'b', mathbf: 'b', boldsymbol: 'b', emph: 'i', textit: 'i', mathit: 'i', texttt: 'code', mathrm: 'span', text: 'span', textrm: 'span', operatorname: 'span' };
const SILENT = new Set(['label', 'vspace', 'hspace', 'vskip']); // these take their argument with them

/** The end of the group that opens at `at`: index of its closing brace, or the end of the text. */
function closing(text, at) {
  for (let i = at, depth = 0; i < text.length; i++) {
    if (text[i] === '\\') i++;
    else if (text[i] === '{') depth++;
    else if (text[i] === '}' && --depth === 0) return i;
  }
  return text.length;
}

function read(text, math = false) {
  const out = [];
  const add = node => {
    if (typeof node === 'string' && typeof out[out.length - 1] === 'string') out[out.length - 1] += node;
    else out.push(node);
  };
  /** What follows at `i`: a group in braces, a command, or one character. Returns [content, next index]. */
  const argument = i => {
    if (text[i] === '{') { const end = closing(text, i); return [text.slice(i + 1, end), end + 1]; }
    const word = /^\\[A-Za-z]+/.exec(text.slice(i));
    return word ? [word[0], i + word[0].length] : [text[i] || '', i + 1];
  };

  for (let i = 0; i < text.length;) {
    const rest = text.slice(i), c = text[i];
    let m;
    if ((m = /^\\([A-Za-z]+)\*?(\[[^\]]*\])?/.exec(rest))) {
      const name = m[1], next = i + m[0].length;
      const open = next + /^\s*/.exec(text.slice(next))[0].length;
      if (STYLES[name] && text[open] === '{') {
        const [inner, after] = argument(open);
        add(h(STYLES[name], { class: name.startsWith('math') || name === 'text' ? 'up' : null }, read(inner, math && STYLES[name] !== 'span')));
        i = after;
      } else if (SILENT.has(name) && text[open] === '{') i = argument(open)[1];
      else if (SYMBOLS[name]) { add(SYMBOLS[name]); i = next + (math ? 0 : /^ ?/.exec(text.slice(next))[0].length); }
      else i = open; // \caption, \cref and the like: keep only what is in their braces
    } else if ((m = /^\\([%&_#${}])/.exec(rest))) { add(m[1]); i += 2; }
    else if ((m = /^\\[,;:! ]/.exec(rest))) { add(m[0] === '\\!' ? '' : '\u2009'); i += 2; }
    else if (rest.startsWith('\\\\')) { add(h('br')); i += 2; }
    else if (c === '{' || c === '}') i++;
    else if (math && (c === '_' || c === '^')) {
      const [inner, after] = argument(i + 1);
      add(h(c === '_' ? 'sub' : 'sup', {}, read(inner, true)));
      i = after;
    } else if (math) {
      if (/[A-Za-z]/.test(c)) add(h('i', {}, c));
      else if (/[=<>]/.test(c)) add(` ${c} `);
      else if (c !== ' ') add(c === '-' ? '−' : c);
      i++;
    } else if ((m = /^\$([^$]+)\$/.exec(rest))) { add(h('span', { class: 'math' }, read(m[1], true))); i += m[0].length; }
    else if ((m = /^\*\*(?=\S)([^]+?)\*\*/.exec(rest))) { add(h('b', {}, read(m[1]))); i += m[0].length; }
    else if ((m = /^\*(?=[^\s*])([^*]*[^\s*])\*/.exec(rest))) { add(h('i', {}, read(m[1]))); i += m[0].length; }
    else if ((m = /^(---|--|``|''|~)/.exec(rest))) { add({ '---': '—', '--': '–', '``': '“', "''": '”', '~': '\u00a0' }[m[1]]); i += m[1].length; }
    else { add(c); i++; }
  }
  return out;
}

/** A caption as elements, with "Figure 2." in front unless it already says so. */
export function captionParts(fig, text) {
  const clean = text.replace(/\s+/g, ' ').trim();
  const named = /^(\\caption\{|\\textbf\{|\*\*)*\s*(fig(ure)?\b|图\s*[\dS])/i.test(clean);
  return [named || !fig.number ? null : h('b', { class: 'fig-no' }, `Figure ${fig.number}. `), read(clean)];
}

const FEW = 3, GAP = 14;

/** The caption below a figure in the viewer. It takes the free space there; when
    there is none it shows its first lines, so that the figure stays large. */
export function captionBelow(app, version, edit) {
  let open = false, text = null;
  const words = h('p', {});
  const more = h('button', { type: 'button', onclick: () => { open = !open; box.changed(); } });
  const el = h('div', { class: 'caption' }, words, h('span', { class: 'caption-tools' }, more,
    edit && h('button', { type: 'button', class: 'edit', onclick: () => edit() }, '改图注')));
  for (const type of ['pointerdown', 'dblclick', 'click']) el.addEventListener(type, e => e.stopPropagation()); // it can be selected and copied
  el.addEventListener('wheel', e => { if (words.scrollHeight > words.clientHeight + 1 && !words.classList.contains('cut')) e.stopPropagation(); });

  const box = {
    el,
    changed: () => {}, // set by the viewer: lay out again
    /** Show `next` instead; true if that is a change. */
    set(next = '') {
      if (next === text) return false;
      text = next;
      el.hidden = !text;
      words.replaceChildren(...captionParts(app.figure, text).flat(Infinity).filter(Boolean));
      return true;
    },
    /** Fit into `room` px below and including a figure of this ratio, at most `wide` px wide. Returns the height it has, with its gap.
        fixed: the figure leaves this much room, no more and no less; a longer caption scrolls. */
    fit(wide, room, ratio, fixed = 0) {
      if (!text || room < 160) { el.hidden = true; return 0; }
      el.hidden = false;
      let width = Math.min(wide, (room - fixed) * ratio), taken = 0;
      for (let pass = 0; pass < (fixed ? 1 : 2); pass++) { // making room makes the figure smaller, and the caption with it
        el.style.width = Math.max(width, Math.min(wide, 460)) + 'px';
        words.style.maxHeight = 'none';
        words.classList.remove('cut');
        const line = parseFloat(getComputedStyle(words).lineHeight), full = words.scrollHeight;
        const spare = room - width / ratio - GAP;
        const most = Math.min(full, fixed ? spare : Math.max(spare, open ? room * 0.45 : FEW * line));
        const cut = most < full - 1, scrolls = fixed || open;
        const height = cut ? Math.floor(most / line) * line : full;
        more.hidden = fixed || (!cut && !open);
        more.textContent = open ? '收起' : '展开图注';
        words.style.maxHeight = height + 'px';
        words.classList.toggle('cut', cut && !scrolls);
        words.style.webkitLineClamp = cut && !scrolls ? Math.round(height / line) : '';
        taken = height + GAP;
        width = Math.min(wide, (room - taken) * ratio);
      }
      return taken;
    },
  };
  box.set(version.caption);
  return box;
}
