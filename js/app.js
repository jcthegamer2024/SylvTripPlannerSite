import { fastestRoute, stationKey } from './routing.mjs';
import firebaseConfig from '../firebase-config.json';

const sampleRoutes = [
  {
    id: 'sample-train', name: 'U1 Capital Line', mode: 'Train', icon: 'u1', bidirectional: true,
    stops: [{ name: 'Westgate' }, { name: 'Sylvarion Central', minutes: 5 }, { name: 'Riverside', minutes: 6 }],
  },
  {
    id: 'sample-tram', name: 'T2 Waterfront', mode: 'Tram', bidirectional: true,
    stops: [{ name: 'Riverside' }, { name: 'Sylvarion Eye', minutes: 4 }, { name: 'Marina', minutes: 3 }],
  },
  {
    id: 'sample-bus', name: 'B4 City Link', mode: 'Bus', bidirectional: true,
    stops: [{ name: 'Sylvarion Central' }, { name: 'Old Town', minutes: 8 }, { name: 'Sylvarion Eye', minutes: 9 }],
  },
];

const storageKey = 'sylvarion-network-v1';
const draftStorageKey = 'sylvarion-network-draft-v1';
const get = (id) => document.getElementById(id);
const from = get('from');
const to = get('to');
const journey = get('journey');
const editor = get('editor');
const routeForm = get('route-form');
const stopRows = get('stop-rows');
const status = get('editor-status');
const routeSearch = get('route-search');
const deleteRoute = get('delete-route');
const publishButton = get('publish-network');
const publishStatus = get('publish-status');
const auditPanel = get('audit-panel');
const auditStatus = get('audit-status');
const auditList = get('audit-list');
let stopAudit;
const lineIcons = ['a', 'b', ...Array.from({ length: 11 }, (_, index) => 'u' + (index + 1))];
const trainTypes = new Set(['Metro', 'Mainline']);
const iconSelect = get('route-icon');
const bothDirections = get('both-directions');
const routeDirection = get('route-direction');
for (const icon of lineIcons) iconSelect.add(new Option(icon.toUpperCase(), icon));

let savedRoutes;
let savedDraft;
try {
  savedRoutes = JSON.parse(localStorage.getItem(storageKey));
  savedDraft = JSON.parse(localStorage.getItem(draftStorageKey));
} catch {
  // Use the sample network if browser storage is unavailable.
}
let routes = savedRoutes?.routes ?? (Array.isArray(savedRoutes) ? savedRoutes : sampleRoutes);
let interchangeMinutes = savedRoutes?.interchangeMinutes ?? 2;
let stations = new Map();
let editing = null;
let draftChanged = false;
let revision = 0;
let editRevision = 0;
let settingsRevision = 0;
let saving = false;
let authBusy = false;
let sharedNetwork;
let networkReady = false;
let networkIssue = false;
let draftReady = false;
let draftIssue = false;
let session = { pending: true };
const localDemo = !firebaseConfig && ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
const editorContent = get('editor-content');
const signIn = get('staff-sign-in');
const signOut = get('staff-sign-out');
const staffStatus = get('staff-status');
const walkingSetting = get('interchange-minutes');

if (!localDemo) {
  routes = firebaseConfig ? [] : sampleRoutes;
  interchangeMinutes = 2;
}
let published = { routes, interchangeMinutes, revision: localDemo ? (savedRoutes?.revision ?? 0) : 0 };
let draft = localDemo ? (savedDraft ?? null) : null;
let editorStations = new Map();

function renderStaffSession() {
  signIn.hidden = !sharedNetwork || session.pending || Boolean(session.user);
  signOut.hidden = !sharedNetwork || !session.user;
  signIn.disabled = signOut.disabled = authBusy || saving;
  editorContent.hidden = !canEditNetwork();
  if (localDemo) staffStatus.textContent = 'Local demo editor';
  else if (!firebaseConfig) staffStatus.textContent = 'Staff editing requires a connected Firebase project.';
  else if (!sharedNetwork) staffStatus.textContent = networkIssue
    ? 'Could not initialise Firebase. Check the project configuration.'
    : 'Connecting to Firebase…';
  else if (session.error) staffStatus.textContent = 'Could not verify staff access. Sign out and try again.';
  else if (session.pending) staffStatus.textContent = 'Checking staff access…';
  else if (!session.user) staffStatus.textContent = 'Sign in with your authorised Google account to edit the network.';
  else if (!session.allowed) staffStatus.textContent = 'Send this user ID to your Firebase administrator for staff access: ' + session.user.uid;
  else if (networkIssue) staffStatus.textContent = 'The shared network is unavailable. Reload to try again.';
  else if (!networkReady) staffStatus.textContent = 'Loading the shared network…';
  else if (draftIssue) staffStatus.textContent = 'Could not load the staff draft. Check that the latest Firestore rules are published.';
  else if (!draftReady) staffStatus.textContent = 'Loading the staff draft…';
  else staffStatus.textContent = 'Signed in as ' + (session.user.email || session.user.displayName || 'staff');
  syncAudit();
}

function syncAudit() {
  if (!auditPanel.open || editor.hidden || !canEditNetwork()) {
    stopAudit?.();
    stopAudit = undefined;
    auditList.replaceChildren();
    auditStatus.textContent = '';
    return;
  }
  if (!sharedNetwork) {
    auditStatus.textContent = 'Audit logs are available when connected to Firebase.';
    return;
  }
  if (stopAudit) return;
  auditStatus.textContent = 'Loading audit logs…';
  stopAudit = sharedNetwork.watchAudit((entries) => {
    const labels = {
      'route-added': 'Added route to draft',
      'route-edited': 'Edited draft route',
      'route-removed': 'Removed draft route',
      'walk-time': 'Changed draft interchange walking time',
      published: 'Published network',
    };
    auditStatus.textContent = entries.length ? 'Latest 30 changes' : 'No changes recorded yet.';
    auditList.replaceChildren(...entries.map((entry) => {
      const row = element('li');
      const label = labels[entry.action] ?? 'Updated network';
      const timestamp = entry.createdAt?.toDate().toLocaleString() ?? 'Saving…';
      row.append(
        element('strong', entry.subject ? label + ' · ' + entry.subject : label),
        element('span', timestamp + ' · ' + (entry.actorEmail || entry.actorUid), 'details'),
      );
      return row;
    }));
  }, () => {
    auditList.replaceChildren();
    auditStatus.textContent = 'Could not load audit logs. Close and reopen this section to retry.';
  });
}

function canEditNetwork() {
  return localDemo || (session.allowed && networkReady && draftReady && !networkIssue && !draftIssue);
}

function hasUnpublishedDraft() {
  return draft?.revision > published.revision;
}

function renderPublishStatus(message) {
  const pending = hasUnpublishedDraft();
  publishButton.disabled = saving || !pending;
  publishStatus.textContent = message ?? (pending
    ? 'The draft has unpublished changes. Publishing replaces the network visitors see.'
    : 'The published network is up to date.');
}

function element(tag, content, className) {
  const node = document.createElement(tag);
  if (content) node.textContent = content;
  if (className) node.className = className;
  return node;
}

function routeTrainType(route) {
  return route?.mode === 'Train' && trainTypes.has(route.trainType) ? route.trainType : undefined;
}

function routeModeLabel(route) {
  const trainType = routeTrainType(route);
  if (trainType) return 'Train (' + trainType + ')';
  return route.mode === 'Walk' ? 'Walking' : route.mode;
}

function directionLabel(route) {
  if (route.bidirectional || typeof route.direction !== 'string') return '';
  const direction = route.direction.trim().replace(/^via(?:\s+|$)/i, '');
  return direction ? 'via ' + direction : '';
}

function badge(mode, text = mode) {
  const paths = {
    Train: 'M6 15V6a3 3 0 0 1 3-3h6a3 3 0 0 1 3 3v9a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2ZM6 10h12M9 14h.01M15 14h.01M9 17l-3 4m9-4 3 4',
    Bus: 'M5 17V6a3 3 0 0 1 3-3h8a3 3 0 0 1 3 3v11H5Zm0-7h14M8 14h.01M16 14h.01M7 17v3m10-3v3',
    Tram: 'M6 16V8a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v8H6Zm0-5h12m-9 5-3 5m9-5 3 5M9 3h6m-3 0v3',
    Walk: 'M13 4a1 1 0 1 0 0-2 1 1 0 0 0 0 2Zm-4 17 2-5m5 5-2-5-3-3 1-6m-5 5 2-3 3-2 3 4h3',
  };
  const ns = 'http://www.w3.org/2000/svg';
  const icon = document.createElementNS(ns, 'svg');
  icon.setAttribute('viewBox', '0 0 24 24');
  icon.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', paths[mode]);
  icon.append(path);
  const label = element('span', '', 'badge ' + mode.toLowerCase());
  label.append(icon, text);
  return label;
}

function routeBadge(route) {
  if (route.mode === 'Walk' || !lineIcons.includes(route.icon)) return badge(route.mode, routeModeLabel(route));
  const label = element('span', '', 'line-badge');
  const icon = element('img');
  icon.src = 'img/snr/' + route.icon + '.png';
  const trainType = routeTrainType(route);
  icon.alt = (trainType ? 'Line ' : route.mode + ' line ') + route.icon.toUpperCase();
  label.append(icon);
  if (trainType) label.append(element('span', routeModeLabel(route), 'line-mode'));
  return label;
}

function renderIconPreview() {
  const preview = get('icon-preview');
  preview.hidden = !iconSelect.value;
  if (iconSelect.value) preview.src = 'img/snr/' + iconSelect.value + '.png';
}

function collectStations(networkRoutes) {
  return new Map(networkRoutes.flatMap((route) => route.stops.map(({ name }) => [stationKey(name), name])));
}

function renderNetwork() {
  const { routes } = published;
  stations = collectStations(routes);
  const sorted = [...stations].sort((a, b) => a[1].localeCompare(b[1]));
  for (const [select, placeholder] of [[from, 'Select origin'], [to, 'Select destination']]) {
    const oldValue = select.value;
    select.replaceChildren(new Option(placeholder, ''), ...sorted.map(([key, name]) => new Option(name, key)));
    select.value = stations.has(oldValue) ? oldValue : '';
  }
  const demoNote = routes.some(({ id }) => id.startsWith('sample-')) ? 'Includes demo routes. ' : '';
  get('network-note').textContent = networkIssue ? 'The shared network is unavailable.'
    : firebaseConfig && !networkReady ? 'Loading the shared network…'
    : demoNote + 'Estimates include walking. Service wait times are excluded.';
  get('network-count').textContent = routes.length + ' routes · ' + stations.size + ' stations';
  get('network-list').replaceChildren(...routes.map((route) => {
    const card = element('li');
    card.append(routeBadge(route), element('strong', route.name));
    const direction = directionLabel(route);
    if (direction) card.append(element('p', direction, 'route-direction'));
    const first = route.stops[0].name;
    const last = route.stops.at(-1).name;
    card.append(element('p', first + (route.bidirectional ? ' ↔ ' : ' → ') + last, 'details'));
    for (const [index, stop] of route.stops.slice(1).entries()) {
      if (stop.minutes !== undefined) continue;
      const segment = element('p', route.stops[index].name + ' to ' + stop.name + ' · ', 'details');
      segment.append(element('strong', 'N/A'));
      card.append(segment);
    }
    return card;
  }));
  if (!routes.length) get('network-list').append(element('li', 'Add a route in Manage network to get started.'));
}

function renderJourney() {
  if (!from.value || !to.value) {
    journey.replaceChildren(element('p', 'Select two stations to see travel time and where to change.', 'details'));
    return;
  }
  if (from.value === to.value) {
    journey.replaceChildren(element('p', 'Choose a different destination station.', 'details'));
    return;
  }
  const result = fastestRoute(published.routes, from.value, to.value, published.interchangeMinutes);
  if (!result) {
    journey.replaceChildren(element('p', 'No route connects these stations in this direction.', 'details'));
    return;
  }

  const summary = element('div', '', 'summary');
  const walkingOnly = result.segments.every(({ route }) => route.mode === 'Walk');
  const changes = result.changes ? result.changes + (result.changes === 1 ? ' change' : ' changes')
    : walkingOnly ? 'Walking only' : 'No line changes';
  summary.append(element('span', result.minutes + ' min', 'duration'), element('span', 'estimated · ' + changes, 'details'));
  const legs = [];
  for (const segment of result.segments) {
    const previous = legs.at(-1);
    if (previous?.route.id === segment.route.id && !segment.interchangeMinutes) {
      previous.to = segment.to;
      previous.minutes += segment.minutes;
      previous.stops++;
    } else {
      legs.push({ ...segment, stops: 1 });
    }
  }

  const itinerary = element('ol', '', 'itinerary');
  for (const leg of legs) {
    if (leg.interchangeMinutes) {
      const transfer = element('li', '', 'leg walking-leg');
      transfer.append(element('strong', 'Change at ' + stations.get(leg.from)));
      const details = element('span', '', 'details');
      details.append(badge('Walk'), leg.interchangeMinutes + ' min to the next line');
      transfer.append(details);
      itinerary.append(transfer);
    }
    const walking = leg.route.mode === 'Walk';
    const row = element('li', '', 'leg');
    if (walking) row.classList.add('walking-leg');
    const label = stations.get(leg.from) + ' → ' + stations.get(leg.to);
    const details = element('span', '', 'details');
    const stopCount = walking ? '' : ' · ' + leg.stops + (leg.stops === 1 ? ' stop' : ' stops');
    details.append(routeBadge(leg.route), leg.route.name + ' · ' + leg.minutes + ' min' + stopCount);
    const direction = directionLabel(leg.route);
    if (direction) details.append(element('span', direction, 'route-direction'));
    row.append(element('strong', label), details);
    itinerary.append(row);
  }
  journey.replaceChildren(summary, itinerary);
}

async function updateNetwork(action, feedback, failureMessage) {
  if (saving || !canEditNetwork()) return false;
  saving = true;
  editorContent.inert = true;
  renderStaffSession();
  renderPublishStatus();
  try {
    await action();
    return true;
  } catch (error) {
    feedback.textContent = error.code === 'network-conflict'
      ? 'The network changed elsewhere. Reopen this edit and try again.'
      : failureMessage;
    return false;
  } finally {
    saving = false;
    editorContent.inert = false;
    renderStaffSession();
    publishButton.disabled = !hasUnpublishedDraft();
  }
}

function saveNetwork(change, nextRoutes, nextInterchangeMinutes = interchangeMinutes, expectedRevision = revision, feedback = status) {
  return updateNetwork(async () => {
    let next;
    if (localDemo) {
      next = { routes: nextRoutes, interchangeMinutes: nextInterchangeMinutes, revision: expectedRevision + 1 };
      localStorage.setItem(draftStorageKey, JSON.stringify(next));
    } else {
      next = await sharedNetwork.save(nextRoutes, nextInterchangeMinutes, expectedRevision, change);
    }
    if (canEditNetwork() && next.revision >= revision) receiveDraft(next);
  }, feedback, 'The draft could not be saved. Check your connection and staff access.');
}

function editorButton(label, action) {
  const button = element('button', label, 'button secondary');
  button.type = 'button';
  button.addEventListener('click', action);
  return button;
}

function renderEditorList() {
  const query = stationKey(routeSearch.value);
  const results = routes.filter((route) => [
    route.name, routeModeLabel(route), directionLabel(route),
    typeof route.icon === 'string' ? route.icon : '', ...route.stops.map((stop) => stop.name),
  ].some((value) => stationKey(value).includes(query)));

  get('route-list').replaceChildren(...results.map((route) => {
    const row = element('li');
    const edit = editorButton('', () => openRoute(route));
    edit.className = 'route-choice';
    if (route.id === editing) edit.setAttribute('aria-current', 'true');
    const description = element('span', '', 'route-description');
    const first = route.stops[0].name;
    const last = route.stops.at(-1).name;
    description.append(element('strong', route.name));
    const direction = directionLabel(route);
    if (direction) description.append(element('span', direction, 'route-direction'));
    description.append(element('span', first + ' to ' + last, 'details'));
    edit.append(routeBadge(route), description);
    row.append(edit);
    return row;
  }));
  get('route-list-note').textContent = results.length ? '' : routes.length
    ? 'No routes match your search.' : 'No routes yet. Add your first route to get started.';
}

function openRoute(route) {
  if (draftChanged && !window.confirm('Discard your unsaved route changes?')) return;
  fillEditor(route);
  get('route-name').focus();
}

function moveStop(row, up) {
  const neighbour = up ? row.previousElementSibling : row.nextElementSibling;
  if (!neighbour) return;
  const priorStations = new Map([...stopRows.children].map((stop) => [stop, stop.previousElementSibling]));
  if (up) neighbour.before(row);
  else neighbour.after(row);
  for (const stop of stopRows.children) {
    if (priorStations.get(stop) !== stop.previousElementSibling) stop.querySelector('[type=number]').value = '';
  }
  draftChanged = true;
  status.textContent = 'Station moved. Travel times for the changed connections were cleared.';
  updateStopRows();
  row.querySelector('input').focus();
}

function enableStationSuggestions(input, list) {
  input.autocomplete = 'off';
  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-autocomplete', 'list');
  input.setAttribute('aria-expanded', 'false');
  list.setAttribute('role', 'listbox');
  list.setAttribute('aria-label', 'Existing stations');
  list.hidden = true;
  let active = -1;

  function close() {
    list.hidden = true;
    active = -1;
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
  }

  function choose(name) {
    input.value = name;
    draftChanged = true;
    close();
  }

  function suggest() {
    close();
    const query = stationKey(input.value);
    const matches = [...editorStations].filter(([key]) => key.includes(query))
      .sort(([keyA, nameA], [keyB, nameB]) =>
        Number(keyB.startsWith(query)) - Number(keyA.startsWith(query)) || nameA.localeCompare(nameB));
    list.replaceChildren(...matches.map(([, name], index) => {
      const option = element('div', name, 'station-option');
      option.id = list.id + '-' + index;
      option.setAttribute('role', 'option');
      option.setAttribute('aria-selected', 'false');
      option.addEventListener('mousedown', (event) => event.preventDefault());
      option.addEventListener('click', () => choose(name));
      return option;
    }));
    if (matches.length) {
      list.scrollTop = 0;
      list.hidden = false;
      input.setAttribute('aria-expanded', 'true');
    }
  }

  input.addEventListener('focus', suggest);
  input.addEventListener('input', suggest);
  input.addEventListener('blur', close);
  input.addEventListener('keydown', (event) => {
    if (event.isComposing) return;
    if (event.key === 'Escape' && !list.hidden) {
      event.preventDefault();
      close();
    } else if (event.key === 'Enter' && !list.hidden && active !== -1) {
      event.preventDefault();
      choose(list.children[active].textContent);
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (list.hidden) suggest();
      if (list.hidden) return;
      event.preventDefault();
      list.children[active]?.setAttribute('aria-selected', 'false');
      active = event.key === 'ArrowDown' ? Math.min(active + 1, list.children.length - 1) : Math.max(active - 1, 0);
      const option = list.children[active];
      option.setAttribute('aria-selected', 'true');
      input.setAttribute('aria-activedescendant', option.id);
      option.scrollIntoView({ block: 'nearest' });
    }
  });
}

function appendStop({ name = '', minutes = '' } = {}) {
  const row = element('div', '', 'stop-row');
  const stationField = element('div', '', 'station-field');
  const station = element('input');
  station.required = true;
  station.maxLength = 80;
  station.value = name;
  const suggestions = element('div', '', 'station-suggestions');
  enableStationSuggestions(station, suggestions);
  stationField.append(element('label'), station, suggestions);

  const timeField = element('div');
  const time = element('input');
  time.type = 'number';
  time.min = '1';
  time.max = '1440';
  time.placeholder = 'N/A';
  time.value = minutes;
  timeField.append(element('label', 'From previous (min)'), time);

  const actions = element('div', '', 'stop-actions');
  const up = editorButton('Up', () => moveStop(row, true));
  const down = editorButton('Down', () => moveStop(row, false));
  const remove = editorButton('Remove', () => {
    const next = row.nextElementSibling;
    if (next) next.querySelector('[type=number]').value = '';
    row.remove();
    draftChanged = true;
    updateStopRows();
    (next?.querySelector('input') ?? get('add-stop')).focus();
  });
  actions.append(up, down, remove);
  row.append(stationField, timeField, actions);
  stopRows.append(row);
  return station;
}

function updateStopRows() {
  const rows = [...stopRows.children];
  rows.forEach((row, index) => {
    const number = index + 1;
    const [stationLabel, timeLabel] = row.querySelectorAll('label');
    const [station, time] = row.querySelectorAll('input');
    const [up, down, remove] = row.querySelectorAll('button');
    station.id = 'stop-' + number;
    const suggestions = row.querySelector('.station-suggestions');
    suggestions.id = 'station-options-' + number;
    station.setAttribute('aria-controls', suggestions.id);
    stationLabel.htmlFor = station.id;
    stationLabel.textContent = 'Station ' + number;
    time.id = 'travel-' + number;
    timeLabel.htmlFor = time.id;
    time.setAttribute('aria-label', 'Minutes from station ' + index + ' to station ' + number);
    time.parentElement.hidden = index === 0;
    if (index === 0) time.value = '';
    up.disabled = index === 0;
    down.disabled = index === rows.length - 1;
    up.setAttribute('aria-label', 'Move station ' + number + ' up');
    down.setAttribute('aria-label', 'Move station ' + number + ' down');
    remove.hidden = rows.length <= 2;
    remove.setAttribute('aria-label', 'Remove station ' + number);
  });
}

function renderDirectionField() {
  get('route-direction-field').hidden = bothDirections.checked;
}

function fillEditor(route) {
  editing = route?.id ?? null;
  draftChanged = false;
  editRevision = revision;
  get('form-heading').textContent = route ? 'Edit ' + route.name : 'Add a route';
  get('route-name').value = route?.name ?? '';
  get('route-mode').value = routeTrainType(route) ?? route?.mode ?? 'Train';
  iconSelect.value = route?.icon ?? '';
  renderIconPreview();
  bothDirections.checked = route?.bidirectional ?? true;
  routeDirection.value = route?.direction ?? '';
  renderDirectionField();
  get('cancel-edit').hidden = !route;
  deleteRoute.hidden = !route;
  status.textContent = '';
  stopRows.replaceChildren();
  for (const stop of route?.stops ?? [{}, {}]) appendStop(stop);
  updateStopRows();
  renderEditorList();
}

routeForm.addEventListener('input', () => { draftChanged = true; });
bothDirections.addEventListener('change', renderDirectionField);
routeForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const name = get('route-name').value.trim();
  const stops = [...stopRows.children].map((row, index) => {
    const [station, time] = row.querySelectorAll('input');
    const entered = station.value.trim().replace(/\s+/g, ' ');
    const name = editorStations.get(stationKey(entered)) ?? entered;
    return index && time.value !== '' ? { name, minutes: Number(time.value) } : { name };
  });
  if (!name || stops.some((stop) => !stop.name)) {
    status.textContent = 'Enter a route name and a name for every station.';
    return;
  }
  if (stops.some((stop, index) => index && stationKey(stop.name) === stationKey(stops[index - 1].name))) {
    status.textContent = 'Consecutive stations must have different names.';
    return;
  }
  const selectedMode = get('route-mode').value;
  const route = {
    id: editing ?? crypto.randomUUID(),
    name,
    mode: trainTypes.has(selectedMode) ? 'Train' : selectedMode,
    icon: iconSelect.value,
    bidirectional: bothDirections.checked,
    stops,
  };
  if (trainTypes.has(selectedMode)) route.trainType = selectedMode;
  const direction = routeDirection.value.trim();
  if (!route.bidirectional && direction) route.direction = direction;
  const nextRoutes = editing ? routes.map((item) => item.id === editing ? route : item) : [...routes, route];
  const change = { action: editing ? 'route-edited' : 'route-added', subject: name };
  if (await saveNetwork(change, nextRoutes, interchangeMinutes, editing ? editRevision : revision)) {
    fillEditor(routes.find((item) => item.id === route.id));
    status.textContent = name + ' saved to the draft.';
  }
});

function showPage(focusHeading = false) {
  const staffPage = location.hash === '#manage-network';
  editor.hidden = !staffPage;
  get('planner').hidden = staffPage;
  get('manage').toggleAttribute('hidden', staffPage);
  get('planner-link').toggleAttribute('aria-current', !staffPage);
  if (!staffPage) get('planner-link').setAttribute('aria-current', 'page');
  document.querySelector('.skip').href = staffPage ? '#manage-network' : '#planner';
  document.querySelector('.skip').textContent = staffPage ? 'Skip to network editor' : 'Skip to trip planner';
  document.title = staffPage ? 'Manage network | Sylvarion' : 'Trip Planner | Sylvarion';
  syncAudit();
  if (focusHeading && staffPage) {
    window.scrollTo(0, 0);
    get('editor-heading').focus({ preventScroll: true });
  }
}

window.addEventListener('hashchange', () => showPage(true));
auditPanel.addEventListener('toggle', syncAudit);
document.querySelector('.skip').addEventListener('click', (event) => {
  if (editor.hidden) return;
  event.preventDefault();
  get('editor-heading').focus();
});
routeSearch.addEventListener('input', renderEditorList);
get('new-route').addEventListener('click', () => openRoute());
iconSelect.addEventListener('change', renderIconPreview);
get('interchange-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const feedback = get('interchange-status');
  const minutes = Number(walkingSetting.value);
  if (await saveNetwork({ action: 'walk-time', subject: minutes + ' min' }, routes, minutes, settingsRevision, feedback)) {
    settingsRevision = revision;
    feedback.textContent = 'Interchange walking time saved to the draft.';
  }
});
get('cancel-edit').addEventListener('click', () => openRoute());
deleteRoute.addEventListener('click', async () => {
  const route = routes.find(({ id }) => id === editing);
  if (!route || !window.confirm('Remove ' + route.name + ' from the draft?')) return;
  const change = { action: 'route-removed', subject: route.name };
  if (!await saveNetwork(change, routes.filter(({ id }) => id !== route.id), interchangeMinutes, editRevision)) return;
  fillEditor();
  status.textContent = route.name + ' removed from the draft.';
  get('route-name').focus();
});
get('add-stop').addEventListener('click', () => {
  const input = appendStop();
  draftChanged = true;
  updateStopRows();
  input.focus();
});
publishButton.addEventListener('click', async () => {
  if (!hasUnpublishedDraft() || !canEditNetwork()) return;
  if (draftChanged || !walkingSetting.validity.valid || Number(walkingSetting.value) !== interchangeMinutes) {
    renderPublishStatus('Save your edits or restore the saved values before publishing.');
    return;
  }
  const pending = draft;
  if (!window.confirm('Publish the saved draft? Visitors will see the updated network immediately.')) return;
  const ok = await updateNetwork(async () => {
    if (localDemo) {
      localStorage.setItem(storageKey, JSON.stringify(pending));
      receiveNetwork(pending);
    } else {
      receiveNetwork(await sharedNetwork.publish(pending.revision));
    }
  }, publishStatus, 'The draft could not be published. Check your connection and staff access.');
  if (ok) renderPublishStatus(hasUnpublishedDraft() ? undefined : 'Network published.');
});
get('planner-form').addEventListener('submit', (event) => {
  event.preventDefault();
  renderJourney();
});
from.addEventListener('change', renderJourney);
to.addEventListener('change', renderJourney);
get('swap').addEventListener('click', () => {
  [from.value, to.value] = [to.value, from.value];
  renderJourney();
});

renderNetwork();
if (published.routes === sampleRoutes) {
  from.value = 'sylvarion central';
  to.value = 'marina';
}
renderJourney();
applyEditorNetwork();
fillEditor();
showPage();

get('editor-help').textContent = localDemo
  ? 'Drafts and publishing are local to this browser.'
  : 'Save edits to the shared staff draft, then publish when they’re ready for visitors.';

function showNetworkError() {
  networkIssue = true;
  renderStaffSession();
  renderNetwork();
}

function validNetwork(network) {
  return Array.isArray(network.routes) && Number.isInteger(network.revision)
    && Number.isInteger(network.interchangeMinutes)
    && network.routes.every((route) => route && typeof route.name === 'string' && typeof route.id === 'string'
      && ['Train', 'Bus', 'Tram', 'Walk'].includes(route.mode) && typeof route.bidirectional === 'boolean'
      && Array.isArray(route.stops) && route.stops.length >= 2 && route.stops.every((stop, index) =>
        stop && typeof stop.name === 'string' && stationKey(stop.name) && (!index || stop.minutes === undefined ||
          (Number.isInteger(stop.minutes) && stop.minutes > 0 && stop.minutes <= 1440))));
}

function applyEditorNetwork() {
  const next = hasUnpublishedDraft() ? draft : published;
  if (!walkingSetting.value || Number(walkingSetting.value) === interchangeMinutes) {
    walkingSetting.value = next.interchangeMinutes;
    settingsRevision = next.revision;
  }
  routes = next.routes;
  interchangeMinutes = next.interchangeMinutes;
  revision = next.revision;
  editorStations = collectStations(routes);
  renderEditorList();
  renderPublishStatus();
}

function receiveNetwork(network) {
  if (!validNetwork(network)) {
    showNetworkError();
    return;
  }
  if (network.revision < published.revision) return;
  published = network;
  networkReady = true;
  networkIssue = false;
  renderStaffSession();
  applyEditorNetwork();
  renderNetwork();
  renderJourney();
}

function showDraftError() {
  draftIssue = true;
  renderStaffSession();
}

function receiveDraft(next) {
  if (next && !validNetwork(next)) {
    showDraftError();
    return;
  }
  if (next && next.revision < draft?.revision) return;
  draft = next;
  draftReady = true;
  draftIssue = false;
  applyEditorNetwork();
  renderStaffSession();
}

async function startSharedNetwork() {
  try {
    const { connectNetwork } = await import('./shared-network.js');
    sharedNetwork = connectNetwork(firebaseConfig, {
      onNetwork: receiveNetwork,
      onNetworkError: showNetworkError,
      onDraft: receiveDraft,
      onDraftError: showDraftError,
      onSession: (nextSession) => {
        session = nextSession;
        if (!session.allowed) {
          draftReady = false;
          draftIssue = false;
          draft = null;
          walkingSetting.value = '';
          applyEditorNetwork();
          fillEditor();
        }
        renderStaffSession();
      },
    });
    renderStaffSession();
  } catch {
    showNetworkError();
  }
}

async function updateStaffAuth(action) {
  authBusy = true;
  renderStaffSession();
  try {
    await action();
  } catch (error) {
    staffStatus.textContent = error.code === 'auth/unauthorized-domain'
      ? 'Add this website hostname to Firebase Authentication’s authorised domains.'
      : 'Could not complete sign-in or sign-out. Check your connection and try again.';
  } finally {
    authBusy = false;
    signIn.disabled = signOut.disabled = saving;
  }
}
signIn.addEventListener('click', () => updateStaffAuth(sharedNetwork.signIn));
signOut.addEventListener('click', () => updateStaffAuth(sharedNetwork.signOut));
renderStaffSession();
if (firebaseConfig) startSharedNetwork();
