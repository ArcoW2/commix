# Commix

- **Foldex is the model.** Where Foldex (`..\foldex`) has the same thing (a menu, a window, a dialog, docking, the
  ribbon, keys, settings, themes, projects), Commix does it as Foldex does, unless the user said otherwise. Look at
  Foldex before building such a part, and say where Commix differs and why. The two share no code: what Commix needs
  of Foldex is copied and trimmed.
- **Git runs in the provider only.** Three layers (`docs/plans/executed/PLAN-rebuild-foldex-architecture.md` 3.3): execution
  (`src/Commix.Vcs.Git`, `src/Commix.Hosting.AzureDevOps`), steering (`src/Commix.Steering`), frontend (`src/Commix`:
  the host and its `web` pages). Git's words are fine everywhere (commit, branch, merge, stash, push); running git,
  reading its output, `refs/heads/` paths, the index file or `.git` contents are not, above the contract
  (`src/Commix.Contracts`). The test of the split: another version control product (Mercurial, Subversion) would need
  a new provider only. `tests/Commix.Tests/LayerGuardTests.cs` guards it; the steering tests run on a fake provider.
- **Capabilities, not products.** What a provider cannot do is a capability flag that is off; steering and pages hide
  that action. No code above the contract branches on which product it talks to.
- **Windows.** Every window is a docked pane and/or a floating window, unless the user said otherwise for that window
  (as in Foldex). For every pane or window that is made, its plan says which it can be.
- **Words.** The *selected* items are the ones an action for several items works on (stage, discard); the *focused*
  item is the one the cursor is on: the panes that follow show it. Keep both apart in code, docs and messages.
- **GitM8** (`D:\Projects\GitM8`) is where Commix's Git layer and features came from. It is not changed from here.
