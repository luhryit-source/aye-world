// WebSocket connection management: upgrade checks, handshake, heartbeat, validation, rate limiting, cleanup.
import { WebSocketServer, WebSocket } from 'ws';
import { PROTO, CLOSE, parseMessage } from './protocol.mjs';
import { KeyedLimiter, Strikes, TokenBucket } from './ratelimit.mjs';
import { SessionStore } from './sessions.mjs';
import { clientIp, ipKey } from './ip.mjs';
import { todAt } from './world.mjs';
import { Spaces } from './spaces.mjs';

const MAX_BUFFERED = 64 * 1024; // drop clients that cannot drain what we send

export class Hub {
  constructor({ cfg, world, clock, log, portals }) {
    this.cfg = cfg; this.world = world; this.clock = clock; this.log = log;
    this.sessions = new SessionStore(cfg);
    this.spaces = new Spaces({ defs: portals, cfg, clock, world });
    this.sessions.onRemove = (s) => this.spaces.drop(s);
    this.conns = new Set();
    this.ipCounts = new Map();
    this.guestLimiter = new KeyedLimiter(cfg.guestsPerIpPerMin / 60, cfg.guestsPerIpPerMin);
    this.draining = false;
    this.started = Date.now();
    this.stats = { connections: 0, guests: 0, resumes: 0, peak: 0, rejects: {}, kicks: {} };
    this.wss = new WebSocketServer({ noServer: true, maxPayload: cfg.maxPayload, perMessageDeflate: false, clientTracking: false });
    this.hbTimer = setInterval(() => this.heartbeat(), cfg.heartbeatMs).unref();
    this.sweepTimer = setInterval(() => this.sweep(), cfg.sweepMs).unref();
    this.syncTimer = setInterval(() => this.spaces.sync((c, o) => this.send(c, o)), cfg.syncMs).unref();
  }

  // ---- HTTP upgrade gate (runs before any WebSocket is created) ----
  handleUpgrade(req, socket, head) {
    socket.on('error', () => {});
    const refuse = (code, text, extra = '') => { socket.end(`HTTP/1.1 ${code} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n${extra}\r\n`); };
    const path = (req.url || '').split('?')[0];
    if (path !== '/ws') return refuse(404, 'Not Found');
    if (!this.originAllowed(req)) { this.count(this.stats.rejects, 'origin'); return refuse(403, 'Forbidden'); }
    if (this.draining) return refuse(503, 'Service Unavailable', 'Retry-After: 5\r\n');
    const ip = clientIp(req, this.cfg.trustProxy), key = ipKey(ip);
    if (this.conns.size >= this.cfg.maxConnections) { this.count(this.stats.rejects, 'full'); return refuse(503, 'Service Unavailable', 'Retry-After: 10\r\n'); }
    if ((this.ipCounts.get(key) || 0) >= this.cfg.maxConnectionsPerIp) { this.count(this.stats.rejects, 'ip_limit'); return refuse(429, 'Too Many Requests', 'Retry-After: 10\r\n'); }
    this.wss.handleUpgrade(req, socket, head, (ws) => this.onConnection(ws, ip, key));
  }

  // Browsers always send Origin on WebSocket handshakes: it must be this site or an allowed one. Non-browser clients (no Origin) pass.
  originAllowed(req) {
    const o = req.headers.origin;
    if (!o) return true;
    if (this.cfg.allowedOrigins.includes(o)) return true;
    try { return new URL(o).host.toLowerCase() === String(req.headers.host || '').toLowerCase(); } catch { return false; }
  }

  onConnection(ws, ip, key) {
    const cfg = this.cfg;
    const conn = {
      ws, ip, key, state: 'new', session: null, alive: true, closed: false,
      msgs: new TokenBucket(cfg.msgRate, cfg.msgBurst), bytes: new TokenBucket(cfg.byteRate, cfg.byteBurst),
      strikes: new Strikes(cfg.strikeLimit, 1), helloTimer: null, since: Date.now(),
    };
    this.conns.add(conn);
    this.ipCounts.set(key, (this.ipCounts.get(key) || 0) + 1);
    this.stats.connections++;
    this.stats.peak = Math.max(this.stats.peak, this.conns.size);
    conn.helloTimer = setTimeout(() => this.kick(conn, CLOSE.HELLO_TIMEOUT, 'hello_timeout'), cfg.helloTimeoutMs);
    ws.on('message', (data, isBinary) => this.onMessage(conn, data, isBinary));
    ws.on('pong', () => { conn.alive = true; });
    ws.on('close', () => this.onClose(conn));
    ws.on('error', (e) => this.log.debug('ws error', { err: e.message }));
  }

  onMessage(conn, data, isBinary) {
    if (conn.state === 'closing' || conn.closed) return;
    conn.alive = true;
    if (isBinary) return this.kick(conn, CLOSE.UNSUPPORTED, 'text_only');
    const len = data.length;
    if (!conn.msgs.take(1) || !conn.bytes.take(len)) { // over budget: drop, and disconnect if it keeps up
      if (conn.strikes.add(1)) this.kick(conn, CLOSE.RATE, 'rate_limited');
      return;
    }
    const r = parseMessage(data.toString('utf8'));
    if (!r.ok) { if (conn.strikes.add(2)) this.kick(conn, CLOSE.BAD_MESSAGE, 'bad_message'); return; }
    const m = r.msg;
    if (conn.state === 'new') return m.t === 'hello' ? this.onHello(conn, m) : this.kick(conn, CLOSE.HELLO_REQUIRED, 'hello_required');
    switch (m.t) {
      case 'ping': this.send(conn, { t: 'pong', c: m.c, s: this.clock.now() }); break;
      case 'pos': { const r = this.spaces.move(conn.session, m); if (r.snap) this.send(conn, { t: 'snap', ...r.snap }); break; }
      case 'enter': {
        const r = this.spaces.enter(conn.session, m.portalId);
        this.send(conn, r.ok ? { t: 'enter_ok', id: m.id, portalId: m.portalId, interiorId: r.interiorId, propertyId: r.propertyId, instanceKey: r.instanceKey, spawn: r.spawn, occupants: r.occupants } : { t: 'portal_no', id: m.id, reason: r.reason });
        break;
      }
      case 'exit': {
        const r = this.spaces.exit(conn.session);
        this.send(conn, r.ok ? { t: 'exit_ok', id: m.id, portalId: r.portalId, ret: r.ret } : { t: 'portal_no', id: m.id, reason: r.reason });
        break;
      }
      case 'bye': this.sessions.end(conn.session); conn.session = null; this.kick(conn, CLOSE.NORMAL, 'bye'); break;
      default: if (conn.strikes.add(2)) this.kick(conn, CLOSE.BAD_MESSAGE, 'bad_message'); // e.g. a second hello
    }
  }

  onHello(conn, m) {
    const { world, cfg } = this;
    if (m.pv !== PROTO) return this.reject(conn, 'protocol', CLOSE.PROTOCOL, { server: { pv: PROTO } });
    if (m.worldVer !== world.worldVer || m.hash !== world.hash) {
      return this.reject(conn, 'world_mismatch', CLOSE.WORLD, { expected: { worldVer: world.worldVer, hash: world.hash } });
    }
    let session = null, token = null, resumed = false;
    if (m.session) { session = this.sessions.resume(m.session.id, m.session.token); resumed = !!session; }
    if (!session) {
      if (!this.guestLimiter.take(conn.key)) return this.reject(conn, 'rate_limited', CLOSE.RATE, { retryAfter: 30 });
      if (this.sessions.size >= cfg.maxSessions) this.sessions.sweep();
      if (this.sessions.size >= cfg.maxSessions) return this.reject(conn, 'server_full', CLOSE.FULL, { retryAfter: 30 });
      ({ session, token } = this.sessions.create());
      this.stats.guests++;
    } else this.stats.resumes++;
    const old = session.conn;
    if (old && old !== conn) { // same player connected twice: the newest connection wins
      this.send(old, { t: 'bye', reason: 'replaced' });
      old.session = null;
      this.sessions.detach(session, old);
      this.kick(old, CLOSE.REPLACED, 'replaced');
    }
    clearTimeout(conn.helloTimer);
    this.sessions.attach(session, conn);
    conn.session = session; conn.state = 'ready';
    const now = this.clock.now();
    const w = { t: 'welcome', pv: PROTO, pid: session.id, resumed, serverTime: now, epoch: world.epochMs, dayLen: world.dayLenSec,
      todStart: world.todStart, tod: todAt(world, now), hb: cfg.heartbeatMs, grace: cfg.graceMs, worldId: world.id, loc: this.spaces.locationFor(session) };
    if (token) w.token = token; // only ever sent once, at creation
    this.send(conn, w);
    this.log.debug('hello', { pid: session.id, resumed });
  }

  reject(conn, code, closeCode, extra) {
    this.count(this.stats.rejects, code);
    this.send(conn, { t: 'reject', code, ...extra });
    this.kick(conn, closeCode, code);
  }

  send(conn, obj) {
    const ws = conn.ws;
    if (ws.readyState !== WebSocket.OPEN) return false;
    if (ws.bufferedAmount > MAX_BUFFERED) { ws.terminate(); return false; }
    ws.send(JSON.stringify(obj));
    return true;
  }

  // Close with a code; a peer that ignores the closing handshake is terminated after 2 s.
  kick(conn, code, reason) {
    if (conn.state === 'closing' || conn.closed) return;
    conn.state = 'closing';
    this.count(this.stats.kicks, String(code));
    clearTimeout(conn.helloTimer);
    try { conn.ws.close(code, reason); } catch { conn.ws.terminate(); }
    setTimeout(() => conn.ws.terminate(), 2000).unref();
  }

  onClose(conn) {
    if (conn.closed) return;
    conn.closed = true;
    clearTimeout(conn.helloTimer);
    this.conns.delete(conn);
    const n = (this.ipCounts.get(conn.key) || 1) - 1;
    if (n > 0) this.ipCounts.set(conn.key, n); else this.ipCounts.delete(conn.key);
    if (conn.session) this.sessions.detach(conn.session, conn); // starts the reconnect grace period
    conn.session = null;
  }

  // One sweep for all sockets: anything that did not answer the previous ping (or send anything) is dead.
  heartbeat() {
    for (const c of this.conns) {
      if (!c.alive) { this.count(this.stats.kicks, 'heartbeat'); c.ws.terminate(); continue; }
      c.alive = false;
      try { c.ws.ping(); } catch { c.ws.terminate(); }
    }
  }

  sweep() {
    const n = this.sessions.sweep();
    this.guestLimiter.prune();
    if (n) this.log.debug('expired sessions', { n });
  }

  count(o, k) { o[k] = (o[k] || 0) + 1; }

  snapshot() {
    return { connections: this.conns.size, online: this.sessions.online, sessions: this.sessions.size, peak: this.stats.peak,
      guests: this.stats.guests, resumes: this.stats.resumes, rejects: this.stats.rejects, kicks: this.stats.kicks,
      uptimeS: Math.round((Date.now() - this.started) / 1000), spaces: this.spaces.snapshot() };
  }

  async shutdown(timeoutMs) {
    this.draining = true;
    clearInterval(this.hbTimer); clearInterval(this.sweepTimer); clearInterval(this.syncTimer);
    for (const c of this.conns) { this.send(c, { t: 'bye', reason: 'shutdown' }); this.kick(c, CLOSE.GOING_AWAY, 'shutdown'); }
    const t0 = Date.now();
    while (this.conns.size && Date.now() - t0 < timeoutMs) await new Promise((r) => setTimeout(r, 25));
    for (const c of this.conns) c.ws.terminate();
    this.wss.close();
  }
}
