// src/chrome.js — Chrome detection and profile reading
'use strict';

const path = require('path');
const fs = require('fs');
const { execFileSync } = require('child_process');
const { USER_DATA_DIR, getLocalAppData } = require('./paths');

let customChromePath = null;

function setCustomChromePath(p) {
  customChromePath = p && p.trim() ? p.trim() : null;
}

function getCustomChromePath() {
  return customChromePath;
}

/**
 * Attempts to find Chrome via multiple strategies:
 * 1. Custom user-specified path
 * 2. Standard filesystem locations
 * 3. Windows registry
 * 4. `where` command (PATH search)
 * 5. Edge and Brave as fallbacks
 */
function findChromePath() {
  // 1. Custom path override
  if (customChromePath && fs.existsSync(customChromePath)) {
    return customChromePath;
  }

  // 2. Standard locations
  const standardPaths = getStandardPaths();
  const found = standardPaths.find(p => fs.existsSync(p));
  if (found) return found;

  // 3. Windows registry lookup
  if (process.platform === 'win32') {
    const regPath = findChromeFromRegistry();
    if (regPath) return regPath;
  }

  // 4. PATH search via `where`
  if (process.platform === 'win32') {
    const wherePath = findChromeFromWhere();
    if (wherePath) return wherePath;
  }

  // 5. Chromium-based browser fallbacks (Edge, Brave)
  const fallback = findChromiumFallback();
  if (fallback) return fallback;

  return null;
}

function getStandardPaths() {
  const candidates = {
    win32: [
      path.join(process.env['PROGRAMFILES'] || 'C:\\Program Files', 'Google', 'Chrome', 'Application', 'chrome.exe'),
      path.join(process.env['PROGRAMFILES(X86)'] || 'C:\\Program Files (x86)', 'Google', 'Chrome', 'Application', 'chrome.exe'),
      path.join(getLocalAppData(), 'Google', 'Chrome', 'Application', 'chrome.exe'),
    ],
    darwin: [
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    ],
    linux: [
      '/usr/bin/google-chrome',
      '/usr/bin/google-chrome-stable',
      '/usr/bin/chromium-browser',
      '/usr/bin/chromium',
    ],
  };
  return candidates[process.platform] || [];
}

function findChromeFromRegistry() {
  const regKeys = [
    'HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\chrome.exe',
    'HKCU\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\chrome.exe',
  ];

  for (const key of regKeys) {
    try {
      const output = execFileSync('reg', ['query', key, '/ve'], { encoding: 'utf8', timeout: 3000 });
      const match = output.match(/REG_SZ\s+(.+\.exe)/i);
      if (match && match[1] && fs.existsSync(match[1].trim())) {
        return match[1].trim();
      }
    } catch { /* key not found */ }
  }
  return null;
}

function findChromeFromWhere() {
  try {
    const output = execFileSync('where', ['chrome.exe'], { encoding: 'utf8', timeout: 3000 });
    const firstLine = output.trim().split('\n')[0]?.trim();
    if (firstLine && fs.existsSync(firstLine)) return firstLine;
  } catch { /* not in PATH */ }
  return null;
}

function findChromiumFallback() {
  const fallbacks = {
    win32: [
      // Microsoft Edge
      path.join(process.env['PROGRAMFILES'] || 'C:\\Program Files', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      path.join(process.env['PROGRAMFILES(X86)'] || 'C:\\Program Files (x86)', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      // Brave
      path.join(getLocalAppData(), 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe'),
      path.join(process.env['PROGRAMFILES'] || 'C:\\Program Files', 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe'),
    ],
    darwin: [
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
      '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
    ],
    linux: [
      '/usr/bin/microsoft-edge',
      '/usr/bin/brave-browser',
    ],
  };

  const list = fallbacks[process.platform] || [];
  return list.find(p => fs.existsSync(p)) || null;
}

/**
 * Read all Chrome profiles from the Local State file.
 */
function getChromeProfiles() {
  try {
    const localStatePath = path.join(USER_DATA_DIR, 'Local State');
    if (!fs.existsSync(localStatePath)) return [];

    const data = JSON.parse(fs.readFileSync(localStatePath, 'utf8'));
    const infoCache = data?.profile?.info_cache;
    if (!infoCache || typeof infoCache !== 'object') return [];

    const profiles = Object.entries(infoCache)
      .filter(([dir]) => dir !== 'Guest Profile' && dir !== 'System Profile')
      .map(([directory, info]) => {
        const picPath = path.join(USER_DATA_DIR, directory, 'Google Profile Picture.png');
        return {
          directory,
          name: info.name || directory,
          gaiaName: info.gaia_name || '',
          email: info.user_name || '',
          hasPhoto: fs.existsSync(picPath),
        };
      })
      .sort((a, b) => {
        if (a.directory === 'Default') return -1;
        if (b.directory === 'Default') return 1;
        const aNum = parseInt(a.directory.replace('Profile ', ''), 10) || 0;
        const bNum = parseInt(b.directory.replace('Profile ', ''), 10) || 0;
        return aNum - bNum;
      });

    return profiles;
  } catch (error) {
    console.error('Failed to read Chrome profiles:', error);
    return [];
  }
}

module.exports = {
  findChromePath,
  getChromeProfiles,
  setCustomChromePath,
  getCustomChromePath,
};
