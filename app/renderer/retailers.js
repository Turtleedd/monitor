// Retailer integrations. Each retailer is a plain description (no code), so one can be added, changed or
// switched off without touching the others. readRetailer() is the one page-side reader that understands
// these descriptions; it runs inside the task's page (via executeJavaScript), so it must stay self-contained.
// Loaded by index.html after lib.js (as window.MSR) and by the Node tests (require).
//
// A description can use any of these sources, tried in this order; anything a source leaves empty is
// filled from the generic reader (MSM.readProduct: JSON-LD, meta tags, visible page):
//   shopify: true                 the store's public product JSON at <product url>.js (Shopify's documented Ajax API)
//   state: { script, paths }      a JSON blob the page embeds (for example __NEXT_DATA__); paths are dotted
//                                 property paths, and '*' searches the blob for the first object that has the keys
//   sel: { name, price, sku, buy, buyAttr, soldOut, variants }   CSS selectors on the visible page
// Every field the retailer's own source supplied is listed in `got`, so the app can tell when a site's layout
// has changed (the retailer source finds nothing and the generic reader had to do all the work).
(function (root) {
  'use strict';

  const RETAILERS = [
    {
      id: 'pokemoncenter', name: 'Pokémon Center', hosts: ['pokemoncenter.com'],
      strict: true, sessions: 2, minEvery: 60, // the site limits sessions per shopper (about 2); the app warns above that, it never blocks
      state: { script: '#__NEXT_DATA__', paths: { product: '*:name,price' } },
      sel: { name: 'h1', price: '[class*=price i]', buy: 'button[class*=add-to-cart i],button[data-testid*=add-to-cart i]', soldOut: '[class*=sold-out i],[class*=out-of-stock i]' }
    },
    {
      id: 'target', name: 'Target', hosts: ['target.com'], minEvery: 30,
      sel: { name: 'h1[data-test="product-title"],h1', price: '[data-test="product-price"]', sku: '[data-test="item-details-specifications"] [data-test*=tcin i]', buy: 'button[data-test="shippingButton"],button[data-test="orderPickupButton"],button[data-test="shipItButton"]', soldOut: '[data-test="soldOutBlock"],[data-test="outOfStockMessage"]' }
    },
    {
      id: 'walmart', name: 'Walmart', hosts: ['walmart.com'], minEvery: 30,
      state: { script: '#__NEXT_DATA__', paths: { name: 'props.pageProps.initialData.data.product.name', price: 'props.pageProps.initialData.data.product.priceInfo.currentPrice.price', currency: 'props.pageProps.initialData.data.product.priceInfo.currentPrice.currencyUnit', avail: 'props.pageProps.initialData.data.product.availabilityStatus', sku: 'props.pageProps.initialData.data.product.usItemId' } },
      sel: { buy: 'button[data-automation-id="atc"]' }
    },
    {
      id: 'bestbuy', name: 'Best Buy', hosts: ['bestbuy.com', 'bestbuy.ca'], minEvery: 30,
      sel: { name: '.sku-title h1,h1', price: '.priceView-customer-price span,[data-testid="customer-price"] span', sku: '.sku .sku-value,.sku-value', buy: 'button.add-to-cart-button', buyAttr: ['data-button-state', 'ADD_TO_CART'], soldOut: 'button.add-to-cart-button[data-button-state="SOLD_OUT"]' }
    },
    {
      id: 'gamestop', name: 'GameStop', hosts: ['gamestop.com'], minEvery: 30,
      sel: { name: 'h1.product-name,h1', price: '.primary-details-row .actual-price,.price .actual-price', sku: '[data-pid]', buy: 'button.add-to-cart', soldOut: 'button.add-to-cart[disabled],.not-available' }
    },
    {
      id: 'shopify', name: 'Shopify store', hosts: [], detect: 'shopify', minEvery: 15, // any store running on Shopify
      shopify: true
    }
  ];
  const GENERIC = { id: 'generic', name: 'Any other site', hosts: [], minEvery: 15 };

  const hostOf = u => { try { return new URL(u).hostname.replace(/^www\./, '').toLowerCase(); } catch (e) { return ''; } };
  // The integration for an address. `hint` is what the page said about itself on the last load ('shopify').
  // Asked for on every scheduling pass and status line for the same few addresses, so each answer is kept.
  const FOR = new Map();
  function retailerFor(url, hint) {
    const k = String(url) + '\u0000' + (hint || ''); let x = FOR.get(k); if (x) return x;
    const h = hostOf(url);
    x = RETAILERS.find(r => r.hosts.some(y => h === y || h.endsWith('.' + y))) || (hint && RETAILERS.find(r => r.detect === hint)) || GENERIC;
    if (FOR.size > 5000) FOR.clear(); FOR.set(k, x); return x;
  }
  const byId = id => RETAILERS.find(r => r.id === id) || (id === 'generic' ? GENERIC : null);

  // ---------- runs inside the page ----------
  async function readRetailer(spec, generic) {
    const out = { name: '', price: null, currency: '', avail: '', sizes: [], sku: '', src: '', got: [], retailer: spec.id, hint: '' };
    const T = x => String(x == null ? '' : x).replace(/\s+/g, ' ').trim();
    const num = s => { if (s == null || s === '') return null; if (typeof s === 'number') return isFinite(s) ? s : null; const m = String(s).replace(/,(?=\d{3}\b)/g, '').match(/\d+(?:[.,]\d+)?/); return m ? parseFloat(m[0].replace(',', '.')) : null; };
    const av = v => v === true ? 'in' : v === false ? 'out' : /in.?stock|available|limited|pre.?order|^true$/i.test(T(v)) ? 'in' : /out.?of.?stock|sold.?out|unavailable|not.?available|^false$/i.test(T(v)) ? 'out' : '';
    const set = (k, v) => { if (v == null || v === '' || out[k] !== '' && out[k] != null && !(Array.isArray(out[k]) && !out[k].length)) return; out[k] = v; if (!out.got.includes(k)) out.got.push(k); };
    try { if (window.Shopify || document.querySelector('script[src*="cdn.shopify.com"],link[href*="cdn.shopify.com"]')) out.hint = 'shopify'; } catch (e) {}

    // Shopify's public product JSON
    if (spec.shopify && /\/products\/[^/?#]+/.test(location.pathname)) {
      try {
        const path = location.pathname.match(/^.*\/products\/[^/?#]+/)[0];
        const res = await fetch(path + '.js', { credentials: 'same-origin', headers: { accept: 'application/json' } });
        if (res.ok) {
          const p = await res.json();
          const vs = (p.variants || []).map(v => ({ v: T(v.title), in: !!v.available, sku: T(v.sku), price: typeof v.price === 'number' ? v.price / 100 : num(v.price) }));
          set('name', T(p.title));
          const prices = vs.filter(v => v.price != null).map(v => v.price); if (prices.length) set('price', Math.min(...prices));
          set('avail', p.available === true || vs.some(v => v.in) ? 'in' : 'out');
          if (vs.length > 1 || (vs[0] && vs[0].v && !/default title/i.test(vs[0].v))) set('sizes', vs.map(v => ({ v: v.v, in: v.in, sku: v.sku })));
          const cur = new URLSearchParams(location.search).get('variant');
          const chosen = (p.variants || []).find(v => String(v.id) === cur) || (p.variants || [])[0];
          if (chosen) set('sku', T(chosen.sku || chosen.id));
          try { set('currency', T(window.Shopify && window.Shopify.currency && window.Shopify.currency.active)); } catch (e) {}
        }
      } catch (e) {}
    }

    // Embedded page state (JSON)
    if (spec.state) {
      try {
        const el = document.querySelector(spec.state.script);
        const data = el ? JSON.parse(el.textContent) : null;
        const at = (o, p) => p.split('.').reduce((x, k) => x == null ? undefined : x[k], o);
        const find = (o, keys, depth) => {
          if (!o || typeof o !== 'object' || depth > 12) return null;
          if (!Array.isArray(o) && keys.every(k => o[k] != null)) return o;
          for (const v of Object.values(o)) { const f = find(v, keys, depth + 1); if (f) return f; }
          return null;
        };
        if (data) for (const [k, p] of Object.entries(spec.state.paths)) {
          if (p.startsWith('*:')) {
            const o = find(data, p.slice(2).split(','), 0); if (!o) continue;
            set('name', T(o.name || o.title));
            const pr = typeof o.price === 'object' && o.price ? (o.price.value ?? o.price.amount ?? o.price.current ?? o.price.listPrice) : o.price;
            set('price', num(pr));
            set('currency', T(o.currency || o.priceCurrency || (o.price && o.price.currency)));
            set('avail', av(o.availability ?? o.inStock ?? o.available ?? o.stockStatus ?? o.purchasable));
            set('sku', T(o.sku || o.id));
            const vs = o.variants || o.skus || o.options;
            if (Array.isArray(vs) && vs.length) set('sizes', vs.slice(0, 40).map(v => ({ v: T(v.size || v.name || v.title || v.label), in: av(v.availability ?? v.inStock ?? v.available ?? v.stockStatus) !== 'out', sku: T(v.sku || v.id) })).filter(v => v.v));
          } else {
            const v = at(data, p);
            if (k === 'price') set('price', num(v)); else if (k === 'avail') set('avail', av(v)); else set(k, T(v));
          }
        }
      } catch (e) {}
    }

    // The visible page
    if (spec.sel) {
      const s = spec.sel, q = x => x ? document.querySelector(x) : null;
      const vis = el => { if (!el) return false; const b = el.getBoundingClientRect(); return b.width > 0 && b.height > 0; };
      const n = q(s.name); if (n) set('name', T(n.innerText || n.textContent).slice(0, 160));
      const p = q(s.price); if (p) { const m = T(p.innerText || p.textContent).match(/[$€£¥]?\s?\d[\d.,]*/); if (m) { set('price', num(m[0])); if (!out.currency) out.currency = ({ '$': 'USD', '€': 'EUR', '£': 'GBP', '¥': 'JPY' })[(m[0].match(/[$€£¥]/) || [])[0]] || ''; } }
      const k = q(s.sku); if (k) set('sku', T(k.getAttribute('data-pid') || k.innerText || k.textContent).replace(/^(sku|tcin|item)\s*[:#]?\s*/i, ''));
      if (!out.avail) {
        const gone = s.soldOut && [...document.querySelectorAll(s.soldOut)].some(vis);
        const btn = s.buy && [...document.querySelectorAll(s.buy)].find(vis);
        const live = btn && !btn.disabled && btn.getAttribute('aria-disabled') !== 'true' && (!s.buyAttr || btn.getAttribute(s.buyAttr[0]) === s.buyAttr[1]);
        if (gone) set('avail', 'out'); else if (btn) set('avail', live ? 'in' : 'out');
      }
    }

    // Anything left empty comes from the generic reader
    let g = null; try { g = generic ? generic() : null; } catch (e) {}
    if (g) {
      for (const k of ['name', 'price', 'currency', 'avail']) if ((out[k] === '' || out[k] == null) && g[k] != null && g[k] !== '') out[k] = g[k];
      if (!out.sizes.length && g.sizes && g.sizes.length) out.sizes = g.sizes;
      out.src = out.got.length ? spec.id + (out.got.length < 3 ? '+' + (g.src || 'page') : '') : (g.src || '');
    } else out.src = spec.id;
    if (!out.avail && out.sizes.length) out.avail = out.sizes.some(x => x.in) ? 'in' : 'out';
    return out;
  }

  // How well a reading went for a retailer: 'ok' (its own source supplied the key facts), 'fallback'
  // (it found nothing and the generic reader stood in: the site's layout has probably changed), 'none'.
  function health(spec, p) {
    if (!p) return 'none';
    if (spec.id === 'generic') return p.price != null || p.avail ? 'ok' : 'none';
    const own = (p.got || []).filter(k => k === 'price' || k === 'avail').length;
    return own ? 'ok' : p.price != null || p.avail ? 'fallback' : 'none';
  }

  const R = { RETAILERS, GENERIC, retailerFor, byId, readRetailer, health, hostOf };
  if (typeof module === 'object' && module.exports) module.exports = R; else root.MSR = R;
})(typeof globalThis !== 'undefined' ? globalThis : this);
