'use strict';
// What the Diff and Merge panes share (docs/plans/executed/PLAN-rebuild-foldex-architecture.md 3.11): a text as lines, the syntax
// colours of a file's lines (CodeMirror's run mode, no editor; the token classes drawn in the theme's code colours,
// diff.css), a line as HTML with its colours and marks, and a list of rows that draws only the rows in view, so a
// file of thousands of lines stays quick. No repository or pane knowledge: diffpane.js and merge.js use it.

// A text as its lines ("\r\n" and "\n" alike) and whether its last line ends with a line end. Null or "": no lines.
function textLines(text) {
  if (text == null || text === '') return { lines: [], final: false };
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const final = lines[lines.length - 1] === '';
  if (final) lines.pop();
  return { lines, final };
}

const escapeHtml = s => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

// The CodeMirror mode of a path by its extension (repo.js languages, from defaults\languages.json); null: plain text.
function modeOfPath(path) {
  const m = /\.[^.\\/]+$/.exec(path ?? '');
  return (m && languages?.[m[0].toLowerCase()]) || null;
}

// A token's style (CodeMirror's, "variable-2 def", ...) as one of the theme's code colours (app.css --keyword, ...).
const TOKEN_COLOURS = {
  keyword: 'keyword', builtin: 'keyword', tag: 'keyword', bracket: 'keyword',
  string: 'string', 'string-2': 'string',
  comment: 'comment',
  number: 'number', atom: 'number',
  def: 'title', type: 'title', 'variable-3': 'title', header: 'title',
  attribute: 'attr', property: 'attr', meta: 'attr', qualifier: 'attr',
};
const tokenColour = style => style.split(' ').map(s => TOKEN_COLOURS[s]).find(Boolean) ?? null;

// Above this many characters a text is not coloured (LexPen measured about 180 ms a MB for its preview).
const COLOUR_MAX = 2 * 1024 * 1024;

// The colours of lines: per line [[from, to, colour]], or null (no mode, too large, no CodeMirror).
function colourLines(lines, mode) {
  if (!mode || !globalThis.CodeMirror?.runMode || !lines.length) return null;
  const text = lines.join('\n');
  if (text.length > COLOUR_MAX) return null;
  const out = [[]];
  let col = 0;
  try {
    CodeMirror.runMode(text, mode, (token, style) => {
      if (token === '\n') { out.push([]); col = 0; return; }
      const colour = style ? tokenColour(style) : null;
      if (colour) out[out.length - 1].push([col, col + token.length, colour]);
      col += token.length;
    });
  } catch { return null; }   // a mode that fails on odd input: plain text
  return out;
}

// A line as HTML: its colours (spans [[from, to, colour]]) and its marks (ranges [[from, to]], the changed characters)
// over them. Both sorted and not overlapping among themselves.
function lineHtml(text, spans, marks) {
  if (!text) return '';
  if (!spans?.length && !marks?.length) return escapeHtml(text);
  const cuts = new Set([0, text.length]);
  for (const [f, t] of spans ?? []) { cuts.add(f); cuts.add(t); }
  for (const [f, t] of marks ?? []) { cuts.add(f); cuts.add(t); }
  const points = [...cuts].filter(x => x >= 0 && x <= text.length).sort((x, y) => x - y);
  let html = '', si = 0, mi = 0;
  for (let k = 0; k < points.length - 1; k++) {
    const f = points[k], t = points[k + 1];
    while (spans && si < spans.length && spans[si][1] <= f) si++;
    while (marks && mi < marks.length && marks[mi][1] <= f) mi++;
    const colour = spans && si < spans.length && spans[si][0] <= f ? spans[si][2] : null;
    const marked = marks && mi < marks.length && marks[mi][0] <= f;
    const piece = escapeHtml(text.slice(f, t));
    const cls = [colour && 'tk-' + colour, marked && 'dm-char'].filter(Boolean).join(' ');
    html += cls ? `<span class="${cls}">${piece}</span>` : piece;
  }
  return html;
}

// How wide a line is in characters, a tab counted as up to the next multiple of four.
function lineColumns(text) {
  if (!text.includes('\t')) return text.length;
  let col = 0;
  for (const c of text) col = c === '\t' ? col + 4 - (col % 4) : col + 1;
  return col;
}

// ---------- Rows in view ----------
// A scrolling element with `count` rows of one height; only the rows in view (and a few around them) are in the page.
// `draw(i)` gives a row's HTML (its outer element with class "dr"; this sets its top). `width` in characters (ch) sets
// how far it scrolls sideways. The row height comes from a probe line in the code font, so a font change redraws.
class RowView {
  constructor(el, draw) {
    this.el = el;
    this.draw = draw;
    this.count = 0;
    this.inner = Object.assign(document.createElement('div'), { className: 'rv-inner' });
    el.replaceChildren(this.inner);
    el.addEventListener('scroll', () => this.paint());
    new ResizeObserver(() => this.paint()).observe(el);
  }

  get rowHeight() { return RowView.height || 18; }

  set(count, widthCh) {
    this.count = count;
    this.widthCh = widthCh;
    this.inner.style.height = `${count * this.rowHeight}px`;
    this.inner.style.width = widthCh ? `max(100%, ${widthCh}ch)` : '100%';
    this.paint(true);
  }

  // The rows in view drawn again (`all`: also when the same rows are in view).
  paint(all = true) {
    const h = this.rowHeight, top = this.el.scrollTop, view = this.el.clientHeight || 600;
    const first = Math.max(0, Math.floor(top / h) - 10), last = Math.min(this.count, Math.ceil((top + view) / h) + 10);
    if (!all && first === this.first && last === this.last) return;
    this.first = first;
    this.last = last;
    let html = '';
    for (let i = first; i < last; i++) html += this.draw(i).replace('<div class="dr', `<div style="top:${i * h}px" data-row="${i}" class="dr`);
    this.inner.innerHTML = html;
  }

  // The row at a point of the page (clientY), clamped to the rows there are.
  rowAt(clientY) {
    const r = this.el.getBoundingClientRect();
    return Math.max(0, Math.min(this.count - 1, Math.floor((clientY - r.top + this.el.scrollTop) / this.rowHeight)));
  }

  // Row i in view: where it is already in view nothing moves; else it comes `at` of the way down (0 the top).
  reveal(i, at = null) {
    const h = this.rowHeight, top = i * h, view = this.el.clientHeight;
    if (at === null && top >= this.el.scrollTop && top + h <= this.el.scrollTop + view) return;
    this.el.scrollTop = at === null ? (top < this.el.scrollTop ? top : top + h - view) : Math.max(0, top - view * at);
  }
}

// The row height of the code font, measured once the page is laid out and again when the font changes; every RowView
// in `RowView.views` is drawn again then.
RowView.views = [];
function watchRowHeight() {
  const probe = Object.assign(document.createElement('div'), { className: 'dr-probe', textContent: 'Mg' });
  document.body.append(probe);
  const measure = () => {
    const h = Math.max(8, Math.round(probe.getBoundingClientRect().height));
    if (h === RowView.height) return;
    RowView.height = h;
    document.documentElement.style.setProperty('--row-h', `${h}px`);
    for (const v of RowView.views) v.set(v.count, v.widthCh);
  };
  new ResizeObserver(measure).observe(probe);
  measure();
}

// Two RowViews scrolling as one (side by side: the Diff's two columns, the Merge's two sides).
function scrollTogether(a, b) {
  let busy = false;
  const follow = (from, to) => from.el.addEventListener('scroll', () => {
    if (busy) return;
    busy = true;
    to.el.scrollTop = from.el.scrollTop;
    to.el.scrollLeft = from.el.scrollLeft;
    busy = false;
  });
  follow(a, b);
  follow(b, a);
}
