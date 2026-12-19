// Stability: shared checks for tasks on the same product, offline handling, profile reset detection and browser
// configuration change tracking. Runs in the real app against the local test shop.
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
const row = name => win.locator('#dashMon tr.row').filter({ has: win.locator('td:nth-child(2) > b', { hasText: new RegExp('^' + name + '$') }) });
const status = async name => (await row(name).innerText()).replace(/\s+/g, ' ');
const inPage = (name, js) => win.evaluate(([id, js]) => document.querySelector(`#pane-${id} webview`).executeJavaScript(js), [task(name).id, js]);
const notes = () => win.evaluate(() => JSON.parse(localStorage.getItem('msmNotes') || '[]'));
const hits = async () => (await (await fetch(S.url + '/hits')).json());

test.before(async () => {
  S = await shop.start();
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'msm-stab-'));
  app = await _electron.launch({ executablePath: require('electron'), args: [path.join(__dirname, '..', 'main.js'), ...flags, '--proxy-bypass-list=127.0.0.1'], env: { ...process.env, MSM_ENGINE: 'electron', MSM_LOCAL_UI: '1', MSM_USER_DATA: dataDir } });
  win = await app.firstWindow();
  win.on('dialog', d => d.accept());
  await win.waitForSelector('#sTotal'); await win.waitForFunction(() => window.msmDebug && window.msmDiag);
  await win.evaluate(() => { const c = document.getElementById('optOpen'); c.checked = false; c.dispatchEvent(new Event('change')); });
  await win.click('#nav [data-page=tasks]');
});
test.after(async () => { await app?.close().catch(() => {}); S?.close(); fs.rmSync(dataDir, { recursive: true, force: true }); });

async function add(name, url, every = '0', prio) {
  await win.click('#newTask');
  await win.fill('#n-url', url); await win.fill('#n-name', name);
  // The form keeps its last state: reset what earlier tests changed (Pace unchecks the alerts,
  // the template test sets a quantity, addAssist leaves the type on Assisted).
  await win.check('#n-stock'); await win.check('#n-drop');
  await win.evaluate(() => { document.getElementById('n-mode').value = 'manual'; document.getElementById('n-qty').value = '1'; });
  await win.selectOption('#n-every', every);
  if (prio) await win.selectOption('#n-prio', prio);
  await win.click('#newForm button[value=ok]');
  await until(async () => task(name), 5000, name + ' saved');
}

test('tasks on the same product share one check: one task loads the page, the others take its reading and alert', async () => {
  const hStart = (await hits())['/product/hoodie'] || 0;
  await add('Lead', S.url + '/product/hoodie', '15', 'high'); await add('F1', S.url + '/product/hoodie', '15'); await add('F2', S.url + '/product/hoodie', '15');
  await until(async () => ['Lead', 'F1', 'F2'].every(n => task(n).last?.price === 59), 15000, 'first readings');
  const lead = name => win.evaluate(n => { const d = window.msmDebug(); return [...d.open, ...d.shared].find(o => o.name === n)?.lead; }, name);
  // Startup coalescing: duplicates defer behind the leader — no browser, no extra main-frame request.
  const dbg0 = await win.evaluate(() => window.msmDebug());
  assert.deepEqual(dbg0.shared.map(x => x.name).sort(), ['F1', 'F2'], 'followers deferred, browsers closed');
  assert.ok(!dbg0.open.some(o => o.name === 'F1' || o.name === 'F2'), 'followers have no open browser');
  assert.ok(((await hits())['/product/hoodie'] || 0) - hStart <= 2, 'duplicate tasks made fewer main-frame requests (leader only)');
  await until(async () => (await lead('F1')) === 'Lead' && (await lead('F2')) === 'Lead' && (await lead('Lead')) === '', 5000, 'followers');
  const h0 = (await hits())['/product/hoodie'] || 0;
  await fetch(S.url + '/set?plainPrice=$49.00');
  await until(async () => task('F1').last?.price === 49 && task('F2').last?.price === 49, 45000, 'followers got the new price');
  const used = ((await hits())['/product/hoodie'] || 0) - h0;
  assert.ok(used <= 3, `only the leader loads the page (${used} loads)`);
  await until(async () => (await win.evaluate(() => window.msmDebug().counters.shared)) >= 2, 30000, 'followers skipped their own loads');
  const used2 = ((await hits())['/product/hoodie'] || 0) - h0;
  assert.ok(used2 <= 5, `followers still don't load the page (${used2} loads in about a minute, the leader's only)`);
  const n = await notes();
  for (const name of ['Lead', 'F1', 'F2']) assert.ok(n.some(x => x.task === name && /drop|49/i.test(x.text)), name + ' alerted');
  // details explain it
  await row('F1').locator('td').nth(1).click(); await win.click('#histTech summary');
  assert.match(await win.locator('#histTechBody').innerText(), /Checked by Lead \(same product\)/);
  await win.click('#histDlg button[value=ok]');
  // pausing the leader hands the checks to the next task
  await row('Lead').locator('[data-r=pause]').click();
  await until(async () => (await lead('F2')) === 'F1', 5000, 'F1 leads now');
  await fetch(S.url + '/set?plainPrice=$45.00');
  await until(async () => task('F2').last?.price === 45, 45000, 'F2 reading from F1');
  // switched off: every task checks for itself
  await win.evaluate(() => { const c = document.getElementById('optShare'); c.checked = false; c.dispatchEvent(new Event('change')); });
  await until(async () => (await lead('F2')) === '', 5000, 'independent again');
  await win.evaluate(() => { const c = document.getElementById('optShare'); c.checked = true; c.dispatchEvent(new Event('change')); });
  await fetch(S.url + '/set?plainPrice=$59.00'); // leave the shop as found: later tests expect the $59.00 hoodie
  for (const n of ['Lead', 'F1', 'F2']) await win.check(`[data-sel="${task(n).id}"]`);
  await win.click('[data-bulk=delete]');
  await until(async () => !task('F1'), 5000, 'cleaned up');
});

test('offline: failures wait without using retries, and load again when the connection is back', async () => {
  await add('Down', 'http://127.0.0.1:1/');
  await until(async () => /retry 1\//i.test(await status('Down')), 15000, 'normal retry while online');
  await win.evaluate(() => window.dispatchEvent(new Event('offline')));
  assert.equal(await win.evaluate(() => window.msmDebug().counters.offline), true);
  await row('Down').locator('[data-r=re]').click(); // fails again while offline
  await new Promise(r => setTimeout(r, 2500));
  assert.doesNotMatch(await status('Down'), /retry \d+\//i, 'no retry booked while offline');
  assert.ok((await notes()).some(n => /went offline/.test(n.text)));
  await win.evaluate(() => window.dispatchEvent(new Event('online')));
  await until(async () => /retry 1\//i.test(await status('Down')), 15000, 'loads again when back online');
  assert.ok((await notes()).some(n => /Back online/.test(n.text)));
  await win.check(`[data-sel="${task('Down').id}"]`); await win.click('[data-bulk=delete]');
});

const nextCheck = async name => { // the task's details: "Next check"
  await row(name).locator('td').nth(1).click(); await win.waitForSelector('#histDlg[open]');
  const x = await win.locator('#histDlg').innerText(); await win.click('#histDlg button[value=ok]'); return x;
};
test('a rate limit on one task pauses the other tasks on that site; a normal load or Clear cool-down lets them carry on', async () => {
  await add('Calm', S.url + '/product/hoodie', '15');
  await until(async () => task('Calm').last?.price != null, 15000, 'first reading');
  await fetch(S.url + '/set?rateFails=1');
  await add('Limited', S.url + '/product/busy');
  await until(async () => /Rate limited by the site: retry 1\/\d+ in 5m/.test(await status('Limited')), 15000, 'rate limited');
  const hostNow = async () => (await win.evaluate(() => window.msmDebug().hosts))['127.0.0.1'];
  let h = await hostNow();
  assert.ok(h && h.blocks === 1 && h.left > 250, 'host cool-down started: ' + JSON.stringify(h));
  assert.match(await nextCheck('Calm'), /After 127\.0\.0\.1 cools down/); // its row shows its stock alert, which comes first
  assert.ok((await win.evaluate(() => window.msmDiag())).log.some(l => /pausing it and 1 other on 127\.0\.0\.1/.test(l.text)), 'logged');
  // Calm checks every 15s, but not while its site is cooling down
  const h0 = (await hits())['/product/hoodie'];
  await new Promise(r => setTimeout(r, 20000));
  assert.equal((await hits())['/product/hoodie'], h0, "Calm didn't reload during the cool-down");
  // a refresh you ask for that loads normally ends the cool-down for everyone
  await row('Limited').locator('[data-r=re]').click();
  await until(async () => /\$10\.00/.test(await status('Limited')), 15000, 'recovered');
  assert.equal((await hostNow()).left, 0);
  await until(async () => !/cools down/.test(await nextCheck('Calm')), 5000, 'Calm no longer waiting');
  await until(async () => (await hits())['/product/hoodie'] > h0, 25000, 'Calm checks again');
  // blocked again right after: the next cool-down is longer, shows on the Dashboard, and Clear cool-down ends it
  await fetch(S.url + '/set?rateFails=1');
  await row('Limited').locator('[data-r=re]').click();
  await until(async () => (await hostNow()).blocks === 2, 15000, 'second block');
  assert.ok((await hostNow()).left > 500, 'longer the second time: ' + JSON.stringify(await hostNow()));
  await win.click('#nav [data-page=dashboard]');
  await until(async () => /127\.0\.0\.1 cooling down after a block, \d+m left/.test(await win.locator('#health').innerText()), 5000, 'dashboard shows it');
  await win.click('#health [data-hclear="127.0.0.1"]');
  await until(async () => (await hostNow()).left === 0, 5000, 'cleared');
  await win.click('#nav [data-page=tasks]');
  await until(async () => !/cools down/.test(await nextCheck('Calm')), 5000, 'Calm carries on');
  for (const n of ['Calm', 'Limited']) await win.check(`[data-sel="${task(n).id}"]`);
  await win.click('[data-bulk=delete]');
  await until(async () => !task('Calm') && !task('Limited'), 5000, 'cleaned up');
});

test('tasks on the same site take turns loading: two started together begin at least the site gap apart', async () => {
  await win.click('#nav [data-page=settings]');
  assert.equal(await win.inputValue('#optSiteConc'), '2'); assert.equal(await win.inputValue('#optSiteGap'), '3');
  await win.click('#nav [data-page=tasks]');
  await win.click('#newTask');
  await win.fill('#n-url', S.url + '/pace'); await win.fill('#n-name', 'Pace');
  await win.uncheck('#n-stock'); await win.uncheck('#n-drop'); // no alerts: same-product duplicates would share one check and only one would load
  await win.click('#n-more summary'); await win.fill('#n-qty', '2');
  await win.click('#newForm button[value=ok]');
  const times = async () => (await (await fetch(S.url + '/times')).json())['/pace'] || [];
  await until(async () => (await times()).length >= 2, 20000, 'both loaded');
  const [a, b] = await times();
  assert.ok(b - a >= 2800, `second load started ${b - a} ms after the first`);
  const ts = saved().tasks.filter(t => /^Pace/.test(t.name)); assert.equal(ts.length, 2);
  for (const t of ts) await win.check(`[data-sel="${t.id}"]`);
  await win.click('[data-bulk=delete]');
  await until(async () => !saved().tasks.some(t => /^Pace/.test(t.name)), 5000, 'cleaned up');
});

test('a profile that loses its cookies without being cleared is reported; clearing it yourself is not', async () => {
  await add('Acct', S.url + '/product/cap');
  await until(async () => (await inPage('Acct', 'document.readyState')) === 'complete', 10000, 'loaded');
  await inPage('Acct', `['a', 'b', 'c'].forEach(k => document.cookie = k + '=1; max-age=3600; path=/')`);
  await win.evaluate(() => window.msmHealth());
  await until(async () => task('Acct').ckMax === 3, 5000, 'cookies counted');
  const id = task('Acct').id;
  await app.evaluate(({ session }, id) => session.fromPartition('persist:task-' + id).clearStorageData({ storages: ['cookies'] }), id); // something outside the app wipes it
  await win.evaluate(() => window.msmHealth());
  await until(async () => (await notes()).some(n => n.task === 'Acct' && /Profile reset: its 3 cookies are gone/.test(n.text)), 5000, 'reset reported');
  // clearing it yourself (Profiles → Clear) is expected and not reported
  await inPage('Acct', `['a', 'b', 'c'].forEach(k => document.cookie = k + '=1; max-age=3600; path=/')`);
  await win.evaluate(() => window.msmHealth());
  await until(async () => task('Acct').ckMax === 3, 5000, 'counted again');
  await win.click('#nav [data-page=profiles]');
  await win.locator('#profRows tr', { hasText: 'Acct' }).locator('[data-r=wipe]').click();
  await new Promise(r => setTimeout(r, 1500));
  await win.evaluate(() => window.msmHealth());
  assert.equal((await notes()).filter(n => n.task === 'Acct' && /Profile reset/.test(n.text)).length, 1, 'no second report');
  await win.click('#nav [data-page=tasks]');
});

test('a change in what the browser presents is recorded and reported; the app never sets it', async () => {
  const id = task('Acct').id;
  await win.evaluate(id => window.msmCheckEnv(id), id);
  const ref = task('Acct').envRef; assert.ok(ref && /\| /.test(ref.k), 'recorded');
  // simulate a browser update (test only: a different user agent for this profile)
  const ua = await app.evaluate(({ session, webContents }, id) => { const s = session.fromPartition('persist:task-' + id); const old = s.getUserAgent(); const nu = old.replace(/Chrome\/\d+/, 'Chrome/999'); s.setUserAgent(nu); webContents.getAllWebContents().filter(w => w.session === s).forEach(w => w.setUserAgent(nu)); return old; }, id);
  await win.evaluate(id => document.querySelector(`#pane-${id} webview`).reload(), id);
  await until(async () => /Chrome\/999/.test(await inPage('Acct', 'navigator.userAgent')), 10000, 'new UA in page');
  await win.evaluate(id => window.msmCheckEnv(id), id);
  await until(async () => (await notes()).some(n => n.task === 'Acct' && /Browser configuration changed \(user agent:/.test(n.text)), 5000, 'change reported');
  assert.match(task('Acct').envRef.k, /Chrome\/999/, 'new configuration recorded');
  await app.evaluate(({ session, webContents }, [id, ua]) => { const s = session.fromPartition('persist:task-' + id); s.setUserAgent(ua); webContents.getAllWebContents().filter(w => w.session === s).forEach(w => w.setUserAgent(ua)); }, [id, ua]);
});

test('notifications have a Copy link button; the browser limit goes to 100 with a memory estimate', async () => {
  await win.click('#nav [data-page=activity]');
  const li = win.locator('#notes li', { hasText: 'Acct' }).first();
  const btn = li.locator('[data-ncopy]');
  assert.match(await btn.getAttribute('data-ncopy'), /\/product\/cap$/);
  await btn.click();
  await until(async () => (await btn.innerText()) === 'Copied', 3000, 'copied');
  assert.match(await app.evaluate(({ clipboard }) => clipboard.readText()), /\/product\/cap$/);
  assert.equal(await win.locator('#histDlg').isVisible(), false, 'copying does not open the task');
  await win.click('#nav [data-page=settings]');
  await win.selectOption('#optMaxRun', '100');
  assert.match(await win.locator('#maxRunMem').innerText(), /About [\d.]+ GB of memory with 100 open/);
  assert.equal(saved().opts.maxRun, 100);
  await win.selectOption('#optMaxRun', '16');
});

test('a template can preset how many tasks to make: choosing it and pressing Create makes them all', async () => {
  await win.click('#nav [data-page=tasks]');
  await win.click('#newTask');
  await win.click('#n-more summary'); await win.fill('#n-qty', '5'); await win.fill('#n-group', 'Drop');
  await win.fill('#n-tplname', 'Five'); await win.click('#n-savetpl');
  assert.equal(saved().opts.templates.find(x => x.name === 'Five').cfg.qty, 5);
  await win.click('#newForm button[value=cancel]');
  await win.click('#newTask');
  assert.equal(await win.inputValue('#n-qty'), '1', 'a plain new task is still one');
  assert.match(await win.locator('#n-tpl option', { hasText: 'Five' }).innerText(), /Five \(5 tasks\)/);
  await win.selectOption('#n-tpl', { label: 'Five (5 tasks)' });
  assert.equal(await win.inputValue('#n-qty'), '5');
  await win.fill('#n-url', S.url + '/product/cap'); await win.fill('#n-name', 'Batch');
  await win.click('#newForm button[value=ok]');
  await until(async () => saved().tasks.filter(t => /^Batch \d$/.test(t.name) && t.group === 'Drop').length === 5, 8000, 'five tasks');
  assert.match(await win.locator('#tplList').innerText(), /5 tasks at once/);
});

test('right-click in a page: Copy link (a t.co link copies the real address), open as task', async () => {
  await add('Links', S.url + '/login-page');
  await until(async () => (await inPage('Links', 'document.readyState')) === 'complete', 30000, 'loaded'); // takes its turn after the five Batch tasks on the same site
  const id = task('Links').id;
  await win.evaluate(id => document.querySelector(`#pane-${id} [data-a=expand]`).click(), id); // open the task full size
  const pos = await inPage('Links', `(() => { const b = document.getElementById('tco').getBoundingClientRect(); return { x: Math.round((b.left + 10) * devicePixelRatio / devicePixelRatio), y: Math.round(b.top + 10) }; })()`);
  // A real right mouse click inside the task's page, sent the way a mouse sends it: move there, press, release. Sending
  // press and release back to back with no move first lost the click about half the time: the page took focus (the app
  // window saw blur) but never raised its context menu.
  await app.evaluate(async ({ webContents }, [x, y]) => {
    const w = webContents.getAllWebContents().find(w => w.getType() === 'webview' && /login-page/.test(w.getURL()));
    const z = w.getZoomFactor(), at = { x: Math.round(x * z), y: Math.round(y * z) }, pause = ms => new Promise(r => setTimeout(r, ms));
    w.sendInputEvent({ type: 'mouseMove', ...at }); await pause(50);
    w.sendInputEvent({ type: 'mouseDown', ...at, button: 'right', clickCount: 1 }); await pause(50);
    w.sendInputEvent({ type: 'mouseUp', ...at, button: 'right', clickCount: 1 });
  }, [pos.x, pos.y]);
  await until(async () => !(await win.locator('.ctxmenu').isHidden()), 5000, 'menu shown');
  assert.match(await win.locator('.ctxmenu .ctxlink').innerText(), /^https:\/\/shop\.invalid\/drop\/42$/);
  await win.click('.ctxmenu button:has-text("Copy link")');
  await until(async () => (await app.evaluate(({ clipboard }) => clipboard.readText())) === 'https://shop.invalid/drop/42', 3000, 'copied');
  assert.match(await win.locator('.ctxmenu').innerText(), /Link copied/);
  // Open link as a Manual task
  await win.evaluate(id => window.msmCtx(id, { x: 10, y: 10, linkURL: 'https://t.co/zz', linkText: 'shop.invalid/drop/43', selectionText: '', isEditable: false }), id);
  await win.click('.ctxmenu button:has-text("Open link as a Manual task")');
  await until(async () => saved().tasks.some(t => t.url === 'https://shop.invalid/drop/43'), 5000, 'task from link');
  await win.keyboard.press('Escape');
  assert.equal(await win.locator('.ctxmenu').isHidden(), true);
});

// ---- 3.4.2 review fixes: shared-check election, failing leaders, Grid, spinner restarts ----
const dbg = () => win.evaluate(() => window.msmDebug());
// Only this test's own tasks: earlier tests in the file legitimately leave deferred followers behind (Batch 2-5).
const sharedNames = async own => (await dbg()).shared.map(x => x.name).filter(n => own.test(n)).sort();
async function removeTasks(names) { // safe in a finally: skips tasks that were never created or are already gone
  const live = names.filter(n => task(n)); if (!live.length) return;
  await win.click('#nav [data-page=tasks]');
  for (const n of live) await win.check(`[data-sel="${task(n).id}"]`);
  await win.click('[data-bulk=delete]');
  await until(async () => live.every(n => !task(n)), 5000, 'cleaned up');
}
async function clearCooldown() { // earlier tests deliberately leave a host cool-down running (429 + Retry-After)
  await win.click('#nav [data-page=dashboard]');
  await win.evaluate(() => document.querySelector('#health [data-hclear="127.0.0.1"]')?.click()).catch(() => {});
  await until(async () => !((await dbg()).hosts['127.0.0.1']?.left), 5000, 'cool-down cleared');
  await win.click('#nav [data-page=tasks]');
}
async function addAssist(name, url, every = '15', prio = 'high') {
  await win.click('#newTask');
  await win.fill('#n-url', url); await win.fill('#n-name', name);
  await win.check('#n-stock'); await win.check('#n-drop');
  await win.evaluate(() => { document.getElementById('n-qty').value = '1'; });
  await win.selectOption('#n-every', every); await win.selectOption('#n-prio', prio);
  await win.click('#n-more summary'); await win.selectOption('#n-mode', 'assist');
  await win.click('#newForm button[value=ok]');
  await win.waitForSelector('#asDlg[open]'); await win.click('#asForm .primary');
  await until(async () => task(name), 5000, name + ' saved');
}

test('one election: a shared follower behind a monitor-only task that itself follows an Assisted leader still gets readings', async () => {
  await fetch(S.url + '/set?plainPrice=$59.00'); // readings below are $59.00 whatever an earlier test left behind
  await clearCooldown(); // the 429 + Retry-After test above leaves 127.0.0.1 cooling down for 10m+: automatic loads would wait it out
  try {
    await addAssist('AsLead', S.url + '/product/hoodie');          // Assisted, high priority: it outranks the others
    await add('AsMid', S.url + '/product/hoodie', '15');          // monitor-only: opens its own browser, then follows AsLead live
    await add('AsF', S.url + '/product/hoodie', '15');            // deferred behind AsMid at startup
    await until(async () => ['AsLead', 'AsMid', 'AsF'].every(n => task(n).last?.price === 59), 30000, 'first readings');
    assert.deepEqual(await sharedNames(/^As/), ['AsF'], 'AsF is a deferred follower (no browser)');
    // The deferred follower follows the task that really loads the page (the assisted leader), not the open follower in between.
    await until(async () => (await dbg()).shared.find(x => x.name === 'AsF')?.lead === 'AsLead', 20000, 'AsF follows the assisted leader');
    await fetch(S.url + '/set?plainPrice=$41.00');
    await until(async () => task('AsF').last?.price === 41, 60000, 'the deferred follower still receives readings');
  } finally {
    await fetch(S.url + '/set?plainPrice=$59.00');
    await removeTasks(['AsLead', 'AsMid', 'AsF']);
  }
});

test('a leader that hits a 500 with a Retry-After keeps its followers deferred: none opens a browser or loads the page', async () => {
  const mine = /^CapF/;
  await removeTasks(['Batch 1', 'Batch 2', 'Batch 3', 'Batch 4', 'Batch 5']); // leftover cap tasks would lead CapF1 instead of CapLead
  await clearCooldown();
  try {
    await add('CapLead', S.url + '/product/cap', '15', 'high'); await add('CapF1', S.url + '/product/cap', '15'); await add('CapF2', S.url + '/product/cap', '15');
    await until(async () => ['CapLead', 'CapF1', 'CapF2'].every(n => task(n).last?.price === 25.5), 30000, 'first readings');
    assert.deepEqual(await sharedNames(mine), ['CapF1', 'CapF2']);
    await fetch(S.url + '/set?capCode=500&capRA=600');
    const h0 = (await hits())['/product/cap'] || 0;
    await row('CapLead').locator('[data-r=re]').click();
    await until(async () => /Site error \(500\): retry 1\/\d+ in (1\d|2\d)m/i.test(await status('CapLead')), 20000, 'leader waits out the 10 minute Retry-After');
    await new Promise(r => setTimeout(r, 6000));
    assert.deepEqual(await sharedNames(mine), ['CapF1', 'CapF2'], 'followers stay deferred while the leader is retrying');
    assert.ok(!(await dbg()).open.some(o => /^CapF/.test(o.name)), 'no follower opened a browser');
    assert.ok(((await hits())['/product/cap'] || 0) - h0 <= 1, 'only the leader\'s own refresh reached the page');
    assert.match(await status('CapF1'), /retrying, waiting with it/, 'the follower says why it waits');
    await fetch(S.url + '/set?capCode=0&capRA=');
    await row('CapLead').locator('[data-r=re]').click(); // your single explicit Refresh may go before the Retry-After
    await until(async () => !/retry \d/i.test(await status('CapLead')), 20000, 'leader recovered');
    assert.deepEqual(await sharedNames(mine), ['CapF1', 'CapF2'], 'still shared after the recovery');
  } finally {
    await fetch(S.url + '/set?capCode=0&capRA=');
    await removeTasks(['CapLead', 'CapF1', 'CapF2']);
  }
});

test('a loading spinner restarting after the page was judged does not clear its failure or Retry-After', async () => {
  try {
    await add('Spin', S.url + '/product/cap', '15');
    await until(async () => task('Spin').last?.price === 25.5, 20000, 'first reading');
    await fetch(S.url + '/set?capCode=500&capRA=600');
    await row('Spin').locator('[data-r=re]').click();
    await until(async () => /Site error \(500\): retry 1\/\d+ in (1\d|2\d)m/i.test(await status('Spin')), 20000, 'retry booked');
    // A sub-frame load restarts the spinner (did-start-loading) without a new main-frame navigation.
    await inPage('Spin', "(() => { const f = document.createElement('iframe'); f.src = '/set?spinner=1'; document.body.appendChild(f); return 1; })()");
    await new Promise(r => setTimeout(r, 4000));
    assert.match(await status('Spin'), /Site error \(500\): retry 1\/\d+ in (1\d|2\d)m/i, 'failure, retry and Retry-After minimum intact (not re-judged as a successful load)');
  } finally {
    await fetch(S.url + '/set?capCode=0&capRA=');
    await removeTasks(['Spin']);
  }
});

test('server error and gone pages preserve the last reading; 429 honours Retry-After beyond the cool-down', async () => {
  await add('Keep', S.url + '/product/cap', '15');
  await until(async () => task('Keep').last?.price != null, 20000, 'first reading');
  const price = task('Keep').last.price;
  // The same page starts answering 500 (editing the URL would legitimately clear the old
  // product's reading, so this toggles the shop instead): reading preserved, per-task
  // retry booked, no host cool-down.
  await fetch(S.url + '/set?capCode=500');
  await row('Keep').locator('[data-r=re]').click();
  await until(async () => /Site error \(500\): retry 1\//i.test(await status('Keep')), 20000, 'server-error retry');
  assert.equal(task('Keep').last?.price, price, 'last reading preserved through a 500');
  assert.ok(!(await win.evaluate(() => window.msmDebug().hosts))['127.0.0.1']?.left, 'a 500 does not cool the whole host down');
  // Then a 410: long recheck, reading still preserved.
  await fetch(S.url + '/set?capCode=410');
  await row('Keep').locator('[data-r=re]').click();
  await until(async () => /Page not found \(410\)[^:]*: retry 1\/\d+ in 15m/i.test(await status('Keep')), 20000, 'gone long recheck');
  assert.equal(task('Keep').last?.price, price, 'last reading preserved through a 410');
  await fetch(S.url + '/set?capCode=0');
  // 429 with Retry-After 600s: retry and host cool-down must wait the site's 10 minutes, not the 5m floor.
  await add('Throttled', S.url + '/product/busy-ra');
  // At least the site's 10m (earlier blocks in this file may make the shared cool-down longer still).
  await until(async () => /Rate limited by the site: retry 1\/\d+ in (1\d|2\d)m/i.test(await status('Throttled')), 20000, 'Retry-After honoured in retry label');
  const h = (await win.evaluate(() => window.msmDebug().hosts))['127.0.0.1'];
  assert.ok(h && h.left > 500, 'host cool-down honours Retry-After: ' + JSON.stringify(h));
});

// Runs last on purpose: the test above leaves 127.0.0.1 in a 10+ minute cool-down (Retry-After 600).
test('opening the Grid during a host cool-down makes no request, and shared tasks keep their placeholders', async () => {
  const hostNow = async () => (await win.evaluate(() => window.msmDebug().hosts))['127.0.0.1'];
  assert.ok((await hostNow())?.left > 60, 'precondition: the host is cooling down: ' + JSON.stringify(await hostNow()));
  // Adding tasks during a cool-down is not a way around it either: nothing is requested until it lifts.
  const h0 = (await hits())['/product/runner'] || 0; // a product no other test in this file uses, so nothing else shares its check
  const mine = /^GF/;
  try {
    await add('GLead', S.url + '/product/runner', '15', 'high'); await add('GF1', S.url + '/product/runner', '15'); await add('GF2', S.url + '/product/runner', '15');
    assert.deepEqual(await sharedNames(mine), ['GF1', 'GF2'], 'followers deferred behind the queued leader');
    await win.click('#nav [data-page=tasks]'); await win.click('#subnav [data-page=grid]');
    await new Promise(r => setTimeout(r, 8000));
    assert.equal((await hits())['/product/runner'] || 0, h0, 'neither the new tasks nor the Grid made a request into the cool-down');
    assert.deepEqual(await sharedNames(mine), ['GF1', 'GF2'], 'still shared placeholders');
    assert.ok(!(await dbg()).open.some(o => /^GF/.test(o.name)), 'no follower opened a browser');
    await win.click('#subnav [data-page=tasks]');
    // Reload all is bulk too: it waits out the cool-down instead of going straight to the site.
    await win.evaluate(() => document.getElementById('reloadAll').click());
    await new Promise(r => setTimeout(r, 4000));
    assert.equal((await hits())['/product/runner'] || 0, h0, 'Reload all made no request into the cool-down');
    await win.click('#nav [data-page=dashboard]');
    await win.click('#health [data-hclear="127.0.0.1"]');
    await until(async () => (await hostNow()).left === 0, 5000, 'cool-down cleared');
  } finally {
    // Leave nothing behind, pass or fail: lift the cool-down (the Grid may still be showing), drop this test's tasks and the
    // Keep / Throttled tasks the previous test leaves behind.
    await win.evaluate(() => { if (document.getElementById('subnav')) { const g = document.querySelector('#subnav [data-page=tasks]'); if (g) g.click(); } }).catch(() => {});
    await win.click('#nav [data-page=dashboard]').catch(() => {});
    await win.evaluate(() => document.querySelector('#health [data-hclear="127.0.0.1"]')?.click()).catch(() => {});
    await fetch(S.url + '/set?capCode=0&capRA=');
    await removeTasks(['GLead', 'GF1', 'GF2', 'Keep', 'Throttled']);
  }
});
