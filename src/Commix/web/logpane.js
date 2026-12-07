'use strict';
// The Log pane's page (Foldex's plan 14 3.0; the log itself: app.js logStatus, logCommand): a line per entry its
// window's page keeps, its time first: the status line's messages and the commands the repository ran (the host's
// commandLog). A warning in the warning colour, a command in the code font. Kept at its end while it was at its end, so
// the newest stays in view.

const logBox = document.getElementById('log');

paneHandlers.entries = ({ entries }) => {
  const atEnd = logBox.scrollTop + logBox.clientHeight >= logBox.scrollHeight - 4;
  if (!entries.length) {
    logBox.replaceChildren(Object.assign(document.createElement('div'), { className: 'message', textContent: 'Nothing yet: messages and the commands run come here.' }));
    return;
  }
  const time = e => e.time ?? new Date(e.at).toLocaleTimeString();
  logBox.replaceChildren(...entries.map(e => {
    const row = document.createElement('div');
    row.className = 'log-row' + (e.warn ? ' warn' : '') + (e.command ? ' command' : '');
    row.append(Object.assign(document.createElement('span'), { className: 'log-time', textContent: time(e) }),
      Object.assign(document.createElement('span'), { className: 'log-text', textContent: e.text }));
    return row;
  }));
  if (atEnd) logBox.scrollTop = logBox.scrollHeight;
};
