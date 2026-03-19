// src/tray.js — System tray icon and menu
'use strict';

const { Tray, Menu, nativeImage } = require('electron');
const path = require('path');

let tray = null;
let mainWindowRef = null;
let onLastLaunchCallback = null;
let onQuitCallback = null;

function setMainWindow(win) {
  mainWindowRef = win;
}

function setCallbacks({ onLastLaunch, onQuit }) {
  onLastLaunchCallback = onLastLaunch;
  onQuitCallback = onQuit;
}

function createTray() {
  const iconPath = path.join(__dirname, '..', 'build', 'icon.png');
  let icon;
  try {
    icon = nativeImage.createFromPath(iconPath);
    if (icon.isEmpty()) throw new Error('empty icon');
    icon = icon.resize({ width: 16, height: 16 });
  } catch {
    // Fallback: create a simple colored icon
    icon = nativeImage.createEmpty();
  }

  tray = new Tray(icon);
  tray.setToolTip('Chrome Profile Manager');

  updateTrayMenu();

  tray.on('double-click', () => {
    if (mainWindowRef && !mainWindowRef.isDestroyed()) {
      mainWindowRef.show();
      mainWindowRef.focus();
    }
  });

  return tray;
}

function updateTrayMenu(workspaces) {
  if (!tray) return;

  const menuItems = [
    {
      label: 'Show Window',
      click: () => {
        if (mainWindowRef && !mainWindowRef.isDestroyed()) {
          mainWindowRef.show();
          mainWindowRef.focus();
        }
      },
    },
    { type: 'separator' },
    {
      label: 'Launch Last Workspace',
      click: () => {
        if (onLastLaunchCallback) onLastLaunchCallback();
      },
    },
  ];

  if (workspaces && workspaces.length > 0) {
    menuItems.push({ type: 'separator' });
    menuItems.push({ label: 'Workspaces:', enabled: false });
    workspaces.slice(0, 10).forEach(ws => {
      menuItems.push({
        label: `  ${ws.name} (${ws.profileDirs.length})`,
        click: () => {
          if (mainWindowRef && !mainWindowRef.isDestroyed()) {
            mainWindowRef.show();
            mainWindowRef.focus();
            mainWindowRef.webContents.send('switch-to-workspace', ws.name);
          }
        },
      });
    });
  }

  menuItems.push(
    { type: 'separator' },
    {
      label: 'Quit',
      click: () => {
        if (onQuitCallback) onQuitCallback();
      },
    }
  );

  const contextMenu = Menu.buildFromTemplate(menuItems);
  tray.setContextMenu(contextMenu);
}

function destroyTray() {
  if (tray) {
    tray.destroy();
    tray = null;
  }
}

module.exports = {
  setMainWindow,
  setCallbacks,
  createTray,
  updateTrayMenu,
  destroyTray,
};
