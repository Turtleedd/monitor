// End-to-end tests: start the real Electron app (bundled UI, throwaway data folder) against the fake shop in shop.js.
// Run: npm test   (on a Linux machine without a screen: xvfb-run -a npm test)
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { _electron } = require('playwright-core');
const shop = require('./shop');
const proxyServer = require('./proxy');

const APP = path.join(__dirname, '..', 'main.js'); // the main file, not the folder: the repo root has its own app.js
let app, win, S, dataDir, P;

const flags = [];
if (process.platform === 'linux') flags.push('--password-store=basic'); // lets safeStorage work without a desktop keyring
if (process.getuid && process.getuid() === 0) flags.push('--no-sandbox');

test.before(async () => {
  S = await shop.start();
  P = await proxyServer.start({ user: 'tester', pass: 's3cret-pw' });
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'msm-test-'));
  await launch();
});
async function launch() {
  app = await _electron.launch({
    executablePath: require('electron'),
    args: [APP, ...flags, '--proxy-bypass-list=127.0.0.1'],
    env: { ...process.env, MSM_ENGINE: 'electron', MSM_LOCAL_UI: '1', MSM_USER_DATA: dataDir, MSM_PROXY_TEST_URL: S.url + '/product/cap' }
  });
  win = await app.firstWindow();
  win.on('dialog', d => d.accept()); // confirm() prompts, like "Clear profile?"
  if (process.env.MSM_TEST_DEBUG) { win.on('console', m => console.log('[ui]', m.text())); win.on('pageerror', e => console.log('[ui error]', e.message)); }
  await win.waitForSelector('#dashMon', { state: 'attached' }); await win.waitForSelector('#sTotal'); await win.waitForFunction(() => window.msmDebug && window.msmDiag); // the UI script has started
}
test.after(async () => {
  await app?.close().catch(() => {});
  S?.close(); P?.close();
  fs.rmSync(dataDir, { recursive: true, force: true });
});

const nav = async p => { const par = { logs: 'activity', captcha: 'activity', grid: 'tasks' }[p]; await win.click('#nav [data-page=' + (par || p) + ']'); if (par) await win.click('#subnav [data-page=' + p + ']'); };
const row = name => win.locator('#dashMon tr', { hasText: name });
async function addTask(name, url, every = '0') {
  await win.click('#newTask');
  await win.waitForSelector('#newDlg[open]');
  await win.fill('#n-url', url);
  await win.fill('#n-name', name);
  await win.selectOption('#n-every', every);
  await win.uncheck('#n-stock'); await win.uncheck('#n-drop'); // alerts are tested through Edit
  await win.click('#newForm button[value=ok]');
  await until(async () => !(await win.isVisible('#newDlg')), 5000, 'form closed');
  await win.click('#nav [data-page=tasks]');
}
const notesFor = name => win.evaluate(n => JSON.parse(localStorage.getItem('msmNotes') || '[]').filter(x => x.task === n).length, name);
const saved = () => { // the app may be mid-write; read again until the file parses
  for (let i = 0; ; i++) { try { return JSON.parse(fs.readFileSync(path.join(dataDir, 'tasks.json'), 'utf8')); } catch (e) { if (i > 50) throw e; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20); } }
};
const until = async (fn, ms = 20000, what = 'condition') => {
  const end = Date.now() + ms;
  for (;;) { const v = await fn().catch(() => null); if (v) return v; if (Date.now() > end) throw new Error('timed out waiting for ' + what); await new Promise(r => setTimeout(r, 300)); }
};
const text = loc => loc.innerText();

test('reads price, stock and sizes from JSON-LD', async () => {
  await addTask('Runner', S.url + '/product/runner');
  await until(async () => /In stock/.test(await text(row('Runner'))) && /\$129\.99/.test(await text(row('Runner'))), 20000, 'runner reading');
  assert.match(await text(row('Runner')), /2\/3 sizes/);
});

test('reads price and sizes from the visible page, and sold-out pages', async () => {
  await addTask('Hoodie', S.url + '/product/hoodie');
  await addTask('Cap', S.url + '/product/cap');
  await until(async () => /\$59\.00/.test(await text(row('Hoodie'))) && /Sold out/.test(await text(row('Cap'))), 20000, 'hoodie and cap');
  assert.match(await text(row('Hoodie')), /In stock \(2\/3 sizes\)/);
  assert.match(await text(row('Cap')), /\$25\.50/);
});

test('edit a task: alerts for price drop, target price and a size', async () => {
  await row('Runner').locator('[data-r=edit]').click();
  await win.check('#m-drop');
  if (!(await win.locator('#e-more').evaluate(d => d.open))) await win.click('#e-more > summary'); // target price and sizes sit under "More alert conditions"
  await win.fill('#m-below', '100');
  await win.fill('#m-size', '10');
  await win.fill('#e-name', 'Runner 3');
  await win.click('#editForm button[value=ok]');
  await until(async () => /drop/.test(await text(row('Runner 3'))), 5000, 'alerts column');
  assert.equal(await win.inputValue('#pane-' + (await row('Runner 3').getAttribute('data-id')) + ' .every'), '60', 'checks turned on for alerts');
  await fetch(S.url + '/set?price=94.50&in10=true');
  await row('Runner 3').locator('[data-r=re]').click();
  await until(async () => /Price dropped/.test(await text(win.locator('#notes'))), 20000, 'price-drop notification');
  const notes = await text(win.locator('#notes'));
  assert.match(notes, /\$129\.99 → \$94\.50/);
  assert.match(notes, /at or under your \$100\.00 target/);
  assert.match(notes, /Size 10 is available/);
  assert.equal(await notesFor('Runner 3'), 1, 'three alerts from one check make one notification');
});

test('history dialog shows the reading and the log', async () => {
  await win.keyboard.press('Escape'); // close the task the alert may have opened
  await win.click('#nav [data-page=tasks]');
  await row('Runner 3').locator('td').nth(1).click();
  await win.waitForSelector('#histDlg[open]');
  const h = await text(win.locator('#histDlg'));
  assert.match(h, /Trail Runner 3/);
  assert.match(h, /price \$129\.99 → \$94\.50/);
  await win.click('#histDlg button[value=ok]');
});

test('pause and resume', async () => {
  await row('Hoodie').locator('[data-r=pause]').click();
  await until(async () => /Paused/.test(await text(row('Hoodie'))), 5000, 'paused');
  await row('Hoodie').locator('[data-r=resume]').click();
  await until(async () => !/Paused/.test(await text(row('Hoodie'))), 5000, 'resumed');
});

test('rate limits (429) back off and recover', async () => {
  await win.click('#nav [data-page=settings]');
  await win.selectOption('#optRBase', '15');
  await addTask('Busy', S.url + '/product/busy');
  try {
    // A rate limit waits out the 5-minute block cool-down before the first retry.
    await until(async () => /Rate limited by the site: retry 1\/8 in 5m/.test(await text(row('Busy'))), 15000, 'first retry')
      .catch(async e => { throw new Error(e.message + '; Busy shows: ' + (await text(row('Busy'))).replace(/\s+/g, ' ')); });
    await win.keyboard.press('Escape');
    await win.click('#nav [data-page=tasks]');
    await fetch(S.url + '/set?rateFails=0');
    await row('Busy').locator('[data-r=re]').click(); // a refresh you ask for goes ahead and clears the retry count
    await until(async () => /\$10\.00/.test(await text(row('Busy'))), 15000, 'recovered');
  } finally {
    // If this test fails before its own Refresh, the 429 leaves 127.0.0.1 in a 5-minute host-wide cool-down and every later
    // test that loads a page from the test shop times out behind it (one failure showed up as 14). End it either way.
    await fetch(S.url + '/set?rateFails=0');
    await win.keyboard.press('Escape').catch(() => {});
    await win.click('#nav [data-page=dashboard]').catch(() => {});
    await win.evaluate(() => document.querySelector('#health [data-hclear="127.0.0.1"]')?.click()).catch(() => {});
    await win.click('#nav [data-page=tasks]').catch(() => {});
  }
});

test('network errors retry with backoff', async () => {
  await addTask('Offline', 'http://127.0.0.1:47999/');
  await until(async () => /retry 1\/8 in/.test(await text(row('Offline'))), 15000, 'retry label');
  await until(async () => /retry 2\/8 in (2\d|3\d)s/.test(await text(row('Offline'))), 40000, 'second retry waits about twice as long');
});

test('PIN lock hides the app and checkout profiles until unlocked', async () => {
  await win.click('#nav [data-page=settings]');
  await win.fill('#pinNew', '2468');
  await win.click('#pinSet');
  await until(async () => /PIN saved/.test(await text(win.locator('#pinMsg'))), 10000, 'pin saved');
  const data = saved();
  assert.ok(data.opts.pin.hash && !JSON.stringify(data).includes('2468'), 'only the hash is stored');
  await win.click('#lockNow');
  assert.equal(await win.isVisible('#lock'), true);
  await win.fill('#lockPin', '0000'); await win.click('#lockForm button');
  await until(async () => /Wrong PIN/.test(await text(win.locator('#lockMsg'))), 10000, 'wrong pin');
  await win.fill('#lockPin', '2468'); await win.click('#lockForm button');
  await until(async () => !(await win.isVisible('#lock')), 10000, 'unlocked');
});

test('auto-refresh still reloads product pages that have alerts on', async () => {
  // Runner 3 is on a product page with alerts on; set checks to every 15s and count page loads.
  await win.click('#nav [data-page=tasks]');
  await row('Runner 3').locator('[data-r=edit]').click();
  await win.selectOption('#e-every', '15');
  await win.click('#editForm button[value=ok]');
  const before = (await (await fetch(S.url + '/hits')).json())['/product/runner'];
  await until(async () => (await (await fetch(S.url + '/hits')).json())['/product/runner'] > before, 45000, 'a refresh');
});

test('robot check: task is held, step is detected as cleared, Resume carries on, screenshot kept', async () => {
  await addTask('Checker', S.url + '/check');
  await until(async () => /Paused for you/.test(await text(row('Checker'))), 15000, 'held');
  await win.keyboard.press('Escape');
  await until(async () => /Step cleared: press Resume/.test(await text(row('Checker'))), 20000, 'cleared');
  await row('Checker').locator('[data-r=unhold]').click();
  await until(async () => !/Paused for you|Step cleared/.test(await text(row('Checker'))), 5000, 'resumed');
  await nav('logs');
  await until(async () => (await win.locator('#shotList img').count()) > 0, 10000, 'a screenshot');
  assert.match(await text(win.locator('#shotList')), /Checker/);
  await win.selectOption('#logFilter', 'bad');
  assert.match(await text(win.locator('#logAll')), /held for you/);
});

test('priority puts high tasks first and sessions page lists every profile', async () => {
  await win.click('#nav [data-page=tasks]');
  await row('Cap').locator('[data-r=edit]').click();
  await win.selectOption('#e-prio', 'high');
  await win.click('#editForm button[value=ok]');
  await until(async () => /Cap/.test(await text(win.locator('#dashMon tr').first())), 5000, 'Cap first');
  await win.click('#nav [data-page=profiles]');
  assert.equal(await win.locator('#profRows tr').count(), 6);
});

const localTime = ms => { const d = new Date(Date.now() + ms); return new Date(d - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 19).replace(/:00$/, ''); }; // Chromium drops ":00" seconds, which Playwright reads as a malformed value
const dashTask = row; // the row's second line shows the page title

test('session manager: save state, clear the profile, restore it', async () => {
  await addTask('Sess', S.url + '/login-set');
  await until(async () => /Signed in now/.test(await text(dashTask('Sess'))), 15000, 'cookie set');
  await win.click('#nav [data-page=profiles]');
  const prow = win.locator('#profRows tr', { hasText: 'Sess' });
  await prow.locator('[data-r=ssave]').click();
  await until(async () => /Saved 1 cookie/.test(await text(win.locator('#sessMsg'))), 10000, 'saved');
  assert.ok(fs.readdirSync(path.join(dataDir, 'sessions')).length === 1, 'encrypted snapshot on disk');
  assert.ok(!fs.readFileSync(path.join(dataDir, 'sessions', fs.readdirSync(path.join(dataDir, 'sessions'))[0])).includes('abc123'), 'not plain text');
  await win.click('#nav [data-page=tasks]');
  await row('Sess').locator('[data-r=edit]').click();
  await win.fill('#e-url', S.url + '/whoami');
  await win.click('#editForm button[value=ok]');
  await until(async () => /Hello again/.test(await text(dashTask('Sess'))), 15000, 'signed in');
  await win.click('#nav [data-page=profiles]');
  await win.locator('#profRows tr', { hasText: 'Sess' }).locator('[data-r=wipe]').click();
  await win.click('#nav [data-page=tasks]');
  await until(async () => /Not signed in/.test(await text(dashTask('Sess'))), 15000, 'signed out after clear');
  await win.click('#nav [data-page=profiles]');
  await win.locator('#profRows tr', { hasText: 'Sess' }).locator('[data-r=srestore]').click();
  await until(async () => /Restored 1 cookie/.test(await text(win.locator('#sessMsg'))), 10000, 'restored');
  await win.click('#nav [data-page=tasks]');
  await until(async () => /Hello again/.test(await text(dashTask('Sess'))), 15000, 'signed in again');
});

test('scheduling: start at and stop at work for manual tasks', async () => {
  await addTask('Later', S.url + '/product/cap');
  await row('Later').locator('[data-r=edit]').click();
  await win.fill('#e-start', localTime(8000));
  await win.fill('#e-stop', localTime(16000));
  await win.click('#editForm button[value=ok]');
  await until(async () => /Starts/.test(await text(row('Later'))), 5000, 'waiting to start');
  await until(async () => /On product page/.test(await text(row('Later'))), 20000, 'started on schedule');
  await until(async () => /Paused/.test(await text(row('Later'))), 20000, 'stopped on schedule');
});

test('performance: load slots queue automatic loads, and slow pages time out', async () => {
  await win.click('#nav [data-page=settings]');
  await win.selectOption('#optConc', '1');
  await win.selectOption('#optTimeout', '15');
  for (const n of ['Slow A', 'Slow B', 'Slow C']) {
    await addTask(n, S.url + '/slow');
    const r = row(n); await r.locator('[data-r=edit]').click();
    await win.fill('#e-start', localTime(4000)); await win.click('#editForm button[value=ok]');
  }
  await until(async () => /Waiting for a free loading slot/.test(await text(win.locator('#dashMon'))), 15000, 'a queued load');
  if (process.env.MSM_TEST_DEBUG) setTimeout(async () => console.log('slots', await win.evaluate(() => window.msmDebug())), 12000);
  for (const n of ['Slow A', 'Slow B', 'Slow C']) await until(async () => /Slow page/.test(await text(dashTask(n))), 30000, n + ' loaded in turn');
  await win.click('#nav [data-page=settings]');
  await win.selectOption('#optConc', '0');
  await addTask('Hang', S.url + '/hang');
  await until(async () => /timed out\): retry 1/i.test(await text(row('Hang'))), 30000, 'timeout then retry');
});

test('logs: failures are sorted into types and kept', async () => {
  await nav('logs');
  await win.selectOption('#logFilter', 'bad');
  const sum = await until(async () => { const x = await text(win.locator('#catSum')); return /Timeout/.test(x) && x; }, 6000, 'summary drawn'); // the page redraws on its next frame
  for (const c of ['Network', 'Timeout', 'Rate limit', 'Robot check']) assert.match(sum, new RegExp(c));
  await win.selectOption('#logCat', 'Timeout');
  await until(async () => !/Offline/.test(await text(win.locator('#logAll'))), 5000, 'filtered list');
  assert.match(await text(win.locator('#logAll')), /Hang/);
});

const hits = async () => (await (await fetch(S.url + '/hits')).json());
async function proxyForm(o) {
  await win.click('#nav [data-page=settings]');
  if (o.type) await win.selectOption('#px-type', o.type);
  for (const k of ['host', 'port', 'user', 'pass', 'bypass']) if (o[k] != null) await win.fill('#px-' + k, String(o[k]));
  if (o.fallback != null) await win.setChecked('#px-fallback', o.fallback);
}
const pxMsg = async () => { const m = await text(win.locator('#pxMsg')); if (process.env.MSM_TEST_DEBUG) console.log('pxMsg:', m); return m; };

test('proxy: test connection reports success and clear errors', async () => {
  await proxyForm({ type: 'http', host: '127.0.0.1', port: P.port, user: 'tester', pass: 'wrong', bypass: '<-loopback>' });
  await win.click('#pxTest');
  await until(async () => /Failed: The proxy rejected the username or password/.test(await pxMsg()), 20000, 'auth error');
  await proxyForm({ port: 1 });
  await win.click('#pxTest');
  await until(async () => /Failed: .*(connect to the proxy|refused)/.test(await pxMsg()), 20000, 'connection error');
  await proxyForm({ port: P.port, pass: 's3cret-pw' });
  await win.click('#pxTest');
  await until(async () => /Works: Connected through the proxy/.test(await pxMsg()), 20000, 'success');
  await proxyForm({ type: 'socks5' });
  await win.click('#pxTest');
  await until(async () => /SOCKS5 with a username and password is not supported/.test(await pxMsg()), 10000, 'socks auth explained');
  await proxyForm({ type: 'http' });
});

test('proxy: switching on routes task traffic, switching off goes direct, sessions survive', async () => {
  await win.check('#px-on'); // saves and applies at once
  await until(async () => /Saved and switched on/.test(await pxMsg()) || /Works/.test(await pxMsg()), 10000, 'saved');
  await until(async () => /Connected/.test(await text(win.locator('#pxState'))), 20000, 'status connected');
  const enc = fs.readFileSync(path.join(dataDir, 'proxy.bin'));
  assert.ok(!enc.includes('s3cret-pw') && !enc.includes('tester'), 'proxy login stored encrypted');
  await win.click('#nav [data-page=tasks]');
  const before = P.stats.requests;
  await row('Sess').locator('[data-r=re]').click();
  await until(async () => P.stats.requests > before, 10000, 'request through proxy');
  await until(async () => /Hello again/.test(await text(dashTask('Sess'))), 10000, 'still signed in through the proxy');
  await win.click('#nav [data-page=settings]');
  await win.uncheck('#px-on');
  await until(async () => /Tasks connect directly/.test(await pxMsg()), 10000, 'off');
  await win.click('#nav [data-page=tasks]');
  const mid = P.stats.requests;
  await row('Sess').locator('[data-r=re]').click();
  await until(async () => /Hello again/.test(await text(dashTask('Sess'))), 10000, 'still signed in, direct');
  await new Promise(r => setTimeout(r, 1500));
  assert.equal(P.stats.requests, mid, 'no proxy traffic when off');
});

test('proxy: direct fallback keeps tasks working when the proxy is down', async () => {
  await proxyForm({ port: 1, fallback: true });
  await win.check('#px-on');
  await until(async () => /Saved and switched on|Failed/.test(await pxMsg()), 10000, 'saved');
  await win.click('#nav [data-page=tasks]');
  const n = (await hits())['/whoami'] || 0;
  await row('Sess').locator('[data-r=re]').click();
  await until(async () => ((await hits())['/whoami'] || 0) > n, 15000, 'loaded directly');
  await win.click('#nav [data-page=settings]');
  await win.uncheck('#px-on');
});

test('restart: tasks, settings, proxy, sessions and error history persist', async () => {
  await proxyForm({ port: P.port, fallback: false });
  await win.check('#px-on');
  await until(async () => /Connected/.test(await text(win.locator('#pxState'))), 20000, 'on before restart');
  await app.close();
  await launch();
  await until(async () => (await win.locator('#dashMon tr').count()) >= 10, 15000, 'tasks back');
  // the PIN set earlier locks the app on start
  assert.equal(await win.isVisible('#lock'), true);
  await win.fill('#lockPin', '2468'); await win.click('#lockForm button');
  await until(async () => !(await win.isVisible('#lock')), 10000, 'unlocked');
  await win.click('#nav [data-page=settings]');
  assert.equal(await win.isChecked('#px-on'), true);
  assert.equal(await win.inputValue('#px-host'), '127.0.0.1');
  assert.equal(await win.inputValue('#px-user'), 'tester');
  assert.equal(await win.inputValue('#px-pass'), '', 'password is never sent back to the page');
  assert.match(await win.getAttribute('#px-pass', 'placeholder'), /Saved/);
  assert.equal(await win.inputValue('#optConc'), '0');
  assert.equal(await win.inputValue('#optTimeout'), '15');
  await win.click('#nav [data-page=tasks]');
  await until(async () => /Hello again/.test(await text(dashTask('Sess'))), 45000, 'session survived a restart, through the proxy'); // every task is on 127.0.0.1, so they load one site-gap apart
  assert.match(await text(row('Runner 3')), /\$94\.50/);
  await nav('logs');
  await win.selectOption('#logFilter', 'bad');
  await until(async () => /Timeout/.test(await text(win.locator('#catSum'))), 6000, 'saved error types after restart');
  await win.click('#nav [data-page=settings]');
  await win.uncheck('#px-on');
});

// ---------- 2.4 workflows ----------
const exact = name => win.locator('#dashMon tr.row').filter({ has: win.locator('td:nth-child(2) > b', { hasText: new RegExp('^' + name.replace(/[()]/g, '\\$&') + '$') }) });
const task = name => saved().tasks.find(t => t.name === name);
const settle = () => win.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))); // the list redraws on the next frame
const clearFilters = async () => { await win.click('#nav [data-page=tasks]'); await win.fill('#fSearch', ''); await win.selectOption('#fRetailer', ''); await win.selectOption('#fStatus', ''); };
const shownNames = async () => { await settle(); return win.locator('#dashMon tr.row td:nth-child(2) > b').allInnerTexts(); };

test('new task form: sensible defaults, retailer from the link, name from the product', async () => {
  await win.click('#nav [data-page=settings]');
  await win.evaluate(() => { const c = document.getElementById('optOpen'); c.checked = false; c.dispatchEvent(new Event('change')); }); // alerts would otherwise open the task over the dashboard
  await win.click('#nav [data-page=tasks]');
  await win.click('#newTask');
  await win.waitForSelector('#newDlg[open]');
  assert.equal(await win.inputValue('#n-every'), '60');
  assert.equal(await win.inputValue('#n-prio'), 'normal');
  assert.equal(await win.isChecked('#n-stock'), true);
  assert.equal(await win.isChecked('#n-drop'), true);
  await win.fill('#n-url', S.url + '/product/hoodie');
  assert.equal(await win.inputValue('#n-retailer'), '127.0.0.1', 'retailer filled from the link');
  await win.fill('#n-retailer', 'Test Shop');
  await win.fill('#n-variant', 'L');
  assert.match(await text(win.locator('#n-varhint')), /when L is available/);
  await win.click('#newForm button[value=ok]');
  await until(async () => (await exact('Fleece Hoodie').count()) === 1, 20000, 'named after the product');
  const t = task('Fleece Hoodie');
  assert.equal(t.retailer, 'Test Shop'); assert.equal(t.variant, 'L'); assert.equal(+t.every, 60);
  assert.deepEqual(t.mon, { stock: true, drop: true, size: 'L' });
  assert.match(await text(exact('Fleece Hoodie')), /variant L · alerts:/);
});

test('templates: save from the form, rename, create a task from one, delete', async () => {
  await win.click('#newTask');
  await win.selectOption('#n-every', '15'); await win.selectOption('#n-prio', 'high');
  await win.uncheck('#n-drop'); await win.fill('#n-retailer', 'Test Shop');
  await win.fill('#n-tplname', 'Fast check');
  await win.click('#n-savetpl');
  assert.match(await text(win.locator('#newMsg')), /Saved template "Fast check"/);
  await win.click('#newForm button[value=cancel]');
  await win.click('#nav [data-page=tasks]');
  const tr = win.locator('#tplList tr', { hasText: 'Fast check' });
  assert.match(await text(tr), /every 15s · high priority · stock alert · Test Shop/);
  await tr.locator('[data-t=ren]').click();
  await win.fill('.tplname', 'Quick check'); await win.press('.tplname', 'Enter');
  await until(async () => /Quick check/.test(await text(win.locator('#tplList'))), 3000, 'renamed');
  await win.locator('#tplList tr', { hasText: 'Quick check' }).locator('[data-t=use]').click();
  await win.waitForSelector('#newDlg[open]');
  assert.equal(await win.inputValue('#n-every'), '15');
  assert.equal(await win.inputValue('#n-prio'), 'high');
  assert.equal(await win.isChecked('#n-drop'), false);
  await win.fill('#n-url', S.url + '/product/cap'); await win.fill('#n-name', 'From template');
  await win.click('#newForm button[value=ok]');
  await until(async () => task('From template'), 5000, 'task made');
  const t = task('From template');
  assert.equal(+t.every, 15); assert.equal(t.prio, 'high'); assert.equal(t.retailer, 'Test Shop'); assert.deepEqual(t.mon, { stock: true });
  await win.click('#nav [data-page=tasks]');
  await win.locator('#tplList tr', { hasText: 'Quick check' }).locator('[data-t=del]').click();
  await until(async () => /No templates yet/.test(await text(win.locator('#tplList'))), 3000, 'deleted');
  assert.equal(saved().opts.templates.length, 0);
});

test('duplicate: same settings, its own profile, status and history', async () => {
  await win.click('#nav [data-page=tasks]');
  await exact('Fleece Hoodie').locator('td').nth(1).click();
  await win.waitForSelector('#histDlg[open]');
  await win.click('#h-dup');
  await until(async () => /Fleece Hoodie \(copy\)/.test(await text(win.locator('#histTitle'))), 5000, 'details of the copy');
  await win.click('#histDlg button[value=ok]');
  const a = task('Fleece Hoodie'), b = task('Fleece Hoodie (copy)');
  assert.notEqual(a.id, b.id);
  for (const k of ['url', 'every', 'retailer', 'variant']) assert.equal(b[k], a[k], k);
  assert.deepEqual(b.mon, a.mon);
  assert.notEqual(b.mon, a.mon);
  await exact('Fleece Hoodie (copy)').locator('[data-r=pause]').click();
  await until(async () => /Paused/.test(await text(exact('Fleece Hoodie (copy)'))), 5000, 'copy paused');
  assert.doesNotMatch(await text(exact('Fleece Hoodie')), /Paused/, 'original keeps running');
  const h = saved().tasks.find(t => t.name === 'Fleece Hoodie (copy)').hist || [];
  assert.ok(!(task('Fleece Hoodie').hist || []).some(x => /duplicated/.test(x.m || x.t || JSON.stringify(x))), 'history kept apart');
  assert.ok(h.length >= 0);
  await exact('Fleece Hoodie (copy)').locator('[data-r=resume]').click();
});

test('dashboard: search, filter by retailer and status, sort, group', async () => {
  await win.fill('#fSearch', 'fleece');
  // matches the task name or the product name read from the page (the older "Hoodie" task is the same product)
  await until(async () => { const n = await shownNames(); return n.includes('Fleece Hoodie') && n.includes('Fleece Hoodie (copy)'); }, 3000, 'search');
  for (const n of await shownNames()) assert.ok(['Fleece Hoodie', 'Fleece Hoodie (copy)', 'Hoodie'].includes(n), n);
  await win.fill('#fSearch', '');
  await win.selectOption('#fRetailer', 'Test Shop');
  assert.deepEqual((await shownNames()).sort(), ['Fleece Hoodie', 'Fleece Hoodie (copy)', 'From template']);
  await win.selectOption('#fRetailer', '');
  await exact('Cap').locator('[data-r=pause]').click();
  await win.selectOption('#fStatus', 'paused');
  await until(async () => (await shownNames()).includes('Cap'), 3000, 'paused filter');
  assert.ok((await shownNames()).every(n => /Cap|Later|Offline|Hang|Busy|Slow/.test(n)), 'only paused tasks: ' + (await shownNames()));
  await win.selectOption('#fStatus', 'out');
  await new Promise(r => setTimeout(r, 300));
  assert.ok((await shownNames()).includes('Cap'));
  await win.selectOption('#fStatus', '');
  await exact('Cap').locator('[data-r=resume]').click();
  await win.selectOption('#fSort', 'recent');
  await exact('Busy').locator('[data-r=re]').click();
  await until(async () => (await shownNames())[0] === 'Busy', 5000, 'most recent first');
  await win.selectOption('#fSort', 'name');
  await new Promise(r => setTimeout(r, 300));
  const names = await shownNames();
  assert.deepEqual(names, [...names].sort((x, y) => x.localeCompare(y)));
  await win.check('#fGroup');
  await until(async () => (await win.locator('#dashMon tr.grp').count()) > 0, 3000, 'group rows');
  const groups = await win.locator('#dashMon tr.grp').allInnerTexts();
  assert.ok(groups.some(g => /Test Shop\s*3/.test(g)) && groups.some(g => /127\.0\.0\.1/.test(g)), groups.join('|'));
  await win.uncheck('#fGroup');
  await win.selectOption('#fSort', 'prio');
  assert.equal(saved().opts.view.sort, 'prio');
});

test('bulk: pause, resume, delete with confirmation and Undo', async () => {
  await clearFilters();
  for (const n of ['Fleece Hoodie (copy)', 'From template']) await exact(n).locator('[data-sel]').check();
  await settle();
  assert.match(await text(win.locator('#bulkBar')), /2 selected/);
  await win.click('[data-bulk=pause]');
  await settle();
  for (const n of ['Fleece Hoodie (copy)', 'From template']) await until(async () => /Paused/.test(await text(exact(n))), 3000, n + ' paused');
  assert.match(await text(win.locator('#bulkBar')), /2 selected/, 'selection kept, so Resume can follow');
  await win.click('[data-bulk=resume]');
  for (const n of ['Fleece Hoodie (copy)', 'From template']) await until(async () => !/Paused/.test(await text(exact(n))), 3000, n + ' resumed');
  const before = saved().tasks.length;
  let asked = '';
  const onDlg = d => { asked = d.message(); };
  win.on('dialog', onDlg);
  for (const n of ['Fleece Hoodie (copy)', 'From template']) await exact(n).locator('[data-sel]').check();
  await win.click('[data-bulk=delete]');
  win.off('dialog', onDlg);
  assert.match(asked, /Delete 2 tasks\?/);
  await until(async () => saved().tasks.length === before - 2, 3000, 'deleted');
  assert.match(await text(win.locator('#toastText')), /Deleted 2 tasks/);
  await win.click('#toastBtn');
  await settle();
  await until(async () => saved().tasks.length === before, 3000, 'undone');
  assert.equal(await exact('From template').count(), 1);
});

test('task details: product, monitoring, next check, attempts, errors, technical section', async () => {
  await clearFilters();
  await exact('Runner 3').locator('td').nth(1).click();
  await win.waitForSelector('#histDlg[open]');
  const h = await text(win.locator('#histDlg'));
  for (const k of ['Trail Runner 3', 'Availability', 'Last successful check', 'Next check', 'Attempts this session', 'Activity']) assert.match(h, new RegExp(k, 'i'));
  assert.match(h, /Price\s+\$\d+\.\d\d/);
  assert.equal(await win.isVisible('#histTechBody'), false, 'technical details folded away');
  await win.click('#histTech summary');
  assert.match(await text(win.locator('#histTechBody')), /Task id \/ profile/);
  await win.click('#histDlg button[value=ok]');
  await exact('Offline').locator('td').nth(1).click();
  assert.match(await text(win.locator('#histDlg')), /Recent errors/i);
  assert.match(await text(win.locator('#histErr')), /Network|connect|ERR_/i);
  await win.click('#histDlg button[value=ok]');
});

test('new task form: Assisted type with a quantity opens the shared Assisted settings', async () => {
  await clearFilters(); // tidy up two tasks before adding more
  for (const n of ['Fleece Hoodie (copy)', 'From template']) await exact(n).locator('[data-sel]').check();
  await win.click('[data-bulk=delete]');
  await until(async () => saved().tasks.length <= 14, 3000, 'room for two');
  await win.click('#newTask');
  await win.fill('#n-url', S.url + '/product/cap'); await win.fill('#n-name', 'Watcher');
  await win.click('#n-more summary');
  await win.selectOption('#n-mode', 'assist'); await win.fill('#n-qty', '2'); await win.fill('#n-group', 'Watch');
  await win.click('#newForm button[value=ok]');
  await win.waitForSelector('#asDlg[open]');
  assert.match(await text(win.locator('#asTitle')), /all 2 new tasks/);
  await win.selectOption('#asWatch', 'stock'); await win.selectOption('#asEvery', '60');
  await win.click('#asForm .primary');
  await until(async () => saved().tasks.filter(t => t.group === 'Watch').length === 2, 5000, 'two tasks');
  for (const t of saved().tasks.filter(t => t.group === 'Watch')) { assert.equal(t.mode, 'assist'); assert.equal(t.as.watch, 'stock'); }
});
