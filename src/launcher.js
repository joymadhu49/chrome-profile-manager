// src/launcher.js — Chrome process spawning and management
'use strict';

const { spawn, execFileSync } = require('child_process');
const { USER_DATA_DIR } = require('./paths');
const { findChromePath } = require('./chrome');
const { buildTileRects, repositionWindows } = require('./tiling');
const { listManagedStatuses } = require('./watcher');

// Shared state
const managedProfiles = new Map();
let lastTileLayout = null;
let sendToUICallback = null;

function setSendToUI(cb) {
  sendToUICallback = cb;
}

function sendToUI(channel, payload) {
  if (sendToUICallback) sendToUICallback(channel, payload);
}

function getManagedProfiles() {
  return managedProfiles;
}

function markStopped(profileDir) {
  const entry = managedProfiles.get(profileDir);
  if (!entry || !entry.running) return;
  entry.running = false;
  sendToUI('running-status-changed', listManagedStatuses());
}

function closeManagedProfile(profileDir) {
  const entry = managedProfiles.get(profileDir);
  if (!entry || !entry.running) return false;

  try {
    if (process.platform === 'win32') {
      execFileSync('taskkill', ['/PID', String(entry.pid), '/T', '/F'], { stdio: 'ignore' });
    } else {
      process.kill(entry.pid, 'SIGTERM');
    }
  } catch (error) {
    console.error(`Failed to close profile ${profileDir}:`, error.message);
  }

  entry.running = false;
  return true;
}

function closeAllManagedProfiles() {
  let closedAny = false;
  for (const profileDir of managedProfiles.keys()) {
    if (closeManagedProfile(profileDir)) closedAny = true;
  }
  sendToUI('running-status-changed', listManagedStatuses());
  return closedAny;
}

function retileAllManaged(preferredCols, monitorSetting) {
  const running = Array.from(managedProfiles.entries()).filter(([, e]) => e.running);
  if (running.length === 0) return { ok: false, error: 'No managed Chrome windows are running.' };

  const dirs = running.map(([dir]) => dir);
  const cols = preferredCols || lastTileLayout?.preferredCols || Math.ceil(Math.sqrt(dirs.length));
  const rects = buildTileRects(dirs.length, cols, monitorSetting);
  lastTileLayout = { dirs, rects, preferredCols: cols };

  repositionWindows(rects);
  return { ok: true, count: dirs.length };
}

function spawnChromeForProfiles(profileDirs, preferredCols, url, monitorSetting) {
  const chromePath = findChromePath();
  if (!chromePath) {
    return { ok: false, error: 'Google Chrome was not found on this system. Go to Settings to set the browser path manually.' };
  }

  const uniqueProfileDirs = Array.from(new Set(profileDirs)).filter(Boolean);
  if (uniqueProfileDirs.length === 0) {
    return { ok: false, error: 'No profiles were selected.' };
  }

  closeAllManagedProfiles();
  const rects = buildTileRects(uniqueProfileDirs.length, preferredCols, monitorSetting);

  const launched = [];
  uniqueProfileDirs.forEach((profileDir, index) => {
    const rect = rects[index];
    const args = [
      `--user-data-dir=${USER_DATA_DIR}`,
      `--profile-directory=${profileDir}`,
      `--window-position=${rect.x},${rect.y}`,
      `--window-size=${Math.max(rect.width, 320)},${Math.max(rect.height, 240)}`,
      '--new-window',
      '--no-first-run',
      '--no-default-browser-check',
    ];
    if (url) args.push(url);

    try {
      const child = spawn(chromePath, args, {
        detached: process.platform !== 'win32',
        stdio: 'ignore',
      });

      child.unref();
      managedProfiles.set(profileDir, {
        pid: child.pid,
        running: true,
        launchedAt: Date.now(),
        chromePath,
        child,
      });

      child.once('exit', () => {
        markStopped(profileDir);
      });

      launched.push({ profileDir, pid: child.pid, rect });
    } catch (error) {
      console.error(`Failed to launch profile ${profileDir}:`, error);
    }
  });

  sendToUI('running-status-changed', listManagedStatuses());

  if (launched.length) {
    lastTileLayout = { dirs: uniqueProfileDirs, rects, preferredCols };
    setTimeout(() => repositionWindows(rects), 2000);
    setTimeout(() => repositionWindows(rects), 4000);
    setTimeout(() => repositionWindows(rects), 7000);
  }

  return launched.length
    ? { ok: true, launched, statuses: listManagedStatuses() }
    : { ok: false, error: 'Chrome launch failed for all selected profiles.' };
}

module.exports = {
  managedProfiles,
  getManagedProfiles,
  setSendToUI,
  closeManagedProfile,
  closeAllManagedProfiles,
  retileAllManaged,
  spawnChromeForProfiles,
};
