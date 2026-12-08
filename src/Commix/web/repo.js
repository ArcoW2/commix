'use strict';
// What a pane's page knows of the repository and how it asks the host (docs/plans/executed/PLAN-rebuild-foldex-architecture.md
// 3.3, Frontend). Loaded by every pane page after pane.js, before the page's own script.
//
// Asking: straight to the host with chrome.webview.postMessage, not through the window's page. The host answers a
// frame's message in that frame alone (MainForm FrameCreated), and a floating pane's window passes its message to the
// host and the answer back (PaneForm WebMessageReceived), so the same call works docked and floating.
//   ask(op, fields)   -> the host's answer message ({ event: 'answer', req, ... })
//   repo(cmd, fields) -> the steering layer's answer to { op: 'repo', cmd, ... } (SessionMessages.cs): a notice
//                        ({ ok, text, linkText, linkUrl, failure }), the state, a history, ...
// What the window tells it (pane.js paneHandlers):
//   repo     { state }        the repository's state, at once when the page is ready and after every change
//                             (SessionMessages.State: name, root, status, refs, stashes, capabilities, busy); null: none
//   follow   { value, from }  what the pane it follows focused (opaque to the window)
//   action   { id }           an action of the ribbon, a key or F1 that this kind of pane does (actions.js)
//   settings { settings, languages }  the settings' values and the extension -> CodeMirror mode map
// What it tells the window: focus(value) (its followers get it as `follow`), status(text, warn), notice(n).
// A page reacts by defining repoChanged(state), followed(value, from), actionAsked(id), settingsChanged(values):
// each is called when there is one.

let repoState = null;       // the repository's state as the window told it last
let paneSettings = {};      // the settings' values
let languages = {};         // ".cs" -> its CodeMirror mode (defaults\languages.json)

let askReq = 0;
const askWaiting = new Map();

function ask(op, fields = {}) {
  const req = ++askReq;   // the answer comes to this page alone
  return new Promise(resolve => {
    askWaiting.set(req, resolve);
    chrome.webview.postMessage({ op, req, ...fields });
  });
}
chrome.webview.addEventListener('message', e => {
  const m = e.data;
  if (m?.event !== 'answer' || !askWaiting.has(m.req)) return;
  const resolve = askWaiting.get(m.req);
  askWaiting.delete(m.req);
  resolve(m);
});

const repo = (cmd, fields = {}) => ask('repo', { cmd, ...fields }).then(a => a.value);

// What this pane focuses now: to its followers (the window keeps it for one that comes later).
const focus = value => toWindow({ kind: 'focus', value });
// A line in the window's status line; a notice as the window shows it (a failure in the warning colour, its link).
const status = (text, warn = false) => toWindow({ kind: 'status', text, warn });
const notice = n => toWindow({ kind: 'notice', notice: n });

const callHook = (name, ...args) => typeof globalThis[name] === 'function' && globalThis[name](...args);
paneHandlers.repo = m => {
  repoState = m.state ?? null;
  callHook('repoChanged', repoState);
};
paneHandlers.follow = m => callHook('followed', m.value, m.from);
paneHandlers.action = m => callHook('actionAsked', m.id);
paneHandlers.settings = m => {
  paneSettings = m.settings ?? {};
  languages = m.languages ?? {};
  callHook('settingsChanged', paneSettings);
};
