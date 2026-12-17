"""Run with:  python -m unittest discover -s tests

Covers the life of a note, which is the contract between the board and agents.
"""
import json
import os
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from pathlib import Path

HOME = tempfile.mkdtemp(prefix="figboard-test-")
os.environ["FIGBOARD_HOME"] = HOME  # must be set before the import below
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from figboard import cli, collect, draw, keeps, render, report, rules, store  # noqa: E402
from figboard.store import FigBoardError  # noqa: E402

SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 400"><text x="10" y="40">Planner</text></svg>'


class NoteLifeTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.work = Path(tempfile.mkdtemp(prefix="figboard-work-"))
        cls.src = cls.work / "fig.svg"
        cls.src.write_text(SVG, encoding="utf-8")
        cls.project = store.init_project("demo", cls.work / "data", "Demo", cls.work)
        cls.project.add_figure("fig1", "Test figure")

    def add(self, **kw):
        return self.project.add_version("fig1", self.src, render=False, **kw)

    def test_1_versions_are_numbered_and_immutable(self):
        first = self.add(vid="N01", summary="first")
        second = self.add(parent="N01")
        self.assertEqual((first["id"], second["id"], second["parent"]), ("N01", "N02", "N01"))
        self.assertEqual(first["size"], [800.0, 400.0])
        with self.assertRaises(FigBoardError):
            self.add(vid="n01")  # ids are unique regardless of case
        with self.assertRaises(FigBoardError):
            self.add(parent="missing")

    def test_a_file_being_written_is_waited_for(self):
        file = Path(tempfile.mkdtemp()) / "n1.json"
        file.touch()  # a new note reserves its name first, the board may look right then
        late = threading.Thread(target=lambda: (time.sleep(0.05), store.write_json(file, {"id": "n1"})))
        late.start()
        self.assertEqual(store.read_json(file), {"id": "n1"})
        late.join()

    def test_2_round_trip(self):
        p = self.project
        fix = p.create_note("fig1", {"version": "N01", "type": "fix", "anchor": {"x": 0.9, "y": 0.1, "w": 0.5, "h": 0.1}, "comment": "shorten"})
        keep = p.create_note("fig1", {"version": "N01", "type": "keep", "anchor": {"x": 0.2, "y": 0.2}})
        self.assertEqual((fix["id"], keep["id"], fix["status"]), ("n1", "n2", "draft"))
        self.assertEqual(fix["anchor"]["w"], 0.1)  # clipped to the figure

        self.assertNotIn("n1", report.inbox(p, "fig1").split("保留约束")[0])  # drafts stay private
        self.assertEqual(p.submit_round("fig1"), {"round": 1, "submitted": 2})
        self.assertEqual((p.note("fig1", "n1")["status"], p.note("fig1", "n2")["status"]), ("open", "standing"))
        self.assertIn("## n1", report.inbox(p, "fig1"))

        with self.assertRaises(FigBoardError):
            p.reply_note("fig1", "n1", "done", "changed")  # done needs a version
        with self.assertRaises(FigBoardError):
            p.reply_note("fig1", "n2", "done", "x", "N02")  # keep notes are not tasks
        p.reply_note("fig1", "n1", "done", "shortened", "N02", by="tester")
        self.assertEqual(p.note("fig1", "n1")["status"], "answered")

        with self.assertRaises(FigBoardError):
            p.verdict("fig1", "n1", False, "")  # sending back needs a reason
        p.verdict("fig1", "n1", False, "still too long")
        self.assertEqual(p.note("fig1", "n1")["status"], "open")
        self.assertIn("用户 退回：still too long", report.inbox(p, "fig1"))

        p.reply_note("fig1", "n1", "done", "shorter", "N02")
        p.verdict("fig1", "n1", True)
        self.assertEqual(p.note("fig1", "n1")["status"], "done")
        self.assertIn("现在没有待处理的批注", report.inbox(p, "fig1"))

        # closed by mistake: it can still be sent back, but not closed twice
        with self.assertRaises(FigBoardError):
            p.verdict("fig1", "n1", True)
        p.verdict("fig1", "n1", False, "on second thought")
        self.assertEqual(p.note("fig1", "n1")["status"], "open")
        self.assertIn("用户 退回：on second thought", report.inbox(p, "fig1"))
        with self.assertRaises(FigBoardError):
            p.verdict("fig1", "n1", False, "again")  # it is the agent's turn now

    def test_4_figures_follow_the_paper(self):
        p = self.project
        p.add_figure("fig10")                      # number taken from the name
        p.add_figure("figS1", "Ablation")
        p.add_figure("poster", "Poster")           # no number
        made = p.new_figure("2", "Overview")       # created from the board: id is derived
        self.assertEqual((made["id"], made["number"]), ("fig2", "2"))
        self.assertEqual(p.new_figure("2", "Again")["id"], "fig2-2")
        p.update_figure("fig1", {"number": "1"})
        order = [f["id"] for f in p.figures()]
        self.assertEqual(order, ["fig1", "fig2", "fig2-2", "fig10", "figS1", "poster"])
        self.assertEqual(store.figure_label(p.figures()[4]), "Figure S1 · Ablation")
        self.assertEqual(store.figure_label(p.figures()[5]), "Poster")

        p.update_figure("poster", {"archived": True})
        p.update_version("fig1", "N02", {"archived": True})
        node = next(n for n in store.tree() if n["id"] == "demo")
        poster = next(f for f in node["figures"] if f["id"] == "poster")
        first = next(f for f in node["figures"] if f["id"] == "fig1")
        self.assertTrue(poster["archived"])
        self.assertEqual((first["versions"], first["waiting"]), (2, 0))
        self.assertTrue(p.version("fig1", "N02")["archived"])
        with self.assertRaises(FigBoardError):
            p.new_figure("", "")

    def test_5_directions_and_thumbnails(self):
        p = self.project
        p.add_figure("dir", "Directions")
        add = lambda **kw: p.add_version("dir", self.src, render=False, **kw)
        add(vid="A01", group="sketch")
        self.assertEqual(add(parent="A01")["group"], "sketch")                    # a revision stays in its direction
        self.assertEqual(add(parent="A01", group="redraw", vid="B01")["group"], "redraw")  # unless it starts a new one
        self.assertEqual(add(vid="C01")["group"], "")                             # no parent, no direction given
        self.assertEqual(p.update_version("dir", "C01", {"group": "  sketch  ", "name": "x"})["group"], "sketch")
        with self.assertRaises(FigBoardError):
            p.update_version("dir", "C01", {"name": " "})

        self.assertIsNone(next(v for v in p.versions("dir") if v["id"] == "A01")["thumb"])
        with self.assertRaises(FigBoardError):
            p.save_thumb("dir", "A01", b"not a jpeg")
        p.save_thumb("dir", "A01", b"\xff\xd8\xff\xe0 tiny")
        self.assertEqual(next(v for v in p.versions("dir") if v["id"] == "A01")["thumb"], store.THUMB)

    def test_6_missing_preview_is_filled_later(self):
        from figboard import render
        p = self.project
        p.add_figure("pv", "Preview")
        meta = p.add_version("pv", self.src, vid="A01", render=False)  # as a sandboxed agent leaves it
        self.assertIsNone(meta["preview"])
        real = render.screenshot
        try:
            render.screenshot = lambda src, out, size, **kw: bool(out.write_bytes(b"\x89PNG fake"))
            p.update_version("pv", "A01", {"starred": True})
            self.assertTrue(p.fill_preview("pv", "A01"))
            self.assertFalse(p.fill_preview("pv", "A01"))  # nothing left to do
        finally:
            render.screenshot = real
        after = p.version("pv", "A01")
        self.assertEqual(after["preview"], "preview.png")
        self.assertTrue(after["starred"])

    def test_7_references_belong_to_the_project(self):
        p = self.project
        before = p.stamp()
        ref = p.add_reference(self.src, title="Reading notes", note="why")
        self.assertEqual((ref["id"], ref["entry"]), ("r1", "reference" + self.src.suffix))
        self.assertTrue((p.root / "references" / "r1" / ref["entry"]).is_file())
        self.assertNotEqual(p.stamp(), before)  # open boards notice it
        self.assertEqual(p.add_reference(self.src)["id"], "r2")
        with self.assertRaises(FigBoardError):
            p.add_reference(self.src, rid="r1")
        page = self.src.parent / "page.html"
        page.write_text(f'<img alt="a" src="{self.src.name}"><img src="gone.png"><img src="https://example.org/x.png">', encoding="utf-8")
        new = p.add_reference(page, rid="r1", replace=True)
        self.assertEqual((new["title"], new["note"], new["entry"]), ("Reading notes", "why", "index.html"))  # kept
        self.assertEqual((new["embedded"], len(new["problems"])), (1, 1))  # web pictures stay links unless asked
        text = (p.root / "references" / "r1" / "index.html").read_text(encoding="utf-8")
        self.assertIn('src="data:image/svg+xml;base64,', text)
        self.assertIn("https://example.org/x.png", text)
        self.assertFalse((p.root / "references" / "r1" / ("reference" + self.src.suffix)).exists())
        shown = next(t for t in store.tree() if t["id"] == p.id)["references"]
        self.assertEqual([r["id"] for r in shown], ["r1", "r2"])

    def test_3_project_is_resolved_from_the_folder(self):
        self.assertEqual(store.resolve_project(cwd=self.work).id, "demo")
        with self.assertRaises(FigBoardError):
            store.resolve_project(cwd=Path(tempfile.gettempdir()))

    def test_8_keep_notes_follow_the_line_of_revisions(self):
        p = self.project
        p.add_figure("figK", "keeps")
        add = lambda **kw: p.add_version("figK", self.src, render=False, **kw)["id"]
        first, second, other = add(vid="K01"), add(parent="K01"), add(vid="X01")
        third = add(parent=second)
        keep = p.create_note("figK", {"version": first, "type": "keep", "anchor": {"x": 0, "y": 0, "w": 0.5, "h": 0.5}, "target": {"texts": ["old"]}})
        self.assertEqual(p.keeps_for("figK", second), [])  # still a draft
        p.submit_round("figK")
        self.assertEqual([n["id"] for n in p.keeps_for("figK", second)], [keep["id"]])
        self.assertEqual(p.keeps_for("figK", other), [])  # drawn from scratch: no promise
        self.assertEqual(p.keeps_for("figK", None), [])
        note = p.rebase_keep("figK", keep["id"], third)
        self.assertEqual((note["version"], note["status"], note["target"]["texts"]), (third, "standing", []))
        self.assertEqual(p.keeps_for("figK", second), [])

    def test_9_print_width(self):
        p = self.project
        p.add_figure("figP", "print")
        self.assertEqual(p.update_figure("figP", {"print_width": "6.75in"})["print_width"], 171.45)
        self.assertEqual(p.update_figure("figP", {"print_width": 89})["print_width"], 89)
        for wrong in ("wide", "2mm", "6.7.5in"):
            with self.assertRaises(FigBoardError):
                p.update_figure("figP", {"print_width": wrong})
        p.add_version("figP", self.src, vid="P01", render=False)
        p.update_figure("figP", {"print_width": 25.4 * 5})  # 800 units on 360 pt
        self.assertIn("字号 13.3", report.inbox(p, "figP"))
        self.assertIsNone(p.update_figure("figP", {"print_width": None})["print_width"])
        self.assertNotIn("印刷宽度", report.inbox(p, "figP"))

    def test_f_captions_follow_the_versions(self):
        p = self.project
        p.add_figure("figC", "caption")
        p.add_version("figC", self.src, vid="C01", render=False)
        self.assertFalse(p.version("figC", "C01").get("caption"))
        self.assertNotIn("## 图注", report.inbox(p, "figC"))

        tex = self.work / "cap.tex"
        tex.write_text("\\textbf{Overview.} Budget $B$.", encoding="utf-8")
        cli.main(["caption", "C01", str(tex), "--project", "demo", "--figure", "figC"])
        self.assertEqual(p.version("figC", "C01")["caption"], "\\textbf{Overview.} Budget $B$.")
        p.add_version("figC", self.src, parent="C01", render=False)
        self.assertEqual(p.version("figC", "C02")["caption"], p.version("figC", "C01")["caption"])
        p.add_version("figC", self.src, parent="C02", caption="New words.", render=False)
        self.assertEqual(p.version("figC", "C03")["caption"], "New words.")
        self.assertNotIn("论文里的图注也要同步", report.inbox(p, "figC"))

        # the paper has to follow what the user writes on the board
        p.update_version("figC", "C03", {"caption": "My words."}, by_user=True)
        self.assertIn("论文里的图注也要同步）：My words.", report.inbox(p, "figC"))
        p.update_version("figC", "C03", {"name": "renamed"}, by_user=True)
        self.assertEqual(p.version("figC", "C03")["caption"], "My words.")
        p.update_version("figC", "C03", {"caption": "Their words."})
        self.assertNotIn("论文里的图注也要同步", report.inbox(p, "figC"))
        with self.assertRaises(FigBoardError):
            cli.caption_text("missing.tex")

    def test_b_rules_need_the_users_yes(self):
        p = store.init_project("rules", self.work / "rules", "Rules", self.work / "r")
        p.add_figure("fig1", "one")
        p.add_version("fig1", self.src, vid="N01", render=False)
        ids = [p.create_note("fig1", {"version": "N01", "type": "keep", "anchor": {"x": 0, "y": 0}})["id"] for _ in range(2)]
        self.assertEqual(rules.signals(p), [])  # drafts say nothing yet
        p.submit_round("fig1")
        self.assertEqual(len(rules.signals(p)), 2)

        mine = rules.propose(p, "me", "solid  headers", source=[f"fig1:{ids[0]}"])
        local = rules.propose(p, "paper", "the decoder is orange")
        self.assertNotIn("solid headers", rules.text(p))  # a proposal has no effect
        with self.assertRaises(FigBoardError):
            rules.propose(p, "me", "solid headers")
        with self.assertRaises(FigBoardError):
            rules.propose(p, "me", "no such note", source=["fig1:n99"])
        rule = rules.decide(p, mine["id"], True, text="solid dark headers")
        self.assertEqual((rule["id"], rule["from"]), ("m1", [f"fig1:{ids[0]}"]))
        rules.decide(p, local["id"], False)
        self.assertEqual([r["text"] for r in rules.overview(p)["rejected"]], ["the decoder is orange"])
        with self.assertRaises(FigBoardError):  # a rejected rule does not come back
            rules.propose(p, "me", "the decoder is orange")
        self.assertIn("solid dark headers", report.inbox(p, "fig1"))

        self.assertEqual(report.habits(p), "")  # nothing to work on, nothing to look for
        p.create_note("fig1", {"version": "N01", "type": "fix", "comment": "bigger", "anchor": {"x": 0, "y": 0}})
        p.submit_round("fig1")
        self.assertIn(f"- fig1:{ids[0]} ", report.habits(p))
        self.assertIn("the decoder is orange", report.habits(p))  # so it is not proposed again

        moved = rules.save(p, "paper", rule["text"], rid="m1")
        seen = rules.overview(p)
        self.assertEqual((moved["id"], moved["from"], seen["me"]), ("p1", rule["from"], []))
        rules.drop(p, "g1")
        self.assertNotIn("- g1 ", rules.text(p))
        rules.switch(p, "g1", off=False, everywhere=True)
        self.assertIn("- g1 ", rules.text(p))

    def test_proposals_from_several_programs_are_all_kept(self):
        p = store.init_project("busy", self.work / "busy", "Busy", self.work / "sx")
        code = ("import sys; sys.path.insert(0, sys.argv[1]); from figboard import rules, store; p = store.Project('p', {'data': sys.argv[2]})\n"
                "for i in range(8): rules.propose(p, 'paper', f'{sys.argv[3]} {i}'); rules.mark_read(p)")
        repo = str(Path(__file__).resolve().parent.parent)
        runs = [subprocess.Popen([sys.executable, "-c", code, repo, str(p.root), who]) for who in "abcd"]
        self.assertEqual([r.wait(60) for r in runs], [0] * 4)
        kept = rules.overview(p)["proposals"]
        self.assertEqual((len(kept), len({x["id"] for x in kept})), (32, 32))
        self.assertEqual([f.name for f in p.root.glob("rules.json*")], ["rules.json"])  # no lock or half-written file stays
        lock = p.root / "rules.json.lock"  # what a program that was stopped leaves behind
        lock.touch()
        os.utime(lock, (1, 1))
        rules.propose(p, "paper", "after a crash")

    def test_g_rules_can_be_switched_one_by_one(self):
        a = store.init_project("swa", self.work / "swa", "A", self.work / "sa")
        b = store.init_project("swb", self.work / "swb", "B", self.work / "sb")
        mine = rules.save(a, "me", "switch me")["id"]
        own = rules.save(a, "paper", "orange decoder")["id"]
        state = lambda p, rid: next((r["off"], r["here"]) for k in rules.LABEL for r in rules.overview(p)[k] if r["id"] == rid)

        rules.switch(a, mine, off=True)  # one paper only
        self.assertEqual((state(a, mine), state(b, mine)), ((True, True), (False, False)))
        self.assertNotIn("switch me", rules.text(a))
        self.assertIn("switch me", rules.text(b))
        self.assertEqual([r["id"] for r in rules.unused(a)], [mine])
        rules.switch(a, mine, off=True, everywhere=True)  # what A does is now the usual
        self.assertEqual((state(a, mine), state(b, mine)), ((True, False), (True, False)))
        rules.switch(b, mine, off=False)  # B goes its own way, and keeps it
        rules.switch(a, "g1", off=True, everywhere=True)
        self.assertEqual((state(a, mine), state(b, mine), state(b, "g1")), ((True, False), (False, True), (True, False)))
        rules.switch(a, "g1", off=False, everywhere=True)

        rules.switch(a, own, off=True, everywhere=True)  # a rule of the paper exists only there
        self.assertEqual(state(a, own), (True, True))
        self.assertNotIn(own, rules._load(a, "me").get("off", []))

        rules.switch(b, "general", off=True)  # a whole layer, whose rules keep their state
        self.assertNotIn("- g1 ", rules.text(b))
        self.assertIn("- g1 ", rules.text(a))
        self.assertEqual(state(b, "g1"), (False, False))
        rules.switch(b, "general", off=False)
        self.assertEqual(rules._load(b, "paper")["use"], {mine: True})
        with self.assertRaises(FigBoardError):
            rules.switch(b, "general", off=True, everywhere=True)
        with self.assertRaises(FigBoardError):
            rules.switch(b, "m999", off=True)

        moved = rules.save(a, "paper", "switch me", rid=mine)["id"]  # still off after moving
        self.assertTrue(state(a, moved)[0])
        rules.drop(a, moved)
        self.assertNotEqual(rules.save(a, "paper", "another")["id"], moved)  # no reused id, so not off by accident
        self.assertNotIn(mine, rules._load(a, "me").get("off", []))

    def test_h_projects_are_put_away_and_the_example_comes_once(self):
        p = store.init_project("away", self.work / "away", "Away", self.work / "aw")
        listed = lambda pid: next(x["archived"] for x in store.tree() if x["id"] == pid)
        store.archive_project("away", True)
        self.assertTrue(listed("away"))
        self.assertEqual(store.resolve_project(cwd=self.work / "aw").id, "away")  # work in its folder still finds it
        store.archive_project("away", False)
        self.assertFalse(listed("away"))
        self.assertNotIn("archived", store.load_config()["projects"]["away"])
        with self.assertRaises(FigBoardError):
            store.archive_project("nobody", True)

        self.assertIsNone(store.add_example())  # this user has projects
        made = store.add_example(always=True)
        self.assertIsNone(store.add_example(always=True))
        self.assertNotEqual(made.root.parent, Path(store.__file__).resolve().parent.parent)  # a copy
        self.assertEqual([f["id"] for f in made.figures()], ["fig1", "fig2", "practice"])
        self.assertEqual({n["status"] for n in made.notes("fig2")}, {"done", "answered", "standing"})
        self.assertEqual((rules.pending(made), len(made.references())), (4, 1))
        for file in (Path(store.__file__).resolve().parent.parent / "example").rglob("*.json"):
            self.assertNotRegex(file.read_text(encoding="utf-8"), r"[A-Za-z]:\\\\|/Users/|/home/")  # nobody's folders

    def test_c_settled_notes_are_counted_once(self):
        p = store.init_project("count", self.work / "count", "Count", self.work / "c")
        p.add_figure("fig1", "one")
        p.add_version("fig1", self.src, vid="N01", render=False)
        clock, store.now = store.now, lambda: f"2030-01-01T00:00:{self.tick:02d}"
        try:
            def keep(at):
                self.tick = at
                p.create_note("fig1", {"version": "N01", "type": "keep", "anchor": {"x": 0, "y": 0}})
                p.submit_round("fig1")
            keep(1)
            self.tick = 2
            rules.mark_read(p)
            keep(3)  # settled while the agent was reading
            rules.mark_distilled(p)
            self.assertEqual(len(rules.signals(p)), 1)
            self.assertEqual(len(rules.signals(p, everything=True)), 2)
        finally:
            store.now = clock

    def test_d_shared_rules_are_read_once_per_person(self):
        folder = self.work / "shared"
        folder.mkdir()
        def share(name, **data):
            (folder / name).write_text(json.dumps({"kind": "figboard-rules", **data}), encoding="utf-8")
        share("a-old.json", id="a", date="2026-01-01", rules=[{"text": "old wording"}])
        share("a-new.json", id="a", date="2026-02-01", venue="ICML", rules=[{"text": "new wording"}], off=["g2"])
        share("b.json", id="b", date="2026-01-05", rules=[{"text": "dark headers", "when": "overview"}])
        (folder / "other.json").write_text("[1]", encoding="utf-8")
        (folder / "broken.json").write_text("{", encoding="utf-8")
        shares, skipped = collect.read(folder)
        self.assertEqual((len(shares), skipped), (2, ["broken.json", "other.json"]))
        text = collect.report(folder)
        self.assertIn("new wording", text)
        self.assertNotIn("old wording", text)
        self.assertIn("（1 人停用）", text)

    def test_e_setup_writes_only_into_tools_that_exist(self):
        home = self.work / "home"
        (home / "claude").mkdir(parents=True)
        keep = {k: os.environ.get(k) for k in ("CLAUDE_CONFIG_DIR", "CODEX_HOME")}
        os.environ.update(CLAUDE_CONFIG_DIR=str(home / "claude"), CODEX_HOME=str(home / "codex"))
        try:
            cli.main(["setup"])
        finally:
            for k, v in keep.items():
                os.environ.pop(k) if v is None else os.environ.update({k: v})
        page = home / "claude" / "skills" / "figboard" / "SKILL.md"
        self.assertNotIn("{{REPO", page.read_text(encoding="utf-8"))
        self.assertFalse((home / "codex").exists())
        self.assertFalse(cli.write_skill(page.parent))  # already current

    @unittest.skipUnless(render.find_browser(), "needs Chrome or Edge")
    def test_a_changed_region_is_noticed(self):
        page = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 400"><rect width="800" height="400" fill="#fff"/>' \
               '<rect x="40" y="40" width="200" height="90" fill="{fill}"/><text x="60" y="90" font-size="24">{text}</text><text x="500" y="300" font-size="24">{far}</text></svg>'
        def shot(name, **kw):
            src, out = self.work / f"{name}.svg", self.work / f"{name}.png"
            src.write_text(page.format(**{"fill": "#eaf6ef", "text": "Planner", "far": "note", **kw}), encoding="utf-8")
            self.assertTrue(render.screenshot(src, out, [800, 400]))
            return out
        region = {"x": 0, "y": 0, "w": 0.4, "h": 0.4}
        base = shot("base")
        results = keeps.compare([(base, after, region) for after in (
            shot("far", far="other"), shot("word", text="Planners"), shot("pale", fill="#eef3fa"))])
        self.assertEqual([r["result"] for r in results], ["same", "changed", "changed"])

    def script(self, name, text):
        path = self.work / f"{name}.js"
        path.write_text(text, encoding="utf-8")
        return path, self.work / f"{name}.html"

    @unittest.skipUnless(render.find_browser(), "needs Chrome or Edge")
    def test_a_script_becomes_a_finished_figure(self):
        mine = store.HOME / "shapes"
        mine.mkdir(parents=True, exist_ok=True)
        (mine / "cell.js").write_text("// needs: data\nconst cell = (x, y) => surface(x, y, 60, (u, v) => u * v);", encoding="utf-8")
        made = draw.draw(*self.script("good", "// size: 600 x 300\n// shapes: cell\npart('planner', '', () => panel(20, 20, 260, 200, 'Planner')); cell(400, 40); math(440, 200, '*x*~2~');"))
        page = made["files"][0].read_text(encoding="utf-8")
        self.assertEqual((made["found"], made["texts"]), ([], 2))
        self.assertNotIn("<script", page)
        self.assertIn('data-part="planner"', page)
        self.assertTrue(draw.pdf(made["files"][0], made["size"], 80).read_bytes().startswith(b"%PDF"))
        p = self.project
        p.add_figure("figD", "Drawn")
        version = p.add_version("figD", made["files"][0], vid="D01", render=False)
        self.assertEqual(version["size"], [600.0, 300.0])
        self.assertEqual(version["attachments"], ["attachments/good.js", "attachments/good.pdf", "attachments/good.svg"])
        # the agent is sent to the script, and to the copy kept with the version once the script is gone
        p.create_note("figD", {"version": "D01", "type": "fix", "anchor": {"x": 0.5, "y": 0.5}, "comment": "wider"})
        p.submit_round("figD")
        script = self.work / "good.js"
        self.assertIn(f"画图脚本 {script.resolve()}（", report.inbox(p, "figD"))
        script.unlink()
        self.assertIn(str(Path("D01") / "attachments" / "good.js"), report.inbox(p, "figD"))

    @unittest.skipUnless(render.find_browser(), "needs Chrome or Edge")
    def test_layout_faults_and_script_errors_are_reported(self):
        made = draw.draw(*self.script("bad", """// size: 600 x 300
txt(100, 60, 'One'); txt(102, 62, 'Two'); ln(250, 92, 450, 92); txt(350, 100, 'Crossed');
box(40, 150, 60, 50, 'none', ink); txt(70, 180, 'Too wide'); txt(590, 250, 'Outside');"""))
        self.assertEqual({(f["kind"], f["text"]) for f in made["found"]}, {("overlap", "One"), ("line", "Crossed"), ("wide", "Too wide"), ("outside", "Outside")})
        with self.assertRaisesRegex(FigBoardError, "missing is not defined.*第 2 行"):
            draw.draw(*self.script("broken", "// size: 600 x 300\nmissing();"))

    def test_without_a_browser_the_figure_draws_itself(self):
        keep = os.environ.get("FIGBOARD_BROWSER")
        os.environ["FIGBOARD_BROWSER"] = str(self.work / "none")
        try:
            made = draw.draw(*self.script("later", "// size: 600 x 300\nlabel(90, 90, 'Planner');"))
        finally:
            os.environ.pop("FIGBOARD_BROWSER") if keep is None else os.environ.update(FIGBOARD_BROWSER=keep)
        self.assertFalse(made["checked"])
        self.assertIn("label(90, 90, 'Planner')", made["files"][0].read_text(encoding="utf-8"))
        for text in ("label(1, 1, 'No size');", "// size: 10 x 10\n// shapes: nowhere"):
            with self.assertRaises(FigBoardError):
                draw.draw(*self.script("wrong", text))


if __name__ == "__main__":
    unittest.main()
