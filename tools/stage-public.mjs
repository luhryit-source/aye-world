// Copies the two browser files that live at the repository root into public/, the only directory the server serves.
// Pointing PUBLIC_DIR at the repo root would expose server/, tools/, package.json and the zip, which the server's own tests forbid.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'public');
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out);
for (const f of ['index.html', 'aye-net.js']) fs.copyFileSync(path.join(root, f), path.join(out, f));
console.log('staged public/:', fs.readdirSync(out).join(', '));
