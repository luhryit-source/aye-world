// Wire protocol v1: JSON text frames, each an object with a type `t`.
//   client -> server:  hello {pv, worldVer, hash, session?{id,token}, build?}   (must be first)
//                      ping  {c}                                                  (c = client clock, echoed back)
//                      bye   {}                                                   (leaving for good; session ends now)
//   server -> client:  welcome {pv, pid, token?, resumed, serverTime, epoch, dayLen, todStart, tod, hb, grace, worldId}
//                      reject  {code, ...}      then the socket is closed
//                      pong    {c, s}           s = server time (ms since Unix epoch)
//                      bye     {reason}         then the socket is closed ('replaced' | 'shutdown')
export const PROTO = 1;

// WebSocket close codes (4000-4999 are application defined)
export const CLOSE = {
  NORMAL: 1000, GOING_AWAY: 1001, UNSUPPORTED: 1003, TOO_BIG: 1009,
  WORLD: 4001, PROTOCOL: 4002, HELLO_REQUIRED: 4003, HELLO_TIMEOUT: 4004,
  REPLACED: 4009, BAD_MESSAGE: 4400, RATE: 4429, FULL: 4503,
};

const HEX16 = /^[0-9a-f]{16}$/;
const PID = /^p[A-Za-z0-9_-]{11}$/;
const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const isStr = (v, max) => typeof v === 'string' && v.length <= max;
const keysOk = (o, allowed) => { for (const k in o) if (!allowed.includes(k)) return false; return true; };
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

const SCHEMAS = {
  hello(m) {
    if (!keysOk(m, ['t', 'pv', 'worldVer', 'hash', 'session', 'build'])) return false;
    if (!Number.isInteger(m.pv) || !isStr(m.worldVer, 64) || !HEX16.test(m.hash)) return false;
    if (m.build !== undefined && !isStr(m.build, 32)) return false;
    if (m.session !== undefined) {
      const s = m.session;
      // lenient on purpose: a malformed stored session is simply "no session" (SessionStore.resume re-validates), never a violation
      if (!isObj(s) || !keysOk(s, ['id', 'token']) || !isStr(s.id, 64) || !isStr(s.token, 128)) return false;
    }
    return true;
  },
  ping(m) { return keysOk(m, ['t', 'c']) && typeof m.c === 'number' && Number.isFinite(m.c) && m.c >= 0 && m.c <= 1e13; },
  bye(m) { return keysOk(m, ['t']); },
};

// -> { ok:true, msg } | { ok:false, why }
export function parseMessage(text) {
  let m;
  try { m = JSON.parse(text); } catch { return { ok: false, why: 'json' }; }
  if (!isObj(m) || typeof m.t !== 'string') return { ok: false, why: 'shape' };
  const check = Object.hasOwn(SCHEMAS, m.t) ? SCHEMAS[m.t] : null;
  if (!check) return { ok: false, why: 'type' };
  if (!check(m)) return { ok: false, why: 'fields' };
  return { ok: true, msg: m };
}
export const isValidPid = (s) => typeof s === 'string' && PID.test(s);
export const isValidToken = (s) => typeof s === 'string' && TOKEN.test(s);
