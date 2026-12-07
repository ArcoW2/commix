'use strict';
// A modal floating window's page (Foldex's plan 14 3.7): a dialog of the window's page in a window
// of its own (PaneForm, modal), so it can be moved anywhere and what it covers seen. The dialog's own code runs here
// (About, a text asked, Customize the ribbon), with what it needs from the window's page as it was when it opened (`args`).
// What that code asks of the host or tells the page goes through the window's page (askHost, post, status: the same
// names as there), which answers. The window takes the dialog's size; its answer (`done`) closes it.
// Loaded after pane.js, before the dialogs' own files.

const views = new Map();   // no panes here (code shared with the window's page looks at them)
const same = (a, b) => a != null && b != null && a.toLowerCase() === b.toLowerCase();
const activeView = () => null;
const paneOfKind = () => null;
const ribbonRefresh = () => {};

// The host, through the window's page: a request and its answer.
let dialogReq = 0;
const dialogAnswers = new Map();
function askHost(msg) {
  const req = ++dialogReq;
  toWindow({ kind: 'host', req, msg });
  return new Promise(resolve => dialogAnswers.set(req, resolve));
}
paneHandlers.answer = m => { dialogAnswers.get(m.req)?.(m.value ?? {}); dialogAnswers.delete(m.req); };
// The window's page itself (its dialogWindow's `calls`): a change made there, what only it knows.
function askWindow(msg) {
  const req = ++dialogReq;
  toWindow({ kind: 'call', req, msg });
  return new Promise(resolve => dialogAnswers.set(req, resolve));
}
const post = msg => toWindow({ kind: 'post', msg });
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });   // as app.js
const status = (text, warn = false) => toWindow({ kind: 'status', text, warn });
const askYes = async (title, lines = []) => !!(await askHost({ op: 'confirm', text: title, lines })).yes;

// The dialog shown: the first one fills the window (shown in place, not modal over a page: the window itself is the
// modal one); one it opens itself is modal inside it, as over the page. Esc cancels the first one (a dialog shown in
// place does not close on Esc by itself).
const showModalOver = HTMLDialogElement.prototype.showModal;
HTMLDialogElement.prototype.showModal = function () {
  if (document.querySelector('dialog.inline[open]')) return showModalOver.call(this);
  this.classList.add('inline');
  this.show();
  fitWindow();
};
addEventListener('keydown', e => {
  if (e.key !== 'Escape' || e.defaultPrevented) return;
  const open = [...document.querySelectorAll('dialog[open]')];
  if (open.length === 1 && open[0].classList.contains('inline')) {
    e.preventDefault();
    open[0].close('cancel');
  }
});

// The window as large as what is open: the dialog, and one opened over it. A dialog marked `resizable` (Select
// one): its own size once, then the window is yours to resize and the dialog fills it (dialog.css .fills).
function fitWindow() {
  const resizable = document.querySelector('dialog.inline.resizable[open]');
  if (resizable?.classList.contains('fills')) return;
  let w = 0, h = 0;
  for (const d of document.querySelectorAll('dialog[open]')) {
    const inline = d.classList.contains('inline');
    w = Math.max(w, inline ? d.offsetWidth : d.offsetWidth + 32);
    h = Math.max(h, inline ? d.offsetHeight : d.offsetHeight + 32);
  }
  if (!w || !h) return;
  toWindow({ kind: 'size', w, h, resizable: !!resizable });
  resizable?.classList.add('fills');
}
new ResizeObserver(fitWindow).observe(document.documentElement);
new MutationObserver(() => requestAnimationFrame(fitWindow)).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['open'] });

const done = value => toWindow({ kind: 'done', value: value ?? null });

// A name asked (projectmenu.js askText in the window's page): its title, a text box, OK and Cancel. The text, or null.
function askTextHere(title, value = '', placeholder = '', select = null) {
  const dialog = document.createElement('dialog');
  dialog.className = 'ask';
  const form = document.createElement('form');
  form.method = 'dialog';
  const box = Object.assign(document.createElement('input'), { value, placeholder, spellcheck: false });
  const buttons = document.createElement('div');
  buttons.className = 'ask-buttons';
  buttons.append(Object.assign(document.createElement('button'), { value: 'ok', textContent: 'OK' }),
    Object.assign(document.createElement('button'), { value: 'cancel', textContent: 'Cancel', formNoValidate: true }));
  form.append(Object.assign(document.createElement('label'), { textContent: title }), box, buttons);
  dialog.append(form);
  document.body.append(dialog);
  dialog.showModal();
  if (select) {
    box.focus();
    box.setSelectionRange(...select);
  } else box.select();
  return new Promise(resolve => dialog.addEventListener('close', () => resolve(dialog.returnValue === 'ok' ? box.value.trim() : null), { once: true }));
}
const askText = askTextHere;   // a name asked over a dialog here (Customize's New tab, ...)

// About (as LexPen's About, its mm-about parts): what Commix is, by whom, a coffee for him, whose idea it was, this build
// and what it runs on. OK closes it.
function aboutHere(info) {
  const text = (tag, className, value) => Object.assign(document.createElement(tag), { className, textContent: value });
  const dialog = document.createElement('dialog');
  dialog.className = 'about';
  const coffee = text('p', 'about-coffee', '');
  coffee.append(Object.assign(document.createElement('a'), { href: 'https://ko-fi.com/arcowitter', target: '_blank', textContent: 'Buy me a coffee' }));
  const by = text('p', 'about-by', '');
  by.append(Object.assign(document.createElement('em'), { textContent: 'Inspired by an idea from Reinier.' }));
  const built = info.built ? new Date(info.built).toLocaleString() : 'unknown';
  const table = document.createElement('table');
  const section = (title, rows) => {
    const head = table.insertRow();
    head.append(Object.assign(document.createElement('th'), { colSpan: 2, textContent: title }));
    for (const [name, value] of rows) {
      const row = table.insertRow();
      row.insertCell().textContent = name;
      row.insertCell().textContent = value ?? '';
    }
  };
  section('Needed to run (installed)', [['Windows 10 or 11, x64', info.os], ['.NET 10 Desktop Runtime', info.dotnet],
    ['Microsoft Edge WebView2 Runtime', info.webView2]]);
  section('Included', [['WebView2 SDK', info.webView2Sdk]]);
  const form = Object.assign(document.createElement('form'), { method: 'dialog' });
  const buttons = Object.assign(document.createElement('div'), { className: 'ask-buttons' });
  buttons.append(Object.assign(document.createElement('button'), { value: 'ok', textContent: 'OK' }));
  form.append(buttons);
  dialog.append(text('h1', '', 'Commix'), text('p', 'about-line', 'A Git client for Windows.'),
    text('p', 'about-created', 'Created by Arco Witter'), coffee, by,
    text('p', 'about-version', `Version ${info.version}${info.commit ? ` (${info.commit})` : ''}, built ${built}`), table, form);
  document.body.append(dialog);
  dialog.showModal();
  form.querySelector('button').focus();
  return new Promise(resolve => dialog.addEventListener('close', () => resolve(null), { once: true }));
}

// Customize the ribbon (ribbon.js rbCustomize; Foldex's plan 19 3.9; as LexPen's): at
// the left every action by group with a search, at the right the ribbon as lines. Each change is the window's page's
// (askWindow: its rbcDo), which answers with the lines now and the one to choose; the line chosen is outlined on the
// ribbon. Enter or a double click in the left list adds the action after the line chosen at the right; Del removes the
// line; Alt+Up / Alt+Down move it; Ctrl+Z takes the last change back; Esc closes.
function customizeHere(a) {
  let lines = a.lines;
  const dialog = document.createElement('dialog');
  dialog.className = 'ask rb-customize';
  dialog.innerHTML = `<div class="rbc-lists">
      <div class="rbc-side"><input class="rbc-search" type="text" spellcheck="false" placeholder="Search an action">
        <select class="rbc-actions" size="20"></select></div>
      <div class="rbc-mid"><button data-rbc="add" title="After the line chosen at the right (Enter in the left list)">Add &gt;</button></div>
      <div class="rbc-side"><select class="rbc-ribbon" size="21"></select></div>
      <div class="rbc-buttons">
        <button data-rbc="up" title="Alt+Up">Up</button><button data-rbc="down" title="Alt+Down">Down</button>
        <button data-rbc="remove" title="Del">Remove</button><hr>
        <button data-rbc="size">Large / small</button><button data-rbc="stack">Stacked</button>
        <button data-rbc="dropDown" title="A button or corner whose action has a list and a window: that list under it, or its window">Drop-down</button>
        <button data-rbc="divider">Divider</button><button data-rbc="rename" title="A tab, a group, or a button (its label)">Rename...</button><hr>
        <button data-rbc="newTab">New tab...</button><button data-rbc="newGroup">New group...</button><hr>
        <button data-rbc="reset">Reset</button><button data-rbc="close">Close</button></div>
    </div>`;
  const $q = s => dialog.querySelector(s), search = $q('.rbc-search'), actionList = $q('.rbc-actions'), list = $q('.rbc-ribbon');
  const fillActions = () => {
    const q = search.value.trim().toLowerCase();
    actionList.replaceChildren(...a.actions.map(([label, rows]) => {
      const shown = rows.filter(r => !q || `${r.title} ${r.call[0]}`.toLowerCase().includes(q));
      if (!shown.length) return null;
      const group = Object.assign(document.createElement('optgroup'), { label });
      group.append(...shown.map(r => Object.assign(document.createElement('option'), { value: JSON.stringify(r.call), textContent: r.title })));
      return group;
    }).filter(Boolean));
    actionList.selectedIndex = 0;
  };
  const fillLines = select => {
    list.replaceChildren(...lines.map((l, n) => Object.assign(document.createElement('option'), { value: n, className: `rbc-${l.kind}`, textContent: l.text })));
    list.selectedIndex = Math.max(0, Math.min(select, lines.length - 1));
  };
  const took = r => { if (r?.lines) { lines = r.lines; fillLines(r.select); } };
  const run = async what => {
    if (what === 'close') return dialog.close();
    const line = lines[list.selectedIndex];
    let name;
    if (what === 'newTab') name = await askTextHere('New tab', '', 'Its name');
    else if (what === 'newGroup') name = await askTextHere('New group', '', 'Its name');
    else if (what === 'rename') {
      if (!['tab', 'group', 'item'].includes(line?.kind)) return;
      name = await askTextHere(line.kind === 'item' ? 'Label (empty: the action\'s title; \\n: a line break)' : line.kind === 'tab' ? 'Tab name' : 'Group name',
        line.name ?? '', line.title ?? 'Its name');
    }
    if (name === null) return;
    const call = what === 'add' && actionList.value ? JSON.parse(actionList.value) : undefined;
    took(await askWindow({ op: what, line: list.selectedIndex, call, name }));
    if (what === 'add') actionList.focus();
  };
  search.addEventListener('input', fillActions);
  search.addEventListener('keydown', e => { if (e.key === 'ArrowDown') { e.preventDefault(); actionList.focus(); } });
  actionList.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); run('add'); } });
  actionList.addEventListener('dblclick', () => run('add'));
  list.addEventListener('keydown', e => {
    if (e.key === 'Delete') { e.preventDefault(); run('remove'); }
    else if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) { e.preventDefault(); run(e.key === 'ArrowUp' ? 'up' : 'down'); }
  });
  list.addEventListener('change', () => askWindow({ op: 'show', line: list.selectedIndex }));
  dialog.addEventListener('keydown', e => {
    if (e.ctrlKey && !e.shiftKey && !e.altKey && e.code === 'KeyZ' && !e.target.matches('input')) { e.preventDefault(); run('undo'); }
  });
  dialog.addEventListener('click', e => { const b = e.target.closest('[data-rbc]'); if (b) run(b.dataset.rbc); });
  // The ribbon changed meanwhile (Ctrl+Z, Reset, another window): its lines again, the same one chosen.
  paneHandlers.rbcLines = m => { lines = m.lines; fillLines(list.selectedIndex); };
  document.body.append(dialog);
  fillActions();
  fillLines(0);
  dialog.showModal();
  askWindow({ op: 'show', line: 0 });
  search.focus();
  return new Promise(resolve => dialog.addEventListener('close', () => resolve(null), { once: true }));
}

// What to show, from the window's page: which dialog, and what it needs.
paneHandlers.args = async m => {
  if (m.what === 'customize') return done(await customizeHere(m));
  if (m.what === 'about') return done(await aboutHere(m.info ?? {}));
  if (m.what === 'askText') return done(await askTextHere(m.title, m.value, m.placeholder, m.select));
  done(null);
};
