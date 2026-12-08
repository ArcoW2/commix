'use strict';
// The input dialogs of the Branches, Changes and Stashes panes (docs/plans/executed/PLAN-rebuild-foldex-architecture.md 3.7;
// GitM8's FormDialog): a form described by the pane's page (changeskit.js openForm), shown in this modal floating
// window. OK (or Enter in a text box) answers with the values by id; Cancel or Esc with null. Loaded after
// dialogpage.js, whose `args` handler this one takes over for a form (the others stay its own).

const dialogArgs = paneHandlers.args;
paneHandlers.args = async m => {
  if (m.what !== 'form') return dialogArgs(m);
  done(await formHere(m.form ?? {}));
};

// { text, ok, fields: [{ id, label, type, value, options, placeholder, required, enabledIf: { id, values } }] }
function formHere({ text, ok = 'OK', fields = [] }) {
  const dialog = document.createElement('dialog');
  dialog.className = 'ask ck-form';
  const form = Object.assign(document.createElement('form'), { method: 'dialog' });
  if (text) form.append(Object.assign(document.createElement('p'), { className: 'ck-form-text', textContent: text }));
  const inputs = new Map();
  for (const f of fields) {
    let input;
    if (f.type === 'check') {
      const label = Object.assign(document.createElement('label'), { className: 'ck-form-check' });
      input = Object.assign(document.createElement('input'), { type: 'checkbox', checked: !!f.value });
      label.append(input, document.createTextNode(f.label ?? ''));
      form.append(label);
    } else {
      const field = Object.assign(document.createElement('label'), { className: 'ck-form-field' });
      if (f.type === 'select') {
        input = document.createElement('select');
        for (const o of f.options ?? []) {
          const { value, label } = typeof o === 'string' ? { value: o, label: o } : o;
          input.append(Object.assign(document.createElement('option'), { value, textContent: label ?? value }));
        }
        input.value = f.value ?? input.options[0]?.value ?? '';
      } else if (f.type === 'textarea') {
        input = Object.assign(document.createElement('textarea'), { value: f.value ?? '', placeholder: f.placeholder ?? '', rows: 3, spellcheck: false });
      } else {
        input = Object.assign(document.createElement('input'), { value: f.value ?? '', placeholder: f.placeholder ?? '', spellcheck: false });
      }
      input.required = !!f.required;
      field.append(document.createTextNode(f.label ?? ''), input);
      form.append(field);
    }
    inputs.set(f.id, { f, input });
  }
  // A field that only applies when another has one of some values (Track, when based on a remote branch).
  const applies = () => {
    for (const { f, input } of inputs.values()) {
      if (!f.enabledIf) continue;
      const on = (f.enabledIf.values ?? []).includes(inputs.get(f.enabledIf.id)?.input.value);
      input.disabled = !on;
      input.closest('.ck-form-check')?.classList.toggle('off', !on);
    }
  };
  for (const { input } of inputs.values()) input.addEventListener('change', applies);
  applies();
  const buttons = Object.assign(document.createElement('div'), { className: 'ask-buttons' });
  buttons.append(Object.assign(document.createElement('button'), { value: 'ok', textContent: ok }),
    Object.assign(document.createElement('button'), { value: 'cancel', textContent: 'Cancel', formNoValidate: true }));
  form.append(buttons);
  // Enter in a text box answers, as OK (a text area keeps Enter for a new line; Ctrl+Enter answers there).
  form.addEventListener('keydown', e => {
    if (e.key !== 'Enter' || e.target.matches('button')) return;
    if (e.target.matches('textarea') && !e.ctrlKey) return;
    e.preventDefault();
    form.requestSubmit(buttons.firstChild);
  });
  dialog.append(form);
  document.body.append(dialog);
  dialog.showModal();
  const first = [...inputs.values()].find(({ input }) => !input.disabled)?.input;
  if (first) {
    first.focus();
    first.select?.();
  } else buttons.firstChild.focus();
  return new Promise(resolve => dialog.addEventListener('close', () => {
    if (dialog.returnValue !== 'ok') return resolve(null);
    const values = {};
    for (const [id, { f, input }] of inputs) values[id] = f.type === 'check' ? input.checked && !input.disabled : input.value.trim();
    resolve(values);
  }, { once: true }));
}
