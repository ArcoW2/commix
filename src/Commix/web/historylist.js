'use strict';
// A list of rows drawn as Foldex's lists are (app.css .row, .selected, .focused; the row height and the highlights
// from the window's look), for the History and Commit files pages. Only the rows in view are made (a history has
// thousands of commits): a spacer as high as every row together, the rows in view placed on it, made again as it
// scrolls. One focused row, which is also the selected one (these lists act on one item). Rows that cannot have the
// focus (History's section headers, "Load older commits") are skipped by the keys.
//
//   new HistoryList(box, { render(i) -> element, focusable(i), focused(i, how), menu(i, x, y), click(i, e), key(e) })
//   list.count = n; list.draw(); list.focusAt(i, how); list.focus (the index, -1: none)
// `how` says what moved the focus: 'key', 'mouse' or 'code' (the page itself, not the user).

class HistoryList {
  constructor(box, handlers) {
    this.box = box;
    this.h = handlers;
    this.count = 0;
    this.focus = -1;
    this.rowH = 22;
    this.inner = document.createElement('div');
    this.inner.className = 'rows';
    box.replaceChildren(this.inner);
    box.addEventListener('scroll', () => this.later());
    new ResizeObserver(() => this.later()).observe(box);
    // The look changed (pane.js applyPaneLook sets the root's values): the row height may have.
    new MutationObserver(() => this.relayout()).observe(document.documentElement, { attributes: true, attributeFilter: ['style'] });
    box.addEventListener('keydown', e => this.onKey(e));
    box.addEventListener('pointerdown', e => this.onPress(e));
    box.addEventListener('click', e => {
      const i = this.indexOf(e.target);
      if (i >= 0) this.h.click?.(i, e);
    });
    box.addEventListener('contextmenu', e => {
      e.preventDefault();
      e.stopPropagation();   // not the floating pane's own menu (pane.js)
      const i = this.indexOf(e.target);
      if (i >= 0 && this.focusable(i)) this.h.menu?.(i, e.clientX, e.clientY);
    });
    this.relayout();
  }

  focusable(i) { return i >= 0 && i < this.count && (this.h.focusable?.(i) ?? true); }

  indexOf(el) {
    const row = el.closest?.('.row');
    return row && this.inner.contains(row) ? Number(row.dataset.i) : -1;
  }

  relayout() {
    const h = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--row-height'));
    this.rowH = h > 0 ? h : 22;
    this.draw();
  }

  later() {
    if (this.pending) return;
    this.pending = requestAnimationFrame(() => {
      this.pending = 0;
      this.draw();
    });
  }

  // The rows in view (and a few around them) made again.
  draw() {
    const h = this.rowH;
    this.inner.style.height = `${this.count * h}px`;
    const from = Math.max(0, Math.floor(this.box.scrollTop / h) - 4);
    const to = Math.min(this.count, Math.ceil((this.box.scrollTop + this.box.clientHeight) / h) + 4);
    const rows = [];
    for (let i = from; i < to; i++) {
      const row = this.h.render(i);
      row.classList.add('row');
      if (i % 2) row.classList.add('odd');
      if (i === this.focus) row.classList.add('selected', 'focused');
      row.dataset.i = i;
      row.style.top = `${i * h}px`;
      row.style.height = row.style.lineHeight = `${h}px`;
      rows.push(row);
    }
    this.inner.replaceChildren(...rows);
  }

  // The focus on row i (or the nearest focusable one from there in `dir`), in view; its pane told (focused).
  focusAt(i, how = 'code', dir = 1) {
    if (!this.count) {
      this.focus = -1;
      this.draw();
      return;
    }
    i = Math.max(0, Math.min(this.count - 1, i));
    let j = i;
    while (j >= 0 && j < this.count && !this.focusable(j)) j += dir;
    if (j < 0 || j >= this.count) for (j = i; j >= 0 && j < this.count && !this.focusable(j); j -= dir);
    if (j < 0 || j >= this.count) return;
    const changed = j !== this.focus;
    this.focus = j;
    this.inView(j);
    this.draw();
    if (changed) this.h.focused?.(j, how);
  }

  inView(i) {
    const h = this.rowH, top = i * h, box = this.box;
    if (top < box.scrollTop) box.scrollTop = top;
    else if (top + h > box.scrollTop + box.clientHeight) box.scrollTop = top + h - box.clientHeight;
  }

  onPress(e) {
    const i = this.indexOf(e.target);
    if (i < 0 || (e.button !== 0 && e.button !== 2)) return;
    if (this.focusable(i)) this.focusAt(i, 'mouse');
  }

  onKey(e) {
    if (this.h.key?.(e)) return;
    if (e.altKey || e.metaKey) return;
    const page = Math.max(1, Math.floor(this.box.clientHeight / this.rowH) - 1);
    const at = this.focus;
    let to = null, dir = 1;
    switch (e.key) {
      case 'ArrowDown': to = at + 1; break;
      case 'ArrowUp': to = at - 1; dir = -1; break;
      case 'PageDown': to = at + page; break;
      case 'PageUp': to = at - page; dir = -1; break;
      case 'Home': to = 0; break;
      case 'End': to = this.count - 1; dir = -1; break;
      case 'ContextMenu': case 'F10':
        if (e.key === 'F10' && !e.shiftKey) return;
        if (at >= 0) {
          const r = this.inner.querySelector(`.row[data-i="${at}"]`)?.getBoundingClientRect();
          if (r) this.h.menu?.(at, r.left + 24, r.bottom);
        }
        e.preventDefault();
        return;
      default: return;
    }
    if (e.ctrlKey || e.shiftKey) return;
    e.preventDefault();
    if (at < 0) to = dir > 0 ? 0 : this.count - 1;
    this.focusAt(to, 'key', dir);
  }
}

// Text to the clipboard (the host's, as the window's Copy does).
const copyText = text => chrome.webview.postMessage({ op: 'copyText', text });

// An element with a class and a text.
function el(tag, className = '', text = '') {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text) e.textContent = text;
  return e;
}
