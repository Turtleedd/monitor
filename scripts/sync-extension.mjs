#!/usr/bin/env node
// The website (index.html + app.js, served by GitHub Pages) is duplicated inside the
// unblocker extension (extension/dashboard.html + extension/app.js) because the extension
// must bundle its own copy. This keeps the copies byte-identical.
//
//   node scripts/sync-extension.mjs           copy website -> extension
//   node scripts/sync-extension.mjs --check   fail if the copies differ (for releases/CI)
import { copyFileSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const pairs = [
  ['index.html', join('extension', 'dashboard.html')],
  ['app.js', join('extension', 'app.js')],
];
const check = process.argv.includes('--check');
let drift = 0;
for (const [src, dst] of pairs) {
  const a = readFileSync(join(root, src));
  let b = null;
  try { b = readFileSync(join(root, dst)); } catch { /* missing copy counts as drift */ }
  if (b && a.equals(b)) { console.log(`ok      ${dst} matches ${src}`); continue; }
  drift++;
  if (check) console.error(`drift   ${dst} differs from ${src} — run: node scripts/sync-extension.mjs`);
  else { copyFileSync(join(root, src), join(root, dst)); console.log(`copied  ${src} -> ${dst}`); }
}
if (check && drift) process.exit(1);
