// CamouBrowser engine end-to-end test: the app runs task pages in Camoucat behind the scenes instead of webviews.
// Needs the CamouBrowser build installed (`npx camoucat fetch`). Run: MSM_CAMOU=1 node --test test/camou.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { _electron } = require('playwright-core');
const shop = require('./shop');

const RUN = process.env.MSM_CAMOU === '1';
let app, win, S, dataDir;
const flags = [];
if (process.platform === 'linux') flags.push('--password-store=basic');
if (process.getuid && process.getuid() === 0) flags.push('--no-sandbox');
const until = async (fn, ms = 60000, what = 'condition') => {
  const end = Date.now() + ms;
  for (;;) { const v = await Promise.resolve().then(fn).catch(() => null); if (v) return v; if (Date.now() > end) throw new Error('timed out waiting for ' + what); await new Promise(r => setTimeout(r, 400)); }
};
const saved = () => { for (let i = 0; ; i++) { try { return JSON.parse(fs.readFileSync(path.join(dataDir, 'tasks.json'), 'utf8')); } catch (e) { if (i > 50) throw e; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20); } } };
const row = name => win.locator('#dashMon tr', { hasText: name });
async function addTask(name, url, every = '0') {
  await win.click('#newTask'); await win.waitForSelector('#newDlg[open]');
  await win.fill('#n-url', url); await win.fill('#n-name', name); await win.selectOption('#n-every', every);
  await win.uncheck('#n-stock'); await win.uncheck('#n-drop');
  await win.click('#newForm button[value=ok]');
  await until(async () => !(await win.isVisible('#newDlg')), 5000, 'form closed');
  await win.click('#nav [data-page=tasks]');
  return until(() => saved().tasks.find(t => t.name === name), 5000, name + ' saved');
}

test('CamouBrowser engine: task pages run in Camoucat', { skip: !RUN }, async (t) => {
  S = await shop.start();
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'msm-camou-'));
  app = await _electron.launch({
    executablePath: require('electron'),
    args: [path.join(__dirname, '..', 'main.js'), ...flags, '--proxy-bypass-list=127.0.0.1'],
    env: { ...process.env, MSM_LOCAL_UI: '1', MSM_USER_DATA: dataDir, MSM_ENGINE: 'camou' }
  });
  win = await app.firstWindow();
  win.on('dialog', d => d.accept());
  if (process.env.MSM_TEST_DEBUG) { win.on('console', m => console.log('[ui]', m.text())); win.on('pageerror', e => console.log('[ui error]', e.message)); }
  await win.waitForSelector('#sTotal'); await win.waitForFunction(() => window.msmDebug && window.msmDiag);
  t.after(async () => { await app?.close().catch(() => {}); S?.close(); fs.rmSync(dataDir, { recursive: true, force: true }); });

  await win.click('#nav [data-page=settings]');
  await until(async () => /Using CamouBrowser/.test(await win.innerText('#engineNote')), 20000, 'engine note');
  assert.match(await win.innerText('#engineNote'), /Using CamouBrowser/);
  await win.click('#nav [data-page=tasks]');

  const task = await addTask('Camou Runner', S.url + '/product/runner');
  // The task's page is a CamouBrowser view, and its reading arrives through the same reader as the built-in browser.
  await until(async () => await win.locator('#pane-' + task.id + ' .camouview').count() === 1, 15000, 'camouview element');
  await until(async () => /In stock/.test(await row('Camou Runner').innerText()) && /\$129\.99/.test(await row('Camou Runner').innerText()), 90000, 'runner reading via CamouBrowser');
  assert.match(await row('Camou Runner').innerText(), /2\/3 sizes/);

  // Live frames are drawn into the pane (shown full size so the hidden pane is on screen).
  await win.evaluate(id => document.querySelector(`#pane-${id} [data-a=expand]`).click(), task.id);
  await until(() => win.evaluate(id => { const i = document.querySelector(`#pane-${id} .camouview img`); return !!(i && /^data:image\/jpeg/.test(i.src) && i.src.length > 1000); }, task.id), 30000, 'live frame');
  // The view mimics the webview API: executeJavaScript and capturePage work.
  const probes = await win.evaluate(async id => {
    const v = document.querySelector(`#pane-${id} .camouview`);
    const title = await v.executeJavaScript('document.title');
    const img = await v.capturePage();
    const part = v.getAttribute('partition');
    return { title, shot: img.toDataURL().slice(0, 23), wc: v.getWebContentsId(), part, ua: await v.executeJavaScript('navigator.userAgent') };
  }, task.id);
  assert.match(probes.title, /Trail Runner 3/);
  assert.match(probes.shot, /^data:image\/(png|jpeg)/);
  assert.equal(probes.part, 'persist:task-' + task.id);
  assert.equal(probes.wc, 'camou:task-' + task.id);
  assert.match(probes.ua, /Firefox\/|Gecko\//);

  // Reload through the task's Refresh brings the new price.
  await win.keyboard.press('Escape'); // close the full-size page
  await fetch(S.url + '/set?price=94.50');
  await win.evaluate(id => document.querySelector(`#pane-${id} [data-a=re]`).click(), task.id);
  await until(async () => /\$94\.50/.test(await row('Camou Runner').innerText()), 60000, 'price update after reload');

  // Robot-check detection: the page is held for the user, same as with webviews.
  const held = await addTask('Camou Check', S.url + '/hold-check');
  await until(async () => /Paused for you/.test(await row('Camou Check').innerText()), 90000, 'robot check hold via CamouBrowser');
  assert.match(await row('Camou Check').innerText(), /Needs you|Paused for you/);
  assert.ok(held.id);

  // Close the solve panel the robot-check hold may have opened, then check mouse and keyboard input in the live view.
  await win.evaluate(() => { const b = document.getElementById('sdClose'); if (b && !document.getElementById('solveDock').hidden) b.click(); });
  const press = await addTask('Camou Press', S.url + '/press');
  await until(async () => await win.evaluate(id => { const v = document.querySelector(`#pane-${id} .camouview`); return v && v.executeJavaScript('document.title').then(t => t === 'Press page').catch(() => false); }, press.id), 90000, 'press page loaded');
  await win.evaluate(id => document.querySelector(`#pane-${id} [data-a=expand]`).click(), press.id);
  await until(() => win.evaluate(id => { const i = document.querySelector(`#pane-${id} .camouview img`); return !!(i && /^data:image\/jpeg/.test(i.src)); }, press.id), 20000, 'press frame');
  const pt = await win.evaluate(async id => {
    const v = document.querySelector(`#pane-${id} .camouview`), img = v.querySelector('img'), r = img.getBoundingClientRect();
    const fr = await window.monitorApp.camouFrame('task-' + id, false);
    const at = (px, py) => ({ x: r.left + (px / fr.w) * r.width, y: r.top + (py / fr.h) * r.height });
    return { btn: at(150, 130), field: at(200, 240) };
  }, press.id);
  await win.mouse.click(pt.btn.x, pt.btn.y);
  await until(async () => await win.evaluate(id => document.querySelector(`#pane-${id} .camouview`).executeJavaScript('document.title'), press.id) === 'pressed', 15000, 'click reaches CamouBrowser page');
  await win.mouse.click(pt.field.x, pt.field.y);
  await win.keyboard.type('hello');
  await until(async () => await win.evaluate(id => document.querySelector(`#pane-${id} .camouview`).executeJavaScript('document.querySelector("#f").value'), press.id) === 'hello', 20000, 'typing reaches CamouBrowser page');
});
