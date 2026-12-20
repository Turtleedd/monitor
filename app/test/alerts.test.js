// 3.6.3 Drop alerts + Paste links, against local stand-ins (nothing reaches X or a real store):
// - Paste links: text with several links -> "tasks per link" tasks each, all reaching the site together.
// - X watch: the first check only notes existing posts; a NEW post with a link is listed, goes to Notifications with
//   its link, and auto-opens in N new tasks at once; a post that doesn't match the drop words opens nothing.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { _electron } = require('playwright-core');

async function launch(tasks, opts) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'msm-alerts-'));
  fs.writeFileSync(path.join(dataDir, 'tasks.json'), JSON.stringify({ tasks, opts: { open: false, maxRun: 0, loadAll360: true, ...(opts || {}) } }));
  const flags = process.platform === 'linux' ? ['--password-store=basic'] : [];
  const app = await _electron.launch({ executablePath: require('electron'), args: [path.join(__dirname, '..', 'main.js'), ...flags, '--proxy-bypass-list=127.0.0.1,localhost'], env: { ...process.env, MSM_ENGINE: 'electron', MSM_LOCAL_UI: '1', MSM_USER_DATA: dataDir } });
  const win = await app.firstWindow();
  await win.waitForFunction(n => window.msmDebug && window.msmDebug().open.length === n && !window.msmDebug().loading.length, tasks.length, { timeout: 60000 });
  return { win, done: async () => { await app.close().catch(() => {}); fs.rmSync(dataDir, { recursive: true, force: true }); } };
}
const shopServer = hits => http.createServer((q, s) => { const p = new URL(q.url, 'http://x').pathname; if (p !== '/favicon.ico') hits.push({ p, at: Date.now() }); s.writeHead(200, { 'content-type': 'text/html' }); s.end(`<title>${p} | Shop</title><h1>Item</h1>`); });

test('Paste links: every link gets its tasks, all created and reaching the site together', async () => {
  const hits = [], shop = shopServer(hits);
  await new Promise(r => shop.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + shop.address().port;
  const { win, done } = await launch([], { share: false }); // shared checks off (as in the user's settings): duplicates on one link keep their own browsers
  try {
    await win.click('#nav [data-page=tasks]');
    await win.click('#pasteBtn');
    await win.fill('#pasteText', `Drop is live!\n${base}/a\nalso ${base}/b, and again ${base}/a (dupe)\n${base}/c.`);
    await win.fill('#pastePer', '4');
    await win.fill('#pasteGroup', 'Drop');
    assert.match(await win.locator('#pasteMsg').innerText(), /3 links × 4 = 12 tasks/);
    await win.click('#pasteForm button[value=ok]');
    const end = Date.now() + 20000; while (hits.length < 12 && Date.now() < end) await new Promise(r => setTimeout(r, 100));
    assert.equal(hits.length, 12, 'one load per task: ' + hits.map(h => h.p).join(' '));
    assert.deepEqual(['/a', '/b', '/c'].map(p => hits.filter(h => h.p === p).length), [4, 4, 4]);
    const spread = Math.max(...hits.map(h => h.at)) - Math.min(...hits.map(h => h.at));
    assert.ok(spread < 2000, 'all reached the site together: ' + spread + 'ms');
    await win.waitForFunction(() => window.msmDebug().open.length === 12, null, { timeout: 10000 }); // every task keeps its own browser
  } finally { await done(); shop.close(); }
});

test('X watch: existing posts are ignored, a new post with a link alerts, goes to Notifications and opens in N new tasks', async () => {
  const hits = [], shop = shopServer(hits);
  await new Promise(r => shop.listen(0, '127.0.0.1', r));
  const shopBase = 'http://127.0.0.1:' + shop.address().port;
  let posts = [{ id: '100', text: 'Old post, restock tomorrow', link: shopBase + '/old' }];
  const x = http.createServer((q, s) => { // stands in for an account page: <article>s with a status link, text and links
    s.writeHead(200, { 'content-type': 'text/html' });
    s.end(`<title>Account / X</title>${posts.map(p => `<article><a href="/acct/status/${p.id}">time</a><div data-testid="tweetText">${p.text}${p.link ? ` <a href="${p.link}">${p.link.replace(/^https?:\/\//, '')}</a>` : ''}</div><time datetime="2026-12-20T10:00:00Z"></time></article>`).join('')}`);
  });
  await new Promise(r => x.listen(0, '127.0.0.1', r));
  const acct = 'http://localhost:' + x.address().port + '/acct';
  const { win, done } = await launch([], { xw: { on: false, accounts: [acct], every: 30, words: 'restock, live', sites: '', auto: 'new', count: 5, queueFind: false } });
  try {
    await win.evaluate(() => window.msmXw.check());
    await win.waitForFunction(() => /Checked/.test(document.getElementById('xwStatus').textContent), null, { timeout: 30000 });
    assert.equal((await win.evaluate(() => window.msmXw.items())).length, 0, 'posts already there are not alerts');
    posts = [{ id: '102', text: 'Just a picture, no link' }, { id: '101', text: 'Restock LIVE now!', link: shopBase + '/drop' }, { id: '103', text: 'Unrelated news', link: shopBase + '/news' }, ...posts];
    await win.evaluate(() => window.msmXw.check());
    await win.waitForFunction(() => window.msmXw.items().length >= 3, null, { timeout: 30000 });
    const items = await win.evaluate(() => window.msmXw.items());
    const hit = items.find(i => i.id === '101');
    assert.ok(hit && hit.hit, 'the matching post is a drop alert');
    assert.equal(hit.link, shopBase + '/drop');
    assert.ok(!items.find(i => i.id === '103').hit, 'a post without a drop word is listed but not an alert');
    assert.ok(!items.find(i => i.id === '102').hit, 'a post without a link is not an alert');
    const end = Date.now() + 20000; while (hits.filter(h => h.p === '/drop').length < 5 && Date.now() < end) await new Promise(r => setTimeout(r, 100));
    const drops = hits.filter(h => h.p === '/drop');
    assert.equal(drops.length, 5, 'opened in 5 new tasks');
    assert.ok(Math.max(...drops.map(h => h.at)) - Math.min(...drops.map(h => h.at)) < 2000, 'all at once');
    assert.equal(hits.filter(h => h.p === '/news' || h.p === '/old').length, 0, 'nothing else opened');
    await win.click('#nav [data-page=activity]');
    const notes = await win.locator('#notes').innerText();
    assert.match(notes, /Drop alert: Restock LIVE now!/);
    assert.equal(await win.locator(`#notes [data-ncopy="${shopBase}/drop"]`).count(), 1, 'the notification has Copy link');
    // Drop alerts page: the post's link has Copy / Open in tasks; Copy all links copies every link.
    await win.click('#subnav [data-page=alerts]');
    assert.ok(await win.locator('#xwList [data-xsend]').count() >= 2);
    await win.click('#xwCopyAll');
    const clip = await win.evaluate(() => navigator.clipboard.readText().catch(() => ''));
    if (clip) assert.ok(clip.includes(shopBase + '/drop') && clip.includes(shopBase + '/news'), clip);
  } finally { await done(); shop.close(); x.close(); }
});
