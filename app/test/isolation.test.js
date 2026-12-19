// Task isolation and sessions in the real app: separate cookies, local storage, session storage and IndexedDB per task,
// sessions kept across a restart, sign-in pop-ups in the task's own profile, refused device permissions, per-task
// network counters, the read-only isolation check, and wiping a deleted task's profile even if the app closed first.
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
const inPage = (name, js, gesture) => win.evaluate(([id, js, g]) => document.querySelector(`#pane-${id} webview`).executeJavaScript(js, g), [task(name).id, js, !!gesture]);
const ready = name => until(async () => (await inPage(name, 'location.pathname + document.readyState')).endsWith('complete'), 15000, name + ' loaded');

async function launch() {
  app = await _electron.launch({ executablePath: require('electron'), args: [path.join(__dirname, '..', 'main.js'), ...flags, '--proxy-bypass-list=127.0.0.1'], env: { ...process.env, MSM_ENGINE: 'electron', MSM_LOCAL_UI: '1', MSM_USER_DATA: dataDir } });
  win = await app.firstWindow();
  win.on('dialog', d => d.accept());
  await win.waitForSelector('#sTotal'); await win.waitForFunction(() => window.msmDebug && window.msmDiag);
}
test.before(async () => {
  S = await shop.start();
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'msm-iso-'));
  await launch();
  await win.evaluate(() => { const c = document.getElementById('optOpen'); c.checked = false; c.dispatchEvent(new Event('change')); });
});
test.after(async () => { await app?.close().catch(() => {}); S?.close(); fs.rmSync(dataDir, { recursive: true, force: true }); });

async function add(name, url) {
  await win.click('#newTask');
  await win.fill('#n-url', url); await win.fill('#n-name', name);
  await win.selectOption('#n-every', '0');
  await win.click('#newForm button[value=ok]');
  await until(async () => task(name), 5000, name + ' saved');
}

test('two tasks on the same site keep separate cookies, local storage, session storage and IndexedDB', async () => {
  await add('A', S.url + '/login-page'); await add('B', S.url + '/login-page');
  await ready('A'); await ready('B');
  await inPage('A', `document.cookie = 'who=A; max-age=3600; path=/'; localStorage.setItem('who', 'A'); sessionStorage.setItem('who', 'A');
    new Promise((res, rej) => { const o = indexedDB.open('iso', 1); o.onupgradeneeded = () => o.result.createObjectStore('s'); o.onsuccess = () => { const tx = o.result.transaction('s', 'readwrite'); tx.objectStore('s').put('A', 'who'); tx.oncomplete = () => res(1); tx.onerror = rej; }; o.onerror = rej; })`);
  const read = `new Promise(res => { const o = indexedDB.open('iso', 1); o.onupgradeneeded = () => o.result.createObjectStore('s');
    o.onsuccess = () => { const g = o.result.transaction('s').objectStore('s').get('who'); g.onsuccess = () => res({ c: document.cookie, l: localStorage.getItem('who'), s: sessionStorage.getItem('who'), i: g.result ?? null }); }; })`;
  assert.deepEqual(await inPage('A', read), { c: 'who=A', l: 'A', s: 'A', i: 'A' });
  assert.deepEqual(await inPage('B', read), { c: '', l: null, s: null, i: null }, 'nothing of A is visible in B');
});

test('a sign-in pop-up opens in the task\'s own profile and can report back to the page', async () => {
  await inPage('A', `window.open('/popup-signin', 'signin', 'width=420,height=560'); 1`, true);
  await until(async () => (await inPage('A', 'document.title')) === 'got signed-in', 10000, 'pop-up reported back');
  assert.match(await inPage('A', 'document.cookie'), /pop=1/);
  assert.doesNotMatch(await inPage('B', 'document.cookie'), /pop=1/, 'B untouched');
  await until(async () => (await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)) === 1, 5000, 'pop-up closed itself');
});

test('device permissions are refused and counted per task', async () => {
  assert.equal(await inPage('A', `navigator.permissions.query({ name: 'geolocation' }).then(r => r.state)`), 'denied');
  assert.equal(await inPage('A', `new Promise(res => navigator.geolocation.getCurrentPosition(() => res('granted'), e => res('denied ' + e.code)))`), 'denied 1');
  assert.equal(await inPage('A', `Notification.requestPermission()`, true), 'denied');
  const n = await win.evaluate(id => window.monitorApp.netStats().then(x => x[id]), task('A').id);
  assert.ok(n.denied.geolocation >= 1, 'counted: ' + JSON.stringify(n.denied));
});

test('per-task network counters and connection details', async () => {
  const id = task('B').id;
  await inPage('B', `location.href = '${S.url}/nope-404'`).catch(() => {});
  await until(async () => (await win.evaluate(id => window.monitorApp.netStats().then(x => x[id]), id))?.client >= 1, 10000, '404 counted');
  const n = await win.evaluate(id => window.monitorApp.netStats().then(x => x[id]), id);
  assert.ok(n.requests >= 2 && n.ok >= 1, JSON.stringify(n));
  assert.equal(n.main.code, 404); assert.equal(n.main.ip, '127.0.0.1');
  await win.click('#nav [data-page=tasks]');
  await win.locator('#dashMon tr.row', { hasText: 'B' }).locator('td').nth(1).click();
  await win.click('#histTech summary');
  await until(async () => /requests · \d+ failed[\s\S]*HTTP 404/i.test(await win.locator('#histTechBody').innerText()), 8000, 'shown in details');
  if (await win.locator('#h-env').count()) await win.click('#h-env'); // read on load since the stability round; otherwise on request
  // Playwright starts the app with Chromium's automation switch, so navigator.webdriver is on in tests only; the report
  // must say so (a real launch has it off) and find nothing else.
  await until(async () => /automation flag ON/i.test(await win.locator('#histEnv').innerText()), 8000, 'environment read');
  const env = await win.locator('#histEnv').innerText();
  assert.doesNotMatch(env, /Electron/); assert.equal((env.match(/Check/g) || []).length, 1, env); assert.match(env, /webdriver is on/);
  await win.click('#histDlg button[value=ok]');
});

test('isolation check: separate profiles, same browser everywhere, and cookies shared by an import are flagged', async () => {
  let res = await win.evaluate(() => window.msmIso());
  const txt = r => r.map(x => `${x.k} ${x.s} ${x.d}`).join('\n');
  assert.match(txt(res), /ok Every open task browser uses its own profile/);
  assert.match(txt(res), /ok Each task has its own storage folder on disk/);
  assert.match(txt(res), /ok No cookie is shared between tasks/);
  // Fingerprint variety is on by default, so cores/memory/languages/screen differ per task by design and
  // must not be flagged; the shared browser identity (UA/platform/time zone/GPU) is what is compared.
  assert.doesNotMatch(txt(res), /warn Tasks differ/);
  assert.match(txt(res), /ok All tasks present the same browser|1 open, each in persist:task-/);
  const inner = res.filter(x => x.s === 'Browser report inconsistent');
  assert.ok(inner.length >= 1 && inner.every(x => /webdriver is on/.test(x.d)), 'only the test harness automation flag: ' + txt(inner));
  assert.doesNotMatch(txt(res), /^bad/m);
  // the same cookie file imported into both tasks
  await win.evaluate(ids => Promise.all(ids.map(id => window.monitorApp.importCookies(id, [{ domain: '127.0.0.1', hostOnly: true, name: 'sid', value: 'abcdef1234567890', path: '/' }]))), [task('A').id, task('B').id]);
  res = await win.evaluate(() => window.msmIso());
  assert.match(txt(res), /warn Same cookies in more than one task A \+ B: 127\.0\.0\.1/);
  // the Profiles page button shows the same report
  await win.click('#nav [data-page=profiles]');
  if (!(await win.locator('#isoBox').evaluate(d => d.open))) await win.click('#isoBox > summary'); // under Advanced, collapsed by default
  await win.click('#isoRun');
  await until(async () => /Same cookies in more than one task/.test(await win.locator('#isoOut').innerText()), 8000, 'report shown');
});

test('sessions survive quitting the app, and a delete finished after a restart wipes the profile', async () => {
  await add('C', S.url + '/login-page'); await ready('C');
  await inPage('C', `document.cookie = 'c=1; max-age=3600; path=/'`);
  const cId = task('C').id;
  await win.click('#nav [data-page=tasks]');
  await win.check(`[data-sel="${cId}"]`);
  await win.click('[data-bulk=delete]');
  await until(async () => !task('C'), 5000, 'C deleted');
  assert.deepEqual(await win.evaluate(() => JSON.parse(localStorage.getItem('msmWipe'))), [cId], 'pending wipe remembered');
  await inPage('A', `document.cookie = 'late=1; max-age=3600; path=/'`); // a sign-in just before quitting
  await app.close(); // inside the 8-second Undo window
  await launch();
  await until(async () => (await win.evaluate(() => JSON.parse(localStorage.getItem('msmWipe') || '[]'))).length === 0, 10000, 'wipe finished on start');
  assert.equal((await win.evaluate(id => window.monitorApp.profileInfo(id), cId)).cookies, 0, 'C profile empty');
  assert.deepEqual(await win.evaluate(() => window.monitorApp.profileOrphans([])).then(x => x.includes(cId)), false, 'not listed as leftover again');
  await ready('A');
  const c = await inPage('A', 'document.cookie');
  assert.match(c, /who=A/); assert.match(c, /late=1/, 'cookie set right before quitting kept');
  assert.equal(await inPage('A', `localStorage.getItem('who')`), 'A');
});
