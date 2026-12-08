'use strict';
// What the Changes, Stashes and Branches panes share (docs/plans/executed/PLAN-rebuild-foldex-architecture.md 3.4, 3.7): a
// list of rows with a focused row and selected rows (CLAUDE.md, Words), commands with their notice, questions, and the
// input dialogs in a modal floating window of their own (branchesdialog.html). Loaded after repo.js, before the pane's
// own script.

// An element: its tag, class and text.
function el(tag, className = '', text = null) {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text !== null) e.textContent = text;
  return e;
}

// A small icon (16 x 16, drawn in the text colour): its SVG path(s).
const IconPaths = {
  plus: 'M8 3v10M3 8h10',
  minus: 'M3 8h10',
  undo: 'M5 4L2 7l3 3M2 7h7a4 4 0 0 1 0 8H7',
  box: 'M2 5h12v8H2zM1 3h14v2H1zM6 8h4',
  down: 'M4 6l4 4 4-4',
  right: 'M6 4l4 4-4 4',
  up: 'M8 13V3M4 7l4-4 4 4',
  dn: 'M8 3v10M4 9l4 4 4-4',
  close: 'M4 4l8 8M12 4l-8 8',
  merge: 'M5 2v12M5 6c0 3 6 3 6 6M11 12v2',
  check: 'M3 8l3 3 7-7',
};
function icon(name, title = '') {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('class', `ck-icon ck-icon-${name}`);
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', IconPaths[name] ?? '');
  svg.append(path);
  if (title) {
    const t = document.createElementNS('http://www.w3.org/2000/svg', 'title');
    t.textContent = title;
    svg.append(t);
  }
  return svg;
}

// A small button with an icon or a text; `run` on a click (not passed on to the row under it).
function smallButton(content, title, run, className = '') {
  const b = el('button', `ck-button ${className}`.trim());
  b.type = 'button';
  b.title = title;
  if (typeof content === 'string' && IconPaths[content]) b.append(icon(content));
  else b.textContent = content;
  b.addEventListener('mousedown', e => e.stopPropagation());
  b.addEventListener('dblclick', e => e.stopPropagation());
  b.addEventListener('click', e => {
    e.stopPropagation();
    run(e);
  });
  return b;
}

// ---------- Commands, notices, questions ----------

// A command of the repository: its notice shown (a failure in the warning colour; `title` done when it says nothing);
// the notice back.
async function runCommand(cmd, fields = {}, title = '') {
  const n = await repo(cmd, fields);
  if (n && 'ok' in n) toWindow({ kind: 'notice', notice: n, title });
  return n;
}

// A yes / no question in Commix's own window (AskForm): true for Yes.
const confirmYes = async (text, lines = []) => !!(await ask('confirm', { text, lines })).yes;
// A question with its own buttons ([[value, name], ...]; a null value is Cancel): the value chosen, or null.
const chooseOne = async (text, lines, buttons) => (await ask('choose', { text, lines, buttons })).choice ?? null;

// A menu at a place in this page (menu.js; docked, the window draws it).
const showMenu = (x, y, items) => openMenu(x, y, items.filter((item, i, all) =>
  item !== '-' || (i > 0 && i < all.length - 1 && all[i - 1] !== '-')));

const copyText = text => navigator.clipboard.writeText(text).then(() => status('Copied.'), () => status('Could not copy.', true));

// ---------- Input dialogs (plan 3.7: GitM8's FormDialog as a modal floating window) ----------

// A form in a modal window of its own (branchesdialog.html): { text, ok, fields: [{ id, label, type: 'text' |
// 'textarea' | 'select' | 'check', value, options: [value | { value, label }], placeholder, required, enabledIf:
// { id, values } }] }. The values by id, or null when cancelled. Its page talks to this one through the host (MainForm
// dialogOpen: a pane's page opened it, so its messages come here as `fromPane`); this page gives it the look and the form.
const formWindows = new Map();   // its pane id -> what it is given when ready
let formSerial = 0;
chrome.webview.addEventListener('message', e => {
  const m = e.data;
  if (m?.event !== 'fromPane' || !formWindows.has(m.pane)) return;
  const msg = m.msg ?? {};
  const send = value => chrome.webview.postMessage({ op: 'paneSend', pane: m.pane, msg: value });
  if (msg.kind === 'ready') {
    const root = document.documentElement;
    send({ kind: 'look', css: root.style.cssText, data: { ...root.dataset } });
    send({ kind: 'args', ...formWindows.get(m.pane) });
  } else if (msg.kind === 'status') status(msg.text, msg.warn);
  else if (msg.kind === 'host') ask(msg.msg?.op, msg.msg ?? {}).then(a => send({ kind: 'answer', req: msg.req, value: a }));
});
async function openForm(title, form) {
  const id = `dialog:${document.title.toLowerCase()}:${Date.now().toString(36)}:${++formSerial}`;
  formWindows.set(id, { what: 'form', form });
  try {
    const answer = await ask('dialogOpen', { pane: id, page: 'branchesdialog.html', title, modal: true });
    return answer.value ?? null;
  } finally {
    formWindows.delete(id);
  }
}

// ---------- Paths as a tree ----------

// Items with a path ("a/b/c") as folders and leaves: [{ key, name, depth, folder, item }], folders first, each level
// by name; a folder's rows follow it unless it is closed (`closed(key)`). `prefix` keeps keys apart per list.
function pathTree(items, pathOf, prefix, closed = () => false) {
  const root = { children: new Map(), items: [] };
  for (const item of items) {
    const parts = pathOf(item).split('/');
    let node = root;
    for (const part of parts.slice(0, -1)) {
      if (!node.children.has(part)) node.children.set(part, { children: new Map(), items: [] });
      node = node.children.get(part);
    }
    node.items.push({ name: parts.at(-1), item });
  }
  const byName = (a, b) => a.localeCompare(b, undefined, { sensitivity: 'base', numeric: true });
  const rows = [];
  const walk = (node, path, depth) => {
    for (const name of [...node.children.keys()].sort(byName)) {
      const key = `${prefix}/${path}${name}/`;
      const child = node.children.get(name);
      const row = { key, name, depth, folder: true, items: [] };
      rows.push(row);
      const start = rows.length;
      walk(child, `${path}${name}/`, depth + 1);
      row.items = collect(child);
      if (closed(key)) rows.splice(start);
      row.open = !closed(key);
    }
    for (const leaf of [...node.items].sort((a, b) => byName(a.name, b.name)))
      rows.push({ key: `${prefix}/${pathOf(leaf.item)}`, name: leaf.name, depth, folder: false, item: leaf.item });
  };
  const collect = node => [...node.items.map(l => l.item), ...[...node.children.values()].flatMap(collect)];
  walk(root, '', 0);
  return rows;
}

// ---------- A list of rows: the focused one and the selected ones ----------

// Rows ({ key, group, selectable, ... }) drawn by `draw(row)` into `box`. One row is focused (the cursor: its pane's
// followers show it, `onFocus`); the selected rows are what an action for several items works on (CLAUDE.md, Words).
// A click focuses and selects one row; Ctrl+click adds or takes one away, Shift+click a range; a selection stays in one
// group (a section). Up / Down, Home / End, Page Up / Down move; with Shift they select along. Enter or a double click:
// `onOpen`; a right-click, the menu key or Shift+F10: `onMenu`; Left / Right: `onSide`; other keys: `onKey`.
class RowList {
  constructor(box, { draw, onFocus = () => {}, onOpen = () => {}, onMenu = () => {}, onSide = () => false, onKey = () => false, multi = true }) {
    Object.assign(this, { box, draw, onFocus, onOpen, onMenu, onSide, onKey, multi });
    this.rows = [];
    this.focusKey = null;
    this.anchorKey = null;
    this.selected = new Set();
    this.elements = new Map();
    box.tabIndex = 0;
    box.classList.add('ck-list');
    box.addEventListener('mousedown', e => this.press(e));
    box.addEventListener('dblclick', e => {
      const row = this.rowAt(e.target);
      if (row && e.button === 0) this.onOpen(row, e);
    });
    box.addEventListener('contextmenu', e => {
      if (e.target.closest('input, textarea')) return;
      e.preventDefault();
      e.stopPropagation();
      const row = this.rowAt(e.target);
      if (row && !this.selected.has(row.key)) this.selectOnly(row);
      else if (row) this.setFocus(row.key);
      this.onMenu(row ?? null, e.clientX, e.clientY);
    });
    box.addEventListener('keydown', e => this.key(e));
  }

  rowAt(target) {
    const r = target.closest?.('[data-key]');
    return r && this.box.contains(r) ? this.rows.find(x => x.key === r.dataset.key) ?? null : null;
  }

  get focused() { return this.rows.find(r => r.key === this.focusKey) ?? null; }
  selectedRows() { return this.rows.filter(r => this.selected.has(r.key)); }

  // New rows: the focus and selection kept by key; a focused row gone, the one now at its place is focused.
  setRows(rows) {
    const oldIndex = this.rows.findIndex(r => r.key === this.focusKey);
    this.rows = rows;
    const keys = new Set(rows.map(r => r.key));
    for (const k of [...this.selected]) if (!keys.has(k)) this.selected.delete(k);
    const scroll = this.box.scrollTop;
    this.elements = new Map();
    this.box.replaceChildren(...rows.map((row, i) => {
      const e = this.draw(row, i);
      e.dataset.key = row.key;
      e.classList.add('row');
      this.elements.set(row.key, e);
      return e;
    }));
    this.box.scrollTop = scroll;
    if (this.focusKey !== null && !keys.has(this.focusKey)) {
      const from = Math.min(Math.max(oldIndex, 0), rows.length - 1), can = r => r && r.selectable !== false;
      const pick = rows.slice(from).find(can) ?? rows.slice(0, from).reverse().find(can);
      this.focusKey = null;
      if (pick) this.selectOnly(pick, false);
      else this.onFocus(null);
    }
    this.paint();
  }

  paint() {
    for (const [key, e] of this.elements) {
      e.classList.toggle('selected', this.selected.has(key));
      e.classList.toggle('focused', key === this.focusKey);
    }
  }

  setFocus(key, scroll = true) {
    const changed = key !== this.focusKey;
    this.focusKey = key;
    this.paint();
    if (scroll) this.elements.get(key)?.scrollIntoView({ block: 'nearest' });
    if (changed) this.onFocus(this.focused);
  }

  selectOnly(row, scroll = true) {
    this.selected = new Set(row.selectable === false ? [] : [row.key]);
    this.anchorKey = row.key;
    this.setFocus(row.key, scroll);
  }

  // From the anchor to `row`, in the anchor's group.
  selectRange(row) {
    const anchor = this.rows.find(r => r.key === this.anchorKey);
    if (!anchor || anchor.group !== row.group || !this.multi) return this.selectOnly(row);
    const a = this.rows.indexOf(anchor), b = this.rows.indexOf(row);
    this.selected = new Set(this.rows.slice(Math.min(a, b), Math.max(a, b) + 1)
      .filter(r => r.group === row.group && r.selectable !== false).map(r => r.key));
    this.setFocus(row.key);
  }

  toggle(row) {
    if (row.selectable === false) return this.setFocus(row.key);
    const other = this.selectedRows().some(r => r.group !== row.group);
    if (other || !this.multi) this.selected = new Set();
    if (this.selected.has(row.key)) this.selected.delete(row.key);
    else this.selected.add(row.key);
    this.anchorKey = row.key;
    this.setFocus(row.key);
  }

  press(e) {
    if (e.target.closest('button, input, textarea, select')) return;
    const row = this.rowAt(e.target);
    if (!row || e.button !== 0) return;
    if (e.shiftKey) this.selectRange(row);
    else if (e.ctrlKey) this.toggle(row);
    else this.selectOnly(row);
  }

  // The visible rows a page holds (for Page Up / Down).
  pageSize() {
    const first = this.elements.values().next().value;
    return Math.max(1, Math.floor(this.box.clientHeight / Math.max(1, first?.offsetHeight ?? 20)) - 1);
  }

  key(e) {
    if (e.target !== this.box) return;
    const rows = this.rows, at = rows.findIndex(r => r.key === this.focusKey);
    const move = to => {
      const row = rows[Math.max(0, Math.min(rows.length - 1, to))];
      if (!row) return;
      e.preventDefault();
      if (e.shiftKey) this.selectRange(row);
      else if (e.ctrlKey) this.setFocus(row.key);
      else this.selectOnly(row);
    };
    switch (e.key) {
      case 'ArrowDown': return move(at + 1);
      case 'ArrowUp': return move(at < 0 ? 0 : at - 1);
      case 'Home': return move(0);
      case 'End': return move(rows.length - 1);
      case 'PageDown': return move(at + this.pageSize());
      case 'PageUp': return move(at - this.pageSize());
      case ' ':
        if (!this.focused) return;
        e.preventDefault();
        return e.ctrlKey ? this.toggle(this.focused) : this.selectOnly(this.focused);
      case 'Enter':
        if (!this.focused || e.ctrlKey || e.altKey) return;
        e.preventDefault();
        return this.onOpen(this.focused, e);
      case 'ArrowLeft': case 'ArrowRight':
        if (this.focused && this.onSide(this.focused, e.key === 'ArrowRight')) e.preventDefault();
        return;
      case 'ContextMenu': case 'F10':
        if (e.key === 'F10' && !e.shiftKey) break;
        e.preventDefault();
        e.stopPropagation();
        {
          const r = (this.elements.get(this.focusKey) ?? this.box).getBoundingClientRect();
          this.onMenu(this.focused, r.left + 24, r.top + Math.min(r.height, 20));
        }
        return;
      case 'a': case 'A':
        if (!e.ctrlKey || e.shiftKey || e.altKey || !this.multi) break;
        e.preventDefault();
        {
          const group = this.focused?.group;
          this.selected = new Set(rows.filter(r => r.group === group && r.selectable !== false).map(r => r.key));
          this.paint();
        }
        return;
    }
    if (this.onKey(e, this.focused)) e.preventDefault();
  }
}
