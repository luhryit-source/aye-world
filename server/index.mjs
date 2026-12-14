// AYÉ server (Stage 1 skeleton): static hosting + WebSocket sessions + server time + world check.
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadConfig } from './config.mjs';
import { createLogger } from './log.mjs';
import { loadWorld, createClock } from './world.mjs';
import { createHttpHandler } from './http.mjs';
import { Hub } from './hub.mjs';

export async function startServer(overrides = {}) {
  const cfg = loadConfig(overrides);
  const log = createLogger(cfg.logLevel);
  const world = loadWorld(cfg.manifestPath);
  const clock = createClock();

  // Sanity: the client we serve should carry the same world version as the manifest we enforce.
  let clientWorld = null;
  try {
    const m = /WORLD_VER\s*=\s*'([^']+)'/.exec(fs.readFileSync(path.join(cfg.publicDir, 'index.html'), 'utf8'));
    clientWorld = m && m[1];
    if (clientWorld !== world.worldVer) log.warn('served index.html world version differs from manifest: clients will be rejected', { client: clientWorld, manifest: world.worldVer });
  } catch (e) { log.warn('could not read public/index.html', { err: e.message }); }

  const hub = new Hub({ cfg, world, clock, log });
  const handler = createHttpHandler({ cfg, health: () => ({ world: world.id, clientWorld, ...hub.snapshot() }) });
  const server = cfg.tlsCert && cfg.tlsKey
    ? https.createServer({ cert: fs.readFileSync(cfg.tlsCert), key: fs.readFileSync(cfg.tlsKey) }, handler)
    : http.createServer(handler);
  server.requestTimeout = 15000; server.headersTimeout = 10000; server.keepAliveTimeout = 5000; server.maxHeadersCount = 50;
  server.on('upgrade', (req, socket, head) => hub.handleUpgrade(req, socket, head));
  server.on('clientError', (err, socket) => { if (socket.writable) socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n'); });

  await new Promise((res, rej) => { server.once('error', rej); server.listen(cfg.port, cfg.host, res); });
  const port = server.address().port;
  log.info('listening', { host: cfg.host, port, tls: !!cfg.tlsCert, world: world.id, files: [...handler.routes().keys()], maxConnections: cfg.maxConnections });

  let closing = null;
  const close = () => closing || (closing = (async () => {
    await hub.shutdown(cfg.shutdownMs);
    server.closeIdleConnections?.();
    await new Promise((r) => server.close(r));
    server.closeAllConnections?.();
  })());
  return { server, hub, cfg, world, port, close };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const app = await startServer();
  const stop = (sig) => { console.log(JSON.stringify({ lvl: 'info', msg: 'shutting down', sig })); app.close().then(() => process.exit(0)); setTimeout(() => process.exit(1), app.cfg.shutdownMs + 3000).unref(); };
  process.on('SIGINT', stop); process.on('SIGTERM', stop);
  // A bug must not leave a half-working server behind: log and exit so the supervisor restarts it.
  process.on('uncaughtException', (e) => { console.error(JSON.stringify({ lvl: 'error', msg: 'uncaughtException', err: e.stack })); process.exit(1); });
  process.on('unhandledRejection', (e) => { console.error(JSON.stringify({ lvl: 'error', msg: 'unhandledRejection', err: String(e && e.stack || e) })); process.exit(1); });
}
