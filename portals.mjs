// Portal and interior definitions (server/data/portals.json): loading and validation.
// index.html carries a compact copy and its own validator; tests/portals.test.mjs checks the two validators agree on broken data.
import fs from 'node:fs';

export const yawFacing = (nx, nz) => Math.atan2(-nx, -nz); // yaw that walks along +n (client convention: forward = (-sin yaw, -cos yaw))
const num = (v) => typeof v === 'number' && Number.isFinite(v);
const unit = (x, z) => Math.abs(Math.hypot(x, z) - 1) < 1e-6;
const MIN_ANCHOR = 0.8, MAX_ANCHOR = 4;

function planErrors(i){const er=[],b=i.bounds,id=i.interiorId,R={},E=1e-6;
 if(!Array.isArray(i.rooms)||!i.rooms.length)return[id+': rooms'];
 for(const r of i.rooms){if(!r||typeof r.roomId!=='string'||!r.roomId||R[r.roomId]){er.push(id+': room id');continue}R[r.roomId]=r;
  if(!(num(r.x0)&&num(r.x1)&&num(r.z0)&&num(r.z1)&&r.x0>=0&&r.z0>=0&&r.x1<=b.w&&r.z1<=b.d&&r.x1-r.x0>=2&&r.z1-r.z0>=2))er.push(id+': room '+r.roomId+' rect');
  if(typeof r.kind!=='string'||typeof r.roofed!=='boolean')er.push(id+': room '+r.roomId+' kind')}
 if(er.length)return er;
 for(let a=0;a<i.rooms.length;a++)for(let c=a+1;c<i.rooms.length;c++){const p=i.rooms[a],q=i.rooms[c];if(Math.min(p.x1,q.x1)-Math.max(p.x0,q.x0)>E&&Math.min(p.z1,q.z1)-Math.max(p.z0,q.z0)>E)er.push(id+': rooms overlap '+p.roomId+'/'+q.roomId)}
 const e0=R[i.entryRoom];
 if(!e0)er.push(id+': entryRoom');
 else{const e=i.entry,x=i.exitPortal;if(!(e.x>=e0.x0&&e.x<=e0.x1&&e.z>=e0.z0&&e.z<=e0.z1))er.push(id+': entry not in entryRoom');
  if(num(x.x)&&num(x.z)&&num(x.nx)&&num(x.nz)){const onB=x.x===0||x.x===b.w||x.z===0||x.z===b.d,cx=(e0.x0+e0.x1)/2,cz=(e0.z0+e0.z1)/2;
   if(!(onB&&x.x>=e0.x0&&x.x<=e0.x1&&x.z>=e0.z0&&x.z<=e0.z1&&(cx-x.x)*x.nx+(cz-x.z)*x.nz>0))er.push(id+': exit portal must be on the outer wall of entryRoom, facing in')}}
 const O={},adj={},spans=[];i.rooms.forEach(r=>{adj[r.roomId]=[]});
 for(const o of (i.openings||[])){if(!o||typeof o.openingId!=='string'||O[o.openingId]){er.push(id+': opening id');continue}O[o.openingId]=o;
  const ks=Array.isArray(o.between)?o.between:[],a=R[ks[0]],c=R[ks[1]];
  if(ks.length!==2||!a||!c||a===c){er.push(id+': opening '+o.openingId+' rooms');continue}
  if(!((o.wall==='v'||o.wall==='h')&&num(o.at)&&num(o.from)&&num(o.to)&&num(o.height))){er.push(id+': opening '+o.openingId+' fields');continue}
  let lo,hi,ok;
  if(o.wall==='v'){ok=(a.x1===o.at&&c.x0===o.at)||(c.x1===o.at&&a.x0===o.at);lo=Math.max(a.z0,c.z0);hi=Math.min(a.z1,c.z1)}
  else{ok=(a.z1===o.at&&c.z0===o.at)||(c.z1===o.at&&a.z0===o.at);lo=Math.max(a.x0,c.x0);hi=Math.min(a.x1,c.x1)}
  if(!(ok&&o.from>=lo+0.3&&o.to<=hi-0.3&&o.to-o.from>=1.2&&o.to-o.from<=3.2&&o.height>=2.4&&o.height<=b.h-0.8))er.push(id+': opening '+o.openingId+' geometry');
  for(const s of spans)if(s.wall===o.wall&&s.at===o.at&&Math.min(s.to,o.to)-Math.max(s.from,o.from)>E)er.push(id+': openings overlap '+s.id+'/'+o.openingId);
  spans.push({id:o.openingId,wall:o.wall,at:o.at,from:o.from,to:o.to});adj[a.roomId].push(c.roomId);adj[c.roomId].push(a.roomId)}
 if(e0){const seen={[i.entryRoom]:1},st=[i.entryRoom];while(st.length){const k=st.pop();for(const n of adj[k])if(!seen[n]){seen[n]=1;st.push(n)}}
  for(const r of i.rooms)if(!seen[r.roomId])er.push(id+': room '+r.roomId+' not reachable from entryRoom')}
 const F={};
 for(const f of (i.features||[])){if(!f||typeof f.featureId!=='string'||F[f.featureId]){er.push(id+': feature id');continue}F[f.featureId]=1;const r=R[f.room];
  if(!r||!(f.type==='post'||f.type==='basin')||!num(f.x)||!num(f.z)){er.push(id+': feature '+f.featureId);continue}
  const hw=f.type==='basin'?(num(f.w)?f.w/2:9):(num(f.size)?f.size/2:9),hd=f.type==='basin'?(num(f.d)?f.d/2:9):hw,m=f.type==='basin'?1:0.8;
  if(!(f.x-hw>=r.x0+m&&f.x+hw<=r.x1-m&&f.z-hd>=r.z0+m&&f.z+hd<=r.z1-m))er.push(id+': feature '+f.featureId+' not inside room')}
 return er}

export function validateDefs(d) {
  const er = [];
  if (!d || d.schema !== 1) return ['schema'];
  const ids = new Set(), ints = {}, ps = {};
  const addId = (id, w) => { if (typeof id !== 'string' || !id) er.push(w + ': id'); else if (ids.has(id)) er.push(w + ': duplicate id ' + id); else ids.add(id); };
  (d.interiors || []).forEach((i) => {
    addId(i.interiorId, 'interior'); ints[i.interiorId] = i;
    const b = i.bounds || {}, e = i.entry || {}, x = i.exitPortal || {};
    if (typeof i.propertyId !== 'string' || !i.propertyId) er.push(i.interiorId + ': propertyId');
    if (typeof i.template !== 'string') er.push(i.interiorId + ': template');
    if (!(num(b.w) && num(b.d) && num(b.h) && b.w >= 2 && b.d >= 2 && b.h >= 2)) er.push(i.interiorId + ': bounds');
    else {
      if (!(num(e.x) && num(e.z) && e.x >= 0.5 && e.x <= b.w - 0.5 && e.z >= 0.5 && e.z <= b.d - 0.5)) er.push(i.interiorId + ': entry outside room');
      addId(x.portalId, 'exitPortal');
      if (!(num(x.x) && num(x.z) && x.x >= 0 && x.x <= b.w && x.z >= 0 && x.z <= b.d && unit(x.nx, x.nz) && num(x.width) && num(x.height) && num(x.radius))) er.push(i.interiorId + ': exitPortal');
      else if (Math.hypot(e.x - x.x, e.z - x.z) > x.radius) er.push(i.interiorId + ': entry not inside exit radius');
      if (i.template === 'room-set' && !er.some((m) => m.startsWith(i.interiorId + ':'))) planErrors(i).forEach((m) => er.push(m));
    }
  });
  (d.portals || []).forEach((p) => {
    addId(p.portalId, 'portal'); ps[p.portalId] = p;
    const o = p.door || {}, a = p.returnAnchor || {}, i = ints[p.interiorId];
    if (!i) er.push(p.portalId + ': unknown interior'); else if (i.propertyId !== p.propertyId) er.push(p.portalId + ': property mismatch');
    if (!(num(o.x) && num(o.z) && unit(o.nx, o.nz) && num(o.width) && o.width > 0.8 && num(o.height) && o.height > 1.6)) er.push(p.portalId + ': door');
    else {
      if (!(p.approach && num(p.approach.radius) && p.approach.radius >= 1 && p.approach.radius <= 6)) er.push(p.portalId + ': approach');
      if (!(num(a.x) && num(a.z))) er.push(p.portalId + ': returnAnchor');
      else { const dx = a.x - o.x, dz = a.z - o.z, L = Math.hypot(dx, dz); if (L < MIN_ANCHOR || L > MAX_ANCHOR || dx * o.nx + dz * o.nz <= 0) er.push(p.portalId + ': returnAnchor must be in front of the door'); }
    }
    if (!p.access || typeof p.access.mode !== 'string') er.push(p.portalId + ': access');
  });
  (d.interiors || []).forEach((i) => { const x = i.exitPortal; if (x && (!ps[x.returnsTo] || ps[x.returnsTo].interiorId !== i.interiorId)) er.push(i.interiorId + ': exit returnsTo'); });
  return er;
}

export function loadPortals(file) {
  const d = JSON.parse(fs.readFileSync(file, 'utf8'));
  const er = validateDefs(d);
  if (er.length) throw new Error(`Portal definitions ${file}: ${er.join('; ')}`);
  return { raw: d, portals: new Map(d.portals.map((p) => [p.portalId, p])), interiors: new Map(d.interiors.map((i) => [i.interiorId, i])) };
}

// Access permission seam. Stage 9 replaces this with real identity/ownership/rental checks; today only guests exist and only 'open' doors admit them.
// session.identity is the future permanent-player hook (null for guests).
export function checkAccess({ session, portal /* , interior */ }) {
  if (portal.access.mode === 'open') return { ok: true };
  return { ok: false, reason: 'denied' };
}
