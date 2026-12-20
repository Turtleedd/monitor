// UI audit (3.6.3): opens every page, sub-tab and dialog at several window sizes with realistic data and reports
// anything that overflows the window or its own box, and buttons/labels/pills whose text is cut off or wraps.
// Usage: node test/ui-audit.js [outDir]   (writes a screenshot per screen when outDir is given; exit 1 on problems)
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { _electron } = require('playwright-core');

const OUT = process.argv[2] || '';
const SIZES = [[1024, 700], [1280, 800], [1536, 864]];

function audit() { // runs in the app window: returns problems on screen right now
  const W = innerWidth, out = [], seen = new Set();
  const visible = el => { if (!el.offsetParent && getComputedStyle(el).position !== 'fixed') return false; const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  const name = el => { let s = el.tagName.toLowerCase(); if (el.id) s += '#' + el.id; else if (el.className && typeof el.className === 'string') s += '.' + el.className.trim().split(/\s+/).slice(0, 2).join('.'); const t = (el.innerText || el.value || el.getAttribute('aria-label') || '').trim().replace(/\s+/g, ' ').slice(0, 40); return s + (t ? ` "${t}"` : ''); };
  const add = (kind, el, extra) => { const k = kind + name(el); if (seen.has(k)) return; seen.add(k); out.push(`${kind}: ${name(el)}${extra ? ' ' + extra : ''}`); };
  const scope = document.querySelector('dialog[open]') || document.body;
  const skip = el => el.closest('webview, .stage, .feedwv, #warmHost, .ctxmenu[hidden], .tblwrap tbody td .sub, .pane:not(.open):not(.peek):not(.dock):not(.mirror)') && !el.closest('body.gridview .pane');
  for (const el of scope.querySelectorAll('*')) {
    if (skip(el) || !visible(el)) continue;
    const r = el.getBoundingClientRect(), cs = getComputedStyle(el);
    if (r.right > W + 1 && !el.closest('.tblwrap, .feedlist, .loglist, .sendlist, #xwHost')) add('past window edge', el, `(right ${Math.round(r.right)} > ${W})`);
    const interactive = /^(BUTTON|SELECT|LABEL|A)$/.test(el.tagName) || el.classList.contains('pill') || el.classList.contains('chip') || el.classList.contains('tag');
    if (interactive && el.scrollWidth > el.clientWidth + 2 && cs.overflow !== 'visible' && !(cs.textOverflow === 'ellipsis' && el.title)) add('text cut off', el, `(${el.scrollWidth} > ${el.clientWidth})`);
    if ((el.tagName === 'BUTTON' || el.classList.contains('pill')) && el.innerText && !el.innerText.includes('\n')) { const lh = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.3; if (r.height > lh * 1.9 + parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom) + 4) add('button text wraps', el, `(${Math.round(r.height)}px tall)`); }
    const p = el.parentElement;
    if (p && !skip(p) && (/^(BUTTON|INPUT|SELECT|TEXTAREA|SPAN|B|LABEL)$/.test(el.tagName) || el.classList.contains('pill'))) {
      const pr = p.getBoundingClientRect(), pcs = getComputedStyle(p);
      if (pcs.overflow === 'visible' && pcs.overflowX === 'visible' && r.right > pr.right + 2 && pr.width > 0 && !p.closest('.tblwrap')) add('sticks out of its box', el, `(${Math.round(r.right - pr.right)}px past ${name(p)})`);
    }
  }
  for (const w of scope.querySelectorAll('.tblwrap')) if (visible(w) && w.scrollWidth > w.clientWidth + 2) add('table scrolls sideways', w, `(${w.scrollWidth} > ${w.clientWidth})`);
  const top = document.getElementById('top'); if (top && !document.querySelector('dialog[open]')) { const tr = top.getBoundingClientRect(); if (tr.height > 72) out.push(`header wraps onto a second line (${Math.round(tr.height)}px tall)`); for (const b of top.querySelectorAll('button, h1, nav')) { const r = b.getBoundingClientRect(); if (r.width && (r.bottom > tr.bottom + 1 || r.right > innerWidth + 1)) add('outside the header', b); } }
  const d = document.querySelector('dialog[open]'); if (d) { const r = d.getBoundingClientRect(); if (r.bottom > innerHeight + 1 || r.right > W + 1) add('dialog bigger than window', d, `(${Math.round(r.width)}x${Math.round(r.height)})`); }
  return out;
}

(async () => {
  const shop = http.createServer((q, s) => { s.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); s.end(`<title>Pokémon TCG: Scarlet & Violet—Prismatic Evolutions Elite Trainer Box | Shop</title><script type="application/ld+json">{"@type":"Product","name":"Prismatic Evolutions Elite Trainer Box","offers":{"price":"59.99","priceCurrency":"USD","availability":"InStock"}}</script><h1>Item</h1>`); });
  await new Promise(r => shop.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + shop.address().port;
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'msm-ui-'));
  const names = ['Prismatic Evolutions Elite Trainer Box — Pokémon Center exclusive', 'Surging Sparks Booster Bundle', 'Charizard ex Premium Collection (restock watch)', 'Target 151 Ultra Premium', 'Short'];
  const tasks = names.map((n, i) => ({ id: 'u' + i, name: n, url: `${base}/p/${i}`, every: i ? 60 : 0, zoom: 1, c: i, group: i < 3 ? 'Pokémon Center drops' : 'Target', mon: { stock: true, drop: true, below: i === 1 ? 45 : '' }, prio: i === 0 ? 'high' : undefined, paused: i === 4, mode: i === 2 ? 'assist' : undefined, as: i === 2 ? { keywords: 'charizard premium', watch: 'stock' } : undefined }));
  fs.writeFileSync(path.join(dataDir, 'tasks.json'), JSON.stringify({ tasks, opts: { open: false, loadAll360: true, freePaused: true, xw: { on: false, accounts: ['PokemonFindr', 'PokeTCGAlerts', 'https://x.com/i/lists/123'], every: 15, words: 'restock, live, drop', sites: 'pokemoncenter.com', auto: 'group', group: 'Pokémon Center drops', count: 20 } } }));
  const app = await _electron.launch({ executablePath: require('electron'), args: [path.join(__dirname, '..', 'main.js'), '--proxy-bypass-list=127.0.0.1'], env: { ...process.env, MSM_ENGINE: 'electron', MSM_LOCAL_UI: '1', MSM_USER_DATA: dataDir } });
  const win = await app.firstWindow();
  let problems = 0;
  try {
    await win.waitForFunction(() => window.msmDebug && window.msmUi, null, { timeout: 30000 });
    await new Promise(r => setTimeout(r, 4000));
    // Some notifications and log lines with links, like a real session.
    await win.evaluate(u => { window.msmRefreshMany && window.msmRefreshMany(['u1', 'u3']); }, base);
    const screens = [
      ['dashboard', () => window.msmUi.go('dashboard')], ['tasks', () => window.msmUi.go('tasks')],
      ['tasks-selected', () => { window.msmUi.go('tasks'); const a = document.getElementById('selAll'); a.checked = true; a.dispatchEvent(new Event('change', { bubbles: true })); }],
      ['tasks-open-sections', () => { window.msmUi.go('tasks'); document.querySelectorAll('#page-tasks details').forEach(d => { d.open = true; }); }],
      ['grid', () => window.msmUi.go('grid')], ['profiles', () => window.msmUi.go('profiles')],
      ['notifications', () => window.msmUi.go('activity')], ['drop-alerts', () => window.msmUi.go('alerts')],
      ['needs-you', () => window.msmUi.go('captcha')], ['history', () => window.msmUi.go('logs')],
      ['settings', () => { window.msmUi.go('settings'); document.querySelectorAll('#page-settings details').forEach(d => { d.open = true; }); }],
      ['dlg-new', () => window.msmUi.newTask()], ['dlg-edit', () => window.msmUi.editTask('u0')], ['dlg-assisted', () => window.msmUi.editAssist('u2')],
      ['dlg-details', () => window.msmUi.hist('u1')], ['dlg-send', () => window.msmUi.send('https://www.pokemoncenter.com/product/10-10315-108/pokemon-tcg-scarlet-violet-prismatic-evolutions-elite-trainer-box')],
      ['dlg-warm', () => window.msmUi.warm(['u0', 'u1', 'u2'])], ['dlg-paste', () => document.getElementById('pasteBtn').click()], ['dlg-cookies', () => window.msmUi.cookies('Pokémon Center drops')],
    ];
    for (const [w, h] of SIZES) {
      await win.setViewportSize({ width: w, height: h }).catch(() => {});
      for (const [n, fn] of screens) {
        await win.evaluate(() => { document.querySelectorAll('dialog[open]').forEach(d => d.close()); });
        await win.evaluate(fn).catch(e => console.log(`  (could not open ${n}: ${e.message.split('\n')[0]})`));
        await new Promise(r => setTimeout(r, 350));
        const p = await win.evaluate(audit);
        if (OUT) await win.screenshot({ path: path.join(OUT, `${n}-${w}.png`) });
        if (p.length) { problems += p.length; console.log(`[${w}x${h}] ${n}`); p.slice(0, 25).forEach(x => console.log('   ' + x)); if (p.length > 25) console.log(`   … ${p.length - 25} more`); }
      }
    }
    // Native dropdown lists must be dark like the app (Windows draws them light unless told otherwise).
    const scheme = await win.evaluate(() => getComputedStyle(document.documentElement).colorScheme);
    if (!/dark/.test(scheme)) { problems++; console.log(`color-scheme is "${scheme}": native dropdown lists render light with light text`); }
  } finally { await app.close().catch(() => {}); shop.close(); fs.rmSync(dataDir, { recursive: true, force: true }); }
  console.log(problems ? `${problems} problem(s)` : 'No UI problems found');
  process.exit(problems ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
