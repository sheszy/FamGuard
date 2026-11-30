const settingsView = document.getElementById('view-settings');
const homeSide = document.querySelector('#view-home .home-side');
const taskCard = settingsView?.querySelector('#task-list')?.closest('.settings-card');

if (taskCard && homeSide) {
  taskCard.classList.remove('settings-card');
  taskCard.classList.add('pad', 'home-task-controls');
  homeSide.append(taskCard);
}

if (settingsView) {
  settingsView.setAttribute('aria-label', 'Settings');
  const heading = settingsView.querySelector('.page-heading h1');
  if (heading) heading.textContent = 'Settings';
}

const settingsNavigation = document.querySelector('.nav-button[data-view="settings"]');
if (settingsNavigation) {
  const label = Array.from(settingsNavigation.childNodes).find(node => node.nodeType === Node.TEXT_NODE);
  if (label) label.textContent = 'Settings';
}

const taskEditLink = document.querySelector('#view-home [data-go="settings"]');
if (taskEditLink) taskEditLink.remove();

document.getElementById('suggest-task-date')?.addEventListener('click', event => {
  if (window.famguardTasks?.some(task => !task.done)) return;
  event.stopImmediatePropagation();
  window.toast('Add an open task on Home first.');
}, true);
