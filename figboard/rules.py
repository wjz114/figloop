"""Drawing rules (on the board: 风格 Skills) in three layers, and what there is to learn new ones from.

    paper    <data>/rules.json              this project only
    me       ~/.figboard/custom/rules.json  every project of this user
    general  agents/figboard/rules.json     ships with FigLoop

When two rules disagree, the layer higher in this list wins.

Every rule can be switched off without deleting it. `off` in the user's file
lists the ids that no paper uses unless it says so; `use` in the paper's file
holds what this paper does differently: {"m2": false, "g4": true}, or
{"me": false} to leave out a whole layer, whose rules keep their own state.

Rules are distilled from notes by the user's AI tool: one at a time when it sees
a habit while working through a round (report.habits), or over everything on
request (report.distill). There is no counter; spotting a habit takes reading.
The tool may only propose: proposals wait in the project file until the user accepts them, also
those meant for `me`, because a sandboxed agent cannot write outside the
project. Rejected ones stay there, so they are not proposed again.
"""
from __future__ import annotations

import re
from functools import wraps
from pathlib import Path

from . import store
from .store import FigBoardError, Project, read_json, write_json

GENERAL = Path(__file__).resolve().parent.parent / "agents" / "figboard" / "rules.json"
PERSONAL = store.HOME / "custom" / "rules.json"
LABEL = {"paper": "项目 Skills", "me": "个人 Skills", "general": "通用 Skills"}
PREFIX = {"paper": "p", "me": "m"}


# ---------------------------------------------------------------- files

def _file(project: Project, layer: str) -> Path:
    if layer not in PREFIX:
        raise FigBoardError("Skill 只能记在 paper（这篇论文）或 me（所有论文）。")
    return project.root / "rules.json" if layer == "paper" else PERSONAL


def _load(project: Project, layer: str) -> dict:
    return {"rules": [], **read_json(_file(project, layer), {})}


def _next_id(prefix: str, items: list[dict], last: int = 0) -> str:
    return prefix + str(max([last, *(int(x["id"][1:]) for x in items)]) + 1)


def _layer(rid: str) -> str:
    return {**{p: k for k, p in PREFIX.items()}, "g": "general"}.get(str(rid)[:1], "")


def _rules(project: Project, layer: str) -> list[dict]:
    return read_json(GENERAL, []) if layer == "general" else _load(project, layer)["rules"] if layer else []


def _find(items: list[dict], rid: str) -> dict:
    item = next((x for x in items if x["id"] == rid), None)
    if not item:
        raise FigBoardError(f"没有编号为 {rid} 的 Skill。")
    return item


def _clean(text) -> str:
    return re.sub(r"\s+", " ", str(text or "")).strip()


def stamp(project: Project | None = None) -> str:
    """Change marker for polling, like Project.stamp()."""
    out = []
    for file in [PERSONAL, *([project.root / "rules.json"] if project else [])]:
        try:
            out.append(str(file.stat().st_mtime_ns))
        except OSError:
            out.append("0")
    return "-".join(out)


# ---------------------------------------------------------------- reading

def overview(project: Project) -> dict:
    """Everything the board shows and an agent reads."""
    paper = _load(project, "paper")
    use, unused = paper.get("use", {}), set(_load(project, "me").get("off", []))
    proposals = paper.get("proposals", [])

    def state(rule: dict) -> dict:  # off: not used in this paper; here: and that is not what other papers do
        usual = rule["id"] in unused
        off = not use.get(rule["id"], not usual)
        return {**rule, "off": off, "here": off != usual}

    return {
        **{layer: [state(r) for r in _rules(project, layer)] for layer in LABEL},
        "groups": {layer: use.get(layer, True) for layer in LABEL},
        "proposals": [p for p in proposals if p["status"] == "proposed"],
        "rejected": [p for p in proposals if p["status"] == "rejected"],
        "settled": len(signals(project)),
    }


def pending(project: Project) -> int:
    return sum(p["status"] == "proposed" for p in _load(project, "paper").get("proposals", []))


def signals(project: Project, everything: bool = False) -> list[tuple[str, dict]]:
    """Notes in which the user has made up their mind (accepted, sent back, or
    asked to keep) since the last distillation, as (figure id, note)."""
    since = "" if everything else _load(project, "paper").get("distilled", "")
    out = []
    for fig in project.figures():
        for note in project.notes(fig["id"]):
            rejects = [t["at"] for t in note["thread"] if t.get("verdict") == "reject"]
            settled = note["updated"] if note["status"] in ("done", "standing") else rejects[-1] if rejects else ""
            if note["status"] != "withdrawn" and settled > since:
                out.append((fig["id"], note))
    return out


# ---------------------------------------------------------------- writing

def _one_at_a_time(change):
    """Several AIs may work on this project, each on its own figure, and all propose rules."""
    @wraps(change)
    def locked(project: Project, *args, **kwargs):
        with store.alone(project.root / "rules.json"):
            return change(project, *args, **kwargs)
    return locked


@_one_at_a_time
def save(project: Project, layer: str, text: str, when: str = "", rid: str | None = None, source: list[str] | None = None) -> dict:
    """Add a rule, or change rule `rid`, which may move it to the other layer."""
    text = _clean(text)
    if not text:
        raise FigBoardError("Skill 的内容不能是空的。")
    data = _load(project, layer)
    home = _layer(rid or "")
    old = _find(overview(project)[home] if home in PREFIX else [], rid) if rid else None
    if old and home == layer:
        rule = _find(data["rules"], rid)
        rule.update(text=text, when=_clean(when))
    else:
        # an id is never used twice: some paper may still have the deleted rule switched off
        rule = {"id": _next_id(PREFIX[layer], data["rules"], data.get("last", 0)), "text": text, "when": _clean(when),
                "from": source if source is not None else (old or {}).get("from", []), "created": store.now()}
        data["rules"].append(rule)
        data["last"] = int(rule["id"][1:])
    write_json(_file(project, layer), data)
    if old and home != layer:
        drop(project, rid)
        if old["off"]:
            switch(project, rule["id"], off=True)
    return rule


@_one_at_a_time
def drop(project: Project, rid: str) -> None:
    """Delete a rule of the paper or the user; switch off a general one for every paper."""
    layer = _layer(rid)
    _find(_rules(project, layer), rid)
    switch(project, rid, off=layer == "general", everywhere=True)
    if layer != "general":
        data = _load(project, layer)
        data["rules"].remove(_find(data["rules"], rid))
        write_json(_file(project, layer), data)


@_one_at_a_time
def switch(project: Project, rid: str, off: bool, everywhere: bool = False) -> None:
    """Stop or go on using a rule, or a whole layer by its name, in this paper.
    `everywhere`: in every paper that has not decided otherwise."""
    usual = False  # is it off where nothing is said
    layer = _layer(rid)
    if rid not in LABEL:
        _find(_rules(project, layer), rid)
        me = _load(project, "me")
        usual = rid in me.get("off", [])
        if everywhere and layer != "paper" and usual != off:
            me["off"] = sorted({*me.get("off", []), rid} if off else set(me["off"]) - {rid})
            write_json(_file(project, "me"), me)
            usual = off
    elif everywhere:
        raise FigBoardError("整组的开关只管这篇论文。")
    paper = _load(project, "paper")
    use = {k: v for k, v in paper.get("use", {}).items() if k != rid}
    if off != usual:
        use[rid] = not off
    if use != paper.get("use", {}):
        write_json(_file(project, "paper"), {**paper, "use": use})


@_one_at_a_time
def propose(project: Project, layer: str, text: str, when: str = "", source: list[str] | None = None, by: str = "") -> dict:
    _file(project, layer)  # checks the layer
    text = _clean(text)
    if not text:
        raise FigBoardError("Skill 的内容不能是空的。")
    for ref in source or []:  # "fig2:n3": must be a real note, the user follows it back
        fid, _, nid = ref.partition(":")
        project.note(fid, nid)
    data = _load(project, "paper")
    items = data.setdefault("proposals", [])
    if any(p["text"] == text for p in items):
        raise FigBoardError("这一条已经提议过了。用户否决过的不要再提。")
    item = {"id": _next_id("q", items), "layer": layer, "text": text, "when": _clean(when),
            "from": source or [], "by": by, "status": "proposed", "created": store.now()}
    items.append(item)
    write_json(_file(project, "paper"), data)
    return item


@_one_at_a_time
def decide(project: Project, qid: str, accept: bool, **changes) -> dict:
    """The user's answer to a proposal. `changes` may carry an edited text, when or layer."""
    item = _find([p for p in _load(project, "paper").get("proposals", []) if p["status"] == "proposed"], qid)
    item = {**item, **{k: v for k, v in changes.items() if v is not None}}
    result = save(project, item["layer"], item["text"], item["when"], source=item["from"]) if accept else item
    data = _load(project, "paper")  # read again: save() may have written this file
    if accept:
        data["proposals"] = [p for p in data["proposals"] if p["id"] != qid]
    else:
        _find(data["proposals"], qid)["status"] = "rejected"
    write_json(_file(project, "paper"), data)
    return result


@_one_at_a_time
def mark_read(project: Project) -> None:
    """An agent was shown the notes so far; mark_distilled() counts from here."""
    data = _load(project, "paper")
    data["reading"] = store.now()
    write_json(_file(project, "paper"), data)


@_one_at_a_time
def mark_distilled(project: Project) -> None:
    """The notes an agent has read are done with; later ones still count."""
    data = _load(project, "paper")
    data["distilled"] = data.pop("reading", None) or store.now()
    write_json(_file(project, "paper"), data)


# ---------------------------------------------------------------- text for the agent

def line(rule: dict) -> str:
    return f"- {rule['id']} " + (f"【{rule['when']}】" if rule.get("when") else "") + rule["text"]


def unused(project: Project) -> list[dict]:
    """The rules this paper does not follow."""
    rules = overview(project)
    return [r for layer in LABEL for r in rules[layer] if r["off"] or not rules["groups"][layer]]


def text(project: Project, general: bool = True) -> str:
    """The rules in force, most specific layer first."""
    rules = overview(project)
    out = []
    for layer in ("paper", "me", *(["general"] if general else [])):
        active = [r for r in rules[layer] if not r["off"] and rules["groups"][layer]]
        if active:
            out += [f"## {LABEL[layer]}", *map(line, active), ""]
    return "\n".join(out)
