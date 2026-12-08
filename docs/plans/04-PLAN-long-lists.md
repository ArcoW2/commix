# Plan 04: long lists in Changes, Stashes and Branches

Status: not started; see Status.

- 2026-12-08: draft.

Follows plan 01 (`executed/PLAN-rebuild-foldex-architecture.md` 6.6), which left this out.

## 1. What this is about

Changes, Stashes and Branches draw every row and draw them all again on every change of the repository. With many
changed files (a large rename, generated files) or many branches and tags, every refresh redraws the lot. History and
the Diff draw only the rows in view already.

## 2. The solution, in brief

The three panes draw only the rows in view, with the row list History uses (`historylist.js`) or its approach, keeping
their sections, folders, focus, selection and keys; a refresh redraws only when what they show changed.

## Status

### Built

### Not yet built

| Part | What | Waits for | Reference |
|---|---|---|---|
| Row list | `changeskit.js` RowList draws rows in view only | -- | 3.1 |
| Changes | sections and the tree drawn through it | Row list | 3.2 |
| Stashes, Branches | the same | Row list | 3.2 |
| Refresh | no redraw when the state did not change for the pane | -- | 3.3 |

## 3. Details

### 3.1 Row list

- A flat list of rows (section heads, folders, files) with a fixed row height (the row height setting), drawn in view
  only, as History's list. Focus, selection, Ctrl / Shift click and the keys as now.
- Whether `historylist.js` serves as it is or `changeskit.js` gets its own: decided when building, by what each needs.

### 3.2 Panes

Folding a section or folder changes the flat list; the focused row stays where it is on screen.

### 3.3 Refresh

The repository state comes after every refresh; a pane compares what it shows (its part of the state) and draws only on
a change.

### 3.4 Tests

In the app over CDP against a scratch repository with many changed files and many branches (how many:
[not yet calculated]: as many as it takes for a full redraw to be noticed, measured first); scrolling, keys, selection,
folding, and the time of a refresh before and after, measured.

## 4. Open questions

None.
