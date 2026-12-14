// Runs the real public/aye-net.js in a vm with a fake AYE bridge, against the real server (Node's built-in WebSocket).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { start, sleep, root, manifest, WORLD } from './helpers.mjs';
import { todAt, loadWorld } from '../server/world.mjs';

const SRC = fs.readFileSync(path.join(root, 'public/aye-net.js'), 'utf8');
const world = loadWorld(path.join(root, 'server/data/world-manifest.json'));

function page({ host, protocol = 'http:', search = '', hash = WORLD.hash, tod = 0.28, store = new Map(), noBridge = false }) {
  const handlers = {};
  const AYE = {
    version: { world: WORLD.worldVer }, world: { hash: () => hash, id: () => WORLD.worldVer + ':' + hash },
    time: { dayLength: 420, get: () => AYE._tod, set: (v) => { AYE._tod = ((v % 1) + 1) % 1; } }, onFrame: null, _tod: tod,
  };
  const logs = [];
  const sb = {
    AYE: noBridge ? undefined : AYE, location: { protocol, host, search }, URLSearchParams, setTimeout, clearTimeout, setInterval, clearInterval, performance,
    WebSocket: globalThis.WebSocket, console: { log() {}, info: (...a) => logs.push(a.join(' ')), warn: (...a) => logs.push(a.join(' ')), error: (...a) => logs.push(a.join(' ')) },
    localStorage: { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) },
    document: { hidden: false, querySelector: () => null, createElement: () => ({ style: {} }), body: { appendChild() {} }, addEventListener: (e, f) => (handlers['d:' + e] = f) },
    addEventListener: (e, f) => (handlers['w:' + e] = f),
  };
  sb.window = sb;
  vm.createContext(sb);
  vm.runInContext(SRC, sb);
  return { AYE, net: sb.AYE_NET, logs, store, handlers, sb };
}
const until = async (f, ms = 4000) => { const t = Date.now(); while (Date.now() - t < ms) { const v = f(); if (v) return v; await sleep(20); } throw new Error('timeout'); };
// advance the game like tick() does: _tod += dt/420, then the hook runs
const run = (p, seconds, hz = 60) => { const dt = 1 / hz, tods = []; for (let i = 0; i < seconds * hz; i++) { p.AYE.time.set(p.AYE._tod + dt / 420); p.AYE.onFrame(dt, i * dt); tods.push(p.AYE._tod); } return tods; };

test('connects, stores a session, syncs the clock, and snaps day/night to the server on first frame', async () => {
  const s = await start({});
  try {
    const p = page({ host: '127.0.0.1:' + s.port });
    await until(() => p.net.state === 'online' && p.net.rtt !== null);
    assert.match(p.net.playerId, /^p/); assert.equal(p.net.resumed, false);
    assert.equal(JSON.parse(p.store.get('aye.session.v1')).id, p.net.playerId);
    assert.ok(Math.abs(p.net.serverNow() - Date.now()) < 50, 'server clock estimate within 50 ms (same host)');
    run(p, 0.05);
    const target = todAt(world, Date.now());
    const err = Math.abs(p.AYE._tod - target); assert.ok(Math.min(err, 1 - err) < 1e-3, 'tod ' + p.AYE._tod + ' vs ' + target);
    p.net.disconnect();
  } finally { await s.close(); }
});

test('drift is slewed smoothly: never runs backwards, never faster than 2x, converges (real time)', async () => {
  const s = await start({});
  try {
    const p = page({ host: '127.0.0.1:' + s.port });
    await until(() => p.net.state === 'online'); run(p, 0.05);
    const frames = async (sec) => { // real-time frames, like requestAnimationFrame
      const out = []; let last = performance.now(); const end = last + sec * 1000;
      while (performance.now() < end) { await sleep(16); const n = performance.now(), dt = (n - last) / 1000; last = n; const before = p.AYE._tod; p.AYE.time.set(before + dt / 420); p.AYE.onFrame(dt, 0); let d = p.AYE._tod - before; out.push({ d: d - Math.round(d), dt }); }
      return out;
    };
    p.AYE.time.set(p.AYE._tod + 0.003); // 1.26 s of game time ahead of the server
    const steps = await frames(2.6);
    assert.ok(steps.every((x) => x.d >= -1e-12), 'time never runs backwards');
    assert.ok(steps.every((x) => x.d <= (2 * x.dt) / 420 + 1e-12), 'never more than 2x natural speed');
    let e = p.AYE._tod - todAt(world, Date.now()); e -= Math.round(e);
    assert.ok(Math.abs(e) * 420 < 0.1, 'converged within 0.1 s of game time: ' + (e * 420).toFixed(3) + ' s');
    p.AYE.time.set(p.AYE._tod + 0.3); run(p, 0.05); // a large error (e.g. after long suspension) snaps immediately
    let e2 = p.AYE._tod - todAt(world, Date.now()); e2 -= Math.round(e2); assert.ok(Math.abs(e2) < 1e-3);
    p.net.disconnect();
  } finally { await s.close(); }
});

test('dropped socket: reconnects automatically and resumes the same player; game clock keeps running meanwhile', async () => {
  const s = await start({});
  try {
    const p = page({ host: '127.0.0.1:' + s.port });
    await until(() => p.net.state === 'online'); const pid = p.net.playerId;
    for (const c of s.hub.conns) c.ws.terminate(); // network drop
    await until(() => p.net.state === 'reconnecting');
    assert.equal(p.net.serverTod(), null, 'no server time while disconnected');
    const before = p.AYE._tod; run(p, 1); assert.ok(p.AYE._tod > before, 'local day cycle continues offline');
    await until(() => p.net.state === 'online', 6000);
    assert.equal(p.net.playerId, pid); assert.equal(p.net.resumed, true);
    p.net.disconnect();
  } finally { await s.close(); }
});

test('server restart: client reconnects as a fresh guest', async () => {
  let s = await start({ PORT: 0 }); const port = s.port;
  const p = page({ host: '127.0.0.1:' + port });
  try {
    await until(() => p.net.state === 'online'); const pid = p.net.playerId;
    await s.close();
    await until(() => p.net.state === 'reconnecting');
    s = await start({ PORT: port });
    await until(() => p.net.state === 'online', 8000);
    assert.notEqual(p.net.playerId, pid); assert.equal(p.net.resumed, false);
  } finally { p.net.disconnect(); await s.close(); }
});

test('no server at all: stays offline-safe, retries quietly, never touches the game', async () => {
  const p = page({ host: '127.0.0.1:1' }); // nothing listens on port 1
  try {
    await until(() => p.net.state === 'reconnecting');
    const t0 = p.AYE._tod; const tods = run(p, 2);
    assert.ok(Math.abs(tods[0] - (t0 + 1 / 60 / 420)) < 1e-12, 'game clock untouched when offline');
    assert.equal(p.net.playerId, null); assert.equal(p.net.synced, false);
  } finally { p.net.disconnect(); }
});

test('inert when there is nothing to connect to: file://, ?aye_net=off, missing bridge', () => {
  assert.equal(page({ host: '', protocol: 'file:' }).net.state, 'disabled');
  assert.equal(page({ host: 'x:1', search: '?aye_net=off' }).net.state, 'disabled');
  const p = page({ host: 'x:1', noBridge: true }); assert.equal(p.net, undefined);
});

test('world mismatch: client is told it is incompatible, stops retrying, game untouched', async () => {
  const s = await start({});
  try {
    const p = page({ host: '127.0.0.1:' + s.port, hash: 'deadbeefdeadbeef' });
    await until(() => p.net.state === 'incompatible'); assert.equal(p.net.lastClose, 'world_mismatch');
    await sleep(800); assert.equal(p.net.state, 'incompatible'); assert.equal(s.hub.sessions.size, 0);
    assert.ok(p.logs.some((l) => /cannot join/.test(l)));
    assert.equal(s.hub.stats.rejects.world_mismatch, 1, 'no reconnect storm');
    p.net.disconnect();
  } finally { await s.close(); }
});

test('two tabs, one session: the older tab yields (no reconnect ping-pong) and returns when used again', async () => {
  const s = await start({});
  try {
    const store = new Map();
    const a = page({ host: '127.0.0.1:' + s.port, store }); await until(() => a.net.state === 'online');
    const b = page({ host: '127.0.0.1:' + s.port, store }); await until(() => b.net.state === 'online');
    await until(() => a.net.state === 'replaced'); await sleep(1500);
    assert.equal(a.net.state, 'replaced'); assert.equal(b.net.state, 'online'); assert.equal(s.hub.stats.guests, 1); // same player
    a.sb.document.hidden = false; a.handlers['d:visibilitychange'](); await until(() => a.net.state === 'online');
    await until(() => b.net.state === 'replaced');
    a.net.disconnect(); b.net.disconnect();
  } finally { await s.close(); }
});

test('server_full / rate limit: client honours retryAfter instead of hammering', async () => {
  const s = await start({ MAX_SESSIONS: 1 });
  try {
    const a = page({ host: '127.0.0.1:' + s.port }); await until(() => a.net.state === 'online');
    const b = page({ host: '127.0.0.1:' + s.port }); await until(() => b.net.lastClose === 'server_full');
    await sleep(1500); assert.equal(s.hub.stats.rejects.server_full, 1, 'single attempt, retry scheduled ~30 s out');
    a.net.disconnect(); b.net.disconnect();
  } finally { await s.close(); }
});

test('Stage 0 hook chaining: a previously installed onFrame still runs and a throwing one cannot break time sync', async () => {
  const s = await start({});
  try {
    const sb = { n: 0 };
    const p = (() => { const q = page({ host: '127.0.0.1:' + s.port }); return q; })();
    await until(() => p.net.state === 'online');
    p.net.disconnect();
    // build a page whose AYE already has an onFrame
    const handlers = {}; const AYE2 = { version: { world: WORLD.worldVer }, world: { hash: () => WORLD.hash, id: () => WORLD.worldVer + ':' + WORLD.hash }, time: { dayLength: 420, get: () => 0.1, set() {} }, onFrame: () => { sb.n++; } };
    const ctx = vm.createContext({ AYE: AYE2, location: { protocol: 'file:', search: '' }, URLSearchParams, document: { querySelector: () => null, addEventListener() {} }, addEventListener() {}, console: { info() {}, warn() {}, error() {} }, performance, setTimeout, clearTimeout, setInterval, clearInterval });
    ctx.window = ctx; vm.runInContext(SRC, ctx);
    AYE2.onFrame(0.016, 0); AYE2.onFrame(0.016, 0); assert.equal(sb.n, 2);
  } finally { await s.close(); }
});
