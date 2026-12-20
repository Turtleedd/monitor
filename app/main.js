// Multi-site Monitor desktop app.
// Every task runs in a <webview> with its own persistent partition
// ("persist:task-<id>"), so each task has separate cookies, logins,
// local storage, IndexedDB and cache, like a separate Chrome user.
const { app, BrowserWindow, ipcMain, session, shell, safeStorage, net, webContents } = require('electron');
const path = require('path');
const fs = require('fs');
const camou = require('./camou'); // CamouBrowser (Camoucat) engine, one profile per task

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

const sessions = new Map(); // session -> last activity (ms); only live/recent sessions are flushed on the timer
const allSessions = new Set(); // every session ever created: proxy changes and quit-flush must reach closed-but-reusable task sessions too
app.on('session-created', s => { s.setUserAgent(chromeUA()); sessions.set(s, Date.now()); allSessions.add(s); if (proxy.on) applyProxy(s).catch(() => {}); guard(s); });
// Save task cookies and local storage to disk often, so logins survive a crash or forced quit. (Sites keep
// sign-in tokens in local storage too, which Chromium otherwise writes only now and then.) Flushing every
// session that ever existed every 5s was main-process churn with many tasks: the timer now flushes only
// sessions with a live webContents or activity in the last minute, a few at a time (staggered), and drops
// closed ones. Quit still flushes everything.
const flushOne = s => { try { s.flushStorageData(); } catch (e) {} return s.cookies.flushStore().catch(() => {}); };
const flush = () => Promise.all([...allSessions].map(flushOne)); // quit: everything, including sessions dropped from the timer map
const flushQueued = new Set();
setInterval(() => {
  const live = new Set(webContents.getAllWebContents().filter(w => !w.isDestroyed()).map(w => w.session));
  const now = Date.now(), due = [];
  for (const [s, at] of sessions) {
    if (live.has(s)) { sessions.set(s, now); due.push(s); }
    else if (now - at < 60000) due.push(s);
    else sessions.delete(s); // closed and quiet: stop flushing it (its data was flushed while live/recent, and quit flushes the rest)
  }
  // Stagger: flush every due session, but in chunks of 4 every 250ms, so 50 tasks don't flush in one burst
  // (each live/recent session still flushes about every 5s, as before).
  due.forEach((s, i) => { if (flushQueued.has(s)) return; flushQueued.add(s); setTimeout(() => { flushQueued.delete(s); flushOne(s); }, Math.floor(i / 4) * 250); }); // dedup: timers never accumulate for one session
}, 5000);
// Quitting waits (up to 3 seconds) for the last cookie write, so a sign-in made just before closing the app is kept.
let flushedForQuit = false;
app.on('before-quit', e => {
  if (flushedForQuit) return;
  e.preventDefault(); flushedForQuit = true;
  Promise.race([flush(), new Promise(r => setTimeout(r, 3000))])
    .then(() => Promise.race([camou.closeAll(), new Promise(r => setTimeout(r, 4000))]))
    .finally(() => app.quit());
});

// ---------- task profile guard: permissions and per-task network counters ----------
// Electron grants every permission a page asks for unless told otherwise. Task pages get only what a shopping page
// needs (full screen, copying to the clipboard); camera, microphone, location, notifications, USB, serial, HID, MIDI and
// the rest are refused and counted, so a site can't reach your devices through a task.
// A task profile is a persistent session stored in userData/Partitions/task-<id>.
const taskId = s => { const m = /[\\/]Partitions[\\/]task-([\w-]+)$/.exec(s.storagePath || ''); return m && m[1]; };
const ALLOW = new Set(['fullscreen', 'clipboard-sanitized-write', 'pointerLock']);
const NET = {}; // task id -> counters (this run of the app)
const netOf = id => NET[id] = NET[id] || { since: Date.now(), requests: 0, ok: 0, redirects: 0, client: 0, server: 0, limited: 0, failed: 0, cached: 0, ms: 0, timed: 0, errors: {}, lastError: null, main: null, denied: {} };
// Sensitive IPC only from the app's own top frame (bundled UI or the live site), never from a task page.
const trusted = e => {
  try {
    const f = e.senderFrame; if (!f || f.parent) return false;
    const u = f.url || '';
    return u.startsWith('file:') && u.includes('/renderer/') || u.startsWith(REMOTE_BASE);
  } catch (err) { return false; }
};
function guard(s) {
  const id = taskId(s); if (!id) return;
    s.setPermissionRequestHandler((wc, perm, cb) => { const ok = ALLOW.has(perm); if (!ok) { const n = netOf(id).denied; n[perm] = (n[perm] || 0) + 1; } cb(ok); });
    s.setPermissionCheckHandler((wc, perm) => ALLOW.has(perm));
    s.setDevicePermissionHandler(() => false);
    const started = new Map();
    s.webRequest.onSendHeaders(d => { started.set(d.id, d.timestamp); sessions.set(s, Date.now()); });
    // Main-frame Retry-After (429/503/403): the renderer must never retry before the site's own delay.
    // Only that one header is read/forwarded; cb({}) always, or the load would hang.
    // Filtered to main-frame responses (3.6.2): this hook is BLOCKING, so unfiltered every image/script/font of every
    // task waited on the shell's JS thread. Only the main frame's Retry-After is read.
    s.webRequest.onHeadersReceived({ urls: ['<all_urls>'], types: ['mainFrame'] }, (d, cb) => {
      try {
        if (d.resourceType === 'mainFrame') {
          const h = d.responseHeaders || {}, k = Object.keys(h).find(x => x.toLowerCase() === 'retry-after');
          const ra = k ? [].concat(h[k]).map(String).join(', ').slice(0, 200) : ''; // duplicates are kept (joined): the renderer takes the most conservative one
          const m = { id, url: d.url, code: d.statusCode, retryAfter: ra, at: Date.now(), webContentsId: d.webContentsId };
          netOf(id).main = { ...(netOf(id).main || {}), ...m };
          if (mainWin && !mainWin.isDestroyed()) mainWin.webContents.send('net-main', m);
        }
      } catch (err) {}
      cb({});
    });
    s.webRequest.onCompleted(d => {
      const n = netOf(id), t0 = started.get(d.id); started.delete(d.id);
      n.requests++; if (d.fromCache) n.cached++;
      const c = d.statusCode; if (c < 300) n.ok++; else if (c < 400) n.redirects++; else if (c === 429) n.limited++; else if (c < 500) n.client++; else n.server++;
      if (t0 && !d.fromCache) { n.ms += d.timestamp - t0; n.timed++; }
      if (d.resourceType === 'mainFrame') n.main = { ...(n.main && n.main.url === d.url ? n.main : {}), at: Date.now(), url: d.url, code: c, ms: t0 ? Math.round(d.timestamp - t0) : null, ip: d.ip || '', cached: !!d.fromCache };
    });
    s.webRequest.onErrorOccurred(d => {
      const n = netOf(id); started.delete(d.id);
      if (d.error === 'net::ERR_ABORTED') return; // navigations and pages cancelling their own requests
      n.requests++; n.failed++; n.errors[d.error] = (n.errors[d.error] || 0) + 1;
      n.lastError = { at: Date.now(), error: d.error, main: d.resourceType === 'mainFrame', host: (() => { try { return new URL(d.url).host; } catch (e) { return ''; } })() };
    });
}

let mainWin = null;
function createWindow() {
  const win = mainWin = new BrowserWindow({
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
  const remote = () => {
    const timer = setTimeout(() => { if (!fellBack && win.webContents.getURL() === '') { fellBack = true; local(); } }, 8000);
    win.loadURL(REMOTE + '?t=' + Date.now(), { extraHeaders: 'pragma: no-cache\n' }).catch(() => {}).finally(() => clearTimeout(timer));
  };
  // A build can ship a newer screen than the live site has yet (a new download before the site is updated): then the
  // bundled copy is used, so the screen is never older than the app it came with. Unknown/unreachable: the live site.
  liveScreenOlder().then(older => { if (older) { fellBack = true; local(); } else remote(); });
  wireWindow(win);
}
const verParts = v => String(v || '').split('.').map(n => parseInt(n, 10) || 0);
const verNewer = (a, b) => { const x = verParts(a), y = verParts(b); for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); return false; };
async function liveScreenOlder() {
  let bundled = ''; try { bundled = JSON.parse(fs.readFileSync(path.join(__dirname, 'renderer', 'version.json'), 'utf8')).renderer; } catch (e) { return false; }
  try {
    const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 3000);
    const res = await net.fetch(REMOTE_BASE + 'version.json?t=' + Date.now(), { signal: ctl.signal, cache: 'no-store' }).finally(() => clearTimeout(t));
    const live = res.ok ? (await res.json()).renderer : '';
    return !!live && verNewer(bundled, live);
  } catch (e) { return false; }
}
function wireWindow(win) {
  // If the app's own screen crashes, load it again (tasks, sessions and settings are all on disk).
  win.webContents.on('render-process-gone', (e, d) => { if (d.reason !== 'clean-exit' && !win.isDestroyed()) setTimeout(() => { if (!win.isDestroyed()) win.webContents.reload(); }, 1000); });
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
  // New tabs open inside the same task instead of a new window. A sized pop-up (how "Sign in with ..." windows open)
  // gets a small window in the SAME task profile and keeps its link to the page that opened it, so the sign-in can
  // report back. Pop-ups never get another profile, Node access or their own pop-ups.
  wc.setWindowOpenHandler(({ url, features, disposition }) => {
    if (!/^https?:/.test(url)) return { action: 'deny' };
    if (disposition === 'new-window' && /(width|height)=/i.test(features || '')) {
      return { action: 'allow', overrideBrowserWindowOptions: { width: 520, height: 680, autoHideMenuBar: true, title: 'Sign-in window', webPreferences: { session: wc.session, nodeIntegration: false, contextIsolation: true, sandbox: true, preload: undefined } } };
    }
    wc.loadURL(url); return { action: 'deny' };
  });
  wc.on('did-create-window', w => { w.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/.test(url)) w.webContents.loadURL(url); return { action: 'deny' }; }); });
});

ipcMain.handle('clear-profile', async (e, id, o) => { if (!trusted(e)) return false;
  if (!/^[\w-]+$/.test(String(id))) return false;
  const s = session.fromPartition('persist:task-' + id);
  // Everything the profile holds: cookies, storage, IndexedDB, service workers, cache, saved HTTP sign-ins, compiled code,
  // DNS answers. For a deleted task (forget) also its encrypted saved session state, so nothing of it is left behind.
  await s.clearStorageData();
  await Promise.all([s.clearCache(), s.clearAuthCache(), s.clearCodeCaches({}).catch(() => {}), s.clearHostResolverCache()]);
  await s.cookies.flushStore().catch(() => {});
  await camou.clearProfile('task-' + id, !!(o && o.forget)).catch(() => {});
  if (o && o.forget) { try { fs.rmSync(snapFile(id), { force: true }); } catch (err) {} try { if (s.storagePath) fs.writeFileSync(path.join(s.storagePath, '.msm-cleared'), String(Date.now())); } catch (err) {} delete NET[id]; } // a deleted task: its saved state goes too
  return true;
});
// Profiles on disk that no saved task owns (for example the app closed during a delete's Undo window).
ipcMain.handle('profile-orphans', (e, keep) => {
  const want = new Set((keep || []).map(String)), out = new Set();
  try {
    const dir = path.join(app.getPath('userData'), 'Partitions');
    fs.readdirSync(dir).map(n => (/^task-([\w-]+)$/.exec(n) || [])[1]).filter(id => id && !want.has(id) && !fs.existsSync(path.join(dir, 'task-' + id, '.msm-cleared'))).forEach(id => out.add(id));
  } catch (err) {}
  try {
    camou.listProfiles().forEach(n => { const id = n.slice(5); if (id && !want.has(id) && !fs.existsSync(path.join(camou.profileDir(n), '.msm-cleared'))) out.add(id); });
  } catch (err) {}
  return [...out];
});
// Per-task network counters and refused permissions.
ipcMain.handle('net-stats', () => NET);
// Isolation check, read-only: each task's storage folder, cookie count, and cookies that are byte-for-byte the same in
// two tasks (usually the same cookie file imported into both, which makes a site see one signed-in session).
ipcMain.handle('isolation-report', async (e, ids) => {
  const crypto = require('crypto'), out = [], seen = new Map();
  for (const id of (ids || []).filter(okId).slice(0, 500)) {
    const key = 'task-' + id;
    const useCamou = !!camou.sessionInfo(key) || (camou.hasProfile(key) && !fs.existsSync(path.join(app.getPath('userData'), 'Partitions', key)));
    let list = [], pathInfo = '', persistent = true;
    if (useCamou) {
      pathInfo = camou.profileDir(key); persistent = true;
      list = (await camou.cookiesOf(key).catch(() => null)) || [];
    } else {
      const s = session.fromPartition('persist:task-' + id);
      try { list = await s.cookies.get({}); } catch (err) {}
      pathInfo = s.storagePath || ''; persistent = s.isPersistent();
    }
    out.push({ id, path: pathInfo, persistent, cookies: list.length });
    for (const c of list) {
      if (!c.value || c.value.length < 8) continue; // short values (flags like "1" or "true") are the same everywhere
      const k = crypto.createHash('sha256').update(c.domain + '\u0000' + c.name + '\u0000' + c.value).digest('hex');
      if (!seen.has(k)) seen.set(k, { domain: c.domain, name: c.name, ids: new Set() });
      seen.get(k).ids.add(id);
    }
  }
  const shared = [...seen.values()].filter(x => x.ids.size > 1).map(x => ({ domain: x.domain, name: x.name, ids: [...x.ids] }));
  return { tasks: out, shared };
});

// Tasks are saved atomically: write a temporary file, keep the last good copy as tasks.json.bak, then rename.
// A crash or power cut mid-save therefore never leaves a half-written tasks.json.
const parses = f => { try { JSON.parse(fs.readFileSync(f, 'utf8')); return true; } catch (e) { return false; } };
ipcMain.handle('store-load', () => {
  for (const f of [storeFile(), storeFile() + '.bak']) { try { const t = fs.readFileSync(f, 'utf8'); JSON.parse(t); return t; } catch (e) {} }
  return null;
});
// Never throws: false means "not saved" (the renderer keeps the state dirty and tries again).
function writeStore(e, text) {
  const f = storeFile(), tmp = f + '.tmp';
  try {
    if (!trusted(e)) return false;
    if (typeof text !== 'string' || text.length >= 2e6) return false;
    try { JSON.parse(text); } catch (err) { return false; } // never write something that can't be read back
    fs.writeFileSync(tmp, text);
    if (fs.existsSync(f) && parses(f)) fs.copyFileSync(f, f + '.bak');
    fs.renameSync(tmp, f);
    return true;
  } catch (err) {
    try { fs.rmSync(tmp, { force: true }); } catch (e2) {}
    return false;
  }
}
ipcMain.handle('store-save', writeStore);
// Synchronous variant for critical saves / page hide / unload, where an async invoke might not land before quit.
// Always answers: a handler that throws without setting returnValue would leave the renderer's sendSync hanging.
ipcMain.on('store-save-sync', (e, text) => { let ok = false; try { ok = writeStore(e, text); } catch (err) { ok = false; } e.returnValue = ok; });
// ---------- solve window: one task's live page in its own window (for a second monitor) ----------
// It shows a live picture of the task's own page and passes your mouse and keyboard to that page, so you solve the check
// (or press the button) yourself, in the task's own browser and session. Nothing is answered or clicked for you.
let pop = null, popGuest = null, popLast = 0, popTimer = null, popCamou = null, popMeta = null, popVp = null, popCamouTimer = null, popCamouBusy = false;
const popSend = (ch, ...a) => { if (pop && !pop.isDestroyed()) pop.webContents.send(ch, ...a); };
const toMain = c => { if (mainWin && !mainWin.isDestroyed()) mainWin.webContents.send('solve-cmd', c); };
function popFrame(img) {
  const now = Date.now(); if (now - popLast < 50) { clearTimeout(popTimer); popTimer = setTimeout(() => popGuest && popGuest.capturePage().then(popFrame).catch(() => {}), 60); return; }
  popLast = now; if (img.isEmpty()) return;
  popSend('solve-frame', img.toJPEG(82), img.getSize());
}
function popCamouLoop() {
  clearTimeout(popCamouTimer); popCamouTimer = null;
  if (!pop || pop.isDestroyed() || !popCamou || popCamouBusy) return;
  const key = popCamou; popCamouBusy = true;
  camou.frame(key, false).then(r => {
    popCamouBusy = false;
    if (!pop || pop.isDestroyed() || popCamou !== key) return;
    if (r && r.dataUrl) {
      popVp = { w: r.w, h: r.h };
      popSend('solve-frame', Buffer.from(r.dataUrl.split(',')[1] || '', 'base64'), { width: r.w, height: r.h });
    }
    if (popCamou === key) popCamouTimer = setTimeout(popCamouLoop, 140);
  }).catch(() => { popCamouBusy = false; if (popCamou === key) popCamouTimer = setTimeout(popCamouLoop, 400); });
}
function popDetach() {
  if (popGuest && !popGuest.isDestroyed()) { try { popGuest.endFrameSubscription(); } catch (e) {} }
  popGuest = null; clearTimeout(popCamouTimer); popCamouTimer = null; popCamou = null; popVp = null; popCamouBusy = false;
}
ipcMain.handle('solve-pop', (e, on) => {
  if (!on) { if (pop && !pop.isDestroyed()) pop.close(); return false; }
  if (pop && !pop.isDestroyed()) { pop.show(); pop.focus(); return true; }
  pop = new BrowserWindow({ width: 1100, height: 820, minWidth: 480, minHeight: 400, title: 'Solve - Multi-site Monitor', backgroundColor: '#0b0c0f', autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'popout-preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true } });
  pop.loadFile(path.join(__dirname, 'popout.html'));
  pop.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  pop.webContents.on('will-navigate', ev => ev.preventDefault());
  pop.on('closed', () => { popDetach(); pop = null; toMain({ cmd: 'closed' }); });
  return true;
});
ipcMain.handle('solve-show', (e, wcId, meta) => {
  if (!pop || pop.isDestroyed()) return false;
  popMeta = meta || {};
  const camouKey = typeof wcId === 'string' && wcId.startsWith('camou:') ? wcId.slice(6) : null;
  if (camouKey) {
    if (popCamou !== camouKey || popGuest) {
      popDetach(); popCamou = camouKey; popMeta = meta || {};
      popSend('solve-frame', null, null);
      popCamouLoop();
    }
    popSend('solve-meta', meta || {});
    return true;
  }
  const g = wcId != null ? webContents.fromId(wcId) : null;
  if (g !== popGuest || popCamou) {
    popDetach();
    if (g && g.getType() === 'webview') { popGuest = g; try { g.beginFrameSubscription(false, popFrame); } catch (err) {} g.capturePage().then(popFrame).catch(() => {}); g.invalidate(); }
    else popSend('solve-frame', null, null);
  }
  popSend('solve-meta', meta || {});
  return true;
});
// Your input in the solve window goes to the task's page. Copy, paste and select all use the page's own commands.
ipcMain.on('solve-input', (e, ev) => {
  if (!ev || typeof ev.type !== 'string') return;
  if (popCamou) {
    const key = popCamou, c = { ...ev };
    if (['mouseDown', 'mouseUp', 'mouseMove', 'mouseWheel'].includes(c.type) && popVp && popMeta && popMeta.w && popMeta.h) {
      c.x = (c.x || 0) * popVp.w / popMeta.w; c.y = (c.y || 0) * popVp.h / popMeta.h;
    }
    if (c.type === 'edit') camou.edit(key, c.what).catch(() => {}); else camou.input(key, c).catch(() => {});
    return;
  }
  if (!popGuest || popGuest.isDestroyed()) return;
  if (ev.type === 'edit') { const f = { copy: 'copy', paste: 'paste', cut: 'cut', selectAll: 'selectAll', undo: 'undo' }[ev.what]; if (f) popGuest[f](); return; }
  if (!/^(mouseDown|mouseUp|mouseMove|mouseWheel|keyDown|keyUp|char)$/.test(ev.type)) return;
  try { popGuest.sendInputEvent(ev); } catch (err) {}
  if (ev.type !== 'mouseMove') setTimeout(() => popGuest && popGuest.capturePage().then(popFrame).catch(() => {}), 120);
});
ipcMain.on('solve-cmd', (e, c) => toMain(c));

ipcMain.handle('app-version', () => require('./package.json').version);

// ---------- CamouBrowser engine (Camoucat): one persistent profile per task, driven in the main process ----------
// The renderer opens a task's CamouBrowser page ("task-<id>"), gets live frames and events from it, and sends its
// mouse and keyboard input back. Only the shell talks to the launcher; the UI treats it like its task webview.
// 3.6.0: the built-in browser is the default engine. CamouBrowser runs only when you pick it in Settings → Browser engine
// (opts.engine === 'camou'). The shell enforces this so an older screen from the update site, which picked CamouBrowser
// automatically whenever it was installed, can't fall back to it either.
const savedEngine = () => { for (const f of [storeFile(), storeFile() + '.bak']) { try { return String(JSON.parse(fs.readFileSync(f, 'utf8'))?.opts?.engine || ''); } catch (e) {} } return ''; };
ipcMain.handle('camou-info', async () => ({ ...(await camou.info()), forced: process.env.MSM_ENGINE || (savedEngine() === 'camou' ? '' : 'electron') }));
ipcMain.handle('camou-open', async (e, p) => {
  const key = String((p && p.key) || '');
  if (!/^task-[\w-]+$/.test(key) || key.length > 90) return { ok: false, error: 'bad task key' };
  return camou.open(key, { url: String((p && p.url) || ''), os: (p && p.os) || undefined, headless: p && p.headless !== false, locale: (p && p.locale) || undefined }).catch(err => ({ ok: false, error: String(err.message || err) }));
});
ipcMain.handle('camou-close', (e, key) => camou.close(String(key)).catch(() => false));
ipcMain.handle('camou-call', (e, key, method, args) => {
  if (!/^task-[\w-]+$/.test(String(key)) || !['eval', 'loadURL', 'reload', 'goBack', 'goForward', 'stop', 'getURL', 'title', 'cookies', 'clearCookies', 'contextAt', 'userAgent'].includes(method)) return null;
  return camou.call(String(key), method, args).catch(() => null);
});
ipcMain.handle('camou-frame', (e, key, png) => camou.frame(String(key), !!png).catch(() => null));
ipcMain.handle('camou-shot', (e, key) => camou.frame(String(key), true).catch(() => null));
ipcMain.handle('camou-input', (e, key, ev) => { camou.input(String(key), ev).catch(() => {}); return true; });
ipcMain.handle('camou-edit', (e, key, what) => { camou.edit(String(key), String(what)).catch(() => {}); return true; });
ipcMain.handle('camou-cookies-add', (e, key, list) => camou.addCookies(String(key), list).catch(() => ({ ok: 0, failed: 0 })));

// Import cookies the user supplies (from a browser export) into one task's profile.
ipcMain.handle('cookies-import', async (e, id, list) => { if (!trusted(e)) return { ok: 0, failed: 0 };
  if (!/^[\w-]+$/.test(String(id)) || !Array.isArray(list) || list.length > 5000) return { ok: 0, failed: 0 };
  const key = 'task-' + id;
  const camouTask = camou.sessionInfo(key) || (camou.hasProfile(key) && !fs.existsSync(path.join(app.getPath('userData'), 'Partitions', key)));
  if (camouTask) {
    if (camou.sessionInfo(key)) return camou.addCookies(key, list);
    // Profile is closed: keep them until its CamouBrowser profile next opens.
    try {
      const dir = camou.profileDir(key), f = path.join(dir, '.msm-pending-cookies.json');
      fs.mkdirSync(dir, { recursive: true });
      let prev = []; try { prev = JSON.parse(fs.readFileSync(f, 'utf8')); } catch (err) {}
      fs.writeFileSync(f, JSON.stringify([...(Array.isArray(prev) ? prev : []), ...list]));
      return { ok: list.length, failed: 0 };
    } catch (err) { return { ok: 0, failed: list.length }; }
  }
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
ipcMain.handle('session-save', async (e, id) => { if (!trusted(e)) return { ok: false };
  try {
    if (!okId(id) || !(await safeStorage.isAsyncEncryptionAvailable())) return { ok: false };
    const key = 'task-' + id;
    const cookies = camou.sessionInfo(key) ? ((await camou.cookiesOf(key)) || []) : await session.fromPartition('persist:task-' + id).cookies.get({});
    fs.mkdirSync(path.dirname(snapFile(id)), { recursive: true });
    fs.writeFileSync(snapFile(id), await safeStorage.encryptStringAsync(JSON.stringify({ at: Date.now(), cookies })));
    return { ok: true, count: cookies.length, at: Date.now() };
  } catch (err) { return { ok: false }; }
});
ipcMain.handle('session-restore', async (e, id) => { if (!trusted(e)) return { ok: false };
  try {
    if (!okId(id) || !fs.existsSync(snapFile(id))) return { ok: false };
    const { result } = await safeStorage.decryptStringAsync(fs.readFileSync(snapFile(id)));
    const snap = JSON.parse(result), now = Date.now() / 1000;
    const list = (snap.cookies || []).filter(c => !c.expirationDate || c.expirationDate > now);
    const key = 'task-' + id;
    const camouTask = camou.sessionInfo(key) || (camou.hasProfile(key) && !fs.existsSync(path.join(app.getPath('userData'), 'Partitions', key)));
    if (camouTask) {
      let r;
      if (camou.sessionInfo(key)) r = await camou.addCookies(key, list);
      else { try { const dir = camou.profileDir(key), f = path.join(dir, '.msm-pending-cookies.json'); fs.mkdirSync(dir, { recursive: true }); let prev = []; try { prev = JSON.parse(fs.readFileSync(f, 'utf8')); } catch (err) {} fs.writeFileSync(f, JSON.stringify([...(Array.isArray(prev) ? prev : []), ...list])); r = { ok: list.length, failed: 0 }; } catch (err) { r = { ok: 0, failed: list.length }; } }
      return { ok: true, count: r.ok, failed: r.failed, expired: (snap.cookies || []).length - list.length, at: snap.at };
    }
    const r = await setCookies(session.fromPartition('persist:task-' + id), list);
    return { ok: true, count: r.ok, failed: r.failed, expired: (snap.cookies || []).length - list.length, at: snap.at };
  } catch (err) { return { ok: false }; }
});
ipcMain.handle('session-info', (e, id) => {
  try { if (!okId(id) || !fs.existsSync(snapFile(id))) return null; return { at: fs.statSync(snapFile(id)).mtimeMs }; } catch (err) { return null; }
});
ipcMain.handle('session-delete', (e, id) => { if (!trusted(e)) return false; try { if (okId(id)) fs.rmSync(snapFile(id), { force: true }); return true; } catch (err) { return false; } });

// Encrypted storage for checkout profiles (addresses, card details without CVV).
// Encrypted with the operating system's keychain via safeStorage; never leaves this computer.
const walletFile = () => path.join(app.getPath('userData'), 'wallet.bin');
ipcMain.handle('secure-load', async e => { if (!trusted(e)) return null;
  try {
    if (!fs.existsSync(walletFile()) || !(await safeStorage.isAsyncEncryptionAvailable())) return null;
    const { result, shouldReEncrypt } = await safeStorage.decryptStringAsync(fs.readFileSync(walletFile()));
    if (shouldReEncrypt) fs.writeFileSync(walletFile(), await safeStorage.encryptStringAsync(result));
    return result;
  } catch (e) { return null; }
});
ipcMain.handle('secure-save', async (e, text) => { if (!trusted(e)) return false;
  try {
    if (typeof text !== 'string' || text.length > 1e6) return false;
    if (!(await safeStorage.isAsyncEncryptionAvailable())) return false;
    fs.writeFileSync(walletFile(), await safeStorage.encryptStringAsync(text));
    return true;
  } catch (e) { return false; }
});

ipcMain.handle('profile-info', async (e, id) => {
  if (!/^[\w-]+$/.test(String(id))) return null;
  const key = 'task-' + id;
  if (camou.sessionInfo(key) || (camou.hasProfile(key) && !fs.existsSync(path.join(app.getPath('userData'), 'Partitions', key)))) {
    const list = (await camou.cookiesOf(key).catch(() => null)) || [];
    return { cookies: list.length };
  }
  const cookies = await session.fromPartition('persist:task-' + id).cookies.get({});
  return { cookies: cookies.length };
});

// ---------- app-wide proxy (one setting for every task; no per-task exits, no rotation) ----------
// Saved encrypted in userData/proxy.bin (it can hold a password). Applied to every task profile,
// not to the app's own UI. Changing it never closes a task or signs it out: new requests use the new route.
let proxy = { on: false };
let proxyStatus = { state: 'off', at: 0, msg: '' };
const proxyFile = () => path.join(app.getPath('userData'), 'proxy.bin');
const TEST_URL = process.env.MSM_PROXY_TEST_URL || 'https://www.gstatic.com/generate_204';
function proxyRules(p) {
  const scheme = { http: 'http', https: 'https', socks5: 'socks5' }[p.type] || 'http';
  return { proxyRules: `${scheme}://${p.host}:${+p.port}` + (p.fallback ? ',direct://' : ''), proxyBypassRules: String(p.bypass || '').trim() || '<local>' };
}
const isTaskSession = s => s !== session.defaultSession;
async function applyProxy(s) { await s.setProxy(proxy.on && proxy.host ? proxyRules(proxy) : { mode: 'direct' }); }
async function applyAll() { await Promise.all([...allSessions].filter(isTaskSession).map(s => applyProxy(s).catch(() => {}))); } // closed task sessions keep the proxy setting for when they reopen
function checkProxy(p) {
  const errs = [];
  if (!['http', 'https', 'socks5'].includes(p.type)) errs.push('Pick HTTP, HTTPS or SOCKS5.');
  if (!/^[a-z0-9.-]+$|^\[[0-9a-f:]+\]$/i.test(String(p.host || ''))) errs.push('Type the proxy address, like proxy.example.com or 192.168.1.10.');
  if (!(+p.port >= 1 && +p.port <= 65535)) errs.push('The port must be a number from 1 to 65535.');
  if (p.type === 'socks5' && (p.user || p.pass)) errs.push('SOCKS5 with a username and password is not supported by the browser engine. Use an HTTP or HTTPS proxy for sign-in, or a SOCKS5 proxy without one.');
  return errs;
}
// Proxy sign-in for task pages (HTTP/HTTPS proxies).
app.on('login', (e, wc, details, auth, cb) => {
  if (!auth.isProxy || !proxy.on || !proxy.user) return;
  e.preventDefault(); cb(proxy.user, proxy.pass || '');
});
const readProxy = async () => {
  try {
    if (!fs.existsSync(proxyFile()) || !(await safeStorage.isAsyncEncryptionAvailable())) return;
    const { result } = await safeStorage.decryptStringAsync(fs.readFileSync(proxyFile()));
    proxy = JSON.parse(result) || { on: false };
    if (proxy.on) proxyStatus = { state: 'unknown', at: 0, msg: 'Not tested yet' };
  } catch (e) {}
};
const pub = () => ({ on: !!proxy.on, type: proxy.type || 'http', host: proxy.host || '', port: proxy.port || '', user: proxy.user || '', hasPass: !!proxy.pass, bypass: proxy.bypass || '', fallback: !!proxy.fallback });
ipcMain.handle('proxy-get', () => ({ config: pub(), status: proxyStatus }));
ipcMain.handle('proxy-set', async (e, c) => { if (!trusted(e)) return { ok: false, errors: ['Not allowed from this page.'] };
  try {
    const next = { on: !!c.on, type: String(c.type || 'http'), host: String(c.host || '').trim(), port: +c.port || '', user: String(c.user || '').trim(), bypass: String(c.bypass || '').slice(0, 500), fallback: !!c.fallback };
    next.pass = c.pass === undefined ? (next.user ? proxy.pass : '') : String(c.pass); // undefined = keep the saved password
    if (next.on || next.host) { const errs = checkProxy(next); if (errs.length) return { ok: false, errors: errs }; }
    if (!(await safeStorage.isAsyncEncryptionAvailable())) return { ok: false, errors: ['Secure storage is not available on this computer, so the proxy was not saved.'] };
    fs.writeFileSync(proxyFile(), await safeStorage.encryptStringAsync(JSON.stringify(next)));
    const changed = next.on !== proxy.on || next.type !== proxy.type || next.host !== proxy.host || +next.port !== +proxy.port || next.user !== proxy.user || next.pass !== proxy.pass;
    proxy = next; await applyAll();
    // CamouBrowser takes its route at launch, so its open task pages relaunch to use the new proxy.
    if (changed && camou.openKeys().length) camou.relaunchAll().catch(() => {});
    proxyStatus = proxy.on ? { state: 'unknown', at: Date.now(), msg: 'Saved. Not tested yet.' } : { state: 'off', at: Date.now(), msg: 'Direct connection' };
    return { ok: true, config: pub(), status: proxyStatus };
  } catch (err) { return { ok: false, errors: ['Could not save: ' + err.message] }; }
});
const PROXY_ERR = {
  ERR_PROXY_CONNECTION_FAILED: "Couldn't connect to the proxy. Check the address and port, and that it's running.",
  ERR_TUNNEL_CONNECTION_FAILED: 'The proxy refused to open the connection (it may not allow this site, or it needs a sign-in).',
  ERR_PROXY_AUTH_UNSUPPORTED: "The proxy asked for a kind of sign-in the app can't do.",
  ERR_PROXY_AUTH_REQUESTED: 'The proxy needs a username and password.',
  ERR_SOCKS_CONNECTION_FAILED: "Couldn't connect through the SOCKS5 proxy.",
  ERR_SOCKS_CONNECTION_HOST_UNREACHABLE: 'The SOCKS5 proxy could not reach the site.',
  ERR_NAME_NOT_RESOLVED: "The proxy's address (or the test site) could not be found.",
  ERR_CONNECTION_REFUSED: 'The connection was refused. Check the port.',
  ERR_CONNECTION_TIMED_OUT: 'The proxy did not answer in time.',
  ERR_TIMED_OUT: 'The proxy did not answer in time.',
  ERR_TOO_MANY_RETRIES: 'The proxy rejected the username or password.',
  ERR_PROXY_CERTIFICATE_INVALID: "The HTTPS proxy's certificate isn't valid."
};
// Test a configuration (the saved one when none is given) in a throwaway session, without the direct fallback.
async function testProxy(c) {
  const p = c ? { ...c, pass: c.pass === undefined ? proxy.pass : c.pass } : proxy;
  const errs = checkProxy(p); if (errs.length) return { ok: false, msg: errs.join(' ') };
  const s = session.fromPartition('proxytest-' + Date.now());
  await s.setProxy({ ...proxyRules({ ...p, fallback: false }), proxyBypassRules: String(p.bypass || '').trim() || '<local>' });
  const t0 = Date.now();
  return await new Promise(res => {
    let fin = false; const end = r => { if (fin) return; fin = true; clearTimeout(to); res({ ...r, ms: Date.now() - t0 }); };
    const req = net.request({ url: TEST_URL, session: s, useSessionCookies: false });
    const to = setTimeout(() => { try { req.abort(); } catch (e) {} end({ ok: false, msg: 'The proxy did not answer within 15 seconds.' }); }, 15000);
    let tried = false; // answer the sign-in once; a second ask means the login was wrong
    req.on('login', (auth, cb) => { if (auth.isProxy && p.user && !tried) { tried = true; cb(p.user, p.pass || ''); } else cb(); });
    req.on('response', r => { r.on('data', () => {}); r.on('end', () => {}); end(r.statusCode === 407 ? { ok: false, msg: 'The proxy rejected the username or password (407).' } : { ok: r.statusCode < 500, code: r.statusCode, msg: r.statusCode < 500 ? 'Connected through the proxy.' : `The proxy answered with an error (${r.statusCode}).` }); });
    req.on('error', err => { const code = (String(err.message).match(/ERR_[A-Z_]+/) || [''])[0]; end({ ok: false, code, msg: PROXY_ERR[code] || 'Connection failed: ' + err.message }); });
    req.end();
  }).finally(() => { sessions.delete(s); allSessions.delete(s); }); // throwaway proxy-test session: no registry leak
}
ipcMain.handle('proxy-test', async (e, c) => {
  const r = await testProxy(c).catch(err => ({ ok: false, msg: err.message }));
  if (!c || (proxy.on && c.host === proxy.host && +c.port === +proxy.port && c.type === proxy.type)) proxyStatus = { state: r.ok ? 'ok' : 'fail', at: Date.now(), msg: r.ok ? `Connected (${r.ms} ms)` : r.msg };
  return r;
});
// Health check every 5 minutes while the proxy is on.
setInterval(async () => { if (!proxy.on) return; const r = await testProxy().catch(() => ({ ok: false, msg: 'check failed' })); proxyStatus = { state: r.ok ? 'ok' : 'fail', at: Date.now(), msg: r.ok ? `Connected (${r.ms} ms)` : r.msg }; }, 300000);

// ---------- CamouBrowser engine wiring ----------
function camouProxyCfg() {
  if (!proxy.on || !proxy.host) return null;
  const scheme = { http: 'http', https: 'https', socks5: 'socks5' }[proxy.type] || 'http';
  const p = { server: `${scheme}://${proxy.host}:${+proxy.port}` };
  if (proxy.user) { p.username = proxy.user; p.password = proxy.pass || ''; }
  return p;
}
function camouNet(id, ev) {
  if (!id || !ev) return;
  const n = netOf(id);
  if (ev.kind === 'response') {
    n.requests++; const c = ev.status;
    if (c < 300) n.ok++; else if (c < 400) n.redirects++; else if (c === 429) n.limited++; else if (c < 500) n.client++; else n.server++;
    if (ev.ms != null) { n.ms += ev.ms; n.timed++; }
    if (ev.main) n.main = { at: Date.now(), url: ev.url || '', code: c, retryAfter: ev.retryAfter || '', ms: ev.ms != null ? Math.round(ev.ms) : null, ip: '', cached: false };
  } else if (ev.kind === 'failed') {
    n.requests++; n.failed++; n.errors[ev.error] = (n.errors[ev.error] || 0) + 1;
    n.lastError = { at: Date.now(), error: ev.error, main: !!ev.main, host: '' };
  }
}
camou.configure({
  profileRoot: path.join(app.getPath('userData'), 'camou', 'profiles'),
  proxyOf: camouProxyCfg,
  onNet: camouNet,
  clipboard: () => { try { return require('electron').clipboard.readText(); } catch (e) { return ''; } },
  onEvent: (key, type, detail) => { if (mainWin && !mainWin.isDestroyed()) mainWin.webContents.send('camou-event', { key, type, detail }); }
});

app.whenReady().then(async () => {
  await readProxy(); await applyAll();
  createWindow();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
