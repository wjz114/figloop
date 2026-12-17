"""Check that a version left the user's "keep" regions alone.

The comparison itself is web/core/compare.js, run here in a headless browser,
so an agent on the command line gets the same answer as the user on the board.
"""
from __future__ import annotations

import base64
import json
import re
import tempfile
from pathlib import Path

from . import render
from .store import IMAGE_EXT, Project, kind_of, markup_size

COMPARE_JS = Path(__file__).resolve().parent.parent / "web" / "core" / "compare.js"
MIME = {".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif"}


def _data_uri(path: Path) -> str:
    return f"data:{MIME[path.suffix.lower()]};base64," + base64.b64encode(path.read_bytes()).decode("ascii")


def compare(pairs: list[tuple[Path, Path, dict]]) -> list[dict] | None:
    """[(before, after, anchor)] -> one result each (see compare.js), or None if no browser could run."""
    images, jobs = {}, []
    for before, after, anchor in pairs:
        for path in (before, after):
            images.setdefault(str(path), _data_uri(path))
        jobs.append([str(before), str(after), anchor])
    script = COMPARE_JS.read_text(encoding="utf-8").replace("export async function", "async function")
    data = json.dumps({"images": images, "jobs": jobs}).replace("</", "<\\/")
    page = f"""<!doctype html><meta charset="utf-8"><pre id="out"></pre><script>
{script}
const input = {data};
(async () => {{
  const out = [];
  for (const [a, b, anchor] of input.jobs) out.push(await compareRegion(input.images[a], input.images[b], anchor));
  document.getElementById('out').textContent = 'RESULT' + JSON.stringify(out) + 'END';
}})();
</script>"""
    with tempfile.TemporaryDirectory(prefix="figboard-", ignore_cleanup_errors=True) as work:
        file = Path(work) / "compare.html"
        file.write_text(page, encoding="utf-8")
        dom = render.page_dom(file)
    m = re.search(r"RESULT(\[.*?\])END", dom or "", re.S)
    return json.loads(m.group(1)) if m else None


def check(project: Project, fid: str, after: Path, parent: str | None) -> list[tuple[dict, str]] | None:
    """Compare the picture `after`, revised from `parent`, with every keep note it has to respect.

    Returns [(note, result)], or None when no browser could run.
    """
    notes, pairs = [], []
    out = []
    for note in project.keeps_for(fid, parent):
        meta = project.version(fid, note["version"])
        before = project.version_file(fid, note["version"], meta["preview"]) if meta.get("preview") else None
        if before and before.suffix.lower() in IMAGE_EXT and before.is_file():
            notes.append(note)
            pairs.append((before, after, note["anchor"]))
        else:
            out.append((note, "unknown"))
    if pairs:
        results = compare(pairs)
        if results is None:
            return None
        out += [(note, r["result"]) for note, r in zip(notes, results)]
    return out


def check_file(project: Project, fid: str, src: Path, parent: str, size=None) -> list[tuple[dict, str]] | None:
    """The same check for a file that is not registered yet."""
    if kind_of(src) == "image":
        return check(project, fid, src, parent)
    with tempfile.TemporaryDirectory(prefix="figboard-", ignore_cleanup_errors=True) as work:
        shot = Path(work) / "preview.png"
        if not render.screenshot(src, shot, size or markup_size(src) or [1600, 900]):
            return None
        return check(project, fid, shot, parent)
