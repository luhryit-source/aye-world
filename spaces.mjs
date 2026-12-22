// Where every player is, and the only code that moves a player between the open world and a building interior.
//
// Spaces: 'x' is the open world (world coordinates). An interior instance is keyed `${propertyId}|${interiorId}` (interior-local
// coordinates, origin at the room's NW corner). Everyone who enters the same building shares ONE instance; an instance exists
// only while it has members, and different keys never see or affect each other.
//
// Authority: the server records each player's position from validated reports (speed and bounds) and decides every door transition
// from that recorded position and the portal definitions. A client request names a portal; it never supplies a destination.
import { yawFacing, checkAccess } from './portals.mjs';

const fin = (v) => typeof v === 'number' && Number.isFinite(v);
export const keyOf = (propertyId, interiorId) => `${propertyId}|${interiorId}`;
const FACE_ANGLE = { N: Math.PI, S: 0, E: Math.PI / 2, W: -Math.PI / 2 }; // the game's P.face: atan2(dx, dz) of the way the avatar looks

// What each kind of object lets a player do. Door, shutter and chest share open/close; seats and beds have one occupant.
const ACTIONS = { door: ['open', 'close'], window: ['open', 'close'], chest: ['open', 'close'], chair: ['sit', 'stand'], stool: ['sit', 'stand'], bed: ['lie', 'sleep', 'stand'], shelf: ['inspect'], table: ['inspect'], lamp: ['light', 'snuff'] };
const SEATS = new Set(['chair', 'stool', 'bed']);
export function objectPos(i, o) {
  if (o.type === 'door') { const op = i.openings.find((q) => q.openingId === o.opening); const m = (op.from + op.to) / 2; return op.wall === 'v' ? { x: op.at, z: m } : { x: m, z: op.at }; }
  if (o.type === 'window') return o.wall === 'v' ? { x: o.at, z: o.pos } : { x: o.pos, z: o.at };
  return { x: o.x, z: o.z };
}
const stateOf = (st) => { const e = { id: st.id }; if (st.type === 'door' || st.type === 'window' || st.type === 'chest') e.o = st.open ? 1 : 0; if (st.type === 'lamp') e.l = st.lit ? 1 : 0; if (SEATS.has(st.type)) { e.p = st.occ; if (st.type === 'bed') e.z = st.sleeping ? 1 : 0; } return e; };

export class Spaces {
  constructor({ defs, cfg, clock, world }) {
    this.defs = defs; this.cfg = cfg; this.clock = clock;
    this.lim = world.W / 2 - 4;
    this.instances = new Map(); // key -> { key, propertyId, interiorId, members: Map(pid -> session), sig }
    this.stats = { enters: 0, exits: 0, denied: {}, snaps: 0 };
  }

  // session.loc: { sp, x, z, yaw, at, ... }; a new guest starts at the world spawn so a first report cannot appear next to a door.
  loc(s) {
    if (!s.loc) s.loc = { sp: 'x', x: this.cfg.spawnX, z: this.cfg.spawnZ, yaw: 0, at: this.clock.now() };
    return s.loc;
  }
  inInterior(s) { return this.loc(s).sp !== 'x'; }
  deny(reason) { this.stats.denied[reason] = (this.stats.denied[reason] || 0) + 1; return { ok: false, reason }; }

  // ---- position reports ----
  // -> { ignored } (not for the space the server has the player in: a report that crossed a transition)
  //  | { ok } (accepted) | { snap } (rejected: send the player back to the last accepted position)
  move(s, m, t = this.clock.now()) {
    const L = this.loc(s);
    if (m.sp !== L.sp) return { ignored: true };
    const inside = L.sp !== 'x', def = inside ? this.defs.interiors.get(L.interiorId) : null;
    let ok = fin(m.x) && fin(m.z) && fin(m.yaw);
    if (ok && L.seat) ok = Math.hypot(m.x - L.x, m.z - L.z) <= 0.4; // sitting or lying: the body stays put
    else if (ok) {
      if (inside) { const b = def.bounds; ok = m.x >= 0.15 && m.x <= b.w - 0.15 && m.z >= 0.15 && m.z <= b.d - 0.15; }
      else ok = Math.abs(m.x) <= this.lim && Math.abs(m.z) <= this.lim;
    }
    if (ok) {
      const dt = Math.min(5, Math.max(0, (t - L.at) / 1000));
      ok = Math.hypot(m.x - L.x, m.z - L.z) <= this.cfg.maxSpeed * dt + this.cfg.posSlack;
    }
    if (!ok) { this.stats.snaps++; return { snap: { sp: L.sp, x: L.x, z: L.z, yaw: L.yaw } }; }
    L.x = m.x; L.z = m.z; L.yaw = m.yaw; L.at = t;
    return { ok: true };
  }

  // ---- entering ----
  enter(s, portalId, t = this.clock.now()) {
    const L = this.loc(s);
    if (L.sp !== 'x') return this.deny('busy');
    if (L.portalAt !== undefined && t - L.portalAt < this.cfg.portalCooldownMs) return this.deny('busy');
    const p = this.defs.portals.get(portalId);
    if (!p) return this.deny('unknown_portal');
    if (t - L.at > this.cfg.posStaleMs) return this.deny('stale_position');
    const o = p.door, dx = L.x - o.x, dz = L.z - o.z;
    if (Math.hypot(dx, dz) > p.approach.radius + this.cfg.enterTolerance || dx * o.nx + dz * o.nz < -0.5) return this.deny('too_far');
    const interior = this.defs.interiors.get(p.interiorId);
    const acc = checkAccess({ session: s, portal: p, interior });
    if (!acc.ok) return this.deny(acc.reason || 'denied');
    const key = keyOf(p.propertyId, p.interiorId);
    let inst = this.instances.get(key);
    if (inst && inst.members.size >= this.cfg.maxOccupants && !inst.members.has(s.id)) return this.deny('full');
    if (!inst) {
      inst = { key, propertyId: p.propertyId, interiorId: p.interiorId, members: new Map(), sig: null, objs: new Map(), dirty: new Set() };
      for (const o of interior.objects || []) inst.objs.set(o.objectId, { id: o.objectId, type: o.type, def: o, open: !!o.open, lit: !!o.lit, occ: null, sleeping: false });
      this.instances.set(key, inst);
    }
    inst.members.set(s.id, s);
    const x = interior.exitPortal, yaw = yawFacing(x.nx, x.nz);
    s.loc = { sp: key, interiorId: p.interiorId, propertyId: p.propertyId, portalId, x: interior.entry.x, z: interior.entry.z, yaw, at: t, portalAt: t };
    this.stats.enters++;
    return { ok: true, interiorId: p.interiorId, propertyId: p.propertyId, instanceKey: key, spawn: { x: interior.entry.x, z: interior.entry.z, yaw }, occupants: inst.members.size };
  }

  // ---- leaving ----
  exit(s, t = this.clock.now()) {
    const L = this.loc(s);
    if (L.sp === 'x') return this.deny('busy');
    if (L.seat) return this.deny('seated');
    if (L.portalAt !== undefined && t - L.portalAt < this.cfg.portalCooldownMs) return this.deny('busy');
    const interior = this.defs.interiors.get(L.interiorId), x = interior.exitPortal;
    if (t - L.at > this.cfg.posStaleMs) return this.deny('stale_position');
    if (Math.hypot(L.x - x.x, L.z - x.z) > x.radius + this.cfg.enterTolerance) return this.deny('too_far');
    const back = this.defs.portals.get(x.returnsTo), a = back.returnAnchor, yaw = yawFacing(back.door.nx, back.door.nz);
    this.removeMember(s, L.sp);
    s.loc = { sp: 'x', x: a.x, z: a.z, yaw, at: t, portalAt: t };
    this.stats.exits++;
    return { ok: true, portalId: back.portalId, ret: { x: a.x, z: a.z, yaw } };
  }

  removeMember(s, key) {
    const inst = this.instances.get(key);
    if (!inst) return;
    inst.members.delete(s.id);
    if (!inst.members.size) this.instances.delete(key); // an instance lives only while someone is in it
  }
  // the session is gone for good (bye, or reconnect grace expired)
  drop(s) { if (s.loc && s.loc.sp !== 'x') { this.release(s); this.removeMember(s, s.loc.sp); } s.loc = null; }
  release(s) { const L = s.loc, inst = L && L.seat && this.instances.get(L.sp), st = inst && inst.objs.get(L.seat.obj); if (st) { st.occ = null; st.sleeping = false; inst.dirty.add(st.id); } if (L) L.seat = null; }

  // what a (re)connecting client must be told: the server's record of where it is
  locationFor(s) {
    const L = this.loc(s);
    if (L.sp === 'x') return { sp: 'x', x: L.x, z: L.z, yaw: L.yaw };
    return { sp: L.sp, interiorId: L.interiorId, propertyId: L.propertyId, portalId: L.portalId, x: L.x, z: L.z, yaw: L.yaw, ...(L.seat ? { seat: L.seat.obj } : {}) };
  }

  // ---- objects: doors, shutters, chests, lamps, seats and beds inside an instance ----
  objectList(key) { const inst = this.instances.get(key); return inst ? [...inst.objs.values()].map(stateOf) : []; }

  act(s, objectId, action, t = this.clock.now()) {
    const L = this.loc(s);
    if (L.sp === 'x') return this.deny('not_inside');
    if (L.actAt !== undefined && t - L.actAt < this.cfg.actCooldownMs) return this.deny('busy');
    const inst = this.instances.get(L.sp), st = inst && inst.objs.get(objectId);
    if (!st) return this.deny('unknown_object');
    if (!(ACTIONS[st.type] || []).includes(action)) return this.deny('bad_action');
    const interior = this.defs.interiors.get(L.interiorId), o = st.def;
    if (L.seat && !(action === 'stand' && L.seat.obj === objectId)) return this.deny('seated');
    if (t - L.at > this.cfg.posStaleMs) return this.deny('stale_position');
    const pos = objectPos(interior, o), reach = SEATS.has(st.type) ? this.cfg.seatReach : this.cfg.reach;
    if (!L.seat && Math.hypot(L.x - pos.x, L.z - pos.z) > reach) return this.deny('too_far');
    L.actAt = t;
    const out = { ok: true, obj: objectId, a: action };
    switch (action) {
      case 'open': st.open = true; break;
      case 'close':
        if (st.type === 'door') { // never shut a door on somebody standing in it
          const op = interior.openings.find((q) => q.openingId === o.opening);
          for (const m of inst.members.values()) if (m.loc && m.loc.sp === L.sp) {
            const along = op.wall === 'v' ? m.loc.z : m.loc.x, across = op.wall === 'v' ? m.loc.x : m.loc.z;
            if (Math.abs(across - op.at) < 0.8 && along > op.from - 0.4 && along < op.to + 0.4) return this.deny('blocked');
          }
        }
        st.open = false; break;
      case 'light': st.lit = true; break;
      case 'snuff': st.lit = false; break;
      case 'inspect': out.text = o.text || ''; break;
      case 'sit': case 'lie': case 'sleep':
        if (st.occ) return this.deny('occupied');
        st.occ = s.id; st.sleeping = action === 'sleep';
        L.seat = { obj: objectId, mode: action };
        L.x = o.pose.x; L.z = o.pose.z; L.yaw = FACE_ANGLE[o.pose.face]; L.at = t;
        out.at = { x: L.x, z: L.z, yaw: L.yaw }; break;
      case 'stand':
        if (st.occ !== s.id) return this.deny('not_seated');
        st.occ = null; st.sleeping = false; L.seat = null;
        L.x = o.stand.x; L.z = o.stand.z; L.at = t;
        out.at = { x: L.x, z: L.z, yaw: L.yaw }; break;
    }
    inst.dirty.add(st.id);
    out.state = stateOf(st);
    return out;
  }

  // ---- presence inside an instance (only members of the same instance ever receive each other) ----
  sync(send) {
    for (const inst of this.instances.values()) {
      const conns = [];
      for (const s of inst.members.values()) if (s.conn && s.loc && s.loc.sp === inst.key) conns.push(s);
      if (inst.dirty.size) { const list = [...inst.dirty].map((id) => stateOf(inst.objs.get(id))); inst.dirty.clear(); for (const s of conns) send(s.conn, { t: 'objs', sp: inst.key, list }); }
      const list = conns.map((s) => ({ id: s.id, x: +s.loc.x.toFixed(2), z: +s.loc.z.toFixed(2), yaw: +s.loc.yaw.toFixed(2) }));
      const sig = JSON.stringify(list);
      if (sig === inst.sig) continue;
      inst.sig = sig;
      for (const s of conns) send(s.conn, { t: 'peers', sp: inst.key, list: list.filter((e) => e.id !== s.id) });
    }
  }

  snapshot() {
    let inside = 0; for (const i of this.instances.values()) inside += i.members.size;
    return { instances: this.instances.size, inside, enters: this.stats.enters, exits: this.stats.exits, snaps: this.stats.snaps, denied: this.stats.denied };
  }
}
