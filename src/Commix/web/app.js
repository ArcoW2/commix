// The page of a Commix window (docs/plans/executed/PLAN-rebuild-foldex-architecture.md 3.2, 3.4; Foldex's app.js, its window
// framework only). It asks the host ({ op, ... }) and is told ({ event, ... }); see MainForm.cs. Every pane is a page of
// its own (a frame here, or a window of its own floating; panechannel.js): this page keeps the layout (panes.js: which
// pane follows which, the branch colours; docks.js: where each is), draws the heads, tabs and splitters, passes what a
// pane focuses to the panes that follow it, gives every pane the repository's state, and runs the ribbon, the keys,
// the actions and F1, the status line, the log and the theme.
'use strict';

const host = window.chrome.webview;
const $ = id => document.getElementById(id);
const PanePage = null;     // this is a window's page (panechannel.js dialogWindow names a pane page's dialogs apart)
let settings = {};
let themes = {};           // every theme, complete (ThemeFile.cs; look.js)
let languages = {};        // extension -> CodeMirror mode (defaults\languages.json), for the panes
let version = '';          // Commix's, for F1 (palette.js)
let repoState = null;      // the repository's state (SessionMessages.State); null: none open in this window

function post(msg) {
  host.postMessage(msg);
}

// A request to the host and its answer (the event answer with the same req).
let hostReq = 0;
const hostAnswers = new Map();
function askHost(msg) {
  return new Promise(done => {
    hostAnswers.set(++hostReq, done);
    post({ ...msg, req: hostReq });
  });
}
// A command of the repository (SessionMessages.HandleAsync): its answer's value.
const repo = (cmd, fields = {}) => askHost({ op: 'repo', cmd, ...fields }).then(a => a.value);

// Light or dark, the theme of that mode and the fonts (look.js).
function applyTheme() {
  applyLook(settings, themes);
  post({ op: 'look', look: hostLook() });   // for Commix's own windows over this one (AskForm, the floating panes)
  sendPaneLooks();   // the panes' pages (panechannel.js)
}

// ---------- The status line ----------

// The log (its pane: LogView): declared here, as status() writes to it from the start.
const log = { entries: [], seen: 0 };
const LogMax = 2000, LogRepeat = 1500;
let logPane = null;

// A message in the status line, and in the log; detail 'verbose' for one the log shows only at the setting logDetail's
// Verbose. `link`: { text, url } after the text, opened in the browser (op openLink).
function status(text, warn = false, detail = 'messages', link = null) {
  if (actionMessage) {   // an action's message replaced: it no longer goes, nor brings back what it covered
    clearTimeout(actionMessage.timer);
    actionMessage = null;
  }
  const el = $('status');
  el.textContent = String(text ?? '').replace(/\s*\n\s*/g, '  ');
  if (link?.url) {
    const a = Object.assign(document.createElement('a'), { textContent: link.text || link.url, title: link.url });
    a.addEventListener('click', () => post({ op: 'openLink', url: link.url }));
    el.append(a);
  }
  el.classList.toggle('warn', warn);
  el.classList.remove('action');
  logStatus(text, warn, detail);
}

// What an action did (Fetch done, ...): lit in the status line, flashing twice as it comes, and gone after the setting
// actionMessageSeconds, the line showing again what it showed before. As LexPen's toast.
let actionMessage = null;
function statusAction(text, link = null) {
  const el = $('status');
  const before = actionMessage?.before ?? { nodes: [...el.childNodes], warn: el.classList.contains('warn') };
  status(text, false, 'messages', link);
  void el.offsetWidth;   // its flash starts again for a message following another
  el.classList.add('action');
  const timer = setTimeout(() => {
    actionMessage = null;
    el.classList.remove('action');
    el.replaceChildren(...before.nodes);
    el.classList.toggle('warn', before.warn);
  }, 1000 * between(Number(settings.actionMessageSeconds), 1, 30, 2));
  actionMessage = { before, timer };
}

// A notice of the steering layer ({ ok, text, linkText, linkUrl }): a failure in the warning colour, a success as an
// action's message (`title` done when it says nothing).
function showNotice(n, title = '') {
  if (!n) return;
  const link = n.linkUrl ? { text: n.linkText, url: n.linkUrl } : null;
  if (!n.ok) return status(n.text || `${title} failed.`, true, 'messages', link);
  statusAction(n.text || `${title} done.`, link);
}

// The progress bar while a command of the repository runs (fetch, pull, push, clone): after a moment, so a quick one
// shows none; its lines (the host's progress) in its tooltip and the log.
const progress = { running: 0, timer: 0 };
function progressStart() {
  if (progress.running++ === 0) progress.timer = setTimeout(() => {
    $('progress').style.left = `${$('status').offsetLeft}px`;
    $('progress').hidden = false;
  }, 400);
}
function progressEnd() {
  if (--progress.running > 0) return;
  progress.running = 0;
  clearTimeout(progress.timer);
  $('progress').hidden = true;
  $('progress').title = 'A command runs';
}

// One command of the repository without input (actions.js repoAction): its notice; Refresh answers with the state,
// taken at once.
async function runRepo(cmd, title, fields = {}) {
  progressStart();
  try {
    const value = await repo(cmd, fields);
    if (value && 'ok' in value && 'text' in value) showNotice(value, title);
    else if (cmd === 'refresh' && value?.root) {
      repoCame(value);
      statusAction('Refreshed.');
    }
    return value;
  } finally {
    progressEnd();
  }
}

// ---------- The log: the status line's messages and the commands run, kept ----------

// Every message of the status line and every command the repository ran (the host's commandLog), oldest first, for as
// long as the window is open. Shown in the Log pane (LogView), docked at the bottom and hidden until the status bar's
// Log button (or the action log.toggle) shows it. A message that follows one that is not a warning within LogRepeat ms
// takes its line, so the log is not flooded. What the Log pane shows of it: the setting logDetail (logShows).
function logStatus(text, warn, detail = 'messages') {
  if (!text) return;
  const last = log.entries.at(-1), now = Date.now();
  if (last?.kind === 'status' && !last.warn && !warn && last.detail === detail && now - last.at < LogRepeat) Object.assign(last, { text, at: now });
  else log.entries.push({ kind: 'status', text, warn, detail, at: now });
  logChanged();
}

function logCommand(line, time) {
  log.entries.push({ kind: 'command', text: line, time, at: Date.now() });
  logChanged();
}

// The setting logDetail, least first: errors and messages always; then the commands run; Verbose also the commands'
// progress and what only says where things are. An unknown value: the commands.
const LogDetails = ['messages', 'commands', 'verbose'];
const entryDetail = e => e.kind === 'command' ? 'commands' : e.warn ? 'messages' : e.detail ?? 'messages';
function logShows(e) {
  const at = LogDetails.indexOf(settings.logDetail);
  return LogDetails.indexOf(entryDetail(e)) <= (at < 0 ? 1 : at);
}

function logChanged() {
  if (log.entries.length > LogMax) {
    const over = log.entries.length - LogMax;
    log.entries.splice(0, over);
    log.seen = Math.max(0, log.seen - over);
  }
  if (logPane) log.seen = log.entries.length;
  drawLogButton();
  logPane?.render();
}

// The log's lines as the Log pane's page draws them.
const logLines = () => log.entries.filter(logShows).map(e => ({ at: e.at, time: e.time, warn: !!e.warn, command: e.kind === 'command', text: e.text }));

// The status bar's Log button: lit while the pane is shown; marked when a warning came the pane has not shown yet.
function drawLogButton() {
  const button = $('log-button');
  button.classList.toggle('on', !!logPane);
  button.classList.toggle('warn', log.entries.slice(log.seen).some(e => e.warn));
}

function toggleLog() {
  if (logPane) return closePane(logPane.id);
  const id = layout.add({ kind: 'log' });
  logPane = placeView(new LogView(id), { area: 'bottom' });
  logChanged();
  drawHeads();
  views.get(activePane)?.body.focus();   // the keyboard stays in the pane that had it
}
$('log-button').addEventListener('mousedown', e => {
  e.preventDefault();
  toggleLog();
});

// ---------- The repository ----------

// The host's word on the repository (the event repo; Refresh's answer): every pane gets it, the ribbon follows (an
// action whose capability is off is hidden, actions.js), and the start view goes or comes.
function repoCame(state) {
  repoState = state ?? null;
  for (const v of views.values()) if (!PaneKinds[v.kind]?.own) v.send({ kind: 'repo', state: repoState });
  drawStart();
  ribbonRefresh();
  rbOverflow();
  if (!repoState?.busy && progress.running === 0) $('progress').hidden = true;
}

// No repository open: the start view in the panes' place (Open, Clone, New, the repositories opened before).
let startShown = false;
async function drawStart() {
  const none = !repoState;
  document.body.classList.toggle('no-repository', none);
  $('start').hidden = !none;
  if (!none || startShown) return void (startShown = none);
  startShown = true;
  const box = Object.assign(document.createElement('div'), { className: 'start-box' });
  const button = (text, run, title = '') => {
    const b = Object.assign(document.createElement('button'), { textContent: text, title });
    b.addEventListener('click', run);
    return b;
  };
  const buttons = Object.assign(document.createElement('div'), { className: 'start-buttons' });
  buttons.append(button('Open...', () => runAction('repo.open'), 'A folder of a repository'),
    button('Clone...', () => runAction('repo.clone'), 'A remote repository copied into a folder'),
    button('New...', () => runAction('repo.new'), 'A new, empty repository in a folder'));
  const recent = Object.assign(document.createElement('div'), { className: 'start-recent' });
  box.append(Object.assign(document.createElement('h1'), { textContent: 'Commix' }),
    Object.assign(document.createElement('p'), { textContent: 'No repository is open in this window.' }), buttons,
    Object.assign(document.createElement('h2'), { textContent: 'Recent' }), recent);
  $('start').replaceChildren(box);
  const list = (await askHost({ op: 'recent' })).list ?? [];
  recent.replaceChildren(...(list.length ? list.map(path => button(path, () => post({ op: 'openRepository', path }), path))
    : [Object.assign(document.createElement('div'), { className: 'start-none', textContent: 'None yet.' })]));
}

// Repository > Recent: the repositories opened before, the newest first.
async function recentMenuItems() {
  const list = (await askHost({ op: 'recent' })).list ?? [];
  return list.length ? list.map(path => ({ label: path, run: () => post({ op: 'openRepository', path }) }))
    : [{ label: 'None yet', enabled: false }];
}

// Repository > Remotes: each remote with its URL to copy and Remove; Add remote...
async function remotesMenuItems() {
  const list = await repo('remotes');
  const remotes = Array.isArray(list) ? list : [];
  return [
    ...remotes.map(r => ({ label: `${r.name}  ${r.url ?? ''}`, items: [
      { label: 'Copy URL', enabled: !!r.url, run: () => { post({ op: 'copyText', text: r.url }); statusAction(`The URL of ${r.name} is copied.`); } },
      { label: 'Remove...', run: async () => {
        if (await askYes(`Remove the remote "${r.name}"?`)) runRepo('removeRemote', 'Remove remote', { name: r.name });
      } } ] })),
    ...(remotes.length ? ['-'] : []),
    { label: 'Add remote...', run: async () => {
      const name = await askText('Name of the new remote', remotes.length ? '' : 'origin');
      if (!name) return;
      const url = await askText(`URL of ${name}`, '', 'https://...');
      if (url) runRepo('addRemote', 'Add remote', { name, url });
    } },
  ];
}

// A menu of an action run from the ribbon (under its button) or a key (at the active pane).
async function openMenuAt(ctx, items) {
  const list = await items;
  const r = (ctx?.el ?? views.get(activePane)?.body ?? $('panes')).getBoundingClientRect();
  openMenu(r.left, ctx?.el ? r.bottom : r.top, list);
}

// Repository > Clone: the URL, the folder it goes in (picked, then the repository's name in it), then the host clones
// and opens it (in this window when it has none).
async function cloneRepository() {
  const url = (await askText('Clone: the URL of the repository', '', 'https://...'))?.trim();
  if (!url) return;
  const picked = (await askHost({ op: 'pickFolder' })).folder;
  if (!picked) return;
  const name = url.replace(/[\\/]+$/, '').split(/[\\/:]/).pop().replace(/\.git$/i, '') || 'repository';
  const folder = (await askText('Clone into the folder', `${picked.replace(/\\$/, '')}\\${name}`))?.trim();
  if (!folder) return;
  status(`Cloning ${url} ...`);
  progressStart();
  try {
    showNotice((await askHost({ op: 'cloneRepository', url, folder })).value, 'Clone');
  } finally {
    progressEnd();
  }
}

// ---------- The panes ----------

const layout = new Layout();
const views = new Map();
let activePane = null;
let previousPane = null;   // the pane active before it: the keyboard goes back there when the active one closes (closePane)

function paneElement(id, kind, title) {
  const el = document.createElement('section');
  el.className = `pane ${kind}`;
  el.dataset.pane = id;
  // A child's own round (the pin) left of the name; at the right only the marks of the branches it feeds.
  el.innerHTML = '<div class="head"><span class="connector" title="Drag onto another pane to follow it"></span>' +
    '<button class="pin" title="Pin: stop following the parent"></button><span class="title"></span>' +
    '<span class="marks"></span></div>' +
    '<div class="body" tabindex="0"><div class="rows"></div></div>';
  el.querySelector('.title').textContent = title;
  el.querySelector('.connector').addEventListener('mousedown', e => { activate(id); dragConnector(id, e); });
  el.querySelector('.pin').addEventListener('click', () => togglePin(id));
  // The head dragged: the pane moves to another dock place (not from the connector, the pin or the branch marks). A
  // press on the head never gives it the keyboard: the pane's contents get it, as a press there does.
  el.querySelector('.head').addEventListener('mousedown', e => {
    if (e.button === 0) {
      e.preventDefault();
      views.get(id)?.body.focus();
    }
    if (!e.target.closest('.connector, .pin, .marks span')) dragToDock(id, e);
  });
  el.querySelector('.head').addEventListener('contextmenu', e => openPaneMenu(id, e));
  el.addEventListener('mousedown', e => { if (e.button < 3) activate(id); }, true);
  el.addEventListener('focusin', () => activate(id));
  return el;
}

// A pane: its head and tab here; its content a page (PaneKinds), in a frame of this pane docked (panechannel.js), or
// in a window of its own floating (PaneForm). What its page gets when it is ready: state() (the look comes with it).
// What it says: receive().
class PageView {
  constructor(id) {
    const kind = layout.pane(id).kind, def = PaneKinds[kind];
    this.id = id;
    this.kind = kind;
    this.pageTitle = def.title;
    this.el = paneElement(id, kind, def.title);
    this.el.classList.add('page');
    this.body = this.el.querySelector('.body');
    this.rows = this.el.querySelector('.rows');
    this.channel = paneChannel({ id, page: def.page, title: def.title, view: () => this.rows, state: () => this.state(),
      receive: m => this.receive(m), menu: () => paneMenu(id) });
    this.channel.frameEl();
    // The keyboard given to the pane goes into its page.
    this.body.addEventListener('focus', () => this.channel.focus());
  }

  // What its page shows: the settings, the repository, what it follows.
  state() {
    const pane = layout.pane(this.id), state = new Map([['settings', settingsForPanes()]]);
    if (PaneKinds[this.kind].own) return state;
    state.set('repo', { kind: 'repo', state: repoState });
    if (pane && 'followed' in pane) state.set('follow', { kind: 'follow', value: pane.followed, from: pane.source });
    return state;
  }

  send(m) { this.channel.send(m); }

  receive(m) {
    switch (m.kind) {
      case 'focus': return paneFocused(this.id, m.value);
      case 'status': return m.warn ? status(m.text, true) : statusAction(m.text);
      case 'notice': return showNotice(m.notice, m.title ?? '');
      case 'title':   // its page names what it shows (a file, a commit): its head, its tab, its window
        this.pageTitle = m.text || PaneKinds[this.kind].title;
        this.el.querySelector('.title').textContent = this.pageTitle;
        this.channel.retitle(this.pageTitle);
        return drawTabs();
      case 'runAction': return runAction(m.name, m.params ?? [], { from: 'page' });
      case 'close': return closePane(this.id);
    }
  }

  render() { }
  tabTitle() { return this.pageTitle; }
  // Floating, its window goes.
  close() { if (this.channel.floating) post({ op: 'paneDock', pane: this.id }); }
}

// The Log pane (its page log.html, logpane.js): a line per entry, its time first.
class LogView extends PageView {
  state() { return new Map([...super.state(), ['entries', { kind: 'entries', entries: logLines() }]]); }
  render() { this.send({ kind: 'entries', entries: logLines() }); }
}

// F1, all actions and keys (its page palette.html, palettepane.js; palette.js openPalette): the rows sent, a row run
// on the active pane. It never becomes the active pane itself (`passive`), so what it runs works on the pane that was.
class PaletteView extends PageView {
  constructor(id) {
    super(id);
    this.passive = true;
  }
  state() { return new Map([...super.state(), ['rows', paletteForPage()]]); }
  render() { this.send(paletteForPage()); }
  receive(m) { return palettePageAsks(this, m); }
}

// Settings and Manage projects (their pages settings.html and projects.html, which were Foldex's host's own windows):
// what the page sends the host and what the host sends it pass through here (hostpane.js; MainForm's paneHost).
// Closing and going back are done here.
class HostPageView extends PageView {
  constructor(id) {
    super(id);
    this.replies = 0;
  }
  receive(m) {
    if (m.kind !== 'host') return super.receive(m);
    const msg = m.msg;
    if (msg.op === 'close') return closePane(this.id);
    if (msg.op === 'back') {   // Manage projects' Esc: the keyboard back in the active pane
      activeView()?.body.focus();
      return this.fromHost({ id: msg.id, result: true });
    }
    if (msg.op === 'askName')   // Manage projects' question (a name, a copy's name): a modal floating window
      return void askText(msg.title, msg.value ?? '', msg.placeholder ?? '').then(name => this.fromHost({ id: msg.id, result: name }));
    post({ op: 'paneHost', pane: this.id, page: this.kind, msg });
  }
  // A message of the host for the page: each answer kept apart while the page is not ready yet, an event by its name.
  fromHost(msg) { this.send({ kind: 'host', key: msg.event ? `host:${msg.event}` : `host:${++this.replies}`, msg }); }
}

// The view of a pane as its kind says; null for a kind Commix does not know (a layout of another version).
function makeView(id) {
  const kind = layout.pane(id)?.kind;
  if (!PaneKinds[kind]) return null;
  return kind === 'log' ? new LogView(id) : kind === 'palette' ? new PaletteView(id)
    : kind === 'settings' || kind === 'projects' ? new HostPageView(id) : new PageView(id);
}

// What every pane's page gets of the settings.
const settingsForPanes = () => ({ kind: 'settings', settings, languages });

const paneOfKind = kind => [...views.values()].find(v => v.kind === kind) ?? null;
const activeView = () => views.get(activePane) ?? null;

// ---------- Following (docs/plans/executed/PLAN-rebuild-foldex-architecture.md 3.4) ----------

// A pane's page focused something (its value is the page's own: a commit, a file): the panes following it in its
// active branch get it. A follower in a tab behind another comes forward when the pane is the active one (a file
// chosen in Changes shows the Diff that follows Changes, not the one that follows Commit files).
function paneFocused(id, value) {
  if (!layout.pane(id)) return;
  let shown = false;
  for (const f of layout.focus(id, value)) {
    views.get(f)?.send({ kind: 'follow', key: 'follow', value, from: id });
    if (id === activePane && docks.find(f) && !docks.visible(f)) {
      docks.show(f);
      shown = true;
    }
  }
  if (shown) {
    renderDock();
    drawHeads();
  }
  tellLayout();
}

// A follower catches up with its parent (attached, unpinned, made): what the parent focuses now.
function followParent(id) {
  const value = layout.catchUp(id);
  if (value !== undefined) views.get(id)?.send({ kind: 'follow', key: 'follow', value, from: layout.pane(id).source });
}

// A pane of a kind shown (View > Panes, an action that needs it): the one there is brought forward; else a new one,
// following the pane of a kind it follows (the active one when it is such a pane), in that pane's branch, beside it;
// a root as a tab beside History; a kind that floats (Merge) in a window of its own.
function openPaneKind(kind, focus = true) {
  const open = paneOfKind(kind);
  if (open) {
    if (open.channel.floating) open.channel.float();
    else if (focus) showPane(open.id);
    else if (!docks.visible(open.id)) { docks.show(open.id); renderDock(); }
    return open;
  }
  const def = PaneKinds[kind];
  const follows = def.follows ?? [];
  const parent = follows.includes(activeView()?.kind) ? activeView() : follows.map(paneOfKind).find(v => v) ?? null;
  const colour = parent && layout.followers(parent.id).length ? layout.keyOf(parent.id) : null;
  const id = layout.add({ kind, source: parent?.id ?? null, colour });
  const view = makeView(id);
  if (def.floating) {
    views.set(id, view);
    layout.pane(id).floating = { place: parent ? { pane: parent.id, side: 'right' } : { area: 'right' }, bounds: null };
    view.channel.float(null, FirstSizes[kind] ?? [760, 560]);
  } else {
    const besides = paneOfKind('history');
    placeView(view, parent ? { pane: parent.id, side: 'right' } : besides && docks.find(besides.id) ? { pane: besides.id, side: 'tab' } : { area: 'center' });
    if (focus) showPane(id);
  }
  followParent(id);
  drawHeads();
  tellLayout();
  return view;
}

// What a pane does (actions.js paneActionOf): to the pane of that kind (the active one when it is one), opened or
// brought forward first; its page gets it once it is ready.
let paneActions = 0;
function paneAction(kind, id) {
  const view = activeView()?.kind === kind ? activeView() : openPaneKind(kind, false);
  view.send({ kind: 'action', key: `action:${++paneActions}`, id });
}

// ---------- Drawing the panes ----------

// A pane activated: the panes above it serve its branch.
function activate(id) {
  if (!docks.visible(id) && docks.find(id)) {   // a pane in a tab not shown: its tab comes forward
    docks.show(id);
    renderDock();
  }
  if (activePane === id || views.get(id)?.passive) return;   // F1: what it runs works on the pane that was active
  if (!layout.pane(id)) return;
  if (activePane !== null) previousPane = activePane;
  activePane = id;
  queueMicrotask(ribbonRefresh);
  layout.activate(id);
  for (const v of views.values()) v.el.classList.toggle('active', v.id === id);
  drawHeads();   // and the tabs (drawTabs): the active pane's tab is the bright one
}

// Each head in the colour of the path it serves (Layout.pathColour); a parent has a mark per branch it feeds, in the
// order the branches were made (the first rightmost, app.css), so a mark keeps its place; the active one full and
// larger. A click switches to one.
function drawHeads() {
  tellLayout();
  // The panes of the active pane's branch (its parents and the children down that branch), for their background.
  const branch = activePane !== null && layout.pane(activePane) ? branchChain(activePane).chain : [];
  for (const v of views.values()) drawHead(v, branch);
  drawTabs();
}

function drawHead(v, branch) {
  const pane = layout.pane(v.id);
  if (!pane) return;
  v.el.classList.toggle('in-branch', v.id !== activePane && branch.includes(v.id));
  const key = layout.pathColour(v.id);
  v.el.style.setProperty('--branch', key !== null ? `var(--branch-${key})` : '');
  // Its pane theme inside it (Foldex's plan 13 3.4): the page's own variables, so every rule in the pane follows.
  for (const name of ['bg', 'bg-side', 'select', 'hover', 'accent', 'text', 'text-selected', 'text-focused', 'text-hover'])
    v.el.style.setProperty(name === 'text' ? '--branch-text' : `--${name}`, key !== null ? `var(--branch-${key}-${name})` : '');
  v.el.classList.toggle('child', pane.source !== null);
  v.el.classList.toggle('pinned', !!pane.pinned);
  v.el.querySelector('.pin').title = pane.pinned ? 'Pinned: click to follow the parent again' : 'Pin: stop following the parent';
  const marks = v.el.querySelector('.marks');
  const colours = [...new Set(layout.followers(v.id).map(f => f.colour))];
  marks.replaceChildren(...colours.map(c => {
    const dot = document.createElement('span');
    dot.style.background = `var(--branch-${c})`;
    dot.classList.toggle('on', c === layout.keyOf(v.id));
    dot.title = c === layout.keyOf(v.id) ? `Branch ${c + 1}: shown now` : `Switch to branch ${c + 1}`;
    dot.addEventListener('mousedown', e => {
      e.stopPropagation();
      activate(layout.followers(v.id, c)[0].id);
    });
    return dot;
  }));
}

// ---------- Panes there is one of (Foldex's plan 14 3.7): F1, Settings, Manage projects ----------

// Opened again it comes forward; opened after it was closed, where it was last (docked at its place, or floating where
// its window was, kept with the window's layout); the first time floating beside the window.
const OnePanes = new Set(['palette', 'settings', 'projects']);
// The first size of a floating one, when the default (narrow, beside the window) is too small for it: CSS px.
const FirstSizes = { settings: [760, 620], projects: [900, 600], merge: [1000, 680] };
const paneHomes = {};   // kind -> where it was when last closed: { floating, place, bounds }
function openOnePane(kind) {
  const open = paneOfKind(kind);
  if (open) return open.channel.floating ? open.channel.float() : showPane(open.id);
  const id = layout.add({ kind });
  const view = makeView(id);
  views.set(id, view);
  const home = paneHomes[kind] ?? { floating: true, place: { area: 'right' } };
  if (home.floating) {
    layout.pane(id).floating = { place: home.place ?? { area: 'right' }, bounds: home.bounds ?? null };
    view.channel.float(home.bounds ?? null, FirstSizes[kind]);
    drawHeads();
    tellLayout();
  } else {
    placeView(view, home.place?.pane != null && docks.find(home.place.pane) ? home.place : { area: home.place?.area ?? 'right' });
    showPane(id);
  }
}

// Such a pane closed: where it was, for when it opens again.
function onePaneClosed(id) {
  const pane = layout.pane(id);
  paneHomes[pane.kind] = pane.floating ? { floating: true, place: pane.floating.place, bounds: pane.floating.bounds }
    : { floating: false, place: docks.placeOf(id) ?? { area: 'right' }, bounds: pane.floatBounds ?? null };
}

// ---------- Floating and docking back (Foldex's plan 14 3.1) ----------

// A pane into a window of its own: where it is docked kept, its place there given up; its window where it was last.
// `at`: where its window goes (its top left, screen px: dragged out of the window), at the size it had floating.
function floatPane(id, at = null) {
  const view = views.get(id), pane = layout.pane(id);
  if (!view || view.channel.floating) return view?.channel.float();
  let bounds = pane.floating?.bounds ?? pane.floatBounds ?? null;
  if (at) bounds = [at.x, at.y, bounds?.[2] ?? Math.round(400 * devicePixelRatio), bounds?.[3] ?? Math.round(500 * devicePixelRatio)];
  pane.floating = { place: docks.placeOf(id) ?? { area: 'bottom' }, bounds };
  docks.remove(id);
  view.el.remove();
  renderDock();
  view.channel.float(pane.floating.bounds);
  drawHeads();
  tellLayout();
}

// Back where it was docked (its menu's Dock, dragged onto this window): in its frame again, as it was.
function dockPane(id) {
  const view = views.get(id), pane = layout.pane(id);
  if (!view?.channel?.floating) return;
  const place = pane.floating?.place ?? { area: 'bottom' };
  pane.floatBounds = pane.floating?.bounds ?? null;   // where its window was, for when it floats again
  delete pane.floating;
  placeView(view, place.pane != null && docks.find(place.pane) ? place : { area: place.area ?? 'bottom' });
  view.channel.docked();
  drawHeads();
  tellLayout();
}

// A floating pane's window dragged by its title bar (PaneForm: paneDragMove, paneDragEnd), the mouse at (m.x, m.y) of
// this page: the place under it lit (dockPlaceAt, the block of a head's drag); let go on one, the pane docks there.
let floatMark = null;
function floatDrag(m, end) {
  const view = views.get(m.pane);
  setInert(false);   // the dragged window has the focus: this page answers the mouse again, so its places are found
  // Shift held: no place to dock, so the window can be moved over this one and stay floating.
  const at = view?.channel?.floating && !m.shift ? dockPlaceAt(m.pane, m.x, m.y) : null;
  if (end) setInert(!document.hasFocus() && activation.away);
  if (!end && at) {
    if (!floatMark) {
      floatMark = Object.assign(document.createElement('div'), { className: 'dock-mark' });
      document.body.append(floatMark);
      document.body.classList.add('docking');
    }
    showLanding(floatMark, at, m.pane);   // the block, or a gap between two tabs
    return;
  }
  floatMark?.remove();
  floatMark = null;
  showLanding(null, null, m.pane);
  document.body.classList.remove('docking');
  if (!end || !at) return;
  layout.pane(m.pane).floating.place = at.place;
  dockPane(m.pane);
  showPane(m.pane);
}

// ---------- Docking (Foldex's plan 12 3.1): the areas, groups as tabs, splits; docks.js decides, this draws ----------

const docks = new Docks();

// A view docked at `place` (docks.js add) and drawn.
function placeView(view, place) {
  views.set(view.id, view);
  docks.add(view.id, place);
  renderDock();
  return view;
}

// The window's panes drawn from the dock model: top, then left | center | right, then bottom; each area its node: a
// group (its tabs when more than one, the shown pane) or a split (its nodes with splitters between). The panes' own
// elements are moved, not made again. A pane's element never leaves the page while it moves (parked in a holder, then
// moved into its place with moveBefore): its frame would load its page again when taken out.
function renderDock() {
  tellLayout();
  const root = $('panes');
  const hold = $('pane-hold') ?? document.body.appendChild(Object.assign(document.createElement('div'), { id: 'pane-hold', hidden: true }));
  const move = (el, parent, before = null) => el.isConnected && parent.isConnected && parent.moveBefore ? parent.moveBefore(el, before) : parent.insertBefore(el, before);
  for (const v of views.values()) if (v.el.isConnected && v.el.parentElement !== hold) move(v.el, hold);
  const middle = document.createElement('div');
  middle.className = 'dock-middle';
  const area = name => {
    const node = docks.areas[name];
    if (!node) return null;
    const el = document.createElement('div');
    el.className = `dock-area dock-${name}`;
    if (name === 'left' || name === 'right') el.style.width = `${docks.sizes[name]}px`;
    if (name === 'top' || name === 'bottom') el.style.height = `${docks.sizes[name]}px`;
    el.append(drawNode(node));
    return el;
  };
  const [top, left, center, right, bottom] = ['top', 'left', 'center', 'right', 'bottom'].map(area);
  // Nothing in the center: a side area takes the room instead, the right one, else the left, else the bottom, else the
  // top (its own size is kept for when the center has a pane again). No pane at all: the empty center.
  const fill = el => { el.style.width = el.style.height = ''; el.classList.add('dock-fill'); return el; };
  if (center) {
    middle.append(...[left, left && areaSplitter('left'), center, right && areaSplitter('right'), right].filter(x => x));
    root.replaceChildren(...[top, top && areaSplitter('top'), middle, bottom && areaSplitter('bottom'), bottom].filter(x => x));
  } else if (left || right) {
    middle.append(...(right ? [left, left && areaSplitter('left'), fill(right)] : [fill(left)]).filter(x => x));
    root.replaceChildren(...[top, top && areaSplitter('top'), middle, bottom && areaSplitter('bottom'), bottom].filter(x => x));
  } else if (top || bottom) {
    root.replaceChildren(...(bottom ? [top, top && areaSplitter('top'), fill(bottom)] : [fill(top)]).filter(x => x));
  } else {
    middle.append(Object.assign(document.createElement('div'), { className: 'dock-area dock-center dock-empty' }));
    root.replaceChildren(middle);
  }
  // Each pane from the holder into its place (drawNode left a mark there).
  for (const mark of root.querySelectorAll('[data-pane-place]')) {
    const view = views.get(mark.dataset.panePlace);
    if (view) move(view.el, mark.parentElement, mark);
    mark.remove();
  }
  for (const v of views.values()) v.el.hidden = !docks.visible(v.id);
  drawTabs();
}

function drawNode(node) {
  if (node.type === 'group') {
    const el = document.createElement('div');
    el.className = 'dock-group';
    if (node.panes.length > 1) {
      const tabs = document.createElement('div');
      tabs.className = 'dock-tabs';
      tabs.dataset.group = node.panes.join(' ');
      el.append(tabs);
    }
    // A mark where each pane goes: renderDock moves it there once the new dock is in the page.
    for (const id of node.panes) {
      if (!views.get(id)) continue;
      const mark = Object.assign(document.createElement('i'), { hidden: true });
      mark.dataset.panePlace = id;
      el.append(mark);
    }
    return el;
  }
  const el = document.createElement('div');
  el.className = `dock-split dock-${node.dir}`;
  node.children.forEach((child, k) => {
    if (k > 0) el.append(splitSplitter(node, k));
    const cell = document.createElement('div');
    cell.className = 'dock-cell';
    cell.style.flexGrow = node.shares[k] ?? 1;
    cell.append(drawNode(child));
    el.append(cell);
  });
  return el;
}

// The tabs of each group: the pane's title, in its branch colour; a click shows that pane and makes it active (the
// parent then serves that tab's branch, Foldex's plan 03 3.1).
function drawTabs() {
  for (const strip of document.querySelectorAll('.dock-tabs')) {
    const shown = docks.find(strip.dataset.group.split(' ')[0])?.group.shown;
    const ids = strip.dataset.group.split(' ').filter(id => views.get(id));
    strip.replaceChildren(...ids.map(id => {
      const tab = document.createElement('button');
      tab.className = 'dock-tab' + (id === shown ? ' on' : '') + (id === activePane ? ' active' : '');
      tab.textContent = views.get(id).tabTitle();
      tab.dataset.pane = id;   // dockPlaceAt: the tabs between which a dragged pane lands
      const key = layout.pathColour(id);
      tab.style.setProperty('--branch', key !== null ? `var(--branch-${key})` : '');
      tab.style.setProperty('--branch-text', key !== null ? `var(--branch-${key}-text)` : '');
      tab.addEventListener('mousedown', e => {
        if (e.button !== 0) return;
        e.preventDefault();
        showPane(id);
        dragToDock(id, e);
      });
      tab.addEventListener('contextmenu', e => openPaneMenu(id, e));
      return tab;
    }));
  }
  if (landing) placeGap(landing.at, landing.id);   // drawn again during a drag (its pane shown): its gap back
}

// Where a pane dragged to (x, y) of the page would land (Foldex's plan 12 3.1): near an edge of the window, that side's
// area; over a group, its outer quarter at a side beside it there, its middle a tab in it; over an empty center, the
// center. Its place and the block that shows it, or null. A floating pane's window dragged over the window too. Over a
// group's tabs (below the top quarter of their strip): between the two tabs nearest; `tabs` then says where.
function dockPlaceAt(id, x, y) {
  const panes = $('panes').getBoundingClientRect();
  const edge = 28;
  if (x < panes.left || x > panes.right || y < panes.top || y > panes.bottom) return null;
  const strip = document.elementFromPoint(x, y)?.closest('.dock-tabs');
  const sr = strip?.getBoundingClientRect();
  if (strip && y >= sr.top + sr.height / 4) {
    const others = strip.dataset.group.split(' ').filter(p => p !== id && views.get(p));
    const tabs = [...strip.querySelectorAll('.dock-tab')].filter(t => t.dataset.pane !== id);
    const at = tabs.filter(t => { const r = t.getBoundingClientRect(); return r.left + r.width / 2 < x; }).length;
    if (others.length) return { place: { pane: others[0], side: 'tab', at }, tabs: { strip, at } };
  }
  if (x - panes.left < edge) return { place: { area: 'left' }, rect: [panes.left, panes.top, 120, panes.height] };
  if (panes.right - x < edge) return { place: { area: 'right' }, rect: [panes.right - 120, panes.top, 120, panes.height] };
  if (y - panes.top < edge) return { place: { area: 'top' }, rect: [panes.left, panes.top, panes.width, 100] };
  if (panes.bottom - y < edge) return { place: { area: 'bottom' }, rect: [panes.left, panes.bottom - 100, panes.width, 100] };
  const el = document.elementFromPoint(x, y);
  if (el?.closest('.dock-empty')) {
    const r = el.closest('.dock-empty').getBoundingClientRect();
    return { place: { area: 'center' }, rect: [r.left, r.top, r.width, r.height] };
  }
  const groupEl = el?.closest('.dock-group');
  const target = groupEl && [...groupEl.querySelectorAll(':scope > .pane')].map(p => p.dataset.pane).find(p => views.get(p));
  if (!target) return null;
  const own = docks.find(id)?.group;
  if (own && own.panes.includes(target) && own.panes.length === 1) return null;   // onto itself, alone: nothing to do
  const r = groupEl.getBoundingClientRect();
  const fx = (x - r.left) / r.width, fy = (y - r.top) / r.height;
  const shown = docks.find(target).group.shown ?? target;
  // The nearest edge wins; its outer quarter only.
  const near = [['left', fx], ['right', 1 - fx], ['top', fy], ['bottom', 1 - fy]].sort((a, b) => a[1] - b[1])[0];
  const rects = {
    left: [r.left, r.top, r.width / 2, r.height], right: [r.left + r.width / 2, r.top, r.width / 2, r.height],
    top: [r.left, r.top, r.width, r.height / 2], bottom: [r.left, r.top + r.height / 2, r.width, r.height / 2],
  };
  if (near[1] < 0.25) return { place: { pane: shown, side: near[0] }, rect: rects[near[0]] };
  if (own?.panes.includes(target)) return null;   // a tab into its own group: it is there already
  return { place: { pane: shown, side: 'tab' }, rect: [r.left, r.top, r.width, r.height] };
}

// Where a dragged pane would land (dockPlaceAt's `at`; null: nowhere), shown: the block `mark` over the place; between
// two tabs, a gap opened there instead, as wide as the pane's tab, and its own tab out of its strip meanwhile. `mark`
// null: the drag is over, every gap closed.
let landing = null;   // the drag's landing while one is on: { at, id } (drawTabs puts its gap back)
function showLanding(mark, at, id) {
  if (mark) {
    mark.hidden = !at || !!at.tabs;
    if (at && !at.tabs) Object.assign(mark.style, { left: `${at.rect[0]}px`, top: `${at.rect[1]}px`, width: `${at.rect[2]}px`, height: `${at.rect[3]}px` });
  }
  landing = mark ? { at, id } : null;
  placeGap(at, id);
}

function placeGap(at, id) {
  const tab = document.querySelector(`.dock-tab[data-pane="${id}"]`);
  const width = tab && !tab.classList.contains('moving') ? tab.getBoundingClientRect().width : null;
  for (const t of document.querySelectorAll('.dock-tab.moving')) t.classList.remove('moving');
  let gap = document.querySelector('.dock-tab-gap');
  if (!at?.tabs) return void gap?.remove();
  if (tab?.parentElement === at.tabs.strip) tab.classList.add('moving');
  if (!gap) {
    gap = Object.assign(document.createElement('span'), { className: 'dock-tab-gap', textContent: views.get(id)?.tabTitle() ?? '' });
    if (width) gap.style.width = `${width}px`;
  }
  const rest = [...at.tabs.strip.querySelectorAll('.dock-tab')].filter(t => t !== tab);
  const before = rest[at.tabs.at] ?? null;
  if (gap.parentElement !== at.tabs.strip || gap.nextElementSibling !== before) at.tabs.strip.insertBefore(gap, before);
}

// Moving a pane by dragging its head or its tab (Foldex's plan 12 3.1), to a place of dockPlaceAt. A block shows where
// it lands. It starts once the mouse has moved a few pixels, so a click stays a click. Let go outside the window: it
// floats there.
function dragToDock(id, e) {
  if (e.button !== 0) return;
  const x0 = e.clientX, y0 = e.clientY;
  let mark = null, place = null;
  document.body.classList.add('pane-press');   // from the press on, the frames leave the mouse to this page (app.css)
  const move = m => {
    if (!mark) {
      if (Math.hypot(m.clientX - x0, m.clientY - y0) < 10) return;   // a press that moves a little is no drag
      mark = document.createElement('div');
      mark.className = 'dock-mark';
      document.body.append(mark);
      document.body.classList.add('docking');
    }
    const at = m.shiftKey ? null : dockPlaceAt(id, m.clientX, m.clientY);   // Shift held: nowhere to dock (only out, floating)
    place = at?.place ?? null;
    showLanding(mark, at, id);
  };
  const up = m => {
    removeEventListener('mousemove', move);
    removeEventListener('mouseup', up);
    document.body.classList.remove('pane-press');
    if (!mark) return;
    mark.remove();
    showLanding(null, null, id);
    document.body.classList.remove('docking');
    const outside = m.clientX < 0 || m.clientY < 0 || m.clientX >= innerWidth || m.clientY >= innerHeight;
    if (outside) return floatPane(id, { x: Math.round(m.screenX * devicePixelRatio) - 40, y: Math.round(m.screenY * devicePixelRatio) - 12 });
    if (!place || m.shiftKey) return;
    docks.add(id, place);
    renderDock();
    showPane(id);
  };
  addEventListener('mousemove', move);
  addEventListener('mouseup', up);
}

// The pane head's menu (Foldex's plan 12 3.2), on a right-click on a head or a tab; floating, its page asks for it.
function paneMenu(id) {
  const pane = layout.pane(id);
  if (!pane) return [];
  const child = pane.source !== null;
  const title = p => views.get(p)?.tabTitle() ?? p;
  const colourOf = p => {
    const k = layout.pane(p).source === null ? layout.keyOf(p) : layout.pane(p).colour;
    return k !== '' && k !== null ? `var(--branch-${k})` : 'var(--branch-0)';
  };
  // The panes it can follow: not itself, not one below it (a cycle), not one of the window's own, not its parent now.
  const below = p => { for (let q = p; q != null; q = layout.pane(q)?.source) if (q === id) return true; return false; };
  const parents = [...views.keys()].filter(p => !below(p) && !PaneKinds[layout.pane(p).kind]?.own && p !== pane.source);
  const free = Branches.filter(b => !layout.followers(pane.source ?? '').some(f => f.colour === b && f.id !== id));
  const own = !!PaneKinds[pane.kind]?.own;
  return [
    { label: 'Branch', enabled: !own, items: [
      { label: 'Detach from parent', enabled: child, run: () => detachPane(id) },
      { label: 'Attach to', enabled: parents.length > 0, items: parents.map(p => ({ label: title(p), swatch: colourOf(p), run: () => attachPane(id, p) })) },
      { label: 'Branch colour', enabled: child, items: Branches.map(b => ({
        label: `Branch ${b + 1}${free.includes(b) ? '' : ' (with a sibling)'}`, swatch: `var(--branch-${b})`, checked: pane.colour === b,
        run: () => setBranchColour(id, b) })) } ] },
    { label: 'Pin', enabled: child, checked: !!pane.pinned, run: () => togglePin(id) },
    '-',
    pane.floating ? { label: 'Dock', run: () => dockPane(id) } : { label: 'Float', run: () => floatPane(id) },
    { label: 'Close pane', run: () => closePaneTree(id) },
  ];
}

function openPaneMenu(id, e) {
  e.preventDefault();
  activate(id);
  openMenu(e.clientX, e.clientY, paneMenu(id));
}

// A pane brought on screen (its tab shown), made active and given the keyboard.
function showPane(id) {
  if (docks.find(id) && !docks.visible(id)) {
    docks.show(id);
    renderDock();
  }
  activate(id);
  views.get(id)?.body.focus();
}

// A splitter's drag: the mouse followed until it is let go, over the panes too: their frames answer no mouse
// meanwhile (app.css body.splitting).
function splitterDrag(move) {
  document.body.classList.add('splitting');
  const up = () => {
    document.body.classList.remove('splitting');
    removeEventListener('mousemove', move);
    removeEventListener('mouseup', up);
    tellLayout();
  };
  addEventListener('mousemove', move);
  addEventListener('mouseup', up);
}

// The splitter of a side area: dragging it sets the area's size.
function areaSplitter(side) {
  const bar = document.createElement('div');
  bar.className = `splitter ${side === 'left' || side === 'right' ? 'splitter-col' : 'splitter-row'}`;
  bar.addEventListener('mousedown', e => {
    e.preventDefault();
    const across = side === 'left' || side === 'right';
    const start = across ? e.clientX : e.clientY, size = docks.sizes[side];
    const sign = side === 'left' || side === 'top' ? 1 : -1;
    const el = document.querySelector(`.dock-${side}`);
    const move = m => {
      docks.sizes[side] = Math.max(80, size + sign * ((across ? m.clientX : m.clientY) - start));
      el.style[across ? 'width' : 'height'] = `${docks.sizes[side]}px`;
    };
    splitterDrag(move);
  });
  return bar;
}

// The splitter between two nodes of a split: dragging it moves share from one to the other.
function splitSplitter(split, k) {
  const bar = document.createElement('div');
  bar.className = `splitter ${split.dir === 'row' ? 'splitter-col' : 'splitter-row'}`;
  bar.addEventListener('mousedown', e => {
    e.preventDefault();
    const row = split.dir === 'row';
    const before = bar.previousElementSibling, after = bar.nextElementSibling;
    const a = before.getBoundingClientRect(), b = after.getBoundingClientRect();
    const total = row ? a.width + b.width : a.height + b.height;
    const shares = split.shares[k - 1] + split.shares[k];
    const start = row ? e.clientX : e.clientY, first = row ? a.width : a.height;
    const move = m => {
      const size = Math.min(total - 60, Math.max(60, first + (row ? m.clientX : m.clientY) - start));
      split.shares[k - 1] = shares * size / total;
      split.shares[k] = shares - split.shares[k - 1];
      before.style.flexGrow = split.shares[k - 1];
      after.style.flexGrow = split.shares[k];
    };
    splitterDrag(move);
  });
  return bar;
}

// Closes a pane: its children get its parent.
function closePane(id) {
  const view = views.get(id);
  if (!view) return;
  if (view === logPane) {
    logPane = null;
    queueMicrotask(drawLogButton);
  }
  if (OnePanes.has(layout.pane(id)?.kind)) onePaneClosed(id);   // where it was, for when it opens again
  view.close();
  paneChannels.delete(id);
  view.el.remove();
  views.delete(id);
  layout.remove(id);
  docks.remove(id);
  renderDock();
  // The keyboard stays in the active pane when another one closed; the active one closed: back to the pane active
  // before it; else the first.
  const kept = activePane !== id && views.has(activePane) ? activePane
    : previousPane !== id && views.has(previousPane) ? previousPane : null;
  activePane = null;
  const next = kept ?? docks.panes().find(p => docks.visible(p) && views.get(p));
  if (next) {
    activate(next);
    views.get(next).body.focus();
  }
  drawHeads();
  ribbonRefresh();
}

// Close pane (the action, the pane menu): the pane and every pane below it, the lowest first.
function closePaneTree(id) {
  for (const p of layout.subtree(id).reverse()) closePane(p);
  tellLayout();
}

// ---------- The layout kept (Foldex's plan 12 3.4): told to the host, the window's session in its project ----------

let layoutTimer = 0;
// With each pane's name as its head and tab show it (tabTitle), for the Projects menu (ProjectStore.PaneTree).
const windowLayout = () => JSON.parse(JSON.stringify({ panes: layout.toJSON(), docks: docks.toJSON(), active: activePane,
  homes: paneHomes, ribbon: rbWin, names: Object.fromEntries([...views].map(([id, v]) => [id, v.tabTitle()])) }));
function tellLayout() {
  clearTimeout(layoutTimer);
  layoutTimer = setTimeout(() => post({ op: 'layout', layout: windowLayout() }), 800);
}
// The window closing (MainForm OnFormClosing): the layout as it is now, at once; the window closes when it has it.
function flushLayout() {
  clearTimeout(layoutTimer);
  post({ op: 'layout', layout: windowLayout(), flushed: true });
}

// View > Save layout as default (Foldex's plan 15 3.6): this window's panes and docks become defaultLayout in your
// settings.json, the layout a new project starts with; what the panes followed is left out.
function saveLayoutAsDefault() {
  const kept = windowLayout();
  for (const p of kept.panes.panes) {
    delete p.focus;
    delete p.followed;
  }
  setSetting('defaultLayout', kept);
  statusAction('The layout of this window is now the default for new projects (Reset layout puts a window back on it).');
}

function start(saved) {
  if (saved?.panes && restoreLayout(saved)) return;
  shippedLayout();
}

// The layout Commix ships (docs/plans/executed/PLAN-rebuild-foldex-architecture.md 3.4, GitM8's window): History in the center,
// under it Commit, Commit files and Diff side by side, Commit and Commit files following History in one branch and
// Diff following Commit files; at the left Changes, with Branches and Stashes as tabs under it; a second Diff following
// Changes as a tab behind the first, which comes forward when a file is chosen in Changes. The Log is hidden (its
// button in the status line).
function shippedLayout() {
  const add = (kind, place, source = null, colour = null) => {
    const id = layout.add({ kind, source, colour });
    placeView(makeView(id), place);
    return id;
  };
  const history = add('history', { area: 'center' });
  const commit = add('commit', { pane: history, side: 'bottom' }, history);
  const files = add('files', { pane: commit, side: 'right' }, history, layout.pane(commit).colour);
  const diff = add('diff', { pane: files, side: 'right' }, files);
  const changes = add('changes', { area: 'left' });
  add('diff', { pane: diff, side: 'tab' }, changes);
  const branches = add('branches', { pane: changes, side: 'bottom' });
  add('stashes', { pane: branches, side: 'tab' });
  docks.show(branches);
  docks.show(diff);
  docks.sizes.left = 340;
  const center = docks.areas.center;
  if (center?.type === 'split') center.shares = [3, 2];
  renderDock();
  activate(history);
  drawHeads();
  views.get(history).body.focus();
}

// The panes, their connections and the docks, as they were: a view per pane, a floating one in its window again.
// False (nothing made) when the saved layout has no pane the docks place.
function restoreLayout(saved) {
  try {
    const panes = Layout.fromJSON(saved.panes);
    const placed = Docks.fromJSON(saved.docks);
    for (const [id, p] of [...panes.panes]) if (!PaneKinds[p.kind]) {   // a kind of another version
      panes.remove(id);
      placed.remove(id);
    }
    const floats = [...panes.panes.values()].filter(p => p.floating).map(p => p.id);
    if (!placed.panes().some(id => panes.pane(id)) && !floats.length) return false;
    Object.assign(layout, { panes: panes.panes, root: panes.root, next: panes.next });
    for (const kind of Object.keys(paneHomes)) delete paneHomes[kind];
    Object.assign(paneHomes, saved.homes ?? {});
    rbWindow(saved.ribbon);   // its tab, height and only when wanted (Foldex's plan 19 3.2)
    Object.assign(docks, { areas: placed.areas, sizes: placed.sizes });
    for (const id of docks.panes()) if (!layout.pane(id)) docks.remove(id);
    for (const id of [...layout.panes.keys()]) if (!docks.find(id) && !layout.pane(id).floating) layout.remove(id);
    for (const id of [...docks.panes(), ...[...layout.panes.keys()].filter(p => layout.pane(p).floating)]) {
      if (views.has(id)) continue;
      const view = makeView(id);
      views.set(id, view);
      if (layout.pane(id).floating) view.channel.float(layout.pane(id).floating.bounds);
      if (view instanceof LogView) logPane = view;
    }
    renderDock();
    const active = views.has(saved.active) && !views.get(saved.active).passive ? saved.active : docks.panes()[0];
    if (active) activate(active);
    drawHeads();
    drawLogButton();
    views.get(active)?.body.focus();
    return true;
  } catch (e) {
    status(`The saved layout could not be used: ${e.message}`, true);
    for (const v of views.values()) { v.close(); v.el.remove(); paneChannels.delete(v.id); }
    views.clear();
    Object.assign(layout, new Layout());
    Object.assign(docks, new Docks());
    logPane = null;
    return false;
  }
}

// ---------- The click that brings the window back (setting ignoreActivationClick; as LexPen) ----------

// It only brings the window to the front. While Commix is not in front, the press that brings it back goes no further:
// its press, release and click are stopped before anything sees them (on the window, in the capture phase; in a pane's
// page pane.js does the same, told by tellPagesAway). A double click to bring the window back: every press, release,
// click and dblclick until Windows' double-click time has passed after the last of them is stopped as well. Back by
// the keys (Alt+Tab) is no click. Whether Commix is in front is the host's word (MainForm WM_ACTIVATE: the event
// windowActive; at the start hello's inFront), not this page's focus.
const activation = { away: false, clickBack: 0, eaten: 0, until: 0, double: 500 };
// The keyboard into the window's page with nothing in it focused (the start): to the active pane.
addEventListener('focus', () => {
  if (!document.activeElement || document.activeElement === document.body) views.get(activePane)?.body.focus();
});
addEventListener('keydown', () => { activation.away = false; activation.until = 0; }, true);
const activationEating = () => performance.now() < activation.until;
// Not in front, with the setting: the page answers no mouse at all, not even hovering (app.css body[data-inert]).
const setInert = on => document.body.toggleAttribute('data-inert', on && settings.ignoreActivationClick !== false);
addEventListener('dragenter', () => setInert(false), true);

function windowActiveCame(m) {
  const now = performance.now();
  if (m.active) {
    activation.away = false;
    activation.clickBack = m.click && !m.own && now - activation.eaten > 1000 ? now : 0;
    setInert(false);
    tellPagesAway(false);
  } else if (!m.own) {
    activation.away = true;
    activation.clickBack = 0;
    setInert(true);
    tellPagesAway(true);
  }
}

// Every pane's page: whether Commix is away, so the press that brings it back stops there too (pane.js).
function tellPagesAway(on) {
  for (const ch of paneChannels.values())
    ch.send({ kind: 'away', key: 'away', on, ignore: settings.ignoreActivationClick !== false, double: activation.double });
}

addEventListener('pointerdown', e => {
  const now = performance.now();
  const first = activation.away || activation.clickBack > 0 && now - activation.clickBack < 1000;
  activation.away = false;
  activation.clickBack = 0;
  if ((!first && !activationEating()) || settings.ignoreActivationClick === false) return;
  logStatus(`A click only brought the window back (${first ? 'Commix was not in front' : 'within the double-click time after one'}).`, false, 'verbose');
  activation.eaten = now;
  activation.until = now + activation.double;
  e.preventDefault();
  e.stopImmediatePropagation();
}, true);
for (const type of ['mousedown', 'mouseup', 'pointerup', 'click', 'dblclick', 'auxclick', 'contextmenu'])
  addEventListener(type, e => {
    if (!activationEating()) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (type === 'pointerup') activation.until = performance.now() + activation.double;   // a next press may follow
  }, true);

// ---------- Between panes (Foldex's plan 03 3.6) ----------

// The pane chain of the active branch: the root above the pane, then down the active branch from there (each pane's
// first child of the colour it serves).
function branchChain(id) {
  let top = id;
  while (layout.pane(top)?.source != null) top = layout.pane(top).source;
  const chain = [top];
  for (let p = top; ;) {
    const next = layout.followers(p, layout.keyOf(p))[0];
    if (!next || chain.includes(next.id)) break;
    chain.push(next.id);
    p = next.id;
  }
  return { key: chain[1] ?? chain[0], chain };
}

// The keyboard to a pane (to the parent, to the child in the active branch, to the next branch).
function focusPane(id) {
  if (!id || !views.get(id)) return;
  if (views.get(id).channel.floating) return views.get(id).channel.float();
  showPane(id);
}

// Along the active pane's branch (Tab, Shift+Tab): from its root down through the children of the branch shown, round.
function alongBranch(step) {
  const { chain } = branchChain(activePane);
  if (chain.length < 2) return;
  focusPane(chain[(chain.indexOf(activePane) + step + chain.length) % chain.length]);
}

function nextBranch() {
  const pane = layout.pane(activePane);
  if (!pane) return;
  const parent = pane.source ?? activePane;
  const colours = [...new Set(layout.followers(parent).map(f => f.colour))];
  if (colours.length < 2) return;
  const next = colours[(colours.indexOf(layout.keyOf(parent)) + 1) % colours.length];
  focusPane(layout.followers(parent, next)[0].id);
}

// Ctrl+Alt+arrow keys: the keyboard to the pane at that side of the active one, as they are on screen (docks.js
// paneOnSide); only panes shown.
function toSide(side) {
  const rect = id => { const r = views.get(id).el.getBoundingClientRect(); return { id, left: r.left, top: r.top, right: r.right, bottom: r.bottom }; };
  const shown = docks.panes().filter(id => docks.visible(id) && views.get(id));
  if (!shown.includes(activePane)) return;
  focusPane(paneOnSide(rect(activePane), shown.map(rect), side));
}

function cyclePane(step) {
  const order = docks.panes().filter(id => docks.visible(id) && views.get(id));
  const next = order[(order.indexOf(activePane) + step + order.length) % order.length];
  focusPane(next);
}

// ---------- Detach, attach, branch colour, pin (Foldex's plan 12 3.2; plan 03 3.4) ----------

// A child stops following: a root.
function detachPane(id) {
  if (!layout.detach(id)) return;
  activePane = null;
  activate(id);
  drawHeads();
  ribbonRefresh();
}

// A pane follows another from now on, in that one's branch, and gets what it focuses.
function attachPane(id, target) {
  if (id === target) return;
  const branch = layout.followers(target).some(f => f.id !== id) ? layout.keyOf(target) : '';
  if (!layout.attach(id, target)) return status('That would connect the pane to itself, through its children.', true);
  if (branch !== '') layout.setColour(id, branch);   // in the branch the target serves, so it follows along
  activePane = null;
  activate(id);
  followParent(id);
  drawHeads();
  ribbonRefresh();
}

// Another branch colour for a child: a free one, a branch of its own; a sibling's, it joins that branch.
function setBranchColour(id, colour) {
  if (!layout.setColour(id, colour)) return;
  drawHeads();
  ribbonRefresh();
}

// A child stops following its parent; unpinned, it catches up with what its parent focuses.
function togglePin(id) {
  const pane = layout.pane(id);
  if (!pane?.source) return;
  pane.pinned = !pane.pinned;
  if (!pane.pinned) followParent(id);
  drawHeads();
  ribbonRefresh();
}

// The connector in a head: dragged onto another pane, this pane becomes its child.
function dragConnector(id, e) {
  e.preventDefault();
  e.stopPropagation();
  const paneAtPoint = m => document.elementFromPoint(m.clientX, m.clientY)?.closest('.pane')?.dataset.pane ?? null;
  let over = null;
  const mark = to => {
    if (over) views.get(over)?.el.classList.remove('drop-target');
    over = to && to !== id ? to : null;
    if (over) views.get(over)?.el.classList.add('drop-target');
  };
  const move = m => mark(paneAtPoint(m));
  const up = m => {
    removeEventListener('mousemove', move);
    removeEventListener('mouseup', up);
    const target = paneAtPoint(m);
    mark(null);
    document.body.classList.remove('connecting');
    if (target && target !== id && !PaneKinds[layout.pane(target)?.kind]?.own) attachPane(id, target);
  };
  document.body.classList.add('connecting');
  addEventListener('mousemove', move);
  addEventListener('mouseup', up);
}

// ---------- Settings ----------

// A setting changed here: kept in your settings.json (the host writes it and tells every window), shown at once.
function setSetting(name, value) {
  const before = { ...settings };
  settings[name] = value;
  post({ op: 'setSetting', name, value });
  settingsChanged(before);
}

// What follows a change of settings, here, in the Settings pane or in settings.json by hand.
function settingsChanged(before) {
  applyTheme();
  for (const v of views.values()) v.send(settingsForPanes());
  if (before.ribbonGroupNames !== settings.ribbonGroupNames || before.ribbonLabelWidth !== settings.ribbonLabelWidth) renderRibbon();
  logPane?.render();   // its lines as logDetail says
  ribbonRefresh();
}

// The settings' and the themes' problems in the status line.
function settingsProblems(m) {
  const problems = [...m.settings.problems, ...m.themes.problems];
  if (problems.length) status(problems.join(' '), true);
}

// ---------- Events ----------

const events = {
  hello(m) {
    settings = m.settings.values;
    systemDate = m.settings.systemDate ?? '';
    themes = m.themes.themes;
    languages = m.languages ?? {};
    applyTheme();
    setKeys(m.keys);
    setRibbon(m.ribbon);
    version = m.version + (m.commit ? ` (${m.commit})` : '');
    if (m.doubleClickTime > 0) activation.double = m.doubleClickTime;
    if (m.inFront) windowActiveCame({ active: true });   // started in front: not away
    settingsProblems(m);
    showProject(m.project);
    start(m.layout);
    drawStart();
  },
  // The repository's state changed (a command, a refresh, the working folder changed): every pane gets it.
  repo(m) { repoCame(m.state); },
  // A command the repository ran (the Log), a long command's progress, a notice of the host.
  commandLog(m) { logCommand(m.line, m.time); },
  progress(m) {
    logStatus(m.line, false, 'verbose');
    $('progress').title = m.line;
  },
  notice(m) { showNotice(m.notice); },
  answer(m) {
    const done = hostAnswers.get(m.req);
    hostAnswers.delete(m.req);
    done?.(m);
  },
  // In front or not (MainForm WM_ACTIVATE): whether a press only brings the window back.
  windowActive(m) { windowActiveCame(m); },
  flushLayout() { flushLayout(); },
  // The ribbon changed in a window (Foldex's plan 19 3.5): this one draws it again (ribbon.js setRibbon).
  ribbon(m) { setRibbon(m.ribbon); },
  ribbonFailed(m) { status(`The ribbon could not be written: ${m.error}`, true); },
  settingFailed(m) { status(`settings.json: ${m.error}`, true); },
  // The window's project renamed, or another (Foldex's plan 15 3.6); a pane chosen in the Projects menu.
  project(m) { showProject(m.project); },
  focusPane(m) { if (views.has(m.pane)) focusPane(m.pane); },
  projectList(m) { projectListCame(m.list); },
  // The Settings and Manage projects panes (Foldex's plan 14 3.7): the host's answer to one, and what it tells them
  // unasked.
  paneHost(m) { views.get(m.pane)?.fromHost?.(m.msg); },
  projects(m) { paneOfKind('projects')?.fromHost(m); },
  // Settings or themes changed (the Settings pane, a file edited by hand): every window is told.
  settings(m) {
    const before = settings;
    settings = m.settings.values;
    systemDate = m.settings.systemDate ?? '';
    themes = m.themes.themes;
    settingsChanged(before);
    settingsProblems(m);
    paneOfKind('settings')?.fromHost(m);
    paneOfKind('projects')?.fromHost(m);
  },
  // A floating pane (Foldex's plan 14 3.2): its page's messages; its window closed by its own close button (the pane
  // closed); moved or sized (kept with the layout); got the focus (its pane the active one).
  fromPane(m) { paneChannels.get(m.pane)?.receive(m.msg, 'float'); },
  paneClosed(m) { if (views.has(m.pane)) closePane(m.pane); },
  paneBounds(m) {
    const pane = layout.pane(m.pane);
    if (!pane?.floating) return;
    pane.floating.bounds = m.bounds;
    tellLayout();
  },
  paneWindowFocus(m) { if (m.active && views.has(m.pane)) activate(m.pane); },
  // A floating pane's window dragged over this window (Foldex's plan 14 3.1): the place it would dock lit as for a
  // head's drag; let go there, it docks there.
  paneDragMove(m) { floatDrag(m, false); },
  paneDragEnd(m) { floatDrag(m, true); },
};

host.addEventListener('message', e => events[e.data?.event]?.(e.data));
// The focus in another window: the active pane's ring and head dimmed (app.css), as LexPen's.
addEventListener('blur', () => document.body.toggleAttribute('data-focus-away', true));
addEventListener('focus', () => document.body.toggleAttribute('data-focus-away', false));
darkQuery.addEventListener('change', applyTheme);
post({ op: 'ready' });
