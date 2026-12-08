'use strict';
// The Stashes pane (docs/plans/executed/PLAN-rebuild-foldex-architecture.md 3.4; GitM8's Stashes in Git Changes,
// MainWindow.Changes.cs): Stash all, keeping what is staged, or including untracked files, with the message in this
// pane's own field (GitM8 took the commit message box's text); the stashes, newest first, each its name and message.
// The focused stash goes to the panes that follow ({ commit: its commit id }: a Commit files pane shows its files);
// Apply, Pop and Drop (asked first) work on it. Hidden without the stash capability.

const $ = id => document.getElementById(id);
const messageBox = $('message');
const caps = () => repoState?.capabilities ?? {};
const stashes = () => repoState?.stashes ?? [];

const list = new RowList($('list'), {
  multi: false,
  draw: row => {
    const e = el('div');
    if (row.kind === 'empty') {
      e.classList.add('ck-hint');
      e.textContent = 'There are no stashes.';
      return e;
    }
    const s = row.stash;
    e.append(el('span', 'ck-dim', s.name), el('span', 'ck-name', s.message));
    e.title = `${s.name}: ${s.message}`;
    return e;
  },
  onFocus: row => {
    if (row?.stash) focus({ commit: row.stash.commitId });
    drawButtons();
  },
  onMenu: (row, x, y) => {
    if (!row?.stash) return showMenu(x, y, stashItems());
    showMenu(x, y, [
      { label: 'Apply', run: () => apply(row.stash) },
      { label: 'Pop', run: () => pop(row.stash) },
      { label: 'Drop...', run: () => drop(row.stash) },
      '-',
      { label: 'Copy message', run: () => copyText(row.stash.message) },
      '-', ...stashItems(),
    ]);
  },
  onKey: (e, row) => {
    if (e.key === 'Delete' && row?.stash && !e.ctrlKey && !e.altKey) {
      drop(row.stash);
      return true;
    }
    return false;
  },
});

const focusedStash = () => list.focused?.stash ?? null;

// ---------- Commands ----------

const stashItems = () => [
  { label: 'Stash all', run: () => stash('all') },
  { label: 'Stash all and keep staged', enabled: caps().stagingArea !== false, run: () => stash('keepStaged') },
  { label: 'Stash all including untracked', run: () => stash('includeUntracked') },
];

async function stash(mode) {
  const message = messageBox.value.trim();
  const n = await runCommand('stash', { mode, ...(message ? { message } : {}) }, 'Stash');
  if (n?.ok) messageBox.value = '';
}
const apply = s => s && runCommand('applyStash', { name: s.name }, 'Apply stash');
const pop = s => s && runCommand('popStash', { name: s.name }, 'Pop stash');
async function drop(s) {
  if (!s || !await confirmYes('Drop stash', [`Delete ${s.name} (${s.message})? This cannot be undone.`])) return;
  await runCommand('dropStash', { name: s.name }, 'Drop stash');
}

// ---------- Drawing ----------

function drawButtons() {
  const s = focusedStash();
  for (const id of ['apply', 'pop', 'drop']) $(id).disabled = !s;
}

function render() {
  const has = !!repoState, can = has && caps().stash !== false;
  $('none').textContent = has ? 'This repository has no stash.' : 'No repository.';
  $('none').classList.toggle('ck-hidden', can);
  $('top').classList.toggle('ck-hidden', !can);
  $('list').classList.toggle('ck-hidden', !can);
  const rows = can ? stashes().map(s => ({ key: s.name + '\n' + s.commitId, group: 'stashes', stash: s })) : [];
  if (can && !rows.length) rows.push({ key: 'empty', kind: 'empty', selectable: false });
  list.setRows(rows);
  drawButtons();
}

function repoChanged() { render(); }

function actionAsked(id) {
  switch (id) {
    case 'stash.save': return stash('all');
    case 'stash.keepStaged': return stash('keepStaged');
    case 'stash.includeUntracked': return stash('includeUntracked');
    case 'stash.apply': return apply(focusedStash());
    case 'stash.pop': return pop(focusedStash());
    case 'stash.drop': return drop(focusedStash());
  }
  status(`Stashes: ${id} is not done here.`);
}

messageBox.addEventListener('keydown', e => {
  if (e.key === 'Enter' && !e.shiftKey && !e.altKey) {
    e.preventDefault();
    stash('all');
  }
});
$('stash').addEventListener('click', () => stash('all'));
$('stashMenu').append(icon('down'));
$('stashMenu').addEventListener('click', () => {
  const r = $('stashMenu').getBoundingClientRect();
  showMenu(r.left, r.bottom, stashItems());
});
$('apply').addEventListener('click', () => apply(focusedStash()));
$('pop').addEventListener('click', () => pop(focusedStash()));
$('drop').addEventListener('click', () => drop(focusedStash()));
render();
