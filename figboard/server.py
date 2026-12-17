"""Local web server for the board. Standard library only.

It listens on 127.0.0.1 only and does three things: serves the front-end in
web/, serves files from project data folders, and exposes a small JSON API
that reads and writes the same files the command line uses.
"""
from __future__ import annotations

import base64
import json
import os
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlparse

from . import assistant, report, rules, store
from .store import FigBoardError

CODE = store.code_stamp()  # the program this board runs, even if its files are replaced later
WEB = Path(__file__).resolve().parent.parent / "web"
CUSTOM_WEB = store.HOME / "custom" / "web"  # personal pages and overrides live here
MAX_BODY = 40 * 1024 * 1024
LOCK = threading.Lock()

MIME = {
    ".html": "text/html; charset=utf-8",
    ".htm": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".mjs": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".gif": "image/gif",
    ".webp": "image/webp",
    ".pdf": "application/pdf",
    ".md": "text/markdown; charset=utf-8",
    ".txt": "text/plain; charset=utf-8",
    ".woff2": "font/woff2",
}


# A figure or a saved page may contain scripts. Opened on its own it would count
# as part of the board and could use the API, so it is served as a stranger.
SANDBOX = {"Content-Security-Policy": "sandbox allow-scripts allow-popups allow-popups-to-escape-sandbox"}


# ---------------------------------------------------------------- API actions
# Each action takes the parsed JSON body and returns a JSON-serialisable value.
# To add one, write a function and register it in ACTIONS.

def _project(body) -> store.Project:
    return store.get_project(body.get("project", ""))


def note_create(body):
    return _project(body).create_note(body["figure"], body.get("note") or {})


def note_update(body):
    return _project(body).update_note(body["figure"], body["id"], body.get("patch") or {})


def note_delete(body):
    return _project(body).delete_note(body["figure"], body["id"])


def note_crop(body):
    data = body.get("png", "")
    if "," in data:
        data = data.split(",", 1)[1]
    return _project(body).save_crop(body["figure"], body["id"], base64.b64decode(data))


def note_verdict(body):
    return _project(body).verdict(body["figure"], body["id"], bool(body.get("accept")), body.get("comment", ""))


def note_rebase(body):
    return _project(body).rebase_keep(body["figure"], body["id"], body["version"])


def round_submit(body):
    return _project(body).submit_round(body["figure"])


def version_update(body):
    return _project(body).update_version(body["figure"], body["id"], body.get("patch") or {}, by_user=True)


def version_thumb(body):
    data = body.get("jpg", "")
    if "," in data:
        data = data.split(",", 1)[1]
    return _project(body).save_thumb(body["figure"], body["id"], base64.b64decode(data))


def project_archive(body):
    return store.archive_project(body["project"], bool(body.get("archived")))


def figure_create(body):
    return _project(body).new_figure(body.get("number", ""), body.get("title", ""))


def figure_update(body):
    return _project(body).update_figure(body["figure"], body.get("patch") or {})


def rule_save(body):
    return rules.save(_project(body), body["layer"], body.get("text", ""), body.get("when", ""), body.get("id"))


def rule_drop(body):
    return rules.drop(_project(body), body["id"])


def rule_switch(body):
    return rules.switch(_project(body), body["id"], bool(body.get("off")), bool(body.get("everywhere")))


def rule_decide(body):
    return rules.decide(_project(body), body["id"], bool(body.get("accept")),
                        text=body.get("text"), when=body.get("when"), layer=body.get("layer"))


def guide_seen(body):
    """Which introductions the user has been through: "welcome" or "tour" (both)."""
    if body.get("seen") not in ("welcome", "tour"):
        raise FigBoardError("没有这一步介绍。")
    config = store.load_config()
    config["guide"] = body["seen"]
    store.save_config(config)
    return {"seen": body["seen"]}


def assistant_choose(body):
    return assistant.choose(body.get("tool", ""))


def assistant_prefer(body):
    return assistant.prefer(str(body.get("model") or ""), str(body.get("effort") or ""))


def assistant_start(body):
    return assistant.start(_project(body), body["figure"], body.get("text", ""), body.get("begin", ""))


def assistant_answer(body):
    assistant.current(_project(body), body["figure"]).answer(body["id"], bool(body.get("allow")), bool(body.get("again")))
    return {}


def assistant_stop(body):
    assistant.current(_project(body), body["figure"]).stop()
    return {}


ACTIONS = {
    "guide.seen": guide_seen,
    "assistant.choose": assistant_choose,
    "assistant.prefer": assistant_prefer,
    "assistant.start": assistant_start,
    "assistant.answer": assistant_answer,
    "assistant.stop": assistant_stop,
    "note.create": note_create,
    "note.update": note_update,
    "note.delete": note_delete,
    "note.crop": note_crop,
    "note.verdict": note_verdict,
    "note.rebase": note_rebase,
    "round.submit": round_submit,
    "version.update": version_update,
    "version.thumb": version_thumb,
    "figure.create": figure_create,
    "figure.update": figure_update,
    "project.archive": project_archive,
    "rule.save": rule_save,
    "rule.drop": rule_drop,
    "rule.switch": rule_switch,
    "rule.decide": rule_decide,
}


_preview_tried: set[tuple[str, str, str]] = set()
_preview_lock = threading.Lock()


def fill_previews(project: store.Project, fid: str) -> None:
    """In the background, render previews for versions registered without one.

    Each version is tried once per run of the server. A new preview changes
    version.json, so open boards pick it up on their next poll.
    """
    todo = []
    for v in project.versions(fid):
        key = (project.id, fid, v["id"])
        if not v.get("preview") and v.get("kind") != "image" and key not in _preview_tried:
            _preview_tried.add(key)
            todo.append(v["id"])
    if not todo:
        return

    def work():
        with _preview_lock:  # one headless browser at a time
            for vid in todo:
                try:
                    project.fill_preview(fid, vid)
                except Exception:
                    pass

    threading.Thread(target=work, daemon=True).start()


def stamp(project: store.Project) -> str:
    return f"{project.stamp()}|{rules.stamp(project)}"


def views() -> list[dict]:
    """Built-in views plus personal ones; a personal view with the same id wins."""
    merged = {e["id"]: e for e in store.read_json(WEB / "views.json", [])}
    for entry in store.read_json(CUSTOM_WEB / "views.json", []):
        merged[entry["id"]] = entry
    return list(merged.values())


# ---------------------------------------------------------------- handler

class Handler(BaseHTTPRequestHandler):
    server_version = "FigLoop"
    protocol_version = "HTTP/1.1"
    quiet = True

    def log_message(self, fmt, *args):
        if not self.quiet:
            super().log_message(fmt, *args)

    # -- guards: only this machine's own pages may talk to the server

    def _local(self) -> bool:
        host = (self.headers.get("Host") or "").rsplit(":", 1)[0].strip("[]")
        if host not in ("127.0.0.1", "localhost", "::1"):
            return False
        # a page from anywhere else, another local port included, names itself in Origin
        origin = self.headers.get("Origin")
        return not origin or urlparse(origin).netloc == self.headers.get("Host")

    # -- responses

    def _send(self, status: int, body: bytes, mime: str, extra: dict | None = None):
        self.send_response(status)
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "SAMEORIGIN")
        for name, value in (extra or {}).items():
            self.send_header(name, value)
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def _json(self, value, status: int = 200):
        self._send(status, json.dumps(value, ensure_ascii=False).encode("utf-8"), MIME[".json"])

    def _error(self, status: int, message: str):
        self._json({"error": message}, status)

    def _file(self, base: Path, relative: str, extra: dict | None = None):
        base = base.resolve()
        target = (base / relative).resolve()
        inside = target == base or str(target).startswith(str(base) + os.sep)
        if not inside or not target.is_file():
            return False
        mime = MIME.get(target.suffix.lower(), "application/octet-stream")
        self._send(200, target.read_bytes(), mime, extra)
        return True

    # -- routes

    def do_HEAD(self):
        self.do_GET()

    def do_GET(self):
        if not self._local():
            return self._error(403, "只接受本机访问。")
        url = urlparse(self.path)
        path = unquote(url.path)
        query = {k: v[0] for k, v in parse_qs(url.query).items()}
        try:
            if path in ("/", "/index.html"):
                if not self._file(CUSTOM_WEB, "index.html"):
                    self._file(WEB, "index.html")
            elif path.startswith("/web/"):
                rel = path[len("/web/"):]
                if not (self._file(CUSTOM_WEB, rel) or self._file(WEB, rel)):
                    self._error(404, "没有这个文件。")
            elif path.startswith("/files/"):
                pid, _, rel = path[len("/files/"):].partition("/")
                pdf = rel.lower().endswith(".pdf")  # the browser's PDF reader does not work in a sandbox
                if not self._file(store.get_project(pid).root, rel, None if pdf else SANDBOX):
                    self._error(404, "没有这个文件。")
            elif path == "/api/ping":
                self._json({"app": "figboard", "code": CODE})
            elif path == "/api/views":
                self._json(views())
            elif path == "/api/guide":
                self._json({"seen": store.load_config().get("guide", "")})
            elif path == "/api/tree":
                self._json([{**p, "proposals": rules.pending(store.get_project(p["id"])) if p["exists"] else 0} for p in store.tree()])
            elif path == "/api/state":
                project = store.get_project(query.get("project", ""))
                state = {**project.state(), "rules": rules.overview(project), "stamp": stamp(project)}
                self._json(state)
                for fig in state["figures"]:
                    fill_previews(project, fig["id"])
            elif path == "/api/assistant":
                self._json(assistant.overview(store.get_project(query.get("project", "")), query.get("figure", "")))
            elif path == "/api/assistant/models":
                tool = query.get("tool", "")
                self._json({"models": assistant.models(tool), "efforts": assistant.efforts(tool, "")})
            elif path == "/api/stamp":
                project = query.get("project")
                self._json({"assistant": assistant.stamp(project or ""), "working": assistant.working(project or ""), "stamp": stamp(store.get_project(project)) if project else "", "tree": store.tree_stamp() + "|" + "|".join(map(rules.stamp, store.list_projects()))})
            elif path == "/api/inbox":
                project = store.get_project(query.get("project", ""))
                self._json({"text": report.inbox(project, query.get("figure", "")) + report.habits(project)})
            else:
                self._error(404, "没有这个地址。")
        except FigBoardError as exc:
            self._error(400, str(exc))
        except (BrokenPipeError, ConnectionError):
            pass
        except Exception as exc:  # keep the server alive; show the cause in the board
            self._error(500, f"{type(exc).__name__}: {exc}")

    def do_POST(self):
        if not self._local():
            return self._error(403, "只接受本机访问。")
        action = unquote(urlparse(self.path).path)[len("/api/"):] if self.path.startswith("/api/") else ""
        handler = ACTIONS.get(action)
        if not handler:
            return self._error(404, f"没有这个操作：{action}")
        try:
            length = int(self.headers.get("Content-Length") or 0)
            if length > MAX_BODY:
                return self._error(413, "内容太大。")
            body = json.loads(self.rfile.read(length) or b"{}")
            with LOCK:
                result = handler(body)
            self._json(result)
        except FigBoardError as exc:
            self._error(400, str(exc))
        except (KeyError, ValueError, TypeError) as exc:
            self._error(400, f"请求内容不对：{exc}")
        except Exception as exc:
            self._error(500, f"{type(exc).__name__}: {exc}")


def serve(port: int = store.DEFAULT_PORT, quiet: bool = True) -> None:
    Handler.quiet = quiet
    assistant.PORT = port
    httpd = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    httpd.daemon_threads = True
    print(f"FigLoop 已启动：http://127.0.0.1:{port}/  （按 Ctrl+C 停止）", flush=True)
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\n已停止。")
    finally:
        assistant.stop_all()
        httpd.server_close()
