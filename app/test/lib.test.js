// Unit tests for renderer/lib.js (alert rules, Add to cart click, retry backoff, PIN hashing). Run: npm test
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
  const varied = [{ t: { name: 'A' }, e: good }, { t: { name: 'B' }, e: { ...good, langs: 'fr-CA, fr', screen: '2560×1440', cores: 16, mem: 16 } }];
  assert.deepEqual(M.envDiffs(varied, ['langs', 'screen', 'cores', 'mem']), [], 'deliberate fingerprint variety is not flagged');
  assert.ok(M.envDiffs(varied).length >= 4, 'without the ignore list the same differences are flagged');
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

// clickCart runs inside a task page from its source text (fn.toString()), so it is run here the same way, in a
// separate context with only a fake `document`: that also proves it is self-contained.
const vm = require('node:vm');
const btn = (text, o = {}) => ({ innerText: text, value: '', disabled: !!o.disabled, clicked: false, attrs: o.attrs || {},
  getBoundingClientRect: () => ({ width: o.hidden ? 0 : 120, height: o.hidden ? 0 : 40 }), getAttribute(k) { return this.attrs[k] ?? null; },
  scrollIntoView() {}, click() { this.clicked = true; } });
const cartOn = (els, allowBuy) => vm.runInNewContext(`(${M.clickCart.toString()})(${allowBuy})`, { document: { querySelectorAll: () => els } });

test('Add to cart you press never clicks Buy now; the opt-in auto add-to-cart may', () => {
  const buy = btn('Buy now'), add = btn('Add to cart');
  const manual = cartOn([buy, add], false);
  assert.equal(manual.status, 'clicked'); assert.equal(manual.ok, true); assert.equal(manual.label, 'Add to cart');
  assert.equal(add.clicked, true); assert.equal(buy.clicked, false, 'Buy now untouched');
  const onlyBuy = btn('Buy now');
  assert.deepEqual({ ...cartOn([onlyBuy], false) }, { ok: false, status: 'no button', label: '' }, 'only Buy now: nothing to press');
  assert.equal(onlyBuy.clicked, false);
  const auto = cartOn([onlyBuy], true);
  assert.equal(auto.status, 'clicked'); assert.equal(onlyBuy.clicked, true);
});

test('ui.js has one clickCart: your press passes false, the opt-in auto add-to-cart passes true', () => {
  const ui = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'renderer', 'ui.js'), 'utf8');
  assert.doesNotMatch(ui, /function\s+clickCart\b/, 'no local copy that could shadow (hoist over) the shared one');
  assert.equal(ui.split('M.clickCart.toString()})(false)').length - 1, 1);
  assert.equal(ui.split('M.clickCart.toString()})(true)').length - 1, 1);
});

test('Add to cart: no button and a disabled or sold-out button are failures, not clicks', () => {
  assert.equal(cartOn([btn('Add to wishlist'), btn('Add to cart', { hidden: true })], false).status, 'no button');
  assert.equal(cartOn([], true).ok, false);
  for (const b of [btn('Add to cart', { disabled: true }), btn('Add to bag', { attrs: { 'aria-disabled': 'true' } }), btn('Add to cart - Sold out')]) {
    const r = cartOn([b], false);
    assert.equal(r.status, 'not available'); assert.equal(r.ok, false); assert.equal(b.clicked, false);
    assert.equal(cartOn([b], true).status, 'not available');
  }
});

test('backoff doubles up to the cap with a small spread', () => {
  const o = { base: 30, max: 600 };
  assert.deepEqual([1, 2, 3, 4, 5, 6, 7].map(n => M.backoffDelay(n, o, 0.5)), [30, 60, 120, 240, 480, 600, 600]);
  assert.equal(M.backoffDelay(1, o, 0), 27);
  assert.equal(M.backoffDelay(1, o, 1), 33);
  assert.equal(M.dur(45), '45s'); assert.equal(M.dur(120), '2m');
});

test('response classification: each website answer means one thing', () => {
  const k = (c, e) => M.classifyResponse(c, e).kind;
  assert.equal(k(200), 'ok'); assert.equal(k(204), 'ok'); assert.equal(k(0), 'ok', 'no code captured: judge by content');
  assert.equal(k(401), 'auth');
  assert.equal(k(403), 'forbidden'); assert.equal(M.classifyResponse(403).host, true, 'a restriction pauses the whole site');
  assert.equal(k(429), 'rate-limited'); assert.equal(M.classifyResponse(429).host, true);
  assert.equal(k(503), 'unavailable'); assert.equal(M.classifyResponse(503).host, true);
  for (const c of [500, 502, 504]) { assert.equal(k(c), 'server-error'); assert.equal(M.classifyResponse(c).host, false, 'a server hiccup is not a restriction'); }
  assert.equal(k(404), 'gone'); assert.equal(k(410), 'gone');
  assert.equal(k(418), 'http-error');
  assert.equal(k(0, 'ERR_TIMED_OUT'), 'timeout');
  assert.equal(k(0, 'ERR_NAME_NOT_RESOLVED'), 'network');
  assert.equal(k(0, 'ERR_CONNECTION_REFUSED'), 'network');
  assert.equal(k(0, 'ERR_CERT_AUTHORITY_INVALID'), 'network');
  assert.equal(M.classifyResponse(0, 'ERR_CERT_AUTHORITY_INVALID').retryable, false, 'a certificate problem will not fix itself');
  assert.equal(M.classifyResponse(401).retryable, false, 'sign-in waits for the user, never auto-retries');
  assert.equal(k(429, 'ERR_ABORTED'), 'rate-limited', 'HTTP error code wins over load-error text (host cool-down must feed)');
  assert.equal(k(503, 'ERR_FAILED'), 'unavailable');
  assert.equal(M.classifyResponse(408).retryable, true); assert.equal(M.classifyResponse(425).retryable, true);
  for (const c of [400, 405, 451]) assert.equal(M.classifyResponse(c).retryable, false, c + ' must not retry on a loop');
});

test('Retry-After: delta-seconds and HTTP-date, clamped', () => {
  const now = Date.parse('Wed, 01 Jan 2025 00:00:00 GMT');
  assert.equal(M.parseRetryAfter('120', now), 120);
  assert.equal(M.parseRetryAfter('-5', now), null, 'negative delta is bogus'); assert.equal(M.parseRetryAfter('0', now), 0);
  assert.equal(M.parseRetryAfter(['45'], now), 45, 'header arrays from Electron');
  assert.equal(M.parseRetryAfter('Wed, 01 Jan 2025 00:02:00 GMT', now), 120);
  assert.equal(M.parseRetryAfter('Wed, 01 Jan 2024 00:00:00 GMT', now), 0, 'a past date means no wait');
  assert.equal(M.parseRetryAfter('99999999', now), 7 * 24 * 3600, 'capped at 7 days so a bogus header cannot park a task forever');
  assert.equal(M.parseRetryAfter('86400', now), 86400, 'a site instruction longer than 6h is honoured, not clamped to it');
  assert.equal(M.parseRetryAfter('1.5', now), 2, 'fractional seconds round UP');
  assert.equal(M.parseRetryAfter('0.2', now), 1);
  assert.equal(M.parseRetryAfter('120, 120', now), 120, 'a duplicated header joined by the network stack');
  assert.equal(M.parseRetryAfter('30, 120', now), 120, 'conflicting duplicates take the more conservative (larger) wait');
  assert.equal(M.parseRetryAfter(['45', '90'], now), 90, 'a header array takes the largest value');
  assert.equal(M.parseRetryAfter('Wed, 01 Jan 2025 00:02:00 GMT, Wed, 01 Jan 2025 00:03:00 GMT', now), 180, 'joined HTTP-dates (each has its own comma) are read whole');
  assert.equal(M.parseRetryAfter('', now), null);
  assert.equal(M.parseRetryAfter(null, now), null);
  assert.equal(M.parseRetryAfter('soon', now), null);
});

test('retry delay never lands before Retry-After, and keeps jitter when the minimum dominates', () => {
  const o = { base: 30, max: 600 };
  assert.ok(M.retryDelay(1, o, 300, 0) >= 300);
  assert.ok(M.retryDelay(1, o, 300, 1) > M.retryDelay(1, o, 300, 0), 'spread after the restriction lifts');
  assert.equal(M.retryDelay(5, o, 60, 0.5), M.backoffDelay(5, o, 0.5), 'backoff wins when it is longer');
  assert.equal(M.retryDelay(1, o, 0, 0.5), 30);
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
