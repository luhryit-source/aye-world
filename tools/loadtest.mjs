// Load test: node tools/loadtest.mjs [clients=50] [seconds=15] [url=spawn]
// Spawns a local server (unless a ws:// URL is given), connects N guests, each pings every second, and a fraction reconnect with their session.
import { spawn, execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const N = +process.argv[2] || 50, SECS = +process.argv[3] || 15; let url = process.argv[4];
const m = JSON.parse(fs.readFileSync(path.join(root, 'server/data/world-manifest.json'), 'utf8'));
let child = null, port = 0;
if (!url) {
  port = 20000 + Math.floor(Math.random() * 20000);
  child = spawn(process.execPath, [path.join(root, 'server/index.mjs')], { env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', LOG_LEVEL: 'warn', MAX_CONNECTIONS_PER_IP: '10000', GUESTS_PER_IP_PER_MIN: '100000', MAX_CONNECTIONS: String(Math.max(200, N)), HEARTBEAT_MS: '20000' }, stdio: ['ignore', 'inherit', 'inherit'] });
  url = `ws://127.0.0.1:${port}/ws`;
  await new Promise((r) => setTimeout(r, 600));
}
const rss = () => { try { return +execSync(`ps -o rss= -p ${child.pid}`).toString().trim() / 1024; } catch { return NaN; } };
const rtts = [], errors = { connect: 0, close: 0, reject: 0 }; let online = 0, resumed = 0, welcomes = 0, pongs = 0, maxOnline = 0;
const t0 = Date.now();
const lat = [];
function spawnClient(i, session) {
  const ws = new WebSocket(url);
  const me = { ws, session, timer: null };
  ws.on('open', () => ws.send(JSON.stringify({ t: 'hello', pv: 1, worldVer: m.worldVer, hash: m.hash, ...(session ? { session } : {}) })));
  ws.on('message', (d) => {
    const x = JSON.parse(d);
    if (x.t === 'welcome') { welcomes++; online++; maxOnline = Math.max(maxOnline, online); if (x.resumed) resumed++; me.session = { id: x.pid, token: x.token || session.token };
      me.timer = setInterval(() => ws.readyState === 1 && ws.send(JSON.stringify({ t: 'ping', c: performance.now() })), 1000 + (i % 7) * 20); }
    else if (x.t === 'pong') { pongs++; lat.push(performance.now() - x.c); }
    else if (x.t === 'reject') errors.reject++;
  });
  ws.on('error', () => errors.connect++);
  ws.on('close', (code) => { clearInterval(me.timer); if (me.counted !== false && me.session) online--; if (!me.deliberate && code !== 1000) errors.close++; });
  return me;
}
const clients = [];
for (let i = 0; i < N; i++) { clients.push(spawnClient(i)); await new Promise((r) => setTimeout(r, 10)); }
const samples = [];
const churn = setInterval(() => { // every 2 s, 10% of clients drop and resume
  for (let k = 0; k < Math.ceil(N / 10); k++) { const i = Math.floor(Math.random() * N), c = clients[i]; if (!c.session || c.ws.readyState !== 1) continue; c.deliberate = true; c.ws.terminate(); clients[i] = spawnClient(i, c.session); }
}, 2000);
const mem = setInterval(() => child && samples.push(rss()), 1000);
await new Promise((r) => setTimeout(r, SECS * 1000));
clearInterval(churn); clearInterval(mem);
lat.sort((a, b) => a - b); const p = (q) => lat[Math.min(lat.length - 1, Math.floor(lat.length * q))] || 0;
let health = {}; try { health = await (await fetch(url.replace('ws', 'http').replace('/ws', '/healthz'))).json(); } catch {}
console.log(JSON.stringify({ clients: N, seconds: SECS, peakOnline: maxOnline, welcomes, resumedWelcomes: resumed, pongs, rttMs: { p50: +p(0.5).toFixed(2), p95: +p(0.95).toFixed(2), max: +(lat[lat.length - 1] || 0).toFixed(2) }, errors,
  serverRssMB: samples.length ? { min: +Math.min(...samples).toFixed(0), max: +Math.max(...samples).toFixed(0) } : null, server: { connections: health.connections, sessions: health.sessions, kicks: health.kicks, rejects: health.rejects } }, null, 1));
clients.forEach((c) => { c.deliberate = true; c.ws.terminate(); });
if (child) { child.kill('SIGTERM'); await new Promise((r) => child.on('exit', r)); }
process.exit(errors.connect || errors.reject ? 1 : 0);
