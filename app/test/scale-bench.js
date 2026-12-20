// Scale benchmark (3.6.2): how fast N tasks get a sent link FULLY loaded (page + its scripts + window load), and how
// busy the app's screen is while they do. Models a real store on a local test site:
//   - pages share a heavy script and stylesheet (cacheable for an hour), so a warm profile has them cached
//   - the site sets its own session cookie; a browser WITHOUT it waits FIRST_MS on its first page (session set-up),
//     with it, normal pages answer in PAGE_MS
// Modes (the tasks' state just before the link is sent):
//   new      : send to N NEW tasks (no browser yet, empty profiles)
//   cold     : N open tasks on ANOTHER site, empty profiles for this one
//   warm     : N open tasks on another site, each profile warmed on this site first (Prepare / warm-up)
//   onsite   : N open tasks already on this site
// Usage: node test/scale-bench.js [N=40] [mode=cold] [pageMs=250] [firstMs=1200]
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { _electron } = require('playwright-core');

const N = +process.argv[2] || 40, MODE = process.argv[3] || 'cold', PAGE_MS = +(process.argv[4] ?? 250), FIRST_MS = +(process.argv[5] ?? 1200), SUBS = +(process.env.SUBS || 0); // SUBS: extra small images per page (a real store page makes 50-150 requests)
const flags = [];
if (process.platform === 'linux') flags.push('--password-store=basic');
if (process.getuid && process.getuid() === 0) flags.push('--no-sandbox');
const JS = 'window.__big=' + JSON.stringify('x'.repeat(1500000)) + ';', CSS = 'body{font:14px sans-serif}' + '.c{color:#123}'.repeat(20000);

(async () => {
  let counting = false; const loaded = [], pageHits = [], counts = { page: 0, js: 0, css: 0, first: 0 };
  const shop = http.createServer((q, s) => {
    const u = new URL(q.url, 'http://x'), p = u.pathname, hasSess = /(^|;\s*)sess=/.test(q.headers.cookie || '');
    if (p === '/static/app.js') { if (counting) counts.js++; s.writeHead(200, { 'content-type': 'text/javascript', 'cache-control': 'public, max-age=3600' }); return setTimeout(() => s.end(JS), PAGE_MS); }
    if (p === '/static/app.css') { if (counting) counts.css++; s.writeHead(200, { 'content-type': 'text/css', 'cache-control': 'public, max-age=3600' }); return setTimeout(() => s.end(CSS), PAGE_MS); }
    if (p.startsWith('/i/')) { s.writeHead(200, { 'content-type': 'image/gif', 'cache-control': 'no-store' }); return s.end(Buffer.from('R0lGODlhAQABAAAAACw=', 'base64')); }
    if (p === '/beacon') { if (counting) loaded.push(Date.now()); s.writeHead(204); return s.end(); }
    if (p === '/favicon.ico') { s.writeHead(404); return s.end(); }
    if (counting && p === '/drop') { pageHits.push(Date.now()); counts.page++; }
    const wait = hasSess ? PAGE_MS : PAGE_MS + FIRST_MS; if (!hasSess && counting) counts.first++;
    setTimeout(() => {
      const h = { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' };
      if (!hasSess) h['set-cookie'] = 'sess=' + Math.random().toString(36).slice(2) + '; Path=/; Max-Age=86400';
      s.writeHead(200, h);
      s.end(`<!doctype html><title>${p === '/drop' ? 'Drop Item' : 'Home'} | Bench Shop</title><link rel="stylesheet" href="/static/app.css"><script src="/static/app.js"></script>
<h1>${p === '/drop' ? 'Drop Item' : 'Home'}</h1>${Array.from({ length: SUBS }, (_, k) => `<img src="/i/${k}.gif?${Math.random()}" width=1 height=1>`).join('')}<span class="price">$10.00</span><p>Sold out</p>
<script>addEventListener('load',()=>{${p === '/drop' ? "new Image().src='/beacon?'+Math.random()" : ''}})</script>`);
    }, wait);
  });
  const other = http.createServer((q, s) => { s.writeHead(200, { 'content-type': 'text/html' }); s.end('<title>Other | Elsewhere</title><h1>Elsewhere</h1>'); });
  await new Promise(r => shop.listen(0, '127.0.0.1', r)); await new Promise(r => other.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + shop.address().port, otherBase = 'http://localhost:' + other.address().port;
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'msm-scale-'));
  const opened = MODE === 'new' ? 1 : N;
  const start = i => MODE === 'onsite' ? `${base}/p/${i}` : `${otherBase}/o/${i}`;
  const tasks = Array.from({ length: opened }, (_, i) => ({ id: 's' + i, name: 'Scale ' + i, url: start(i), every: 0, zoom: 1, c: i % 8, group: 'Main', mon: {} }));
  fs.writeFileSync(path.join(dataDir, 'tasks.json'), JSON.stringify({ tasks, opts: { open: false, maxRun: 0, loadAll360: true } }));
  const app = await _electron.launch({ executablePath: process.env.MSM_EXE || require('electron'), args: [...(process.env.MSM_EXE ? [] : [path.join(__dirname, '..', 'main.js')]), ...flags, '--proxy-bypass-list=127.0.0.1,localhost'], env: { ...process.env, MSM_ENGINE: 'electron', MSM_LOCAL_UI: '1', MSM_USER_DATA: dataDir } });
  try {
    const win = await app.firstWindow();
    await win.waitForFunction(() => window.msmDebug, null, { timeout: 30000 });
    await win.waitForFunction(n => window.msmDebug().open.length === n && !window.msmDebug().loading.length && !window.msmDebug().queued.length, opened, { timeout: 180000 });
    if (MODE === 'warm') {
      const ok = await win.evaluate(() => typeof window.msmWarm === 'function');
      if (!ok) throw new Error('this build has no warm-up (window.msmWarm)');
      const t = Date.now();
      await win.evaluate(u => window.msmWarm(window.msmDebug().open.map((_, i) => 's' + i), u), base + '/');
      await win.waitForFunction(() => window.msmDebug().warming === 0, null, { timeout: 180000 });
      console.error('warm-up took ' + ((Date.now() - t) / 1000).toFixed(2) + 's');
    }
    await new Promise(r => setTimeout(r, 1500));
    // Screen responsiveness: the longest gap between animation frames while the burst runs (a frozen screen = big gap).
    await win.evaluate(() => { window.__gaps = []; let last = performance.now(); const f = now => { window.__gaps.push(now - last); last = now; if (window.__gapOn) requestAnimationFrame(f); }; window.__gapOn = true; requestAnimationFrame(f); });
    counting = true;
    const t0 = await win.evaluate(({ url, fresh, n }) => {
      window.msmCtx('s0', { x: 10, y: 10, linkURL: url, linkText: 'drop', pageURL: '', selectionText: '', isEditable: false });
      [...document.querySelectorAll('[data-ctx]')].find(b => /Send link/.test(b.textContent)).click();
      if (!fresh) document.querySelectorAll('#sendList [data-sg]').forEach(c => { c.checked = true; c.dispatchEvent(new Event('change', { bubbles: true })); });
      document.getElementById('sendNew').value = fresh ? String(n) : '0';
      document.getElementById('sendAssist').checked = false;
      const t = Date.now(); document.querySelector('#sendForm button[value=ok]').click(); return t;
    }, { url: base + '/drop', fresh: MODE === 'new', n: N });
    const end = Date.now() + 120000;
    while (loaded.length < N && Date.now() < end) await new Promise(r => setTimeout(r, 50));
    const gaps = await win.evaluate(() => { window.__gapOn = false; const g = window.__gaps.slice(1).sort((a, b) => b - a); return { max: Math.round(g[0] || 0), p95: Math.round(g[Math.floor(g.length * 0.05)] || 0) }; });
    const r = v => (v / 1000).toFixed(2) + 's', sorted = loaded.slice().sort((a, b) => a - b);
    console.log(JSON.stringify({ N, mode: MODE, subs: SUBS, pageMs: PAGE_MS, firstMs: FIRST_MS, loaded: `${loaded.length}/${N}`,
      firstRequest: pageHits.length ? r(Math.min(...pageHits) - t0) : '-', lastRequest: pageHits.length ? r(Math.max(...pageHits) - t0) : '-',
      medianLoaded: sorted.length ? r(sorted[Math.floor(sorted.length / 2)] - t0) : '-', allLoaded: sorted.length >= N ? r(sorted[N - 1] - t0) : 'not all',
      downloads: counts, screenMaxFrameGapMs: gaps.max, screenP95FrameGapMs: gaps.p95 }));
  } finally { await app.close().catch(() => {}); shop.close(); other.close(); fs.rmSync(dataDir, { recursive: true, force: true }); }
})().catch(e => { console.error(e); process.exit(1); });
