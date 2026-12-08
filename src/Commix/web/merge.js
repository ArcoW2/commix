'use strict';
// The Merge pane's page (docs/plans/executed/PLAN-rebuild-foldex-architecture.md 3.4; GitM8's MergeEditorWindow and MergeRow):
// one conflicted file, the one Changes focused (a follow value whose source has conflict, or whose path is among the
// repository's conflicts). Its conflict as the steering layer gives it (repo 'conflict': segments of lines both sides
// agree on, and conflicts with ours and theirs) shown as GitM8 shows it: Incoming (theirs) and Current (ours) side by side,
// level, each conflict with a take box per side (both may be taken: ours then theirs), unresolved / taken / left out
// tinted; the result below, built from the segments as steering's MergeDocument.BuildResult (an unresolved conflict
// keeps its marker block), and editable by hand. Next / previous conflict (F7 / Shift+F7), take all of one side, Save
// (saveMerge: written, and marked resolved unless markers remain). Syntax colours as in the Diff (diffcode.js).

const mrEl = document.getElementById('mr');
const mrBar = mrEl.querySelector('.dp-bar');
const mrCount = mrEl.querySelector('.dp-count');
const mrFile = mrEl.querySelector('.mr-file');
const mrMsg = mrEl.querySelector('.dp-msg');
const mrCols = [...mrEl.querySelectorAll('.mr-side .dp-col')];   // 0: Incoming (theirs), 1: Current (ours)
const mrBox = mrEl.querySelector('.mr-edit textarea');
const mrHl = mrEl.querySelector('.mr-edit pre');
const mrSplit = mrEl.querySelector('.mr-split');

const MARKER = 7;   // as MergeDocument: "<<<<<<< Current", "=======", ">>>>>>> Incoming"
const OPEN = '<'.repeat(MARKER), MID = '='.repeat(MARKER), CLOSE = '>'.repeat(MARKER);

const mr = {
  path: null,            // the file shown
  doc: null,             // { segments: [{ lines } | { conflict }], conflicts: [{ ours, theirs, takeOurs, takeTheirs, row, resultLine }], final }
  rows: [[], []],        // per side: { n (its line number, or 0 for a filler), text, c (conflict index or -1), first }
  colours: [null, null], // per side: its lines' colours, by line number - 1
  current: -1,           // the conflict next / previous went to
  edited: false,         // the result changed by hand since it was built
  seq: 0,
  saved: null,           // the path just saved: its resolving is not news
};

const mrViews = mrCols.map((col, n) => new RowView(col, i => mrDrawRow(i, n)));
RowView.views = mrViews;
scrollTogether(mrViews[0], mrViews[1]);
watchRowHeight();

// ---------- Following ----------
const conflictedPath = path => !!repoState?.status?.conflicts?.some(c => c.path === path);

async function followed(value) {
  const s = value?.source;
  const path = s && (s.conflict || conflictedPath(s.path)) ? s.path : null;
  if (!path || path === mr.path) return;   // a file not in conflict: the one shown stays
  if (mr.edited && mr.doc) {
    const answer = await ask('confirm', { text: `Leave the merge of ${mr.path}?`, lines: ['The result was edited by hand; those edits are lost.'] });
    if (!answer?.yes) return;
  }
  mr.path = path;
  mrLoad();
}

function repoChanged() {
  if (!mr.path || conflictedPath(mr.path)) return;
  const was = mr.path;
  mr.path = null;
  mr.doc = null;
  mr.edited = false;
  mrMessage(mr.saved === was ? `${was} is merged and marked resolved.` : `${was} is no longer in conflict.`);
  mr.saved = null;
}

function settingsChanged() { }
function actionAsked() { }

async function mrLoad() {
  const seq = ++mr.seq, path = mr.path;
  let c = await repo('conflict', { path });
  if (seq !== mr.seq) return;
  if (!c || 'ok' in c || !Array.isArray(c.segments)) return mrUnmergeable(path, c?.text);
  const doc = { segments: [], conflicts: [], final: !!c.finalNewLine };
  for (const s of c.segments) {
    if (s.ours) {
      doc.conflicts.push({ ours: [...s.ours], theirs: [...s.theirs ?? []], takeOurs: false, takeTheirs: false, row: 0, resultLine: 0 });
      doc.segments.push({ conflict: doc.conflicts.length - 1 });
    } else doc.segments.push({ lines: [...s.lines ?? []] });
  }
  mr.doc = doc;
  mr.current = -1;
  mr.saved = null;
  mrBuildRows();
  mrRegenerate();
  mrMsg.hidden = true;
  mrBar.hidden = false;
  mrFile.textContent = path;
  mrFile.title = path;
  mrMove(1);
}

function mrUnmergeable(path, why) {
  mr.doc = null;
  mrMessage(`${path} cannot be merged here: ${why ?? 'it is binary, or one side deleted it'}.`);
  const p = document.createElement('p');
  for (const [side, label] of [['ours', 'Take Current'], ['theirs', 'Take Incoming']]) {
    const b = Object.assign(document.createElement('button'), { textContent: label });
    b.onclick = async () => { const n = await repo('takeSide', { paths: [path], side }); if (n) notice(n); };
    p.append(b, ' ');
  }
  mrMsg.append(p);
}

function mrMessage(text) {
  mrMsg.replaceChildren(Object.assign(document.createElement('p'), { textContent: text }));
  mrMsg.hidden = false;
  mrBar.hidden = true;
  for (const v of mrViews) v.set(0, 0);
}

// ---------- The sides ----------
// Both sides with the same number of rows: a conflict as long as its longer side, the shorter filled (GitM8 BuildRows).
function mrBuildRows() {
  const sides = [[], []], lines = [[], []];   // 0 theirs, 1 ours
  const add = (n, text, c, first) => {
    const side = sides[n];
    const num = text === null ? 0 : lines[n].push(text);
    side.push({ n: num, text: text ?? '', c, first });
  };
  for (const s of mr.doc.segments) {
    if (s.lines) { for (const l of s.lines) { add(0, l, -1, false); add(1, l, -1, false); } continue; }
    const c = mr.doc.conflicts[s.conflict];
    c.row = sides[0].length;
    for (let i = 0; i < Math.max(c.ours.length, c.theirs.length, 1); i++) {
      add(0, i < c.theirs.length ? c.theirs[i] : null, s.conflict, i === 0);
      add(1, i < c.ours.length ? c.ours[i] : null, s.conflict, i === 0);
    }
  }
  mr.rows = sides;
  const mode = modeOfPath(mr.path);
  mr.colours = lines.map(l => colourLines(l, mode));
  const width = Math.max(0, ...lines.flat().map(lineColumns)) + 10;
  for (const v of mrViews) v.set(sides[0].length, width);
}

function mrDrawRow(i, n) {
  const r = mr.rows[n][i];
  if (!r) return '<div class="dr"></div>';
  let cls = '', box = '';
  if (r.c >= 0) {
    const c = mr.doc.conflicts[r.c], taken = n === 1 ? c.takeOurs : c.takeTheirs;
    cls = taken ? 'conf-taken' : c.takeOurs || c.takeTheirs ? 'conf-out' : 'conf-un';
    if (r.c === mr.current) cls += ' cur-conf';
    if (r.first) box = `<input type="checkbox" data-c="${r.c}" data-side="${n}"${taken ? ' checked' : ''} title="Take the ${n === 1 ? 'current' : 'incoming'} lines">`;
  }
  const spans = r.n ? mr.colours[n]?.[r.n - 1] : null;
  return `<div class="dr ${cls}${r.n || r.c < 0 ? '' : ' fill'}"><span class="ln">${r.n || ''}</span><span class="tk">${box}</span>` +
    `<span class="lt">${lineHtml(r.text, spans, null)}</span></div>`;
}

function mrPaint() {
  for (const v of mrViews) v.paint(true);
  const total = mr.doc?.conflicts.length ?? 0, left = mr.doc?.conflicts.filter(c => !c.takeOurs && !c.takeTheirs).length ?? 0;
  mrCount.textContent = !total ? 'No conflicts' : `${left} of ${total} conflict${total === 1 ? '' : 's'} remaining`;
}

// ---------- The result ----------
// As MergeDocument.BuildResult: the agreed lines, a taken conflict's lines (ours then theirs), an unresolved one's
// marker block; joined with "\n", a final line end when the file had one.
function buildResult() {
  const lines = [];
  for (const s of mr.doc.segments) {
    if (s.lines) { lines.push(...s.lines); continue; }
    const c = mr.doc.conflicts[s.conflict];
    c.resultLine = lines.length;
    if (!c.takeOurs && !c.takeTheirs) {
      lines.push(`${OPEN} Current`, ...c.ours, MID, ...c.theirs, `${CLOSE} Incoming`);
      continue;
    }
    if (c.takeOurs) lines.push(...c.ours);
    if (c.takeTheirs) lines.push(...c.theirs);
  }
  return lines.length ? lines.join('\n') + (mr.doc.final ? '\n' : '') : '';
}

const hasMarkers = text => text.split('\n').some(l => l.startsWith(OPEN + ' ') || l.startsWith(CLOSE + ' '));

function mrRegenerate() {
  mrBox.value = buildResult();
  mr.edited = false;
  mrHighlight();
  mrPaint();
}

// The result's colours under the text box: the code's colours, the marker lines in the conflict colour.
let mrHlTimer = 0;
function mrHighlight() {
  clearTimeout(mrHlTimer);
  const lines = mrBox.value.split('\n');
  const colours = colourLines(lines, modeOfPath(mr.path));
  mrHl.innerHTML = lines.map((l, i) => /^(<{7}|={7}|>{7})( |$)/.test(l)
    ? `<span class="mr-marker">${escapeHtml(l) || ' '}</span>` : lineHtml(l, colours?.[i], null)).join('\n') + '\n ';
  mrHl.scrollTop = mrBox.scrollTop;
  mrHl.scrollLeft = mrBox.scrollLeft;
}
mrBox.addEventListener('input', () => {
  mr.edited = true;
  clearTimeout(mrHlTimer);
  mrHlTimer = setTimeout(mrHighlight, mrBox.value.length > 200000 ? 400 : 60);
});
mrBox.addEventListener('scroll', () => {
  mrHl.scrollTop = mrBox.scrollTop;
  mrHl.scrollLeft = mrBox.scrollLeft;
});
// Tab types a tab (GitM8's result box: AcceptsTab), kept in the box's undo.
mrBox.addEventListener('keydown', e => {
  if (e.key !== 'Tab' || e.ctrlKey || e.altKey || e.shiftKey) return;
  e.preventDefault();
  document.execCommand('insertText', false, '\t');
});

function mrScrollResult(c) {
  if (mr.edited) return;   // after edits by hand the line it was on says nothing
  const h = parseFloat(getComputedStyle(mrBox).lineHeight) || RowView.height || 18;
  mrBox.scrollTop = Math.max(0, c.resultLine * h - mrBox.clientHeight / 3);
}

// ---------- Taking sides ----------
const mrConfirmRebuild = async () => !mr.edited || !!(await ask('confirm', { text: 'Rebuild the result?',
  lines: ['The result has been edited by hand. Changing the selection rebuilds it and discards those edits.'] }))?.yes;

mrEl.addEventListener('change', async e => {
  const box = e.target.closest('input[data-c]');
  if (!box) return;
  const c = mr.doc.conflicts[+box.dataset.c], ours = box.dataset.side === '1', on = box.checked;
  if (await mrConfirmRebuild()) {
    if (ours) c.takeOurs = on; else c.takeTheirs = on;
    mr.current = +box.dataset.c;
    mrRegenerate();
    mrScrollResult(c);
  } else mrPaint();   // the box as it was
});

async function mrTakeAll(ours) {
  if (!mr.doc || !(await mrConfirmRebuild())) return;
  for (const c of mr.doc.conflicts) {
    c.takeOurs = ours;
    c.takeTheirs = !ours;
  }
  mrRegenerate();
}

// Next / previous conflict, round (GitM8 MoveToConflict): its rows three from the top, the result there.
function mrMove(step) {
  const count = mr.doc?.conflicts.length ?? 0;
  if (!count) return;
  mr.current = mr.current < 0 && step < 0 ? count - 1 : (mr.current + step + count) % count;
  const c = mr.doc.conflicts[mr.current];
  mrViews[0].el.scrollTop = Math.max(0, c.row - 3) * mrViews[0].rowHeight;
  mrScrollResult(c);
  mrPaint();
}

async function mrSave() {
  if (!mr.doc) return;
  const text = mrBox.value, path = mr.path;
  if (hasMarkers(text)) {
    const answer = await ask('confirm', { text: 'Save with conflict markers?', lines: ['The result still contains conflict markers: the file stays unmerged.'] });
    if (!answer?.yes) return;
  }
  mr.saved = path;
  const n = await repo('saveMerge', { path, text });
  if (n) notice(n);
  if (n?.ok) mr.edited = false;
}

mrBar.addEventListener('click', e => {
  const b = e.target.closest('button[data-do]');
  if (!b) return;
  ({ allOurs: () => mrTakeAll(true), allTheirs: () => mrTakeAll(false), prev: () => mrMove(-1), next: () => mrMove(1), save: mrSave })[b.dataset.do]?.();
});

// F7 / Shift+F7, Ctrl+S: here, before pane.js passes keys to the window.
addEventListener('keydown', e => {
  if (e.defaultPrevented || !mr.doc) return;
  if (e.key === 'F7' && !e.ctrlKey && !e.altKey) { e.preventDefault(); e.stopPropagation(); mrMove(e.shiftKey ? -1 : 1); }
  else if (e.ctrlKey && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 's') { e.preventDefault(); e.stopPropagation(); mrSave(); }
}, true);

// The splitter between the sides and the result: their share of the height, in %.
mrSplit.addEventListener('pointerdown', e => {
  e.preventDefault();
  mrSplit.setPointerCapture(e.pointerId);
  mrSplit.classList.add('on');
  const r = mrEl.getBoundingClientRect(), top = mrEl.querySelector('.mr-top').getBoundingClientRect().top;
  const move = ev => {
    const share = Math.max(10, Math.min(90, (ev.clientY - top) / (r.bottom - top) * 100));
    mrEl.style.setProperty('--mr-top', share.toFixed(1));
  };
  const up = () => {
    mrSplit.classList.remove('on');
    mrSplit.removeEventListener('pointermove', move);
    mrSplit.removeEventListener('pointerup', up);
  };
  mrSplit.addEventListener('pointermove', move);
  mrSplit.addEventListener('pointerup', up);
});

// For the tests over CDP: what is shown, in short.
globalThis.mergePaneState = () => ({
  path: mr.path, conflicts: mr.doc?.conflicts.map(c => ({ ours: c.takeOurs, theirs: c.takeTheirs, row: c.row, resultLine: c.resultLine })),
  rows: mr.rows[0].length, edited: mr.edited, message: mrMsg.hidden ? null : mrMsg.textContent, count: mrCount.textContent,
});
