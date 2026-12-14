// Anonymous guest sessions. The token is 256 random bits; only its SHA-256 is kept server-side.
import crypto from 'node:crypto';
import { isValidPid, isValidToken } from './protocol.mjs';

const sha = (s) => crypto.createHash('sha256').update(s).digest();
const now = () => performance.now();

export class SessionStore {
  constructor(cfg) { this.cfg = cfg; this.map = new Map(); this.online = 0; }
  get size() { return this.map.size; }

  create() {
    let id;
    do { id = 'p' + crypto.randomBytes(8).toString('base64url'); } while (this.map.has(id)); // 11 chars, 64 bits
    const token = crypto.randomBytes(32).toString('base64url'); // 43 chars
    const t = now();
    const s = { id, tokenHash: sha(token), createdAt: t, lastSeen: t, conn: null, disconnectedAt: null, resumes: 0 };
    this.map.set(id, s);
    return { session: s, token };
  }

  // Returns the session if id+token match and it is still resumable, else null (callers treat null as "new guest").
  resume(id, token) {
    if (!isValidPid(id) || !isValidToken(token)) return null;
    const s = this.map.get(id);
    if (!s) return null;
    const ok = crypto.timingSafeEqual(s.tokenHash, sha(token));
    if (!ok || this.expired(s, now())) return null;
    s.resumes++;
    return s;
  }

  expired(s, t) {
    if (s.conn) return false;
    if (t - s.createdAt > this.cfg.sessionMaxAgeMs) return true;
    return s.disconnectedAt !== null && t - s.disconnectedAt > this.cfg.graceMs;
  }

  attach(s, conn) { if (!s.conn) this.online++; s.conn = conn; s.disconnectedAt = null; s.lastSeen = now(); }
  detach(s, conn) { if (s.conn !== conn) return; s.conn = null; this.online--; s.disconnectedAt = now(); if (this.cfg.graceMs === 0) this.map.delete(s.id); }
  end(s) { if (s.conn) { s.conn = null; this.online--; } this.map.delete(s.id); } // player left for good

  sweep() {
    const t = now();
    let n = 0;
    for (const [id, s] of this.map) if (this.expired(s, t)) { this.map.delete(id); n++; }
    return n;
  }
}
