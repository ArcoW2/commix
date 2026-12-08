# Plan 05: Commix's icon

Status: executed; see Status.

- 2026-12-08: draft.
- 2026-12-08: executed.

Follows plan 01 (`PLAN-rebuild-foldex-architecture.md` 6.1), which left it out.

## 1. What this is about

Commix had no icon: the exe, its windows and the taskbar showed Windows' default one.

## 2. The solution, in brief

The Mix: two branches crossing and meeting in one commit, the "mix" in Commix and an X, in white and yellow on a dark
green rounded square, flat as Foldex's icon. Made as Foldex's: SVGs turned into `commix.ico` by Foldex's
`make-ico.ps1`, set as the exe's `ApplicationIcon`; the windows take it from the exe.

## Status

### Built

| Part | What | Reference |
|---|---|---|
| Design | the Mix, chosen from four concepts | 3.1; 6 |
| Files | `src\Commix\img\icon\`: `commix.svg`, `commix-16.svg`, `fit-sizes.py`, `make-ico.ps1`, `commix.ico`, `commix.png` | 3.2; 6 |
| Build | `ApplicationIcon` in `Commix.csproj` | 3.2; 6 |

### Not yet built

## 3. Details

### 3.1 Design

- On a 256 square with corners of 56 (Foldex's): the square `#145c38`; one branch `#ffd84a` from bottom left to top
  right, the other `#ffffff` from bottom right to top left, each a curve 30 wide with round ends, from about 52 to 204
  across and 34 to 222 down; where they cross, a white commit (radius 30) with a ring of the square's colour (12).
- 16 px has a drawing of its own: lines 48 wide and the commit's radius 38, so they survive the scaling.

### 3.2 Files and build

- `fit-sizes.py` writes both SVGs from those values; `make-ico.ps1` (Foldex's, renamed) renders every size
  (16, 20, 24, 32, 40, 48, 64, 256) in Edge, a size with its own SVG from that one, and stores them as PNG frames in
  `commix.ico`, with `commix.png` showing them side by side.
- `ApplicationIcon` as in `Foldex.csproj`; `MainForm` and the floating windows take the exe's icon as before.

### 3.3 Tests

The exe's icon extracted as Windows does (`Icon.ExtractAssociatedIcon`) shows the Mix; `commix.png` shows every size.

## 4. Open questions

None.

## 6. As built

- Four concepts were drawn (Graph, Mix, Panes, Diff) and refined on a page showing each at full size and at 48, 32,
  24 and 16 px on light and dark; the green of Graph and Mix darkened for contrast. Mix was chosen: Graph showed Git
  history well but did not say "Commix".
- Unlike Foldex's `fit-sizes.py`, Commix's does not put every edge on whole pixels per size: the Mix is curves, so
  only 16 px gets its own (heavier) drawing; the other sizes are rendered from `commix.svg`.
- Not yet looked at by hand: the taskbar and title bar at 100% and 150% scaling, and a floating pane's window.
