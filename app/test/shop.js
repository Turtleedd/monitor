// A tiny fake shop used by the end-to-end tests. Nothing here talks to a real store.
// GET /set?key=value changes what the pages show; GET /hits returns how often each page was loaded, GET /times when.
const http = require('http');

function start(port = 0) {
  const state = { price: '129.99', in9: true, in10: false, in11: true, plainPrice: '$59.00', rateFails: 2 };
  const hits = {}, times = {};
  const page = (s, body, code = 200, headers = {}) => { s.writeHead(code, { 'content-type': 'text/html; charset=utf-8', ...headers }); s.end(body); };
  const avail = on => 'https://schema.org/' + (on ? 'InStock' : 'OutOfStock');
  const server = http.createServer((q, s) => {
    const u = new URL(q.url, 'http://x'), p = u.pathname;
    hits[p] = (hits[p] || 0) + 1; (times[p] = times[p] || []).push(Date.now());
    if (p === '/set') { for (const [k, v] of u.searchParams) state[k] = v === 'true' ? true : v === 'false' ? false : v; return page(s, 'ok'); }
    if (p === '/hits') { s.writeHead(200, { 'content-type': 'application/json' }); return s.end(JSON.stringify(hits)); }
    if (p === '/times') { s.writeHead(200, { 'content-type': 'application/json' }); return s.end(JSON.stringify(times)); }
    if (p === '/product/runner') {
      const v = (size, on) => ({ '@type': 'Product', size, offers: { '@type': 'Offer', price: state.price, priceCurrency: 'USD', availability: avail(on) } });
      const ld = { '@context': 'https://schema.org', '@type': 'ProductGroup', name: 'Trail Runner 3', hasVariant: [v('9', state.in9), v('10', state.in10), v('11', state.in11)] };
      return page(s, `<title>Trail Runner 3 | Test Shop</title><script type="application/ld+json">${JSON.stringify(ld)}</script><h1>Trail Runner 3</h1><button>Add to cart</button>`);
    }
    if (p === '/product/hoodie') return page(s, `<title>Hoodie | Test Shop</title><h1>Fleece Hoodie</h1><span class="price">${state.plainPrice}</span><select name="size"><option value="">Select size</option><option value="s">S</option><option value="m" disabled>M - Sold out</option><option value="l">L</option></select><button>Add to cart</button>`);
    // A sign-in pop-up like "Sign in with ...": it sets a cookie and reports back to the page that opened it.
    if (p === '/login-page') return page(s, `<title>Login page</title><h1>Account</h1><p><a id="tco" href="https://t.co/abc123" style="display:inline-block;padding:20px">shop.invalid/drop/42</a></p><script>addEventListener('message', e => { if (e.data === 'signed-in') document.title = 'got ' + e.data; });</script>`);
    if (p === '/popup-signin') return page(s, `<title>Sign in</title><script>document.cookie = 'pop=1; max-age=3600; path=/'; opener && opener.postMessage('signed-in', '*'); setTimeout(() => close(), 300);</script>`);
    if (p === '/product/cap') { // /set?capCode=500|410 makes the same product page answer with that error (reading-preservation tests)
      const ra = state.capRA ? { 'retry-after': String(state.capRA) } : {}; // /set?capRA=600 adds a Retry-After to those error answers
      if (+state.capCode === 500) return page(s, '<title>Server Error</title>Oops', 500, ra);
      if (+state.capCode === 410) return page(s, '<title>Gone</title>No longer available', 410, ra);
      return page(s, `<title>Cap | Test Shop</title><h1>Logo Cap</h1><div class="product-price">$25.50</div><p>Sold out</p>`);
    }
    if (p === '/product/busy') {
      if (state.rateFails > 0) { state.rateFails--; return page(s, '<title>Too Many Requests</title>Slow down', 429); }
      return page(s, '<title>Busy item</title><h1>Busy item</h1><span class="price">$10.00</span><button>Add to cart</button>');
    }
    // A stand-in robot check that goes away by itself after a few seconds, the way it would once you solved it.
    // A step only you can do: a button and a field (used by the solve panel tests)
    if (p === '/press') return page(s, `<title>Press page</title><style>body{margin:0}button{position:absolute;left:100px;top:100px;width:200px;height:80px}input{position:absolute;left:100px;top:220px;width:240px;height:40px}</style><button onclick="document.title='pressed'">Confirm I'm here</button><input id="f">`);
    if (p === '/hold-check') return page(s, `<title>Hold | Test Shop</title><div class="g-recaptcha" style="width:300px;height:80px;background:#ddd">robot check</div>`);
    if (p === '/check') return page(s, `<title>Checkout | Test Shop</title><h1>One moment</h1><div class="g-recaptcha" style="width:300px;height:80px;background:#ddd">robot check</div><script>setTimeout(() => document.querySelector('.g-recaptcha').remove(), ${+state.checkMs || 6000})</script>`);
    if (p === '/login-set') { s.setHeader('set-cookie', 'sid=abc123; Path=/; Max-Age=86400'); return page(s, '<title>Signed in now</title>ok'); }
    if (p === '/whoami') return page(s, /sid=abc123/.test(q.headers.cookie || '') ? '<title>Hello again</title>' : '<title>Not signed in</title>');
    if (p === '/slow') return setTimeout(() => page(s, '<title>Slow page</title>slow'), 2500);
    if (p === '/hang') return; // never answers
    // Website setup pages for the 3.0 tests: a sign-in redirect, an age gate, terms at checkout, a cookie banner and a country picker.
    if (p === '/product/members') return state.signedIn ? page(s, `<title>Members Tee | Test Shop</title><h1>Members Tee</h1><span class="price">$30.00</span><button>Add to cart</button>`) : (s.writeHead(302, { location: '/account/login?next=/product/members' }), s.end());
    if (p === '/account/login') return page(s, `<title>Sign in | Test Shop</title><h1>Sign in</h1><form action="/do-login"><input name="email" type="email"><input name="password" type="password"><button>Sign in</button></form>`);
    if (p === '/do-login') { state.signedIn = true; s.writeHead(302, { location: '/product/members' }); return s.end(); }
    if (p === '/product/wine') return page(s, `<title>Wine Glass | Test Shop</title><h1>Wine Glass</h1><span class="price">$12.00</span><button>Add to cart</button>
      <div role="dialog" id="agegate" style="position:fixed;inset:0;background:#fff"><p>Are you 21 or older?</p><button id="yes" onclick="document.getElementById('agegate').remove()">Yes</button><button>No</button></div>`);
    if (p === '/checkout/terms') return page(s, `<title>Checkout | Test Shop</title><h1>Checkout</h1><label><input type="checkbox" id="tos"> I agree to the Terms and Conditions</label><button onclick="document.title='PLACED'">Place order</button>`);
    if (p === '/product/cookies') return page(s, `<title>Cookie Mug | Test Shop</title><h1>Cookie Mug</h1><span class="price">$9.00</span><button>Add to cart</button>
      <div id="cookie-banner" class="cookie-consent"><p>We use cookies.</p><button onclick="document.title='ACCEPTED';this.parentNode.remove()">Accept all</button><button onclick="document.title='REJECTED';this.parentNode.remove()">Reject all</button></div>`);
    if (p === '/product/region') return page(s, `<title>Region Tee | Test Shop</title><h1>Region Tee</h1><span class="price">$20.00</span><button>Add to cart</button>
      <div role="dialog" class="country-modal"><p>Choose your country</p><select id="c" onchange="document.title='Country: '+this.value"><option value="">Select</option><option value="us">United States</option><option value="ca">Canada</option></select></div>`);
    // Queue-to-cart flow: a waiting room that lets you through to the product after a few seconds.
    if (p === '/queue/drop') return page(s, `<title>Waiting room</title><h1>You are in the queue</h1><p>Please wait. Your estimated wait is short.</p><script>setTimeout(() => location.href = '/product/queuebox', 4000)</script>`);
    if (p === '/product/queuebox') return page(s, `<title>Elite Trainer Box | Test Shop</title><h1>Elite Trainer Box</h1><span class="price">$49.99</span><button onclick="location.href='/cart'">Add to cart</button>`);
    if (p === '/cart') return page(s, '<title>Your cart</title><h1>Cart</h1><p>Elite Trainer Box</p>');
    if (p === '/denied') return page(s, '<title>Access Denied</title>Access denied', 403);
    if (p === '/product/busy-ra') return page(s, '<title>Too Many Requests</title>Slow down', 429, { 'retry-after': '600' });
    if (p === '/product/unavailable') return page(s, '<title>Service Unavailable</title>Down for maintenance', 503, { 'retry-after': new Date(Date.now() + 180000).toUTCString() });
    if (p === '/product/server-error') return page(s, '<title>Server Error</title>Oops', 500);
    if (p === '/product/auth') return page(s, '<title>Sign in</title>Authentication required', 401);
    if (p === '/product/gone') return page(s, '<title>Gone</title>No longer available', 410);
    // A full purchase flow for the auto add-to-cart / auto-checkout tests: product (with sizes) → cart → checkout → order.
    if (p === '/product/auto') return page(s, `<title>Auto Trainer | Test Shop</title><h1>Auto Trainer</h1><span class="price">$80.00</span>
      <select name="size"><option value="">Select size</option><option value="s">S</option><option value="m" disabled>M - Sold out</option><option value="l">L</option></select>
      <button onclick="location.href='/cart/auto?size=' + encodeURIComponent(document.querySelector('select').value)">Add to cart</button>`);
    if (p === '/cart/auto') return page(s, `<title>Cart | Test Shop</title><h1>Your cart</h1><p>1 × Auto Trainer (L)</p><button onclick="location.href='/checkout/auto'">Checkout</button>`);
    if (p === '/checkout/auto') return page(s, `<title>Checkout | Test Shop</title><h1>Checkout</h1>
      <form onsubmit="return false"><label>Email<input id="email" name="email" autocomplete="email"></label>
      <label>First name<input name="fname" autocomplete="given-name"></label><label>Last name<input name="lname" autocomplete="family-name"></label>
      <label>Address<input name="addr" autocomplete="address-line1"></label><label>City<input name="city" autocomplete="address-level2"></label>
      <label>ZIP<input name="zip" autocomplete="postal-code"></label>
      <label>Card number<input name="cc" autocomplete="cc-number"></label><label>Expiry<input name="exp" autocomplete="cc-exp"></label>
      <label>CVV<input id="cvv" name="cvv" autocomplete="cc-csc"></label></form>
      <button id="place" onclick="document.getElementById('cvv').value ? location.href='/order/auto' : (document.title='NO CVV')">Place order</button>`);
    if (p === '/order/auto') return page(s, '<title>Thank you | Test Shop</title><h1>Thank you for your order</h1><p>Order number 42 confirmed</p>');
    page(s, '<title>Not found</title>nf', 404);
  });
  const socks = new Set(); server.on('connection', c => { socks.add(c); c.on('close', () => socks.delete(c)); });
  const close = () => { server.close(); socks.forEach(c => c.destroy()); };
  return new Promise(res => server.listen(port, '127.0.0.1', () => res({ server, state, hits, close, url: `http://127.0.0.1:${server.address().port}` })));
}
module.exports = { start };
if (require.main === module) start(+process.argv[2] || 8790).then(x => console.log('Test shop on ' + x.url));
