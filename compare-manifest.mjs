// Usage: node tools/compare-manifest.mjs reference.json other.json [--tol=0.01]
// Compare the committed manifest with one downloaded from a device (?aye=export). Hash first, then positional tolerance.
import fs from 'node:fs';
const [a, b] = process.argv.slice(2, 4).map((f) => JSON.parse(fs.readFileSync(f, 'utf8')));
const tol = +((process.argv.find((x) => x.startsWith('--tol=')) || '--tol=0.01').slice(6));
console.log('reference', a.worldVer + ':' + a.hash, '\nother    ', b.worldVer + ':' + b.hash);
if (a.hash === b.hash) { console.log('IDENTICAL world hash'); process.exit(0); }
const secs = [...Object.keys(a.sections).filter((k) => k !== 'nodes'), ...Object.keys(a.sections.nodes).map((k) => 'nodes.' + k)];
const get = (m, s) => (s.startsWith('nodes.') ? m.sections.nodes[s.slice(6)] : m.sections[s]);
let worst = 0, bad = 0;
for (const s of secs) {
  if (get(a, s) === get(b, s)) continue;
  const x = s.startsWith('nodes.') ? a.nodes[s.slice(6)] : null, y = s.startsWith('nodes.') ? b.nodes[s.slice(6)] : null;
  if (x && y) { const n = Math.max(x.length, y.length); let mx = 0, cnt = 0; for (let i = 0; i < n; i++) { const d = Math.abs((x[i] ?? 1e9) - (y[i] ?? -1e9)); if (d > tol) cnt++; mx = Math.max(mx, d); } worst = Math.max(worst, mx); bad += cnt;
    console.log(`DIFF ${s}: counts ${x.length / 2} vs ${y.length / 2}, values beyond ±${tol}: ${cnt}, max delta ${mx}`); }
  else console.log(`DIFF ${s}: hash differs`);
}
console.log(bad || secs.some((s) => !s.startsWith('nodes.') && get(a, s) !== get(b, s)) ? 'NOT equivalent: worlds diverge' : `Only sub-tolerance differences (max ${worst}); positions agree within ${tol}`);
process.exit(1);
