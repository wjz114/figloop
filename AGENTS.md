# Working on FigLoop itself

This page is for an AI coding agent asked to change or extend FigLoop. For
*using* FigLoop to draw figures, read `agents/figboard/SKILL.md` instead.

## Ground rules

1. **No dependencies, no build step.** Python standard library only. The
   front-end is plain ES modules served as files. Do not add a framework,
   a bundler or a package. The one library in the repository is D3, in
   `agents/figboard/shapes/`: drawing scripts use it to work out shapes, the
   board itself never loads it.
2. **State is plain files.** Everything lives as JSON or images in a project's
   data folder (layout at the top of `figboard/store.py`). The browser keeps
   only view preferences. Never put real data in `localStorage`.
3. **The source file is the truth for a figure.** The board never edits a
   figure. A user gesture becomes a note that an agent applies in the source.
   Version snapshots are immutable.
4. **Personal changes go in the overlay, not in the repo.** Files in
   `~/.figboard/custom/web/` override same-named files under `web/`. When a
   user asks for a personal tweak (layout, colours, an extra page), put it
   there so updating FigLoop does not overwrite it. Change the repo only for
   something every user should get.
5. Keep it small. Before adding a feature, check it serves the loop:
   register a version, annotate, reply, verify.

## Shape: a small base with fixed extension points

There is no plugin framework, and none should be added until several real
extensions exist and show what a stable API has to cover. Extending FigLoop
means adding a file at one of these points:

| Extension point | Where | Registered in |
|---|---|---|
| View (what the main area shows) | `web/views/<name>.js` | `web/views.json` |
| Server action (what the board can ask for) | function in `figboard/server.py` | `ACTIONS` |
| Command (what an agent can run) | `cmd_*` in `figboard/cli.py` | `build_parser()` |
| Note type or field | `figboard/store.py` | `NOTE_TYPES`, then `report.py`, `web/core/notebox.js` and `web/shell/panel.js` |

The base is everything else: the data model, the three-column shell, the
viewer, and the note round. Change the base only when every user should get
the change.

## Map

| File | What it does |
|---|---|
| `figboard/store.py` | Data model and all file reads/writes: projects, figures, versions, notes |
| `figboard/render.py` | PNG preview of an HTML/SVG figure via the installed Chrome/Edge. An agent in a sandbox often cannot start a browser, so the server fills in missing previews (`fill_previews` in `server.py`) |
| `figboard/draw.py`, `agents/figboard/shapes/` | `figboard draw`: runs a drawing script in the browser and writes the finished SVG, without scripts. `basic.js` is the plain way of drawing, `data.js` the detailed one, `eeg.js` an example for one field, `check.js` looks for layout faults. Using it is optional. The name of the script stays in the SVG (`data-script`), which is how `add` keeps the script with the version and `inbox` tells the agent to change it there. Figures are redrawn from their scripts, so never change what an existing function draws; add a new one. A user's own shapes live in `~/.figboard/shapes/` |
| `figboard/report.py` | Text the agent reads (`figboard inbox`) |
| `figboard/cli.py` | Command line; one `cmd_*` function per command |
| `figboard/server.py` | Local server: static files, project files, `ACTIONS` JSON API |
| `web/app.js` | Shell: the three columns, routing, polling for file changes. `app` is documented at the top |
| `web/shell/tree.js` | Left: the project switcher, a narrow column (`.rail`) with the figures in paper order, references and rules, and a list (`.items`) with what is in the selected one. Two levels side by side, not an indented tree |
| `web/shell/panel.js` | Right column: the figure's notes, grouped by whose turn it is, and the tab for the AI |
| `figboard/assistant.py`, `web/shell/assistant.js` | Optional “AI 对话”: starts the user's own Codex or Claude Code and shows what it does. One class per tool; adding a tool means adding a class there. Models and efforts are asked from the tool (`models`), never listed in our code |
| `web/shell/guide.js` | The welcome page and the walk through the board. Seen once per person (`guide` in `config.json`), reopened with “使用介绍” at the top left. `SAY` holds the sentences a user says to their AI; each must trigger `SKILL.md` in Claude Code and in Codex, so try it in both after changing one. Each step in `STEPS` points at an element: when you move or rename something it names, change the step too |
| `web/shell/demo.js` | The moving picture on the welcome page: one round in three scenes |
| `web/core/inside.js` | The only FigLoop code that runs inside a figure's sandboxed frame: reports where the texts are, shows text edits |
| `web/views/gallery.js` | Main area when a figure is selected: its versions as cards |
| `web/views/version.js` | Main area when a version is open: annotate, or compare two versions |
| `web/views/reference.js` | 灵感库 on the board, references in the code and commands: shows one (`ref` in the address). Web pages run in a sandboxed frame |
| `web/core/start.js` | “从参考图开始”: the four steps and the message to hand to the AI. Keep it in step with `agents/figboard/new-figure.md` |
| `figboard/embed.py` | Stores a page's pictures inside the page (`figboard ref --embed`) |
| `agents/figboard/new-figure.md`, `templates/reference.html` | How an agent prepares a new figure, and the page it fills in. Read from this repository, not copied by `install-skill` |
| `agents/figboard/import-paper.md` | How an agent puts all figures of a paper on the board, with their numbers and captions |
| `web/views/map.js` | 画布模式: every version on one canvas, a row per direction, arrows for "revised from". Added through `views.json` like any extension |
| `web/views/print.js` | 印刷预览: the figure at its width in the paper (`print_width` in `figure.json`, mm), with lettering measured in pt |
| `web/core/compare.js` | Did a region change between two previews? Has no imports, because `keeps.py` runs the same file headless |
| `web/core/keeps.js`, `figboard/keeps.py` | Check the user's keep notes against a later version: on the board, and for `figboard check` / `add`. Which notes apply is one rule, written in both (`keepsFor`, `Project.keeps_for`) |
| `example/` | The sample project. `figboard setup` copies it to `~/.figboard/example` for someone who has no project yet. It is public: only made-up content and open-access figures with their credit, no paths and no names |
| `figboard/rules.py` | 风格 Skills on the board, rules in the code and commands: three layers of drawing rules, proposals, what is switched off (for one paper or for all, see the head of the file), and which settled notes are new since the last distillation |
| `agents/figboard/rules.json` | The general layer. Only rules that hold for any paper and any style; taste belongs to a user's own layer. Never reuse an id: people switch rules off by id, in every paper |
| `web/views/rules.js`, `web/core/distill.js` | The rules page, and the suggestion to distill shown in the notes panel |
| `web/core/share.js`, `figboard/collect.py` | Sharing rules by choice: the board writes a file, the person sends it, the maintainer runs `figboard collect`. Never add an upload, a pre-ticked rule, or anything that names a paper |
| `README.md`, `docs/guide.md` | The front page says what FigLoop is, which problems it solves and what it does, in plain words with pictures; everything in detail goes into the guide. The pictures in `docs/images/` show the sample project only, never a real paper |
| `INSTALL.md`, `figboard setup` | Installing. The start scripts run `setup` every time, so instruction pages stay current |
| `web/core/rename.js` | Edit a figure's or version's name where it is shown |
| `web/core/thumbs.js` | Small pictures of versions, made in the browser and cached as `thumb.jpg` |
| `web/core/viewer.js` | Shows a version; zoom, pan, marks; finds the text under a mark |
| `web/core/caption.js` | The caption under a figure. `caption` in `version.json` is LaTeX or Markdown as the author wrote it; this file only displays it. `caption_by_user` says the user changed it on the board, so `inbox` asks the agent to update the paper |
| `web/core/notebox.js` | The box a note is written in, on the figure next to its mark: new notes, text edits, changing a draft. Going on elsewhere saves what was written, so nothing that leaves the figure may skip `leaveBox()`, and nothing hands drafts over before `draftsSaved()` |
| `web/core/notes.js` | What the panel shows of a note: thread, before/after, verdict controls |
| `web/core/fold.js` | Which versions are shown and which are folded away |
| `web/core/figures.js` | Dialog for a figure's number, title and archive flag |
| `web/core/crop.js` | Cuts the marked region out of a preview for the agent |
| `web/core/ui.js` | `h()` element helper, `fill()`, `details()`, icons, dialog, toast, labels. Two to always use: `onEnter()` for a key that acts (Enter also confirms a word in a Chinese input method), and `whenIdle()` for an area that is redrawn while the user may be pressing or typing in it |
| `agents/figboard/SKILL.md` | Instructions installed into AI tools |

Note statuses: `draft → open → answered → done`; `answered → open` when the
user sends it back; `keep` notes go `draft → standing`. A keep note binds every
version revised from the one it was made on, directly or through others.

Figures carry `number` (the paper's figure number, used for sorting) and
`archived`. Versions carry `starred` and `archived`. Archiving hides, it never
deletes.

A version's place in the story comes from two fields: `parent` (revised from)
and `group`, which the interface calls 方向 (direction): one way of drawing the
figure. A version with a parent inherits the parent's direction unless it
names a new one. Do not call it a branch in the interface.

The address is `#project=..&figure=..` plus optional `v` (open version), `vs`
(compare with), `note`, `at` (region to zoom to) and `view` (an added view).
Navigate with `app.open({...})`.

## Keeping figures away from the board

The board can start an AI tool, and a figure may carry scripts. Three things
keep the two apart; do not loosen any of them:

- Figures and saved pages are shown in a frame with `sandbox="allow-scripts"`,
  never with `allow-same-origin`. `inside.js` talks to the board by message.
- Files under `/files/` carry a `sandbox` policy (`SANDBOX` in `server.py`), so
  one opened in its own tab is a stranger to the board too.
- `_local` accepts a request with an `Origin` only if it is the board's own.

What the AI may do is fixed in `Codex.arguments` and `Claude.arguments`. Never
pass a flag that skips permissions or the sandbox, never save an “以后不再问”
beyond the session, and never read or store a login. Other programs of the same
user can reach the server; that is a known limit, not something to patch with
a token they could read as well.

## Recipes

**Add a view.** Create `web/views/tree.js` (or the same path under the overlay
for a personal view):

```js
import { h, fill } from '../core/ui.js';
export default {
  mount(el, app) {
    fill(app.bar /* controls for the top bar */);
    el.append(h('div', { class: 'page-pad' }, `${app.versions().length} versions`));
    return {
      update() { /* files changed on disk */ },
      route() { /* only the address changed */ },
      unmount() {},
    };
  },
};
```

and list it in `views.json`:
`{ "id": "tree", "title": "版本树", "icon": "layers", "module": "/web/views/tree.js" }`.
It gets a button in the top bar and opens with `app.open({ view: 'tree' })`. A
personal `views.json` in the overlay is merged with the built-in one; an entry
with an existing id replaces that view. `"menu": false` leaves out the button,
`"panel": false` hides the notes panel while the view is shown, and
`"project": true` is for a view about the project rather than one figure.

**Add a server action.** Write a function in `figboard/server.py` that takes
the JSON body and returns a JSON value, register it in `ACTIONS`, and call it
from the front-end with `app.call('your.action', {...})` (reloads data
afterwards) or `app.post(...)`. Put the file logic in `store.py`, not in the
handler.

**Add a command.** Write `cmd_name(args)` in `figboard/cli.py` and register it
in `build_parser()`. Raise `FigBoardError` with a message that tells the reader
what to do next; it is printed without a traceback. If agents should use the
command, describe it in `agents/figboard/SKILL.md`.

**Add a note type or field.** Extend `NOTE_TYPES` / `create_note` in
`store.py`, print it in `report.py` (otherwise the agent never sees it), and
show it in `web/core/notebox.js`.

**Change the look or the layout.** Colours, type sizes and column widths are CSS
variables at the top of `web/style.css`. The board is grey with one accent so
that the figure is the only colourful thing on screen: use the accent for the
main action and what is selected, the note colours only for notes, and the five
type sizes that are there. The top bar holds what applies to a version; the
tools for marking and the next step (`nextStep` in `panel.js`) float above the figure
(`.dock`), where drawing tools have them. Below `LIST_FITS` and `PANEL_FITS` (px, in
`web/app.js`) the list and the notes lie over the figure. For a personal look, write overrides
in the overlay's `custom.css`. How many versions stay unfolded is `RECENT` in
`web/shell/tree.js` and `web/views/gallery.js`.

## Checking a change

```
python -m unittest discover -s tests
python figboard serve --port 8471
```

Then open the board and walk one full round: add a note, submit, `figboard
inbox`, `figboard reply`, send back with a reason, reply again, accept. After a change to `assistant.py`, also run a
round from the “AI 对话” tab with both tools: the tests use a stand-in program.
Messages shown to users are in Chinese; code and comments are in English.
