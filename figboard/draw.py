"""`figboard draw`: turn a drawing script into a finished figure.

A drawing script is plain JavaScript that calls the shapes in
`agents/figboard/shapes/`. The browser already on the machine runs it once; what
is written out is the finished SVG, without any script in it, only the name of
the script it came from, so that a change is made there. Nobody has to use
this: a figure drawn any other way can be registered just the same.

Two comment lines at the top of a script say what it needs:

    // size: 1200 x 600
    // shapes: data eeg

`basic.js` is always there. A shape file can name others in `// needs:`.
"""
from __future__ import annotations

import json
import re
import tempfile
from html import escape
from pathlib import Path

from . import render, store
from .store import FigBoardError

SHAPES = Path(__file__).resolve().parent.parent / "agents" / "figboard" / "shapes"
PAGE = """<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="figboard-size" content="{w}x{h}">
<title>{title}</title>
<style>{style}</style></head>
<body>{body}</body></html>
"""
FILL = "html,body{margin:0;height:100%;background:#fff}svg{display:block;width:100%;height:100%}"
EMPTY = '<svg id="plate" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w} {h}" role="img" data-script="{script}"></svg>'
# Errors are kept for the report; the finished drawing goes back as text in a script element.
CATCH = "window.wrong=[];addEventListener('error',e=>wrong.push(e.message+(e.lineno?' @'+e.lineno:'')));"
REPORT = """{const s=document.createElement('script');s.type='application/json';s.id='made';
const svg=new XMLSerializer().serializeToString(document.querySelector('#plate'));
s.textContent=JSON.stringify({wrong,svg,...(wrong.length?{}:checkLayout())}).replaceAll('<','\\\\u003c');document.body.append(s)}"""


def _line(source: str, word: str) -> str:
    found = re.search(rf"^//\s*{word}:\s*(.+?)\s*$", source, re.M)
    return found.group(1) if found else ""


def shape_files(names, near: Path) -> list[Path]:
    """The files to load, each after the ones it needs. The figure's own folder wins, then the user's, then ours."""
    places, done = [near, store.HOME / "shapes", SHAPES], []

    def add(name):
        path = next((p / f"{name}.js" for p in places if (p / f"{name}.js").is_file()), None)
        if not path:
            have = sorted({f.stem for p in places[1:] if p.is_dir() for f in p.glob("*.js")} - {"basic", "check", "d3"})
            raise FigBoardError(f"没有叫 {name} 的图形库。现有的：{'、'.join(have)}。自己的放在 {store.HOME / 'shapes'}。")
        if path in done:
            return
        for other in _line(path.read_text(encoding="utf-8")[:2000], "needs").split():
            add(other)
        done.append(path)

    for name in ["basic", *names]:
        add(name)
    return done


def draw(script: Path, out: Path) -> dict:
    """Draw `script` into `out` (.html) and the .svg next to it. Returns what was checked; `checked` is False without a browser."""
    source = script.read_text(encoding="utf-8")
    size = re.match(r"(\d+)\s*[x×]\s*(\d+)", _line(source, "size"))
    if not size:
        raise FigBoardError(f"{script.name} 开头要写一行画布尺寸，例如 // size: 1200 x 600")
    w, h = map(int, size.groups())
    title = _line(source, "title") or script.stem
    shapes = [f"<script>{p.read_text(encoding='utf-8')}</script>" for p in shape_files(_line(source, "shapes").split(), script.parent)]
    body = "\n".join([EMPTY.format(w=w, h=h, script=escape(script.name)), *shapes, "<script>{" + source + "\n}</script>"])  # in a block, so a script may reuse a name
    one_to_one = f"html,body{{margin:0}}svg{{display:block;width:{w}px;height:{h}px}}"
    check = (SHAPES / "check.js").read_text(encoding="utf-8")
    with tempfile.TemporaryDirectory(prefix="figboard-") as work:
        page, text = Path(work) / "draw.html", PAGE.format(w=w, h=h, title=title, style=one_to_one, body=f"<script>{CATCH}</script>{body}<script>{check}{REPORT}</script>")
        page.write_text(text, encoding="utf-8")
        dom = render.page_dom(page) or ""
    found = re.search(r'<script type="application/json" id="made">(.*?)</script>', dom, re.S)
    if not found:  # no browser here: the page draws itself when it is opened
        out.write_text(PAGE.format(w=w, h=h, title=title, style=FILL, body=body), encoding="utf-8", newline="\n")
        return {"checked": False, "files": [out]}
    made = json.loads(found.group(1))
    if made["wrong"]:
        before, lines = text[:text.index(source)].count("\n"), source.count("\n") + 1  # the browser counts from the top of the page
        wrong = [re.sub(r" @(\d+)$", lambda m: f"（第 {int(m[1]) - before} 行）" if 0 < int(m[1]) - before <= lines else "", w) for w in made["wrong"]]
        raise FigBoardError(f"{script.name} 出错，没有画出来：" + "；".join(wrong))
    svg = re.sub(r"(</g>)(?=<g data-part)", r"\1\n", made.pop("svg"))
    out.write_text(PAGE.format(w=w, h=h, title=title, style=FILL, body=svg), encoding="utf-8", newline="\n")
    plain = out.with_suffix(".svg")
    plain.write_text('<?xml version="1.0" encoding="UTF-8"?>\n' + svg + "\n", encoding="utf-8", newline="\n")
    picture = out.with_suffix(".png")  # for whoever drew it to look at
    files = [out, plain] + ([picture] if render.screenshot(out, picture, (w, h), scale=min(3, max(1, 2000 / w))) else [])
    return {**made, "checked": True, "files": files, "size": (w, h)}


def pdf(html: Path, size, width_mm: float) -> Path | None:
    """The figure as a one-page vector PDF at its width in the paper."""
    text = html.read_text(encoding="utf-8").replace("<style>", f"<style>@page{{size:{width_mm}mm {width_mm * size[1] / size[0]:.3f}mm;margin:0}}", 1)
    out = html.with_suffix(".pdf")
    with tempfile.TemporaryDirectory(prefix="figboard-") as work:
        page = Path(work) / "print.html"
        page.write_text(text, encoding="utf-8")
        return out if render.print_pdf(page, out) else None
