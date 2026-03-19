// preload.js — Secure bridge between main and renderer
'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  // Window controls (frameless)
  windowMinimize: () => ipcRenderer.send('window-minimize'),
  windowMaximize: () => ipcRenderer.send('window-maximize'),
  windowClose: () => ipcRenderer.send('window-close'),
  windowIsMaximized: () => ipcRenderer.invoke('window-is-maximized'),

  // Profiles
  getProfiles: () => ipcRenderer.invoke('get-profiles'),
  getChromePath: () => ipcRenderer.invoke('get-chrome-path'),

  // Workspaces
  getWorkspaces: () => ipcRenderer.invoke('get-workspaces'),
  saveWorkspaces: (workspaces) => ipcRenderer.invoke('save-workspaces', workspaces),

  // Launch / Close
  launchWorkspace: (profileDirs, gridCols, url) => ipcRenderer.invoke('launch-workspace', profileDirs, gridCols, url),
  closeWorkspace: () => ipcRenderer.invoke('close-workspace'),
  getRunningStatuses: () => ipcRenderer.invoke('get-running-statuses'),
  closeProfile: (profileDir) => ipcRenderer.invoke('close-profile', profileDir),
  retileWindows: (gridCols) => ipcRenderer.invoke('retile-windows', gridCols),

  // Links
  getLinks: () => ipcRenderer.invoke('get-links'),
  saveLinks: (links) => ipcRenderer.invoke('save-links', links),

  // Settings
  getSettings: () => ipcRenderer.invoke('get-settings'),
  updateSettings: (settings) => ipcRenderer.invoke('update-settings', settings),

  // Displays
  getDisplays: () => ipcRenderer.invoke('get-displays'),

  // Import / Export
  exportWorkspaces: (json) => ipcRenderer.invoke('export-workspaces', json),
  importWorkspaces: () => ipcRenderer.invoke('import-workspaces'),

  // Events
  onRunningStatusChanged: (callback) => {
    const handler = (_event, payload) => callback(payload);
    ipcRenderer.on('running-status-changed', handler);
    return () => ipcRenderer.removeListener('running-status-changed', handler);
  },
  onProfilesChanged: (callback) => {
    const handler = (_event, payload) => callback(payload);
    ipcRenderer.on('profiles-changed', handler);
    return () => ipcRenderer.removeListener('profiles-changed', handler);
  },
  onSwitchToWorkspace: (callback) => {
    const handler = (_event, name) => callback(name);
    ipcRenderer.on('switch-to-workspace', handler);
    return () => ipcRenderer.removeListener('switch-to-workspace', handler);
  },
});
