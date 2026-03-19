// main.js — Electron main process (app lifecycle)
'use strict';

const { app, BrowserWindow, protocol, net, screen } = require('electron');
const path = require('path');
const fs = require('fs');

// Must run BEFORE app.getPath() calls
const APP_DATA_ROOT = path.join(
  process.env.APPDATA || path.join(require('os').homedir(), 'AppData', 'Roaming'),
  'chrome-profile-manager'
);
const APP_RUNTIME_ROOT = path.join(APP_DATA_ROOT, 'runtime-data');
const APP_SESSION_ROOT = path.join(APP_DATA_ROOT, 'session-data');

fs.mkdirSync(APP_DATA_ROOT, { recursive: true });
fs.mkdirSync(APP_RUNTIME_ROOT, { recursive: true });
fs.mkdirSync(APP_SESSION_ROOT, { recursive: true });

app.disableHardwareAcceleration();
app.setPath('userData', APP_RUNTIME_ROOT);
app.setPath('sessionData', APP_SESSION_ROOT);

// Now safe to load modules that use app.getPath()
const { USER_DATA_DIR, LEGACY_ELECTRON_DATA_DIR } = require('./src/paths');
const { setCustomChromePath, findChromePath } = require('./src/chrome');
const { migrateLegacyWorkspaceFile, loadWorkspaces, loadSettings, saveSettings } = require('./src/workspaces');
const { ensureStatusPolling, stopStatusPolling, startProfileWatcher, stopProfileWatcher, setManagedProfilesRef, setOnProfilesChanged, setOnRunningStatusChanged } = require('./src/watcher');
const { managedProfiles, setSendToUI, closeAllManagedProfiles, spawnChromeForProfiles } = require('./src/launcher');
const { registerIpcHandlers } = require('./src/ipc');
const { createTray, setMainWindow: setTrayMainWindow, setCallbacks: setTrayCallbacks, updateTrayMenu, destroyTray } = require('./src/tray');

protocol.registerSchemesAsPrivileged([
  { scheme: 'chrome-profile', privileges: { bypassCSP: true, supportFetchAPI: true } },
]);

let mainWindow = null;
let isQuitting = false;
let minimizeToTray = false;

// ── Send to UI helper ──────────────────────────────────────────────────────
function sendToUI(channel, payload) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.webContents.send(channel, payload);
}

// Wire up modules
setSendToUI(sendToUI);
setManagedProfilesRef(managedProfiles);
setOnProfilesChanged((profiles) => sendToUI('profiles-changed', profiles));
setOnRunningStatusChanged((statuses) => sendToUI('running-status-changed', statuses));

// ── Apply settings ─────────────────────────────────────────────────────────
function applySettings(settings) {
  // Chrome path
  if (settings.chromePath) {
    setCustomChromePath(settings.chromePath);
  } else {
    setCustomChromePath(null);
  }

  // Auto-start
  if (app.isPackaged || true) {
    try {
      const loginItems = app.getLoginItemSettings();
      if (settings.autoStart && !loginItems.openAtLogin) {
        app.setLoginItemSettings({ openAtLogin: true });
      } else if (!settings.autoStart && loginItems.openAtLogin) {
        app.setLoginItemSettings({ openAtLogin: false });
      }
    } catch (err) {
      console.error('Failed to set login item:', err.message);
    }
  }

  // Minimize to tray
  minimizeToTray = !!settings.minimizeToTray;
}

function onSettingsChanged(settings) {
  applySettings(settings);
}

// ── Window creation ────────────────────────────────────────────────────────
function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 860,
    minWidth: 960,
    minHeight: 640,
    title: 'Chrome Profile Manager',
    backgroundColor: '#000000',
    frame: false,
    titleBarStyle: 'hidden',
    titleBarOverlayOptions: process.platform === 'win32' ? undefined : undefined,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  mainWindow.loadFile('index.html');

  // Minimize to tray instead of closing
  mainWindow.on('close', (e) => {
    if (minimizeToTray && !isQuitting) {
      e.preventDefault();
      mainWindow.hide();
      return;
    }
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  // Update tray window reference
  setTrayMainWindow(mainWindow);
}

// ── App ready ──────────────────────────────────────────────────────────────
app.whenReady().then(() => {
  // Migrate legacy data
  migrateLegacyWorkspaceFile(LEGACY_ELECTRON_DATA_DIR);

  // Load and apply settings
  const settings = loadSettings();
  applySettings(settings);

  // Start watchers
  ensureStatusPolling();
  startProfileWatcher();

  // Register chrome-profile:// protocol for profile photos
  protocol.handle('chrome-profile', (request) => {
    const url = new URL(request.url);
    const profileDir = decodeURIComponent(url.hostname);

    if (/[/\\]/.test(profileDir) || profileDir.includes('..')) {
      return new Response('', { status: 400 });
    }
    const picPath = path.join(USER_DATA_DIR, profileDir, 'Google Profile Picture.png');
    const resolved = path.resolve(picPath);
    if (!resolved.startsWith(path.resolve(USER_DATA_DIR) + path.sep)) {
      return new Response('', { status: 403 });
    }

    if (fs.existsSync(picPath)) {
      return net.fetch('file:///' + picPath.replace(/\\/g, '/'));
    }
    return new Response('', { status: 404 });
  });

  // Create window
  createWindow();

  // Register IPC handlers
  registerIpcHandlers(mainWindow, onSettingsChanged);

  // System tray
  setTrayCallbacks({
    onLastLaunch: () => {
      // Launch last workspace from stored data
      try {
        const raw = mainWindow?.webContents ? null : null;
        // The renderer stores lastLaunch in localStorage, but we can also
        // just show the window and let the user launch
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.show();
          mainWindow.focus();
        }
      } catch { /* ignore */ }
    },
    onQuit: () => {
      isQuitting = true;
      app.quit();
    },
  });

  createTray();
  updateTrayMenu(loadWorkspaces());

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('before-quit', () => {
  isQuitting = true;
  closeAllManagedProfiles();
  stopStatusPolling();
  stopProfileWatcher();
  destroyTray();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin' && !minimizeToTray) app.quit();
});
