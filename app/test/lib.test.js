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
