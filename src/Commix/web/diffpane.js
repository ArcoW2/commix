'use strict';
// The Diff pane's page (docs/plans/executed/PLAN-rebuild-foldex-architecture.md 3.4, 3.11): the two texts of a file the pane it
// follows focused (Commit files or Changes: { source: DiffSource }), compared by LexPen's differ in a worker (diff.js,
// diff.worker.js). Side by side, filler lines keeping both sides level, or inline (one column, removed then added): the
// setting sideBySideDiff. The changed characters marked, line numbers, syntax colours by the file's extension, F7 /
// Shift+F7 through the differences, ignore whitespace / case as LexPen's compare bar. Only the rows in view are drawn.
//
// Selected lines by text (3.11), when the source is the working folder: rows are selected with the mouse (a drag, a
// Shift+click, a Ctrl+click) or the keys (Up / Down with Shift, Ctrl+A); Stage / Unstage / Discard of the selected lines
// or of a hunk (its head's buttons, the context menu; as GitM8's DiffView) builds the new text here: the selected changed
// lines taken across from one side to the other, everything else as it is, joined with "\n" (the host writes the file's
// own line ending and encoding back). Stage: into the index text (the left side) from the working file; unstage: the
// staged diff's index text (right) back to HEAD's lines; discard: the working file (right) back to the index's lines,
// after a confirmation. Sent with the text it was built from (basis); steering refuses it when that text changed since,
// and the pane shows the notice and loads again.

const dpEl = document.getElementById('dp');
const dpBar = dpEl.querySelector('.dp-bar');
const dpCount = dpEl.querySelector('.dp-count');
const dpNote = dpEl.querySelector('.dp-note');
const dpHeads = dpEl.querySelector('.dp-heads');
const dpCols = [...dpEl.querySelectorAll('.dp-col')];
const dpMsg = dpEl.querySelector('.dp-msg');

const dp = {
  source: null,          // what is shown: a DiffSource
  texts: null,           // the steering layer's DiffTexts (left, right as they came: the basis of a change)
  A: [], B: [], aFinal: false, bFinal: false,   // the two texts as lines; whether each ends with a line end
  colA: null, colB: null,                       // their colours (diffcode.js colourLines)
  hunks: [],             // the differences (diff.js compareLines), in order
  blocks: [],            // the differences F7 steps through and a hunk's actions work on: touching hunks as one
  rows: [],              // what is drawn, one per row: { t: same | chg | del | add | quiet | head, a, b, ac, bc, blk }
  sel: new Set(),        // the selected rows
  cur: -1, anchor: -1,   // the focused row; where a Shift+click or Shift+arrow selects from
  width: 0,              // the widest line, in characters
  seq: 0,                // the load in progress: an older answer is dropped
  opts: { whitespace: false, case: false },
};

const sideBySide = () => paneSettings.sideBySideDiff !== false;

const dpViews = dpCols.map((col, n) => new RowView(col, i => drawRow(i, n)));
RowView.views = dpViews;
scrollTogether(dpViews[0], dpViews[1]);
watchRowHeight();

// ---------- The differ, in a worker ----------
let dpWorker = null, dpWorkerId = 0;
const dpWaiting = new Map();
function compareInWorker(a, b, opts) {
  if (!dpWorker) {
    dpWorker = new Worker('diff.worker.js');
    dpWorker.onmessage = e => { dpWaiting.get(e.data.id)?.(e.data.hunks); dpWaiting.delete(e.data.id); };
    dpWorker.onerror = e => {
      console.error('diff.worker.js:', e.message);
      for (const done of dpWaiting.values()) done(null);
      dpWaiting.clear();
      dpWorker = null;
    };
  }
  const id = ++dpWorkerId;
  return new Promise(done => {
    dpWaiting.set(id, done);
    dpWorker.postMessage({ id, a, b, opts, ties: [] });
  });
}

// ---------- Loading ----------
// The window's hooks (repo.js): what the followed pane focused; the repository changed (a working folder's texts may
// have: loaded again, where it was); the settings (side by side or inline).
function followed(value) {
  const source = value?.source ?? null;
  if (sameSource(source, dp.source)) return;
  dp.source = source;
  dpLoad(true);
}
function repoChanged() {
  if (dp.source && !dp.source.commitId) dpLoad(false);
}
function settingsChanged() {
  dpBar.querySelector('[data-do=layout]').classList.toggle('on', sideBySide());
  if (dp.texts) dpBuild(false);
}
function actionAsked() { }   // diff.inline / diff.sideBySide are the window's (setSetting): settingsChanged follows

const sameSource = (x, y) => JSON.stringify(x ?? null) === JSON.stringify(y ?? null);

const isConflict = s => !!s?.conflict || !!repoState?.status?.conflicts?.some(c => c.path === s?.path);

async function dpLoad(fresh) {
  const seq = ++dp.seq, source = dp.source;
  if (!source) return dpMessage('Choose a file in Changes or Commit files.');
  if (!source.commitId && isConflict(source))
    return dpMessage(`${source.path} is in conflict: resolve it in the Merge pane.`);
  const texts = await repo('diff', { source });
  if (seq !== dp.seq) return;
  if (!texts || 'ok' in texts) return dpMessage(texts?.text ?? 'The texts of this file could not be read.');
  if (texts.binary) {
    dp.texts = null;
    return dpMessage(`${source.path}: a binary file, no text to compare.`, texts);
  }
  const a = textLines(texts.left), b = textLines(texts.right);
  const hunks = await compareInWorker(a.lines, b.lines, dp.opts);
  if (seq !== dp.seq) return;
  if (!hunks) return dpMessage('The differences could not be worked out (see the console).');
  const mode = modeOfPath(source.path);
  Object.assign(dp, {
    texts, A: a.lines, B: b.lines, aFinal: a.final, bFinal: b.final, hunks,
    colA: colourLines(a.lines, mode), colB: colourLines(b.lines, mode),
    width: Math.max(0, ...a.lines.map(lineColumns), ...b.lines.map(lineColumns)),
  });
  dpBuild(fresh);
}

// The options changed: the same texts compared again.
async function dpCompareAgain() {
  if (!dp.texts) return;
  const seq = ++dp.seq;
  const hunks = await compareInWorker(dp.A, dp.B, dp.opts);
  if (seq !== dp.seq || !hunks) return;
  dp.hunks = hunks;
  dpBuild(false);
}

function dpMessage(text, texts = null) {
  dp.rows = [];
  dp.sel.clear();
  dp.cur = dp.anchor = -1;
  dpMsg.replaceChildren(Object.assign(document.createElement('p'), { textContent: text }));
  dpMsg.hidden = false;
  dpBar.hidden = true;
  dpHeads.hidden = !texts;
  if (texts) dpShowHeads(texts);
  for (const v of dpViews) v.set(0, 0);
}

function dpShowHeads(t) {
  const [l, r] = dpHeads.children;
  if (sideBySide()) {
    l.textContent = t.leftLabel;
    r.textContent = t.rightLabel;
    r.hidden = false;
  } else {
    l.textContent = `${t.leftLabel}  ->  ${t.rightLabel}`;
    r.hidden = true;
  }
  l.title = l.textContent;
  r.title = r.textContent;
}

// ---------- Rows ----------
// Which actions the shown texts allow (3.11): stage and discard on the working folder's diff, unstage on the staged
// one; discard only without a staging area (capabilities, not products); none for a commit.
function lineActions() {
  const t = dp.texts, s = dp.source;
  if (!t?.editable || !s || s.commitId) return [];
  const staging = repoState?.capabilities?.stagingArea !== false;
  if (staging && s.staged) return ['unstage'];
  const out = staging ? ['stage'] : [];
  if (t.right != null) out.push('discard');
  return out;
}

// The rows from the hunks: side by side (a row has a line of each side, or a filler), or inline (the lines both sides
// share, then per difference its removed lines and its added ones). A hunk's head before each difference when there
// are actions for it.
function dpBuild(fresh) {
  const keepTop = fresh ? 0 : dpViews[0].el.scrollTop;
  const sbs = sideBySide(), heads = lineActions().length > 0;
  const rows = [], blocks = [];
  for (const h of dp.hunks) {
    if (h.ignorable) { h.blk = -1; continue; }
    const last = blocks[blocks.length - 1];
    if (last && h.aFrom === last.aTo && h.bFrom === last.bTo) Object.assign(last, { aTo: h.aTo, bTo: h.bTo });
    else blocks.push({ aFrom: h.aFrom, aTo: h.aTo, bFrom: h.bFrom, bTo: h.bTo, hunks: [] });
    h.blk = blocks.length - 1;
    blocks[h.blk].hunks.push(h);
  }
  let ai = 0, bi = 0;
  const same = (aTo) => { while (ai < aTo) rows.push({ t: 'same', a: ai++, b: bi++ }); };
  const startBlock = h => {
    if (h.blk < 0 || blocks[h.blk].hunks[0] !== h) return;
    blocks[h.blk].rowFrom = rows.length;
    if (heads) rows.push({ t: 'head', a: -1, b: -1, blk: h.blk });
  };
  if (sbs) {
    for (const h of dp.hunks) {
      same(h.aFrom);
      startBlock(h);
      const na = h.aTo - h.aFrom, nb = h.bTo - h.bFrom;
      for (let k = 0; k < Math.max(na, nb); k++) {
        const a = k < na ? h.aFrom + k : -1, b = k < nb ? h.bFrom + k : -1, p = h.pairs[k];
        const t = h.ignorable ? 'quiet' : a >= 0 && b >= 0 ? 'chg' : a >= 0 ? 'del' : 'add';
        rows.push({ t, a, b, ac: p?.ac, bc: p?.bc, blk: h.blk });
      }
      ai = h.aTo;
      bi = h.bTo;
      if (h.blk >= 0) blocks[h.blk].rowTo = rows.length;
    }
  } else {
    const inline = (list, blk, t) => {
      for (const h of list) for (let i = h.aFrom; i < h.aTo; i++) rows.push({ t: t ?? 'del', a: i, b: -1, ac: h.pairs[i - h.aFrom]?.ac, blk });
      for (const h of list) for (let j = h.bFrom; j < h.bTo; j++) rows.push({ t: t ?? 'add', a: -1, b: j, bc: h.pairs[j - h.bFrom]?.bc, blk });
    };
    for (const h of dp.hunks) {
      same(h.aFrom);
      if (h.blk < 0) inline([h], -1, 'quiet');
      else if (blocks[h.blk].hunks[0] === h) {
        startBlock(h);
        inline(blocks[h.blk].hunks, h.blk);
        blocks[h.blk].rowTo = rows.length;
      }
      ai = h.aTo;
      bi = h.bTo;
    }
  }
  same(dp.A.length);
  Object.assign(dp, { rows, blocks });
  dp.sel.clear();
  dp.cur = dp.anchor = -1;

  dpEl.classList.toggle('dp-inline', !sbs);
  dpCols[1].hidden = !sbs;
  dpShowHeads(dp.texts);
  dpHeads.hidden = false;
  dpBar.hidden = false;
  const acts = lineActions();
  for (const act of ['stage', 'unstage', 'discard']) dpBar.querySelector(`[data-do=${act}]`).hidden = !acts.includes(act);
  dpBar.querySelector('[data-do=layout]').classList.toggle('on', sbs);
  for (const box of dpBar.querySelectorAll('[data-opt]')) box.checked = dp.opts[box.dataset.opt];

  const message = !dp.A.length && !dp.B.length ? 'Both sides are empty.'
    : !dp.hunks.length ? (dp.aFinal !== dp.bFinal ? 'No differences, apart from the line end at the end of the file.' : 'No differences.')
    : null;
  dpMsg.hidden = !message;
  if (message) dpMsg.replaceChildren(Object.assign(document.createElement('p'), { textContent: message }));
  const width = dp.width + (sbs ? 8 : 16);
  for (const v of dpViews) v.set(message ? 0 : rows.length, width);
  dpViews[0].el.scrollTop = keepTop;
  if (fresh && blocks.length) dpGo(1, true);
  dpShowCount();
}

const LINE_NUMBER = i => i >= 0 ? String(i + 1) : '';

// Row i of column n (side by side: 0 the left text, 1 the right; inline: 0).
function drawRow(i, n) {
  const r = dp.rows[i];
  if (!r) return '<div class="dr"></div>';
  const mark = (dp.sel.has(i) ? ' sel' : '') + (dp.cur === i ? ' cur' : '');
  const sbs = sideBySide();
  if (r.t === 'head') {
    const b = dp.blocks[r.blk];
    const title = `@@ -${b.aFrom + 1},${b.aTo - b.aFrom} +${b.bFrom + 1},${b.bTo - b.bFrom} @@`;
    const buttons = lineActions().map(act => `<button class="hk" data-act="${act}" data-blk="${r.blk}">${ACT_LABEL[act]} hunk</button>`).join('');
    if (sbs && n === 0) return `<div class="dr head${mark}"><span class="lt">${title}</span></div>`;
    return `<div class="dr head${mark}"><span class="lt">${sbs ? '' : title}</span>${buttons}</div>`;
  }
  if (!sbs) {
    const line = r.b >= 0 ? dp.B[r.b] : dp.A[r.a], spans = r.b >= 0 ? dp.colB?.[r.b] : dp.colA?.[r.a];
    const cls = r.t === 'same' ? '' : r.t === 'quiet' ? 'quiet' : r.t;
    const sign = r.t === 'del' ? '-' : r.t === 'add' ? '+' : '';
    const marks = r.t === 'del' ? r.ac : r.t === 'add' ? r.bc : null;
    return `<div class="dr ${cls}${mark}"><span class="ln">${r.t === 'add' ? '' : LINE_NUMBER(r.a)}</span><span class="ln">${r.t === 'del' ? '' : LINE_NUMBER(r.b)}</span>` +
      `<span class="sg">${sign}</span><span class="lt">${lineHtml(line, spans, marks)}</span></div>`;
  }
  const at = n === 0 ? r.a : r.b;
  if (at < 0) return `<div class="dr fill${mark}"><span class="ln"></span><span class="lt"></span></div>`;
  const line = n === 0 ? dp.A[at] : dp.B[at], spans = n === 0 ? dp.colA?.[at] : dp.colB?.[at];
  const cls = r.t === 'same' ? '' : r.t === 'quiet' ? 'quiet' : r.t === 'chg' ? (n === 0 ? 'chg-a' : 'chg-b') : r.t;
  const marks = r.t === 'chg' ? (n === 0 ? r.ac : r.bc) : null;
  return `<div class="dr ${cls}${mark}"><span class="ln">${LINE_NUMBER(at)}</span><span class="lt">${lineHtml(line, spans, marks)}</span></div>`;
}

const ACT_LABEL = { stage: 'Stage', unstage: 'Unstage', discard: 'Discard' };

function dpPaint() {
  for (const v of dpViews) v.paint(true);
  dpShowCount();
}

// ---------- F7 and the count ----------
// The difference the focused row is in, else -1.
const blockAt = i => dp.blocks.findIndex(b => i >= b.rowFrom && i < b.rowTo);

function dpShowCount() {
  const n = dp.blocks.length, at = blockAt(dp.cur);
  dpCount.textContent = !dp.hunks.length ? 'No differences' : !n ? 'Equal apart from what is ignored'
    : at >= 0 ? `${at + 1} of ${n}` : `${n} difference${n === 1 ? '' : 's'}`;
  dpNote.textContent = dp.aFinal !== dp.bFinal && (dp.A.length || dp.B.length)
    ? (dp.bFinal ? 'Right side: line end added at the end' : 'Right side: no line end at the end') : '';
  const lines = selectedLines(dp.sel), some = lines.a.size + lines.b.size > 0;
  for (const act of ['stage', 'unstage', 'discard']) dpBar.querySelector(`[data-do=${act}]`).disabled = !some;
}

// F7 / Shift+F7: the next / previous difference after (before) the focused row; it is selected, a third down. On
// loading (fromTop) the first one is focused, not selected.
function dpGo(dir, fromTop = false) {
  if (!dp.blocks.length) return;
  const from = fromTop ? -1 : dp.cur;
  const b = dir > 0 ? dp.blocks.find(b => b.rowFrom > from) : dp.blocks.findLast(b => b.rowFrom < from);
  if (!b) {
    if (!fromTop) status(dir > 0 ? 'No more differences below.' : 'No more differences above.', true);
    return;
  }
  dp.cur = dp.anchor = b.rowFrom;
  if (!fromTop) dp.sel = rowRange(b.rowFrom, b.rowTo - 1);   // on loading only there, nothing selected yet
  dpViews[0].reveal(b.rowFrom, 1 / 3);
  dpPaint();
}

// ---------- Selection ----------
const rowRange = (x, y) => {
  const set = new Set();
  for (let i = Math.min(x, y); i <= Math.max(x, y); i++) set.add(i);
  return set;
};
const blockRows = blk => rowRange(dp.blocks[blk].rowFrom, dp.blocks[blk].rowTo - 1);

// The changed lines of a set of rows: { a: Set of left line indexes, b: Set of right ones }.
function selectedLines(rows) {
  const a = new Set(), b = new Set();
  for (const i of rows) {
    const r = dp.rows[i];
    if (!r || r.t === 'same') continue;
    if (r.t === 'head') {
      if (rows.size === 1) for (const j of blockRows(r.blk)) { const q = dp.rows[j]; if (q.a >= 0) a.add(q.a); if (q.b >= 0) b.add(q.b); }
      continue;
    }
    if (r.a >= 0) a.add(r.a);
    if (r.b >= 0) b.add(r.b);
  }
  return { a, b };
}

function selectTo(i, { extend = false, toggle = false } = {}) {
  i = Math.max(0, Math.min(dp.rows.length - 1, i));
  if (toggle) {
    if (dp.sel.has(i)) dp.sel.delete(i); else dp.sel.add(i);
    dp.anchor = i;
  } else if (extend && dp.anchor >= 0) dp.sel = rowRange(dp.anchor, i);
  else {
    dp.anchor = i;
    dp.sel = dp.rows[i]?.t === 'head' ? blockRows(dp.rows[i].blk) : rowRange(i, i);
  }
  dp.cur = i;
  dpViews[0].reveal(i);
  dpPaint();
}

let dpDrag = null;
for (const [n, col] of dpCols.entries()) {
  col.addEventListener('pointerdown', e => {
    if (e.button !== 0 || !dp.rows.length || dpMsg.hidden === false) return;
    if (e.target.closest('button')) return;
    if (e.clientX - col.getBoundingClientRect().left > col.clientWidth) return;   // its scrollbar
    if (e.clientY - col.getBoundingClientRect().top > col.clientHeight) return;
    e.preventDefault();
    dpEl.focus({ preventScroll: true });
    selectTo(dpViews[n].rowAt(e.clientY), { extend: e.shiftKey, toggle: e.ctrlKey && !e.shiftKey });
    dpDrag = { n, toggle: e.ctrlKey };
    col.setPointerCapture(e.pointerId);
  });
  col.addEventListener('pointermove', e => {
    if (!dpDrag || dpDrag.toggle) return;
    const v = dpViews[dpDrag.n], r = v.el.getBoundingClientRect();
    if (e.clientY < r.top) v.el.scrollTop -= v.rowHeight;
    else if (e.clientY > r.bottom) v.el.scrollTop += v.rowHeight;
    const i = v.rowAt(e.clientY);
    if (i !== dp.cur) selectTo(i, { extend: true });
  });
  const stop = () => { dpDrag = null; };
  col.addEventListener('pointerup', stop);
  col.addEventListener('pointercancel', stop);
  col.addEventListener('click', e => {
    const b = e.target.closest('button.hk');
    if (b) applyLines(b.dataset.act, selectedLines(blockRows(+b.dataset.blk)));
  });
  col.addEventListener('contextmenu', e => {
    e.preventDefault();
    e.stopPropagation();   // not the floating pane's own menu (pane.js)
    if (!dp.rows.length || !dpMsg.hidden) return;
    const i = dpViews[n].rowAt(e.clientY);
    if (!dp.sel.has(i)) selectTo(i);
    dpMenu(e.clientX, e.clientY, i);
  });
}

// ---------- Keys ----------
// Before pane.js passes them to the window: F7 / Shift+F7, the arrows, Page Up / Down, Home / End (with Ctrl), Shift
// to select along, Ctrl+A, Ctrl+C, the menu key or Shift+F10.
addEventListener('keydown', e => {
  if (e.defaultPrevented || document.querySelector('.menu') || openMenus.length) return;
  const { key, shiftKey, ctrlKey, altKey } = e;
  const done = () => { e.preventDefault(); e.stopPropagation(); };
  if (key === 'F7' && !ctrlKey && !altKey) { done(); return dpGo(shiftKey ? -1 : 1); }
  if (!dp.rows.length || !dpMsg.hidden || altKey || e.target.matches?.('input, button')) return;
  const page = Math.max(1, Math.floor(dpViews[0].el.clientHeight / dpViews[0].rowHeight) - 1);
  const moves = { ArrowUp: -1, ArrowDown: 1, PageUp: -page, PageDown: page };
  if (key in moves && !ctrlKey) { done(); return selectTo((dp.cur < 0 ? 0 : dp.cur) + moves[key], { extend: shiftKey }); }
  if ((key === 'Home' || key === 'End') && ctrlKey) { done(); return selectTo(key === 'Home' ? 0 : dp.rows.length - 1, { extend: shiftKey }); }
  if (ctrlKey && !shiftKey && key.toLowerCase() === 'a') {
    done();
    dp.sel = rowRange(0, dp.rows.length - 1);
    return dpPaint();
  }
  if (ctrlKey && !shiftKey && key.toLowerCase() === 'c') { done(); return dpCopy(); }
  if (key === 'ContextMenu' || (key === 'F10' && shiftKey)) {
    done();
    const i = Math.max(0, dp.cur), v = dpViews[0], r = v.el.getBoundingClientRect();
    v.reveal(i);
    return dpMenu(r.left + 40, r.top + (i + 1) * v.rowHeight - v.el.scrollTop, i);
  }
}, true);

// The selected rows' text: the right side's line where a row has one, else the left's.
function dpCopy() {
  const lines = [...dp.sel].sort((x, y) => x - y).map(i => dp.rows[i]).filter(r => r && r.t !== 'head')
    .map(r => r.b >= 0 ? dp.B[r.b] : dp.A[r.a]);
  if (lines.length) chrome.webview.postMessage({ op: 'copyText', text: lines.join('\r\n') });
}

// ---------- The menu ----------
function dpMenu(x, y, i) {
  const acts = lineActions(), lines = selectedLines(dp.sel), some = lines.a.size + lines.b.size > 0;
  const blk = dp.rows[i]?.blk ?? -1;
  const items = [];
  for (const act of acts) items.push({ label: `${ACT_LABEL[act]} selected lines`, enabled: some, run: () => applyLines(act, lines) });
  if (acts.length && blk >= 0) {
    items.push('-');
    for (const act of acts) items.push({ label: `${ACT_LABEL[act]} hunk`, run: () => applyLines(act, selectedLines(blockRows(blk))) });
  }
  if (items.length) items.push('-');
  items.push({ label: 'Copy', key: 'Ctrl+C', enabled: dp.sel.size > 0, run: dpCopy });
  items.push({ label: 'Next difference', key: 'F7', run: () => dpGo(1) });
  items.push({ label: 'Previous difference', key: 'Shift+F7', run: () => dpGo(-1) });
  items.push('-');
  items.push({ label: 'Side by side', checked: sideBySide(), run: toggleLayout });
  items.push({ label: 'Ignore whitespace', checked: dp.opts.whitespace, run: () => setOpt('whitespace', !dp.opts.whitespace) });
  items.push({ label: 'Ignore case', checked: dp.opts.case, run: () => setOpt('case', !dp.opts.case) });
  openMenu(x, y, items);
}

// ---------- The bar ----------
function toggleLayout() {
  const on = !sideBySide();
  paneSettings = { ...paneSettings, sideBySideDiff: on };   // at once; the window's settings follow (setSetting)
  chrome.webview.postMessage({ op: 'setSetting', name: 'sideBySideDiff', value: on });
  settingsChanged();
}

function setOpt(name, on) {
  dp.opts = { ...dp.opts, [name]: on };
  dpCompareAgain();
}

dpBar.addEventListener('click', e => {
  const b = e.target.closest('button[data-do]');
  if (!b) return;
  const act = b.dataset.do;
  if (act === 'prev' || act === 'next') return dpGo(act === 'next' ? 1 : -1);
  if (act === 'layout') return toggleLayout();
  applyLines(act, selectedLines(dp.sel));
});
dpBar.addEventListener('change', e => {
  const box = e.target.closest('[data-opt]');
  if (box) setOpt(box.dataset.opt, box.checked);
});

// ---------- Stage, unstage, discard of lines ----------
// The text of one side with the selected changed lines taken across from the other (`target`: 'a' the left side
// becomes the new text, 'b' the right). Within a difference line by line: a left line stays in the left text unless
// selected, a right line comes in when selected (and the other way round for 'b'); the lines both share stay as the
// target has them. The final line end is the one of the side the last line came from.
function buildAcross(target, { a: selA, b: selB }) {
  const A = dp.A, B = dp.B, out = [];
  let last = target, ai = 0, bi = 0;
  const keep = (line, from) => { out.push(line); last = from; };
  for (const h of dp.hunks) {
    for (; ai < h.aFrom; ai++, bi++) keep(target === 'a' ? A[ai] : B[bi], target);
    const na = h.aTo - h.aFrom, nb = h.bTo - h.bFrom;
    for (let k = 0; k < Math.max(na, nb); k++) {
      if (k < na && (target === 'a') !== selA.has(h.aFrom + k)) keep(A[h.aFrom + k], 'a');
      if (k < nb && (target === 'b') !== selB.has(h.bFrom + k)) keep(B[h.bFrom + k], 'b');
    }
    ai = h.aTo;
    bi = h.bTo;
  }
  for (; ai < A.length; ai++, bi++) keep(target === 'a' ? A[ai] : B[bi], target);
  if (!out.length) return '';
  return out.join('\n') + ((last === 'a' ? dp.aFinal : dp.bFinal) ? '\n' : '');
}

let dpApplying = false;
async function applyLines(act, lines) {
  if (dpApplying || !lineActions().includes(act) || lines.a.size + lines.b.size === 0) return;
  const source = dp.source, texts = dp.texts;
  const target = act === 'stage' ? 'a' : 'b';
  const text = buildAcross(target, lines);
  if (act === 'discard') {
    const n = lines.a.size + lines.b.size;
    const answer = await ask('confirm', { text: `Discard the selected lines of ${source.path}?`,
      lines: [`The working file goes back to the ${source.staged ? 'HEAD' : 'index'}'s text for ${n === 1 ? 'that line' : 'those lines'}. This cannot be undone.`] });
    if (!answer?.yes || source !== dp.source || texts !== dp.texts) return;
  }
  dpApplying = true;
  try {
    const answer = await repo(act === 'discard' ? 'setWorkingText' : 'setIndexText',
      { path: source.path, text, basis: (target === 'a' ? texts.left : texts.right) ?? '' });
    if (answer) notice(answer);
  } finally {
    dpApplying = false;
  }
  if (source === dp.source) dpLoad(false);
}

// For the tests over CDP (docs/plans/executed/PLAN-rebuild-foldex-architecture.md 3.9): what is shown, in short.
globalThis.diffPaneState = () => ({
  source: dp.source, rows: dp.rows.length, blocks: dp.blocks.length, hunks: dp.hunks.length, sel: [...dp.sel],
  cur: dp.cur, actions: lineActions(), sideBySide: sideBySide(), message: dpMsg.hidden ? null : dpMsg.textContent,
});

dpLoad(true);
