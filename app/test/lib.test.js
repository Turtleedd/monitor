// Unit tests for renderer/lib.js (alert rules, retry backoff, PIN hashing). Run: npm test
const test = require('node:test');
const assert = require('node:assert/strict');
const M = require('../renderer/lib.js');

const kinds = a => a.map(x => x.kind).sort();

test('stock alert fires on the change to in stock, once', () => {
  assert.deepEqual(kinds(M.productAlerts({ avail: 'out' }, { avail: 'in', sizes: [] }, { stock: true })), ['stock']);
  assert.equal(M.productAlerts({ avail: 'out' }, { avail: 'in', sizes: [] }, { stock: true })[0].msg, 'Back in stock');
  assert.deepEqual(M.productAlerts({ avail: 'in' }, { avail: 'in', sizes: [] }, { stock: true }), []);
  assert.deepEqual(M.productAlerts(null, { avail: 'out', sizes: [] }, { stock: true }), []);
});

test('price drop, target price and any change', () => {
  const prev = { price: 120, currency: 'USD' }, cur = { price: 99.5, currency: 'USD', sizes: [] };
  assert.deepEqual(kinds(M.productAlerts(prev, cur, { drop: true })), ['drop']);
  assert.match(M.productAlerts(prev, cur, { drop: true })[0].msg, /\$120\.00 → \$99\.50/);
  assert.deepEqual(kinds(M.productAlerts(prev, cur, { below: 100 })), ['below']);
  assert.deepEqual(M.productAlerts({ price: 95 }, cur, { below: 100 }), [], 'already under the target: no repeat');
  assert.deepEqual(kinds(M.productAlerts({ price: 90 }, cur, { change: true })), ['change']);
  assert.deepEqual(kinds(M.productAlerts(prev, cur, { drop: true, change: true })), ['drop'], 'a drop is not reported twice');
  assert.deepEqual(M.productAlerts(prev, { price: null, sizes: [] }, { drop: true, change: true, below: 100 }), []);
  assert.deepEqual(M.productAlerts(null, cur, { below: '' }), []);
});

test('size alerts match loosely and fire when the size opens up', () => {
  const prev = { sizes: [{ v: 'US 10', in: false }, { v: '11', in: true }] };
  const cur = { sizes: [{ v: 'US 10', in: true }, { v: '11', in: true }] };
  assert.deepEqual(M.productAlerts(prev, cur, { size: '10, 11' }).map(a => a.msg), ['Size US 10 is available']);
  assert.deepEqual(M.productAlerts(cur, cur, { size: '10' }), []);
});

test('availability: negative states win over positive substrings', () => {
  for (const v of ['Unavailable', 'NotAvailable', 'NotInStock', 'OutOfStock', 'SoldOut', false]) assert.equal(M.availability(v), 'out', String(v));
  for (const v of ['InStock', 'LimitedAvailability', 'Available', 'PreOrder', true]) assert.equal(M.availability(v), 'in', String(v));
  assert.equal(M.availability(''), '');
  assert.equal(M.availability('maybe'), '');
});

test('variant alerts use the chosen variant, not any variant', () => {
  const prev = { avail: 'out', price: 40, currency: 'USD', sizes: [{ v: 'S', in: false, price: 40 }, { v: 'Medium', in: false, price: 45 }] };
  const otherSizeOnly = { avail: 'in', price: 40, currency: 'USD', sizes: [{ v: 'S', in: true, price: 40 }, { v: 'Medium', in: false, price: 45 }] };
  assert.deepEqual(M.productAlerts(prev, otherSizeOnly, { stock: true, size: 'M', drop: true, below: 44 }), [], 'another size in stock and cheaper must not alert for M');
  const chosen = { avail: 'in', price: 40, currency: 'USD', sizes: [{ v: 'S', in: true, price: 40 }, { v: 'Medium', in: true, price: 43 }] };
  assert.deepEqual(kinds(M.productAlerts(prev, chosen, { stock: true, size: 'M', drop: true, below: 44 })), ['below', 'drop', 'stock'], 'one restock message, not stock + size duplicates');
  assert.match(M.productAlerts(prev, chosen, { drop: true, size: 'M' })[0].msg, /\$45\.00 → \$43\.00/, 'price is the chosen variant price');
  const variantGone = { avail: 'in', price: 40, currency: 'USD', sizes: [] };
  assert.deepEqual(M.productAlerts(prev, variantGone, { stock: true, size: 'M', drop: true }), [], 'chosen variant dropping out of a reading is unknown, not a restock');
  assert.equal(M.sizeKey('Extra Large'), 'xl');
  assert.equal(M.sizeKey('US 10'), '10');
});

test('task identity: ids are unique, partition-safe, and repaired when duplicated', () => {
  const ids = new Set();
  for (let i = 0; i < 500; i++) { const id = M.uniqueId(ids); assert.match(id, /^[\w-]+$/); assert.ok(!ids.has(id)); ids.add(id); }
  let n = 0; const make = () => 'made-' + (++n);
  assert.equal(M.uniqueId(['made-1', 'xfeed'], make), 'made-2', 'skips ids already in use');
  const tasks = [
    { id: 'keep-me', name: 'A', envRef: { k: 'x' }, ckMax: 5, last: { avail: 'in' } },
    { id: 'keep-me', name: 'B', envRef: { k: 'x' }, ckMax: 5, last: { avail: 'in' } },
    { id: 'xfeed', name: 'C' },
    { id: 'bad id!', name: 'D' },
    { name: 'E' }
  ];
  assert.equal(M.repairTaskIds(tasks, make), 4);
  assert.equal(tasks[0].id, 'keep-me', 'first task keeps its profile');
  assert.equal(new Set(tasks.map(t => t.id)).size, tasks.length, 'every task has its own identity');
  assert.ok(tasks.every(t => /^[\w-]+$/.test(t.id) && t.id !== 'xfeed'));
  assert.equal(tasks[1].envRef, undefined, 'repaired task does not keep the shared profile state');
  assert.equal(tasks[1].ckMax, 0); assert.equal(tasks[1].last, null);
  assert.equal(M.repairTaskIds(tasks, make), 0, 'repair is idempotent');
});

test('browser presentation: inconsistencies and cross-task differences are flagged', () => {
  const good = { ua: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/140.0.0.0 Safari/537.36', platform: 'Win32', uaPlatform: 'Windows', brands: 'Chromium 140, Google Chrome 140', mobile: false, langs: 'en-CA, en', tz: 'America/Vancouver', screen: '1920×1080', dpr: 1, cores: 8, mem: 8, gpu: 'GPU', webdriver: false, cookies: true, ls: 1, ss: 0 };
  assert.deepEqual(M.envIssues(good), []);
  assert.match(M.envIssues({ ...good, platform: 'MacIntel' }).join(' '), /navigator\.platform/);
  assert.match(M.envIssues({ ...good, brands: 'Chromium 139' }).join(' '), /client hints/);
  assert.match(M.envIssues({ ...good, mobile: true }).join(' '), /mobile flag/);
  assert.deepEqual(M.envDiffs([{ t: { name: 'A' }, e: good }, { t: { name: 'B' }, e: { ...good } }]), [], 'same browser in every task');
  const diffs = M.envDiffs([{ t: { name: 'A' }, e: good }, { t: { name: 'B' }, e: { ...good, tz: 'Europe/London', dpr: 2 } }]);
  assert.equal(diffs.length, 1);
  assert.match(diffs.join(' '), /time zone/); assert.doesNotMatch(diffs.join(' '), /display scaling/, 'dpr follows pane zoom and must not be compared');
});

test('versions: latest, update available, and unknown are told apart', () => {
  assert.equal(M.compareVersions('3.2.10', '3.2.9'), 1);
  assert.equal(M.compareVersions('3.2', '3.2.0'), 0);
  assert.equal(M.versionStatus({ shell: '3.2.0', renderer: '3.2.3' }, { shell: '3.2.0', renderer: '3.2.3' }).state, 'latest');
  const shellOld = M.versionStatus({ shell: '3.1.0', renderer: '3.2.3' }, { shell: '3.2.0', renderer: '3.2.3' });
  assert.equal(shellOld.state, 'update'); assert.equal(shellOld.shellOld, true); assert.equal(shellOld.uiOld, false);
  const uiOld = M.versionStatus({ shell: '3.2.0', renderer: '3.2.2' }, { shell: '3.2.0', renderer: '3.2.3' });
  assert.equal(uiOld.uiOld, true); assert.match(uiOld.label, /Screen update/);
  assert.equal(M.versionStatus({ shell: '3.2.0', renderer: '3.2.3' }, null).state, 'unknown', 'no check, no false "latest"');
});

test('drop post keywords keep the product, drop the filler', () => {
  assert.equal(M.keywordsFromText('LIVE NOW: Pokémon Elite Trainer Box restock, queue is open https://t.co/abc #pokemon @shop'), 'pokémon elite trainer box'.normalize('NFKD').replace(/[\u0300-\u036f]/g, ''));
  assert.equal(M.keywordsFromText('queue waiting room live now'), '');
});

test('backoff doubles up to the cap with a small spread', () => {
  const o = { base: 30, max: 600 };
  assert.deepEqual([1, 2, 3, 4, 5, 6, 7].map(n => M.backoffDelay(n, o, 0.5)), [30, 60, 120, 240, 480, 600, 600]);
  assert.equal(M.backoffDelay(1, o, 0), 27);
  assert.equal(M.backoffDelay(1, o, 1), 33);
  assert.equal(M.dur(45), '45s'); assert.equal(M.dur(120), '2m');
});

test('PIN: only a salted hash is kept, and it verifies', async () => {
  const rec = await M.makePin('2468');
  assert.ok(rec.salt && rec.hash && rec.iter >= 100000);
  assert.ok(!JSON.stringify(rec).includes('2468'));
  assert.equal(await M.checkPin('2468', rec), true);
  assert.equal(await M.checkPin('2469', rec), false);
  const rec2 = await M.makePin('2468');
  assert.notEqual(rec.hash, rec2.hash, 'different salt, different hash');
});

test('money formatting', () => {
  assert.equal(M.money(59, 'USD'), '$59.00');
  assert.equal(M.money(10, 'EUR'), '€10.00');
  assert.equal(M.money(null, 'USD'), '');
});

test('robots.txt: disallowed crawl paths are respected, allow wins when longer', () => {
  const txt = 'User-agent: *\nDisallow: /search\nDisallow: /collections/\nAllow: /collections/new\n\nUser-agent: OtherBot\nDisallow: /';
  assert.equal(M.robotsAllowed(txt, '/search?q=x'), false);
  assert.equal(M.robotsAllowed(txt, '/collections/all'), false);
  assert.equal(M.robotsAllowed(txt, '/collections/new'), true);
  assert.equal(M.robotsAllowed(txt, '/product/abc'), true);
  assert.equal(M.robotsAllowed('', '/anything'), true);
});

test('config: only known, correctly typed settings import', () => {
  assert.equal(M.validateConfig({ siteGap: 5, robots: true, webhook: 'https://example.com/hook' }).ok, true);
  assert.equal(M.validateConfig({ siteGap: 'fast' }).ok, false);
  assert.equal(M.validateConfig({ fingerprint: 'spoof' }).ok, false);
  assert.equal(M.validateConfig({ webhook: 'http://example.com' }).ok, false);
  assert.deepEqual(M.exportConfig({ siteGap: 3, pin: 'secret', webhook: '' }), { siteGap: 3, webhook: '' });
});
