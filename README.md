# Commix

A Git client for Windows: history with its graph, the changes to commit (with lines staged one by one), branches
and tags, stashes, a diff with syntax colours, a merge editor and Azure DevOps pull requests. Every view is a pane
you dock where you want or float in a window of its own.

## Features

- **History**: the commits of a branch with their graph, branch / remote / tag labels, incoming and outgoing commits
  against the upstream, first-parent view, a filter. Checkout, new branch or tag at a commit, cherry-pick, revert,
  reset.
- **Commit** and **Commit files**: the focused commit's message, author and parents; the files it changed.
- **Diff**: side by side or inline, the changed characters marked, syntax colours; stage, unstage or discard
  selected lines.
- **Changes**: what is changed, staged and unmerged; the commit message, amend, commit (and push or sync after).
  Continue, skip or abort a merge, rebase, cherry-pick or revert that stopped halfway.
- **Stashes**, **Branches** (with tags and remotes), **Merge** (a conflicted file, side by side, take one side or
  both), **Pull request** (list, details, create, check out; work items).
- **Log**: every git command Commix runs.
- The ribbon, keys for everything (F1 lists every action), themes light and dark, projects (a window's layout with its
  repository).

## Install

Unpack the release zip into a folder of your choice and start `Commix.exe`, optionally with a repository folder.

## Requirements

- Windows 10 or 11 (x64).
- The [.NET 10 Desktop Runtime](https://dotnet.microsoft.com/download/dotnet/10.0) (x64).
- The Microsoft Edge WebView2 Runtime (included with Windows 11).
- Git for Windows on the PATH (Commix runs `git.exe`).

## Build and run

From the top folder:

```powershell
dotnet build                                          # debug build (Commix and its tests)
dotnet run --project src\Commix -- D:\Projects\Repo   # run, optionally with a repository folder
dotnet test                                           # unit tests (tests\Commix.Tests)
dotnet publish src\Commix -c Release -o C:\win32app\Commix   # release build
```

Arguments are repository folders, plus `-n` / `--new-window` for a new window (also: Shift held while starting). A
later launch hands its arguments to the running Commix. One repository per window: a repository already open comes
to the front.

The version is `1.0.<commits>` (`git rev-list --count HEAD`, the `GitVersion` target in `Commix.csproj`).

The code is in three layers (`docs/plans/executed/PLAN-rebuild-foldex-architecture.md` 3.3): `src\Commix.Vcs.Git` and
`src\Commix.Hosting.AzureDevOps` run git and call Azure DevOps; `src\Commix.Steering` holds the sequences of work and
what the panes show; `src\Commix` is the host and its pages. `src\Commix.Contracts` is what the layers agree on.

## Data folder

`%LOCALAPPDATA%\Commix`: your `settings.json` (only what differs from `defaults\settings.json` next to the exe), and
`State\` for what Commix keeps by itself (window places, projects with their repositories, the browser's data
folder). `COMMIX_DATA` points a test copy elsewhere.

View > Settings shows every setting; a change applies at once in every window. Your settings.json and your themes are
watched: an edit by hand applies at once too.

## Themes

`themeLight` and `themeDark` pick the theme per mode (a file name in `themes\` without `.json`). The shipped themes
are in `defaults\themes\` next to the exe (Foldex's, which are LexPen's, plus the colours of a Git client: added,
deleted, modified, conflict, labels, graph lanes, and LexPen's code colours); yours go in `themes\` in the data folder,
and one with the same file name replaces a shipped one.

## Testing the app

Start the debug build with `COMMIX_DATA=<scratch folder>` and
`WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=<port>`, then drive the page through
`http://127.0.0.1:<port>/json` and CDP, as in Foldex and LexPen. Use a port of its own, not one your own Commix,
Foldex or LexPen holds.

## Releasing

`release\notes-template.md` describes a release; `release\notes-<version>.md` are the notes of each one (tracked). The
zip and its SHA-256 go in `release\` too, but only to GitHub Releases, not into git.

## License and support

Copyright (c) 2026 Arco Witter. Released under the [MIT License](LICENSE).
Like Commix? [Support me on Ko-fi](https://ko-fi.com/arcowitter).
