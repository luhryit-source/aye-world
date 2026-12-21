// Stage 3: server-authoritative building transitions and shared interior instances (real server, real WebSockets).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { start, client, join, sleep, root } from './helpers.mjs';

const defs = JSON.parse(fs.readFileSync(path.join(root, 'server/data/portals.json'), 'utf8'));
const P1 = defs.portals[0], P2 = defs.portals[1], I1 = defs.interiors[0];
const KEY1 = `${P1.propertyId}|${P1.interiorId}`, KEY2 = `${P2.propertyId}|${P2.interiorId}`;
// guests spawn 2.3 m in front of door 1 so a test can walk straight in
const NEAR = { SPAWN_X: P1.door.x, SPAWN_Z: P1.door.z + 2.3, SYNC_MS: 25, PORTAL_COOLDOWN_MS: 0, LOG_LEVEL: 'silent' };
const withServer = (over, fn) => async () => { const s = await start({ ...NEAR, ...over }); try { await fn(s); } finally { await s.close(); } };
let rid = 0;
// one-shot listener per request, registered before sending, so replies are matched by id and nothing is left waiting
const ask = (c, msg) => new Promise((res, rej) => {
  const to = setTimeout(() => { c.ws.off('message', h); rej(new Error('timeout waiting for a door reply')); }, 2000);
  const h = (d) => { const m = JSON.parse(d.toString()); if (['enter_ok', 'exit_ok', 'portal_no'].includes(m.t) && m.id === msg.id) { clearTimeout(to); c.ws.off('message', h); res(m); } };
  c.ws.on('message', h); c.send(msg);
});
const enter = (c, portalId = P1.portalId) => ask(c, { t: 'enter', id: ++rid, portalId });
const exit = (c) => ask(c, { t: 'exit', id: ++rid });
const pos = (c, sp, x, z, yaw = 0) => c.send({ t: 'pos', sp, x, z, yaw });
// drain `peers` messages until one satisfies pred
async function peersUntil(c, pred, ms = 1500) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { try { const m = await c.next('peers', 300); if (pred(m)) return m; } catch { /* keep waiting */ } }
  throw new Error('no matching peers message');
}
const quiet = async (c, ms = 150) => { await sleep(ms); try { await c.next('peers', 10); return false; } catch { return true; } };

test('a new guest starts at the server spawn and is told where it is', withServer({}, async (s) => {
  const a = await join(s.port);
  assert.deepEqual(a.welcome.loc, { sp: 'x', x: P1.door.x, z: P1.door.z + 2.3, yaw: 0 });
  a.ws.close();
}));

test('entering a door: the server decides the spawn, and instance state follows', withServer({}, async (s) => {
  const a = await join(s.port);
  const r = await enter(a);
  assert.equal(r.t, 'enter_ok');
  assert.deepEqual([r.interiorId, r.propertyId, r.instanceKey, r.occupants], [P1.interiorId, P1.propertyId, KEY1, 1]);
  assert.equal(r.spawn.x, I1.entry.x); assert.equal(r.spawn.z, I1.entry.z);
  assert.equal(s.hub.spaces.snapshot().instances, 1);
  pos(a, KEY1, 4, 4.0); await sleep(30);
  const out = await exit(a);
  assert.equal(out.t, 'exit_ok'); assert.deepEqual(out.ret, { x: P1.returnAnchor.x, z: P1.returnAnchor.z, yaw: Math.atan2(-P1.door.nx, -P1.door.nz) });
  assert.equal(s.hub.spaces.snapshot().instances, 0, 'an empty instance is destroyed');
  a.ws.close();
}));

test('spoofing: a client cannot teleport to a door, name a destination, or claim a position', withServer({ SPAWN_X: 4, SPAWN_Z: 32, MSG_RATE: 100, MSG_BURST: 100 }, async (s) => {
  const a = await join(s.port);
  // far from every door: refused
  assert.deepEqual([(await enter(a)).t, (await enter(a)).reason], ['portal_no', 'too_far']);
  // reporting a position next to the door is a teleport: snapped back, and the door still refuses
  pos(a, 'x', P1.door.x, P1.door.z + 2);
  const snap = await a.next('snap'); assert.deepEqual([snap.sp, snap.x, snap.z], ['x', 4, 32]);
  assert.equal((await enter(a)).reason, 'too_far');
  // extra fields (a destination, a claimed position) are not part of the protocol
  a.send({ t: 'enter', id: 99, portalId: P1.portalId, x: P1.door.x, z: P1.door.z + 2 });
  a.send({ t: 'enter', id: 100, portalId: P1.portalId, spawn: { x: 1, z: 1 } });
  await sleep(50);
  assert.equal(s.hub.spaces.snapshot().instances, 0);
  assert.equal((await enter(a, 'portal:nope')).reason, 'unknown_portal');
  assert.equal(s.hub.spaces.snapshot().enters, 0);
  a.ws.close();
}));

test('position reports: speed, bounds, wrong space and bad numbers', withServer({}, async (s) => {
  const a = await join(s.port);
  const L = () => [...s.hub.sessions.map.values()][0].loc;
  pos(a, 'x', P1.door.x + 0.5, P1.door.z + 2.3); await sleep(40);
  assert.ok(Math.abs(L().x - (P1.door.x + 0.5)) < 1e-9, 'small move accepted');
  pos(a, 'x', P1.door.x + 40, P1.door.z + 2.3); assert.equal((await a.next('snap')).sp, 'x');
  pos(a, 'x', 99999, 0); assert.equal((await a.next('snap')).sp, 'x'); // beyond the world edge
  pos(a, KEY1, 1, 1); await sleep(40); assert.ok(Math.abs(L().x - (P1.door.x + 0.5)) < 1e-9, 'report for another space ignored');
  a.send('{"t":"pos","sp":"x","x":"1","z":2,"yaw":0}'); a.send('{"t":"pos","sp":"x","x":1e999,"z":2,"yaw":0}');
  await sleep(40); assert.ok(Math.abs(L().x - (P1.door.x + 0.5)) < 1e-9, 'non-numbers never reach the position record');
  assert.ok(s.hub.spaces.snapshot().snaps >= 2);
  a.ws.close();
}));

test('everyone entering one building shares ONE instance and sees each other', withServer({}, async (s) => {
  const ps = []; for (let k = 0; k < 5; k++) ps.push(await join(s.port));
  for (const p of ps) assert.equal((await enter(p)).t, 'enter_ok');
  assert.equal(s.hub.spaces.snapshot().instances, 1, 'not one instance per visitor');
  assert.equal(s.hub.spaces.snapshot().inside, 5);
  const a = ps[0], b = ps[1];
  pos(b, KEY1, 5.2, 3.9, 1.5);
  const m = await peersUntil(a, (x) => x.list.length === 4 && x.list.some((e) => e.id === b.welcome.pid && e.x === 5.2 && e.z === 3.9));
  assert.equal(m.sp, KEY1);
  assert.ok(!m.list.some((e) => e.id === a.welcome.pid), 'never sent to yourself');
  ps.forEach((p) => p.ws.close());
}));

test('isolation: other buildings and the open world never see an instance, and an instance never sees them', withServer({}, async (s) => {
  const a = await join(s.port), b = await join(s.port), outside = await join(s.port);
  // c stands at door 2 and enters it (a second, separate instance)
  const c = await join(s.port); const sess = [...s.hub.sessions.map.values()].find((x) => x.id === c.welcome.pid);
  sess.loc = { sp: 'x', x: P2.door.x, z: P2.door.z + 2.3, yaw: 0, at: Date.now() + 1e9 };
  assert.equal((await enter(a)).t, 'enter_ok'); assert.equal((await enter(b)).t, 'enter_ok');
  sess.loc.at = s.hub.clock.now();
  const rc = await enter(c, P2.portalId); assert.equal(rc.t, 'enter_ok'); assert.equal(rc.instanceKey, KEY2);
  assert.equal(s.hub.spaces.snapshot().instances, 2);
  const ma = await peersUntil(a, (x) => x.list.length === 1);
  assert.deepEqual(ma.list.map((e) => e.id), [b.welcome.pid], 'a sees only b');
  const mc = await peersUntil(c, () => true).catch(() => null);
  assert.ok(!mc || mc.list.length === 0, 'c is alone in its own building');
  // movement in one instance is invisible to the other
  pos(c, KEY2, 5, 3.5); assert.equal(await quiet(a, 200), true, 'a hears nothing about c');
  // the open world player gets no instance traffic at all
  assert.equal(await quiet(outside, 100), true);
  // a position report tagged with the open world from inside is ignored, so an inside player cannot move in the world
  const before = JSON.stringify(sess.loc); pos(c, 'x', 0, 0); await sleep(40); assert.equal(JSON.stringify(sess.loc), before);
  [a, b, c, outside].forEach((p) => p.ws.close());
}));

test('capacity and door cooldown', withServer({ MAX_OCCUPANTS: 2, PORTAL_COOLDOWN_MS: 300 }, async (s) => {
  const [a, b, c] = [await join(s.port), await join(s.port), await join(s.port)];
  assert.equal((await enter(a)).t, 'enter_ok');
  assert.equal((await exit(a)).reason, 'busy', 'cooldown stops door spamming');
  await sleep(320);
  assert.equal((await enter(b)).t, 'enter_ok');
  assert.equal((await enter(c)).reason, 'full');
  assert.equal(s.hub.spaces.snapshot().inside, 2);
  [a, b, c].forEach((p) => p.ws.close());
}));

test('leaving is only possible from near the exit door', withServer({ MAX_SPEED: 5000 }, async (s) => {
  const a = await join(s.port);
  assert.equal((await enter(a)).t, 'enter_ok'); await sleep(30);
  pos(a, KEY1, 0.5, 0.5); await sleep(40);
  const far = await exit(a); assert.equal(far.reason, 'too_far');
  pos(a, KEY1, 4, 4.8); await sleep(40);
  assert.equal((await exit(a)).t, 'exit_ok');
  assert.equal((await exit(a)).reason, 'busy', 'not inside any more');
  a.ws.close();
}));

test('stale positions cannot open doors', withServer({ POS_STALE_MS: 100 }, async (s) => {
  const a = await join(s.port); await sleep(160);
  assert.equal((await enter(a)).reason, 'stale_position');
  pos(a, 'x', P1.door.x, P1.door.z + 2.3); await sleep(30);
  assert.equal((await enter(a)).t, 'enter_ok');
  a.ws.close();
}));

test('reconnection: a dropped player keeps its place in the instance until the grace period ends', withServer({ RECONNECT_GRACE_MS: 400, SWEEP_MS: 50 }, async (s) => {
  const a = await join(s.port), b = await join(s.port);
  await enter(a); await enter(b);
  pos(a, KEY1, 5, 3.5, 0.7); await peersUntil(b, (x) => x.list.some((e) => e.x === 5));
  const { pid } = a.welcome, token = a.welcome.token;
  a.ws.close(); await a.closed;
  // b stops seeing the disconnected player, but the instance keeps its member
  await peersUntil(b, (x) => x.list.length === 0);
  assert.equal(s.hub.spaces.snapshot().inside, 2);
  // resume: same id, told it is inside, at its last position
  const a2 = client(s.port); await a2.opened; a2.hello({ session: { id: pid, token } });
  const w = await a2.next('welcome');
  assert.equal(w.resumed, true); assert.equal(w.pid, pid);
  assert.deepEqual([w.loc.sp, w.loc.interiorId, w.loc.propertyId, w.loc.x, w.loc.z, w.loc.yaw], [KEY1, P1.interiorId, P1.propertyId, 5, 3.5, 0.7]);
  await peersUntil(b, (x) => x.list.some((e) => e.id === pid && e.x === 5));
  // drop again and let the grace period run out: the member is removed, then the empty instance goes
  a2.ws.close(); await a2.closed; await sleep(700);
  assert.equal(s.hub.spaces.snapshot().inside, 1);
  b.send({ t: 'bye' }); await sleep(60);
  assert.equal(s.hub.spaces.snapshot().instances, 0);
  const late = client(s.port); await late.opened; late.hello({ session: { id: pid, token } });
  const w2 = await late.next('welcome'); assert.equal(w2.resumed, false, 'expired session cannot resume'); assert.equal(w2.loc.sp, 'x');
  late.ws.close();
}));

test('a resumed open-world player is told its recorded position (reconnect restore, no local drift)', withServer({}, async (s) => {
  const a = await join(s.port);
  pos(a, 'x', P1.door.x + 1, P1.door.z + 2.3); await sleep(40);
  const { pid, token } = a.welcome; a.ws.close(); await a.closed;
  const a2 = client(s.port); await a2.opened; a2.hello({ session: { id: pid, token } });
  const w = await a2.next('welcome');
  assert.deepEqual([w.resumed, w.loc.sp, w.loc.x, w.loc.z], [true, 'x', P1.door.x + 1, P1.door.z + 2.3]);
  a2.ws.close();
}));

test('access seam: a door that is not open is refused, and the instance is never created', async () => {
  const d = structuredClone(defs); d.portals[0].access.mode = 'locked';
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'aye-')), 'portals.json'); fs.writeFileSync(f, JSON.stringify(d));
  const s = await start({ ...NEAR, PORTALS_PATH: f });
  try { const a = await join(s.port); assert.equal((await enter(a)).reason, 'denied'); assert.equal(s.hub.spaces.snapshot().instances, 0); a.ws.close(); } finally { await s.close(); }
});

test('the server refuses to start with broken portal definitions', async () => {
  const d = structuredClone(defs); d.portals[1].portalId = d.portals[0].portalId;
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'aye-')), 'portals.json'); fs.writeFileSync(f, JSON.stringify(d));
  await assert.rejects(start({ PORTALS_PATH: f, LOG_LEVEL: 'silent' }), /duplicate id/);
});

test('load: 120 players in 6 buildings stay isolated, within limits, and are all cleaned up', withServer({ MAX_CONNECTIONS: 300, MAX_CONNECTIONS_PER_IP: 300, MAX_SESSIONS: 500, GUESTS_PER_IP_PER_MIN: 1000, MAX_OCCUPANTS: 30 }, async (s) => {
  // 4 real doors; players are placed at the door by the server-side record, then request entry over the wire
  const per = 30, players = [];
  for (let k = 0; k < per * 4; k++) {
    const c = await join(s.port); const p = defs.portals[k % 4];
    const sess = s.hub.sessions.map.get(c.welcome.pid); sess.loc = { sp: 'x', x: p.door.x, z: p.door.z + 2, yaw: 0, at: s.hub.clock.now() };
    players.push({ c, p });
  }
  const results = await Promise.all(players.map(({ c, p }) => enter(c, p.portalId)));
  assert.ok(results.every((r) => r.t === 'enter_ok'));
  const snap = s.hub.spaces.snapshot();
  assert.equal(snap.instances, 4); assert.equal(snap.inside, per * 4);
  // each player only ever hears about the 29 others in its own building
  for (const { c, p } of players.slice(0, 8)) { const m = await peersUntil(c, (x) => x.list.length === per - 1, 2500); assert.equal(m.sp, `${p.propertyId}|${p.interiorId}`); }
  players.forEach(({ c }) => c.ws.close());
  await sleep(100);
  assert.equal(s.hub.sessions.online, 0);
}));
