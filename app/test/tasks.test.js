// Task management: saved tasks vs open browsers, the "Browsers open at once" limit, paused tasks giving back their
// browser, sessions kept across that, any number of saved tasks, and Replace with Undo. Runs in the real app.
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
const until = async (fn, ms = 20000, what = 'condition') => {
  const end = Date.now() + ms;
  for (;;) { const v = await fn().catch(() => null); if (v) return v; if (Date.now() > end) throw new Error('timed out waiting for ' + what); await new Promise(r => setTimeout(r, 300)); }
};
const saved = () => { for (let i = 0; ; i++) { try { return JSON.parse(fs.readFileSync(path.join(dataDir, 'tasks.json'), 'utf8')); } catch (e) { if (i > 50) throw e; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20); } } };
const task = name => saved().tasks.find(t => t.name === name);
const row = name => win.locator('#dashMon tr.row').filter({ has: win.locator('td:nth-child(2) > b', { hasText: new RegExp('^' + name.replace(/[()]/g, '\\$&') + '$') }) });
const status = async name => (await row(name).innerText()).replace(/\s+/g, ' ');
const hasBrowser = name => win.evaluate(id => !!document.querySelector(`#pane-${id} webview`), task(name).id);
const browsers = () => win.evaluate(() => document.querySelectorAll('#panes webview').length);
const inPage = (name, js) => win.evaluate(([id, js]) => document.querySelector(`#pane-${id} webview`).executeJavaScript(js), [task(name).id, js]);
const setOpt = (id, v) => win.evaluate(([id, v]) => { const e = document.getElementById(id); if (e.type === 'checkbox') e.checked = v; else e.value = v; e.dispatchEvent(new Event('change')); }, [id, v]);

test.before(async () => {
  S = await shop.start();
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'msm-tasks-'));
  app = await _electron.launch({ executablePath: require('electron'), args: [path.join(__dirname, '..', 'main.js'), ...flags, '--proxy-bypass-list=127.0.0.1'], env: { ...process.env, MSM_ENGINE: 'electron', MSM_LOCAL_UI: '1', MSM_USER_DATA: dataDir } });
  win = await app.firstWindow();
  win.on('dialog', d => d.accept());
  await win.waitForSelector('#sTotal'); await win.waitForFunction(() => window.msmDebug && window.msmDiag);
  await setOpt('optOpen', false);
  await win.click('#nav [data-page=tasks]');
});
test.after(async () => { await app?.close().catch(() => {}); S?.close(); fs.rmSync(dataDir, { recursive: true, force: true }); });

async function add(name, url, o = {}) {
  await win.click('#newTask');
  await win.fill('#n-url', url); await win.fill('#n-name', name);
  await win.selectOption('#n-every', '0');
  if (o.prio) await win.selectOption('#n-prio', o.prio);
  if (o.qty) { await win.click('#n-more summary'); await win.fill('#n-qty', String(o.qty)); }
  await win.click('#newForm button[value=ok]');
  await until(async () => o.qty ? saved().tasks.filter(t => t.name.startsWith(name)).length === o.qty : task(name), 8000, name + ' saved');
}

test('the "Browsers open at once" setting drives the scheduler: tasks over it are saved and wait with no browser', async () => {
  await win.click('#nav [data-page=settings]');
  assert.equal(await win.inputValue('#optMaxRun'), '16', 'default');
  await setOpt('optMaxRun', '2');
  await win.click('#nav [data-page=tasks]');
  await add('A', S.url + '/product/cap'); await add('B', S.url + '/product/hoodie'); await add('C', S.url + '/product/wine');
  await until(async () => /Saved: waiting for a free browser \(app limit 2\)/i.test(await status('C')), 8000, 'C waits');
  assert.equal(await browsers(), 2);
  assert.equal(await hasBrowser('C'), false);
  assert.match(await win.locator('#strictNote').innerText(), /App limit: 2 of 2 browsers open, 1 saved task waiting/);
});

test('pausing closes the browser and frees its place; resume waits for a free one', async () => {
  await row('A').locator('[data-r=pause]').click();
  await until(async () => !(await hasBrowser('A')) && await hasBrowser('C'), 8000, 'A closed, C started');
  assert.match(await status('A'), /Paused \(browser closed\)/i);
  assert.equal(await browsers(), 2);
  await row('A').locator('[data-r=resume]').click();
  await until(async () => /Saved: waiting for a free browser/i.test(await status('A')), 5000, 'A waits on resume');
  assert.equal(await browsers(), 2);
  await win.click('#nav [data-page=settings]'); await setOpt('optMaxRun', '3'); await win.click('#nav [data-page=tasks]');
  await until(async () => await hasBrowser('A'), 8000, 'A starts when the limit rises');
  // Lowering the limit closes browsers that aren't busy with you; B (in-stock alert waiting) and C (age check held) stay open
  await setOpt('optMaxRun', '1');
  await until(async () => /Saved: waiting/i.test(await status('A')), 8000, 'lowering the limit closes idle browsers');
  assert.equal(await browsers(), 2);
  const open = (await win.evaluate(() => window.msmDebug())).open;
  assert.deepEqual(open.map(o => o.name), ['B', 'C']); assert.ok(open.every(o => o.need || o.hold), 'only busy ones kept');
  await setOpt('optMaxRun', '16');
  await until(async () => (await browsers()) === 3, 8000, 'all three running again');
});

test('a session survives the browser being closed by pause (same profile on resume)', async () => {
  await until(async () => (await inPage('B', 'document.readyState')) === 'complete', 10000, 'B loaded');
  await inPage('B', "document.cookie = 'kept=yes; max-age=3600; path=/'");
  await row('B').locator('[data-r=pause]').click();
  await until(async () => !(await hasBrowser('B')), 5000, 'B closed');
  await row('B').locator('[data-r=resume]').click();
  await until(async () => await hasBrowser('B'), 5000, 'B reopened');
  await until(async () => /kept=yes/.test(await inPage('B', 'document.cookie')), 10000, 'cookie still there');
  // With the setting off, pause keeps the browser open
  await win.click('#nav [data-page=settings]'); await setOpt('optFreePaused', false); await win.click('#nav [data-page=tasks]');
  await row('B').locator('[data-r=pause]').click();
  await new Promise(r => setTimeout(r, 800));
  assert.equal(await hasBrowser('B'), true);
  await row('B').locator('[data-r=resume]').click();
  await setOpt('optFreePaused', true);
});

test('any number of saved tasks: 30 are saved, only the limit run, the rest start as places free', async () => {
  await win.click('#nav [data-page=settings]'); await setOpt('optMaxRun', '4'); await win.click('#nav [data-page=tasks]');
  await add('Many', S.url + '/product/cap', { qty: 30 });
  assert.equal(await win.getAttribute('#n-qty', 'max'), '200'); // copies cap matches the 200-browser limit
  assert.equal(saved().tasks.length, 33);
  await until(async () => (await browsers()) === 4, 8000, '4 open');
  const waiting = await win.evaluate(() => [...document.querySelectorAll('#dashMon tr.row')].filter(r => /Saved: waiting/i.test(r.innerText)).length);
  assert.ok(waiting >= 29, 'the rest wait: ' + waiting);
  assert.equal(await win.isDisabled('#newTask'), false, 'never blocks creating');
  // delete the extras with bulk delete; places free up and nothing is left behind
  await win.evaluate(() => { document.querySelectorAll('#dashMon tr.row').forEach(r => { if (/^Many /.test(r.querySelector('td:nth-child(2) > b')?.textContent || '')) { const c = r.querySelector('[data-sel]'); c.checked = true; c.dispatchEvent(new Event('change', { bubbles: true })); } }); });
  await win.click('[data-bulk=delete]');
  await until(async () => saved().tasks.length === 3, 5000, 'deleted');
  await until(async () => (await browsers()) === 3, 8000, 'A, B, C running');
  const dbg = await win.evaluate(() => window.msmDebug());
  assert.equal(dbg.queued.filter(n => /^Many/.test(n)).length + dbg.loading.filter(n => /^Many/.test(n)).length, 0, 'no stale queue entries');
  await win.click('#nav [data-page=settings]'); await setOpt('optMaxRun', '16'); await win.click('#nav [data-page=tasks]');
});

test('Replace keeps the task\'s settings, cleans up the old one, and can be undone', async () => {
  // give C settings worth keeping
  const id = task('C').id;
  await row('C').locator('td').nth(1).click();
  await win.click('#h-edit');
  await win.selectOption('#e-prio', 'high'); await win.fill('#e-group', 'Drops');
  if (!(await win.locator('#e-more').evaluate(d => d.open))) await win.click('#e-more > summary'); // "More alert conditions"
  await win.fill('#m-below', '11'); await win.check('#e-mute');
  await win.click('#editForm button[value=ok]');
  await until(async () => task('C').prio === 'high' && task('C').group === 'Drops', 5000, 'C edited');
  const before = saved().tasks.map(t => t.name);
  await row('C').locator('td').nth(1).click();
  await win.click('#h-replace');
  await win.waitForSelector('#newDlg[open]');
  assert.equal(await win.inputValue('#n-replace'), id);
  assert.equal(await win.inputValue('#n-prio'), 'high');
  assert.equal(await win.inputValue('#n-group'), 'Drops');
  assert.match(await win.locator('#newMsg').innerText(), /will be stopped and deleted[\s\S]*Undo/);
  assert.equal(await win.locator('#newForm button[value=ok]').innerText(), 'Replace task');
  await win.fill('#n-url', S.url + '/product/region'); await win.fill('#n-name', 'C2');
  await win.click('#newForm button[value=ok]');
  await until(async () => task('C2') && !task('C'), 5000, 'replaced');
  const n = task('C2');
  assert.equal(n.prio, 'high'); assert.equal(n.group, 'Drops'); assert.equal(n.mon.below, 11); assert.equal(n.mute, true);
  assert.equal(saved().tasks.map(t => t.name).indexOf('C2'), before.indexOf('C'), 'same place in the list');
  assert.equal(await win.evaluate(id => !!document.getElementById('pane-' + id), id), false, 'old browser and panel gone');
  await until(async () => await hasBrowser('C2'), 8000, 'replacement running');
  assert.match(await win.locator('#toastText').innerText(), /Replaced C/);
  await win.click('#toastBtn');
  await until(async () => task('C') && !task('C2'), 5000, 'undone');
  assert.equal(task('C').id, id, 'the original task, same profile');
  await until(async () => await hasBrowser('C'), 8000, 'original running again');
  assert.equal(await browsers(), 3, 'no stale browsers');
});
