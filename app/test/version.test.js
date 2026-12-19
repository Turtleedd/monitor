// The screen loads from GitHub Pages, which allows its files to be cached for 10 minutes. index.html is always fetched
// fresh, so the ?v= on its scripts and stylesheet must change with every screen version or a restart can keep old code.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const R = path.join(__dirname, '..', 'renderer');

test('screen files are requested by the current screen version (cache busting), and version.json agrees', () => {
  const ver = /const RENDERER_VERSION = '([\d.]+)'/.exec(fs.readFileSync(path.join(R, 'ui.js'), 'utf8'))[1];
  const html = fs.readFileSync(path.join(R, 'index.html'), 'utf8');
  const refs = [...html.matchAll(/(?:src|href)="([\w.-]+\.(?:js|css))(?:\?v=([^"]*))?"/g)];
  assert.ok(refs.length >= 4, 'scripts and stylesheet found');
  for (const [, file, v] of refs) assert.equal(v, ver, file + ' must be requested as ?v=' + ver);
  assert.equal(JSON.parse(fs.readFileSync(path.join(R, 'version.json'), 'utf8')).renderer, ver);
});
