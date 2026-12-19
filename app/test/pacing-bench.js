// Same-site timing benchmark: N tasks on ONE site start together, and how far apart their page requests reach the site.
// Usage: xvfb-run -a node test/pacing-bench.js [N=8] [mode=default|site-off|global-off] [delayMs=800]
//   default    : app defaults (3.6.0: no per-site pacing)
//   paced      : the app-wide per-site values set to 2 at once, 3s gap (the 3.2.1–3.5.x default)
//   site-off   : this site alone set to "No limit / No gap" (Settings → Retailers → Other sites; S.opts.hset)
//   global-off : the app-wide per-site values set to 0 (affects every site)
//   same-migrate: every task on the SAME page, with saved settings on the pre-3.6.0 defaults (2 at once, 3s gap,
//                shared checks on): after the one-time switch-over all of them must load, at once
//   pokemon    : the tasks are on www.pokemoncenter.com (a local stand-in via --host-resolver-rules and the test
//                certificate; nothing reaches the real site), with no settings changed: its own default pacing applies
// Reports, from the test site's side: the startup burst (first to last request, and until the last page was served)
// and the first periodic refresh round (every task checks every 15s: how far apart that round's requests arrive).
// Each task has its own product page, so same-product sharing doesn't hide any loads.
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const https = require('https');
const { _electron } = require('playwright-core');

const N = +process.argv[2] || 8, MODE = process.argv[3] || 'default', DELAY = +(process.argv[4] ?? 800);
const flags = [];
if (process.platform === 'linux') flags.push('--password-store=basic');
if (process.getuid && process.getuid() === 0) flags.push('--no-sandbox');

(async () => {
  const arr = {}, fin = {};
  const PC = MODE === 'pokemon', certs = PC ? { key: fs.readFileSync(path.join(__dirname, 'fixtures', 'sim-key.pem')), cert: fs.readFileSync(path.join(__dirname, 'fixtures', 'sim-cert.pem')) } : null;
  const server = (PC ? https.createServer.bind(null, certs) : http.createServer)((q, s) => {
    const m = /^\/p\/(\d+)$/.exec(new URL(q.url, 'http://x').pathname);
    if (!m) { s.writeHead(404); return s.end(); }
    (arr[m[1]] = arr[m[1]] || []).push(Date.now());
    setTimeout(() => {
      s.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      s.end(`<!doctype html><title>Item ${m[1]} | Bench Shop</title><h1>Item ${m[1]}</h1><span class="price">$${10 + +m[1]}.00</span><p>Sold out</p>`);
      (fin[m[1]] = fin[m[1]] || []).push(Date.now());
    }, DELAY);
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const port = server.address().port, url = PC ? 'https://www.pokemoncenter.com' : 'http://127.0.0.1:' + port;
  const net = PC ? ['--host-resolver-rules=MAP www.pokemoncenter.com 127.0.0.1:' + port, '--ignore-certificate-errors', '--proxy-bypass-list=www.pokemoncenter.com'] : ['--proxy-bypass-list=127.0.0.1'];
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'msm-pace-'));
  const opts = { open: false };
  if (MODE === 'site-off') opts.hset = { '127.0.0.1': { conc: 0, gap: 0 } };
  if (MODE === 'global-off') Object.assign(opts, { siteConc: 0, siteGap: 0 });
  if (MODE === 'same-migrate') Object.assign(opts, { siteConc: 2, siteGap: 3, share: true });
  if (MODE === 'paced') Object.assign(opts, { siteConc: 2, siteGap: 3, loadAll360: true });
  const tasks = Array.from({ length: N }, (_, i) => ({ id: 'b' + i, name: 'Bench ' + i, url: MODE === 'same-migrate' ? `${url}/p/0#t${i}` : `${url}/p/${i}`, every: 15, zoom: 1, c: i % 8, group: 'Main', mon: { stock: true, drop: true } }));
  fs.writeFileSync(path.join(dataDir, 'tasks.json'), JSON.stringify({ tasks, opts }));
  // MSM_EXE: run a packaged build (dist/…/Multi-site Monitor) instead of the source tree.
  const app = await _electron.launch({ executablePath: process.env.MSM_EXE || require('electron'), args: [...(process.env.MSM_EXE ? [] : [path.join(__dirname, '..', 'main.js')]), ...flags, ...net], env: { ...(PC ? Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(https?|all|no)_proxy$/i.test(k))) : process.env), MSM_ENGINE: 'electron', MSM_LOCAL_UI: '1', MSM_USER_DATA: dataDir } });
  try {
    const win = await app.firstWindow();
    await win.waitForFunction(() => window.msmDebug, null, { timeout: 30000 });
    const wait = async (fn, ms) => { const end = Date.now() + ms; while (!fn()) { if (Date.now() > end) return false; await new Promise(r => setTimeout(r, 100)); } return true; };
    const SAME = MODE === 'same-migrate'; // one page for every task: requests are told apart by order, not path
    const A = i => SAME ? [(arr[0] || [])[i], (arr[0] || [])[N + i]].filter(Boolean) : arr[i] || [], F = i => SAME ? [(fin[0] || [])[i]].filter(Boolean) : fin[i] || [];
    await wait(() => tasks.every((_, i) => F(i).length), 60000);
    await wait(() => tasks.every((_, i) => A(i).length >= 2), PC ? 130000 : 60000); // Pokémon Center's minimum interval is 60s
    if (process.env.BENCH_DEBUG && !A(0).length) console.error('DEBUG', JSON.stringify(await win.evaluate(() => ({ dbg: window.msmDebug(), url: location.href }))).slice(0, 3000));
    const first = tasks.map((_, i) => A(i)[0]).filter(Boolean), done = tasks.map((_, i) => F(i)[0]).filter(Boolean);
    const second = tasks.map((_, i) => A(i)[1]).filter(Boolean);
    const t0 = Math.min(...first), r = v => (v / 1000).toFixed(2) + 's';
    const out = { N, mode: MODE, delayMs: DELAY,
      loadsInBurst: first.length, burstFirstToLastRequest: r(Math.max(...first) - t0), burstUntilAllServed: r(Math.max(...done) - t0),
      requestOffsets: first.sort((a, b) => a - b).map(v => +((v - t0) / 1000).toFixed(2)),
      refreshRoundSpread: second.length === N ? r(Math.max(...second) - Math.min(...second)) : `only ${second.length}/${N} refreshed in time` };
    console.log(JSON.stringify(out));
  } finally { await app.close().catch(() => {}); server.close(); fs.rmSync(dataDir, { recursive: true, force: true }); }
})().catch(e => { console.error(e); process.exit(1); });
