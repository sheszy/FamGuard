import { Capacitor, registerPlugin } from '@capacitor/core';
import { App } from '@capacitor/app';
import './quickAccess.css';

const NativeLauncher = registerPlugin('FloatingLauncher');
const enabledKey = 'famguard-floating-launcher-enabled';
const modeKey = 'famguard-floating-launcher-mode';
const featureActions = [
  ['Home', 'home'],
  ['Locations', 'location'],
  ['Calendar', 'calendar'],
  ['Fam-Dash', 'famdash'],
  ['Community', 'community'],
  ['Settings', 'settings'],
  ['SOS', 'sos'],
  ['Add event', 'add-event'],
  ['Tasks', 'tasks']
];

const featureIcons = {
  home: '<path d="m3 10 9-7 9 7v10a1 1 0 0 1-1 1h-6v-7h-4v7H4a1 1 0 0 1-1-1V10Z"/>',
  location: '<path d="M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0Z"/><circle cx="12" cy="10" r="2.5"/>',
  calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 10h18"/>',
  famdash: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/>',
  community: '<path d="M21 11.5a8.4 8.4 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.4 8.4 0 0 1-3.8-.9L3 21l1.9-5.7a8.4 8.4 0 0 1-.9-3.8A8.5 8.5 0 0 1 8.7 3.9a8.4 8.4 0 0 1 3.8-.9h.5a8.5 8.5 0 0 1 8 8v.5Z"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="m19.4 15 .1.1 1.4 1.1-1.4 2.4-1.7-.7a8 8 0 0 1-1.4.8l-.3 1.8h-2.8l-.3-1.8a8 8 0 0 1-1.4-.8l-1.7.7-1.4-2.4 1.4-1.1a7 7 0 0 1 0-1.7l-1.4-1.1 1.4-2.4 1.7.7a8 8 0 0 1 1.4-.8l.3-1.8h2.8l.3 1.8a8 8 0 0 1 1.4.8l1.7-.7 1.4 2.4-1.4 1.1a7 7 0 0 1 0 1.6Z"/>',
  sos: '<path d="M12 9v4m0 4h.01M10.3 3.9 2.7 17a2 2 0 0 0 1.7 3h15.2a2 2 0 0 0 1.7-3l-7.6-13.1a2 2 0 0 0-3.4 0Z"/>',
  'add-event': '<path d="M12 5v14m-7-7h14"/>',
  tasks: '<path d="m5 12 4 4L19 6"/>',
  close: '<path d="m18 6-12 12M6 6l12 12"/>'
};

function addModalEscapeHandler() {
  const overlayRoot = document.getElementById('overlay-root');
  if (!overlayRoot) return;

  overlayRoot.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    event.stopPropagation();
    overlayRoot.querySelector('.modal-close')?.click();
  });
}

async function openPendingNativeFeature() {
  if (!Capacitor.isNativePlatform()) return;
  try {
    const { feature } = await NativeLauncher.getPendingFeature();
    if (!feature) return;
    const target = feature === 'tasks' ? 'home' : feature === 'add-event' ? 'calendar' : feature;
    document.querySelector(`[data-view="${target}"]`)?.click();
    requestAnimationFrame(() => {
      if (feature === 'add-event') document.getElementById('add-event')?.click();
      if (feature === 'sos') document.getElementById('sos-button')?.click();
      if (feature === 'community') document.getElementById('new-post')?.click();
      if (feature === 'tasks') document.getElementById('new-task')?.focus();
    });
  } catch (error) {
    window.toast(`The selected FamGuard feature could not be opened: ${error instanceof Error ? error.message : String(error)}`);
  }
}

function iconMarkup(feature) {
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${featureIcons[feature]}</svg>`;
}

function safeGet(key, fallback) {
  try {
    return localStorage.getItem(key) ?? fallback;
  } catch {
    return fallback;
  }
}

function safeSet(key, value) {
  try {
    localStorage.setItem(key, value);
  } catch {
    window.toast('The floating launcher setting could not be saved on this device.');
  }
}

function createHomeCalendarDrawer() {
  const sourceViews = ['home', 'location', 'famdash', 'community']
    .map(name => document.getElementById(`view-${name}`))
    .filter(Boolean);
  const calendar = document.getElementById('view-calendar');
  const topbar = document.querySelector('.topbar');
  const topActions = document.querySelector('.top-actions');
  if (!sourceViews.length || !calendar || !topbar || !topActions) return;

  document.querySelector('.mobile-nav [data-view="calendar"]')?.remove();

  const handles = sourceViews.map(view => {
    const heading = view.querySelector('.page-heading');
    if (!heading) return null;
    const handle = document.createElement('button');
    handle.className = 'home-calendar-handle';
    handle.type = 'button';
    handle.setAttribute('aria-label', 'Open family calendar');
    handle.innerHTML = '<span class="home-calendar-grip" aria-hidden="true"></span><span>Pull down for family calendar</span><span aria-hidden="true">⌄</span>';
    view.insertBefore(handle, heading);
    return handle;
  }).filter(Boolean);

  const topButton = document.createElement('button');
  topButton.className = 'icon-button home-calendar-top-button';
  topButton.type = 'button';
  topButton.setAttribute('aria-label', 'Open family calendar');
  topButton.setAttribute('aria-expanded', 'false');
  topButton.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 10h18"/></svg>';
  topActions.prepend(topButton);

  const backdrop = document.createElement('button');
  backdrop.className = 'calendar-overlay-backdrop';
  backdrop.type = 'button';
  backdrop.setAttribute('aria-label', 'Close family calendar');
  backdrop.hidden = true;
  document.body.append(backdrop);

  const controls = document.createElement('div');
  controls.className = 'calendar-overlay-controls';
  controls.innerHTML = `
    <button class="calendar-overlay-grab" type="button" aria-label="Close calendar by pulling up">
      <span class="home-calendar-grip" aria-hidden="true"></span>
    </button>
    <button class="icon-button calendar-overlay-close" type="button" aria-label="Close family calendar">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="m18 6-12 12M6 6l12 12"/></svg>
    </button>`;
  calendar.prepend(controls);

  const closeButton = controls.querySelector('.calendar-overlay-close');
  const pullHandle = controls.querySelector('.calendar-overlay-grab');
  const mobileNav = document.querySelector('.mobile-nav');
  let previouslyFocused = null;
  let backgroundView = null;
  let calendarWasActive = false;
  let closeTimer = null;
  let pull = null;

  function setOverlayOpen(open) {
    if (open) {
      if (calendar.classList.contains('calendar-overlay-open')) return;
      window.clearTimeout(closeTimer);
      calendarWasActive = calendar.classList.contains('active');
      backgroundView = document.querySelector('.view.active');
      previouslyFocused = document.activeElement;
      backdrop.hidden = false;
      backdrop.classList.add('is-visible');
      calendar.classList.add('calendar-overlay-open', 'active');
      calendar.classList.remove('calendar-overlay-closing');
      calendar.inert = false;
      calendar.setAttribute('role', 'dialog');
      calendar.setAttribute('aria-modal', 'true');
      calendar.setAttribute('aria-label', 'Family calendar');
      calendar.setAttribute('aria-hidden', 'false');
      topButton.setAttribute('aria-expanded', 'true');
      if (backgroundView && backgroundView !== calendar) backgroundView.inert = true;
      topbar.inert = true;
      if (mobileNav) mobileNav.inert = true;
      closeButton.focus();
      return;
    }

    if (!calendar.classList.contains('calendar-overlay-open')) return;
    calendar.classList.remove('calendar-overlay-open');
    calendar.classList.add('calendar-overlay-closing');
    backdrop.classList.remove('is-visible');
    calendar.inert = true;
    calendar.removeAttribute('role');
    calendar.removeAttribute('aria-modal');
    calendar.removeAttribute('aria-label');
    calendar.removeAttribute('aria-hidden');
    topButton.setAttribute('aria-expanded', 'false');
    if (backgroundView && backgroundView !== calendar) backgroundView.inert = false;
    backgroundView = null;
    topbar.inert = false;
    if (mobileNav) mobileNav.inert = false;
    previouslyFocused?.focus();
    previouslyFocused = null;
    closeTimer = window.setTimeout(() => {
      calendar.classList.remove('calendar-overlay-closing');
      if (!calendarWasActive) calendar.classList.remove('active');
      calendar.inert = false;
      backdrop.hidden = true;
    }, 320);
  }

  function beginPull(element, direction, ignoreButtons) {
    element.addEventListener('pointerdown', event => {
      if (!event.isPrimary || event.button !== 0 || (ignoreButtons && event.target.closest('button'))) return;
      pull = { pointerId: event.pointerId, startY: event.clientY, direction };
    });
  }

  document.addEventListener('pointerup', event => {
    if (!pull || pull.pointerId !== event.pointerId) return;
    const distance = event.clientY - pull.startY;
    const { direction } = pull;
    pull = null;
    if (Math.abs(distance) < 48) return;
    if ((direction === 'down' && distance > 0) || (direction === 'up' && distance < 0)) {
      setOverlayOpen(direction === 'down');
    }
  });
  document.addEventListener('pointercancel', () => { pull = null; });
  beginPull(topbar, 'down', true);
  handles.forEach(handle => beginPull(handle, 'down', false));
  beginPull(pullHandle, 'up', false);

  handles.forEach(handle => handle.addEventListener('click', () => setOverlayOpen(true)));
  topButton.addEventListener('click', () => setOverlayOpen(!calendar.classList.contains('calendar-overlay-open')));
  closeButton.addEventListener('click', () => setOverlayOpen(false));
  backdrop.addEventListener('click', () => setOverlayOpen(false));
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && calendar.classList.contains('calendar-overlay-open')) {
      setOverlayOpen(false);
    }
  });
}

function createLauncherSettings() {
  const grid = document.querySelector('#view-settings .settings-grid');
  if (!grid) return;
  const card = document.createElement('section');
  card.className = 'card settings-card';
  card.innerHTML = `
    <h2>Floating quick launcher</h2>
    <p>Show FamGuard shortcuts over this app. On Android, enable Display over other apps to keep the launcher above other apps; browsers show it inside FamGuard.</p>
    <div class="toggle-row"><span id="floating-launcher-status">Launcher is off</span><label class="switch"><input id="floating-launcher-toggle" type="checkbox" aria-label="Enable the floating FamGuard launcher"><span></span></label></div>
    <label class="eyebrow floating-launcher-mode" for="floating-launcher-mode">Launcher style<select class="select" id="floating-launcher-mode"><option value="drawer">Snap-to-edge bubble and drawer</option><option value="grid">3 × 3 quick-action grid</option></select></label>`;
  grid.append(card);
}

function createFloatingLauncher() {
  const root = document.createElement('div');
  root.className = 'floating-launcher';
  root.hidden = true;
  root.innerHTML = `
    <div class="floating-launcher-panel" hidden></div>
    <button class="floating-launcher-trigger" type="button" aria-label="Open FamGuard quick launcher" aria-expanded="false"><img src="/famguard-icon.png" alt=""></button>`;
  document.body.append(root);
  const miniRoot = document.createElement('div');
  miniRoot.className = 'floating-mini-root';
  miniRoot.hidden = true;
  document.body.append(miniRoot);
  const panel = root.querySelector('.floating-launcher-panel');
  const trigger = root.querySelector('.floating-launcher-trigger');
  const toggle = document.getElementById('floating-launcher-toggle');
  const modeSelect = document.getElementById('floating-launcher-mode');
  const status = document.getElementById('floating-launcher-status');
  let mode = safeGet(modeKey, 'drawer');
  let menuCloseTimer = null;
  let miniCloseTimer = null;

  function renderPanel() {
    panel.dataset.mode = mode;
    panel.replaceChildren();
    featureActions.forEach(([label, feature]) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'floating-launcher-action';
      const symbol = document.createElement('span');
      symbol.className = 'floating-launcher-icon';
      symbol.innerHTML = iconMarkup(feature);
      const text = document.createElement('span');
      text.textContent = label;
      button.append(symbol, text);
      button.addEventListener('click', () => openFeature(feature));
      panel.append(button);
    });
  }

  function setOpen(open) {
    window.clearTimeout(menuCloseTimer);
    if (open) {
      panel.hidden = false;
      requestAnimationFrame(() => panel.classList.add('is-open'));
    } else {
      panel.classList.remove('is-open');
      menuCloseTimer = window.setTimeout(() => { panel.hidden = true; }, 200);
    }
    trigger.setAttribute('aria-expanded', String(open));
  }

  function closeMiniApp() {
    if (miniRoot.hidden) return;
    miniRoot.classList.remove('is-open');
    miniCloseTimer = window.setTimeout(() => {
      miniRoot.hidden = true;
      miniRoot.replaceChildren();
    }, 220);
  }

  function openMiniApp(feature) {
    window.clearTimeout(miniCloseTimer);
    miniRoot.replaceChildren();
    const backdrop = document.createElement('button');
    backdrop.className = 'floating-mini-backdrop';
    backdrop.type = 'button';
    backdrop.setAttribute('aria-label', 'Close FamGuard mini app');
    const card = document.createElement('section');
    card.className = 'floating-mini-card';
    card.dataset.feature = feature;
    card.setAttribute('role', 'dialog');
    card.setAttribute('aria-modal', 'true');
    const label = featureActions.find(([, key]) => key === feature)?.[0] || 'FamGuard';
    card.innerHTML = `
      <header class="floating-mini-heading">
        <span class="floating-mini-mark">${iconMarkup(feature === 'add-event' ? 'calendar' : feature === 'tasks' ? 'settings' : feature)}</span>
        <strong>${label}</strong>
        <button class="floating-mini-close" type="button" aria-label="Close mini app">${iconMarkup('close')}</button>
      </header>
      <div class="floating-mini-body"></div>`;
    const body = card.querySelector('.floating-mini-body');
    if (feature === 'sos') {
      body.innerHTML = '<p class="floating-mini-copy">Start the FamGuard family SOS flow without leaving the screen you are using.</p><button class="btn-danger floating-mini-sos" type="button">Start SOS flow</button>';
      body.querySelector('.floating-mini-sos').addEventListener('click', () => {
        document.getElementById('sos-button')?.click();
      });
    } else {
      const viewName = feature === 'tasks' ? 'home' : feature === 'add-event' ? 'calendar' : feature;
      const source = document.getElementById(`view-${viewName}`);
      if (!source) return;
      const copy = source.cloneNode(true);
      copy.classList.remove('view', 'active');
      copy.classList.add('floating-mini-content', `floating-mini-${feature}`);
      const sourceActions = Array.from(source.querySelectorAll('button,a,input,select,textarea,form'));
      const copiedActions = Array.from(copy.querySelectorAll('button,a,input,select,textarea,form'));
      copiedActions.forEach((element, index) => {
        element.dataset.miniAction = String(index);
        const sourceId = element.id;
        if (sourceId) element.dataset.miniSourceId = sourceId;
      });
      copy.querySelectorAll('[id]').forEach(element => element.removeAttribute('id'));
      copy.querySelectorAll('label[for]').forEach(labelElement => labelElement.removeAttribute('for'));
      const sourceFields = Array.from(source.querySelectorAll('input,select,textarea'));
      const copiedFields = Array.from(copy.querySelectorAll('input,select,textarea'));
      copiedFields.forEach((field, index) => {
        const original = sourceFields[index];
        field.dataset.miniField = String(index);
        if (original instanceof HTMLInputElement) {
          field.value = original.value;
          if (field instanceof HTMLInputElement) field.checked = original.checked;
        } else if (original instanceof HTMLSelectElement) {
          field.value = original.value;
        } else if (original instanceof HTMLTextAreaElement) {
          field.value = original.value;
        }
      });
      body.append(copy);
      body.addEventListener('input', event => {
        const field = event.target.closest('[data-mini-field]');
        if (!field) return;
        const original = sourceFields[Number(field.dataset.miniField)];
        if (original instanceof HTMLInputElement && field instanceof HTMLInputElement) original.value = field.value;
        if (original instanceof HTMLTextAreaElement && field instanceof HTMLTextAreaElement) original.value = field.value;
      });
      body.addEventListener('change', event => {
        const field = event.target.closest('[data-mini-field]');
        if (!field) return;
        const original = sourceFields[Number(field.dataset.miniField)];
        if (original instanceof HTMLInputElement && field instanceof HTMLInputElement) {
          original.checked = field.checked;
          original.value = field.value;
          original.dispatchEvent(new Event('change', { bubbles: true }));
        } else if (original instanceof HTMLSelectElement && field instanceof HTMLSelectElement) {
          original.value = field.value;
          original.dispatchEvent(new Event('change', { bubbles: true }));
        }
      });
      body.addEventListener('click', event => {
        const copied = event.target.closest('[data-mini-action]');
        if (!copied) return;
        if (copied instanceof HTMLInputElement || copied instanceof HTMLSelectElement || copied instanceof HTMLTextAreaElement) return;
        event.preventDefault();
        const original = sourceActions[Number(copied.dataset.miniAction)];
        if (!original) return;
        if (original instanceof HTMLFormElement) {
          const submitter = original.querySelector('button[type="submit"],input[type="submit"]');
          if (submitter) submitter.click();
          else original.requestSubmit();
        } else if (!(original instanceof HTMLInputElement || original instanceof HTMLSelectElement || original instanceof HTMLTextAreaElement)) {
          original.click();
        }
      });
    }
    miniRoot.append(backdrop, card);
    miniRoot.hidden = false;
    requestAnimationFrame(() => miniRoot.classList.add('is-open'));
    backdrop.addEventListener('click', closeMiniApp);
    card.querySelector('.floating-mini-close').addEventListener('click', closeMiniApp);
    card.querySelector('.floating-mini-close').focus();
  }

  modeSelect.value = mode;
  toggle.checked = safeGet(enabledKey, 'false') === 'true';
  root.hidden = !toggle.checked || Capacitor.isNativePlatform();
  status.textContent = toggle.checked ? 'Launcher is on' : 'Launcher is off';
  renderPanel();
  let dragged = false;
  trigger.addEventListener('click', () => {
    if (!dragged) setOpen(panel.hidden);
    dragged = false;
  });

  toggle.addEventListener('change', async () => {
    const requested = toggle.checked;
    if (Capacitor.isNativePlatform()) {
      try {
        if (requested) {
          let permission = await NativeLauncher.checkPermission();
          if (!permission.granted) permission = await NativeLauncher.requestPermission();
          if (!permission.granted) throw new Error('Allow Display over other apps in Android settings, then enable the launcher again.');
        }
        await NativeLauncher.setMode({ mode });
        await NativeLauncher.setEnabled({ enabled: requested });
      } catch (error) {
        toggle.checked = false;
        root.hidden = true;
        status.textContent = 'Launcher is off';
        window.toast(error instanceof Error ? error.message : String(error));
        return;
      }
    }
    safeSet(enabledKey, String(requested));
    root.hidden = !requested || Capacitor.isNativePlatform();
    setOpen(false);
    status.textContent = requested
      ? Capacitor.isNativePlatform() ? 'Android overlay launcher is on' : 'In-app launcher is on'
      : 'Launcher is off';
  });

  modeSelect.addEventListener('change', async () => {
    mode = modeSelect.value === 'grid' ? 'grid' : 'drawer';
    safeSet(modeKey, mode);
    renderPanel();
    setOpen(false);
    if (Capacitor.isNativePlatform() && toggle.checked) {
      try {
        await NativeLauncher.setMode({ mode });
      } catch (error) {
        window.toast(`The Android launcher mode could not be changed: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  });

  let dragStart = null;
  trigger.addEventListener('pointerdown', event => {
    if (!event.isPrimary || event.button !== 0) return;
    dragStart = { x: event.clientX, y: event.clientY, left: root.offsetLeft, top: root.offsetTop };
    trigger.setPointerCapture(event.pointerId);
  });
  trigger.addEventListener('pointermove', event => {
    if (!dragStart) return;
    const dx = event.clientX - dragStart.x;
    const dy = event.clientY - dragStart.y;
    if (Math.hypot(dx, dy) < 8) return;
    dragged = true;
    root.style.left = `${Math.max(0, Math.min(window.innerWidth - 54, dragStart.left + dx))}px`;
    root.style.top = `${Math.max(8, Math.min(window.innerHeight - 62, dragStart.top + dy))}px`;
    root.style.right = 'auto';
    root.style.bottom = 'auto';
  });
  trigger.addEventListener('pointerup', () => {
    if (!dragStart) return;
    if (root.style.left) {
      const nearLeft = root.offsetLeft < window.innerWidth / 2;
      root.style.left = nearLeft ? '8px' : 'auto';
      root.style.right = nearLeft ? 'auto' : '0px';
      root.classList.add('is-snapping');
      window.setTimeout(() => root.classList.remove('is-snapping'), 250);
    }
    dragStart = null;
    window.setTimeout(() => { dragged = false; }, 0);
  });
  trigger.addEventListener('pointercancel', () => { dragStart = null; });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape') closeMiniApp();
  });

  function openFeature(feature) {
    setOpen(false);
    openMiniApp(feature);
  }
}

createHomeCalendarDrawer();
createLauncherSettings();
createFloatingLauncher();
addModalEscapeHandler();

if (Capacitor.isNativePlatform()) {
  void openPendingNativeFeature();
  void App.addListener('appUrlOpen', ({ url }) => {
    try {
      const link = new URL(url);
      if (link.protocol === 'com.famguard.app:' && link.hostname === 'feature') {
        void openPendingNativeFeature();
      }
    } catch (error) {
      window.toast(`The launcher shortcut link was invalid: ${error instanceof Error ? error.message : String(error)}`);
    }
  }).catch(error => {
    window.toast(`FamGuard could not listen for launcher shortcuts: ${error instanceof Error ? error.message : String(error)}`);
  });
  void App.addListener('appStateChange', ({ isActive }) => {
    if (isActive) void openPendingNativeFeature();
  }).catch(error => {
    window.toast(`FamGuard could not listen for launcher shortcuts: ${error instanceof Error ? error.message : String(error)}`);
  });
}
