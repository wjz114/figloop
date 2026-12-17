"""Command line for FigLoop. This is how AI coding agents talk to the board.

    figboard init NAME --data FOLDER     register a project
    figboard figure ID --title TITLE     create a figure in the project
    figboard draw FILE.js                turn a drawing script into a finished figure
    figboard add FILE --parent N03 ...   snapshot a file as a new version
    figboard inbox                       notes waiting for the agent
    figboard reply n12 --done ...        answer one note
    figboard serve                       start the board
"""
from __future__ import annotations

import argparse
import json
import os
import re
import socket
import sys
import urllib.request
import webbrowser
from pathlib import Path
from urllib.parse import urlencode

from . import report, rules, store
from .store import FigBoardError


def agent_name() -> str:
    """Who is calling, recorded on versions and replies."""
    if os.environ.get("FIGBOARD_AGENT"):
        return os.environ["FIGBOARD_AGENT"]
    if os.environ.get("CLAUDECODE"):
        return "claude-code"
    if any(key.startswith("CODEX_") for key in os.environ):
        return "codex"
    return ""


def conversation() -> tuple[str, str] | None:
    """(tool, id) of the conversation this command runs in. None in a plain
    terminal, and in a run started by the board, which knows its own."""
    if os.environ.get("FIGBOARD_IN_BOARD"):
        return None
    for tool, variable in (("claude-code", "CLAUDE_CODE_SESSION_ID"), ("codex", "CODEX_THREAD_ID")):
        if re.fullmatch(r"[0-9a-fA-F-]{36}", os.environ.get(variable, "")):
            return tool, os.environ[variable]
    return None


def remember_conversation(project: store.Project, fid: str) -> None:
    here = conversation()
    if here:
        project.note_chat(fid, *here)


def port() -> int:
    return int(os.environ.get("FIGBOARD_PORT") or store.load_config().get("port") or store.DEFAULT_PORT)


def board_url(**params) -> str:
    """Address of the board, optionally opened at a project, figure or version."""
    base = f"http://127.0.0.1:{port()}/"
    params = {k: v for k, v in params.items() if v}
    return base + (f"#{urlencode(params)}" if params else "")


def ping() -> dict:
    """What the running board says about itself; empty if there is none."""
    try:
        with urllib.request.urlopen(f"http://127.0.0.1:{port()}/api/ping", timeout=1.5) as res:
            answer = json.load(res)
            return answer if answer.get("app") == "figboard" else {}
    except Exception:
        return {}


def server_running() -> bool:
    return bool(ping())


def port_busy() -> bool:
    with socket.socket() as s:
        s.settimeout(0.5)
        return s.connect_ex(("127.0.0.1", port())) == 0


def server_hint() -> str:
    if server_running():
        return ""
    return "\n提示：画板服务没有在运行。启动它：figboard serve"


def parse_size(text: str | None):
    if not text:
        return None
    try:
        w, h = text.lower().replace("×", "x").split("x")
        return [float(w), float(h)]
    except ValueError:
        raise FigBoardError("--size 的写法是 宽x高，例如 1680x952。") from None


# ---------------------------------------------------------------- commands

def cmd_init(args):
    data = Path(args.data)
    project = store.init_project(args.name, data, args.title or "", Path(args.workdir or Path.cwd()))
    print(f"已登记项目 {project.id}")
    print(f"  数据文件夹：{project.root}")
    print(f"  工作文件夹：{'、'.join(project.workdirs)}")
    print("  版本快照、批注和截图都会存在数据文件夹里。它如果在 git 仓库内，这些文件会出现在 git 里，")
    print("  不想跟踪就把这个文件夹加进 .gitignore。")
    print("下一步：figboard figure 图名 --title \"图的标题\"")


def cmd_link(args):
    project = store.resolve_project(args.project) if args.project else None
    if not project:
        raise FigBoardError("请用 --project 指明要把这个文件夹登记到哪个项目。")
    dirs = store.link_workdir(project.id, Path(args.path or Path.cwd()))
    print(f"项目 {project.id} 的工作文件夹：")
    for folder in dirs:
        print(f"  {folder}")


def cmd_example(args):
    if store.add_example(always=True):
        print(f"已放进示例项目：{board_url(project='example')}{server_hint()}")
    else:
        print(f"示例项目已经在画板里了：{board_url(project='example')}{server_hint()}")


def cmd_projects(args):
    if args.archive or args.unarchive:
        pid = args.archive or args.unarchive
        store.archive_project(pid, bool(args.archive))
        print(f"项目 {pid} 已{'归档，文件都还在' if args.archive else '取消归档'}。")
        return
    projects = store.list_projects()
    if not projects:
        print("还没有项目。用 `figboard init 项目名 --data 数据文件夹` 建一个。")
    for p in projects:
        mark = ("  [已归档]" if p.archived else "") + ("" if p.exists() else "  （数据文件夹不存在）")
        print(f"{p.id}  {p.meta.get('title', '')}{mark}\n  数据：{p.root}")
        for folder in p.workdirs:
            print(f"  工作：{folder}")


def cmd_figure(args):
    project = store.resolve_project(args.project)
    if not args.id:
        for f in project.figures():
            flag = "  [已归档]" if f.get("archived") else ""
            print(f"{f['id']}  {store.figure_label(f)}  （第 {f.get('round', 0)} 轮，{len(project.versions(f['id']))} 个版本）{flag}")
        return
    patch = {}
    if args.title is not None:
        patch["title"] = args.title
    if args.number is not None:
        patch["number"] = args.number
    if args.width is not None:
        patch["print_width"] = args.width
    if args.archive or args.unarchive:
        patch["archived"] = bool(args.archive)
    if any(f["id"] == args.id for f in project.figures()):
        if not patch:
            raise FigBoardError(f"图 {args.id} 已经存在。要修改它，加上 --number、--title、--width、--archive 或 --unarchive。")
        meta = project.update_figure(args.id, patch)
        print(f"已更新图 {meta['id']}：{store.figure_label(meta)}{'（已归档）' if meta.get('archived') else ''}")
    else:
        meta = project.add_figure(args.id, args.title or "", args.number)
        if args.width is not None:
            meta = project.update_figure(args.id, {"print_width": args.width})
        print(f"已在项目 {project.id} 里新建图 {meta['id']}：{store.figure_label(meta)}")


def cmd_ref(args):
    project = store.resolve_project(args.project)
    if not args.file:
        refs = project.references()
        for r in refs:
            print(f"{r['id']}  {r['title']}" + (f"\n      {r['note']}" if r.get("note") else "")
                  + f"\n      {project.root / 'references' / r['id'] / r['entry']}")
        if not refs:
            print("这个项目的灵感库还是空的。")
        return
    meta = project.add_reference(Path(args.file), title=args.title or "", note=args.note or "", rid=args.id, by=agent_name(),
                                 embed=args.embed, replace=args.replace)
    print(f"{'已更新灵感库里的' if args.replace else '已放进灵感库：'}{meta['id']}「{meta['title']}」（项目 {project.id}）")
    if meta["embedded"]:
        print(f"  已把 {meta['embedded']} 张图片存进页面，离线也能看。")
    for problem in meta["problems"]:
        print(f"  这张图片没存下来，仍是网络链接：{problem}")
    print(f"  查看：{board_url(project=project.id, ref=meta['id'])}")


def cmd_add(args):
    project = store.resolve_project(args.project)
    fid = project.only_figure(args.figure)
    meta = project.add_version(
        fid,
        Path(args.file),
        vid=args.id,
        parent=args.parent,
        mix=args.mix or [],
        name=args.name or "",
        summary=args.summary or "",
        group=args.group or "",
        size=parse_size(args.size),
        attach=[Path(p) for p in args.attach or []],
        caption=None if args.caption is None else caption_text(args.caption),
        by=args.by or agent_name(),
        render=not args.no_render,
    )
    remember_conversation(project, fid)
    folder = project.figure_dir(fid) / "versions" / meta["id"]
    print(f"已登记版本 {meta['id']}「{meta['name']}」（图 {fid}，项目 {project.id}）")
    print(f"  快照：{folder / meta['entry']}")
    if meta["kind"] != "image":
        if meta["preview"]:
            print(f"  预览图：{folder / meta['preview']}")
        else:
            print("  这次没能生成预览图（没找到 Chrome 或 Edge，或者当前环境不允许启动浏览器）。不用处理：画板打开这张图时会自己补上。")
        if not meta["size"]:
            print("  注意：没读到图的尺寸，按 1600x900 处理。请在 HTML 里加")
            print('  <meta name="figboard-size" content="宽x高">，或登记时用 --size 宽x高。')
    if meta["preview"] and project.keeps_for(fid, meta["parent"]):
        from . import keeps

        print_keeps(keeps.check(project, fid, folder / meta["preview"], meta["parent"]), meta["id"])
    if not meta["summary"]:
        print("  提醒：没有写 --summary。请用一句话说明这一版改了什么，用户在画板上靠它分辨版本。")
    print(f"  查看：{board_url(project=project.id, figure=fid, v=meta['id'])}{server_hint()}")


def caption_text(value: str) -> str:
    """A caption as given on the command line: the words, or a .md, .txt or .tex file with only the caption in it."""
    if value.lower().endswith((".md", ".txt", ".tex")):
        path = Path(value)
        if not path.is_file():
            raise FigBoardError(f"找不到图注文件 {path}。")
        return path.read_text(encoding="utf-8-sig")
    return value


def cmd_caption(args):
    project = store.resolve_project(args.project)
    fid = project.only_figure(args.figure)
    if args.text is None:
        print(project.version(fid, args.version).get("caption") or f"{args.version} 还没有图注。")
        return
    meta = project.update_version(fid, args.version, {"caption": caption_text(args.text)})
    print(f"已{'写好' if meta.get('caption') else '去掉'} {meta['id']} 的图注。查看：{board_url(project=project.id, figure=fid, v=meta['id'])}{server_hint()}")


def print_keeps(results, where: str) -> None:
    """Say whether the regions the user marked as "keep" are still the same."""
    if results is None:
        print("  保留约束：这里启动不了浏览器，没能自动比对。请自己对照截图确认；用户打开画板时也会自动比对。")
        return
    for note, result in results:
        text = {
            "same": "没有变",
            "changed": f"有变化（{report.where(note['anchor'])}）。不是有意的就改回去；确实要动，先问用户",
            "size": "画布比例变了，位置对不上，没法自动比对。请自己对照截图确认",
            "unknown": "缺预览图，没法自动比对",
        }[result]
        print(f"  保留约束 {note['id']}（{where}，对照 {note['version']}）：{text}")


FOUND = {
    "outside": "超出画布：“{text}”",
    "overlap": "和另一处文字重叠：“{text}” 与 “{more}”",
    "wide": "离所在方框的边太近或已经超出：“{text}”",
    "line": "有线从文字上穿过：“{text}”",
}


def figure_width(args):
    """The width the figure has in the paper, when it is clear which figure this is."""
    try:
        project = store.resolve_project(args.project)
        fid = project.only_figure(args.figure)
        return next(f for f in project.figures() if f["id"] == fid).get("print_width")
    except (FigBoardError, StopIteration):
        return None


def cmd_draw(args):
    from . import draw

    script = Path(args.file)
    if not script.is_file():
        raise FigBoardError(f"找不到文件 {script}。")
    out = Path(args.out) if args.out else script.with_suffix(".html")
    made = draw.draw(script, out)
    if not made["checked"]:
        print(f"已写好 {out}，但这里启动不了浏览器，所以没有检查，也没有导出 SVG。图会在打开时自己画出来，可以照常登记。")
        return
    files = made["files"]
    width = store.parse_width(args.width) or figure_width(args)
    if width:
        page = draw.pdf(out, made["size"], width)
        files += [page] if page else []
    print("已画好：" + "、".join(str(f) for f in files))
    points = [round(s * width / 25.4 * 72 / made["size"][0], 1) for s in made["sizes"]] if width else []
    print(f"  {made['texts']} 处文字，字号 {'、'.join(f'{s:g}' for s in made['sizes'])}"
          + (f"；按 {width:g} mm 宽印出来是 {'、'.join(f'{p:g}' for p in points)} pt" if points else ""))
    for item in made["found"]:
        where = f"（部件 {item['part']}）" if item["part"] else ""
        print("  要看一眼：" + FOUND[item["kind"]].format(**item) + where)
    if not made["found"]:
        print("  检查过：没有文字重叠、出框或被线穿过。")
    picture = next((f for f in files if f.suffix == ".png"), None)
    if picture:
        print(f"  自动检查看不出好不好懂、疏密合不合适。登记前打开 {picture} 看一遍。")


def cmd_check(args):
    from . import keeps

    project = store.resolve_project(args.project)
    fid = project.only_figure(args.figure)
    src = Path(args.file)
    if not src.is_file():
        raise FigBoardError(f"找不到文件 {src}。")
    project.version(fid, args.parent)
    if not project.keeps_for(fid, args.parent):
        print(f"{args.parent} 和它之前的版本没有保留约束，不用比对。")
        return
    print_keeps(keeps.check_file(project, fid, src, args.parent), src.name)


def cmd_rules(args):
    project = store.resolve_project(args.project)
    waiting = rules.pending(project)
    print(f"# 风格 Skills · 项目 {project.id}\n\n越靠上越具体。互相冲突时，以靠上的为准；用户当场说的话最优先。\n")
    print(rules.text(project))
    unused = rules.unused(project)
    if unused and args.all:
        print("\n".join(["## 这篇论文停用的（不要照做）", *map(rules.line, unused), ""]))
    elif unused:
        print(f"另有 {len(unused)} 条在这篇论文里停用了，不要照做。要看是哪几条，加 --all。")
    if waiting:
        print(f"另有 {waiting} 条提议在等用户确认，没有生效。")


def cmd_rule(args):
    project = store.resolve_project(args.project)
    if args.drop:
        rules.drop(project, args.drop)
        print(f"已去掉 Skill {args.drop}。")
        return
    if args.off or args.on:
        try:
            for rid in args.off or args.on:
                rules.switch(project, rid, off=bool(args.off), everywhere=args.everywhere)
        except OSError:  # a sandboxed agent cannot write outside the project
            raise FigBoardError(f"这里写不了用户文件夹，改不了所有论文的设置。请用户在画板上点：{board_url(project=project.id, view='rules')}")
        texts = {r["id"]: rules.line(r) for layer in rules.LABEL for r in rules.overview(project)[layer]}
        print(f"已{'停用' if args.off else '启用'}，{'所有论文' if args.everywhere else '只在这篇论文'}：")
        print("\n".join(texts.get(rid) or f"- 整组{rules.LABEL[rid]}" for rid in args.off or args.on))
        return
    if not args.text or not args.layer:
        raise FigBoardError("写法：figboard rule \"一句要求\" --for me（所有论文）或 --for paper（只这篇论文）。")
    item = rules.propose(project, args.layer, args.text, args.when or "", args.source or [], agent_name())
    if args.agreed:
        try:
            rule = rules.decide(project, item["id"], True)
            print(f"已记下 Skill {rule['id']}（{rules.LABEL[args.layer]}）。")
            return
        except OSError:  # a sandboxed agent cannot write outside the project
            print("这里写不了用户文件夹，先放进待确认。")
    print(f"已提议 {item['id']}（{rules.LABEL[args.layer]}），等用户确认：{board_url(project=project.id, view='rules')}{server_hint()}")


def cmd_distill(args):
    project = store.resolve_project(args.project)
    if args.done:
        rules.mark_distilled(project)
        print("已记下：这批批注提炼过了。")
        return
    print(report.distill(project, args.all))
    rules.mark_read(project)


def cmd_list(args):
    project = store.resolve_project(args.project)
    fid = project.only_figure(args.figure)
    print(report.versions_table(project, fid))


def cmd_inbox(args):
    project = store.resolve_project(args.project)
    figs = [project.only_figure(args.figure)] if args.figure or len(project.figures()) == 1 else [f["id"] for f in project.figures()]
    if args.json:
        print(json.dumps({f: [n for n in project.notes(f) if n["status"] in ("open", "standing")] for f in figs}, ensure_ascii=False, indent=2))
        return
    if not figs:
        print(f"项目 {project.id} 还没有图。")
    for fid in figs:
        print(report.inbox(project, fid))
    print(report.habits(project), end="")


def cmd_show(args):
    project = store.resolve_project(args.project)
    fid, note = project.find_note(args.note, args.figure)
    versions = {v["id"]: v for v in project.versions(fid)}
    print(report.note_block(project, fid, note, versions))


def cmd_reply(args):
    project = store.resolve_project(args.project)
    fid, note = project.find_note(args.note, args.figure)
    result = "done" if args.done else "disagree" if args.disagree else "question"
    project.reply_note(fid, note["id"], result, args.message, args.version, args.by or agent_name())
    remember_conversation(project, fid)
    left = sum(n["status"] == "open" for n in project.notes(fid))
    print(f"已回复 {note['id']}（{report.RESULT_LABEL[result]}）。图 {fid} 还有 {left} 条待处理。")
    if not left:
        print(f"全部回复完了。请用户到画板验收：{board_url(project=project.id, figure=fid)}{server_hint()}")


def cmd_chat(args):
    project = store.resolve_project(args.project)
    fid = project.only_figure(args.figure)
    if not conversation():
        raise FigBoardError("认不出现在是哪段对话。请在 Codex 或 Claude Code 的对话里运行这条命令。")
    remember_conversation(project, fid)
    print(f"记下了：图 {fid} 是在这段对话里画的。用户在画板上点“AI 对话”时，可以从这里接着说。")


def cmd_serve(args):
    from . import server

    if args.port:
        os.environ["FIGBOARD_PORT"] = str(args.port)
    if server_running():
        print(f"画板已经在运行：{board_url()}")
    elif port_busy():
        raise FigBoardError(f"端口 {port()} 被别的程序占用。换一个：figboard serve --port 8472")
    else:
        if args.open:
            webbrowser.open(board_url())
        server.serve(port(), quiet=not args.verbose)
        return
    if args.open:
        webbrowser.open(board_url())


def cmd_url(args):
    try:
        project = store.resolve_project(args.project)
        print(board_url(project=project.id))
    except FigBoardError:
        print(board_url())
    print("服务状态：" + ("运行中" if server_running() else "没有运行，用 `figboard serve` 启动"))


def cmd_status(args):
    project = store.resolve_project(args.project)
    print(f"项目 {project.id}「{project.meta.get('title', '')}」")
    print(f"  数据：{project.root}")
    for f in project.figures():
        notes = project.notes(f["id"])
        count = {s: sum(n["status"] == s for n in notes) for s in store.NOTE_STATUSES}
        print(
            f"  图 {f['id']}「{store.figure_label(f)}」{'[已归档]' if f.get('archived') else ''}：{len(project.versions(f['id']))} 个版本，第 {f.get('round', 0)} 轮；"
            f"待 AI 处理 {count['open']}，待用户验收 {count['answered']}，未提交 {count['draft']}，保留约束 {count['standing']}"
        )
    print(f"  画板：{board_url(project=project.id)}（{'运行中' if server_running() else '没有运行'}）")


REPO = Path(__file__).resolve().parent.parent


def skill_folders() -> dict[str, Path]:
    """Where each supported AI tool keeps its skills. A tool counts as present if its own folder exists."""
    claude = Path(os.environ.get("CLAUDE_CONFIG_DIR") or Path.home() / ".claude")
    codex = Path(os.environ.get("CODEX_HOME") or Path.home() / ".codex")
    return {"Claude Code": claude / "skills" / "figboard", "Codex": codex / "skills" / "figboard"}


def write_skill(folder: Path) -> bool:
    """Put the agent instruction page into `folder`. False if it was already up to date."""
    text = (REPO / "agents" / "figboard" / "SKILL.md").read_text(encoding="utf-8")
    text = text.replace("{{REPO_POSIX}}", REPO.as_posix()).replace("{{REPO}}", str(REPO))
    file = folder / "SKILL.md"
    if file.is_file() and file.read_text(encoding="utf-8") == text:
        return False
    folder.mkdir(parents=True, exist_ok=True)
    file.write_text(text, encoding="utf-8", newline="\n")
    return True


def cmd_setup(args):
    """Safe to run any number of times: the start scripts run it every time, so
    instruction pages follow an update or a move of the FigLoop folder."""
    from . import __version__, render

    print(f"FigLoop {__version__}，Python {sys.version.split()[0]}")
    if render.find_browser():
        print("  浏览器：找到了 Chrome 或 Edge")
    else:
        print("  浏览器：没找到 Chrome 或 Edge。画板照样能用，但生成不了预览图，也不能自动比对保留区域。")
        print("          装在别处的话，把环境变量 FIGBOARD_BROWSER 设成它的完整路径。")
    present = {name: folder for name, folder in skill_folders().items() if folder.parent.parent.is_dir()}
    for name, folder in present.items():
        new = write_skill(folder)
        print(f"  {name}：" + (f"已装好使用说明（{folder}）。已经开着的会话要重新打开才会用到" if new else "使用说明已是最新"))
    if store.add_example():
        print("  示例项目：已放进画板，随便试。不想看了，在左侧点归档")
    board = ping()
    if board and board.get("code") != store.code_stamp():  # pages are read anew, the program is not
        print("  画板：正开着的是更新前的程序。关掉它再启动一次，更新才完整")
    if not present:
        print("  AI 工具：没找到 Claude Code 或 Codex。装好之后再运行一次；")
        print("          其他工具用 figboard install-skill --dir 它的技能文件夹。")


def cmd_install_skill(args):
    """Copy the agent instruction page into an AI tool's skill folder."""
    folders = skill_folders()
    targets = [Path(d) for d in args.dir or []]
    if args.claude:
        targets.append(folders["Claude Code"])
    if args.codex:
        targets.append(folders["Codex"])
    if not targets:
        raise FigBoardError("请指明装到哪里：--claude、--codex，或 --dir 某个技能文件夹。")
    for folder in targets:
        write_skill(folder)
        print(f"已写入 {folder / 'SKILL.md'}")
    print("重新打开 AI 工具的会话后生效。FigLoop 文件夹挪了位置的话，重新运行这条命令。")


def cmd_collect(args):
    from . import collect

    print(collect.report(Path(args.folder)))


# ---------------------------------------------------------------- parser

def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="figboard", description="FigLoop：你和 AI 一起审图、改图的画板。")
    sub = parser.add_subparsers(dest="command", metavar="命令")

    def command(name, func, help_text):
        p = sub.add_parser(name, help=help_text, description=help_text)
        p.set_defaults(func=func)
        return p

    def scoped(p, figure=True):
        p.add_argument("--project", help="项目名。不写时按当前文件夹判断。")
        if figure:
            p.add_argument("--figure", help="图名。项目里只有一张图时可以不写。")
        return p

    p = command("init", cmd_init, "登记一个项目（通常是一篇论文）")
    p.add_argument("name", help="项目名，例如 my-paper")
    p.add_argument("--data", required=True, help="数据文件夹。常见做法是放在论文仓库里，例如 ./figboard。先和用户确认再定。")
    p.add_argument("--title", help="项目标题")
    p.add_argument("--workdir", help="工作文件夹，默认是当前文件夹")

    p = command("link", cmd_link, "把一个工作文件夹登记到项目，之后在里面不用写 --project")
    p.add_argument("path", nargs="?", help="文件夹，默认是当前文件夹")
    p.add_argument("--project", required=True)

    p = command("projects", cmd_projects, "列出所有项目")
    p.add_argument("--archive", metavar="项目名", help="归档一个项目：在画板里收起，不删除任何文件")
    p.add_argument("--unarchive", metavar="项目名", help="取消归档")

    command("example", cmd_example, "把自带的示例项目放进画板。第一次安装时会自动放，一般不用运行")

    p = scoped(command("figure", cmd_figure, "新建或修改一张图；不带参数时列出已有的图"), figure=False)
    p.add_argument("id", nargs="?", help="图名，例如 fig2")
    p.add_argument("--number", help="论文里的 Figure 编号，例如 2 或 S1。画板按它排序；图名是 fig2 这种写法时自动取 2。")
    p.add_argument("--title", help="图的标题，不含编号，例如 方法总览")
    p.add_argument("--width", help="图在论文里的宽度，例如 6.75in、180mm。画板的印刷预览按它显示，批注清单里会算出最小字号。")
    p.add_argument("--archive", action="store_true", help="归档：在画板里收起，不删除任何文件")
    p.add_argument("--unarchive", action="store_true", help="取消归档")

    p = scoped(command("ref", cmd_ref, "往灵感库放一份（参考论文的图、读图笔记）；不带参数时列出已有的"), figure=False)
    p.add_argument("file", nargs="?", help="HTML、SVG、图片或 PDF")
    p.add_argument("--title", help="显示在画板左侧的名字")
    p.add_argument("--note", help="一句话说明它有什么可借鉴的")
    p.add_argument("--id", help="编号，默认 r1、r2……")
    p.add_argument("--embed", action="store_true", help="把网页里的网络图片下载下来存进页面，离线也能看")
    p.add_argument("--replace", action="store_true", help="更新 --id 指定的那一份")

    p = scoped(command("draw", cmd_draw, "把画图脚本变成成图：HTML、SVG、PNG，知道宽度再加 PDF，并检查文字有没有重叠、出框、被线穿过"))
    p.add_argument("file", help="画图脚本（.js）。写法见使用说明里的“画法”一节")
    p.add_argument("--out", help="成图文件，默认和脚本同名的 .html")
    p.add_argument("--width", help="图在论文里的宽度，例如 6.75in。默认用画板里这张图登记的宽度")

    p = scoped(command("add", cmd_add, "把一个文件登记成新版本（HTML、SVG 或图片）"))
    p.add_argument("file", help="图稿文件")
    p.add_argument("--parent", help="从哪个版本改来")
    p.add_argument("--mix", action="append", help="还借用了哪个版本的内容，可重复")
    p.add_argument("--summary", help="一句话说明这一版改了什么")
    p.add_argument("--name", help="版本的短名字，默认用文件名")
    p.add_argument("--group", help="方向名，例如 布局草图、整图试稿。画板的画布模式按方向分行。不写时沿用 --parent 那一版的方向。")
    p.add_argument("--id", help="版本号。默认自动编号：N03 的下一版是 N04")
    p.add_argument("--size", help="图的自然尺寸，例如 1680x952。HTML/SVG 一般能自动读到")
    p.add_argument("--attach", action="append", help="随版本保存的附件（PDF、源码等），可重复")
    p.add_argument("--caption", metavar="图注或文件", help="图注：一段文字，或者只装着图注的 .md / .txt / .tex 文件。不写时沿用 --parent 那一版的")
    p.add_argument("--by", help="谁画的，默认自动判断")
    p.add_argument("--no-render", action="store_true", help="不生成预览图")

    p = scoped(command("caption", cmd_caption, "给已经登记的版本写图注；不写内容就打印现在的图注"))
    p.add_argument("version", help="版本号")
    p.add_argument("text", nargs="?", metavar="图注或文件", help="一段文字，或者只装着图注的 .md / .txt / .tex 文件。可以照搬 LaTeX 里 \\caption 的内容")

    p = scoped(command("check", cmd_check, "登记前自查：改好的图有没有动到用户要求保留的地方"))
    p.add_argument("file", help="改好、还没登记的图稿文件")
    p.add_argument("--parent", required=True, help="从哪个版本改来")

    p = scoped(command("rules", cmd_rules, "看风格 Skills：项目的、个人的、通用的。画图和改图前先读"), figure=False)
    p.add_argument("--all", action="store_true", help="连这篇论文停用的也列出来")

    p = scoped(command("rule", cmd_rule, "提议一条风格 Skill，由用户在画板上确认"), figure=False)
    p.add_argument("text", nargs="?", help="一句能照着做的话")
    p.add_argument("--for", dest="layer", choices=["me", "paper"], help="me：用户所有论文都适用；paper：只在这篇论文里成立")
    p.add_argument("--when", help="只适合哪类图，例如 有反馈回路的图")
    p.add_argument("--from", dest="source", action="append", metavar="图名:批注", help="依据哪条批注，例如 fig2:n3，可重复")
    p.add_argument("--agreed", action="store_true", help="用户已经明确说要记下这一条，直接生效")
    p.add_argument("--drop", metavar="编号", help="删掉一条 Skill；通用的不能删，改为所有论文都停用。用户要求时才用")
    p.add_argument("--off", metavar="编号", action="append", help="停用一条（例如 m2），或一整组（paper、me、general），只在这篇论文；可重复。用户要求时才用")
    p.add_argument("--on", metavar="编号", action="append", help="重新启用，写法同 --off")
    p.add_argument("--everywhere", action="store_true", help="和 --off 或 --on 一起用：所有论文都这样")

    p = scoped(command("distill", cmd_distill, "从用户定下来的批注里提炼风格 Skills：打印素材和做法"), figure=False)
    p.add_argument("--all", action="store_true", help="看全部批注，不只是上次提炼之后的")
    p.add_argument("--done", action="store_true", help="这批批注已经提炼过，不再提醒")

    scoped(command("list", cmd_list, "列出一张图的所有版本"))

    p = scoped(command("inbox", cmd_inbox, "看用户提交的、等你处理的批注"))
    p.add_argument("--json", action="store_true", help="输出原始 JSON")

    p = scoped(command("show", cmd_show, "看一条批注的完整内容"))
    p.add_argument("note", help="批注编号，例如 n12")

    p = scoped(command("reply", cmd_reply, "回复一条批注"))
    p.add_argument("note", help="批注编号，例如 n12")
    kind = p.add_mutually_exclusive_group(required=True)
    kind.add_argument("--done", action="store_true", help="已改（要同时给 --version）")
    kind.add_argument("--disagree", action="store_true", help="不建议这样改，说明理由")
    kind.add_argument("--ask", action="store_true", help="需要用户先确认一个问题")
    p.add_argument("-m", "--message", required=True, help="一句说明")
    p.add_argument("--version", help="改动落在哪个新版本")
    p.add_argument("--by", help="回复者，默认自动判断")

    scoped(command("chat", cmd_chat, "记下：这张图是在现在这段对话里画的。登记版本和回复批注时会自动记，一般不用运行"))

    p = command("serve", cmd_serve, "启动画板")
    p.add_argument("--port", type=int, help=f"端口，默认 {store.DEFAULT_PORT}")
    p.add_argument("--open", action="store_true", help="同时在浏览器里打开")
    p.add_argument("--verbose", action="store_true", help="打印每个请求")

    command("setup", cmd_setup, "检查环境，并把使用说明装进找到的 AI 工具。更新或挪动 FigLoop 之后再运行一次")

    p = command("collect", cmd_collect, "汇总别人分享的 Skills 文件（给 FigLoop 维护者用）")
    p.add_argument("folder", help="放着这些文件的文件夹")

    p = command("install-skill", cmd_install_skill, "把使用说明装进 AI 工具，让它知道怎么用 FigLoop")
    p.add_argument("--claude", action="store_true", help="装到 Claude Code（~/.claude/skills/figboard）")
    p.add_argument("--codex", action="store_true", help="装到 Codex（~/.codex/skills/figboard）")
    p.add_argument("--dir", action="append", help="装到指定的技能文件夹，可重复")

    scoped(command("url", cmd_url, "打印画板地址和服务状态"), figure=False)
    scoped(command("status", cmd_status, "当前项目的概况"), figure=False)
    return parser


def main(argv=None) -> int:
    for stream in (sys.stdout, sys.stderr):  # Windows consoles default to a legacy code page
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8", errors="replace")
    parser = build_parser()
    args = parser.parse_args(argv)
    if not getattr(args, "func", None):
        parser.print_help()
        return 0
    try:
        args.func(args)
        return 0
    except FigBoardError as exc:
        print(f"出错了：{exc}", file=sys.stderr)
        return 1
