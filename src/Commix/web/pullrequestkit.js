'use strict';
// What the Pull request pane and its dialogs share (docs/plans/executed/PLAN-rebuild-foldex-architecture.md 3.4, 3.7): a dialog
// page in a modal window of its own (MainForm dialogOpen, as changeskit.js openForm), and the work items as chips.
// Loaded after repo.js and changeskit.js, before the page's own script.
//
// A dialog page opened here talks to this page while it is open (its messages come here as `fromPane`): when it is
// ready it gets this page's look and its `args`; its status lines and notices are passed on to this page's window.
// It asks the host itself (repo.js ask / repo: a dialog's window passes them to the host, PaneForm), and answers with
// `done`, which closes it: that value is what prOpenDialog returns (null: cancelled).

const prDialogs = new Map();   // its pane id -> what it is given when ready
let prDialogSerial = 0;
chrome.webview.addEventListener('message', e => {
  const m = e.data;
  if (m?.event !== 'fromPane' || !prDialogs.has(m.pane)) return;
  const msg = m.msg ?? {};
  const send = value => chrome.webview.postMessage({ op: 'paneSend', pane: m.pane, msg: value });
  if (msg.kind === 'ready') {
    const root = document.documentElement;
    send({ kind: 'look', css: root.style.cssText, data: { ...root.dataset } });
    send({ kind: 'args', ...prDialogs.get(m.pane) });
  } else if (msg.kind === 'status') status(msg.text, msg.warn);
  else if (msg.kind === 'notice') notice(msg.notice);
});
async function prOpenDialog(page, title, args = {}) {
  const id = `dialog:pullrequest:${Date.now().toString(36)}:${++prDialogSerial}`;
  prDialogs.set(id, args);
  try {
    const answer = await ask('dialogOpen', { pane: id, page, title, modal: true });
    return answer.value ?? null;
  } finally {
    prDialogs.delete(id);
  }
}

// A link opened in the browser (MainForm openLink: https only); no answer.
const prOpenLink = url => url && chrome.webview.postMessage({ op: 'openLink', url });

// A hosting answer that failed ({ error }): its text; else ''.
const prError = answer => answer && typeof answer === 'object' && !Array.isArray(answer) && answer.error ? String(answer.error) : '';

// Work items as chips in `box` ([{ id, title }]), each with Remove (`remove(item)`).
function prChips(box, items, remove) {
  box.replaceChildren(...items.map(w => {
    const chip = el('span', 'ck-chip');
    chip.title = w.title ? `#${w.id} ${w.title}` : `#${w.id}`;
    chip.append(el('span', 'ck-id', `#${w.id}`));
    if (w.title) chip.append(el('span', '', w.title));
    chip.append(smallButton('close', 'Remove', () => remove(w)));
    return chip;
  }));
}

// A dialog page: its window as large as its dialog (PaneForm `size`); one marked `resizable` takes its own size once,
// then the window is yours to resize and the dialog fills it (.fills). Esc cancels.
function prFit() {
  const d = document.querySelector('dialog[open]');
  if (!d || d.classList.contains('fills')) return;
  const resizable = d.classList.contains('resizable');
  toWindow({ kind: 'size', w: d.offsetWidth, h: d.offsetHeight, resizable });
  if (resizable) d.classList.add('fills');
}
function prShowDialog(dialog) {
  document.body.append(dialog);
  dialog.classList.add('inline');
  dialog.show();   // its buttons marked by buttons.js
  prFit();
  new ResizeObserver(prFit).observe(dialog);
}
const prDone = value => toWindow({ kind: 'done', value: value ?? null });
