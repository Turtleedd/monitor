// Bulk-action timing benchmark (3.6.1): N tasks on one site, then ONE bulk action through the real UI. Reports, from the
// test site's side, how long after the click the requests arrive (first, last, spread) and when the last was served.
// Usage: node test/send-bench.js [N=20] [action=send|send-new|send-paced|refresh] [pacing=off|on] [delayMs=800]
//   send      : right-click → Send link to tasks → tick every task → Send (the dialog's defaults)
//   send-new  : the same, but to N NEW tasks (no browser open yet)
//   send-paced: the same as send with "All at once" unticked (the per-site pacing queue applies)
//   refresh   : Tasks → Select all → Refresh (the bulk bar)
//   pacing=on : the site set to 1 navigation at once with a 5s gap (Settings → Retailers → Other sites)
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { _electron } = require('playwright-core');

const N = +process.argv[2] || 20, ACTION = process.argv[3] || 'send', PACED = process.argv[4] === 'on', DELAY = +(process.argv[5] ?? 800);
const FRESH = ACTION === 'send-new', TARGET = ACTION === 'refresh' ? null : '/drop';
const flags = [];
if (process.platform === 'linux') flags.push('--password-store=basic');
if (process.getuid && process.getuid() === 0) flags.push('--no-sandbox');

(async () => {
  let hits = [], served = [], counting = false;
  const server = http.createServer((q, s) => {
    const p = new URL(q.url, 'http://x').pathname;
    const counted = counting && (TARGET ? p === TARGET : /^\/p\//.test(p));
    if (counted) hits.push(Date.now());
    setTimeout(() => {
      s.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      s.end(`<!doctype html><title>Item ${p} | Bench Shop</title><h1>Item</h1><span class="price">$10.00</span><p>Sold out</p>`);
      if (counted) served.push(Date.now());
    }, DELAY);
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + server.address().port;
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'msm-bulk-'));
  const opened = FRESH ? 1 : N;
  const tasks = Array.from({ length: opened }, (_, i) => ({ id: 's' + i, name: 'Bulk ' + i, url: `${base}/p/${i}`, every: 0, zoom: 1, c: i % 8, group: 'Main', mon: {} }));
  const opts = { open: false, maxRun: 0, loadAll360: true, hset: PACED ? { '127.0.0.1': { conc: 1, gap: 5 } } : {} };
  fs.writeFileSync(path.join(dataDir, 'tasks.json'), JSON.stringify({ tasks, opts }));
  const app = await _electron.launch({ executablePath: process.env.MSM_EXE || require('electron'), args: [...(process.env.MSM_EXE ? [] : [path.join(__dirname, '..', 'main.js')]), ...flags, '--proxy-bypass-list=127.0.0.1'], env: { ...process.env, MSM_ENGINE: 'electron', MSM_LOCAL_UI: '1', MSM_USER_DATA: dataDir } });
  try {
    const win = await app.firstWindow();
    await win.waitForFunction(() => window.msmDebug, null, { timeout: 30000 });
    await win.waitForFunction(n => window.msmDebug().open.length === n && !window.msmDebug().loading.length && !window.msmDebug().queued.length, opened, { timeout: 120000 });
    await new Promise(r => setTimeout(r, 1500));
    counting = true;
    const t0 = await win.evaluate(({ url, action, n }) => {
      if (action === 'refresh') {
        document.querySelector('[data-page="tasks"], [data-nav="tasks"]')?.click();
        const all = document.getElementById('selAll'); all.checked = true; all.dispatchEvent(new Event('change', { bubbles: true }));
        const t = Date.now(); document.querySelector('#bulkBar [data-bulk="refresh"]').click(); return t;
      }
      window.msmCtx('s0', { x: 10, y: 10, linkURL: url, linkText: 'drop', pageURL: '', selectionText: '', isEditable: false });
      [...document.querySelectorAll('[data-ctx]')].find(b => /Send link/.test(b.textContent)).click();
      if (action !== 'send-new') document.querySelectorAll('#sendList [data-sg]').forEach(c => { c.checked = true; c.dispatchEvent(new Event('change', { bubbles: true })); });
      document.getElementById('sendNew').value = action === 'send-new' ? String(n) : '0';
      document.getElementById('sendBurst').checked = action !== 'send-paced';
      const t = Date.now(); document.querySelector('#sendForm button[value=ok]').click(); return t;
    }, { url: base + '/drop', action: ACTION, n: N });
    const end = Date.now() + (PACED && ACTION === 'send-paced' ? N * 8000 + 30000 : 60000);
    while (served.length < N && Date.now() < end) await new Promise(r => setTimeout(r, 100));
    const r = v => (v / 1000).toFixed(2) + 's';
    console.log(JSON.stringify({ N, action: ACTION, pacing: PACED ? '1 at once, 5s gap' : 'off', delayMs: DELAY, reached: `${hits.length}/${N}`,
      firstRequestAfterClick: hits.length ? r(hits[0] - t0) : '-', lastRequestAfterClick: hits.length ? r(hits[hits.length - 1] - t0) : '-',
      requestSpread: hits.length ? r(hits[hits.length - 1] - hits[0]) : '-', allServedAfterClick: served.length >= N ? r(served[N - 1] - t0) : 'not all' }));
  } finally { await app.close().catch(() => {}); server.close(); fs.rmSync(dataDir, { recursive: true, force: true }); }
})().catch(e => { console.error(e); process.exit(1); });
