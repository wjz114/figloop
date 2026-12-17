// The only FigLoop code that runs inside a figure.
//
// An HTML or SVG figure may carry scripts of its own, and the board can start
// an AI tool. So a figure is shown in a sandboxed frame that cannot reach the
// board or its server. The board cannot look into that frame either: this
// script is added to the page, reports where the texts are, and shows text
// edits when the board asks.

/** Sent to the frame as source text, so it may not use anything from outside itself. */
function inside(svg) {
  const SKIP = 'script, style, title, desc, defs, metadata, noscript';
  const norm = s => (s || '').replace(/\s+/g, ' ').trim();
  const root = svg ? document.querySelector('svg') : document.documentElement;
  if (!root) return;

  /** A CSS path that finds the element again in the same file. */
  function cssPath(el) {
    const parts = [];
    for (let cur = el; cur && cur !== root; cur = cur.parentElement) {
      if (cur.id && /^[A-Za-z][\w-]*$/.test(cur.id)) { parts.unshift('#' + cur.id); break; }
      let index = 1;
      for (let s = cur.previousElementSibling; s; s = s.previousElementSibling) if (s.localName === cur.localName) index++;
      parts.unshift(`${cur.localName}:nth-of-type(${index})`);
    }
    return parts.join(' > ');
  }

  /** The height of the element's lettering, in the figure's natural px. */
  function letterHeight(el, box) {
    const font = parseFloat(getComputedStyle(el).fontSize) || 0;
    if (el.getScreenCTM) { // SVG text: font-size is in user units, scaled by viewBox and transforms
      const m = el.getScreenCTM();
      return m ? font * Math.hypot(m.c, m.d) : font;
    }
    return el.offsetHeight ? font * box.height / el.offsetHeight : font;
  }

  /** Every element that directly holds visible text. `up` is the nearest listed element around it. */
  function read() {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const owners = new Map();
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const el = node.parentElement;
      if (!norm(node.nodeValue) || !el || owners.has(el) || el.closest(SKIP)) continue;
      const box = el.getBoundingClientRect();
      if (box.width >= 0.5 && box.height >= 0.5) owners.set(el, box);
    }
    const order = [...owners.keys()];
    const at = new Map(order.map((el, i) => [el, i]));
    return order.map(el => {
      const box = owners.get(el), holder = el.closest('[data-part]') || el.closest('g[id]');
      let around = el.parentElement;
      while (around && !at.has(around)) around = around.parentElement;
      return {
        text: norm(el.textContent),
        own: [...el.childNodes].filter(n => n.nodeType === 3).map(n => norm(n.nodeValue)).filter(Boolean).join(' '),
        px: letterHeight(el, box),
        x: box.left, y: box.top, w: box.width, h: box.height,
        up: around ? at.get(around) : -1,
        part: holder ? holder.dataset.part || holder.id : '',
        selector: cssPath(el),
      };
    });
  }

  const send = () => parent.postMessage({ figboard: 'texts', texts: read() }, '*');

  const edited = new Map(); // element -> original text
  addEventListener('message', e => {
    if (e.source !== parent || e.data?.figboard !== 'edits') return;
    for (const [el, original] of edited) el.textContent = original;
    edited.clear();
    for (const { selector, from, to } of e.data.edits) {
      let el = null;
      try { el = root.querySelector(selector); } catch { /* stale selector */ }
      if (el && norm(el.textContent) === norm(from) && !el.children.length) {
        edited.set(el, el.textContent);
        el.textContent = to;
      }
    }
    send();
  });

  // Some figures draw themselves with a script, some of them late.
  let due = 0;
  const later = wait => { due ||= setTimeout(() => { due = 0; send(); }, wait); };
  const start = () => {
    later(150);
    new MutationObserver(() => later(400)).observe(root, { childList: true, characterData: true, subtree: true });
  };
  if (document.readyState === 'complete') start(); else addEventListener('load', start, { once: true });
}

/** The page to put in the frame: the figure plus the script above. */
export function framePage(text, kind) {
  const svg = kind === 'svg';
  return `${svg ? svgPage(text) : text}\n<script>(${inside})(${svg})</script>`;
}

/** A page holding just the SVG. Parsed as XML first, because that is what the file is. */
function svgPage(text) {
  const svg = new DOMParser().parseFromString(text, 'image/svg+xml').documentElement;
  if (svg.localName !== 'svg') return text;
  if (svg.hasAttribute('viewBox')) { // fixed width and height would not fill the frame
    svg.setAttribute('width', '100%');
    svg.setAttribute('height', '100%');
  }
  return `<!doctype html><style>html, body { margin: 0; height: 100% } body > svg { display: block }</style>${document.importNode(svg, true).outerHTML}`;
}
