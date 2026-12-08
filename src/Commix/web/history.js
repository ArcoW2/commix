'use strict';
// The History pane's page (docs/plans/executed/PLAN-rebuild-foldex-architecture.md 3.4; GitM8's history list,
// MainWindow.History.cs): the commits of a branch, newest first, with the graph of their lanes (GitM8's GraphCell), the
// short ID, the subject with the label pills, the author and the date. A branch with an upstream shows two sections:
// Incoming (collapsed at first) with Fetch and Pull, and Local History with Push and Sync. Its bar: which branch is
// shown (what is checked out unless another is chosen, or one the Branches pane sends: { kind, name }), first parent
// only, the label kinds shown, a filter on subject, author and ID. The focused commit goes to the panes that follow
// (Commit, Commit files) as { commit, parents }. Its right-click menu is GitM8's; the ribbon's History actions work on
// the focused commit. The list is asked for again when the repository changed in a way it shows (GitM8's signature);
// the focused commit and the place scrolled to stay when the commit is still there.

const LaneWidth = 12;                    // GitM8's CommitGraph.LaneWidth
const MinGraph = 60, MaxGraph = 260;     // GitM8's MinGraphWidth, MaxGraphWidth
const FirstLimit = 3000;                 // GitM8's InitialHistoryLimit; "Load older commits" doubles it

const $ = id => document.getElementById(id);
const listBox = $('hist-list'), messageBox = $('hist-message'), pageBox = document.querySelector('.page');

// What is shown: the pane's own state (no setting holds it).
const view = { kind: null, name: null, firstParent: false, filter: '', limit: FirstLimit, labels: { branch: true, remote: true, tag: true } };
const collapsed = new Set(['incoming']);   // as GitM8 (and Visual Studio): Incoming starts collapsed
let hist = null;        // the steering layer's History last asked
let entries = [];       // the list's rows: { type: 'section', key, ... } | { type: 'commit', row } | { type: 'more' }
let focusedId = null;   // the focused commit's id
let signature = '';     // what the list shown was asked with (GitM8's _historySignature)
let loading = 0;        // the last ask; an older answer is dropped

const list = new HistoryList(listBox, {
  render: i => renderEntry(entries[i]),
  focusable: i => entries[i]?.type === 'commit',
  focused: (i, how) => commitFocused(entries[i].row, how),
  menu: (i, x, y) => commitMenu(entries[i].row, x, y),
  click: (i, e) => entryClicked(entries[i], e),
  key: e => listKey(e),
});

// ---------- Asking ----------

function refsKey(state) {
  return (state?.refs ?? []).map(r => `${r.kind}:${r.name}=${r.commitId}:${r.upstream}:${r.isGone}`).join(';');
}

// The history asked again when what it shows changed (`force`: always).
async function load(force = false) {
  if (!repoState) {
    hist = null;
    signature = '';
    entries = [];
    list.count = 0;
    list.focus = -1;
    list.draw();
    showMessage('No repository.');
    return;
  }
  if (view.name && !(repoState.refs ?? []).some(r => r.kind === view.kind && r.name === view.name)) {
    view.kind = view.name = null;   // the branch shown is gone: what is checked out (GitM8)
    fillBranches();
  }
  const s = repoState.status ?? {};
  const sig = JSON.stringify([repoState.root, s.headId, s.branch, s.isDetached, refsKey(repoState), view.kind, view.name,
    view.firstParent, view.filter, view.limit]);
  if (!force && sig === signature) return;
  signature = sig;
  const serial = ++loading;
  const query = { kind: view.kind, name: view.name, limit: view.limit, firstParent: view.firstParent, filter: view.filter };
  const answer = await repo('history', { query });
  if (serial !== loading) return;
  if (!answer || !Array.isArray(answer.rows)) {
    signature = '';
    showMessage(answer?.text || 'The history could not be read.');
    return;
  }
  hist = answer;
  build();
}

function showMessage(text) {
  messageBox.textContent = text;
  messageBox.hidden = !text;
}

// ---------- The rows ----------

// The rows from the history: its sections (with an upstream, not while filtering), the commits, "Load older commits".
function build() {
  // Where the focused row was in view, so it stays there when rows come or go above it.
  const offset = list.focus >= 0 ? list.focus * list.rowH - listBox.scrollTop : null;
  const rows = hist.rows.map(row => ({ type: 'commit', row }));
  if (hist.hasMore) rows.push({ type: 'more' });
  const filtering = view.filter.trim().length > 0;
  if (hist.hasUpstream && !filtering) {
    const section = (key, title, buttons, items) => [{ type: 'section', key, title, buttons }, ...(collapsed.has(key) ? [] : items)];
    const caps = repoState?.capabilities ?? {};
    entries = [
      ...section('incoming', `Incoming (${hist.incoming.length})`, caps.localCommits === false ? ['Pull'] : ['Fetch', 'Pull'],
        hist.incoming.map(row => ({ type: 'commit', row }))),
      ...section('local', `Local History (${hist.outgoingCount} Outgoing)`, caps.localCommits === false ? [] : ['Push', 'Sync'], rows),
    ];
  } else entries = rows;

  const graph = filtering ? 0 : Math.min(MaxGraph, Math.max(MinGraph, hist.laneCount * LaneWidth + 12));
  pageBox.style.setProperty('--c-graph', `${graph}px`);
  pageBox.classList.toggle('filtered', filtering);
  showMessage(entries.length ? '' : filtering ? 'No commit matches the filter.' : 'No commits yet.');

  list.count = entries.length;
  // The focused commit kept where it still is; else the one checked out, else the first.
  let at = focusedId ? entries.findIndex(e => e.type === 'commit' && e.row.commit.id === focusedId) : -1;
  const kept = at >= 0;
  if (!kept) at = entries.findIndex(e => e.type === 'commit' && e.row.isHead);
  if (at < 0) at = entries.findIndex(e => e.type === 'commit');
  list.focus = at;
  list.draw();   // the rows' height first, so the place scrolled to can be set
  if (kept && offset !== null) listBox.scrollTop = at * list.rowH - offset;
  else if (at >= 0) list.inView(at);
  list.draw();
  if (!kept && at >= 0) commitFocused(entries[at].row, 'code');
}

function renderEntry(e) {
  if (e.type === 'section') {
    const row = el('div', `section${collapsed.has(e.key) ? '' : ' open'}`);
    row.append(el('span', 'chevron'), el('span', 'title', e.title));
    e.buttons.forEach((b, n) => {
      if (n) row.append(el('span', 'sep', '|'));
      const button = el('button', 'link', b);
      button.dataset.cmd = b;
      row.append(button);
    });
    return row;
  }
  if (e.type === 'more') {
    const row = el('div', 'more');
    row.append(el('span', 'link', 'Load older commits...'));
    return row;
  }
  return renderCommit(e.row);
}

function renderCommit(r) {
  const c = r.commit;
  const row = el('div', 'commit');
  const graph = el('span', 'cell c-graph');
  graph.innerHTML = graphSvg(r);
  const sync = el('span', 'cell c-sync');
  if (r.isOutgoing || r.isIncoming) {
    sync.innerHTML = r.isOutgoing ? '<svg width="10" height="12" viewBox="0 0 10 12"><path d="M5 11V1M1 5l4-4 4 4"/></svg>'
      : '<svg width="10" height="12" viewBox="0 0 10 12"><path d="M5 1v10M1 7l4 4 4-4"/></svg>';
    sync.title = r.isOutgoing ? 'Outgoing: not pushed yet' : 'Incoming: not pulled yet';
  }
  const subject = el('span', 'cell c-subject');
  for (const pill of pills(r)) subject.append(pill);
  subject.append(el('span', 'subject', c.subject));
  subject.title = c.subject;
  const date = Date.parse(c.date);
  row.append(graph, sync, el('span', 'cell c-id', c.shortId), subject, el('span', 'cell c-author', c.author),
    el('span', 'cell c-date', Number.isNaN(date) ? '' : formatDateTime(date, datePattern(paneSettings))));
  return row;
}

// The label pills of a row, the kinds shown only; the branch checked out first, so it stays in view (GitM8 AddLabels).
function pills(r) {
  const out = [];
  if (r.isHead && repoState?.status?.isDetached) out.push(Object.assign(el('span', 'pill head', 'HEAD'), { title: 'HEAD (detached)' }));
  const shown = { branch: view.labels.branch, remoteBranch: view.labels.remote, tag: view.labels.tag };
  const labels = (r.labels ?? []).filter(l => shown[l.kind]).sort((a, b) => b.isCurrent - a.isCurrent);
  for (const l of labels) {
    const kindName = l.kind === 'branch' ? 'Branch' : l.kind === 'remoteBranch' ? 'Remote branch' : 'Tag';
    out.push(Object.assign(el('span', `pill ${l.kind}${l.isCurrent ? ' current' : ''}`, l.name), { title: `${kindName} ${l.name}` }));
  }
  return out;
}

// The graph cell of a row as GitM8's GraphCell draws it: lanes passing straight through, lanes from above into the
// node, lines from the node to its parents' lanes below; the node filled, the one checked out hollow. A row without
// lanes (an incoming commit) gets its node only.
function graphSvg(r) {
  const h = list.rowH, w = MaxGraph, mid = h / 2;
  const g = r.graph ?? { lane: 0, inLanes: [], passLanes: [], outLanes: [] };
  const x = lane => lane * LaneWidth + 8;
  const cls = lane => `l${lane % 7}`;
  let s = '';
  for (const l of g.passLanes) s += `<line class="${cls(l)}" x1="${x(l)}" y1="0" x2="${x(l)}" y2="${h}"/>`;
  for (const l of g.inLanes) s += `<line class="${cls(l)}" x1="${x(l)}" y1="0" x2="${x(g.lane)}" y2="${mid}"/>`;
  for (const l of g.outLanes) s += `<line class="${cls(l)}" x1="${x(g.lane)}" y1="${mid}" x2="${x(l)}" y2="${h}"/>`;
  s += r.isHead ? `<circle class="head ${cls(g.lane)}" cx="${x(g.lane)}" cy="${mid}" r="4.5"/>`
    : `<circle class="${cls(g.lane)}" cx="${x(g.lane)}" cy="${mid}" r="3.5"/>`;
  return `<svg width="${w}" height="${h}">${s}</svg>`;
}

// ---------- Focus ----------

let focusTimer = 0;
function commitFocused(r, how) {
  focusedId = r.commit.id;
  clearTimeout(focusTimer);
  const send = () => focus({ commit: r.commit.id, parents: r.commit.parents });
  // Keys held down: the followers get the commit the keys stop at, not every one on the way.
  if (how === 'key') focusTimer = setTimeout(send, 60);
  else send();
}

const focusedRow = () => entries[list.focus]?.type === 'commit' ? entries[list.focus].row : null;

// ---------- Clicks and keys ----------

function entryClicked(e, ev) {
  if (e.type === 'more') {
    view.limit *= 2;
    load();
    return;
  }
  if (e.type !== 'section') return;
  const cmd = ev.target.closest('button')?.dataset.cmd;
  if (cmd) return sectionCommand(cmd);
  if (!collapsed.delete(e.key)) collapsed.add(e.key);
  build();
}

// A section's button: Fetch, Pull, Push, Sync. For the branch checked out as the ribbon's (the window's progress and
// notice); for another branch shown, Pull and Push for that branch.
function sectionCommand(cmd) {
  const other = hist?.branch && hist.branch !== currentBranch() ? hist.branch : null;
  if (!other || cmd === 'Fetch' || cmd === 'Sync') return toWindow({ kind: 'runAction', name: `remote.${cmd.toLowerCase()}` });
  runCmd(cmd, cmd.toLowerCase(), { branch: other });
}

function listKey(e) {
  if (e.ctrlKey && !e.shiftKey && !e.altKey && e.code === 'KeyC') {
    const r = focusedRow();
    if (r) copy(r.commit.id, 'Commit ID copied.');
    e.preventDefault();
    return true;
  }
  return false;
}

function copy(text, said) {
  copyText(text);
  status(said);
}

// ---------- Commands ----------

const currentBranch = () => repoState?.status?.isDetached ? null : repoState?.status?.branch || null;
const caps = () => repoState?.capabilities ?? {};

// A command of the repository; its notice shown by the window (an error in the warning colour).
async function runCmd(title, cmd, fields = {}) {
  const n = await repo(cmd, fields);
  toWindow({ kind: 'notice', notice: n, title });
  return n;
}

const cherryPick = r => runCmd('Cherry-pick', 'cherryPick', { id: r.commit.id });
const revert = r => runCmd('Revert', 'revert', { id: r.commit.id });
const checkoutDetached = r => runCmd('Checkout', 'checkoutCommit', { id: r.commit.id });

async function reset(r, hard) {
  const target = currentBranch() ?? 'HEAD';
  if (hard) {
    const a = await ask('confirm', { text: `Reset '${target}' to ${r.commit.shortId} and delete your changes?`,
      lines: ['Every change in the working folder and the staging area is lost, and the commits after it leave the branch.'] });
    listBox.focus();
    if (!a.yes) return;
  }
  runCmd('Reset', 'reset', { target: r.commit.id, hard });
}

async function copyMessage(r) {
  const d = await repo('commit', { id: r.commit.id });
  copy(d?.message ?? r.commit.subject, 'Message copied.');
}

async function newBranch(r) {
  const v = await askForm(`New branch at ${r.commit.shortId}`, [
    { name: 'name', label: 'Branch name', type: 'text', required: true },
    { name: 'checkout', label: 'Checkout branch', type: 'check', value: true }]);
  if (!v?.name?.trim()) return;
  runCmd('Create branch', 'createBranch', { name: v.name.trim().replace(/ /g, '-'), startPoint: r.commit.id, checkout: !!v.checkout, track: false });
}

async function newTag(r) {
  const v = await askForm(`New tag at ${r.commit.shortId}`, [
    { name: 'name', label: 'Tag name', type: 'text', required: true },
    { name: 'message', label: 'Message (optional; makes an annotated tag)', type: 'text' }]);
  if (!v?.name?.trim()) return;
  runCmd('Create tag', 'createTag', { name: v.name.trim(), target: r.commit.id, message: v.message?.trim() || null });
}

function resetItems(r) {
  return [{ label: 'Keep changes', run: () => reset(r, false) }, { label: 'Delete changes...', run: () => reset(r, true) }];
}

// GitM8's menu of a commit.
function commitMenu(r, x, y) {
  const c = caps(), items = [
    { label: 'New branch...', run: () => newBranch(r) },
    { label: 'New tag...', run: () => newTag(r) },
    { label: 'Checkout (detached)', run: () => checkoutDetached(r) },
  ];
  const ops = [];
  if (c.cherryPick !== false) ops.push({ label: 'Cherry-pick', run: () => cherryPick(r) }, { label: 'Revert', run: () => revert(r) });
  if (c.reset !== false) ops.push({ label: `Reset '${currentBranch() ?? 'HEAD'}' to here`, items: resetItems(r) });
  if (ops.length) items.push('-', ...ops);
  items.push('-', { label: 'Copy commit ID', key: 'Ctrl+C', run: () => copy(r.commit.id, 'Commit ID copied.') },
    { label: 'Copy message', run: () => copyMessage(r) });
  openMenu(x, y, items);
}

// ---------- A name asked (historyask.html in a modal window of its own) ----------

// The dialog's page talks to this page while it is open (MainForm dialogOpen: opened by a pane's page, its messages
// come here): when it is ready it gets the window's look and what to ask. Its answer: the values, or null.
const asking = new Map();   // its pane id -> what it asks
let asked = 0;
async function askForm(title, fields) {
  const pane = `dialog:history:${++asked}`;
  asking.set(pane, { kind: 'args', title, fields });
  const a = await ask('dialogOpen', { pane, page: 'historyask.html', title, modal: true });
  asking.delete(pane);
  listBox.focus();
  return a.value ?? null;
}
chrome.webview.addEventListener('message', e => {
  const m = e.data;
  if (m?.event !== 'fromPane' || !asking.has(m.pane) || m.msg?.kind !== 'ready') return;
  const root = document.documentElement;
  chrome.webview.postMessage({ op: 'paneSend', pane: m.pane, msg: { kind: 'look', css: root.style.cssText, data: { ...root.dataset } } });
  chrome.webview.postMessage({ op: 'paneSend', pane: m.pane, msg: asking.get(m.pane) });
});

// ---------- The bar ----------

const branchPick = $('hist-branch'), filterBox = $('hist-filter');
const toggles = { firstParent: $('hist-first-parent'), branch: $('hist-label-branch'), remote: $('hist-label-remote'), tag: $('hist-label-tag') };

// The branches, remote branches and tags to choose from; first what is checked out.
function fillBranches() {
  const refs = repoState?.refs ?? [];
  const s = repoState?.status ?? {};
  const head = s.isDetached ? `HEAD (${(s.headId ?? '').slice(0, 8)})` : s.branch || 'HEAD';
  const opt = (value, text) => Object.assign(document.createElement('option'), { value, textContent: text });
  const groups = [['branch', 'Branches'], ['remoteBranch', 'Remote branches'], ['tag', 'Tags']].map(([kind, label]) => {
    const of = refs.filter(r => r.kind === kind);
    if (!of.length) return null;
    const g = Object.assign(document.createElement('optgroup'), { label });
    g.append(...of.map(r => opt(`${kind}:${r.name}`, r.name)));
    return g;
  }).filter(Boolean);
  branchPick.replaceChildren(opt('', `Checked out: ${head}`), ...groups);
  branchPick.value = view.name ? `${view.kind}:${view.name}` : '';
}

branchPick.addEventListener('change', () => {
  const v = branchPick.value, at = v.indexOf(':');
  [view.kind, view.name] = at < 0 ? [null, null] : [v.slice(0, at), v.slice(at + 1)];
  view.limit = FirstLimit;
  load();
});

function drawToggles() {
  toggles.firstParent.classList.toggle('on', view.firstParent);
  toggles.firstParent.hidden = caps().multipleParents === false;
  for (const k of ['branch', 'remote', 'tag']) toggles[k].classList.toggle('on', view.labels[k]);
}

function toggleFirstParent() {
  view.firstParent = !view.firstParent;
  drawToggles();
  load();
}

function toggleLabels(kind) {
  view.labels[kind] = !view.labels[kind];
  drawToggles();
  list.draw();
}

toggles.firstParent.addEventListener('click', toggleFirstParent);
for (const k of ['branch', 'remote', 'tag']) toggles[k].addEventListener('click', () => toggleLabels(k));

let filterTimer = 0;
filterBox.addEventListener('input', () => {
  clearTimeout(filterTimer);
  filterTimer = setTimeout(() => {
    view.filter = filterBox.value.trim();
    load();
  }, 250);
});
filterBox.addEventListener('keydown', e => {
  if (e.key === 'ArrowDown') {
    e.preventDefault();
    listBox.focus();
  } else if (e.key === 'Escape' && filterBox.value) {
    e.preventDefault();
    filterBox.value = '';
    filterBox.dispatchEvent(new Event('input'));
  }
});

// ---------- What the window tells ----------

function repoChanged() {
  fillBranches();
  drawToggles();
  load();
}

// A branch, remote branch or tag to show ({ kind, name }; the Branches pane).
function followed(value) {
  if (!value?.name || !['branch', 'remoteBranch', 'tag'].includes(value.kind)) return;
  if (view.kind === value.kind && view.name === value.name) return;
  view.kind = value.kind;
  view.name = value.name;
  view.limit = FirstLimit;
  fillBranches();
  load();
}

function settingsChanged() { list.draw(); }

// The ribbon's, a key's or F1's History actions (actions.js), on the focused commit.
function actionAsked(id) {
  if (id === 'history.firstParent') return toggleFirstParent();
  const label = /^history\.labels\.(branch|remote|tag)$/.exec(id);
  if (label) return toggleLabels(label[1]);
  const r = focusedRow();
  if (!r) return status('History: no commit is focused.', true);
  switch (id) {
    case 'history.cherryPick': return cherryPick(r);
    case 'history.revert': return revert(r);
    case 'history.newBranch': return newBranch(r);
    case 'history.newTag': return newTag(r);
    case 'history.reset': {
      const at = listBox.querySelector(`.row[data-i="${list.focus}"]`)?.getBoundingClientRect() ?? listBox.getBoundingClientRect();
      return openMenu(at.left + 24, at.bottom, resetItems(r));
    }
  }
}

drawToggles();
load();
