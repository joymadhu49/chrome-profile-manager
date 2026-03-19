// src/ipc.js — IPC handler registration
'use strict';

const { ipcMain, dialog, screen } = require('electron');
const fs = require('fs');
const { getChromeProfiles, findChromePath } = require('./chrome');
const {
  loadWorkspaces, saveWorkspaces, validateWorkspaces,
  loadLinks, saveLinks, validateLinks,
  loadSettings, saveSettings,
} = require('./workspaces');
const { listManagedStatuses } = require('./watcher');
const {
  spawnChromeForProfiles, closeAllManagedProfiles,
  closeManagedProfile, retileAllManaged,
} = require('./launcher');

function registerIpcHandlers(mainWindow, onSettingsChanged) {
  // Window controls for frameless window
  ipcMain.on('window-minimize', () => { if (mainWindow && !mainWindow.isDestroyed()) mainWindow.minimize(); });
  ipcMain.on('window-maximize', () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    if (mainWindow.isMaximized()) mainWindow.unmaximize();
    else mainWindow.maximize();
  });
  ipcMain.on('window-close', () => { if (mainWindow && !mainWindow.isDestroyed()) mainWindow.close(); });
  ipcMain.handle('window-is-maximized', () => mainWindow && !mainWindow.isDestroyed() ? mainWindow.isMaximized() : false);

  ipcMain.handle('get-profiles', () => getChromeProfiles());

  ipcMain.handle('get-chrome-path', () => findChromePath());

  ipcMain.handle('get-workspaces', () => loadWorkspaces());

  ipcMain.handle('save-workspaces', (_event, workspaces) => {
    const validation = validateWorkspaces(workspaces);
    if (!validation.valid) {
      console.error('Workspace validation failed:', validation.error);
      return { ok: false, error: validation.error };
    }
    saveWorkspaces(workspaces);
    return { ok: true };
  });

  ipcMain.handle('launch-workspace', (_event, profileDirs, gridCols, url) => {
    const settings = loadSettings();
    return spawnChromeForProfiles(profileDirs, gridCols, url, settings.selectedMonitor);
  });

  ipcMain.handle('close-workspace', () => ({
    ok: closeAllManagedProfiles(),
    statuses: listManagedStatuses(),
  }));

  ipcMain.handle('get-running-statuses', () => listManagedStatuses());

  ipcMain.handle('close-profile', (_event, profileDir) => ({
    ok: closeManagedProfile(profileDir),
    statuses: listManagedStatuses(),
  }));

  ipcMain.handle('retile-windows', (_event, gridCols) => {
    const settings = loadSettings();
    return retileAllManaged(gridCols, settings.selectedMonitor);
  });

  ipcMain.handle('get-links', () => loadLinks());

  ipcMain.handle('save-links', (_event, links) => {
    const validation = validateLinks(links);
    if (!validation.valid) {
      console.error('Links validation failed:', validation.error);
      return { ok: false, error: validation.error };
    }
    saveLinks(links);
    return { ok: true };
  });

  ipcMain.handle('get-displays', () => {
    const displays = screen.getAllDisplays();
    const primary = screen.getPrimaryDisplay();
    return displays.map(d => ({
      id: d.id,
      size: d.size,
      workArea: d.workArea,
      isPrimary: d.id === primary.id,
    }));
  });

  ipcMain.handle('update-settings', (_event, newSettings) => {
    const current = loadSettings();
    const merged = { ...current, ...newSettings };
    saveSettings(merged);
    if (onSettingsChanged) onSettingsChanged(merged);
    return { ok: true };
  });

  ipcMain.handle('get-settings', () => loadSettings());

  // Export workspaces to file
  ipcMain.handle('export-workspaces', async (_event, jsonData) => {
    const win = mainWindow && !mainWindow.isDestroyed() ? mainWindow : null;
    const result = await dialog.showSaveDialog(win, {
      title: 'Export Workspaces',
      defaultPath: 'chrome-profile-manager-export.json',
      filters: [{ name: 'JSON', extensions: ['json'] }],
    });
    if (result.canceled || !result.filePath) return { cancelled: true };

    try {
      fs.writeFileSync(result.filePath, jsonData, 'utf8');
      return { ok: true, path: result.filePath };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  // Import workspaces from file
  ipcMain.handle('import-workspaces', async () => {
    const win = mainWindow && !mainWindow.isDestroyed() ? mainWindow : null;
    const result = await dialog.showOpenDialog(win, {
      title: 'Import Workspaces',
      filters: [{ name: 'JSON', extensions: ['json'] }],
      properties: ['openFile'],
    });
    if (result.canceled || !result.filePaths.length) return null;

    try {
      const raw = fs.readFileSync(result.filePaths[0], 'utf8');
      const data = JSON.parse(raw);
      return { data };
    } catch (err) {
      return { error: 'Failed to read import file: ' + err.message };
    }
  });
}

module.exports = { registerIpcHandlers };
