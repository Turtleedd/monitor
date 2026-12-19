// Retailer integrations against simulated retailer sites (retail-sim.js), in the real app.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { _electron } = require('playwright-core');
const sim = require('./retail-sim');
const R = require('../renderer/retailers');

let app, win, S, dataDir;
const flags = [];
if (process.platform === 'linux') flags.push('--password-store=basic');
if (process.getuid && process.getuid() === 0) flags.push('--no-sandbox');
// The simulated hosts must resolve locally, so a system proxy (as on CI machines) is left out.
const noProxyEnv = e => { for (const k of Object.keys(e)) if (/^(https?|all|no)_proxy$/i.test(k)) delete e[k]; return e; };
const until = async (fn, ms = 20000, what = 'condition') => {
  const end = Date.now() + ms;
  for (;;) { const v = await fn().catch(() => null); if (v) return v; if (Date.now() > end) throw new Error('timed out waiting for ' + what); await new Promise(r => setTimeout(r, 300)); }
};
const saved = () => { for (let i = 0; ; i++) { try { return JSON.parse(fs.readFileSync(path.join(dataDir, 'tasks.json'), 'utf8')); } catch (e) { if (i > 50) throw e; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20); } } };
const task = name => saved().tasks.find(t => t.name === name);

test.before(async () => {
  S = await sim.start();
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'msm-retail-'));
  app = await _electron.launch({
    executablePath: require('electron'),
    args: [path.join(__dirname, '..', 'main.js'), ...flags, '--host-resolver-rules=' + S.rules, '--ignore-certificate-errors'],
    env: noProxyEnv({ ...process.env, MSM_ENGINE: 'electron', MSM_LOCAL_UI: '1', MSM_USER_DATA: dataDir })
  });
  win = await app.firstWindow();
  win.on('dialog', d => d.accept());
  await win.waitForSelector('#dashMon', { state: 'attached' }); await win.waitForSelector('#sTotal'); await win.waitForFunction(() => window.msmDebug && window.msmDiag); // the UI script has started
  await win.evaluate(() => { const c = document.getElementById('optOpen'); c.checked = false; c.dispatchEvent(new Event('change')); });
});
test.after(async () => { await app?.close().catch(() => {}); S?.close(); fs.rmSync(dataDir, { recursive: true, force: true }); });

async function add(name, url, variant) {
  await win.click('#newTask');
  await win.fill('#n-url', url); await win.fill('#n-name', name);
  if (variant) await win.fill('#n-variant', variant);
  await win.selectOption('#n-every', '0');
  await win.click('#newForm button[value=ok]');
  await until(async () => task(name), 5000, name + ' saved');
}
const reading = name => until(async () => { const t = task(name); return t?.last?.avail && t.last.price != null && t.last; }, 25000, name + ' reading');

test('each retailer description is complete and matches its own addresses only', () => {
  const ids = new Set();
  for (const r of R.RETAILERS) {
    assert.ok(r.id && r.name && !ids.has(r.id), 'unique id ' + r.id); ids.add(r.id);
    assert.ok(r.shopify || r.state || r.sel, r.id + ' has a data source');
    assert.ok(r.minEvery >= 15, r.id + ' minimum interval');
    for (const h of r.hosts) { assert.equal(R.retailerFor('https://www.' + h + '/p/1').id, r.id); assert.equal(R.retailerFor('https://evil-' + h + '.example/p/1').id, 'generic', 'no look-alike match'); }
  }
  assert.equal(R.retailerFor('https://www.pokemoncenter.com/product/1').strict, true);
  assert.equal(R.retailerFor('https://anything.example/products/x', 'shopify').id, 'shopify');
  assert.equal(R.retailerFor('not a url').id, 'generic');
});

test('Pokémon Center: name, price, SKU and stock from the page data; strict limits shown', async () => {
  await add('PC', 'https://www.pokemoncenter.com/product/701-03995/pikachu-plush');
  const p = await reading('PC');
  assert.equal(p.name, 'Pikachu Plush'); assert.equal(p.price, 49.99); assert.equal(p.avail, 'out'); assert.equal(p.sku, '701-03995'); assert.equal(p.via, 'pokemoncenter');
});

test('Target, Walmart, Best Buy, GameStop: dedicated readers find price, stock and SKU', async () => {
  await add('TG', 'https://www.target.com/p/booster-bundle/-/A-88897654');
  await add('WM', 'https://www.walmart.com/ip/elite-trainer-box/5551234');
  await add('BB', 'https://www.bestbuy.com/site/collector-tin/6543210.p');
  await add('GS', 'https://www.gamestop.com/toys-games/trading-cards/products/battle-deck/11223344.html');
  const want = { TG: ['Scarlet Booster Bundle', 26.99, '88897654', 'target'], WM: ['Elite Trainer Box', 59.97, '5551234', 'walmart'], BB: ['Collector Tin', 19.99, '6543210', 'bestbuy'], GS: ['Battle Deck', 14.99, '11223344', 'gamestop'] };
  for (const [n, [name, price, sku, via]] of Object.entries(want)) {
    const p = await reading(n);
    assert.equal(p.name, name, n); assert.equal(p.price, price, n); assert.equal(p.sku, sku, n); assert.equal(p.avail, 'out', n); assert.equal(p.via, via, n);
  }
});

test('Shopify store: detected from the page, variants with SKUs and availability from the product JSON', async () => {
  await add('SH', 'https://www.toyshop-sim.com/products/pika-hoodie', 'M');
  const p = await until(async () => { const t = task('SH'); return t?.last?.via === 'shopify' && t.last; }, 25000, 'shopify reading');
  assert.equal(p.name, 'Pika Hoodie'); assert.equal(p.price, 45); assert.equal(p.avail, 'out');
  assert.deepEqual(p.sizes.map(s => [s.v, s.in]), [['S', false], ['M', false], ['L', false]]);
  assert.equal(task('SH').hint, 'shopify');
});

test('inventory change: restock is detected on every retailer and notified once each', async () => {
  S.state.inStock = true;
  for (const n of ['PC', 'TG', 'WM', 'BB', 'GS', 'SH']) await win.evaluate(n => { const t = [...document.querySelectorAll('#dashMon tr.row')].find(r => r.querySelector('td:nth-child(2) > b')?.textContent === n); t.querySelector('[data-r=re]').click(); }, n);
  for (const n of ['PC', 'TG', 'WM', 'BB', 'GS', 'SH']) await until(async () => task(n)?.last?.avail === 'in', 25000, n + ' in stock');
  const notes = await win.evaluate(() => JSON.parse(localStorage.getItem('msmNotes') || '[]'));
  for (const n of ['PC', 'TG', 'WM', 'BB', 'GS', 'SH']) assert.equal(notes.filter(x => x.task === n && x.kind === 'stock').length, 1, n + ' one restock notification');
  assert.deepEqual(task('SH').last.sizes.map(s => s.in), [false, true, true]);
  assert.match(notes.find(x => x.task === 'SH').text, /M is available|in stock/i);
});

test('changed layout: the generic reader stands in and the integration is flagged', async () => {
  S.state.layout = 'changed'; S.state.price = 44.99;
  await win.evaluate(() => { const t = [...document.querySelectorAll('#dashMon tr.row')].find(r => r.querySelector('td:nth-child(2) > b')?.textContent === 'PC'); t.querySelector('[data-r=re]').click(); });
  await until(async () => task('PC')?.last?.price === 44.99, 25000, 'fallback reading');
  const notes = await win.evaluate(() => JSON.parse(localStorage.getItem('msmNotes') || '[]'));
  assert.ok(notes.some(n => n.kind === 'integration' && /layout may have changed/.test(n.text)), 'flagged');
  await win.click('#nav [data-page=settings]'); // integration health lives in Settings → Retailers
  if (!(await win.locator('#rsBox').evaluate(d => d.open))) await win.click('#rsBox > summary'); // under Advanced, collapsed by default
  await until(async () => /Layout changed/.test(await win.locator('#rsRows').innerText()), 5000, 'health shown');
  assert.match(await win.locator('#rsRows').innerText(), /Best Buy[\s\S]*?Working/);
  S.state.layout = 'normal';
});

test('retailer settings: minimum interval and compatibility are shown and enforced', async () => {
  await win.click('#nav [data-page=settings]');
  if (!(await win.locator('#rsBox').evaluate(d => d.open))) await win.click('#rsBox > summary'); // under Advanced, collapsed by default
  const row = win.locator('#rsRows tr', { hasText: 'Pokémon Center' });
  assert.match(await row.innerText(), /1m \(default\)[\s\S]*limits sessions per shopper \(about 2\)[\s\S]*never blocks/);
  await win.click('#nav [data-page=tasks]');
  await win.locator('#dashMon tr.row', { hasText: 'PC' }).locator('td').nth(1).click();
  assert.match(await win.locator('#histDlg').innerText(), /Pokémon Center integration.*site restriction: Pokémon Center allows about 2 sessions per shopper \(\d running now; the app warns above that\) · checks at least every 1m/);
  await win.click('#histDlg button[value=ok]');
  await win.click('#newTask'); await win.fill('#n-url', 'https://www.bestbuy.com/site/x/1.p');
  assert.match(await win.locator('#n-compat').innerText(), /Best Buy integration/);
  await win.fill('#n-url', 'javascript:alert(1)');
  assert.match(await win.locator('#n-compat').innerText(), /starts with http/);
  await win.click('#newForm button[value=ok]');
  assert.match(await win.locator('#newMsg').innerText(), /isn't a web address/);
  await win.click('#newForm button[value=cancel]');
});

test('Pokémon Center: no hard task count; a 3rd running task is saved and runs, with a site-restriction warning', async () => {
  await win.click('#nav [data-page=tasks]');
  await add('PC2', 'https://www.pokemoncenter.com/product/2');
  await add('PC3', 'https://www.pokemoncenter.com/product/3');
  assert.equal(saved().tasks.filter(t => /pokemoncenter/.test(t.url)).length, 3, 'all three saved');
  await until(async () => win.evaluate(id => !!document.querySelector(`#pane-${id} webview`), task('PC3').id), 8000, 'PC3 running');
  await until(async () => (await win.evaluate(() => JSON.parse(localStorage.getItem('msmNotes') || '[]'))).some(n => /3 Pokémon Center tasks are running at once[\s\S]*limits sessions per shopper[\s\S]*doesn't change the site's rules/.test(n.text)), 5000, 'warning');
  await win.click('#nav [data-page=dashboard]');
  assert.match(await win.locator('#strictNote').innerText(), /App limit: \d+ of 16 browsers open[\s\S]*Site restrictions: Pokémon Center 3 running, the site allows about 2 per shopper \(over/);
  // New-task form shows the site restriction, and the send dialog warns, but neither blocks
  await win.click('#newTask'); await win.fill('#n-url', 'https://www.pokemoncenter.com/product/4');
  assert.match(await win.locator('#n-compat').innerText(), /allows about 2 sessions per shopper \(3 running now/);
  await win.click('#newForm button[value=cancel]');
});
