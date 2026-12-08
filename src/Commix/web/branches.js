'use strict';
// The Branches pane (docs/plans/executed/PLAN-rebuild-foldex-architecture.md 3.4; GitM8's branch tree, MainWindow.Branches.cs):
// the repository with its local branches (the one checked out marked, ahead / behind its upstream, an upstream gone or
// of another name), remotes/<remote> with its remote branches, the tags, folders by "/" in their names; then the
// remotes with their URLs. A filter keeps the names that have its text. The focused branch or tag goes to the panes
// that follow ({ kind, name }: History shows its history; the repository: { kind: null, name: null }, everything).
// A double click or Enter checks it out; its menu has the rest, as GitM8's. Asked inputs are dialogs in a window of
// their own (changeskit.js openForm).

const $ = id => document.getElementById(id);
const filterBox = $('filter');
const caps = () => repoState?.capabilities ?? {};
const st = () => repoState?.status ?? null;
const refs = () => repoState?.refs ?? [];

let remotes = [];          // [{ name, url }] (cmd remotes)
let remotesFor = null;     // what they were read for: the root and the remotes the branches name
const opened = new Map();  // key -> open (true) or closed (false), as the user left it

// GitM8: the repository, the remotes' roots, the local folders and the remotes open; remote folders and tags closed.
const openByDefault = key => key === 'local' || key.startsWith('local/') || /^remote:[^/]+$/.test(key) || key === 'remotes';
const isOpen = key => filterBox.value.trim() ? true : opened.get(key) ?? openByDefault(key);

// The remote of a remote branch: the longest remote name it starts with, else what is before its first "/".
function remoteOf(name) {
  const known = remotes.map(r => r.name).filter(r => name.startsWith(`${r}/`)).sort((a, b) => b.length - a.length)[0];
  return known ?? name.slice(0, Math.max(0, name.indexOf('/')));
}

// ---------- The rows ----------

function buildRows() {
  const s = st(), filter = filterBox.value.trim().toLowerCase();
  const shown = refs().filter(r => !filter || r.name.toLowerCase().includes(filter));
  const rows = [];
  const add = (row, children) => {
    rows.push(row);
    if (row.foldable && !isOpen(row.key)) return;
    rows.push(...children());
  };
  const refRows = (list, prefix, pathOf, depth) => pathTree(list, pathOf, prefix, k => !isOpen(k))
    .map(r => r.folder ? { ...r, kind: 'folder', foldable: true, depth: r.depth + depth, group: 'refs' }
      : { key: r.key, kind: 'ref', ref: r.item, name: r.name, depth: r.depth + depth, group: 'refs' });

  const where = !s ? '' : s.isDetached ? `detached at ${s.headId.slice(0, 8)}` : s.branch;
  add({ key: 'local', kind: 'repo', name: `${repoState.name}${where ? ` (${where})` : ''}`, foldable: true, depth: 0, group: 'refs' },
    () => refRows(shown.filter(r => r.kind === 'branch'), 'local', r => r.name, 1));
  const byRemote = new Map();
  for (const r of shown.filter(r => r.kind === 'remoteBranch')) {
    const remote = remoteOf(r.name);
    if (!byRemote.has(remote)) byRemote.set(remote, []);
    byRemote.get(remote).push(r);
  }
  for (const [remote, list] of [...byRemote].sort((a, b) => a[0].localeCompare(b[0])))
    add({ key: `remote:${remote}`, kind: 'remoteRoot', remote, name: `remotes/${remote}`, foldable: true, depth: 0, group: 'refs' },
      () => refRows(list, `remote:${remote}`, r => r.name.slice(remote.length + 1), 1));
  const tags = shown.filter(r => r.kind === 'tag');
  if (tags.length) add({ key: 'tags', kind: 'tagsRoot', name: 'tags', foldable: true, depth: 0, group: 'refs' },
    () => refRows(tags, 'tags', r => r.name, 1));
  if (!filter) add({ key: 'remotes', kind: 'remotes', name: 'Remotes', foldable: true, depth: 0, group: 'remotes', selectable: false },
    () => remotes.length ? remotes.map(r => ({ key: `remoteDef:${r.name}`, kind: 'remoteDef', remote: r.name, url: r.url, name: r.name, depth: 1, group: 'remotes' }))
      : [{ key: 'remotes:none', kind: 'hint', depth: 1, selectable: false, group: 'remotes' }]);
  return rows;
}

function counts(ref) {
  const c = el('span', 'ck-counts');
  c.append(icon('up'), document.createTextNode(`${ref.ahead} `), icon('dn'), document.createTextNode(String(ref.behind)));
  c.title = `${ref.ahead} outgoing, ${ref.behind} incoming commit(s) against ${ref.upstream}`;
  return c;
}

function drawRow(row) {
  const e = el('div');
  e.style.setProperty('--depth', row.depth);
  if (row.kind === 'hint') {
    e.classList.add('ck-hint');
    e.textContent = 'There are no remotes.';
    return e;
  }
  const arrow = el('span', 'ck-fold');
  if (row.foldable) {
    arrow.append(icon(isOpen(row.key) ? 'down' : 'right'));
    arrow.addEventListener('mousedown', ev => { if (ev.button === 0) { ev.stopPropagation(); fold(row); } });
  }
  e.append(arrow);
  switch (row.kind) {
    case 'repo': case 'remotes':
      e.classList.add('ck-section');
      e.append(el('span', 'ck-name', row.name));
      if (row.kind === 'remotes') {
        const b = el('span', 'ck-row-buttons');
        b.append(smallButton('plus', 'Add a remote...', () => addRemote()));
        e.append(b);
      }
      break;
    case 'remoteRoot': case 'tagsRoot':
      e.append(el('span', `ck-mark ${row.kind === 'tagsRoot' ? 'tag' : 'remote'}`), el('span', 'ck-name', row.name));
      break;
    case 'folder':
      e.append(el('span', 'ck-name ck-dim', row.name));
      break;
    case 'remoteDef':
      e.append(el('span', 'ck-mark remote'), el('span', 'ck-name', row.name), el('span', 'ck-path', row.url));
      e.title = `${row.name}: ${row.url}`;
      break;
    case 'ref': {
      const r = row.ref;
      if (r.isHead) e.classList.add('ck-current');
      e.append(el('span', `ck-mark ${r.isHead ? 'current' : r.kind}`), el('span', 'ck-name', row.name));
      const right = el('span', 'ck-right');
      if (r.kind === 'branch' && r.upstream && r.upstream.slice(r.upstream.indexOf('/') + 1) !== r.name) {
        const w = el('span', 'ck-warn', `(${r.upstream})`);
        w.title = `The upstream of '${r.name}' is '${r.upstream}': pull and push use that branch, not one named '${r.name}'.`;
        right.append(w);
      }
      if (r.isGone) right.append(el('span', 'ck-warn', 'upstream gone'));
      else if (r.upstream && (r.isHead || r.ahead + r.behind > 0)) right.append(counts(r));
      e.append(right);
      e.title = r.kind === 'branch' && r.upstream ? `${r.name} tracks ${r.upstream}` : r.name;
      break;
    }
  }
  return e;
}

const list = new RowList($('list'), {
  multi: false,
  draw: drawRow,
  onFocus: row => {
    if (row?.kind === 'ref') focus({ kind: row.ref.kind, name: row.ref.name });
    else if (row?.kind === 'repo') focus({ kind: null, name: null });
  },
  onOpen: row => {
    if (row.kind === 'ref') return row.ref.isHead ? undefined : checkout(row.ref);
    if (row.kind === 'remoteDef') return editRemote(row.remote);
    if (row.foldable) fold(row);
  },
  onSide: (row, right) => {
    if (!row.foldable || right === isOpen(row.key)) return false;
    fold(row);
    return true;
  },
  onMenu: (row, x, y) => showMenu(x, y, rowMenu(row)),
  onKey: (e, row) => {
    if (e.ctrlKey || e.altKey) return false;
    if (e.key === 'F2' && row?.ref?.kind === 'branch') return rename(row.ref), true;
    if (e.key === 'Delete' && row?.ref) return deleteRef(row.ref), true;
    if (e.key === 'Delete' && row?.kind === 'remoteDef') return removeRemote(row.remote), true;
    return false;
  },
});

function fold(row) {
  opened.set(row.key, !isOpen(row.key));
  list.setRows(buildRows());
}

// ---------- Menus (GitM8's BuildTreeMenu, BuildReferenceMenu) ----------

const currentName = () => st()?.isDetached ? 'HEAD' : st()?.branch ?? '';

function rowMenu(row) {
  const c = caps(), remote = c.localCommits !== false;
  if (!row || row.kind === 'repo') return [{ label: 'New branch...', run: () => newBranch(null) },
    { label: 'New tag...', enabled: !!st()?.headId, run: () => newTag(null) }, remote ? '-' : null, remote ? { label: 'Fetch', run: fetchRemote } : null,
    '-', { label: 'Add remote...', run: addRemote }].filter(Boolean);
  if (row.kind === 'remoteRoot') return [remote ? { label: 'Fetch', run: fetchRemote } : null, '-',
    { label: 'Edit remote...', run: () => editRemote(row.remote) }, { label: 'Remove remote...', run: () => removeRemote(row.remote) }].filter(Boolean);
  if (row.kind === 'remotes') return [{ label: 'Add remote...', run: addRemote }];
  if (row.kind === 'remoteDef') return [{ label: 'Edit remote...', run: () => editRemote(row.remote) },
    { label: 'Remove remote...', run: () => removeRemote(row.remote) }, '-', { label: 'Copy URL', run: () => copyText(row.url) },
    remote ? { label: 'Fetch', run: fetchRemote } : null, '-', { label: 'Add remote...', run: addRemote }].filter(Boolean);
  if (row.kind !== 'ref') return [];
  const r = row.ref, name = r.name, current = currentName();
  const items = [{ label: 'Checkout', enabled: !r.isHead, run: () => checkout(r) },
    { label: 'New branch from here...', run: () => newBranch(name) },
    { label: 'New tag here...', run: () => newTag(name) },
    { label: 'Show history', run: () => showHistory(r) }];
  if (r.kind === 'tag') {
    items.push('-');
    if (remote) items.push({ label: 'Push tag', run: () => runCommand('pushTag', { name }, 'Push tag') });
    items.push({ label: 'Delete tag...', run: () => deleteRef(r) }, '-', { label: 'Copy name', run: () => copyText(name) });
    return items;
  }
  items.push('-', { label: `Merge '${name}' into '${current}'`, enabled: !r.isHead, run: () => merge(r) });
  if (c.rebase !== false) items.push({ label: `Rebase '${current}' onto '${name}'`, enabled: !r.isHead, run: () => rebase(r) });
  if (c.reset !== false) items.push({ label: `Reset '${current}' to here`, enabled: !r.isHead, items: [
    { label: 'Keep changes (mixed)', run: () => reset(name, false) },
    { label: 'Delete changes (hard)...', run: () => reset(name, true) }] });
  items.push('-');
  if (r.kind === 'branch') {
    if (remote) items.push({ label: 'Fetch', run: fetchRemote });
    items.push({ label: 'Pull', enabled: !!r.upstream && !r.isGone, run: () => pull(r) });
    if (remote) items.push({ label: 'Push', run: () => runCommand('push', { branch: name }, 'Push') }, '-',
      { label: 'Set upstream branch...', run: () => setUpstream(r) },
      { label: 'Unset upstream branch', enabled: !!r.upstream, run: () => runCommand('setUpstream', { branch: name }, 'Unset upstream') });
    items.push('-', { label: 'Rename...', run: () => rename(r) });
  }
  items.push({ label: 'Delete...', enabled: !r.isHead, run: () => deleteRef(r) }, { label: 'Copy name', run: () => copyText(name) });
  return items;
}

// ---------- Commands ----------

const fetchRemote = () => runCommand('fetch', {}, 'Fetch');
const checkout = r => runCommand('checkout', { kind: r.kind, name: r.name }, 'Checkout');
const merge = r => runCommand('merge', { name: r.name }, 'Merge');
const rebase = r => runCommand('rebase', { onto: r.name }, 'Rebase');
const pull = r => runCommand('pull', r.isHead ? {} : { branch: r.name }, 'Pull');

async function reset(target, hard) {
  if (hard && !await confirmYes('Reset and delete changes', [`Reset to '${target}' and delete all uncommitted changes? This cannot be undone.`])) return;
  await runCommand('reset', { target, hard }, 'Reset');
}

// The History pane follows Branches: the ref focused, History opened or brought forward.
function showHistory(r) {
  const row = list.rows.find(x => x.ref === r);
  if (row) list.selectOnly(row);
  focus({ kind: r.kind, name: r.name });
  toWindow({ kind: 'runAction', name: 'pane.open', params: ['history'] });
}

// New branch (GitM8's NewBranchAsync): its name, what it is based on (a ref, or the commit checked out), checked out
// at once, tracking a remote branch it is based on.
async function newBranch(basedOn) {
  const s = st();
  const names = refs().map(r => r.name);
  const start = basedOn ?? (s.isDetached || !s.branch ? s.headId : s.branch);
  if (start && !names.includes(start)) names.unshift(start);
  const remoteNames = refs().filter(r => r.kind === 'remoteBranch').map(r => r.name);
  const v = await openForm('New branch', {
    text: 'Create a new branch.', ok: 'Create',
    fields: [
      { id: 'name', label: 'Branch name', required: true },
      { id: 'base', label: 'Based on', type: 'select', options: names, value: start },
      { id: 'checkout', label: 'Checkout branch', type: 'check', value: true },
      { id: 'track', label: 'Track remote branch (when based on a remote branch)', type: 'check', value: true, enabledIf: { id: 'base', values: remoteNames } },
    ],
  });
  if (!v?.name) return;
  await runCommand('createBranch', { name: v.name, startPoint: v.base, checkout: v.checkout, track: v.track }, 'Create branch');
}

async function rename(r) {
  const v = await openForm('Rename branch', { text: `Rename branch '${r.name}'.`, ok: 'Rename',
    fields: [{ id: 'name', label: 'New name', value: r.name, required: true }] });
  if (!v?.name || v.name === r.name) return;
  await runCommand('renameBranch', { name: r.name, newName: v.name }, 'Rename branch');
}

async function newTag(target) {
  const at = target ?? st()?.headId;
  if (!at) return;
  const v = await openForm('New tag', { text: `A tag at ${target ?? `${at.slice(0, 8)} (HEAD)`}.`, ok: 'Create', fields: [
    { id: 'name', label: 'Tag name', required: true },
    { id: 'message', label: 'Message (optional; makes an annotated tag)', type: 'textarea' }] });
  if (!v?.name) return;
  await runCommand('createTag', { name: v.name, target: at, ...(v.message ? { message: v.message } : {}) }, 'Create tag');
}

// Delete: a branch (not fully merged: asked again, then forced), a remote branch from its remote, a tag (here, or here
// and on the remote).
async function deleteRef(r) {
  if (r.isHead) return status(`'${r.name}' is checked out: check out another branch first.`, true);
  if (r.kind === 'tag') {
    const how = await chooseOne('Delete tag', [`Delete tag '${r.name}'?`],
      [['local', 'Delete'], ...(caps().localCommits !== false ? [['remote', 'Delete, also from the remote']] : []), [null, 'Cancel']]);
    if (how) await runCommand('deleteTag', { name: r.name, remote: how === 'remote' }, 'Delete tag');
    return;
  }
  if (r.kind === 'remoteBranch') {
    if (await confirmYes('Delete remote branch', [`Delete branch '${r.name}' from the remote? This cannot be undone.`]))
      await runCommand('deleteBranch', { kind: r.kind, name: r.name, force: false }, 'Delete remote branch');
    return;
  }
  if (!await confirmYes('Delete branch', [`Delete local branch '${r.name}'?`])) return;
  let n = await repo('deleteBranch', { kind: r.kind, name: r.name, force: false });
  if (n?.failure === 'notMerged') {
    if (!await confirmYes('Delete branch', [`Branch '${r.name}' is not fully merged. Its commits may be lost. Delete it anyway?`])) return;
    n = await repo('deleteBranch', { kind: r.kind, name: r.name, force: true });
  }
  toWindow({ kind: 'notice', notice: n, title: 'Delete branch' });
}

// Set upstream (GitM8's SetUpstreamAsync): a pick of the remote branches, its upstream now or one of its name first.
async function setUpstream(r) {
  const options = refs().filter(x => x.kind === 'remoteBranch').map(x => x.name);
  if (!options.length) {
    toWindow({ kind: 'notice', notice: { ok: false, text: 'There are no remote branches to track. Fetch first, or push this branch.' } });
    return;
  }
  const preferred = r.upstream || options.find(o => o.endsWith(`/${r.name}`)) || options[0];
  const v = await openForm('Set upstream', { text: `The upstream of '${r.name}': where it pulls from and pushes to.`, ok: 'Set',
    fields: [{ id: 'upstream', label: 'Upstream branch', type: 'select', options, value: preferred }] });
  if (v?.upstream) await runCommand('setUpstream', { branch: r.name, upstream: v.upstream }, 'Set upstream');
}

// ---------- Remotes ----------

async function loadRemotes(force = false) {
  const names = [...new Set(refs().filter(r => r.kind === 'remoteBranch').map(r => r.name.slice(0, r.name.indexOf('/'))))].sort().join('|');
  const key = `${repoState?.root}|${names}`;
  if (!repoState || (!force && key === remotesFor)) return;
  remotesFor = key;
  const answer = await repo('remotes');
  remotes = Array.isArray(answer) ? answer : [];
  render();
}

async function addRemote() {
  const v = await openForm('Add remote', { ok: 'Add', fields: [
    { id: 'name', label: 'Name', value: remotes.length ? '' : 'origin', required: true },
    { id: 'url', label: 'URL', required: true, placeholder: 'https://...' }] });
  if (!v) return;
  await runCommand('addRemote', { name: v.name, url: v.url }, 'Add remote');
  loadRemotes(true);
}

async function editRemote(name) {
  const r = remotes.find(x => x.name === name) ?? { name, url: '' };
  const v = await openForm('Edit remote', { ok: 'Save', fields: [
    { id: 'name', label: 'Name', value: r.name, required: true },
    { id: 'url', label: 'URL', value: r.url, required: true }] });
  if (!v || (v.name === r.name && v.url === r.url)) return;
  await runCommand('editRemote', { name: r.name, newName: v.name, url: v.url }, 'Edit remote');
  loadRemotes(true);
}

async function removeRemote(name) {
  if (!await confirmYes('Remove remote', [`Remove the remote '${name}' and its remote branches? Nothing on the remote itself is deleted.`])) return;
  await runCommand('removeRemote', { name }, 'Remove remote');
  loadRemotes(true);
}

// ---------- Drawing, what the window tells ----------

function render() {
  const has = !!repoState;
  $('none').classList.toggle('ck-hidden', has);
  $('top').classList.toggle('ck-hidden', !has);
  $('list').classList.toggle('ck-hidden', !has);
  list.setRows(has ? buildRows() : []);
}

function repoChanged() {
  render();
  loadRemotes();
}

// The ribbon's Branches actions (actions.js): on the focused branch or tag, else what applies to the one checked out.
function actionAsked(id) {
  const s = st();
  if (!s) return;
  const focused = list.focused?.kind === 'ref' ? list.focused.ref : null;
  const current = refs().find(r => r.kind === 'branch' && r.isHead) ?? null;
  const need = (r, what) => r ?? void status(`Branches: focus a branch for ${what} first.`, true);
  switch (id) {
    case 'branch.new': return newBranch(focused?.name ?? null);
    case 'tag.new': return newTag(focused?.name ?? null);
    case 'branch.rename': { const r = need(focused?.kind === 'branch' ? focused : current, 'Rename'); return r && rename(r); }
    case 'branch.delete': { const r = need(focused, 'Delete'); return r && deleteRef(r); }
    case 'branch.setUpstream': { const r = need(focused?.kind === 'branch' ? focused : current, 'Set upstream'); return r && setUpstream(r); }
    case 'branch.merge': { const r = need(focused && !focused.isHead ? focused : null, 'Merge'); return r && merge(r); }
    case 'branch.rebase': { const r = need(focused && !focused.isHead ? focused : null, 'Rebase'); return r && rebase(r); }
    case 'branch.checkout': { const r = need(focused, 'Checkout'); return r && checkout(r); }
  }
  status(`Branches: ${id} is not done here.`);
}

filterBox.addEventListener('input', render);
filterBox.addEventListener('keydown', e => {
  if (e.key === 'ArrowDown') { e.preventDefault(); $('list').focus(); }
  if (e.key === 'Escape' && filterBox.value) { e.preventDefault(); filterBox.value = ''; render(); }
});
$('tools').append(smallButton('plus', 'New branch...', () => newBranch(null)));
render();
