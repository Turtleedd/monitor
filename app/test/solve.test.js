// Solve panel: tasks that need you, one at a time, at the side of the window or in a pop-out window whose live view
// passes your own mouse and keyboard to the task's page. Nothing is answered or clicked by the app.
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
const inPage = (name, js) => win.evaluate(([id, js]) => document.querySelector(`#pane-${id} webview`).executeJavaScript(js), [task(name).id, js]);
const solve = () => win.evaluate(() => window.msmSolve());

test.before(async () => {
  S = await shop.start();
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'msm-solve-'));
  app = await _electron.launch({ executablePath: require('electron'), args: [path.join(__dirname, '..', 'main.js'), ...flags, '--proxy-bypass-list=127.0.0.1'], env: { ...process.env, MSM_ENGINE: 'electron', MSM_LOCAL_UI: '1', MSM_USER_DATA: dataDir } });
  win = await app.firstWindow();
  win.on('dialog', d => d.accept());
  await win.waitForSelector('#sTotal'); await win.waitForFunction(() => window.msmDebug && window.msmDiag);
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

test('the side panel cycles through tasks that need you, shows each page large, and Resume works from it', async () => {
  await add('Check A', S.url + '/hold-check'); await add('Check B', S.url + '/hold-check'); await add('Press', S.url + '/press');
  await until(async () => (await win.locator('#solveBadge').innerText()) === '2', 20000, 'two need you');
  await win.click('#solveBtn');
  await until(async () => !(await win.locator('#solveDock').isHidden()), 3000, 'panel open');
  let s = await solve();
  assert.equal(s.meta.total, 2); assert.match(s.meta.why, /robot check|CAPTCHA|Paused for you|Step cleared/i); // label may flip to cleared once detection sees the step is done
  const first = s.id;
  const box = await win.locator('#solveHost').boundingBox();
  const pane = await win.locator(`#pane-${first}`).boundingBox();
  assert.ok(Math.abs(pane.x - box.x) < 2 && Math.abs(pane.width - box.width) < 2 && box.width > 400, 'the task page fills the panel');
  assert.ok(await win.locator(`#pane-${first}`).isVisible());
  await until(async () => /1 of 2/.test(await win.locator('#sdCount').innerText()), 3000, 'count shown');
  await win.click('#sdNext');
  s = await solve(); assert.notEqual(s.id, first);
  await until(async () => /2 of 2/.test(await win.locator('#sdCount').innerText()), 3000, 'second shown'); // drawn on the next frame
  await win.click(`#sdChips [data-solve="${first}"]`);
  assert.equal((await solve()).id, first);
  // all tasks, then focus one full size
  await win.selectOption('#sdShow', 'all');
  await until(async () => (await solve()).meta.total === 3, 3000, 'all tasks');
  await win.click(`#sdChips [data-solve="${task('Press').id}"]`);
  await win.click('#sdFocus');
  await until(async () => win.evaluate(id => document.getElementById('pane-' + id).classList.contains('open'), task('Press').id), 3000, 'full size');
  await win.keyboard.press('Escape');
  await win.selectOption('#sdShow', 'need');
  // you clear the check on the page yourself; Resume from the panel
  await win.click(`#sdChips [data-solve="${task('Check A').id}"]`);
  await inPage('Check A', "document.querySelector('.g-recaptcha').remove()");
  await until(async () => !(await win.locator('#sdResume').isHidden()), 15000, 'Resume offered');
  await win.click('#sdResume');
  await until(async () => (await solve()).meta.total === 1, 8000, 'one left');
});

test('pop out: a window for another monitor shows the live page and passes your clicks and typing to it', async () => {
  await win.click('#sdPop');
  const pop = await until(async () => app.windows().find(w => /popout\.html$/.test(w.url())), 8000, 'pop-out window');
  await pop.waitForLoadState('domcontentloaded');
  assert.equal(await win.locator('#solveDock').isHidden(), true, 'side panel hidden while popped out');
  await until(async () => /^blob:/.test(await pop.getAttribute('#view', 'src') || ''), 10000, 'live picture');
  await until(async () => /1 of 1/.test(await pop.locator('#count').innerText()), 5000, 'count in pop-out');
  // show all tasks from the pop-out and pick Press
  await pop.selectOption('#show', 'all');
  await until(async () => (await pop.locator('#chips button').count()) === 3, 5000, 'all tasks listed');
  await pop.click(`#chips [data-id="${task('Press').id}"]`);
  await until(async () => (await pop.locator('#name').innerText()) === 'Press', 5000, 'picked');
  const meta = (await solve()).meta;
  await until(async () => (await pop.locator('#view').boundingBox())?.width > 100, 5000, 'picture drawn');
  // the page is laid out at the pop-out's size
  const stage = await pop.locator('#stage').boundingBox();
  await until(async () => { const m = (await solve()).meta; return Math.abs(m.w - stage.width) < 4; }, 5000, 'page sized to the window');
  // click the page's button through the picture, then type into its field
  const at = async (x, y) => { const v = await pop.locator('#view').boundingBox(), m = (await solve()).meta; return { x: v.x + x * v.width / m.w, y: v.y + y * v.height / m.h }; };
  await until(async () => { const p = await at(200, 140); await pop.mouse.click(p.x, p.y); return (await inPage('Press', 'document.title')) === 'pressed'; }, 8000, 'button pressed by your click');
  const f = await at(220, 240); await pop.mouse.click(f.x, f.y);
  await pop.keyboard.type('Ab1');
  await until(async () => (await inPage('Press', "document.getElementById('f').value")) === 'Ab1', 5000, 'typed into the page');
  assert.ok(meta.total >= 1);
  // Prev/Next from the pop-out
  const before = (await solve()).id; await pop.click('#next'); await until(async () => (await solve()).id !== before, 3000, 'next');
  // back to the side panel
  await pop.click('#dock');
  await until(async () => (await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)) === 1, 5000, 'pop-out closed');
  await until(async () => !(await win.locator('#solveDock').isHidden()), 3000, 'side panel back');
  await win.click('#sdClose');
  await until(async () => win.locator('#solveDock').isHidden(), 3000, 'panel closed');
});
