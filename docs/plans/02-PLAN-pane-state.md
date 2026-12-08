# Plan 02: what a pane shows, kept and lit

Status: not started; see Status.

- 2026-12-08: draft.

Follows plan 01 (`executed/PLAN-rebuild-foldex-architecture.md` 6.6), which left these out.

## 1. What this is about

A pane's own choices are lost or not shown:

- History's first-parent and label toggles (branches, remote branches, tags) live in the page only: they reset when
  the page loads again (floating or docking a pane reloads it), and the ribbon cannot light them, as it has no way to
  know them.
- Changes' list / tree view is kept in the page's local storage, shared by every Changes pane of every window, not
  with the layout.
- The Diff's ignore whitespace / ignore case reset with the page.
- History's column widths are fixed (GitM8 let you drag them, and kept them).
- The Pull request pane's list and details split 40 / 60, with no splitter.

## 2. The solution, in brief

A pane tells its window its state (a small object of its own choosing); the window keeps it with the pane in the
layout, gives it back when the page loads, and the ribbon's `checked` reads it. History, Changes, Diff and Pull request
keep their toggles, view, column widths and split that way. History's columns get draggable edges; the Pull request
pane gets a splitter.

## Status

### Built

### Not yet built

| Part | What | Waits for | Reference |
|---|---|---|---|
| Pane state | a page's state reported to its window, kept with the layout, given back on load | -- | 3.1 |
| Ribbon lit | `checked` of an action reads the state of the pane of its kind | Pane state | 3.2 |
| History | toggles and column widths kept; columns draggable | Pane state | 3.3 |
| Changes | list / tree kept with the pane, not in local storage | Pane state | 3.3 |
| Diff | ignore whitespace / case kept | Pane state; open question 1 | 3.3 |
| Pull request | a splitter between list and details, its place kept | Pane state | 3.3 |

## 3. Details

### 3.1 Pane state

- `repo.js` gets `paneState(obj)`: the page sends `{ kind: 'paneState', state }`; the window keeps it on the pane
  (`layout.pane(id).state`), saves it with the layout as it saves a follower's last value, and sends it back as
  `{ kind: 'paneState', state }` with the repository state when the page is ready. A page defines `stateRestored(state)`.
- The state is the page's own; the window does not read it, except for the ribbon (3.2).

### 3.2 Ribbon lit

- An action of a pane kind may have `checked: state => ...`; the window evaluates it on the state of the active pane
  of that kind (else the first). History's `history.firstParent` and `history.labels` get one.

### 3.3 The panes

- History: `{ firstParent, labels: { branch, remote, tag }, widths }`; column edges draggable as GitM8's, the graph
  column's width kept too once dragged (until then it follows the lanes, as now).
- Changes: `{ view: 'list' | 'tree' }`; the local storage key goes.
- Diff: `{ ignoreWhitespace, ignoreCase }` (open question 1).
- Pull request: `{ split }` with a splitter as Foldex's dock splitters.

### 3.4 Tests

In the app over CDP: set each, float and dock the pane (its page loads again), close and start again: each kept; the
ribbon lights First parent and the label toggles as History has them; two History panes keep their own.

## 4. Open questions

1. **Diff ignore options**: kept per pane (this plan), or settings for every Diff pane (`diffIgnoreWhitespace`,
   `diffIgnoreCase` in `settings.json`)?
2. **History toggles**: per pane (this plan), or settings for every window, as GitM8 kept them for its one window?
