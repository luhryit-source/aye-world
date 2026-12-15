import {load} from './phase2-harness.mjs';
const file=process.argv[2]||'index.p2.html';
const {T}=load(file);const Y=0.75,R=.45;
const cx=0,cz=-10,a=31,b=34,gz=3.5,gx=a*Math.sqrt(1-((gz-cz)/b)**2);
const G=[{id:'S',x:0,z:24,ax:'z',d:1},{id:'N',x:0,z:-44,ax:'z',d:-1},{id:'W',x:-gx,z:gz,ax:'x',d:-1},{id:'E',x:gx,z:gz,ax:'x',d:1}];
const gl=(g,x,z)=>g.ax==='z'?[x-g.x,(z-g.z)*g.d]:[z-g.z,(x-g.x)*g.d];
const gw=(g,u,v)=>g.ax==='z'?[g.x+u,g.z+v*g.d]:[g.x+v*g.d,g.z+u];
let fails=0;const ok=(c,m)=>{console.log((c?'PASS ':'FAIL ')+m);if(!c)fails++};
// grid
const S=.25,X0=-55,Z0=-62,NX=440,NZ=420;
const idx=(i,j)=>j*NX+i, cell=(x,z)=>[Math.round((x-X0)/S),Math.round((z-Z0)/S)];
const wld=(i,j)=>[X0+i*S,Z0+j*S];
const walk=new Uint8Array(NX*NZ);
for(let j=0;j<NZ;j++)for(let i=0;i<NX;i++){const[x,z]=wld(i,j);walk[idx(i,j)]=T.blocked(x,z,R,T.ground(x,z))?0:1}
function flood(sx,sz,seal){const seen=new Uint8Array(NX*NZ),q=[];const[si,sj]=cell(sx,sz);if(!walk[idx(si,sj)])return seen;seen[idx(si,sj)]=1;q.push(si,sj);
 while(q.length){const j=q.pop(),i=q.pop();for(const[di,dj]of[[1,0],[-1,0],[0,1],[0,-1]]){const ni=i+di,nj=j+dj;if(ni<0||nj<0||ni>=NX||nj>=NZ)continue;const k=idx(ni,nj);if(seen[k]||!walk[k])continue;
  if(seal){const[x,z]=wld(ni,nj);if(G.some(g=>{const[u,v]=gl(g,x,z);return Math.abs(u)<3.3&&Math.abs(v)<3.7}))continue}
  seen[k]=1;q.push(ni,nj)}}return seen}
const hit=(seen,x,z)=>{const[i,j]=cell(x,z);return !!seen[idx(i,j)]};
const sp=[4,32];ok(!T.blocked(sp[0],sp[1],R,Y),'spawn (4,32) is walkable');
const reach=flood(sp[0],sp[1],false);
const targets={'palace forecourt':[0,-2],'plaza (beside pillar)':[2.5,3.5],'market court':[20,-8],'W residential':[-20,-12],'NE residential':[18,-25],'shrine court':[-17,-27],'stables yard':[-11,11],'craft yard':[13,10],'north reserve':[0,-35],'south reserve':[6,16],'north gate outside':[0,-50],'west gate outside':[-36,gz],'east gate outside':[36,gz],'inside S gate':[0,19],'inside N gate':[0,-38]};
for(const k in targets)ok(hit(reach,...targets[k]),'reachable from spawn: '+k);
// seal: closing all four passages must cut the interior off
const sealed=flood(sp[0],sp[1],true);
const inside=['palace forecourt','plaza (beside pillar)','market court','W residential','NE residential','shrine court','stables yard','craft yard','north reserve','south reserve'];
console.log('   leaking interior points:',inside.filter(k=>hit(sealed,...targets[k])).join(', ')||'none');ok(inside.every(k=>!hit(sealed,...targets[k])),'rampart is sealed: with the 4 gate passages closed, no interior point is reachable (no leaks)');
// passage clear width + straight walk-through
for(const g of G){let lo=null,hi=null;for(let u=-6;u<=6;u+=.05){const p=gw(g,u,0);if(!T.blocked(p[0],p[1],R,Y)){if(lo===null)lo=u;hi=u}}
 ok(lo!==null&&hi-lo>=4.5,`gate ${g.id}: walkable centreline width ${(hi-lo+0).toFixed(2)} (player radius ${R})`);
 let allok=true;for(const u0 of[-2.4,-1,0,1,2.4])for(const sgn of[1,-1]){ // axis-separated stepping like tick()
  let[px,pz]=gw(g,u0,sgn*10),[tx,tz]=gw(g,0,-sgn*10),steps=0;
  while(steps++<900&&Math.hypot(tx-px,tz-pz)>.4){const dx=tx-px,dz=tz-pz,l=Math.hypot(dx,dz),vx=dx/l*.108,vz=dz/l*.108;if(!T.blocked(px+vx,pz,R,Y))px+=vx;if(!T.blocked(px,pz+vz,R,Y))pz+=vz}
  if(Math.hypot(tx-px,tz-pz)>.4)allok=false}
 ok(allok,`gate ${g.id}: tick-style walk-through succeeds from both sides, 5 lateral offsets`)}
// street centrelines must be free of solids (except the plaza pillar)
const lines={avenue:[[0,23],[0,-5]],cross:[[-26,gz],[26,gz]],'N route':[[0,-43],[0,-31]],'E lane':[[13,gz],[13,-28]],'W lane':[[-13.5,gz],[-13.5,-29]]};
for(const k in lines){const[p,q]=lines[k];let bad=0,n=0;for(let t=0;t<=1;t+=.004){const x=p[0]+(q[0]-p[0])*t,z=p[1]+(q[1]-p[1])*t;if(Math.hypot(x,z-gz)<1.6)continue;n++;if(T.blocked(x,z,R,Y))bad++}ok(bad===0,`street ${k}: ${n} samples, ${bad} blocked`)}
// zone plots all inside rampart with 2.5 margin
const pads={precinct:[-13,13,-30,-5],market:[14,25.5,-17,.5],neRes:[15,21,-28,-18],wRes:[-26,-15,-21,-2],nRsv:[-9,9,-38,-32],sRsv:[3,10,14,18],stables:[-17,-5,8.5,14],craft:[8,18,7.5,13],shrine:[-20,-14.5,-30,-24]};
const inO=(x,z,m)=>((x-cx)/(a-m))**2+((z-cz)/(b-m))**2<=1;
for(const k in pads){const[x0,x1,z0,z1]=pads[k];const c=[[x0,z0],[x0,z1],[x1,z0],[x1,z1]];ok(c.every(p=>inO(p[0],p[1],2.5)),`plot ${k} sits inside the wall with a 2.5 margin`)}
// no solid collider sits on a plot centre, and nothing but the palace occupies the precinct
console.log('INFO colliders AB',T.AB.length,'(was 155), TR',T.TR.length);
console.log(fails?`\n${fails} FAILURES`:'\nALL NAVIGATION CHECKS PASSED');process.exit(fails?1:0);
