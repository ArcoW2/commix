'use strict';
// The Commit files pane's page (docs/plans/executed/PLAN-rebuild-foldex-architecture.md 3.4; GitM8's commit details, its
// changes): the files the commit the pane follows changed against its first parent ({ commit: id, ... }: History's
// focused commit, or a stash, which is a commit too). A row per file: the kind of change in the theme's colour for it,
// the name, the folder, the path before a rename. The focused file goes to the Diff pane as { source: DiffSource }:
// { path, oldPath, commitId, parentId } (the first parent; null for the first commit). Each commit's focused file is
// kept, so it is focused again when that commit comes again.

const listBox = document.getElementById('files-list'), headBox = document.getElementById('files-head');
const messageBox = document.getElementById('files-message');

let shownId = null;    // the commit followed
let shown = null;      // its CommitDetails
let asking = 0;        // the last ask; an older answer is dropped
const lastFile = new Map();   // commit id -> the path focused there (the latest few)

const KindLetter = { added: 'A', modified: 'M', deleted: 'D', renamed: 'R', copied: 'C', typeChanged: 'T', conflicted: 'U', untracked: '?' };
const KindName = { added: 'Added', modified: 'Modified', deleted: 'Deleted', renamed: 'Renamed', copied: 'Copied',
  typeChanged: 'Type changed', conflicted: 'Conflicted', untracked: 'Untracked' };

const files = () => shown?.files ?? [];

const list = new HistoryList(listBox, {
  render: i => renderFile(files()[i]),
  focused: i => fileFocused(files()[i]),
  menu: (i, x, y) => fileMenu(files()[i], x, y),
  key: e => {
    if (!(e.ctrlKey && !e.shiftKey && !e.altKey && e.code === 'KeyC')) return false;
    const f = files()[list.focus];
    if (f) copyPath(f.path);
    e.preventDefault();
    return true;
  },
});

function renderFile(f) {
  const row = el('div', 'file');
  const at = f.path.lastIndexOf('/');
  row.append(Object.assign(el('span', `kind ${f.kind}`, KindLetter[f.kind] ?? '?'), { title: KindName[f.kind] ?? f.kind }),
    el('span', 'name', f.path.slice(at + 1)));
  if (at > 0) row.append(el('span', 'folder dim', f.path.slice(0, at)));
  if (f.oldPath && f.oldPath !== f.path) row.append(el('span', 'from dim', `from ${f.oldPath}`));
  row.title = f.oldPath && f.oldPath !== f.path ? `${f.oldPath} -> ${f.path}` : f.path;
  return row;
}

// The focused file to the Diff pane.
let focusTimer = 0;
function fileFocused(f) {
  if (!f || !shown) return;
  lastFile.set(shown.id, f.path);
  if (lastFile.size > 50) lastFile.delete(lastFile.keys().next().value);
  const source = { path: f.path, oldPath: f.oldPath ?? null, commitId: shown.id, parentId: shown.parents?.[0] ?? null };
  clearTimeout(focusTimer);
  focusTimer = setTimeout(() => focus({ source }), 30);
}

function copyPath(path) {
  copyText(path);
  status('Path copied.');
}

function fileMenu(f, x, y) {
  openMenu(x, y, [{ label: 'Copy path', key: 'Ctrl+C', run: () => copyPath(f.path) }]);
}

function say(text) {
  messageBox.textContent = text;
  messageBox.hidden = !text;
}

// No files to show: the list empty, the Diff told there is no file.
function clear(text, tellDiff = true) {
  shown = null;
  headBox.textContent = '';
  list.count = 0;
  list.focus = -1;
  list.draw();
  say(text);
  if (tellDiff) focus({ source: null });
}

async function load() {
  if (!repoState) return clear('No repository.', false);
  if (!shownId) return clear('No commit focused.');
  const serial = ++asking;
  const d = await repo('commit', { id: shownId });
  if (serial !== asking) return;
  if (!d?.id) return clear(d?.text || 'This commit is not in the repository (any more).');
  shown = d;
  const n = d.files?.length ?? 0;
  headBox.textContent = `${d.shortId}: ${n} ${n === 1 ? 'file' : 'files'} changed${(d.parents?.length ?? 0) > 1 ? ' (against the first parent)' : ''}`;
  headBox.title = headBox.textContent;
  say(n ? '' : 'This commit changes no files.');
  list.count = n;
  const keep = lastFile.get(d.id);
  const at = Math.max(0, keep ? d.files.findIndex(f => f.path === keep) : 0);
  list.focus = -1;
  listBox.scrollTop = 0;
  if (n) list.focusAt(at, 'code');
  else {
    list.draw();
    focus({ source: null });
  }
}

// ---------- What the window tells ----------

function followed(value) {
  const id = value?.commit ?? null;
  if (id === shownId && shown) return;
  shownId = id;
  load();
}

function repoChanged() {
  if (!repoState) {
    asking++;
    shownId = null;
    return clear('No repository.', false);
  }
  if (shownId && !shown) load();
}

clear('No commit focused.', false);
