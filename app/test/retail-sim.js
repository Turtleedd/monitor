// Simulated retailer sites for the integration tests. One HTTPS server answers for every retailer host;
// the app is started with --host-resolver-rules so www.bestbuy.com and the rest point here, and with
// --ignore-certificate-errors for the test-only certificate in fixtures/. Pages copy each retailer's
// structure (embedded JSON, element names), not their content. Nothing here talks to a real store.
const https = require('https');
const fs = require('fs');
const path = require('path');

const HOSTS = ['www.pokemoncenter.com', 'www.target.com', 'www.walmart.com', 'www.bestbuy.com', 'www.gamestop.com', 'www.toyshop-sim.com'];
const state = { inStock: false, price: 49.99, layout: 'normal' };
const page = (s, title, body) => { s.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); s.end(`<!doctype html><html><head><meta charset="utf-8"><title>${title}</title></head><body>${body}</body></html>`); };
const json = (s, o) => { s.writeHead(200, { 'content-type': 'application/json' }); s.end(JSON.stringify(o)); };

const sites = {
  'www.pokemoncenter.com': (u, s) => {
    if (state.layout === 'changed') // the integration's data is gone; only generic structured data is left
      return page(s, 'Pikachu Plush | Pokémon Center', `<script type="application/ld+json">${JSON.stringify({ '@type': 'Product', name: 'Pikachu Plush', offers: { price: state.price, priceCurrency: 'USD', availability: state.inStock ? 'https://schema.org/InStock' : 'https://schema.org/OutOfStock' } })}</script><h2>Pikachu Plush</h2>`);
    const data = { props: { pageProps: { product: { name: 'Pikachu Plush', sku: '701-03995', price: { value: state.price, currency: 'USD' }, availability: state.inStock ? 'InStock' : 'OutOfStock' } } } };
    page(s, 'Pikachu Plush | Pokémon Center', `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify(data)}</script><h1>Pikachu Plush</h1><div class="product-price">$${state.price}</div>${state.inStock ? '<button class="add-to-cart-btn">Add to Cart</button>' : '<div class="sold-out-label">Sold Out</div>'}`);
  },
  'www.target.com': (u, s) => page(s, 'Booster Bundle : Target', `<h1 data-test="product-title">Scarlet Booster Bundle</h1><span data-test="product-price">$26.99</span>
    <div data-test="item-details-specifications"><span data-test="tcin-label">TCIN: 88897654</span></div>
    ${state.inStock ? '<button data-test="shippingButton">Add to cart</button>' : '<div data-test="soldOutBlock">Sold out</div><button data-test="shippingButton" disabled>Add to cart</button>'}`),
  'www.walmart.com': (u, s) => {
    const data = { props: { pageProps: { initialData: { data: { product: { name: 'Elite Trainer Box', usItemId: '5551234', priceInfo: { currentPrice: { price: 59.97, currencyUnit: 'USD' } }, availabilityStatus: state.inStock ? 'IN_STOCK' : 'OUT_OF_STOCK' } } } } } };
    page(s, 'Elite Trainer Box - Walmart.com', `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify(data)}</script><h1>Elite Trainer Box</h1><span>Now $59.97</span>`);
  },
  'www.bestbuy.com': (u, s) => page(s, 'Collector Tin - Best Buy', `<div class="sku-title"><h1>Collector Tin</h1></div>
    <div class="priceView-customer-price"><span>$19.99</span></div><div class="sku"><span class="sku-value">6543210</span></div>
    <button class="add-to-cart-button" data-button-state="${state.inStock ? 'ADD_TO_CART' : 'SOLD_OUT'}">${state.inStock ? 'Add to Cart' : 'Sold Out'}</button>`),
  'www.gamestop.com': (u, s) => page(s, 'Battle Deck | GameStop', `<h1 class="product-name">Battle Deck</h1><div class="primary-details-row"><span class="actual-price">$14.99</span></div>
    <div data-pid="11223344"></div><button class="add-to-cart" ${state.inStock ? '' : 'disabled'}>Add to Cart</button>`),
  'www.toyshop-sim.com': (u, s) => { // a store running on Shopify
    if (u.pathname === '/products/pika-hoodie.js') return json(s, { title: 'Pika Hoodie', available: state.inStock, variants: [{ id: 1, title: 'S', sku: 'PH-S', available: false, price: 4500 }, { id: 2, title: 'M', sku: 'PH-M', available: state.inStock, price: 4500 }, { id: 3, title: 'L', sku: 'PH-L', available: state.inStock, price: 4800 }] });
    page(s, 'Pika Hoodie – Toyshop', `<script>window.Shopify = { shop: 'toyshop', currency: { active: 'USD' } };</script><h1>Pika Hoodie</h1><span class="price">$45.00</span>`);
  }
};

function start() {
  const hits = {};
  const server = https.createServer({ key: fs.readFileSync(path.join(__dirname, 'fixtures', 'sim-key.pem')), cert: fs.readFileSync(path.join(__dirname, 'fixtures', 'sim-cert.pem')) }, (q, s) => {
    const host = (q.headers.host || '').split(':')[0], u = new URL(q.url, 'https://' + host);
    hits[host + u.pathname] = (hits[host + u.pathname] || 0) + 1;
    const site = sites[host];
    if (!site) { s.writeHead(404); return s.end('no such simulated site'); }
    site(u, s);
  });
  const sockets = new Set(); server.on('connection', c => { sockets.add(c); c.on('close', () => sockets.delete(c)); });
  const close = () => { for (const c of sockets) c.destroy(); server.close(); };
  return new Promise(res => server.listen(0, '127.0.0.1', () => res({ server, state, hits, close, port: server.address().port, rules: HOSTS.map(h => `MAP ${h} 127.0.0.1:${server.address().port}`).join(', ') })));
}
module.exports = { start, HOSTS, state };
