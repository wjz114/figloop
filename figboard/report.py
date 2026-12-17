"""Plain-text views of the notes, written for an AI agent to act on.

`figboard inbox` and the board's "复制给 AI" button both print inbox().
"""
from __future__ import annotations

from pathlib import Path

from . import rules
from .store import Project, figure_label

TYPE_LABEL = {"fix": "修改", "keep": "保留", "text": "改字"}
STATUS_LABEL = {
    "draft": "未提交",
    "open": "待 AI 处理",
    "answered": "待用户验收",
    "done": "已通过",
    "standing": "保留约束",
    "withdrawn": "已撤回",
}
RESULT_LABEL = {"done": "已改", "disagree": "有异议", "question": "需要确认"}


def where(anchor: dict) -> str:
    def pct(value):
        return f"{round(value * 100)}%"

    x, y, w, h = anchor["x"], anchor["y"], anchor["w"], anchor["h"]
    if w or h:
        return f"横向 {pct(x)}–{pct(x + w)}，纵向 {pct(y)}–{pct(y + h)}"
    return f"横向 {pct(x)}，纵向 {pct(y)}"


def print_line(fig: dict, version: dict | None) -> str:
    """How wide the figure is in the paper, and what that means for font sizes in `version`."""
    mm = fig.get("print_width")
    if not mm:
        return ""
    line = f"印刷宽度：{mm / 25.4:.2f} 英寸（{mm:.1f} 毫米）。"
    if version and version.get("size") and version["kind"] != "image":
        width = version["size"][0]
        line += f"{version['id']} 宽 {width:g}，印出来 6 pt 对应图里的字号 {6 * width / (mm / 25.4 * 72):.1f}，文字不要比这更小。"
    return line


def thread_lines(note: dict) -> list[str]:
    lines = []
    said = None  # by the agent, last
    for item in note.get("thread", []):
        # sending back a finished change is a rejection; answering a question is not
        back = "用户 退回" if said == "done" else "用户 答复"
        said = item.get("result") or said
        if item["role"] == "agent":
            who = f"AI（{item['by']}）" if item.get("by") else "AI"
            head = f"{who} {RESULT_LABEL.get(item.get('result'), '')}"
            if item.get("version"):
                head += f"，见版本 {item['version']}"
        else:
            head = {"accept": "用户 通过", "reject": back}.get(item.get("verdict"), "用户")
        text = item.get("text", "")
        lines.append(f"  - {item['at']} {head}" + (f"：{text}" if text else ""))
    return lines


def note_block(project: Project, fid: str, note: dict, versions: dict) -> str:
    version = versions.get(note["version"], {})
    lines = [f"## {note['id']} · {TYPE_LABEL[note['type']]} · 版本 {note['version']}「{version.get('name', '')}」"]
    lines.append(f"- 状态：{STATUS_LABEL.get(note['status'], note['status'])}")
    lines.append(f"- 位置：{where(note['anchor'])}")
    target = note.get("target") or {}
    if target.get("part"):
        lines.append(f"- 所属部件：{target['part']}")
    if target.get("texts"):
        lines.append("- 圈中的文字：" + " ".join(f"「{t}」" for t in target["texts"]))
    if note.get("edit"):
        lines.append(f"- 改字：把「{note['edit']['old']}」改成「{note['edit']['new']}」")
    if note.get("comment"):
        lines.append(f"- 意见：{note['comment']}")
    if note.get("crop"):
        lines.append(f"- 截图：{project.figure_dir(fid) / 'notes' / note['crop']}（红色标记是用户圈出的位置）")
    thread = thread_lines(note)
    if thread:
        lines.append("- 往来：")
        lines.extend(thread)
    return "\n".join(lines)


def inbox(project: Project, fid: str) -> str:
    project.figure_dir(fid)  # raises a readable error if the figure is missing
    fig = next(f for f in project.figures() if f["id"] == fid)
    versions = {v["id"]: v for v in project.versions(fid)}
    notes = project.notes(fid)
    todo = [n for n in notes if n["status"] == "open"]
    standing = [n for n in notes if n["status"] == "standing"]
    drafts = sum(n["status"] == "draft" for n in notes)
    waiting = sum(n["status"] == "answered" for n in notes)

    out = [f"# FigLoop 批注 · 项目 {project.id} · 图 {fid}「{figure_label(fig)}」· 第 {fig.get('round', 0)} 轮", ""]
    if not todo:
        out.append("现在没有待处理的批注。")
    else:
        out.append(f"待处理 {len(todo)} 条。位置是相对整张图的百分比，原点在左上角。")
    if waiting:
        out.append(f"另有 {waiting} 条你已回复，正在等用户验收。")
    if drafts:
        out.append(f"用户还有 {drafts} 条批注没有提交，暂时不用处理。")
    latest = [v for v in versions.values() if not v.get("archived")] or list(versions.values())
    if fig.get("print_width"):
        out.append(print_line(fig, latest[-1] if latest else None))
    out.append("")

    own = rules.text(project, general=False)
    if own:
        out += ["# 用户的风格 Skills（改图时遵守；通用的用 `figboard rules` 看）", own]

    for note in todo:
        out += [note_block(project, fid, note, versions), ""]

    if standing:
        out += ["## 保留约束（用户明确满意的地方，改图时不要动）"]
        for note in standing:
            texts = " ".join(f"「{t}」" for t in (note.get("target") or {}).get("texts", [])[:6])
            line = f"- {note['id']} · 版本 {note['version']} · {where(note['anchor'])}"
            if texts:
                line += f" · {texts}"
            if note.get("comment"):
                line += f" · {note['comment']}"
            if note.get("crop"):
                line += f" · 截图 {project.figure_dir(fid) / 'notes' / note['crop']}"
            out.append(line)
        out.append("")

    used = sorted({n["version"] for n in todo + standing})
    if used:
        out.append("## 涉及的版本")
        for vid in used:
            version = versions.get(vid)
            if not version:
                continue
            folder = project.figure_dir(fid) / "versions" / vid
            line = f"- {vid}：快照 {folder / version['entry']}"
            if version.get("preview") and version["preview"] != version["entry"]:
                line += f"；预览图 {folder / version['preview']}"
            if version.get("script"):  # drawn with `figboard draw`: the HTML is only its result
                script = Path(version["script"])
                kept = script if script.is_file() else folder / "attachments" / script.name
                line += f"；画图脚本 {kept}（改它，再运行 `figboard draw`，不要直接改 HTML）"
            elif version.get("origin"):
                line += f"；原始文件 {version['origin']}"
            out.append(line)
        out.append("")

    out += captions([versions[v] for v in used if v in versions] + latest[-1:])

    if todo:
        out += [
            "## 怎么处理",
            "1. 在源文件里改图。快照不可修改，改完用 `figboard add 新文件 --parent 旧版本号 --summary \"改了什么\"` 登记成新版本。",
            "2. 逐条回复，三选一：",
            "   - `figboard reply n12 --done --version 新版本号 -m \"改了什么\"`",
            "   - `figboard reply n12 --disagree -m \"为什么不建议这样改\"`",
            "   - `figboard reply n12 --ask -m \"需要用户确认的问题\"`",
            "3. 全部回复后告诉用户去画板验收。",
        ]
    return "\n".join(out).rstrip() + "\n"


def captions(versions: list[dict]) -> list[str]:
    """The captions shown under these versions, each one once."""
    seen = {}
    for v in versions:
        if v.get("caption"):
            seen.setdefault((v["caption"], bool(v.get("caption_by_user"))), {})[v["id"]] = True
    if not seen:
        return []
    out = ["## 图注", "图改了以后图注对不上时，登记新版本时用 --caption 写新的；不写就沿用旧版本的。"]
    for (text, by_user), ids in seen.items():
        note = "（用户在画板上改过，论文里的图注也要同步）" if by_user else ""
        out.append(f"- {'、'.join(ids)}{note}：{' '.join(text.split())}")
    return [*out, ""]


def versions_table(project: Project, fid: str) -> str:
    notes = project.notes(fid)
    lines = []
    for v in project.versions(fid):
        count = sum(n["version"] == v["id"] and n["status"] in ("open", "answered", "draft") for n in notes)
        parent = f" ← {v['parent']}" if v.get("parent") else ""
        extra = (f"  [未结批注 {count}]" if count else "") + ("  [已归档]" if v.get("archived") else "")
        lines.append(f"{v['id']:<6}{v['kind']:<6}{v.get('group') or '未归类':<10} {v['name']}{parent}{extra}")
        if v.get("summary"):
            lines.append(f"      {v['summary']}")
    return "\n".join(lines) or "（还没有版本）"


TASTE = ("习惯是有好几种合理画法时，用户总选其中一种。改正画错的地方不算，出现几次都不算："
         "没对齐、歪了、重叠、压线、错字、和正文不一致，这些换谁都会要求改。")


def habits(project: Project) -> str:
    """Added to the inbox when there is work: earlier decisions in one line each,
    so that the agent can notice a habit. It decides by reading, not by counting."""
    if not any(n["status"] == "open" for f in project.figures() for n in project.notes(f["id"])):
        return ""
    quote = lambda text: "「" + " ".join(text.split())[:120] + "」"
    past = []
    for fid, note in rules.signals(project):
        if note["status"] == "open":
            continue  # shown in full above
        said = note.get("comment") or (f"把{quote(note['edit']['old'])}改成{quote(note['edit']['new'])}" if note.get("edit") else "")
        line = f"- {fid}:{note['id']} {STATUS_LABEL[note['status']]}" + (f" {quote(said)}" if said else "")
        back = [t["text"] for t in note["thread"] if t.get("verdict") == "reject"]
        past.append(line + (f"，中途退回：{''.join(map(quote, back))}" if back else ""))
    known = rules.overview(project)
    out = ["", "# 最后看一眼：用户有没有形成习惯", "",
           "批注都处理完再看。把这一轮的批注和用户以前定下来的放在一起读，符合下面任意一条才算习惯：",
           "- 同一种要求在不同的地方出现了两次以上。按意思算，不按字面算。",
           "- 用户的原话或退回理由说的就是一贯的做法，不只是这一处怎么改。", "",
           TASTE, "",
           "看出来了，就提议最说得准的那一条（只提一条），并在最后告诉用户：你注意到了什么，依据哪几条批注，请用户到画板的“风格 Skills”里确认。",
           "写法：`figboard rule \"一句能照着做的话\" --for me --from fig2:n3 --from fig3:n1`。只在这篇论文里成立的用 `--for paper`，只适合某类图的加 `--when`。",
           "没看出来就什么都不提，也不用说你看过。已有 Skills 说过的、已经提议过的、用户否决或停用的，都不要提。"]
    if past:
        out += ["", "## 用户以前定下来的", *past[-30:]]
    for title, items in (("等用户确认的提议", known["proposals"]), ("用户否决过的", known["rejected"]), ("用户停用的", rules.unused(project))):
        if items:
            out += ["", f"## {title}", *map(rules.line, items)]
    return "\n".join(out) + "\n"


def distill(project: Project, everything: bool = False) -> str:
    """What an agent needs to turn the user's decisions into drawing rules."""
    found = rules.signals(project, everything)
    known = rules.overview(project)
    out = [f"# 提炼风格 Skills · 项目 {project.id}", ""]
    if not found:
        return out[0] + "\n\n上次提炼之后还没有新定下来的批注。要从头看全部批注，加 --all。\n"
    out += [f"下面 {len(found)} 条批注，用户已经表了态：通过、退回，或者要求保留。退回的理由最能说明用户在意什么。", ""]
    versions = {}
    for fid, note in found:
        if fid not in versions:
            versions[fid] = {v["id"]: v for v in project.versions(fid)}
        out += [note_block(project, fid, note, versions[fid]).replace("## ", f"## {fid}:", 1), ""]
    out += ["# 已有的 Skills", rules.text(project) or "（没有）"]
    for title, items in (("等用户确认的提议", known["proposals"]), ("用户否决过的，不要再提", known["rejected"]),
                         ("用户在这篇论文里停用的，不要照做，也不要再提", rules.unused(project))):
        if items:
            out += [f"## {title}", *map(rules.line, items), ""]
    out += [
        "# 怎么做",
        "1. 找出下次画别的图还用得上的习惯。只对这一处有效的修改（某个词改成另一个词、某个框挪几个像素）不要提。宁缺毋滥，最多 3 条。" + TASTE,
        "2. 每条写成一句能照着做的话：在什么情况下怎么做。不写“布局要清晰”这种放在哪都对的话。已有 Skills 里说过的不重复。",
        "3. 分清适用范围：",
        "   - `--for me`：这位用户画任何论文的图都适用。不能出现本文的术语、模块名。",
        "   - `--for paper`：只在这篇论文里成立，例如某个概念固定用什么颜色、叫什么名字。",
        "   - 只见过一次、又只适合某类图的，用 `--when` 写清是哪类图。",
        "4. 逐条提议，写明依据：`figboard rule \"一句要求\" --for me --when \"有反馈回路的图\" --from fig2:n3 --from fig2:n7`",
        "5. 全部提完，或者没有值得记的，运行 `figboard distill --done`，这批批注就不再重复提醒。",
        "6. 告诉用户提了哪几条、依据是什么，请用户在画板的“风格 Skills”里确认。提议在用户确认之前不生效，不要替用户确认。",
    ]
    return "\n".join(out).rstrip() + "\n"
