// Stage 0 regression suite. Usage: node tools/verify-stage0.mjs [modified.html] [baseline.html]
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { load, readScript, GEN_FP, RUN_FP, TREE_FP } from './harness.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const MOD = process.argv[2] || path.join(here, '../public/index.html');
const BASE = process.argv[3] || path.join(here, 'baseline/original-prototype.html');
const MANIFEST = path.join(here, '../server/data/world-manifest.json');
let fails = 0;
const ok = (name, cond, info = '') => { console.log((cond ? 'PASS  ' : 'FAIL  ') + name + (info ? '  — ' + info : '')); if (!cond) fails++; };
const KINDS = '({acacia:trees,rock:rk,ifeTree:ft,ifeBush:bsh,ifeFlower:fl,palm:pm,reed:rd,dahCrop:cr2,benTree:bt2,benBush:bsh2,yam:yam,baobab:bao,millet:mil,kushRock:kr,kushCrop:kc})';

console.log('Loading baseline and modified worlds (each load generates the whole world)…');
const A = load(BASE), B = load(MOD), C = load(MOD);

// 1. structure
{
  const { html, script } = readScript(MOD);
  let parsed = true; try { new vm.Script(script); } catch (e) { parsed = false; }
  ok('modified script parses', parsed);
  ok('terrain markers present, in order', html.indexOf('AYE-S0:PURE-BEGIN') > 0 && html.indexOf('AYE-S0:PURE-BEGIN') < html.indexOf('AYE-S0:PURE-END') && html.indexOf('AYE-S0:PURE-END') < html.indexOf('new THREE.PlaneGeometry'));
  const added = script.split('\n').filter((l) => l.includes('AYE-S0'));
  const b0 = script.indexOf('AYE-S0:BRIDGE-BEGIN'), b1 = script.indexOf('AYE-S0:BRIDGE-END');
  const mine = added.join('\n') + '\n' + script.slice(b0, b1);
  ok('added code avoids ES2020 syntax (?. ??) for older iOS', !/\?\?|\w\?\.[A-Za-z_\[(]/.test(mine));
  ok('AYE hook runs only through a guarded null-checked call', /if\(AYE\.onFrame\)try\{AYE\.onFrame\(dt,t\)\}catch/.test(script));
}

// 2. world generation unchanged (includes the shared seeded RNG state, so RNG consumption order is unchanged too)
{
  const a = A.run(GEN_FP), b = B.run(GEN_FP);
  ok('world generation identical to baseline (terrain, all node arrays, colliders, animal spawns, RNG state)', a === b, `${(a.length / 1e6).toFixed(2)} MB compared`);
}

// 3. offline gameplay unchanged: same scripted session on both, compared at checkpoints
const SNAP = [100, 300, 500, 700, 899];
function drive(w, hook) {
  const out = {}, doc = w.sb.document;
  for (let f = 0; f < 900; f++) {
    const ks = w.run('keys');
    ks.KeyW = f < 400 || f >= 600 ? 1 : 0; ks.KeyD = f >= 200 && f < 400 ? 1 : 0; ks.ShiftLeft = f >= 200 && f < 400 ? 1 : 0; ks.KeyS = f >= 420 && f < 600 ? 1 : 0; ks.KeyA = f >= 600 ? 1 : 0; ks.Space = f % 90 < 6 ? 1 : 0;
    if (f >= 200 && f < 400) w.run('P.yaw+=.01');
    if (f === 450) w.run('bv()');
    if (f === 500 || f === 700) doc.getElementById('bt').onclick();
    w.run('tick()');
    if (SNAP.includes(f)) out[f] = w.run(RUN_FP);
  }
  return out;
}
const ra = drive(A), rb = drive(B);
ok('900-frame scripted session (walk, sprint, jump, camera toggle, two fast-travels) identical to baseline', SNAP.every((f) => ra[f] === rb[f]), `${SNAP.length} checkpoints`);
{
  const t0 = JSON.parse(rb[100]).tod, t1 = JSON.parse(rb[300]).tod, expect = (200 / 60) / B.run('AYE.time.dayLength');
  ok('AYE.time.dayLength matches the real day-cycle speed in tick()', Math.abs(t1 - t0 - expect) < 1e-9, `d_tod=${(t1 - t0).toExponential(4)}`);
}
{
  let calls = 0; C.run('AYE.onFrame=null'); C.sb.AYE.onFrame = () => { calls++; };
  const rc = drive(C);
  ok('AYE.onFrame is called once per frame and does not alter the game', calls === 900 && SNAP.every((f) => ra[f] === rc[f]), `calls=${calls}`);
  C.sb.AYE.onFrame = () => { throw new Error('boom'); }; const e0 = console.error; let logged = 0; console.error = () => { logged++; };
  C.run('tick()'); C.run('tick()'); console.error = e0;
  ok('a throwing onFrame is disabled after one error and the game keeps running', C.run('AYE.onFrame') === null && logged === 1);
}

// 4. pure terrain block runs with no THREE / DOM (so the Stage 1 server can reuse it)
{
  const { script } = readScript(MOD);
  const s = script.indexOf('/*AYE-S0:PURE-BEGIN'), e = script.indexOf('/*AYE-S0:PURE-END*/');
  const block = script.slice(script.indexOf('\n', s) + 1, e);
  const bare = vm.createContext({}); let err = '';
  try { vm.runInContext(block, bare); } catch (x) { err = x.message; }
  const same = !err && vm.runInContext('JSON.stringify([Array.from(GH),gh(10,20),gh(-95,-5),onRoad(0,14),IW(92,-12)])', bare) === B.run('JSON.stringify([Array.from(GH),gh(10,20),gh(-95,-5),onRoad(0,14),IW(92,-12)])');
  ok('marked terrain block executes standalone (no THREE/DOM) and matches the game', same, err || `${block.length} chars`);
}

// 5. reproducible manifest + hash
const mj = B.run('AYE.world.manifestJSON()'), mj2 = C.run('AYE.world.manifestJSON()');
{
  ok('two independent world loads export byte-identical manifests', mj === mj2, `${(mj.length / 1024).toFixed(0)} KB, hash ${B.run('AYE.world.hash()')}`);
  const m = JSON.parse(mj);
  ok('manifest parses; format/version/hash fields present', m.format === 1 && !!m.worldVer && /^[0-9a-f]{16}$/.test(m.hash) && Object.keys(m.nodes).length === 15 && m.animals.length === B.run('B.length'));
  if (fs.existsSync(MANIFEST)) ok('committed server/data/world-manifest.json is current', fs.readFileSync(MANIFEST, 'utf8') === mj);
  else console.log('SKIP  committed manifest not found (run tools/export-manifest.mjs)');
}

// 6. libm sensitivity: simulate another engine's Math.sin/cos/hypot results (informational beyond ~5 ulp)
{
  const base = B.run('AYE.world.report().sections'), rows = [];
  for (const eps of [2.2e-16, 1e-15, 1e-13, 1e-11, 1e-9]) {
    const p = load(MOD, { perturb: eps }), s = p.run('AYE.world.report().sections');
    const diff = []; for (const k in base) { if (k === 'nodes') { for (const n in base.nodes) if (base.nodes[n] !== s.nodes[n]) diff.push('n.' + n); } else if (base[k] !== s[k]) diff.push(k); }
    rows.push([eps, diff]);
  }
  for (const [eps, d] of rows) console.log('      libm error ' + eps.toExponential(1) + ' relative -> ' + (d.length ? 'DIFFERS in ' + d.join(', ') : 'world hash identical'));
  ok('world hash is stable under simulated 1–5 ulp engine differences in sin/cos/hypot', rows[0][1].length === 0 && rows[1][1].length === 0);
}

// 7. instance slots
{
  const r = B.run(`(()=>{const K=${KINDS},out={},bad=[];let maxErr=0,items=0,parts=0;
   for(const k in K){const a=K[k],ps=SLOTS.get(a);if(!ps||!ps.length){bad.push(k+':no parts');continue}
    ps.forEach((p,j)=>{parts++;const seen=new Set(),ids=new Map();for(let i=0;i<a.length;i++){const m=p.mo[i],l=p.sl[i];if(!m||l<0||l>=m.count){bad.push(k+':'+i+':'+j);continue}
      if(!ids.has(m))ids.set(m,ids.size);const key=ids.get(m)+'/'+l;if(seen.has(key))bad.push(k+':dup:'+i+':'+j);seen.add(key);
      const e=m.instanceMatrix.array,o=l*16,dx=Math.abs(e[o+12]-p.xz[i*2]),dz=Math.abs(e[o+14]-p.xz[i*2+1]);
      if(j===0){maxErr=Math.max(maxErr,dx,dz)}else if(dx>8||dz>8)bad.push(k+':far:'+i+':'+j)}
     if(j===0)items+=a.length});out[k]=ps.length}
   return JSON.stringify({bad:bad.slice(0,5),nbad:bad.length,maxErr,items,parts,grassRecorded:SLOTS.has(gr),perKind:out})})()`);
  const j = JSON.parse(r);
  ok('every vegetation/resource item maps to exactly one slot per mesh part, and the slot holds that item', j.nbad === 0 && j.maxErr < 1e-3, `${j.items} items, ${j.parts} parts, max position error ${j.maxErr.toExponential(1)}${j.nbad ? ' bad=' + j.bad : ''}`);
  ok('grass (15000 decorative blades) is deliberately not recorded', j.grassRecorded === false);
  const v = JSON.parse(B.run(`(()=>{const K=${KINDS},rs=[];let all=0,okAll=true;
   const pick=[];for(const k in K)for(const i of [0,1,Math.floor(K[k].length/2),K[k].length-1])pick.push([k,i]);
   const snap=(k,i)=>SLOTS.get(K[k]).map(p=>Array.from(p.mo[i].instanceMatrix.array.slice(p.sl[i]*16,p.sl[i]*16+16)));
   pick.forEach(([k,i])=>{const before=JSON.stringify(snap(k,i));AYE.nodes.setVisible(k,i,false);const hid=snap(k,i);
     const zero=hid.every(m=>[0,1,2,4,5,6,8,9,10].every(e=>m[e]===0));const keepT=JSON.stringify(hid.map(m=>[m[12],m[13],m[14]]))===JSON.stringify(JSON.parse(before).map(m=>[m[12],m[13],m[14]]));
     AYE.nodes.setVisible(k,i,false);const cnt=AYE.nodes.hiddenCount();AYE.nodes.setVisible(k,i,true);
     rs.push(zero&&keepT&&!AYE.nodes.isVisible(k,i)===false&&JSON.stringify(snap(k,i))===before&&cnt>=1)});
   pick.forEach(([k,i])=>AYE.nodes.setVisible(k,i,false));const many=AYE.nodes.hiddenCount();AYE.nodes.showAll();
   return JSON.stringify({n:rs.length,pass:rs.filter(Boolean).length,many,left:AYE.nodes.hiddenCount(),pos:AYE.nodes.pos('acacia',0)})})()`));
  ok('hide collapses all mesh parts to zero scale, show restores bit-identical matrices, double-hide is a no-op, showAll clears', v.pass === v.n && v.many === 60 && v.left === 0, `${v.n} nodes tested, ${v.many} hidden at once`);
}

// 8. avatar (compare the body parts; the player's root transform has moved during the session above)
{
  const parts = (e) => `JSON.stringify((${TREE_FP})(${e}).ch)`;
  const a = A.run(parts('me')), b = B.run(parts('me')), made = B.run(parts('AYE.avatar.make().g'));
  ok('player avatar is structurally identical to baseline (7 meshes, geometry, colours, offsets, order)', a === b, `${b.length} chars compared`);
  const noRot = (j) => JSON.stringify(JSON.parse(j), (k, v) => (k === 'r' ? undefined : v));
  ok('AYE.avatar.make() with no options reproduces the player avatar exactly (limb swing aside)', noRot(made) === noRot(b));
  const alt = B.run(parts('AYE.avatar.make({torso:0xaa2200,hat:0x112233}).g'));
  const strip = (j) => JSON.stringify(JSON.parse(j), (k, v) => (k === 'r' ? undefined : k === 'k' && v ? [v[0], v[1]] : v));
  ok('custom colours change colours only (shape unchanged)', strip(alt) === strip(b) && noRot(alt) !== noRot(made));
  const pose = B.run(`(()=>{const av=AYE.avatar.make();AYE.avatar.pose(av,1.234,true);const sw=Math.sin(1.234)*.7;return av.legs[0].rotation.x===sw&&av.legs[1].rotation.x===-sw&&av.arms[0].rotation.x===-sw&&av.arms[1].rotation.x===sw})()`);
  ok('AYE.avatar.pose reproduces the limb-swing formula used in tick()', pose === true);
}

// 9. diagnostics overlay is opt-in
{
  const off = B.body.children.length, on = load(MOD, { search: '?aye=hash' }), ex = load(MOD, { search: '?aye=export' });
  const txt = on.body.children[0] && on.body.children[0].textContent;
  ok('no overlay or UI change without the ?aye= URL parameter', off === 0);
  ok('?aye=hash shows the world id, per-section hashes and a float probe', !!txt && txt.includes(on.run('AYE.world.id()')) && txt.includes('float probe') && txt.includes('terrain '));
  ok('?aye=export adds a download button', ex.body.children[0] && ex.body.children[0].children.length === 1);
}

console.log(fails ? `\n${fails} check(s) FAILED` : '\nAll Stage 0 checks passed');
process.exit(fails ? 1 : 0);
