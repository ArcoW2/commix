'use strict';
// Link work items (docs/plans/executed/PLAN-rebuild-foldex-architecture.md 3.7; GitM8's WorkItemPickerDialog) in a modal
// window of its own, opened by New pull request (pullrequestdialog.js) or the Changes pane (Link work items). The work
// items assigned to you (myWorkItems), or a search (searchWorkItems: a title's text, or a number or #id for that one);
// a newer search wins. Pick one or more (Ctrl or Shift for more); OK, Enter or a double click answers with them,
// [{ id, title }] by id; Cancel or Esc with null. Ids typed while the hosting service cannot be asked are offered as
// they are, so work items can still be linked to a commit without it.

paneHandlers.args = () => {
  let serial = 0;
  const dialog = el('dialog', 'ask pr-picker resizable');
  const form = Object.assign(el('form'), { method: 'dialog' });
  const label = el('label', 'pr-field');
  const search = Object.assign(el('input'), { spellcheck: false, placeholder: 'A title\'s text, or an id' });
  const go = Object.assign(el('button', 'pr-dialog-button', 'Search'), { type: 'button' });
  const searchLine = el('div', 'pr-line');
  searchLine.append(search, go);
  label.append(document.createTextNode('Search by id or title (empty: the work items assigned to you)'), searchLine);
  const box = el('div', 'pr-items');
  const line = el('div', 'pr-status');
  const buttons = el('div', 'ask-buttons');
  const ok = Object.assign(el('button', '', 'OK'), { value: 'ok', type: 'button', disabled: true });
  const cancel = Object.assign(el('button', '', 'Cancel'), { value: 'cancel', type: 'button' });
  buttons.append(ok, cancel);
  form.append(label, box, line, buttons);
  dialog.append(form);

  const say = (text, warn = false) => {
    line.textContent = text;
    line.classList.toggle('warn', warn);
  };
  const picked = () => list.selectedRows().filter(r => r.item).map(r => ({ id: r.item.id, title: r.item.title ?? '' })).sort((a, b) => a.id - b.id);
  const answer = () => {
    const items = picked();
    if (items.length) prDone(items);
  };
  const list = new RowList(box, {
    draw: row => {
      const e = el('div');
      if (row.kind === 'empty') {
        e.classList.add('ck-hint');
        e.textContent = row.text;
        return e;
      }
      const w = row.item;
      e.append(el('span', 'ck-id pr-id', String(w.id)), el('span', 'ck-name', w.title || '(not looked up)'));
      const kind = [w.type, w.state].filter(Boolean).join(' - ');
      if (kind) e.append(el('span', 'ck-detail', kind));
      e.title = w.title ? `${w.id} ${w.title}${kind ? `\n${kind}` : ''}` : String(w.id);
      return e;
    },
    onFocus: () => { ok.disabled = !picked().length; },
    onOpen: () => answer(),
  });
  // A selection by Ctrl+click or Shift does not always move the focus: OK follows every press and key.
  box.addEventListener('mouseup', () => { ok.disabled = !picked().length; });
  box.addEventListener('keyup', () => { ok.disabled = !picked().length; });

  // Ids only ("123", "#123 456"): those ids.
  const idsIn = text => /^(#?\d+[\s,;]*)+$/.test(text) ? [...new Set(text.match(/\d+/g).map(Number))].filter(n => n > 0) : [];

  async function load() {
    const me = ++serial, text = search.value.trim();
    say('Loading...');
    ok.disabled = true;
    list.setRows([]);
    const a = text ? await repo('searchWorkItems', { text }) : await repo('myWorkItems');
    if (me !== serial) return;
    const error = prError(a);
    let items = error ? [] : Array.isArray(a) ? a : [];
    const typed = idsIn(text).filter(id => !items.some(w => w.id === id));
    if (error && typed.length) items = typed.map(id => ({ id, title: '', type: '', state: '' }));
    const rows = items.map(w => ({ key: String(w.id), group: 'items', item: w }));
    if (!rows.length && !error) rows.push({ key: 'empty', kind: 'empty', selectable: false, text: 'No work items found.' });
    list.setRows(rows);
    if (rows[0]?.item) list.selectOnly(rows[0], false);
    ok.disabled = !picked().length;
    if (error) say(typed.length ? `${error}\nThe ids typed can be linked as they are.` : error, true);
    else say(items.length ? 'Use Ctrl or Shift to select more than one.' : '');
  }

  go.addEventListener('click', load);
  search.addEventListener('keydown', e => {
    if (e.key === 'Enter' && !e.ctrlKey && !e.altKey) {
      e.preventDefault();
      load();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      box.focus();
    }
  });
  ok.addEventListener('click', answer);
  cancel.addEventListener('click', () => prDone(null));
  form.addEventListener('submit', e => e.preventDefault());
  // Ctrl+Enter answers from anywhere.
  form.addEventListener('keydown', e => {
    if (e.key === 'Enter' && e.ctrlKey && !e.altKey) {
      e.preventDefault();
      answer();
    }
  });

  prShowDialog(dialog);
  search.focus();
  load();
};

addEventListener('keydown', e => {
  if (e.key !== 'Escape' || e.defaultPrevented) return;
  e.preventDefault();
  prDone(null);
});
