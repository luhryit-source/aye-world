// Stage 3 end to end: the real game (index.html in the headless harness) with the real aye-net.js, over a real WebSocket to the real
// server. A second and third player are raw WebSocket bots. Slow (the world loads once, about a minute), so it runs under test:world.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { start, join, sleep, root } from './helpers.mjs';
import { load } from '../harness.mjs';

const defs = JSON.parse(fs.readFileSync(path.join(root, 'server/data/portals.json'), 'utf8'));
const P1 = defs.portals[0], P2 = defs.portals[1], I1 = defs.interiors[0];
const KEY1 = `${P1.propertyId}|${P1.interiorId}`;
const NET = fs.readFileSync(path.join(root, 'aye-net.js'), 'utf8');
let s, w, net, sbNet, A;
const ev = (c) => w.run(c);
const J = (c) => JSON.parse(w.run(`JSON.stringify(${c})`));
const until = async (f, ms = 8000, what = 'condition') => { const t = Date.now(); for (;;) { const v = f(); if (v) return v; if (Date.now() - t > ms) throw new Error('timeout: ' + what); await pump(30); } };
// let real time pass while the game runs frames (position reports are throttled by wall-clock time)
async function pump(ms) { const t0 = Date.now(); do { w.frames(1); await sleep(16); } while (Date.now() - t0 < ms); }
const serverLoc = () => [...s.hub.sessions.map.values()].find((x) => x.id === net.playerId).loc;
const bots = [];
const join2 = async () => { const c = await join(s.port); bots.push(c); return c; };
let rid = 1000;
const botAsk = (c, msg) => new Promise((res, rej) => {
  msg.id = ++rid; const to = setTimeout(() => { c.ws.off('message', h); rej(new Error('bot timeout')); }, 3000);
  const h = (d) => { const m = JSON.parse(d.toString()); if (m.id === msg.id && /^(enter_ok|exit_ok|portal_no)$/.test(m.t)) { clearTimeout(to); c.ws.off('message', h); res(m); } };
  c.ws.on('message', h); c.send(msg);
});

before(async () => {
  s = await start({ SPAWN_X: P1.door.x, SPAWN_Z: P1.door.z + 2.3, SYNC_MS: 25, PORTAL_COOLDOWN_MS: 0, LOG_LEVEL: 'silent', MAX_CONNECTIONS_PER_IP: 50, GUESTS_PER_IP_PER_MIN: 1000 });
  w = load(path.join(root, 'index.html'));
  ev('AYE.portals.config.fadeMs=0');
  // aye-net.js runs in its own context, as in a browser, sharing only the game's AYE bridge
  const store = new Map();
  sbNet = { AYE: w.sb.AYE, location: { protocol: 'http:', host: '127.0.0.1:' + s.port, search: '' }, URLSearchParams, setTimeout, clearTimeout, setInterval, clearInterval, performance, WebSocket: globalThis.WebSocket,
    console: { log() {}, info() {}, warn() {}, error: console.error }, localStorage: { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) },
    document: { hidden: false, querySelector: () => null, createElement: () => ({ style: {} }), body: { appendChild() {} }, addEventListener() {} }, addEventListener() {} };
  sbNet.window = sbNet; vm.createContext(sbNet); vm.runInContext(NET, sbNet);
  net = sbNet.AYE_NET;
}, { timeout: 240000 });
after(async () => { bots.forEach((b) => b.ws.close()); net && net.disconnect(); await s.close(); });

test('connecting makes the game online and puts the player where the server says', async () => {
  await until(() => net.state === 'online', 8000, 'online');
  assert.equal(ev('AYE.online'), true);
  assert.equal(ev("document.getElementById('bt').disabled"), true, 'fast travel is off while online');
  await pump(100);
  assert.ok(Math.hypot(ev('AYE.player.x') - P1.door.x, ev('AYE.player.z') - (P1.door.z + 2.3)) < 0.5, 'snapped to the server spawn');
  ev(`AYE.snapTo(${P1.door.x},${P1.door.z + 2.3},AYE.terrain.ground(${P1.door.x},${P1.door.z + 2.3})+.1,${Math.atan2(P1.door.nx, P1.door.nz)})`);
  await pump(400);
  const L = serverLoc(); assert.equal(L.sp, 'x'); assert.ok(Math.abs(L.x - P1.door.x) < 0.1, 'server has the reported position');
});

test('walking through a door goes through the server, which owns the destination', async () => {
  await pump(200);
  assert.equal(J('AYE.portals.nearest()').id, P1.portalId);
  const r = await w.run(`AYE.portals.requestEnter(${JSON.stringify(P1.portalId)})`);
  assert.equal(r.ok, true);
  const org = J(`AYE.portals.interiorOrigin(${JSON.stringify(I1.interiorId)})`);
  assert.equal(J('AYE.portals.state()').instanceKey, KEY1);
  assert.ok(Math.abs(ev('AYE.player.x') - (org[0] + I1.entry.x)) < 0.01, 'placed at the server-chosen spawn');
  assert.equal(serverLoc().sp, KEY1); assert.equal(s.hub.spaces.snapshot().instances, 1);
  await pump(400); // reports now carry interior-local coordinates
  const L = serverLoc(); assert.ok(Math.abs(L.x - I1.entry.x) < 0.1 && Math.abs(L.z - I1.entry.z) < 0.1, 'server position is in room coordinates');
});

test('a second player entering the same building shares the instance and appears as a figure', async () => {
  const B = await join2();
  const rb = await botAsk(B, { t: 'enter', portalId: P1.portalId });
  assert.equal(rb.t, 'enter_ok'); assert.equal(rb.occupants, 2); assert.equal(s.hub.spaces.snapshot().instances, 1, 'one instance, not one per visitor');
  await until(() => ev('AYE.portals.peerCount()') === 1, 4000, 'peer figure');
  assert.deepEqual(J('AYE.portals.peers()'), [B.welcome.pid]);
  B.send({ t: 'pos', sp: KEY1, x: 5.5, z: 3.6, yaw: 1 });
  const org = J(`AYE.portals.interiorOrigin(${JSON.stringify(I1.interiorId)})`);
  await until(() => { const p = J(`AYE.portals.peerAt(${JSON.stringify(B.welcome.pid)})`); return p && Math.hypot(p[0] - (org[0] + 5.5), p[1] - (org[1] + 3.6)) < 0.1; }, 4000, 'figure reaches the reported spot');
});

test('another building, and the open world, stay invisible to both sides', async () => {
  const C = await join2(); const sess = s.hub.sessions.map.get(C.welcome.pid);
  sess.loc = { sp: 'x', x: P2.door.x, z: P2.door.z + 2.3, yaw: 0, at: s.hub.clock.now() };
  assert.equal((await botAsk(C, { t: 'enter', portalId: P2.portalId })).t, 'enter_ok');
  assert.equal(s.hub.spaces.snapshot().instances, 2);
  await pump(400);
  assert.equal(ev('AYE.portals.peerCount()'), 1, 'still only the one player sharing this building');
  const D = await join2(); // standing outside in the open world
  await pump(300);
  assert.equal(ev('AYE.portals.peerCount()'), 1);
  void D;
});

test('leaving through the server restores the exterior return anchor and clears the figures', async () => {
  const org = J(`AYE.portals.interiorOrigin(${JSON.stringify(I1.interiorId)})`), x = I1.exitPortal;
  ev(`AYE.snapTo(${org[0] + x.x},${org[1] + x.z + x.nz * 1.4},AYE.terrain.ground(${org[0] + x.x},${org[1] + x.z})+.1,${Math.atan2(-x.nx, -x.nz) + Math.PI})`);
  await pump(400);
  const r = await w.run('AYE.portals.requestExit()');
  assert.equal(r.ok, true);
  assert.equal(J('AYE.portals.state()').mode, 'outside');
  assert.ok(Math.hypot(ev('AYE.player.x') - P1.returnAnchor.x, ev('AYE.player.z') - P1.returnAnchor.z) < 1);
  assert.equal(ev('AYE.portals.peerCount()'), 0);
  await pump(300); assert.equal(serverLoc().sp, 'x');
  assert.equal(ev("document.getElementById('bt').disabled"), true, 'still online: fast travel stays off');
});

test('cheating: teleporting the player is snapped back by the server', async () => {
  const x0 = ev('AYE.player.x'), z0 = ev('AYE.player.z');
  ev(`AYE.snapTo(${x0 + 60},${z0},AYE.terrain.ground(${x0 + 60},${z0})+.1,0)`);
  await until(() => Math.hypot(ev('AYE.player.x') - x0, ev('AYE.player.z') - z0) < 3, 4000, 'snap back');
  assert.ok(s.hub.spaces.snapshot().snaps >= 1);
});

test('a dropped connection resumes inside the same building at the same place', async () => {
  await pump(200);
  assert.equal((await w.run(`AYE.portals.requestEnter(${JSON.stringify(P1.portalId)})`)).ok, true);
  const org = J(`AYE.portals.interiorOrigin(${JSON.stringify(I1.interiorId)})`);
  ev(`AYE.snapTo(${org[0] + 5},${org[1] + 3},AYE.player.y,0.3)`); await pump(500);
  const pid = net.playerId, conn = [...s.hub.conns].find((c) => c.session && c.session.id === pid);
  conn.ws.terminate();
  await until(() => net.state !== 'online', 3000, 'drop noticed');
  await until(() => net.state === 'online', 12000, 'reconnected');
  assert.equal(net.playerId, pid); assert.equal(net.resumed, true);
  assert.equal(J('AYE.portals.state()').instanceKey, KEY1, 'still inside');
  assert.ok(Math.hypot(ev('AYE.player.x') - (org[0] + 5), ev('AYE.player.z') - (org[1] + 3)) < 0.6, 'same spot');
  assert.equal(s.hub.spaces.snapshot().instances >= 1, true);
});

test('if the grace period ran out while away, the server has nothing for us and the game puts the player back outside', async () => {
  s.hub.cfg.graceMs = 50; // the sessions share this object
  const pid = net.playerId, conn = [...s.hub.conns].find((c) => c.session && c.session.id === pid);
  conn.ws.terminate();
  await until(() => net.state !== 'online', 3000, 'drop noticed');
  await sleep(120); s.hub.sweep();
  await until(() => net.state === 'online', 12000, 'reconnected');
  assert.equal(net.resumed, false); assert.notEqual(net.playerId, pid);
  assert.equal(J('AYE.portals.state()').mode, 'outside', 'no longer inside a building the server does not know about');
  assert.ok(Math.hypot(ev('AYE.player.x') - P1.door.x, ev('AYE.player.z') - (P1.door.z + 2.3)) < 1, 'at the server spawn');
  assert.equal(ev('AB.length') > 0, true);
});

test('the game never leaks colliders or figures across all of the above', () => {
  assert.equal(ev('AYE.portals.peerCount()'), 0);
  assert.equal(ev('AYE.world.id()'), JSON.parse(fs.readFileSync(path.join(root, 'server/data/world-manifest.json'), 'utf8')).worldVer + ':' + JSON.parse(fs.readFileSync(path.join(root, 'server/data/world-manifest.json'), 'utf8')).hash);
});
