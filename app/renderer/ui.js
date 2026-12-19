(async () => {
const KEY = 'msm-app-v1';
// This renderer's own version. version.json on the site carries the same number as "renderer": when the published
// one is newer than the one running, the side menu says so (close and reopen the app to pick it up).
const RVER = '3.3.0';
// There is no limit on saved tasks. How many have a browser open at once is the app's own limit (Settings → Performance,
// S.opts.maxRun). Retailer rules, such as Pokémon Center limiting sessions per shopper, come from retailers.js (`sessions`)
// and only produce a warning: the site still enforces them, and nothing here gets around them.
// Gentler crawl defaults to reduce "unusual activity" flags.
const CRAWL_MAX = 12;
const CRAWL_GAP = 4000; // fixed pause between pages
const RETRY_AFTER = 180000; // 3 min
const BLOCK_COOLDOWN = 300000; // 5 min pause after a blocked page
// A block almost always reacts to this computer's one shared IP, not to the single task that happened to see it.
// Host-wide cool-down: host -> { n, until }. Every task on that host waits it out together, and repeat blocks make
// the wait longer (same shape as per-task retry backoff), so a few tasks on one site don't keep re-triggering it
// while each discovers the block on its own.
const HOST_BLOCK = {};
const HOST_QUIET = 3600000; // an hour with no block on a host after its last cool-down: the next one starts again at 5 min
const COLORS = ['#2bd4b4','#ff6b5b','#5aa9ff','#f4b740','#c084fc','#34d399','#f472b6','#60a5fa','#fb923c','#a3e635','#22d3ee','#e879f9','#facc15','#f87171','#4ade80','#94a3b8'];
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
const API = window.monitorApp || { panePreload: '', clearProfile: async () => true, profileInfo: async () => null };
// Browser engine: 'camou' runs each task in CamouBrowser (Camoucat, anti-detect Firefox) behind the scenes;
// 'electron' uses the built-in webviews. Chosen in Settings → Performance (or forced by MSM_ENGINE in the shell).
let ENGINE = 'electron', CAMOU_INFO = null;
const camouViews = Object.create(null);
const M = window.MSM; // lib.js: product reading, alert rules, retry backoff, PIN hashing
// Screen (renderer) version. EVERY update bumps this, app/renderer/version.json and CHANGELOG.md together,
// so the app can always say whether this copy is the latest or an old one. The app shell has its own
// version (app/package.json, reported by the shell); version.json carries the latest of both.
const RENDERER_VERSION = '3.3.0';
const VERSION_HISTORY = [
  ['3.3.0', 'Agent & automation: Playwright connect_over_cdp mode (MSM_AGENT_PORT), handoff webhook, config export/import, structured session log, robots.txt respect in the finder crawl, optional ad/tracker blocking, consistency self-test, and sensitive IPC restricted to the app UI. App download needed for the shell parts.'],
  ['3.2.4', 'Claude Code review fixes: no false browser-configuration alerts from pane zoom, embedded product matching cannot pick a substring recommendation or a variant, single-source readings are not flagged as disagreements, and a chosen variant dropping out of a reading no longer fires false alerts.'],
  ['3.2.3', 'Queue-to-cart flow: a task that receives a link waits in the queue, then finds the product by keywords and gets Add to cart ready for your click. Version display now shows app + screen versions, latest/old status, and this history.'],
  ['3.2.2', 'Reading reliability (negative stock states, variant alerts, embedded product matching, confidence) and unique, stable task identity with consistent browser presentation; bulk loads are paced.'],
  ['3.2.1', 'Per-site load pacing and a shared block cool-down across tasks on the same site.'],
  ['3.2.0', 'Solve panel with pop-out window (app download).'],
  ['3.1.0', 'Isolation check, per-task connection counters, device permissions refused (app download).']
];
const I = {
  back: '<path d="M15 18l-6-6 6-6"/>', fwd: '<path d="M9 18l6-6-6-6"/>',
  re: '<path d="M21 12a9 9 0 1 1-3-6.7L21 8"/><path d="M21 3v5h-5"/>',
  out: '<path d="M14 4h6v6"/><path d="M20 4l-9 9"/><path d="M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>',
  x: '<path d="M6 6l12 12M18 6L6 18"/>'
};
const ic = n => `<svg viewBox="0 0 24 24" aria-hidden="true">${I[n]}</svg>`;

let S;
// tasks.json is the main copy; localStorage keeps a backup in case the file is ever damaged (for example by a crash mid-write).
try { S = JSON.parse((API.load && await API.load()) || 'null'); } catch (e) { S = null; }
if (!S || !Array.isArray(S.tasks)) { try { const b = JSON.parse(localStorage.getItem(KEY)); if (b && Array.isArray(b.tasks)) { S = b; console.warn('tasks.json unreadable; restored from backup'); } } catch (e) {} }
if (!S || !Array.isArray(S.tasks)) S = { tasks: [], opts: {} };
S.tasks.forEach(t => { t.group = t.group || 'Main'; });
// Task ids name browser profiles, so duplicates or unsafe ids would merge two tasks into one session.
const repairedIds = M.repairTaskIds(S.tasks);
if (repairedIds) console.warn(`repaired ${repairedIds} duplicate or invalid task id(s); those tasks start with a fresh profile`);
S.opts = Object.assign({ feed: { on: false, accounts: ['PokemonFindr', 'PokeTCGAlerts'], every: 60, words: 'queue, waiting room, live, drop, restock, in stock', sites: '', perSite: 1, auto: true }, retry: { base: 30, max: 600, limit: 8 }, lockAfter: 0, concurrency: 0, siteConc: 2, siteGap: 3, maxRun: 16, freePaused: true, share: true, solveDock: true, solveW: 0, timeout: 60, templates: [], view: { sort: 'prio', group: false }, rset: {}, nk: {}, shop: null, debug: false, robots: true, adblock: false, webhook: '', sound: false, notify: false, open: true, every: 0, zoom: 1, gridCols: 0, gridScale: 'fit', peekScale: 'fit' }, S.opts);
const rt = {}; // runtime state per task id (not saved)
const save = () => { const j = JSON.stringify({ tasks: S.tasks.map(({ id, name, url, every, zoom, c, group, wallet, mode, as, paused, mon, last, prio, start, stop, retailer, variant, autoName, okAt, hint, mute, ckMax, envRef }) => ({ id, name, url, every, zoom, c, group, wallet, mode, as, paused, mon, last, prio, start, stop, retailer, variant, autoName, okAt, hint, mute, ckMax, envRef })), opts: S.opts }); try { if (API.save) API.save(j); localStorage.setItem(KEY, j); } catch (e) {} };
if (repairedIds) save();
const host = u => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch (e) { return ''; } };
if (!S.opts.shop) S.opts.shop = { country: typeof S.opts.region === 'string' ? S.opts.region : '', zip: '', cur: '' }; // 3.0: one place for country, postcode, currency
const NK = { stock: 'Restock and availability', price: 'Price changes', need: 'Needs you (robot checks, sign-in, holds)', fail: 'Task failures', network: 'Network problems', crash: 'Browser crashes', integration: 'Retailer integration problems' };
const nkOn = k => S.opts.nk[k] !== false && !(k === 'integration' && S.opts.nk[k] == null); // integration notices are quiet unless switched on
// Keeps sign-in tokens, emails and card-like numbers out of logs, notifications and reports.
function redact(x) {
  return String(x == null ? '' : x)
    .replace(/([?&#](?:[^=&#\s]*(?:token|key|secret|session|sid|auth|code|password|pass|pwd|email|signature|sig)[^=&#\s]*)=)[^&#\s]+/gi, '$1[removed]')
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, '[email]')
    .replace(/\b(?:\d[ -]?){15,19}\b/g, '[number]');
}
const norm = v => { v = v.trim(); if (!v) return ''; if (/^(javascript|file|data|vbscript|about|chrome|blob|view-source):/i.test(v)) return ''; /* only web addresses */ if (!/^https?:\/\//i.test(v)) v = /\s/.test(v) || !/\./.test(v) ? 'https://www.bing.com/search?q=' + encodeURIComponent(v) : 'https://' + v; return v; };
const time = t => t ? new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', second: '2-digit' }) : '';
function ago(t) { if (!t) return '—'; const s = Math.round((Date.now() - t) / 1000); return s < 60 ? 'just now' : s < 3600 ? Math.floor(s / 60) + ' min ago' : Math.floor(s / 3600) + ' h ago'; }
const every = s => !+s ? 'Off' : s < 60 ? s + 's' : s / 60 + 'm';

// ---------- activity log ----------
const LOG = [];
// Failure types for the Logs page. Alerts you asked for (stock, price, queue) are listed as "Alert", not errors.
const CATS = ['Robot check', 'Blocked', 'Rate limit', 'Timeout', 'Network', 'Page error', 'Gave up', 'Alert'];
function failCat(x) {
  x = String(x).toLowerCase();
  if (/gave up|stopped retrying/.test(x)) return 'Gave up';
  if (/captcha|robot|recaptcha|hcaptcha|cloudflare check|puzzle check|check needs solving|held for you: .*(check|captcha)/.test(x)) return 'Robot check';
  if (/rate limit|too many requests|\b429\b/.test(x)) return 'Rate limit';
  if (/blocked|access denied|forbidden|unusual activity/.test(x)) return 'Blocked';
  if (/timed out|timeout/.test(x)) return 'Timeout';
  if (/name not resolved|connection|internet|network|refused|reset|unreachable|ssl|cert|proxy|dns|address/.test(x)) return 'Network';
  if (/error|failed|not found|crash|didn'?t load/.test(x)) return 'Page error';
  return 'Alert';
}
let ERRS = []; try { ERRS = JSON.parse(localStorage.getItem('msmErrors') || '[]'); } catch (e) {}
function log(t, text, bad) {
  text = redact(text); tr(t, bad ? 'error' : 'log', text);
  LOG.unshift({ at: Date.now(), text: (t ? t.name + ': ' : '') + text, bad }); LOG.length = Math.min(LOG.length, 400);
  if (bad) { ERRS.unshift({ at: Date.now(), task: t?.name || '', id: t?.id || '', text, cat: failCat(text), url: t ? (rt[t.id]?.st.live || t.url) : '' }); ERRS.length = Math.min(ERRS.length, 300); try { localStorage.setItem('msmErrors', JSON.stringify(ERRS)); } catch (e) {} }
  const r = t && rt[t.id]; if (r) { r.lastAct = Date.now(); (r.hist = r.hist || []).unshift({ at: Date.now(), text, bad }); r.hist.length = Math.min(r.hist.length, 150); if (histId === t.id) drawHist(); }
  draw();
}
// Debug trace: with Debug mode on, each task keeps its last 200 steps (loads, codes, timings, readings, retries).
function tr(t, ev, d) { if (!S.opts.debug || !t) return; const r = rt[t.id]; if (!r) return; (r.trace = r.trace || []).unshift({ at: Date.now(), ev, d: typeof d === 'string' ? d : JSON.stringify(d) }); r.trace.length = Math.min(r.trace.length, 200); }
// Interventions: every time a task stopped for you, why, and when you resumed it. Kept between restarts.
let IVH = []; try { IVH = JSON.parse(localStorage.getItem('msmIvh') || '[]'); } catch (e) {}
const saveIvh = () => { IVH.length = Math.min(IVH.length, 200); try { localStorage.setItem('msmIvh', JSON.stringify(IVH)); } catch (e) {} };
// Notifications: every alert that needed you (stock, price, size, queue, robot checks, blocks). Kept between restarts.
let NOTES = []; try { NOTES = JSON.parse(localStorage.getItem('msmNotes') || '[]'); } catch (e) {}
const saveNotes = () => { try { localStorage.setItem('msmNotes', JSON.stringify(NOTES)); } catch (e) {} };
// Returns false when the same unread notification went out in the last 10 minutes (it's counted, not repeated).
function note(t, text, kind) {
  kind = { captcha: 'need', cleared: 'need', error: 'fail' }[kind] || kind || 'need'; text = redact(text);
  const id = t?.id || '', dup = NOTES.find(n => n.id === id && n.text === text && !n.read && Date.now() - n.at < 600000);
  if (dup) { dup.n = (dup.n || 1) + 1; dup.last = Date.now(); saveNotes(); draw(); return false; }
  const url = t ? (rt[t.id]?.st.live || t.url || '') : '';
  NOTES.unshift({ at: Date.now(), id, task: t?.name || '', text, kind, read: false, url: /^https?:/.test(url) ? url : undefined }); NOTES.length = Math.min(NOTES.length, 300);
  stat0('notes'); saveNotes(); draw(); return true;
}
let histId = null;

// ---------- status ----------
function label(t) {
  const s = rt[t.id]?.st || {};
  if (!t.url) return ['', 'Empty'];
  const r = rt[t.id];
  if (r?.hold) return r.hold.cleared ? ['warn', 'Step cleared: press Resume'] : ['bad', 'Paused for you: ' + r.hold.why];
  if (s.captcha) return ['bad', 'Needs you: ' + s.captcha];
  if (t.paused) return ['', r && !r.wv ? 'Paused (browser closed)' : 'Paused'];
  if (s.state === 'parked') return ['', `Saved: waiting for a free browser (app limit ${maxRun()})`];
  if (r?.retryAt > Date.now()) return ['warn', `${r.retryWhy || 'Error'}: retry ${r.fails}/${retryLimit() || '∞'} in ${M.dur((r.retryAt - Date.now()) / 1000)}`];
  if (s.need) return ['warn', s.need];
  const q = Q.find(x => x.t === t), cl = hostLeft(s.live || t.url);
  if (cl && (r?.wv || q)) return ['warn', `Waiting: ${host(s.live || t.url)} is cooling down after a block (${M.dur(cl)} left)`];
  if (s.state === 'waiting') return ['warn', 'Starts ' + whenTxt(startOf(t))];
  if (q) return ['load', q.wait === 'site' ? `Waiting: pacing loads on ${taskHost(t)}` : 'Waiting for a free loading slot'];
  if (s.err) return ['bad', 'Error: ' + s.err];
  if (s.stage === 'queue') return ['warn', 'In queue · holding your place' + (r?.queueSince ? ` (${M.dur((Date.now() - r.queueSince) / 1000)})` : '')];
  if (s.stage === 'product' && r?.wv) { const ld = leaderOf(t); if (ld) return ['ok', `On product page · checked by ${ld.name}`]; }
  if (s.stage && STAGES[s.stage]) return STAGES[s.stage];
  if (s.signin) return ['warn', 'Sign-in page'];
  if (s.state === 'loading') return ['load', 'Loading'];
  if (s.state === 'loaded') return ['ok', 'Running'];
  return ['', 'Starting'];
}
function setSt(t, o) {
  const r = rt[t.id]; if (!r) return;
  const s = r.st, wasCap = !!s.captcha, wasErr = s.err;
  Object.assign(s, o);
  r.el.classList.toggle('alert', !!s.captcha);
  if (s.captcha && !wasCap) { log(t, s.captcha + ' needs solving', true); hold(t, s.captcha + ' on the page', 'captcha'); if (note(t, s.captcha + ' needs solving', 'need')) alarm(t, 'need'); }
  if (!s.captcha && wasCap) { log(t, 'check cleared'); if (r.hold?.kind === 'captcha') holdCleared(t); }
  if (s.err && s.err !== wasErr) log(t, 'error, ' + s.err, true);
  r.el.querySelector('.pst').textContent = label(t)[1] + (s.title ? ' · ' + s.title : '');
  suggest(t);
  draw();
}
let actx;
function alarm(t, kind) {
  kind = kind || 'need'; if (t.mute || !nkOn(kind)) return;
  stat0('delivered');
  if (S.opts.open && page !== 'grid' && (kind === 'need' || kind === 'stock')) { if (S.opts.solveDock !== false) solveTo(t.id); else openTask(t.id); }
  if (S.opts.sound) { try { actx = actx || new AudioContext(); const o = actx.createOscillator(), g = actx.createGain(); o.frequency.value = 880; g.gain.value = .08; o.connect(g).connect(actx.destination); o.start(); o.stop(actx.currentTime + .25); } catch (e) {} }
  if (S.opts.notify) { try { new Notification(t.name + ' needs you', { body: rt[t.id].st.need || ((rt[t.id].st.captcha || 'A robot check') + ' is waiting to be solved.') }); } catch (e) {} }
}

// ---------- task panels (one webview per task, each in its own profile) ----------
const panes = $('panes');
function build(t, mine) { // mine: a task you just added, so its first load doesn't wait out a block cool-down
  const el = document.createElement('section');
  el.className = 'pane'; el.id = 'pane-' + t.id;
  el.innerHTML = `<div class="pbar">
    <span class="dot" style="background:${COLORS[t.c]}"></span><span class="nm">${esc(t.name)}</span>
    <button class="ib" data-a="back" title="Back">${ic('back')}</button><button class="ib" data-a="fwd" title="Forward">${ic('fwd')}</button><button class="ib lbl" data-a="re" title="Refresh this task">${ic('re')}<span class="t"> Refresh</span></button>
    <form><input class="url" id="url-${t.id}" spellcheck="false" placeholder="Type a web address or search" aria-label="Address"></form>
    <select class="every" id="every-${t.id}" aria-label="Auto-refresh"><option value="0">Refresh off</option><option value="30">Every 30s</option><option value="60">Every 1m</option><option value="300">Every 5m</option><option value="900">Every 15m</option></select>
    <select class="zoom" id="zoom-${t.id}" aria-label="Zoom"><option value="1.5">150%</option><option value="1.25">125%</option><option value="1">100%</option><option value="0.9">90%</option><option value="0.75">75%</option><option value="0.6">60%</option><option value="0.5">50%</option></select>
    <button class="ib" data-a="out" title="Open in your normal browser">${ic('out')}</button>
    <select class="wsel" id="wsel-${t.id}" aria-label="Checkout profile" title="Checkout profile used by Autofill"></select>
    <button class="fill" data-a="fill" title="Fill this page's checkout form from the task's checkout profile">Autofill</button>
    <button class="ib lbl xp" data-a="expand" title="Open this task full size">Expand</button>
    <button class="min" data-a="min" title="Minimize, keeps running">Minimize</button>
    <button class="ib lbl" data-a="close" title="Close and delete this task">${ic('x')}<span class="t"> Close</span></button>
  </div>
  <div class="pstat"><span>Profile: ${esc(t.name)}</span><span class="pst"></span></div>
  <div class="suggest" hidden></div>
  <div class="stage"></div>`;
  const url = el.querySelector('.url'), ev = el.querySelector('.every'), zm = el.querySelector('.zoom');
  url.value = t.url; ev.value = String(t.every || 0); zm.value = String(t.zoom || 1);
  el.querySelector('form').onsubmit = e => { e.preventDefault(); const u = norm(url.value); if (u) { t.url = u; save(); load(t, true); } url.blur(); };
  url.onfocus = () => url.select();
  ev.onchange = () => { t.every = +ev.value; save(); arm(t); draw(); };
  zm.onchange = () => { t.zoom = +zm.value; save(); applyZoom(t); };
  el.querySelector('.pbar').addEventListener('click', e => {
    const a = e.target.closest('[data-a]')?.dataset.a; if (!a) return;
    const w = rt[t.id].wv;
    try {
      if (a === 'back' && w?.canGoBack()) w.goBack();
      if (a === 'fwd' && w?.canGoForward()) w.goForward();
      if (a === 're') refresh(t);
    } catch (err) {}
    if (a === 'out' && (rt[t.id].st.live || t.url)) window.open(rt[t.id].st.live || t.url);
    if (a === 'min') { S.peekId = null; openTask(null); }
    if (a === 'expand') openTask(t.id);
    if (a === 'close') remove(t);
    if (a === 'fill') autofill(t);
  });
  el.querySelector('.wsel').onchange = e => { t.wallet = e.target.value || undefined; save(); draw(); };
  el.querySelector('.nm').onclick = () => { if (document.body.classList.contains('gridview')) openTask(t.id); };
  panes.appendChild(el);
  rt[t.id] = { el, st: {}, wv: null };
  gate(t, () => load(t), mine);
  arm(t);
}
// ---------- per-task browser identity (fingerprint variety) ----------
// Every task already has its own profile (cookies, storage, cache). This makes each task also *present* as its
// own device: CPU cores, memory, languages, screen size and canvas noise, all stable per task (seeded by its id,
// so a task is the same device every run — important for its cookies and sign-ins — while tasks differ from each
// other). The user agent, platform and client hints are left alone, so nothing contradicts anything else.
function identityFor(t) {
  let h = 0; const s = String(t.id || 'x'); for (let i = 0; i < s.length; i++) h = (Math.imul(h, 31) + s.charCodeAt(i)) | 0;
  const r = k => { h = (Math.imul(h ^ (k * 0x9e3779b1), 0x85ebca6b)) | 0; h ^= h >>> 13; return (h >>> 0) / 4294967296; };
  const dims = [[1920, 1080], [1920, 1200], [2560, 1440], [2560, 1600], [1680, 1050]][Math.floor(r(1) * 5) % 5];
  return { seed: s, cores: 4 + Math.floor(r(2) * 13), mem: [4, 8, 8, 16][Math.floor(r(3) * 4) % 4],
    langs: [['en-US'], ['en-US', 'en'], ['en-GB', 'en'], ['en-US', 'en', 'en-GB']][Math.floor(r(4) * 4) % 4], w: dims[0], h: dims[1] };
}
// Runs inside each task's page (self-contained; the values come from identityFor). Idempotent per page.
function identScript(c) {
  if (window.__msmIdent) return 0; window.__msmIdent = 1;
  const def = (o, k, v) => { try { Object.defineProperty(o, k, { get: () => v, configurable: true }); } catch (e) {} };
  def(navigator, 'hardwareConcurrency', c.cores);
  def(navigator, 'deviceMemory', c.mem);
  def(navigator, 'languages', c.langs); def(navigator, 'language', c.langs[0]);
  def(screen, 'width', c.w); def(screen, 'height', c.h); def(screen, 'availWidth', c.w); def(screen, 'availHeight', c.h - 40);
  try { // canvas noise: pixel reads differ slightly per task, like different graphics hardware, so canvas fingerprints differ
    let s = 0; for (let i = 0; i < c.seed.length; i++) s = (Math.imul(s, 31) + c.seed.charCodeAt(i)) | 0;
    const rnd = () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return ((s >>> 0) % 1000) / 1000; };
    const gid = CanvasRenderingContext2D.prototype.getImageData;
    CanvasRenderingContext2D.prototype.getImageData = function () { const d = gid.apply(this, arguments); try { for (let i = 0; i < d.data.length; i += 4) if (rnd() < 0.02) d.data[i] = (d.data[i] + (rnd() < 0.5 ? 1 : 255)) & 255; } catch (e) {} return d; };
  } catch (e) {}
  return 1;
}
// Applied on every navigation (Settings → Performance → Vary each task's browser fingerprint).
function applyIdent(t) {
  const w = rt[t.id]?.wv; if (!w || S.opts.unique === false || ENGINE === 'camou') return; // CamouBrowser draws its own identity
  try { w.executeJavaScript(`(${identScript.toString()})(${JSON.stringify(identityFor(t))})`).catch(() => {}); } catch (e) {}
}
// ---------- CamouBrowser engine: task pages driven by Camoucat behind the scenes ----------
// A CamouBrowser view looks and behaves like a task <webview> (same events and methods) for the UI, but its page
// runs in Camoucat in the app shell. The shell sends live frames of the page and takes mouse/keyboard input back.
function newWebview(partition, cls) {
  if (ENGINE === 'camou' && API.camouOpen) return makeCamouView(partition, cls);
  const w = document.createElement('webview');
  w.setAttribute('partition', partition);
  w.setAttribute('webpreferences', 'backgroundThrottling=no');
  w.setAttribute('allowpopups', '');
  if (cls) w.className = cls;
  return w;
}
function makeCamouView(partition, cls) {
  const key = String(partition).replace(/^persist:/, '');
  const el = document.createElement('div');
  el.className = 'camouview' + (cls ? ' ' + cls : '');
  el.tabIndex = 0; el.setAttribute('partition', partition); el.dataset.camou = key;
  const img = document.createElement('img'); img.alt = ''; img.draggable = false; el.appendChild(img);
  let removed = false, url = '', opened = false, opening = null, wantUrl = '', lastFrame = '', frameBusy = false, frameTimer = null, vp = { w: 1920, h: 1080 }, hist = 0;
  const call = (m, a) => API.camouCall ? API.camouCall(key, m, a) : Promise.resolve(null);
  const send = ev => { try { if (API.camouInput) API.camouInput(key, ev); } catch (e) {} };
  const mods = e => [e.shiftKey && 'shift', e.ctrlKey && 'control', e.altKey && 'alt', e.metaKey && 'meta'].filter(Boolean);
  const at = e => { const r = img.getBoundingClientRect(), w = r.width || 1, h = r.height || 1; return { x: (e.clientX - r.left) * vp.w / w, y: (e.clientY - r.top) * vp.h / h }; };
  const dispatch = (type, detail) => { const ev = new Event(type); Object.assign(ev, detail || {}); el.dispatchEvent(ev); };
  el._dispatch = (type, detail) => { if (!removed) dispatch(type, detail); };
  const startFrames = d => { if (removed) return; clearTimeout(frameTimer); frameTimer = setTimeout(frameTick, d); };
  async function frameTick() {
    if (removed) return;
    if (!el.isConnected || document.hidden || !el.getClientRects().length || getComputedStyle(el).visibility === 'hidden') { startFrames(700); return; }
    if (frameBusy) { startFrames(180); return; }
    frameBusy = true;
    try {
      const r = await API.camouFrame(key, false);
      if (!removed && r && r.dataUrl) { if (r.w && r.h) vp = { w: r.w, h: r.h }; if (r.dataUrl !== lastFrame) { lastFrame = r.dataUrl; img.src = r.dataUrl; } }
    } catch (e) {}
    frameBusy = false; if (removed) return;
    const fast = el.classList.contains('dock') || el.classList.contains('mirror') || el.closest('#solveHost');
    const isOpen = el.closest('.pane.open');
    startFrames(fast ? 260 : isOpen ? 420 : (document.body.classList.contains('gridview') ? 1100 : 650));
  }
  async function openWith(u) {
    wantUrl = u; url = u;
    try {
      const r = await API.camouOpen({ key, url: u, headless: true });
      if (removed) return;
      if (!r || r.ok === false) {
        const why = (r && r.error) || 'CamouBrowser did not start';
        dispatch('did-fail-load', { isMainFrame: true, errorCode: -2, errorDescription: why, validatedURL: u, url: u });
        dispatch('did-stop-loading', {});
        return;
      }
      opened = true;
      if (wantUrl && wantUrl !== u) call('loadURL', wantUrl);
      startFrames(30);
    } catch (e) {
      dispatch('did-fail-load', { isMainFrame: true, errorCode: -2, errorDescription: 'CamouBrowser did not start: ' + String(e.message || e), validatedURL: u, url: u });
      dispatch('did-stop-loading', {});
    }
  }
  Object.defineProperty(el, 'src', {
    get: () => url,
    set: v => {
      const u = String(v || ''); url = u; wantUrl = u;
      if (opened) { call('loadURL', u); return; }
      if (!opening) { opening = openWith(u).finally(() => { opening = null; }); }
    }
  });
  el.loadURL = u => { u = String(u || ''); url = u; wantUrl = u; if (opened) return call('loadURL', u).then(() => true); if (!opening) opening = openWith(u).finally(() => { opening = null; }); return Promise.resolve(true); };
  el.reload = () => { if (opened) call('reload'); else if (!opening) opening = openWith(wantUrl || url).finally(() => { opening = null; }); return Promise.resolve(true); };
  el.goBack = () => { if (opened) call('goBack'); };
  el.goForward = () => { if (opened) call('goForward'); };
  el.canGoBack = () => hist > 1;
  el.canGoForward = () => true;
  el.stop = () => { if (opened) call('stop'); };
  el.getURL = () => url;
  el.getWebContentsId = () => 'camou:' + key;
  el.executeJavaScript = code => opened ? call('eval', code) : Promise.resolve(null);
  el.capturePage = async () => {
    let r = null; try { if (opened) r = await API.camouShot(key); } catch (e) {}
    if (!r || !r.dataUrl) return { isEmpty: () => true, getSize: () => ({ width: 0, height: 0 }), resize: () => ({ getSize: () => ({ width: 0, height: 0 }), toDataURL: () => '' }), toDataURL: () => '' };
    const size = { width: r.w || vp.w, height: r.h || vp.h }, dataUrl = r.dataUrl;
    return { isEmpty: () => false, getSize: () => size, toDataURL: () => dataUrl,
      resize: o => { const w = Math.round(o.width || size.width), h = Math.round(o.height || size.height * w / size.width); return { getSize: () => ({ width: w, height: h }), toDataURL: () => dataUrl }; } };
  };
  el.setZoomFactor = () => {};
  el.copy = () => API.camouEdit && API.camouEdit(key, 'copy');
  el.paste = () => API.camouEdit && API.camouEdit(key, 'paste');
  el.selectAll = () => API.camouEdit && API.camouEdit(key, 'selectAll');
  el.remove = () => {
    if (removed) return; removed = true; clearTimeout(frameTimer);
    if (camouViews[key] === el) delete camouViews[key];
    try { if (API.camouClose) API.camouClose(key); } catch (e) {}
    HTMLElement.prototype.remove.call(el);
  };
  // Navigation events keep the view's URL and history state.
  el.addEventListener('did-navigate', e => { if (e.url) { url = e.url; hist++; } });
  el.addEventListener('did-navigate-in-page', e => { if (e.url) url = e.url; });
  // Input goes to the page through the shell.
  const BTN = ['left', 'middle', 'right'];
  el.addEventListener('mousedown', e => { e.preventDefault(); try { el.focus({ preventScroll: true }); } catch (err) {} send({ type: 'mouseDown', ...at(e), button: BTN[e.button] || 'left', clickCount: e.detail || 1, modifiers: mods(e) }); });
  el.addEventListener('mouseup', e => { send({ type: 'mouseUp', ...at(e), button: BTN[e.button] || 'left', clickCount: e.detail || 1, modifiers: mods(e) }); });
  let lastMove = 0;
  el.addEventListener('mousemove', e => { const now = Date.now(); if (now - lastMove < 40) return; lastMove = now; send({ type: 'mouseMove', ...at(e), modifiers: mods(e) }); });
  el.addEventListener('wheel', e => { e.preventDefault(); send({ type: 'mouseWheel', ...at(e), deltaX: e.deltaX, deltaY: e.deltaY }); }, { passive: false });
  el.addEventListener('contextmenu', async e => {
    e.preventDefault(); const p = at(e); let info = null;
    try { info = await call('contextAt', [p.x, p.y]); } catch (err) {}
    const r = el.getBoundingClientRect();
    dispatch('context-menu', { params: { x: e.clientX - r.left, y: e.clientY - r.top, linkURL: (info && info.linkURL) || '', linkText: (info && info.linkText) || '', selectionText: (info && info.selectionText) || '', isEditable: !!(info && info.isEditable) } });
  });
  const SPECIAL = { Enter: 'Enter', Tab: 'Tab', Escape: 'Escape', Backspace: 'Backspace', Delete: 'Delete', ArrowLeft: 'Left', ArrowRight: 'Right', ArrowUp: 'Up', ArrowDown: 'Down', Home: 'Home', End: 'End', PageUp: 'PageUp', PageDown: 'PageDown' };
  el.addEventListener('keydown', e => {
    const c = e.ctrlKey || e.metaKey, m = mods(e);
    if (c && e.key.length === 1) { e.preventDefault(); send({ type: 'keyDown', keyCode: e.key.toLowerCase(), modifiers: m }); return; }
    if (SPECIAL[e.key]) { e.preventDefault(); send({ type: 'keyDown', keyCode: SPECIAL[e.key], modifiers: m }); return; }
    if (e.key.length === 1 && !c && !e.altKey) { e.preventDefault(); send({ type: 'char', keyCode: e.key }); }
  });
  camouViews[key] = el;
  return el;
}
function engineNoteText() {
  if (!API.camouOpen || !API.camouInfo) return 'CamouBrowser needs a newer app shell.';
  if (ENGINE === 'camou') return 'Using CamouBrowser' + (CAMOU_INFO && CAMOU_INFO.version ? ' · Camoucat ' + CAMOU_INFO.version : '') + ': every task runs in its own anti-detect profile behind the scenes, shown here as live frames.';
  if (CAMOU_INFO && CAMOU_INFO.installed) return 'Using the built-in browser. CamouBrowser is installed; pick CamouBrowser here to switch.';
  if (CAMOU_INFO && CAMOU_INFO.available) return 'Using the built-in browser. ' + (CAMOU_INFO.error || 'The CamouBrowser build is not downloaded yet.') + ' Pick CamouBrowser and open a task to download it.';
  return 'Using the built-in browser. ' + ((CAMOU_INFO && CAMOU_INFO.error) || 'CamouBrowser is not available in this app shell.');
}
function chooseEngine() {
  const f = CAMOU_INFO && CAMOU_INFO.forced;
  if (f === 'electron') return 'electron';
  if (f === 'camou') return API.camouOpen ? 'camou' : 'electron';
  const pref = S.opts.engine || '';
  if (pref === 'camou') return API.camouOpen ? 'camou' : 'electron';
  if (pref === 'electron') return 'electron';
  return (CAMOU_INFO && CAMOU_INFO.installed && API.camouOpen) ? 'camou' : 'electron';
}
async function initEngine() {
  if (API.camouOpen && API.camouInfo) {
    try { CAMOU_INFO = await API.camouInfo(); } catch (e) { CAMOU_INFO = { available: false, installed: false, error: 'CamouBrowser status could not be read.' }; }
    if (API.camouOn) API.camouOn(msg => { const v = camouViews[msg.key]; if (v && v._dispatch) v._dispatch(msg.type, msg.detail); });
  }
  ENGINE = chooseEngine();
  const sel = $('optEngine'); if (sel) sel.value = S.opts.engine || '';
  const note = $('engineNote'); if (note) note.textContent = engineNoteText();
}
function applyEngine() {
  const next = chooseEngine();
  if (next === ENGINE) { const note = $('engineNote'); if (note) note.textContent = engineNoteText(); return; }
  ENGINE = next;
  if (feedWv) { try { feedWv.remove(); } catch (e) {} feedWv = null; }
  for (const t of S.tasks) {
    const r = rt[t.id]; if (!r) continue;
    if (r.wv) { closeBrowser(t); r.el.querySelector('.stage').innerHTML = ''; }
    r.hold = null; r.z = null; r.env = null; r.envAt = 0; r.retryAt = 0; clearTimeout(r.retryT); r.fails = 0;
    setSt(t, { state: '', err: '', captcha: '', stage: '', need: '', title: '', signin: false, live: '' });
  }
  log(null, `Browser engine: ${next === 'camou' ? 'CamouBrowser (Camoucat anti-detect Firefox)' : 'built-in browser'}`);
  const note = $('engineNote'); if (note) note.textContent = engineNoteText();
  for (const t of S.tasks) { if (t.url && !t.paused && !waitStart(t)) gate(t, () => load(t, true), true); }
  draw();
}
function load(t, force) {
  const r = rt[t.id], st = r.el.querySelector('.stage');
  r.el.querySelector('.url').value = t.url;
  if (!t.url) { st.innerHTML = '<div class="blank">Type an address above to start this task.</div>'; r.wv = null; setSt(t, { state: '' }); return false; }
  if (!r.wv && waitStart(t)) return false;
  if (!r.wv && t.paused && S.opts.freePaused && !force) { st.innerHTML = `<div class="blank">Paused. Its browser stays closed to save memory; Resume opens it with the same sign-ins.</div>`; setSt(t, { state: '' }); return false; }
  if (!r.wv && maxRun() && openCount() >= maxRun()) { park(t); return false; } // app limit reached: saved, starts when a browser is free
  if (!r.wv) {
    st.innerHTML = '';
    const w = newWebview('persist:task-' + t.id);
    const nav = u => {
      if (!/^https?:/.test(u)) return;
      t.url = u; save();
      const inp = r.el.querySelector('.url'); if (document.activeElement !== inp) inp.value = u;
      try { r.el.querySelector('[data-a=back]').disabled = !w.canGoBack(); r.el.querySelector('[data-a=fwd]').disabled = !w.canGoForward(); } catch (e) {}
      setSt(t, { live: u });
    };
    w.addEventListener('did-start-navigation', e => { if (e.isMainFrame && !e.isInPlace) paced(host(e.url)); }); // every page start counts toward its site's gap, yours and the finder's too
    w.addEventListener('did-start-loading', () => { r.t0 = Date.now(); tr(t, 'load start', r.st.live || t.url); setSt(t, { state: 'loading', err: '' }); });
    const gone = reason => crashed(t, w, reason);
    w.addEventListener('render-process-gone', e => gone(e.details?.reason || e.reason || 'crashed'));
    w.addEventListener('crashed', () => gone('crashed'));
    w.addEventListener('did-stop-loading', () => { done(t); classify(t).then(() => afterLoad(t)); const first = r.st.state !== 'loaded'; setSt(t, { state: 'loaded', at: Date.now() }); if (first && !r.st.err) log(t, 'loaded ' + host(r.st.live || t.url)); });
    w.addEventListener('did-fail-load', e => { if (e.isMainFrame && e.errorCode !== -3) done(t); if (e.isMainFrame && e.errorCode !== -3) setSt(t, { err: (e.errorDescription || "page didn't load").replace(/^ERR_/, '').replace(/_/g, ' ').toLowerCase() }); });
    w.addEventListener('did-navigate', e => { r.code = e.httpResponseCode; tr(t, 'navigate', { code: e.httpResponseCode, url: redact(e.url) }); nav(e.url); applyIdent(t); });
    w.addEventListener('did-navigate-in-page', e => { if (e.isMainFrame) nav(e.url); });
    w.addEventListener('page-title-updated', e => setSt(t, { title: String(e.title || '').slice(0, 200) }));
    w.addEventListener('dom-ready', () => { applyZoom(t); applyIdent(t); if (t.mode === 'assist') helpers(t); });
    w.addEventListener('context-menu', e => webMenu(w, e.params));
    w.addEventListener('ipc-message', e => {
      if (e.channel !== 'status') return;
      const d = e.args[0] || {}, o = { signin: !!d.signin };
      if (d.captcha) { r.capSeen = Date.now(); o.captcha = String(d.captcha).slice(0, 40); }
      if (o.signin && !r.st.signin) log(t, 'is showing a sign-in page');
      setSt(t, o);
    });
    w.src = t.url; st.appendChild(w); r.wv = w;
    setSt(t, { state: 'loading', title: '', captcha: '', signin: false, err: '' });
    siteWarn(t);
    return true;
  }
  if (force) { setSt(t, { state: 'loading', captcha: '', err: '' }); try { r.wv.loadURL(t.url); } catch (e) { r.wv.src = t.url; } siteWarn(t); return true; }
  return false;
}
// ---------- browser crash recovery ----------
// A task's browser process can die (out of memory, a page bug). The task's page is rebuilt in the same profile, so
// sign-ins survive. Three crashes within 10 minutes hold the task for you instead of looping.
function crashed(t, w, reason) {
  const r = rt[t.id]; if (!r || r.wv !== w || reason === 'clean-exit') return;
  const now = Date.now(); r.crashes = (r.crashes || []).filter(x => now - x < 600000); r.crashes.push(now);
  stat(t, 'crashes'); stat0('crashes'); done(t); tr(t, 'crash', reason);
  log(t, `browser crashed (${reason})`, true);
  if (note(t, `Browser crashed (${reason}). ${r.crashes.length >= 3 ? 'It keeps crashing, so the task is held for you.' : 'Reopening it in the same profile.'}`, 'crash')) alarm(t, 'crash');
  try { w.remove(); } catch (e) {}
  r.wv = null;
  if (r.crashes.length >= 3) { r.el.querySelector('.stage').innerHTML = '<div class="blank">This task\'s browser crashed 3 times in 10 minutes. Press Resume to open it again.</div>'; hold(t, 'its browser keeps crashing', 'crash'); setSt(t, { state: '', err: 'browser crashed' }); return; }
  setSt(t, { state: 'loading', err: '' });
  setTimeout(() => { if (rt[t.id] && !r.wv && !t.paused) gate(t, () => { const ok = load(t, true); if (ok) { stat0('recovered'); log(t, 'browser reopened after a crash'); } return ok; }); }, 1500);
}
// ---------- running browsers: saved tasks vs open browsers (Settings → Performance) ----------
// Any number of tasks can be saved. Only running tasks hold a browser. A task over the "Browsers open at once" limit waits
// as "Saved" with no browser and starts (high priority first) as soon as one is free. Paused tasks close their browser too
// (unless switched off in Settings). The profile (persist:task-<id>) stays on disk, so sign-ins and cookies are kept.
const maxRun = () => +S.opts.maxRun || 0; // 0 = no limit
const openCount = () => S.tasks.filter(t => rt[t.id]?.wv).length;
function closeBrowser(t) { // stops everything a task's browser is doing and frees it; the profile is kept
  const r = rt[t.id]; if (!r) return;
  done(t); Q = Q.filter(x => x.t !== t); clearTimeout(r.retryT); r.retryAt = 0; clearTimeout(r.kwT);
  if (r.wv) { const w = r.wv; r.wv = null; try { w.remove(); } catch (e) {} }
}
function park(t) {
  const r = rt[t.id]; closeBrowser(t);
  r.el.querySelector('.stage').innerHTML = `<div class="blank">Saved, not running: ${maxRun()} browsers are open, the app limit in Settings → Performance. It starts by itself when one is free.</div>`;
  setSt(t, { state: 'parked', err: '', captcha: '', stage: '', need: '', title: '', signin: false });
}
// Starts saved tasks while browsers are free. Runs every second and whenever a browser closes.
function admit() {
  const lim = maxRun(), opening = S.tasks.filter(t => !rt[t.id]?.wv && (inflight.has(t.id) || Q.some(x => x.t === t))).length;
  let room = lim ? lim - openCount() - opening : Infinity;
  for (const t of S.tasks.filter(x => rt[x.id]?.st.state === 'parked' && !x.paused && !rt[x.id].wv).sort(byPrio)) {
    if (room <= 0) break; room--;
    setSt(t, { state: '' }); gate(t, () => load(t));
  }
}
// Lowering the limit closes the lowest-priority browsers that aren't busy with you (held, queued, cart, checkout, open on screen).
function enforce() {
  const lim = maxRun(); if (!lim) return admit();
  let over = openCount() - lim; if (over <= 0) return admit();
  const busy = t => { const r = rt[t.id]; return r.hold || r.st.captcha || r.st.need || ['queue', 'cart', 'checkout', 'filling'].includes(r.st.stage) || S.openId === t.id; };
  for (const t of S.tasks.filter(x => rt[x.id]?.wv && !busy(x)).sort((a, b) => byPrio(b, a))) { if (over-- <= 0) break; park(t); log(t, 'browser closed: over the app limit of ' + lim + ' open browsers'); }
}
// Site restrictions are the retailer's, not the app's: warn when more of a site's tasks are running than it allows per shopper.
const siteLimit = url => MSR.retailerFor(url).sessions || 0;
const runningOn = url => { const x = MSR.retailerFor(url); return S.tasks.filter(t => rt[t.id]?.wv && MSR.retailerFor(rt[t.id].st.live || t.url) === x).length; };
function siteWarn(t) {
  const u = rt[t.id]?.st.live || t.url, lim = siteLimit(u); if (!lim) return;
  const n = runningOn(u), x = MSR.retailerFor(u); if (n <= lim) return;
  log(t, `${x.name}: ${n} tasks running at once. The site limits sessions per shopper (about ${lim}) and may block, queue or cancel the extra ones`, true);
  note(t, `${n} ${x.name} tasks are running at once. ${x.name} limits sessions per shopper (about ${lim}), so it may block, queue or cancel some of them. The app's own limit doesn't change the site's rules.`, 'fail');
}
// ---------- host-wide block cool-down ----------
// Returns the active cool-down record for a URL's host, or null once it's expired.
const hostUntil = u => { const h = host(u), r = h && HOST_BLOCK[h]; return r && Date.now() < r.until ? r : null; };
const hostLeft = u => { const r = hostUntil(u); return r ? (r.until - Date.now()) / 1000 : 0; }; // seconds
// Called on every blocked or rate-limited load. Starts the host's shared cool-down and says so, including how many
// other open tasks on that host are paused along with it. While one is running, more blocked loads (other tasks, a
// page you reload yourself) don't stack; a block seen again after it ended makes the next one longer.
function hostBlocked(u, t) {
  const h = host(u); if (!h) return;
  const now = Date.now(), rec = HOST_BLOCK[h] || (HOST_BLOCK[h] = { n: 0, until: 0, at: 0 });
  if (now < rec.until) return;
  if (rec.until && now - rec.until > HOST_QUIET) rec.n = 0; // quiet for an hour since the last one: start over
  rec.n++; rec.at = now;
  const sec = M.backoffDelay(rec.n, { base: BLOCK_COOLDOWN / 1000, max: 3600 });
  rec.until = now + sec * 1000;
  const others = S.tasks.filter(x => x !== t && rt[x.id]?.wv && host(rt[x.id].st.live || x.url) === h).length;
  log(t, `${h} looks like it's blocking this computer, not just this task; ${others ? `pausing it and ${others} other${others === 1 ? '' : 's'} on ${h} ` : 'pausing '}for ${M.dur(sec)}${rec.n > 1 ? ` (block ${rec.n} in a row, so longer)` : ''}`, true);
}
// A page on the host loaded normally after the block was seen (you refreshed it, or solved the step): the site is
// letting this computer in again, so the other tasks carry on now instead of waiting out the rest. Loads that were
// already under way when the block came in don't count: a rate limit often lets some requests through.
function hostOk(u, t, t0) {
  const h = host(u), rec = h && HOST_BLOCK[h]; if (!rec || Date.now() >= rec.until || !t0 || t0 < rec.at) return;
  rec.until = Date.now();
  log(t, `${h} loads normally again; its other tasks carry on`);
}
// Seconds of spread for tasks resuming together after a host's cool-down, so they don't all reload in the same moment.
const spread = () => 2 + Math.random() * 30;
const timers = {};
function arm(t) {
  clearInterval(timers[t.id]); if (rt[t.id]) rt[t.id].nextAt = 0;
  if (!+t.every) return;
  // Jitter the interval slightly so multiple tasks don't fire in lockstep.
  const base = Math.max(+t.every, minEveryOf(t)) * 1000; // a retailer's minimum interval wins over a faster setting
  const jitter = Math.floor(base * 0.15);
  const interval = base + Math.floor(Math.random() * jitter) - Math.floor(jitter / 2), ms = Math.max(15000, interval);
  // Tasks on the same site take turns: each one's first check is pushed back by its share of the interval, so
  // several tasks armed together (startup, Start all) check that site one after another instead of in a burst.
  const h = host(rt[t.id]?.st.live || t.url), peers = S.tasks.filter(x => +x.every && host(rt[x.id]?.st.live || x.url) === h);
  const phase = h && peers.length > 1 ? Math.floor(ms * Math.max(0, peers.indexOf(t)) / peers.length) : 0;
  if (rt[t.id]) rt[t.id].nextAt = Date.now() + ms + phase;
  const tick = () => {
    const w = rt[t.id]?.wv, s = rt[t.id]?.st || {}, r = rt[t.id];
    if (r) r.nextAt = Date.now() + ms;
    if (!w || t.paused || r?.hold || r?.retryAt > Date.now()) return; // paused, or a backoff retry is already scheduled
    // Never refresh while holding a queue place, blocked, or on a page that already needs attention.
    if (s.stage === 'queue' || s.stage === 'blocked') return;
    if (t.mode === 'assist' && (t.paused || s.need || s.captcha || /^(searching|crawling|opening)$/.test(r?.kw || ''))) return;
    // Skip reload when already on a useful page (product / cart / checkout).
    // Exception: a product page with price/stock alerts on is refreshed, since that is how changes are seen.
    if (['product', 'cart', 'checkout', 'filling', 'confirmed'].includes(s.stage) && !(s.stage === 'product' && monOn(t))) return;
    // Respect a recent block cool-down: this task's own, and its host's shared one (another task on the same
    // site may have been the one that actually saw the block).
    if (r?.blockUntil && Date.now() < r.blockUntil) return;
    if (hostUntil(s.live || t.url)) return;
    if (OFFLINE) return; // nothing to gain while the computer is offline
    const lead = leaderOf(t); if (lead) { SHARED++; tr(t, 'shared check', lead.name); return; } // another task checks this product
    gate(t, () => { w.reload(); });
  };
  timers[t.id] = setTimeout(() => { tick(); timers[t.id] = setInterval(tick, ms); }, ms + phase); // clearInterval clears either
}
// ---------- manual intervention ----------
// When a task hits something only you can do (a robot check, a blocked page), it holds: no refreshes, retries
// or finder steps, and its browser stays open for you. Once the step is gone, it says so and waits for Resume.
function hold(t, why, kind) {
  const r = rt[t.id]; if (!r || (r.hold && !r.hold.cleared && r.hold.kind === kind)) return;
  r.hold = { why, kind, at: Date.now() };
  IVH.unshift({ at: Date.now(), id: t.id, task: t.name, kind, why: redact(why) }); saveIvh();
  clearTimeout(r.retryT); r.retryAt = 0; clearTimeout(r.kwT);
  log(t, 'held for you: ' + why + '. The page stays open; nothing refreshes until you press Resume', true);
  shot(t, why); setSt(t, {});
}
function holdCleared(t) {
  const r = rt[t.id]; if (!r?.hold || r.hold.cleared) return;
  r.hold.cleared = Date.now();
  const iv = IVH.find(x => x.id === t.id && !x.done); if (iv) { iv.cleared = Date.now(); saveIvh(); }
  log(t, 'the step looks done. Press Resume to carry on'); note(t, 'Step cleared. Press Resume to carry on', 'cleared');
  setSt(t, {});
}
function unhold(t) {
  const r = rt[t.id]; if (!r?.hold) return;
  const iv = IVH.find(x => x.id === t.id && !x.done); if (iv) { iv.done = Date.now(); saveIvh(); }
  r.hold = null; r.st.need = ''; r.el.classList.remove('alert');
  log(t, 'resumed after you stepped in'); arm(t); setSt(t, {});
  if (!r.wv && t.url && !t.paused) { r.crashes = []; gate(t, () => load(t, true), true); }
  if (t.mode === 'assist' && !t.paused && r.st.state === 'loaded') assistAfterLoad(t, '', r.st.stage || '');
}

// ---------- per-task stats (this session) and screenshots for debugging ----------
// App-wide counters for Analytics (this session): notifications recorded and delivered, crashes, recoveries.
const ST0 = { since: Date.now(), notes: 0, delivered: 0, crashes: 0, recovered: 0 };
const stat0 = k => { ST0[k] = (ST0[k] || 0) + 1; };
function stat(t, k, v) {
  const r = rt[t.id]; if (!r) return;
  const s = r.stats = r.stats || { checks: 0, fails: 0, alerts: 0, ms: 0, timed: 0, crashes: 0, since: Date.now(), upMs: 0, upAt: 0 };
  if (k === 'ms') { s.ms += v; s.timed++; s.last = v; } else s[k]++;
}
const statTxt = t => { const s = rt[t.id]?.stats; return s ? `${s.checks} check${s.checks === 1 ? '' : 's'}${s.fails ? ` · ${s.fails} failed` : ''}${s.timed ? ` · ${(s.ms / s.timed / 1000).toFixed(1)}s avg` : ''}` : '—'; };
let SHOTS = [];
async function shot(t, why) {
  const r = rt[t.id]; if (!r?.wv) return;
  try {
    // Hidden (minimized) tasks don't draw, so let this one draw off-screen for a moment while the picture is taken.
    const hidden = getComputedStyle(r.el).visibility === 'hidden';
    if (hidden) { r.el.classList.add('snap'); await new Promise(res => setTimeout(res, 400)); }
    let img; try { img = await Promise.race([r.wv.capturePage(), new Promise(res => setTimeout(res, 3000))]); } finally { r.el.classList.remove('snap'); } // a capture can hang mid-navigation: never leave the task drawn over the app
    if (!img || img.isEmpty?.()) return;
    const sz = img.getSize(); if (sz.width > 900) img = img.resize({ width: 900 });
    SHOTS.unshift({ id: t.id, task: t.name, at: Date.now(), why, url: img.toDataURL() }); SHOTS.length = Math.min(SHOTS.length, 12);
    draw(); if (histId === t.id) drawHist();
  } catch (e) {}
}
const PRIO = { high: 0, normal: 1, low: 2 }, byPrio = (a, b) => (PRIO[a.prio] ?? 1) - (PRIO[b.prio] ?? 1);

// ---------- load slots: how many tasks load at once (Settings → Performance) ----------
// Automatic loads (startup, auto-refresh, retries) wait for a free slot, high priority first. Loads you start go straight away.
// Per site, too: at most "Pages loading at once per site" from one site at a time, and "Gap between pages on the same
// site" between page-load starts there, so many tasks on one site reach it one after another instead of all at once. A
// task waiting for its site doesn't hold up tasks on other sites. Loads you start for several tasks at once (Resume on
// a selection, Send link to tasks) are paced the same way but don't wait out a block cool-down.
let Q = []; const inflight = new Map();
const HOST_NEXT = {}; // host -> earliest start for the next paced page load there
const taskHost = t => host(rt[t.id]?.st.live || t.url);
const coolLeft = h => { const x = h && HOST_BLOCK[h]; return x && Date.now() < x.until ? x.until - Date.now() : 0; }; // ms
// Per-retailer overrides (Settings → Retailers): S.opts.rset[id].conc and .gap; unset means the app-wide value above.
const rsHost = h => { const x = h && MSR.retailerFor('https://' + h + '/'); return (x && x.id !== 'generic' && S.opts.rset?.[x.id]) || {}; };
const siteConcOf = h => { const v = rsHost(h).conc; return v == null ? +S.opts.siteConc || 0 : +v; };
const siteGapOf = h => { const v = rsHost(h).gap; return v == null ? +S.opts.siteGap || 0 : +v; };
function paced(h) { const g = siteGapOf(h); if (h && g) HOST_NEXT[h] = Math.max(HOST_NEXT[h] || 0, Date.now() + g * 1000 * (1 + Math.random() * 0.3)); }
function gate(t, fn, manual) {
  if (inflight.has(t.id)) { if (manual) { try { fn(); } catch (e) {} return; } DUPS++; return; } // this task's page is already loading: a second request would only repeat it (yours replaces it)
  const q = Q.find(x => x.t === t); if (q) { q.fn = fn; q.manual = q.manual || !!manual; } else Q.push({ t, fn, at: Date.now(), manual: !!manual });
  pump();
}
let pumpT = 0;
function pump() {
  const lim = +S.opts.concurrency || 0, now = Date.now(), busy = {}; let wake = Infinity;
  for (const id of inflight.keys()) { const x = S.tasks.find(t => t.id === id), h = x && taskHost(x); if (h) busy[h] = (busy[h] || 0) + 1; }
  Q.sort((a, b) => byPrio(a.t, b.t) || b.manual - a.manual || a.at - b.at); // what you just did goes before automatic loads
  for (let i = 0; i < Q.length && (!lim || inflight.size < lim);) {
    const q = Q[i], t = q.t; if (!rt[t.id]) { Q.splice(i, 1); continue; }
    const r = rt[t.id], idle = !t.url || (!r.wv && (waitStart(t) || (maxRun() && openCount() >= maxRun()))); // load() won't reach the site (it parks or waits): no turn needed
    const h = !idle && taskHost(t); let at = 0; q.wait = '';
    if (h && !q.manual && coolLeft(h)) { q.wait = 'cool'; at = now + coolLeft(h); } // its site is cooling down after a block
    else if (h && siteConcOf(h) && (busy[h] || 0) >= siteConcOf(h)) q.wait = 'site'; // picked up when one of them finishes (done → pump)
    else if (h && HOST_NEXT[h] > now) { q.wait = 'site'; at = HOST_NEXT[h]; }
    if (q.wait) { if (at) wake = Math.min(wake, at); i++; continue; }
    Q.splice(i, 1);
    const prev = HOST_NEXT[h]; inflight.set(t.id, now); if (h) { busy[h] = (busy[h] || 0) + 1; paced(h); }
    let started = false; try { started = q.fn() !== false; } catch (e) {}
    if (!started) { inflight.delete(t.id); if (h) { busy[h]--; HOST_NEXT[h] = prev; } } // nothing loaded: give the turn back
  }
  clearTimeout(pumpT); if (wake < Infinity) pumpT = setTimeout(pump, Math.max(50, wake - Date.now() + 20));
  draw();
}
let DUPS = 0; // automatic loads skipped because one was already running (Analytics)
function done(t) { if (inflight.delete(t.id)) pump(); }
window.msmDebug = () => ({ queued: Q.map(x => x.t.name), loading: [...inflight.keys()].map(id => S.tasks.find(t => t.id === id)?.name || id), open: S.tasks.filter(t => rt[t.id]?.wv).map(t => ({ name: t.name, stage: rt[t.id].st.stage || '', need: rt[t.id].st.need || '', hold: !!rt[t.id].hold, lead: leaderOf(t)?.name || '' })), counters: { ...ST0, dups: DUPS, shared: SHARED, offline: OFFLINE }, hosts: hostReport() }); // for tests and troubleshooting
// Hosts that blocked this computer this session: how many blocks in a row, and how long the current cool-down has left.
const hostReport = () => Object.fromEntries(Object.entries(HOST_BLOCK).map(([h, x]) => [h, { blocks: x.n, at: x.at, until: x.until, left: Math.max(0, Math.round((x.until - Date.now()) / 1000)) }]));
// Page-load timeout: a load still spinning after the limit is stopped and counted as a failure (then retried with backoff).
function checkTimeouts() {
  const lim = (+S.opts.timeout || 0) * 1000, now = Date.now();
  for (const t of S.tasks) {
    const r = rt[t.id]; if (!r?.wv) continue;
    if (lim && r.st.state === 'loading' && r.t0 && now - r.t0 > lim && !inQueue(t)) {
      r.t0 = 0; setSt(t, { err: `page took over ${S.opts.timeout}s to load (timed out)` }); try { r.wv.stop(); } catch (e) {}
      done(t); scheduleRetry(t, `Page took over ${S.opts.timeout}s to load (timed out)`); // a stopped load doesn't always report back
    }
  }
  for (const [id, at] of inflight) if (now - at > (lim || 60000) + 15000) { inflight.delete(id); pump(); } // never let a slot get stuck
}
// Scheduled stop: the task pauses itself at the time you set.
// Scheduled starts and stops are checked once a second, so they stay on time after the computer sleeps
// and work for dates any distance ahead (browser timers can't wait longer than about 24 days).
function checkSchedules() {
  const now = Date.now();
  for (const t of S.tasks) {
    const r = rt[t.id]; if (!r) continue;
    const at = startOf(t) ? new Date(startOf(t)).getTime() : 0;
    if (r.st.state === 'waiting' && !t.paused && at && at <= now) { log(t, 'started on schedule'); setSt(t, { state: '' }); gate(t, () => load(t)); }
    const end = t.stop ? new Date(t.stop).getTime() : 0;
    if (end && end <= now && !t.paused) { log(t, 'stopped on schedule'); t.stop = undefined; pauseTask(t); save(); }
  }
}

// A refresh you asked for: clears any retry count and loads the page again.
// With paced (Resume on a selection), it takes its turn on its site like an automatic load, minus any block cool-down.
function refresh(t, paced) {
  const r = rt[t.id]; if (!r) return;
  clearTimeout(r.retryT); r.retryAt = 0; r.fails = 0;
  const go = () => { if (!r.wv) return load(t, true); try { r.wv.reload(); } catch (e) { return load(t, true); } };
  paced ? gate(t, go, true) : go();
}

// ---------- computer offline / back online ----------
// While the computer has no network, refreshes and retries wait instead of failing and using up retry attempts.
// When it's back, tasks that failed in the meantime load again (through the loading slots).
let OFFLINE = !navigator.onLine;
window.addEventListener('offline', () => { OFFLINE = true; log(null, 'This computer went offline: refreshes and retries wait until it is back', true); note(null, 'This computer went offline. Tasks wait and keep their place; nothing retries until the connection is back.', 'network'); draw(); });
window.addEventListener('online', () => {
  OFFLINE = false; const back = S.tasks.filter(t => rt[t.id]?.wv && !t.paused && !rt[t.id].hold && (rt[t.id].st.err || rt[t.id].retryAt));
  log(null, `Back online: ${back.length} task${back.length === 1 ? '' : 's'} with errors load again`); note(null, 'Back online.', 'network');
  // Reconnecting shouldn't dogpile a host that was already cooling down before the outage; those pick back up on
  // their own once the cool-down clears (arm()'s tick and the retry timer both re-check it).
  for (const t of back) { const r = rt[t.id]; if (hostUntil(r.st.live || t.url)) continue; clearTimeout(r.retryT); r.retryAt = 0; gate(t, () => { try { r.wv.reload(); } catch (e) { return load(t, true); } }); }
  draw();
});
// ---------- retries with exponential backoff ----------
const retryLimit = () => +S.opts.retry?.limit || 0; // 0 = keep trying
function scheduleRetry(t, why, minSec) {
  const r = rt[t.id]; if (!r || t.paused || r.hold) return;
  clearTimeout(r.retryT);
  if (OFFLINE) { r.retryAt = 0; r.retryWhy = why; log(t, why.toLowerCase() + '; waiting for the connection to come back'); setSt(t, {}); return; } // retried when back online, without counting
  r.fails = (r.fails || 0) + 1; r.retryWhy = why; stat(t, 'fails');
  if (r.fails === 1) { shot(t, why); if (failCat(why) === 'Network' && note(t, 'Network problem: ' + why + '. Retrying with backoff.', 'network')) alarm(t, 'network'); }
  tr(t, 'retry', { n: r.fails, why });
  if (retryLimit() && r.fails > retryLimit()) {
    r.retryAt = 0;
    log(t, `stopped retrying after ${retryLimit()} tries (${why.toLowerCase()}); press Refresh to try again`, true);
    if (note(t, `Stopped retrying after ${retryLimit()} tries: ${why}`, 'fail')) alarm(t, 'fail');
    setSt(t, { err: `${why.toLowerCase()} (gave up after ${retryLimit()} tries)` });
    return;
  }
  const sec = Math.max(minSec || 0, M.backoffDelay(r.fails, S.opts.retry));
  r.retryAt = Date.now() + sec * 1000;
  log(t, `${why.toLowerCase()}; retry ${r.fails}${retryLimit() ? '/' + retryLimit() : ''} in ${M.dur(sec)}`, true);
  const fire = () => {
    r.retryAt = 0;
    if (t.paused || r.hold || inQueue(t) || !r.wv) return;
    const left = hostLeft(r.st.live || t.url); // the host's cool-down outlasted this retry: wait it out too, then take a turn
    if (left) { const w = (left + spread()) * 1000; r.retryAt = Date.now() + w; r.retryT = setTimeout(fire, w); setSt(t, {}); return; }
    gate(t, () => { try { r.wv.reload(); } catch (e) { return load(t, true); } });
  };
  r.retryT = setTimeout(fire, sec * 1000);
  setSt(t, {});
}
// Runs after every page load: retry bookkeeping, then price / stock reading and alerts.
async function afterLoad(t) {
  const r = rt[t.id]; if (!r?.wv) return;
  const t0 = r.t0; if (r.t0) { stat(t, 'ms', Date.now() - r.t0); r.t0 = 0; }
  stat(t, 'checks');
  if (r.retryAt > Date.now()) return; // a retry is already booked (for example after a timeout)
  const s = r.st, u = s.live || t.url, rateLimited = [429, 503].includes(r.code) || /too many requests|rate limit/i.test(s.title || '');
  if (s.err) return scheduleRetry(t, s.err[0].toUpperCase() + s.err.slice(1));
  // Rate limits: wait out the block cool-down at least (the host's shared one, if that's longer), and back off further
  // each time. Other blocks stay paused for you (see classify).
  if (rateLimited) { hostBlocked(u, t); return scheduleRetry(t, 'Rate limited by the site', Math.max(BLOCK_COOLDOWN / 1000, hostLeft(u))); }
  if (s.stage === 'blocked') { hold(t, 'the site blocked this page', 'blocked'); return; }
  if (r.hold?.kind === 'blocked' && !r.hold.cleared) holdCleared(t);
  tr(t, 'loaded', { ms: r.stats?.last, code: r.code, stage: s.stage || '' });
  if (r.fails) log(t, 'loaded again after ' + r.fails + ' retr' + (r.fails === 1 ? 'y' : 'ies'));
  r.fails = 0; r.retryAt = 0; clearTimeout(r.retryT); t.okAt = Date.now(); hostOk(u, t, t0);
  if (s.stage === 'queue') return;
  await siteNeeds(t);
  if (r.hold && !r.hold.cleared) return;
  await readProd(t);
  if (!r.envAt || Date.now() - r.envAt > 1800000) { r.envAt = Date.now(); checkEnv(t); }
}

// ---------- product monitor: price, stock and sizes on every load ----------
const monOn = t => { const m = t.mon || {}; return !!(m.stock || m.drop || m.change || m.size || m.text || m.page || (m.below !== '' && m.below != null)); };
async function readProd(t, again) {
  const r = rt[t.id]; if (!r?.wv) return;
  const spec = retailerSpec(t);
  const t0 = performance.now();
  let p = null; try { p = await r.wv.executeJavaScript(`(${MSR.readRetailer.toString()})(${JSON.stringify(spec)}, ${M.readProduct.toString()})`); } catch (e) {}
  if (!p) return;
  if (p.hint && p.hint !== t.hint) { t.hint = p.hint; if (spec.id === 'generic' && MSR.retailerFor(t.url, p.hint).id !== 'generic') { save(); return readProd(t, again); } }
  noteHealth(t, spec, p, performance.now() - t0, again);
  const found = p.price != null || p.avail || p.sizes.length || p.src === 'json-ld';
  const page = r.st.live || t.url;
  if (!found || (p.price == null && !again)) { // prices often draw in after load
    if (!again) setTimeout(() => readProd(t, true), 3000);
    if (!found) { if (again && t.last?.url === page) { t.last = null; save(); draw(); } return; } // nothing readable any more: don't show a stale reading
  }
  await applyReading(t, p, page, spec);
  for (const f of followers(t)) await applyReading(f, p, page, spec, t); // the same product's other tasks get this reading instead of loading the page themselves
  save(); draw();
}
// ---------- shared checks: several tasks on the same product ----------
// When tasks watch the same product page, one of them (highest priority, then first in the list) checks it and the others
// take its reading and run their own alerts. Their pages, carts and sign-ins stay their own and aren't touched. A task that
// watches page text or page changes, is on another page, is held, or whose leader isn't checking, checks for itself.
const productKey = u => { try { const x = new URL(u); return (x.hostname.replace(/^www\./, '') + x.pathname.replace(/\/+$/, '')).toLowerCase(); } catch (e) { return ''; } };
const shareable = t => { const r = rt[t.id], m = t.mon || {}; return S.opts.share !== false && r?.wv && !t.paused && !r.hold && !r.st.captcha && r.st.stage === 'product' && monOn(t) && !m.text && !m.page && !(t.mode === 'assist' && r.kw && r.kw !== 'found'); };
const healthy = t => { const r = rt[t.id]; return shareable(t) && +t.every > 0 && !r.retryAt && !r.st.err && !(r.blockUntil > Date.now()); }; // a block long past doesn't bar it from checking for the others
function leaderOf(t) {
  if (!shareable(t)) return null;
  const k = productKey(rt[t.id].st.live || t.url); if (!k) return null;
  const same = S.tasks.filter(x => healthy(x) && productKey(rt[x.id].st.live || x.url) === k);
  same.sort((a, b) => byPrio(a, b) || (Math.max(+a.every, minEveryOf(a)) - Math.max(+b.every, minEveryOf(b))) || S.tasks.indexOf(a) - S.tasks.indexOf(b));
  return same[0] && same[0] !== t ? same[0] : null;
}
const followers = t => S.tasks.filter(x => x !== t && leaderOf(x) === t);
let SHARED = 0; // page loads saved by shared checks (Analytics)

async function applyReading(t, p, page, spec, from) {
  const r = rt[t.id]; if (!r) return;
  if (from) { p = JSON.parse(JSON.stringify(p)); r.shared = { from: from.name, at: Date.now() }; } else r.shared = null;
  const prev = t.last && t.last.url === page ? t.last : null;
  r.prod = p;
  const m = t.mon || {};
  const finding = t.mode === 'assist' && r.kw && r.kw !== 'found'; // the keyword finder is still moving between pages
  if (monOn(t) && !t.paused && !finding) {
    const hits = M.productAlerts(prev, p, m); // several rules can fire on one check: they go out as one notification
    if (!from && (m.text || m.page)) {
      let tx = ''; try { tx = await r.wv.executeJavaScript(`(document.body ? document.body.innerText : '').slice(0, 30000)`); } catch (e) {}
      if (m.text && tx.toLowerCase().includes(m.text.toLowerCase()) && !(prev && prev.textHit)) hits.push({ kind: 'text', msg: `Found "${m.text}"` });
      p.textHit = !!(m.text && tx.toLowerCase().includes(m.text.toLowerCase()));
      const sig = tx.replace(/\d{1,2}:\d{2}(:\d{2})?|\s+/g, ' ').trim().slice(0, 20000);
      let h = 0; for (let i = 0; i < sig.length; i++) h = (h * 31 + sig.charCodeAt(i)) | 0;
      if (m.page && prev && prev.sig != null && prev.sig !== h) hits.push({ kind: 'page', msg: 'Page changed' });
      p.sig = h;
    }
    if (p.confidence === 'low' && p.issues?.length && !r.lowWarned) { r.lowWarned = true; log(t, 'low-confidence reading: ' + p.issues.join('; '), true); }
    if (p.confidence !== 'low') r.lowWarned = false;
    if (hits.length) alertMon(t, hits.map(a => a.msg).join(' · ') + (p.confidence === 'low' && p.issues?.length ? ' (sources disagree — check the page)' : ''), hits.some(a => a.kind === 'stock' || a.kind === 'size') ? 'stock' : hits[0].kind);
  }
  const was = t.last || {};
  if (prev && prev.price != null && p.price != null && p.price !== prev.price) log(t, `price ${M.money(prev.price, prev.currency)} → ${M.money(p.price, p.currency)}`);
  if (prev && prev.avail && p.avail && p.avail !== prev.avail) log(t, p.avail === 'in' ? 'now in stock' : 'now sold out', p.avail !== 'in');
  if (t.autoName && p.name && p.name !== t.name) { t.name = p.name.slice(0, 60); r.el.querySelector('.nm').textContent = t.name; r.el.querySelector('.pstat span').textContent = 'Profile: ' + t.name; }
  t.last = { url: page, name: p.name, price: p.price, currency: p.currency, avail: p.avail, sizes: p.sizes, sku: p.sku || undefined, via: spec.id, confidence: p.confidence || undefined, issues: p.issues?.length ? p.issues : undefined, at: Date.now(), textHit: p.textHit, sig: p.sig ?? was.sig };
  if (from) { t.okAt = Date.now(); stat(t, 'checks'); }
}
// ---------- retailer integrations (retailers.js) ----------
// Per-retailer settings the user can change: S.opts.rset[id] = { minEvery, off }. "off" means: use the generic reader.
const retailerSpec = t => { const x = MSR.retailerFor(t.url, t.hint); return S.opts.rset?.[x.id]?.off ? MSR.GENERIC : x; };
const minEveryOf = t => { const x = MSR.retailerFor(t.url, t.hint); return +(S.opts.rset?.[x.id]?.minEvery ?? x.minEvery) || 0; };
const RH = {}; // integration health this session: { [id]: { ok, fallback, none, ms, at, warned } }
function noteHealth(t, spec, p, ms, again) {
  const h = MSR.health(spec, p); if (h === 'none' && !again) return; // the reader tries once more after 3s
  const x = RH[spec.id] = RH[spec.id] || { ok: 0, fallback: 0, none: 0, ms: 0, n: 0 };
  x[h]++; x.ms += ms; x.n++; x.at = Date.now(); x.last = h;
  if (h === 'fallback' && !x.warned) { x.warned = true; const m = `${spec.name}: the page didn't match the ${spec.name} integration (its layout may have changed). Readings come from the generic reader until it's updated.`; log(t, m, true); note(t, m, 'integration'); }
  if (h === 'ok') x.warned = false;
}
function alertMon(t, msg, kind) {
  stat(t, 'alerts');
  need(t, msg, kind === 'stock' || kind === 'size' || kind === 'text' || kind === 'page' ? 'stock' : 'price');
  if (kind === 'stock' || kind === 'size') highlightCart(t);
}
function stockTxt(t) {
  const p = t.last; if (!p) return ['', '—'];
  const sz = (p.sizes || []).filter(s => s.in).map(s => s.v);
  if (p.avail === 'in') return ['ok', 'In stock' + (p.sizes?.length ? ` (${sz.length}/${p.sizes.length} sizes)` : '')];
  if (p.avail === 'out') return ['bad', 'Sold out'];
  return ['', 'Unknown'];
}
const priceTxt = t => t.last?.price != null ? M.money(t.last.price, t.last.currency) : '—';

// How big the page is drawn. Full view uses the task's own zoom (100% by default).
// The small preview and grid tiles default to "Fit": the page keeps its normal desktop layout and is shrunk to fit the box.
const scaleFor = (t, el) => {
  if (el.classList.contains('dock') || el.classList.contains('mirror')) return +t.zoom || 1; // the solve panel shows the page at its real size
  const mode = el.classList.contains('open') ? 'full' : el.classList.contains('peek') ? 'peek' : document.body.classList.contains('gridview') ? 'grid' : 'full';
  const v = mode === 'peek' ? S.opts.peekScale : mode === 'grid' ? S.opts.gridScale : (+t.zoom || 1);
  if (v !== 'fit') return +v || 1;
  const w = el.getBoundingClientRect().width || 1280;
  return Math.max(0.25, Math.min(1, Math.round(w / 1280 * 100) / 100));
};
function applyZoom(t) { const r = rt[t.id]; if (!r?.wv) return; const z = scaleFor(t, r.el); if (r.z === z) return; try { r.wv.setZoomFactor(z); r.z = z; } catch (e) {} }
const zoomAll = () => S.tasks.forEach(t => { if (rt[t.id]) { rt[t.id].z = null; applyZoom(t); } });

// ---------- solve panel: tasks that need you, one at a time, enlarged at the side or in their own window ----------
// The task's own page is shown (its live browser, its session), large enough to work in. You solve the check or press the
// button yourself; the app never answers or clicks it. Cycle with ‹ ›, pick a task from the row, switch to all tasks,
// open one full size, or pop the panel out to its own window for another monitor.
const SOLVE = { on: false, id: null, all: false, pop: false, popW: 1100, popH: 720, lastMeta: '' };
const needsYou = t => { const r = rt[t.id]; return !!(r && (r.hold || r.st.captcha || r.st.need)); };
const solveList = () => S.tasks.filter(t => t.url && rt[t.id] && (SOLVE.all || needsYou(t))).sort((a, b) => (needsYou(b) - needsYou(a)) || byPrio(a, b) || S.tasks.indexOf(a) - S.tasks.indexOf(b));
function solveTo(id) { SOLVE.on = true; const cur = S.tasks.find(t => t.id === SOLVE.id); if (id && (!cur || !needsYou(cur) || SOLVE.id === id)) SOLVE.id = id; pickSolve(); draw(); }
function pickSolve() { const L = solveList(); if (!L.some(t => t.id === SOLVE.id)) SOLVE.id = L[0]?.id || null; if (S.peekId === SOLVE.id) S.peekId = null; }
function stepSolve(d) { const L = solveList(); if (!L.length) return; const i = L.findIndex(t => t.id === SOLVE.id); SOLVE.id = L[(i + d + L.length) % L.length].id; draw(); }
function closeSolve() { if (SOLVE.pop && API.solvePop) API.solvePop(false); SOLVE.on = false; SOLVE.pop = false; draw(); }
function solveMeta() {
  const L = solveList(), t = S.tasks.find(x => x.id === SOLVE.id), r = t && rt[t.id], b = r?.wv?.getBoundingClientRect();
  return { id: t?.id || '', name: t?.name || 'Solve', why: t ? label(t)[1] : '', idx: t ? L.indexOf(t) + 1 : 0, total: L.length, hold: !!r?.hold, cart: !!r?.cartReady, all: SOLVE.all, w: b ? Math.round(b.width) : 0, h: b ? Math.round(b.height) : 0,
    list: L.slice(0, 60).map(x => ({ id: x.id, name: x.name, why: label(x)[1] })) };
}
function drawSolve() {
  const dock = $('solveDock'); if (!dock) return;
  const n = S.tasks.filter(needsYou).length; $('solveBadge').textContent = n || '';
  if (SOLVE.on) pickSolve();
  const showDock = SOLVE.on && !SOLVE.pop;
  dock.hidden = !showDock; document.body.classList.toggle('docked', showDock);
  if (showDock) document.body.style.setProperty('--dock-w', (S.opts.solveW || Math.max(480, Math.round(innerWidth * 0.42))) + 'px');
  const m = solveMeta();
  if (showDock) {
    $('sdName').textContent = m.id ? m.name : 'Solve'; $('sdCount').textContent = m.total ? `${m.idx} of ${m.total}` : ''; $('sdWhy').textContent = m.why;
    $('sdResume').hidden = !m.hold; if ($('sdCart')) $('sdCart').hidden = !m.cart; $('sdShow').value = SOLVE.all ? 'all' : 'need'; $('sdEmpty').hidden = !!m.id; $('sdFocus').disabled = !m.id; $('sdPop').hidden = !API.solvePop;
    const chips = m.list.map(x => `<button type="button" data-solve="${esc(x.id)}" class="${x.id === m.id ? 'on' : ''}">${esc(x.name)}<span class="sub"> ${esc(x.why)}</span></button>`).join('');
    if ($('sdChips').dataset.k !== chips) { $('sdChips').innerHTML = chips; $('sdChips').dataset.k = chips; }
  }
  if (SOLVE.pop && API.solveShow) { const k = JSON.stringify(m); if (k !== SOLVE.lastMeta) { SOLVE.lastMeta = k; let wc = null; try { wc = rt[m.id]?.wv?.getWebContentsId() ?? null; } catch (e) {} API.solveShow(wc, m); } }
}
// Puts the chosen task's page into the panel (or, while popped out, keeps it drawn at the pop-out window's size).
function placeSolve() {
  const id = SOLVE.on && S.openId !== SOLVE.id ? SOLVE.id : null;
  for (const t of S.tasks) {
    const el = rt[t.id]?.el; if (!el) continue;
    if (t.id !== id) { if (el.classList.contains('dock') || el.classList.contains('mirror')) { el.classList.remove('dock', 'mirror'); el.style.cssText = ''; rt[t.id].z = null; applyZoom(t); } continue; }
    if (SOLVE.pop) { el.classList.remove('dock'); el.classList.add('mirror'); Object.assign(el.style, { width: SOLVE.popW + 'px', height: (SOLVE.popH + el.querySelector('.pbar').offsetHeight + el.querySelector('.pstat').offsetHeight) + 'px', left: '', top: '' }); }
    else { const r = $('solveHost').getBoundingClientRect(); el.classList.remove('mirror'); el.classList.add('dock'); Object.assign(el.style, { left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px' }); }
    applyZoom(t);
  }
}
$('solveBtn').onclick = () => SOLVE.on ? closeSolve() : solveTo(null);
$('sdPrev').onclick = () => stepSolve(-1); $('sdNext').onclick = () => stepSolve(1);
$('sdClose').onclick = closeSolve;
$('sdShow').onchange = () => { SOLVE.all = $('sdShow').value === 'all'; draw(); };
$('sdResume').onclick = () => { const t = S.tasks.find(x => x.id === SOLVE.id); if (t) unhold(t); };
if ($('sdCart')) $('sdCart').onclick = () => { const t = S.tasks.find(x => x.id === SOLVE.id); if (t) addToCart(t); };
$('sdFocus').onclick = () => { if (SOLVE.id) openTask(SOLVE.id); };
$('sdPop').onclick = async () => { if (!API.solvePop) return; SOLVE.pop = true; SOLVE.lastMeta = ''; await API.solvePop(true); draw(); };
$('sdChips').addEventListener('click', e => { const b = e.target.closest('[data-solve]'); if (b) { SOLVE.id = b.dataset.solve; draw(); } });
$('sdResize').addEventListener('mousedown', e => { e.preventDefault(); const move = ev => { S.opts.solveW = Math.max(380, Math.min(innerWidth - 420, innerWidth - ev.clientX)); draw(); requestAnimationFrame(() => { placeSolve(); place(); }); }; const up = () => { removeEventListener('mousemove', move); removeEventListener('mouseup', up); save(); }; addEventListener('mousemove', move); addEventListener('mouseup', up); });
if (API.onSolveCmd) API.onSolveCmd(c => {
  if (c.cmd === 'step') stepSolve(c.d);
  if (c.cmd === 'pick' && S.tasks.some(t => t.id === c.id)) SOLVE.id = c.id;
  if (c.cmd === 'all') SOLVE.all = !!c.on;
  if (c.cmd === 'resume') { const t = S.tasks.find(x => x.id === SOLVE.id); if (t) unhold(t); }
  if (c.cmd === 'focus') { if (SOLVE.id) { API.solvePop(false); openTask(SOLVE.id); } }
  if (c.cmd === 'dock') API.solvePop(false);
  if (c.cmd === 'closed') { SOLVE.pop = false; }
  if (c.cmd === 'size') { SOLVE.popW = Math.max(320, c.w | 0); SOLVE.popH = Math.max(240, c.h | 0); SOLVE.lastMeta = ''; requestAnimationFrame(placeSolve); }
  draw();
});
window.msmSolve = () => ({ ...SOLVE, meta: solveMeta() }); // for tests

// ---------- small preview inside the task list ----------
function peek(id) { S.peekId = S.peekId === id ? null : id; draw(); }
function placePeek() {
  const host = S.peekId && !S.openId ? document.querySelector(`.page.on .peekhost[data-id="${S.peekId}"]`) : null;
  for (const t of S.tasks) {
    const el = rt[t.id]?.el; if (!el) continue;
    const on = !!host && t.id === S.peekId;
    if (!on) { if (el.classList.contains('peek')) { el.classList.remove('peek'); el.style.cssText = ''; rt[t.id].z = null; applyZoom(t); } continue; }
    const r = host.getBoundingClientRect(), c = $('content').getBoundingClientRect(), top = c.top + $('top').offsetHeight;
    el.classList.add('peek');
    Object.assign(el.style, { left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px',
      clipPath: `inset(${Math.max(0, top - r.top)}px 0 ${Math.max(0, r.bottom - c.bottom)}px 0 round 10px)` });
    applyZoom(t);
  }
}
function openTask(id) {
  S.openId = id;
  if (id && rt[id]?.st.need) { rt[id].st.need = ''; rt[id].el.classList.remove('alert'); }
  document.body.classList.toggle('gridview', page === 'grid' && !id); place();
  for (const t of S.tasks) rt[t.id].el.classList.toggle('open', t.id === id);
  draw(); zoomAll();
}

// ---------- add / remove ----------
function add(name, url, ev, group, mode) {
  const u = norm(url || '');
  const used = S.tasks.map(t => t.c);
  const t = { id: M.uniqueId([...S.tasks.map(x => x.id), 'xfeed', ...WIPES]), name: name || 'Task ' + (S.tasks.length + 1), url: u, every: +(ev ?? S.opts.every) || 0, zoom: +S.opts.zoom || 1, c: (k => k < 0 ? S.tasks.length % COLORS.length : k)(COLORS.findIndex((_, k) => !used.includes(k))), group: (group || '').trim() || 'Main' };
  if (mode === 'assist') { t.mode = 'assist'; t.as = { cookies: true, fillPay: true, fillLogin: true, watch: '', text: '', region: S.opts.region || '', start: '' }; }
  S.tasks.push(t); save(); build(t, true); log(t, 'task added');
  return t;
}
let undo;
// A deleted task's profile is wiped when its Undo window closes. The pending wipe is remembered, so if the app closes
// first, the next start finishes it (and clears any other profile folder no saved task owns).
const WIPES = new Set(JSON.parse(localStorage.getItem('msmWipe') || '[]'));
const saveWipes = () => localStorage.setItem('msmWipe', JSON.stringify([...WIPES]));
const wipeLater = id => { WIPES.add(id); saveWipes(); };
const wipeCancel = id => { WIPES.delete(id); saveWipes(); };
const wipe = id => API.clearProfile(id, { forget: true }).then(ok => { if (ok !== false) wipeCancel(id); }).catch(() => {});
async function finishWipes() {
  const keep = new Set([...S.tasks.map(t => t.id), 'xfeed']);
  const left = [...WIPES].filter(id => !keep.has(id)); [...WIPES].filter(id => keep.has(id)).forEach(wipeCancel);
  const orphans = API.profileOrphans ? await API.profileOrphans([...keep]).catch(() => []) : [];
  const all = [...new Set([...left, ...orphans])];
  for (const id of all) await wipe(id);
  if (all.length) log(null, `Cleared ${all.length} leftover profile${all.length === 1 ? '' : 's'} from deleted tasks`);
  return all.length;
}
function remove(t) { removeMany([t]); }
// Deletes tasks with an 8-second Undo. Their browser profiles are wiped only when the Undo window closes.
function removeMany(ts) {
  if (undo) { clearTimeout(undo.timer); undo.list.forEach(x => wipe(x.t.id)); undo = null; } // finish the previous delete first
  const list = [];
  for (const t of ts) {
    const i = S.tasks.indexOf(t); if (i < 0) continue;
    clearInterval(timers[t.id]); clearTimeout(startTimers[t.id]); closeBrowser(t); rt[t.id].el.remove(); delete rt[t.id];
    S.tasks.splice(i, 1); if (S.openId === t.id) S.openId = null; SEL.delete(t.id);
    list.push({ t, i }); log(t, 'task deleted');
  }
  if (!list.length) return;
  save(); draw(); admit();
  list.forEach(x => wipeLater(x.t.id));
  undo = { list, timer: setTimeout(() => { list.forEach(x => wipe(x.t.id)); undo = null; $('toast').classList.remove('on'); }, 8000) };
  $('toastText').textContent = list.length === 1 ? `Deleted ${list[0].t.name}` : `Deleted ${list.length} tasks`; $('toast').classList.add('on');
}
$('toastBtn').onclick = () => {
  if (!undo) return; clearTimeout(undo.timer);
  const { list, made } = undo; undo = null; $('toast').classList.remove('on');
  for (const n of made || []) purge(n); // Undo of a Replace: the replacement goes away completely
  for (const { t } of list) wipeCancel(t.id);
  for (const { t, i } of [...list].reverse()) { S.tasks.splice(Math.min(i, S.tasks.length), 0, t); build(t); log(t, 'task restored'); }
  save(); draw();
};

// Deletes a task straight away (no Undo), including its profile. Used to take back a replacement.
function purge(t) {
  const i = S.tasks.indexOf(t); if (i < 0) return;
  clearInterval(timers[t.id]); clearTimeout(startTimers[t.id]); closeBrowser(t); rt[t.id].el.remove(); delete rt[t.id];
  S.tasks.splice(i, 1); if (S.openId === t.id) S.openId = null; SEL.delete(t.id); wipe(t.id); log(t, 'replacement removed');
}
// Replace: the old task is stopped and deleted (browser closed, timers, retries and queue entries cleared, profile wiped
// when the Undo window closes) and the new one takes its place in the list with its settings. Undo brings the old one back.
function replaceTask(old, make) {
  const i = S.tasks.indexOf(old); if (i < 0) return null;
  removeMany([old]); // frees its browser first, so the replacement can use it
  const n = make(); if (!n) return null;
  S.tasks.splice(S.tasks.indexOf(n), 1); S.tasks.splice(Math.min(i, S.tasks.length), 0, n);
  undo.made = [n]; $('toastText').textContent = `Replaced ${old.name}`;
  log(n, 'replaced ' + old.name + ' (settings kept, fresh profile)'); save(); draw();
  return n;
}

// ---------- drawing ----------
let pending = false;
function draw() { if (!pending) { pending = true; requestAnimationFrame(() => { pending = false; paint(); }); } }
// ---------- main task list: search, filters, sorting, grouping, selection ----------
const SEL = new Set();
const retailerOf = t => t.retailer || host(t.url) || '';
const monTxt = t => { const m = t.mon || {}; return [m.stock && 'stock', m.drop && 'drop', m.below !== '' && m.below != null && '≤ ' + M.money(+m.below, t.last?.currency), m.change && 'any price', m.size && 'size ' + m.size, m.text && `"${m.text}"`, m.page && 'page'].filter(Boolean).join(', '); };
function statusKey(t) {
  const r = rt[t.id] || {}, s = r.st || {};
  return { need: !!(s.captcha || s.need || r.hold), run: s.state === 'loaded' && !s.err && !t.paused, in: t.last?.avail === 'in', out: t.last?.avail === 'out', err: !!(s.err || r.retryAt > Date.now()), paused: !!t.paused, sched: s.state === 'waiting' || !!t.stop };
}
function shownTasks(T) {
  const q = $('fSearch').value.trim().toLowerCase(), ret = $('fRetailer').value, stf = $('fStatus').value, sort = $('fSort').value;
  let L = T.filter(t => (!q || [t.name, t.last?.name, retailerOf(t), t.variant, t.group].join(' ').toLowerCase().includes(q)) && (!ret || retailerOf(t) === ret) && (!stf || statusKey(t)[stf]));
  const by = { prio: byPrio, recent: (a, b) => (rt[b.id]?.lastAct || 0) - (rt[a.id]?.lastAct || 0), name: (a, b) => a.name.localeCompare(b.name), price: (a, b) => (a.last?.price ?? 1e12) - (b.last?.price ?? 1e12) }[sort] || byPrio;
  L = [...L].sort((a, b) => by(a, b) || byPrio(a, b));
  if ($('fGroup').checked) L.sort((a, b) => retailerOf(a).localeCompare(retailerOf(b))); // stable: keeps the chosen order inside each retailer
  return L;
}
function mainRows(T, st, pr, ctl) {
  if (!T.length) return `<tr><td colspan="8" class="empty">No tasks yet. Press <b>+ New task</b> and paste a product link.</td></tr>`;
  const L = shownTasks(T); if (!L.length) return `<tr><td colspan="8" class="empty">No tasks match the search and filters.</td></tr>`;
  for (const id of [...SEL]) if (!S.tasks.some(t => t.id === id)) SEL.delete(id);
  $('selAll').checked = L.every(t => SEL.has(t.id));
  let last = null;
  return L.map(t => {
    const [k, l] = label(t), s = st(t), [sk, sl] = stockTxt(t), al = monTxt(t), g = retailerOf(t);
    const head = $('fGroup').checked && g !== last ? `<tr class="grp"><td colspan="8">${esc(g || 'No retailer')} <span class="sub">${L.filter(x => retailerOf(x) === g).length}</span></td></tr>` : ''; last = g;
    const sub = [t.last ? (t.last.name !== t.name ? t.last.name : '') : s.title || '', t.variant && 'variant ' + t.variant, al && 'alerts: ' + al + (!+t.every ? ' (checks off)' : '')].filter(Boolean).join(' · ');
    return head + `<tr class="row ${s.captcha || s.err || s.need || rt[t.id]?.hold ? 'alert' : ''} ${SEL.has(t.id) ? 'sel' : ''}" data-id="${esc(t.id)}" tabindex="0" title="Click for details">
      <td><input type="checkbox" data-sel="${esc(t.id)}" ${SEL.has(t.id) ? 'checked' : ''} aria-label="Select ${esc(t.name)}"></td>
      <td><span class="dot" style="background:${COLORS[t.c]}"></span> <b>${esc(t.name)}</b>${pr(t)}<div class="sub" title="${esc(sub)}">${esc(sub) || '&nbsp;'}</div></td>
      <td class="sub">${esc(g || '—')}</td>
      <td><span class="pill ${sk}">${esc(sl)}</span></td>
      <td>${esc(priceTxt(t))}</td>
      <td class="sub">${ago(s.at)}</td>
      <td title="${esc(l)}"><span class="pill ${k}">${esc(l)}</span></td>
      <td><span class="acts">${ctl(t)}<button data-r="re">Refresh</button><button data-r="edit">Edit</button></span></td></tr>`;
  }).join('');
}
['fSearch', 'fRetailer', 'fStatus'].forEach(id => { $(id).oninput = draw; });
$('fSort').value = S.opts.view.sort || 'prio'; $('fGroup').checked = !!S.opts.view.group;
$('fSort').onchange = () => { S.opts.view.sort = $('fSort').value; save(); draw(); };
$('fGroup').onchange = () => { S.opts.view.group = $('fGroup').checked; save(); draw(); };
document.addEventListener('change', e => {
  const c = e.target.closest('[data-sel]');
  if (c) { c.checked ? SEL.add(c.dataset.sel) : SEL.delete(c.dataset.sel); draw(); }
  if (e.target.id === 'selAll') { const L = shownTasks(S.tasks); L.forEach(t => e.target.checked ? SEL.add(t.id) : SEL.delete(t.id)); draw(); }
});
document.addEventListener('click', e => {
  const b = e.target.closest('[data-bulk]'); if (!b) return;
  const ts = S.tasks.filter(t => SEL.has(t.id)), k = b.dataset.bulk;
  if (k === 'pause') { ts.filter(t => !t.paused).forEach(pauseTask); log(null, `Paused ${ts.length} task${ts.length === 1 ? '' : 's'}`); }
  if (k === 'resume') { ts.forEach(t => { if (rt[t.id]?.hold) unhold(t); else if (t.paused) resumeTask(t, ts.length > 1); }); log(null, `Resumed ${ts.length} task${ts.length === 1 ? '' : 's'}`); }
  if (k === 'delete' && ts.length && confirm(`Delete ${ts.length} task${ts.length === 1 ? '' : 's'}? Their browser profiles are cleared after a few seconds unless you press Undo.`)) removeMany(ts);
  if (k === 'none' || k === 'delete') SEL.clear();
  draw();
});

function paint() {
  const T = S.tasks, st = t => rt[t.id]?.st || {};
  const need = T.filter(t => st(t).captcha || st(t).need || rt[t.id]?.hold).sort(byPrio), errs = T.filter(t => st(t).err), run = T.filter(t => st(t).state === 'loaded' && !st(t).err);
  $('sStock').textContent = T.filter(t => t.last?.avail === 'in').length;
  const pr = t => t.prio === 'high' ? ' <span class="tag hi">High</span>' : t.prio === 'low' ? ' <span class="tag">Low</span>' : '';
  const ctl = t => (rt[t.id]?.cartReady ? `<button class="primary" data-r="cart" title="Click the highlighted Add to cart button in this task, once">Add to cart</button>` : '') + (rt[t.id]?.hold ? `<button class="primary" data-r="unhold" title="Carry on after you've handled it">Resume</button>` : `<button data-r="${t.paused ? 'resume' : 'pause'}">${t.paused ? 'Resume' : 'Pause'}</button>`);
  $('dashMon').innerHTML = mainRows(T, st, pr, ctl);
  drawSolve(); requestAnimationFrame(placeSolve);
  $('bulkBar').hidden = !SEL.size; $('bulkN').textContent = `${SEL.size} selected`;
  const rets = [...new Set(T.map(retailerOf).filter(Boolean))].sort(), fr = $('fRetailer'), keepR = fr.value;
  fr.innerHTML = '<option value="">All retailers</option>' + rets.map(x => `<option>${esc(x)}</option>`).join(''); fr.value = rets.includes(keepR) ? keepR : '';
  $('retailerList').innerHTML = rets.map(x => `<option value="${esc(x)}">`).join('');
  drawNotes(); drawDash(T, need, errs);
  const unread = NOTES.filter(n => !n.read).length;
  $('capBadge').textContent = need.length || ''; if ($('needBadge')) $('needBadge').textContent = need.length || ''; if ($('unreadBadge')) $('unreadBadge').textContent = unread || '';
  if (page === 'stats') drawStats();
  if (page === 'settings') drawRetailers();
  document.title = need.length ? `(${need.length}) Needs you - Multi-site Monitor` : 'Multi-site Monitor';
  // Browsers open (the app's limit) and site restrictions (the retailer's), shown apart on the Dashboard
  const sn = $('strictNote');
  if (sn) {
    const open = openCount(), lim = maxRun(), waiting = S.tasks.filter(t => rt[t.id]?.st.state === 'parked' && !t.paused).length;
    const sites = MSR.RETAILERS.filter(x => x.sessions).map(x => ({ x, n: S.tasks.filter(t => rt[t.id]?.wv && MSR.retailerFor(rt[t.id].st.live || t.url) === x).length })).filter(o => o.n);
    sn.textContent = `App limit: ${open} of ${lim || 'unlimited'} browsers open${waiting ? `, ${waiting} saved task${waiting === 1 ? '' : 's'} waiting for one` : ''} (Settings → Performance).` +
      (sites.length ? ' Site restrictions: ' + sites.map(o => `${o.x.name} ${o.n} running, the site allows about ${o.x.sessions} per shopper${o.n > o.x.sessions ? ' (over: expect blocks or queue issues)' : ''}`).join(' · ') + '.' : '');
    sn.style.color = sites.some(o => o.n > o.x.sessions) ? 'var(--warn, #f4b740)' : '';
  }

  const row = (t, full) => {
    const [k, l] = label(t), s = st(t);
    return `<tr class="row ${s.captcha || s.err || s.need ? 'alert' : ''}" data-id="${esc(t.id)}" tabindex="0" title="Click to open">
      <td><span class="dot" style="background:${COLORS[t.c]}"></span></td>
      <td><b>${esc(t.name)}</b>${pr(t)}${t.mode === 'assist' ? ` <span class="tag">${esc(full ? assistSummary(t) : 'Assisted')}</span>` : ''}${s.title ? `<div class="sub">${esc(s.title)}</div>` : ''}</td>
      <td>${esc(host(s.live || t.url) || '—')}</td>
      ${full ? `<td><select class="wsel" data-r="wallet" aria-label="Checkout profile for ${esc(t.name)}">${walletOpts(t.wallet)}</select></td>` : ''}
      <td><span class="pill ${k}">${esc(l)}</span></td>
      ${full ? `<td class="sub">${t.last ? `<span class="pill ${stockTxt(t)[0]}">${esc(stockTxt(t)[1])}</span> ${esc(priceTxt(t))}` : '—'}</td><td class="sub">${ago(s.at)}</td><td class="sub">${every(t.every)}</td>` : ''}
      <td><span class="acts">${s.captcha ? '<button data-r="open">Solve</button>' : `${full ? `<button data-r="peek">${S.peekId === t.id ? 'Hide preview' : 'Preview'}</button>` : ''}<button data-r="open">Expand</button>`}${full ? `<button data-r="edit">Edit</button>${ctl(t)}` : ''}${full ? (t.mode === 'assist' ? '<button data-r="assist">Settings</button>' : '<button data-r="assist" title="Turn on keywords, queue waiting, watching and auto-fill">Make assisted</button>') : ''}<button data-r="re">Refresh</button><button class="x" data-r="del" title="Close and delete this task">Close</button></span></td>
    </tr>${S.peekId === t.id ? `<tr class="peekrow"><td colspan="9"><div class="peekbar"><span class="sub">Live preview of ${esc(t.name)}, still running. Page scale</span>
      <select data-peek="scale" aria-label="Preview page scale">${[['fit', 'Fit page'], ['1', '100%'], ['0.75', '75%'], ['0.5', '50%'], ['0.33', '33%']].map(([v, l]) => `<option value="${v}" ${String(S.opts.peekScale) === v ? 'selected' : ''}>${l}</option>`).join('')}</select>
      <select data-peek="size" aria-label="Preview size">${[['320', 'Small'], ['460', 'Medium'], ['640', 'Large']].map(([v, l]) => `<option value="${v}" ${String(S.opts.peekH || 460) === v ? 'selected' : ''}>${l}</option>`).join('')}</select>
      <button data-r="open">Expand full size</button><button data-r="peek">Hide preview</button></div>
      <div class="peekhost" data-id="${esc(t.id)}" style="height:${+S.opts.peekH || 460}px"></div></td></tr>` : ''}`;
  };
  const none = `<tr><td colspan="8" class="empty">No tasks yet. Add one with + New task.</td></tr>`;
  const MT = T.filter(t => t.mode !== 'assist').sort(byPrio), A = T.filter(t => t.mode === 'assist').sort(byPrio);
  const G = [...new Set(T.map(t => t.group))];
  const groupsHtml = (TT, title, lead) => `<div class="secthead"><h2 class="sect">${title}</h2>${title.startsWith('Assisted') && TT.length ? `<button class="primary" data-g="start" data-group="*">Start all assisted</button><button data-g="stop" data-group="*">Stop all assisted</button>` : ''}</div><p class="lead">${lead}</p>` + (TT.length ? [...new Set(TT.map(t => t.group))].map(g => { const ts = TT.filter(t => t.group === g); return `<div class="box group"><div class="ghead"><h2>${esc(g)}</h2><span class="sub">${ts.length} task${ts.length === 1 ? '' : 's'}</span>${ts[0].mode === 'assist' ? `<button class="primary" data-g="start" data-group="${esc(g)}">Start all</button><button data-g="stop" data-group="${esc(g)}">Stop all</button>` : ''}<button data-g="grid" data-group="${esc(g)}">View in grid</button><button data-g="cookies" data-group="${esc(g)}">Import cookies</button></div><table class="tbl full"><thead><tr><th></th><th>Task</th><th>Site</th><th>Checkout profile</th><th>Status</th><th>Stock · price</th><th>Last loaded</th><th>Refresh</th><th></th></tr></thead><tbody>${ts.map(t => row(t, true)).join('')}</tbody></table></div>`; }).join('') : `<div class="box"><p class="empty">None yet.</p></div>`);
  $('groups').innerHTML = groupsHtml(MT, 'Manual tasks', 'You drive these. Same controls as always.')
    + groupsHtml(A, 'Assisted tasks', 'These start on time, watch pages, wait in queues, clear cookie and region pop-ups, and fill forms for you. They stop and alert you for robot checks, and you place every order yourself.');
  $('groupList').innerHTML = G.map(g => `<option value="${esc(g)}">`).join('');
  const gg = $('gridGroup'), keep = gg.value;
  gg.innerHTML = '<option value="">All groups</option>' + G.map(g => `<option value="${esc(g)}">${esc(g)}</option>`).join('');
  gg.value = G.includes(keep) ? keep : '';
  const needsOnly = !!$('gridNeedsOnly')?.checked;
  for (const t of T) {
    const s = st(t);
    const outByGroup = !!gg.value && t.group !== gg.value;
    const outByNeed = needsOnly && !(s.captcha || s.need);
    rt[t.id]?.el.classList.toggle('out', outByGroup || outByNeed);
  }
  if (page === 'logs') {
    const f = $('logFilter').value, ft = $('logTask'), keepT = ft.value;
    ft.innerHTML = '<option value="">All tasks</option>' + T.map(t => `<option value="${esc(t.name)}">${esc(t.name)}</option>`).join(''); ft.value = T.some(t => t.name === keepT) ? keepT : '';
    const fc = $('logCat'); if (fc.options.length < 2) fc.innerHTML += CATS.map(c => `<option>${c}</option>`).join('');
    fc.disabled = f !== 'bad';
    const count = {}; ERRS.forEach(e => { count[e.cat] = (count[e.cat] || 0) + 1; });
    $('catSum').innerHTML = CATS.filter(c => count[c]).map(c => `<span class="chip" data-cat="${esc(c)}">${esc(c)} <b>${count[c]}</b></span>`).join('') || '<span class="sub">No errors saved.</span>';
    const day = d => new Date(d).toLocaleDateString([], { month: 'short', day: 'numeric' });
    $('logAll').innerHTML = f === 'bad'
      ? (ERRS.filter(e => (!fc.value || e.cat === fc.value) && (!ft.value || e.task === ft.value)).map(e => `<li><time>${day(e.at)} ${time(e.at)}</time><span class="pill ${e.cat === 'Alert' ? 'warn' : 'bad'}">${esc(e.cat)}</span><span class="${e.cat === 'Alert' ? '' : 'bad'}">${e.task ? `<b>${esc(e.task)}</b>: ` : ''}${esc(e.text)}${e.url ? ` <span class="sub">(${esc(host(e.url))})</span>` : ''}</span></li>`).join('') || '<li class="empty">Nothing matches.</li>')
      : (LOG.filter(l => !ft.value || l.text.startsWith(ft.value + ': ')).map(l => `<li><time>${time(l.at)}</time><span class="${l.bad ? 'bad' : ''}">${esc(l.text)}</span></li>`).join('') || '<li class="empty">Nothing here yet.</li>');
    $('shotList').innerHTML = SHOTS.length ? SHOTS.map(shotHtml).join('') : '<p class="empty">A screenshot is saved automatically when a task fails to load, is held for a robot check, or is blocked. You can also take one from a task\'s History.</p>';
  }
  if ($('log')) $('log').innerHTML = LOG.length ? LOG.map(l => `<li><time>${time(l.at)}</time><span class="${l.bad ? 'bad' : ''}">${esc(l.text)}</span></li>`).join('') : '<li class="empty">Activity shows up here as tasks load.</li>';
  if (page === 'captcha') $('ivList').innerHTML = IVH.length ? IVH.slice(0, 50).map(x => `<li><time>${new Date(x.at).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</time><span class="pill warn">${esc(IVK[x.kind] || x.kind)}</span><span><b>${esc(x.task)}</b> ${esc(x.why)}${x.done ? ` · resumed after ${M.dur((x.done - x.at) / 1000)}` : x.cleared ? ' · done, waiting for Resume' : ' · waiting for you'}</span></li>`).join('') : '<li class="empty">No interventions yet.</li>';
  $('capList').innerHTML = need.length ? need.map(t => `<div class="capitem"><span class="dot" style="background:${COLORS[t.c]}"></span><b>${esc(t.name)}</b><span>${esc(rt[t.id]?.hold ? label(t)[1] : st(t).need || st(t).captcha)} on ${esc(host(st(t).live || t.url))}</span><span class="acts"><button class="primary" data-id="${esc(t.id)}">${st(t).need || rt[t.id]?.hold ? 'Open' : 'Solve'}</button>${rt[t.id]?.hold ? `<button data-unhold="${esc(t.id)}">Resume</button>` : ''}<button data-g="grid" data-group="${esc(t.group)}" title="Show this group in Grid">Grid</button></span></div>`).join('') : '<p class="empty">Nothing needs you right now. CAPTCHAs, robot checks, and Assisted task alerts (in stock, through the queue, page changed, checkout ready) show up here.</p>';
  $('profRows').innerHTML = T.length ? T.map(t => `<tr data-id="${esc(t.id)}"><td><span class="dot" style="background:${COLORS[t.c]}"></span></td><td><b>${esc(t.name)}</b><div class="sub">Own cookies, logins and storage</div></td><td>${esc(host(st(t).live || t.url) || '—')}</td><td class="sub">${st(t).signin ? 'Showing a sign-in page' : rt[t.id]?.cookies == null ? '…' : rt[t.id].cookies ? rt[t.id].cookies + (rt[t.id].cookies === 1 ? ' cookie saved' : ' cookies saved') : 'No cookies yet'}</td><td class="sub">${!API.saveSession ? 'Needs app 2.3' : rt[t.id]?.snap ? 'Saved ' + new Date(rt[t.id].snap.at).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : 'None'}</td><td><span class="pill ${label(t)[0]}">${esc(label(t)[1])}</span></td><td class="sub">${ago(st(t).at)}</td><td><span class="acts"><button data-r="open">Open</button><button data-r="re">Reload</button>${API.saveSession ? `<button data-r="ssave" title="Keep an encrypted copy of this task's cookies">Save state</button><button data-r="srestore" ${rt[t.id]?.snap ? '' : 'disabled'} title="Put the saved cookies back into this task">Restore</button>` : ''}<button class="x" data-r="wipe">Clear profile</button></span></td></tr>`).join('') : none;
  if (!tplRen) drawTpl();
  for (const t of T) { const sel = rt[t.id]?.el.querySelector('.wsel'); if (sel && document.activeElement !== sel) sel.innerHTML = walletOpts(t.wallet); }
  drawWallets(); drawLogins();
  placePeek();
}
async function profInfo() {
  for (const t of S.tasks) {
    const n = await API.profileInfo(t.id).catch(() => null);
    if (n && rt[t.id]) rt[t.id].cookies = n.cookies;
    if (API.sessionInfo && rt[t.id]) rt[t.id].snap = await API.sessionInfo(t.id).catch(() => null);
  }
  draw();
}

// ---------- dashboard ----------
const NOTE_ICON = { stock: 'ok', price: 'ok', need: 'warn', fail: 'bad', network: 'bad', crash: 'bad', integration: 'warn' };
const noteLi = n => `<li data-note="${esc(n.id)}" data-at="${n.at}" class="${n.read ? 'read' : 'unread'}"><time>${time(n.last || n.at)}</time><span class="pill ${NOTE_ICON[n.kind] || ''}">${esc((NK[n.kind] || n.kind || '').split(' ')[0])}</span><span>${n.task ? `<b>${esc(n.task)}</b> ` : ''}${esc(n.text)}${n.n > 1 ? ` <span class="sub">×${n.n}</span>` : ''}</span>${noteUrl(n) ? `<button type="button" class="ncopy" data-ncopy="${esc(noteUrl(n))}" title="${esc(noteUrl(n))}">Copy link</button>` : ''}</li>`;
// The product link a notification is about: saved with it, or (older ones) the task's current page
function noteUrl(n) { if (n.url) return n.url; const t = n.id && S.tasks.find(x => x.id === n.id); const u = t && (rt[t.id]?.st.live || t.url); return /^https?:/.test(u || '') ? u : ''; }
function drawNotes() {
  const k = $('noteKind').value, u = $('noteUnread').checked;
  const L = NOTES.filter(n => (!k || n.kind === k) && (!u || !n.read));
  $('notes').innerHTML = L.length ? L.slice(0, 200).map(noteLi).join('') : `<li class="empty">${NOTES.length ? 'Nothing matches.' : 'Notifications show up here: restocks, price changes, robot checks, sign-ins, failures, network problems and crashes.'}</li>`;
}
function drawDash(T, need, errs) {
  const st = t => rt[t.id]?.st || {};
  const active = T.filter(t => t.url && !t.paused && !rt[t.id]?.hold && st(t).state !== 'waiting');
  $('sTotal').textContent = T.length; $('sRun').textContent = active.length; $('sPaused').textContent = T.filter(t => t.paused).length; $('sNeed').textContent = need.length;
  $('attnBox').hidden = !need.length;
  $('attn').innerHTML = need.slice(0, 6).map(t => `<div class="capitem"><span class="dot" style="background:${COLORS[t.c]}"></span><b>${esc(t.name)}</b><span>${esc(rt[t.id]?.hold ? label(t)[1] : st(t).need || st(t).captcha)}</span><span class="acts"><button class="primary" data-attn="${esc(t.id)}">Open</button>${rt[t.id]?.hold ? `<button data-unhold="${esc(t.id)}">Resume</button>` : ''}</span></div>`).join('');
  const ch = NOTES.filter(n => n.kind === 'stock' || n.kind === 'price').slice(0, 8);
  $('changes').innerHTML = ch.length ? ch.map(noteLi).join('') : '<li class="empty">Restocks and price changes show up here.</li>';
  $('notesRecent').innerHTML = NOTES.length ? NOTES.slice(0, 8).map(noteLi).join('') : '<li class="empty">No notifications yet.</li>';
  const hourErr = ERRS.filter(e => e.cat !== 'Alert' && Date.now() - e.at < 3600000).length;
  const px = PX?.config.on ? { ok: ['ok', 'Proxy connected'], fail: ['bad', 'Proxy failing'], unknown: ['warn', 'Proxy not tested'] }[PX.status.state] || ['', 'Proxy on'] : ['ok', 'Direct connection'];
  const lay = Object.values(RH).filter(x => x.last === 'fallback').length;
  const lim = +S.opts.concurrency || 0;
  const bits = [px,
    [hourErr ? 'warn' : 'ok', `${hourErr} error${hourErr === 1 ? '' : 's'} in the last hour`],
    ['', `${inflight.size}${lim ? '/' + lim : ''} loading${Q.length ? `, ${Q.length} waiting` : ''}`],
    [lay ? 'warn' : 'ok', lay ? `${lay} retailer integration${lay === 1 ? '' : 's'} need an update` : 'Retailer integrations OK'],
    MX ? ['', `App memory ${MX.totalMem} MB · CPU ${MX.totalCpu}%`] : null,
    ...Object.keys(HOST_BLOCK).filter(coolLeft).map(h => ['warn', `${h} cooling down after a block, ${M.dur(coolLeft(h) / 1000)} left`, h])].filter(Boolean);
  const worst = bits.some(b => b[0] === 'bad') ? 'bad' : bits.some(b => b[0] === 'warn') ? 'warn' : 'ok';
  $('health').innerHTML = `<b class="pill ${worst}">${worst === 'ok' ? 'All systems normal' : worst === 'warn' ? 'Needs a look' : 'Problem'}</b>` + bits.map(([k, l, h]) => `<span class="pill ${k}">${esc(l)}${h ? ` <button data-hclear="${esc(h)}" title="Let its tasks check again now">Clear cool-down</button>` : ''}</span>`).join('');
}
document.addEventListener('click', async e => {
  const c = e.target.closest('[data-ncopy]');
  if (c) { // copy the link without opening the task
    e.stopPropagation(); const u = c.dataset.ncopy;
    try { await navigator.clipboard.writeText(u); } catch (err) { const i = document.createElement('textarea'); i.value = u; document.body.appendChild(i); i.select(); document.execCommand('copy'); i.remove(); }
    c.textContent = 'Copied'; setTimeout(() => { c.textContent = 'Copy link'; }, 1500); return;
  }
  const hc = e.target.closest('[data-hclear]');
  if (hc) { const h = hc.dataset.hclear, x = HOST_BLOCK[h]; if (x && coolLeft(h)) { x.until = Date.now(); log(null, `${h}: cool-down cleared by you; its tasks check again on their next turn`); } pump(); return draw(); }
  const a = e.target.closest('[data-attn]'); if (a) return openTask(a.dataset.attn);
  const n = e.target.closest('[data-note]'); if (!n) return;
  const x = NOTES.find(y => String(y.at) === n.dataset.at && y.id === n.dataset.note); if (x && !x.read) { x.read = true; saveNotes(); }
  const t = S.tasks.find(y => y.id === n.dataset.note); if (t) openHist(t); else draw();
});
$('noteKind').onchange = $('noteUnread').onchange = draw;
$('notesRead').onclick = () => { NOTES.forEach(n => { n.read = true; }); saveNotes(); draw(); };

// ---------- analytics (measured, this session) ----------
function drawStats() {
  const T = S.tasks, ss = T.map(t => rt[t.id]?.stats).filter(Boolean);
  const sum = k => ss.reduce((a, s) => a + (s[k] || 0), 0), timed = sum('timed');
  const up = sum('up'), alive = sum('alive');
  const nets = ERRS.filter(e => e.cat === 'Network' && e.at >= ST0.since).length;
  const ui = UIMEM.length ? UIMEM[UIMEM.length - 1].mb : null;
  const card = (l, v, sub) => `<div class="stat"><span>${l}</span><b>${v}</b>${sub ? `<small class="sub">${sub}</small>` : ''}</div>`;
  $('statSince').textContent = 'Since ' + new Date(ST0.since).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  $('statTop').innerHTML = card('Avg response', timed ? (sum('ms') / timed / 1000).toFixed(2) + 's' : '—', 'page load to ready')
    + card('Successful checks', sum('checks') - sum('fails') < 0 ? 0 : sum('checks') - sum('fails'), `${sum('fails')} failed`)
    + card('Uptime', alive ? Math.round(up / alive * 100) + '%' : '—', 'time tasks were loading normally')
    + card('Network errors', nets, `${DUPS} duplicate loads skipped · ${SHARED} page loads saved by shared checks`)
    + card('Memory', MX ? MX.totalMem + ' MB' : '—', MX ? `${MX.procs} processes · CPU ${MX.totalCpu}%` : (ui != null ? `UI ${ui} MB (app 3.0 shows all)` : ''))
    + card('Notifications', ST0.notes, `${ST0.delivered} delivered · ${ST0.crashes} crashes, ${ST0.recovered} recovered`);
  $('statRows').innerHTML = T.map(t => { const r = rt[t.id] || {}, s = r.stats || {}; return `<tr><td><b>${esc(t.name)}</b></td><td>${s.checks || 0}</td><td>${s.fails || 0}</td><td>${s.timed ? (s.ms / s.timed / 1000).toFixed(2) + 's' : '—'}</td><td>${s.alive ? Math.round((s.up || 0) / s.alive * 100) + '%' : '—'}</td><td>${r.mem != null ? r.mem + ' MB' : '—'}</td><td>${r.cpu != null ? r.cpu + '%' : '—'}</td><td>${s.crashes || 0}</td></tr>`; }).join('') || '<tr><td colspan="8" class="empty">No tasks.</td></tr>';
  $('rhRows').innerHTML = [...MSR.RETAILERS, MSR.GENERIC].map(x => { const h = RH[x.id]; return `<tr><td><b>${esc(x.name)}</b></td><td class="sub">${x.id === 'generic' ? 'Generic reader' : 'Dedicated'}</td><td>${h ? h.n : 0}</td><td>${h ? `<span class="pill ${h.last === 'ok' ? 'ok' : h.last === 'fallback' ? 'warn' : 'bad'}">${h.last === 'ok' ? 'Working' : h.last === 'fallback' ? 'Layout changed' : 'No product found'}</span> <span class="sub">${h.ok} ok · ${h.fallback} fallback · ${h.none} none</span>` : '<span class="sub">not used yet</span>'}</td><td>${h?.n ? (h.ms / h.n).toFixed(0) + ' ms' : '—'}</td></tr>`; }).join('');
}
$('statReset').onclick = () => { for (const t of S.tasks) if (rt[t.id]) rt[t.id].stats = null; Object.assign(ST0, { since: Date.now(), notes: 0, delivered: 0, crashes: 0, recovered: 0 }); DUPS = 0; SHARED = 0; for (const k in RH) delete RH[k]; draw(); };

// ---------- settings: retailers, notifications, shopping preferences, diagnostics ----------
function drawRetailers() {
  if (document.activeElement?.closest('#rsRows')) return;
  $('rsRows').innerHTML = MSR.RETAILERS.map(x => { const o = S.opts.rset[x.id] || {}, h = RH[x.id], me = +(o.minEvery ?? x.minEvery);
    return `<tr data-rs="${esc(x.id)}"><td><b>${esc(x.name)}</b><div class="sub">${esc(x.hosts.join(', ') || 'detected from the page')}</div></td><td class="sub">Dedicated · tested on simulated pages</td>
    <td><select data-rsk="minEvery" aria-label="Minimum interval for ${esc(x.name)}">${[[x.minEvery, every(x.minEvery) + ' (default)'], [15, '15s'], [30, '30s'], [60, '1m'], [120, '2m'], [300, '5m']].filter((v, i, a) => a.findIndex(y => y[0] === v[0]) === i && v[0] >= x.minEvery).map(([v, l]) => `<option value="${v}" ${me === v ? 'selected' : ''}>${l}</option>`).join('')}</select></td>
    <td><select data-rsk="conc" aria-label="Pages loading at once on ${esc(x.name)}">${[['', 'App setting (' + (+S.opts.siteConc ? S.opts.siteConc : 'no limit') + ')'], [1, '1'], [2, '2'], [3, '3'], [4, '4'], [6, '6'], [8, '8'], [0, 'No limit']].map(([v, l]) => `<option value="${v}" ${String(o.conc ?? '') === String(v) ? 'selected' : ''}>${l}</option>`).join('')}</select></td>
    <td><select data-rsk="gap" aria-label="Gap between pages on ${esc(x.name)}">${[['', 'App setting (' + (+S.opts.siteGap ? S.opts.siteGap + 's' : 'none') + ')'], [0.5, '0.5s'], [1, '1s'], [1.5, '1.5s'], [2, '2s'], [3, '3s'], [5, '5s'], [0, 'No gap']].map(([v, l]) => `<option value="${v}" ${String(o.gap ?? '') === String(v) ? 'selected' : ''}>${l}</option>`).join('')}</select></td>
    <td class="sub">${x.sessions ? `Site limits sessions per shopper (about ${x.sessions}). The app warns above that, never blocks.` : '—'}</td>
    <td>${h ? `<span class="pill ${h.last === 'ok' ? 'ok' : h.last === 'fallback' ? 'warn' : 'bad'}">${h.last === 'ok' ? 'Working' : h.last === 'fallback' ? 'Layout changed' : 'No product found'}</span>` : '<span class="sub">not used yet</span>'}</td>
    <td><label class="toggle"><input type="checkbox" data-rsk="on" ${o.off ? '' : 'checked'}> On</label></td></tr>`; }).join('');
}
document.addEventListener('change', e => {
  const c = e.target.closest('[data-rsk]'); if (!c) return;
  const id = c.closest('[data-rs]').dataset.rs, o = S.opts.rset[id] = S.opts.rset[id] || {};
  if (c.dataset.rsk === 'on') o.off = !c.checked || undefined;
  else if (c.dataset.rsk === 'conc' || c.dataset.rsk === 'gap') { if (c.value === '') delete o[c.dataset.rsk]; else o[c.dataset.rsk] = +c.value; }
  else o.minEvery = +c.value;
  save(); if (c.dataset.rsk !== 'conc' && c.dataset.rsk !== 'gap') S.tasks.forEach(arm); else pump(); log(null, `${MSR.byId(id).name} integration settings changed`);
});
$('nkinds').innerHTML = Object.entries(NK).map(([k, l]) => `<label class="toggle"><input type="checkbox" data-nk="${k}" ${nkOn(k) ? 'checked' : ''}> ${l}</label>`).join('');
document.addEventListener('change', e => { const c = e.target.closest('[data-nk]'); if (c) { S.opts.nk[c.dataset.nk] = c.checked; save(); } });
for (const [id, k] of [['rg-country', 'country'], ['rg-zip', 'zip'], ['rg-cur', 'cur']]) {
  $(id).value = S.opts.shop[k] || '';
  $(id).onchange = () => { S.opts.shop[k] = $(id).value.trim(); if (k === 'country') S.opts.region = S.opts.shop.country; save(); $('rgMsg').textContent = 'Saved.'; };
}
$('optDebug').checked = !!S.opts.debug; $('optDebug').onchange = () => { S.opts.debug = $('optDebug').checked; save(); log(null, 'debug mode ' + (S.opts.debug ? 'on' : 'off')); };
// Diagnostic report: one JSON file, with secrets removed (no passwords, cards, cookies, PIN, proxy login; tokens in addresses removed).
async function diagReport() {
  const shell = API.version ? await API.version().catch(() => '') : '';
  const strip = o => typeof o === 'string' ? redact(o) : Array.isArray(o) ? o.map(strip) : o && typeof o === 'object' ? Object.fromEntries(Object.entries(o).map(([k, v]) => [k, /pass|secret|cookie|cvv|card|number/i.test(k) && typeof v === 'string' ? '[removed]' : strip(v)])) : o;
  const opts = { ...S.opts }; delete opts.pin; opts.shop = opts.shop ? { country: opts.shop.country, cur: opts.shop.cur, zip: opts.shop.zip ? '[set]' : '' } : null;
  return strip({
    report: 'Multi-site Monitor diagnostic report', at: new Date().toISOString(), ui: RENDERER_VERSION, shell, platform: navigator.userAgent.replace(/\s(Electron|multi-site-monitor)\/\S+/g, ''),
    settings: opts, proxy: PX ? { on: PX.config.on, type: PX.config.type, fallback: PX.config.fallback, status: PX.status.state, msg: PX.status.msg } : null,
    tasks: S.tasks.map(t => { const r = rt[t.id] || {}; return { id: t.id, name: t.name, url: t.url, retailer: MSR.retailerFor(t.url, t.hint).id, every: t.every, prio: t.prio, paused: !!t.paused, mode: t.mode, alerts: t.mon, status: label(t)[1], stage: r.st?.stage, http: r.code, fails: r.fails || 0, hold: r.hold ? { kind: r.hold.kind, why: r.hold.why } : null, needs: r.reqs, stats: r.stats, memMB: r.mem, cpu: r.cpu, last: t.last ? { avail: t.last.avail, price: t.last.price, currency: t.last.currency, via: t.last.via, confidence: t.last.confidence, issues: t.last.issues, at: t.last.at } : null, trace: (r.trace || []).slice(0, 100) }; }),
    metrics: { session: ST0, duplicateLoadsSkipped: DUPS, app: MX, uiHeapMB: UIMEM.slice(-60) }, retailers: RH, hostCooldowns: hostReport(),
    errors: ERRS.slice(0, 300), interventions: IVH.slice(0, 200), notifications: NOTES.slice(0, 100).map(n => ({ at: n.at, kind: n.kind, task: n.task, text: n.text, read: n.read })), log: LOG.slice(0, 200)
  });
}
$('diagExport').onclick = async () => {
  const rep = await diagReport(), blob = new Blob([JSON.stringify(rep, null, 2)], { type: 'application/json' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `monitor-diagnostics-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.json`; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000); $('diagMsg').textContent = 'Report created. Choose where to save it.';
};
window.msmDiag = diagReport; // for tests

// ---------- agent & automation settings ----------
const download = (name, text, type) => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); };
if ($('optWebhook')) {
  $('optWebhook').value = S.opts.webhook || '';
  $('optWebhook').onchange = () => { const v = $('optWebhook').value.trim(); if (v && !/^https:\/\//.test(v)) { $('agentMsg').textContent = 'Webhook must be an https URL.'; return; } S.opts.webhook = v; save(); $('agentMsg').textContent = v ? 'Handoff webhook saved. CAPTCHA/2FA/login holds will POST there.' : 'Handoff webhook cleared.'; };
  $('optRobots').checked = S.opts.robots !== false;
  $('optRobots').onchange = () => { S.opts.robots = $('optRobots').checked; save(); };
  $('optAdblock').checked = !!S.opts.adblock;
  if (API.adblockGet) API.adblockGet().then(on => { S.opts.adblock = !!on; $('optAdblock').checked = !!on; }).catch(() => {});
  $('optAdblock').onchange = async () => { S.opts.adblock = $('optAdblock').checked; save(); if (API.adblockSet) await API.adblockSet(S.opts.adblock).catch(() => {}); else $('agentMsg').textContent = 'Ad/tracker blocking needs app 3.3. Download it from your project.'; };
  $('cfgExport').onclick = () => download('monitor.config.json', JSON.stringify(M.exportConfig(S.opts), null, 2), 'application/json');
  $('cfgImport').onchange = async () => {
    const f = $('cfgImport').files[0]; if (!f) return;
    try {
      const v = M.validateConfig(JSON.parse(await f.text()));
      if (!v.ok) { $('agentMsg').textContent = 'Config not imported: ' + v.errors.join('; '); return; }
      Object.assign(S.opts, v.value); save();
      if (API.adblockSet && 'adblock' in v.value) API.adblockSet(!!v.value.adblock).catch(() => {});
      $('agentMsg').textContent = 'Config imported. Restart the app for pacing/concurrency changes to apply everywhere.';
    } catch (e) { $('agentMsg').textContent = 'Config not imported: not valid JSON.'; }
  };
  $('slogExport').onclick = () => download('monitor-session-log.jsonl', SLOG.map(x => JSON.stringify(x)).join('\n'), 'application/x-ndjson');
  $('selfTest').onclick = async () => {
    const rows = [];
    const envs = [];
    for (const t of S.tasks) { if (!rt[t.id]?.wv) continue; const e = await envOf(t).catch(() => null); if (e) envs.push({ t, e }); }
    rows.push(envs.length ? `${envs.length} running task(s) checked` : 'No running tasks to check — open a task first');
    for (const { t, e } of envs) { const iss = envIssues(e); rows.push(`${t.name}: ${iss.length ? iss.join(' ') : 'browser presentation consistent'} · tz ${e.tz} · languages ${e.langs}`); }
    for (const d of envDiffs(envs)) rows.push(d);
    rows.push('This reports your real browser; nothing is spoofed to pass. Fix mismatches in your OS/browser settings or proxy route.');
    $('selfTestOut').innerHTML = rows.map(x => `<li>${esc(x)}</li>`).join('');
    logSession(null, 'self-test', rows[0]);
  };
}
// In-app agent API (also used by tests): list tasks, open a link as an Assisted task, read status.
// External Playwright code attaches over CDP instead (MSM_AGENT_PORT, docs/AGENT.md).
window.msmAgent = {
  version: RENDERER_VERSION,
  tasks: () => S.tasks.map(t => ({ id: t.id, name: t.name, url: t.url, mode: t.mode, stage: rt[t.id]?.st.stage || '', need: rt[t.id]?.st.need || '', label: label(t)[1] })),
  openLink: (url, text) => { const t = add((host(url) || 'Agent') + ' task', url, 0, 'Agent', 'assist'); if (t) { armLinkTask(t, url, text || ''); load(t, true); } return t?.id || null; },
  sessionLog: () => [...SLOG]
};

// ---------- page stages (read from the address, title, status code and page text) ----------
const STAGES = {
  blocked: ['bad', 'Blocked by site'], queue: ['warn', 'In queue'], confirmed: ['ok', 'Order confirmed'],
  checkout: ['load', 'At checkout'], filling: ['load', 'Checkout: entering details'], cart: ['load', 'In cart'], product: ['ok', 'On product page']
};
async function classify(t) {
  const r = rt[t.id]; if (!r?.wv) return;
  const startUrl = r.st.live || t.url;
  let info = {};
  try { info = await r.wv.executeJavaScript(`(() => { const v = el => { const b = el.getBoundingClientRect(); return b.width > 0 && b.height > 0; };
    const f = [...document.querySelectorAll('input,select')].filter(v).map(i => ((i.autocomplete||'') + ' ' + (i.name||'') + ' ' + (i.id||'')).toLowerCase()).join(' ');
    const lf = [...document.querySelectorAll('input')].filter(v).some(i => /username|email/.test(i.autocomplete || '') || /user|login|email/.test((i.name||'') + ' ' + (i.id||'')));
    return { login: lf && /log-?in|sign-?in|signin|account|auth/.test(location.href.toLowerCase()), title: document.title, text: (document.body ? document.body.innerText : '').slice(0, 4000).toLowerCase(), addr: /address|postal|zip|shipping/.test(f), card: /cc-|card|cvv|cvc/.test(f) }; })()`); } catch (e) {}
  if ((r.st.live || t.url) !== startUrl) return classify(t); // page moved on (e.g. through a queue) while reading: classify the new page, not the old text
  const u = (r.st.live || t.url || '').toLowerCase(), ti = (info.title || '').toLowerCase(), tx = info.text || '';
  const head = (ti + ' ' + tx.slice(0, 900)).toLowerCase();
  let st = '';
  // Broader block / challenge detection (Cloudflare, Imperva, rate-limit, unusual activity, etc.)
  if ([401, 403, 429, 503].includes(r.code) ||
      /access denied|you have been blocked|request blocked|forbidden|not allowed to access|unusual activity|suspicious activity|verify you are human|are you a human|attention required|just a moment|checking your browser|enable javascript and cookies|rate limit|too many requests|temporarily unavailable|access to this page has been denied|bot detection|security check/.test(head)) {
    st = 'blocked';
  }
  else if (/queue-it|waiting-?room|\/queue(\/|$|\?)/.test(u) || /you are (now )?in (the )?(line|queue)|waiting room|please wait|your estimated wait/.test(head)) st = 'queue';
  else if (/thank-?you|order-?confirm|confirmation|order-?complete|receipt/.test(u) || /thank you for your (order|purchase)|order (is )?confirmed|order number/.test(ti + ' ' + tx.slice(0, 1500))) st = 'confirmed';
  else if (/checkout|\/shipping|\/payment|\/billing/.test(u)) st = info.addr || info.card ? 'filling' : 'checkout';
  else if (/\/cart|\/basket|\/bag(\/|$|\?)/.test(u)) st = 'cart';
  else if (/\/(product|products|p|dp|item|itm|ip)\/|\/sku\//.test(u)) st = 'product';
  if (!!info.login !== !!r.st.loginForm) setSt(t, { loginForm: !!info.login });
  const prev = r.st.stage || '';
  if (st !== (r.st.stage || '')) {
    if (st) log(t, STAGES[st][1].toLowerCase(), st === 'blocked');
    setSt(t, { stage: st });
    // On block: raise Needs-you and apply a cool-down so we stop hammering the site.
    if (st === 'blocked') {
      r.blockUntil = Date.now() + BLOCK_COOLDOWN;
      need(t, 'Blocked / unusual activity — pause and check manually');
      if (t.mode === 'assist') {
        clearTimeout(r.kwT);
        r.kw = 'waiting';
      }
    }
  }
  // Every blocked load feeds the host's shared cool-down, not just the first: a retry that's blocked again (the task
  // is already on 'blocked') is what makes the next cool-down longer.
  if (st === 'blocked') hostBlocked(u, t);
  if (t.mode === 'assist') assistAfterLoad(t, prev, st);
}

// ---------- checkout profiles (encrypted on this computer, no CVV) ----------
let W = [];
const walletOpts = sel => `<option value="">No checkout profile</option>` + W.map(w => `<option value="${esc(w.id)}" ${w.id === sel ? 'selected' : ''}>${esc(w.label)}</option>`).join('');
let L = []; // saved account logins: { id, site, user, pass }
const saveW = () => locked ? Promise.resolve(false) : API.secureSave ? API.secureSave(JSON.stringify({ w: W, l: L })) : Promise.resolve(false);
const FIELDS = ['label','email','phone','s-first','s-last','s-line1','s-line2','s-city','s-state','s-zip','s-country','b-first','b-last','b-line1','b-line2','b-city','b-state','b-zip','b-country','c-name','c-number','c-month','c-year'];
let editing = null;
function drawWallets() {
  const L = $('wList'); if (!L) return;
  L.innerHTML = !API.secureSave ? '<p class="empty">Checkout profiles need app version 2.2. Download it from your project, then come back here.</p>'
    : W.length ? W.map(w => { const used = S.tasks.filter(t => t.wallet === w.id).length; return `<div class="wcard"><b>${esc(w.label)}</b><span class="sub">${esc([w['s-first'], w['s-last']].join(' ').trim() || 'No name')} · ${esc(w['s-city'] || 'no city')}</span><span class="sub">${w['c-number'] ? 'Card ending ' + esc(String(w['c-number']).replace(/\D/g, '').slice(-4)) : 'No card'} · used by ${used} task${used === 1 ? '' : 's'}</span><span class="acts"><button data-w="edit" data-id="${esc(w.id)}">Edit</button><button class="x" data-w="del" data-id="${esc(w.id)}">Delete</button></span></div>`; }).join('')
    : '<p class="empty">No checkout profiles yet.</p>';
}
function editWallet(w) {
  editing = w ? w.id : null; $('wForm').hidden = false; $('wTitle').textContent = w ? 'Edit ' + w.label : 'New checkout profile'; $('wMsg').textContent = '';
  for (const f of FIELDS) $('w-' + f).value = w ? (w[f] || '') : '';
  $('w-same').checked = w ? w.same !== false : true; $('wBill').hidden = $('w-same').checked;
  $('w-label').focus();
}
$('wNew').onclick = () => API.secureSave ? editWallet(null) : null;
$('wCancel').onclick = () => { $('wForm').hidden = true; };
$('w-same').onchange = () => { $('wBill').hidden = $('w-same').checked; };
$('wForm').onsubmit = async e => {
  e.preventDefault();
  const w = editing ? W.find(x => x.id === editing) : { id: M.uniqueId(W.map(x => x.id)) };
  for (const f of FIELDS) w[f] = $('w-' + f).value.trim();
  w.same = $('w-same').checked;
  if (!editing) W.push(w);
  const ok = await saveW();
  if (!ok) { $('wMsg').textContent = "Couldn't save securely on this computer, so nothing was stored."; if (!editing) W.pop(); return; }
  $('wForm').hidden = true; log(null, 'Saved checkout profile ' + w.label); draw();
};
document.addEventListener('click', async e => {
  const b = e.target.closest('[data-w]'); if (!b) return;
  const w = W.find(x => x.id === b.dataset.id); if (!w) return;
  if (b.dataset.w === 'edit') editWallet(w);
  if (b.dataset.w === 'del' && confirm(`Delete checkout profile ${w.label}?`)) { W = W.filter(x => x !== w); S.tasks.forEach(t => { if (t.wallet === w.id) t.wallet = undefined; }); save(); await saveW(); draw(); }
});
document.addEventListener('change', e => {
  const sel = e.target.closest('select[data-r=wallet]'); if (!sel) return;
  const t = S.tasks.find(x => x.id === sel.closest('tr[data-id]')?.dataset.id); if (!t) return;
  t.wallet = sel.value || undefined; save(); draw();
});
// Fills the visible form on the task's current page, like a browser's autofill. It never submits.
async function autofill(t) {
  const w = W.find(x => x.id === t.wallet), r = rt[t.id];
  if (locked) { log(t, 'the app is locked; unlock it to fill', true); return; }
  if (!w) { alert('Pick a checkout profile for this task first (the menu next to Autofill).'); return; }
  if (!r?.wv) return;
  const b = k => w.same ? w['s-' + k] : w['b-' + k];
  const data = { email: w.email, phone: w.phone, ship: { first: w['s-first'], last: w['s-last'], line1: w['s-line1'], line2: w['s-line2'], city: w['s-city'], state: w['s-state'], zip: w['s-zip'], country: w['s-country'] },
    bill: { first: b('first'), last: b('last'), line1: b('line1'), line2: b('line2'), city: b('city'), state: b('state'), zip: b('zip'), country: b('country') },
    card: { name: w['c-name'], number: String(w['c-number'] || '').replace(/\s/g, ''), month: w['c-month'], year: w['c-year'] } };
  const code = `(${fillPage.toString()})(${JSON.stringify(data)})`;
  let n = 0; try { n = await r.wv.executeJavaScript(code); } catch (e) {}
  log(t, n ? `autofilled ${n} field${n === 1 ? '' : 's'} with ${w.label}` : 'autofill found no form fields on this page', !n);
}
function fillPage(d) {
  const vis = el => { const b = el.getBoundingClientRect(); return b.width > 0 && b.height > 0 && !el.disabled && !el.readOnly; };
  const setv = (el, v) => {
    if (v == null || v === '') return false;
    if (el.tagName === 'SELECT') {
      const want = String(v).toLowerCase(), o = [...el.options].find(o => o.value.toLowerCase() === want || o.text.toLowerCase() === want || (want.length > 2 && o.text.toLowerCase().startsWith(want)));
      if (!o) return false; el.value = o.value;
    } else {
      const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, String(v));
    }
    el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  };
  const ac = { 'given-name': 'first', 'family-name': 'last', 'address-line1': 'line1', 'street-address': 'line1', 'address-line2': 'line2', 'address-level2': 'city', 'address-level1': 'state', 'postal-code': 'zip', 'country': 'country', 'country-name': 'country' };
  const rx = [[/first.?name|fname|given/, 'first'], [/last.?name|lname|surname|family/, 'last'], [/address.?(line)?.?2|apt|suite|unit/, 'line2'], [/address|street|line.?1|addr1/, 'line1'], [/city|town|locality/, 'city'], [/state|province|region/, 'state'], [/zip|postal|postcode/, 'zip'], [/country/, 'country']];
  let n = 0;
  for (const el of document.querySelectorAll('input,select,textarea')) {
    if (!vis(el) || /hidden|submit|button|checkbox|radio|password/.test(el.type) || el.value) continue;
    const a = (el.autocomplete || '').toLowerCase(), key = [a, el.name, el.id, el.placeholder, el.getAttribute('aria-label'), el.labels?.[0]?.textContent].join(' ').toLowerCase();
    const addr = /billing/.test(key) ? d.bill : d.ship;
    let v;
    if (/cvv|cvc|security.?code|csc/.test(key)) continue; // the CVV is never stored; you type it
    if (/cc-number|card.?number|cardnum/.test(key)) v = d.card.number;
    else if (/cc-name|name.?on.?card|card.?holder/.test(key)) v = d.card.name;
    else if (/cc-exp-month|exp.*month|month/.test(key)) v = d.card.month;
    else if (/cc-exp-year|exp.*year|year/.test(key)) v = d.card.year;
    else if (/cc-exp|expir/.test(key)) v = d.card.month && d.card.year ? d.card.month.padStart(2, '0') + '/' + String(d.card.year).slice(-2) : '';
    else if (/email/.test(key)) v = d.email;
    else if (/tel|phone|mobile/.test(key)) v = d.phone;
    else if (a.split(' ').some(p => ac[p])) v = addr[ac[a.split(' ').find(p => ac[p])]];
    else if (rx.some(([re]) => re.test(key))) v = addr[rx.find(([re]) => re.test(key))[1]];
    else if (/full.?name|\bname\b/.test(key) && !/user|company/.test(key)) v = [addr.first, addr.last].filter(Boolean).join(' ');
    if (setv(el, v)) n++;
  }
  return n;
}

// ---------- Chrome-style fill prompt inside each task (you click to fill; nothing is submitted) ----------
const siteOf = u => { try { return new URL(/^\w+:/.test(u) ? u : 'https://' + u).hostname.replace(/^www\./, '').toLowerCase(); } catch (e) { return String(u || '').replace(/^www\./, '').toLowerCase(); } };
const loginsFor = t => { const h = siteOf(rt[t.id]?.st.live || t.url); return L.filter(l => { const s = siteOf(l.site); return s && (h === s || h.endsWith('.' + s) || s.endsWith('.' + h)); }); };
function suggest(t) {
  const r = rt[t.id], box = r?.el.querySelector('.suggest'); if (!box) return;
  const s = r.st, page = s.live || t.url, key = (kind) => kind + '|' + page;
  let html = '';
  if ((s.signin || s.loginForm) && r.hide !== key('login')) {
    const m = loginsFor(t);
    html = m.length
      ? `<b>Sign-in page.</b> Fill as <select data-s="login" aria-label="Saved login">${m.map(l => `<option value="${esc(l.id)}">${esc(l.user || l.site)}</option>`).join('')}</select><button class="primary" data-s="fill-login">Fill login</button>`
      : `<b>Sign-in page.</b> <span class="sub">No saved login for ${esc(siteOf(page))}. Type it once, then</span><button data-s="save-login">Save what I typed</button>`;
    html += `<button class="ib" data-s="hide" data-k="${esc(key('login'))}" title="Dismiss">${ic('x')}</button>`;
  } else if ((s.stage === 'filling' || s.stage === 'checkout') && r.hide !== key('pay')) {
    html = W.length
      ? `<b>Checkout form found.</b> Fill with <select data-s="wallet" aria-label="Checkout profile">${W.map(w => `<option value="${esc(w.id)}" ${w.id === t.wallet ? 'selected' : ''}>${esc(w.label)}</option>`).join('')}</select><button class="primary" data-s="fill-pay">Fill checkout</button><span class="sub">You type the CVV and place the order.</span>`
      : `<b>Checkout form found.</b> <span class="sub">Add a checkout profile on the Profiles page to fill it in one click.</span>`;
    html += `<button class="ib" data-s="hide" data-k="${esc(key('pay'))}" title="Dismiss">${ic('x')}</button>`;
  }
  if (box.dataset.html !== html) { box.dataset.html = html; box.innerHTML = html; }
  box.hidden = !html;
}
document.addEventListener('click', async e => {
  const b = e.target.closest('.suggest [data-s]'); if (!b || b.tagName === 'SELECT') return;
  const t = S.tasks.find(x => rt[x.id]?.el.contains(b)); if (!t) return;
  const r = rt[t.id], box = b.closest('.suggest');
  if (b.dataset.s === 'hide') { r.hide = b.dataset.k; suggest(t); }
  if (b.dataset.s === 'fill-pay') { t.wallet = box.querySelector('[data-s=wallet]').value; save(); draw(); autofill(t); }
  if (b.dataset.s === 'fill-login') { const l = L.find(x => x.id === box.querySelector('[data-s=login]').value); if (l) fillLogin(t, l); }
  if (b.dataset.s === 'save-login') {
    let got = null; try { got = await r.wv.executeJavaScript(`(${readLogin.toString()})(${loginFields.toString()})`); } catch (err) {}
    if (!got || !got.pass) { alert('Type your email or username and password on the page first, then press Save.'); return; }
    L.push({ id: M.uniqueId(L.map(x => x.id)), site: siteOf(r.st.live || t.url), user: got.user || '', pass: got.pass });
    if (await saveW()) { log(t, 'saved login for ' + siteOf(r.st.live || t.url)); suggest(t); draw(); } else { L.pop(); alert("Couldn't save securely on this computer, so nothing was stored."); }
  }
});
async function fillLogin(t, l) {
  let n = 0; try { n = await rt[t.id].wv.executeJavaScript(`(${fillLoginPage.toString()})(${JSON.stringify({ user: l.user, pass: l.pass })}, ${loginFields.toString()})`); } catch (e) {}
  log(t, n ? 'filled saved login for ' + l.site : 'no sign-in fields found to fill', !n);
}
function loginFields() {
  const vis = el => { const b = el.getBoundingClientRect(); return b.width > 0 && b.height > 0 && !el.disabled; };
  const pass = [...document.querySelectorAll('input[type=password]')].filter(vis)[0] || null;
  const scope = pass?.form || document;
  const cands = [...scope.querySelectorAll('input')].filter(i => vis(i) && /^(text|email|tel|)$/.test(i.type) && (!pass || (i.compareDocumentPosition(pass) & 4)));
  const user = cands.find(i => /username|email/.test(i.autocomplete || '')) || cands.find(i => /user|login|email|account|phone/i.test((i.name || '') + ' ' + (i.id || '') + ' ' + (i.placeholder || ''))) || (pass ? cands[cands.length - 1] : null) || null;
  return { user, pass };
}
function readLogin(LF) { const f = LF(); return { user: f.user ? f.user.value : '', pass: f.pass ? f.pass.value : '' }; }
function fillLoginPage(d, LF) {
  const f = LF(); let n = 0;
  const setv = (el, v) => { if (!el || !v) return; el.focus(); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, v); el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); n++; };
  setv(f.user, d.user); setv(f.pass, d.pass);
  return n;
}
// Saved logins on the Profiles page
let lEditing = null;
function drawLogins() {
  const B = $('lList'); if (!B) return;
  B.innerHTML = !API.secureSave ? '<p class="empty">Saved logins need app version 2.2.</p>' : L.length ? `<table class="tbl"><thead><tr><th>Site</th><th>Email or username</th><th>Password</th><th></th></tr></thead><tbody>${L.map(l => `<tr><td><b>${esc(l.site)}</b></td><td>${esc(l.user)}</td><td class="sub">••••••••</td><td><span class="acts"><button data-l="edit" data-id="${esc(l.id)}">Edit</button><button class="x" data-l="del" data-id="${esc(l.id)}">Delete</button></span></td></tr>`).join('')}</tbody></table>` : '<p class="empty">No saved logins yet. Add one here, or press "Save what I typed" on a sign-in page inside a task.</p>';
}
$('lNew').onclick = () => { if (!API.secureSave) return; lEditing = null; $('lForm').hidden = false; $('lTitle').textContent = 'New login'; ['site', 'user', 'pass'].forEach(k => $('l-' + k).value = ''); $('l-site').focus(); };
$('lCancel').onclick = () => { $('lForm').hidden = true; };
$('lShow').onchange = () => { $('l-pass').type = $('lShow').checked ? 'text' : 'password'; };
$('lForm').onsubmit = async e => {
  e.preventDefault();
  const v = { site: siteOf($('l-site').value.trim()), user: $('l-user').value.trim(), pass: $('l-pass').value };
  if (!v.site || !v.pass) { $('lMsg').textContent = 'Add the site and the password.'; return; }
  const old = lEditing && L.find(x => x.id === lEditing), prev = old && { ...old };
  if (old) Object.assign(old, v); else L.push({ id: M.uniqueId(L.map(x => x.id)), ...v });
  if (!(await saveW())) { if (old) Object.assign(old, prev); else L.pop(); $('lMsg').textContent = "Couldn't save securely on this computer, so nothing was stored."; return; }
  $('lForm').hidden = true; $('lShow').checked = false; $('l-pass').type = 'password'; draw(); S.tasks.forEach(suggest);
};
document.addEventListener('click', async e => {
  const b = e.target.closest('[data-l]'); if (!b) return;
  const l = L.find(x => x.id === b.dataset.id); if (!l) return;
  if (b.dataset.l === 'edit') { lEditing = l.id; $('lForm').hidden = false; $('lTitle').textContent = 'Edit login for ' + l.site; $('l-site').value = l.site; $('l-user').value = l.user; $('l-pass').value = l.pass; $('lMsg').textContent = ''; }
  if (b.dataset.l === 'del' && confirm(`Delete the saved login for ${l.site}?`)) { L = L.filter(x => x !== l); await saveW(); draw(); S.tasks.forEach(suggest); }
});

// ---------- Assisted tasks ----------
// Helps with the waiting and the typing. It never answers robot checks, never adds to cart, never accepts purchase terms and never places an order.
const whenTxt = v => { const d = new Date(v); return isNaN(d) ? '' : d.toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' }); };
const WATCH = { '': 'Not watching', stock: 'Back in stock', change: 'Any page change', text: 'Text appears' };
function assistSummary(t) {
  const a = t.as || {}, bits = ['Assisted' + (t.paused ? ' (stopped)' : '')];
  if (a.start && new Date(a.start) > Date.now()) bits.push('starts ' + whenTxt(a.start));
  if (a.keywords || a.target) bits.push('finding: ' + findWords(a) + (a.target ? ' (from target link)' : ''));
  if (a.watch) bits.push('watching: ' + (a.watch === 'text' ? `"${a.text}"` : WATCH[a.watch].toLowerCase()));
  return bits.join(' · ');
}
const startTimers = {};
const startOf = t => t.start || (t.mode === 'assist' ? t.as?.start : '') || '';
function waitStart(t) {
  const at = startOf(t) ? new Date(startOf(t)).getTime() : 0;
  clearTimeout(startTimers[t.id]);
  if (!at || at <= Date.now()) return false;
  const r = rt[t.id];
  done(t); // its browser is put away until the start time, so it gives back its loading slot
  r.el.querySelector('.stage').innerHTML = `<div class="blank">Starts ${esc(whenTxt(at))}. It opens the page at that moment.</div>`;
  setSt(t, { state: 'waiting', err: '', captcha: '', stage: '', need: '', title: '' });
  // The start itself is checked every second in the main tick (accurate after sleep, and for dates weeks away).
  return true;
}
// Structured session log (JSONL export): stage/handoff/cart events with the real browser
// presentation summary, so a session can be reproduced. No cookies, passwords or card data.
let SLOG = []; try { SLOG = JSON.parse(localStorage.getItem('msmSessionLog') || '[]'); } catch (e) {}
function logSession(t, event, detail) {
  SLOG.push({ at: new Date().toISOString(), task: t?.name || '', id: t?.id || '', event, detail: String(detail || '').slice(0, 200), host: t ? host(rt[t.id]?.st.live || t.url) : '', stage: t ? (rt[t.id]?.st.stage || '') : '', ui: RENDERER_VERSION });
  SLOG = SLOG.slice(-1000);
  try { localStorage.setItem('msmSessionLog', JSON.stringify(SLOG)); } catch (e) {}
}
function handoffWebhook(t, why, kind) {
  const url = S.opts.webhook; if (!url || !/^https:\/\//.test(url)) return;
  if (!/(sign in|captcha|verif|age confirmation|blocked|two-factor|2fa|security check|country)/i.test(why)) return; // human handoffs only
  fetch(url, { method: 'POST', headers: { 'content-type': 'text/plain' },
    body: JSON.stringify({ event: 'handoff', task: t.name, id: t.id, why, kind: kind || 'need', host: host(rt[t.id]?.st.live || t.url), stage: rt[t.id]?.st.stage || '', at: new Date().toISOString() }) }).catch(() => {});
}
function need(t, why, kind) {
  const r = rt[t.id]; if (!r || r.st.need === why) return;
  log(t, why.toLowerCase(), true); logSession(t, 'handoff', why); handoffWebhook(t, why, kind); const fresh = note(t, why, kind || 'need'); setSt(t, { need: why }); r.el.classList.add('alert'); if (fresh) alarm(t, kind || 'need');
}
// Runs inside the page: closes cookie-consent banners and picks the saved country on region pop-ups.
function pageHelpers(o) {
  const vis = el => { const b = el.getBoundingClientRect(); return b.width > 0 && b.height > 0 && getComputedStyle(el).visibility !== 'hidden'; };
  const done = [];
  if (o.cookies) { // declines optional cookies; never accepts them on your behalf
    const known = ['#onetrust-reject-all-handler', '#CybotCookiebotDialogBodyButtonDecline', '#didomi-notice-disagree-button', '.cc-deny', '[data-testid="uc-deny-all-button"]', '#truste-consent-required', '.fc-cta-do-not-consent', '#L2AGLb+button'];
    let b = known.map(q => document.querySelector(q)).find(el => el && vis(el));
    if (!b) b = [...document.querySelectorAll('[id*=cookie i],[class*=cookie i],[id*=consent i],[class*=consent i],[aria-label*=cookie i]')].flatMap(box => [...box.querySelectorAll('button,a,[role=button]')])
      .find(el => vis(el) && /^(reject( all)?( optional)?( cookies)?|decline( all)?( optional)?( cookies)?|deny( all)?|refuse( all)?|(use )?(only )?(strictly )?(necessary|essential)( cookies)?( only)?|necessary only|essential only)$/i.test(el.textContent.trim()));
    if (b) { b.click(); done.push('declined optional cookies'); }
  }
  if (o.region) {
    const want = o.region.trim().toLowerCase();
    const boxes = [...document.querySelectorAll('[role=dialog],dialog,[class*=modal i],[id*=country i],[class*=country i],[class*=region i],[class*=locale i],[class*=geo i]')].filter(vis)
      .filter(el => /country|region|location|ship to|deliver to|language/i.test(el.textContent.slice(0, 3000)));
    for (const box of boxes) {
      const sel = [...box.querySelectorAll('select')].find(x => vis(x) && [...x.options].some(op => op.text.trim().toLowerCase() === want));
      if (sel) { const op = [...sel.options].find(op => op.text.trim().toLowerCase() === want); if (sel.value !== op.value) { sel.value = op.value; sel.dispatchEvent(new Event('change', { bubbles: true })); done.push('picked ' + o.region); } break; }
      const c = [...box.querySelectorAll('a,button,[role=button],[role=option],li')].find(x => vis(x) && x.children.length < 4 && x.textContent.trim().toLowerCase() === want);
      if (c) { c.click(); done.push('picked ' + o.region); break; }
    }
  }
  return done;
}
// ---------- website setup and eligibility (runs inside the page) ----------
// Finds what a site needs from you: a sign-in, an age confirmation, terms to accept, a country choice.
// The app may pick your saved country; it never confirms age, accepts terms or picks a location that isn't yours.
function needsPage() {
  const vis = el => { if (!el) return false; const b = el.getBoundingClientRect(); return b.width > 0 && b.height > 0 && getComputedStyle(el).visibility !== 'hidden'; };
  const dlg = [...document.querySelectorAll('[role=dialog],[role=alertdialog],dialog[open],[class*=modal i],[class*=overlay i],[class*=gate i],[id*=age i],[class*=age-verif i],[id*=country i],[class*=country i],[class*=region i],[class*=locale i]')].filter(vis);
  const dt = dlg.map(d => (d.innerText || '').toLowerCase()).join(' ').slice(0, 6000);
  const age = /(are you|you must be|confirm (that )?you are|i am) (at least |over |of legal age|older than )?(13|16|17|18|19|21)\b|confirm your age|verify your age|age verification|enter your (date of )?birth/.test(dt);
  const region = /(choose|select|pick|change) (your )?(country|region|location|shipping destination)|where (are you|do you) (shopping|ship)|ship(ping)? to|deliver(ing)? to/.test(dt) && dlg.some(d => d.querySelector('select,a,button'));
  const lab = c => ((c.labels && c.labels[0] && c.labels[0].innerText) || '') + ' ' + ((c.closest('label,div,li') || {}).innerText || '').slice(0, 300);
  const terms = [...document.querySelectorAll('input[type=checkbox]')].some(c => !c.checked && (vis(c) || (c.labels && vis(c.labels[0]))) && /terms|conditions|i agree|i accept|privacy policy|eligib|purchase (limit|policy)/i.test(lab(c)));
  const signin = [...document.querySelectorAll('input[type=password]')].some(vis);
  return { age, region, terms, signin };
}
async function siteNeeds(t) {
  const r = rt[t.id]; if (!r?.wv) return;
  let n = null; try { n = await r.wv.executeJavaScript(`(${needsPage.toString()})()`); } catch (e) {} if (!n) return;
  tr(t, 'site needs', n);
  const page = r.st.live || t.url, reqs = [], shop = S.opts.shop || {};
  if (['product', 'cart', 'checkout', 'filling'].includes(r.st.stage)) r.wasShop = true;
  if (n.signin && (monOn(t) || t.mode === 'assist' || r.wasShop)) {
    reqs.push('Sign in to your account');
    if (!r.hold) { hold(t, 'the site wants you to sign in', 'auth'); need(t, 'Sign in needed: sign in yourself on the page, then press Resume'); }
  } else if (r.hold?.kind === 'auth' && !r.hold.cleared) holdCleared(t);
  if (n.age) {
    reqs.push('Confirm your age (yourself)');
    if (!r.hold) { hold(t, 'the site asks you to confirm your age', 'gate'); need(t, 'Age confirmation needed: confirm it yourself on the page, then press Resume'); }
  } else if (r.hold?.kind === 'gate' && !r.hold.cleared) holdCleared(t);
  if (n.region) {
    const want = (t.as?.region || shop.country || '').trim();
    if (want) { let done = []; try { done = await r.wv.executeJavaScript(`(${pageHelpers.toString()})(${JSON.stringify({ region: want })})`); } catch (e) {} done.forEach(d => log(t, d)); if (!done.length) reqs.push(`Pick your country (${want} wasn't offered)`); }
    else { reqs.push('Pick your country'); if (r.regionAsked !== page) { r.regionAsked = page; need(t, 'The site asks for your country: pick it on the page (or save it in Settings → Shopping preferences)'); } }
  }
  if (n.terms) { reqs.push('Terms to accept: review and tick them yourself'); if (r.termsAsked !== page) { r.termsAsked = page; if (note(t, 'This page has terms or conditions to accept. The app never ticks them: review and accept them yourself.', 'need')) alarm(t, 'need'); } }
  if (shop.cur && t.last?.currency && t.last.currency !== shop.cur) reqs.push(`Prices are in ${t.last.currency}, not your ${shop.cur}: check the site's country or currency`);
  r.reqs = reqs;
}
// Held for a sign-in or age check: notice when you've done it, even if the page doesn't reload.
async function recheckHolds() {
  for (const t of S.tasks) {
    const r = rt[t.id]; if (!r?.wv || !r.hold || r.hold.cleared || !['auth', 'gate'].includes(r.hold.kind)) continue;
    let n = null; try { n = await r.wv.executeJavaScript(`(${needsPage.toString()})()`); } catch (e) {}
    if (n && !(r.hold.kind === 'auth' ? n.signin : n.age)) holdCleared(t);
  }
}
async function helpers(t) {
  const a = t.as || {}, r = rt[t.id]; if (!r?.wv || (!a.cookies && !a.region) || inQueue(t) || t.paused) return;
  for (const wait of [800, 2500]) {
    await new Promise(res => setTimeout(res, wait));
    let done = []; try { done = await r.wv.executeJavaScript(`(${pageHelpers.toString()})(${JSON.stringify({ cookies: !!a.cookies, region: a.region || '' })})`); } catch (e) {}
    done.forEach(d => log(t, d));
  }
}
async function assistAfterLoad(t, prev, stage) {
  if (t.paused || rt[t.id]?.hold) return;
  const a = t.as || {}, r = rt[t.id], page = r.st.live || t.url;
  if (stage === 'queue') {
    // Standing in line: never refresh, navigate or search from here — that could lose the place.
    // The site moves the page on by itself; classify() calls back here when the stage changes.
    if (!r.queueSince) { r.queueSince = Date.now(); log(t, 'in the queue; holding this place (no refreshing or searching until through)'); }
    r.cartReady = false;
    return;
  }
  if (prev === 'queue') {
    const waited = r.queueSince ? ` after ${M.dur((Date.now() - r.queueSince) / 1000)} in the queue` : '';
    r.queueSince = null;
    // A fresh search after the queue: whatever was found before joining no longer counts.
    if (r.kw === 'found' && !(targetHint(a.target) && samePage(page, targetHint(a.target)))) r.kw = null;
    need(t, 'Through the queue' + waited);
  }
  if (stage === 'cart') { r.cartReady = false; if (r.cartClicked) need(t, 'In cart — checkout is yours to finish'); }
  if (findWords(a) && r.kw !== 'found') return kwStep(t);
  if (stage === 'product' && !r.cartReady && r.cartClicked !== page) highlightCart(t);
  if (stage === 'filling' && a.fillPay && t.wallet && r.filled !== 'pay|' + page) { r.filled = 'pay|' + page; await autofill(t); need(t, 'Checkout ready for you'); }
  if ((r.st.signin || r.st.loginForm) && a.fillLogin && r.filled !== 'login|' + page) { const m = loginsFor(t); if (m.length === 1) { r.filled = 'login|' + page; fillLogin(t, m[0]); } }
  if (a.watch && stage !== 'queue') {
    let tx = ''; try { tx = await r.wv.executeJavaScript(`(document.body ? document.body.innerText : '').slice(0, 30000)`); } catch (e) { return; }
    const low = tx.toLowerCase();
    if (a.watch === 'stock') {
      const out = /sold out|out of stock|currently unavailable|notify me when|coming soon/.test(low), buy = /add to (cart|bag|basket)|buy now|in stock/.test(low);
      const inNow = buy && !out; // alert when it comes into stock, not on every refresh while it stays in stock
      if (inNow && r.stockWas !== page) { need(t, 'Back in stock'); highlightCart(t); }
      r.stockWas = inNow ? page : null;
    } else if (a.watch === 'text' && a.text) {
      const hit = low.includes(a.text.toLowerCase());
      if (hit && r.textWas !== page) need(t, `Found "${a.text}"`);
      r.textWas = hit ? page : null;
    }
    else if (a.watch === 'change') {
      const sig = tx.replace(/\d{1,2}:\d{2}(:\d{2})?|\s+/g, ' ').trim();
      if (r.base && r.base.url === page && r.base.sig !== sig) need(t, 'Page changed');
      r.base = { url: page, sig }; // compare the next check with this one, so one change alerts once
    }
  }
}
let asEditing = null;
function editAssist(t) {
  asEditing = t; const a = t.as || {};
  $('asTitle').textContent = (t.mode === 'assist' ? 'Assisted settings: ' : 'Make assisted: ') + t.name;
  $('asKw').value = a.keywords || ''; $('asTarget').value = a.target || ''; $('asStart').value = a.start || ''; $('asWatch').value = a.watch || ''; $('asText').value = a.text || ''; $('asEvery').value = String(t.every || 0);
  $('asCookies').checked = a.cookies !== false; $('asRegion').value = a.region || ''; $('asPay').checked = a.fillPay !== false; $('asLogin').checked = a.fillLogin !== false;
  $('asCart').checked = a.autoCart === true; $('asOrder').checked = a.autoOrder === true;
  $('asWallet').innerHTML = walletOpts(t.wallet); $('asText').hidden = $('asWatch').value !== 'text';
  $('asDlg').showModal();
}
$('asWatch').onchange = () => { $('asText').hidden = $('asWatch').value !== 'text'; if ($('asWatch').value && !+$('asEvery').value) $('asEvery').value = '30'; };
let asBatch = []; // tasks added together with a quantity get the same Assisted settings
function applyAssist(t, src) {
  t.mode = 'assist'; t.as = { ...src.as }; t.every = src.every; t.wallet = src.wallet;
  const r = rt[t.id], h = targetHint(t.as.target);
  // The target link only tells the task where to go and what to look for; it starts from the site's home page.
  if (h && host(t.url) !== h.host) { t.url = h.origin + '/'; if (r.wv) { try { r.wv.loadURL(t.url); } catch (e) {} } }
  r.base = null; r.st.need = ''; r.kw = null; r.kwMiss = null; r.reject = null; r.kwBefore = null; r.crawl = null; clearTimeout(r.kwT); resetAuto(r);
  arm(t);
  const ev = r.el.querySelector('.every'); if (ev) ev.value = String(t.every);
  if (r.wv) { if (waitStart(t)) { r.wv = null; } } else { clearTimeout(startTimers[t.id]); if (!waitStart(t)) load(t); }
  if (findWords(t.as) && r.wv && r.st.state === 'loaded') kwStep(t);
}
$('asForm').onsubmit = e => {
  const t = asEditing; if (!t || e.submitter?.value === 'cancel') { asBatch = []; return; }
  t.as = { target: $('asTarget').value.trim(), keywords: $('asKw').value.trim(), start: $('asStart').value, watch: $('asWatch').value, text: $('asText').value.trim(), cookies: $('asCookies').checked, region: $('asRegion').value.trim(), fillPay: $('asPay').checked, fillLogin: $('asLogin').checked, autoCart: $('asCart').checked, autoOrder: $('asOrder').checked };
  if (t.as.region) S.opts.region = t.as.region;
  t.every = +$('asEvery').value; t.wallet = $('asWallet').value || undefined;
  const group = asBatch.includes(t) ? asBatch : [t];
  group.forEach(x => applyAssist(x, t));
  asBatch = [];
  save();
  log(t, group.length > 1 ? `assisted settings saved for all ${group.length} tasks` : 'assisted settings saved'); draw();
};

// ---------- target product link: a hint, never opened directly ----------
const STOP = new Set(['product', 'products', 'p', 'dp', 'item', 'items', 'itm', 'ip', 't', 'shop', 'store', 'en', 'us', 'en-us', 'en-gb', 'html', 'htm', 'www', 'detail', 'details', 'pd', 'launch', 'buy', 'catalog', 'collections', 'c', 'gp', 'aw', 'ref']);
function targetHint(link) {
  if (!link) return null;
  let u; try { u = new URL(/^https?:/.test(link) ? link : 'https://' + link); } catch (e) { return null; }
  const segs = decodeURIComponent(u.pathname).split('/').filter(Boolean);
  const ids = new Set(), words = [];
  for (const k of ['pid', 'sku', 'id', 'productid', 'product_id', 'item', 'style', 'variant']) { const v = u.searchParams.get(k); if (v && v.length >= 4) ids.add(v.toLowerCase()); }
  for (const seg of segs) {
    const base = seg.replace(/\.(html?|aspx?|php)$/i, '').toLowerCase();
    if (STOP.has(base) || /^ref[=_]/.test(base)) continue;
    if (/^[\d-]+$/.test(base) && base.replace(/-/g, '').length >= 6) { ids.add(base); continue; }
    const parts = base.split(/[-_+.]+/).filter(Boolean);
    if (/\d/.test(base) && !/[-_]/.test(base) && base.length >= 5) { ids.add(base); continue; } // looks like a product ID or SKU
    for (const w of parts) { if (/\d/.test(w) && w.length >= 6) ids.add(w); else if (!STOP.has(w) && w.length > 1 && !/^\d+$/.test(w)) words.push(w); }
    const sku = base.match(/[a-z]{1,3}\d{3,}[-_]?\d{2,}/i); if (sku) ids.add(sku[0]);
  }
  return { types: PTYPES, origin: u.origin, host: u.hostname.replace(/^www\./, ''), path: normPath(u.pathname), ids: [...ids].filter(id => ![...ids].some(o => o !== id && o.includes(id))).sort((x, y) => y.length - x.length).slice(0, 6), words: [...new Set(words)].slice(0, 12) };
}
const normPath = p => decodeURIComponent(String(p || '')).toLowerCase().replace(/^\/[a-z]{2}(-[a-z]{2})?(?=\/)/, '').replace(/\/+$/, '');
function samePage(url, h) { try { const u = new URL(url); return u.hostname.replace(/^www\./, '') === h.host && (normPath(u.pathname) === h.path || h.ids.some(id => (u.pathname + u.search).toLowerCase().includes(id))); } catch (e) { return false; } }
// Product types, longest first, so "elite trainer box" is never mistaken for a "booster bundle".
const PTYPES = ['ultra premium collection', 'premium collection', 'special collection', 'binder collection', 'pin collection', 'poster collection', 'figure collection', 'collection box', 'elite trainer box', 'booster bundle', 'booster box', 'booster display', 'booster pack', 'sleeved booster', 'build battle', 'battle deck', 'theme deck', 'mini tin', 'surprise box', 'blister', 'tin', 'display', 'case', 'bundle', 'pack', 'box', 'deck', 'binder', 'sleeves', 'plush', 'figure', 'hoodie', 'tee', 'shirt', 'jacket', 'shoe', 'sneaker', 'hat', 'cap'];
// Keywords you typed win; otherwise words from the target link's address.
const findWords = a => { const h = targetHint(a?.target); return (a?.keywords || '').trim() || (h ? (h.words.length ? h.words.join(' ') : h.ids.join(' ')) : ''); };

// ---------- keyword product finder (Assisted) ----------
// Searches the site, opens the best-matching product page, then points at Add to cart. You click it.
function siteSearch(q) {
  const vis = el => { const b = el.getBoundingClientRect(); return b.width > 0 && b.height > 0 && !el.disabled; };
  const box = [...document.querySelectorAll('input[type=search],input[name=q],input[name=query],input[name=search],input[name=keyword],input[name=keywords],input[name=k],input[name=searchTerm],input[role=combobox],input[placeholder*=search i],input[aria-label*=search i]')].find(vis);
  if (!box) return false;
  box.focus(); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(box, q);
  box.dispatchEvent(new Event('input', { bubbles: true })); box.dispatchEvent(new Event('change', { bubbles: true }));
  const f = box.form;
  if (f) { const b = f.querySelector('button[type=submit],input[type=submit],button:not([type])'); if (b && vis(b)) b.click(); else if (f.requestSubmit) f.requestSubmit(); else f.submit(); }
  else ['keydown', 'keypress', 'keyup'].forEach(k => box.dispatchEvent(new KeyboardEvent(k, { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true })));
  return true;
}
function pickProduct(q, hint) {
  // Keywords: plain words, "exact phrase", -skip, size:10. Not case sensitive; ignores punctuation, spacing and plurals; knows common synonyms.
  const norm = x => String(x || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9.]+/g, ' ').replace(/(^| )\.|\.( |$)/g, ' ').replace(/\s+/g, ' ').trim();
  const stem = w => w.length > 4 && w.endsWith('ies') ? w.slice(0, -3) + 'y' : w.length > 4 && /(ches|shes|xes|sses)$/.test(w) ? w.slice(0, -2) : w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w;
  const SYN = [['tee', 't shirt', 'tshirt'], ['hoodie', 'hoody', 'hooded sweatshirt'], ['sneaker', 'shoe', 'trainer'], ['grey', 'gray'], ['pant', 'trouser'], ['jogger', 'sweatpant'], ['crewneck', 'crew neck', 'sweatshirt'], ['cap', 'hat'], ['colour', 'color'], ['bag', 'backpack'], ['retro', 'og'], ['women', 'womens', 'wmns', 'w'], ['men', 'mens'], ['kid', 'gs', 'grade school', 'youth', 'junior']];
  const forms = w => { const st = w.split(' ').map(stem).join(' '); const g = SYN.find(x => x.includes(st) || x.includes(w)); return [...new Set([w, st, ...(g || [])])]; };
  const raw = String(q).toLowerCase(), phrases = [...raw.matchAll(/"([^"]+)"/g)].map(m => norm(m[1])).filter(Boolean);
  const rest = raw.replace(/"[^"]*"/g, ' ').replace(/\b(size|sz)\s*:?\s*\S+/g, ' ').split(/[\s,]+/).filter(Boolean);
  const pos = rest.filter(w => !w.startsWith('-')).map(w => norm(w.replace(/^\+/, ''))).filter(Boolean), neg = rest.filter(w => w.startsWith('-') && w.length > 1).map(w => norm(w.slice(1))).filter(Boolean);
  if (hint) { // exact link or product ID from the target link beats everything else
    const np = p => decodeURIComponent(p).toLowerCase().replace(/^\/[a-z]{2}(-[a-z]{2})?(?=\/)/, '').replace(/\/+$/, '');
    const links = [...document.querySelectorAll('a[href]')].map(a => { try { return [a, new URL(a.href)]; } catch (e) { return null; } })
      .filter(x => x && x[1].hostname.replace(/^www\./, '') === hint.host && x[1].href.split('#')[0] !== location.href.split('#')[0]);
    const out = a => ({ score: 9, href: a.href, text: (a.innerText || a.title || '').trim().replace(/\s+/g, ' ').slice(0, 80) || 'exact product link' });
    const byPath = hint.path && links.find(([, u]) => np(u.pathname) === hint.path); if (byPath) return out(byPath[0]);
    for (const id of hint.ids) { const m = links.find(([, u]) => (u.pathname + u.search).toLowerCase().includes(id)); if (m) return out(m[0]); } // longest ID first
  }
  if (!pos.length && !phrases.length) return null;
  const prep = txt => { const n = norm(txt); return { n, s: ' ' + n.split(' ').map(stem).join(' ') + ' ', c: n.replace(/ /g, '') }; };
  const has = (T, w) => forms(w).some(f => T.s.includes(' ' + f.split(' ').map(stem).join(' ') + ' ') || (f.length > 3 && T.c.includes(f.replace(/ /g, ''))));
  const vis = el => { const b = el.getBoundingClientRect(); return b.width > 0 && b.height > 0; };
  // With a target link the match is strict: only the product's own name and address count, the product type must agree, and near-misses are never opened.
  const strict = !!hint, typesIn = n => { const out = []; let x = ' ' + n + ' '; for (const ty of (hint?.types || [])) { const k = ' ' + ty + ' '; if (x.includes(k) || x.includes(' ' + ty + 'es ') || x.includes(' ' + ty + 's ')) { out.push(ty); x = x.split(k).join(' '); } } return out; };
  const want = strict ? typesIn(norm((hint.words || []).join(' ') + ' ' + raw)) : [], hw = strict ? (hint.words || []).map(norm).filter(Boolean) : [];
  let best = null;
  for (const a of document.querySelectorAll('a[href]')) {
    if (/^(javascript:|#|mailto:|tel:)/.test(a.getAttribute('href')) || a.href.split('#')[0] === location.href.split('#')[0]) continue;
    if (strict && (hint.reject || []).includes(a.href.split('#')[0])) continue;
    const inNav = !!a.closest('header,nav,footer,[role=navigation]');
    let card = a.closest('li,article,[class*=product i],[class*=item i],[class*=card i],[class*=tile i]') || a;
    // only use the surrounding box when it holds this one product
    if (card !== a && (new Set([...card.querySelectorAll('a[href]')].map(x => x.href.split('#')[0])).size > 2 || (card.innerText || '').length > 400)) card = a;
    let slug = ''; try { slug = decodeURIComponent(new URL(a.href).pathname).replace(/[-_/]+/g, ' '); } catch (e) {}
    const title = [a.innerText || a.textContent, a.title, a.getAttribute('aria-label'), ...[...a.querySelectorAll('img')].map(i => i.alt)].join(' ');
    const T = prep(title), C = prep([title, !strict && card !== a ? (card.innerText || '').slice(0, 300) : '', slug].join(' '));
    const own = prep(title + ' ' + slug);
    if (!C.n || neg.some(w => has(C, w))) continue;
    if (phrases.some(p => !C.n.includes(p))) continue;
    const inTitle = pos.filter(w => has(T, w)).length, inCard = pos.filter(w => has(C, w)).length;
    if (inCard < pos.length) continue; // every keyword must be there somewhere
    if (strict) {
      const got = typesIn(own.n);
      if (want.length && (want.some(ty => !got.includes(ty)) || got.some(ty => !want.includes(ty)))) continue; // wrong kind of product
      if (hw.length && hw.filter(w => has(own, w)).length / hw.length < 0.85) continue; // the product's own name must match the target closely
    }
    // word order bonus: keywords appear in the same order in the title
    let order = 0, at = -1; for (const w of pos) { const i = T.s.indexOf(' ' + stem(w) + ' '); if (i > at) { order++; at = i; } }
    const words = Math.max(1, T.n.split(' ').length);
    const score = (pos.length ? inTitle / pos.length : 1) * 1.0 + (pos.length ? order / pos.length : 0) * 0.3 + Math.min(1, (pos.length + phrases.length * 2) / words) * 0.4
      + (/\/(product|products|p|dp|item|itm|ip|t|launch)\/|\/sku\/|[?&](pid|sku)=/.test(a.href) ? 0.2 : 0) + (a.querySelector('img') ? 0.05 : 0) + (vis(a) ? 0.05 : 0) - (inNav ? 0.5 : 0);
    if (!best || score > best.score) best = { score, href: a.href, text: (a.innerText || a.title || '').trim().replace(/\s+/g, ' ').slice(0, 80) };
  }
  return best && best.score >= (strict ? 0.9 : 0.6) ? best : null;
}
// On a product page we opened: is it really the target? (name words and product type)
function verifyProduct(hint) {
  const norm = x => String(x || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').replace(/\s+/g, ' ').trim();
  const og = document.querySelector('meta[property="og:title"]')?.content || '';
  const n = ' ' + norm([document.querySelector('h1')?.innerText, og, document.title, decodeURIComponent(location.pathname).replace(/[-_/]+/g, ' ')].join(' ')) + ' ';
  const words = (hint.words || []).map(norm).filter(Boolean);
  const hit = words.filter(w => n.includes(' ' + w + ' ') || n.includes(' ' + w + 's ') || n.replace(/ /g, '').includes(w)).length;
  const typesIn = t => { const out = []; let x = t; for (const ty of hint.types || []) { const k = ' ' + ty + ' '; if (x.includes(k) || x.includes(' ' + ty + 's ')) { out.push(ty); x = x.split(k).join(' '); } } return out; };
  const want = typesIn(' ' + words.join(' ') + ' '), got = typesIn(n);
  const typeOk = !want.length || want.every(ty => got.includes(ty));
  const idOk = (hint.ids || []).some(id => (location.pathname + location.search + ' ' + document.body.innerText.slice(0, 20000)).toLowerCase().includes(id));
  return { ok: idOk || (typeOk && (!words.length || hit / words.length >= 0.8)), why: !typeOk ? 'different kind of product' : 'name does not match' };
}
// On the product page: outline the size you asked for (size:10). It doesn't click anything.
function pointAtSize(size) {
  const want = String(size).toLowerCase().replace(/^(us|uk|eu|m|w)\s*/, '').trim();
  const vis = el => { const b = el.getBoundingClientRect(); return b.width > 0 && b.height > 0; };
  const clean = x => String(x || '').toLowerCase().replace(/^(us|uk|eu|m|w)\s*/, '').replace(/\s*-?\s*(sold out|unavailable|out of stock)$/i, '').trim();
  const opt = [...document.querySelectorAll('select option')].find(o => clean(o.text) === want);
  const el = opt ? opt.parentElement : [...document.querySelectorAll('button,label,[role=radio],li,a')].find(e => vis(e) && e.children.length < 3 && clean(e.innerText) === want && /size/i.test((e.closest('[class*=size i],[id*=size i],fieldset,[role=radiogroup]')?.outerHTML || '').slice(0, 400)));
  if (!el) return '';
  el.style.outline = '4px solid #f5b13d'; el.style.outlineOffset = '2px';
  return opt ? 'size ' + opt.text.trim() + ' (pick it in the menu)' : 'size ' + el.innerText.trim();
}
// Same-site pages worth scanning next: category, new-arrival and shop pages first.
function crawlLinks() {
  const out = [], seen = new Set();
  for (const a of document.querySelectorAll('a[href]')) {
    let u; try { u = new URL(a.href); } catch (e) { continue; }
    if (u.origin !== location.origin || /\.(jpg|png|gif|pdf|zip|svg)$/i.test(u.pathname) || /log-?in|sign-?in|account|cart|checkout|help|privacy|terms|contact|careers|store-?locator/i.test(u.pathname)) continue;
    u.hash = ''; const h = u.href; if (seen.has(h) || h === location.href) continue; seen.add(h);
    const t = ((a.innerText || '') + ' ' + u.pathname).toLowerCase();
    const pri = /new|arrival|release|launch|upcoming|drop|latest|trending|featured/.test(t) ? 0 : /shop|collection|categor|men|women|kid|shoe|sneaker|footwear|apparel|clothing|products|sale|all/.test(t) ? 1 : a.closest('header,nav,[role=navigation]') ? 2 : 3;
    out.push([pri, h]);
  }
  return out.sort((x, y) => x[0] - y[0]).slice(0, 60).map(x => x[1]);
}
function pointAtCart() {
  const vis = el => { const b = el.getBoundingClientRect(); return b.width > 0 && b.height > 0; };
  const b = [...document.querySelectorAll('button,input[type=submit],a,[role=button]')].find(el => vis(el) && /add to (cart|bag|basket)|buy now|add to order/i.test(el.innerText || el.value || el.getAttribute('aria-label') || ''));
  if (!b) return false;
  b.scrollIntoView({ block: 'center' });
  b.style.outline = '4px solid #2bd4b4'; b.style.outlineOffset = '3px'; b.style.boxShadow = '0 0 0 9px rgba(43,212,180,.35)';
  return true;
}
async function highlightCart(t) {
  const r = rt[t.id], w = r?.wv; if (!w) return;
  const sz = (String(t.as?.keywords || '').match(/\b(?:size|sz)\s*:?\s*([\w.\/]+)/i) || [])[1];
  if (sz) { let got = ''; try { got = await w.executeJavaScript(`(${pointAtSize.toString()})(${JSON.stringify(sz)})`); } catch (e) {} log(t, got ? `${got} is outlined in orange — pick it on the page first` : `size ${sz} not found on this page`, !got); }
  let ok = false; try { ok = await w.executeJavaScript(`(${pointAtCart.toString()})()`); } catch (e) {}
  r.cartReady = !!ok && r.cartClicked !== (r.st.live || t.url);
  if (ok) { log(t, 'Add to cart is ready — press Add to cart in the app, or click it on the page'); need(t, 'Ready to add to cart'); }
  draw();
}
// Runs inside the page, only when you press Add to cart in the app: clicks that one
// enabled button once. It never runs by itself, and checkout stays yours.
function clickCart() {
  const vis = el => { const b = el.getBoundingClientRect(); return b.width > 0 && b.height > 0 && !el.disabled && el.getAttribute('aria-disabled') !== 'true'; };
  const b = [...document.querySelectorAll('button,input[type=submit],a,[role=button]')].find(el => vis(el) && /add to (cart|bag|basket)|add to order/i.test(el.innerText || el.value || el.getAttribute('aria-label') || ''));
  if (!b) return '';
  b.scrollIntoView({ block: 'center' }); b.click();
  return (b.innerText || b.value || 'Add to cart').trim().slice(0, 60);
}
async function addToCart(t) {
  const r = rt[t.id]; if (!r?.wv || t.paused || r.hold || inQueue(t)) return;
  const page = r.st.live || t.url;
  if (r.cartClicked === page) { log(t, 'Add to cart was already pressed on this page; check the cart before pressing again', true); return; }
  let label = ''; try { label = await r.wv.executeJavaScript(`(${clickCart.toString()})()`); } catch (e) {}
  if (!label) { r.cartReady = false; log(t, 'no enabled Add to cart button on this page (pick a size/variant, or it may be sold out)', true); need(t, 'Add to cart not available — check the page'); draw(); return; }
  r.cartClicked = page; r.cartReady = false;
  log(t, `you pressed Add to cart (“${label}”)`);
  setSt(t, { need: 'Adding to cart…' });
  setTimeout(() => classify(t), 2500); // cart drawer/page usually follows; classify reports the stage
  draw();
  if (t.mode === 'assist' && t.as?.autoCart === true) autoCart(t); // clicked the moment it appeared, not on the next poll
}

// ---------- auto add to cart and auto checkout (Assisted, both opt-in) ----------
// These finish the purchase: the size or variant is picked and Add to cart clicked, then Checkout, then the
// order is placed once the form is complete. The card security code is never stored and terms are never ticked:
// when a site asks for either, the task tells you and waits, then places the order itself once you've done your part.
// Clicks Add to cart / Buy now. Returns 'clicked', 'not available' or 'no button'.
function clickCart() {
  const vis = el => { const b = el.getBoundingClientRect(); return b.width > 0 && b.height > 0; };
  const b = [...document.querySelectorAll('button,input[type=submit],a,[role=button]')].find(el => vis(el) && /add to (cart|bag|basket)|buy now|add to order/i.test(((el.innerText || '') + ' ' + (el.value || '') + ' ' + (el.getAttribute('aria-label') || '')).replace(/\s+/g, ' ').trim()));
  if (!b) return 'no button';
  if (b.disabled || b.getAttribute('aria-disabled') === 'true' || /sold out|unavailable/i.test(b.innerText || b.value || '')) return 'not available';
  b.scrollIntoView({ block: 'center' }); b.click(); return 'clicked';
}
// From the cart page, clicks the checkout button. Returns 'clicked' or 'no button'.
function goCheckout() {
  const vis = el => { const b = el.getBoundingClientRect(); return b.width > 0 && b.height > 0; };
  const b = [...document.querySelectorAll('button,input[type=submit],a,[role=button]')].find(el => vis(el) && /check\s?out|go to (?:cart|bag)|view (?:cart|bag)/i.test(((el.innerText || '') + ' ' + (el.value || '') + ' ' + (el.getAttribute('aria-label') || '')).replace(/\s+/g, ' ').trim()));
  if (!b || b.disabled || b.getAttribute('aria-disabled') === 'true') return 'no button';
  b.click(); return 'clicked';
}
// Looks at a checkout form: are required fields still empty, is the card security code missing, are there terms to
// accept, and is there a pressable order button? Read-only; the click itself is in clickOrder.
function orderState() {
  const vis = el => { const b = el.getBoundingClientRect(); return b.width > 0 && b.height > 0; };
  const label = el => ((el.name || '') + ' ' + (el.id || '') + ' ' + (el.autocomplete || '') + ' ' + (el.placeholder || '') + ' ' + (el.getAttribute('aria-label') || '') + ' ' + (el.labels && el.labels[0] ? el.labels[0].textContent : '')).toLowerCase();
  const fields = [...document.querySelectorAll('input,select')].filter(i => vis(i) && !i.disabled && !i.readOnly && !/hidden|button|submit|checkbox|radio|file/.test(i.type));
  // Required fields, plus the fields every checkout needs even when the page doesn't mark them required.
  const needed = fields.filter(i => i.required || i.getAttribute('aria-required') === 'true' || /name|address|street|city|zip|postal|state|country|email|phone|card|cc-|expir/i.test(label(i)));
  const empty = needed.filter(i => !String(i.value || '').trim());
  const cvv = fields.some(i => /cvv|cvc|security.?code|csc/.test(label(i)) && !String(i.value || '').trim());
  const terms = [...document.querySelectorAll('input[type=checkbox]')].filter(c => vis(c) && !c.checked && (c.required || /terms|conditions|agree|consent/.test(label(c))));
  const str = el => ((el.innerText || '') + ' ' + (el.value || '') + ' ' + (el.getAttribute('aria-label') || '')).replace(/\s+/g, ' ').trim();
  const b = [...document.querySelectorAll('button,input[type=submit],a,[role=button]')].find(el => vis(el) && /(place|submit|complete|confirm|finish)[\s\S]{0,30}(order|purchase|payment)|^pay$|pay now|order now/i.test(str(el)));
  return { cvv, terms: terms.length, ready: !!b && !b.disabled && b.getAttribute('aria-disabled') !== 'true' && !empty.length && !cvv && !terms.length };
}
// Clicks Place order / Pay now. Only called when orderState said the form is complete.
function clickOrder() {
  const vis = el => { const b = el.getBoundingClientRect(); return b.width > 0 && b.height > 0; };
  const str = el => ((el.innerText || '') + ' ' + (el.value || '') + ' ' + (el.getAttribute('aria-label') || '')).replace(/\s+/g, ' ').trim();
  const b = [...document.querySelectorAll('button,input[type=submit],a,[role=button]')].find(el => vis(el) && /(place|submit|complete|confirm|finish)[\s\S]{0,30}(order|purchase|payment)|^pay$|pay now|order now/i.test(str(el)));
  if (!b) return 'no button';
  if (b.disabled || b.getAttribute('aria-disabled') === 'true') return 'not ready';
  b.click(); return 'clicked';
}
const sizeWant = t => (String((t.as || {}).keywords || '').match(/\b(?:size|sz)\s*:?\s*([\w.\/]+)/i) || [])[1] || t.variant || '';
// One add-to-cart attempt: pick the size or variant, click Add to cart, then look again so the new
// stage (usually the cart) is noticed even though nothing new loaded. At most one click per page.
async function autoCart(t) {
  const r = rt[t.id], a = t.as || {};
  if (t.mode !== 'assist' || a.autoCart !== true || !r?.wv || r.hold || t.paused || inQueue(t)) return false;
  const page = r.st.live || t.url;
  if (r.cartAt === page || r.cartBusy || r.st.state !== 'loaded') return false;
  if (r.kw && r.kw !== 'found') return false; // still looking for the product; never click on a candidate page
  r.cartBusy = true;
  try {
    const sz = sizeWant(t);
    if (sz) {
      let got = ''; try { got = await r.wv.executeJavaScript(`(${pickVariant.toString()})(${JSON.stringify(sz)})`); } catch (e) {}
      if (got === 'sold out') { if (r.cartWait !== page) { r.cartWait = page; log(t, `size ${sz} is sold out; it will be added when it comes back`, true); } return false; }
      if (got === 'not found') { if (r.cartWait !== page) { r.cartWait = page; log(t, `size ${sz} not on this page yet`, true); } return false; }
      if (r.cartPick !== page) { r.cartPick = page; log(t, `size ${sz} picked`); }
    }
    let res = ''; try { res = await r.wv.executeJavaScript(`(${clickCart.toString()})()`); } catch (e) {}
    if (res === 'clicked') {
      r.cartAt = page; r.cartWait = null;
      log(t, 'added to cart' + (sz ? ' (size ' + sz + ')' : ''));
      need(t, 'Added to cart', 'stock');
      setTimeout(() => classify(t).catch(() => {}), 2500);
      return true;
    }
    if (res === 'not available' && r.cartWait !== page) { r.cartWait = page; log(t, 'Add to cart is not available yet; it will be clicked when it is', true); }
    return false;
  } finally { r.cartBusy = false; }
}
// The checkout half: cart page → click Checkout; complete form → place the order; order page → tell you.
async function autoOrderStep(t) {
  const r = rt[t.id], a = t.as || {};
  if (t.mode !== 'assist' || a.autoOrder !== true || !r?.wv || t.paused || r.hold || inQueue(t) || r.st.state !== 'loaded') return;
  const s = r.st, page = s.live || t.url;
  const reclass = () => setTimeout(() => classify(t).catch(() => {}), 2500); // pick up the new page's stage
  if (s.stage === 'cart') {
    if (r.coAt === page) return;
    let res = ''; try { res = await r.wv.executeJavaScript(`(${goCheckout.toString()})()`); } catch (e) {}
    if (res === 'clicked') { r.coAt = page; log(t, 'going to checkout'); reclass(); }
    else if (r.coMiss !== page) { r.coMiss = page; log(t, 'no checkout button on this page yet', true); }
  } else if (s.stage === 'checkout' || s.stage === 'filling') {
    if (r.orderedAt === page || r.orderBusy) return;
    r.orderBusy = true;
    try {
      let st = null; try { st = await r.wv.executeJavaScript(`(${orderState.toString()})()`); } catch (e) {}
      if (!st) return;
      if (st.terms && r.termsAsk !== page) { r.termsAsk = page; need(t, 'Accept the terms yourself; the order will be placed for you'); }
      if (st.cvv && r.cvvAsk !== page) { r.cvvAsk = page; need(t, 'Type the card security code; the order will be placed for you'); }
      if (!st.ready) return;
      let res = ''; try { res = await r.wv.executeJavaScript(`(${clickOrder.toString()})()`); } catch (e) {}
      if (res === 'clicked') { r.orderedAt = page; log(t, 'placed the order'); reclass(); }
    } finally { r.orderBusy = false; }
  } else if (s.stage === 'confirmed' && r.orderDone !== true) {
    r.orderDone = true; need(t, 'Order placed', 'stock'); log(t, 'order confirmed on the page');
  }
}
// Runs every few seconds for Assisted tasks with auto add / auto checkout on: drop pages change without loading
// anything new, so the stages are re-checked on a timer (each step keeps its own once-per-page guard).
async function autoSteps(t) {
  const r = rt[t.id], a = t.as || {};
  if (t.mode !== 'assist' || !r?.wv || t.paused || r.hold || inQueue(t) || r.st.state !== 'loaded') return;
  if (a.autoCart === true && r.st.stage === 'product' && Date.now() - (r.cartTry || 0) > 6000) { r.cartTry = Date.now(); await autoCart(t); }
  await autoOrderStep(t);
}
const resetAuto = r => { r.cartAt = r.cartTry = r.cartWait = r.cartPick = r.coAt = r.coMiss = r.orderedAt = r.cvvAsk = r.termsAsk = null; r.orderDone = r.orderBusy = false; };
const inQueue = t => rt[t.id]?.st.stage === 'queue';
const isBlocked = t => rt[t.id]?.st.stage === 'blocked';
async function kwStep(t) {
  const r = rt[t.id], a = t.as || {}, q = findWords(a); if (!r?.wv || !q || r.kw === 'found' || t.paused || r.hold) return;
  if (inQueue(t)) return; // never move a task that is holding a place in line
  const js = (fn, ...args) => r.wv.executeJavaScript(`(${fn.toString()})(${args.map(x => JSON.stringify(x)).join(',')})`).catch(() => null);
  const hint = targetHint(a.target);
  const go = u => { // the finder's next page waits out its host's cool-down like any other automatic load
    if (inQueue(t) || !r.wv) return; const left = hostLeft(u);
    if (left) { clearTimeout(r.kwT); r.kwT = setTimeout(() => { if (!t.paused && !r.hold) go(u); }, (left + spread()) * 1000); return; }
    r.wv.loadURL(u);
  };
  const here = r.st.live || t.url;
  if (hint) hint.reject = r.reject || [];
  if (hint && samePage(here, hint)) { r.kw = 'found'; clearTimeout(r.kwT); need(t, 'Found the exact product: ' + (r.st.title || 'match')); return highlightCart(t); }
  // Already on a product page whose heading matches the keywords (for example the queue
  // let this task straight through to the product): don't wander off into site search.
  if (r.st.stage === 'product') {
    const words = q.replace(/"[^"]*"/g, ' ').replace(/\b(size|sz)\s*:?\s*\S+/gi, ' ').split(/[\s,]+/).filter(w => w && !w.startsWith('-')).map(w => w.toLowerCase());
    const heading = await js(() => ((document.querySelector('h1')?.innerText || '') + ' ' + document.title).toLowerCase());
    if (words.length && heading && words.every(w => heading.includes(w))) { r.kw = 'found'; clearTimeout(r.kwT); need(t, 'Found product: ' + (r.st.title || 'match')); return highlightCart(t); }
  }
  if (r.kw === 'opening') { // the product page we opened
    if (hint) {
      const v = await js(verifyProduct, hint);
      if (v && !v.ok) {
        (r.reject = r.reject || []).push(here.split('#')[0]);
        log(t, `not the target (${v.why}); going back to keep looking`);
        r.kw = r.kwBefore ?? null; try { r.wv.goBack(); } catch (e) {} return;
      }
    }
    r.kw = 'found'; clearTimeout(r.kwT); need(t, 'Found product: ' + (r.st.title || 'match')); return highlightCart(t);
  }
  // 1) look on the page that's open now
  const best = await js(pickProduct, q, hint);
  if (best?.href) { r.kwBefore = r.kw === 'opening' ? r.kwBefore : r.kw; r.kw = 'opening'; log(t, `found a match: ${best.text || best.href}`); return go(best.href); }
  // 2) try the site's own search
  if (!r.kw) {
    r.kw = 'searching'; r.home = new URL(here).origin + '/'; r.start = here; log(t, `looking for "${q}": trying the site search`);
    const terms = q.replace(/\b(size|sz)\s*:?\s*\S+/gi, ' ').replace(/"/g, ' ').split(/\s+/).filter(w => w && !w.startsWith('-')).map(w => w.replace(/^\+/, '')).join(' ');
    const ok = await js(siteSearch, terms);
    if (!ok) go(`${r.home}search?q=${encodeURIComponent(terms)}`);
    clearTimeout(r.kwT); r.kwT = setTimeout(() => { if (r.kw === 'searching') { r.kw = 'search-done'; kwStep(t); } }, 6000);
    return;
  }
  if (r.kw === 'searching') { r.kw = 'search-done'; return kwStep(t); }
  // 3) scan the home page, then category and new-arrival pages linked from it
  if (r.kw === 'search-done') {
    r.kw = 'crawling'; r.crawl = { todo: [...new Set([r.start || r.home, r.home])], seen: new Set([here]), n: 0 };
    log(t, 'not in search results; scanning the home page and category pages');
  }
  if (r.kw === 'crawling' && !r.crawl) r.kw = 'search-done';
  if (r.kw === 'search-done') {
    r.kw = 'crawling'; r.crawl = { todo: [...new Set([r.start || r.home, r.home])], seen: new Set([here]), n: 0 };
  }
  if (r.kw === 'crawling') {
    const c = r.crawl; c.seen.add(here);
    if (c.n > 0) for (const u of (await js(crawlLinks)) || []) if (!c.seen.has(u) && !c.todo.includes(u)) c.todo.push(u);
    if (S.opts.robots !== false) {
      if (c.robots == null) { try { c.robots = await rt[t.id].wv.executeJavaScript("fetch('/robots.txt').then(r => r.ok ? r.text() : '').catch(() => '')"); } catch (e) { c.robots = ''; } }
      c.todo = c.todo.filter(u => { try { const x = new URL(u); return M.robotsAllowed(c.robots, x.pathname + x.search); } catch (e) { return true; } });
    }
    const next = c.todo.find(u => !c.seen.has(u));
    if (!next || c.n >= CRAWL_MAX) {
      r.kw = 'waiting'; log(t, `No exact match yet for "${q}" after scanning ${c.n} pages; trying again in ${Math.round(Math.max(RETRY_AFTER, (+t.every || 0) * 1000) / 1000)}s`);
      clearTimeout(r.kwT); r.kwT = setTimeout(() => { if (r.kw === 'waiting') { r.kw = null; r.crawl = null; go(r.start || r.home); } }, Math.max(RETRY_AFTER, (+t.every || 0) * 1000));
      return;
    }
    c.n++; c.seen.add(next);
    clearTimeout(r.kwT); r.kwT = setTimeout(() => { if (r.kw === 'crawling') go(next); }, CRAWL_GAP); // a pause between pages so the site isn't hammered
  }
}
// Start / stop assisted tasks. Each task runs on its own timers, so all of them work at the same time, minimized or not.
function startAssist(t, paced) {
  const r = rt[t.id]; if (!r) return;
  t.paused = false; clearTimeout(r.kwT); r.kw = null; r.crawl = null; r.kwMiss = null; r.reject = null; r.kwBefore = null; r.base = null; r.filled = null; r.st.need = ''; resetAuto(r);
  arm(t);
  if (waitStart(t)) return;
  // Starting a whole group at once takes turns per site, like every other bulk load; one task starts now.
  if (!r.wv) return paced ? gate(t, () => load(t, true), true) : load(t);
  if (r.st.state === 'loaded') { helpers(t); assistAfterLoad(t, '', r.st.stage || ''); }
  else if (paced) gate(t, () => load(t, true), true);
  else load(t, true);
}
function stopAssist(t) {
  const r = rt[t.id]; if (!r) return;
  t.paused = true; clearTimeout(r.kwT); clearTimeout(startTimers[t.id]); r.kw = null; r.crawl = null;
  setSt(t, {});
}
// A task that receives a link (drop alert, Send link to tasks): open the link itself so it can
// stand in the queue, remember it as the target product, and derive finder keywords from the
// post text when the link has no product slug. After the queue, assistAfterLoad resumes the
// keyword finder and gets Add to cart ready. Existing Assisted settings are kept.
function armLinkTask(t, url, text) {
  const r = rt[t.id];
  t.mode = 'assist'; t.paused = false;
  t.as = { cookies: true, fillPay: true, fillLogin: true, watch: 'stock', text: '', region: S.opts.region || '', start: '', ...(t.as || {}), target: url };
  if (!t.as.keywords) t.as.keywords = M.keywordsFromText(text || '');
  t.url = url;
  if (r) { clearTimeout(r.kwT); r.kw = null; r.crawl = null; r.reject = null; r.kwBefore = null; r.base = null; r.filled = null; r.stockWas = null; r.queueSince = null; r.cartReady = false; r.cartClicked = null; r.st.need = ''; }
  save(); arm(t);
  log(t, 'link received: opening it to wait in the queue if there is one, then find ' + (findWords(t.as) || 'the product'));
  return t;
}
window.msmArmLink = (id, url, text) => { const t = S.tasks.find(x => x.id === id); if (!t) return null; armLinkTask(t, url, text); load(t, true); return t; }; // for tests: arm + open the link, as taskForLink does

// ---------- drop alerts from X accounts ----------
// Opens each account's X page in its own signed-in profile, one at a time, and reads the newest posts.
// A new post with a link and a drop/queue word sets up a task on that link. You join the queue yourself.
const F = S.opts.feed;
let feedWv = null, feedItems = [], feedSeen = new Set(JSON.parse(localStorage.getItem('feedSeen') || '[]')), feedIdx = 0, feedTimer = null, feedPrimed = new Set();
const feedUrl = a => /^https?:\/\//.test(a) ? a : 'https://x.com/' + a.replace(/^@/, '');
function feedView() {
  if (feedWv) return feedWv;
  feedWv = newWebview('persist:task-xfeed', 'feedwv'); // its own profile: sign in to X here once
  feedWv.src = feedUrl(F.accounts[0] || 'home');
  feedWv.addEventListener('context-menu', e => webMenu(feedWv, e.params, true));
  document.body.appendChild(feedWv); placeFeed();
  return feedWv;
}
function placeFeed() {
  if (!feedWv) return;
  const h = $('feedHost'), on = page === 'alerts' && h && !S.openId;
  if (!on) { feedWv.style.cssText = 'position:fixed;left:-30000px;top:0;width:1100px;height:900px'; return; }
  const r = h.getBoundingClientRect(), c = $('content').getBoundingClientRect(), top = c.top + $('top').offsetHeight;
  feedWv.style.cssText = `position:fixed;left:${r.left}px;top:${r.top}px;width:${r.width}px;height:${r.height}px;z-index:3;border-radius:10px;clip-path:inset(${Math.max(0, top - r.top)}px 0 ${Math.max(0, r.bottom - c.bottom)}px 0)`;
}
function readPosts() {
  const out = [];
  for (const art of document.querySelectorAll('article')) {
    const st = [...art.querySelectorAll('a[href*="/status/"]')].map(a => a.href.match(/\/status\/(\d+)/)).find(Boolean);
    if (!st) continue;
    const textEl = art.querySelector('[data-testid="tweetText"]') || art;
    const links = [...art.querySelectorAll('a[href]')].map(a => ({ href: a.href, label: (a.innerText || '').trim() }))
      .filter(l => /^https?:/.test(l.href) && !/^https?:\/\/(www\.)?(x|twitter)\.com\//.test(l.href) && !/^https?:\/\/(pbs|video|abs)\.twimg\.com/.test(l.href));
    out.push({ id: st[1], text: (textEl.innerText || '').trim().slice(0, 500), time: art.querySelector('time')?.getAttribute('datetime') || '', links, pinned: /pinned/i.test(art.innerText.slice(0, 60)) });
  }
  return out;
}
async function pollFeed() {
  clearTimeout(feedTimer);
  if (!F.on || !F.accounts.length) return;
  const acct = F.accounts[feedIdx % F.accounts.length]; feedIdx++;
  const w = feedView();
  try {
    await new Promise(res => { const done = () => { w.removeEventListener('did-stop-loading', done); clearTimeout(to); res(); }; const to = setTimeout(done, 20000); w.addEventListener('did-stop-loading', done); w.loadURL(feedUrl(acct)).catch(() => {}); });
    await new Promise(r => setTimeout(r, 3500)); // posts draw in after the page loads
    const posts = (await w.executeJavaScript(`(${readPosts.toString()})()`)) || [];
    $('feedStatus').textContent = posts.length ? `Checked @${acct.replace(/^https?:\/\/[^/]+\//, '')} at ${time(Date.now())}: ${posts.length} posts read.` : `Checked @${acct} at ${time(Date.now())}, but no posts were readable. If X asks you to sign in, do it in the window below.`;
    const first = !feedPrimed.has(acct); feedPrimed.add(acct);
    for (const p of posts.reverse()) {
      if (feedSeen.has(p.id)) continue;
      feedSeen.add(p.id);
      if (first || p.pinned) continue; // posts already there when watching starts are not alerts
      onPost(acct, p);
    }
    localStorage.setItem('feedSeen', JSON.stringify([...feedSeen].slice(-500)));
  } catch (e) { $('feedStatus').textContent = 'Could not read the feed just now; trying again.'; }
  feedTimer = setTimeout(pollFeed, Math.max(20, +F.every || 60) * 1000 / Math.max(1, F.accounts.length));
}
function onPost(acct, p) {
  const words = F.words.split(',').map(w => w.trim().toLowerCase()).filter(Boolean), sites = F.sites.split(',').map(w => w.trim().toLowerCase().replace(/^www\./, '')).filter(Boolean);
  const txt = (p.text + ' ' + p.links.map(l => l.label).join(' ')).toLowerCase();
  const word = !words.length || words.some(w => txt.includes(w));
  // X wraps links as t.co; the visible label usually shows the real site.
  const link = p.links.find(l => !sites.length || sites.some(s => (l.label + ' ' + l.href).toLowerCase().includes(s)));
  const item = { id: p.id, at: Date.now(), posted: p.time, acct, text: p.text, links: p.links, link: link?.href || '', label: link?.label || '', hit: !!(word && link) };
  feedItems.unshift(item); feedItems.length = Math.min(feedItems.length, 50);
  if (item.hit) {
    log(null, `Drop alert from @${acct}: ${p.text.slice(0, 80)}`, true);
    if (S.opts.sound) { try { actx = actx || new AudioContext(); const o = actx.createOscillator(), g = actx.createGain(); o.frequency.value = 660; g.gain.value = .1; o.connect(g).connect(actx.destination); o.start(); o.stop(actx.currentTime + .4); } catch (e) {} }
    if (S.opts.notify) { try { new Notification('Drop alert from @' + acct, { body: p.text.slice(0, 140) }); } catch (e) {} }
    if (F.auto) item.task = taskForLink(item);
  }
  drawFeed();
}
// Automatic tasks from drop alerts follow the "tasks per site" setting on the Drop alerts page (the same for every site).
// It prefers reusing a task that isn't in a queue over opening another session.
function taskForLink(item) {
  const siteOfLink = x => (x.label.match(/[a-z0-9-]+(\.[a-z0-9-]+)+/i)?.[0] || host(x.link) || '').replace(/^www\./, '').toLowerCase();
  const site = siteOfLink(item);
  const cap = Math.max(1, +F.perSite || 1);
  const same = S.tasks.filter(t => site && host(rt[t.id]?.st.live || t.url).replace(/^www\./, '').endsWith(site));
  let t;
  if (same.length >= cap) {
    t = same.find(x => rt[x.id]?.st.stage !== 'queue') || null;
    if (!t) { log(null, `${site}: already at limit (${cap}) and all are in queue — not opening another`, true); return ''; }
    armLinkTask(t, clean({ href: item.link, label: item.label }), item.text); load(t, true); log(t, 're-used existing task for alert link');
  } else {
    t = add((site || 'Drop') + ' alert', clean({ href: item.link, label: item.label }), 0, 'Alerts', 'assist');
    if (!t) return '';
    armLinkTask(t, clean({ href: item.link, label: item.label }), item.text);
    log(t, 'set up from a drop alert');
  }
  if (t) { setSt(t, { need: 'Drop alert: opening link — queue, then find product' }); rt[t.id].el.classList.add('alert'); if (S.opts.open) openTask(t.id); return t.name; }
  return '';
}
// ---------- right-click menu in task pages and the X window ----------
// Pages inside the app have no menu of their own, so right-click shows this one: copy a link (X's t.co links are
// copied as the real address when the post shows it), open it as a task, send it to tasks, copy, paste.
async function copyText(u) { try { await navigator.clipboard.writeText(u); } catch (e) { const i = document.createElement('textarea'); i.value = u; document.body.appendChild(i); i.select(); document.execCommand('copy'); i.remove(); } }
const ctxEl = document.createElement('div'); ctxEl.className = 'ctxmenu'; ctxEl.hidden = true; ctxEl.setAttribute('role', 'menu'); document.body.appendChild(ctxEl);
let ctxActs = [];
function flash(x, y, text) { ctxEl.innerHTML = `<div class="ctxdone">${esc(text)}</div>`; ctxEl.style.cssText = `left:${x}px;top:${y}px`; ctxEl.hidden = false; ctxActs = []; clearTimeout(flash.t); flash.t = setTimeout(() => { ctxEl.hidden = true; }, 1200); }
function webMenu(wv, p, isFeed) {
  const link = p.linkURL && /^https?:/.test(p.linkURL) ? clean({ href: p.linkURL, label: String(p.linkText || '').trim() }) : '';
  const b = wv.getBoundingClientRect(), x = Math.max(4, Math.min(b.left + p.x, innerWidth - 240)), y = Math.max(4, Math.min(b.top + p.y, innerHeight - 260)); // always on screen
  const page = (() => { try { return wv.getURL(); } catch (e) { return ''; } })();
  ctxActs = [
    link && ['Copy link', () => copyText(link).then(() => flash(x, y, 'Link copied'))],
    link && ['Open link as a Manual task', () => { const t = add((host(link) || 'Link') + (isFeed ? ' alert' : ''), link, 0, isFeed ? 'Alerts' : '', 'manual'); if (t) { log(t, 'opened from a right-click'); openTask(t.id); } }],
    link && ['Send link to tasks…', () => openSend({}, link)],
    p.selectionText && ['Copy', () => { wv.copy(); flash(x, y, 'Copied'); }],
    p.isEditable && ['Paste', () => wv.paste()],
    p.isEditable && ['Select all', () => wv.selectAll()],
    /^https?:/.test(page) && ['Copy page address', () => copyText(page).then(() => flash(x, y, 'Address copied'))],
    ['Back', () => { try { if (wv.canGoBack()) wv.goBack(); } catch (e) {} }],
    ['Reload', () => wv.reload()]
  ].filter(Boolean);
  ctxEl.innerHTML = (link ? `<div class="ctxlink" title="${esc(link)}">${esc(link)}</div>` : '') + ctxActs.map(([l], i) => `<button type="button" role="menuitem" data-ctx="${i}">${esc(l)}</button>`).join('');
  ctxEl.style.cssText = `left:${x}px;top:${y}px`; ctxEl.hidden = false; clearTimeout(flash.t);
  ctxEl.querySelector('button')?.focus();
}
ctxEl.addEventListener('click', e => { const b = e.target.closest('[data-ctx]'); if (!b) return; const a = ctxActs[+b.dataset.ctx]; ctxEl.hidden = true; if (a) a[1](); });
document.addEventListener('mousedown', e => { if (!ctxEl.contains(e.target)) ctxEl.hidden = true; }, true);
document.addEventListener('keydown', e => { if (e.key === 'Escape') ctxEl.hidden = true; });
window.addEventListener('blur', () => { if (!ctxActs.length) return; ctxEl.hidden = true; });
window.msmCtx = (id, params) => { const w = id === 'xfeed' ? feedWv : document.querySelector(`#pane-${id} webview, #pane-${id} .camouview`); webMenu(w, params, id === 'xfeed'); }; // for tests

const clean = l => /^https?:\/\/t\.co\//.test(l.href) && /[a-z0-9-]+\.[a-z]/i.test(l.label) ? (/^https?:/.test(l.label) ? l.label : 'https://' + l.label).replace(/…$/, '') : l.href;
function drawFeed() {
  if (!$('feedList')) return;
  $('feedOn').checked = F.on;
  $('feedAcctList').innerHTML = F.accounts.length ? F.accounts.map((a, i) => `<span class="chip">@${esc(a.replace(/^https?:\/\/[^/]+\//, ''))}<button type="button" data-facct="${i}" title="Remove" aria-label="Remove ${esc(a)}">×</button></span>`).join('') : '<span class="sub">No accounts yet.</span>'; $('feedEvery').value = String(F.every); $('feedWords').value = F.words; $('feedSites').value = F.sites; $('feedPer').value = String(F.perSite); $('feedAuto').checked = F.auto;
  $('feedList').innerHTML = feedItems.length ? feedItems.map((i, n) => `<li class="${i.hit ? 'hit' : ''}" data-fi="${n}">
    <div class="fhead"><b>@${esc(i.acct.replace(/^https?:\/\/[^/]+\//, ''))}</b><time title="When the app saw it">${time(i.at)}</time>${i.posted ? `<span class="sub">posted ${time(Date.parse(i.posted))}</span>` : ''}${i.task ? `<span class="pill ok">Task: ${esc(i.task)}</span>` : ''}</div>
    <div class="ftext">${esc(i.text)}</div>
    ${(i.links || []).map((l, k) => `<div class="flink"><input readonly value="${esc(clean(l))}" aria-label="Link (click to copy)" title="Click to copy" data-fcopy="${k}"><button data-fcopy="${k}">Copy</button><button data-fmanual="${k}" title="Create one Manual task and open it">Open as Manual</button><button class="primary" data-fsend="${k}">Send to tasks…</button></div>`).join('') || '<div class="sub">No link in this post.</div>'}
  </li>`).join('') : '<li class="empty">New posts from the accounts show up here once watching is on.</li>';
}
function sendToTask(item, url, taskId) {
  let t = S.tasks.find(x => x.id === taskId);
  if (t) { t.url = url; save(); load(t, true); log(t, 'opened a link from the alerts feed'); }
  else t = add((host(url) || 'Drop') + ' alert', url, 0, 'Alerts');
  item.task = t.name; openTask(t.id); drawFeed();
}
document.addEventListener('click', async e => {
  const b = e.target.closest('[data-fcopy],[data-fsend],[data-fmanual]'); if (!b) return;
  const li = b.closest('[data-fi]'), item = feedItems[+li.dataset.fi]; if (!item) return;
  const k = +(b.dataset.fcopy ?? b.dataset.fsend ?? b.dataset.fmanual), url = clean(item.links[k]);
  if (b.dataset.fcopy != null) {
    await copyText(url);
    const btn = b.tagName === 'INPUT' ? b.nextElementSibling : b; // the link field copies too, and its Copy button says so
    if (b.tagName === 'INPUT') b.select();
    btn.textContent = 'Copied'; btn.classList.add('done'); setTimeout(() => { btn.textContent = 'Copy'; btn.classList.remove('done'); }, 1500);
  } else if (b.dataset.fmanual != null) {
    // One-click: create a single Manual task on this link and open it.
    const t = add((host(url) || 'Drop') + ' alert', url, 0, 'Alerts', 'manual');
    if (t) {
      item.task = t.name;
      setSt(t, { need: 'Drop alert: ready for the queue' });
      rt[t.id]?.el.classList.add('alert');
      openTask(t.id);
      log(t, 'opened as Manual from drop alert');
      drawFeed();
    }
  } else openSend(item, url);
});
function saveFeed() {
  F.on = $('feedOn').checked; F.every = +$('feedEvery').value || 60;
  F.words = $('feedWords').value; F.sites = $('feedSites').value; F.perSite = +$('feedPer').value || 1; F.auto = $('feedAuto').checked;
  save(); feedView(); clearTimeout(feedTimer); if (F.on) pollFeed(); drawFeed();
  $('feedStatus').textContent = F.on ? 'Watching. The first check only notes the existing posts; alerts start with the next new post.' : 'Not watching.';
}
['feedOn', 'feedEvery', 'feedPer', 'feedAuto'].forEach(id => $(id).onchange = saveFeed);
['feedWords', 'feedSites'].forEach(id => $(id).onchange = saveFeed);
// X accounts: add as many as you like, remove with ×
const acctName = v => { v = v.trim(); const m = v.match(/(?:x|twitter)\.com\/@?([A-Za-z0-9_]{1,15})/i); return m ? m[1] : /^https?:\/\//.test(v) ? v : v.replace(/^@/, '').replace(/[^A-Za-z0-9_]/g, '').slice(0, 15); };
$('feedAddForm').onsubmit = e => {
  e.preventDefault();
  const add = $('feedAdd').value.split(/[,\s]+/).map(acctName).filter(Boolean).filter(a => !F.accounts.some(x => x.toLowerCase() === a.toLowerCase()));
  if (!add.length) return; F.accounts.push(...add); add.forEach(a => feedPrimed.delete(a)); $('feedAdd').value = ''; saveFeed();
};
document.addEventListener('click', e => { const b = e.target.closest('[data-facct]'); if (!b) return; F.accounts.splice(+b.dataset.facct, 1); saveFeed(); });
// Send one link to several tasks at once
let sendCtx = null;
function openSend(item, url) {
  sendCtx = { item, url };
  $('sendUrl').textContent = url;
  const G = [...new Set(S.tasks.map(t => t.group))];
  $('sendList').innerHTML = (S.tasks.length ? G.map(g => `<fieldset><legend><label><input type="checkbox" data-sg="${esc(g)}"> ${esc(g)}</label></legend>${S.tasks.filter(t => t.group === g).map(t => `<label class="sendrow"><input type="checkbox" data-st="${esc(t.id)}" data-group="${esc(g)}"> ${esc(t.name)} <span class="sub">${esc(host(rt[t.id]?.st.live || t.url))}${rt[t.id]?.st.stage === 'queue' ? ' · in queue' : ''}</span></label>`).join('')}</fieldset>`).join('') : '<p class="sub">No tasks yet.</p>');
  // Default: create 1 new Manual task when nothing is selected / no tasks exist.
  $('sendNew').value = '1';
  sendWarn(); $('sendDlg').showModal();
}
function sendPlan() {
  const ids = [...document.querySelectorAll('#sendList [data-st]:checked')].map(c => c.dataset.st);
  const site = host(sendCtx.url).replace(/^www\./, ''), lim = siteLimit(sendCtx.url);
  const fresh = Math.max(0, +$('sendNew').value || 0), total = ids.length + fresh;
  const others = lim ? S.tasks.filter(t => !ids.includes(t.id) && rt[t.id]?.wv && MSR.retailerFor(rt[t.id].st.live || t.url) === MSR.retailerFor(sendCtx.url)).length : 0;
  return { ids, fresh, site, lim, others, total, allowed: total };
}
function sendWarn() {
  const p = sendPlan();
  $('sendMsg').textContent = !p.total ? 'Tick tasks or choose new tasks.' : `Sends to ${p.total} task${p.total === 1 ? '' : 's'}. Each keeps its own profile.` +
    (p.lim && p.others + p.total > p.lim ? ` Site restriction: ${p.site} allows about ${p.lim} sessions per shopper and ${p.others} already run there, so it may block, queue or cancel some of these.` : '');
}
$('sendList').addEventListener('change', e => {
  const g = e.target.closest('[data-sg]'); if (g) document.querySelectorAll(`#sendList [data-st][data-group="${CSS.escape(g.dataset.sg)}"]`).forEach(c => { c.checked = g.checked; });
  sendWarn();
});
$('sendNew').oninput = sendWarn;
$('sendForm').onsubmit = e => {
  if (e.submitter?.value === 'cancel' || !sendCtx) return;
  const p = sendPlan(); let left = p.allowed; const names = [];
  const queueFind = $('sendAssist')?.checked !== false, postText = sendCtx.item?.text || '';
  for (const id of p.ids) { if (!left) break; const t = S.tasks.find(x => x.id === id); if (!t) continue; if (queueFind) armLinkTask(t, sendCtx.url, postText); else t.url = sendCtx.url; gate(t, () => load(t, true), true); names.push(t.name); left--; } // paced per site, so a drop link doesn't reach the site from every task at once
  for (let i = 0; i < p.fresh && left; i++, left--) { const t = add((p.site || 'Drop') + ' alert', sendCtx.url, 0, 'Alerts', queueFind ? 'assist' : undefined); if (t) { if (queueFind) armLinkTask(t, sendCtx.url, postText); names.push(t.name); } }
  save();
  if (names.length) { sendCtx.item.task = names.length > 2 ? `${names.length} tasks` : names.join(', '); log(null, `Sent a drop link to ${names.length} task${names.length === 1 ? '' : 's'}`); }
  if (p.total > p.allowed) log(null, `${p.site}: sent to ${p.allowed} of ${p.total} because of the per-site limit`, true);
  drawFeed(); draw(); sendCtx = null;
};

$('content').addEventListener('scroll', placeFeed);
if (F.on) setTimeout(() => { feedView(); pollFeed(); }, 4000);

// ---------- grid view ----------
function place() {
  const on = document.body.classList.contains('gridview'), ps = panes.style;
  if (!on) { ps.cssText = ''; panes.classList.remove('tight'); return; }
  const r = $('gridHost').getBoundingClientRect(), size = +$('gridSize').value, cols = +S.opts.gridCols || 0;
  const H = Math.max(200, innerHeight - r.top - 12);
  Object.assign(ps, { left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: H + 'px', gridTemplateColumns: cols ? `repeat(${cols},minmax(0,1fr))` : `repeat(auto-fill,minmax(${size}px,1fr))` });
  // Fixed columns: tiles keep a screen-like shape (page area about 16:10) so the whole page is visible.
  const tileW = cols ? (r.width - 10 * (cols - 1) - 14) / cols : size;
  ps.setProperty('--tile-h', Math.round(Math.min(cols === 1 ? H : 1e4, tileW * 0.62 + 80)) + 'px');
  panes.classList.toggle('tight', cols >= 3 || (!cols && size <= 300));
  zoomSoon();
}
// Zoom is debounced: dragging the window edge or scrolling shouldn't churn every task's
// viewport/zoom through dozens of intermediate values. Layout still follows immediately.
let zoomT = 0;
const zoomSoon = () => { clearTimeout(zoomT); zoomT = setTimeout(zoomAll, 150); };
addEventListener('resize', () => { place(); placePeek(); placeFeed(); placeSolve(); zoomSoon(); });
$('content').addEventListener('scroll', () => { place(); placePeek(); });
$('gridSize').onchange = place;
$('gridCols').value = String(S.opts.gridCols || 0); $('gridScale').value = String(S.opts.gridScale);
$('gridCols').onchange = () => { S.opts.gridCols = +$('gridCols').value; $('gridSize').disabled = !!S.opts.gridCols; save(); place(); };
$('gridScale').onchange = () => { const v = $('gridScale').value; S.opts.gridScale = v === 'fit' ? 'fit' : +v; save(); zoomAll(); };
$('gridSize').disabled = !!S.opts.gridCols;
$('gridGroup').onchange = () => { draw(); };
const gno = $('gridNeedsOnly');
if (gno) gno.onchange = () => { draw(); place(); };

// ---------- cookie import (cookies you exported yourself) ----------
function parseCookies(text) {
  text = text.trim(); if (!text) return [];
  if (text[0] === '[' || text[0] === '{') {
    let j = JSON.parse(text); if (!Array.isArray(j)) j = j.cookies || [j];
    return j.filter(c => c && c.name && c.domain);
  }
  return text.split(/\r?\n/).map(l => {
    let httpOnly = false;
    if (l.startsWith('#HttpOnly_')) { httpOnly = true; l = l.slice(10); }
    if (!l.trim() || l.startsWith('#')) return null;
    const f = l.split('\t'); if (f.length < 7) return null;
    return { domain: f[0], hostOnly: f[1] !== 'TRUE', path: f[2], secure: f[3] === 'TRUE', expirationDate: +f[4] || undefined, name: f[5], value: f.slice(6).join('\t'), httpOnly };
  }).filter(Boolean);
}
let cookieGroup = null;
function openCookies(g) {
  cookieGroup = g;
  const n = S.tasks.filter(t => t.group === g).length;
  $('cookieTitle').textContent = `Import cookies into ${g} (${n} task${n === 1 ? '' : 's'})`;
  $('cookieText').value = ''; $('cookieFile').value = ''; $('cookieMsg').textContent = API.importCookies ? '' : 'This needs the updated app (version 2.1). Download it from your project.';
  $('cookieGo').disabled = !API.importCookies;
  $('cookieDlg').showModal();
}
$('cookieFile').onchange = async () => { const f = $('cookieFile').files[0]; if (f) $('cookieText').value = await f.text(); };
$('cookieForm').onsubmit = async e => {
  if (e.submitter?.value !== 'go') return;
  e.preventDefault();
  let list;
  try { list = parseCookies($('cookieText').value); } catch (err) { $('cookieMsg').textContent = "That doesn't look like a cookie export. Check the format and try again."; return; }
  if (!list.length) { $('cookieMsg').textContent = 'No cookies found in that text.'; return; }
  const ts = S.tasks.filter(t => t.group === cookieGroup);
  $('cookieMsg').textContent = 'Importing…';
  let ok = 0, failed = 0;
  for (const t of ts) { const r = await API.importCookies(t.id, list); ok += r.ok; failed += r.failed; log(t, `imported ${r.ok} cookie${r.ok === 1 ? '' : 's'}`); if (rt[t.id].wv) refresh(t, ts.length > 1); }
  $('cookieDlg').close();
  log(null, `Imported ${list.length} cookies into ${ts.length} task${ts.length === 1 ? '' : 's'} in ${cookieGroup}${failed ? `, ${failed} skipped` : ''}`, !!failed);
};

// ---------- browser sessions: save and restore a task's own cookies (encrypted, handled by the app shell) ----------
async function saveSess(t) {
  const r = await API.saveSession(t.id).catch(() => null);
  $('sessMsg').textContent = r?.ok ? `Saved ${r.count} cookie${r.count === 1 ? '' : 's'} for ${t.name}.` : `Couldn't save ${t.name}'s state securely on this computer.`;
  if (r?.ok) { rt[t.id].snap = { at: r.at }; log(t, `session state saved (${r.count} cookies)`); }
  draw();
}
async function restoreSess(t) {
  const r = await API.restoreSession(t.id).catch(() => null);
  if (!r?.ok) { $('sessMsg').textContent = `Couldn't restore ${t.name}'s saved state.`; return; }
  $('sessMsg').textContent = `Restored ${r.count} cookie${r.count === 1 ? '' : 's'} into ${t.name}${r.expired ? ` (${r.expired} had expired and were skipped)` : ''}. Reloading it now.`;
  log(t, `session state restored (${r.count} cookies)`); refresh(t); profInfo();
}

// ---------- pause / resume any task ----------
function pauseTask(t) {
  const r = rt[t.id]; if (!r) return;
  if (t.mode === 'assist') stopAssist(t); else t.paused = true;
  clearTimeout(r.retryT); r.retryAt = 0;
  if (S.opts.freePaused && r.wv) { closeBrowser(t); r.el.querySelector('.stage').innerHTML = '<div class="blank">Paused. Its browser is closed to save memory; Resume opens it again with the same sign-ins.</div>'; setSt(t, { state: '', stage: '', err: '', captcha: '', need: '', title: '' }); admit(); }
  if (r.st.state === 'parked') setSt(t, { state: '' });
  save(); log(t, 'paused: no refreshes, retries or alerts until you resume' + (r.wv ? '' : '; browser closed')); setSt(t, {});
}
function resumeTask(t, paced) {
  const r = rt[t.id]; if (!r) return;
  if (t.mode === 'assist') startAssist(t, paced); else { t.paused = false; arm(t); refresh(t, paced); }
  save(); log(t, 'resumed'); setSt(t, {});
}

// ---------- edit any task ----------
let editT = null;
const MON_KEYS = ['stock', 'drop', 'change', 'page'];
function editTask(t) {
  editT = t; const m = t.mon || {};
  $('editTitle').textContent = 'Edit ' + t.name;
  $('e-name').value = t.name; $('e-group').value = t.group; $('e-prio').value = t.prio || 'normal';
  $('e-start').value = startOf(t); $('e-stop').value = t.stop || ''; $('e-url').value = t.url; $('e-mode').value = t.mode === 'assist' ? 'assist' : 'manual';
  const ev = $('e-every'); ev.value = String(+t.every || 0); if (ev.value !== String(+t.every || 0)) { ev.add(new Option(every(t.every), String(t.every))); ev.value = String(t.every); }
  MON_KEYS.forEach(k => { $('m-' + k).checked = !!m[k]; });
  $('m-below').value = m.below ?? ''; $('m-size').value = m.size || ''; $('m-text').value = m.text || ''; $('e-mute').checked = !!t.mute;
  const p = t.last;
  $('e-now').textContent = p ? `Last reading: ${p.name ? p.name + ', ' : ''}${stockTxt(t)[1]}, ${priceTxt(t)}${p.sizes?.length ? ', sizes ' + p.sizes.map(x => x.v + (x.in ? '' : ' (sold out)')).join(', ') : ''}.` : 'No product reading yet. It appears once the task loads a product page.';
  $('editMsg').textContent = '';
  $('editDlg').showModal();
}
$('editForm').onsubmit = e => {
  const t = editT; if (!t || e.submitter?.value === 'cancel') return;
  const url = norm($('e-url').value);
  if ($('e-name').value.trim() && $('e-name').value.trim() !== t.name) t.autoName = undefined;
  t.name = $('e-name').value.trim() || t.name; t.group = $('e-group').value.trim() || 'Main';
  t.prio = $('e-prio').value === 'normal' ? undefined : $('e-prio').value;
  const st0 = startOf(t), st1 = $('e-start').value;
  if (t.mode === 'assist' && t.as) { t.as.start = st1; t.start = undefined; } else t.start = st1 || undefined;
  t.stop = $('e-stop').value || undefined;
  const mode = $('e-mode').value;
  if (mode === 'assist' && t.mode !== 'assist') { t.mode = 'assist'; t.as = t.as || { cookies: true, fillPay: true, fillLogin: true, watch: '', text: '', region: S.opts.region || '', start: '' }; }
  if (mode === 'manual' && t.mode === 'assist') { const r = rt[t.id]; t.mode = 'manual'; clearTimeout(r.kwT); r.kw = null; r.crawl = null; }
  const m = {}; MON_KEYS.forEach(k => { if ($('m-' + k).checked) m[k] = true; });
  const below = $('m-below').value.trim(); if (below !== '' && isFinite(+below)) m.below = +below;
  if ($('m-size').value.trim()) m.size = $('m-size').value.trim();
  if ($('m-text').value.trim()) m.text = $('m-text').value.trim();
  t.mon = Object.keys(m).length ? m : undefined; t.mute = $('e-mute').checked || undefined;
  t.every = +$('e-every').value || 0;
  if (monOn(t) && !t.every) { t.every = 60; log(t, 'checks set to every 1m so the alerts can see changes'); }
  const r = rt[t.id];
  r.el.querySelector('.nm').textContent = t.name; r.el.querySelector('.pstat span').textContent = 'Profile: ' + t.name;
  r.el.querySelector('.every').value = String(t.every);
  if (st1 !== st0) { const rr = rt[t.id]; clearTimeout(startTimers[t.id]); if (rr.wv && waitStart(t)) rr.wv = null; else if (!rr.wv && !waitStart(t)) gate(t, () => load(t)); }
  const moved = url && url !== t.url;
  if (moved) { t.url = url; t.last = null; }
  save(); arm(t);
  if (moved) { clearTimeout(r.retryT); r.retryAt = 0; r.fails = 0; if (r.wv) load(t, true); } else if (monOn(t) && r.st.state === 'loaded') readProd(t);
  log(t, 'task settings saved' + (monOn(t) ? ' (alerts on)' : '')); draw();
};
$('e-hist').onclick = () => { const t = editT; $('editDlg').close(); if (t) openHist(t); };

// ---------- per-task details and history ----------
function openHist(t) { histId = t.id; drawHist(); if (!$('histDlg').open) $('histDlg').showModal(); pollNet().then(() => { if (histId === t.id) drawHist(); }); }
function drawHist() {
  const t = S.tasks.find(x => x.id === histId); if (!t) return;
  const r = rt[t.id] || {}, p = t.last, s = r.st || {}, [k, l] = label(t), [sk, sl] = stockTxt(t), now = Date.now();
  const when = v => v ? new Date(v).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', second: '2-digit' }) : '—';
  const next = t.paused ? 'Paused' : r.hold ? 'Waiting for you (Resume)' : s.state === 'waiting' ? 'Starts ' + when(startOf(t)) : r.retryAt > now ? `Retry ${when(r.retryAt)}` : hostUntil(s.live || t.url) ? `After ${host(s.live || t.url)} cools down, ${when(hostUntil(s.live || t.url).until)}` : inQueue(t) ? 'Holding its place in the queue' : Q.some(x => x.t === t) ? (Q.find(x => x.t === t).wait === 'site' ? `Waiting its turn on ${taskHost(t)} (pacing loads)` : 'Waiting for a loading slot') : +t.every && r.nextAt ? when(r.nextAt) : 'Not scheduled (checks are off)';
  const st = r.stats || {}, sizes = p?.sizes?.length ? `<div class="chips">${p.sizes.map(x => `<span class="chip ${x.in ? 'in' : 'out'}">${esc(x.v)}</span>`).join('')}</div>` : '';
  const varIn = t.variant && p?.sizes?.find(x => M.sizeKey(x.v) === M.sizeKey(t.variant));
  $('histTitle').textContent = t.name;
  $('histPill').className = 'pill ' + k; $('histPill').textContent = l;
  $('h-pause').textContent = r.hold ? 'Resume' : t.paused ? 'Resume' : 'Pause';
  $('histNow').innerHTML = `<div class="dgrid">
    <section><h3>Product</h3>
      <p><b>${esc(p?.name || s.title || 'Not read yet')}</b></p>
      <dl><dt>Retailer</dt><dd>${esc(retailerOf(t) || '—')}</dd>
      <dt>Variant</dt><dd>${esc(t.variant || '—')}${t.variant ? ` <span class="pill ${varIn ? (varIn.in ? 'ok' : 'bad') : ''}">${varIn ? (varIn.in ? 'available' : 'sold out') : 'not listed'}</span>` : ''}</dd>
      <dt>Availability</dt><dd><span class="pill ${sk}">${esc(sl)}</span></dd>
      <dt>Price</dt><dd>${esc(priceTxt(t))}</dd>
      <dt>Link</dt><dd class="sub" style="word-break:break-all">${esc(s.live || t.url)}</dd></dl>${sizes}</section>
    <section><h3>Monitoring</h3>
      <dl><dt>Status</dt><dd><span class="pill ${k}">${esc(l)}</span></dd>
      <dt>Checks</dt><dd>${+t.every ? 'every ' + every(t.every) : 'off'} · ${esc((t.prio || 'normal').replace(/^./, c => c.toUpperCase()))} priority</dd>
      <dt>Alerts</dt><dd>${esc(monTxt(t) || 'none')}</dd>
      <dt>Last successful check</dt><dd>${when(t.okAt)}</dd>
      <dt>Next check</dt><dd>${esc(next)}</dd>
      <dt>Attempts this session</dt><dd>${st.checks || 0} checks · ${st.fails || 0} failed · ${st.alerts || 0} alerts</dd>
      <dt>Schedule</dt><dd>${startOf(t) ? 'starts ' + when(startOf(t)) : 'no start time'}${t.stop ? ' · stops ' + when(t.stop) : ''}</dd>
      <dt>Integration</dt><dd>${esc(compat(t))}</dd>
      <dt>Site setup</dt><dd>${r.reqs?.length ? r.reqs.map(esc).join('<br>') : 'nothing needed'}</dd></dl></section></div>
    ${steps(t)}`;
  const E = ERRS.filter(e => e.id === t.id && e.cat !== 'Alert').slice(0, 5);
  const I = IVH.filter(x => x.id === t.id).slice(0, 5);
  $('histIv').innerHTML = I.length ? I.map(x => `<li><time>${when(x.at)}</time><span class="pill warn">${esc(IVK[x.kind] || x.kind)}</span><span>${esc(x.why)}${x.done ? ` · resumed after ${M.dur((x.done - x.at) / 1000)}` : x.cleared ? ' · done, waiting for Resume' : ' · waiting for you'}</span></li>`).join('') : '<li class="empty">None.</li>';
  $('histErr').innerHTML = E.length ? E.map(e => `<li><time>${when(e.at)}</time><span class="pill bad">${esc(e.cat)}</span><span>${esc(e.text)}</span></li>`).join('') : '<li class="empty">No errors.</li>';
  const H = r.hist || [];
  $('histList').innerHTML = H.length ? H.map(h => `<li><time>${time(h.at)}</time><span class="${h.bad ? 'bad' : ''}">${esc(h.text)}</span></li>`).join('') : '<li class="empty">Nothing yet this session.</li>';
  const tc = {}; ERRS.filter(e => e.id === t.id && e.cat !== 'Alert').forEach(e => { tc[e.cat] = (tc[e.cat] || 0) + 1; });
  $('histTechBody').innerHTML = `<dl class="tech"><dt>Task id / profile</dt><dd>${esc(t.id)} (persist:task-${esc(t.id)})</dd>
    <dt>Page stage</dt><dd>${esc(s.stage || 'none')} · HTTP ${esc(r.code ?? '—')} · ${esc(s.state || '—')}</dd>
    <dt>Reading source</dt><dd>${esc(r.prod?.src || '—')}${r.prod?.got?.length ? ' (from the integration: ' + esc(r.prod.got.join(', ')) + ')' : ''}</dd>
    <dt>SKU</dt><dd>${esc(t.last?.sku || '—')}${p?.sizes?.some(x => x.sku) ? ' · variants: ' + esc(p.sizes.filter(x => x.sku).map(x => x.v + ' ' + x.sku).join(', ')) : ''}</dd>
    <dt>Browser</dt><dd>${r.mem != null ? r.mem + ' MB, CPU ' + r.cpu + '%' : 'measured by app 3.0'} · ${st.crashes || 0} crash${st.crashes === 1 ? '' : 'es'}</dd>
    <dt>Load time</dt><dd>${st.timed ? `${(st.ms / st.timed / 1000).toFixed(2)}s average, ${(st.last / 1000).toFixed(2)}s last` : '—'}</dd>
    <dt>Retries</dt><dd>${r.fails || 0} in a row${r.retryAt > now ? ', next ' + when(r.retryAt) : ''}</dd>
    <dt>Session</dt><dd>${r.ck != null ? `${r.ck} cookie${r.ck === 1 ? '' : 's'} (most seen ${t.ckMax || 0}), counted ${time(r.ckAt)}` : 'counted once a minute while open'}${t.envRef ? ` · browser configuration recorded ${time(t.envRef.at)}` : ''}${r.envChanged ? ` · <span class="pill warn">changed</span> ${esc(r.envChanged.what)}` : ''}</dd>
    <dt>Shared check</dt><dd>${leaderOf(t) ? 'Checked by ' + esc(leaderOf(t).name) + ' (same product)' : followers(t).length ? 'Checks for ' + esc(followers(t).map(x => x.name).join(', ')) : r.shared ? 'Last reading from ' + esc(r.shared.from) + ' ' + time(r.shared.at) : 'checks for itself'}</dd>
    <dt>Connection</dt><dd>${esc(netTxt(t.id))}</dd>
    <dt>Last page request</dt><dd>${NETS[t.id]?.main ? `HTTP ${NETS[t.id].main.code}${NETS[t.id].main.ms != null ? ', ' + NETS[t.id].main.ms + ' ms' : ''}${NETS[t.id].main.ip ? ', server ' + esc(NETS[t.id].main.ip) : ''}${NETS[t.id].main.cached ? ', from cache' : ''} · ${time(NETS[t.id].main.at)}` : '—'}${NETS[t.id]?.lastError ? ` · last error ${esc(NETS[t.id].lastError.error.replace(/^net::/, ''))} on ${esc(NETS[t.id].lastError.host)} ${time(NETS[t.id].lastError.at)}` : ''}</dd>
    <dt>Device permissions</dt><dd>${API.netStats ? 'refused: ' + esc(deniedTxt(t.id)) : 'app 3.1 refuses them'}</dd>
    <dt>Browser environment</dt><dd id="histEnv">${r.env ? envHtml(r.env) : r.wv ? '<button type="button" id="h-env">Check what this browser presents</button>' : 'Open the task to check'}</dd>
    <dt>Loading slot</dt><dd>${inflight.has(t.id) ? 'loading' : Q.some(x => x.t === t) ? 'queued' : 'idle'}</dd>
    <dt>Saved failures</dt><dd>${Object.entries(tc).map(([c, n]) => esc(c) + ' ' + n).join(' · ') || 'none'}</dd></dl>
    <div class="addrow"><button type="button" id="h-shot">Take screenshot</button>${t.variant && r.wv ? `<button type="button" id="h-var">Select ${esc(t.variant)} on the page</button>` : ''}</div>
    ${S.opts.debug ? `<h3>Trace</h3><ol class="loglist short">${(r.trace || []).map(x => `<li><time>${time(x.at)}</time><span><b>${esc(x.ev)}</b> ${esc(x.d || '')}</span></li>`).join('') || '<li class="empty">No steps yet. Reload the task.</li>'}</ol>` : '<p class="sub">Turn on Debug mode in Settings to keep a step-by-step trace here.</p>'}
    ${SHOTS.some(x => x.id === t.id) ? `<div class="shots">${SHOTS.filter(x => x.id === t.id).map(shotHtml).join('')}</div>` : ''}`;
}
$('histDlg').addEventListener('close', () => { histId = null; });
function envHtml(e) {
  const iss = envIssues(e);
  return `${esc(e.ua)}<br>${esc(e.platform)} · hints ${esc(e.uaPlatform || '—')}${e.brands ? ' (' + esc(e.brands) + ')' : ''} · ${esc(e.langs)} · ${esc(e.tz)} · screen ${esc(e.screen)} @${esc(e.dpr)}x${e.viewport ? ' · viewport ' + esc(e.viewport) : ''} · ${esc(e.cores)} cores${e.mem ? ' · ' + esc(e.mem) + ' GB' : ''}${e.gpu ? ' · ' + esc(e.gpu) : ''} · automation flag ${e.webdriver ? 'ON' : 'off'} · storage on ${esc(e.origin)}: ${e.ls} local, ${e.ss} session keys` +
    (iss.length ? `<br>${iss.map(x => `<span class="pill warn">Check</span> ${esc(x)}`).join('<br>')}` : '<br><span class="pill ok">Consistent</span> Read only: the app doesn\'t change these.');
}
document.addEventListener('click', async e => { if (e.target.id !== 'h-env') return; const t = S.tasks.find(x => x.id === histId); if (!t) return; e.target.disabled = true; await envOf(t); drawHist(); });
const IVK = { captcha: 'Robot check', blocked: 'Blocked', auth: 'Sign-in', gate: 'Age check', crash: 'Crashes' };
const compat = t => { const x = MSR.retailerFor(t.url, t.hint), o = S.opts.rset[x.id] || {}, h = RH[x.id]; return x.id === 'generic' ? 'Generic reader (works on most product pages with structured data)' : `${x.name} integration${o.off ? ' (switched off: generic reader)' : ''}${h?.last === 'fallback' ? ', layout changed: generic reader standing in' : h?.last === 'ok' ? ', working' : ''}${x.sessions ? ` · site restriction: ${x.name} allows about ${x.sessions} sessions per shopper (${runningOn(t.url)} running now; the app warns above that)` : ''} · checks at least every ${every(minEveryOf(t))}`; };
// Checkout progress from the page stage. The last step is always yours.
function steps(t) {
  const s = rt[t.id]?.st || {}, order = ['product', 'cart', 'checkout', 'filling', 'confirmed'], i = order.indexOf(s.stage);
  if (i < 0) return '';
  const names = ['Product', 'Cart', 'Checkout', 'Details', 'Order placed (by you)'];
  return `<ol class="steps">${names.map((n, k) => `<li class="${k < i ? 'done' : k === i ? 'now' : ''}">${n}</li>`).join('')}</ol>`;
}
// Selects the task's variant in the page's size or option menu, when you press the button. It never adds to cart.
function pickVariant(v) {
  const want = String(v).trim().toLowerCase(), vis = el => { const b = el.getBoundingClientRect(); return b.width > 0 && b.height > 0; };
  for (const s of document.querySelectorAll('select')) { const o = [...s.options].find(o => o.text.trim().toLowerCase() === want || o.text.trim().toLowerCase().startsWith(want + ' ')); if (o && !o.disabled) { s.value = o.value; s.dispatchEvent(new Event('change', { bubbles: true })); s.scrollIntoView({ block: 'center' }); return 'selected'; } if (o) return 'sold out'; }
  const b = [...document.querySelectorAll('button,[role=radio],label')].find(x => vis(x) && x.innerText.trim().toLowerCase() === want && !x.closest('nav,header,footer'));
  if (b) { if (b.disabled || b.getAttribute('aria-disabled') === 'true') return 'sold out'; b.click(); b.scrollIntoView({ block: 'center' }); return 'selected'; }
  return 'not found';
}
const shotHtml = x => `<figure class="shot"><img src="${x.url}" alt="Screenshot of ${esc(x.task)}" data-big><figcaption><b>${esc(x.task)}</b> ${time(x.at)} · ${esc(x.why)}</figcaption></figure>`;
document.addEventListener('click', e => { const i = e.target.closest('img[data-big]'); if (i) i.closest('.shot').classList.toggle('big'); });
const histT = () => S.tasks.find(x => x.id === histId);
document.addEventListener('click', async e => {
  if (e.target.id === 'h-shot') { const t = histT(); if (t) shot(t, 'taken by you'); }
  if (e.target.id === 'h-var') { const t = histT(), w = t && rt[t.id]?.wv; if (!w) return; let r = ''; try { r = await w.executeJavaScript(`(${pickVariant.toString()})(${JSON.stringify(t.variant)})`); } catch (err) {} log(t, `variant ${t.variant}: ${r || 'not found'} on the page (you add it to cart)`); $('histPill').textContent = `${t.variant}: ${r || 'not found'}`; }
});
$('h-open').onclick = () => { const t = histT(); $('histDlg').close(); if (t) openTask(t.id); };
$('h-pause').onclick = () => { const t = histT(); if (!t) return; if (rt[t.id]?.hold) unhold(t); else if (t.paused) resumeTask(t); else pauseTask(t); drawHist(); };
$('h-replace').onclick = () => { const t = histT(); if (!t) return; $('histDlg').close(); openNew(null, t); };
$('h-dup').onclick = () => { const t = histT(); if (!t) return; const n = dupTask(t); if (n) openHist(n); };
$('h-tpl').onclick = () => { const t = histT(); if (!t) return; const name = t.name.replace(/ \(copy\)$/, '') + ' settings'; saveTpl(name, taskCfg(t)); $('histPill').textContent = `Saved template "${name}"`; };
$('h-edit').onclick = () => { const t = S.tasks.find(x => x.id === histId); $('histDlg').close(); if (t) editTask(t); };
$('logFilter').onchange = $('logTask').onchange = $('logCat').onchange = draw;
$('errClear').onclick = () => { if (!confirm('Clear the saved error history?')) return; ERRS = []; localStorage.setItem('msmErrors', '[]'); draw(); };
document.addEventListener('click', e => { const c = e.target.closest('#catSum [data-cat]'); if (!c) return; $('logFilter').value = 'bad'; $('logCat').value = c.dataset.cat; draw(); });
// Memory estimate for the browser limit: measured per-task memory once there is some, otherwise about 125 MB a browser.
function maxRunMem() {
  const v = +$('optMaxRun').value, ms = S.tasks.map(t => rt[t.id]?.mem).filter(x => x > 0), per = ms.length ? Math.round(ms.reduce((a, b) => a + b, 0) / ms.length) : 125;
  $('maxRunMem').textContent = v ? `About ${(v * per / 1024).toFixed(v * per >= 10240 ? 0 : 1)} GB of memory with ${v} open (${per} MB each, ${ms.length ? 'measured on this computer' : 'typical'}), plus about 300 MB for the app.${v * per > 8192 ? ' Make sure your computer has that much free.' : ''}` : 'No limit: each open browser uses about ' + per + ' MB.';
}
$('optMaxRun').value = String(S.opts.maxRun); maxRunMem(); $('optMaxRun').oninput = maxRunMem; $('optMaxRun').onchange = () => { maxRunMem(); S.opts.maxRun = +$('optMaxRun').value; save(); log(null, `Browsers open at once: ${S.opts.maxRun || 'no limit'}`); enforce(); draw(); };
if ($('optEngine')) { $('optEngine').value = S.opts.engine || ''; $('optEngine').onchange = () => { S.opts.engine = $('optEngine').value; save(); applyEngine(); }; }
$('optSolveDock').checked = S.opts.solveDock !== false; $('optSolveDock').onchange = () => { S.opts.solveDock = $('optSolveDock').checked; save(); };
$('optShare').checked = S.opts.share !== false; $('optShare').onchange = () => { S.opts.share = $('optShare').checked; save(); log(null, 'Shared checks ' + (S.opts.share ? 'on' : 'off')); draw(); };
$('optUnique').checked = S.opts.unique !== false; $('optUnique').onchange = () => { S.opts.unique = $('optUnique').checked; save(); log(null, 'Fingerprint variety ' + (S.opts.unique !== false ? 'on: each task presents as its own device (stable per task)' : 'off: every task presents the same')); if (S.opts.unique !== false) S.tasks.forEach(t => applyIdent(t)); draw(); };
$('optFreePaused').checked = !!S.opts.freePaused; $('optFreePaused').onchange = () => { S.opts.freePaused = $('optFreePaused').checked; save(); if (S.opts.freePaused) S.tasks.filter(t => t.paused && rt[t.id]?.wv && !rt[t.id].hold).forEach(t => { closeBrowser(t); setSt(t, { state: '' }); }); admit(); draw(); };
for (const [id, k] of [['optConc', 'concurrency'], ['optTimeout', 'timeout'], ['optSiteConc', 'siteConc'], ['optSiteGap', 'siteGap']]) { if (!$(id)) continue; $(id).value = String(S.opts[k]); $(id).onchange = () => { S.opts[k] = +$(id).value; save(); pump(); }; }
$('notesClear').onclick = () => { NOTES = []; localStorage.setItem('msmNotes', '[]'); draw(); };

// ---------- retry settings ----------
for (const [id, k] of [['optRBase', 'base'], ['optRMax', 'max'], ['optRLimit', 'limit']]) {
  $(id).value = String(S.opts.retry[k]);
  $(id).onchange = () => { S.opts.retry[k] = +$(id).value; save(); };
}

// ---------- app-wide proxy (handled by the app shell; the password never comes back to this page) ----------
let PX = null;
async function loadProxy() {
  if (!API.proxyGet) { $('proxyBox').querySelector('form').hidden = true; $('pxMsg').textContent = ''; $('proxyBox').insertAdjacentHTML('beforeend', '<p class="empty">The proxy setting needs app version 2.3. Download it from your project.</p>'); return; }
  PX = await API.proxyGet().catch(() => null); if (!PX) return;
  const c = PX.config;
  $('px-on').checked = c.on; $('px-type').value = c.type; $('px-host').value = c.host; $('px-port').value = c.port; $('px-user').value = c.user;
  $('px-pass').value = ''; $('px-pass').placeholder = c.hasPass ? 'Saved (leave empty to keep)' : '';
  $('px-bypass').value = c.bypass; $('px-fallback').checked = c.fallback;
  drawProxy();
}
let pxWas = '';
function drawProxy() {
  if (!PX) return;
  const st = PX.config.on ? PX.status.state : 'off';
  if (st === 'fail' && pxWas !== 'fail' && pxWas) { const m = 'Network proxy is failing: ' + (PX.status.msg || 'it can\'t be reached') + (PX.config.fallback ? '. Tasks connect directly meanwhile.' : '. Tasks can\'t load until it\'s back or switched off.'); log(null, m, true); note(null, m, 'network'); }
  if (st === 'ok' && pxWas === 'fail') { log(null, 'network proxy is working again'); note(null, 'Network proxy is working again', 'network'); }
  pxWas = st;
  const bad = S.tasks.filter(t => /proxy|tunnel|socks/i.test(rt[t.id]?.st.err || '')).length;
  const [k, l] = { off: ['', 'Off'], unknown: ['warn', 'On, not tested'], ok: ['ok', 'Connected'], fail: ['bad', 'Failing'] }[st] || ['', st];
  $('pxState').className = 'pill ' + k; $('pxState').textContent = l + (bad ? ` · ${bad} task${bad === 1 ? '' : 's'} with proxy errors` : '');
  const b = $('proxyBadge'); b.hidden = !PX.config.on; b.className = 'live px ' + k; b.textContent = 'Proxy ' + l.toLowerCase();
}
const pxForm = () => ({ on: $('px-on').checked, type: $('px-type').value, host: $('px-host').value.trim(), port: +$('px-port').value, user: $('px-user').value.trim(), pass: $('px-pass').value || undefined, bypass: $('px-bypass').value.trim(), fallback: $('px-fallback').checked });
$('pxForm').onsubmit = async e => {
  e.preventDefault(); if (!API.proxySet) return;
  const r = await API.proxySet(pxForm()).catch(err => ({ ok: false, errors: [err.message] }));
  if (!r.ok) { $('pxMsg').textContent = r.errors.join(' '); $('pxMsg').className = 'sub bad'; return; }
  PX = { config: r.config, status: r.status }; $('px-pass').value = ''; $('px-pass').placeholder = r.config.hasPass ? 'Saved (leave empty to keep)' : '';
  $('pxMsg').className = 'sub'; $('pxMsg').textContent = r.config.on ? 'Saved and switched on for all tasks. Open pages stay open; their next loads use the proxy.' : 'Saved. Tasks connect directly.';
  log(null, r.config.on ? `Proxy on (${r.config.type.toUpperCase()} ${r.config.host}:${r.config.port})` : 'Proxy off');
  drawProxy();
  if (r.config.on) $('pxTest').click();
};
$('px-on').onchange = () => $('pxForm').requestSubmit(); // on/off takes effect right away, no restart
$('pxTest').onclick = async () => {
  if (!API.proxyTest) return;
  $('pxMsg').className = 'sub'; $('pxMsg').textContent = 'Testing…';
  const r = await API.proxyTest(pxForm()).catch(err => ({ ok: false, msg: err.message }));
  $('pxMsg').className = r.ok ? 'sub' : 'sub bad';
  $('pxMsg').textContent = r.ok ? `Works: ${r.msg.replace(/\.$/, "")} (${r.ms} ms).` : `Failed: ${r.msg}${r.code ? ' [' + r.code + ']' : ''}`;
  log(null, r.ok ? `Proxy test passed (${r.ms} ms)` : 'Proxy test failed: ' + r.msg, !r.ok);
  PX = await API.proxyGet(); drawProxy();
};
loadProxy();

// ---------- PIN lock ----------
// Only a salted PBKDF2 hash of the PIN is stored. While locked, checkout profiles and logins are not loaded.
let locked = false, lockFails = 0, lockWait = 0, lastAct = Date.now();
async function loadSecure() {
  try { const d = JSON.parse((API.secureLoad && await API.secureLoad()) || '[]'); if (Array.isArray(d)) { W = d; L = []; } else { W = d.w || []; L = d.l || []; } } catch (e) { W = []; L = []; }
}
function lockApp() {
  if (!S.opts.pin) return;
  locked = true; W = []; L = []; $('wForm').hidden = true; $('lForm').hidden = true;
  document.querySelectorAll('dialog[open]').forEach(d => d.close());
  S.peekId = null; if (rt[S.openId]) openTask(null);
  $('lock').hidden = false; document.body.classList.add('locked'); $('lockPin').value = ''; $('lockMsg').textContent = ''; $('lockPin').focus();
  S.tasks.forEach(suggest); draw();
}
$('lockForm').onsubmit = async e => {
  e.preventDefault();
  if (Date.now() < lockWait) { $('lockMsg').textContent = `Too many wrong tries. Wait ${Math.ceil((lockWait - Date.now()) / 1000)}s.`; return; }
  if (await M.checkPin($('lockPin').value, S.opts.pin)) {
    locked = false; lockFails = 0; lastAct = Date.now(); $('lock').hidden = true; document.body.classList.remove('locked');
    await loadSecure(); draw(); S.tasks.forEach(suggest);
  } else {
    lockFails++; if (lockFails >= 5) lockWait = Date.now() + 30000 * (lockFails - 4);
    $('lockMsg').textContent = 'Wrong PIN.'; $('lockPin').select();
  }
};
function drawPin() {
  const on = !!S.opts.pin;
  $('pinState').textContent = on ? 'A PIN is set.' : 'No PIN set. Anyone using this computer account can open the app.';
  $('pinOld').hidden = !on; $('pinOff').hidden = !on; $('lockNow').hidden = !on;
  $('pinSet').textContent = on ? 'Change PIN' : 'Set PIN'; $('pinNew').value = ''; $('pinOld').value = '';
  $('optLock').disabled = !on; $('optLock').value = String(S.opts.lockAfter || 0);
}
$('pinForm').onsubmit = async e => {
  e.preventDefault();
  if (S.opts.pin && !(await M.checkPin($('pinOld').value, S.opts.pin))) { $('pinMsg').textContent = 'The current PIN is wrong.'; return; }
  const v = $('pinNew').value; if (v.length < 4) { $('pinMsg').textContent = 'Use at least 4 characters.'; return; }
  S.opts.pin = await M.makePin(v); save(); drawPin(); $('pinMsg').textContent = 'PIN saved. Use Lock now, or set a time to lock automatically.'; log(null, 'App PIN set');
};
$('pinOff').onclick = async () => {
  if (!(await M.checkPin($('pinOld').value, S.opts.pin))) { $('pinMsg').textContent = 'Type the current PIN to remove it.'; return; }
  delete S.opts.pin; S.opts.lockAfter = 0; save(); drawPin(); $('pinMsg').textContent = 'PIN removed.'; log(null, 'App PIN removed');
};
$('lockNow').onclick = lockApp;
$('optLock').onchange = () => { S.opts.lockAfter = +$('optLock').value; save(); };
['mousemove', 'mousedown', 'keydown', 'wheel'].forEach(k => addEventListener(k, () => { lastAct = Date.now(); }, { passive: true, capture: true }));
drawPin();

// ---------- events ----------
let page = 'dashboard';
// Five sections; Tasks and Activity have tabs.
const SECTIONS = { tasks: [['tasks', 'List'], ['grid', 'Grid'], ['alerts', 'Drop alerts']], activity: [['activity', 'Notifications'], ['captcha', 'Needs you'], ['logs', 'Logs'], ['stats', 'Analytics']] };
const parentOf = p => Object.keys(SECTIONS).find(k => SECTIONS[k].some(x => x[0] === p)) || p;
function go(p) {
  if (p === 'notes') p = 'activity';
  page = p; S.peekId = null; openTask(null);
  const par = parentOf(p);
  document.querySelectorAll('#nav [data-page]').forEach(b => b.classList.toggle('on', b.dataset.page === par));
  document.querySelectorAll('.page').forEach(s => s.classList.toggle('on', s.id === 'page-' + p));
  $('pageTitle').textContent = par[0].toUpperCase() + par.slice(1);
  $('subnav').innerHTML = (SECTIONS[par] || []).map(([k, l]) => `<button data-page="${k}" class="${k === p ? 'on' : ''}">${l}${k === 'activity' ? '<span id="unreadBadge" class="badge"></span>' : k === 'captcha' ? '<span id="needBadge" class="badge"></span>' : ''}</button>`).join('');
  if (p === 'activity') setTimeout(() => { const n = NOTES.filter(x => !x.read).length; if (n) draw(); }, 0);
  document.body.classList.toggle('gridview', p === 'grid'); place();
  draw();
  if (p === 'profiles') setTimeout(profInfo, 50);
  if (p === 'alerts') { feedView(); drawFeed(); } placeFeed();
}
document.addEventListener('click', e => { const b = e.target.closest('#nav [data-page], #subnav [data-page]'); if (b) go(b.dataset.page); });
document.addEventListener('click', e => {
  const g = e.target.closest('[data-go]'); if (g) return go(g.dataset.go);
  const gb = e.target.closest('[data-g]');
  if (gb && /^(start|stop)$/.test(gb.dataset.g)) {
    const ts = S.tasks.filter(t => t.mode === 'assist' && (gb.dataset.group === '*' || t.group === gb.dataset.group));
    ts.forEach(t => gb.dataset.g === 'start' ? startAssist(t, ts.length > 1) : pauseTask(t));
    log(null, `${gb.dataset.g === 'start' ? 'Started' : 'Stopped'} ${ts.length} assisted task${ts.length === 1 ? '' : 's'}${gb.dataset.group === '*' ? '' : ' in ' + gb.dataset.group}`);
    save(); draw(); return;
  }
  if (gb) { if (gb.dataset.g === 'cookies') openCookies(gb.dataset.group); else { go('grid'); $('gridGroup').value = gb.dataset.group; draw(); } return; }
  const uh = e.target.closest('[data-unhold]'); if (uh) { const t = S.tasks.find(x => x.id === uh.dataset.unhold); if (t) unhold(t); return; }
  const cap = e.target.closest('#capList [data-id]'); if (cap) return openTask(cap.dataset.id);
  if (e.target.closest('.peekrow') && !e.target.closest('[data-r]')) return;
  if (e.target.closest('[data-sel], td:first-child') && e.target.closest('#dashMon')) return; // the select checkbox and its cell only select
  const tr = e.target.closest('tr[data-id]') || e.target.closest('.peekrow')?.previousElementSibling; if (!tr?.dataset.id) return;
  const t = S.tasks.find(x => x.id === tr.dataset.id); if (!t) return;
  const a = e.target.closest('[data-r]')?.dataset.r || (tr.closest('#profRows') ? 'open' : tr.closest('#dashMon') ? 'hist' : 'peek');
  if (a === 'wallet') return;
  if (a === 'cart') return addToCart(t);
  if (a === 'peek') return peek(t.id);
  if (a === 'assist') return editAssist(t);
  if (a === 'edit') return editTask(t);
  if (a === 'hist') return openHist(t);
  if (a === 'pause') return pauseTask(t);
  if (a === 'unhold') return unhold(t);
  if (a === 'ssave') return saveSess(t);
  if (a === 'srestore') return restoreSess(t);
  if (a === 'resume') return resumeTask(t);
  if (a === 'open') openTask(t.id);
  if (a === 're') refresh(t);
  if (a === 'del') remove(t);
  if (a === 'wipe' && confirm(`Clear ${t.name}'s profile? It will be signed out of every site and its cookies deleted.`)) { rt[t.id].wiped = true; API.clearProfile(t.id).then(() => { log(t, 'profile cleared'); load(t, true); draw(); }); }
});
document.addEventListener('keydown', e => {
  if ((e.key === 'Enter' || e.key === ' ') && e.target.matches?.('tr[data-id]')) { e.preventDefault(); e.target.click(); }
  if (e.key === 'Escape' && S.openId) openTask(null);
});
document.addEventListener('change', e => {
  const p = e.target.closest('[data-peek]'); if (!p) return;
  if (p.dataset.peek === 'scale') S.opts.peekScale = p.value === 'fit' ? 'fit' : +p.value; else S.opts.peekH = +p.value;
  save(); draw(); zoomAll();
});
// ---------- New task: one form, sensible defaults ----------
const defEvery = () => String(+S.opts.every || 60);
function openNew(tpl, rep) {
  $('newForm').reset(); $('newMsg').textContent = '';
  $('n-replace').innerHTML = '<option value="">Nothing: add a new task</option>' + S.tasks.map(t => `<option value="${esc(t.id)}">${esc(t.name)} (${esc(label(t)[1])})</option>`).join('');
  $('n-qty').disabled = false; $('newDlg').querySelector('button[value=ok]').textContent = 'Create task';
  $('n-every').value = defEvery(); $('n-prio').value = 'normal'; $('n-stock').checked = true; $('n-drop').checked = true; $('n-qty').value = '1'; $('n-mode').value = 'manual';
  $('n-more').open = false; $('n-varhint').textContent = '';
  $('n-tpl').innerHTML = '<option value="">None</option>' + S.opts.templates.map(x => `<option value="${esc(x.id)}">${esc(x.name)}${x.cfg?.qty > 1 ? ` (${x.cfg.qty} tasks)` : ''}</option>`).join('');
  if (tpl) { $('n-tpl').value = tpl.id; applyTpl(tpl); }
  if (rep) { $('n-replace').value = rep.id; fillReplace(); }
  $('newDlg').showModal(); $('n-url').focus();
}
function applyTpl(x) {
  const c = x.cfg || {};
  $('n-every').value = String(c.every ?? defEvery()); $('n-prio').value = c.prio || 'normal';
  $('n-stock').checked = !!c.mon?.stock; $('n-drop').checked = !!c.mon?.drop;
  $('n-retailer').value = c.retailer || $('n-retailer').value; $('n-variant').value = c.variant || '';
  $('n-group').value = c.group || ''; $('n-mode').value = c.mode || 'manual';
  if (!$('n-qty').disabled) $('n-qty').value = String(c.qty || 1); // a template can make several tasks at once
  if (c.group || c.mode === 'assist' || c.qty > 1) $('n-more').open = true;
}
// Picking a task to replace fills the form with its link, name and settings; change what you need (usually the link).
function fillReplace() {
  const t = S.tasks.find(x => x.id === $('n-replace').value);
  $('n-qty').disabled = !!t; $('newDlg').querySelector('button[value=ok]').textContent = t ? 'Replace task' : 'Create task';
  if (!t) return;
  applyTpl({ cfg: taskCfg(t) }); $('n-stock').checked = !!t.mon?.stock; $('n-drop').checked = !!t.mon?.drop;
  $('n-url').value = rt[t.id]?.st.live || t.url; $('n-name').value = t.autoName ? '' : t.name; $('n-qty').value = '1'; $('n-more').open = true;
  $('newMsg').textContent = `${t.name} will be stopped and deleted (browser closed, profile cleared after 8 seconds) and the new task takes its place with these settings. You can Undo.`;
}
$('n-replace').onchange = fillReplace;
$('n-tpl').onchange = () => { const x = S.opts.templates.find(y => y.id === $('n-tpl').value); if (x) applyTpl(x); };
$('n-url').addEventListener('input', () => { const u = norm($('n-url').value); $('n-compat').textContent = !$('n-url').value.trim() ? '' : !u ? 'Use a web address that starts with http:// or https://.' : compat({ url: u }); });
$('n-url').oninput = () => { const h = host(norm($('n-url').value)); if (h && (!$('n-retailer').value || $('n-retailer').dataset.auto === '1')) { $('n-retailer').value = h; $('n-retailer').dataset.auto = '1'; } };
$('n-retailer').oninput = () => { $('n-retailer').dataset.auto = ''; };
$('n-variant').oninput = () => { $('n-varhint').textContent = $('n-variant').value.trim() ? ` (and when ${$('n-variant').value.trim()} is available)` : ''; };
// The settings a task or the form carries, without the product itself
function formCfg() {
  const mon = {}; if ($('n-stock').checked) mon.stock = true; if ($('n-drop').checked) mon.drop = true;
  return { every: +$('n-every').value, prio: $('n-prio').value, mon, retailer: $('n-retailer').value.trim(), variant: $('n-variant').value.trim(), group: $('n-group').value.trim(), mode: $('n-mode').value, qty: Math.max(1, Math.min(200, +$('n-qty').value || 1)) };
}
function taskCfg(t) { return { every: +t.every || 0, prio: t.prio || 'normal', mon: { ...(t.mon || {}) }, retailer: t.retailer || '', variant: t.variant || '', group: t.group === 'Main' ? '' : t.group, mode: t.mode === 'assist' ? 'assist' : 'manual', as: t.as ? { ...t.as, start: '' } : undefined }; }
// Applies a configuration to a task that add() just made.
function setup(t, c) {
  t.prio = c.prio === 'normal' ? undefined : c.prio; t.retailer = c.retailer || undefined; t.variant = c.variant || undefined;
  const mon = { ...(c.mon || {}) }; if (c.variant && !mon.size) mon.size = c.variant;
  t.mon = Object.keys(mon).length ? mon : undefined;
  if (c.mode === 'assist') { t.mode = 'assist'; t.as = c.as ? { ...c.as } : t.as; }
  t.every = c.every; arm(t);
  const ev = rt[t.id]?.el.querySelector('.every'); if (ev) ev.value = String(t.every);
}
$('newForm').onsubmit = e => {
  if (e.submitter?.value === 'cancel') return;
  e.preventDefault();
  const url = norm($('n-url').value); if (!url) { $('newMsg').textContent = $('n-url').value.trim() ? 'That isn\'t a web address. Paste a link that starts with http:// or https://.' : 'Paste the product link first.'; $('n-url').focus(); return; }
  const old = S.tasks.find(x => x.id === $('n-replace').value);
  const c = formCfg(), want = old ? 1 : Math.max(1, Math.min(200, +$('n-qty').value || 1)), n = want;
  const base = $('n-name').value.trim(), made = [];
  if (old) { // Replace: same settings as the old task (the form starts from them), plus its checkout profile, zoom, alerts, mute and stop time
    const nt = replaceTask(old, () => { const t = add(base || old.name, url, c.every, c.group, c.mode); if (!t) return null; setup(t, { ...taskCfg(old), ...c, as: old.as ? { ...old.as, start: '' } : undefined });
      t.wallet = old.wallet; t.zoom = old.zoom; t.mute = old.mute;
      const m = { ...(old.mon || {}) }; delete m.stock; delete m.drop; Object.assign(m, t.mon || {}); t.mon = Object.keys(m).length ? m : undefined; // price/size/text alerts carry over; the two boxes in the form decide stock and drop
      t.stop = $('n-stop').value || (old.stop && new Date(old.stop) > Date.now() ? old.stop : undefined);
      if ($('n-start').value) { if (t.mode === 'assist') t.as.start = $('n-start').value; else t.start = $('n-start').value; const r = rt[t.id]; if (r.wv && waitStart(t)) r.wv = null; }
      return t; });
    if (nt) made.push(nt);
  }
  for (let i = 1; i <= n && !old; i++) {
    const t = add(n > 1 ? `${base || retailerOf({ url }) || 'Task'} ${i}` : base || '', url, c.every, c.group, c.mode); if (!t) break;
    if (!base && n === 1) { t.name = (c.retailer || host(url)) + ' task'; t.autoName = true; rt[t.id].el.querySelector('.nm').textContent = t.name; }
    setup(t, c);
    if ($('n-start').value) { if (t.mode === 'assist') t.as.start = $('n-start').value; else t.start = $('n-start').value; const r = rt[t.id]; if (r.wv && waitStart(t)) r.wv = null; }
    if ($('n-stop').value) t.stop = $('n-stop').value;
    made.push(t);
  }
  save(); draw();
  if (!made.length) { $('newMsg').textContent = 'The task could not be created. See Activity for details.'; return; }
  $('newDlg').close();
  const waiting = made.filter(t => rt[t.id]?.st.state === 'parked').length;
  if (waiting) log(null, `${waiting} new task${waiting === 1 ? ' is' : 's are'} saved and waiting for a free browser (app limit ${maxRun()}, Settings → Performance)`);
  if (made.length > 1) log(null, `Added ${made.length} tasks, each with its own browser profile`);
  if (made[0].mode === 'assist') { asBatch = made; editAssist(made[0]); if (made.length > 1) $('asTitle').textContent = `Assisted settings for all ${made.length} new tasks`; }
};
document.addEventListener('click', e => { if (e.target.closest('[data-new]') || e.target.id === 'newTask') openNew(); });

// ---------- templates ----------
function saveTpl(name, cfg) {
  name = String(name || '').trim(); if (!name) return false;
  const old = S.opts.templates.find(x => x.name.toLowerCase() === name.toLowerCase());
  if (old) old.cfg = cfg; else S.opts.templates.push({ id: M.uniqueId(S.opts.templates.map(x => x.id)), name, cfg });
  save(); log(null, `Template "${name}" saved`); draw(); return true;
}
$('n-savetpl').onclick = () => { if (!saveTpl($('n-tplname').value, formCfg())) { $('newMsg').textContent = 'Type a name for the template first.'; $('n-tplname').focus(); return; } $('newMsg').textContent = `Saved template "${$('n-tplname').value.trim()}".`; $('n-tpl').innerHTML = '<option value="">None</option>' + S.opts.templates.map(x => `<option value="${esc(x.id)}">${esc(x.name)}${x.cfg?.qty > 1 ? ` (${x.cfg.qty} tasks)` : ''}</option>`).join(''); };
let tplRen = null;
function drawTpl() {
  const T = S.opts.templates, sum = c => [every(c.every) === 'Off' ? 'no checks' : 'every ' + every(c.every), c.prio !== 'normal' && c.prio + ' priority', c.mon?.stock && 'stock alert', c.mon?.drop && 'price-drop alert', c.retailer, c.variant && 'variant ' + c.variant, c.mode === 'assist' && 'Assisted', c.group && 'group ' + c.group, c.qty > 1 && c.qty + ' tasks at once'].filter(Boolean).join(' · ');
  $('tplList').innerHTML = T.length ? `<table class="tbl"><tbody>${T.map(x => `<tr data-tpl="${esc(x.id)}"><td>${tplRen === x.id ? `<input class="tplname" value="${esc(x.name)}" aria-label="Template name">` : `<b>${esc(x.name)}</b>`}<div class="sub">${esc(sum(x.cfg || {}))}</div></td><td><span class="acts">${tplRen === x.id ? '<button class="primary" data-t="ren-ok">Save name</button><button data-t="ren-x">Cancel</button>' : '<button class="primary" data-t="use">New task from this</button><button data-t="ren">Rename</button><button class="x" data-t="del">Delete</button>'}</span></td></tr>`).join('')}</tbody></table>` : '<p class="empty">No templates yet.</p>';
}
document.addEventListener('click', e => {
  const b = e.target.closest('[data-t]'); if (!b) return;
  const x = S.opts.templates.find(y => y.id === b.closest('[data-tpl]').dataset.tpl); if (!x) return;
  const k = b.dataset.t;
  if (k === 'use') openNew(x);
  if (k === 'ren') { tplRen = x.id; drawTpl(); document.querySelector('.tplname')?.focus(); return; }
  if (k === 'ren-ok') { const v = document.querySelector('.tplname').value.trim(); if (v) { x.name = v; save(); } tplRen = null; }
  if (k === 'ren-x') tplRen = null;
  if (k === 'del' && confirm(`Delete the template "${x.name}"? Tasks made from it are not changed.`)) { S.opts.templates = S.opts.templates.filter(y => y !== x); save(); }
  drawTpl();
});
document.addEventListener('keydown', e => { if (e.target.classList?.contains('tplname')) { if (e.key === 'Enter') { e.preventDefault(); document.querySelector('[data-t=ren-ok]').click(); } if (e.key === 'Escape') { e.preventDefault(); tplRen = null; drawTpl(); } } });

// ---------- duplicate ----------
function dupTask(t) {
  const n = add(t.name + ' (copy)', t.url, t.every, t.group, t.mode === 'assist' ? 'assist' : 'manual'); if (!n) { alert('Could not duplicate: the app is full, or this site is at its task limit.'); return null; }
  setup(n, taskCfg(t)); n.wallet = t.wallet; n.zoom = t.zoom;
  if (t.mon) n.mon = JSON.parse(JSON.stringify(t.mon));
  if (t.stop && new Date(t.stop) > Date.now()) n.stop = t.stop;
  save(); log(n, 'duplicated from ' + t.name + ' (own profile, status and history)'); draw();
  return n;
}
// Bulk loads take turns per site (pacing + gap), so Reload all / sending every task to one address
// doesn't hit a site from every task in the same instant.
$('allForm').onsubmit = e => { e.preventDefault(); const u = norm($('allUrl').value); if (!u) return; S.tasks.forEach(t => { t.url = u; gate(t, () => load(t, true), true); }); save(); $('allUrl').value = ''; };
$('reloadAll').onclick = () => S.tasks.forEach(t => refresh(t, S.tasks.length > 1));
for (const [id, k] of [['optSound', 'sound'], ['optNotify', 'notify'], ['optOpen', 'open']]) {
  $(id).checked = !!S.opts[k];
  $(id).onchange = async () => { S.opts[k] = $(id).checked; save(); if (k === 'notify' && S.opts.notify && Notification.permission === 'default') await Notification.requestPermission(); if (k === 'sound' && S.opts.sound) { try { actx = actx || new AudioContext(); await actx.resume(); } catch (e) {} } };
}
const capToGrid = $('capToGrid');
if (capToGrid) capToGrid.onclick = () => {
  go('grid');
  const gno = $('gridNeedsOnly');
  if (gno) { gno.checked = true; }
  $('gridGroup').value = '';
  draw(); place();
};
for (const [id, k] of [['optEvery', 'every'], ['optZoom', 'zoom']]) { $(id).value = String(S.opts[k]); $(id).onchange = () => { S.opts[k] = +$(id).value; save(); }; }
// ---------- session health: profile resets and browser configuration changes ----------
// Each minute the app counts each open task's cookies. A profile that had several and suddenly has none, without you
// (or a delete, a cookie import or a restore) clearing it, was reset: you're told, since every site signed it out.
async function sessionHealth() {
  if (!API.profileInfo) return;
  for (const t of S.tasks) {
    const r = rt[t.id]; if (!r?.wv) continue;
    const i = await API.profileInfo(t.id).catch(() => null); if (!i || !rt[t.id]) continue;
    r.ck = i.cookies; r.ckAt = Date.now();
    if (r.wiped) { r.wiped = false; t.ckMax = i.cookies; save(); continue; }
    if ((t.ckMax || 0) >= 3 && i.cookies === 0) {
      log(t, `its profile lost all ${t.ckMax} cookies and nothing in the app cleared them: it is signed out of every site`, true);
      if (note(t, `Profile reset: its ${t.ckMax} cookies are gone and nothing in the app cleared them, so it's signed out everywhere. Sign in again; if it keeps happening, export diagnostics.`, 'fail')) alarm(t, 'fail');
      t.ckMax = 0; save(); continue;
    }
    if (i.cookies > (t.ckMax || 0)) { t.ckMax = i.cookies; save(); }
  }
}
// The browser configuration a task presented last time is kept with the task. When it changes, usually after an
// app or Chrome update or a display change, you're told, because sites may then ask you to sign in or verify again.
// The app only records it; it never sets these. Viewport size and devicePixelRatio are deliberately not
// recorded: both follow the pane layout/zoom (grid, preview, full view), so they legitimately differ
// between tasks and over time and would send false "configuration changed" alerts.
const ENV_REF = [['ua', 'user agent'], ['platform', 'platform'], ['uaPlatform', 'client-hint platform'], ['brands', 'client-hint brands'], ['mobile', 'mobile flag'], ['langs', 'languages'], ['tz', 'time zone'], ['screen', 'screen'], ['cores', 'CPU cores'], ['mem', 'device memory'], ['gpu', 'graphics']];
const envKey = e => ENV_REF.map(([k]) => String(e[k] ?? '')).join(' | ');
async function checkEnv(t) {
  const e = await envOf(t); if (!e) return;
  const k = envKey(e), r = rt[t.id];
  if (t.envRef && t.envRef.k !== k) {
    const old = t.envRef.k.split(' | '), now = k.split(' | ');
    // A shorter recorded key is the older format (fewer fields), not a changed browser: upgrade it silently.
    if (old.length === now.length) {
      const what = ENV_REF.map(([f, n], i) => old[i] !== now[i] ? `${n}: ${old[i] || 'nothing'} → ${now[i] || 'nothing'}` : '').filter(Boolean).join('; ');
      r.envChanged = { at: Date.now(), what };
      log(t, 'browser configuration changed since it was last recorded (' + what + ')');
      note(t, `Browser configuration changed (${what}). Usually an app update or a display change; the site may ask you to sign in or verify again.`, 'fail');
    }
  }
  if (!t.envRef || t.envRef.k !== k) { t.envRef = { k, at: Date.now() }; save(); }
  const issues = envIssues(e);
  if (issues.length) log(t, 'browser report inconsistent: ' + issues.join(' '), true);
}

// ---------- isolation, browser environment and connection diagnostics (read-only) ----------
// These report what each task's browser actually presents and how its profile is kept apart. Each task's cookies,
// storage and cache are always its own; with fingerprint variety on (the default) each task also presents slightly
// different cores, memory, languages, screen and canvas noise by design. The checks flag anything that isn't that.
let NETS = {};
async function pollNet() { if (API.netStats) NETS = (await API.netStats().catch(() => null)) || NETS; }
function envProbe() { // runs inside a task page and only reads
  const d = navigator.userAgentData, tryN = f => { try { return f(); } catch (e) { return -1; } };
  let gpu = ''; try { const g = document.createElement('canvas').getContext('webgl'), x = g && g.getExtension('WEBGL_debug_renderer_info'); gpu = x ? String(g.getParameter(x.UNMASKED_RENDERER_WEBGL)) : ''; } catch (e) {}
  return { ua: navigator.userAgent, platform: navigator.platform, uaPlatform: d ? d.platform : '', brands: d ? d.brands.map(b => b.brand + ' ' + b.version).join(', ') : '', mobile: !!(d && d.mobile),
    langs: (navigator.languages || [navigator.language]).join(', '), tz: Intl.DateTimeFormat().resolvedOptions().timeZone, screen: screen.width + '×' + screen.height, dpr: devicePixelRatio,
    cores: navigator.hardwareConcurrency, mem: navigator.deviceMemory || null, webdriver: !!navigator.webdriver, cookies: navigator.cookieEnabled, gpu,
    viewport: innerWidth + '×' + innerHeight,
    origin: location.origin, ls: tryN(() => localStorage.length), ss: tryN(() => sessionStorage.length) };
}
async function envOf(t) { const r = rt[t.id]; if (!r?.wv) return null; try { r.env = await r.wv.executeJavaScript(`(${envProbe.toString()})()`); r.env.at = Date.now(); } catch (e) { return null; } return r.env; }
// Pure consistency checks live in lib.js (M.envIssues / M.envDiffs) so they are unit-tested.
const osOfUA = M.osOfUA, envIssues = M.envIssues, envDiffs = M.envDiffs;
function netTxt(id) {
  const n = NETS[id]; if (!n) return API.netStats ? 'no requests yet' : 'measured by app 3.1';
  const errs = Object.entries(n.errors || {}).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k, v]) => k.replace(/^net::/, '') + ' ' + v).join(', ');
  return `${n.requests} requests · ${n.failed} failed${errs ? ` (${errs})` : ''} · ${n.client} 4xx · ${n.server} 5xx · ${n.limited} rate-limited · ${n.cached} from cache${n.timed ? ` · ${Math.round(n.ms / n.timed)} ms average` : ''}`;
}
const deniedTxt = id => { const d = NETS[id]?.denied || {}; const k = Object.keys(d); return k.length ? k.map(p => `${p} ×${d[p]}`).join(', ') : 'none asked'; };
// The isolation check (Profiles page). Read-only: it looks at the profiles and pages; it changes nothing.
async function isolationCheck() {
  await pollNet();
  const res = [], ok = (s, d) => res.push({ k: 'ok', s, d }), warn = (s, d) => res.push({ k: 'warn', s, d }), bad = (s, d) => res.push({ k: 'bad', s, d });
  const open = S.tasks.filter(t => rt[t.id]?.wv);
  const wrong = open.filter(t => rt[t.id].wv.getAttribute('partition') !== 'persist:task-' + t.id);
  wrong.length ? bad('Task browsers in the wrong profile', wrong.map(t => t.name).join(', ')) : ok('Every open task browser uses its own profile', `${open.length} open, each in persist:task-<its id>`);
  const ids = S.tasks.map(t => t.id), dupIds = ids.filter((id, i) => ids.indexOf(id) !== i);
  if (dupIds.length) bad('Two tasks share one identity', 'Duplicate task ids mean a shared profile and session. Restart the app: duplicate ids are repaired on start, and the repaired task starts with a fresh profile.');
  // Separate profiles do not make separate shoppers to a site that limits sessions per shopper (same
  // computer, same connection). Surface that here, where identity is being checked, not just on load.
  for (const x of MSR.RETAILERS.filter(r => r.sessions)) {
    const n = open.filter(t => MSR.retailerFor(rt[t.id].st.live || t.url) === x).length;
    if (n > x.sessions) warn(`${x.name} session limit exceeded`, `${n} tasks are running there; the site allows about ${x.sessions} sessions per shopper and may block, queue or cancel the extras. Separate profiles don't change that: pause the extras if you want to stay within the site's limit.`);
  }
  const wcs = open.map(t => { try { return rt[t.id].wv.getWebContentsId(); } catch (e) { return null; } }).filter(x => x != null);
  new Set(wcs).size === wcs.length ? ok('No two tasks share a page', `${wcs.length} separate pages`) : bad('Two tasks share one page', 'Reload the app');
  if (API.isolationReport) {
    const rep = await API.isolationReport(S.tasks.map(t => t.id)).catch(() => null);
    if (rep) {
      const paths = rep.tasks.map(x => x.path), dup = paths.filter((p, i) => p && paths.indexOf(p) !== i);
      const own = rep.tasks.filter(x => !x.persistent || !x.path.replace(/\\/g, '/').endsWith('/task-' + x.id));
      dup.length || own.length ? bad('Profiles on disk are not separate', [...dup, ...own.map(x => x.id)].join(', ')) : ok('Each task has its own storage folder on disk', `${rep.tasks.length} profiles: cookies, local storage, IndexedDB, cache and service workers are kept per folder`);
      const name = id => S.tasks.find(t => t.id === id)?.name || id;
      if (rep.shared.length) {
        const pairs = {}; for (const c of rep.shared) { const key = c.ids.map(name).sort().join(' + '); (pairs[key] = pairs[key] || new Set()).add(c.domain); }
        warn('Same cookies in more than one task', Object.entries(pairs).map(([k, d]) => `${k}: ${[...d].slice(0, 4).join(', ')}`).join(' · ') + '. Usually one cookie file imported into several tasks: the site sees those tasks as one signed-in session. Sign each task in on its own, or clear the extra ones, if you want them separate.');
      } else ok('No cookie is shared between tasks', 'Compared by a one-way hash; cookie values are never shown');
    }
  } else warn('Profile folders and shared cookies not checked', 'Needs app 3.1 (download the new app)');
  if (API.profileOrphans) { const n = await finishWipes(); ok(n ? `Cleared ${n} leftover profile${n === 1 ? '' : 's'} from deleted tasks` : 'No leftover profiles from deleted tasks', 'A deleted task\'s profile is wiped after its Undo window, even if the app closed first'); }
  const envs = []; for (const t of open) { const e = await envOf(t); if (e) envs.push({ t, e }); }
  const inner = envs.flatMap(({ t, e }) => envIssues(e).map(x => t.name + ': ' + x));
  inner.length ? inner.forEach(x => warn('Browser report inconsistent', x)) : envs.length && ok('Each browser\'s report is consistent', 'User agent, platform and client hints agree; automation flag off');
  const diffs = envDiffs(envs);
  diffs.length ? diffs.forEach(x => warn('Tasks differ', x)) : envs.length > 1 && ok('All tasks present the same browser', `${envs.length} compared: ${osOfUA(envs[0].e.ua)}, ${envs[0].e.langs}, ${envs[0].e.tz}, ${envs[0].e.screen}. Expected: the app doesn't change identifiers per task`);
  for (const t of open) if (rt[t.id].envChanged) warn('Browser configuration changed', `${t.name}: ${rt[t.id].envChanged.what}. Usually an app update or a display change; the site may ask that task to sign in or verify again.`);
  if (API.netStats) { const den = S.tasks.filter(t => Object.keys(NETS[t.id]?.denied || {}).length); den.length ? ok('Device permissions refused', den.map(t => `${t.name}: ${deniedTxt(t.id)}`).join(' · ')) : ok('No task asked for device permissions', 'Camera, microphone, location, notifications and USB are refused for every task'); }
  return res;
}
async function runIso() {
  $('isoOut').innerHTML = '<li class="empty">Checking…</li>';
  const res = await isolationCheck().catch(e => [{ k: 'bad', s: 'Check failed', d: String(e.message || e) }]);
  $('isoOut').innerHTML = res.map(x => `<li><span class="pill ${x.k}">${x.k === 'ok' ? 'OK' : x.k === 'warn' ? 'Check' : 'Problem'}</span><span><b>${esc(x.s)}</b>${x.d ? ' · ' + esc(x.d) : ''}</span></li>`).join('');
  log(null, `Isolation check: ${res.filter(x => x.k === 'ok').length} OK, ${res.filter(x => x.k !== 'ok').length} to look at`);
}
$('isoRun').onclick = runIso;
window.msmIso = isolationCheck; window.msmHealth = sessionHealth; window.msmCheckEnv = id => { const t = S.tasks.find(x => x.id === id); return t && checkEnv(t); }; // for tests

// ---------- measurements (shell 3.0: memory and CPU per task browser) ----------
let MX = null; const UIMEM = [];
async function pollMetrics() {
  try { UIMEM.push({ at: Date.now(), mb: Math.round(performance.memory.usedJSHeapSize / 1048576) }); if (UIMEM.length > 720) UIMEM.shift(); } catch (e) {}
  if (!API.metrics) return;
  const m = await API.metrics().catch(() => null); if (!m) return;
  const by = new Map(m.pages.map(x => [x.wc, x]));
  for (const t of S.tasks) { const r = rt[t.id]; if (!r?.wv) continue; let id = null; try { id = r.wv.getWebContentsId(); } catch (e) {} const x = id != null && by.get(id); if (x) { r.mem = x.mem; r.cpu = x.cpu; r.memPeak = Math.max(r.memPeak || 0, x.mem || 0); } }
  MX = m; if (page === 'stats' || page === 'dashboard') draw();
}
let tick = 0;
setInterval(() => {
  for (const t of S.tasks) { const r = rt[t.id]; if (r?.st.captcha && Date.now() - (r.capSeen || 0) > 8000) setSt(t, { captcha: '' }); }
  checkTimeouts(); checkSchedules(); admit();
  for (const t of S.tasks) { const r = rt[t.id]; if (!r?.stats || t.paused) continue; r.stats.alive = (r.stats.alive || 0) + 1; if (r.wv && !r.hold && !r.st.err && !r.retryAt && r.st.state !== 'waiting') r.stats.up = (r.stats.up || 0) + 1; } // uptime, in seconds
  if (tick % 5 === 0) { recheckHolds(); pollMetrics(); pollNet(); S.tasks.forEach(t => autoSteps(t).catch(() => {})); }
  if (tick % 60 === 30) sessionHealth();
  if (tick % 15 === 0 && API.proxyGet && PX) API.proxyGet().then(p => { PX = p; drawProxy(); }).catch(() => {});
  if (document.hasFocus() && (document.activeElement?.tagName === 'WEBVIEW' || document.activeElement?.classList?.contains('camouview'))) lastAct = Date.now(); // typing or clicking inside a task
  if (S.opts.pin && +S.opts.lockAfter && !locked && Date.now() - lastAct > S.opts.lockAfter * 60000) lockApp();
  $('clock').textContent = new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', second: '2-digit' });
  if (++tick % 5 === 0) draw();
  if (tick % 10 === 0 && page === 'profiles') profInfo();
}, 1000);

await initEngine(); // pick the browser engine (CamouBrowser when installed, or the built-in browser)
S.tasks.forEach(t => build(t));
setTimeout(() => finishWipes().catch(() => {}), 3000); // finish deletes the app closed before
if (S.opts.pin) lockApp(); else await loadSecure();
draw();

// ---------- updates ----------
// The screen itself updates on its own (it loads from the live site); the app shell
// occasionally needs a new download. Either way the sidebar and Settings → About always
// say which versions this copy is and whether they are the latest or an old version.
// version.json (published with the screen) carries the latest shell + renderer versions.
let shellVersion = '';
function drawVersion(vs) {
  const cur = `App ${shellVersion || '—'} · Screen ${RENDERER_VERSION}`;
  const st = document.querySelector('.status b');
  if (st) { st.textContent = vs.label; st.style.color = vs.state === 'update' ? 'var(--amber)' : vs.state === 'latest' ? 'var(--green, #2bd4b4)' : ''; }
  if ($('ver')) $('ver').textContent = cur + (vs.state === 'latest' ? ' · Latest' : vs.state === 'update' ? ' · Old version' : ' · Update check unavailable');
  if ($('verState')) { $('verState').textContent = vs.label; $('verState').className = 'pill ' + (vs.state === 'latest' ? 'ok' : vs.state === 'update' ? 'warn' : ''); }
  if ($('verNow')) $('verNow').textContent = `You are running app ${shellVersion || '(unknown)'} with screen ${RENDERER_VERSION}.`;
  if ($('verLatest')) $('verLatest').textContent = vs.state === 'unknown'
    ? 'Could not check the latest version (offline copy, or the project site could not be reached). This copy may be old.'
    : `Latest published: app ${vs.latestShell || '—'} · screen ${vs.latestRenderer || '—'}.` + (vs.shellOld ? ' Download the new app to update the app itself.' : vs.uiOld ? ' Reload the app to get the new screen.' : ' You are on the latest version.');
  if ($('verHistory')) $('verHistory').innerHTML = VERSION_HISTORY.map(([v, what]) => `<li><b>${esc(v)}</b>${v === RENDERER_VERSION ? ' <span class="pill ok">this screen</span>' : ''} · ${esc(what)}</li>`).join('');
}
async function checkUpdates() {
  shellVersion = API.version ? await API.version().catch(() => '') : shellVersion;
  let latest = null;
  if (location.protocol === 'https:') {
    try { latest = await (await fetch('version.json?t=' + Date.now(), { cache: 'no-store' })).json(); } catch (e) {}
  }
  const vs = M.versionStatus({ shell: shellVersion, renderer: RENDERER_VERSION }, latest);
  drawVersion(vs);
  return vs;
}
window.msmVersion = () => ({ shell: shellVersion, renderer: RENDERER_VERSION }); // for tests
window.msmCheckUpdates = checkUpdates;
if ($('verCheck')) $('verCheck').onclick = () => checkUpdates();
drawVersion(M.versionStatus({ shell: '', renderer: RENDERER_VERSION }, null));
checkUpdates().catch(() => {});
})();
