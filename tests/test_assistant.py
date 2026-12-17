"""The board running an AI tool, with a stand-in program instead of a real one."""
import json
import os
import sys
import tempfile
import threading
import time
import unittest
import urllib.error
import urllib.request
from http.server import ThreadingHTTPServer
from pathlib import Path
from unittest import mock

os.environ["FIGBOARD_HOME"] = tempfile.mkdtemp(prefix="figboard-home-")  # never the user's own folder
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from figboard import assistant, cli, server, store  # noqa: E402

# Says which arguments, folder and message it got, in the words of the tool it plays.
FAKE = r'''
import json, os, sys, time
say = lambda o: print(json.dumps(o), flush=True)
args = sys.argv[1:]
if args[0] == "exec":
    text = sys.stdin.buffer.read().decode("utf-8")
    if "gone" in args:
        sys.exit("Error: thread/fork failed: no rollout found for thread id gone")
    say({"type": "thread.started", "thread_id": "chat-new"})
    if "slow" in text:
        time.sleep(60)
    if "broken" in text:
        say({"type": "turn.failed", "error": {"message": "401 Unauthorized"}}); sys.exit(1)
    say({"type": "item.started", "item": {"type": "command_execution", "command": "bash -lc 'figboard inbox'"}})
    say({"type": "something.new", "item": None})
    say({"type": "item.completed", "item": {"type": "agent_message", "text": json.dumps({
        "args": args, "cwd": os.getcwd(), "text": text, "env": {k: v for k, v in os.environ.items() if k.startswith(("CODEX", "CLAUDE", "FIGBOARD"))}})}})
    say({"type": "turn.completed"})
else:
    text = json.loads(sys.stdin.buffer.readline())["message"]["content"]
    if "gone" in args:
        say({"type": "result", "subtype": "error_during_execution", "is_error": True, "errors": ["No conversation found with session ID: gone"]}); sys.exit(1)
    say({"type": "system", "subtype": "init", "session_id": "chat-claude"})
    say({"type": "control_request", "request_id": "q1", "request": {"subtype": "can_use_tool", "tool_name": "Bash",
        "input": {"command": "python build.py", "description": "Build"},
        "permission_suggestions": [{"type": "addRules", "behavior": "allow", "destination": "localSettings", "rules": [{"toolName": "Bash", "ruleContent": "python build.py"}]}]}})
    answer = json.loads(sys.stdin.buffer.readline())["response"]["response"]
    say({"type": "assistant", "message": {"content": [{"type": "text", "text": json.dumps(answer)}]}})
    say({"type": "result", "subtype": "success", "result": ""})
    sys.stdin.read()
'''


class AssistantTest(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp(prefix="figboard-test-"))
        fake = self.tmp / "fake.py"
        fake.write_text(FAKE, encoding="utf-8")
        for patch in (mock.patch.object(store, "CONFIG", self.tmp / "config.json"),
                      mock.patch.object(assistant, "CHATS", self.tmp / "chats"),
                      mock.patch.object(assistant, "find", lambda tool: [sys.executable, str(fake)])):
            patch.start()
            self.addCleanup(patch.stop)
        assistant.RUNS.clear()
        self.paper = self.tmp / "my paper"
        self.paper.mkdir()
        self.project = store.init_project("p", self.paper / "figboard", workdir=self.paper)
        self.project.add_figure("fig1")
        self.project.add_figure("fig2", "方法总览")

    def say(self, text, begin="", until=lambda run: run.state != "running"):
        assistant.start(self.project, "fig2", text, begin)
        run = assistant.RUNS[("p", "fig2")]
        for _ in range(300):
            if until(run):
                return run
            time.sleep(0.05)
        self.fail(f"still {run.state}: {run.log}")

    def heard(self, run):
        return json.loads([e for e in run.log if e["kind"] == "say"][-1]["text"])

    def test_off_until_chosen(self):
        with self.assertRaises(store.FigBoardError):
            assistant.start(self.project, "fig2", "hi")
        self.assertNotIn("log", assistant.overview(self.project, "fig2"))

    def test_codex_round_and_follow_up(self):
        assistant.choose("codex")
        with mock.patch.dict(os.environ, {"CLAUDECODE": "1", "CLAUDE_CODE_SESSION_ID": "outer", "CODEX_THREAD_ID": "outer", "CODEX_HOME": "/kept"}):
            run = self.say("改一下")
        got = self.heard(run)
        self.assertEqual(run.state, "done")
        self.assertEqual([e["kind"] for e in run.log], ["user", "do", "say"])
        self.assertEqual(run.log[1]["text"], "读批注")
        self.assertIn("workspace-write", got["args"])
        self.assertEqual(Path(got["cwd"]).resolve(), self.paper.resolve())
        self.assertIn("方法总览", got["text"])
        self.assertEqual(got["env"]["CODEX_HOME"], "/kept")
        self.assertFalse({"CLAUDECODE", "CLAUDE_CODE_SESSION_ID", "CODEX_THREAD_ID"} & set(got["env"]))
        got = self.heard(self.say("再改一下"))
        self.assertEqual(got["args"][-3:], ["resume", "chat-new", "-"])
        self.assertEqual(got["text"].strip(), "再改一下")

    def test_branches_off_the_conversation_the_figure_was_drawn_in(self):
        assistant.choose("codex")
        self.project.note_chat("fig1", "codex", "other-figure")
        self.assertEqual(self.project.last_chat("fig2", "codex")["id"], "other-figure")
        self.project.note_chat("fig2", "codex", "drawn-here")
        self.assertEqual(assistant.overview(self.project, "fig2")["origin"]["figure"], "fig2")
        self.assertEqual(self.heard(self.say("接着", "branch"))["args"][-3:], ["fork", "drawn-here", "-"])

    def test_conversation_missing_on_this_computer(self):
        for tool in ("codex", "claude-code"):
            with self.subTest(tool):
                assistant.choose(tool)
                self.project.note_chat("fig2", tool, "gone")
                run = self.say("接着", "branch", until=lambda r: r.state != "running" or r.asks)
                self.assertTrue(any("找不到" in e["text"] for e in run.log), run.log)
                if run.asks:
                    run.answer("q1", True, False)
                for _ in range(100):
                    if run.state != "running":
                        break
                    time.sleep(0.05)
                self.assertEqual(run.state, "done", run.log)

    def test_claude_asks_and_gets_the_answer(self):
        assistant.choose("claude-code")
        run = self.say("画", until=lambda r: r.asks)
        shown = assistant.overview(self.project, "fig2")["asks"][0]
        self.assertEqual((shown["detail"], shown["again"]), ("python build.py", "python build.py"))
        self.assertNotIn("request", shown)
        run.answer("q1", True, True)
        for _ in range(100):
            if run.state != "running":
                break
            time.sleep(0.05)
        got = self.heard(run)
        self.assertEqual(got["behavior"], "allow")
        self.assertEqual(got["updatedPermissions"][0]["destination"], "session")  # never written to the user's settings

    def test_model_and_effort(self):
        offered = [{"id": "big", "name": "Big", "about": "", "older": False, "efforts": ["low", "high", "max"]},
                   {"id": "small", "name": "Small", "about": "", "older": False, "efforts": ["low", "high"]},
                   {"id": "plain", "name": "Plain", "about": "", "older": True, "efforts": []}]
        assistant.choose("codex")
        with mock.patch.object(assistant, "models", lambda tool: offered):
            self.assertEqual(assistant.efforts("codex", ""), ["low", "high"])
            assistant.prefer("big", "max")
            args = self.heard(self.say("画"))["args"]
            self.assertEqual(args[args.index("--model") + 1], "big")
            self.assertIn('model_reasoning_effort="max"', args)
            self.assertEqual(assistant.prefer("small", "max"), {"model": "small", "effort": ""})
            for wrong in ("unknown", "--dangerous"):
                with self.assertRaises(store.FigBoardError):
                    assistant.prefer(wrong, "")
            assistant.choose("claude-code")  # each tool keeps its own choice
            self.assertEqual(assistant.preference("claude-code"), {"model": "", "effort": ""})
            self.assertEqual(assistant.preference("codex")["model"], "small")
        self.assertEqual(assistant.Claude.arguments([self.paper], None, False, "opus", "high")[-4:], ["--model", "opus", "--effort", "high"])
        self.assertNotIn("--model", assistant.Claude.arguments([self.paper], "x", True, "", ""))

    def test_several_figures_at_once(self):
        assistant.choose("codex")
        self.say("第一次")
        for fig in ("fig3", "fig4"):
            self.project.add_figure(fig)
        for fig in ("fig1", "fig3"):
            assistant.start(self.project, fig, "slow")
        self.assertEqual(assistant.working("p"), {"fig2": "done", "fig1": "running", "fig3": "running"})
        self.assertIn("fig1、fig3 正由另一个 AI", self.heard(self.say("再改"))["text"])  # the third one, and it is told
        run = self.say("slow", until=lambda r: r.begun)
        with self.assertRaisesRegex(store.FigBoardError, "这张图"):  # one thing at a time on a figure
            assistant.start(self.project, "fig2", "hi")
        with self.assertRaisesRegex(store.FigBoardError, "最多同时"):
            assistant.start(self.project, "fig4", "hi")
        self.assertEqual(len(assistant.overview(self.project, "fig4")["full"]), 3)
        self.assertEqual(assistant.overview(self.project, "fig2")["full"], [])
        run.stop()
        run.process.wait(10)
        self.assertEqual(assistant.working("p"), {"fig2": "stopped", "fig1": "running", "fig3": "running"})
        self.assertEqual(assistant.overview(self.project, "fig4")["full"], [])
        assistant.stop_all()
        for other in assistant.RUNS.values():
            other.process.wait(10)

    def test_failure_is_shown(self):
        assistant.choose("codex")
        run = self.say("broken")
        self.assertEqual(run.state, "failed")
        self.assertIn("没有登录", run.log[-1]["text"])

    def test_commands_remember_the_conversation(self):
        chat = "01a2804d-b456-7aa3-898d-b1596404eda8"
        figure = self.tmp / "a.svg"
        figure.write_text('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"/>', encoding="utf-8")
        clean = {k: v for k, v in os.environ.items() if not k.startswith(("CLAUDE", "CODEX"))}
        with mock.patch.dict(os.environ, {**clean, "CODEX_THREAD_ID": chat}, clear=True):
            self.assertEqual(cli.main(["add", str(figure), "--project", "p", "--figure", "fig2", "--summary", "x", "--no-render"]), 0)
        self.assertEqual(self.project.last_chat("fig2", "codex")["id"], chat)
        with mock.patch.dict(os.environ, {**clean, "CODEX_THREAD_ID": chat[::-1], "FIGBOARD_IN_BOARD": "1"}, clear=True):
            self.assertIsNone(cli.conversation())


class IsolationTest(unittest.TestCase):
    """A figure with scripts in it must not be able to use the board."""

    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp(prefix="figboard-test-"))
        patch = mock.patch.object(store, "CONFIG", self.tmp / "config.json")
        patch.start()
        self.addCleanup(patch.stop)
        project = store.init_project("p", self.tmp / "data")
        (project.root / "x.svg").write_text("<svg/>", encoding="utf-8")
        (project.root / "x.pdf").write_bytes(b"%PDF")
        self.httpd = ThreadingHTTPServer(("127.0.0.1", 0), server.Handler)
        threading.Thread(target=self.httpd.serve_forever, daemon=True).start()
        self.addCleanup(self.httpd.server_close)
        self.addCleanup(self.httpd.shutdown)
        self.base = f"http://127.0.0.1:{self.httpd.server_port}"

    def test_project_files_are_served_as_strangers(self):
        policy = lambda path: urllib.request.urlopen(self.base + path).headers.get("Content-Security-Policy") or ""
        self.assertIn("sandbox", policy("/files/p/x.svg"))
        self.assertNotIn("allow-same-origin", policy("/files/p/x.svg"))
        self.assertEqual(policy("/files/p/x.pdf"), "")
        self.assertEqual(policy("/"), "")

    def test_introduction_is_remembered(self):
        with urllib.request.urlopen(f"{self.base}/api/guide") as answer:
            self.assertEqual(json.load(answer), {"seen": ""})
        for seen, status in (("welcome", 200), ("tour", 200), ("other", 400)):
            request = urllib.request.Request(f"{self.base}/api/guide.seen", json.dumps({"seen": seen}).encode(), method="POST")
            try:
                with urllib.request.urlopen(request) as answer:
                    self.assertEqual(answer.status, status)
            except urllib.error.HTTPError as error:
                self.assertEqual(error.code, status)
        self.assertEqual(store.load_config()["guide"], "tour")

    def test_only_the_board_itself_may_post(self):
        def status(origin):
            request = urllib.request.Request(self.base + "/api/assistant.choose", data=b'{"tool": ""}', headers={"Origin": origin} if origin else {})
            try:
                return urllib.request.urlopen(request).status
            except urllib.error.HTTPError as exc:
                return exc.code
        self.assertEqual(status(self.base), 200)
        for stranger in ("null", "http://127.0.0.1:3000", "https://example.com"):
            self.assertEqual(status(stranger), 403, stranger)


if __name__ == "__main__":
    unittest.main()
