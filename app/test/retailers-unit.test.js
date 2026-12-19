// Unit tests for renderer/retailers.js page-side reading, with a stubbed page.
// The full simulated-retailer behaviour is covered by retailers.test.js in the real app.
const test = require('node:test');
const assert = require('node:assert/strict');
const R = require('../renderer/retailers');

function stubPage({ title = '', heading = '', pathname = '/', search = '', nextData = null, fetchImpl = null } = {}) {
  const saved = { window: global.window, document: global.document, location: global.location, fetch: global.fetch };
  global.window = {};
  global.location = { pathname, search };
  global.document = {
    title,
    querySelector: sel => {
      if (sel === '#__NEXT_DATA__' && nextData) return { textContent: JSON.stringify(nextData) };
      if (sel === 'h1' && heading) return { innerText: heading, textContent: heading, getBoundingClientRect: () => ({ width: 100, height: 20 }) };
      return null;
    },
    querySelectorAll: () => []
  };
  if (fetchImpl) global.fetch = fetchImpl;
  return () => { global.window = saved.window; global.document = saved.document; global.location = saved.location; global.fetch = saved.fetch; };
}

test('availability: negative states win over positive substrings', () => {
  for (const v of ['Unavailable', 'NotAvailable', 'NOT_AVAILABLE', 'OutOfStock', 'OUT_OF_STOCK', 'SoldOut', false]) assert.equal(R.availability(v), 'out', String(v));
  for (const v of ['InStock', 'IN_STOCK', 'Available', 'LimitedAvailability', 'PreOrder', true]) assert.equal(R.availability(v), 'in', String(v));
  assert.equal(R.availability('unknown'), '');
});

test('embedded state: the watched product is chosen over an earlier recommendation', async () => {
  const restore = stubPage({
    title: 'Pikachu Plush | Pokémon Center',
    heading: 'Pikachu Plush',
    pathname: '/product/701-03995/pikachu-plush',
    nextData: {
      props: {
        recommendations: [{ name: 'Other Plush', price: 9.99, sku: '999-00000', availability: 'InStock' }],
        pageProps: {
          product: {
            name: 'Pikachu Plush', sku: '701-03995',
            price: { value: 49.99, currency: 'USD' },
            availability: 'Unavailable',
            variants: [{ name: 'M', sku: '701-03995-M', available: false, price: 49.99 }]
          }
        }
      }
    }
  });
  try {
    const spec = R.byId('pokemoncenter');
    const generic = () => ({ name: 'Pikachu Plush', price: 49.99, currency: 'USD', avail: 'out', sizes: [], src: 'json-ld' });
    const p = await R.readRetailer(spec, generic);
    assert.equal(p.name, 'Pikachu Plush');
    assert.equal(p.price, 49.99);
    assert.equal(p.avail, 'out', 'Unavailable is out of stock, not in stock');
    assert.equal(p.sku, '701-03995');
    assert.deepEqual(p.sizes, [{ v: 'M', in: false, sku: '701-03995-M', price: 49.99 }]);
    assert.equal(p.confidence, 'high');
    assert.deepEqual(p.issues, []);
  } finally { restore(); }
});

test('embedded state: unmatched candidates fall back instead of guessing', async () => {
  const restore = stubPage({
    title: 'Some product',
    heading: 'Some product',
    pathname: '/product/abc',
    nextData: { items: [
      { name: 'Alpha Widget', price: 10, availability: 'InStock' },
      { name: 'Beta Widget', price: 20, availability: 'InStock' }
    ] }
  });
  try {
    const p = await R.readRetailer(R.byId('pokemoncenter'), () => ({ name: 'Some product', price: 30, currency: 'USD', avail: 'out', sizes: [], src: 'json-ld' }));
    assert.equal(p.name, 'Some product');
    assert.equal(p.price, 30);
    assert.equal(p.avail, 'out');
    assert.equal(p.confidence, 'low');
    assert.match(p.issues.join(' '), /could not be matched/);
  } finally { restore(); }
});

test('Shopify: variant prices are kept with each variant', async () => {
  const restore = stubPage({
    title: 'Pika Hoodie',
    heading: 'Pika Hoodie',
    pathname: '/products/pika-hoodie',
    fetchImpl: async () => ({
      ok: true,
      json: async () => ({
        title: 'Pika Hoodie', available: true,
        variants: [
          { id: 1, title: 'S', sku: 'PH-S', available: false, price: 4000 },
          { id: 2, title: 'M', sku: 'PH-M', available: true, price: 4500 }
        ]
      })
    })
  });
  try {
    const p = await R.readRetailer(R.byId('shopify'), () => ({ name: 'Pika Hoodie', price: 45, currency: 'USD', avail: 'in', sizes: [], src: 'page' }));
    assert.deepEqual(p.sizes, [
      { v: 'S', in: false, sku: 'PH-S', price: 40 },
      { v: 'M', in: true, sku: 'PH-M', price: 45 }
    ]);
    assert.equal(p.confidence, 'high', 'page price matching a variant price is not a disagreement');
  } finally { restore(); }
});

test('confidence drops when retailer and page readings disagree', async () => {
  // No SKU in the retailer data, so the reading is incomplete and the generic cross-check runs.
  // (A complete name+price+availability+SKU retailer reading is trusted without the scan —
  // see the generic-skip test below.)
  const restore = stubPage({
    title: 'Pikachu Plush | Pokémon Center',
    heading: 'Pikachu Plush',
    pathname: '/product/701-03995/pikachu-plush',
    nextData: { product: { name: 'Pikachu Plush', price: 49.99, availability: 'InStock' } }
  });
  try {
    const p = await R.readRetailer(R.byId('pokemoncenter'), () => ({ name: 'Pikachu Plush', price: 39.99, currency: 'USD', avail: 'out', sizes: [], src: 'page' }));
    assert.equal(p.confidence, 'low');
    assert.equal(p.issues.length, 2);
  } finally { restore(); }
});

test('embedded state: a substring recommendation does not beat the exact product', async () => {
  const restore = stubPage({
    title: 'Pikachu Plush', heading: 'Pikachu Plush', pathname: '/product/pikachu-plush',
    nextData: { items: [
      { name: 'Pikachu', price: 5, availability: 'InStock' },
      { name: 'Pikachu Plush', price: 49.99, availability: 'OutOfStock',
        variants: [{ name: 'L', price: 55, available: true }] }
    ] }
  });
  try {
    const p = await R.readRetailer(R.byId('pokemoncenter'), () => ({ name: 'Pikachu Plush', price: 49.99, currency: 'USD', avail: 'out', sizes: [], src: 'page' }));
    assert.equal(p.name, 'Pikachu Plush');
    assert.equal(p.price, 49.99);
    assert.equal(p.avail, 'out');
    assert.deepEqual(p.sizes.map(s => s.v), ['L'], 'variants are sizes, not rival products');
  } finally { restore(); }
});

test('confidence: a single visible-page source is not a disagreement', async () => {
  const restore = stubPage({ title: 'Widget', heading: 'Widget', pathname: '/product/widget' });
  try {
    const p = await R.readRetailer(R.GENERIC, () => ({ name: 'Widget', price: 10, currency: 'USD', avail: 'in', sizes: [], src: 'page' }));
    assert.equal(p.confidence, 'medium');
    assert.deepEqual(p.issues, []);
  } finally { restore(); }
});

test('generic reader is skipped when the retailer supplied every key fact, and runs when one is missing', async () => {
  const full = { product: { name: 'Mug', price: { formatted: '$9.99' }, currency: 'USD', availability: 'InStock', sku: 'MUG-1' } };
  let restore = stubPage({ title: 'Mug', heading: 'Mug', pathname: '/product/mug', nextData: full });
  try {
    let calls = 0;
    const p = await R.readRetailer(R.byId('pokemoncenter'), () => { calls++; return { name: 'Wrong', price: 1, currency: '', avail: 'out', sizes: [], src: 'page' }; });
    assert.equal(calls, 0, 'name+price+availability+SKU from the retailer: no generic full-page scan');
    assert.equal(p.price, 9.99); assert.equal(p.confidence, 'high'); assert.equal(p.src, 'pokemoncenter');
  } finally { restore(); }
  restore = stubPage({ title: 'Mug', heading: 'Mug', pathname: '/product/mug', nextData: { product: { name: 'Mug', price: 9.99, availability: 'InStock' } } });
  try {
    let calls = 0;
    const p = await R.readRetailer(R.byId('pokemoncenter'), () => { calls++; return { name: 'Mug', price: 9.99, currency: 'USD', avail: 'in', sizes: [], src: 'json-ld' }; });
    assert.equal(calls, 1, 'SKU missing: generic reader still runs for the missing field/cross-check');
    assert.equal(p.price, 9.99);
  } finally { restore(); }
});

test('embedded state: formatted prices still count as candidates', async () => {
  const restore = stubPage({
    title: 'Mug', heading: 'Mug', pathname: '/product/mug',
    nextData: { product: { name: 'Mug', price: { formatted: '$9.99' }, availability: 'InStock', sku: 'MUG-1' } }
  });
  try {
    const p = await R.readRetailer(R.byId('pokemoncenter'), () => ({ name: '', price: null, currency: '', avail: '', sizes: [], src: 'page' }));
    assert.equal(p.name, 'Mug'); assert.equal(p.price, 9.99); assert.equal(p.sku, 'MUG-1');
  } finally { restore(); }
});

test('sessions-per-shopper room: Pokémon Center has 2, retailers without a limit are never capped', () => {
  const pc = R.byId('pokemoncenter');
  assert.equal(pc.sessions, 2);
  assert.equal(R.sessionRoom(pc, 0), 2);
  assert.equal(R.sessionRoom(pc, 1), 1);
  assert.equal(R.sessionRoom(pc, 2), 0, 'the leader plus one follower fill both sessions: a third stays closed');
  assert.equal(R.sessionRoom(pc, 7), 0, 'never negative');
  assert.equal(R.sessionRoom(pc, -3), 2, 'a bad count is treated as none open');
  for (const id of ['target', 'walmart', 'bestbuy', 'gamestop', 'shopify', 'generic']) {
    assert.equal(R.byId(id).sessions, undefined, id + ' has no session limit');
    assert.equal(R.sessionRoom(R.byId(id), 50), Infinity, id + ' is never capped (current behaviour)');
  }
  assert.equal(R.sessionRoom(null, 3), Infinity);
});

test('Pokémon Center pace floors are navigation counts (slot held until DOM-ready), unchanged', () => {
  const pc = R.byId('pokemoncenter');
  assert.deepEqual(pc.pace, { maxConc: 2, minGap: 1 });
  assert.equal(pc.minEvery, 60);
});
