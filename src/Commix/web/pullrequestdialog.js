'use strict';
// New pull request (docs/plans/executed/PLAN-rebuild-foldex-architecture.md 3.7; GitM8's CreatePullRequestDialog) in a modal
// window of its own, opened by the Pull request pane (pullrequestkit.js prOpenDialog), which gives it the repository's
// state and its hosting service ({ state, hosting }). The source branch (the one checked out first), the target (the
// branches the hosting remote has; the first of the preferred ones there, as steering's Session.PreferredTargets),
// the title (the source's last commit subject until you type one), the description, draft, the work items linked
// (pullrequestworkitems.html). Create sends createPullRequest; steering pushes a source that has no upstream first.
// Created: the answer ({ notice, pullRequest }) goes to the pane, which shows the notice (its link opens the pull
// request). Failed: the notice here, the dialog stays. Enter in a text box or Ctrl+Enter creates; Esc cancels.


let creating = false;

paneHandlers.args = ({ state, hosting }) => {
  const refs = state?.refs ?? [];
  const preferred = state?.preferredTargets ?? [];   // steering's Session.PreferredTargets
  const remote = hosting?.remote ?? '';
  const locals = refs.filter(r => r.kind === 'branch').map(r => r.name).sort(byName);
  const current = !state?.status?.isDetached && locals.includes(state?.status?.branch) ? state.status.branch : locals[0] ?? '';
  const remoteNames = refs.filter(r => r.kind === 'remoteBranch' && r.name.startsWith(`${remote}/`))
    .map(r => r.name.slice(remote.length + 1)).filter(n => n && n !== 'HEAD').sort(byName);
  let workItems = [];
  let titleTyped = false, subjectSerial = 0;

  const dialog = el('dialog', 'ask pr-create');
  const form = Object.assign(el('form'), { method: 'dialog' });
  const field = (label, input) => {
    const f = el('label', 'pr-field');
    f.append(document.createTextNode(label), input);
    form.append(f);
    return input;
  };
  const source = field('Source branch', el('select'));
  source.append(...locals.map(n => Object.assign(el('option', '', n), { value: n })));
  source.value = current;
  const target = field('Target branch', el('select'));
  const title = field('Title', Object.assign(el('input'), { spellcheck: true }));
  const description = field('Description', Object.assign(el('textarea'), { rows: 7, spellcheck: true }));
  const draftLabel = el('label', 'pr-check');
  const draft = Object.assign(el('input'), { type: 'checkbox' });
  draftLabel.append(draft, document.createTextNode('Create as draft'));
  form.append(draftLabel);

  const items = el('div', 'pr-field');
  const chips = el('div', 'ck-chips');
  const itemButtons = el('div', 'pr-line');
  const link = Object.assign(el('button', 'pr-dialog-button', 'Link work items...'), { type: 'button' });
  const clear = Object.assign(el('button', 'pr-dialog-button', 'Clear'), { type: 'button' });
  itemButtons.append(link, clear);
  items.append(document.createTextNode('Work items'), chips, itemButtons);
  form.append(items);
  const line = el('div', 'pr-status');
  form.append(line);
  const buttons = el('div', 'ask-buttons');
  const create = Object.assign(el('button', '', 'Create'), { value: 'ok' });
  const cancel = Object.assign(el('button', '', 'Cancel'), { value: 'cancel', type: 'button' });
  buttons.append(create, cancel);
  form.append(buttons);
  dialog.append(form);

  const say = (text, warn = false) => {
    line.textContent = text;
    line.classList.toggle('warn', warn);
  };
  const drawItems = () => {
    prChips(chips, workItems, w => {
      workItems = workItems.filter(x => x !== w);
      drawItems();
    });
    chips.classList.toggle('ck-hidden', !workItems.length);
    clear.hidden = !workItems.length;
  };
  // The targets: the remote's branches but the source; the one chosen kept, else the first preferred one there.
  const fillTargets = () => {
    const was = target.value;
    const names = remoteNames.filter(n => n !== source.value);
    target.replaceChildren(...names.map(n => Object.assign(el('option', '', n), { value: n })));
    target.value = names.includes(was) ? was : preferred.find(n => names.includes(n)) ?? names[0] ?? '';
  };
  // What Create will do first, or why it cannot.
  const explain = () => {
    if (!locals.length) return say('There is no branch to create a pull request from. Create a branch first.', true);
    if (!target.options.length) return say(`No branches found on ${remote} to merge into. Fetch first.`, true);
    const ref = refs.find(r => r.kind === 'branch' && r.name === source.value);
    say(ref && (!ref.upstream || ref.isGone) ? `${source.value} will be pushed to ${remote} first.` : '');
  };
  // The title: the source's last commit subject, until one is typed.
  const fillTitle = async () => {
    if (titleTyped || !source.value) return;
    const serial = ++subjectSerial;
    const subject = await repo('subject', { branch: source.value });
    if (serial !== subjectSerial || titleTyped) return;
    title.value = typeof subject === 'string' ? subject.trim() : '';
    title.select();
  };

  async function doCreate() {
    if (creating) return;
    const fields = { source: source.value, target: target.value, title: title.value.trim(), description: description.value.trim(),
      draft: draft.checked, workItems: workItems.map(w => w.id) };
    if (!fields.source) return say('Choose a source branch.', true);
    if (!fields.target) return say('Choose a target branch.', true);
    if (!fields.title) {
      title.focus();
      return say('Enter a title.', true);
    }
    creating = true;
    create.disabled = cancel.disabled = true;
    say('Creating the pull request...');
    const answer = await repo('createPullRequest', fields);
    creating = false;
    create.disabled = cancel.disabled = false;
    if (answer?.notice?.ok) return prDone(answer);
    say(answer?.notice?.text || prError(answer) || 'Creating the pull request failed.', true);
  }

  source.addEventListener('change', () => {
    fillTargets();
    explain();
    fillTitle();
  });
  target.addEventListener('change', explain);
  title.addEventListener('input', () => { titleTyped = title.value.trim() !== ''; });
  link.addEventListener('click', async () => {
    const picked = await prOpenDialog('pullrequestworkitems.html', 'Link work items');
    for (const w of Array.isArray(picked) ? picked : [])
      if (!workItems.some(x => x.id === w.id)) workItems.push({ id: w.id, title: w.title ?? '' });
    drawItems();
  });
  clear.addEventListener('click', () => {
    workItems = [];
    drawItems();
  });
  cancel.addEventListener('click', () => { if (!creating) prDone(null); });
  form.addEventListener('submit', e => {
    e.preventDefault();
    doCreate();
  });
  // Enter in a text box creates (a text area keeps Enter for a new line); Ctrl+Enter creates from anywhere.
  form.addEventListener('keydown', e => {
    if (e.key !== 'Enter' || e.altKey || e.shiftKey || e.target.matches('button')) return;
    if (e.target.matches('textarea, select') && !e.ctrlKey) return;
    e.preventDefault();
    doCreate();
  });

  fillTargets();
  drawItems();
  explain();
  prShowDialog(dialog);
  title.focus();
  fillTitle();
};

function byName(a, b) { return a.localeCompare(b, undefined, { sensitivity: 'base', numeric: true }); }

addEventListener('keydown', e => {
  if (e.key !== 'Escape' || e.defaultPrevented) return;
  e.preventDefault();
  if (!creating) prDone(null);
});
