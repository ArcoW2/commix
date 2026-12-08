'use strict';
// The Commit pane's page (docs/plans/executed/PLAN-rebuild-foldex-architecture.md 3.4; GitM8's commit details): the commit the
// pane it follows focused ({ commit: id, ... }: History, or a stash, which is a commit too), asked of the steering
// layer (repo('commit')): its subject, ID (Copy), author with e-mail, date, parents, and the rest of its message. Its
// text can be selected and copied (Ctrl+C, the right-click menu).

const box = document.getElementById('commit');
let shownId = null;   // the commit followed
let shown = null;     // its CommitDetails, once there
let asking = 0;       // the last ask; an older answer is dropped

const text = (tag, className, value) => Object.assign(document.createElement(tag), { className, textContent: value ?? '' });

function say(message) {
  shown = null;
  box.replaceChildren(text('div', 'message', message));
}

async function load() {
  if (!repoState) return say('No repository.');
  if (!shownId) return say('No commit focused.');
  const serial = ++asking;
  const d = await repo('commit', { id: shownId });
  if (serial !== asking) return;
  if (!d?.id) return say(d?.text || 'This commit is not in the repository (any more).');
  shown = d;
  toWindow({ kind: 'title', text: `Commit ${d.shortId}` });
  draw();
}

function draw() {
  const d = shown;
  if (!d) return;
  const [subject, ...rest] = (d.message ?? '').replace(/\s+$/, '').split('\n');
  const body = rest.join('\n').replace(/^\s*\n/, '');
  const facts = document.createElement('table');
  facts.className = 'commit-facts';
  const fact = (name, ...cells) => {
    const row = facts.insertRow();
    row.insertCell().textContent = name;
    row.insertCell().append(...cells);
  };
  const copyButton = Object.assign(text('button', 'link', 'Copy'), { title: 'Copy the commit ID' });
  copyButton.addEventListener('click', () => copyId());
  fact('Commit', text('span', 'mono', d.id), copyButton);
  fact('Author', `${d.author}${d.email ? ` <${d.email}>` : ''}`);
  const date = Date.parse(d.date);
  fact('Date', Number.isNaN(date) ? '' : formatDateTime(date, datePattern(paneSettings)));
  const parents = d.parents ?? [];
  if (!parents.length) fact('Parents', text('span', 'dim', 'None: the first commit'));
  else fact(parents.length > 1 ? 'Merge of' : 'Parent', ...parents.map(p => Object.assign(text('span', 'mono parent', p.slice(0, d.shortId?.length || 8)), { title: p })));
  box.replaceChildren(text('h1', 'commit-subject', subject), facts, ...(body ? [text('pre', 'commit-body', body)] : []));
}

const copy = (value, said) => {
  chrome.webview.postMessage({ op: 'copyText', text: value });
  status(said);
};
const copyId = () => shown && copy(shown.id, 'Commit ID copied.');
const selectedText = () => String(getSelection() ?? '');

// Ctrl+C: the text selected, else the commit's ID. Before pane.js, which gives Ctrl keys to the window.
box.addEventListener('keydown', e => {
  if (!(e.ctrlKey && !e.shiftKey && !e.altKey && e.code === 'KeyC')) return;
  e.preventDefault();
  if (selectedText()) copy(selectedText(), 'Copied.');
  else copyId();
});

box.addEventListener('contextmenu', e => {
  e.preventDefault();
  e.stopPropagation();   // not the floating pane's own menu (pane.js)
  if (!shown) return;
  const sel = selectedText();
  openMenu(e.clientX, e.clientY, [
    { label: 'Copy', key: 'Ctrl+C', enabled: !!sel, run: () => copy(sel, 'Copied.') },
    '-',
    { label: 'Copy commit ID', run: copyId },
    { label: 'Copy message', run: () => copy(shown.message ?? '', 'Message copied.') },
  ]);
});

// ---------- What the window tells ----------

function followed(value) {
  const id = value?.commit ?? null;
  if (id === shownId && shown) return;
  shownId = id;
  if (!id) toWindow({ kind: 'title', text: '' });
  load();
}

function repoChanged() {
  if (!repoState) {
    asking++;
    return say('No repository.');
  }
  if (shownId && !shown) load();
}

function settingsChanged() { draw(); }

say('No commit focused.');
