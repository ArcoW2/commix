'use strict';
// A question of the History pane in a modal window of its own (historyask.html; as dialogpage.js shows its dialogs):
// the History page opens it (MainForm dialogOpen) and, when it is ready, sends the window's look and what to ask
// ({ kind: 'args', title, fields: [{ name, label, type: 'text' | 'check', value, required }] }). Its answer: the
// values by name, or null for Cancel or Esc. The window takes the dialog's size.

const askDone = value => toWindow({ kind: 'done', value: value ?? null });

function askFit() {
  const d = document.querySelector('dialog[open]');
  if (d) toWindow({ kind: 'size', w: d.offsetWidth, h: d.offsetHeight, resizable: false });
}

paneHandlers.args = ({ title, fields }) => {
  const dialog = document.createElement('dialog');
  dialog.className = 'ask inline';
  const form = Object.assign(document.createElement('form'), { method: 'dialog' });
  form.append(Object.assign(document.createElement('strong'), { textContent: title }));
  const boxes = new Map();
  for (const f of fields ?? []) {
    if (f.type === 'check') {
      const label = document.createElement('label');
      const box = Object.assign(document.createElement('input'), { type: 'checkbox', checked: !!f.value });
      label.append(box, ` ${f.label}`);
      form.append(label);
      boxes.set(f.name, box);
    } else {
      const box = Object.assign(document.createElement('input'), { type: 'text', value: f.value ?? '', spellcheck: false, required: !!f.required });
      form.append(Object.assign(document.createElement('label'), { textContent: f.label }), box);
      boxes.set(f.name, box);
    }
  }
  const buttons = Object.assign(document.createElement('div'), { className: 'ask-buttons' });
  buttons.append(Object.assign(document.createElement('button'), { value: 'ok', textContent: 'OK' }),
    Object.assign(document.createElement('button'), { value: 'cancel', textContent: 'Cancel', formNoValidate: true }));
  form.append(buttons);
  // Enter in a box or OK: the answer; Cancel: none.
  form.addEventListener('submit', e => {
    e.preventDefault();
    dialog.close(e.submitter?.value === 'cancel' ? 'cancel' : 'ok');
  });
  dialog.append(form);
  document.body.append(dialog);
  dialog.show();
  askFit();
  new ResizeObserver(askFit).observe(dialog);
  dialog.querySelector('input[type=text]')?.focus();
  dialog.addEventListener('close', () => {
    if (dialog.returnValue !== 'ok') return askDone(null);
    askDone(Object.fromEntries([...boxes].map(([name, box]) => [name, box.type === 'checkbox' ? box.checked : box.value])));
  });
};

addEventListener('keydown', e => {
  if (e.key !== 'Escape' || e.defaultPrevented) return;
  e.preventDefault();
  document.querySelector('dialog[open]')?.close('cancel');
});
