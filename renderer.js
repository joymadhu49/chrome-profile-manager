// renderer.js — Chrome Profile Manager UI
// All renderer-process logic lives here.

'use strict';

// ── State ──────────────────────────────────────────────────────────────────
let profiles = [];
let workspaces = [];
let customLinks = [];
let profileTags = {};          // { profileDir: ['Work', 'Personal', ...] }
let activeWorkspace = -1;
let selectedDirs = new Set();
let searchQuery = '';
let runningByDir = new Map();
let shiftAnchor = null;
let modalHandler = null;
let emailsHidden = localStorage.getItem('hideEmails') === '1';
let isLaunching = false;
let searchDebounceTimer = null;
let onboardingDismissed = localStorage.getItem('onboardingDone') === '1';

// ── Helpers ────────────────────────────────────────────────────────────────
function safeArray(v) { return Array.isArray(v) ? v : []; }

function normalizeWorkspace(v) {
  return {
    name: v?.name || 'Unnamed',
    profileDirs: safeArray(v?.profileDirs).filter(Boolean),
    gridCols: Number.isInteger(v?.gridCols) ? v.gridCols : 2,
  };
}

function escapeHtml(v) {
  return String(v)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
function escapeAttr(v) { return escapeHtml(v); }
function escapeJs(v) {
  return String(v)
    .replace(/\\/g, '\\\\')
    .replace(/'/g, "\\'")
    .replace(/"/g, '\\"')
    .replace(/`/g, '\\`')
    .replace(/\n/g, '\\n')
    .replace(/\r/g, '\\r');
}

function getActiveUrl() {
  const v = document.getElementById('urlInput').value.trim();
  if (!v) return '';
  if (!v.startsWith('http://') && !v.startsWith('https://')) return 'https://' + v;
  return v;
}

function getWorkspaceProfiles() {
  if (activeWorkspace < 0) return profiles;
  const ws = normalizeWorkspace(workspaces[activeWorkspace]);
  return ws.profileDirs.map(d => profiles.find(p => p.directory === d)).filter(Boolean);
}

function matchesSearch(p) {
  if (!searchQuery) return true;
  const q = searchQuery.toLowerCase();
  // Search by name, email, gaia name, directory, and tags
  const tags = (profileTags[p.directory] || []).join(' ').toLowerCase();
  return [p.name, p.email, p.gaiaName, p.directory, tags].some(v => (v || '').toLowerCase().includes(q));
}

function getVisibleProfiles() { return getWorkspaceProfiles().filter(matchesSearch); }

function getRecommendedCols(n) {
  if (n <= 1) return 1;
  if (n <= 3) return n;
  if (n <= 4) return 2;
  if (n <= 9) return 3;
  return 4;
}

// ── Toast ──────────────────────────────────────────────────────────────────
let toastTimer = null;
function toast(msg, type) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.className = `toast show${type ? ` ${type}` : ''}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.className = 'toast'; }, 2600);
}

// ── Loading spinner ────────────────────────────────────────────────────────
function showSpinner(msg) {
  isLaunching = true;
  const overlay = document.getElementById('spinnerOverlay');
  const text = document.getElementById('spinnerText');
  if (text) text.textContent = msg || 'Launching...';
  if (overlay) overlay.classList.add('visible');
}

function hideSpinner() {
  isLaunching = false;
  const overlay = document.getElementById('spinnerOverlay');
  if (overlay) overlay.classList.remove('visible');
}

// ── Running status ─────────────────────────────────────────────────────────
function setRunningStatuses(statuses) {
  runningByDir = new Map();
  safeArray(statuses).forEach(s => runningByDir.set(s.profileDir, s));
  renderContent();
  renderToolbar();
}

// ── Tags persistence ───────────────────────────────────────────────────────
function loadTags() {
  try {
    const raw = localStorage.getItem('profileTags');
    if (raw) profileTags = JSON.parse(raw);
  } catch { profileTags = {}; }
}

function saveTags() {
  localStorage.setItem('profileTags', JSON.stringify(profileTags));
}

function addTag(profileDir, tag) {
  if (!profileTags[profileDir]) profileTags[profileDir] = [];
  const t = tag.trim();
  if (!t || profileTags[profileDir].includes(t)) return;
  profileTags[profileDir].push(t);
  saveTags();
  renderContent();
}

function removeTag(profileDir, tag) {
  if (!profileTags[profileDir]) return;
  profileTags[profileDir] = profileTags[profileDir].filter(t => t !== tag);
  if (profileTags[profileDir].length === 0) delete profileTags[profileDir];
  saveTags();
  renderContent();
}

// ── Tag colors ─────────────────────────────────────────────────────────────
const TAG_COLORS = [
  { bg: 'rgba(255, 122, 89, 0.15)', border: 'rgba(255, 122, 89, 0.4)', color: '#ff7a59' },
  { bg: 'rgba(76, 201, 240, 0.15)', border: 'rgba(76, 201, 240, 0.4)', color: '#4cc9f0' },
  { bg: 'rgba(53, 196, 107, 0.15)', border: 'rgba(53, 196, 107, 0.4)', color: '#35c46b' },
  { bg: 'rgba(247, 37, 133, 0.15)', border: 'rgba(247, 37, 133, 0.4)', color: '#f72585' },
  { bg: 'rgba(240, 180, 41, 0.15)', border: 'rgba(240, 180, 41, 0.4)', color: '#f0b429' },
  { bg: 'rgba(144, 241, 239, 0.15)', border: 'rgba(144, 241, 239, 0.4)', color: '#90f1ef' },
];

function getTagColor(tag) {
  let hash = 0;
  for (let i = 0; i < tag.length; i++) hash = ((hash << 5) - hash + tag.charCodeAt(i)) | 0;
  return TAG_COLORS[Math.abs(hash) % TAG_COLORS.length];
}

// ── Initialization ─────────────────────────────────────────────────────────
async function init() {
  if (!window.api) {
    document.getElementById('main').innerHTML = '<div class="empty-state">Electron preload API is not available.<br><small>Make sure you are running inside Electron.</small></div>';
    return;
  }

  loadTags();

  profiles = safeArray(await window.api.getProfiles());
  workspaces = safeArray(await window.api.getWorkspaces()).map(normalizeWorkspace);
  customLinks = safeArray(await window.api.getLinks());
  setRunningStatuses(await window.api.getRunningStatuses());

  window.api.onRunningStatusChanged(setRunningStatuses);
  window.api.onProfilesChanged((newProfiles) => {
    profiles = safeArray(newProfiles);
    renderAll();
  });

  // Show onboarding for first-time users
  if (!onboardingDismissed) {
    showOnboarding();
  }

  renderAll();
}

async function saveWorkspacesData() { await window.api.saveWorkspaces(workspaces); }

// ── Render orchestration ───────────────────────────────────────────────────
function renderAll() {
  renderTabs();
  renderToolbar();
  renderContent();
  renderQuickLinks();
}

// ── Workspace tabs rendering ───────────────────────────────────────────────
function renderTabs() {
  const container = document.getElementById('wsTabs');
  const t = [];

  t.push(`<div class="ws-tab ${activeWorkspace === -1 ? 'active' : ''}" onclick="switchWorkspace(-1)">All Profiles <span class="ws-count">${profiles.length}</span></div>`);

  workspaces.forEach((ws, i) => {
    t.push(`<div class="ws-tab ${activeWorkspace === i ? 'active' : ''}" draggable="true" data-ws-idx="${i}" ondblclick="startRenameWorkspace(${i}, event)" onclick="switchWorkspace(${i})" ondragstart="onWsDragStart(event, ${i})" ondragover="onWsDragOver(event)" ondragenter="onWsDragEnter(event)" ondragleave="onWsDragLeave(event)" ondrop="onWsDrop(event, ${i})" ondragend="onWsDragEnd(event)">${escapeHtml(ws.name)} <span class="ws-count">${ws.profileDirs.length}</span><span class="ws-close" onclick="event.stopPropagation(); confirmRemoveWorkspace(${i})">&times;</span></div>`);
  });

  container.innerHTML = t.join('');
}

// ── Workspace tab drag-and-drop ────────────────────────────────────────────
let draggedWsIdx = null;

function onWsDragStart(e, idx) {
  draggedWsIdx = idx;
  e.dataTransfer.effectAllowed = 'move';
  e.currentTarget.classList.add('dragging');
}

function onWsDragOver(e) {
  e.preventDefault();
  e.dataTransfer.dropEffect = 'move';
}

function onWsDragEnter(e) {
  e.preventDefault();
  const tab = e.currentTarget;
  if (tab.dataset.wsIdx !== undefined) tab.classList.add('drag-over');
}

function onWsDragLeave(e) {
  e.currentTarget.classList.remove('drag-over');
}

function onWsDrop(e, targetIdx) {
  e.preventDefault();
  e.currentTarget.classList.remove('drag-over');
  if (draggedWsIdx === null || draggedWsIdx === targetIdx) return;

  const moved = workspaces.splice(draggedWsIdx, 1)[0];
  workspaces.splice(targetIdx, 0, moved);

  // Update activeWorkspace reference
  if (activeWorkspace === draggedWsIdx) {
    activeWorkspace = targetIdx;
  } else if (draggedWsIdx < activeWorkspace && targetIdx >= activeWorkspace) {
    activeWorkspace--;
  } else if (draggedWsIdx > activeWorkspace && targetIdx <= activeWorkspace) {
    activeWorkspace++;
  }

  saveWorkspacesData();
  renderTabs();
  draggedWsIdx = null;
}

function onWsDragEnd(e) {
  e.currentTarget.classList.remove('dragging');
  document.querySelectorAll('.ws-tab.drag-over').forEach(el => el.classList.remove('drag-over'));
  draggedWsIdx = null;
}

// ── Workspace rename ───────────────────────────────────────────────────────
function startRenameWorkspace(idx, event) {
  event.stopPropagation();
  const tab = event.currentTarget;
  const ws = workspaces[idx];
  if (!ws) return;

  const input = document.createElement('input');
  input.className = 'ws-tab-rename';
  input.value = ws.name;
  input.style.width = Math.max(60, ws.name.length * 8) + 'px';

  // Clear tab content and insert input
  const closeBtn = tab.querySelector('.ws-close');
  tab.textContent = '';
  tab.appendChild(input);
  if (closeBtn) tab.appendChild(closeBtn);
  input.focus();
  input.select();

  const finishRename = async () => {
    const newName = input.value.trim();
    if (newName && newName !== ws.name) {
      ws.name = newName;
      await saveWorkspacesData();
      toast(`Workspace renamed to "${newName}".`);
    }
    renderTabs();
  };

  input.addEventListener('blur', finishRename, { once: true });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); input.blur(); }
    if (e.key === 'Escape') { input.value = ws.name; input.blur(); }
  });
}

// ── Quick links rendering ──────────────────────────────────────────────────
function renderQuickLinks() {
  const c = document.getElementById('quickLinks');
  if (customLinks.length === 0) { c.innerHTML = ''; return; }
  const activeUrl = getActiveUrl();
  c.innerHTML = `<div class="ql-label">Quick Links</div>` + customLinks.map((lk, i) =>
    `<div class="ql-chip ${activeUrl === lk.url ? 'active' : ''}" onclick="pickQuickLink(${i})">${escapeHtml(lk.name)}<span class="ql-chip-del" onclick="event.stopPropagation(); removeLink(${i})">&times;</span></div>`
  ).join('');
}

// ── Toolbar rendering ──────────────────────────────────────────────────────
function renderToolbar() {
  const runningCount = Array.from(runningByDir.values()).filter(s => s.running).length;
  const ws = activeWorkspace >= 0 ? normalizeWorkspace(workspaces[activeWorkspace]) : null;
  const launchCount = activeWorkspace === -1 ? selectedDirs.size : (ws ? ws.profileDirs.length : 0);

  document.getElementById('toolbar').innerHTML = `
      <input class="search-input" type="text" value="${escapeAttr(searchQuery)}" placeholder="Search..." oninput="debouncedSearch(this.value)">
      <button class="btn btn-toggle-email" onclick="toggleEmails()" title="${emailsHidden ? 'Show emails' : 'Hide emails'}"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${emailsHidden ? '<path d="M17.94 17.94A10.07 10.07 0 0112 20c-7 0-11-8-11-8a18.45 18.45 0 015.06-5.94M9.9 4.24A9.12 9.12 0 0112 4c7 0 11 8 11 8a18.5 18.5 0 01-2.16 3.19m-6.72-1.07a3 3 0 11-4.24-4.24"/><line x1="1" y1="1" x2="23" y2="23"/>' : '<path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/>'}</svg>${emailsHidden ? 'Show' : 'Hide'}</button>
      <button class="btn" onclick="selectVisible()">All</button>
      <button class="btn" onclick="clearSelection()">Clear</button>
      ${ws ? `<button class="btn" onclick="setGrid(${Math.max(1, ws.gridCols - 1)})">-</button><button class="btn" onclick="setGrid(${Math.min(6, ws.gridCols + 1)})">+</button>` : ''}
      <button class="btn" onclick="openSettings()" title="Settings"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 00.33 1.82l.06.06a2 2 0 010 2.83 2 2 0 01-2.83 0l-.06-.06a1.65 1.65 0 00-1.82-.33 1.65 1.65 0 00-1 1.51V21a2 2 0 01-4 0v-.09A1.65 1.65 0 009 19.4a1.65 1.65 0 00-1.82.33l-.06.06a2 2 0 01-2.83-2.83l.06-.06A1.65 1.65 0 004.68 15a1.65 1.65 0 00-1.51-1H3a2 2 0 010-4h.09A1.65 1.65 0 004.6 9a1.65 1.65 0 00-.33-1.82l-.06-.06a2 2 0 012.83-2.83l.06.06A1.65 1.65 0 009 4.68a1.65 1.65 0 001-1.51V3a2 2 0 014 0v.09a1.65 1.65 0 001 1.51 1.65 1.65 0 001.82-.33l.06-.06a2 2 0 012.83 2.83l-.06.06A1.65 1.65 0 0019.4 9a1.65 1.65 0 001.51 1H21a2 2 0 010 4h-.09a1.65 1.65 0 00-1.51 1z"/></svg></button>
      <button class="btn btn-secondary" onclick="createWorkspace()" ${selectedDirs.size === 0 ? 'disabled' : ''}>Save (${selectedDirs.size})</button>
      <button class="btn btn-primary" onclick="launchActive()" ${launchCount === 0 ? 'disabled' : ''}>Launch ${launchCount}</button>
      <button class="btn" onclick="retileWindows()" ${runningCount === 0 ? 'disabled' : ''}>Tile</button>
      <button class="btn btn-danger" onclick="closeAll()" ${runningCount === 0 ? 'disabled' : ''}>Close ${runningCount}</button>
  `;
}

// ── Main content rendering ─────────────────────────────────────────────────
function renderContent() {
  const vis = getVisibleProfiles();
  const ws = activeWorkspace >= 0 ? normalizeWorkspace(workspaces[activeWorkspace]) : null;
  const runningCount = Array.from(runningByDir.values()).filter(s => s.running).length;
  const url = getActiveUrl();

  const summary = `<div class="summary">
    <div class="stat"><div class="stat-label">Profiles</div><div class="stat-value">${vis.length}</div></div>
    <div class="stat"><div class="stat-label">Selected</div><div class="stat-value">${activeWorkspace === -1 ? selectedDirs.size : (ws ? ws.profileDirs.length : 0)}</div></div>
    <div class="stat"><div class="stat-label">Running</div><div class="stat-value">${runningCount}</div></div>
    <div class="stat"><div class="stat-label">Open URL</div><div class="stat-value url-hint">${url ? escapeHtml(url) : 'New Tab'}</div></div>
  </div>`;

  if (profiles.length === 0) {
    document.getElementById('main').innerHTML = `${summary}<div class="empty-state">No Chrome profiles detected.<br><small>Make sure Google Chrome is installed and has been opened at least once.</small></div>`;
    return;
  }
  if (vis.length === 0) {
    document.getElementById('main').innerHTML = `${summary}<div class="empty-state">${ws ? 'No profiles match in this workspace.' : 'No profiles match your search.'}</div>`;
    return;
  }

  const cards = vis.map((p, idx) => {
    const running = runningByDir.get(p.directory)?.running;
    const selected = selectedDirs.has(p.directory) || (ws && ws.profileDirs.includes(p.directory));
    const wsNames = workspaces.filter(w => w.profileDirs.includes(p.directory)).map(w => w.name);
    const avIdx = profiles.indexOf(p) % 8;
    const meta = wsNames.length ? `In ${wsNames.join(', ')}` : p.directory;
    const avatarContent = p.hasPhoto
      ? `<img src="chrome-profile://${encodeURIComponent(p.directory)}/photo" onerror="this.parentElement.innerHTML='${escapeHtml((p.name || '?').charAt(0).toUpperCase())}';">`
      : escapeHtml((p.name || '?').charAt(0).toUpperCase());

    // Tags for this profile
    const tags = profileTags[p.directory] || [];
    const tagsHtml = `<div class="tag-bar">${tags.map(t => {
      const c = getTagColor(t);
      return `<span class="tag" style="background:${c.bg};border:1px solid ${c.border};color:${c.color}">${escapeHtml(t)}<span class="tag-del" onclick="event.stopPropagation(); removeTag('${escapeJs(p.directory)}','${escapeJs(t)}')">&times;</span></span>`;
    }).join('')}<button class="tag-add-btn" onclick="event.stopPropagation(); promptAddTag('${escapeJs(p.directory)}')" title="Add tag">+ tag</button></div>`;

    return `
      <div class="profile-card ${selected ? 'selected' : ''} ${running ? 'running' : ''}" onclick="toggleProfile('${escapeJs(p.directory)}', ${idx}, event)">
        <div class="card-top">
          <div class="avatar av-${avIdx}">${avatarContent}</div>
          <div class="profile-main">
            <div class="profile-name">${escapeHtml(p.name || p.directory)}</div>
            <div class="profile-email">${escapeHtml(p.email || p.gaiaName || 'No email')}</div>
            <div class="profile-meta">${escapeHtml(meta)}</div>
            ${tagsHtml}
          </div>
          <div class="check"></div>
        </div>
        <div class="card-footer">
          <span class="badge ${running ? 'running' : 'stopped'}">${running ? 'Running' : 'Stopped'}</span>
          <button class="small-link" onclick="event.stopPropagation(); closeProfile('${escapeJs(p.directory)}')" ${running ? '' : 'disabled'}>Close</button>
        </div>
      </div>`;
  }).join('');

  document.getElementById('main').innerHTML = `${summary}<div class="profile-grid${emailsHidden ? ' emails-hidden' : ''}">${cards}</div>`;
}

// ── Tag prompt ─────────────────────────────────────────────────────────────
function promptAddTag(profileDir) {
  openModal('Add Tag', 'Enter a tag name (e.g. Work, Personal, Testing).', (val) => {
    addTag(profileDir, val);
    toast(`Tag "${val}" added.`);
  }, 'Tag name');
}

// ── Actions ────────────────────────────────────────────────────────────────
function switchWorkspace(i) {
  activeWorkspace = i;
  selectedDirs.clear();
  shiftAnchor = null;
  renderAll();
}

function debouncedSearch(v) {
  clearTimeout(searchDebounceTimer);
  searchDebounceTimer = setTimeout(() => {
    searchQuery = v;
    renderContent();
  }, 150);
}

function toggleEmails() {
  emailsHidden = !emailsHidden;
  localStorage.setItem('hideEmails', emailsHidden ? '1' : '0');
  renderToolbar();
  renderContent();
}

function clearSelection() {
  if (activeWorkspace !== -1) activeWorkspace = -1;
  selectedDirs.clear();
  shiftAnchor = null;
  renderAll();
}

function selectVisible() {
  if (activeWorkspace !== -1) activeWorkspace = -1;
  getVisibleProfiles().forEach(p => selectedDirs.add(p.directory));
  renderAll();
}

function toggleProfile(dir, visIdx, event) {
  if (activeWorkspace !== -1) return;
  const vis = getVisibleProfiles();
  if (event.shiftKey && shiftAnchor !== null) {
    const s = Math.min(shiftAnchor, visIdx);
    const e = Math.max(shiftAnchor, visIdx);
    for (let i = s; i <= e; i++) selectedDirs.add(vis[i].directory);
  } else if (selectedDirs.has(dir)) {
    selectedDirs.delete(dir);
    shiftAnchor = visIdx;
  } else {
    selectedDirs.add(dir);
    shiftAnchor = visIdx;
  }
  renderAll();
}

// ── Workspace CRUD ─────────────────────────────────────────────────────────
async function createWorkspace() {
  if (selectedDirs.size === 0) { toast('Select profiles first.', 'warn'); return; }
  openModal('Create Workspace', 'Save the selected profiles as a named workspace.', async (name) => {
    workspaces.push({ name, profileDirs: Array.from(selectedDirs), gridCols: getRecommendedCols(selectedDirs.size) });
    selectedDirs.clear();
    activeWorkspace = workspaces.length - 1;
    await saveWorkspacesData();
    renderAll();
    toast(`Workspace "${name}" created.`);
  }, 'Workspace name');
}

function confirmRemoveWorkspace(i) {
  const ws = workspaces[i];
  if (!ws) return;
  openConfirmModal(
    'Delete Workspace',
    `Are you sure you want to delete "${ws.name}"? This cannot be undone.`,
    async () => {
      workspaces.splice(i, 1);
      if (activeWorkspace >= workspaces.length) activeWorkspace = workspaces.length - 1;
      await saveWorkspacesData();
      renderAll();
      toast(`Workspace "${ws.name}" deleted.`);
    }
  );
}

async function setGrid(n) {
  if (activeWorkspace < 0 || !workspaces[activeWorkspace]) return;
  workspaces[activeWorkspace].gridCols = Math.max(1, Math.min(6, n));
  await saveWorkspacesData();
  renderAll();
}

// ── Launch / Close ─────────────────────────────────────────────────────────
async function launchActive() {
  const ws = activeWorkspace >= 0 ? normalizeWorkspace(workspaces[activeWorkspace]) : null;
  const dirs = ws ? ws.profileDirs : Array.from(selectedDirs);
  const cols = ws ? ws.gridCols : getRecommendedCols(dirs.length);
  if (dirs.length === 0) { toast('No profiles selected.', 'warn'); return; }

  const url = getActiveUrl();
  showSpinner(`Launching ${dirs.length} profile${dirs.length === 1 ? '' : 's'}...`);

  try {
    const result = await window.api.launchWorkspace(dirs, cols, url || undefined);
    hideSpinner();

    if (!result?.ok) {
      const errorMsg = result?.error || 'Failed to launch.';
      if (errorMsg.includes('Chrome was not found')) {
        toast('Chrome not found. Go to Settings to set the path manually.', 'err');
      } else {
        toast(errorMsg, 'err');
      }
      return;
    }
    setRunningStatuses(result.statuses);

    // Save last launched workspace info
    localStorage.setItem('lastLaunch', JSON.stringify({ dirs, cols, url, timestamp: Date.now() }));

    const msg = url
      ? `Launched ${result.launched.length} profile${result.launched.length === 1 ? '' : 's'} with ${url}`
      : `Launched ${result.launched.length} profile${result.launched.length === 1 ? '' : 's'}.`;
    toast(msg);
  } catch (err) {
    hideSpinner();
    toast('Launch failed: ' + (err.message || err), 'err');
  }
}

async function retileWindows() {
  const ws = activeWorkspace >= 0 ? normalizeWorkspace(workspaces[activeWorkspace]) : null;
  const result = await window.api.retileWindows(ws ? ws.gridCols : undefined);
  if (!result?.ok) { toast(result?.error || 'No running windows.', 'warn'); return; }
  toast(`Re-tiled ${result.count} window${result.count === 1 ? '' : 's'}.`);
}

async function closeAll() {
  const result = await window.api.closeWorkspace();
  setRunningStatuses(result?.statuses || []);
  toast(result?.ok ? 'Closed all Chrome windows.' : 'Nothing to close.', result?.ok ? '' : 'warn');
}

async function closeProfile(dir) {
  const result = await window.api.closeProfile(dir);
  setRunningStatuses(result?.statuses || []);
  if (!result?.ok) toast('Profile not managed or already closed.', 'warn');
}

// ── Quick Links ────────────────────────────────────────────────────────────
function pickQuickLink(i) {
  const lk = customLinks[i];
  if (!lk) return;
  document.getElementById('urlInput').value = lk.url;
  renderQuickLinks();
  renderContent();
}

async function saveCurrentLink() {
  const url = getActiveUrl();
  if (!url) { toast('Enter a URL first.', 'warn'); return; }
  if (customLinks.some(lk => lk.url === url)) { toast('Already saved.', 'warn'); return; }
  let name;
  try { name = new URL(url).hostname.replace(/^www\./, ''); } catch { name = url; }
  customLinks.push({ name, url });
  await window.api.saveLinks(customLinks);
  renderQuickLinks();
  toast(`Saved "${name}" to quick links.`);
}

async function removeLink(i) {
  customLinks.splice(i, 1);
  await window.api.saveLinks(customLinks);
  renderQuickLinks();
}

// ── Import / Export Workspaces ─────────────────────────────────────────────
async function exportWorkspaces() {
  const data = {
    version: 1,
    exportedAt: new Date().toISOString(),
    workspaces: workspaces,
    customLinks: customLinks,
    profileTags: profileTags,
  };
  const json = JSON.stringify(data, null, 2);

  try {
    const result = await window.api.exportWorkspaces(json);
    if (result?.ok) {
      toast(`Exported to ${result.path}`);
    } else if (result?.cancelled) {
      // User cancelled — do nothing
    } else {
      toast('Export failed.', 'err');
    }
  } catch (err) {
    toast('Export failed: ' + err.message, 'err');
  }
}

async function importWorkspaces() {
  try {
    const result = await window.api.importWorkspaces();
    if (!result) return; // cancelled
    if (result.error) { toast(result.error, 'err'); return; }

    const data = result.data;
    if (!data || !Array.isArray(data.workspaces)) {
      toast('Invalid import file format.', 'err');
      return;
    }

    // Merge workspaces
    const existingNames = new Set(workspaces.map(w => w.name));
    let importedCount = 0;
    for (const ws of data.workspaces) {
      const normalized = normalizeWorkspace(ws);
      if (!existingNames.has(normalized.name)) {
        workspaces.push(normalized);
        existingNames.add(normalized.name);
        importedCount++;
      }
    }

    // Merge links
    if (Array.isArray(data.customLinks)) {
      const existingUrls = new Set(customLinks.map(l => l.url));
      for (const lk of data.customLinks) {
        if (lk.url && !existingUrls.has(lk.url)) {
          customLinks.push(lk);
          existingUrls.add(lk.url);
        }
      }
    }

    // Merge tags
    if (data.profileTags && typeof data.profileTags === 'object') {
      for (const [dir, tags] of Object.entries(data.profileTags)) {
        if (!profileTags[dir]) profileTags[dir] = [];
        for (const t of safeArray(tags)) {
          if (!profileTags[dir].includes(t)) profileTags[dir].push(t);
        }
      }
      saveTags();
    }

    await saveWorkspacesData();
    await window.api.saveLinks(customLinks);
    renderAll();
    toast(`Imported ${importedCount} workspace${importedCount === 1 ? '' : 's'}.`);
  } catch (err) {
    toast('Import failed: ' + err.message, 'err');
  }
}

// ── URL bar events ─────────────────────────────────────────────────────────
document.getElementById('urlSaveBtn').addEventListener('click', saveCurrentLink);
document.getElementById('urlClear').addEventListener('click', () => {
  document.getElementById('urlInput').value = '';
  renderQuickLinks();
  renderContent();
});
document.getElementById('urlInput').addEventListener('input', () => {
  renderQuickLinks();
  renderContent();
});
document.getElementById('urlInput').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') { e.preventDefault(); launchActive(); }
});

// ── Modal (generic) ────────────────────────────────────────────────────────
function openModal(title, copy, handler, placeholder) {
  document.getElementById('modalTitle').textContent = title;
  document.getElementById('modalCopy').textContent = copy;
  const input = document.getElementById('modalInput');
  input.value = '';
  input.placeholder = placeholder || '';
  input.style.display = '';
  modalHandler = handler;
  document.getElementById('modalOk').textContent = 'Save';
  document.getElementById('modal').classList.add('open');
  setTimeout(() => input.focus(), 20);
}

function openConfirmModal(title, message, onConfirm) {
  document.getElementById('modalTitle').textContent = title;
  document.getElementById('modalCopy').textContent = message;
  document.getElementById('modalInput').style.display = 'none';
  document.getElementById('modalOk').textContent = 'Delete';
  modalHandler = async () => { await onConfirm(); };
  document.getElementById('modal').classList.add('open');
}

function closeModal() {
  modalHandler = null;
  document.getElementById('modal').classList.remove('open');
}

document.getElementById('wsAdd').addEventListener('click', createWorkspace);
document.getElementById('modalCancel').addEventListener('click', closeModal);
document.getElementById('modalOk').addEventListener('click', async () => {
  const input = document.getElementById('modalInput');
  const inputVisible = input.style.display !== 'none';
  if (inputVisible) {
    const v = input.value.trim();
    if (!v || !modalHandler) return;
    const h = modalHandler;
    closeModal();
    await h(v);
  } else {
    // Confirm-style modal (no input)
    if (!modalHandler) return;
    const h = modalHandler;
    closeModal();
    await h();
  }
});
document.getElementById('modalInput').addEventListener('keydown', (e) => {
  if (e.key === 'Escape') closeModal();
  if (e.key === 'Enter') document.getElementById('modalOk').click();
});

// ── Keyboard shortcuts ─────────────────────────────────────────────────────
document.addEventListener('keydown', (e) => {
  // Don't trigger shortcuts when typing in inputs
  const tag = document.activeElement?.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

  if (e.ctrlKey && e.key === 'l') {
    e.preventDefault();
    launchActive();
  } else if (e.ctrlKey && e.key === 'a') {
    e.preventDefault();
    selectVisible();
  } else if (e.ctrlKey && e.key === 'w') {
    e.preventDefault();
    closeAll();
  } else if (e.key === 'Escape') {
    // Close any open modal first, then clear selection
    if (document.getElementById('modal').classList.contains('open')) {
      closeModal();
    } else if (document.getElementById('settingsOverlay')?.classList.contains('open')) {
      closeSettings();
    } else {
      clearSelection();
    }
  } else if (e.ctrlKey && e.key === ',') {
    e.preventDefault();
    openSettings();
  } else if (e.key === '/') {
    e.preventDefault();
    document.querySelector('.search-input')?.focus();
  }
});

// ── Onboarding ─────────────────────────────────────────────────────────────
function showOnboarding() {
  const overlay = document.getElementById('onboardingOverlay');
  if (!overlay) return;

  // Check Chrome detection
  const chromeDetected = profiles.length > 0 || true; // We'll update after init

  overlay.innerHTML = `
    <div class="onboarding-box">
      <svg class="ob-logo" width="48" height="48" viewBox="0 0 48 48"><path d="m8.24 0.56h31.52c4.57 0 7.74 3.93 7.74 8.07v31.33c0 4.22-3.46 7.48-7.57 7.48h-31.82c-4.15 0-7.49-3.51-7.49-7.53v-31.39c0-4.35 3.4-7.96 7.62-7.96z" fill="currentColor" opacity="0.15"/><path d="m8.21 9.28v14.33h14.53v-14.33h-14.53zm12.63 12.49h-10.73v-10.59h10.73v10.59z" fill="currentColor"/><path d="m8.21 25.53v14.21h14.53v-14.21h-14.53zm12.63 12.42h-10.73v-10.64h10.73v10.64z" fill="currentColor"/><path d="m24.42 25.53v14.23h14.64v-14.23h-14.64zm12.66 12.36h-10.72v-10.58h10.72v10.58z" fill="currentColor"/><path d="m27.39 6.8-3.23 14.24 14.41 3.12 3.34-14.24-14.52-3.12zm9.75 15.15-10.64-2.38 2.26-10.53 10.9 2.44-2.52 10.47z" fill="currentColor"/></svg>
      <h2>Chrome Profile Manager</h2>
      <p class="ob-subtitle">Manage and launch multiple Chrome profiles with one click.</p>
      <div class="ob-features">
        <div class="ob-feature">
          <div class="ob-icon"><svg viewBox="0 0 24 24"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/></svg></div>
          <div class="ob-feature-text">
            <strong>Multi-Profile Launch</strong>
            <span>Select profiles and launch them all tiled side-by-side</span>
          </div>
        </div>
        <div class="ob-feature">
          <div class="ob-icon"><svg viewBox="0 0 24 24"><path d="M22 19a2 2 0 01-2 2H4a2 2 0 01-2-2V5a2 2 0 012-2h5l2 3h9a2 2 0 012 2z"/></svg></div>
          <div class="ob-feature-text">
            <strong>Workspaces</strong>
            <span>Save profile combinations for quick re-use</span>
          </div>
        </div>
        <div class="ob-feature">
          <div class="ob-icon"><svg viewBox="0 0 24 24"><path d="M10 13a5 5 0 007.54.54l3-3a5 5 0 00-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 00-7.54-.54l-3 3a5 5 0 007.07 7.07l1.71-1.71"/></svg></div>
          <div class="ob-feature-text">
            <strong>URL Broadcast</strong>
            <span>Open the same URL across all profiles at once</span>
          </div>
        </div>
        <div class="ob-feature">
          <div class="ob-icon"><svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg></div>
          <div class="ob-feature-text">
            <strong>Auto-Detection</strong>
            <span>Chrome profiles and installation are found automatically</span>
          </div>
        </div>
      </div>
      <div class="ob-status">
        <div class="ob-status-row">
          <div class="ob-status-dot" id="obChromeDot"></div>
          <span id="obChromeStatus">Checking Chrome...</span>
        </div>
      </div>
      <div class="ob-actions">
        <button class="btn btn-primary" onclick="dismissOnboarding()">Get Started</button>
      </div>
    </div>
  `;

  overlay.style.display = 'flex';

  // Update Chrome detection status after a short delay to let init finish
  setTimeout(async () => {
    const dot = document.getElementById('obChromeDot');
    const status = document.getElementById('obChromeStatus');
    if (!dot || !status) return;

    try {
      const chromePath = await window.api.getChromePath();
      if (chromePath) {
        dot.classList.add('ok');
        status.textContent = `Chrome detected: ${chromePath}`;
      } else {
        dot.classList.add('fail');
        status.textContent = 'Chrome not found. You can set the path in Settings.';
      }
    } catch {
      dot.classList.add('ok');
      status.textContent = `${profiles.length} profile${profiles.length === 1 ? '' : 's'} detected.`;
    }
  }, 500);
}

function dismissOnboarding() {
  onboardingDismissed = true;
  localStorage.setItem('onboardingDone', '1');
  const overlay = document.getElementById('onboardingOverlay');
  if (overlay) overlay.style.display = 'none';
}

// ── Settings panel ─────────────────────────────────────────────────────────
// ── Custom dropdown state ──────────────────────────────────────────────────
let settingsMonitorValue = 'primary';
let settingsMonitorOptions = [
  { value: 'primary', label: 'Primary Display' },
  { value: 'all', label: 'All Displays' },
];
let customDropdownOpen = false;

function renderCustomDropdown() {
  const current = settingsMonitorOptions.find(o => o.value === settingsMonitorValue) || settingsMonitorOptions[0];
  return `
    <div class="custom-select" id="customSelect">
      <div class="custom-select-trigger" onclick="toggleCustomDropdown()">
        <span>${escapeHtml(current.label)}</span>
        <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg>
      </div>
      <div class="custom-select-options ${customDropdownOpen ? 'open' : ''}" id="customSelectOptions">
        ${settingsMonitorOptions.map(o => `
          <div class="custom-select-option ${o.value === settingsMonitorValue ? 'selected' : ''}" onclick="selectMonitorOption('${escapeJs(o.value)}')">
            ${o.value === settingsMonitorValue ? '<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>' : '<span style="width:10px;display:inline-block"></span>'}
            <span>${escapeHtml(o.label)}</span>
          </div>
        `).join('')}
      </div>
    </div>
  `;
}

function toggleCustomDropdown() {
  customDropdownOpen = !customDropdownOpen;
  const opts = document.getElementById('customSelectOptions');
  if (opts) opts.classList.toggle('open', customDropdownOpen);
}

function selectMonitorOption(val) {
  settingsMonitorValue = val;
  customDropdownOpen = false;
  // Re-render just the dropdown
  const container = document.getElementById('customSelect');
  if (container) {
    const current = settingsMonitorOptions.find(o => o.value === settingsMonitorValue) || settingsMonitorOptions[0];
    container.querySelector('.custom-select-trigger span').textContent = current.label;
    container.querySelector('.custom-select-options').classList.remove('open');
    // Update selected state
    container.querySelectorAll('.custom-select-option').forEach(el => {
      const isSelected = el.textContent.trim() === current.label.trim();
      el.classList.toggle('selected', isSelected);
    });
  }
}

function openSettings() {
  const overlay = document.getElementById('settingsOverlay');
  if (!overlay) return;

  const autoStart = localStorage.getItem('autoStart') === '1';
  const customChromePath = localStorage.getItem('customChromePath') || '';
  const minimizeToTray = localStorage.getItem('minimizeToTray') === '1';
  settingsMonitorValue = localStorage.getItem('selectedMonitor') || 'primary';
  customDropdownOpen = false;

  const chevronSvg = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">';

  overlay.innerHTML = `
    <div class="settings-box">
      <div class="settings-header">
        <h3>Settings</h3>
        <button class="settings-close-btn" onclick="closeSettings()">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
        </button>
      </div>

      <div class="settings-body">
        <div class="settings-section">
          <h4>Browser</h4>
          <div class="settings-card">
            <div class="settings-card-row">
              <div class="settings-card-info">
                <div class="settings-card-title">Chrome Path</div>
                <div class="settings-card-desc">Leave empty for auto-detection</div>
              </div>
              <input class="settings-input" id="settingsChromePath" type="text" placeholder="Auto-detect" value="${escapeAttr(customChromePath)}">
            </div>
          </div>
        </div>

        <div class="settings-section">
          <h4>General</h4>
          <div class="settings-card">
            <div class="settings-card-row">
              <div class="settings-card-info">
                <div class="settings-card-title">Launch on Windows startup</div>
                <div class="settings-card-desc">Start the app when you log in</div>
              </div>
              <label class="toggle">
                <input type="checkbox" id="settingsAutoStart" ${autoStart ? 'checked' : ''}>
                <span class="toggle-slider"></span>
              </label>
            </div>
            <div class="settings-card-divider"></div>
            <div class="settings-card-row">
              <div class="settings-card-info">
                <div class="settings-card-title">Minimize to system tray</div>
                <div class="settings-card-desc">Keep running in the background when closed</div>
              </div>
              <label class="toggle">
                <input type="checkbox" id="settingsMinimizeToTray" ${minimizeToTray ? 'checked' : ''}>
                <span class="toggle-slider"></span>
              </label>
            </div>
          </div>
        </div>

        <div class="settings-section">
          <h4>Display</h4>
          <div class="settings-card">
            <div class="settings-card-row">
              <div class="settings-card-info">
                <div class="settings-card-title">Tile on monitor</div>
                <div class="settings-card-desc">Which screen to tile Chrome windows on</div>
              </div>
              ${renderCustomDropdown()}
            </div>
          </div>
        </div>

        <div class="settings-section">
          <h4>Data</h4>
          <div class="settings-card">
            <div class="settings-card-row">
              <div class="settings-card-info">
                <div class="settings-card-title">Export configuration</div>
                <div class="settings-card-desc">Save workspaces, links, and tags to a file</div>
              </div>
              <button class="btn btn-secondary" onclick="exportWorkspaces()">Export</button>
            </div>
            <div class="settings-card-divider"></div>
            <div class="settings-card-row">
              <div class="settings-card-info">
                <div class="settings-card-title">Import configuration</div>
                <div class="settings-card-desc">Load workspaces, links, and tags from a file</div>
              </div>
              <button class="btn btn-secondary" onclick="importWorkspaces()">Import</button>
            </div>
          </div>
        </div>
      </div>

      <div class="settings-footer">
        <button class="btn" onclick="closeSettings()">Cancel</button>
        <button class="btn btn-primary" onclick="saveSettings()">Save Settings</button>
      </div>
    </div>
  `;

  // Close custom dropdown when clicking outside
  overlay.addEventListener('click', (e) => {
    if (!e.target.closest('.custom-select') && customDropdownOpen) {
      customDropdownOpen = false;
      const opts = document.getElementById('customSelectOptions');
      if (opts) opts.classList.remove('open');
    }
  });

  loadDisplayOptions();
  overlay.classList.add('open');
}

async function loadDisplayOptions() {
  try {
    const displays = await window.api.getDisplays();
    if (!displays || displays.length <= 1) return;

    const selectedMonitor = localStorage.getItem('selectedMonitor') || 'primary';
    settingsMonitorOptions = [
      { value: 'primary', label: 'Primary Display' },
      { value: 'all', label: 'All Displays' },
    ];

    displays.forEach((d, i) => {
      settingsMonitorOptions.push({
        value: String(d.id),
        label: `Display ${i + 1}: ${d.size.width}x${d.size.height}${d.isPrimary ? ' (Primary)' : ''}`,
      });
    });

    settingsMonitorValue = selectedMonitor;

    // Re-render the custom dropdown with new options
    const container = document.getElementById('customSelect');
    if (container) {
      container.outerHTML = renderCustomDropdown();
    }
  } catch { /* displays API not available */ }
}

async function saveSettings() {
  const chromePath = document.getElementById('settingsChromePath')?.value.trim() || '';
  const autoStart = document.getElementById('settingsAutoStart')?.checked || false;
  const minimizeToTray = document.getElementById('settingsMinimizeToTray')?.checked || false;
  const selectedMonitor = settingsMonitorValue;

  localStorage.setItem('customChromePath', chromePath);
  localStorage.setItem('autoStart', autoStart ? '1' : '0');
  localStorage.setItem('minimizeToTray', minimizeToTray ? '1' : '0');
  localStorage.setItem('selectedMonitor', selectedMonitor);

  try {
    await window.api.updateSettings({
      chromePath,
      autoStart,
      minimizeToTray,
      selectedMonitor,
    });
    toast('Settings saved.');
  } catch (err) {
    toast('Failed to save some settings: ' + err.message, 'warn');
  }

  closeSettings();
}

function closeSettings() {
  customDropdownOpen = false;
  const overlay = document.getElementById('settingsOverlay');
  if (overlay) overlay.classList.remove('open');
}

// ── Window controls (frameless) ─────────────────────────────────────────────
document.getElementById('btnMinimize')?.addEventListener('click', () => window.api?.windowMinimize());
document.getElementById('btnMaximize')?.addEventListener('click', () => window.api?.windowMaximize());
document.getElementById('btnClose')?.addEventListener('click', () => window.api?.windowClose());

// ── Theme toggle (light/dark) ──────────────────────────────────────────────
function applyTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme);
  localStorage.setItem('theme', theme);
  const sunIcon = document.getElementById('themeIconSun');
  const moonIcon = document.getElementById('themeIconMoon');
  if (sunIcon && moonIcon) {
    if (theme === 'light') {
      sunIcon.style.display = 'none';
      moonIcon.style.display = 'block';
    } else {
      sunIcon.style.display = 'block';
      moonIcon.style.display = 'none';
    }
  }
}

// Load saved theme
const savedTheme = localStorage.getItem('theme') || 'dark';
applyTheme(savedTheme);

document.getElementById('btnTheme')?.addEventListener('click', () => {
  const current = document.documentElement.getAttribute('data-theme') || 'dark';
  applyTheme(current === 'dark' ? 'light' : 'dark');
});

// ── Init ───────────────────────────────────────────────────────────────────
init().catch((err) => {
  console.error('Init failed:', err);
  document.getElementById('main').innerHTML = '<div class="empty-state">Failed to load. Please restart the application.<br><small>' + escapeHtml(String(err)) + '</small></div>';
});
