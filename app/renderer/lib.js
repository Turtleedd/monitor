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
    // Negative states first: "Unavailable" and "NotInStock" contain positive-looking substrings.
    const avOf = v => /OutOfStock|SoldOut|Discontinued|Unavailable|NotAvailable|NotInStock|Out of stock|Sold out/i.test(v || '') ? 'out' : /InStock|LimitedAvailability|OnlineOnly|InStoreOnly|PreOrder|PreSale|BackOrder/i.test(v || '') ? 'in' : '';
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
        let ownPrice = null, ownAvail = '';
        for (const o of offersOf(p)) {
          const pr = num(o.price ?? o.lowPrice ?? o.priceSpecification?.price);
          if (pr != null) { prices.push(pr); if (ownPrice == null) ownPrice = pr; }
          out.currency = out.currency || T(o.priceCurrency || o.priceSpecification?.priceCurrency);
          const a = avOf(o.availability); if (a) { avs.push(a); if (!ownAvail || a === 'in') ownAvail = a; }
        }
        if (label) {
          const size = { v: label, in: ownAvail === 'in' };
          if (ownPrice != null) size.price = ownPrice;
          const sku = T(p.sku || p.mpn || ''); if (sku) size.sku = sku;
          out.sizes.push(size);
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

  // ---------- Add to cart click (runs inside the shop's page) ----------
  // Self-contained (sent as fn.toString()). Clicks the first visible Add to cart button once, the same one
  // pointAtCart outlines. allowBuy=false is your Add to cart press in the app: "Buy now" never counts.
  // allowBuy=true is the opt-in Assisted auto add-to-cart, where "Buy now" counts too.
  // Returns { ok, status: 'clicked' | 'not available' | 'no button', label }.
  function clickCart(allowBuy) {
    const vis = el => { const b = el.getBoundingClientRect(); return b.width > 0 && b.height > 0; };
    const text = el => ((el.innerText || '') + ' ' + (el.value || '') + ' ' + ((el.getAttribute && el.getAttribute('aria-label')) || '')).replace(/\s+/g, ' ').trim();
    const re = allowBuy ? /add to (cart|bag|basket)|buy now|add to order/i : /add to (cart|bag|basket)|add to order/i;
    const b = [...document.querySelectorAll('button,input[type=submit],a,[role=button]')].find(el => vis(el) && re.test(text(el)));
    if (!b) return { ok: false, status: 'no button', label: '' };
    const label = (text(b) || 'Add to cart').slice(0, 60);
    if (b.disabled || b.getAttribute('aria-disabled') === 'true' || /sold out|unavailable/i.test(b.innerText || b.value || '')) return { ok: false, status: 'not available', label };
    b.scrollIntoView({ block: 'center' }); b.click();
    return { ok: true, status: 'clicked', label };
  }

  // ---------- alert rules ----------
  // prev: the last saved reading (or null). cur: the new reading. mon: the task's alert settings.
  // Returns a list of { kind, msg }. Each rule fires on the change, not on every check.
  function sizeKey(s) {
    const x = String(s || '').toLowerCase().trim().replace(/^(us|uk|eu|size)[\s-]*/, '').replace(/[^a-z0-9.]+/g, '');
    return { small: 's', medium: 'm', large: 'l', extralarge: 'xl', xlarge: 'xl', extrasmall: 'xs', xsmall: 'xs' }[x] || x;
  }
  // The same negative-first rule readProduct uses in the page, exported for tests and other callers.
  function availability(v) {
    if (v === true) return 'in';
    if (v === false) return 'out';
    const x = String(v || '');
    if (/out.?of.?stock|sold.?out|unavailable|not.?available|not.?in.?stock|discontinued/i.test(x)) return 'out';
    if (/in.?stock|limited.?availability|available|online.?only|in.?store.?only|pre.?order|pre.?sale|back.?order/i.test(x)) return 'in';
    return '';
  }
  const MONEY_FMT = {};
  function money(n, cur) {
    if (n == null) return '';
    const c = String(cur || '').toUpperCase();
    try { if (/^[A-Z]{3}$/.test(c)) return (MONEY_FMT[c] || (MONEY_FMT[c] = new Intl.NumberFormat('en-US', { style: 'currency', currency: c }))).format(n); } catch (e) {} // one formatter per currency: building one per call was the top cost of drawing 100 rows
    return '$' + n.toFixed(2);
  }
  function productAlerts(prev, cur, mon) {
    const out = [];
    if (!cur || !mon) return out;
    const p = prev || {};
    const want = mon.size ? String(mon.size).split(',').map(sizeKey).filter(Boolean) : [];
    // When the user picked a variant, judge stock and price by that variant when the reading lists it.
    // Otherwise another size being available (or cheaper) would fire a misleading alert. If the variant
    // is not listed at all, fall back to the product-level reading rather than going silent.
    const prevMatched = want.length && (p.sizes || []).some(s => want.includes(sizeKey(s.v)));
    const effective = (r, isPrev) => {
      const matches = want.length ? (r.sizes || []).filter(s => want.includes(sizeKey(s.v))) : [];
      // If the chosen variant was listed before but dropped out of this reading, its stock/price
      // are unknown — falling back to product level would fire false restock/price alerts.
      if (!matches.length && want.length && prevMatched && !isPrev) return { avail: '', price: null };
      if (!matches.length) return { avail: r.avail || '', price: r.price == null ? null : r.price };
      const priced = matches.find(s => s.price != null);
      return {
        avail: matches.some(s => s.in) ? 'in' : 'out',
        price: priced ? priced.price : (r.price == null ? null : r.price)
      };
    };
    const was = effective(p, true), now = effective(cur, false);
    if (mon.stock && now.avail === 'in' && was.avail !== 'in') out.push({ kind: 'stock', msg: was.avail === 'out' ? 'Back in stock' : 'In stock' });
    if (now.price != null) {
      if (mon.drop && was.price != null && now.price < was.price) out.push({ kind: 'drop', msg: `Price dropped ${money(was.price, p.currency || cur.currency)} → ${money(now.price, cur.currency)}` });
      const below = mon.below === '' || mon.below == null ? null : +mon.below;
      if (below != null && isFinite(below) && now.price <= below && !(was.price != null && was.price <= below)) out.push({ kind: 'below', msg: `Price ${money(now.price, cur.currency)} is at or under your ${money(below, cur.currency)} target` });
      if (mon.change && was.price != null && now.price !== was.price && !out.some(a => a.kind === 'drop')) out.push({ kind: 'change', msg: `Price changed ${money(was.price, p.currency || cur.currency)} → ${money(now.price, cur.currency)}` });
    }
    for (const w of want) {
      const current = (cur.sizes || []).find(s => sizeKey(s.v) === w), previous = (p.sizes || []).find(s => sizeKey(s.v) === w);
      if (current && current.in && !(previous && previous.in) && !out.some(a => a.kind === 'stock')) out.push({ kind: 'size', msg: `Size ${current.v} is available` });
    }
    return out;
  }

  // ---------- task identity ----------
  // A task id names its browser profile (persist:task-<id>), so it must be unique and partition-safe.
  // Two tasks sharing an id would share cookies, storage, timers and runtime state: one identity, not two.
  // Ids are random UUIDs where available; uniqueness is still checked against everything already in use,
  // including reserved profile names and profiles waiting to be wiped after a delete.
  function uniqueId(existing, make) {
    const used = new Set([...(existing || [])].map(String));
    const gen = make || (() => root.crypto && root.crypto.randomUUID
      ? root.crypto.randomUUID()
      : Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10) + Math.random().toString(36).slice(2, 10));
    for (let i = 0; i < 100; i++) {
      const id = String(gen());
      if (/^[\w-]+$/.test(id) && !used.has(id)) return id;
    }
    throw new Error('could not allocate a unique id');
  }
  // Repairs saved tasks whose id is missing, partition-unsafe, reserved, or duplicated (for example from
  // an older build, a hand-edited tasks.json, or a restored backup). The first task keeps the profile;
  // a repaired task starts with a fresh profile, so profile-derived state is cleared with the old id.
  function repairTaskIds(tasks, make) {
    const seen = new Set(['xfeed']); // reserved: persist:task-xfeed was the removed Drop-alerts window's profile and may still be on disk
    let changed = 0;
    for (const t of tasks || []) {
      const id = String(t.id || '');
      if (!/^[\w-]+$/.test(id) || seen.has(id)) {
        t.id = uniqueId(seen, make);
        delete t.envRef; delete t.warm; t.ckMax = 0; t.last = null;
        changed++;
      }
      seen.add(t.id);
    }
    return changed;
  }

  // ---------- browser presentation consistency (read-only diagnostics) ----------
  // Every task is the same real browser on the same computer; only its profile/session is separate.
  // These helpers flag a browser report that contradicts itself, or tasks that present differently
  // from each other. They never change or vary an identifier.
  const osOfUA = ua => /Windows/.test(ua || '') ? 'Windows' : /Mac OS X|Macintosh/.test(ua || '') ? 'macOS' : /Android/.test(ua || '') ? 'Android' : /CrOS/.test(ua || '') ? 'Chrome OS' : /Linux|X11/.test(ua || '') ? 'Linux' : '';
  const osOfPlatform = p => /^Win/.test(p || '') ? 'Windows' : /^Mac/.test(p || '') ? 'macOS' : /Linux|X11/.test(p || '') ? 'Linux' : '';
  function envIssues(e) {
    if (!e) return [];
    const out = [], os = osOfUA(e.ua);
    if (/Electron|multi-site-monitor/i.test(e.ua || '')) out.push('The user agent names the app (Electron), unlike a normal Chrome. Reload the task; if it stays, report it.');
    if (os && osOfPlatform(e.platform) && os !== osOfPlatform(e.platform)) out.push(`The user agent says ${os} but navigator.platform says ${e.platform}.`);
    if (os && e.uaPlatform && e.uaPlatform !== os) out.push(`The user agent says ${os} but the client hints say ${e.uaPlatform}.`);
    const major = (String(e.ua || '').match(/Chrome\/(\d+)/) || [])[1];
    if (major && e.brands && !new RegExp('(Chrome|Chromium) ' + major + '\\b').test(e.brands)) out.push(`The user agent says Chrome ${major} but the client hints list ${e.brands}.`);
    if (e.mobile != null && /Mobile|Android|iPhone|iPad/i.test(e.ua || '') !== !!e.mobile) out.push('The user agent and the client-hint mobile flag disagree.');
    if (!e.langs) out.push('The browser reports no languages.');
    if (!e.tz) out.push('The browser reports no time zone.');
    if (e.webdriver) out.push('navigator.webdriver is on, which marks the browser as automated. The app never sets it; report this.');
    if (!e.cookies) out.push('Cookies are switched off in this task.');
    if (e.ls < 0 || e.ss < 0) out.push('This page can\'t use local or session storage.');
    return out;
  }
  const ENV_KEYS = { ua: 'user agent', platform: 'platform', uaPlatform: 'client-hint platform', brands: 'client-hint brands', langs: 'languages', tz: 'time zone', screen: 'screen size', cores: 'CPU cores', mem: 'device memory', gpu: 'graphics' };
  // ignore: ENV_KEYS names that differ per task by design (fingerprint variety varies cores,
  // memory, languages and screen) and must not be flagged as inconsistencies.
  function envDiffs(list, ignore) {
    const out = [], skip = new Set(ignore || []);
    for (const [k, name] of Object.entries(ENV_KEYS)) {
      if (skip.has(k)) continue;
      const by = new Map(); for (const { t, e } of list || []) { const v = String(e[k] ?? ''); if (!by.has(v)) by.set(v, []); by.get(v).push(t.name); }
      if (by.size > 1) { const [[common]] = [...by.entries()].sort((a, b) => b[1].length - a[1].length); out.push(`Not the same ${name} in every task: ` + [...by.entries()].filter(([v]) => v !== common).map(([v, n]) => `${n.join(', ')} show "${v || 'nothing'}"`).join('; ') + ` (the others "${common || 'nothing'}"). Reload those tasks; if it stays, report it.`); }
    }
    return out;
  }

  // ---------- website response classification ----------
  // One place decides what a main-frame response means, so a 503 "come back later", a 500
  // server hiccup, a 404 gone product and a 403 restriction are never treated as the same
  // generic failure (and never read as a product). Pure: the UI binds the code + Retry-After
  // captured for the navigation and acts on `kind`.
  // kind: ok | auth | forbidden | rate-limited | unavailable | server-error | gone |
  //       network | timeout | http-error. `retryable` = a later automatic recheck makes sense;
  // `host` = the whole site should pause (cool-down), not just this task.
  function classifyResponse(code, err) {
    const c = +code || 0;
    // A captured HTTP error code wins over a load-error string: the site answered (429/503
    // must feed the host cool-down even if the browser also reported a load failure).
    if (err && c < 400) {
      const e = String(err);
      if (/TIMED_OUT|TIMED OUT|TIMEOUT|ETIMEDOUT/i.test(e)) return { kind: 'timeout', code: c, retryable: true, host: false, label: 'Timed out' };
      if (/NAME_NOT_RESOLVED|NAME NOT RESOLVED|ENOTFOUND|EAI_AGAIN/i.test(e)) return { kind: 'network', code: c, retryable: true, host: false, label: 'Site name could not be resolved' };
      if (/CERT_|SSL|TLS/i.test(e)) return { kind: 'network', code: c, retryable: false, host: false, label: 'Secure connection problem' };
      if (/CONNECTION|NETWORK|INTERNET_DISCONNECTED|ADDRESS_UNREACHABLE|ECONN|EPIPE|ABORTED/i.test(e)) return { kind: 'network', code: c, retryable: true, host: false, label: 'Network problem' };
      return { kind: 'network', code: c, retryable: true, host: false, label: 'Could not load the page' };
    }
    if (c >= 200 && c < 300) return { kind: 'ok', code: c, retryable: false, host: false, label: 'OK' };
    if (c === 401) return { kind: 'auth', code: c, retryable: false, host: false, label: 'Sign-in needed' };
    if (c === 403) return { kind: 'forbidden', code: c, retryable: false, host: true, label: 'Access restricted by the site' };
    if (c === 429) return { kind: 'rate-limited', code: c, retryable: true, host: true, label: 'Rate limited by the site' };
    if (c === 503) return { kind: 'unavailable', code: c, retryable: true, host: true, label: 'Site temporarily unavailable' };
    if (c === 500 || c === 502 || c === 504) return { kind: 'server-error', code: c, retryable: true, host: false, label: 'Site server error' };
    if (c === 404 || c === 410) return { kind: 'gone', code: c, retryable: true, host: false, label: 'Page not found' };
    if (c >= 300 && c < 400) return { kind: 'ok', code: c, retryable: false, host: false, label: 'Redirect' };
    if (c === 408 || c === 425) return { kind: 'http-error', code: c, retryable: true, host: false, label: 'Site answered ' + c }; // request timeout / too early: a later recheck makes sense
    if (c > 0) return { kind: 'http-error', code: c, retryable: c >= 500, host: false, label: 'Site answered ' + c }; // other 4xx (400/405/451…): not retryable on a loop, long recheck only
    return { kind: 'ok', code: 0, retryable: false, host: false, label: '' }; // no code captured (older shell): judge by page content
  }
  // Retry-After: delta-seconds or an HTTP-date. Returns seconds to wait, rounded UP to a whole second
  // ('1.5' -> 2), never negative, and capped at 7 days so a bogus header cannot park a task forever. The
  // site's own instruction wins over every app default (no short clamp that would retry early against a
  // long restriction). A header that arrives duplicated or joined ('120, 120', or an array) takes the
  // LARGEST value: the more conservative wait. null when absent/unparseable.
  const RA_MAX = 7 * 24 * 3600;
  const DATE_RE = /[A-Za-z]{3,9},\s*\d{1,2}[ -][A-Za-z]{3}[ -]\d{2,4} \d{2}:\d{2}:\d{2} (?:GMT|UTC)/g;
  function parseRetryAfter(value, now) {
    if (value == null || value === '') return null;
    const list = Array.isArray(value) ? value : [value], vals = [];
    for (const item of list) {
      const s = String(item).trim(); if (!s) continue;
      let one = null;
      if (/^-\d/.test(s)) one = null; // negative delta is bogus, not a date
      else if (/^\d+(?:\.\d+)?$/.test(s)) one = Math.ceil(parseFloat(s));
      else if (/^\d+(?:\.\d+)?(?:\s*,\s*\d+(?:\.\d+)?)+$/.test(s)) one = Math.max(...s.split(',').map(x => Math.ceil(parseFloat(x)))); // joined duplicates
      else {
        const dates = s.match(DATE_RE) || [s]; // HTTP-dates contain a comma themselves, so find them whole
        const ts = dates.map(d => Date.parse(d)).filter(isFinite);
        if (ts.length) one = Math.max(0, Math.ceil((Math.max(...ts) - (now || Date.now())) / 1000));
      }
      if (one != null) vals.push(one);
    }
    return vals.length ? Math.min(RA_MAX, Math.max(...vals)) : null;
  }
  // A retry due time that never lands before a server-given minimum (Retry-After / cool-down)
  // and still carries jitter when that minimum dominates, so many tasks on one site do not
  // all retry in the same second the restriction lifts. Returns seconds.
  function retryDelay(n, opt, minimum, rand) {
    const r = typeof rand === 'number' ? rand : Math.random();
    const base = backoffDelay(n, opt, r);
    const min = Math.max(0, +minimum || 0);
    if (base >= min) return base;
    return Math.round(min + Math.min(30, min * 0.1) * r);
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

  // ---------- versions ----------
  // Compare dotted numeric versions ("3.2.10" > "3.2.9"). Missing parts count as 0.
  function compareVersions(a, b) {
    const x = String(a || '').split('.').map(n => parseInt(n, 10) || 0), y = String(b || '').split('.').map(n => parseInt(n, 10) || 0);
    for (let i = 0; i < Math.max(x.length, y.length, 3); i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0) ? 1 : -1; }
    return 0;
  }
  // What to tell the user about their copy. `latest` is null when the check could not run
  // (offline copy / fetch failed): then we say so instead of claiming "up to date".
  function versionStatus(cur, latest) {
    const shell = cur?.shell || '', renderer = cur?.renderer || '';
    if (!latest || (!latest.shell && !latest.renderer)) return { state: 'unknown', shell, renderer, latestShell: '', latestRenderer: '', label: 'Can’t check for updates' };
    const shellOld = !!(shell && latest.shell && compareVersions(latest.shell, shell) > 0);
    const uiOld = !!(renderer && latest.renderer && compareVersions(latest.renderer, renderer) > 0);
    const state = shellOld || uiOld ? 'update' : 'latest';
    return { state, shell, renderer, latestShell: latest.shell || '', latestRenderer: latest.renderer || '', shellOld, uiOld,
      label: state === 'latest' ? 'Latest version' : shellOld && uiOld ? 'App + screen update available' : shellOld ? 'App update available' : 'Screen update available — reload the app' };
  }
  // ---------- robots.txt (finder crawl respect) ----------
  function parseRobots(text) {
    const groups = []; let cur = null;
    for (const raw of String(text || '').split(/\r?\n/)) {
      const line = raw.replace(/#.*$/, '').trim(); if (!line) continue;
      const m = line.match(/^([\w-]+)\s*:\s*(.*)$/); if (!m) continue;
      const k = m[1].toLowerCase(), v = m[2].trim();
      if (k === 'user-agent') { if (!cur || cur.rules.length) { cur = { agents: [], rules: [] }; groups.push(cur); } cur.agents.push(v.toLowerCase()); }
      else if (cur && (k === 'disallow' || k === 'allow')) cur.rules.push({ allow: k === 'allow', path: v });
    }
    return groups;
  }
  function robotsAllowed(text, path) {
    const groups = parseRobots(text).filter(g => g.agents.includes('*'));
    let best = null;
    for (const g of groups) for (const r of g.rules) {
      if (!r.path) continue;
      const pat = r.path.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\\\$$/, '$');
      if (new RegExp('^' + pat).test(path) && (!best || r.path.length > best.path.length)) best = r;
    }
    return !best || best.allow;
  }

  const M = { readProduct, clickCart, productAlerts, sizeKey, availability, uniqueId, repairTaskIds, envIssues, envDiffs, osOfUA, money, classifyResponse, parseRetryAfter, retryDelay, backoffDelay, dur, hashPin, makePin, checkPin, compareVersions, versionStatus, parseRobots, robotsAllowed };
  if (typeof module === 'object' && module.exports) module.exports = M; else root.MSM = M;
})(typeof globalThis !== 'undefined' ? globalThis : this);
