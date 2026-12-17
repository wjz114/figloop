"""Run the user's own Codex or Claude Code from the board.

FigLoop has no AI of its own. It starts the command-line tool the user has
already installed and signed in to, in the paper's folder, the way they would
in a terminal, and shows what it says. It never sees an account or a key.

A figure has one conversation per tool. It starts either as a branch of the
conversation the figure was drawn in (`Project.last_chat`; the original is not
touched) or from nothing, and is continued from then on. What was said is kept
in ~/.figboard/chats/<project>/<figure>.<tool>.json, outside the paper's folder.

What the AI may do without asking:
  Codex        its own sandbox: it can write in the paper's folder only
  Claude Code  change files in the paper's folder, run `figboard`, and whatever
               the user's own settings allow; the rest becomes a question on
               the board
"""
from __future__ import annotations

import json
import os
import re
import shutil
import signal
import subprocess
import sys
import threading
import time
from pathlib import Path

from . import store
from .store import FigBoardError

BIN = Path(__file__).resolve().parent.parent / "bin"
CHATS = store.HOME / "chats"
KEEP = 300         # entries of a conversation kept for showing
LONGEST = 12_000   # characters of one entry
WINDOWS = sys.platform == "win32"
HIDDEN = {"creationflags": subprocess.CREATE_NO_WINDOW} if WINDOWS else {}  # no console window popping up


# ---------------------------------------------------------------- the two tools

class Codex:
    id, name, program = "codex", "Codex", "codex"

    @staticmethod
    def arguments(folders: list[Path], chat: str | None, branch: bool, model: str, effort: str) -> list[str]:
        args = ["exec", "--json", "--sandbox", "workspace-write", "--skip-git-repo-check", "--cd", str(folders[0])]
        if model:
            args += ["--model", model]
        if effort:
            args += ["--config", f'model_reasoning_effort="{effort}"']
        for folder in folders[1:]:
            args += ["--add-dir", str(folder)]
        if chat:
            args += ["fork" if branch else "resume", chat]
        return [*args, "-"]

    @staticmethod
    def models(program: list[str]) -> list[dict]:
        catalog = json.loads(ask_tool([*program, "debug", "models"]))["models"]
        return [{"id": m["slug"], "name": m.get("display_name") or m["slug"], "about": m.get("description", ""), "older": False,
                 "efforts": [level["effort"] for level in m.get("supported_reasoning_levels") or []]}
                for m in catalog if m.get("visibility") == "list"]

    @staticmethod
    def opening(text: str) -> str:
        return text

    @staticmethod
    def read(run: "Run", event: dict) -> None:
        kind, item = event.get("type", ""), event.get("item") or {}
        what = item.get("type")
        if kind == "thread.started":
            run.met(event.get("thread_id"))
        elif kind == "item.started" and what == "command_execution":
            run.add("do", **describe_command(item.get("command", "")))
        elif kind == "item.completed" and what == "agent_message":
            run.add("say", item.get("text", ""))
        elif kind == "item.completed" and what == "file_change":
            names = "、".join(Path(c.get("path", "")).name for c in item.get("changes") or [])
            run.add("do", f"改文件 {names}")
        elif kind == "item.completed" and what == "web_search":
            run.add("do", f"检索：{item.get('query', '')}")
        elif kind == "error":  # also sent for a hiccup it recovers from
            run.add("do", event.get("message", ""))
        elif kind == "turn.failed":
            run.fail((event.get("error") or {}).get("message", ""))
        elif kind == "turn.completed":
            run.finish()


class Claude:
    id, name, program = "claude-code", "Claude Code", "claude"

    @staticmethod
    def arguments(folders: list[Path], chat: str | None, branch: bool, model: str, effort: str) -> list[str]:
        args = [
            "--print", "--verbose", "--input-format", "stream-json", "--output-format", "stream-json",
            "--permission-mode", "acceptEdits", "--permission-prompt-tool", "stdio",
            "--allowedTools", "Bash(figboard *)", "PowerShell(figboard *)",
            "--disallowedTools", "AskUserQuestion", "EnterPlanMode",  # it asks in words instead
            "--strict-mcp-config",  # no connectors: drawing does not need them, and they are slow to start
        ]
        for folder in folders[1:]:
            args += ["--add-dir", str(folder)]
        if chat:
            args += ["--resume", chat, *(["--fork-session"] if branch else [])]
        if model:
            args += ["--model", model]
        if effort:
            args += ["--effort", effort]
        return args

    @staticmethod
    def models(program: list[str]) -> list[dict]:
        # it answers this greeting without starting a conversation, so nothing is used up
        hello = json.dumps({"type": "control_request", "request_id": "models", "request": {"subtype": "initialize"}})
        said = ask_tool([*program, "--print", "--verbose", "--input-format", "stream-json", "--output-format", "stream-json",
                         "--strict-mcp-config", "--no-session-persistence"], hello + "\n")
        answer = next(event for event in map(json.loads, said.splitlines()) if event.get("type") == "control_response")
        return [{"id": m["value"], "name": m.get("displayName") or m["value"], "about": m.get("description", ""),
                 "older": bool(m.get("overflow")), "efforts": m.get("supportedEffortLevels") or []}
                for m in answer["response"]["response"]["models"] if m["value"] != "default"]

    @staticmethod
    def opening(text: str) -> str:
        return json.dumps({"type": "user", "message": {"role": "user", "content": text}}, ensure_ascii=False)

    @staticmethod
    def read(run: "Run", event: dict) -> None:
        kind = event.get("type")
        if kind == "system" and event.get("subtype") == "init":
            run.met(event.get("session_id"))
        elif kind == "assistant" and not event.get("parent_tool_use_id"):
            for block in event["message"].get("content") or []:
                if block.get("type") == "text":
                    run.add("say", block["text"])
                elif block.get("type") == "tool_use":
                    run.add("do", **describe_tool(block.get("name", ""), block.get("input") or {}))
        elif kind == "control_request" and event["request"].get("subtype") == "can_use_tool":
            run.ask(event["request_id"], event["request"])
        elif kind == "control_cancel_request":
            run.withdraw(event.get("request_id"))
        elif kind == "result":
            if event.get("is_error") or event.get("subtype") != "success":
                run.fail(str(event.get("result") or "\n".join(map(str, event.get("errors") or [])) or event.get("subtype") or ""))
            else:
                run.finish()


TOOLS = {tool.id: tool for tool in (Codex, Claude)}


def find(tool) -> list[str] | None:
    """How to start the tool: its program, or node plus a script."""
    found = shutil.which(tool.program) or shutil.which(tool.program, path=str(Path.home() / ".local" / "bin"))
    if not found:
        return None
    if Path(found).suffix.lower() not in (".cmd", ".bat"):
        return [found]
    # npm's Windows wrapper would pass our arguments through cmd.exe, which
    # reads & and % in a folder name as its own. Start what it wraps instead.
    folder = Path(found).parent
    m = re.search(r'"%(?:~dp0|dp0%)\\?([^"%]*node_modules[^"%]+\.(?:js|cjs|mjs|exe))"', Path(found).read_text(encoding="utf-8", errors="replace"))
    target = folder / m.group(1) if m else None
    if not target or not target.is_file():
        return [found]
    if target.suffix.lower() == ".exe":
        return [str(target)]
    node = folder / "node.exe"
    node = str(node) if node.is_file() else shutil.which("node")
    return [node, str(target)] if node else [found]


def ask_tool(command: list[str], text: str = "") -> str:
    """Run the tool for a piece of information, outside any conversation."""
    done = subprocess.run(command, input=text.encode("utf-8"), capture_output=True, timeout=30, check=True,
                          env=clean_environment(), cwd=str(Path.home()), **HIDDEN)
    return done.stdout.decode("utf-8", "replace")


_models: dict[str, tuple[float, list[dict]]] = {}


def models(tid: str) -> list[dict]:
    """What the tool itself offers: [{id, name, about, older, efforts}]. Empty if
    it cannot say; its own default still works then. Asked again after an hour."""
    if tid not in TOOLS:
        return []
    when, known = _models.get(tid, (0.0, []))
    if known and time.time() - when < 3600:
        return known
    program = find(TOOLS[tid])
    try:
        known = TOOLS[tid].models(program) if program else []
    except (OSError, subprocess.SubprocessError, ValueError, KeyError, TypeError, StopIteration):
        known = []  # an older or newer version that answers differently
    _models[tid] = (time.time(), known)
    return known


def efforts(tid: str, model: str) -> list[str]:
    """The efforts a model takes. With the default model: those every current one takes."""
    listed = models(tid)
    if model:
        return next((m["efforts"] for m in listed if m["id"] == model), [])
    current = [m["efforts"] for m in listed if m["efforts"] and not m["older"]]
    return [e for e in current[0] if all(e in other for other in current)] if current else []


# ---------------------------------------------------------------- saying what it is doing

FIGBOARD_STEPS = {
    "inbox": "读批注", "show": "读批注", "rules": "读风格 Skills", "add": "登记新版本", "reply": "回复批注",
    "check": "自查要保留的地方", "list": "看已有的版本", "status": "看项目情况", "figure": "看图的信息",
    "ref": "整理灵感库", "rule": "提议 Skill", "distill": "提炼风格 Skills",
}


def describe_command(command: str, purpose: str = "") -> dict:
    """A shell command in words, with the command itself as detail."""
    m = re.search(r"""(?:-Command|-lc|-c)\s+(.+)""", command, re.S) if re.match(r'"?[^"\s]*(?:powershell|pwsh|bash|zsh|sh)(?:\.exe)?"?\s', command, re.I) else None
    inner = (m.group(1) if m else command).strip().strip("'\"").strip()
    step = re.search(r"""figboard(?:\.cmd)?["']?\s+([a-z-]+)""", inner)
    text = FIGBOARD_STEPS.get(step.group(1)) if step else None
    return {"text": text or purpose or "运行命令", "detail": inner[:2000]}


def describe_tool(name: str, given: dict) -> dict:
    file = Path(str(given.get("file_path") or given.get("notebook_path") or "")).name
    if name in ("Bash", "PowerShell"):
        return describe_command(str(given.get("command", "")), str(given.get("description", "")))
    if name == "Read":
        return {"text": f"看 {file}"}
    if name in ("Edit", "Write", "NotebookEdit"):
        return {"text": f"改文件 {file}"}
    if name in ("Glob", "Grep"):
        return {"text": f"查找 {given.get('pattern', '')}"}
    if name == "WebSearch":
        return {"text": f"检索：{given.get('query', '')}"}
    if name == "WebFetch":
        return {"text": f"打开网页 {given.get('url', '')}"}
    if name == "Skill":
        return {"text": f"读使用说明 {given.get('skill', '')}"}
    return {"text": name}


def question(request: dict) -> dict:
    """A permission request in words: what it wants, and what "don't ask again" would cover."""
    name, given = request.get("tool_name", ""), request.get("input") or {}
    if name in ("Bash", "PowerShell"):
        text, detail = "想运行一条命令", str(given.get("command", ""))
    elif name in ("Edit", "Write", "NotebookEdit"):
        text, detail = "想改一个文件", str(given.get("file_path") or given.get("notebook_path") or "")
    elif name == "Read":
        text, detail = "想读论文文件夹以外的文件", str(given.get("file_path", ""))
    elif name == "WebFetch":
        text, detail = "想打开一个网页", str(given.get("url", ""))
    elif name == "WebSearch":
        text, detail = "想联网检索", str(given.get("query", ""))
    else:
        text, detail = f"想使用 {name}", json.dumps(given, ensure_ascii=False)
    rules = [s for s in request.get("permission_suggestions") or [] if s.get("type") == "addRules" and s.get("behavior") == "allow"]
    again = "、".join(r.get("ruleContent") or r.get("toolName", "") for s in rules for r in s.get("rules") or [])
    return {"text": text, "purpose": str(given.get("description", "")), "detail": detail[:4000], "again": again[:300]}


# ---------------------------------------------------------------- one conversation

def chat_file(pid: str, fid: str, tool: str) -> Path:
    return CHATS / store.check_id(pid, "项目名") / f"{store.check_id(fid, '图名')}.{tool}.json"


def load_chat(pid: str, fid: str, tool: str) -> dict:
    saved = store.read_json(chat_file(pid, fid, tool), {})
    return {"chat": saved.get("chat"), "log": saved.get("log") or [], "at": saved.get("at", "")}


class Run:
    """One message handed to the tool, until it has finished with it."""

    def __init__(self, project: store.Project, fid: str, tool):
        self.project, self.figure, self.tool = project, fid, tool
        saved = load_chat(project.id, fid, tool.id)
        self.chat, self.log = saved["chat"], saved["log"]
        self.state = "running"    # running -> done | failed | stopped
        self.asks: dict[str, dict] = {}
        self.changes = 0          # grows whenever there is something new to show
        self.process: subprocess.Popen | None = None
        self.begun = False        # the tool accepted the conversation
        self.trouble = ""         # what it said when it did not
        self.lock = threading.RLock()

    # -- what the tool reports

    def add(self, kind: str, text: str = "", detail: str = "") -> None:
        text = text.strip()[:LONGEST]
        if not text:
            return
        entry = {"kind": kind, "text": text, "at": store.now()}
        if detail:
            entry["detail"] = detail
        with self.lock:
            self.log = [*self.log, entry][-KEEP:]
            self.changes += 1
            store.write_json(chat_file(self.project.id, self.figure, self.tool.id),
                             {"chat": self.chat, "at": store.now(), "log": self.log})

    def met(self, chat: str | None) -> None:
        with self.lock:
            self.chat, self.begun = chat or self.chat, True

    def ask(self, rid: str, request: dict) -> None:
        with self.lock:
            self.asks[rid] = {"id": rid, "request": request, **question(request)}
            self.changes += 1

    def withdraw(self, rid: str | None) -> None:
        with self.lock:
            self.asks.pop(rid, None)
            self.changes += 1

    def finish(self) -> None:
        self._end("done")

    def fail(self, message: str) -> None:
        if self.begun:
            return self._end("failed", message)
        self.trouble = message  # _follow decides what to do once it has exited
        self._hush()

    def _hush(self) -> None:
        """Nothing more to say to the tool, which lets it exit."""
        try:
            self.process.stdin.close()
        except (OSError, ValueError, AttributeError):
            pass

    def _end(self, state: str, message: str = "") -> None:
        with self.lock:
            if self.state != "running":
                return
            self.state = state
            self.asks.clear()
            self.changes += 1
            if state == "failed":
                self.add("error", explain(message, self.tool))
            elif state == "stopped":
                self.add("note", "你让它停下了。已经登记的版本和回复都还在。")
        self._hush()

    # -- what the user decides

    def answer(self, rid: str, allow: bool, again: bool) -> None:
        with self.lock:
            ask = self.asks.pop(rid, None)
            if not ask:
                raise FigBoardError("这个问题已经不用回答了。")
            request = ask["request"]
            if allow:
                reply = {"behavior": "allow", "updatedInput": request.get("input") or {}}
                if again:
                    reply["updatedPermissions"] = [
                        {**s, "destination": "session"} for s in request.get("permission_suggestions") or []
                        if s.get("type") == "addRules" and s.get("behavior") == "allow"]
            else:
                reply = {"behavior": "deny", "message": "用户没有允许这一步。换一种不需要它的做法，或者说明为什么需要。"}
            self._write(json.dumps({"type": "control_response", "response": {
                "subtype": "success", "request_id": rid, "response": reply}}, ensure_ascii=False))
        self.add("note", f"你{'允许' if allow else '没有允许'}：{ask['detail'][:200]}")

    def stop(self) -> None:
        self._end("stopped")
        kill(self.process)

    # -- the process

    def _write(self, line: str) -> None:
        try:
            self.process.stdin.write((line + "\n").encode("utf-8"))
            self.process.stdin.flush()
        except (OSError, ValueError):
            raise FigBoardError(f"{self.tool.name} 已经退出了。") from None

    def start(self, text: str, branch_of: str | None, port: int) -> None:
        """`branch_of`: a conversation to branch off; without it our own one goes on, or a new one begins."""
        program = find(self.tool)
        if not program:
            raise FigBoardError(f"这台电脑上没找到 {self.tool.name}（命令 {self.tool.program}）。装好并登录后再试。")
        folders = work_folders(self.project)
        if not folders:
            raise FigBoardError("这个项目登记的工作文件夹都不存在了。用 figboard link 重新登记。")
        self.begun, self.trouble = False, ""
        self.process = subprocess.Popen(
            [*program, *self.tool.arguments(folders, branch_of or self.chat, bool(branch_of), **preference(self.tool.id))],
            cwd=str(folders[0]), env=environment(self.project, self.tool, port),
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
            **(HIDDEN if WINDOWS else {"start_new_session": True}),
        )
        others = [fid for fid in active(self.project.id) if fid != self.figure]
        message = text
        if branch_of or not self.chat:
            message = first_message(self.project, self.figure, text)
        elif others:
            message += f"\n\n（来自画板：{'、'.join(others)} 正由另一个 AI 同时处理。{SHARED}）"
        self._write(self.tool.opening(message))
        if self.tool is Codex:
            self.process.stdin.close()
        threading.Thread(target=self._follow, args=(self.process, text, port), daemon=True).start()

    def _follow(self, process, text: str, port: int) -> None:
        errors: list[str] = []
        pump = threading.Thread(target=lambda: errors.extend(
            line.decode("utf-8", "replace").strip() for line in process.stderr), daemon=True)
        pump.start()
        for raw in process.stdout:
            try:
                event = json.loads(raw.decode("utf-8", "replace"))
            except ValueError:
                continue
            try:
                self.tool.read(self, event)
            except (KeyError, TypeError, AttributeError):  # an event we do not know: newer tools add them
                continue
        process.wait()
        pump.join(2)
        process.stdout.close()
        process.stderr.close()
        if self.state != "running":
            return
        said = self.trouble or "\n".join(line for line in errors if line)[-1500:]
        if not self.begun and re.search(r"no rollout found|no conversation found", said, re.I):
            with self.lock:
                self.chat = None
            self.add("note", "找不到要接着的那段对话（可能是在别的电脑上，或者已经删了），改为开一段新对话。")
            try:
                return self.start(text, None, port)
            except (FigBoardError, OSError) as exc:
                return self._end("failed", str(exc))
        self._end("failed", said or f"{self.tool.name} 没有说明原因就退出了（代码 {process.returncode}）。")


def explain(message: str, tool) -> str:
    message = message.strip() or f"{tool.name} 没有完成，也没有说明原因。"
    if re.search(r"log ?in|logged|auth|api key|401|credential", message, re.I):
        message += f"\n看起来没有登录。在终端里运行一次 {tool.program}，登录后再回来。"
    return message


def kill(process) -> None:
    """Stop the tool and whatever it started."""
    if not process or process.poll() is not None:
        return
    try:
        if WINDOWS:
            subprocess.run(["taskkill", "/PID", str(process.pid), "/T", "/F"], capture_output=True, check=False, **HIDDEN)
        else:
            os.killpg(process.pid, signal.SIGTERM)
    except OSError:
        pass


def work_folders(project: store.Project) -> list[Path]:
    """Where the AI may write: the paper's folders, and the data folder if it lies elsewhere."""
    out: list[Path] = []
    for folder in [*project.workdirs, project.root]:
        folder = Path(folder)
        if folder.is_dir() and not any(store.same_or_inside(folder, seen) for seen in out):
            out.append(folder)
    return out


# Settings a user may have made for the tools. Everything else named like them
# describes the conversation the board itself was started from, if any, and
# would make the tool believe it runs inside that one.
USER_SETTINGS = re.compile(r"CODEX_HOME|CLAUDE_CONFIG_DIR|CLAUDE_CODE_(OAUTH_TOKEN|USE_\w+|GIT_BASH_PATH|MAX_OUTPUT_TOKENS|API_KEY_HELPER\w*)")


def python_for(tool) -> str:
    """The Python that runs `figboard` for the tool. Codex's Windows sandbox cannot
    run one installed for this user only, but always the one it brings along."""
    own = Path.home() / ".cache" / "codex-runtimes" / "codex-primary-runtime" / "dependencies" / "python" / "python.exe"
    return str(own) if WINDOWS and tool is Codex and own.is_file() else sys.executable


def clean_environment() -> dict:
    return {k: v for k, v in os.environ.items()
            if not k.upper().startswith(("CLAUDE", "CODEX")) or USER_SETTINGS.fullmatch(k.upper())}


def environment(project: store.Project, tool, port: int) -> dict:
    env = clean_environment()
    env.update(FIGBOARD_PROJECT=project.id, FIGBOARD_PORT=str(port), FIGBOARD_IN_BOARD="1", FIGBOARD_PYTHON=python_for(tool))
    env["PATH"] = str(BIN) + os.pathsep + env.get("PATH", "")
    return env


# ---------------------------------------------------------------- used by the server

RUNS: dict[tuple[str, str], Run] = {}  # (project, figure) -> the latest run
PORT = store.DEFAULT_PORT              # set by the server
AT_ONCE = 3                            # figures of one project worked on at the same time; each costs its own share of the user's quota
SHARED = "几张图共用的文件（共用的脚本、素材、数据、宏）不要改；非改不可，先在回复里问用户。"


def chosen() -> str:
    """The tool the user picked, or "" while the feature is off, which it is at first."""
    tool = (store.load_config().get("assistant") or {}).get("tool", "")
    return tool if tool in TOOLS else ""


def choose(tool: str) -> dict:
    if tool and tool not in TOOLS:
        raise FigBoardError(f"不认识的工具 {tool}。")
    if tool and not find(TOOLS[tool]):
        raise FigBoardError(f"这台电脑上没找到 {TOOLS[tool].name}（命令 {TOOLS[tool].program}）。装好并登录后再试。")
    config = store.load_config()
    config["assistant"] = {**(config.get("assistant") or {}), "tool": tool}
    store.save_config(config)
    return {"tool": tool}


def preference(tid: str) -> dict:
    """The model and effort picked on the board; "" leaves it to the tool's own settings."""
    saved = (store.load_config().get("assistant") or {}).get(tid) or {}
    return {"model": saved.get("model", ""), "effort": saved.get("effort", "")}


def prefer(model: str, effort: str) -> dict:
    """Remember a choice for the tool in use. Takes effect with the next message."""
    tid = chosen()
    if not tid:
        raise FigBoardError("还没有选用哪个 AI 工具。")
    if model and model not in [m["id"] for m in models(tid)]:
        raise FigBoardError(f"{TOOLS[tid].name} 没有列出模型 {model}。")
    if effort and effort not in efforts(tid, model):
        effort = ""  # this model does not take the effort used before
    config = store.load_config()
    config["assistant"][tid] = {"model": model, "effort": effort}
    store.save_config(config)
    return preference(tid)


def active(pid: str) -> dict[str, Run]:
    """The figures of a project being worked on, each by its own run."""
    return {fid: run for (project, fid), run in list(RUNS.items()) if project == pid and run.state == "running"}


def working(pid: str) -> dict[str, str]:
    """figure -> running | asking | done | failed | stopped, since the board was started."""
    return {fid: "asking" if run.state == "running" and run.asks else run.state
            for (project, fid), run in list(RUNS.items()) if project == pid}


def overview(project: store.Project, fid: str) -> dict:
    """Everything the AI tab shows."""
    tool = chosen()
    out = {"tool": tool, "tools": [{"id": t.id, "name": t.name, "found": bool(find(t))} for t in TOOLS.values()]}
    if not tool:
        return out
    run = RUNS.get((project.id, fid))
    if run and run.tool.id != tool and run.state != "running":
        run = None
    others = [f for f in active(project.id) if f != fid]
    saved = {"chat": run.chat, "log": run.log} if run else load_chat(project.id, fid, tool)
    origin = project.last_chat(fid, tool)
    return {
        **out,
        "tool": run.tool.id if run else tool,
        **preference(run.tool.id if run else tool),
        "state": run.state if run else "",
        "asks": [{k: v for k, v in ask.items() if k != "request"} for ask in run.asks.values()] if run else [],
        "log": saved["log"],
        "chat": bool(saved["chat"]),
        "origin": {"at": origin["at"], "figure": origin["figure"]} if origin and origin["id"] != saved["chat"] else None,
        "full": others if len(others) >= AT_ONCE else [],  # no room for this figure now
    }


def first_message(project: store.Project, fid: str, text: str) -> str:
    fig = next(f for f in project.figures() if f["id"] == fid)
    return f"""{text}

（这条消息来自 FigLoop 画板。项目 {project.id}，图 {fid}「{store.figure_label(fig)}」。
- 按 figboard 技能的说明做。命令直接写 `figboard <命令>`，它已经在 PATH 里；一次只运行一条，不要用管道或 && 连接。
- 只处理这张图。除非用户要求，不要动别的图和论文正文，不要提交 git。
- 别的图可能同时由另一个 AI 在改。{SHARED}
- 用户在画板右侧的窄栏里看你的回复：用短句说做了什么，不贴代码。需要用户拿主意时直接在回复里问，问完就停下。
- 用户在这里说的话不一定写成了批注，照样要做；改完同样登记成新版本。）"""


def start(project: store.Project, fid: str, text: str, begin: str = "") -> dict:
    """Send a message. `begin`: "" goes on with the board's conversation, "branch"
    branches off the one the figure was drawn in, "new" starts from nothing."""
    tool = chosen()
    if not tool:
        raise FigBoardError("还没有选用哪个 AI 工具。")
    text = text.strip()
    if not text:
        raise FigBoardError("先写一句要它做什么。")
    project.figure_dir(fid)
    busy = active(project.id)
    if fid in busy:
        raise FigBoardError(f"{busy[fid].tool.name} 正在处理这张图。等它做完，或者先让它停下。")
    if len(busy) >= AT_ONCE:
        raise FigBoardError(f"已经有 {len(busy)} 张图在处理（{'、'.join(busy)}），最多同时 {AT_ONCE} 张。等一张做完，或者先让它停下。")
    run = Run(project, fid, TOOLS[tool])
    origin = None
    if begin == "branch":
        origin = project.last_chat(fid, tool)
        if not origin:
            raise FigBoardError("没有记录到画这张图的对话，没法接着。")
    if begin:
        run.chat = None
        if run.log:
            run.add("note", f"从这里起，接着 {run.tool.name} 里的那段对话。" if origin else "从这里起是一段新对话。")
    RUNS[(project.id, fid)] = run
    run.add("user", text)
    try:
        run.start(text, origin["id"] if origin else None, PORT)
    except (FigBoardError, OSError) as exc:
        run._end("failed", str(exc))
    return {"state": run.state}


def current(project: store.Project, fid: str) -> Run:
    run = RUNS.get((project.id, fid))
    if not run or run.state != "running":
        raise FigBoardError("现在没有正在进行的处理。")
    return run


def stamp(pid: str) -> str:
    """Changes whenever something about this project's conversations does."""
    return chosen() + "|" + "|".join(f"{fid}:{run.state}:{run.changes}" for (project, fid), run in list(RUNS.items()) if project == pid)


def stop_all() -> None:
    for run in list(RUNS.values()):
        if run.state == "running":
            run.stop()
