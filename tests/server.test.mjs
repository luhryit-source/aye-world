import { test } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import fs from 'node:fs';
import path from 'node:path';
import { start, client, join, sleep, root, manifest, WORLD } from './helpers.mjs';
import { todAt, loadWorld, WORLD_EPOCH_MS } from '../server/world.mjs';
import { clientIp, ipKey } from '../server/ip.mjs';
import { parseMessage } from '../server/protocol.mjs';

const withServer = (over, fn) => async () => { const s = await start(over); try { await fn(s); } finally { await s.close(); } };

// ---------- sessions ----------
test('guest hello -> welcome with server-issued id, 256-bit token, and clock fields', withServer({}, async (s) => {
  const c = await join(s.port);
  const w = c.welcome;
  assert.match(w.pid, /^p[A-Za-z0-9_-]{11}$/);
  assert.match(w.token, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(w.resumed, false);
  assert.equal(w.worldId, manifest.worldVer + ':' + manifest.hash);
  assert.equal(w.dayLen, manifest.constants.dayLength);
  assert.equal(w.todStart, manifest.constants.todStart);
  assert.ok(Math.abs(w.serverTime - Date.now()) < 100);
  c.ws.close();
}));

test('player ids and tokens are unique across 300 guests; only the token hash is stored', withServer({ MAX_CONNECTIONS_PER_IP: 1000, GUESTS_PER_IP_PER_MIN: 100000, MAX_CONNECTIONS: 400 }, async (s) => {
  const cs = await Promise.all(Array.from({ length: 300 }, () => join(s.port)));
  assert.equal(new Set(cs.map((c) => c.welcome.pid)).size, 300);
  assert.equal(new Set(cs.map((c) => c.welcome.token)).size, 300);
  const sess = [...s.hub.sessions.map.values()][0];
  const tok = cs.find((c) => c.welcome.pid === sess.id).welcome.token;
  assert.ok(Buffer.isBuffer(sess.tokenHash) && sess.tokenHash.length === 32);
  for (const [k, v] of Object.entries(sess)) if (k !== 'conn') assert.notEqual(String(v), tok, 'raw token must not be stored (' + k + ')');
  cs.forEach((c) => c.ws.close());
}));

test('resume with the session token keeps the same player id and does not re-issue the token', withServer({}, async (s) => {
  const a = await join(s.port); const { pid, token } = a.welcome;
  a.ws.close(); await a.closed;
  const b = await join(s.port, { session: { id: pid, token } });
  assert.equal(b.welcome.pid, pid); assert.equal(b.welcome.resumed, true); assert.equal(b.welcome.token, undefined);
  b.ws.close();
}));

test('wrong, forged, or malformed session tokens just yield a fresh guest (no oracle, no violation)', withServer({}, async (s) => {
  const a = await join(s.port); const { pid } = a.welcome;
  const forged = 'A'.repeat(43);
  for (const session of [{ id: pid, token: forged }, { id: 'pNOTEXISTING', token: forged }, { id: 'x', token: 'y' }, { id: pid, token: 'short' }]) {
    const b = await join(s.port, { session });
    assert.equal(b.welcome.resumed, false); assert.notEqual(b.welcome.pid, pid); assert.ok(b.welcome.token);
    b.ws.close();
  }
  assert.equal(s.hub.sessions.get?.(pid) ?? s.hub.sessions.map.get(pid).conn !== null, true); // original still intact
  a.ws.close();
}));

test('a second connection with the same session replaces the first (4009)', withServer({}, async (s) => {
  const a = await join(s.port); const { pid, token } = a.welcome;
  const b = await join(s.port, { session: { id: pid, token } });
  assert.equal((await a.next('bye')).reason, 'replaced');
  assert.equal((await a.closed).code, 4009);
  assert.equal(b.welcome.pid, pid);
  assert.equal(s.hub.sessions.online, 1);
  b.ws.close(); await b.closed;
}));

test('disconnected players are cleaned up after the grace period, and resumable before it', withServer({ RECONNECT_GRACE_MS: 400, SWEEP_MS: 50 }, async (s) => {
  const a = await join(s.port); const { pid, token } = a.welcome;
  a.ws.close(); await a.closed; await sleep(100);
  assert.equal(s.hub.sessions.online, 0); assert.equal(s.hub.sessions.size, 1); // in grace
  const b = await join(s.port, { session: { id: pid, token } });
  assert.equal(b.welcome.resumed, true);
  b.ws.close(); await b.closed;
  await sleep(700);
  assert.equal(s.hub.sessions.size, 0);
  const c = await join(s.port, { session: { id: pid, token } });
  assert.equal(c.welcome.resumed, false); assert.notEqual(c.welcome.pid, pid);
  c.ws.close();
}));

test('bye ends the session immediately', withServer({}, async (s) => {
  const a = await join(s.port); const { pid, token } = a.welcome;
  a.send({ t: 'bye' }); assert.equal((await a.closed).code, 1000); await sleep(30);
  assert.equal(s.hub.sessions.size, 0);
  const b = await join(s.port, { session: { id: pid, token } }); assert.equal(b.welcome.resumed, false); b.ws.close();
}));

// ---------- world / protocol check ----------
test('world hash mismatch is rejected with 4001 and creates no session', withServer({}, async (s) => {
  for (const bad of [{ hash: '0'.repeat(16) }, { worldVer: 'aye-world-2' }]) {
    const c = client(s.port); await c.opened; c.hello(bad);
    const r = await c.next('reject');
    assert.equal(r.code, 'world_mismatch'); assert.deepEqual(r.expected, WORLD);
    assert.equal((await c.closed).code, 4001);
  }
  assert.equal(s.hub.sessions.size, 0);
}));

test('unsupported protocol version is rejected with 4002', withServer({}, async (s) => {
  const c = client(s.port); await c.opened; c.hello({ pv: 99 });
  assert.equal((await c.next('reject')).code, 'protocol'); assert.equal((await c.closed).code, 4002);
}));

// ---------- time ----------
test('pong carries server time; time-of-day is a pure function of it and survives restarts', withServer({}, async (s) => {
  const c = await join(s.port);
  const t0 = Date.now(); c.send({ t: 'ping', c: 123.5 }); const p = await c.next('pong'); const t1 = Date.now();
  assert.equal(p.c, 123.5); assert.ok(p.s >= t0 - 5 && p.s <= t1 + 5);
  const w = loadWorld(path.join(root, 'server/data/world-manifest.json'));
  assert.equal(todAt(w, WORLD_EPOCH_MS), w.todStart);
  assert.ok(Math.abs(todAt(w, WORLD_EPOCH_MS + w.dayLenMs / 2) - ((w.todStart + 0.5) % 1)) < 1e-12);
  assert.ok(Math.abs(todAt(w, WORLD_EPOCH_MS + 1000 * w.dayLenMs) - w.todStart) < 1e-9);
  assert.ok(Math.abs(todAt(w, WORLD_EPOCH_MS - 105000) - ((w.todStart - 0.25 + 1) % 1)) < 1e-12); // before the epoch
  assert.ok(Math.abs(c.welcome.tod - todAt(w, c.welcome.serverTime)) < 1e-12);
  c.ws.close();
}));

// ---------- heartbeat ----------
test('heartbeat: a peer that stops answering pings is terminated; a live one is kept', withServer({ HEARTBEAT_MS: 100 }, async (s) => {
  const dead = await join(s.port, {}, { autoPong: false });
  const live = await join(s.port);
  const r = await Promise.race([dead.closed, sleep(1500).then(() => 'alive')]);
  assert.notEqual(r, 'alive', 'dead peer should be dropped');
  await sleep(500);
  assert.equal(live.ws.readyState, 1);
  assert.equal(s.hub.conns.size, 1); assert.equal(s.hub.sessions.online, 1);
  live.ws.close();
}));

test('hello must arrive in time (4004)', withServer({ HELLO_TIMEOUT_MS: 150 }, async (s) => {
  const c = client(s.port); await c.opened;
  assert.equal((await c.closed).code, 4004);
}));

// ---------- validation ----------
test('messages before hello are refused (4003)', withServer({}, async (s) => {
  const c = client(s.port); await c.opened; c.send({ t: 'ping', c: 1 });
  assert.equal((await c.closed).code, 4003);
}));

test('binary frames (1003) and oversized frames (1009) are refused', withServer({}, async (s) => {
  const a = await join(s.port); a.ws.send(Buffer.from([1, 2, 3]));
  assert.equal((await a.closed).code, 1003);
  const b = await join(s.port); b.ws.send(JSON.stringify({ t: 'ping', c: 1, pad: 'x'.repeat(5000) }));
  assert.equal((await b.closed).code, 1009);
}));

test('repeated invalid messages disconnect (4400); isolated ones are tolerated', withServer({}, async (s) => {
  const a = await join(s.port);
  a.send('not json'); a.send('[1,2]'); a.send({ t: 'nope' }); a.send({ t: 'ping' }); a.send({ t: 'ping', c: 'x' });
  await sleep(100); assert.equal(a.ws.readyState, 1); // 5 strikes (weight 2) = 10, limit is >10
  a.send({ t: 'ping', c: 1, extra: 1 });
  assert.equal((await a.closed).code, 4400);
}));

test('schema edge cases', () => {
  const bad = ['{"t":"hello"}', '{"t":"hello","pv":1,"worldVer":"a","hash":"XYZ"}', '{"t":"ping","c":-1}', '{"t":"ping","c":1e99}', '{"t":"ping","c":null}',
    '{"t":"__proto__"}', '{"t":"toString"}', '{"__proto__":{"t":"ping"}}', '"ping"', 'null', '{"t":"bye","x":1}',
    '{"t":"hello","pv":1,"worldVer":"a","hash":"0123456789abcdef","session":{"id":1,"token":2}}'];
  for (const m of bad) assert.equal(parseMessage(m).ok, false, m);
  assert.equal(parseMessage('{"t":"ping","c":12.5}').ok, true);
  assert.equal(parseMessage('{"t":"hello","pv":1,"worldVer":"a","hash":"0123456789abcdef"}').ok, true);
});

// ---------- rate limiting ----------
test('flooding is dropped then disconnected (4429); normal client pacing is unaffected', withServer({ MSG_RATE: 5, MSG_BURST: 10, STRIKE_LIMIT: 5 }, async (s) => {
  const ok = await join(s.port);
  for (let i = 0; i < 4; i++) { ok.send({ t: 'ping', c: i }); await sleep(250); } // the client's own 4-ping burst pattern
  await ok.next('pong'); assert.equal(ok.ws.readyState, 1);
  const f = await join(s.port);
  for (let i = 0; i < 200; i++) f.send({ t: 'ping', c: i });
  assert.equal((await f.closed).code, 4429);
  assert.equal(ok.ws.readyState, 1); ok.ws.close();
}));

test('byte budget is enforced separately from message count', withServer({ BYTE_RATE: 200, BYTE_BURST: 400, STRIKE_LIMIT: 3, MSG_BURST: 1000, MSG_RATE: 1000 }, async (s) => {
  const f = await join(s.port);
  for (let i = 0; i < 60; i++) f.send({ t: 'ping', c: i }); // ~20 bytes each
  assert.equal((await f.closed).code, 4429);
}));

test('guest creation is rate limited per IP', withServer({ GUESTS_PER_IP_PER_MIN: 3, MAX_CONNECTIONS_PER_IP: 100 }, async (s) => {
  const cs = []; for (let i = 0; i < 3; i++) cs.push(await join(s.port));
  const c = client(s.port); await c.opened; c.hello();
  assert.equal((await c.next('reject')).code, 'rate_limited'); assert.equal((await c.closed).code, 4429);
  cs.forEach((x) => x.ws.close());
}));

// ---------- capacity & upgrade gate ----------
test('connection caps: total (503) and per-IP (429) are refused before the WebSocket handshake', async () => {
  let s = await start({ MAX_CONNECTIONS: 2, MAX_CONNECTIONS_PER_IP: 100 });
  try {
    const a = await join(s.port), b = await join(s.port);
    await assert.rejects(client(s.port).opened, (e) => e.status === 503);
    a.ws.close(); await a.closed; await sleep(30);
    const c = await join(s.port); c.ws.close(); b.ws.close();
  } finally { await s.close(); }
  s = await start({ MAX_CONNECTIONS_PER_IP: 1 });
  try { const a = await join(s.port); await assert.rejects(client(s.port).opened, (e) => e.status === 429); a.ws.close(); } finally { await s.close(); }
});

test('session cap rejects new guests with server_full (4503) but still lets known players resume', withServer({ MAX_SESSIONS: 2 }, async (s) => {
  const a = await join(s.port), b = await join(s.port);
  const c = client(s.port); await c.opened; c.hello();
  assert.equal((await c.next('reject')).code, 'server_full'); assert.equal((await c.closed).code, 4503);
  const { pid, token } = a.welcome; a.ws.close(); await a.closed;
  const a2 = await join(s.port, { session: { id: pid, token } }); assert.equal(a2.welcome.resumed, true);
  a2.ws.close(); b.ws.close();
}));

test('WebSocket origin: same-origin and allow-listed pass, others get 403; non-browser (no Origin) passes', async () => {
  const s = await start({ ALLOWED_ORIGINS: 'https://play.example.com' });
  try {
    const host = `127.0.0.1:${s.port}`;
    for (const o of [`http://${host}`, 'https://play.example.com']) { const c = await join(s.port, {}, { headers: { Origin: o } }); c.ws.close(); }
    await assert.rejects(client(s.port, { headers: { Origin: 'https://evil.example' } }).opened, (e) => e.status === 403);
    await assert.rejects(client(s.port, { headers: { Origin: 'null' } }).opened, (e) => e.status === 403);
    const n = await join(s.port); n.ws.close();
  } finally { await s.close(); }
});

test('only /ws upgrades; other paths 404', withServer({}, async (s) => {
  const { default: WS } = await import('ws');
  const w = new WS(`ws://127.0.0.1:${s.port}/other`);
  await new Promise((res) => { w.on('unexpected-response', (_q, r) => { assert.equal(r.statusCode, 404); res(); }); w.on('error', () => {}); });
}));

test('graceful shutdown tells clients and closes with 1001', async () => {
  const s = await start({});
  const a = await join(s.port);
  const p = s.close();
  assert.equal((await a.next('bye')).reason, 'shutdown'); assert.equal((await a.closed).code, 1001);
  await p;
});

test('TRUST_PROXY: per-IP limits use the right-most proxy-appended address; spoofed left entries are ignored', () => {
  const req = (xff, remote = '10.0.0.1') => ({ socket: { remoteAddress: remote }, headers: { 'x-forwarded-for': xff } });
  assert.equal(clientIp(req('1.1.1.1'), 0), '10.0.0.1');
  assert.equal(clientIp(req('6.6.6.6, 203.0.113.9'), 1), '203.0.113.9');
  assert.equal(clientIp(req('203.0.113.9, 10.9.9.9'), 2), '203.0.113.9');
  assert.equal(clientIp(req('', '::ffff:198.51.100.2'), 1), '198.51.100.2');
  assert.equal(ipKey('2001:db8:1:2:aaaa::1'), ipKey('2001:db8:1:2:bbbb:cccc::9'));
  assert.notEqual(ipKey('2001:db8:1:3::1'), ipKey('2001:db8:1:2::1'));
  assert.equal(ipKey('198.51.100.2'), '198.51.100.2');
});

// ---------- HTTP hosting ----------
const raw = (port, text) => new Promise((res) => { const s = net.connect(port, '127.0.0.1', () => s.write(text)); let b = ''; s.on('data', (d) => (b += d)); s.on('close', () => res(b)); s.setTimeout(1500, () => s.destroy()); });

test('HTTP: serves the client and net module, with caching, compression, security headers', withServer({}, async (s) => {
  const base = `http://127.0.0.1:${s.port}`;
  const idx = fs.readFileSync(path.join(root, 'public/index.html'), 'utf8');
  const r = await fetch(base + '/'); assert.equal(r.status, 200);
  assert.equal(await r.text(), idx); // decoded body is byte-identical to the repo file
  assert.match(r.headers.get('content-type'), /text\/html/); assert.equal(r.headers.get('cache-control'), 'no-cache');
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff'); assert.ok(r.headers.get('content-security-policy-report-only'));
  const js = await fetch(base + '/aye-net.js?v=1'); assert.equal(js.status, 200); assert.match(js.headers.get('content-type'), /javascript/);
  assert.equal(await js.text(), fs.readFileSync(path.join(root, 'public/aye-net.js'), 'utf8'));
  const etag = r.headers.get('etag'); assert.equal((await fetch(base + '/index.html', { headers: { 'If-None-Match': etag } })).status, 304);
  const br = await raw(s.port, 'GET / HTTP/1.1\r\nHost: x\r\nAccept-Encoding: br\r\nConnection: close\r\n\r\n'); assert.match(br, /Content-Encoding: br/i);
  const id = await raw(s.port, 'GET / HTTP/1.1\r\nHost: x\r\nAccept-Encoding: identity\r\nConnection: close\r\n\r\n'); assert.doesNotMatch(id, /Content-Encoding/i);
  assert.equal((await fetch(base + '/', { method: 'HEAD' })).status, 200);
  assert.equal((await fetch(base + '/', { method: 'POST' })).status, 405);
  const h = await (await fetch(base + '/healthz')).json(); assert.equal(h.ok, true); assert.equal(h.world, manifest.worldVer + ':' + manifest.hash); assert.equal(h.clientWorld, manifest.worldVer);
}));

test('HTTP: nothing outside public/ is reachable (manifest, server code, traversal, encodings)', withServer({}, async (s) => {
  const base = `http://127.0.0.1:${s.port}`;
  for (const p of ['/server/data/world-manifest.json', '/world-manifest.json', '/package.json', '/server/index.mjs', '/tools/harness.mjs', '/.git/config', '/%2e%2e/package.json', '/..%2fpackage.json', '/public/index.html', '/%00', '//etc/passwd']) {
    const r = await fetch(base + p); assert.equal(r.status, 404, p);
  }
  for (const p of ['/../package.json', '/../../etc/passwd', '/./../package.json']) {
    const t = await raw(s.port, `GET ${p} HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n`); assert.match(t, /^HTTP\/1\.1 404/, p);
  }
  const long = await raw(s.port, `GET /${'a'.repeat(3000)} HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n`); assert.match(long, /^HTTP\/1\.1 (414|431|400)/);
}));

test('manifest validation refuses a corrupt manifest at start-up', async () => {
  const bad = path.join(root, 'tests/.bad-manifest.json'); fs.writeFileSync(bad, JSON.stringify({ format: 1, worldVer: 'x', hash: 'nothex', constants: { dayLength: 420, todStart: 0.28 } }));
  try { await assert.rejects(start({ MANIFEST_PATH: bad }), /hash/); } finally { fs.unlinkSync(bad); }
});
