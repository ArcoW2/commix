'use strict';
// The Changes pane (docs/plans/executed/PLAN-rebuild-foldex-architecture.md 3.4; GitM8's Git Changes, MainWindow.Changes.cs and
// MainWindow.ChangeTree.cs): the branch, an operation in progress (Continue, Skip, Abort), the commit message with
// Commit (and push, and sync), Amend and the work items linked to the commit; then the sections Unmerged, Staged and
// Changes, files as a list or a tree by folder. The focused file goes to the panes that follow (the Diff: its
// DiffSource; the Merge: a conflicted file); the selected files are what stage, unstage, discard and take a side work
// on. Without a staging area one list and no stage buttons; without amend or stash, no Amend or Stash.

const $ = id => document.getElementById(id);
const messageBox = $('message'), amendBox = $('amend');

const KindLetters = { added: 'A', modified: 'M', deleted: 'D', renamed: 'R', copied: 'C', typeChanged: 'T', conflicted: 'U', untracked: '?' };
const KindWords = { added: 'added', modified: 'modified', deleted: 'deleted', renamed: 'renamed', copied: 'copied', typeChanged: 'type changed',
  conflicted: 'unmerged', untracked: 'untracked' };
const OperationNames = { merge: 'Merge', rebase: 'Rebase', cherryPick: 'Cherry-pick', revert: 'Revert' };

let view = 'list';   // 'list' or 'tree' (GitM8's change tree), kept in this page's storage
try { view = localStorage.getItem('commix.changes.view') === 'tree' ? 'tree' : 'list'; } catch { }
const closed = new Set();   // the sections and folders closed, by key
let workItems = [];         // linked to the next commit: [{ id, title }]
let committing = false;

const caps = () => repoState?.capabilities ?? {};
const st = () => repoState?.status ?? null;

// ---------- The list ----------

const list = new RowList($('list'), {
  draw: drawRow,
  onFocus: row => focusRow(row),
  onOpen: (row, e) => openRow(row, e),
  onMenu: (row, x, y) => rowMenu(row, x, y),
  onSide: (row, right) => {
    if (row.kind !== 'section' && !row.folder) return false;
    if (right === !closed.has(row.key)) return false;
    fold(row);
    return true;
  },
  onKey: (e, row) => {
    if (e.key === 'Delete' && row && !e.ctrlKey && !e.altKey) {
      const files = targetFiles(row);
      if (row.group === 'changes' && files.length) discard(files);
      else if (row.group === 'staged' && files.length) unstage(files);
      return true;
    }
    return false;
  },
});

// The sections as the repository can have them: Unmerged (when there are), Staged (with a staging area, when there
// are) and Changes; without a staging area its changes in one list.
function sections() {
  const s = st();
  if (!s) return [];
  const out = [];
  if (s.conflicts.length) out.push({ id: 'unmerged', title: 'Unmerged changes', files: s.conflicts });
  if (caps().stagingArea) {
    if (s.staged.length) out.push({ id: 'staged', title: 'Staged changes', files: s.staged });
    out.push({ id: 'changes', title: 'Changes', files: s.unstaged });
  } else out.push({ id: 'changes', title: 'Changes', files: [...s.staged, ...s.unstaged] });
  return out;
}

function buildRows() {
  const rows = [];
  for (const sec of sections()) {
    const key = `${sec.id}:`;
    rows.push({ key, group: sec.id, kind: 'section', section: sec, selectable: false, depth: 0 });
    if (closed.has(key)) continue;
    if (!sec.files.length) {
      rows.push({ key: `${sec.id}:hint`, group: sec.id, kind: 'hint', selectable: false, depth: 1 });
      continue;
    }
    if (view === 'tree') {
      for (const r of pathTree(sec.files, f => f.path, sec.id, k => closed.has(k)))
        rows.push({ ...r, group: sec.id, depth: r.depth + 1, file: r.folder ? null : r.item });
    } else {
      const byPath = [...sec.files].sort((a, b) => a.path.localeCompare(b.path, undefined, { sensitivity: 'base', numeric: true }));
      for (const f of byPath) rows.push({ key: `${sec.id}/${f.path}`, group: sec.id, file: f, depth: 1, name: f.path.split('/').at(-1) });
    }
  }
  return rows;
}

function drawRow(row) {
  const e = el('div');
  e.style.setProperty('--depth', row.depth);
  if (row.kind === 'section') {
    const sec = row.section;
    e.classList.add('ck-section');
    const arrow = el('span', 'ck-fold');
    arrow.append(icon(closed.has(row.key) ? 'right' : 'down'));
    arrow.addEventListener('mousedown', ev => { ev.stopPropagation(); fold(row); });
    e.append(arrow, el('span', 'ck-name', `${sec.title} (${sec.files.length})`));
    const buttons = el('span', 'ck-row-buttons');
    for (const b of sectionButtons(sec)) buttons.append(b);
    e.append(buttons);
    return e;
  }
  if (row.kind === 'hint') {
    e.classList.add('ck-hint');
    e.textContent = 'There are no unstaged changes in the working folder.';
    return e;
  }
  if (row.folder) {
    const f = el('span', 'ck-fold');
    f.append(icon(closed.has(row.key) ? 'right' : 'down'));
    f.addEventListener('mousedown', ev => { ev.stopPropagation(); fold(row); });
    e.append(f, el('span', 'ck-name ck-dim', row.name), el('span', 'ck-detail', String(row.items.length)));
    e.title = `${row.key.slice(row.group.length + 1)}: ${row.items.length} file(s)`;
  } else {
    const f = row.file, dir = f.path.includes('/') ? f.path.slice(0, f.path.lastIndexOf('/')) : '';
    e.append(el('span', `ck-kind ${f.kind}`, KindLetters[f.kind] ?? '?'), el('span', `ck-name ${f.kind}`, row.name));
    if (view === 'list' && dir) e.append(el('span', 'ck-path', dir));
    e.title = `${f.oldPath ? `${f.oldPath} -> ${f.path}` : f.path} (${KindWords[f.kind] ?? f.kind})`;
  }
  const buttons = el('span', 'ck-row-buttons');
  for (const b of fileButtons(row)) buttons.append(b);
  e.append(buttons);
  return e;
}

function sectionButtons(sec) {
  const all = sec.files;
  const out = [];
  if (sec.id === 'unmerged') {
    out.push(smallButton('Ours', 'Take ours (the current side) for every unmerged file', () => takeSide(all, 'ours'), 'ck-text'),
      smallButton('Theirs', 'Take theirs (the incoming side) for every unmerged file', () => takeSide(all, 'theirs'), 'ck-text'));
  } else if (sec.id === 'staged') {
    out.push(smallButton('minus', 'Unstage all', () => runCommand('unstageAll', {}, 'Unstage all')));
  } else {
    if (caps().stash) out.push(smallButton('box', 'Stash...', ev => stashMenu(ev.currentTarget)));
    if (all.length) out.push(smallButton('undo', 'Discard all changes', () => discard(all, true)));
    if (caps().stagingArea && all.length) out.push(smallButton('plus', 'Stage all', () => runCommand('stageAll', {}, 'Stage all')));
  }
  return out;
}

function fileButtons(row) {
  const files = () => targetFiles(row);
  if (row.group === 'unmerged')
    return row.folder ? [] : [smallButton('merge', 'Open in the Merge pane', () => openMerge(row.file))];
  if (row.group === 'staged') return [smallButton('minus', 'Unstage', () => unstage(files()))];
  const out = [smallButton('undo', 'Discard changes', () => discard(files()))];
  if (caps().stagingArea) out.push(smallButton('plus', 'Stage', () => stage(files())));
  return out;
}

function fold(row) {
  if (closed.has(row.key)) closed.delete(row.key);
  else closed.add(row.key);
  render();
}

// The files a row's action works on: the selected ones when the row is one of them, else the row's own.
function filesOf(rows) {
  const seen = new Set(), out = [];
  for (const r of rows) for (const f of r.file ? [r.file] : r.items ?? []) {
    const k = `${f.isStaged}:${f.path}`;
    if (!seen.has(k)) { seen.add(k); out.push(f); }
  }
  return out;
}
function targetFiles(row) {
  if (!row) return [];
  if (row.kind === 'section') return row.section.files;
  return filesOf(list.selected.has(row.key) ? list.selectedRows() : [row]);
}

// ---------- Focus: to the panes that follow ----------

let lastFocus = null;
// The focused file: the Diff's DiffSource ({ path, oldPath, staged, untracked }); a conflicted file marked `conflict`,
// for the Merge pane (and a Diff, which has no two sides for it to show).
function focusRow(row, again = false) {
  const f = row?.file;
  if (!f) return;
  const source = f.kind === 'conflicted'
    ? { path: f.path, oldPath: null, staged: false, untracked: false, conflict: true }
    : { path: f.path, oldPath: f.oldPath ?? null, staged: !!f.isStaged, untracked: f.kind === 'untracked' };
  const json = JSON.stringify(source);
  if (json === lastFocus && !again) return;
  lastFocus = json;
  focus({ source });
}

function openRow(row) {
  if (row.kind === 'section' || row.folder) return fold(row);
  if (row.file?.kind === 'conflicted') return openMerge(row.file);
  if (row.file) focusRow(row, true);
}

// A conflicted file to the Merge pane: focused (Merge follows Changes), the pane opened or brought forward.
function openMerge(file) {
  const row = list.rows.find(r => r.file === file);
  if (row) list.selectOnly(row);
  focusRow({ file }, true);
  toWindow({ kind: 'runAction', name: 'pane.open', params: ['merge'] });
}

// ---------- Menus ----------

function rowMenu(row, x, y) {
  const items = [];
  if (row && row.kind === 'section') {
    const sec = row.section, all = sec.files, staging = caps().stagingArea;
    if (sec.id === 'unmerged') items.push({ label: 'Take ours for all', run: () => takeSide(all, 'ours') },
      { label: 'Take theirs for all', run: () => takeSide(all, 'theirs') });
    else if (sec.id === 'staged') items.push({ label: 'Unstage all', run: () => runCommand('unstageAll', {}, 'Unstage all') });
    else {
      if (staging) items.push({ label: 'Stage all', enabled: all.length > 0, run: () => runCommand('stageAll', {}, 'Stage all') });
      items.push({ label: 'Discard all changes...', enabled: all.length > 0, run: () => discard(all, true) });
      if (caps().stash) items.push('-', ...stashItems());
    }
    items.push('-');
  } else if (row && (row.file || row.folder)) {
    const files = targetFiles(row), one = files.length === 1 ? files[0] : null;
    if (row.group === 'unmerged') {
      items.push({ label: 'Open in the Merge pane', enabled: !!one, run: () => openMerge(one) },
        { label: 'Take ours (current)', run: () => takeSide(files, 'ours') },
        { label: 'Take theirs (incoming)', run: () => takeSide(files, 'theirs') });
      if (caps().stagingArea) items.push({ label: 'Mark as resolved (stage)', run: () => stage(files) });
    } else if (row.group === 'staged') items.push({ label: 'Unstage', run: () => unstage(files) });
    else {
      if (caps().stagingArea) items.push({ label: 'Stage', run: () => stage(files) });
      items.push({ label: 'Discard changes...', run: () => discard(files) });
    }
    items.push('-', { label: files.length > 1 ? 'Copy paths' : 'Copy path', run: () => copyText(files.map(f => f.path).join('\r\n')) }, '-');
  }
  items.push({ label: 'As a list', checked: view === 'list', run: () => setView('list') },
    { label: 'As a tree by folder', checked: view === 'tree', run: () => setView('tree') });
  showMenu(x, y, items);
}

function setView(v) {
  view = v;
  try { localStorage.setItem('commix.changes.view', v); } catch { }
  render();
}

// ---------- Commands ----------

const stage = files => files.length && runCommand('stage', { paths: [...new Set(files.map(f => f.path))] }, 'Stage');
const unstage = files => files.length && runCommand('unstage', { files }, 'Unstage');
const takeSide = (files, side) => files.length && runCommand('takeSide', { paths: files.map(f => f.path), side }, side === 'ours' ? 'Take ours' : 'Take theirs');

async function discard(files, all = false) {
  if (!files.length) return;
  const what = files.length === 1 ? `'${files[0].path}'` : `${files.length} files`;
  if (!await confirmYes(all ? 'Discard all changes' : 'Discard changes', [`Discard the changes in ${what}? This cannot be undone.`])) return;
  await runCommand('discard', { files }, 'Discard');
}

const stashItems = () => [
  { label: 'Stash all', run: () => stash('all') },
  { label: 'Stash all and keep staged', enabled: caps().stagingArea !== false, run: () => stash('keepStaged') },
  { label: 'Stash all including untracked', run: () => stash('includeUntracked') },
];
function stashMenu(button) {
  const r = button.getBoundingClientRect();
  showMenu(r.left, r.bottom, stashItems());
}
// As GitM8 (and Visual Studio): the text in the message box becomes the stash's message.
async function stash(mode) {
  const message = messageBox.value.trim();
  const n = await runCommand('stash', { mode, ...(message ? { message } : {}) }, 'Stash');
  if (n?.ok) messageBox.value = '';
}

// Commit (GitM8's CommitAsync, the steering layer's CommitChanges): the message, amend, the work items; then push or
// sync when asked. Committed (the head moved): the box, Amend and the work items cleared.
async function commit(then = null, stagedOnly = false) {
  const s = st();
  if (!s || committing) return;
  if (stagedOnly && caps().stagingArea && !s.staged.length) {
    toWindow({ kind: 'notice', notice: { ok: false, text: 'Nothing is staged to commit.' } });
    return;
  }
  committing = true;
  drawTop();
  try {
    const before = s.headId;
    const fields = { message: messageBox.value, amend: amendBox.checked && caps().amend !== false, workItems: workItems.map(w => w.id) };
    if (then) fields.then = then;
    await runCommand('commitChanges', fields, 'Commit');
    const now = await repo('state');
    if (now?.status && now.status.headId !== before) {
      messageBox.value = '';
      amendBox.checked = false;
      workItems = [];
      drawWorkItems();
    }
  } finally {
    committing = false;
    drawTop();
  }
}

const commitWord = () => caps().stagingArea && st()?.staged.length ? 'Commit staged' : 'Commit all';
function commitMenu() {
  const r = $('commitMenu').getBoundingClientRect(), word = commitWord(), remote = caps().localCommits !== false;
  showMenu(r.left, r.bottom, [
    { label: word, run: () => commit() },
    { label: `${word} and push`, enabled: remote, run: () => commit('push') },
    { label: `${word} and sync`, enabled: remote, run: () => commit('sync') },
  ]);
}

// Amend (as GitM8 and Visual Studio): starts from the last commit's message when the box is empty.
async function amendTicked() {
  if (!amendBox.checked || messageBox.value.trim()) return;
  const last = await repo('lastMessage');
  if (typeof last === 'string' && !messageBox.value.trim()) messageBox.value = last.trim();
}

async function operation(what) {
  const op = OperationNames[st()?.operation] ?? 'Operation';
  if (what === 'abort' && !await confirmYes(`Abort ${op.toLowerCase()}`, [`Abort the ${op.toLowerCase()} and return to the state before it started?`])) return;
  await runCommand(what, {}, `${what[0].toUpperCase()}${what.slice(1)} ${op.toLowerCase()}`);
}

// ---------- Work items linked to the commit ----------

// Work items linked to the next commit: items as [{ id, title }] or ids, added to those linked. They can come as a
// message of the window ({ kind: 'workItems', items }), as what this pane follows ({ workItems }), or from Link work
// items (workItems.link): the Pull request pane's work item picker (pullrequestworkitems.html) in a modal window of its
// own, on openForm's mechanism (changeskit.js: it gets this page's look when ready, its status lines come here).
function changesLinkWorkItems(items) {
  for (const item of items ?? []) {
    const w = typeof item === 'object' ? { id: Number(item.id), title: item.title ?? '' } : { id: Number(item), title: '' };
    if (!Number.isInteger(w.id) || w.id <= 0) continue;
    const had = workItems.find(x => x.id === w.id);
    if (had) had.title ||= w.title;
    else workItems.push(w);
  }
  drawWorkItems();
}
paneHandlers.workItems = m => changesLinkWorkItems(m.items);

async function askWorkItems() {
  const id = `dialog:changes:${Date.now().toString(36)}:${++formSerial}`;
  formWindows.set(id, { what: 'workItems' });
  try {
    const answer = await ask('dialogOpen', { pane: id, page: 'pullrequestworkitems.html', title: 'Link work items', modal: true });
    if (Array.isArray(answer.value)) changesLinkWorkItems(answer.value);
  } finally {
    formWindows.delete(id);
  }
}

function drawWorkItems() {
  $('workItems').classList.toggle('ck-hidden', !workItems.length);
  $('chips').replaceChildren(...workItems.map(w => {
    const chip = el('span', 'ck-chip');
    chip.title = w.title ? `#${w.id} ${w.title}` : `#${w.id}`;
    chip.append(el('span', 'ck-id', `#${w.id}`));
    if (w.title) chip.append(el('span', '', w.title));
    chip.append(smallButton('close', 'Remove', () => {
      workItems = workItems.filter(x => x !== w);
      drawWorkItems();
    }));
    return chip;
  }));
}

// ---------- Drawing ----------

function drawTop() {
  const s = st(), c = caps();
  $('branch').textContent = !s ? '' : s.isDetached ? `Detached at ${s.headId.slice(0, 8)}` : s.branch || '(no branch)';
  $('branch').title = s?.upstream ? `${s.branch} tracks ${s.upstream}` : (s?.branch ?? '');
  const counts = $('counts');
  counts.replaceChildren();
  if (s?.upstream) {
    counts.title = `${s.ahead} outgoing, ${s.behind} incoming commit(s)`;
    counts.append(icon('up'), document.createTextNode(`${s.ahead} `), icon('dn'), document.createTextNode(String(s.behind)));
  }
  const op = s && s.operation && s.operation !== 'none' ? s.operation : null;
  $('banner').classList.toggle('ck-hidden', !op);
  if (op) {
    const name = OperationNames[op] ?? op;
    $('bannerText').textContent = s.conflicts.length ? `${name} in progress with conflicts. Resolve the unmerged changes, then continue.` : `${name} in progress.`;
    const can = c.continueAbort !== false;
    $('continue').classList.toggle('ck-hidden', !can);
    $('abort').classList.toggle('ck-hidden', !can);
    $('skip').classList.toggle('ck-hidden', !can || op === 'merge');
    $('continue').disabled = s.conflicts.length > 0 || !!repoState?.busy;
  }
  messageBox.placeholder = op === 'merge' ? 'Enter a message (empty: the merge\'s message)' : 'Enter a message <Required>';
  $('commit').textContent = commitWord();
  $('commit').disabled = committing;
  $('commitMenu').disabled = committing;
  $('amendBox').classList.toggle('ck-hidden', c.amend === false);
  if (c.amend === false) amendBox.checked = false;
  const views = $('views');
  if (!views.childElementCount) {
    views.append(smallButton('List', 'Files as a list', () => setView('list'), 'ck-text'), smallButton('Tree', 'Files as a tree by folder', () => setView('tree'), 'ck-text'));
  }
  views.children[0].classList.toggle('ck-on', view === 'list');
  views.children[1].classList.toggle('ck-on', view === 'tree');
}

function render() {
  const has = !!repoState;
  $('none').classList.toggle('ck-hidden', has);
  $('top').classList.toggle('ck-hidden', !has);
  $('list').classList.toggle('ck-hidden', !has);
  if (!has) {
    list.setRows([]);
    return;
  }
  drawTop();
  list.setRows(buildRows());
}

// ---------- What the window tells ----------

function repoChanged() { render(); }

function followed(value) {
  if (value?.workItems) changesLinkWorkItems(value.workItems);
}

function actionAsked(id) {
  switch (id) {
    case 'changes.commit': return commit();
    case 'changes.commitStaged': return commit(null, true);
    case 'changes.amend':
      if (caps().amend === false) return;
      if (!messageBox.value.trim()) {
        amendBox.checked = true;
        amendTicked().then(() => { messageBox.focus(); status('Amend: check the message, then Commit (Ctrl+Enter).'); });
        return;
      }
      amendBox.checked = true;
      return commit();
    case 'workItems.link': return askWorkItems();
    case 'stash.save': return stash('all');
    case 'stash.keepStaged': return stash('keepStaged');
    case 'stash.includeUntracked': return stash('includeUntracked');
  }
  status(`Changes: ${id} is not done here.`);
}

// ---------- The top part's controls ----------

messageBox.addEventListener('keydown', e => {
  if (e.key === 'Enter' && e.ctrlKey && !e.shiftKey && !e.altKey) {
    e.preventDefault();   // not the window's Ctrl+Enter as well
    commit();
  }
});
amendBox.addEventListener('change', amendTicked);
$('commit').addEventListener('click', () => commit());
$('commitMenu').append(icon('down'));
$('commitMenu').addEventListener('click', commitMenu);
$('continue').addEventListener('click', () => operation('continue'));
$('skip').addEventListener('click', () => operation('skip'));
$('abort').addEventListener('click', () => operation('abort'));
render();
