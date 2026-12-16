// Starts the Folio server (if not already running) and opens the app window.
// Usage: node launch.js [path-to-file-or-folder]
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const PORT = Number(process.env.LATEX_STUDIO_PORT || 47321);
const dataDir = path.join(process.env.APPDATA || __dirname, 'LatexClaudeStudio');
fs.mkdirSync(dataDir, { recursive: true });

const alive = () => new Promise((resolve) => {
  const req = http.get({ host: '127.0.0.1', port: PORT, path: '/icon.svg', timeout: 800 }, (res) => { res.resume(); resolve(res.statusCode === 200); });
  req.on('error', () => resolve(false));
  req.on('timeout', () => { req.destroy(); resolve(false); });
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// The screen's usable area (excludes the taskbar). Asking PowerShell takes about a second, so the answer is remembered in
// screen.json and the window opens at once with the remembered size; the check still runs to keep it up to date.
const SCREEN_FILE = path.join(dataDir, 'screen.json');
function askScreen() {
  return new Promise((resolve) => {
    require('child_process').execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
      'Add-Type -AssemblyName System.Windows.Forms; $a=[System.Windows.Forms.Screen]::PrimaryScreen.WorkingArea; "$($a.X),$($a.Y),$($a.Width),$($a.Height)"'],
      { encoding: 'utf8', timeout: 6000, windowsHide: true }, (err, out) => {
        const a = err ? [] : String(out).trim().split(',').map(Number);
        if (a.length === 4 && a.every(Number.isFinite) && a[2] > 400 && a[3] > 300) {
          try { fs.writeFileSync(SCREEN_FILE, JSON.stringify(a)); } catch {}
          resolve(a);
        } else resolve(null);
      });
  });
}

(async () => {
  let remembered = null;
  try { const a = JSON.parse(fs.readFileSync(SCREEN_FILE, 'utf8')); if (Array.isArray(a) && a.length === 4 && a.every(Number.isFinite)) remembered = a; } catch {}
  const screenAsk = askScreen();   // runs while the server starts
  if (!(await alive())) {
    const log = fs.openSync(path.join(dataDir, 'server.log'), 'w');
    spawn(process.execPath, [path.join(__dirname, 'server.js')], { cwd: __dirname, detached: true, stdio: ['ignore', log, log], windowsHide: true }).unref();
    for (let i = 0; i < 150 && !(await alive()); i++) await sleep(60);
  }
  let url = `http://127.0.0.1:${PORT}/`;
  if (process.argv[2]) url += '?open=' + encodeURIComponent(path.resolve(process.argv[2]));

  const browsers = [
    path.join(process.env['ProgramFiles(x86)'] || '', 'Microsoft\\Edge\\Application\\msedge.exe'),
    path.join(process.env.ProgramFiles || '', 'Microsoft\\Edge\\Application\\msedge.exe'),
    path.join(process.env.ProgramFiles || '', 'Google\\Chrome\\Application\\chrome.exe'),
    path.join(process.env.LOCALAPPDATA || '', 'Google\\Chrome\\Application\\chrome.exe'),
  ];
  const browser = browsers.find((b) => b && fs.existsSync(b));
  if (browser) {
    const profile = path.join(process.env.LOCALAPPDATA || dataDir, 'LatexClaudeStudio', 'window');
    // Fit the window to this screen's usable area, so the bottom is never cut off.
    let w = 1600, h = 950, x = 0, y = 0;
    const area = remembered || (await screenAsk);
    if (area) {
      const [ax, ay, aw, ah] = area;
      w = Math.min(1600, aw - 16); h = Math.min(1000, ah - 16);   // leave room for the window frame
      x = ax + Math.round((aw - w) / 2); y = ay + Math.round((ah - h) / 2);
    }
    // Drop any saved window position/size from earlier runs (it could be larger than this screen).
    try {
      const pf = path.join(profile, 'Default', 'Preferences');
      const prefs = JSON.parse(fs.readFileSync(pf, 'utf8'));
      if (prefs.browser && prefs.browser.app_window_placement) { delete prefs.browser.app_window_placement; fs.writeFileSync(pf, JSON.stringify(prefs)); }
    } catch {}
    spawn(browser, [`--app=${url}`, `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', `--window-size=${w},${h}`, `--window-position=${x},${y}`, '--disable-features=Translate'],
      { detached: true, stdio: 'ignore' }).unref();
    // Give the window its own taskbar identity ("Folio" with the Folio icon), so that Windows does not show it as
    // "Microsoft Edge" and "Pin to taskbar" pins Folio. Harmless if it fails. (Not detached: a detached PowerShell has no
    // console and does not run, so this hidden launcher simply stays alive for the few seconds the helper needs.)
    const tb = [path.join(__dirname, 'folio-taskbar.ps1'), path.join(__dirname, 'tools', 'folio-taskbar.ps1')].find((f) => fs.existsSync(f));
    if (tb) {
      try { spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', tb, '-AppDir', __dirname], { stdio: 'ignore', windowsHide: true }).on('error', () => {}); } catch {}
    }
  } else {
    spawn('cmd.exe', ['/c', 'start', '', url], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
  }
})();
