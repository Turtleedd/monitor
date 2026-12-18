// Execution-capacity benchmark (not part of npm test). Usage:
//   npm run scale -- [counts=10,25,50] [steadySec=60] [every=30] [hosts=10]
// For each task count it starts the app with that many monitoring tasks on a local shop spread over several hosts
// (127.0.0.1 … 127.0.0.<hosts>), with the app's own limits opened up (no load-slot limit, no browser limit, no per-site
// pacing) so the engine itself is what's measured, then reports one JSON line:
//   startMs        app launch → first window ready
//   allReadMs      first window → every task has read its product once (time to full capacity)
//   initMs         per browser: webview created → first page finished (avg, p95)
//   steady         over steadySec seconds: checks done vs expected, app memory and CPU total and per task,
//                  UI thread busy % (script + layout + style, from Chrome's own counters), UI event-loop lag (p95, max)
// The pages are deliberately "real-ish": a few hundred elements, a stylesheet, a script, an image, a CSS animation and a
// countdown timer, 25 uncached images and a stock poll every 10s, like a drop page, so idle per-task CPU and per-request overhead show up.
const fs = require('fs'), os = require('os'), path = require('path'), http = require('http');
const { _electron } = require('playwright-core');
const arg = process.argv.slice(2);
const COUNTS = String(arg[0] || '10,25,50').split(',').map(Number), STEADY = +(arg[1] || 60), EVERY = +(arg[2] || 30), HOSTS = +(arg[3] || 10);
const flags = ['--password-store=basic', ...(process.getuid && process.getuid() === 0 ? ['--no-sandbox'] : []), '--proxy-bypass-list=127.*'];
const sleep = ms => new Promise(r => setTimeout(r, ms));

function shop() {
  let hits = 0;
  const filler = Array.from({ length: 300 }, (_, i) => `<li class="it"><a href="/p/${i}">Related item ${i}</a> <span>$${(i % 50) + 9}.99</span></li>`).join('');
  const css = '.spin{width:40px;height:40px;border:4px solid #888;border-top-color:#000;border-radius:50%;animation:s 1s linear infinite}@keyframes s{to{transform:rotate(360deg)}}.it{padding:2px}';
  const js = 'let n=600;setInterval(()=>{const e=document.getElementById("cd");if(e)e.textContent="Drop in "+(n--)+"s"},1000);setInterval(()=>fetch("/stock").catch(()=>{}),10000);';
  const imgs = Array.from({ length: 25 }, (_, i) => `<img src="/img/${i}.png" width="40" height="40">`).join(''); // product photos: not cached, like a real page's many requests
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
  const server = http.createServer((q, s) => {
    const p = new URL(q.url, 'http://x').pathname;
    if (p === '/a.css') { s.writeHead(200, { 'content-type': 'text/css', 'cache-control': 'max-age=60' }); return s.end(css); }
    if (p === '/a.js') { s.writeHead(200, { 'content-type': 'text/javascript', 'cache-control': 'max-age=60' }); return s.end(js); }
    if (p === '/i.png') { s.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'max-age=60' }); return s.end(png); }
    if (p.startsWith('/img/')) { s.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'no-store' }); return s.end(png); }
    if (p === '/stock') { s.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }); return s.end('{"in":true}'); }
    if (p.startsWith('/product/')) {
      hits++;
      const ld = { '@context': 'https://schema.org', '@type': 'Product', name: 'Bench item ' + p.slice(9), offers: { '@type': 'Offer', price: '49.99', priceCurrency: 'USD', availability: 'https://schema.org/InStock' } };
      s.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      return s.end(`<!doctype html><title>Bench item | Shop</title><link rel="stylesheet" href="/a.css"><script type="application/ld+json">${JSON.stringify(ld)}</script>
        <h1>Bench item</h1><span class="price">$49.99</span><button>Add to cart</button><div class="spin"></div><p id="cd"></p><img src="/i.png" width="200" height="200">${imgs}<ul>${filler}</ul><script src="/a.js"></script>`);
    }
    s.writeHead(404); s.end();
  });
  return new Promise(res => server.listen(0, '0.0.0.0', () => res({ port: server.address().port, hits: () => hits, close: () => server.close() })));
}

async function run(N, sh) {
  const dd = fs.mkdtempSync(path.join(os.tmpdir(), 'msm-scale-'));
  const tasks = Array.from({ length: N }, (_, i) => ({ id: 'b' + i, name: 'Bench ' + i, url: `http://127.0.0.${(i % HOSTS) + 1}:${sh.port}/product/${i}`, every: EVERY, zoom: 1, c: i % 16, group: 'Main', mode: 'manual', mon: { stock: true } }));
  fs.writeFileSync(path.join(dd, 'tasks.json'), JSON.stringify({ tasks, opts: { concurrency: 0, maxRun: 0, siteConc: 0, siteGap: 0, open: false, notify: false, sound: false } }));
  const t0 = Date.now();
  const app = await _electron.launch({ executablePath: require('electron'), args: [path.join(__dirname, '..', 'main.js'), ...flags], env: { ...process.env, MSM_LOCAL_UI: '1', MSM_USER_DATA: dd } });
  const win = await app.firstWindow(); win.on('dialog', d => d.accept());
  await win.evaluate(() => { // record browser start → first page finished, and UI event-loop lag, from outside the app's code
    window.__b = { init: [], lag: [] };
    const seen = new WeakSet(), hook = w => { if (seen.has(w)) return; seen.add(w); const at = performance.now(); w.addEventListener('did-stop-loading', () => window.__b.init.push(performance.now() - at), { once: true }); };
    new MutationObserver(() => document.querySelectorAll('webview').forEach(hook)).observe(document.documentElement, { subtree: true, childList: true });
    document.querySelectorAll('webview').forEach(hook);
    let last = performance.now(); setInterval(() => { const n = performance.now(); window.__b.lag.push(n - last - 100); last = n; }, 100);
  });
  await win.waitForFunction(() => window.msmDebug, null, { timeout: 60000 });
  const startMs = Date.now() - t0, r0 = Date.now();
  await win.waitForFunction(n => window.msmDiag && window.msmDiag().then(r => r.tasks.filter(t => (t.stats || {}).checks > 0).length >= n), N, { timeout: 600000, polling: 500 });
  const allReadMs = Date.now() - r0;
  const cdp = await win.context().newCDPSession(win); await cdp.send('Performance.enable');
  const perf = async () => Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map(m => [m.name, m.value]));
  const checks = () => win.evaluate(() => window.msmDiag().then(r => r.tasks.reduce((a, t) => a + ((t.stats || {}).checks || 0), 0)));
  const appm = () => app.evaluate(({ app }) => { const a = app.getAppMetrics(); return { mb: a.reduce((s, p) => s + p.memory.workingSetSize, 0) / 1024, cpu: a.reduce((s, p) => s + p.cpu.percentCPUUsage, 0), procs: a.length }; });
  await win.evaluate(() => { window.__b.lag = []; });
  const p0 = await perf(), c0 = await checks(), h0 = sh.hits(); await appm(); // first getAppMetrics call primes CPU counters
  const samples = []; const s0 = Date.now();
  while (Date.now() - s0 < STEADY * 1000) { await sleep(5000); samples.push(await appm()); }
  const p1 = await perf(), c1 = await checks(), h1 = sh.hits(), sec = (Date.now() - s0) / 1000;
  const b = await win.evaluate(() => window.__b);
  const q = (a, f) => { const s = [...a].sort((x, y) => x - y); return s.length ? Math.round(s[Math.min(s.length - 1, Math.floor(s.length * f))]) : null; };
  const avg = a => a.reduce((x, y) => x + y, 0) / (a.length || 1);
  const busy = k => +((p1[k] - p0[k]) / sec * 100).toFixed(1);
  const mb = avg(samples.map(x => x.mb)), cpu = avg(samples.slice(1).map(x => x.cpu));
  const out = {
    tasks: N, startMs, allReadMs,
    initMs: { avg: Math.round(avg(b.init)), p95: q(b.init, 0.95), n: b.init.length },
    steady: {
      sec: Math.round(sec), checks: c1 - c0, expected: Math.round(N * sec / EVERY), pageHits: h1 - h0,
      appMB: Math.round(mb), mbPerTask: +(mb / N).toFixed(1), cpuPct: +cpu.toFixed(1), cpuPerTask: +(cpu / N).toFixed(2), procs: samples.at(-1).procs,
      uiBusyPct: { task: busy('TaskDuration'), script: busy('ScriptDuration'), layout: busy('LayoutDuration'), style: busy('RecalcStyleDuration') },
      uiLagMs: { p95: q(b.lag, 0.95), max: q(b.lag, 1) }
    }
  };
  console.log(JSON.stringify(out));
  await app.close().catch(() => {}); fs.rmSync(dd, { recursive: true, force: true });
  return out;
}
(async () => {
  const sh = await shop();
  for (const n of COUNTS) await run(n, sh).catch(e => console.log(JSON.stringify({ tasks: n, error: String(e.message || e).slice(0, 300) })));
  sh.close(); process.exit(0);
})();
