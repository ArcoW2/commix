// The panes of a window and how they are connected (Foldex's plan 03 3.1, as Foldex's panes.js; Commix's panes
// docs/plans/executed/PLAN-rebuild-foldex-architecture.md 3.4): no DOM, so the tests can run it. app.js draws what this decides.
//
// A pane (a child) follows at most one other (its parent; `source` here); a pane without one is a root. Any pane can
// be closed. Each connection has a branch colour: a number, the place in the theme's list of branch colours (Foldex's
// plan 07 3.2). What a pane focuses (`focus`, a value its page chooses and the window never reads) goes to its
// followers of its active colour: the colour of the path down to the pane activated last. A pinned child follows
// nothing until it is unpinned. What a follower was given last is kept with it (`followed`), so its page gets it again
// when it loads (a restart, floating, docked back).
'use strict';

const Branches = [0, 1, 2, 3, 4, 5];   // as many as a theme's list (ThemeFile.BranchCount)

// Commix's kinds of pane (docs/plans/executed/PLAN-rebuild-foldex-architecture.md 3.4), each a page of its own: its page, its
// title, the kinds it follows (the first one there is when it is made; none: a root), and whether it opens floating.
// The window's own panes (Log, F1, Settings, Manage projects) are kinds too, opened by their actions.
const PaneKinds = {
  history: { page: 'history.html', title: 'History', follows: ['branches'] },
  commit: { page: 'commit.html', title: 'Commit', follows: ['history', 'stashes'] },
  files: { page: 'files.html', title: 'Commit files', follows: ['history', 'stashes'] },
  diff: { page: 'diff.html', title: 'Diff', follows: ['files', 'changes'] },
  changes: { page: 'changes.html', title: 'Changes' },
  stashes: { page: 'stashes.html', title: 'Stashes' },
  branches: { page: 'branches.html', title: 'Branches' },
  merge: { page: 'merge.html', title: 'Merge', follows: ['changes'], floating: true },
  pullrequest: { page: 'pullrequest.html', title: 'Pull request' },
  log: { page: 'log.html', title: 'Log', own: true },
  palette: { page: 'palette.html', title: 'All actions and keys', own: true },
  settings: { page: 'settings.html', title: 'Settings', own: true },
  projects: { page: 'projects.html', title: 'Manage projects', own: true },
};
// The kinds View > Panes opens.
const PaneOpenable = Object.keys(PaneKinds).filter(k => !PaneKinds[k].own);

class Layout {
  constructor() {
    this.panes = new Map();
    this.root = null;
    this.next = 1;
  }

  // A new pane of a kind; with a source (its parent) it follows that one, in `colour` or else as connect() says. `root`
  // is the window's first pane still there.
  add({ source = null, colour = null, kind } = {}) {
    const id = `p${this.next++}`;
    this.panes.set(id, { id, source: null, colour: null, kind, pinned: false, activeKey: null });
    if (this.root === null) this.root = id;
    if (source !== null) this.connect(id, source, colour);
    return id;
  }

  pane(id) { return this.panes.get(id); }

  // Connects a pane to a parent; false (and nothing changed) when that would make a cycle. Without a colour: a child's
  // first child continues its branch; a root's first child and a further child start a new branch, in the colour used
  // least in the window (so the children of two roots differ).
  connect(id, source, colour = null) {
    if (!this.panes.has(source)) return false;
    for (let p = source; p !== null; p = this.pane(p).source) if (p === id) return false;
    const pane = this.pane(id);
    const siblings = this.followers(source).filter(f => f.id !== id);
    pane.source = source;
    pane.colour = colour ?? (siblings.length ? null : this.pane(source).colour) ?? this.newColour();
    return true;
  }

  // A child no longer follows (Foldex's plan 12 3.2, Detach): it becomes a root; its own children stay.
  detach(id) {
    const pane = this.pane(id);
    if (!pane || pane.source === null) return false;
    const parent = this.pane(pane.source), colour = pane.colour;
    pane.source = null;
    pane.colour = null;
    if (!this.followers(parent.id, colour).length && parent.activeKey === colour) parent.activeKey = null;
    this.loneBranchFirst();
    return true;
  }

  // Connects a pane to another (Attach to): detached from its parent first; false (nothing changed) on a cycle.
  attach(id, source) {
    for (let p = source; p !== null; p = this.pane(p).source) if (p === id) return false;
    this.detach(id);
    return this.connect(id, source);
  }

  // Another branch colour for a child (Branch colour): a free one starts a branch of its own; a sibling's colour joins
  // that branch. False when nothing changed.
  setColour(id, colour) {
    const pane = this.pane(id);
    if (!pane || pane.source === null || pane.colour === colour) return false;
    const parent = this.pane(pane.source), shown = this.keyOf(parent.id) === pane.colour;
    pane.colour = colour;
    if (shown) parent.activeKey = colour;
    return true;
  }

  // A colour no connection has yet; with all taken, the one used least. `drawn`: colours counted as used as well.
  newColour(drawn = []) {
    const used = [...this.panes.values()].map(p => p.colour).filter(c => c !== null).concat(drawn);
    const count = c => used.filter(u => u === c).length;
    return Branches.reduce((best, c) => count(c) < count(best) ? c : best);
  }

  // Closes a pane (any pane): its children get its parent, in their own colours; a root's children become roots.
  remove(id) {
    if (!this.panes.has(id)) return false;
    const gone = this.pane(id);
    for (const f of this.followers(id)) {
      f.source = gone.source;
      if (gone.source === null) f.colour = null;
    }
    this.panes.delete(id);
    if (this.root === id) this.root = [...this.panes.values()].find(p => p.source === null)?.id ?? null;
    this.loneBranchFirst();
    return true;
  }

  // One branch colour left in the window (the others closed or detached): that branch in the first colour, the theme's
  // own, as a window's first branch is.
  loneBranchFirst() {
    const first = Branches[0];
    const colours = new Set([...this.panes.values()].filter(p => p.source !== null).map(p => p.colour));
    if (colours.size !== 1) return;
    const [lone] = colours;
    if (lone === first || lone === null) return;
    for (const p of this.panes.values()) {
      if (p.colour === lone) p.colour = first;
      if (p.activeKey === lone) p.activeKey = first;
    }
  }

  // The panes following `id`; with `key`, only those of that colour.
  followers(id, key) {
    return [...this.panes.values()].filter(p => p.source === id && (key === undefined || p.colour === key));
  }

  // A pane and the panes below it, the pane first.
  subtree(id) {
    const found = [id];
    for (let k = 0; k < found.length; k++) found.push(...this.followers(found[k]).map(f => f.id));
    return found;
  }

  // The colour a pane is drawn in: that of the end of the path it serves, down the branch each pane shows, so a parent
  // takes its active descendant's colour; a pane without followers its own (a root: the first branch, 0).
  pathColour(id) {
    let p = this.pane(id);
    for (const seen = new Set(); !seen.has(p.id); seen.add(p.id)) {
      const next = this.followers(p.id, this.keyOf(p.id))[0];
      if (!next) break;
      p = next;
    }
    return p.colour ?? 0;
  }

  // The colour a pane serves now: the one made active last, else that of its first follower, else ''.
  keyOf(id) {
    const pane = this.pane(id);
    const colours = this.followers(id).map(f => f.colour);
    if (pane.activeKey !== null && colours.includes(pane.activeKey)) return pane.activeKey;
    return colours[0] ?? '';
  }

  // A pane activated (a click in it): every pane above it serves the colour leading down to it.
  activate(id) {
    for (let c = id, p = this.pane(id).source; p !== null; c = p, p = this.pane(p).source) this.pane(p).activeKey = this.pane(c).colour;
  }

  // What a pane focused now: the followers it goes to (its active colour, not pinned), each given it (`followed`).
  focus(id, value) {
    this.pane(id).focus = value;
    const to = this.followers(id, this.keyOf(id)).filter(f => !f.pinned);
    for (const f of to) f.followed = value;
    return to.map(f => f.id);
  }

  // A follower catching up with its parent (attached, unpinned, made): what the parent focuses, or undefined.
  catchUp(id) {
    const pane = this.pane(id), parent = this.pane(pane?.source);
    if (!parent || pane.pinned || !('focus' in parent)) return undefined;
    pane.followed = parent.focus;
    return parent.focus;
  }

  // What is kept with the project (Foldex's plan 15 3.7).
  toJSON() {
    return { root: this.root, next: this.next, panes: [...this.panes.values()] };
  }

  static fromJSON(o) {
    const layout = new Layout();
    layout.root = o.root;
    layout.next = o.next;
    for (const p of o.panes) layout.panes.set(p.id, p);
    layout.loneBranchFirst();
    return layout;
  }
}

// The tree lines of rows in a tree (Foldex's plan 16 3.2; here the Projects menu's panes), from their depths in the order shown: per row,
// per level above it, 'pass' (an ancestor's line goes on below), 'mid' (its own joint, more siblings below), 'end' (its
// own joint, the last child) or '' (an ancestor's line has ended); and down: an open node whose children follow.
function treeGuides(depths) {
  // The line of level k (an ancestor at depth k) goes on below row i when a later row at depth k + 1 comes before one
  // at depth k or less. One pass from the bottom up keeps that per level for the rows below (a tree of many thousand
  // rows must not take a look ahead per row and level).
  const goesOn = [];
  const guides = new Array(depths.length);
  for (let i = depths.length - 1; i >= 0; i--) {
    const d = depths[i];
    guides[i] = {
      levels: Array.from({ length: d }, (_, k) => k === d - 1 ? (goesOn[k] ? 'mid' : 'end') : goesOn[k] ? 'pass' : ''),
      down: (depths[i + 1] ?? -1) > d,
    };
    // This row ends the lines of its own level and deeper for the rows above it, and carries on its parent's.
    goesOn.length = Math.min(goesOn.length, d);
    if (d > 0) goesOn[d - 1] = true;
  }
  return guides;
}

// The pieces of line of one row (treeGuides) as elements: level k at `x(k)` px, its joint `joint` px long; a row that
// is positioned (relative or absolute) holds them. Shown as the setting treeLines says (app.css).
function guideElements({ levels, down }, x, joint) {
  const pieces = levels.map((kind, k) => kind && Object.assign(document.createElement('span'),
    { className: `guide ${kind}`, style: `left: ${x(k)}px; width: ${joint}px` })).filter(Boolean);
  if (down) pieces.push(Object.assign(document.createElement('span'), { className: 'guide down', style: `left: ${x(levels.length)}px` }));
  return pieces;
}
