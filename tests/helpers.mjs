import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';
import { startServer } from '../server/index.mjs';

export const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
export const manifest = JSON.parse(fs.readFileSync(path.join(root, 'server/data/world-manifest.json'), 'utf8'));
export const WORLD = { worldVer: manifest.worldVer, hash: manifest.hash };
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export const start = (over = {}) => startServer({ PORT: 0, HOST: '127.0.0.1', LOG_LEVEL: 'silent', ...over });

// Test client with a message queue.
export function client(port, { headers, autoPong } = {}) {
  const o = {}; if (headers) o.headers = headers; if (autoPong !== undefined) o.autoPong = autoPong;
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, o);
  const queue = [], waiters = [];
  ws.on('message', (d, bin) => {
    const m = bin ? { t: '<binary>' } : JSON.parse(d.toString());
    const i = waiters.findIndex((w) => w.pred(m));
    if (i >= 0) waiters.splice(i, 1)[0].res(m); else queue.push(m);
  });
  const closed = new Promise((res) => ws.on('close', (code, reason) => res({ code, reason: reason.toString() })));
  const opened = new Promise((res, rej) => {
    ws.once('open', () => res(c));
    ws.once('error', rej);
    ws.once('unexpected-response', (_q, r) => rej(Object.assign(new Error('http ' + r.statusCode), { status: r.statusCode })));
  });
  const c = {
    ws, closed, opened,
    send: (o) => ws.send(typeof o === 'string' ? o : JSON.stringify(o)),
    hello: (extra = {}) => c.send({ t: 'hello', pv: 1, ...WORLD, ...extra }),
    next(type, ms = 2000) {
      const pred = (m) => m.t === type;
      const i = queue.findIndex(pred);
      if (i >= 0) return Promise.resolve(queue.splice(i, 1)[0]);
      return new Promise((res, rej) => { const w = { pred, res }; waiters.push(w); setTimeout(() => { const k = waiters.indexOf(w); if (k >= 0) { waiters.splice(k, 1); rej(new Error('timeout waiting for ' + type)); } }, ms); });
    },
  };
  opened.catch(() => {}); closed.catch(() => {});
  return c;
}

// connect + hello + welcome
export async function join(port, extra = {}, opts = {}) {
  const c = client(port, opts);
  await c.opened;
  c.hello(extra);
  c.welcome = await c.next('welcome');
  return c;
}
