# Plan 06: trials still to do in the app

Status: not started; see Status.

- 2026-12-08: draft.

Follows plan 01 (`executed/PLAN-rebuild-foldex-architecture.md` 6.5 - 6.7), whose builds could not try these.

## 1. What this is about

Parts of Commix were built and tried in the app over CDP, but some could not be tried there: no Azure DevOps server
was used, native dialogs cannot be driven over CDP, and a few things were seen once and not looked into.

## 2. The solution, in brief

Try each by hand (or with UI Automation where it can), against a real Azure DevOps organization and real
repositories, and fix what fails, each fix with a test where one can be written.

## Status

### Built

### Not yet built

| Part | What | Waits for | Reference |
|---|---|---|---|
| Azure DevOps | the Pull request pane, New pull request, the work item picker, the link after a push, against a real organization | open question 1 | 3.1 |
| Clone | Repository > Clone with the native folder picker, and the clone opening in its window | -- | 3.2 |
| Sun / moon | the switch did not change the theme in one trial run (History's); the framework's run saw it work | -- | 3.3 |
| Light theme | History, Diff and Merge looked at in a light theme | -- | 3.3 |

## 3. Details

### 3.1 Azure DevOps

The credential comes from Git Credential Manager (`git credential fill` in the provider): a repository the user has
fetched from once. Try: the list, details, threads, reviewers; check out a pull request's branch; New pull request with
a branch that has no upstream (pushed first) and with work items; the link offered after a push; a stale or wrong
credential (the message says to fetch or push once). Nothing is created in a project that is not a test project.

### 3.2 Clone

URL, folder picked, progress in the status line, the clone opening in the window when it had no repository, else in a
new one; a clone that fails (bad URL) gives its notice.

### 3.3 Themes

Click the sun / moon on the ribbon in a window with every pane: every pane and floating window follows. Then each pane
in `light`: added, deleted, modified, conflict, labels, lanes, code colours readable.

## 4. Open questions

1. **Which Azure DevOps organization and project** to try against, and whether a test repository there may get pull
   requests and branches made by the trial?
