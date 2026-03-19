// src/tiling.js — Grid computation and window tiling
'use strict';

const { screen } = require('electron');
const { execFile } = require('child_process');

/**
 * Compute grid dimensions for a given count.
 */
function computeGrid(count, preferredCols) {
  if (count <= 1) return { cols: 1, rows: 1 };
  const cols = Math.min(Math.max(preferredCols || Math.ceil(Math.sqrt(count)), 1), count);
  const rows = Math.ceil(count / cols);
  return { cols, rows };
}

/**
 * Get the target display based on settings.
 * @param {string} monitorSetting - 'primary', 'all', or a display id
 */
function getTargetDisplay(monitorSetting) {
  const displays = screen.getAllDisplays();
  const primary = screen.getPrimaryDisplay();

  if (!monitorSetting || monitorSetting === 'primary') {
    return [primary];
  }

  if (monitorSetting === 'all') {
    return displays;
  }

  // Specific display by id
  const specific = displays.find(d => String(d.id) === String(monitorSetting));
  return specific ? [specific] : [primary];
}

/**
 * Build tile rectangles for the given count.
 * Supports multi-monitor: when 'all' displays are selected, tiles spread across all screens.
 */
function buildTileRects(count, preferredCols, monitorSetting) {
  const targetDisplays = getTargetDisplay(monitorSetting);

  if (targetDisplays.length === 1) {
    // Single-display tiling
    const { width, height, x: offsetX, y: offsetY } = targetDisplays[0].workArea;
    return buildRectsForArea(count, preferredCols, width, height, offsetX, offsetY);
  }

  // Multi-display tiling: distribute profiles across displays
  const perDisplay = Math.ceil(count / targetDisplays.length);
  const rects = [];
  let remaining = count;

  for (const display of targetDisplays) {
    const n = Math.min(perDisplay, remaining);
    if (n <= 0) break;
    const { width, height, x: offsetX, y: offsetY } = display.workArea;
    rects.push(...buildRectsForArea(n, preferredCols, width, height, offsetX, offsetY));
    remaining -= n;
  }

  return rects;
}

function buildRectsForArea(count, preferredCols, width, height, offsetX, offsetY) {
  const { cols, rows } = computeGrid(count, preferredCols);
  const tileWidth = Math.floor(width / cols);
  const tileHeight = Math.floor(height / rows);
  const rects = [];

  for (let index = 0; index < count; index++) {
    const col = index % cols;
    const row = Math.floor(index / cols);
    const x = offsetX + (col * tileWidth);
    const y = offsetY + (row * tileHeight);
    const rectWidth = col === cols - 1 ? width - (col * tileWidth) : tileWidth;
    const rectHeight = row === rows - 1 ? height - (row * tileHeight) : tileHeight;
    rects.push({ x, y, width: rectWidth, height: rectHeight });
  }

  return rects;
}

/**
 * Reposition Chrome windows on Windows using DWM-compensated SetWindowPos.
 */
function repositionWindows(rects) {
  if (process.platform !== 'win32' || rects.length === 0) return;

  const rectsJson = JSON.stringify(rects.map(r => ({ x: r.x, y: r.y, w: r.width, h: r.height })));

  const ps = `
Add-Type @"
using System;
using System.Runtime.InteropServices;
using System.Collections.Generic;
using System.Diagnostics;
using System.Text;

public struct RECT { public int Left, Top, Right, Bottom; }

public class WinTiler {
    [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr h, IntPtr a, int x, int y, int w, int h2, uint f);
    [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h, int c);
    [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);
    [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, int attr, out RECT r, int size);
    delegate bool EnumWindowsProc(IntPtr h, IntPtr l);
    [DllImport("user32.dll")] static extern bool EnumWindows(EnumWindowsProc cb, IntPtr l);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
    [DllImport("user32.dll", CharSet=CharSet.Auto)] static extern int GetWindowText(IntPtr h, StringBuilder sb, int max);
    [DllImport("user32.dll", CharSet=CharSet.Auto)] static extern int GetWindowTextLength(IntPtr h);
    [DllImport("user32.dll", CharSet=CharSet.Auto)] static extern int GetClassName(IntPtr h, StringBuilder sb, int max);

    public static List<IntPtr> GetChromeWindows() {
        var chromePids = new HashSet<uint>();
        foreach (var p in Process.GetProcessesByName("chrome")) {
            chromePids.Add((uint)p.Id);
        }
        var wins = new List<IntPtr>();
        EnumWindows((h, l) => {
            if (!IsWindowVisible(h) || GetWindowTextLength(h) == 0) return true;
            uint wp; GetWindowThreadProcessId(h, out wp);
            if (!chromePids.Contains(wp)) return true;
            var cls = new StringBuilder(256);
            GetClassName(h, cls, 256);
            if (cls.ToString() == "Chrome_WidgetWin_1") {
                var title = new StringBuilder(512);
                GetWindowText(h, title, 512);
                var t = title.ToString();
                if (t.Length > 0 && t != "Chrome Legacy Window") wins.Add(h);
            }
            return true;
        }, IntPtr.Zero);
        return wins;
    }

    public static void Tile(IntPtr[] handles, int[] xs, int[] ys, int[] ws, int[] hs) {
        int count = Math.Min(handles.Length, xs.Length);
        for (int i = 0; i < count; i++) {
            var h = handles[i];
            ShowWindow(h, 9);
            SetWindowPos(h, IntPtr.Zero, xs[i], ys[i], ws[i], hs[i], 0x0040);
            RECT wr, fr;
            GetWindowRect(h, out wr);
            int hr = DwmGetWindowAttribute(h, 9, out fr, Marshal.SizeOf(typeof(RECT)));
            if (hr != 0) continue;
            int bL = fr.Left - wr.Left;
            int bT = fr.Top - wr.Top;
            int bR = wr.Right - fr.Right;
            int bB = wr.Bottom - fr.Bottom;
            int cx = xs[i] - bL;
            int cy = ys[i] - bT;
            int cw = ws[i] + bL + bR;
            int ch = hs[i] + bT + bB;
            SetWindowPos(h, IntPtr.Zero, cx, cy, cw, ch, 0x0040);
        }
    }
}
"@
$rects = '${rectsJson.replace(/'/g, "''")}' | ConvertFrom-Json
$wins = [WinTiler]::GetChromeWindows()
if ($wins.Count -eq 0) { exit }
$count = [Math]::Min($wins.Count, $rects.Count)
$handles = @(); $xs = @(); $ys = @(); $ws = @(); $hs = @()
for ($i = 0; $i -lt $count; $i++) {
    $handles += $wins[$i]
    $xs += $rects[$i].x; $ys += $rects[$i].y; $ws += $rects[$i].w; $hs += $rects[$i].h
}
[WinTiler]::Tile($handles, $xs, $ys, $ws, $hs)
`;

  execFile('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', ps],
    { timeout: 8000 }, (err) => {
      if (err) console.error('Reposition failed:', err.message);
    });
}

module.exports = {
  computeGrid,
  buildTileRects,
  repositionWindows,
};
