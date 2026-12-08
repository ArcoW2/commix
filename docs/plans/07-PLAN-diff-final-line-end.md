# Plan 07: staging a change of the final line end by lines

Status: not started; see Status.

- 2026-12-08: draft.

Follows plan 01 (`executed/PLAN-rebuild-foldex-architecture.md` 6.6).

## 1. What this is about

When the only difference between two texts is the final line end (one ends with a line end, the other does not), the
Diff shows it but its selected-lines staging cannot stage, unstage or discard it: the differ compares lines, and the
last lines are equal. The bar says so; the whole file can still be staged from Changes.

## 2. The solution, in brief

The Diff shows a change of the final line end as a row of its own ("no line end at the end of the file", as git's
diff does), selectable like a line; staging it builds the new text with or without that final line end.

## Status

### Built

### Not yet built

| Part | What | Waits for | Reference |
|---|---|---|---|
| Row | the final line end difference as a selectable row | -- | 3.1 |
| Staging | stage, unstage, discard of that row by text | Row | 3.2 |

## 3. Details

### 3.1 Row

`diffcode.js` already knows whether each text ends with a line end; when they differ, a row after the last line on
each side (side by side) or one row (inline) says which side has none.

### 3.2 Staging

The new text is built as now, its final line end taken from the side the row is taken from; also when the row is
selected together with other lines.

### 3.3 Tests

In the app against a scratch repository: a file losing its final line end, one gaining it, each with and without other
changes; stage, unstage, discard; checked with `git diff --cached` and the file's bytes.

## 4. Open questions

None.
