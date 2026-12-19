// 3.6.1 bulk actions: Send link and Refresh on a selection reach the site together even on a paced site; unticking
// "All at once" keeps the pacing queue; Select problem tasks picks a task the site answered 429; a bulk Refresh still
// waits out that site's Retry-After while the healthy tasks reload. Uses send-bench.js for the timing cases.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { execFileSync } = require('child_process');
const { _electron } = require('playwright-core');
const bench = (...a) => JSON.parse(execFileSync(process.execPath, [path.join(__dirname, 'send-bench.js'), ...a.map(String), '400'], { encoding: 'utf8', timeout: 240000 }).trim().split('\n').filter(l => l.startsWith('{')).pop());
const sec = s => parseFloat(s);

test('Send link reaches the site from every task together on a paced site (1 at once, 5s gap)', () => {
  const r = bench(6, 'send', 'on');
  assert.equal(r.reached, '6/6', JSON.stringify(r));
  assert.ok(sec(r.requestSpread) < 1, 'link requests arrived together: ' + JSON.stringify(r));
});
test('Refresh on a selection reloads every selected task together on a paced site', () => {
  const r = bench(6, 'refresh', 'on');
  assert.equal(r.reached, '6/6', JSON.stringify(r));
  assert.ok(sec(r.requestSpread) < 1, 'refresh requests arrived together: ' + JSON.stringify(r));
});
test('Send link with "All at once" unticked still takes turns on a paced site', () => {
  const r = bench(3, 'send-paced', 'on');
  assert.equal(r.reached, '3/3', JSON.stringify(r));
  assert.ok(sec(r.requestSpread) >= 8, 'link requests took turns: ' + JSON.stringify(r));
});

test('Select problem tasks picks the 429 task; a bulk Refresh reloads the healthy ones and waits out Retry-After', async () => {
  const hits = {};
  const server = http.createServer((q, s) => {
    const p = new URL(q.url, 'http://x').pathname; hits[p] = (hits[p] || 0) + 1;
    if (p === '/limited') { s.writeHead(429, { 'retry-after': '120', 'content-type': 'text/html' }); return s.end('<title>Too Many Requests</title>Slow down'); }
    s.writeHead(200, { 'content-type': 'text/html' }); s.end(`<title>Item ${p} | Shop</title><h1>Item</h1><span class="price">$5.00</span>`);
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + server.address().port;
  // Two hosts so the 429 cool-down on one doesn't hold the other: 127.0.0.1 (healthy) and localhost (rate-limited).
  const lim = base.replace('127.0.0.1', 'localhost');
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'msm-bulk-t-'));
  const tasks = [
    { id: 'ok1', name: 'Healthy 1', url: base + '/a', every: 0, zoom: 1, c: 0, group: 'Main', mon: {} },
    { id: 'ok2', name: 'Healthy 2', url: base + '/b', every: 0, zoom: 1, c: 1, group: 'Main', mon: {} },
    { id: 'bad', name: 'Limited', url: lim + '/limited', every: 0, zoom: 1, c: 2, group: 'Main', mon: {} }];
  fs.writeFileSync(path.join(dataDir, 'tasks.json'), JSON.stringify({ tasks, opts: { open: false, maxRun: 0, loadAll360: true } }));
  const flags = process.platform === 'linux' ? ['--password-store=basic'] : [];
  const app = await _electron.launch({ executablePath: require('electron'), args: [path.join(__dirname, '..', 'main.js'), ...flags, '--proxy-bypass-list=127.0.0.1,localhost'], env: { ...process.env, MSM_ENGINE: 'electron', MSM_LOCAL_UI: '1', MSM_USER_DATA: dataDir } });
  try {
    const win = await app.firstWindow();
    await win.waitForFunction(() => window.msmDebug && window.msmDebug().open.length === 3 && !window.msmDebug().loading.length, null, { timeout: 60000 });
    await win.waitForFunction(() => window.msmDebug().hosts.localhost?.left > 0, null, { timeout: 30000 }); // the 429 started a cool-down
    await win.evaluate(() => document.getElementById("selTrouble").click());
    await new Promise(r => setTimeout(r, 500));
    const sel = await win.evaluate(() => [...document.querySelectorAll("#dashMon [data-sel]:checked")].map(c => c.dataset.sel));
    assert.deepEqual(sel, ['bad'], 'only the rate-limited task is selected');
    const before = { a: hits['/a'], b: hits['/b'], lim: hits['/limited'] };
    const res = await win.evaluate(() => window.msmRefreshMany(['ok1', 'ok2', 'bad']));
    assert.deepEqual([res.sent, res.held, res.paused], [2, 1, 0], JSON.stringify(res));
    assert.match(res.msg, /1 task waits for the site's Retry-After/, 'the log says why it waits');
    await new Promise(r => setTimeout(r, 2500));
    assert.equal(hits['/a'], before.a + 1, 'healthy task 1 reloaded');
    assert.equal(hits['/b'], before.b + 1, 'healthy task 2 reloaded');
    assert.equal(hits['/limited'], before.lim, 'the rate-limited task waited out Retry-After');
  } finally { await app.close().catch(() => {}); server.close(); fs.rmSync(dataDir, { recursive: true, force: true }); }
});
