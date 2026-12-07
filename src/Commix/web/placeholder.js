'use strict';
// A pane not built yet (history.html, commit.html, ...): its title and "Not built yet.", so the window framework runs
// end to end. It shows what it is told (the repository, what it follows) on a line under that, and says so in the
// status line when an action is sent to it.

const placeholderInfo = document.querySelector('.placeholder-info');
let placeholderFollowed;
function placeholderShow() {
  const parts = [repoState ? `Repository: ${repoState.name} (${repoState.status?.branch || 'no branch'})` : 'No repository.'];
  if (placeholderFollowed !== undefined) parts.push(`Following: ${JSON.stringify(placeholderFollowed)}`);
  placeholderInfo.textContent = parts.join('  ');
}
function repoChanged() { placeholderShow(); }
function followed(value) {
  placeholderFollowed = value;
  placeholderShow();
}
function actionAsked(id) { status(`${document.title}: ${id} is not built yet.`); }
placeholderShow();
