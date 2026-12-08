'use strict';
// A menu of the page's own (the pane head's menu, Foldex's plan 12 3.2): items with a check
// mark or a colour swatch, greyed out when not possible, submenus that open beside them. Closed by a click outside,
// Esc, or choosing. A submenu opens to the right, or to the left when there is no room; a menu whose submenus open to
// the left has its arrows at the left. Keys: Up / Down, Right opens a submenu,
// Left closes it (the other way round where it opens to the left), Enter chooses.
// Any button (or other element) whose left click opened a menu is its opener: a click on it while the menu is open
// closes the menu, and does not open it again (for every opener, whether it opens on mousedown or on click, at once
// or after an answer of the host).
//
// An item: '-' (a line) or { label, run, enabled (default true), checked, swatch (a CSS colour), items (a submenu),
// indent (steps in, for a tree), guides (its tree lines, panes.js treeGuides), mark (an element right of the label: a
// profile's lock, projectmenu.js), icon (an <img>, in the check mark's
// column), key (shown at the right), title (its tooltip), context (items: its own menu, opened beside it as a submenu
// by a right-click on it, or the menu key or Shift+F10 while it is lit) }.

let openMenus = [];   // the menu and its open submenus, outermost first
let menuDown = null;    // the last left mousedown outside a menu: { target, time }; a menu opened soon after is its
let menuOpener = null;  // opener's (the element of that mousedown)
let menuSwallow = null; // the opener clicked to close: the click that follows does nothing
const MenuOpenerTime = 1500;   // ms from that mousedown to the menu, as for a menu that waits for the host

function closeMenus(from = 0) {
  for (const m of openMenus.splice(from)) {
    m.el.remove();
    m.closed?.();
  }
}

// A docked pane's page is a frame as large as its pane: a menu drawn there would have to fit inside it. So its menus
// are drawn by its window's page, over the whole window (panechannel.js menuHere): the items go there with an id for
// each command, a choice comes back (menuRun) and runs here. Here a stand-in stays in openMenus while it is open, so
// the opener closes it again, the keys go to it (passed on to the window) and closeMenus closes it there too. A
// floating pane's page is its own window and draws its own.
const menusInWindow = () => typeof toWindow === 'function' && parent !== window;
let paneMenuRuns = [], paneMenuSerial = 0;
function menuInWindow(x, y, items, focus) {
  const runs = [];
  const flat = list => list.map(item => item === '-' ? '-' : {
    label: item.label, checked: !!item.checked, enabled: item.enabled !== false, key: item.key, title: item.title,
    swatch: item.swatch, indent: item.indent, guides: item.guides, mark: item.mark?.outerHTML,
    icon: item.icon ? { src: item.icon.src, className: item.icon.className } : undefined,
    items: item.items ? flat(item.items) : undefined, context: item.context ? flat(item.context) : undefined,
    id: item.run ? (runs.push(item.run), runs.length - 1) : undefined,
  });
  const sent = flat(items);
  closeMenus();
  paneMenuRuns = runs;
  const serial = ++paneMenuSerial;
  const stand = {
    el: { remove: () => {} }, rows: [],
    closed: () => { if (stand.shown) { stand.shown = false; toWindow({ kind: 'menuClose', serial }); } dispatchEvent(new Event('panemenu')); },
    key: e => { toWindow({ kind: 'menuKey', key: e.key, shiftKey: e.shiftKey }); return true; },
    shown: true, serial,
  };
  openMenus.push(stand);
  menuOpener = menuDown && performance.now() - menuDown.time < MenuOpenerTime ? menuDown.target : null;
  menuDown = null;
  toWindow({ kind: 'menuShow', x, y, items: sent, focus, serial });
  dispatchEvent(new Event('panemenu'));
  return stand;
}
// What the window says of a menu it draws for this page: closed there (a choice, Esc, a click elsewhere), or a
// choice to run. True when it was one of those.
function paneMenuMessage(m) {
  if (m.kind === 'menuClosed') {
    const stand = openMenus[0];
    if (stand?.serial === m.serial) { stand.shown = false; closeMenus(); }
    return true;
  }
  if (m.kind === 'menuRun') {
    if (m.serial === paneMenuSerial) paneMenuRuns[m.id]?.();
    return true;
  }
  return false;
}

// One menu open in the whole window (CLAUDE.md, Menus): its panes are pages of their own (frames, floating windows),
// each with its own menus, and a press in one page is not seen by another. A press anywhere, or a menu opening, closes
// the menus of every other page: a pane's page tells its window (menusClose), the window tells every pane's page that
// is shown, but the one it came from (closeMenus; panechannel.js).
function closeOtherMenus() {
  if (typeof toWindow === 'function') return toWindow({ kind: 'menusClose' });
  if (typeof paneChannels !== 'undefined') closePanesMenus(null);
}
function closePanesMenus(except) {
  for (const ch of paneChannels.values())
    if (ch !== except && (ch.floating ? ch.floatReady : ch.ready)) ch.send({ kind: 'closeMenus' });
}

// The wheel over a pane that is not active, passed on by the window (app.js): the element under it here that can scroll
// that way scrolls, as the wheel itself would. Here, as every pane's page loads this file.
function wheelHere({ x, y, dx, dy, mode }) {
  const unit = mode === 1 ? 16 : mode === 2 ? innerHeight : 1;   // pixels, lines, pages
  for (let el = document.elementFromPoint(x, y); el; el = el.parentElement) {
    const s = getComputedStyle(el);
    const down = dy && /auto|scroll/.test(s.overflowY) && el.scrollHeight > el.clientHeight;
    const across = dx && /auto|scroll/.test(s.overflowX) && el.scrollWidth > el.clientWidth;
    if (down || across) return el.scrollBy({ left: across ? dx * unit : 0, top: down ? dy * unit : 0 });
  }
  document.scrollingElement?.scrollBy(dx * unit, dy * unit);
}

function openMenu(x, y, items, level = 0, back = null, { focus = true, others = true } = {}) {
  if (level === 0 && menusInWindow()) return menuInWindow(x, y, items, focus);
  closeMenus(level);
  if (level === 0 && others) closeOtherMenus();
  const el = document.createElement('div');
  el.className = 'menu';
  el.tabIndex = -1;
  const rows = [];
  for (const item of items) {
    if (item === '-') {
      el.append(Object.assign(document.createElement('div'), { className: 'menu-line' }));
      continue;
    }
    const row = document.createElement('div');
    row.className = 'menu-item' + (item.enabled === false ? ' off' : '') + (item.items ? ' sub' : '');
    const check = document.createElement('span');
    check.className = 'menu-check';
    if (item.swatch) {
      check.classList.add('swatch');
      check.style.background = item.swatch;
    }
    if (item.checked) check.classList.add('on');
    if (item.icon) {
      check.classList.add('icon');
      check.append(item.icon);
    }
    const label = document.createElement('span');
    label.className = 'menu-label';
    label.textContent = item.label;
    if (item.indent) label.style.paddingLeft = `${item.indent * 14}px`;
    if (item.title) row.title = item.title;
    // Its tree lines over the whole row (it is positioned), so they join the rows above and below; the label starts
    // 26 px in (padding 8, the check mark 10, the gap 8).
    if (item.guides) row.append(...guideElements(item.guides, k => 30 + 14 * k, 8));
    row.append(check, label);
    if (item.mark) row.append(item.mark);
    if (item.key) row.append(Object.assign(document.createElement('span'), { className: 'menu-key', textContent: item.key }));
    row.addEventListener('mouseenter', () => hover(rows.indexOf(row)));
    row.addEventListener('mousedown', e => {
      e.preventDefault();
      e.stopPropagation();
      if (e.button === 2 && item.context) return openContext(rows.indexOf(row));
      choose(rows.indexOf(row));
    });
    row.addEventListener('contextmenu', e => e.preventDefault());
    el.append(row);
    rows.push(row);
    row.item = item;
  }
  // Over a modal dialog it goes inside that dialog (the top layer), else the dialog would cover it.
  ([...document.querySelectorAll('dialog[open]')].pop() ?? document.body).append(el);
  // Kept inside the window; a submenu that does not fit at the right goes to the left of its menu (back: that left).
  const r = el.getBoundingClientRect();
  const left = back !== null && (openMenus[level - 1].leftward || x + r.width > innerWidth - 2) ? back - r.width
    : Math.min(x, innerWidth - r.width - 2);
  el.style.left = `${Math.max(0, left)}px`;
  el.style.top = `${Math.max(0, Math.min(y, innerHeight - r.height - 2))}px`;
  // Its submenus open to the left when one as wide as this menu would not fit at its right.
  const leftward = Math.max(0, left) + 2 * r.width > innerWidth - 2;
  el.classList.toggle('leftward', leftward);
  const menu = { el, rows, at: -1, leftward };
  openMenus.push(menu);

  // An item lit; its submenu opened when `open` (the mouse; with the keys only Right and Enter open one).
  function hover(k, open = true) {
    rows.forEach((row, i) => row.classList.toggle('hot', i === k));
    menu.at = k;
    const item = rows[k]?.item;
    if (open && item?.items && item.enabled !== false) {
      const rr = rows[k].getBoundingClientRect();
      openMenu(rr.right - 2, rr.top - 4, item.items, level + 1, rr.left + 2);
    } else closeMenus(level + 1);
  }

  function choose(k) {
    const item = rows[k]?.item;
    if (!item || item.enabled === false) return;
    if (item.items) return hover(k);
    closeMenus();
    item.run?.();
  }

  // An item's own menu (its context), beside it as a submenu.
  function openContext(k) {
    const item = rows[k]?.item;
    if (!item?.context || item.enabled === false) return;
    hover(k, false);
    const rr = rows[k].getBoundingClientRect();
    openMenu(rr.right - 2, rr.top - 4, item.context, level + 1, rr.left + 2);
  }

  menu.key = e => {
    const live = rows.map((row, i) => i).filter(i => rows[i].item.enabled !== false);
    const pos = live.indexOf(menu.at);
    if (e.key === 'ArrowDown') hover(live[(pos + 1) % live.length], false);
    else if (e.key === 'ArrowUp') hover(live[(pos - 1 + live.length) % live.length], false);
    else if (e.key === (leftward ? 'ArrowLeft' : 'ArrowRight') && rows[menu.at]?.item.items) {
      hover(menu.at);
      if (openMenus.length > level + 1) openMenus.at(-1).key({ key: 'ArrowDown' });
    } else if ((e.key === 'ContextMenu' || e.key === 'F10' && e.shiftKey) && rows[menu.at]?.item.context) {
      openContext(menu.at);
      if (openMenus.length > level + 1) openMenus.at(-1).key({ key: 'ArrowDown' });
    } else if (e.key === (openMenus[level - 1]?.leftward ? 'ArrowRight' : 'ArrowLeft') && level > 0) closeMenus(level);
    else if (e.key === 'Enter') choose(menu.at);
    else if (e.key === 'Escape') closeMenus(level > 0 ? level : 0);
    else return false;
    return true;
  };
  if (level === 0) {
    menuOpener = menuDown && performance.now() - menuDown.time < MenuOpenerTime ? menuDown.target : null;
    menuDown = null;
    if (focus) el.focus();   // a text field's menu leaves the keyboard in the field (fieldMenu): it would lose what was typed
  }
  return menu;
}

document.addEventListener('mousedown', e => {
  menuSwallow = null;
  if (e.target.closest('.menu')) return;
  closeOtherMenus();
  const again = openMenus.length > 0 && e.button === 0 && menuOpener?.isConnected && menuOpener.contains(e.target);
  if (openMenus.length) closeMenus();
  if (again) {
    // Its opener again: closed, and its own handlers do not open it once more.
    e.preventDefault();
    e.stopPropagation();
    menuSwallow = menuOpener;
    menuOpener = menuDown = null;
    return;
  }
  menuDown = e.button === 0 ? { target: e.target, time: performance.now() } : null;
}, true);
document.addEventListener('click', e => {
  if (menuSwallow?.contains(e.target)) {
    e.preventDefault();
    e.stopPropagation();
  }
  menuSwallow = null;
}, true);

// The keys go to the innermost open menu, before keys.json's (a menu is modal while open).
document.addEventListener('keydown', e => {
  menuDown = null;   // a menu opened by a key has no opener
  if (!openMenus.length) return;
  if (openMenus.at(-1).key(e) !== false || e.key.length === 1) {
    e.preventDefault();
    e.stopPropagation();
  }
}, true);

// A text field's right-click: Commix's own edit menu, not WebView2's (the user's choice; LexPen keeps WebView2's).
// Each item works on the field's selection as it was when the menu opened; Paste reads the clipboard (the host allows
// Commix's pages, WebFiles.ClipboardRead) and types it, so Undo takes it back.
addEventListener('contextmenu', e => {
  const f = e.target.closest?.('input, textarea');
  if (!f || f.disabled || f.tagName === 'INPUT' && !['text', 'search', 'url', 'email', 'password', ''].includes(f.type)) return;
  e.preventDefault();
  e.stopPropagation();
  fieldMenu(f, e.clientX, e.clientY);
}, true);

function fieldMenu(f, x, y) {
  const from = f.selectionStart ?? 0, to = f.selectionEnd ?? 0, picked = to > from, readOnly = f.readOnly;
  const back = () => { f.focus(); f.setSelectionRange(from, to); };
  const command = name => () => { back(); document.execCommand(name); };
  openMenu(x, y, [
    { label: 'Undo', key: 'Ctrl+Z', enabled: !readOnly, run: command('undo') },
    '-',
    { label: 'Cut', key: 'Ctrl+X', enabled: picked && !readOnly, run: command('cut') },
    { label: 'Copy', key: 'Ctrl+C', enabled: picked, run: command('copy') },
    { label: 'Paste', key: 'Ctrl+V', enabled: !readOnly, run: async () => {
      back();
      let text = '';
      try { text = await navigator.clipboard.readText(); } catch { return; }
      back();
      if (text) document.execCommand('insertText', false, text);
    } },
    { label: 'Delete', key: 'Del', enabled: picked && !readOnly, run: command('delete') },
    '-',
    { label: 'Select all', key: 'Ctrl+A', enabled: !!f.value, run: () => { f.focus(); f.select(); } },
  ], 0, null, { focus: false });
}

// ---------- Hints drawn by the page (as Imostra) ----------

// Every element's hint (its title) shown by the page itself instead of the browser, which puts it under the mouse
// pointer: at the pointer moved by the settings hintOffsetX / hintOffsetY (look.js: --hint-dx, --hint-dy; a pane's own
// page gets them with the window's look), within the page. A title is moved to data-hint the moment it is set (an
// observer of the whole page), so the browser never has one to show, also on rows drawn again under the mouse. Drawn again with the same hint, the hint shown stays.
const HintDelay = 500;   // ms the mouse rests before a hint shows; chosen, not measured
const hint = { el: null, tail: null, of: null, text: null, timer: 0, x: 0, y: 0 };
function hintTake(el) {
  if (el.tagName === 'IFRAME') return;   // a pane's frame: its title names it for screen readers; the browser shows none
  const t = el.getAttribute?.('title');
  if (t === null || t === undefined) return;
  el.removeAttribute('title');
  if (t) el.dataset.hint = t;
  else delete el.dataset.hint;
}
function hintHide() {
  clearTimeout(hint.timer);
  hint.el?.remove();
  hint.tail?.remove();
  Object.assign(hint, { el: null, tail: null, of: null, text: null });
}
function hintShow() {
  if (!hint.text) return;   // its element may have been drawn again meanwhile: the hint is the same
  if (document.documentElement.dataset.hints === 'off') return;   // the setting hintsShown (look.js)
  const css = getComputedStyle(document.documentElement);
  const dx = parseFloat(css.getPropertyValue('--hint-dx')) || 0, dy = parseFloat(css.getPropertyValue('--hint-dy')) || 0;
  const el = hint.el = document.createElement('div');
  el.className = 'page-hint';
  el.textContent = hint.text;
  document.body.append(el);
  // Within the page: past its right or bottom edge, it goes left of or above the pointer instead; never past its left
  // or top edge (an offset below 0).
  const w = el.offsetWidth, h = el.offsetHeight;
  const x = Math.max(0, hint.x + dx + w <= innerWidth ? hint.x + dx : hint.x - w);
  const y = Math.max(0, hint.y + dy + h <= innerHeight ? hint.y + dy : hint.y - h);
  el.style.left = `${x}px`;
  el.style.top = `${y}px`;
  if ((dx > 0 || dy > 0) && document.documentElement.dataset.hintTail !== 'off') hint.tail = hintTail(el.getBoundingClientRect(), hint.x, hint.y);
}

// The mark from the hint to the pointer, as a comic's balloon: a point 3 px short of (px, py), its base on the hint's side nearest
// to it, drawn over the hint's border so they join; none when the pointer is at or in the hint.
function hintTail(r, px, py) {
  const inset = 2;   // how far into the hint the base reaches, over its border
  // The base's half width: 12 px, less on a side too short for it.
  const across = py <= r.top - 4 || py >= r.bottom + 4 ? r.width : r.height;
  const half = Math.max(3, Math.min(12, across / 2 - 6));
  let b1, b2;
  if (py <= r.top - 4) {
    const cx = Math.min(Math.max(px, r.left + half + 4), r.right - half - 4);
    [b1, b2] = [[cx - half, r.top + inset], [cx + half, r.top + inset]];
  } else if (py >= r.bottom + 4) {
    const cx = Math.min(Math.max(px, r.left + half + 4), r.right - half - 4);
    [b1, b2] = [[cx - half, r.bottom - inset], [cx + half, r.bottom - inset]];
  } else if (px <= r.left - 4) {
    const cy = Math.min(Math.max(py, r.top + half + 4), r.bottom - half - 4);
    [b1, b2] = [[r.left + inset, cy - half], [r.left + inset, cy + half]];
  } else if (px >= r.right + 4) {
    const cy = Math.min(Math.max(py, r.top + half + 4), r.bottom - half - 4);
    [b1, b2] = [[r.right - inset, cy - half], [r.right - inset, cy + half]];
  } else return null;
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('class', 'page-hint-tail');
  Object.assign(svg.style, { left: '0', top: '0', width: `${innerWidth}px`, height: `${innerHeight}px` });
  const path = document.createElementNS(ns, 'path');
  // Its point a little short of the pointer, towards the hint, so the pointer does not cover it.
  const gap = 3, mx = (b1[0] + b2[0]) / 2 - px, my = (b1[1] + b2[1]) / 2 - py, len = Math.hypot(mx, my);
  if (len <= gap + 4) return null;
  const ax = px + mx / len * gap, ay = py + my / len * gap;
  path.setAttribute('d', `M ${b1[0]} ${b1[1]} L ${ax} ${ay} L ${b2[0]} ${b2[1]}`);
  svg.append(path);
  document.body.append(svg);
  return svg;
}
if (typeof document !== 'undefined') {
  for (const el of document.querySelectorAll('[title]')) hintTake(el);
  new MutationObserver(records => {
    for (const r of records) {
      if (r.type === 'attributes') hintTake(r.target);
      else for (const n of r.addedNodes) if (n.nodeType === 1) {
        hintTake(n);
        for (const el of n.querySelectorAll('[title]')) hintTake(el);
      }
    }
  }).observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ['title'] });
  document.addEventListener('mouseover', e => {
    const of = e.target.closest?.('[data-hint]');
    if (of === hint.of) return;
    const text = of?.dataset.hint ?? null;
    if (of && text && text === hint.text) return void (hint.of = of);   // drawn again: the hint (shown or waiting) stays
    hintHide();
    if (!of || !text) return;
    Object.assign(hint, { of, text, x: e.clientX, y: e.clientY });
    hint.timer = setTimeout(hintShow, HintDelay);
  }, true);
  document.addEventListener('mousemove', e => {
    if (hint.el) return;   // shown: it stays where it came
    hint.x = e.clientX;
    hint.y = e.clientY;
  }, true);
  document.addEventListener('mouseout', e => {
    if (hint.of && hint.of.isConnected && (!e.relatedTarget || !hint.of.contains(e.relatedTarget))) {
      // Onto an element drawn in its place with the same hint: mouseover keeps it.
      if (!e.relatedTarget?.closest?.('[data-hint]') || e.relatedTarget.closest('[data-hint]').dataset.hint !== hint.text) hintHide();
    }
  }, true);
  for (const type of ['mousedown', 'keydown', 'wheel', 'blur']) addEventListener(type, hintHide, true);
}
