// src/workspaces.js — Workspace and link persistence with backup/recovery
'use strict';

const { app } = require('electron');
const path = require('path');
const fs = require('fs');

let configPath = null;

function getConfigPath() {
  if (!configPath) {
    configPath = path.join(app.getPath('userData'), 'workspaces.json');
  }
  return configPath;
}

function getLinksPath() {
  return path.join(app.getPath('userData'), 'custom-links.json');
}

function getSettingsPath() {
  return path.join(app.getPath('userData'), 'settings.json');
}

// ── Backup before write ────────────────────────────────────────────────────
function backupFile(filePath) {
  try {
    if (fs.existsSync(filePath)) {
      const backupPath = filePath + '.bak';
      fs.copyFileSync(filePath, backupPath);
    }
  } catch (err) {
    console.error('Backup failed:', err.message);
  }
}

function safeReadJson(filePath, fallback) {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    const raw = fs.readFileSync(filePath, 'utf8');
    return JSON.parse(raw);
  } catch (error) {
    console.error(`Failed to parse ${path.basename(filePath)}:`, error.message);
    // Try backup
    const bakPath = filePath + '.bak';
    try {
      if (fs.existsSync(bakPath)) {
        console.log(`Attempting recovery from ${path.basename(bakPath)}...`);
        const bakData = JSON.parse(fs.readFileSync(bakPath, 'utf8'));
        // Restore the backup
        fs.copyFileSync(bakPath, filePath);
        return bakData;
      }
    } catch (bakError) {
      console.error('Backup recovery also failed:', bakError.message);
    }
    return fallback;
  }
}

function safeWriteJson(filePath, data) {
  try {
    backupFile(filePath);
    fs.writeFileSync(filePath, JSON.stringify(data, null, 2));
    return true;
  } catch (error) {
    console.error(`Failed to write ${path.basename(filePath)}:`, error.message);
    return false;
  }
}

// ── Legacy migration ───────────────────────────────────────────────────────
function migrateLegacyWorkspaceFile(legacyDir) {
  try {
    const targetPath = getConfigPath();
    const legacyPath = path.join(legacyDir, 'workspaces.json');
    if (fs.existsSync(targetPath) || !fs.existsSync(legacyPath)) return;
    fs.copyFileSync(legacyPath, targetPath);
  } catch (error) {
    console.error('Failed to migrate legacy workspace file:', error.message);
  }
}

// ── Workspaces ─────────────────────────────────────────────────────────────
function loadWorkspaces() {
  const data = safeReadJson(getConfigPath(), []);
  if (!Array.isArray(data)) return [];
  return data.map((item) => ({
    name: item?.name || 'Unnamed',
    profileDirs: Array.isArray(item?.profileDirs) ? item.profileDirs : [],
    gridCols: Number.isInteger(item?.gridCols) ? item.gridCols : 2,
  }));
}

function saveWorkspaces(workspaces) {
  return safeWriteJson(getConfigPath(), workspaces);
}

// ── Validation ─────────────────────────────────────────────────────────────
function validateWorkspaces(data) {
  if (!Array.isArray(data)) return { valid: false, error: 'Workspaces must be an array.' };
  for (let i = 0; i < data.length; i++) {
    const ws = data[i];
    if (!ws || typeof ws !== 'object') return { valid: false, error: `Workspace at index ${i} is invalid.` };
    if (typeof ws.name !== 'string' || ws.name.length === 0) return { valid: false, error: `Workspace at index ${i} has no name.` };
    if (ws.name.length > 100) return { valid: false, error: `Workspace name too long at index ${i}.` };
    if (!Array.isArray(ws.profileDirs)) return { valid: false, error: `Workspace at index ${i} has invalid profileDirs.` };
    if (ws.profileDirs.length > 50) return { valid: false, error: `Workspace at index ${i} has too many profiles.` };
    for (const dir of ws.profileDirs) {
      if (typeof dir !== 'string' || dir.length === 0 || dir.length > 200) {
        return { valid: false, error: `Invalid profile directory in workspace "${ws.name}".` };
      }
      // Prevent path traversal
      if (dir.includes('..') || dir.includes('/') || dir.includes('\\')) {
        return { valid: false, error: `Potentially unsafe profile directory "${dir}".` };
      }
    }
    if (ws.gridCols !== undefined && (!Number.isInteger(ws.gridCols) || ws.gridCols < 1 || ws.gridCols > 10)) {
      return { valid: false, error: `Invalid gridCols in workspace "${ws.name}".` };
    }
  }
  if (data.length > 100) return { valid: false, error: 'Too many workspaces (max 100).' };
  return { valid: true };
}

// ── Links ──────────────────────────────────────────────────────────────────
function loadLinks() {
  const data = safeReadJson(getLinksPath(), []);
  if (!Array.isArray(data)) return [];
  return data.filter(item => item && typeof item.name === 'string' && typeof item.url === 'string');
}

function saveLinks(links) {
  return safeWriteJson(getLinksPath(), links);
}

function validateLinks(data) {
  if (!Array.isArray(data)) return { valid: false, error: 'Links must be an array.' };
  if (data.length > 200) return { valid: false, error: 'Too many links (max 200).' };
  for (let i = 0; i < data.length; i++) {
    const lk = data[i];
    if (!lk || typeof lk !== 'object') return { valid: false, error: `Link at index ${i} is invalid.` };
    if (typeof lk.name !== 'string' || lk.name.length === 0 || lk.name.length > 200) {
      return { valid: false, error: `Link at index ${i} has invalid name.` };
    }
    if (typeof lk.url !== 'string' || lk.url.length === 0 || lk.url.length > 2000) {
      return { valid: false, error: `Link at index ${i} has invalid URL.` };
    }
  }
  return { valid: true };
}

// ── Settings ───────────────────────────────────────────────────────────────
function loadSettings() {
  const defaults = {
    chromePath: '',
    autoStart: false,
    minimizeToTray: false,
    selectedMonitor: 'primary',
  };
  const data = safeReadJson(getSettingsPath(), defaults);
  return { ...defaults, ...data };
}

function saveSettings(settings) {
  return safeWriteJson(getSettingsPath(), settings);
}

module.exports = {
  getConfigPath,
  migrateLegacyWorkspaceFile,
  loadWorkspaces,
  saveWorkspaces,
  validateWorkspaces,
  loadLinks,
  saveLinks,
  validateLinks,
  loadSettings,
  saveSettings,
};
