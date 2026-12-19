// 3.0 workflows in the real app: website setup and manual intervention, crash recovery, network interruption,
// notifications, diagnostics and safe saving.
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
const notes = () => win.evaluate(() => JSON.parse(localStorage.getItem('msmNotes') || '[]'));
const row = name => win.locator('#dashMon tr.row').filter({ has: win.locator('td:nth-child(2) > b', { hasText: new RegExp('^' + name + '$') }) });
const status = async name => (await row(name).innerText()).replace(/\s+/g, ' ');
const inPage = (name, js) => win.evaluate(([id, js]) => document.querySelector(`#pane-${id} webview`).executeJavaScript(js), [task(name).id, js]);

async function launch() {
  app = await _electron.launch({ executablePath: require('electron'), args: [path.join(__dirname, '..', 'main.js'), ...flags, '--proxy-bypass-list=127.0.0.1'], env: { ...process.env, MSM_ENGINE: 'electron', MSM_LOCAL_UI: '1', MSM_USER_DATA: dataDir } });
  win = await app.firstWindow();
  win.on('dialog', d => d.accept());
  await win.waitForSelector('#sTotal'); await win.waitForFunction(() => window.msmDebug && window.msmDiag); // the UI script has started
}
test.before(async () => {
  S = await shop.start();
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'msm-v3-'));
  await launch();
  await win.evaluate(() => { const c = document.getElementById('optOpen'); c.checked = false; c.dispatchEvent(new Event('change')); });
});
test.after(async () => { await app?.close().catch(() => {}); S?.close(); fs.rmSync(dataDir, { recursive: true, force: true }); });

async function add(name, url, o = {}) {
  await win.click('#newTask');
  await win.fill('#n-url', url); await win.fill('#n-name', name);
  await win.selectOption('#n-every', o.every || '0');
  if (o.assist) { await win.click('#n-more summary'); await win.selectOption('#n-mode', 'assist'); }
  await win.click('#newForm button[value=ok]');
  if (o.assist) { await win.waitForSelector('#asDlg[open]'); await win.check('#asCookies'); await win.click('#asForm .primary'); }
  await until(async () => task(name), 5000, name + ' saved');
  await win.click('#nav [data-page=tasks]');
}

test('sign-in needed: the task holds, you sign in yourself, it notices and Resume carries on', async () => {
  await add('Members', S.url + '/product/members');
  await until(async () => /Paused for you: the site wants you to sign in/.test(await status('Members')), 20000, 'held for sign-in');
  assert.ok((await notes()).some(n => n.task === 'Members' && /Sign in needed/.test(n.text)));
  await inPage('Members', "document.querySelector('form').submit()"); // you signing in
  await until(async () => /Step cleared: press Resume/.test(await status('Members')), 20000, 'noticed');
  await row('Members').locator('[data-r=unhold]').click();
  await until(async () => task('Members').last?.price === 30, 20000, 'reading after sign-in');
});

test('age gate: held until you confirm it yourself; the app never clicks it', async () => {
  await add('Wine', S.url + '/product/wine');
  await until(async () => /Paused for you: the site asks you to confirm your age/.test(await status('Wine')), 20000, 'held for age');
  await new Promise(r => setTimeout(r, 6000));
  assert.equal(await inPage('Wine', "!!document.getElementById('agegate')"), true, 'gate left for you');
  await inPage('Wine', "document.getElementById('yes').click()");
  await until(async () => /Step cleared/.test(await status('Wine')), 15000, 'noticed without a reload');
  const iv = await win.evaluate(() => JSON.parse(localStorage.getItem('msmIvh')));
  assert.ok(iv.some(x => x.task === 'Wine' && x.kind === 'gate' && x.cleared));
  await row('Wine').locator('[data-r=unhold]').click();
  assert.ok((await win.evaluate(() => JSON.parse(localStorage.getItem('msmIvh')))).some(x => x.task === 'Wine' && x.done), 'resume recorded');
});

test('terms at checkout are flagged and never ticked', async () => {
  await add('Terms', S.url + '/checkout/terms');
  await until(async () => (await notes()).some(n => n.task === 'Terms' && /terms or conditions to accept/.test(n.text)), 20000, 'flagged');
  assert.equal(await inPage('Terms', "document.getElementById('tos').checked"), false);
});

test('cookie banners are declined, never accepted; your country is picked from Shopping preferences', async () => {
  await win.click('#nav [data-page=settings]');
  await win.fill('#rg-country', 'Canada'); await win.press('#rg-country', 'Tab');
  await add('Region', S.url + '/product/region');
  await until(async () => /Country: ca/.test(await inPage('Region', 'document.title')), 20000, 'country picked');
  await add('Cookies', S.url + '/product/cookies', { assist: true });
  await until(async () => (await inPage('Cookies', 'document.title')) === 'REJECTED', 20000, 'declined');
});

test('browser crash: the task reopens in the same profile and you are told', async () => {
  const wc = await win.evaluate(id => document.querySelector(`#pane-${id} webview`).getWebContentsId(), task('Region').id);
  await app.evaluate(({ webContents }, id) => webContents.fromId(id).forcefullyCrashRenderer(), wc);
  await until(async () => (await notes()).some(n => n.task === 'Region' && n.kind === 'crash'), 15000, 'crash notified');
  await until(async () => (await win.evaluate(() => window.msmDebug().counters.recovered)) >= 1, 15000, 'recovered');
  await until(async () => /On product page|Loaded|In stock/.test(await status('Region')), 20000, 'loaded again');
  const wc2 = await win.evaluate(id => document.querySelector(`#pane-${id} webview`).getWebContentsId(), task('Region').id);
  assert.notEqual(wc2, wc, 'a new browser');
});

test('network interruption: retries with backoff, one network notification, recovers when the site is back', async () => {
  await win.click('#nav [data-page=settings]'); await win.selectOption('#optRBase', '15');
  await add('Net', S.url + '/product/cap');
  await until(async () => task('Net').last?.price === 25.5, 20000, 'first reading');
  const port = new URL(S.url).port; S.close();
  await row('Net').locator('[data-r=re]').click();
  await until(async () => /retry 1\/8/.test(await status('Net')), 15000, 'retrying');
  assert.equal((await notes()).filter(n => n.task === 'Net' && n.kind === 'network').length, 1);
  S = await shop.start(+port);
  await until(async () => !/retry|refused/i.test(await status('Net')) && /Sold out/.test(await status('Net')), 40000, 'recovered');
});

test('notifications: unread badge, mark read, mute a task, kinds filter', async () => {
  await win.click('#nav [data-page=activity]');
  await until(async () => +(await win.locator('#unreadBadge').innerText()) > 0, 3000, 'unread badge');
  await win.selectOption('#noteKind', 'crash');
  await until(async () => { const x = await win.locator('#notes').innerText(); return /Browser crashed/.test(x) && !/Sign in needed/.test(x); }, 5000, 'filtered to crashes'); // the list redraws on its next frame
  await win.selectOption('#noteKind', '');
  await win.click('#notesRead');
  await until(async () => (await win.locator('#unreadBadge').innerText()) === '', 3000, 'badge cleared');
  // a muted task still records notifications, but doesn't deliver them
  await win.click('#nav [data-page=tasks]');
  await row('Net').locator('[data-r=edit]').click(); await win.check('#e-mute'); await win.click('#editForm button[value=ok]');
  const before = await win.evaluate(() => window.msmDebug().counters.delivered);
  await win.evaluate(() => { const c = document.getElementById('optSound'); c.checked = true; c.dispatchEvent(new Event('change')); });
  S.close(); await row('Net').locator('[data-r=re]').click();
  await until(async () => (await notes()).filter(n => n.task === 'Net' && n.kind === 'network').length === 2, 15000, 'recorded');
  assert.equal(await win.evaluate(() => window.msmDebug().counters.delivered), before, 'not delivered');
  S = await shop.start(+new URL(S.url).port);
});

test('dashboard: totals, paused, attention, availability changes and health', async () => {
  await win.click('#nav [data-page=tasks]');
  await row('Terms').locator('[data-r=pause]').click();
  await win.click('#nav [data-page=dashboard]');
  await until(async () => +(await win.locator('#sPaused').innerText()) === 1, 5000, 'paused count');
  assert.equal(+(await win.locator('#sTotal').innerText()), saved().tasks.length);
  assert.match(await win.locator('#health').innerText(), /error|Direct connection/);
  assert.match(await win.locator('#health').innerText(), /\d+ checks? this session/);
  assert.equal(await win.locator('#subnav [data-page=stats], #page-stats, #page-alerts, #clock').count(), 0, 'Analytics, Drop alerts and the clock are gone');
});

test('diagnostics: debug trace, and an exported report without secrets', async () => {
  await win.click('#nav [data-page=settings]');
  if (!(await win.locator('#diagBox').evaluate(d => d.open))) await win.click('#diagBox > summary'); // Diagnostics is collapsed by default
  await win.check('#optDebug');
  await add('Secret', S.url + '/product/cap?token=abc123secret&email=me@example.com');
  await until(async () => task('Secret').last, 20000, 'loaded');
  await row('Secret').locator('td').nth(1).click(); await win.click('#histTech summary');
  assert.match(await win.locator('#histTechBody').innerText(), /load start/);
  await win.click('#histDlg button[value=ok]');
  const rep = JSON.stringify(await win.evaluate(() => window.msmDiag()));
  for (const bad of ['abc123secret', 'me@example.com', 's3cret', '"hash"']) assert.ok(!rep.includes(bad), 'report leaks ' + bad);
  assert.match(rep, /token=\[removed\]/);
  assert.match(rep, /"interventions":\[\{/);
});

test('queue-to-cart: a received link waits in the queue, finds the product, Add to cart is your click', async () => {
  await add('QueueBox', S.url + '/product/cap');
  const url = S.url + '/queue/drop';
  // This link's address has no product words, so the task's own Assisted keywords (kept when a link arrives) drive the finder.
  await win.evaluate(([id, url]) => window.msmArmLink(id, url, 'elite trainer box'), [task('QueueBox').id, url]);
  await until(async () => /In queue/.test(await status('QueueBox')), 20000, 'standing in the queue');
  const armed = task('QueueBox');
  assert.equal(armed.mode, 'assist'); assert.equal(armed.as.target, url); assert.match(armed.as.keywords, /elite trainer box/);
  await until(async () => /Ready to add to cart/.test(await status('QueueBox')), 30000, 'through the queue, product found');
  assert.ok((await notes()).some(n => n.task === 'QueueBox' && /Through the queue/.test(n.text)));
  await row('QueueBox').locator('[data-r=cart]').click(); // your click, in the app
  await until(async () => /In cart/.test(await status('QueueBox')), 20000, 'in cart after your click');
});

test('version status: app + screen versions and history are shown, offline never claims latest', async () => {
  const v = await win.evaluate(() => window.msmVersion());
  assert.equal(v.renderer, '3.5.0');
  assert.match(await win.locator('#ver').innerText(), /Screen 3\.5\.0/);
  await win.click('#nav [data-page=settings]');
  if (!(await win.locator('#verBox').evaluate(d => d.open))) await win.click('#verBox > summary'); // version history is collapsed by default
  assert.match(await win.locator('#verHistory').innerText(), /3\.2\.3/);
  assert.match(await win.locator('#verNow').innerText(), /screen 3\.4\.2/);
});

test('safe saving: a burst of save(true) is one synchronous flush, and a save the shell cannot store is not marked clean and is retried', async () => {
  // Coalescing: twenty critical saves in one tick (an alert for every follower) become one synchronous write.
  const s0 = await win.evaluate(() => window.msmSaveState().sync);
  await win.evaluate(() => { for (let i = 0; i < 20; i++) window.msmSave(true); });
  await until(async () => (await win.evaluate(() => window.msmSaveState())).dirty === false, 5000, 'burst flushed');
  const flushes = (await win.evaluate(() => window.msmSaveState().sync)) - s0;
  assert.ok(flushes >= 1 && flushes <= 2, `one synchronous flush for the whole burst of 20 (saw ${flushes}; an unrelated save may add one)`);
  // Failure: the shell cannot write (the temp file path is a directory), so writeStore answers false.
  const tmp = path.join(dataDir, 'tasks.json.tmp');
  fs.mkdirSync(tmp);
  await win.evaluate(() => window.msmSave(true));
  await until(async () => (await win.evaluate(() => window.msmSaveState())).fails >= 1, 5000, 'the failed save is noticed');
  assert.equal((await win.evaluate(() => window.msmSaveState())).dirty, true, 'a save that did not land is never marked clean');
  fs.rmdirSync(tmp); // the disk problem goes away
  await until(async () => { const s = await win.evaluate(() => window.msmSaveState()); return !s.dirty && s.fails === 0; }, 20000, 'retried and saved');
  assert.ok(!fs.existsSync(tmp), 'no half-written file left behind');
});

test('safe saving: a damaged task file is recovered from the last good copy on restart', async () => {
  const n = saved().tasks.length;
  await app.close();
  assert.ok(fs.existsSync(path.join(dataDir, 'tasks.json.bak')), 'backup kept');
  assert.ok(!fs.existsSync(path.join(dataDir, 'tasks.json.tmp')), 'no half-written file');
  fs.writeFileSync(path.join(dataDir, 'tasks.json'), '{"tasks":[{"id":"x", "na'); // as if the power went out mid-write
  const t0 = Date.now(); await launch(); const startMs = Date.now() - t0;
  await until(async () => (await win.evaluate(() => document.getElementById('sTotal').textContent)) >= String(n - 1), 10000, 'tasks back');
  assert.ok(+(await win.locator('#sTotal').innerText()) >= n - 1, 'tasks recovered');
  console.log(`# startup with ${n} tasks: ${startMs} ms to first window`);
});

test('with "close a paused task\'s browser" off, a paused task\'s browser is opened again at startup (and it still does not refresh)', async () => {
  await win.click('#nav [data-page=tasks]');
  await add('PausedOpen', S.url + '/product/cap');
  const id = task('PausedOpen').id;
  await win.evaluate(() => { const c = document.getElementById('optFreePaused'); c.checked = false; c.dispatchEvent(new Event('change')); });
  await row('PausedOpen').locator('[data-r=pause]').click();
  await until(async () => task('PausedOpen').paused === true && saved().opts.freePaused === false, 5000, 'paused and the setting saved');
  await app.close(); await launch();
  // Every saved task on this one test site reopens through per-site pacing (2 at once, a 3-3.9 s gap between starts), and
  // this task is last in line: allow for the loads queued ahead of it instead of a flat 20 s (which ran out with ~8 ahead).
  const ahead = await win.evaluate(() => window.msmDebug().queued.length);
  await until(async () => win.evaluate(id => !!document.querySelector(`#pane-${id} webview`), id), 20000 + ahead * 4000, 'the paused task has its browser at startup');
  await win.click('#nav [data-page=tasks]');
  assert.match(await status('PausedOpen'), /Paused/);
  // With the default setting back on, a paused task stays closed at startup.
  await win.evaluate(() => { const c = document.getElementById('optFreePaused'); c.checked = true; c.dispatchEvent(new Event('change')); });
  await until(async () => saved().opts.freePaused === true, 5000, 'default restored');
  await app.close(); await launch();
  await win.click('#nav [data-page=tasks]');
  await new Promise(r => setTimeout(r, 3000));
  assert.equal(await win.evaluate(id => !!document.querySelector(`#pane-${id} webview`), id), false, 'closed again at startup with the setting on');
  assert.match(await status('PausedOpen'), /Paused \(browser closed\)/);
});
