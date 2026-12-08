# Plan 05: Commix's icon

Status: not started; see Status.

- 2026-12-08: draft.

Follows plan 01 (`executed/PLAN-rebuild-foldex-architecture.md` 6.1), which left it out.

## 1. What this is about

Commix has no icon: the exe, its windows and the taskbar show Windows' default one.

## 2. The solution, in brief

An icon made as Foldex's: an SVG drawn per size, turned into `commix.ico` by Foldex's `make-ico.ps1`, set as the exe's
`ApplicationIcon`; the windows take it from the exe as now.

## Status

### Built

### Not yet built

| Part | What | Waits for | Reference |
|---|---|---|---|
| Design | what it shows | open question 1 | 3.1 |
| Files | `src\Commix\img\icon\`: the SVG per size, `make-ico.ps1`, `commix.ico`, `commix.png` | Design | 3.2 |
| Build | `ApplicationIcon` in `Commix.csproj` | Files | 3.2 |

## 3. Details

### 3.1 Design

Drawn in plain shapes that stay readable at 16 px, as Foldex's sizes are (`..\foldex\src\img\icon`: an SVG for 16, 20,
24, 32, 40, 48, 64, `fit-sizes.py`, `make-ico.ps1`).

### 3.2 Files and build

Foldex's scripts copied and renamed; `ApplicationIcon` as in `Foldex.csproj`. The About and the README may show the PNG.

### 3.3 Tests

The exe in Explorer, a window's title bar and the taskbar at 100% and 150% scaling; a floating pane's window.

## 4. Open questions

1. **What the icon shows**: a graph of commits (lanes and nodes, as History draws them), an "X" of two branches
   meeting, or something else you have in mind?
