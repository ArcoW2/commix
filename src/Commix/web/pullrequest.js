'use strict';
// The Pull request pane (docs/plans/executed/PLAN-rebuild-foldex-architecture.md 3.4; GitM8's PullRequestWindow and the pull
// requests in its tree, MainWindow.AzureDevOps.cs): the repository's active pull requests (id, title, author, source
// into target, draft); the focused one's details under them: its status, when it was created, its description as
// plain text, the reviewers with their votes, the comment threads (a file's path, each comment's author and date).
// Open in browser, Check out the source branch, New pull request (pullrequestdialog.html). A repository that is not on
// a hosting service says so. The service is asked first when this pane is shown (as GitM8 connected on first use, so
// no sign-in comes before a hosting feature is asked for), and again on Refresh, Pull requests or another repository.

const $ = id => document.getElementById(id);

let hosting;              // the repository's hosting service ({ remote, webUrl }); null: none; undefined: not asked yet
let loadedFor = null;     // the repository root the pull requests were read for
let loadSerial = 0;       // a newer read wins: an older one's late answer is dropped
let loading = false;
let pulls = [];           // [{ id, title, createdBy, sourceBranch, targetBranch, isDraft, webUrl }]
let listError = '';
let detailsSerial = 0;
let wantFocus = null;     // a pull request to focus once the list has it (the one just created)

// ---------- The list ----------

const list = new RowList($('list'), {
  multi: false,
  draw: row => {
    const e = el('div');
    if (row.kind === 'empty') {
      e.classList.add('ck-hint');
      e.textContent = row.text;
      return e;
    }
    const p = row.pr;
    e.classList.add('pr-row');
    const top = el('div', 'pr-row-line');
    top.append(el('span', 'ck-id pr-id', String(p.id)), el('span', 'ck-name', p.title));
    if (p.isDraft) top.append(el('span', 'pr-badge', 'Draft'));
    const sub = el('div', 'pr-row-line ck-dim');
    sub.append(el('span', 'ck-name', `${p.createdBy}: ${p.sourceBranch} into ${p.targetBranch}`));
    e.append(top, sub);
    e.title = `${p.id} ${p.title}\n${p.createdBy} wants to merge ${p.sourceBranch} into ${p.targetBranch}${p.isDraft ? ' (draft)' : ''}`;
    return e;
  },
  onFocus: row => showDetails(row?.pr ?? null),
  onOpen: row => row?.pr && prOpenLink(row.pr.webUrl),
  onMenu: (row, x, y) => {
    const p = row?.pr;
    showMenu(x, y, [
      ...(p ? [
        { label: 'Open in browser', run: () => prOpenLink(p.webUrl) },
        { label: 'Check out the source branch', run: () => checkout(p) },
        '-',
        { label: 'Copy link', run: () => copyText(p.webUrl) },
        { label: 'Copy title', run: () => copyText(p.title) },
        '-',
      ] : []),
      { label: 'New pull request...', enabled: !!hosting, run: () => newPullRequest() },
      { label: 'Refresh', run: () => load(true) },
    ]);
  },
});

const focusedPr = () => list.focused?.pr ?? null;

// ---------- Reading ----------

// Shown: the pane has a size (a pane behind another tab has none).
const shown = () => innerWidth > 0 && innerHeight > 0;

// The hosting service and the active pull requests; `force` reads them again for the same repository.
async function load(force = false) {
  if (!repoState) return render();
  if (!force && loadedFor === repoState.root) return;
  if (!shown()) return;   // when it is shown (resize)
  loadedFor = repoState.root;
  const serial = ++loadSerial;
  loading = true;
  listError = '';
  render();
  const h = await repo('hosting');
  if (serial !== loadSerial) return;
  hosting = h && !prError(h) ? h : null;
  if (!hosting) {
    listError = prError(h);
    loading = false;
    pulls = [];
    return render();
  }
  const a = await repo('pullRequests');
  if (serial !== loadSerial) return;
  loading = false;
  listError = prError(a);
  pulls = listError ? [] : a ?? [];
  const before = list.focusKey;
  render();
  if (list.focusKey === before && focusedPr()) showDetails(focusedPr());   // the same one focused: read again
}

// The focused pull request's details and threads, under the list.
async function showDetails(p) {
  const serial = ++detailsSerial;
  const box = $('details');
  box.classList.toggle('ck-hidden', !p);
  if (!p) return box.replaceChildren();
  box.replaceChildren(head(p, null), el('div', 'ck-message', 'Loading...'));
  const a = await repo('pullRequest', { id: p.id });
  if (serial !== detailsSerial) return;
  const error = prError(a) || (a?.details ? '' : 'The pull request could not be read.');
  if (error) return box.replaceChildren(head(p, null), el('div', 'pr-error', error));
  box.replaceChildren(head(a.details.pullRequest ?? p, a.details), ...body(a.details, a.threads ?? []));
}

// ---------- Drawing ----------

const StatusWords = { active: 'Active', completed: 'Completed', abandoned: 'Abandoned', notSet: '' };
const ThreadWords = { active: 'Active', pending: 'Pending', fixed: 'Resolved', wontFix: 'Won\'t fix', closed: 'Closed', byDesign: 'By design' };
const capital = s => s ? s[0].toUpperCase() + s.slice(1) : '';
const dateText = iso => {
  const ms = Date.parse(iso ?? '');
  return Number.isNaN(ms) ? '' : shownDate(ms);
};

// Its title, what it is (status, draft, who wants to merge what into what, when), its buttons.
function head(p, details) {
  const box = el('div', 'pr-head');
  box.append(el('div', 'pr-title', `${p.id} ${p.title}`));
  const parts = [];
  if (details?.status) parts.push(StatusWords[details.status] ?? capital(details.status));
  if (p.isDraft) parts.push('Draft');
  parts.push(`${p.createdBy} wants to merge ${p.sourceBranch} into ${p.targetBranch}`);
  if (details?.created && dateText(details.created)) parts.push(`created ${dateText(details.created)}`);
  box.append(el('div', 'pr-sub ck-dim', parts.filter(Boolean).join(' - ')));
  const buttons = el('div', 'ck-line');
  const button = (text, title, run) => {
    const b = el('button', 'ck-push', text);
    b.type = 'button';
    b.title = title;
    b.addEventListener('click', run);
    return b;
  };
  buttons.append(button('Open in browser', p.webUrl, () => prOpenLink(p.webUrl)),
    button('Check out the source branch', `Fetch, then check out ${p.sourceBranch}`, () => checkout(p)));
  box.append(buttons);
  return box;
}

// The description, the reviewers with their votes, the comment threads.
function body(details, threads) {
  const parts = [];
  const heading = text => parts.push(el('div', 'pr-heading', text));
  heading('Description');
  const description = (details.description ?? '').trim();
  parts.push(el('div', description ? 'pr-text' : 'pr-text ck-dim', description || 'No description.'));
  const reviewers = details.reviewers ?? [];
  heading(`Reviewers (${reviewers.length})`);
  if (!reviewers.length) parts.push(el('div', 'pr-text ck-dim', 'No reviewers.'));
  for (const r of reviewers) {
    const row = el('div', 'pr-reviewer');
    const vote = r.vote > 0 ? 'approved' : r.vote === -5 ? 'waiting' : r.vote < 0 ? 'rejected' : 'none';
    row.append(el('span', 'ck-name', r.isRequired ? `${r.name} (required)` : r.name), el('span', `pr-vote pr-vote-${vote}`, r.voteText ?? ''));
    parts.push(row);
  }
  heading(`Comments (${threads.length})`);
  if (!threads.length) parts.push(el('div', 'pr-text ck-dim', 'No comments.'));
  for (const t of threads) {
    const box = el('div', 'pr-thread');
    const caption = [t.filePath, ThreadWords[t.status] ?? ''].filter(Boolean).join(' - ');
    if (caption) box.append(el('div', 'pr-thread-caption', caption));
    (t.comments ?? []).forEach((c, i) => {
      const comment = el('div', i ? 'pr-comment pr-reply' : 'pr-comment');
      const who = el('div', 'pr-author', c.author);
      if (dateText(c.published)) who.append(el('span', 'ck-dim pr-date', dateText(c.published)));
      comment.append(who, el('div', 'pr-text', (c.content ?? '').trim()));
      box.append(comment);
    });
    parts.push(box);
  }
  return parts;
}

function render() {
  const has = !!repoState, hosted = !!hosting;
  $('none').textContent = !has ? 'No repository.'
    : 'This repository is not on a hosting service Commix knows: its remote is not one, or there is no credential for it.';
  const notHosted = has && hosting === null && !loading;
  $('none').classList.toggle('ck-hidden', has && !notHosted);
  $('top').classList.toggle('ck-hidden', !has || notHosted);
  $('list').classList.toggle('ck-hidden', !has || notHosted);
  $('where').textContent = loading ? 'Reading the pull requests...' : hosted ? `Active pull requests on ${hosting.remote}` : '';
  $('error').textContent = listError;
  $('error').classList.toggle('ck-hidden', !listError);
  $('new').disabled = !hosted;
  $('refresh').disabled = loading;
  const rows = hosted ? pulls.map(p => ({ key: String(p.id), group: 'pulls', pr: p })) : [];
  if (hosted && !loading && !rows.length && !listError) rows.push({ key: 'empty', kind: 'empty', selectable: false, text: 'There are no active pull requests.' });
  list.setRows(rows);
  const want = wantFocus !== null && rows.find(r => r.pr?.id === wantFocus);
  if (want) {
    wantFocus = null;
    list.selectOnly(want);
  } else if (!list.focused?.pr && rows[0]?.pr) list.selectOnly(rows[0], false);
  if (!list.focused?.pr) showDetails(null);
}

// ---------- Commands ----------

const checkout = p => p && runCommand('checkoutPullRequest', { source: p.sourceBranch }, 'Checkout');

// New pull request (GitM8's CreatePullRequestDialog): the dialog creates it and answers with its notice and the pull
// request; the notice's link opens it; the list read again with it focused.
async function newPullRequest() {
  if (!repoState) return;
  if (hosting === undefined) {
    const h = await repo('hosting');
    hosting = h && !prError(h) ? h : null;
    render();
  }
  if (!hosting) return status('This repository is not on a hosting service Commix knows.', true);
  const answer = await prOpenDialog('pullrequestdialog.html', 'New pull request', { state: repoState, hosting });
  if (!answer?.notice) return;
  notice(answer.notice);
  if (answer.pullRequest) wantFocus = answer.pullRequest.id;
  load(true);
}

// ---------- What the window tells ----------

function repoChanged() {
  if (repoState?.root !== loadedFor) {
    hosting = undefined;
    loadedFor = null;
    pulls = [];
    listError = '';
    loadSerial++;
    loading = false;
  }
  render();
  load();
}

function actionAsked(id) {
  switch (id) {
    case 'pr.new': return newPullRequest();
    case 'pr.view': return load(true);
  }
  status(`Pull request: ${id} is not done here.`);
}

addEventListener('resize', () => load());
$('refresh').addEventListener('click', () => load(true));
$('new').addEventListener('click', () => newPullRequest());
render();
