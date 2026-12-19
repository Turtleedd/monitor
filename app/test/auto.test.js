// Auto add to cart and auto checkout (Assisted, opt-in): the task picks the size, clicks Add to cart, goes to
// checkout, fills the form, waits for the card security code (never stored), and places the order. Terms are never
// ticked: when a site asks for them, the task waits for you.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { _electron } = require('playwright-core');
const shop = require('./shop');

let app, win, S, dataDir;
const flags = [];
if (process.platform === 'linux') flags.push('--password-store=basic');
if (process.getuid && process.getuid() === 0) flags.push('--no-sandbox');
const until = async (fn, ms = 25000, what = 'condition') => {
  const end = Date.now() + ms;
  for (;;) { const v = await fn().catch(() => null); if (v) return v; if (Date.now() > end) throw new Error('timed out waiting for ' + what); await new Promise(r => setTimeout(r, 300)); }
};
const saved = () => { for (let i = 0; ; i++) { try { return JSON.parse(fs.readFileSync(path.join(dataDir, 'tasks.json'), 'utf8')); } catch (e) { if (i > 50) throw e; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20); } } };
const task = name => saved().tasks.find(t => t.name === name);
const notes = () => win.evaluate(() => JSON.parse(localStorage.getItem('msmNotes') || '[]'));
const inPage = (name, js) => win.evaluate(([id, js]) => document.querySelector(`#pane-${id} webview`).executeJavaScript(js), [task(name).id, js]);

async function launch() {
  app = await _electron.launch({ executablePath: require('electron'), args: [path.join(__dirname, '..', 'main.js'), ...flags, '--proxy-bypass-list=127.0.0.1'], env: { ...process.env, MSM_ENGINE: 'electron', MSM_LOCAL_UI: '1', MSM_USER_DATA: dataDir } });
  win = await app.firstWindow();
  win.on('dialog', d => d.accept());
  await win.waitForSelector('#sTotal'); await win.waitForFunction(() => window.msmDebug && window.msmDiag);
}
test.before(async () => {
  S = await shop.start();
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'msm-auto-'));
  await launch();
  await win.evaluate(() => { const c = document.getElementById('optOpen'); c.checked = false; c.dispatchEvent(new Event('change')); });
});
test.after(async () => { await app?.close().catch(() => {}); S?.close(); fs.rmSync(dataDir, { recursive: true, force: true }); });

// An Assisted task with auto add to cart and auto checkout on, using the given checkout profile.
async function addAuto(name, url, variant) {
  await win.click('#newTask');
  await win.fill('#n-url', url); await win.fill('#n-name', name);
  await win.selectOption('#n-every', '0');
  if (variant) await win.fill('#n-variant', variant);
  await win.click('#n-more summary'); await win.selectOption('#n-mode', 'assist');
  await win.click('#newForm button[value=ok]');
  await win.waitForSelector('#asDlg[open]');
  await win.check('#asCart'); await win.check('#asOrder');
  await win.selectOption('#asWallet', { label: 'Test card' });
  await win.click('#asForm .primary');
  await until(async () => task(name), 5000, name + ' saved');
  await win.click('#nav [data-page=tasks]');
}

test('auto purchase: size picked, added to cart, checkout filled, waits for the CVV, order placed', async () => {
  // A checkout profile, so the task can fill the checkout form itself.
  await win.click('#nav [data-page=profiles]');
  await win.click('#wNew');
  await win.fill('#w-label', 'Test card');
  await win.fill('#w-email', 'me@example.com');
  await win.fill('#w-s-first', 'Ann'); await win.fill('#w-s-last', 'Lee');
  await win.fill('#w-s-line1', '1 Main St'); await win.fill('#w-s-city', 'Town');
  await win.fill('#w-s-state', 'CA'); await win.fill('#w-s-zip', '90210'); await win.fill('#w-s-country', 'US');
  await win.fill('#w-c-name', 'Ann Lee'); await win.fill('#w-c-number', '4111111111111111');
  await win.fill('#w-c-month', '12'); await win.fill('#w-c-year', '2030');
  await win.click('#wForm button.primary');

  await addAuto('Auto', S.url + '/product/auto', 'l');
  // The task picked size L (not the sold-out M) and clicked Add to cart itself; the size it had picked rides along.
  await until(async () => (await inPage('Auto', 'location.pathname')) === '/cart/auto', 30000, 'added to cart');
  assert.equal(await inPage('Auto', "new URLSearchParams(location.search).get('size')"), 'l', 'size L was picked first');
  // It went on to checkout and filled the form with the checkout profile.
  await until(async () => (await inPage('Auto', 'location.pathname')) === '/checkout/auto', 30000, 'reached checkout');
  await until(async () => (await inPage('Auto', "document.getElementById('email').value")) === 'me@example.com', 30000, 'form filled');
  assert.equal(await inPage('Auto', "document.querySelector('input[name=zip]').value"), '90210');
  // The card security code is never stored: it waits for you and says so.
  assert.equal(await inPage('Auto', "document.getElementById('cvv').value"), '', 'CVV left for you');
  await until(async () => (await notes()).some(n => n.task === 'Auto' && /card security code/.test(n.text)), 20000, 'asked for the CVV');
  // The order was not placed while the security code was missing (the button reports a click without it).
  await new Promise(r => setTimeout(r, 7000));
  assert.notEqual(await inPage('Auto', 'document.title'), 'NO CVV', 'no order button press without the CVV');
  assert.notEqual(await inPage('Auto', 'location.pathname'), '/order/auto', 'no order without the CVV');
  // You type it; the task places the order itself.
  await inPage('Auto', "document.getElementById('cvv').value = '123'");
  await until(async () => (await inPage('Auto', 'location.pathname')) === '/order/auto', 30000, 'order placed');
  await until(async () => (await notes()).some(n => n.task === 'Auto' && /Order placed/.test(n.text)), 20000, 'order notification');
});

test('terms are never ticked and the order is never placed until you accept them', async () => {
  await addAuto('AutoTerms', S.url + '/checkout/terms');
  await until(async () => (await notes()).some(n => n.task === 'AutoTerms' && /[Tt]erms/.test(n.text)), 20000, 'terms flagged');
  await new Promise(r => setTimeout(r, 8000));
  assert.equal(await inPage('AutoTerms', "document.getElementById('tos').checked"), false, 'terms never ticked');
  assert.notEqual(await inPage('AutoTerms', 'document.title'), 'PLACED', 'order button never pressed');
});

// A plain task on any page (for the fingerprint check).
async function addPlain(name, url) {
  await win.click('#newTask');
  await win.fill('#n-url', url); await win.fill('#n-name', name);
  await win.selectOption('#n-every', '0');
  await win.click('#newForm button[value=ok]');
  await until(async () => task(name), 5000, name + ' saved');
  await win.click('#nav [data-page=tasks]');
}
const IDENT = '[navigator.hardwareConcurrency, navigator.deviceMemory, screen.width + "x" + screen.height, navigator.languages.join(",")].join("|")';
test('each task presents as its own device, and the same device again after a reload', async () => {
  await addPlain('IdA', S.url + '/product/cap');
  await addPlain('IdB', S.url + '/product/cap');
  const a = await inPage('IdA', IDENT), b = await inPage('IdB', IDENT);
  assert.notEqual(a, b, 'the two tasks present different devices');
  // the identity is seeded by the task's id, so reloading keeps it the same (cookies and sign-ins stay consistent)
  await win.evaluate(id => document.querySelector(`#pane-${id} webview`).reload(), task('IdA').id);
  await until(async () => (await inPage('IdA', IDENT)) === a, 15000, 'identity stable after reload');
});
