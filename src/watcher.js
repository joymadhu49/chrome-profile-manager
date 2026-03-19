// src/watcher.js — Profile file watcher + process status polling
'use strict';

const path = require('path');
const fs = require('fs');
const { execFileSync } = require('child_process');
const { USER_DATA_DIR } = require('./paths');
const { getChromeProfiles } = require('./chrome');

let profileWatcher = null;
let profileWatcherDebounce = null;
let lastProfileJson = '';
let statusTimer = null;
let onProfilesChangedCallback = null;
let onRunningStatusChangedCallback = null;

// Reference to managedProfiles Map (injected from outside)
let managedProfilesRef = null;

function setManagedProfilesRef(ref) {
  managedProfilesRef = ref;
}

function setOnProfilesChanged(cb) {
  onProfilesChangedCallback = cb;
}

function setOnRunningStatusChanged(cb) {
  onRunningStatusChangedCallback = cb;
}

// ── Profile watcher ────────────────────────────────────────────────────────
function checkProfileChanges() {
  const newProfiles = getChromeProfiles();
  const newJson = JSON.stringify(newProfiles);
  if (newJson !== lastProfileJson) {
    lastProfileJson = newJson;
    if (onProfilesChangedCallback) onProfilesChangedCallback(newProfiles);
  }
}

function startProfileWatcher() {
  const localStatePath = path.join(USER_DATA_DIR, 'Local State');
  lastProfileJson = JSON.stringify(getChromeProfiles());

  try {
    profileWatcher = fs.watch(localStatePath, { persistent: false }, () => {
      clearTimeout(profileWatcherDebounce);
      profileWatcherDebounce = setTimeout(checkProfileChanges, 1500);
    });
  } catch (error) {
    console.error('Failed to watch Local State:', error.message);
  }

  // Fallback polling every 10 seconds
  setInterval(checkProfileChanges, 10000);
}

function stopProfileWatcher() {
  if (profileWatcher) {
    profileWatcher.close();
    profileWatcher = null;
  }
}

// ── Process status polling ─────────────────────────────────────────────────
function isPidRunning(pid) {
  if (!pid) return false;
  try {
    if (process.platform === 'win32') {
      const output = execFileSync('tasklist', ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH'], { encoding: 'utf8' });
      return output.toLowerCase().includes(`${pid}`) && !output.includes('No tasks are running');
    }
    process.kill(pid, 0);
    return true;
  } catch { return false; }
}

function listManagedStatuses() {
  if (!managedProfilesRef) return [];
  return Array.from(managedProfilesRef.entries()).map(([profileDir, entry]) => ({
    profileDir,
    pid: entry.pid,
    running: entry.running,
    launchedAt: entry.launchedAt,
    chromePath: entry.chromePath,
  }));
}

function refreshRunningStatuses() {
  if (!managedProfilesRef) return;
  let changed = false;
  for (const [, entry] of managedProfilesRef) {
    const running = isPidRunning(entry.pid);
    if (entry.running !== running) {
      entry.running = running;
      changed = true;
    }
    if (!running && entry.child && !entry.child.killed) {
      entry.child.removeAllListeners();
    }
  }
  if (changed && onRunningStatusChangedCallback) {
    onRunningStatusChangedCallback(listManagedStatuses());
  }
}

function ensureStatusPolling() {
  if (statusTimer) return;
  statusTimer = setInterval(refreshRunningStatuses, 3000);
}

function stopStatusPolling() {
  if (statusTimer) {
    clearInterval(statusTimer);
    statusTimer = null;
  }
}

module.exports = {
  setManagedProfilesRef,
  setOnProfilesChanged,
  setOnRunningStatusChanged,
  startProfileWatcher,
  stopProfileWatcher,
  isPidRunning,
  listManagedStatuses,
  refreshRunningStatuses,
  ensureStatusPolling,
  stopStatusPolling,
};
