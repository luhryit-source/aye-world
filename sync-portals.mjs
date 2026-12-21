// Usage: node tools/sync-portals.mjs [html]   (default: index.html)
// server/data/portals.json is the canonical portal and interior definition file (the server reads it in Stage 3).
// index.html must stay a single self-contained file, so a compact copy lives between the AYE-PORTALS:DATA markers. This tool refreshes that copy.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const html = path.resolve(process.argv[2] || path.join(root, 'index.html'));
const data = JSON.stringify(JSON.parse(fs.readFileSync(path.join(root, 'server/data/portals.json'), 'utf8')));
const a = '/*AYE-PORTALS:DATA*/', b = '/*AYE-PORTALS:DATA-END*/';
const h = fs.readFileSync(html, 'utf8'), i = h.indexOf(a), j = h.indexOf(b);
if (i < 0 || j < i) { console.error('markers not found in', html); process.exit(1); }
const out = h.slice(0, i + a.length) + data + h.slice(j);
if (out !== h) fs.writeFileSync(html, out);
console.log(out === h ? 'portal data already in sync' : 'portal data embedded', '(' + data.length + ' bytes)');
