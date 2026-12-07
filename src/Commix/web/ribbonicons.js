'use strict';
// The ribbon's icons (Foldex's plan 19 3.3; as LexPen's ribbonicons.js): a drawing per
// action, on a 16-unit grid, stroked in the text colour so every theme colours it; small 16 px with lines of 1.4, large
// 32 px with lines of 1.0. A button by its call: the action's name, with its parameter after a space where the parameter
// makes another drawing ("history.labels tag"). An action that shows a pane or opens a window (RIBBON_PANEL_ACTIONS) is
// a small window with its drawing inside: at 32 px the drawing at 0.66, at 16 px a drawing made for that size. Labels in
// the arrays are the drawings' names, for the overview (the plan's icon sheets). Foldex's and LexPen's drawings where the
// action means the same (Settings, F1, Projects, the panes); Git's own drawn for Commix.
const RIBBON_ICONS = (() => {
  const p = d => `<path d="${d}"/>`;
  const t = (x, y, s, txt, w = 600) => `<text x="${x}" y="${y}" font-size="${s}" font-weight="${w}" fill="currentColor" stroke="none" font-family="Segoe UI">${txt}</text>`;
  const dim = d => `<path d="${d}" opacity=".4"/>`;
  // A cogwheel: n teeth between radius ri and ro, a hole of radius rh.
  const gear = (cx, cy, ro, ri, n, rh) => {
    const pts = [];
    for (let i = 0; i < n * 4; i++) {
      const a = (i / (n * 4)) * 2 * Math.PI - Math.PI / 2, r = (i % 4 === 1 || i % 4 === 2) ? ro : ri;
      pts.push(`${(cx + r * Math.cos(a)).toFixed(2)} ${(cy + r * Math.sin(a)).toFixed(2)}`);
    }
    return p('M' + pts.join('L') + 'z') + `<circle cx="${cx}" cy="${cy}" r="${rh}"/>`;
  };
  const cog = gear(8, 8, 6.6, 4.9, 8, 2);
  const plus = (x, y) => p(`M${x} ${y - 2.5}v5M${x - 2.5} ${y}h5`);
  const folder = 'M1.5 13V3h4l1.5 1.5h7V7M1.5 13h13V7';
  const folderOpen = 'M1.5 13V3h4l1.5 1.5h5.5V7M1.5 13h11l2-6h-10z';
  const pencil = 'M8.5 14.5l.5-2 4.5-4.5 1.5 1.5-4.5 4.5z';
  const win = '<rect x="1.5" y="2.5" width="13" height="11" rx="1"/>';   // a pane: its frame
  const head = 'M1.5 5.5h13';                                            // a pane's head
  const projects = 'M1.5 3.5h4.5l1.5 1.5h7v8.5h-13zM4 9h8';
  const undo = 'M5.5 3.5L2.5 6.5l3 3M2.5 6.5H10a3.5 3.5 0 0 1 0 7H6';
  // Git's drawings: a commit (a round on a line), a branch (two lines from a round), arrows to and from a cloud.
  const node = (x, y, r = 1.8) => `<circle cx="${x}" cy="${y}" r="${r}"/>`;
  const branchFork = p('M5 4v8M5 9.5c0-3 6-2 6-5') + node(5, 3) + node(5, 13) + node(11, 3);
  const cloud = 'M4.5 7.5a3 3 0 0 1 5.8-1A2.5 2.5 0 1 1 12 11.5H4.5a2 2 0 0 1 0-4z';
  const tag = 'M2 2.5h5.5l6.5 6.5-5 5-6.5-6.5z';
  const buttons = {
    // Remote: fetch, pull, push, sync
    'remote.fetch': ['Fetch', p('M3 6.5a3 3 0 0 1 5.8-1A2.5 2.5 0 1 1 10.5 10.5') + p('M6.5 8.5v6M4.5 12.5l2 2 2-2')],
    'remote.pull': ['Pull', p(cloud) + p('M8 9v6M6 13l2 2 2-2')],
    'remote.push': ['Push', p(cloud) + p('M8 15V9M6 11l2-2 2 2')],
    'remote.sync': ['Sync', p('M13 6A5 5 0 0 0 3.6 5M3 10a5 5 0 0 0 9.4 1M3.5 2v3h3M12.5 14v-3h-3')],
    // Changes
    'changes.commit': ['Commit', p('M1.5 8h4M10.5 8h4') + node(8, 8, 2.5)],
    'changes.commitStaged': ['Commit staged', p('M1.5 8h4M10.5 8h4') + node(8, 8, 2.5) + p('M2 13.5h12')],
    'changes.amend': ['Amend', p('M1.5 8h4M10.5 8h4') + node(8, 8, 2.5) + p(pencil)],
    'changes.stageAll': ['Stage all', p('M2.5 2.5h11v11h-11zM5 8l2 2 4-4')],
    'changes.unstageAll': ['Unstage all', p('M2.5 2.5h11v11h-11zM5.5 5.5l5 5M10.5 5.5l-5 5')],
    'stash.save': ['Stash', p('M2 6.5h12v7H2zM3.5 6.5l1-3h7l1 3M6 9.5h4')],
    'repo.refresh': ['Refresh', p('M13 8A5 5 0 1 1 11.5 4.5M11.8 1.5v3h-3')],
    'repo.continue': ['Continue', p('M4.5 2.5l8.5 5.5-8.5 5.5z')],
    'repo.abort': ['Abort', '<circle cx="8" cy="8" r="6"/>' + p('M5.5 5.5l5 5M10.5 5.5l-5 5')],
    // Repository
    'repo.open': ['Open', p(folderOpen)],
    'repo.clone': ['Clone', p(cloud) + p('M8 9v6M6 13l2 2 2-2')],
    'repo.new': ['New repository', p('M1.5 13V3h4l1.5 1.5h7V8M1.5 13H9') + plus(12, 12)],
    'repo.recent': ['Recent', '<circle cx="8" cy="8" r="6.5"/>' + p('M8 4v4l2.5 2')],
    'repo.remotes': ['Remotes', p(cloud) + p('M8 11.5v3M5 14.5h6')],
    'repo.explorer': ['Open in Explorer', p(folder)],
    'repo.terminal': ['Open in terminal', '<rect x="1.5" y="2.5" width="13" height="11" rx="1"/>' + p('M4 6l2.5 2L4 10M8 10.5h4')],
    // Branches
    'branch.new': ['New branch', branchFork + plus(12.5, 12.5)],
    'branch.rename': ['Rename branch', branchFork.replace(node(11, 3), '') + p(pencil)],
    'branch.delete': ['Delete branch', p('M5 3v10') + node(5, 3) + node(5, 13) + p('M9 5l5 5M14 5l-5 5')],
    'branch.setUpstream': ['Set upstream', p('M5 13V6') + node(5, 13) + p(cloud.replace('M4.5 7.5', 'M6.5 5.5'))],
    'branch.merge': ['Merge into current', p('M5 2v12M11 3c0 4-6 4-6 8') + node(11, 3) + node(5, 13)],
    'branch.rebase': ['Rebase onto current', p('M5 2v12M11 4v6M8 10h3') + node(11, 4) + node(5, 13)],
    'branch.checkout': ['Checkout', p('M5 3v10') + node(5, 3) + node(5, 13) + p('M8.5 8h6M12.5 6l2 2-2 2')],
    'tag.new': ['New tag', p(tag) + '<circle cx="5" cy="5.5" r=".8"/>'],
    // History
    'history.cherryPick': ['Cherry-pick', node(5, 11, 2.5) + node(11, 12, 2.5) + p('M5 8.5C5 5 8 3 11 2.5M11 9.5C11 6 10 4 11 2.5')],
    'history.revert': ['Revert', p(undo)],
    'history.reset': ['Reset to commit', p('M8 2v12') + node(8, 8, 2.2) + p('M12 4l-2.5 2.5M12 12l-2.5-2.5')],
    'history.firstParent': ['First-parent view', p('M5 2v12') + node(5, 4) + node(5, 12) + dim('M5 7c3 0 6 1 6 4')],
    'history.labels branch': ['Branch labels', '<rect x="1.5" y="5" width="13" height="6" rx="3"/>' + p('M4.5 8h7')],
    'history.labels remote': ['Remote branch labels', '<rect x="1.5" y="5" width="13" height="6" rx="3"/>' + p('M4.5 8h2M9.5 8h2')],
    'history.labels tag': ['Tag labels', p(tag)],
    'history.labels': ['Labels', '<rect x="1.5" y="5" width="13" height="6" rx="3"/>'],
    // Azure DevOps
    'pr.new': ['New pull request', node(4, 3) + node(4, 13) + node(12, 13) + p('M4 5v6M12 11V6.5a2 2 0 0 0-2-2H7M8.5 3l-1.5 1.5L8.5 6')],
    'pr.view': ['Pull requests', node(4, 3) + node(4, 13) + node(12, 13) + p('M4 5v6M12 11V7') + p('M10 2h4M10 4.5h4')],
    'workItems.link': ['Link work items', p('M6.5 9.5l3-3M7 4.5l1.5-1.5a2.5 2.5 0 0 1 3.5 3.5L10.5 8M9 11.5L7.5 13a2.5 2.5 0 0 1-3.5-3.5L5.5 8')],
    // View
    'pane.open': ['Panes', win + p(head + 'M8 5.5v8')],
    'diff.inline': ['Inline diff', '<rect x="2.5" y="1.5" width="11" height="13" rx="1"/>' + p('M5 5h6M5 8h6M5 11h4')],
    'diff.sideBySide': ['Side by side diff', '<rect x="1.5" y="1.5" width="13" height="13" rx="1"/>' + p('M8 1.5v13M3.5 5h3M3.5 8h3M9.5 5h3M9.5 8h3')],
    // Panes
    'pane.close': ['Close pane', win + p(head + 'M6 7.5l4 4M10 7.5l-4 4')],
    'pane.next': ['Next pane', win + p('M6.5 2.5v11M9 8h4M11.5 6l1.5 2-1.5 2')],
    'pane.previous': ['Previous pane', win + p('M9.5 2.5v11M7 8H3M4.5 6L3 8l1.5 2')],
    'pane.detach': ['Detach from parent', p('M6.5 5.5h-2a2.5 2.5 0 0 0 0 5h2M9.5 5.5h2a2.5 2.5 0 0 1 0 5h-2M7 2.5l.8 1.6M9 13.5l-.8-1.6')],
    'pane.pin': ['Pin', p('M6 2h4M7 2v4.5L4.5 9.5h7L9 6.5V2M8 9.5V14')],
    'pane.toParent': ['To the parent pane', win + p('M6.5 2.5v11M13 8H9M10.5 6L9 8l1.5 2')],
    'pane.toChild': ['To the child pane', win + p('M9.5 2.5v11M3 8h4M5.5 6L7 8l-1.5 2')],
    // Projects and layouts
    'projects.menu': ['Projects', p(projects)],
    'project.new': ['New project', p('M1.5 3.5h4.5l1.5 1.5h7V8M1.5 3.5v10H9M4 9h4') + plus(12, 12)],
    'project.rename': ['Rename project', p('M1.5 3.5h4.5l1.5 1.5h7V7M1.5 3.5v10H7M4 9h4') + p(pencil)],
    'layout.saveDefault': ['Save layout as default', p('M2.5 2.5h9l2 2v9h-11zM5 2.5v3.5h5.5V2.5M4.5 13.5V9.5h7v4')],
    'layout.resetDefault': ['Reset layout', p(undo)],
    // The ribbon itself
    'ribbon.change': ['Change the ribbon', '<rect x="1.5" y="2.5" width="13" height="6" rx="1"/>' + p('M4.5 2.5v6M8 2.5v6') + p(pencil)],
    'ribbon.customize': ['Customize the ribbon', p('M2 3h7M2 6.5h7M2 10h4') + p(pencil)],
    'ribbon.reset': ['Reset the ribbon', '<rect x="1.5" y="2.5" width="13" height="5" rx="1"/>' + p('M7.5 9.5L4.5 12l3 2.5M4.5 12h6a2 2 0 0 0 0-4')],
    'ribbon.onDemand': ['Ribbon only when wanted', p('M3.5 10l4.5-4.5 4.5 4.5')],
    // Commix
    'theme.toggle': ['Light / dark', p('M13 10.5A5.5 5.5 0 1 1 6 2.8a4.5 4.5 0 0 0 7 7.7z')],
    about: ['About Commix', '<circle cx="8" cy="8" r="6.5"/>' + t(5.3, 11.3, 9, '?', 700)],
  };
  // The panes and windows: per one the drawing for 32 px (at 0.66 in the frame) and one drawn for 16 px in the frame's
  // inside (x 2.7 to 13.3, y 5.2 to 13.3: a pixel from the frame and the title bar), simpler, its lines not scaled.
  const panels = {
    log: ['Log', p('M2.5 3h11M2.5 6.3h11M2.5 9.7h8M2.5 13h5'), p('M4 7.2h8M4 9.4h8M4 11.6h5')],
    settings: ['Settings', cog, '<circle cx="8" cy="9.2" r="1.9"/>' + p('M8 5.8v1M8 11.6v1.1M4.6 9.2h1M10.4 9.2h1M5.6 6.8l.7.7M9.7 10.9l.7.7M5.6 11.6l.7-.7M9.7 7.5l.7-.7')],
    // F1 as large as the inside allows, its ink measured (Segoe UI bold: 7% bearing at the left, 71% high): no white
    // of the font's box counted.
    commands: ['All actions and keys', t(0.44, 13.37, 15.12, 'F1', 700), t(2.58, 13.1, 10.85, 'F1', 700)],
    projects: ['Manage projects', p(projects), p('M3.2 6h3l1 1h5.3v5.8H3.2zM5 10.2h6')],
  };
  return { buttons, panels };
})();

// The actions that show a pane or open a window: its icon (Foldex's plan 14 3.7's list of panes and windows).
const RIBBON_PANEL_ACTIONS = { 'log.toggle': 'log', palette: 'commands', 'settings.open': 'settings', 'projects.manage': 'projects' };

function ribbonIconSvg(body, size, panel, small) {
  const px = size === 'large' ? 32 : 16, w = size === 'large' ? 1 : 1.4;
  const frame = '<rect x="1" y="1" width="14" height="14" rx="1.5"/><path d="M1 3.5h14"/>';
  const inner = !panel ? body
    : size !== 'large' && small ? frame + small
    : frame + `<g transform="translate(2.72 3.97) scale(.66)" style="stroke-width: ${(w / 0.66).toFixed(2)}">${body}</g>`;
  return `<svg class="rb-svg" viewBox="0 0 16 16" width="${px}" height="${px}" fill="none" stroke="currentColor" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${inner}</svg>`;
}

// The icon of a call ([action, ...params]) at a size ("large" or "small"); null: none (the button shows a box with its
// label's first letter).
function ribbonIcon(call, size) {
  const [name, ...params] = call, { buttons, panels } = RIBBON_ICONS;
  const panel = RIBBON_PANEL_ACTIONS[name] ? panels[RIBBON_PANEL_ACTIONS[name]] : null;
  if (panel) return ribbonIconSvg(panel[1], size, true, panel[2]);
  const hit = buttons[[name, ...params].join(' ')] ?? buttons[name];
  return hit ? ribbonIconSvg(hit[1], size, false) : null;
}
