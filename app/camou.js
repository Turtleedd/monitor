// CamouBrowser engine for the monitor's task pages.
// Uses the public Camoucat launcher (the npm `camoucat` package, from camoubrowser.com) as a black box:
// one persistent Camoucat (anti-detect Firefox) profile per task, driven through Playwright.
// The renderer shows each page as live frames and sends mouse/keyboard input back, so the rest of the
// app (reading prices, holds, solve panel, sessions) works the same as with the built-in webviews.
const path = require('path');
const fs = require('fs');
const { execFile } = require('child_process');

let modP = null;
const loadMod = () => (modP || (modP = import('camoucat')));

let cfg = { profileRoot: '', proxyOf: () => null, onEvent: () => {}, onNet: () => {}, clipboard: () => '' };
function configure(c) { Object.assign(cfg, c); }

const S = new Map(); // key ("task-<id>") -> session
let genSeq = 0;

// Limit how many Camoucat browsers start at the same moment.
let starting = 0; const slotWait = [];
async function slot(fn) {
  if (starting >= 4) await new Promise(r => slotWait.push(r));
  starting++;
  try { return await fn(); } finally { starting--; const n = slotWait.shift(); if (n) n(); }
}

function info() {
  return new Promise(resolve => {
    let cli;
    try { cli = path.join(path.dirname(require.resolve('camoucat/package.json')), 'cli.js'); }
    catch (e) { resolve({ available: false, installed: false, version: '', error: 'camoucat package not found' }); return; }
    execFile(process.execPath, [cli, 'version'], { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, timeout: 12000, windowsHide: true }, (err, out, errOut) => {
      const text = String(out || '') + String(errOut || '');
      const yes = /Installed\s+Yes/i.test(text);
      const m = /Current browser\s+(.+)/.exec(text);
      resolve({ available: true, installed: yes, version: m ? m[1].trim() : '', error: yes ? '' : 'CamouBrowser build not downloaded yet (run: npx camoucat fetch)' });
    });
  });
}

// ---------- errors ----------
function navError(text) {
  const s = String(text || '');
  if (/NS_ERROR_UNKNOWN_HOST|NS_ERROR_NAME_NOT_RESOLVED|name not resolved|ERR_NAME_NOT_RESOLVED/i.test(s)) return { code: -105, name: 'ERR_NAME_NOT_RESOLVED' };
  if (/NS_ERROR_PROXY_CONNECTION_REFUSED|NS_ERROR_UNKNOWN_PROXY_HOST/i.test(s)) return { code: -130, name: 'ERR_PROXY_CONNECTION_FAILED' };
  if (/NS_ERROR_CONNECTION_REFUSED|ERR_CONNECTION_REFUSED|interrupted by another navigation/i.test(s)) return { code: -102, name: 'ERR_CONNECTION_REFUSED' };
  if (/NS_ERROR_NET_TIMEOUT|Timeout|ERR_TIMED_OUT/i.test(s)) return { code: -7, name: 'ERR_TIMED_OUT' };
  if (/NS_ERROR_NET_RESET|NS_ERROR_NET_INTERRUPT|ERR_CONNECTION_RESET/i.test(s)) return { code: -101, name: 'ERR_CONNECTION_RESET' };
  if (/NS_ERROR_ABORT|ERR_ABORTED/i.test(s)) return { code: -3, name: 'ERR_ABORTED' };
  if (/NS_ERROR_SSL|SSL|CERT/i.test(s)) return { code: -113, name: 'ERR_SSL_PROTOCOL_ERROR' };
  if (/NS_ERROR_NET_EMPTY_RESPONSE|NS_ERROR_DNS/i.test(s)) return { code: -324, name: 'ERR_EMPTY_RESPONSE' };
  return { code: -2, name: 'ERR_FAILED' };
}

function emit(s, type, detail) { try { cfg.onEvent(s.key, type, detail || {}); } catch (e) {} }

function emitFail(s, code, name, url) {
  if (s.failedFlag) return;
  s.failedFlag = true;
  emit(s, 'did-fail-load', { isMainFrame: true, errorCode: code, errorDescription: name, validatedURL: url || s.liveUrl || '', url: url || s.liveUrl || '' });
  if (!s.stopSent) { s.stopSent = true; emit(s, 'did-stop-loading', {}); }
}

// Runs inside the task page: same check as pane-preload.js (CAPTCHA / robot check / sign-in form).
function STATUS_FN() {
  const CAP_FRAMES = [
    [/recaptcha\/(api2|enterprise)\/(anchor|bframe)|recaptcha\.net/i, 'reCAPTCHA'],
    [/hcaptcha\.com/i, 'hCaptcha'],
    [/challenges\.cloudflare\.com/i, 'Cloudflare check'],
    [/arkoselabs\.com|funcaptcha\.com/i, 'puzzle check'],
    [/captcha-delivery\.com/i, 'robot check']
  ];
  const CAP_SEL = '#challenge-form,#challenge-running,#cf-challenge-running,.cf-turnstile,#px-captcha,' +
    '.h-captcha:not([data-size=invisible]),.g-recaptcha:not([data-size=invisible]),#captcha-container';
  const TITLE_RE = /just a moment|attention required|are you a (robot|human)|verify you are human|bot (check|verification)|captcha|security check|human verification/i;
  const TEXT_RE = /verify (that )?you('| a)re (a )?human|are you a robot|i'?m not a robot|press (&|and) hold|unusual traffic from your|confirm you('| a)re not a robot|complete the security check|checking if the site connection is secure|checking your browser|prove you('| a)re human/i;
  const visible = el => { const r = el.getBoundingClientRect(); return r.width > 30 && r.height > 20 && getComputedStyle(el).visibility !== 'hidden'; };
  function captcha() {
    for (const f of document.querySelectorAll('iframe[src]')) {
      if (/size=invisible/.test(f.src) || !visible(f)) continue;
      for (const [re, name] of CAP_FRAMES) if (re.test(f.src)) return name;
    }
    if (TITLE_RE.test(document.title)) return 'robot check';
    const el = document.querySelector(CAP_SEL);
    if (el && visible(el)) return 'CAPTCHA';
    const text = (document.body && document.body.innerText || '').slice(0, 20000);
    if (TEXT_RE.test(text)) return '"are you a robot" check';
    return '';
  }
  const signin = () => [...document.querySelectorAll('input[type=password]')].some(visible);
  return { captcha: captcha(), signin: signin() };
}

// Runs inside the task page on right-click: link under the pointer, selected text, editable field.
function CTX_FN(x, y) {
  let a = null; try { const el = document.elementFromPoint(x, y); a = el && el.closest('a[href]'); } catch (e) {}
  const sel = '';
  let selectionText = ''; try { selectionText = String(window.getSelection ? window.getSelection() : sel); } catch (e) {}
  const ae = document.activeElement;
  const isEditable = !!(ae && (ae.tagName === 'INPUT' || ae.tagName === 'TEXTAREA' || ae.isContentEditable));
  return { linkURL: a && /^https?:/i.test(a.href) ? a.href : '', linkText: a ? String(a.innerText || a.getAttribute('aria-label') || '').trim().slice(0, 300) : '', selectionText, isEditable };
}

function updateVp(s) {
  if (!s.page || s.page.isClosed()) return Promise.resolve();
  return s.page.evaluate(() => ({ w: innerWidth || 1280, h: innerHeight || 800 })).then(v => { if (v && v.w) { s.vp = v; s.vpAt = Date.now(); } }).catch(() => {});
}

async function checkStatus(s) {
  if (!s.page || s.page.isClosed()) return;
  let msg = null; try { msg = await s.page.evaluate(STATUS_FN); } catch (e) { return; }
  if (!msg) return;
  const key = JSON.stringify(msg), now = Date.now();
  if (s.stKey !== key || msg.captcha || now - s.stSent > 15000) {
    s.stKey = key; s.stSent = now;
    emit(s, 'ipc-message', { channel: 'status', args: [msg] });
  }
}

function hookPage(s, page) {
  if (page.__msmHooked) return; page.__msmHooked = true;
  const active = () => s.page === page;
  page.on('request', r => {
    let nav = false; try { nav = r.isNavigationRequest() && r.frame() === page.mainFrame(); } catch (e) {}
    s.reqStart.set(r, Date.now());
    if (nav && active()) {
      s.failedFlag = false; s.stopSent = false; s.lastCode = 0; s.lastRetryAfter = ''; s.navAt = Date.now();
      emit(s, 'did-start-navigation', { url: r.url(), isMainFrame: true, isInPlace: false });
      emit(s, 'did-start-loading', {});
    }
  });
  page.on('response', r => {
    let req; try { req = r.request(); } catch (e) { return; }
    let nav = false; try { nav = req.isNavigationRequest() && req.frame() === page.mainFrame(); } catch (e) {}
    const t0 = s.reqStart.get(req); s.reqStart.delete(req);
    const ms = t0 ? Date.now() - t0 : null;
    let ra = ''; try { ra = String((r.headers() || {})['retry-after'] || '').slice(0, 100); } catch (e) {}
    try { cfg.onNet(s.key.replace(/^task-/, ''), { kind: 'response', status: r.status(), main: nav, ms, url: r.url(), retryAfter: ra }); } catch (e) {}
    if (nav && active()) { s.lastCode = r.status(); s.lastRetryAfter = ra; s.navUrl = r.url(); }
  });
  page.on('requestfailed', r => {
    let nav = false; try { nav = r.isNavigationRequest() && r.frame() === page.mainFrame(); } catch (e) {}
    const raw = (r.failure() && r.failure().errorText) || 'net::ERR_FAILED';
    const e = navError(raw);
    s.reqStart.delete(r);
    try { cfg.onNet(s.key.replace(/^task-/, ''), { kind: 'failed', error: 'net::' + e.name, main: nav }); } catch (err) {}
    if (nav && active()) emitFail(s, e.code, e.name, r.url());
  });
  page.on('framenavigated', f => {
    if (!active() || f !== page.mainFrame()) return;
    const u = f.url(); if (!u || u === 'about:blank') return;
    s.liveUrl = u;
    emit(s, 'did-navigate', { url: u, httpResponseCode: s.lastCode || 0, retryAfter: s.lastRetryAfter || '' });
    setTimeout(() => { checkStatus(s); updateVp(s); }, 0);
  });
  page.on('domcontentloaded', () => { if (active()) emit(s, 'dom-ready', {}); });
  page.on('load', () => {
    if (!active()) return;
    s.liveUrl = page.url();
    if (!s.stopSent) { s.stopSent = true; emit(s, 'did-stop-loading', {}); }
    checkStatus(s); updateVp(s);
  });
  page.on('crash', () => { if (active()) { emit(s, 'render-process-gone', { details: { reason: 'crashed' } }); emit(s, 'crashed', {}); } });
  page.on('close', () => {
    if (s.page !== page || s.closed) return;
    const other = s.ctx.pages().find(p => p !== page && !p.isClosed());
    if (other) {
      s.page = other; hookPage(s, other); s.liveUrl = other.url(); s.lastCode = 0; s.lastRetryAfter = '';
      emit(s, 'did-navigate', { url: other.url(), httpResponseCode: 0, retryAfter: '' });
      emit(s, 'did-stop-loading', {});
    }
  });
  page.on('dialog', d => { d.dismiss().catch(() => {}); });
}

async function navigate(s, url) {
  if (!s.page || s.page.isClosed()) return;
  s.navUrl = url;
  try { await s.page.goto(url, { waitUntil: 'load', timeout: 60000 }); }
  catch (e) {
    if (s.closed) return;
    const msg = String((e && e.message) || e);
    if (s.failedFlag) return; // requestfailed / did-fail-load already sent
    if (/Timeout/i.test(msg) && !/interrupted/i.test(msg)) emitFail(s, -7, 'ERR_TIMED_OUT', url);
    else if (/interrupted by another navigation/i.test(msg)) { if (!s.stopSent) emitFail(s, -102, 'ERR_CONNECTION_REFUSED', url); }
    else { const r = navError(msg); emitFail(s, r.code, r.name, url); }
  }
}

function profileDir(key) { return path.join(cfg.profileRoot, key); }
function hasProfile(key) { try { return fs.existsSync(profileDir(key)); } catch (e) { return false; } }
function listProfiles() { try { return fs.readdirSync(cfg.profileRoot).filter(n => /^task-[\w-]+$/.test(n)); } catch (e) { return []; } }

async function open(key, req) {
  await close(key);
  const s = { key, gen: ++genSeq, closed: false, ctx: null, page: null, timer: null, reqStart: new WeakMap(), liveUrl: '', lastCode: 0, failedFlag: false, stopSent: false, stKey: '', stSent: 0, vp: null, frameCache: null, frameAt: 0, capturing: false, req: { ...req } };
  S.set(key, s);
  const dir = profileDir(key);
  fs.mkdirSync(dir, { recursive: true });
  try {
    const mod = await loadMod();
    const opts = { persistent_context: true, user_data_dir: dir, headless: req.headless !== false, enable_cache: true };
    if (req.os) opts.os = req.os;
    if (req.locale) opts.locale = req.locale;
    const pr = cfg.proxyOf && cfg.proxyOf();
    if (pr) { opts.proxy = pr; opts.geoip = true; }
    const ctx = await slot(() => mod.Camoucat(opts));
    if (s.closed || S.get(key) !== s) { try { await ctx.close(); } catch (e) {} return { ok: false, closed: true }; }
    s.ctx = ctx;
    ctx.on('page', p => {
      if (s.closed) return;
      hookPage(s, p);
      if (p === s.page) return;
      if (p.url() && p.url() !== 'about:blank') {
        s.page = p; s.liveUrl = p.url(); s.lastCode = 0; s.lastRetryAfter = ''; s.failedFlag = false; s.stopSent = false;
        emit(s, 'did-start-navigation', { url: p.url(), isMainFrame: true, isInPlace: false });
        emit(s, 'did-start-loading', {});
      } else s.page = p;
    });
    const page = ctx.pages()[0] || await ctx.newPage();
    s.page = page; hookPage(s, page);
    s.liveUrl = page.url() === 'about:blank' ? '' : page.url();
    // Cookies the user imported while this profile was closed.
    try {
      const pend = path.join(dir, '.msm-pending-cookies.json');
      if (fs.existsSync(pend)) {
        const list = JSON.parse(fs.readFileSync(pend, 'utf8'));
        await addCookies(key, list);
        try { fs.rmSync(pend, { force: true }); } catch (e) {}
      }
    } catch (e) {}
    s.timer = setInterval(async () => {
      if (s.closed || !s.page || s.page.isClosed()) return;
      try { await checkStatus(s); } catch (e) {}
      try {
        const u = s.page.url();
        if (u && u !== 'about:blank' && u !== s.liveUrl) { s.liveUrl = u; emit(s, 'did-navigate-in-page', { url: u, isMainFrame: true }); }
      } catch (e) {}
    }, 3000);
    if (req.url) navigate(s, req.url);
    return { ok: true };
  } catch (e) {
    if (!s.closed) {
      s.launchError = String((e && e.message) || e);
      emitFail(s, -2, 'ERR_CAMOU_LAUNCH', req.url || '');
    }
    return { ok: false, error: s.launchError, closed: s.closed };
  }
}

async function close(key) {
  const s = S.get(key); if (!s) return false;
  if (s.closed && s.closing) return s.closing;
  s.closed = true; S.delete(key);
  if (s.timer) { clearInterval(s.timer); s.timer = null; }
  if (!s.ctx) return true;
  s.closing = Promise.race([
    s.ctx.close().catch(() => {}),
    new Promise(r => setTimeout(r, 6000))
  ]);
  await s.closing; s.closing = null;
  return true;
}

async function closeAll() { await Promise.all([...S.keys()].map(k => close(k).catch(() => {}))); }

async function relaunchAll() {
  const list = [...S.values()].filter(s => s.req && s.req.url);
  for (const s of list) {
    const key = s.key, req = { ...s.req, url: (s.liveUrl && /^https?:/.test(s.liveUrl)) ? s.liveUrl : s.req.url };
    if (S.get(key) !== s) continue;
    // Start the new browser first so the page only reloads once; close the old one right after the new context is ready.
    await open(key, req).catch(() => {});
  }
}

// Map an imported cookie (Chrome extension export / Electron style) to Playwright's format.
function toPwCookie(c) {
  const domain = String(c.domain || '').trim(), host = domain.replace(/^\./, '');
  if (!host || !c.name) return null;
  const p = String(c.path || '/');
  const d = { name: String(c.name), value: String(c.value ?? ''), path: p, secure: !!c.secure, httpOnly: !!c.httpOnly, url: (c.secure ? 'https://' : 'http://') + host + p };
  if (!c.hostOnly && domain) d.domain = domain;
  const exp = +(c.expirationDate ?? c.expires ?? c.expiresAt ?? 0);
  if (exp > 0) d.expires = exp;
  const ss = String(c.sameSite || '').toLowerCase();
  if (ss === 'strict') d.sameSite = 'Strict'; else if (ss === 'lax') d.sameSite = 'Lax'; else if (ss === 'no_restriction' || ss === 'none') d.sameSite = 'None';
  return d;
}

// Camoucat cookies -> Electron-style (domain, expirationDate in seconds, sameSite lowercase-friendly).
function fromPwCookie(c) {
  return { domain: c.domain, name: c.name, value: c.value, path: c.path || '/', secure: !!c.secure, httpOnly: !!c.httpOnly, expirationDate: c.expires > 0 ? c.expires : undefined, sameSite: c.sameSite ? String(c.sameSite).toLowerCase() : undefined, session: !(c.expires > 0) };
}

async function call(key, method, args) {
  const s = S.get(key); if (!s || !s.ctx) return method === 'getURL' ? '' : null;
  try {
    switch (method) {
      case 'eval': return await Promise.race([s.page.evaluate(String(args)), new Promise((_, rej) => setTimeout(() => rej(new Error('JavaScript timed out')), 30000))]);
      case 'loadURL': navigate(s, String(args)).catch(() => {}); return true;
      case 'reload': s.page.reload({ waitUntil: 'load', timeout: 60000 }).catch(e => { if (!s.closed && !s.failedFlag && !s.stopSent) { const r = navError(String(e && e.message)); emitFail(s, r.code, r.name, s.liveUrl); } }); return true;
      case 'goBack': s.page.goBack({ waitUntil: 'load', timeout: 60000 }).catch(() => {}); return true;
      case 'goForward': s.page.goForward({ waitUntil: 'load', timeout: 60000 }).catch(() => {}); return true;
      case 'stop': await Promise.race([s.page.evaluate(() => window.stop()).catch(() => {}), new Promise(r => setTimeout(r, 1500))]); return true;
      case 'getURL': return s.liveUrl || (s.page && !s.page.isClosed() ? s.page.url() : '');
      case 'title': return await s.page.title().catch(() => '');
      case 'cookies': return (await s.ctx.cookies()).map(fromPwCookie);
      case 'clearCookies': await s.ctx.clearCookies(); return true;
      case 'contextAt': { const [x, y] = args || []; return await s.page.evaluate(CTX_FN, x, y).catch(() => null); }
      case 'userAgent': return await s.page.evaluate(() => navigator.userAgent).catch(() => '');
      default: return null;
    }
  } catch (e) { return null; }
}

async function addCookies(key, list) {
  const s = S.get(key); if (!s || !s.ctx) return { ok: 0, failed: 0 };
  let ok = 0, failed = 0; const pw = [];
  for (const c of (list || [])) { const d = toPwCookie(c); if (d) pw.push(d); else failed++; }
  for (let i = 0; i < pw.length; i += 200) {
    const chunk = pw.slice(i, i + 200);
    try { await s.ctx.addCookies(chunk); ok += chunk.length; } catch (e) { failed += chunk.length; }
  }
  return { ok, failed };
}

async function cookiesOf(key) {
  const s = S.get(key); if (!s || !s.ctx) return null;
  try { return (await s.ctx.cookies()).map(fromPwCookie); } catch (e) { return []; }
}

async function frame(key, png) {
  const s = S.get(key); if (!s || !s.page || s.page.isClosed()) return null;
  const now = Date.now();
  if (!png && s.frameCache && now - s.frameAt < 180) return s.frameCache;
  if (s.capturing) return s.frameCache || null;
  s.capturing = true;
  try {
    const buf = await s.page.screenshot({ type: png ? 'png' : 'jpeg', quality: png ? undefined : 62, timeout: 8000 });
    if (!s.vp || now - (s.vpAt || 0) > 1200) await updateVp(s);
    const vp = s.vp || { w: 1280, h: 800 };
    const out = { dataUrl: 'data:image/' + (png ? 'png' : 'jpeg') + ';base64,' + buf.toString('base64'), w: vp.w, h: vp.h };
    if (!png) { s.frameCache = out; s.frameAt = Date.now(); }
    return out;
  } catch (e) { return s.frameCache || null; } finally { s.capturing = false; }
}

const PW_KEYS = { Left: 'ArrowLeft', Right: 'ArrowRight', Up: 'ArrowUp', Down: 'ArrowDown', Space: 'Space', Esc: 'Escape', Escape: 'Escape', Enter: 'Enter', Tab: 'Tab', Backspace: 'Backspace', Delete: 'Delete', Del: 'Delete', Home: 'Home', End: 'End', PageUp: 'PageUp', PageDown: 'PageDown' };
const MODS = { shift: 'Shift', ctrl: 'Control', control: 'Control', alt: 'Alt', meta: 'Meta', command: 'Meta' };
const pwKey = k => PW_KEYS[k] || (String(k).length === 1 ? String(k) : String(k));
const modKeys = mods => (mods || []).map(m => MODS[m] || MODS[String(m).toLowerCase()]).filter(Boolean);

async function input(key, ev) {
  const s = S.get(key); if (!s || !s.page || s.page.isClosed() || !ev) return;
  // Run one input event at a time per page: mouseDown must finish before the following mouseUp (or click is lost).
  s.inputChain = (s.inputChain || Promise.resolve()).then(() => doInput(s, ev)).catch(() => {});
  return s.inputChain;
}

async function doInput(s, ev) {
  const page = s.page, ctrl = process.platform === 'darwin' ? 'Meta' : 'Control';
  try {
    if (ev.type === 'mouseMove') { await page.mouse.move(+ev.x || 0, +ev.y || 0); return; }
    if (ev.type === 'mouseDown') {
      const mods = modKeys(ev.modifiers); await page.mouse.move(+ev.x || 0, +ev.y || 0);
      for (const m of mods) await page.keyboard.down(m).catch(() => {});
      await page.mouse.down({ button: ev.button || 'left', clickCount: ev.clickCount || 1 }); return;
    }
    if (ev.type === 'mouseUp') {
      await page.mouse.up({ button: ev.button || 'left', clickCount: ev.clickCount || 1 });
      const mods = modKeys(ev.modifiers); for (const m of mods.reverse()) await page.keyboard.up(m).catch(() => {});
      return;
    }
    if (ev.type === 'mouseWheel') { await page.mouse.move(+ev.x || 0, +ev.y || 0).catch(() => {}); await page.mouse.wheel(+ev.deltaX || 0, +ev.deltaY || 0); return; }
    if (ev.type === 'keyDown') {
      const k = ev.keyCode ?? ev.key; if (k == null) return;
      const mods = modKeys(ev.modifiers);
      const printable = mods.length === 0 && (String(k).length === 1 || k === 'Space');
      if (printable) return; // the matching char event types it
      const chord = [...mods, pwKey(k)].join('+');
      await page.keyboard.press(chord).catch(() => {}); return;
    }
    if (ev.type === 'char') {
      const ch = String(ev.keyCode ?? ev.text ?? ''); if (!ch || ch === '\r' || ch === '\n') return;
      await page.keyboard.type(ch).catch(() => {}); return;
    }
    if (ev.type === 'keyUp') return;
    if (ev.type === 'edit') { await edit(key, ev.what); return; }
  } catch (e) {}
}

async function edit(key, what) {
  const s = S.get(key); if (!s || !s.page || s.page.isClosed()) return;
  s.inputChain = (s.inputChain || Promise.resolve()).then(async () => {
    const page = s.page, ctrl = process.platform === 'darwin' ? 'Meta' : 'Control';
    try {
      if (what === 'copy') await page.keyboard.press(ctrl + '+c');
      else if (what === 'cut') await page.keyboard.press(ctrl + '+x');
      else if (what === 'selectAll') await page.keyboard.press(ctrl + '+a');
      else if (what === 'undo') await page.keyboard.press(ctrl + '+z');
      else if (what === 'paste') { const t = String(cfg.clipboard() || ''); if (t) await page.keyboard.insertText(t); }
    } catch (e) {}
  }).catch(() => {});
  return s.inputChain;
}

// ---------- profile maintenance ----------
async function clearProfile(key, forget) {
  await close(key);
  const dir = profileDir(key);
  try {
    if (fs.existsSync(dir)) {
      if (forget) fs.writeFileSync(path.join(dir, '.msm-cleared'), String(Date.now()));
      // Firefox may hold files for a moment after closing; retry a few times.
      for (let i = 0; i < 6; i++) {
        try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 120 }); break; }
        catch (e) { await new Promise(r => setTimeout(r, 250)); }
      }
    }
  } catch (e) {}
  return true;
}

function sessionInfo(key) {
  const s = S.get(key); if (!s) return null;
  return { open: true, url: s.liveUrl || '', vp: s.vp };
}

module.exports = { configure, info, open, close, closeAll, relaunchAll, call, addCookies, cookiesOf, input, edit, frame, clearProfile, profileDir, hasProfile, listProfiles, sessionInfo, openKeys: () => [...S.keys()] };
