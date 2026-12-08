# Plan 01: GitM8 rebuilt the Foldex way

Status: executed; see Status.

- 2026-12-07: draft.
- 2026-12-07: partly executed: repository, contracts, providers, steering, tests, docs.
- 2026-12-07: partly executed: host, themes and settings, About, projects.
- 2026-12-08: partly executed: panes but Pull request, actions, dialogs but the pull request ones, diff, syntax colours.
- 2026-12-08: executed.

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
| Host | Foldex's host, trimmed: single instance, pages, panes, data folder, settings | 3.2; 6.3; 6.5 |
| Themes and settings | Foldex's themes and settings window; GitM8's settings mapped | 3.6; 6.5 |
| About | as LexPen's, with the credit to Reinier | 3.7; 6.5 |
| Projects | window layouts, each with its repository | 3.8; 6.3 |
| Panes | History, Commit, Commit files, Changes, Stashes, Branches, Diff, Merge, Log | 3.4; 6.6 |
| Ribbon, actions, keys | GitM8's menus and buttons as actions; `ribbon.json`, `keys.json`, F1 | 3.5; 6.5; 6.6 |
| Diff | the Diff pane, selected lines by text | 3.11; 6.6 |
| Syntax colours | CodeMirror 5 modes, extension map, LexPen's code colours | 3.11; 6.5; 6.6 |
| Pull request | the Pull request pane: list, details with threads and reviewers, create, check out; the work item picker | 3.4; 6.7 |
| Dialogs | GitM8's dialogs as modal floating panes | 3.7; 6.6; 6.7 |

### Not yet built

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

### 6.5 Host (web side), themes, About

- The window page is Foldex's framework, trimmed: docking and floating, every pane a page in a frame (or in a window
  of its own), the layout kept with the project, ribbon, keys, actions and F1, Settings, Manage projects, the Log, the
  status line, the sun/moon switch. `panes.js` holds the pane kinds and who follows whom; a pane says what it focuses
  (`focus`) and its followers get it (`follow`), kept with the layout and given again when a page loads.
- `repo.js` is what a pane page asks the host with (`ask`, `repo`), straight to the host, docked or floating; every
  pane gets the repository state (`repo`) when it is ready and after every change.
- One-command actions (fetch, pull, push, sync, refresh, ...) run from the window and show their notice in the status
  line; the others go to the pane of their kind (`action`), opening it. An action whose capability is off is hidden
  from the ribbon, F1 and keys; repository actions are off while no repository is open, and the window shows a start
  view (Open, Clone, New, Recent).
- The shipped layout: History in the center with Commit, Commit files and Diff under it; Changes at the left with
  Branches and Stashes as tabs; a second Diff, following Changes, as a tab behind the first, coming forward when a file
  is focused in Changes ("Diff follows Commit files or Changes"). The Log is hidden (its button is on the status line);
  Merge opens floating; Pull request as a tab beside History.
- Only the window's `ignoreActivationClick` is kept; Foldex's per-pane variants (root / child) are left out.
  Repository > Remotes is a menu (Copy URL, Remove, Add), not a dialog.
- Themes: Foldex's set, with added, deleted, modified, conflict, the label pills, the banner, seven graph lanes and
  LexPen's code colours in `dark` and `light` (`black` has them through its base). GitM8's settings: recent
  repositories from the projects, `sideBySideDiff`, the theme mode; column widths wait for the History page.
- Syntax colours: LexPen's packs name a CodeMirror mode for seven languages only (C#, JavaScript, JSON, Markdown,
  PowerShell, XML, YAML); LexPen colours the others with its own rules, which Commix does not take over. Those packs
  get CodeMirror's own mode for their language instead (C/C++, Java, Python, SQL, Pascal, CSS, HTML, shell, Ruby,
  Perl, PHP, VB, VBScript), so their files are coloured too. `web\vendor\codemirror.js` is CodeMirror 5.65.21 (the
  npm package, its SHA-1 checked against the registry's): the core, runmode and those modes.
- Tried in the app over CDP against a scratch repository: no console errors, every pane's frame loads and gets the
  state, following, ribbon / keys / F1, hidden actions, the Log filling, floating and docking back, the layout after
  a restart, reset layout, About, the start view. A window restored at start now counts as its repository's window
  before its page opened it (a launch with that folder made a second window).

### 6.6 Panes, dialogs, diff

- Built by three agents in parallel, each on its own pages, the shared files kept by one hand; each tried its panes
  in the app over CDP against scratch repositories and checked every command's result with git. Then all panes ran
  together with no console errors, and History -> Commit / Commit files -> Diff followed.
- Following: Commit and Commit files follow History or Stashes (a stash is a commit); History follows Branches (the
  branch shown: GitM8 showed the history of the branch picked in its tree; the repository row means what is checked
  out); Diff follows Commit files or Changes; Merge follows Changes, and a conflicted file focused in Changes opens it.
- History: GitM8's columns, graph and sections; rows in view only. Its label and first-parent toggles live in the
  pane, not in settings, and the ribbon does not light them (no hook yet for a pane to report its state); column
  widths are fixed.
- Changes, Stashes, Branches: GitM8's commands and menus; the stash actions of the ribbon go to Stashes, which has its
  own message field. List / tree view is kept in the page's local storage, not with the layout. GitM8's Ignore this
  file, Open file and Show in Explorer for a file are not there yet (no command for them). Rows are not virtualised.
- Dialogs (new branch, rename branch, new tag, remote, set upstream, work item ids) are modal windows of their own;
  History's New branch / New tag here use a dialog page of their own.
- Diff: side by side or inline (`sideBySideDiff`), ignore whitespace / case per pane (not kept). Selected lines and
  hunks: the page builds the new index or working text from the differ's hunks and sends it with the text it was
  built from; checked with CRLF (autocrlf on and off), a byte order mark and an untracked file. A change in the final
  line end alone cannot be staged by lines (the bar says so).
- Merge: incoming left, current right as GitM8; the result editable; save marks the file resolved unless markers are
  left. The conflict came back from steering with its encoding in it, which failed to serialize: `ConflictText.Format`
  is not sent to the pages (steering reads it again when saving).

### 6.7 Pull request

- The pane asks the hosting service only once it is shown (and on Refresh, View pull requests, a change of the
  repository), so a sign-in never comes before a hosting feature is used, as in GitM8. A failure of the service shows
  in the pane. List and details split 40 / 60, no splitter.
- New pull request and the work item picker are modal windows; the picker also serves Changes' Link work items, and
  offers typed ids as they are when the service cannot be asked (a repository that is not hosted kept its id entry).
  Steering sends its preferred targets with the repository state.
- Tried with a repository without a remote and one with a remote that is not Azure DevOps (the pane says it is not
  hosted); the pages with the service's answers stubbed in the page: list, details, threads, errors, the create
  dialog's defaults and what it sends, the picker from the dialog and from Changes. Nothing was tried against a real
  Azure DevOps server.
