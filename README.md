# Chrome Profile Manager

A desktop application built with Electron that lets you manage and launch multiple Google Chrome profiles simultaneously, tiled side-by-side on your screen.

## Download

**[Download the latest release](https://github.com/joymadhu49/chrome-profile-manager/releases/latest)**

| File | Description |
|------|-------------|
| **ChromeProfileManager.exe** | Portable — just download and run, no installation needed |
| **Chrome Profile Manager Setup 1.0.0.exe** | Windows installer with Start Menu shortcut |

> **Note:** Windows SmartScreen may show a warning on first launch since the app is not code-signed. Click **"More info"** then **"Run anyway"** to proceed.

## Features

### Core
- **Multi-profile launch** — Select any combination of Chrome profiles and launch them all at once
- **Auto-tiling** — Chrome windows are automatically arranged in a grid layout across your screen
- **URL broadcast** — Open the same URL across all selected profiles simultaneously
- **Live status** — See which profiles are currently running in real time
- **Profile pictures** — Displays your Chrome profile photos and emails

### Workspaces
- **Save workspaces** — Save profile selections as named workspaces for quick re-use
- **Rename workspaces** — Double-click any workspace tab to rename it
- **Drag-and-drop reorder** — Rearrange workspace tabs by dragging them
- **Delete confirmation** — Workspaces prompt for confirmation before deletion
- **Import/Export** — Share or back up your workspace configurations as JSON files

### Organization
- **Profile tags** — Add colored tags (Work, Personal, Testing, etc.) to categorize profiles
- **Tag search** — Search filters by tags, names, emails, and directories
- **Quick links** — Save frequently used URLs for one-click access

### Multi-Monitor
- **Display selection** — Choose which monitor to tile Chrome windows on
- **All-displays tiling** — Spread Chrome windows across all connected monitors

### System Integration
- **System tray** — Minimize to tray and keep running in the background
- **Tray menu** — Quick access to workspaces and last-launched profiles from the tray
- **Auto-start** — Optional launch on Windows startup
- **Auto-detection** — Automatically finds Chrome, Edge, or Brave (filesystem, registry, PATH)
- **Manual browser path** — Override the browser path in Settings if auto-detection fails

### User Experience
- **Onboarding** — First-run welcome screen with feature overview and browser detection
- **Settings panel** — Configure browser path, startup, tray behavior, and display preferences
- **Keyboard shortcuts** — Ctrl+L to launch, Ctrl+A to select all, Ctrl+W to close all, Escape to clear, / to search, Ctrl+, for settings
- **Loading spinner** — Visual feedback while Chrome profiles are launching
- **Shift-click** — Select a range of profiles quickly
- **Re-tile** — Rearrange running Chrome windows at any time

### Reliability
- **Auto-backup** — Workspace and link files are backed up before every write
- **Corrupt file recovery** — Automatic recovery from backup if a config file becomes corrupted
- **Input validation** — All saved data is validated to prevent corruption
- **Content Security Policy** — CSP headers protect against script injection

## Requirements

- **Windows 10 or 11**
- **Google Chrome** installed in a standard location (or set the path manually in Settings)

## For Developers

If you want to modify the source code or build from source, you'll also need **Node.js 18+** and **npm 9+**.

### 1. Clone the repository

```bash
git clone https://github.com/joymadhu49/chrome-profile-manager.git
cd chrome-profile-manager
```

### 2. Install dependencies

```bash
npm install
```

### 3. Run in development mode

```bash
npm start
```

This launches the Electron app. Your Chrome profiles are detected automatically from Chrome's `Local State` file.

## Building for Production

### Portable executable (single .exe, no installer)

```bash
npm run build
```

Output: `dist/ChromeProfileManager.exe`

### Windows installer (NSIS)

```bash
npm run build-installer
```

Output: `dist/Chrome Profile Manager Setup <version>.exe`

## Project Structure

```
chrome-profile-manager/
  main.js              # Electron main process (app lifecycle)
  preload.js           # Secure bridge between main and renderer
  index.html           # UI structure
  styles.css           # All styles
  renderer.js          # UI logic (renderer process)
  package.json         # Dependencies and build configuration
  src/
    paths.js           # Centralized path configuration
    chrome.js          # Chrome detection and profile reading
    workspaces.js      # Workspace/links persistence with backup/recovery
    tiling.js          # Grid computation and window positioning
    watcher.js         # Profile file watcher and process polling
    launcher.js        # Chrome process spawning and management
    tray.js            # System tray icon and context menu
    ipc.js             # IPC handler registration
```

### Data Storage

All user data is stored in `%APPDATA%/chrome-profile-manager/`:

| File | Purpose |
|------|---------|
| `runtime-data/workspaces.json` | Saved workspaces |
| `runtime-data/workspaces.json.bak` | Auto-backup of workspaces |
| `runtime-data/custom-links.json` | Quick links |
| `runtime-data/custom-links.json.bak` | Auto-backup of links |
| `runtime-data/settings.json` | User settings |

No data is stored inside the project directory at runtime.

## Keyboard Shortcuts

| Shortcut | Action |
|----------|--------|
| `Ctrl+L` | Launch selected profiles |
| `Ctrl+A` | Select all visible profiles |
| `Ctrl+W` | Close all running profiles |
| `Escape` | Close modal / clear selection |
| `/` | Focus search bar |
| `Ctrl+,` | Open Settings |
| `Shift+Click` | Select a range of profiles |
| `Double-click tab` | Rename workspace |

## Custom App Icon

To add your own app icon, place an `icon.png` file (minimum 256x256, recommended 512x512) in a `build/` folder at the project root:

```
chrome-profile-manager/
  build/
    icon.png
```

The build system will automatically pick it up.

## How It Works

1. The app reads Chrome's `Local State` file to discover all profiles
2. Chrome is auto-detected via filesystem paths, Windows registry, and PATH search
3. When you click **Launch**, it spawns Chrome with `--profile-directory` flags
4. Windows are positioned using the Windows DWM API via PowerShell for pixel-perfect tiling
5. A file watcher + polling detects when profiles are added/removed from Chrome
6. Settings, workspaces, and links are auto-backed up before every write for crash resilience

## License

ISC
