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
      strict: true, sessions: 2, minEvery: 60, pace: { maxConc: 2, minGap: 1 }, // maxConc = page navigations in progress at once (a slot is held until DOM-ready), minGap = seconds between navigation starts. The site limits sessions per shopper (about 2); the app warns above that and never blocks your own tasks, but a shared-check follower stays closed on an alert once `sessions` are open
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
  function retailerFor(url, hint) {
    const h = hostOf(url);
    return RETAILERS.find(r => r.hosts.some(x => h === x || h.endsWith('.' + x))) || (hint && RETAILERS.find(r => r.detect === hint)) || GENERIC;
  }
  const byId = id => RETAILERS.find(r => r.id === id) || (id === 'generic' ? GENERIC : null);

  // ---------- runs inside the page ----------
  async function readRetailer(spec, generic) {
    const out = { name: '', price: null, currency: '', avail: '', sizes: [], sku: '', src: '', got: [], retailer: spec.id, hint: '', confidence: '', issues: [] };
    const T = x => String(x == null ? '' : x).replace(/\s+/g, ' ').trim();
    const num = s => { if (s == null || s === '') return null; if (typeof s === 'number') return isFinite(s) ? s : null; const m = String(s).replace(/,(?=\d{3}\b)/g, '').match(/\d+(?:[.,]\d+)?/); return m ? parseFloat(m[0].replace(',', '.')) : null; };
    // Negative states first: "Unavailable" and "NotAvailable" contain "available".
    const av = v => v === true ? 'in' : v === false ? 'out' : /out.?of.?stock|sold.?out|unavailable|not.?available|not.?in.?stock|discontinued|^false$/i.test(T(v)) ? 'out' : /in.?stock|limited.?availability|available|limited|pre.?order|back.?order|^true$/i.test(T(v)) ? 'in' : '';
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
          if (vs.length > 1 || (vs[0] && vs[0].v && !/default title/i.test(vs[0].v))) set('sizes', vs.map(v => { const s = { v: v.v, in: v.in, sku: v.sku }; if (v.price != null) s.price = v.price; return s; }));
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
        const priceOf = o => num(typeof o?.price === 'object' && o.price ? (o.price.value ?? o.price.amount ?? o.price.current ?? o.price.listPrice ?? o.price.formatted ?? o.price.sale ?? o.price.display) : (o?.price ?? o?.salePrice ?? o?.currentPrice ?? o?.formattedPrice));
        // Embedded state often contains recommendations as well as the main product, and the first
        // {name, price} object is not necessarily the product being watched. Collect candidates and
        // score them against the page identity (SKU/id in the address, heading and title) instead.
        const find = (o, keys) => {
          const candidates = [];
          let visited = 0;
          const walk = (x, depth) => {
            if (!x || typeof x !== 'object' || depth > 12 || visited++ > 20000 || candidates.length >= 200) return;
            if (!Array.isArray(x) && keys.every(k => x[k] != null) && priceOf(x) > 0) { candidates.push(x); return; } // a product's variants are not rival products
            for (const v of Object.values(x)) walk(v, depth + 1);
          };
          walk(o, 0);
          if (!candidates.length) return null;
          if (candidates.length === 1) return candidates[0];
          const norm = s => T(s).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
          const compact = s => norm(s).replace(/\s+/g, '');
          const heading = norm(document.querySelector('h1')?.innerText || document.querySelector('h1')?.textContent || '');
          const title = norm(document.title || '');
          const path = compact(location.pathname || '');
          const score = x => {
            let n = 0;
            const id = compact(x.sku || x.id || x.productId || x.itemId || '');
            if (id.length >= 4 && path.includes(id)) n += 100;
            const name = norm(x.name || x.title || '');
            const phrase = (hay, needle) => !!needle && (' ' + hay + ' ').includes(' ' + needle + ' ');
            if (name && heading && name === heading) n += 80;
            else if (name && heading && (phrase(heading, name) || phrase(name, heading))) n += 60;
            else if (name && phrase(title, name)) n += 40;
            else if (name) {
              const words = [...new Set(name.split(' ').filter(w => w.length > 2))];
              if (words.length) n += 30 * words.filter(w => heading.split(' ').includes(w) || title.split(' ').includes(w)).length / words.length;
            }
            if (x.availability != null || x.inStock != null || x.available != null || x.stockStatus != null) n += 10;
            if (x.sku || x.id) n += 5;
            if (Array.isArray(x.variants) || Array.isArray(x.skus)) n += 5;
            return n;
          };
          const ranked = candidates.map(x => ({ x, score: score(x) })).sort((a, b) => b.score - a.score);
          // With several plausible products and no identity signal, guessing is worse than falling
          // back to the visible page / generic reader.
          if (ranked[0].score < 20 || (ranked[1] && ranked[0].score - ranked[1].score < 15 && ranked[0].score < 100)) { out.issues.push('embedded product data could not be matched to this page'); return null; }
          return ranked[0].x;
        };
        if (data) for (const [k, p] of Object.entries(spec.state.paths)) {
          if (p.startsWith('*:')) {
            const o = find(data, p.slice(2).split(',')); if (!o) continue;
            set('name', T(o.name || o.title));
            set('price', priceOf(o));
            set('currency', T(o.currency || o.priceCurrency || (o.price && o.price.currency)));
            set('avail', av(o.availability ?? o.inStock ?? o.available ?? o.stockStatus ?? o.purchasable));
            set('sku', T(o.sku || o.id));
            const vs = o.variants || o.skus || o.options;
            if (Array.isArray(vs) && vs.length) {
              let anyKnown = false;
              const sizes = vs.slice(0, 40).map(v => {
                const state = av(v.availability ?? v.inStock ?? v.available ?? v.stockStatus);
                const qtyRaw = v.quantity ?? v.inventoryQuantity ?? v.stock;
                const qty = qtyRaw == null ? NaN : +qtyRaw;
                if (state || isFinite(qty)) anyKnown = true;
                const known = !!(state || isFinite(qty));
                const s = { v: T(v.size || v.name || v.title || v.label), in: state ? state === 'in' : qty > 0, known, sku: T(v.sku || v.id) };
                const pr = priceOf(v); if (pr != null) s.price = pr;
                return s;
              }).filter(v => v.v);
              // Variant labels with no stock information must not be reported as sold out.
              if (anyKnown && sizes.length) set('sizes', sizes.filter(x => x.known).map(({ known, ...x }) => x));
            }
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

    // Anything left empty comes from the generic reader — unless the retailer's own source
    // already supplied every key fact (name, price, availability, SKU). Then the generic
    // full-page scan (JSON-LD walk + visible-page search) is pure overhead on every check,
    // which matters when many tasks share one site. Missing any key fact, or a layout-change
    // fallback, still runs it for the missing fields and the cross-check below.
    const complete = ['name', 'price', 'avail', 'sku'].every(k => out.got.includes(k)) && out.currency && !out.issues.length && (!spec.wantSizes || out.sizes.length); // size alerts need the size scan; missing currency/issues need the cross-check
    let g = null; try { g = !complete && generic ? generic() : null; } catch (e) {}
    if (g) {
      for (const k of ['name', 'price', 'currency', 'avail']) if ((out[k] === '' || out[k] == null) && g[k] != null && g[k] !== '') out[k] = g[k];
      if (!out.sizes.length && g.sizes && g.sizes.length) out.sizes = g.sizes;
      out.src = out.got.length ? spec.id + (out.got.length < 3 ? '+' + (g.src || 'page') : '') : (g.src || '');
    } else out.src = spec.id;
    if (!out.avail && out.sizes.length) out.avail = out.sizes.some(x => x.in) ? 'in' : 'out';
    // Confidence is about agreement between independent sources, not just whether a value was found.
    // A disagreement does not suppress an alert (a restock is time-sensitive); it is carried with the
    // reading so the UI and diagnostics can say the sources disagreed.
    if (g && spec.id !== 'generic') {
      if (out.got.includes('price') && g.price != null) {
        const known = [out.price, ...(out.sizes || []).map(s => s.price)].filter(x => x != null);
        if (!known.some(x => Math.abs(x - g.price) <= Math.max(0.01, Math.abs(g.price) * 0.01))) out.issues.push('retailer and page prices disagree');
      }
      if (out.got.includes('avail') && g.avail && out.avail && g.avail !== out.avail) { out.issues.push('retailer and page stock readings disagree'); out.avail = g.avail; } // the visible page wins over embedded data
    }
    const ownKeyFacts = out.got.filter(k => k === 'price' || k === 'avail').length;
    out.confidence = out.issues.length ? 'low'
      : ownKeyFacts === 2 ? 'high'
      : ownKeyFacts === 1 || (g && g.src === 'json-ld') ? 'medium'
      : out.price != null || out.avail ? 'medium' : ''; // one source only: not a disagreement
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

  // Exported for tests; readRetailer carries its own copy because it runs inside the page.
  function availability(v) {
    if (v === true) return 'in';
    if (v === false) return 'out';
    const x = String(v || '');
    if (/out.?of.?stock|sold.?out|unavailable|not.?available|not.?in.?stock|discontinued|^false$/i.test(x)) return 'out';
    if (/in.?stock|limited.?availability|available|limited|pre.?order|back.?order|^true$/i.test(x)) return 'in';
    return '';
  }

  // How many more of a retailer's tasks may open a browser before its sessions-per-shopper limit (`sessions`) is reached.
  // Infinity when the retailer has no limit set (generic sites, most retailers): nothing is capped there.
  function sessionRoom(spec, open) {
    const lim = (spec && +spec.sessions) || 0;
    return lim > 0 ? Math.max(0, lim - Math.max(0, +open || 0)) : Infinity;
  }

  const R = { RETAILERS, GENERIC, retailerFor, byId, readRetailer, health, hostOf, availability, sessionRoom };
  if (typeof module === 'object' && module.exports) module.exports = R; else root.MSR = R;
})(typeof globalThis !== 'undefined' ? globalThis : this);
