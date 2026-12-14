// Usage: node tools/export-manifest.mjs [html] [out]   (defaults: public/index.html -> server/data/world-manifest.json)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { load } from './harness.mjs';
const here = path.dirname(fileURLToPath(import.meta.url));
const html = process.argv[2] || path.join(here, '../public/index.html');
const out = process.argv[3] || path.join(here, '../server/data/world-manifest.json');
const w = load(html);
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, w.run('AYE.world.manifestJSON()'));
console.log('wrote', out, '\nworld id', w.run('AYE.world.id()'));
