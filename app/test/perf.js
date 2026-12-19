// Performance and stability measurements (not part of npm test). Usage:
//   npm run perf -- [minutes=10] [tasks=16] [every=15] [slots=4]
// Measures: startup time (empty and with N tasks), page response times, check success, memory (UI heap and the
// whole app, every process) and CPU over a long run, with a network outage in the middle. Prints JSON lines.
const fs = require('fs'), os = require('os'), path = require('path');
const { _electron } = require('playwright-core');
const shop = require('./shop');
const [mins = 10, N = 16, every = 15, slots = 4] = process.argv.slice(2).map(Number);
const flags = ['--password-store=basic', ...(process.getuid && process.getuid() === 0 ? ['--no-sandbox'] : []), '--proxy-bypass-list=127.0.0.1'];
const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  let S = await shop.start(); const port = new URL(S.url).port;
  const dd = fs.mkdtempSync(path.join(os.tmpdir(), 'msm-perf-'));
  const launch = async () => { const t0 = Date.now(); const app = await _electron.launch({ executablePath: require('electron'), args: [path.join(__dirname, '..', 'main.js'), ...flags], env: { ...process.env, MSM_ENGINE: 'electron', MSM_LOCAL_UI: '1', MSM_USER_DATA: dd } }); const win = await app.firstWindow(); await win.waitForFunction(() => window.msmDebug && window.msmDiag); return { app, win, ms: Date.now() - t0 }; };
  let { app, win, ms } = await launch();
  const out = o => console.log(JSON.stringify(o));
  out({ startupEmptyMs: ms });
  win.on('dialog', d => d.accept());
  await win.evaluate(([slots]) => { for (const [id, v] of [['optOpen', false]]) { const c = document.getElementById(id); c.checked = v; c.dispatchEvent(new Event('change')); } const s = document.getElementById('optConc'); s.value = String(slots); s.dispatchEvent(new Event('change')); }, [slots]);
  const urls = ['/product/runner', '/product/hoodie', '/product/cap'];
  for (let i = 0; i < N; i++) { await win.click('#newTask'); await win.fill('#n-url', `${S.url}${urls[i % 3]}?n=${i}`); await win.fill('#n-name', 'Perf ' + i); await win.selectOption('#n-every', String(every)); await win.click('#newForm button[value=ok]'); }
  await app.close();
  ({ app, win, ms } = await launch());
  win.on('dialog', d => d.accept());
  const t0 = Date.now(); await win.waitForFunction(n => [...document.querySelectorAll('#dashMon tr.row')].filter(r => /\$/.test(r.innerText)).length >= n, N, { timeout: 120000 });
  out({ startupWithTasksMs: ms, allTasksReadMs: Date.now() - t0, tasks: N, slots });
  const sample = async () => {
    const ui = await win.evaluate(() => { const T = window.msmDebug(); return { heapMB: Math.round(performance.memory.usedJSHeapSize / 1048576), dom: document.getElementsByTagName('*').length, counters: T.counters }; });
    const m = await app.evaluate(({ app }) => { const a = app.getAppMetrics(); return { mb: Math.round(a.reduce((s, p) => s + p.memory.workingSetSize, 0) / 1024), cpu: +a.reduce((s, p) => s + p.cpu.percentCPUUsage, 0).toFixed(1), procs: a.length }; });
    const st = await win.evaluate(() => window.msmDiag().then(r => { const s = r.tasks.map(t => t.stats || {}); const sum = k => s.reduce((a, x) => a + (x[k] || 0), 0); return { checks: sum('checks'), fails: sum('fails'), avgMs: sum('timed') ? Math.round(sum('ms') / sum('timed')) : null, upPct: sum('alive') ? Math.round(sum('up') / sum('alive') * 100) : null }; }));
    return { t: Math.round((Date.now() - start) / 1000), ...ui, appMB: m.mb, cpu: m.cpu, procs: m.procs, ...st };
  };
  const start = Date.now(), end = start + mins * 60000; let cut = false, back = false;
  while (Date.now() < end) {
    const frac = (Date.now() - start) / (end - start);
    if (!cut && frac > 0.4) { S.close(); cut = true; out({ event: 'network cut', t: Math.round((Date.now() - start) / 1000) }); }
    if (cut && !back && frac > 0.5) { S = await shop.start(+port); back = true; out({ event: 'network back', t: Math.round((Date.now() - start) / 1000) }); }
    out(await sample());
    await sleep(30000);
  }
  await sleep(5000);
  const recovered = await win.evaluate(() => [...document.querySelectorAll('#dashMon tr.row')].filter(r => !/retry|refused|gave up/i.test(r.innerText)).length);
  out({ final: await sample(), recoveredTasks: recovered, of: N, hits: await (await fetch(S.url + '/hits')).json() });
  await app.close(); S.close(); fs.rmSync(dd, { recursive: true, force: true }); process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
