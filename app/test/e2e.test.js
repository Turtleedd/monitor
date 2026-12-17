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
    env: { ...process.env, MSM_LOCAL_UI: '1', MSM_USER_DATA: dataDir, MSM_PROXY_TEST_URL: S.url + '/product/cap' }
  });
  win = await app.firstWindow();
  win.on('dialog', d => d.accept()); // confirm() prompts, like "Clear profile?"
  if (process.env.MSM_TEST_DEBUG) { win.on('console', m => console.log('[ui]', m.text())); win.on('pageerror', e => console.log('[ui error]', e.message)); }
  await win.waitForSelector('#dashMon');
}
test.after(async () => {
  await app?.close().catch(() => {});
  S?.close(); P?.close();
  fs.rmSync(dataDir, { recursive: true, force: true });
});

const row = name => win.locator('#dashMon tr', { hasText: name });
async function addTask(name, url, every = '0') {
  await win.click('#nav [data-page=tasks]');
  await win.fill('#addName', name);
  await win.fill('#addUrl', url);
  await win.selectOption('#addEvery', every);
  await win.click('#addForm button.primary');
  await win.click('#nav [data-page=dashboard]');
}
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
});

test('history dialog shows the reading and the log', async () => {
  await win.keyboard.press('Escape'); // close the task the alert may have opened
  await win.click('#nav [data-page=dashboard]');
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
  // A rate limit waits out the 5-minute block cool-down before the first retry.
  await until(async () => /Rate limited by the site: retry 1\/8 in 5m/.test(await text(row('Busy'))), 15000, 'first retry');
  await win.keyboard.press('Escape');
  await win.click('#nav [data-page=dashboard]');
  await fetch(S.url + '/set?rateFails=0');
  await row('Busy').locator('[data-r=re]').click(); // a refresh you ask for goes ahead and clears the retry count
  await until(async () => /\$10\.00/.test(await text(row('Busy'))), 15000, 'recovered');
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
  const saved = JSON.parse(fs.readFileSync(path.join(dataDir, 'tasks.json'), 'utf8'));
  assert.ok(saved.opts.pin.hash && !JSON.stringify(saved).includes('2468'), 'only the hash is stored');
  await win.click('#lockNow');
  assert.equal(await win.isVisible('#lock'), true);
  await win.fill('#lockPin', '0000'); await win.click('#lockForm button');
  await until(async () => /Wrong PIN/.test(await text(win.locator('#lockMsg'))), 10000, 'wrong pin');
  await win.fill('#lockPin', '2468'); await win.click('#lockForm button');
  await until(async () => !(await win.isVisible('#lock')), 10000, 'unlocked');
});

test('auto-refresh still reloads product pages that have alerts on', async () => {
  // Runner 3 is on a product page with alerts on; set checks to every 15s and count page loads.
  await win.click('#nav [data-page=dashboard]');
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
  await win.click('#nav [data-page=logs]');
  await until(async () => (await win.locator('#shotList img').count()) > 0, 10000, 'a screenshot');
  assert.match(await text(win.locator('#shotList')), /Checker/);
  await win.selectOption('#logFilter', 'bad');
  assert.match(await text(win.locator('#logAll')), /held for you/);
});

test('priority puts high tasks first and sessions page lists every profile', async () => {
  await win.click('#nav [data-page=dashboard]');
  await row('Cap').locator('[data-r=edit]').click();
  await win.selectOption('#e-prio', 'high');
  await win.click('#editForm button[value=ok]');
  await until(async () => /Cap/.test(await text(win.locator('#dashMon tr').first())), 5000, 'Cap first');
  await win.click('#nav [data-page=profiles]');
  assert.equal(await win.locator('#profRows tr').count(), 6);
});

const localTime = ms => { const d = new Date(Date.now() + ms); return new Date(d - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 19); };
const dashTask = name => win.locator('#dashTasks tr', { hasText: name });

test('session manager: save state, clear the profile, restore it', async () => {
  await addTask('Sess', S.url + '/login-set');
  await until(async () => /Signed in now/.test(await text(dashTask('Sess'))), 15000, 'cookie set');
  await win.click('#nav [data-page=profiles]');
  const prow = win.locator('#profRows tr', { hasText: 'Sess' });
  await prow.locator('[data-r=ssave]').click();
  await until(async () => /Saved 1 cookie/.test(await text(win.locator('#sessMsg'))), 10000, 'saved');
  assert.ok(fs.readdirSync(path.join(dataDir, 'sessions')).length === 1, 'encrypted snapshot on disk');
  assert.ok(!fs.readFileSync(path.join(dataDir, 'sessions', fs.readdirSync(path.join(dataDir, 'sessions'))[0])).includes('abc123'), 'not plain text');
  await win.click('#nav [data-page=dashboard]');
  await row('Sess').locator('[data-r=edit]').click();
  await win.fill('#e-url', S.url + '/whoami');
  await win.click('#editForm button[value=ok]');
  await until(async () => /Hello again/.test(await text(dashTask('Sess'))), 15000, 'signed in');
  await win.click('#nav [data-page=profiles]');
  await win.locator('#profRows tr', { hasText: 'Sess' }).locator('[data-r=wipe]').click();
  await win.click('#nav [data-page=dashboard]');
  await until(async () => /Not signed in/.test(await text(dashTask('Sess'))), 15000, 'signed out after clear');
  await win.click('#nav [data-page=profiles]');
  await win.locator('#profRows tr', { hasText: 'Sess' }).locator('[data-r=srestore]').click();
  await until(async () => /Restored 1 cookie/.test(await text(win.locator('#sessMsg'))), 10000, 'restored');
  await win.click('#nav [data-page=dashboard]');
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
  await win.click('#nav [data-page=logs]');
  await win.selectOption('#logFilter', 'bad');
  const sum = await text(win.locator('#catSum'));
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
  await win.click('#nav [data-page=dashboard]');
  const before = P.stats.requests;
  await row('Sess').locator('[data-r=re]').click();
  await until(async () => P.stats.requests > before, 10000, 'request through proxy');
  await until(async () => /Hello again/.test(await text(dashTask('Sess'))), 10000, 'still signed in through the proxy');
  await win.click('#nav [data-page=settings]');
  await win.uncheck('#px-on');
  await until(async () => /Tasks connect directly/.test(await pxMsg()), 10000, 'off');
  await win.click('#nav [data-page=dashboard]');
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
  await win.click('#nav [data-page=dashboard]');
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
  await win.click('#nav [data-page=dashboard]');
  await until(async () => /Hello again/.test(await text(dashTask('Sess'))), 20000, 'session survived a restart, through the proxy');
  assert.match(await text(row('Runner 3')), /\$94\.50/);
  await win.click('#nav [data-page=logs]');
  await win.selectOption('#logFilter', 'bad');
  assert.match(await text(win.locator('#catSum')), /Timeout/);
  await win.click('#nav [data-page=settings]');
  await win.uncheck('#px-on');
});
