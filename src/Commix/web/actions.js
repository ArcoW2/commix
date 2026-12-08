'use strict';
// Actions (as Foldex's and LexPen's actions.js): what a key (keys.json), a ribbon button or F1 runs. Each has a name
// ("remote.fetch": what it acts on, a dot, what it does), a title, a group for F1, run(params, ctx), and may have
// enabled(params) (greyed out when false), checked(params) (lit on the ribbon), variants (the parameter lists F1 offers)
// with variantTitles. Commix's own (docs/plans/executed/PLAN-rebuild-foldex-architecture.md 3.5): every menu item and button of
// GitM8 is one, and each is one of three kinds:
// - `repo`: one command of the repository without input (fetch, pull, ...), sent by this page (app.js runRepo); its
//   notice in the status line;
// - `pane`: what a pane does with what it shows (commit needs the message in Changes, cherry-pick History's focused
//   commit): sent to the pane of that kind as { kind: 'action', id }, the pane opened when it is not there (paneAction);
// - the window's own (panes, the ribbon, projects, settings).
// `capability`: hidden while the repository's capabilities say no (actionHidden); `needsRepo`: greyed out while no
// repository is open. The functions the actions call are in app.js, which loads after this file.

const PASS = Symbol('pass');   // returned by an action that does not apply here: the key keeps its own meaning

const ACTION_GROUPS = [['remote', 'Remote'], ['changes', 'Changes'], ['repository', 'Repository'], ['branches', 'Branches'],
  ['history', 'History'], ['azure', 'Azure DevOps'], ['panes', 'Panes'], ['view', 'View'], ['projects', 'Projects'], ['app', 'Commix']];

const actions = new Map();
const action = (name, def) => actions.set(name, { name, ...def });
const actionOf = name => actions.get(name);
const isAction = name => !!actionOf(name);
const actionDef = name => actionOf(name);

function actionTitle(name, params = []) {
  const def = actionOf(name);
  return def?.variantTitles?.[params.join(' ')] ?? def?.title ?? name;
}

// Hidden: the repository open in the window cannot do it (its capability is off). No repository: nothing is hidden.
function actionHidden(name) {
  const cap = actionOf(name)?.capability;
  return !!cap && !!repoState && repoState.capabilities?.[cap] === false;
}

function actionEnabled(name, params = []) {
  const def = actionOf(name);
  if (!def || actionHidden(name) || def.needsRepo && !repoState) return false;
  return !def.enabled || !!def.enabled(params);
}

function runAction(name, params = [], ctx = {}) {
  const def = actionOf(name);
  if (!def) {
    status(`Commix has no action ${name}.`, true);
    return;
  }
  if (!actionEnabled(name, params)) return ctx.from === 'key' ? PASS : undefined;
  const result = def.run(params, ctx);
  ribbonRefresh();
  return result;
}

// One command of the repository (app.js runRepo): its notice in the status line, `done` when it says nothing.
const repoAction = (name, title, cmd, more = {}) => action(name, { title, needsRepo: true, run: () => runRepo(cmd, title), ...more });
// What a pane does (app.js paneAction): to the pane of `kind`, opened when it is not there.
const paneActionOf = (name, title, kind, more = {}) => action(name, { title, needsRepo: true, run: () => paneAction(kind, name), ...more });
const inOperation = () => !!repoState && repoState.status?.operation && repoState.status.operation !== 'none';

// ---------- Remote ----------

repoAction('remote.fetch', 'Fetch', 'fetch', { group: 'remote', capability: 'localCommits', hint: 'what the remote has, without changing your branches' });
repoAction('remote.pull', 'Pull', 'pull', { group: 'remote', hint: 'the remote\'s commits into the branch checked out' });
repoAction('remote.push', 'Push', 'push', { group: 'remote', capability: 'localCommits', hint: 'your commits to the remote; a new branch is published' });
repoAction('remote.sync', 'Sync', 'sync', { group: 'remote', capability: 'localCommits', hint: 'pull, then push' });

// ---------- Changes ----------

paneActionOf('changes.commit', 'Commit', 'changes', { group: 'changes', hint: 'the changes with the message in Changes' });
paneActionOf('changes.commitStaged', 'Commit staged', 'changes', { group: 'changes', capability: 'stagingArea', hint: 'only the staged changes' });
paneActionOf('changes.amend', 'Amend', 'changes', { group: 'changes', capability: 'amend', hint: 'the last commit made again with the changes and the message in Changes' });
repoAction('changes.stageAll', 'Stage all', 'stageAll', { group: 'changes', capability: 'stagingArea' });
repoAction('changes.unstageAll', 'Unstage all', 'unstageAll', { group: 'changes', capability: 'stagingArea' });
paneActionOf('stash.save', 'Stash', 'stashes', { group: 'changes', capability: 'stash', hint: 'the changes put aside in a stash, with the message in Stashes, the working folder clean' });
paneActionOf('stash.keepStaged', 'Stash and keep staged', 'stashes', { group: 'changes', capability: 'stash', hint: 'every change stashed, the staged ones also kept in place' });
paneActionOf('stash.includeUntracked', 'Stash including untracked', 'stashes', { group: 'changes', capability: 'stash', hint: 'the untracked files stashed too' });
paneActionOf('stash.apply', 'Apply stash', 'stashes', { group: 'changes', capability: 'stash', hint: 'the focused stash applied, kept in the list' });
paneActionOf('stash.pop', 'Pop stash', 'stashes', { group: 'changes', capability: 'stash', hint: 'the focused stash applied and dropped' });
paneActionOf('stash.drop', 'Drop stash', 'stashes', { group: 'changes', capability: 'stash', hint: 'the focused stash thrown away' });
repoAction('repo.continue', 'Continue', 'continue', { group: 'changes', capability: 'continueAbort', enabled: inOperation,
  hint: 'the merge, rebase, cherry-pick or revert in progress, once its conflicts are resolved' });
repoAction('repo.abort', 'Abort', 'abort', { group: 'changes', capability: 'continueAbort', enabled: inOperation,
  hint: 'the merge, rebase, cherry-pick or revert in progress undone' });
action('repo.refresh', { title: 'Refresh', group: 'repository', needsRepo: true, hint: 'the repository read again', run: () => runRepo('refresh', 'Refresh') });

// ---------- Repository ----------

action('repo.open', { title: 'Open repository', group: 'repository', hint: 'a folder of a repository; in this window when it has none, else in a window of its own',
  run: () => post({ op: 'openRepository' }) });
action('repo.clone', { title: 'Clone repository', group: 'repository', hint: 'a remote repository copied into a folder', run: () => cloneRepository() });
action('repo.new', { title: 'New repository', group: 'repository', hint: 'a new, empty repository in a folder', run: () => post({ op: 'newRepository' }) });
action('repo.recent', { title: 'Recent repositories', group: 'repository', hint: 'the repositories opened before',
  dropDownOnly: true, dropDown: () => recentMenuItems(), run: (params, ctx) => openMenuAt(ctx, recentMenuItems()) });
action('repo.remotes', { title: 'Remotes', group: 'repository', needsRepo: true, hint: 'the remotes of the repository: add, copy the URL, remove',
  dropDownOnly: true, dropDown: () => remotesMenuItems(), run: (params, ctx) => openMenuAt(ctx, remotesMenuItems()) });
action('repo.explorer', { title: 'Open in Explorer', group: 'repository', needsRepo: true, run: () => post({ op: 'openInExplorer' }) });
action('repo.terminal', { title: 'Open in terminal', group: 'repository', needsRepo: true, hint: 'Windows Terminal (else PowerShell) in the working folder',
  run: () => post({ op: 'openInTerminal' }) });

// ---------- Branches (the Branches pane: the branch or tag chosen there) ----------

paneActionOf('branch.new', 'New branch', 'branches', { group: 'branches' });
paneActionOf('branch.rename', 'Rename branch', 'branches', { group: 'branches' });
paneActionOf('branch.delete', 'Delete branch', 'branches', { group: 'branches' });
paneActionOf('branch.setUpstream', 'Set upstream', 'branches', { group: 'branches', capability: 'localCommits' });
paneActionOf('branch.merge', 'Merge into current', 'branches', { group: 'branches', hint: 'the branch chosen merged into the branch checked out' });
paneActionOf('branch.rebase', 'Rebase onto current', 'branches', { group: 'branches', capability: 'rebase' });
paneActionOf('branch.checkout', 'Checkout', 'branches', { group: 'branches' });
paneActionOf('tag.new', 'New tag', 'branches', { group: 'branches' });

// ---------- History (the History pane: its focused commit, its view) ----------

paneActionOf('history.newBranch', 'New branch here', 'history', { group: 'history', hint: 'a branch at the focused commit' });
paneActionOf('history.newTag', 'New tag here', 'history', { group: 'history', hint: 'a tag at the focused commit' });
paneActionOf('history.cherryPick', 'Cherry-pick', 'history', { group: 'history', capability: 'cherryPick', hint: 'the focused commit onto the branch checked out' });
paneActionOf('history.revert', 'Revert', 'history', { group: 'history', capability: 'cherryPick', hint: 'a new commit that undoes the focused one' });
paneActionOf('history.reset', 'Reset to commit', 'history', { group: 'history', capability: 'reset', hint: 'the branch checked out moved to the focused commit' });
paneActionOf('history.firstParent', 'First-parent view', 'history', { group: 'history', capability: 'multipleParents',
  hint: 'only the first parent of each merge: the branch\'s own line' });
action('history.labels', { title: 'Labels', group: 'history', needsRepo: true, hint: 'the branch, remote branch or tag labels in History shown or not',
  variants: [['branch'], ['remote'], ['tag']],
  variantTitles: { branch: 'Show branch labels', remote: 'Show remote branch labels', tag: 'Show tag labels' },
  run: params => params[0] && paneAction('history', `history.labels.${params[0]}`) });

// ---------- Azure DevOps ----------

paneActionOf('pr.new', 'New pull request', 'pullrequest', { group: 'azure' });
paneActionOf('pr.view', 'Pull requests', 'pullrequest', { group: 'azure' });
paneActionOf('workItems.link', 'Link work items', 'changes', { group: 'azure', hint: 'work items linked to the next commit' });

// ---------- Panes (Foldex's plan 03 3.4, plan 12 3.2) ----------

action('pane.open', { title: 'Panes', group: 'panes', hint: 'a pane shown: brought forward, or opened where it was last',
  variants: PaneOpenable.map(kind => [kind]),
  variantTitles: Object.fromEntries(PaneOpenable.map(kind => [kind, `Pane: ${PaneKinds[kind].title}`])),
  checked: params => !!params[0] && !!paneOfKind(params[0]),
  run: params => params[0] ? openPaneKind(params[0]) : undefined });
action('pane.close', { title: 'Close pane', hint: 'with the panes below it', group: 'panes', enabled: () => !!activeView(), run: () => closePaneTree(activePane) });
const isChild = () => layout.pane(activePane)?.source != null;
action('pane.detach', { title: 'Detach from parent', hint: 'the pane stops following and goes its own way', group: 'panes',
  enabled: isChild, run: () => detachPane(activePane) });
action('pane.pin', { title: 'Pin', hint: 'a child stops following its parent until unpinned', group: 'panes',
  enabled: isChild, checked: () => !!layout.pane(activePane)?.pinned, run: () => togglePin(activePane) });
action('branch.colour', { title: 'Branch colour', hint: 'a free colour: a branch of its own; a sibling\'s: that branch',
  group: 'panes', enabled: isChild, checked: params => layout.pane(activePane)?.colour === Number(params[0]) - 1,
  variants: Branches.map(b => [String(b + 1)]),
  variantTitles: Object.fromEntries(Branches.map(b => [String(b + 1), `Branch colour ${b + 1}`])),
  run: params => params[0] && setBranchColour(activePane, Number(params[0]) - 1) });
action('pane.toParent', { title: 'To the parent pane', group: 'panes', enabled: isChild,
  run: () => focusPane(layout.pane(activePane).source) });
action('pane.toChild', { title: 'To the child pane', hint: 'the child in the branch shown', group: 'panes',
  enabled: () => !!activePane && layout.followers(activePane, layout.keyOf(activePane)).length > 0,
  run: () => focusPane(layout.followers(activePane, layout.keyOf(activePane))[0].id) });
action('branch.down', { title: 'Down the branch', hint: 'the next pane of the branch, from the last to the first',
  group: 'panes', enabled: () => !!activePane, run: () => alongBranch(1) });
action('branch.up', { title: 'Up the branch', hint: 'the pane before in the branch, from the first to the last',
  group: 'panes', enabled: () => !!activePane, run: () => alongBranch(-1) });
action('branch.next', { title: 'Next branch', hint: 'the next child branch of the parent', group: 'panes',
  enabled: () => !!activePane, run: () => nextBranch() });
action('pane.next', { title: 'Next pane', group: 'panes', enabled: () => views.size > 1, run: () => cyclePane(1) });
action('pane.previous', { title: 'Previous pane', group: 'panes', enabled: () => views.size > 1, run: () => cyclePane(-1) });
action('pane.toSide', { title: 'To the pane at a side', hint: 'the keyboard to the nearest pane at the left, right, above or below the active one',
  group: 'panes', enabled: () => views.size > 1, variants: [['left'], ['right'], ['up'], ['down']],
  variantTitles: { left: 'To the pane at the left', right: 'To the pane at the right', up: 'To the pane above', down: 'To the pane below' },
  run: params => toSide(params[0]) });

// ---------- View ----------

// Light / dark (as LexPen's Day / night; the button at the right of the ribbon's tabs): the other mode. When that is
// the mode Windows has, Commix follows Windows again (followWindows on), so it changes when Windows does; else that
// mode is kept (followWindows off, theme). Every window follows.
function toggleMode() {
  const want = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  setSetting('theme', want);
  setSetting('followWindows', want === (darkQuery.matches ? 'dark' : 'light'));
}
action('theme.toggle', { title: 'Light / dark', hint: 'the other mode for every window; the mode Windows has: following Windows again',
  group: 'view', checked: () => document.documentElement.dataset.theme === 'dark', run: () => toggleMode() });
action('diff.inline', { title: 'Inline diff', hint: 'the Diff pane shows the two versions one under the other', group: 'view',
  checked: () => settings.sideBySideDiff === false, run: () => setSetting('sideBySideDiff', false) });
action('diff.sideBySide', { title: 'Side by side diff', hint: 'the Diff pane shows the two versions side by side', group: 'view',
  checked: () => settings.sideBySideDiff !== false, run: () => setSetting('sideBySideDiff', true) });

// The ribbon itself (ribbon.js; Foldex's plan 19 3.14).
action('ribbon.change', { title: 'Change the ribbon', hint: 'its change mode: drag actions from F1 onto it, buttons, groups and tabs around and off it; right-click a button for its size, label and more; Esc or Done ends it',
  group: 'view', checked: () => rb.changing, enabled: () => !!rb.model, run: () => rbChangeMode(!rb.changing) });
action('ribbon.customize', { title: 'Customize the ribbon...', hint: 'the ribbon\'s tabs, groups and buttons as a list beside every action: add, remove, move, large or small, labels (also by keyboard)',
  group: 'view', enabled: () => !!rb.model, run: () => rbCustomize() });
action('ribbon.reset', { title: 'Reset the ribbon', hint: 'back to the ribbon Commix ships (your ribbon.json removed)', group: 'view', run: () => rbReset() });
action('ribbon.onDemand', { title: 'Ribbon only when wanted', hint: 'only its tab names stay; Alt, a drag down from the tab names or a click on one slides it down over the panes, and it goes away after a button',
  group: 'view', checked: () => rbWin.show === 'onDemand', run: () => rbSetWindow('show', rbWin.show === 'onDemand' ? 'always' : 'onDemand') });
action('log.toggle', { title: 'Log', hint: "a pane at the bottom with the status line's messages and the commands the repository ran",
  group: 'view', checked: () => !!logPane, run: () => toggleLog() });
action('palette', { title: 'All actions and keys', group: 'app', run: () => openPalette() });

// ---------- Projects ----------

action('projects.menu', { title: 'Projects', hint: 'every project and its window, as at the project in the bottom bar', group: 'projects',
  dropDownOnly: true, dropDown: () => projectListItems(), run: () => projectsMenu() });
action('projects.manage', { title: 'Manage projects', hint: 'every project in one list: open, close, rename, delete',
  group: 'projects', run: () => openOnePane('projects') });
action('project.new', { title: 'New project', hint: 'a new project in a window of its own', group: 'projects', run: async () => {
  const name = await askText('Name of the new project', '', 'Empty: a number');
  if (name !== null) projectCommand('new', { name });
} });
action('project.rename', { title: 'Rename project', hint: 'the name of the project of this window', group: 'projects', run: () => renameProject() });
action('layout.saveDefault', { title: 'Save layout as default', group: 'projects',
  hint: 'the panes and docks of this window become the layout a new project starts with', run: () => saveLayoutAsDefault() });
action('layout.resetDefault', { title: 'Reset layout to default', group: 'projects',
  hint: 'this window back to the default layout', run: () => {
    for (const v of views.values()) v.close();   // its floating panes' windows: the page that knows them goes
    post({ op: 'layoutReset' });
  } });

// ---------- Commix ----------

action('settings.open', { title: 'Settings', hint: 'every setting, the theme included, in a pane of its own', group: 'app',
  run: () => openOnePane('settings') });
// About (as LexPen's): the project, its version and what it runs on, in a modal floating window (Foldex's plan 14 3.7).
action('about', { title: 'About Commix', hint: 'the version, what it runs on, and a coffee for its maker', group: 'app',
  run: async () => dialogWindow('About Commix', { what: 'about', info: await askHost({ op: 'about' }) }) });
