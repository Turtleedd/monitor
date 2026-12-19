// Per-site page pacing in the real app: a site set to "No limit / No gap" gets all its tasks' page loads at once and
// their periodic refreshes together, and so does a site on the defaults (3.6.0: no pacing); pacing set to 2 at once /
// 3s gap still paces. Uses pacing-bench.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { execFileSync } = require('child_process');
const bench = (n, mode) => JSON.parse(execFileSync(process.execPath, [path.join(__dirname, 'pacing-bench.js'), String(n), mode, '500'], { encoding: 'utf8', timeout: 240000 }).trim().split('\n').filter(l => l.startsWith('{')).pop());
const sec = s => parseFloat(s);

test('a site with pacing off: its tasks start their page loads at once and refresh together', () => {
  const r = bench(6, 'site-off');
  assert.ok(sec(r.burstFirstToLastRequest) < 1.5, 'startup loads reached the site together: ' + JSON.stringify(r));
  assert.ok(sec(r.refreshRoundSpread) < 1.5, 'refresh round arrived together: ' + JSON.stringify(r));
});
test('defaults (3.6.0): every task on a site loads at once and refreshes together', () => {
  const r = bench(6, 'default');
  assert.ok(sec(r.burstFirstToLastRequest) < 1.5, 'startup loads reached the site together: ' + JSON.stringify(r));
  assert.ok(sec(r.refreshRoundSpread) < 1.5, 'refresh round arrived together: ' + JSON.stringify(r));
});
test('pacing set to 2 at once / 3s gap is still honoured', () => {
  const r = bench(4, 'paced');
  assert.ok(sec(r.burstFirstToLastRequest) >= 6, 'startup loads took turns: ' + JSON.stringify(r));
  assert.ok(sec(r.refreshRoundSpread) >= 6, 'refreshes took turns: ' + JSON.stringify(r));
});
test('Pokémon Center with no settings changed: its tasks load at once and refresh together (no app cap)', () => {
  const r = bench(4, 'pokemon');
  assert.ok(sec(r.burstFirstToLastRequest) < 1.5, 'startup loads reached the site together: ' + JSON.stringify(r));
  assert.ok(sec(r.refreshRoundSpread) < 1.5, 'refresh round arrived together: ' + JSON.stringify(r));
});
