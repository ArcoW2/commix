# Plan 01: GitM8 rebuilt the Foldex way

Status: partly executed; see Status.

- 2026-12-07: draft.
- 2026-12-07: partly executed: repository, contracts, providers, steering, tests, docs.

Lives in the new project, Commix (`D:\prive\SynologyDrive\Projects\commix`); GitM8 is at `D:\Projects\GitM8`.

## 1. What this is about

GitM8 is a WPF Git client: one main window split into areas (history, Git Changes, branches), a separate merge
editor and pull request window, code-built dialogs, a hard-coded night/day palette (`Theme.cs`), a classic menu, a
handful of keys (F5, Ctrl+O), settings in `%AppData%\GitM8\settings.json`, and no tests.

LexPen and Foldex share another shape: a WinForms host with WebView2 pages as the UI, every view a pane that can be
docked or floating, child panes that follow their parent, a ribbon from `ribbon.json`, actions with keys (F1 lists
them), JSON themes, `settings.json` as a diff from shipped defaults, projects (window layouts), a data folder in
`%LOCALAPPDATA%`, and a tests project. GitM8 should have that shape, as a new project with the same features.

GitM8 also mixes three things in the same classes: running `git.exe`, the sequences of work built on it (sync,
continue/abort, discard of selected lines), and the UI. Commix keeps them apart: execution, steering, frontend. The
test of the split: another version control product (Mercurial, Subversion) would need a new execution part only.

## 2. The solution, in brief

A new repository, Commix, in `D:\prive\SynologyDrive\Projects\commix`, started from scratch with this plan.
Foldex is the model, as LexPen is Foldex's: its host, ribbon, actions and keys, themes, settings, docking and
projects are copied and trimmed to what a Git client needs; the two share no code. GitM8's Git layer (running
`git.exe`, parsing) becomes the Git provider: the execution layer, behind a contract in Git's terms
(commits, branches, merge, stash) that never shows how Git does it, plus capabilities. A steering layer works only through that
contract: the sequences of work, the graph layout, the merge model, the state the panes show. The frontend, all WPF UI
written again as web pages, one pane each, talks only to the steering layer. Azure DevOps gets the same split as a
hosting provider. Diffs come from LexPen's differ, one for showing and for staging selected lines, with syntax colours
as LexPen has them. Nothing in GitM8 is changed; Commix only copies from it.

## Status

### Built

| Part | What | Reference |
|---|---|---|
| Repository | this plan as the first commit; Foldex's layout | 3.1; 6.1 |
| Contracts | the models, the provider and hosting contracts, capabilities | 3.3; 6.2 |
| Git provider | execution: GitM8's `git.exe` code behind the contract | 3.3; 6.2 |
| Azure DevOps provider | GitM8's Azure DevOps client behind the hosting contract | 3.3; 6.2 |
| Steering | sequences of work, graph layout, merge model, pane state; answers the pages' messages | 3.3; 6.3 |
| Tests | a tests project from the start; the fake provider | 3.9; 6.4 |
| Docs | README, CLAUDE.md, plans skill | 3.10; 6.1 |

### Not yet built

| Part | What | Waits for | Reference |
|---|---|---|---|
| Host | Foldex's host, trimmed: built on the C# side (6.3); the window page's framework (docking, layout, ribbon, keys, F1, settings, projects, log) | -- | 3.2 |
| Panes | every GitM8 view as a pane; which follow which | Steering, Git provider | 3.4 |
| Ribbon, actions, keys | GitM8's menus and buttons as actions; `ribbon.json`, `keys.json`, F1 | Panes | 3.5 |
| Themes and settings | Foldex's themes and settings window; GitM8's settings mapped | Host | 3.6 |
| Dialogs | GitM8's dialogs as modal floating panes | Host | 3.7 |
| About | as LexPen's, with the credit to Reinier | Host | 3.7 |
| Projects | window layouts, each with its repository | Panes | 3.8 |
| Diff | LexPen's differ, the Diff pane, selected lines by text | Steering, Panes | 3.11 |
| Syntax colours | CodeMirror 5 modes, extension map, LexPen's code colours | Themes and settings | 3.11 |

## 3. Details

### 3.1 Repository

- The folder exists: an empty repository on `main` with `origin` set to the GitHub repository
  `https://github.com/ArcoW2/commix`, also empty. The first commit is this plan. No GitM8 history: Commix's own
  commits start the version count (`1.0.<commit count>`).
- Then Foldex's layout: `Commix.sln` at the top, the app in `src`, tests in `tests/Commix.Tests`, plans in
  `docs/plans`, `.gitignore` and `.gitattributes` from Foldex, `.claude/skills/plans` copied from Foldex.
- GitM8's files (3.3) are copied in as they are in one commit, then adapted (namespace, WPF members) in the next, so
  the diffs show the adaptation, not the copy.

### 3.2 Host

Copied from Foldex and trimmed. Kept: `Program` (single instance, the pipe, arguments: repository folders),
`AppHost` (passes the pages' messages to the steering layer), `MainForm`, `PaneForm`, `PaneHosts`, `DataFolder` (`COMMIX_DATA` for a test copy),
`SettingsFile`, `ThemeFile`, `Fonts`, `RibbonFile`, `KeysFile`, `WebFiles`, `ProjectStore`, `AskForm`; and in `web`
the generic parts: `app.js`, `menu.js`, `ribbon*.js`, `keys.js`, `actions.js`, `docks.js`, `panes.js`, `pane.js`,
`panechannel.js`, `hostpane.js`, `look.js`, `settings*`, `palette*` (F1), `dialog*`, `log*`.

Left out: everything explorer-specific (`Shell/*`, bookmarks, filters, columns, renames, thumbnails, folder cache,
the elevated helper), profiles and macros.

Packages: WebView2 as in Foldex. Jint and OleDb are not needed. In `web`, CodeMirror 5 vendored as LexPen does
(`package.json`, `vendor.ps1`) for the syntax colours (3.11).

### 3.3 Layers: execution, steering, frontend

Three layers, each knowing only the one below it through a contract:

| Layer | Holds | Runs git? |
|---|---|---|
| Execution (providers) | running `git.exe`, parsing its output into the contract's models; the Azure DevOps REST client | yes: only here |
| Steering | a repository session: sequences of work, refresh, graph layout, merge model, what each pane shows | no |
| Frontend | the web pages and the host's message bridge | no |

Git's words are used in every layer; what stays in the provider is how Git does it.

**Projects.** Foldex is one project; Commix is split so the compiler holds the lines:

- `Commix.Contracts`: the models and the two contracts (version control, hosting). No references.
- `Commix.Vcs.Git`: the Git provider. References Contracts only.
- `Commix.Hosting.AzureDevOps`: the hosting provider. References Contracts only.
- `Commix.Steering`: references Contracts only; it cannot reach a provider type.
- `Commix` (host and `web`): references Steering and Contracts; it references the providers for one thing, choosing
  and creating them when a repository opens (`AppHost.ProviderFor`: the folder has `.git` -> Git provider).

**The contract.** Git-oriented: its words are Git's (commit, branch, tag, remote, merge, rebase, cherry-pick, stash,
fetch, pull, push). What it never carries is Git's mechanics: command lines, output formats, `refs/heads/` paths, the
index file, `.git` contents. Those make the difference between a contract another product can implement and one it
cannot.

- Commit: an opaque id plus a short display id, parents, author, date, message. Git's hash, Mercurial's hash,
  Subversion's number all fit.
- Ref: kind plus name on a commit: branch, remote branch, tag. Another provider maps onto these (a Mercurial
  bookmark is a branch, a Subversion tag path a tag); the page shows pills by kind.
- Working change: path, state (added, modified, deleted, renamed, conflicted, untracked), staged or not.
- File text: a file's text at a commit, in the index, in the working folder; and setting a file's index text
  (staging area only). The provider makes no diffs: 3.11.
- Conflict: base, ours and theirs text of a file, the merged text with its conflict regions, and marking it
  resolved. An operation in progress (merge, rebase,
  cherry-pick, revert) with continue and abort.
- Commands: one method per operation the steering layer needs (log, status, file text, stage, commit, checkout, merge,
  fetch, pull, push, stash, branch and tag create / delete, ...); the list is settled during the build from what
  `MainWindow.*.cs` calls today.
- Capabilities: what the provider can do. The steering layer offers, and the ribbon shows, only what is there.
- The command log: every command the provider runs, as text, for the Log pane.

**Capabilities**, with the walk-through that is the test of the contract:

| Capability | Git | Mercurial | Subversion |
|---|---|---|---|
| staging area (stage, unstage, of selected lines) | yes | no: commit selected files / hunks | no: commit selected paths |
| local commits (fetch / pull and push apart) | fetch / pull, push | pull, push | no: update; commit goes to the server |
| stash | yes | shelve | shelve (1.10 and later) |
| amend | yes | yes (`commit --amend`) | no |
| rebase | yes | yes (extension) | no |
| cherry-pick, revert | yes | graft, backout | merge `-c`, reverse merge |
| reset to commit | yes | strip (extension) | no |
| operation in progress with continue / abort | yes | yes | resolve only |
| multiple parents (graph lanes) | yes | yes | no: a single line |

Every row maps to a capability flag or to a command that all three have. Where a product lacks something, the action
is hidden; no steering or page code branches on the product. Only Git is built; the walk-through is a design check,
not a promise of more providers.

**Steering.** From GitM8: the non-UI work in `MainWindow.*.cs` (sync = pull then push; stash and pop;
continue / abort; discard of selected lines; refresh after each operation), `History/CommitGraph.cs` `Layout` (works on
any commit graph; `GraphCell` is WPF and goes, the page draws the lanes), `Merge/MergeDocument.cs` and
`Merge/MergeRow.cs` (three-way merge is not Git-specific). `MergeDocument` runs `git merge-file --diff3` and splits its
output; that part moves to the provider, which hands over the conflict regions (Conflict above). WPF members (brushes, visibility) in these and
`Git/Models.cs` become plain values or move to the page. One session per window, as there is one repository per
window (3.4).

**Execution.** From GitM8: `Git/Git.cs`, `Git/GitRepo.cs`, the Git-only parts of `Git/Models.cs`, the
`git merge-file` part of `Merge/MergeDocument.cs`; `AzureDevOps/AdoClient.cs` and `AdoRemote.cs` into the hosting provider. The hosting contract: pull requests
(list, create, view) and work items (search, link), with the same test (GitHub would need a new provider only).

**Frontend.** Pages send steering messages and show steering state; they never see a provider. Message names,
action ids and shown words are Git's.

Foldex plan 43 (Git history pane) copies part of the same layer into Foldex. Two copies, by the same rule as LexPen
and Foldex: separate programs, no shared library. Plan 43's "Open in GitM8" action becomes "Open in Commix".

### 3.4 Panes

One repository per window: every pane in a window shows that repository, as many side by side as wanted; a
second repository opens a second window. Every pane docked or floating, both, unless stated. Child panes follow their parent as in Foldex (branch colours).

| GitM8 now | Pane | Follows |
|---|---|---|
| History list with graph, filter, label toggles | History | the window's repository |
| Commit details: message, author, date, parents | Commit | History's focused commit |
| Commit details: changed files | Commit files | History's focused commit |
| Diff view (inline / side by side) | Diff | Commit files' or Changes' focused file |
| Git Changes: changes, staged, unmerged, commit message, amend | Changes (staged list only with a staging area) | the window's repository |
| Stashes (inside Git Changes now) | Stashes | the window's repository |
| Branches and tags tree | Branches | the window's repository |
| Merge editor window | Merge | Changes' focused conflicted file; floating by default |
| Pull request window | Pull request | the window's repository |
| Log of git commands run | Log (Foldex's): the provider's command log | -- |

The shipped layout reproduces GitM8's window: History with Commit, Commit files and Diff, Changes, Stashes and
Branches beside it.

### 3.5 Ribbon, actions, keys

Every menu item and toolbar button in GitM8 becomes an action with an id, usable from the ribbon, a key and F1.
Each action is a steering command; one the provider lacks the capability for is hidden (3.3).
Starting tabs (contents settled in `defaults/ribbon.json` during the build):

- Home: fetch, pull, push, sync, commit, commit staged, amend, stash, refresh.
- Repository: open, clone, new, recent, remotes, open in Explorer, open in terminal.
- Branches: new branch, rename, delete, set upstream, merge into current, rebase onto current, checkout, new tag.
- History: cherry-pick, revert, reset to commit, first-parent view, show branch / remote / tag labels.
- Azure DevOps: new pull request, view pull requests, link work items.
- View: panes, inline / side by side diff, theme, settings, F1.

GitM8's keys today: F5 refresh, Ctrl+O open, Ctrl+Enter to commit or confirm a dialog. These stay as defaults in
`defaults/keys.json`; more defaults are chosen during the build.

### 3.6 Themes and settings

- Themes: Foldex's shipped set (LexPen's) in `defaults/themes`, plus the colours a Git client needs that Foldex has
  no name for: added, deleted, modified, conflict, the label pills, the banner, graph lanes. GitM8's night/day
  palette (`Theme.cs`) is the source for their values in `dark` and `light`. LexPen's code colours (keyword, string,
  comment and the rest of its token types) come along, as LexPen's `dark`, `light` and `black` have them; Foldex's
  themes have none. The sun/moon switch as in Foldex.
- Settings: `settings.json` in `%LOCALAPPDATA%\Commix`, only what differs from `defaults/settings.json`; the
  settings window as Foldex's. GitM8's settings map as: recent repositories -> kept by the host in `State\`;
  side-by-side diff -> a setting; night theme -> Foldex's theme mode; history column widths -> kept per pane.
- GitM8's `%AppData%\GitM8\settings.json` is not read: Commix starts empty.

### 3.7 Dialogs

`FormDialog` (branch, tag, remote, clone inputs), `CreatePullRequestDialog` and `WorkItemPickerDialog` become modal
floating panes on Foldex's dialog page (Foldex plan 14 stage 3). Confirmations go through `AskForm`.

The About replaces `AboutWindow` and follows LexPen's About (`src/web/index.html`, `mm-about-*`), line for line: a
one-line description of the app, "Created by Arco Witter", the "Buy me a coffee" link
(`https://ko-fi.com/arcowitter`), "*Inspired by an idea from Reinier.*" in italics, then the body with the version
and commit ID as GitM8's About shows them now, and OK.

### 3.8 Projects

A project is a window layout with its repository, as Foldex's projects are layouts with their folders. One
repository per window (3.4), so one per project.

### 3.9 Tests

`tests/Commix.Tests` from the start, as Foldex's. First targets:

- Git provider against a scratch repository made by the test: log, status, file text at a commit, in the index and
  in the working folder, setting the index text, conflicts and their regions.
- Steering against a fake provider in the tests (no `git.exe`): sync, continue / abort, graph layout, merge model,
  and hidden actions when a capability is off (the fake set to Subversion's row). This is the split's own test: if
  steering needs Git to pass, the line is in the wrong place.
- A guard: no provider type and no git command line outside `Commix.Vcs.Git` and `AppHost`.
- In-app (CDP): the Diff pane's hunks and character marks; stage, unstage and discard of selected lines against a
  scratch repository, the result checked with `git diff --cached`; a stale index text refused; syntax colours on a
  `.cs` file.
- Settings and theme files, ribbon and keys loading. App testing as Foldex: `COMMIX_DATA` and CDP on a port of its own.

### 3.10 Docs

- README in Foldex's form: features (GitM8's list), install, requirements (adds the WebView2 runtime), build, data
  folder, themes, testing, releasing.
- `CLAUDE.md` with the rules "Foldex is the model", as Foldex's says of LexPen, and "git runs in the provider only":
  Git's words are fine everywhere, running git or reading its output is not (3.3).
- This plan stays in `docs/plans`; later plans per part (panes, merge, Azure DevOps) when they need
  more than a row here.

### 3.11 Diff and syntax colours

**The differ.** LexPen's `diff.js` and `diff.worker.js`, copied as they are: line hunks (Myers), the changed
characters marked, ignore whitespace and ignore case. They have no page dependencies. GitM8's `FileDiff` (parsing
`git diff` output) is not taken over: there is one differ, and the provider only supplies texts.

**The Diff pane** is modelled on LexPen's `compare.js` (filler lines keeping both sides level, the changed characters
marked, F7 / Shift+F7 through the differences, ignore whitespace / case), not copied: `compare.js` is tied to LexPen's
editor tabs and panes. Read-only. Side by side, and inline from the same hunks, as GitM8 has both. Its two texts:

| Shown from | Left | Right |
|---|---|---|
| Commit files | the file at the first parent | the file at the commit |
| Changes, not staged | the index text | the working file |
| Changes, staged | the text at HEAD | the index text |

Without a staging area (3.3), Changes compares HEAD with the working file. A side that does not exist (an added or
deleted file) is empty.

**Selected lines by text.** Stage, unstage and discard of selected lines work on the texts the pane shows, with its
hunks, so what is selected is what changes. The page takes the selected lines across from one side to the other and
sends the result: stage -> the new index text; unstage -> the new index text (lines taken back from HEAD); discard ->
the new working file. Each goes with the text it was built from; steering refuses it when that text has changed since
(the file was edited, or staged elsewhere), and the pane refreshes. The provider sets the index text (Git: `git
hash-object -w` and `git update-index --cacheinfo`, keeping the file mode); steering writes the working file. No
patches.

**Syntax colours.** CodeMirror 5, read-only, with its built-in modes; the Diff and Merge panes both use it. Which mode a
file gets: `defaults/languages.json`, extension -> mode, taken once from the `extensions` and `mode` of LexPen's language
packs; nothing else of the packs (outline, actions, format). A file with no mode for its extension: plain text. The
token colours: the theme's code colours (3.6). The diff tints and character marks are drawn over the colouring.

## 4. Open questions

None.

## 6. As built

### 6.1 Repository and docs

- The host is `src\Commix` (`Commix.csproj`), beside `src\Commix.Contracts`, `src\Commix.Vcs.Git`,
  `src\Commix.Hosting.AzureDevOps` and `src\Commix.Steering`; `Commix.sln` at the top. `dotnet sln add` put projects
  in the wrong solution folder and dropped one; the solution file was written by hand.
- GitM8's files were copied in one commit (`bbb0459`) and adapted in the next (`82baffa`), as 3.1 says.
- `.claude/skills/plans` is Foldex's without its `xplorer2-features.md` rule. README and CLAUDE.md as 3.10; the README
  describes the app as the plan has it, built or not.
- No icon yet: the exe has Windows' default one.

### 6.2 Contracts and providers

- The contract is as 3.3, plus three things the build showed were Git's mechanics left above it: history of a branch
  by `Ref` (not a revision string), `GetIncomingAsync` and `GetOutgoingAsync` of a branch (GitM8 built `a..b` ranges
  with `refs/remotes/` names in its window), and `Watch` (GitM8's watcher skipped `.git\objects` and lock files: the
  provider decides what is worth a refresh).
- `TextBytes` in Contracts: bytes to text and back, keeping UTF-8 or Latin-1, a byte order mark and the line ending.
  The provider uses it to read texts and to write an index text as the index had it; steering to write a working file
  or a merge result as the file had it.
- File text comes through `git cat-file --filters`, so a committed or staged text compares line for line with the
  working file under `core.autocrlf`; an index text is written with `git hash-object -w --stdin --path=` (the clean
  filters, as `git add`) and `git update-index --cacheinfo`, keeping the mode (`100644` for a new file).
- GitM8's `MergeDocument` was split: running `git merge-file --diff3` and splitting its output is `GitConflict` in the
  provider; the model (`MergeDocument`: segments, conflicts, the result, markers, encoding back) is steering's.
- Azure DevOps: `AdoClient` implements `IHosting`; it gets the credential through the contract
  (`GetCredentialAsync`, `git credential fill` in the provider). Its models moved to Contracts.

### 6.3 Steering and host (C# side)

- `Session` (one per window) holds what GitM8's MainWindow did beside its UI: the operations and their sequences
  (sync = pull then push; commit with everything staged when nothing is, the merge's message, work items appended,
  then push or sync; push publishing a branch without upstream and offering its pull request), the history with its
  graph, labels, incoming and outgoing, the diff texts by the table of 3.11, selected lines by text with a check that
  the shown text is still there, saving a merge, pull requests. One command at a time; every command refreshes.
- What needs the user (a branch not fully merged) comes back as a `Notice` with a `Failure`; the page asks and sends
  it again. Steering shows nothing itself.
- `SessionMessages` maps the pages' `{ op: "repo", cmd, ... }` onto the session; the host passes them unread.
- `MergeRow` (a WPF view model) is not taken over: it belongs to the Merge page.
- Host: Foldex's files trimmed as 3.2 lists; `ProjectStore` keeps a window's repository where Foldex kept its virtual
  desktop, and the last closed unnamed project per repository (Foldex: per desktop); Recent comes from the projects.
  Opening a repository that is open already brings its window forward; one closed before opens with its last layout.

### 6.4 Tests

- `GitProviderTests` against scratch repositories (status, stage / unstage, file text at a commit / the index / the
  working folder, `SetIndexText` with CRLF and for a new file, commit / amend, branches / tags / not merged, commit
  details with a rename, stash, conflict regions and abort, take side, incoming / outgoing against a real upstream,
  the command log).
- `SteeringTests` on `FakeRepository` (no git), including Subversion's capability row; `SteeringModelTests` for the
  graph, the merge model and `TextBytes`; `LayerGuardTests` as 3.9.
