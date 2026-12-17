// Shared, side-effect-free helpers for the monitor UI.
// Loaded by index.html before ui.js (as window.MSM) and by the Node tests (require).
// readProduct runs inside a task's page via executeJavaScript, so it must stay self-contained.
(function (root) {
  'use strict';

  // ---------- product reading (runs inside the shop's page) ----------
  // Returns { name, price, currency, avail: 'in' | 'out' | '', sizes: [{ v, in }], src }.
  // Sources, best first: schema.org JSON-LD (Product, ProductGroup, offers, hasVariant),
  // product meta tags, microdata, then the visible page (price text, size menus, sold-out wording).
  function readProduct() {
    const out = { name: '', price: null, currency: '', avail: '', sizes: [], src: '' };
    const num = s => {
      if (s == null) return null;
      if (typeof s === 'number') return isFinite(s) ? s : null;
      let x = String(s).replace(/[^\d.,]/g, '');
      if (!x) return null;
      const lc = x.lastIndexOf(','), ld = x.lastIndexOf('.');
      if (lc > -1 && ld > -1) x = lc > ld ? x.replace(/\./g, '').replace(',', '.') : x.replace(/,/g, '');
      else if (lc > -1) x = /,\d{2}$/.test(x) ? x.replace(/\./g, '').replace(',', '.') : x.replace(/,/g, '');
      const n = parseFloat(x);
      return isFinite(n) ? n : null;
    };
    const avOf = v => /InStock|LimitedAvailability|OnlineOnly|InStoreOnly|PreOrder|PreSale|BackOrder/i.test(v || '') ? 'in' : /OutOfStock|SoldOut|Discontinued|Unavailable/i.test(v || '') ? 'out' : '';
    const T = x => String(x == null ? '' : x).replace(/\s+/g, ' ').trim();

    // 1) JSON-LD
    const nodes = [];
    const walk = x => {
      if (!x || typeof x !== 'object') return;
      if (Array.isArray(x)) { x.forEach(walk); return; }
      const ty = [].concat(x['@type'] || []).join(' ');
      if (/\b(Product|ProductGroup|IndividualProduct|ProductModel)\b/.test(ty)) nodes.push(x);
      if (x['@graph']) walk(x['@graph']);
      if (x.mainEntity) walk(x.mainEntity);
    };
    for (const s of document.querySelectorAll('script[type="application/ld+json"]')) { try { walk(JSON.parse(s.textContent)); } catch (e) {} }
    const offersOf = p => [].concat(p.offers || []).flatMap(o => o && o['@type'] === 'AggregateOffer' && o.offers ? [].concat(o.offers) : [o]).filter(Boolean);
    const main = nodes.find(n => /ProductGroup/.test([].concat(n['@type']).join(' '))) || nodes[0];
    if (main) {
      out.src = 'json-ld';
      out.name = T(main.name);
      const variants = [].concat(main.hasVariant || []).filter(v => v && typeof v === 'object');
      const isGroup = /ProductGroup/.test([].concat(main['@type']).join(' '));
      const list = variants.length ? variants : isGroup ? nodes.filter(n => n !== main) : [];
      const prices = [], avs = [];
      const take = (p, label) => {
        for (const o of offersOf(p)) {
          const pr = num(o.price ?? o.lowPrice ?? o.priceSpecification?.price);
          if (pr != null) prices.push(pr);
          out.currency = out.currency || T(o.priceCurrency || o.priceSpecification?.priceCurrency);
          const a = avOf(o.availability); if (a) avs.push(a);
          if (label) out.sizes.push({ v: label, in: a === 'in' });
        }
      };
      take(main, '');
      for (const v of list) {
        let label = T(v.size?.name || v.size || '');
        if (!label && v.name && out.name && v.name !== out.name) label = T(String(v.name).replace(out.name, '').replace(/^[\s\-–—,:/|]+/, ''));
        take(v, label);
      }
      if (prices.length) out.price = Math.min(...prices);
      if (avs.length) out.avail = avs.includes('in') ? 'in' : 'out';
    }
    // 2) meta tags and microdata
    const meta = q => document.querySelector(q)?.getAttribute('content') || '';
    if (out.price == null) {
      const mp = meta('meta[property="product:price:amount"]') || meta('meta[property="og:price:amount"]') || meta('meta[itemprop="price"]') || document.querySelector('[itemprop="price"]')?.getAttribute('content') || document.querySelector('[itemprop="price"]')?.textContent;
      if (num(mp) != null) { out.price = num(mp); out.src = out.src || 'meta'; }
      out.currency = out.currency || meta('meta[property="product:price:currency"]') || meta('meta[property="og:price:currency"]') || meta('meta[itemprop="priceCurrency"]');
    }
    if (!out.avail) out.avail = avOf(meta('meta[property="product:availability"]') || meta('meta[property="og:availability"]') || document.querySelector('[itemprop="availability"]')?.getAttribute('href') || meta('link[itemprop="availability"]'));
    if (!out.name) out.name = T(document.querySelector('h1')?.innerText || meta('meta[property="og:title"]') || document.title).slice(0, 160);

    // 3) the visible page
    const vis = el => { const b = el.getBoundingClientRect(); return b.width > 0 && b.height > 0; };
    if (out.price == null) {
      const cands = [...document.querySelectorAll('[class*=price i],[id*=price i],[data-testid*=price i]')].filter(el => vis(el) && el.children.length < 6 && !el.closest('header,nav,footer,[class*=strike i],s,del'));
      for (const el of cands) {
        const m = (el.innerText || '').match(/(?:[$€£¥]|USD|EUR|GBP|CAD|AUD)\s?\d[\d.,]*|\d[\d.,]*\s?(?:[$€£]|USD|EUR|GBP)/);
        if (m && num(m[0]) != null) {
          out.price = num(m[0]); out.src = out.src || 'page';
          out.currency = out.currency || ({ '$': 'USD', '€': 'EUR', '£': 'GBP', '¥': 'JPY' }[(m[0].match(/[$€£¥]/) || [])[0]] || (m[0].match(/[A-Z]{3}/) || [])[0] || '');
          break;
        }
      }
    }
    if (!out.sizes.length) {
      const dead = el => el.disabled || el.getAttribute('aria-disabled') === 'true' || /sold.?out|unavailable|out.?of.?stock|disabled/i.test((el.className && el.className.baseVal == null ? el.className : '') + ' ' + (el.innerText || el.text || ''));
      const clean = s => T(s).replace(/\s*[-–(]?\s*(sold out|unavailable|out of stock)\)?$/i, '');
      const sel = [...document.querySelectorAll('select')].find(s => /size/i.test([s.name, s.id, s.getAttribute('aria-label'), s.labels?.[0]?.textContent].join(' ')));
      if (sel) {
        for (const o of sel.options) { if (!o.value || /^(select|choose|pick)/i.test(o.text.trim())) continue; out.sizes.push({ v: clean(o.text), in: !dead(o) }); }
      } else {
        const box = [...document.querySelectorAll('[class*=size i],[id*=size i],[aria-label*=size i],fieldset,[role=radiogroup]')].find(b => vis(b) && /size/i.test((b.getAttribute('aria-label') || '') + ' ' + (b.className || '') + ' ' + (b.id || '') + ' ' + (b.querySelector('legend,label')?.textContent || '')) && b.querySelectorAll('button,[role=radio],input[type=radio]').length > 1);
        if (box) for (const el of box.querySelectorAll('button,[role=radio],input[type=radio]')) {
          const label = el.tagName === 'INPUT' ? (el.labels?.[0]?.innerText || el.value) : el.innerText;
          if (T(label) && T(label).length < 12) out.sizes.push({ v: clean(label), in: !dead(el) && !(el.tagName === 'INPUT' && el.labels?.[0] && dead(el.labels[0])) });
        }
      }
      out.sizes = out.sizes.slice(0, 40);
    }
    if (!out.avail && out.sizes.length) out.avail = out.sizes.some(s => s.in) ? 'in' : 'out'; // per-size sold-out labels say nothing about the others
    if (!out.avail) {
      const txt = (document.body ? document.body.innerText : '').slice(0, 30000).toLowerCase();
      const buy = [...document.querySelectorAll('button,input[type=submit],[role=button]')].some(b => vis(b) && !b.disabled && /add to (cart|bag|basket)|buy now|pre-?order/i.test(b.innerText || b.value || ''));
      const gone = /sold out|out of stock|currently unavailable|no longer available|notify me when/.test(txt);
      out.avail = buy && !gone ? 'in' : gone ? 'out' : '';
    }
    return out;
  }

  // ---------- alert rules ----------
  // prev: the last saved reading (or null). cur: the new reading. mon: the task's alert settings.
  // Returns a list of { kind, msg }. Each rule fires on the change, not on every check.
  function sizeKey(s) { return String(s || '').toLowerCase().replace(/^(us|uk|eu|size)\s*/, '').replace(/\s+/g, ''); }
  function money(n, cur) {
    if (n == null) return '';
    const c = String(cur || '').toUpperCase();
    try { if (/^[A-Z]{3}$/.test(c)) return new Intl.NumberFormat('en-US', { style: 'currency', currency: c }).format(n); } catch (e) {}
    return '$' + n.toFixed(2);
  }
  function productAlerts(prev, cur, mon) {
    const out = [];
    if (!cur || !mon) return out;
    const p = prev || {};
    if (mon.stock && cur.avail === 'in' && p.avail !== 'in') out.push({ kind: 'stock', msg: p.avail === 'out' ? 'Back in stock' : 'In stock' });
    if (cur.price != null) {
      if (mon.drop && p.price != null && cur.price < p.price) out.push({ kind: 'drop', msg: `Price dropped ${money(p.price, p.currency || cur.currency)} → ${money(cur.price, cur.currency)}` });
      const below = mon.below === '' || mon.below == null ? null : +mon.below;
      if (below != null && isFinite(below) && cur.price <= below && !(p.price != null && p.price <= below)) out.push({ kind: 'below', msg: `Price ${money(cur.price, cur.currency)} is at or under your ${money(below, cur.currency)} target` });
      if (mon.change && p.price != null && cur.price !== p.price && !out.some(a => a.kind === 'drop')) out.push({ kind: 'change', msg: `Price changed ${money(p.price, p.currency || cur.currency)} → ${money(cur.price, cur.currency)}` });
    }
    if (mon.size) {
      const want = String(mon.size).split(',').map(sizeKey).filter(Boolean);
      for (const w of want) {
        const now = (cur.sizes || []).find(s => sizeKey(s.v) === w), was = (p.sizes || []).find(s => sizeKey(s.v) === w);
        if (now && now.in && !(was && was.in)) out.push({ kind: 'size', msg: `Size ${now.v} is available` });
      }
    }
    return out;
  }

  // ---------- retries ----------
  // Exponential backoff: base, 2x base, 4x base ... capped at max (seconds). n starts at 1.
  // A small random spread (±10%) keeps several failing tasks from retrying at the same moment.
  function backoffDelay(n, opt, rand) {
    const base = Math.max(5, +(opt && opt.base) || 30), max = Math.max(base, +(opt && opt.max) || 600);
    const d = Math.min(max, base * Math.pow(2, Math.max(0, (n | 0) - 1)));
    const r = typeof rand === 'number' ? rand : Math.random();
    return Math.round(d * (0.9 + 0.2 * r));
  }
  const dur = s => s < 60 ? Math.round(s) + 's' : s < 3600 ? Math.round(s / 60) + 'm' : (s / 3600).toFixed(1).replace(/\.0$/, '') + 'h';

  // ---------- app PIN (PBKDF2-SHA256 via Web Crypto; only the salted hash is stored) ----------
  const b64 = buf => { let s = ''; new Uint8Array(buf).forEach(c => { s += String.fromCharCode(c); }); return btoa(s); };
  const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
  async function hashPin(pin, salt, iter) {
    const c = root.crypto.subtle;
    const key = await c.importKey('raw', new TextEncoder().encode(String(pin)), 'PBKDF2', false, ['deriveBits']);
    return b64(await c.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: unb64(salt), iterations: iter }, key, 256));
  }
  async function makePin(pin) {
    const salt = b64(root.crypto.getRandomValues(new Uint8Array(16))), iter = 210000;
    return { salt, iter, hash: await hashPin(pin, salt, iter) };
  }
  async function checkPin(pin, rec) {
    if (!rec || !rec.hash) return true;
    const h = await hashPin(pin, rec.salt, rec.iter);
    let d = h.length ^ rec.hash.length;
    for (let i = 0; i < Math.min(h.length, rec.hash.length); i++) d |= h.charCodeAt(i) ^ rec.hash.charCodeAt(i);
    return d === 0;
  }

  const M = { readProduct, productAlerts, sizeKey, money, backoffDelay, dur, hashPin, makePin, checkPin };
  if (typeof module === 'object' && module.exports) module.exports = M; else root.MSM = M;
})(typeof globalThis !== 'undefined' ? globalThis : this);
