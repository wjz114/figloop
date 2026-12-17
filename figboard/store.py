"""FigLoop storage.

Every piece of state is a plain JSON or image file inside a project's data
folder, so any AI coding agent can read it and the folder can live in git.

    <data>/project.json
    <data>/rules.json                                         drawing rules, see rules.py
    <data>/figures/<figure>/figure.json
    <data>/figures/<figure>/chat.json                         which AI conversation it was drawn in
    <data>/figures/<figure>/versions/<version>/version.json   + snapshot files
    <data>/figures/<figure>/notes/<note>.json                 + <note>.png crop

Outside a project there is only ~/.figboard: the list of known projects and
the board's settings in config.json, the user's own rules and pages in
custom/, and conversations held on the board in chats/.
"""
from __future__ import annotations

import json
import os
import re
import shutil
import struct
import threading
import time
from contextlib import contextmanager
from html import unescape
from pathlib import Path

HOME = Path(os.environ.get("FIGBOARD_HOME") or Path.home() / ".figboard")
CONFIG = HOME / "config.json"
DEFAULT_PORT = 8471
THUMB = "thumb.jpg"  # small picture of a version; a cache the board fills in, safe to delete

HTML_EXT = {".html", ".htm"}
SVG_EXT = {".svg"}
IMAGE_EXT = {".png", ".jpg", ".jpeg", ".webp", ".gif"}
REFERENCE_EXT = IMAGE_EXT | SVG_EXT | {".html", ".htm", ".pdf"}

NOTE_TYPES = ("fix", "keep", "text")
# draft -> open -> answered -> done        (fix / text notes)
#                  answered -> open        (user sends it back)
# draft -> standing                        (keep notes: constraints, not tasks)
# any   -> withdrawn
NOTE_STATUSES = ("draft", "open", "answered", "done", "standing", "withdrawn")
REPLY_RESULTS = ("done", "disagree", "question")

_ID = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.-]{0,39}$")
_MISSING = object()


class FigBoardError(Exception):
    """An error whose message is meant to be shown to the user or agent."""


# ---------------------------------------------------------------- basics

def code_stamp() -> int:
    """Changes when FigLoop's own Python files do."""
    return max(file.stat().st_mtime_ns for file in Path(__file__).parent.glob("*.py"))


def now() -> str:
    return time.strftime("%Y-%m-%dT%H:%M:%S")


def check_id(value: str, what: str = "编号") -> str:
    if not isinstance(value, str) or not _ID.match(value):
        raise FigBoardError(f"{what} {value!r} 不合法：只能用字母、数字、点、横线和下划线，最长 40 个字符。")
    return value


def read_json(path, default=_MISSING):
    for wait in (0.01, 0.02, 0.05, 0.1, 0.2, None):  # on Windows a file being replaced cannot be opened for a moment
        try:
            with open(path, encoding="utf-8") as f:
                return json.load(f)
        except FileNotFoundError:
            if default is _MISSING:
                raise
            return default
        except (PermissionError, json.JSONDecodeError):  # or a new note's file is there but not filled yet
            if wait is None:
                raise
            time.sleep(wait)


def write_json(path, data) -> None:
    """Write atomically, so a reader never sees a half-written file."""
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(f"{path.name}.{os.getpid()}-{threading.get_ident()}.tmp")  # two may write at the same moment
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    for attempt in range(8):  # sync tools (OneDrive) can hold the file briefly
        try:
            os.replace(tmp, path)
            return
        except PermissionError:
            time.sleep(0.05 * (attempt + 1))
    os.replace(tmp, path)


_threads = threading.RLock()
_held: set[str] = set()


@contextmanager
def alone(file: Path, patience: float = 15, stale: float = 10):
    """Nobody else changes `file` meanwhile: not another thread, and not another program,
    such as the AI working on the next figure. For reading, changing and writing back."""
    lock = Path(file).with_name(Path(file).name + ".lock")
    with _threads:
        if str(lock) in _held:  # we are already inside
            yield
            return
        end = time.monotonic() + patience
        while True:
            try:
                os.close(os.open(lock, os.O_CREAT | os.O_EXCL | os.O_WRONLY))
                break
            except (FileExistsError, PermissionError):  # Windows: the latter while the last one is being removed
                if time.monotonic() > end:
                    raise
            try:
                if time.time() - lock.stat().st_mtime > stale:  # left behind by a program that was stopped
                    lock.unlink(missing_ok=True)
            except OSError:
                pass
            time.sleep(0.02)
        _held.add(str(lock))
        try:
            yield
        finally:
            _held.discard(str(lock))
            lock.unlink(missing_ok=True)


def same_or_inside(child: Path, parent: Path) -> bool:
    c = os.path.normcase(str(child.resolve()))
    p = os.path.normcase(str(parent.resolve()))
    return c == p or c.startswith(p.rstrip("\\/") + os.sep)


# ---------------------------------------------------------------- projects

def load_config() -> dict:
    cfg = read_json(CONFIG, {})
    cfg.setdefault("projects", {})
    return cfg


def save_config(cfg: dict) -> None:
    write_json(CONFIG, cfg)


def init_project(pid: str, data: Path, title: str = "", workdir: Path | None = None) -> "Project":
    check_id(pid, "项目名")
    cfg = load_config()
    if pid in cfg["projects"]:
        raise FigBoardError(f"项目 {pid} 已经登记过，数据在 {cfg['projects'][pid]['data']}。")
    data = Path(data).resolve()
    meta_file = data / "project.json"
    if not meta_file.exists():
        write_json(meta_file, {"id": pid, "title": title or pid, "created": now()})
    workdirs = [str(workdir.resolve())] if workdir else []
    cfg["projects"][pid] = {"data": str(data), "workdirs": workdirs}
    save_config(cfg)
    return Project(pid, cfg["projects"][pid])


def link_workdir(pid: str, path: Path) -> list[str]:
    cfg = load_config()
    if pid not in cfg["projects"]:
        raise FigBoardError(f"没有登记过项目 {pid}。")
    dirs = cfg["projects"][pid].setdefault("workdirs", [])
    path = str(Path(path).resolve())
    if not any(os.path.normcase(d) == os.path.normcase(path) for d in dirs):
        dirs.append(path)
        save_config(cfg)
    return dirs


def archive_project(pid: str, on: bool) -> None:
    """Put a project away in the sidebar, or bring it back. Only this computer's
    list changes; the project's own files are not touched."""
    get_project(pid)  # complains about an unknown one
    cfg = load_config()
    cfg["projects"][pid].pop("archived", None)
    if on:
        cfg["projects"][pid]["archived"] = True
    save_config(cfg)


def add_example(always: bool = False) -> "Project | None":
    """Give a new user a project to look at: a copy of example/, so that trying
    things out changes nothing in FigLoop's own folder. Only once, and not for
    someone who has projects already, unless `always`."""
    cfg = load_config()
    if "example" in cfg["projects"] or not always and (cfg["projects"] or cfg.get("example")):
        return None
    data = HOME / "example"
    if not data.exists():
        shutil.copytree(Path(__file__).resolve().parent.parent / "example", data)
    project = init_project("example", data)
    save_config({**load_config(), "example": True})
    return project


def list_projects() -> list["Project"]:
    return [Project(pid, entry) for pid, entry in load_config()["projects"].items()]


def get_project(pid: str) -> "Project":
    entry = load_config()["projects"].get(pid)
    if not entry:
        known = "、".join(load_config()["projects"]) or "（还没有项目）"
        raise FigBoardError(f"没有登记过项目 {pid}。已有项目：{known}")
    return Project(pid, entry)


def resolve_project(name: str | None = None, cwd: Path | None = None) -> "Project":
    """Pick the project: explicit name, else FIGBOARD_PROJECT, else the one
    whose work folder contains the current directory. Never guesses."""
    name = name or os.environ.get("FIGBOARD_PROJECT")
    if name:
        return get_project(name)
    cwd = Path(cwd or Path.cwd())
    best, best_len = None, -1
    for project in list_projects():
        for folder in [*project.workdirs, str(project.root)]:
            if same_or_inside(cwd, Path(folder)) and len(folder) > best_len:
                best, best_len = project, len(folder)
    if best:
        return best
    known = "、".join(p.id for p in list_projects())
    if known:
        raise FigBoardError(
            f"当前文件夹不属于任何已登记的项目。已有项目：{known}。\n"
            "用 --project 名字 指定，或用 `figboard link` 把当前文件夹登记到某个项目。"
        )
    raise FigBoardError("还没有任何项目。先用 `figboard init 项目名 --data 数据文件夹` 建一个。")


# ---------------------------------------------------------------- sizes

def image_size(path: Path):
    """Pixel size of a PNG / GIF / JPEG without third-party libraries."""
    try:
        with open(path, "rb") as f:
            head = f.read(26)
            if head[:8] == b"\x89PNG\r\n\x1a\n":
                return list(struct.unpack(">II", head[16:24]))
            if head[:6] in (b"GIF87a", b"GIF89a"):
                return list(struct.unpack("<HH", head[6:10]))
            if head[:2] == b"\xff\xd8":
                f.seek(2)
                while True:
                    marker = f.read(4)
                    if len(marker) < 4 or marker[0] != 0xFF:
                        return None
                    length = struct.unpack(">H", marker[2:4])[0]
                    if 0xC0 <= marker[1] <= 0xCF and marker[1] not in (0xC4, 0xC8, 0xCC):
                        h, w = struct.unpack(">HH", f.read(5)[1:5])
                        return [w, h]
                    f.seek(length - 2, 1)
    except (OSError, struct.error):
        pass
    return None


def _number(text):
    m = re.match(r"\s*([0-9.]+)", text or "")
    return float(m.group(1)) if m else None


def markup_size(path: Path):
    """Natural size declared by an HTML or SVG figure.

    HTML: <meta name="figboard-size" content="1680x952">, else the first
    <svg viewBox>. SVG: viewBox, else width/height.
    """
    try:
        text = Path(path).read_text(encoding="utf-8", errors="replace")[:400_000]
    except OSError:
        return None
    m = re.search(r'<meta[^>]+name=["\']figboard-size["\'][^>]*content=["\']\s*([0-9.]+)\s*[x×,]\s*([0-9.]+)', text, re.I)
    if m:
        return [float(m.group(1)), float(m.group(2))]
    svg = re.search(r"<svg\b[^>]*>", text, re.I | re.S)
    if not svg:
        return None
    tag = svg.group(0)
    box = re.search(r'viewBox=["\']\s*[-0-9.]+[\s,]+[-0-9.]+[\s,]+([0-9.]+)[\s,]+([0-9.]+)', tag)
    if box:
        return [float(box.group(1)), float(box.group(2))]
    w = re.search(r'\bwidth=["\']([^"\']+)', tag)
    h = re.search(r'\bheight=["\']([^"\']+)', tag)
    if w and h and _number(w.group(1)) and _number(h.group(1)):
        return [_number(w.group(1)), _number(h.group(1))]
    return None


def kind_of(path: Path) -> str:
    ext = Path(path).suffix.lower()
    if ext in HTML_EXT:
        return "html"
    if ext in SVG_EXT:
        return "svg"
    if ext in IMAGE_EXT:
        return "image"
    raise FigBoardError(
        f"不支持把 {ext or '这种文件'} 当作图稿。可以登记 HTML、SVG、PNG、JPG、WebP、GIF。\n"
        "PDF 请先导出一张 PNG 来登记，再用 --attach 把 PDF 附上。"
    )


# ---------------------------------------------------------------- project

class Project:
    def __init__(self, pid: str, entry: dict):
        self.id = pid
        self.root = Path(entry["data"])
        self.workdirs = list(entry.get("workdirs", []))
        self.archived = bool(entry.get("archived"))

    # -- reading

    @property
    def meta(self) -> dict:
        return read_json(self.root / "project.json", {"id": self.id, "title": self.id})

    def exists(self) -> bool:
        return (self.root / "project.json").exists()

    def figure_dir(self, fid: str) -> Path:
        folder = self.root / "figures" / check_id(fid, "图名")
        if not (folder / "figure.json").exists():
            have = "、".join(f["id"] for f in self.figures()) or "（还没有图）"
            raise FigBoardError(f"项目 {self.id} 里没有图 {fid}。已有：{have}")
        return folder

    def figures(self) -> list[dict]:
        out = []
        base = self.root / "figures"
        if base.is_dir():
            for folder in base.iterdir():
                meta = read_json(folder / "figure.json", None)
                if meta:
                    meta.setdefault("number", "")
                    meta.setdefault("archived", False)
                    out.append(meta)
        return sorted(out, key=figure_sort_key)

    def only_figure(self, fid: str | None) -> str:
        """Resolve an optional figure id: required unless the project has exactly one active figure."""
        if fid:
            self.figure_dir(fid)
            return fid
        figs = [f for f in self.figures() if not f.get("archived")] or self.figures()
        if len(figs) == 1:
            return figs[0]["id"]
        if not figs:
            raise FigBoardError(f"项目 {self.id} 还没有图。先用 `figboard figure 图名 --title 标题` 建一张。")
        raise FigBoardError("这个项目有多张图，请用 --figure 指定：" + "、".join(f["id"] for f in figs))

    def versions(self, fid: str) -> list[dict]:
        out = []
        base = self.figure_dir(fid) / "versions"
        if base.is_dir():
            for folder in base.iterdir():
                meta = read_json(folder / "version.json", None)
                if meta:
                    meta["thumb"] = THUMB if (folder / THUMB).is_file() else None
                    out.append(meta)
        return sorted(out, key=lambda v: (v.get("created", ""), v["id"]))

    def version(self, fid: str, vid: str) -> dict:
        meta = read_json(self.figure_dir(fid) / "versions" / check_id(vid, "版本号") / "version.json", None)
        if not meta:
            raise FigBoardError(f"图 {fid} 里没有版本 {vid}。")
        return meta

    def notes(self, fid: str) -> list[dict]:
        out = []
        base = self.figure_dir(fid) / "notes"
        if base.is_dir():
            for file in base.glob("*.json"):
                note = read_json(file, None)
                if note:
                    out.append(note)
        return sorted(out, key=lambda n: _note_number(n["id"]))

    def note(self, fid: str, nid: str) -> dict:
        note = read_json(self._note_file(fid, nid), None)
        if not note:
            raise FigBoardError(f"图 {fid} 里没有批注 {nid}。")
        return note

    def find_note(self, nid: str, fid: str | None = None) -> tuple[str, dict]:
        """Find a note by id; the figure may be omitted if the id is unambiguous."""
        nid = normal_note_id(nid)
        figs = [fid] if fid else [f["id"] for f in self.figures()]
        hits = [(f, n) for f in figs for n in [read_json(self._note_file(f, nid), None)] if n]
        if not hits:
            raise FigBoardError(f"找不到批注 {nid}。")
        if len(hits) > 1:
            raise FigBoardError(f"多张图里都有批注 {nid}，请用 --figure 指定。")
        return hits[0]

    def state(self) -> dict:
        figures = []
        for fig in self.figures():
            figures.append({**fig, "label": figure_label(fig), "versions": self.versions(fig["id"]), "notes": self.notes(fig["id"])})
        return {"project": {**self.meta, "id": self.id, "data": str(self.root)}, "figures": figures, "stamp": self.stamp()}

    def stamp(self) -> str:
        """Cheap change marker: the board polls this to know when to reload."""
        count, latest = 0, 0
        base = self.root
        patterns = ("figures/*/figure.json", "figures/*/versions/*/version.json", "figures/*/notes/*.json",
                    "references/*/reference.json")
        for pattern in patterns:
            for file in base.glob(pattern):
                try:
                    latest = max(latest, file.stat().st_mtime_ns)
                    count += 1
                except OSError:
                    pass
        return f"{count}-{latest}"

    # -- references: pages, pictures and PDFs to look at while drawing

    def references(self) -> list[dict]:
        out = []
        for file in (self.root / "references").glob("*/reference.json"):
            meta = read_json(file, None)
            if meta:
                out.append(meta)
        return sorted(out, key=lambda r: (r.get("created", ""), r["id"]))

    def add_reference(self, src, title: str = "", note: str = "", rid: str | None = None, by: str = "",
                      embed: bool = False, replace: bool = False) -> dict:
        """Copy a file into the project's references. Unlike versions they take no
        notes and may be replaced: reading notes and plans grow as work goes on.

        `embed` also stores a page's web pictures. The returned dict has two
        extra keys that are not saved: `embedded` and `problems`.
        """
        from .embed import embed_images

        src = Path(src)
        if not src.is_file():
            raise FigBoardError(f"找不到文件 {src}。")
        ext = src.suffix.lower()
        if ext not in REFERENCE_EXT:
            raise FigBoardError(f"不支持 {ext or '没有扩展名的文件'}。灵感库可以放 HTML、SVG、图片或 PDF。")
        existing = {r["id"].lower(): r for r in self.references()}
        old = None
        if rid:
            rid = check_id(rid, "灵感库编号")
            old = existing.get(rid.lower())
            if old and not replace:
                raise FigBoardError(f"灵感库里已经有 {rid}。要更新它，加上 --replace；要另放一份，换一个编号。")
            if old:
                rid = old["id"]
        else:
            n = 1
            while f"r{n}" in existing:
                n += 1
            rid = f"r{n}"
        folder = self.root / "references" / rid
        folder.mkdir(parents=True, exist_ok=True)
        embedded, problems = 0, []
        if ext in (".html", ".htm"):
            entry = "index.html"
            page, embedded, problems = embed_images(src.read_text(encoding="utf-8-sig"), src.resolve().parent, embed)
            (folder / entry).write_text(page, encoding="utf-8", newline="\n")
        else:
            entry = "reference" + ext
            if src.resolve() != (folder / entry).resolve():
                shutil.copyfile(src, folder / entry)
        if old and old["entry"] != entry:
            (folder / old["entry"]).unlink(missing_ok=True)
        old = old or {}
        meta = {"id": rid, "title": title or old.get("title") or src.stem, "note": note or old.get("note", ""), "entry": entry,
                "origin": str(src.resolve()), "by": by, "created": old.get("created") or now(), "updated": now()}
        write_json(folder / "reference.json", meta)
        return {**meta, "embedded": embedded, "problems": problems}

    # -- figures

    def add_figure(self, fid: str, title: str = "", number: str | None = None) -> dict:
        """`number` is the paper's figure number ("2", "S1"); empty for a poster or a sketch."""
        check_id(fid, "图名")
        file = self.root / "figures" / fid / "figure.json"
        if file.exists():
            raise FigBoardError(f"图 {fid} 已经存在。")
        number = guess_number(fid) if number is None else str(number).strip()
        meta = {"id": fid, "title": title or ("" if number else fid), "number": number, "archived": False, "created": now(), "round": 0}
        write_json(file, meta)
        return meta

    def new_figure(self, number: str = "", title: str = "") -> dict:
        """Create a figure from the board, where the user gives a number and a title but no id."""
        number, title = str(number or "").strip(), str(title or "").strip()
        if not number and not title:
            raise FigBoardError("请至少填 Figure 编号或标题。")
        taken = {f["id"].lower() for f in self.figures()}
        base = re.sub(r"[^A-Za-z0-9]+", "", number)
        base = f"fig{base}" if base else (re.sub(r"[^A-Za-z0-9]+", "-", title).strip("-").lower()[:30] or "figure")
        fid, n = base, 2
        while fid.lower() in taken:
            fid, n = f"{base}-{n}", n + 1
        return self.add_figure(fid, title, number)

    def update_figure(self, fid: str, patch: dict) -> dict:
        file = self.figure_dir(fid) / "figure.json"
        meta = read_json(file)
        if "title" in patch:
            meta["title"] = str(patch["title"]).strip()
        if "number" in patch:
            meta["number"] = str(patch["number"] or "").strip()
        if "archived" in patch:
            meta["archived"] = bool(patch["archived"])
        if "print_width" in patch:  # mm, the width the figure has in the paper
            meta["print_width"] = parse_width(patch["print_width"])
        write_json(file, meta)
        return meta

    # -- versions

    def add_version(
        self,
        fid: str,
        src: Path,
        *,
        vid: str | None = None,
        parent: str | None = None,
        mix: list[str] | None = None,
        name: str = "",
        summary: str = "",
        group: str = "",
        size: list[float] | None = None,
        attach: list[Path] | None = None,
        caption: str | None = None,
        by: str = "",
        origin: str | None = None,
        created: str | None = None,
        render: bool = True,
    ) -> dict:
        """Snapshot a figure file as a new immutable version."""
        from . import render as renderer

        src = Path(src)
        if not src.is_file():
            raise FigBoardError(f"找不到文件 {src}。")
        kind = kind_of(src)
        fig_dir = self.figure_dir(fid)
        existing = {v["id"] for v in self.versions(fid)}
        for ref in [parent, *(mix or [])]:
            if ref and ref not in existing:
                raise FigBoardError(f"父版本 {ref} 不存在。已有版本：{'、'.join(sorted(existing)) or '（无）'}")
        vid = check_id(vid, "版本号") if vid else next_version_id(existing, parent)
        if not group and parent:
            group = self.version(fid, parent).get("group", "")  # a revision stays in its parent's direction
        if caption is None and parent:
            caption = self.version(fid, parent).get("caption")  # and keeps its caption until someone writes a new one
        if vid.lower() in {e.lower() for e in existing}:
            raise FigBoardError(f"版本号 {vid} 已被占用。版本登记后不可覆盖，请换一个编号。")

        folder = fig_dir / "versions" / vid
        folder.mkdir(parents=True)
        entry = "index.html" if kind == "html" else "figure" + src.suffix.lower()
        shutil.copyfile(src, folder / entry)

        script = drawing_script(src)
        attach = [Path(p) for p in attach or []]
        if script:  # what `figboard draw` wrote next to it goes along
            made = [script, src.with_suffix(".pdf"), src.with_suffix(".svg")]
            attach += [p for p in made if p.is_file() and p.resolve() != src.resolve() and p.name not in {a.name for a in attach}]
        attachments = []
        for extra in attach:
            if not extra.is_file():
                raise FigBoardError(f"找不到附件 {extra}。")
            (folder / "attachments").mkdir(exist_ok=True)
            shutil.copyfile(extra, folder / "attachments" / extra.name)
            attachments.append(f"attachments/{extra.name}")

        if kind == "image":
            size = size or image_size(folder / entry)
            preview = entry
        else:
            size = size or markup_size(folder / entry)
            preview = None
            if render:
                if renderer.screenshot(folder / entry, folder / "preview.png", size or [1600, 900]):
                    preview = "preview.png"

        meta = {
            "id": vid,
            "name": name or src.stem,
            "summary": summary,
            "group": group,
            "parent": parent or None,
            "mix": list(mix or []),
            "kind": kind,
            "entry": entry,
            "preview": preview,
            "size": size,
            **({"caption": caption.strip()} if caption and caption.strip() else {}),
            "attachments": attachments,
            "origin": origin or str(src.resolve()),
            **({"script": str(script.resolve())} if script else {}),
            "by": by,
            "created": created or now(),
            "starred": False,
            "archived": False,
        }
        write_json(folder / "version.json", meta)
        return meta

    def update_version(self, fid: str, vid: str, patch: dict, by_user: bool = False) -> dict:
        meta = self.version(fid, vid)
        meta.pop("thumb", None)  # derived from the folder, not stored
        for key in ("starred", "archived"):
            if key in patch:
                meta[key] = bool(patch[key])
        for key in ("name", "summary", "group"):
            if key in patch:
                meta[key] = str(patch[key] or "").strip()
        if not meta.get("name"):
            raise FigBoardError("版本的名称不能为空。")
        if "caption" in patch:
            caption = str(patch["caption"] or "").strip()
            if caption != meta.get("caption", "") or not by_user:
                meta["caption"] = caption
                meta["caption_by_user"] = by_user  # the paper has the old one: the agent is told in its inbox
        write_json(self.figure_dir(fid) / "versions" / vid / "version.json", meta)
        return meta

    # -- which conversation a figure was drawn in, so the board can go on from it

    def note_chat(self, fid: str, tool: str, chat: str) -> None:
        file = self.figure_dir(fid) / "chat.json"
        write_json(file, {**read_json(file, {}), tool: {"id": chat, "at": now()}})

    def last_chat(self, fid: str, tool: str) -> dict | None:
        """The figure's latest conversation with a tool, else the project's: one
        paper is often discussed in a single conversation. {id, at, figure}"""
        own = read_json(self.figure_dir(fid) / "chat.json", {}).get(tool)
        if own:
            return {**own, "figure": fid}
        others = [{**entry, "figure": f["id"]} for f in self.figures()
                  for entry in [read_json(self.figure_dir(f["id"]) / "chat.json", {}).get(tool)] if entry]
        return max(others, key=lambda c: c["at"], default=None)

    def fill_preview(self, fid: str, vid: str) -> bool:
        """Make the preview picture a version was registered without.

        An agent working in a sandbox often cannot start a browser, so its
        `add` leaves `preview` empty. The board, which runs outside the
        sandbox, calls this to fill it in afterwards.
        """
        from . import render as renderer

        meta = self.version(fid, vid)
        if meta.get("preview") or meta.get("kind") == "image":
            return False
        folder = self.figure_dir(fid) / "versions" / vid
        if not renderer.screenshot(folder / meta["entry"], folder / "preview.png", meta.get("size") or [1600, 900]):
            return False
        meta = self.version(fid, vid)  # the user may have starred or renamed it meanwhile
        meta.pop("thumb", None)
        meta["preview"] = "preview.png"
        write_json(folder / "version.json", meta)
        return True

    def save_thumb(self, fid: str, vid: str, jpg: bytes) -> dict:
        """Keep a small picture of a version, made by the board, so lists of versions load fast."""
        self.version(fid, vid)
        if not jpg.startswith(b"\xff\xd8") or len(jpg) > 600_000:
            raise FigBoardError("缩略图必须是不超过 600 KB 的 JPEG。")
        (self.figure_dir(fid) / "versions" / vid / THUMB).write_bytes(jpg)
        return {"thumb": THUMB}

    def version_file(self, fid: str, vid: str, name: str | None = None) -> Path:
        meta = self.version(fid, vid)
        return self.figure_dir(fid) / "versions" / vid / (name or meta["entry"])

    # -- notes

    def _note_file(self, fid: str, nid: str) -> Path:
        return self.figure_dir(fid) / "notes" / f"{normal_note_id(nid)}.json"

    def _save_note(self, fid: str, note: dict) -> dict:
        note["updated"] = now()
        write_json(self._note_file(fid, note["id"]), note)
        return note

    def create_note(self, fid: str, data: dict) -> dict:
        version = self.version(fid, data.get("version", ""))
        note_type = data.get("type", "fix")
        if note_type not in NOTE_TYPES:
            raise FigBoardError(f"批注类型只能是 {'、'.join(NOTE_TYPES)}。")
        folder = self.figure_dir(fid) / "notes"
        folder.mkdir(exist_ok=True)
        number = max((_note_number(f.stem) for f in folder.glob("n*.json")), default=0)
        while True:  # O_EXCL keeps ids unique even if two writers race
            number += 1
            try:
                os.close(os.open(folder / f"n{number}.json", os.O_CREAT | os.O_EXCL | os.O_WRONLY))
                break
            except FileExistsError:
                continue
        note = {
            "id": f"n{number}",
            "version": version["id"],
            "type": note_type,
            "anchor": _clean_anchor(data.get("anchor")),
            "target": _clean_target(data.get("target")),
            "edit": _clean_edit(data.get("edit")) if note_type == "text" else None,
            "comment": str(data.get("comment", "")).strip(),
            "crop": None,
            "status": "draft",
            "round": None,
            "thread": [],
            "created": now(),
        }
        return self._save_note(fid, note)

    def update_note(self, fid: str, nid: str, patch: dict) -> dict:
        note = self.note(fid, nid)
        if note["status"] != "draft":
            raise FigBoardError("只有还没提交的批注可以修改。已提交的请撤回后重新写。")
        if "comment" in patch:
            note["comment"] = str(patch["comment"]).strip()
        if patch.get("type") in NOTE_TYPES:
            note["type"] = patch["type"]
        if "edit" in patch:
            note["edit"] = _clean_edit(patch["edit"])
        return self._save_note(fid, note)

    def delete_note(self, fid: str, nid: str) -> dict:
        """Drafts are deleted; submitted notes are kept and marked withdrawn."""
        note = self.note(fid, nid)
        if note["status"] == "draft":
            file = self._note_file(fid, nid)
            file.unlink(missing_ok=True)
            file.with_suffix(".png").unlink(missing_ok=True)
            note["status"] = "deleted"
            return note
        note["status"] = "withdrawn"
        note["thread"].append({"role": "user", "at": now(), "text": "撤回了这条批注。"})
        return self._save_note(fid, note)

    def save_crop(self, fid: str, nid: str, png: bytes) -> dict:
        note = self.note(fid, nid)
        file = self._note_file(fid, nid).with_suffix(".png")
        file.write_bytes(png)
        note["crop"] = file.name
        return self._save_note(fid, note)

    def submit_round(self, fid: str) -> dict:
        """Hand all drafts to the agent as one review round."""
        drafts = [n for n in self.notes(fid) if n["status"] == "draft"]
        if not drafts:
            return {"round": read_json(self.figure_dir(fid) / "figure.json").get("round", 0), "submitted": 0}
        fig_file = self.figure_dir(fid) / "figure.json"
        fig = read_json(fig_file)
        fig["round"] = fig.get("round", 0) + 1
        write_json(fig_file, fig)
        for note in drafts:
            note["status"] = "standing" if note["type"] == "keep" else "open"
            note["round"] = fig["round"]
            self._save_note(fid, note)
        return {"round": fig["round"], "submitted": len(drafts)}

    def reply_note(self, fid: str, nid: str, result: str, message: str, version: str | None = None, by: str = "") -> dict:
        if result not in REPLY_RESULTS:
            raise FigBoardError(f"回复结果只能是 {'、'.join(REPLY_RESULTS)}。")
        note = self.note(fid, nid)
        if note["status"] not in ("open", "answered"):
            raise FigBoardError(f"批注 {note['id']} 现在的状态是 {note['status']}，不需要回复。只有待处理的批注可以回复。")
        if version:
            self.version(fid, version)
        elif result == "done":
            raise FigBoardError("回复“已改”时要用 --version 指明改动落在哪个新版本，这样用户才能看改前改后。")
        if not message.strip():
            raise FigBoardError("回复要写一句说明：改了什么，或者为什么不改。")
        note["status"] = "answered"
        note["thread"].append(
            {"role": "agent", "by": by, "at": now(), "result": result, "version": version or None, "text": message.strip()}
        )
        return self._save_note(fid, note)

    def keeps_for(self, fid: str, parent: str | None) -> list[dict]:
        """Keep notes that a version revised from `parent` has to respect: those on
        the parent and on everything the parent was revised from."""
        parents = {v["id"]: v.get("parent") for v in self.versions(fid)}
        line = set()
        while parent and parent not in line:
            line.add(parent)
            parent = parents.get(parent)
        return [n for n in self.notes(fid) if n["status"] == "standing" and n["version"] in line]

    def rebase_keep(self, fid: str, nid: str, vid: str) -> dict:
        """The user accepts how a kept region looks in `vid`: that is now what to keep."""
        note = self.note(fid, nid)
        if note["status"] != "standing":
            raise FigBoardError("只有保留约束可以改成以另一版为准。")
        self.version(fid, vid)
        note["thread"].append({"role": "user", "at": now(), "text": f"认可了变化：从以 {note['version']} 为准，改为以 {vid} 为准。"})
        note["version"] = vid
        note["target"] = {**(note.get("target") or {}), "texts": [], "selector": ""}  # read from the old version
        return self._save_note(fid, note)

    def verdict(self, fid: str, nid: str, accept: bool, comment: str = "") -> dict:
        """Close an answered note, or send it back. The user may also think again
        about a note that was closed and send that back."""
        note = self.note(fid, nid)
        if note["status"] != "answered" and (accept or note["status"] != "done"):
            raise FigBoardError("只有 AI 已回复的批注可以验收。这条的状态刚才变了，画面已更新。")
        if accept:
            note["status"] = "done"
            note["thread"].append({"role": "user", "at": now(), "verdict": "accept", "text": comment.strip()})
        else:
            if not comment.strip():
                raise FigBoardError("退回时请写一句原因，AI 才知道该怎么改。")
            note["status"] = "open"
            note["thread"].append({"role": "user", "at": now(), "verdict": "reject", "text": comment.strip()})
        return self._save_note(fid, note)


# ---------------------------------------------------------------- figures in paper order

def figure_sort_key(fig: dict):
    """Figure 1, 2, 10, then S1, S2, then figures without a number by title."""
    number = str(fig.get("number") or "").strip()
    m = re.fullmatch(r"([A-Za-z]*)[\s.-]*(\d+)\s*([A-Za-z]?)", number)
    if m:
        prefix = m.group(1).upper()
        return (1 if prefix else 0, prefix, int(m.group(2)), m.group(3).lower(), fig["id"])
    return (2, "", 0, "", (fig.get("title") or fig["id"]).lower())


def figure_label(fig: dict) -> str:
    number = str(fig.get("number") or "").strip()
    title = fig.get("title") or ""
    if number:
        return f"Figure {number}" + (f" · {title}" if title else "")
    return title or fig["id"]


def guess_number(fid: str) -> str:
    """fig2 -> "2", figS1 -> "S1"; anything else has no number."""
    m = re.fullmatch(r"fig(?:ure)?[-_]?(s?)(\d+[a-z]?)", fid, re.I)
    return m.group(1).upper() + m.group(2) if m else ""


def tree() -> list[dict]:
    """Every project with its figures and what is waiting in each: the sidebar."""
    out = []
    for project in list_projects():
        figures = []
        for fig in project.figures() if project.exists() else []:
            notes = project.notes(fig["id"])
            figures.append({
                **fig,
                "label": figure_label(fig),
                "versions": len(project.versions(fig["id"])),
                "waiting": sum(n["status"] == "answered" for n in notes),
                "pending": sum(n["status"] in ("draft", "open") for n in notes),
            })
        out.append({"id": project.id, "title": project.meta.get("title", project.id), "data": str(project.root),
                    "archived": project.archived, "exists": project.exists(), "figures": figures,
                    "references": project.references() if project.exists() else []})
    return out


def tree_stamp() -> str:
    try:
        config = CONFIG.stat().st_mtime_ns
    except OSError:
        config = 0
    return f"{config}|" + "|".join(p.stamp() for p in list_projects())


# ---------------------------------------------------------------- helpers

def normal_note_id(nid: str) -> str:
    nid = str(nid).strip().lstrip("#")
    if nid.isdigit():
        nid = "n" + nid
    if not re.fullmatch(r"n\d{1,6}", nid):
        raise FigBoardError(f"批注编号 {nid!r} 不合法，应该形如 n12。")
    return nid


def _note_number(nid: str) -> int:
    m = re.fullmatch(r"n(\d+)", nid)
    return int(m.group(1)) if m else 0


def next_version_id(existing: set[str], parent: str | None = None) -> str:
    """A child of N03 becomes N04; a version with no parent becomes V01, V02, ..."""
    m = re.fullmatch(r"([A-Za-z]+)\d+", parent or "")
    prefix = m.group(1) if m else "V"
    used = [int(x.group(1)) for e in existing if (x := re.fullmatch(re.escape(prefix) + r"(\d+)", e, re.I))]
    return f"{prefix}{max(used, default=0) + 1:02d}"


def drawing_script(src: Path) -> Path | None:
    """The script a figure was drawn from with `figboard draw`, if it is still next to it."""
    if kind_of(src) == "image":
        return None
    found = re.search(r'<svg [^>]*data-script="([^"]+)"', src.read_text(encoding="utf-8", errors="replace"))
    path = src.parent / Path(unescape(found.group(1))).name if found else None
    return path if path and path.is_file() else None


def parse_width(value) -> float | None:
    """Millimetres from a number, or from text such as "6.75in", "180mm", "17.5cm". Empty clears it."""
    if value in (None, "", 0):
        return None
    m = re.fullmatch(r"\s*([0-9.]+)\s*(in|mm|cm)?\s*", str(value), re.I)
    try:
        mm = float(m.group(1)) * {"in": 25.4, "cm": 10}.get((m.group(2) or "mm").lower(), 1)
    except (AttributeError, ValueError):
        raise FigBoardError("宽度的写法是 6.75in、180mm 或 17.5cm。") from None
    if not 10 <= mm <= 1500:
        raise FigBoardError("宽度要在 10 到 1500 毫米之间。")
    return round(mm, 3)


def _unit(value) -> float:
    try:
        return round(min(1.0, max(0.0, float(value))), 5)
    except (TypeError, ValueError):
        return 0.0


def _clean_anchor(anchor) -> dict:
    """Position as fractions of the figure, origin at the top-left corner.
    w and h are 0 for a single point."""
    anchor = anchor or {}
    x, y = _unit(anchor.get("x")), _unit(anchor.get("y"))
    w = min(_unit(anchor.get("w")), round(1 - x, 5))
    h = min(_unit(anchor.get("h")), round(1 - y, 5))
    return {"x": x, "y": y, "w": w, "h": h}


def _clean_target(target) -> dict:
    """What the board found under the mark in an HTML/SVG figure."""
    target = target or {}
    texts = [str(t)[:200] for t in (target.get("texts") or []) if str(t).strip()][:30]
    return {
        "texts": texts,
        "part": str(target.get("part") or "")[:80],
        "selector": str(target.get("selector") or "")[:300],
    }


def _clean_edit(edit) -> dict:
    edit = edit or {}
    return {"old": str(edit.get("old", ""))[:2000], "new": str(edit.get("new", ""))[:2000]}
