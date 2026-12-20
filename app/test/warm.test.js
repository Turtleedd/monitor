// 3.6.2 warm-up: Tasks → select → Warm up… gets each task ready for a site in ITS OWN profile (own cookies, own cache),
// without touching the page it shows; then Send link reaches the site with each task's own cookie and without
// downloading the site's files again. A site that answers 429 to a warm-up starts a host cool-down.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { _electron } = require('playwright-core');

async function launch(tasks, extra) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'msm-warm-'));
  fs.writeFileSync(path.join(dataDir, 'tasks.json'), JSON.stringify({ tasks, opts: { open: false, maxRun: 0, loadAll360: true, ...(extra || {}) } }));
  const flags = process.platform === 'linux' ? ['--password-store=basic'] : [];
  const app = await _electron.launch({ executablePath: require('electron'), args: [path.join(__dirname, '..', 'main.js'), ...flags, '--proxy-bypass-list=127.0.0.1,localhost'], env: { ...process.env, MSM_ENGINE: 'electron', MSM_LOCAL_UI: '1', MSM_USER_DATA: dataDir } });
  const win = await app.firstWindow();
  await win.waitForFunction(n => window.msmDebug && window.msmDebug().open.length === n && !window.msmDebug().loading.length, tasks.length, { timeout: 60000 });
  return { app, win, done: async () => { await app.close().catch(() => {}); fs.rmSync(dataDir, { recursive: true, force: true }); } };
}

test('Warm up gives every task its own cookie and cache; Send link then arrives warm', async () => {
  const log = []; let seq = 0;
  const shop = http.createServer((q, s) => {
    const p = new URL(q.url, 'http://x').pathname, ck = (/(?:^|;\s*)sess=([\w]+)/.exec(q.headers.cookie || '') || [])[1] || '';
    log.push({ p, ck });
    if (p === '/static/app.js') { s.writeHead(200, { 'content-type': 'text/javascript', 'cache-control': 'public, max-age=3600' }); return s.end('window.__x=1'); }
    if (p === '/favicon.ico') { s.writeHead(404); return s.end(); }
    const h = { 'content-type': 'text/html', 'cache-control': 'no-store' }; if (!ck) h['set-cookie'] = `sess=s${++seq}; Path=/; Max-Age=86400`;
    s.writeHead(200, h); s.end(`<title>${p} | Shop</title><script src="/static/app.js"></script><h1>Item</h1>`);
  });
  const other = http.createServer((q, s) => { s.writeHead(200, { 'content-type': 'text/html' }); s.end('<title>Elsewhere</title><h1>Elsewhere</h1>'); });
  await new Promise(r => shop.listen(0, '127.0.0.1', r)); await new Promise(r => other.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + shop.address().port, away = 'http://localhost:' + other.address().port;
  const N = 5, tasks = Array.from({ length: N }, (_, i) => ({ id: 'w' + i, name: 'Warm ' + i, url: `${away}/o/${i}`, every: 0, zoom: 1, c: i, group: 'Main', mon: {} }));
  const { win, done } = await launch(tasks);
  try {
    await win.click('#nav [data-page=tasks]');
    await win.evaluate(() => { const a = document.getElementById('selAll'); a.checked = true; a.dispatchEvent(new Event('change', { bubbles: true })); });
    await win.click('#bulkBar [data-bulk="warm"]');
    await win.fill('#warmUrl', base + '/');
    await win.click('#warmForm button[value=ok]');
    await win.waitForFunction(() => window.msmDebug().warming === 0 && window.msmDebug().warm.total > 0, null, { timeout: 60000 });
    const dbg = await win.evaluate(() => window.msmDebug());
    assert.equal(dbg.warm.ok, N, 'every task warmed: ' + JSON.stringify(dbg.warm));
    const homes = log.filter(x => x.p === '/');
    assert.equal(homes.length, N, 'one warm-up visit per task');
    assert.ok(homes.every(x => !x.ck), 'each arrived with an empty profile');
    const urls = await win.evaluate(() => [...document.querySelectorAll('#panes .pane .url')].map(i => i.value));
    assert.ok(urls.every(u => u.startsWith('http://localhost')), 'the page each task shows is untouched: ' + urls.join(' '));
    // Send the link to all of them.
    log.length = 0;
    await win.evaluate(url => {
      window.msmCtx('w0', { x: 10, y: 10, linkURL: url, linkText: 'drop', pageURL: '', selectionText: '', isEditable: false });
      [...document.querySelectorAll('[data-ctx]')].find(b => /Send link/.test(b.textContent)).click();
      document.querySelectorAll('#sendList [data-sg]').forEach(c => { c.checked = true; c.dispatchEvent(new Event('change', { bubbles: true })); });
      document.getElementById('sendNew').value = '0'; document.getElementById('sendAssist').checked = false;
    }, base + '/drop');
    const hint = await win.locator('#sendMsg').innerText();
    assert.match(hint, /5 of 5 ticked tasks are warmed up/, hint);
    await win.click('#sendForm button[value=ok]');
    const end = Date.now() + 20000; while (log.filter(x => x.p === '/drop').length < N && Date.now() < end) await new Promise(r => setTimeout(r, 100));
    const drops = log.filter(x => x.p === '/drop');
    assert.equal(drops.length, N);
    assert.ok(drops.every(x => x.ck), 'every task arrived with its cookie');
    assert.equal(new Set(drops.map(x => x.ck)).size, N, 'each task has its OWN cookie (nothing shared between tasks)');
    await new Promise(r => setTimeout(r, 800));
    assert.equal(log.filter(x => x.p === '/static/app.js').length, 0, 'the site\'s script came from each task\'s cache');
  } finally { await done(); shop.close(); other.close(); }
});

test('a 429 during warm-up cools the host down and the rest of the warm-ups wait', async () => {
  let n = 0;
  const shop = http.createServer((q, s) => { n++; s.writeHead(429, { 'retry-after': '120', 'content-type': 'text/html' }); s.end('<title>Too Many Requests</title>'); });
  const other = http.createServer((q, s) => { s.writeHead(200, { 'content-type': 'text/html' }); s.end('<title>Elsewhere</title>'); });
  await new Promise(r => shop.listen(0, '127.0.0.1', r)); await new Promise(r => other.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + shop.address().port, away = 'http://localhost:' + other.address().port;
  const tasks = Array.from({ length: 40 }, (_, i) => ({ id: 'z' + i, name: 'Z ' + i, url: `${away}/o/${i}`, every: 0, zoom: 1, c: i % 8, group: 'Main', mon: {} }));
  const { win, done } = await launch(tasks);
  try {
    await win.evaluate(u => window.msmWarm(window.msmDebug().open.map((_, i) => 'z' + i), u), base + '/');
    await win.waitForFunction(() => window.msmDebug().hosts['127.0.0.1']?.left > 0, null, { timeout: 30000 });
    await new Promise(r => setTimeout(r, 2000));
    const dbg = await win.evaluate(() => window.msmDebug());
    assert.ok(n <= 16, `at most one round of warm-ups reached the site (${n})`);
    assert.ok(dbg.warming > 0, 'the rest wait for the cool-down');
  } finally { await done(); shop.close(); other.close(); }
});
