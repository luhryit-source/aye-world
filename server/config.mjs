// All tunables, from environment variables (override object is for tests).
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url));

const num = (env, k, d, min = 0, max = Infinity) => {
  const raw = env[k];
  if (raw === undefined || raw === '') return d;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < min || n > max) throw new Error(`Invalid ${k}=${raw} (expected ${min}..${max})`);
  return n;
};
const oneOf = (env, k, d, list) => {
  const v = env[k] === undefined || env[k] === '' ? d : String(env[k]).toLowerCase();
  if (!list.includes(v)) throw new Error(`Invalid ${k}=${v} (expected ${list.join('|')})`);
  return v;
};

export function loadConfig(over = {}) {
  const env = { ...process.env, ...over };
  return {
    host: env.HOST || '0.0.0.0',
    port: num(env, 'PORT', 8080, 0, 65535),
    publicDir: path.resolve(env.PUBLIC_DIR || path.join(here, '../public')),
    manifestPath: path.resolve(env.MANIFEST_PATH || path.join(here, 'data/world-manifest.json')),
    logLevel: oneOf(env, 'LOG_LEVEL', 'info', ['debug', 'info', 'warn', 'error', 'silent']),

    // capacity (target 50 players, headroom to 200)
    maxConnections: num(env, 'MAX_CONNECTIONS', 200, 1, 10000),
    maxConnectionsPerIp: num(env, 'MAX_CONNECTIONS_PER_IP', 20, 1, 10000), // generous: mobile carriers share IPs (CGNAT)
    maxSessions: num(env, 'MAX_SESSIONS', 2000, 1, 1e6),
    guestsPerIpPerMin: num(env, 'GUESTS_PER_IP_PER_MIN', 30, 1, 1e5),

    // sessions
    graceMs: num(env, 'RECONNECT_GRACE_MS', 120000, 0, 86400000), // how long a dropped player can resume
    sessionMaxAgeMs: num(env, 'SESSION_MAX_AGE_MS', 86400000, 1000), // hard lifetime of a guest token

    // connection health
    helloTimeoutMs: num(env, 'HELLO_TIMEOUT_MS', 5000, 50),
    heartbeatMs: num(env, 'HEARTBEAT_MS', 20000, 20), // ws ping interval; a peer silent for one full interval is dropped
    sweepMs: num(env, 'SWEEP_MS', 15000, 20),

    // message limits (per connection)
    maxPayload: num(env, 'MAX_PAYLOAD', 4096, 64, 1 << 20),
    msgRate: num(env, 'MSG_RATE', 20, 1), // messages / second sustained
    msgBurst: num(env, 'MSG_BURST', 40, 1),
    byteRate: num(env, 'BYTE_RATE', 8192, 64), // bytes / second sustained
    byteBurst: num(env, 'BYTE_BURST', 16384, 64),
    strikeLimit: num(env, 'STRIKE_LIMIT', 10, 1), // violations (decaying 1/s) before the socket is closed

    // deployment
    trustProxy: num(env, 'TRUST_PROXY', 0, 0, 10), // number of reverse-proxy hops in front of this process
    allowedOrigins: (env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean), // extra WS origins (default: same host only)
    csp: oneOf(env, 'CSP', 'report', ['off', 'report', 'enforce']),
    hsts: env.HSTS === '1',
    tlsCert: env.TLS_CERT || '',
    tlsKey: env.TLS_KEY || '',
    dev: env.DEV === '1', // re-read static files on every request
    shutdownMs: num(env, 'SHUTDOWN_MS', 4000, 0),
  };
}
