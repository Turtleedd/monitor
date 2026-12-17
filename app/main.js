// Multi-site Monitor desktop app.
// Every task runs in a <webview> with its own persistent partition
// ("persist:task-<id>"), so each task has separate cookies, logins,
// local storage, IndexedDB and cache, like a separate Chrome user.
const { app, BrowserWindow, ipcMain, session, shell } = require('electron');
const path = require('path');
const fs = require('fs');

// The task-board screen loads from the live site, so changes reach the app
// without reinstalling. If the site can't be reached, the copy bundled with
// the app is used instead.
const REMOTE = 'https://turtleedd.github.io/monitor/app/renderer/index.html';
const REMOTE_BASE = REMOTE.replace(/[^/]*$/, '');
const storeFile = () => path.join(app.getPath('userData'), 'tasks.json');

// Present as regular Chrome so sites (Google sign-in included) treat tasks like a normal browser.
const chromeUA = () => app.userAgentFallback.replace(/\s(Electron|multi-site-monitor)\/\S+/gi, '');

const sessions = new Set();
app.on('session-created', s => { s.setUserAgent(chromeUA()); sessions.add(s); });
// Save every task's cookies to disk often, so logins survive a crash or forced quit.
const flush = () => Promise.all([...sessions].map(s => s.cookies.flushStore().catch(() => {})));
setInterval(flush, 5000);
app.on('before-quit', flush);

function createWindow() {
  const win = new BrowserWindow({
    width: 1440, height: 900, minWidth: 720, minHeight: 500,
    backgroundColor: '#0b0c0f',
    title: 'Multi-site Monitor',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'host-preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: true,
      backgroundThrottling: false
    }
  });
  const local = () => win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  let fellBack = false;
  win.webContents.on('did-fail-load', (e, code, desc, url, isMain) => {
    if (isMain && !fellBack && url.startsWith(REMOTE_BASE)) { fellBack = true; local(); }
  });
  const timer = setTimeout(() => { if (!fellBack && win.webContents.getURL() === '') { fellBack = true; local(); } }, 8000);
  win.loadURL(REMOTE + '?t=' + Date.now(), { extraHeaders: 'pragma: no-cache\n' }).catch(() => {}).finally(() => clearTimeout(timer));
  // Links in the monitor's own UI (like "open in browser") go to the system browser.
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('file:') && !url.startsWith(REMOTE_BASE)) { e.preventDefault(); shell.openExternal(url); } });

  // Lock down every task webview: only task partitions, no Node access.
  win.webContents.on('will-attach-webview', (e, prefs, params) => {
    if (!/^persist:task-[\w-]+$/.test(params.partition || '')) { e.preventDefault(); return; }
    prefs.nodeIntegration = false;
    prefs.contextIsolation = true;
    prefs.sandbox = true;
    prefs.backgroundThrottling = false;
    prefs.preload = path.join(__dirname, 'pane-preload.js');
  });
}

app.on('web-contents-created', (e, wc) => {
  if (wc.getType() !== 'webview') return;
  wc.setBackgroundThrottling(false);
  // New tabs and pop-ups open inside the same task instead of a new window.
  wc.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) wc.loadURL(url);
    return { action: 'deny' };
  });
});

ipcMain.handle('clear-profile', async (e, id) => {
  if (!/^[\w-]+$/.test(String(id))) return false;
  const s = session.fromPartition('persist:task-' + id);
  await s.clearStorageData();
  await s.clearCache();
  return true;
});

ipcMain.handle('store-load', () => { try { return fs.readFileSync(storeFile(), 'utf8'); } catch (e) { return null; } });
ipcMain.handle('store-save', (e, text) => { if (typeof text === 'string' && text.length < 2e6) fs.writeFileSync(storeFile(), text); return true; });
ipcMain.handle('app-version', () => require('./package.json').version);

ipcMain.handle('profile-info', async (e, id) => {
  if (!/^[\w-]+$/.test(String(id))) return null;
  const cookies = await session.fromPartition('persist:task-' + id).cookies.get({});
  return { cookies: cookies.length };
});

app.whenReady().then(() => {
  createWindow();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
