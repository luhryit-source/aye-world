// Stage 2: universal building portals. Runs the real index.html in the headless harness (no server needed).
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { root, WORLD } from './helpers.mjs';
import { load } from '../harness.mjs';
import { validateDefs } from '../server/portals.mjs';

const HTML = path.join(root, 'index.html');
const canon = JSON.parse(fs.readFileSync(path.join(root, 'server/data/portals.json'), 'utf8'));
let w;
const ev = (s) => w.run(s);
const J = (s) => JSON.parse(w.run('JSON.stringify(' + s + ')'));
const tick = (ms = 15) => new Promise((r) => setTimeout(r, ms));
const P1 = canon.portals[0];
const faceYaw = (d) => Math.atan2(d.nx, d.nz); // yaw that looks at the wall from the open side

// Generating the whole world in the headless harness takes about a minute, far over the suite's 30 s per-test default.
before(() => {
  w = load(HTML);
  ev('AYE.portals.config.fadeMs=0');
}, { timeout: 240000 });
const reset = () => { ev('AYE.portals.reset();AYE.setOnline(false);AYE.portals.setTransport(null);keys.KeyW=0'); };
const stand = (x, z, yaw) => ev(`AYE.snapTo(${x},${z},AYE.terrain.ground(${x},${z})+.1,${yaw})`);
const atDoor = (p, back = 1.8) => stand(p.door.x + p.door.nx * back, p.door.z + p.door.nz * back, faceYaw(p.door));

test('embedded definitions equal server/data/portals.json and validate', () => {
  const html = fs.readFileSync(HTML, 'utf8');
  const a = html.indexOf('/*AYE-PORTALS:DATA*/') + 20, b = html.indexOf('/*AYE-PORTALS:DATA-END*/');
  assert.deepEqual(JSON.parse(html.slice(a, b)), canon);
  assert.deepEqual(J('AYE.portals.errors'), []);
  assert.deepEqual(J('AYE.portals.validate(AYE.portals.defs)'), []);
});

test('portals add nothing to the world hash', () => {
  assert.equal(ev('AYE.world.id()'), WORLD.worldVer + ':' + WORLD.hash);
});

test('validation rejects broken definitions', () => {
  const bad = (f) => { const d = structuredClone(canon); f(d); return JSON.stringify(d); };
  const errs = (f) => J(`AYE.portals.validate(${bad(f)})`);
  assert.ok(errs((d) => { d.portals[1].portalId = d.portals[0].portalId; }).some((e) => /duplicate/.test(e)));
  assert.ok(errs((d) => { d.portals[0].interiorId = 'int:nope'; }).some((e) => /unknown interior/.test(e)));
  assert.ok(errs((d) => { d.portals[0].door.nx = 0.5; }).some((e) => /door/.test(e)));
  assert.ok(errs((d) => { d.portals[0].returnAnchor.z = d.portals[0].door.z - 1.7; }).some((e) => /in front of the door/.test(e)));
  assert.ok(errs((d) => { d.interiors[0].entry.x = 99; }).some((e) => /entry outside/.test(e)));
  assert.ok(errs((d) => { d.interiors[0].exitPortal.returnsTo = d.portals[1].portalId; }).some((e) => /returnsTo/.test(e)));
  assert.ok(errs((d) => { d.schema = 2; }).length > 0);
});

test('every door sits on a solid wall, with clear ground at the door and at the return anchor', () => {
  for (const p of canon.portals) {
    const d = p.door;
    const walls = J(`AB.filter(a=>${d.x}>a[0]-.01&&${d.x}<a[1]+.01&&${d.z}>a[2]-.02&&${d.z}<a[3]+.02)`);
    assert.ok(walls.length >= 1, p.portalId + ': door is not on a collider');
    // the wall must block just behind the door and be open in front of it
    assert.equal(ev(`AYE.terrain.blocked(${d.x - d.nx * 0.5},${d.z - d.nz * 0.5},.45,AYE.terrain.ground(${d.x},${d.z})+.5)`), 1, p.portalId + ': no wall behind door');
    const a = p.returnAnchor;
    assert.equal(ev(`AYE.terrain.blocked(${a.x},${a.z},.45,AYE.terrain.ground(${a.x},${a.z})+.5)`), 0, p.portalId + ': return anchor blocked');
    for (let k = 1; k <= 4; k += 0.5) assert.equal(ev(`AYE.terrain.blocked(${d.x + d.nx * k},${d.z + d.nz * k},.45,AYE.terrain.ground(${d.x},${d.z})+.5)`), 0, `${p.portalId}: approach blocked at ${k}`);
    assert.ok(J(`AYE.portals.door(${JSON.stringify(p.portalId)})!==null`), p.portalId + ': no door visual');
  }
});

test('approach prompt appears in front of a door while facing it, and the door opens', () => {
  reset(); atDoor(P1); w.frames(60);
  assert.deepEqual(J('AYE.portals.nearest()'), { id: P1.portalId, kind: 'enter', label: P1.label });
  assert.ok(ev(`AYE.portals.door(${JSON.stringify(P1.portalId)}).open`) > 0.9, 'door should swing open');
  stand(P1.door.x + P1.door.nx * 1.8, P1.door.z + P1.door.nz * 1.8, faceYaw(P1.door) + Math.PI); w.frames(2);
  assert.equal(ev('AYE.portals.nearest()'), null, 'facing away: no prompt');
  atDoor(P1, 6); w.frames(120);
  assert.equal(ev('AYE.portals.nearest()'), null, 'too far: no prompt');
  assert.ok(ev(`AYE.portals.door(${JSON.stringify(P1.portalId)}).open`) < 0.05, 'door closes again when the player leaves');
});

test('enter then leave: instance state, room geometry, collision, floor, return anchor', async () => {
  reset(); const abBefore = ev('AB.length'), plBefore = ev('PL.length'); const idBefore = ev('AYE.world.id()');
  atDoor(P1); w.frames(10);
  const res = await w.run(`AYE.portals.requestEnter(${JSON.stringify(P1.portalId)})`);
  assert.equal(res.ok, true);
  const i = canon.interiors[0], org = J(`AYE.portals.interiorOrigin(${JSON.stringify(i.interiorId)})`);
  assert.deepEqual(J('AYE.portals.state()'), { mode: 'inside', portalId: P1.portalId, interiorId: i.interiorId, propertyId: i.propertyId, instanceKey: i.propertyId + '|' + i.interiorId });
  assert.ok(Math.abs(ev('AYE.player.x') - (org[0] + i.entry.x)) < 0.01 && Math.abs(ev('AYE.player.z') - (org[1] + i.entry.z)) < 0.01, 'spawned at the interior entry');
  assert.ok(ev('AB.length') > abBefore, 'room colliders added');
  // the spawn is open floor, the outer walls are solid, and walking at the courtyard basin stops against it
  const b = i.bounds, floor = ev('AYE.terrain.ground(' + (org[0] + i.entry.x) + ',' + (org[1] + i.entry.z) + ')'), blk = (x, z) => ev(`AYE.terrain.blocked(${x},${z},.45,${floor}+.5)`);
  assert.equal(blk(org[0] + i.entry.x, org[1] + i.entry.z), 0);
  assert.equal(blk(org[0] - 0.1, org[1] + 3), 1); assert.equal(blk(org[0] + b.w + 0.1, org[1] + 3), 1);
  assert.equal(blk(org[0] + 8, org[1] - 0.1), 1); assert.equal(blk(org[0] + 2, org[1] + b.d + 0.1), 1);
  assert.ok(Math.abs(ev('AYE.player.y') - floor) < 0.5, 'standing on the room floor');
  ev('AYE.player.yaw=0;keys.KeyW=1'); w.frames(240); ev('keys.KeyW=0');
  const bs = i.features.find((f) => f.type === 'basin');
  assert.ok(Math.abs(ev('AYE.player.x') - (org[0] + i.entry.x)) < 0.3, 'walked straight north through the hall doorway');
  assert.ok(ev('AYE.player.z') > org[1] + bs.z + bs.d / 2 && ev('AYE.player.z') < org[1] + bs.z + bs.d / 2 + 1.2, 'stopped against the basin: ' + ev('AYE.player.z'));
  // the exit door prompt shows when facing it
  stand(org[0] + i.exitPortal.x, org[1] + i.exitPortal.z + i.exitPortal.nz * 1.5, Math.atan2(-i.exitPortal.nx, -i.exitPortal.nz) + Math.PI); w.frames(30);
  assert.equal(J('AYE.portals.nearest()').kind, 'exit');
  const out = await w.run('AYE.portals.requestExit()');
  assert.equal(out.ok, true);
  assert.equal(J('AYE.portals.state()').mode, 'outside');
  const a = P1.returnAnchor;
  assert.ok(Math.hypot(ev('AYE.player.x') - a.x, ev('AYE.player.z') - a.z) < 1, 'restored to the return anchor');
  assert.equal(ev(`AYE.terrain.blocked(AYE.player.x,AYE.player.z,.45,AYE.player.y)`), 0, 'not inside a wall after return');
  assert.equal(ev('AB.length'), abBefore, 'room colliders removed'); assert.equal(ev('PL.length'), plBefore);
  assert.equal(ev('AYE.world.id()'), idBefore, 'world hash unchanged after a full visit');
});

test('every portal opens its own interior and returns to its own door', async () => {
  for (const p of canon.portals) {
    reset(); atDoor(p); w.frames(5);
    assert.equal((await w.run(`AYE.portals.requestEnter(${JSON.stringify(p.portalId)})`)).ok, true, p.portalId);
    const org = J(`AYE.portals.interiorOrigin(${JSON.stringify(p.interiorId)})`), i = canon.interiors.find((x) => x.interiorId === p.interiorId);
    stand(org[0] + i.exitPortal.x, org[1] + i.exitPortal.z + i.exitPortal.nz * 1.2, 0);
    assert.equal((await w.run('AYE.portals.requestExit()')).ok, true, p.portalId);
    assert.ok(Math.hypot(ev('AYE.player.x') - p.returnAnchor.x, ev('AYE.player.z') - p.returnAnchor.z) < 1, p.portalId + ' return');
  }
});

test('requests from the wrong place are refused (no teleporting by claim)', async () => {
  reset(); atDoor(P1, 12); w.frames(3);
  const far = await w.run(`AYE.portals.requestEnter(${JSON.stringify(P1.portalId)})`);
  assert.deepEqual([far.ok, far.reason], [false, 'too_far']);
  assert.equal(J('AYE.portals.state()').mode, 'outside');
  const unk = await w.run('AYE.portals.requestEnter("portal:nope")');
  assert.deepEqual([unk.ok, unk.reason], [false, 'unknown_portal']);
  const noExit = await w.run('AYE.portals.requestExit()');
  assert.equal(noExit.ok, false);
});

test('a server reply cannot place the player outside the room', async () => {
  reset(); atDoor(P1); w.frames(3);
  ev('AYE.portals.setTransport({request:q=>Promise.resolve({ok:true,interiorId:q.interiorId,spawn:{x:999,z:999}})})');
  const res = await w.run(`AYE.portals.requestEnter(${JSON.stringify(P1.portalId)})`);
  assert.deepEqual([res.ok, res.reason], [false, 'denied']);
  assert.equal(J('AYE.portals.state()').mode, 'outside');
  assert.ok(Math.abs(ev('AYE.player.x') - (P1.door.x + P1.door.nx * 1.8)) < 0.01, 'player did not move');
});

test('online play needs a transport, then uses it', async () => {
  reset(); atDoor(P1); w.frames(3); ev('AYE.setOnline(true)');
  const no = await w.run(`AYE.portals.requestEnter(${JSON.stringify(P1.portalId)})`);
  assert.deepEqual([no.ok, no.reason], [false, 'no_transport']);
  const i = canon.interiors[0];
  ev(`AYE.portals.setTransport({request:q=>Promise.resolve(q.type==='enter'?{ok:true,interiorId:q.interiorId,spawn:{x:${i.entry.x},z:${i.entry.z}}}:{ok:true,portalId:'x',ret:{x:${P1.returnAnchor.x},z:${P1.returnAnchor.z},yaw:0}})})`);
  assert.equal((await w.run(`AYE.portals.requestEnter(${JSON.stringify(P1.portalId)})`)).ok, true);
  assert.equal(ev(`document.getElementById('bt').disabled`), true, 'fast travel locked inside');
  assert.equal((await w.run('AYE.portals.requestExit()')).ok, true);
  reset();
});

test('E key / interact() enters, and busy requests are ignored', async () => {
  reset(); atDoor(P1); w.frames(10);
  assert.equal(ev('AYE.portals.interact()'), true);
  assert.equal(ev('AYE.portals.interact()'), false, 'second press while busy is ignored');
  await tick();
  assert.equal(J('AYE.portals.state()').mode, 'inside');
  const again = await w.run(`AYE.portals.requestEnter(${JSON.stringify(P1.portalId)})`);
  assert.equal(again.ok, false);
  reset();
});

test('anti-clipping: a player outside the room is put back at the entry, a blocked return anchor is relocated', async () => {
  reset(); atDoor(P1); w.frames(3);
  await w.run(`AYE.portals.requestEnter(${JSON.stringify(P1.portalId)})`);
  const org = J(`AYE.portals.interiorOrigin(${JSON.stringify(canon.interiors[0].interiorId)})`);
  stand(org[0] - 6, org[1] - 6, 0); w.frames(2);
  const i = canon.interiors[0];
  assert.ok(Math.abs(ev('AYE.player.x') - (org[0] + i.entry.x)) < 0.01, 'snapped back to the entry');
  // make the return anchor unusable: a new collider covers it, exit must land on free ground nearby
  ev(`AB.push([${P1.returnAnchor.x - 0.6},${P1.returnAnchor.x + 0.6},${P1.returnAnchor.z - 0.6},${P1.returnAnchor.z + 0.6},9]);GR=null`);
  stand(org[0] + i.exitPortal.x, org[1] + i.exitPortal.z - 1.2, 0);
  assert.equal((await w.run('AYE.portals.requestExit()')).ok, true);
  assert.equal(ev('AYE.terrain.blocked(AYE.player.x,AYE.player.z,.45,AYE.player.y)'), 0, 'relocated to free ground');
  ev('AB.pop();GR=null'); reset();
});

test('load: 200 enter/leave cycles leak no colliders, meshes or hash drift', async () => {
  reset(); const ab = ev('AB.length'), pl = ev('PL.length'), kids = ev('scene.children.length'), id = ev('AYE.world.id()');
  for (let n = 0; n < 200; n++) {
    const p = canon.portals[n % canon.portals.length], i = canon.interiors.find((x) => x.interiorId === p.interiorId);
    atDoor(p); w.frames(1);
    assert.equal((await w.run(`AYE.portals.requestEnter(${JSON.stringify(p.portalId)})`)).ok, true);
    const org = J(`AYE.portals.interiorOrigin(${JSON.stringify(i.interiorId)})`);
    stand(org[0] + i.exitPortal.x, org[1] + i.exitPortal.z - 1.2, 0);
    assert.equal((await w.run('AYE.portals.requestExit()')).ok, true);
  }
  assert.equal(ev('AB.length'), ab); assert.equal(ev('PL.length'), pl); assert.equal(ev('scene.children.length'), kids); assert.equal(ev('AYE.world.id()'), id);
});

test('the server and the client validate portal definitions identically', () => {
  const muts = [
    (d) => d, (d) => { d.schema = 2; }, (d) => { d.portals[1].portalId = d.portals[0].portalId; }, (d) => { d.portals[0].interiorId = 'int:nope'; },
    (d) => { d.portals[0].door.nx = 0.5; }, (d) => { d.portals[0].returnAnchor.z = d.portals[0].door.z - 1.7; }, (d) => { d.interiors[0].entry.x = 99; },
    (d) => { d.interiors[0].exitPortal.returnsTo = d.portals[1].portalId; }, (d) => { d.portals[2].access = {}; }, (d) => { d.interiors[1].bounds.w = 1; },
    (d) => { d.portals[3].approach.radius = 50; }, (d) => { d.interiors[2].exitPortal.radius = 0.2; }, (d) => { d.portals[0].propertyId = 'prop:other'; },
    (d) => { d.interiors[0].rooms[1].x0 = 4; }, (d) => { d.interiors[0].openings = d.interiors[0].openings.filter((o) => o.openingId !== 'kitchen-court' && o.openingId !== 'hall-kitchen'); },
    (d) => { d.interiors[0].openings[0].at = 9; }, (d) => { d.interiors[0].features[0].x = 5.5; }, (d) => { d.interiors[0].exitPortal.z = 11; },
    (d) => { d.interiors[1].entryRoom = 'nope'; }, (d) => { d.interiors[0].openings[2].to = 7; }, (d) => { d.interiors[0].openings[1].between = ['sitting', 'sitting']; },
    (d) => { d.interiors[2].rooms[0].roofed = 'yes'; }, (d) => { d.interiors[0].openings[0].height = 4; },
  ];
  for (const m of muts) {
    const d = structuredClone(canon); m(d);
    assert.deepEqual(J(`AYE.portals.validate(${JSON.stringify(d)})`), validateDefs(d));
  }
});

// ---------- Stage 4: the reference residential interior ----------
const I = canon.interiors[0], org0 = (i) => [256 - i.bounds.w / 2, -272 - i.bounds.d / 2], PLAYER_H = () => ev('AYE.portals.playerHeight');
async function visit(fn) {
  reset(); atDoor(P1); w.frames(5);
  const abBefore = ev('AB.length');
  assert.equal((await w.run(`AYE.portals.requestEnter(${JSON.stringify(P1.portalId)})`)).ok, true);
  const org = J(`AYE.portals.interiorOrigin(${JSON.stringify(I.interiorId)})`), floor = ev(`AYE.terrain.ground(${org0(I)[0] + 1},${org0(I)[1] + 1})`);
  try { await fn(org, floor, abBefore); } finally { reset(); }
}
const free = (org, floor, x, z) => ev(`AYE.terrain.blocked(${org[0] + x},${org[1] + z},.45,${floor}+.05)`) === 0; // probed at foot level: the basin rim is only 0.55 m high

test('reference interior: seven rooms, 2x player ceiling, headroom, and every collider matches a built solid', async () => {
  await visit(async (org, floor, abBefore) => {
    const info = J('AYE.portals.interiorInfo()');
    assert.equal(info.rooms, 7); assert.equal(info.openings, 10);
    assert.ok(I.bounds.h >= 2 * PLAYER_H(), `ceiling ${I.bounds.h} m vs player ${PLAYER_H()} m`);
    assert.ok(info.overheadMin >= PLAYER_H() + 0.3, 'everything without a collider is out of reach: ' + info.overheadMin);
    assert.equal(ev('AB.length') - abBefore, info.solids, 'colliders and built solids are the same set');
    for (const r of I.rooms) assert.ok(r.x1 - r.x0 >= 3.5 && r.z1 - r.z0 >= 3.5, r.roomId + ' is spacious');
  });
});

test('reference interior: every room is reachable on foot from the entrance, and every doorway is passable', async () => {
  await visit(async (org, floor) => {
    // flood-fill the floor on a 0.25 m grid using the game's own collision
    const step = 0.25, nx = Math.round(I.bounds.w / step), nz = Math.round(I.bounds.d / step), cell = (i, k) => [(i + 0.5) * step, (k + 0.5) * step];
    const grid = J(`(()=>{const g=[];for(let i=0;i<${nx};i++){const col=[];for(let k=0;k<${nz};k++){col.push(AYE.terrain.blocked(${org[0]}+(i+.5)*${step},${org[1]}+(k+.5)*${step},.45,${floor}+.05)?1:0)}g.push(col)}return g})()`);
    const seen = new Set(), q = [[Math.floor(I.entry.x / step), Math.floor(I.entry.z / step)]];
    assert.equal(grid[q[0][0]][q[0][1]], 0, 'the spawn is on free floor');
    seen.add(q[0].join());
    while (q.length) { const [i, k] = q.pop(); for (const [di, dk] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const a = i + di, b = k + dk; if (a < 0 || b < 0 || a >= nx || b >= nz || grid[a][b] || seen.has(a + ',' + b)) continue; seen.add(a + ',' + b); q.push([a, b]); } }
    for (const r of I.rooms) {
      let open = 0, reached = 0;
      for (let i = 0; i < nx; i++) for (let k = 0; k < nz; k++) { const [x, z] = cell(i, k); if (x > r.x0 + 0.6 && x < r.x1 - 0.6 && z > r.z0 + 0.6 && z < r.z1 - 0.6 && !grid[i][k] && !I.features.some((f) => f.type === 'basin' && Math.abs(x - f.x) < f.w / 2 && Math.abs(z - f.z) < f.d / 2)) { open++; if (seen.has(i + ',' + k)) reached++; } }
      assert.ok(open >= 8, r.roomId + ' has floor to stand on');
      assert.equal(reached, open, r.roomId + ': every free cell is reachable (' + reached + '/' + open + ')');
    }
    for (const o of I.openings) { // a body-width path straight through the middle of each doorway
      const mid = (o.from + o.to) / 2, ok = [];
      for (let t = -0.9; t <= 0.9; t += 0.3) for (let u = -(o.to - o.from) / 2 + 0.5; u <= (o.to - o.from) / 2 - 0.5 + 1e-9; u += 0.25) ok.push(o.wall === 'v' ? [o.at + t, mid + u] : [mid + u, o.at + t]);
      assert.ok(ok.length > 0 && ok.every(([x, z]) => free(org, floor, x, z)), o.openingId + ' is passable');
    }
  });
});

test('reference interior: walls, posts and the basin are solid, and the doorways and basin middle are not', async () => {
  await visit(async (org, floor) => {
    const T = 0.15;
    for (const [x, z] of [[2, 0], [8, 0], [14, 0], [0, 3], [0, 9], [16, 3], [16, 9], [2, 12], [14, 12], [8, 12], [5, 2], [5, 7], [11, 5], [11, 10], [8, 3.5], [2.5, 6], [13, 6], [8, 8.5]].filter(([x, z]) => !I.openings.some((o) => (o.wall === 'v' ? o.at === x && z > o.from && z < o.to : o.at === z && x > o.from && x < o.to))))
      assert.equal(free(org, floor, x + (x === 0 ? -T : x === I.bounds.w ? T : 0), z + (z === 0 ? -T : z === I.bounds.d ? T : 0)), false, `wall at ${x},${z}`);
    const bs = I.features.find((f) => f.type === 'basin');
    assert.equal(free(org, floor, bs.x - bs.w / 2 + 0.1, bs.z), false, 'basin rim west'); assert.equal(free(org, floor, bs.x, bs.z + bs.d / 2 - 0.1), false, 'basin rim south');
    assert.equal(free(org, floor, bs.x, bs.z), true, 'the water in the middle is shallow and walkable');
    for (const f of I.features.filter((f) => f.type === 'post')) assert.equal(free(org, floor, f.x, f.z), false, f.featureId + ' is solid');
    for (const [x, z] of [[2.5, 3], [2.5, 9], [13.5, 3], [13.5, 9], [8, 1.75], [8, 10]]) assert.equal(free(org, floor, x, z), true, `room floor at ${x},${z}`);
  });
});

test('reference interior: walking through the building with the real controls', async () => {
  await visit(async (org, floor) => {
    const stage = (x, z, yaw) => ev(`AYE.snapTo(${org[0] + x},${org[1] + z},${floor}+.1,${yaw})`);
    const walk = (frames) => { ev('keys.KeyW=1'); w.frames(frames); ev('keys.KeyW=0'); };
    const at = () => [ev('AYE.player.x') - org[0], ev('AYE.player.z') - org[1]];
    // hall -> courtyard doorway -> stops at the basin
    stage(8, 10.4, 0); walk(200);
    let [x, z] = at(); assert.ok(Math.abs(x - 8) < 0.4 && z > 7.2 && z < 8.3, `hall to courtyard, ended at ${x.toFixed(2)},${z.toFixed(2)}`);
    // courtyard -> west bedroom doorway (x = 5, z 4.1..5.6), walking west along z = 4.85
    stage(6.4, 4.85, Math.PI / 2); walk(120);
    [x, z] = at(); assert.ok(x < 4.2 && x > 0.5 && Math.abs(z - 4.85) < 0.4, `into the west bedroom, at ${x.toFixed(2)},${z.toFixed(2)}`);
    // a blind walk into a solid wall never gets through it
    stage(2.5, 3, Math.PI / 2); walk(300);
    [x, z] = at(); assert.ok(x >= 0.3, `stopped by the west wall at ${x.toFixed(2)}`);
    // north wall of the sitting room
    stage(8, 2, 0); walk(300);
    [x, z] = at(); assert.ok(z >= 0.3, `stopped by the north wall at ${z.toFixed(2)}`);
  });
});

test('reference interior: every portal opens it, the other three houses get the same plan, and nothing leaks', async () => {
  reset(); const ab = ev('AB.length'), pl = ev('PL.length'), kids = ev('scene.children.length');
  for (const p of canon.portals) {
    atDoor(p); w.frames(2);
    assert.equal((await w.run(`AYE.portals.requestEnter(${JSON.stringify(p.portalId)})`)).ok, true, p.portalId);
    assert.equal(J('AYE.portals.interiorInfo().rooms'), 7); assert.equal(ev('AB.length') - ab, J('AYE.portals.interiorInfo().solids'));
    reset();
  }
  assert.equal(ev('AB.length'), ab); assert.equal(ev('PL.length'), pl); assert.equal(ev('scene.children.length'), kids);
});
