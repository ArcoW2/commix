# Plan 03: Ignore, Open and Show in Explorer for a file

Status: not started; see Status.

- 2026-12-08: draft.

Follows plan 01 (`executed/PLAN-rebuild-foldex-architecture.md` 6.6), which left these out.

## 1. What this is about

GitM8's Git Changes had three commands on a file that Commix's Changes pane lacks: Ignore This File (untracked files
only), Open File, Show in File Explorer (`D:\Projects\GitM8\src\MainWindow.Changes.cs`, its file menu and
`IgnoreAsync`).

## 2. The solution, in brief

Ignore becomes a command of the contract (each product has an ignore list), done by the Git provider as GitM8 did it.
Open and Show in Explorer are the host's (they are Windows', not Git's): ops with a path inside the window's
repository. The Changes pane's file menu gets all three.

## Status

### Built

### Not yet built

| Part | What | Waits for | Reference |
|---|---|---|---|
| Ignore | `IgnoreAsync(paths)` in the contract; the Git provider appends to `.gitignore`; steering and a cmd | -- | 3.1 |
| Open, Show | host ops `openFile`, `showInExplorer` for a path in the repository | -- | 3.2 |
| Menu | Changes' file menu: Ignore this file (untracked only), Open file, Show in File Explorer | Ignore; Open, Show | 3.3 |

## 3. Details

### 3.1 Ignore

- Contract: `Task<Result> IgnoreAsync(IReadOnlyList<string> paths)`. Every product of the capability table has an
  ignore list (Git `.gitignore`, Mercurial `.hgignore`, Subversion the `svn:ignore` property), so no capability flag.
- Git provider: as GitM8: `/path` lines appended to `.gitignore` at the top of the working folder, a line end first
  when the file does not end with one; the file's own line ending kept (TextBytes).
- Steering `IgnoreAsync` and cmd `ignore { paths }`; the refresh shows the files gone from Changes and `.gitignore`
  changed.

### 3.2 Open and Show in Explorer

- `MainForm` ops `openFile { path }` (the file opened as a double-click in Explorer does) and `showInExplorer { path }`
  (`explorer.exe /select,`). The path is relative to the window's repository; a path that leads outside it is refused.
- Not the provider's: no git involved.

### 3.3 Menu

Changes' file menu (and the menu key), as GitM8's order. Ignore only when every selected file is untracked.

### 3.4 Tests

- Provider: ignore one and two paths, with and without a `.gitignore`, one ending without a line end, one with CRLF.
- Steering on the fake provider: the cmd reaches `IgnoreAsync`.
- In the app: each command from the menu; a path with `..` refused by the host.

## 4. Open questions

1. **Commit files**: Open file and Show in File Explorer also there (the working file of that path), or only in
   Changes as GitM8?
