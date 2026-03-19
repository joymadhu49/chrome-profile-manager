// src/paths.js — Centralized path configuration
// NOTE: This module is loaded AFTER main.js sets app paths.
'use strict';

const { app } = require('electron');
const path = require('path');
const os = require('os');

function getLocalAppData() {
  if (process.env.LOCALAPPDATA) return process.env.LOCALAPPDATA;
  if (process.env.USERPROFILE) return path.join(process.env.USERPROFILE, 'AppData', 'Local');
  return path.join(os.homedir(), 'AppData', 'Local');
}

const USER_DATA_DIR = path.join(getLocalAppData(), 'Google', 'Chrome', 'User Data');
const LEGACY_ELECTRON_DATA_DIR = path.join(app.getPath('appData'), app.getName());
const APP_DATA_ROOT = path.join(app.getPath('appData'), 'chrome-profile-manager');
const APP_RUNTIME_ROOT = path.join(APP_DATA_ROOT, 'runtime-data');
const APP_SESSION_ROOT = path.join(APP_DATA_ROOT, 'session-data');

module.exports = {
  getLocalAppData,
  USER_DATA_DIR,
  LEGACY_ELECTRON_DATA_DIR,
  APP_DATA_ROOT,
  APP_RUNTIME_ROOT,
  APP_SESSION_ROOT,
};
