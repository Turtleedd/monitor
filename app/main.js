// Multi-site Monitor desktop app.
// Every task runs in a <webview> with its own persistent partition
// ("persist:task-<id>"), so each task has separate cookies, logins,
// local storage, IndexedDB and cache, like a separate Chrome user.
const { app, BrowserWindow, ipcMain, session, shell, safeStorage } = require('electron');
const path = require('path');
const fs = require('fs');

// The task-board screen loads from the live site, so changes reach the app
// without reinstalling. If the site can't be reached, the copy bundled with
// the app is used instead.
const REMOTE = 'https://turtleedd.github.io/monitor/app/renderer/index.html';
const REMOTE_BASE = REMOTE.replace(/[^/]*$/, '');
// Test hooks (used by `npm test`): a separate data folder, and the bundled UI instead of the live one.
if (process.env.MSM_USER_DATA) app.setPath('userData', process.env.MSM_USER_DATA);
const LOCAL_UI = process.env.MSM_LOCAL_UI === '1';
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
  if (LOCAL_UI) { local(); return wireWindow(win); }
  let fellBack = false;
  win.webContents.on('did-fail-load', (e, code, desc, url, isMain) => {
    if (isMain && !fellBack && url.startsWith(REMOTE_BASE)) { fellBack = true; local(); }
  });
  const timer = setTimeout(() => { if (!fellBack && win.webContents.getURL() === '') { fellBack = true; local(); } }, 8000);
  win.loadURL(REMOTE + '?t=' + Date.now(), { extraHeaders: 'pragma: no-cache\n' }).catch(() => {}).finally(() => clearTimeout(timer));
  wireWindow(win);
}
function wireWindow(win) {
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

// Import cookies the user supplies (from a browser export) into one task's profile.
ipcMain.handle('cookies-import', async (e, id, list) => {
  if (!/^[\w-]+$/.test(String(id)) || !Array.isArray(list) || list.length > 5000) return { ok: 0, failed: 0 };
  return setCookies(session.fromPartition('persist:task-' + id), list);
});
async function setCookies(s, list) {
  const same = { no_restriction: 'no_restriction', none: 'no_restriction', lax: 'lax', strict: 'strict' };
  let ok = 0, failed = 0;
  for (const c of list) {
    try {
      const domain = String(c.domain || '').trim(), host = domain.replace(/^\./, '');
      if (!host || !c.name) { failed++; continue; }
      const p = String(c.path || '/');
      const d = { url: (c.secure ? 'https://' : 'http://') + host + p, name: String(c.name), value: String(c.value ?? ''), path: p, secure: !!c.secure, httpOnly: !!c.httpOnly };
      if (!c.hostOnly) d.domain = domain;
      const exp = +(c.expirationDate ?? c.expires);
      if (exp > 0) d.expirationDate = exp;
      const ss = same[String(c.sameSite || '').toLowerCase()];
      if (ss) d.sameSite = ss;
      await s.cookies.set(d); ok++;
    } catch (err) { failed++; }
  }
  await s.cookies.flushStore().catch(() => {});
  return { ok, failed };
}

// Saved session states: a snapshot of one task's own cookies, encrypted with safeStorage in userData/sessions/<id>.bin.
// Cookie values never pass through the UI. Restore puts them back into the same task's profile.
const snapFile = id => path.join(app.getPath('userData'), 'sessions', id + '.bin');
const okId = id => /^[\w-]+$/.test(String(id));
ipcMain.handle('session-save', async (e, id) => {
  try {
    if (!okId(id) || !(await safeStorage.isAsyncEncryptionAvailable())) return { ok: false };
    const cookies = await session.fromPartition('persist:task-' + id).cookies.get({});
    fs.mkdirSync(path.dirname(snapFile(id)), { recursive: true });
    fs.writeFileSync(snapFile(id), await safeStorage.encryptStringAsync(JSON.stringify({ at: Date.now(), cookies })));
    return { ok: true, count: cookies.length, at: Date.now() };
  } catch (err) { return { ok: false }; }
});
ipcMain.handle('session-restore', async (e, id) => {
  try {
    if (!okId(id) || !fs.existsSync(snapFile(id))) return { ok: false };
    const { result } = await safeStorage.decryptStringAsync(fs.readFileSync(snapFile(id)));
    const snap = JSON.parse(result), now = Date.now() / 1000;
    const list = (snap.cookies || []).filter(c => !c.expirationDate || c.expirationDate > now);
    const r = await setCookies(session.fromPartition('persist:task-' + id), list);
    return { ok: true, count: r.ok, failed: r.failed, expired: (snap.cookies || []).length - list.length, at: snap.at };
  } catch (err) { return { ok: false }; }
});
ipcMain.handle('session-info', (e, id) => {
  try { if (!okId(id) || !fs.existsSync(snapFile(id))) return null; return { at: fs.statSync(snapFile(id)).mtimeMs }; } catch (err) { return null; }
});
ipcMain.handle('session-delete', (e, id) => { try { if (okId(id)) fs.rmSync(snapFile(id), { force: true }); return true; } catch (err) { return false; } });

// Encrypted storage for checkout profiles (addresses, card details without CVV).
// Encrypted with the operating system's keychain via safeStorage; never leaves this computer.
const walletFile = () => path.join(app.getPath('userData'), 'wallet.bin');
ipcMain.handle('secure-load', async () => {
  try {
    if (!fs.existsSync(walletFile()) || !(await safeStorage.isAsyncEncryptionAvailable())) return null;
    const { result, shouldReEncrypt } = await safeStorage.decryptStringAsync(fs.readFileSync(walletFile()));
    if (shouldReEncrypt) fs.writeFileSync(walletFile(), await safeStorage.encryptStringAsync(result));
    return result;
  } catch (e) { return null; }
});
ipcMain.handle('secure-save', async (e, text) => {
  try {
    if (typeof text !== 'string' || text.length > 1e6) return false;
    if (!(await safeStorage.isAsyncEncryptionAvailable())) return false;
    fs.writeFileSync(walletFile(), await safeStorage.encryptStringAsync(text));
    return true;
  } catch (e) { return false; }
});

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
