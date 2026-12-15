// Minimal headless runner: executes the page script with THREE stubbed, exposes internals for tests.
import fs from 'fs';
export function load(file){
  const html=fs.readFileSync(file,'utf8');
  const scripts=[...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m=>m[1]);
  let code=scripts[scripts.length-1].replace(/\ntick\(\);\s*$/,'\n');
  code+='\n;globalThis.__T={AB,TR,PL,gh,ground,blocked,onRoad,INS,trees,rk,gr,SLOTS,OY:(typeof OY!=="undefined"?OY:null),GH,W,Y,rnd:()=>sd,B,BQ};';
  const stub=()=>{const f=function(){};const p=new Proxy(f,{get:(t,k)=>{if(k===Symbol.toPrimitive)return()=>0;if(k===Symbol.iterator)return function*(){};if(k==='then')return undefined;return p},apply:()=>p,construct:()=>p,set:()=>true});return p};
  class V{constructor(x=0,y=0,z=0){this.x=x;this.y=y;this.z=z}set(x,y,z){this.x=x;this.y=y;this.z=z;return this}copy(o){this.x=o.x;this.y=o.y;this.z=o.z;return this}}
  const wrap=o=>new Proxy(o,{get:(t,k)=>k in t?t[k]:stub()});
  class O3{constructor(){this.position=new V();this.rotation=new V();this.scale=new V(1,1,1);this.children=[];this.matrix=stub();this.visible=true}add(...c){this.children.push(...c);return this}updateMatrix(){}}
  const mk=()=>function(){return wrap(new O3())};
  class G{constructor(){this.userData={}}translate(){return this}rotateX(){return this}rotateY(){return this}clone(){const g=new G();g.userData={...this.userData};return wrap(g)}toNonIndexed(){return wrap(this)}}
  const mg=()=>function(){return wrap(new G())};
  const THREE=new Proxy({Object3D:mk(),Group:mk(),BoxGeometry:mg(),CylinderGeometry:mg(),ConeGeometry:mg(),SphereGeometry:mg(),PlaneGeometry:mg(),Mesh:mk(),PerspectiveCamera:mk(),Vector3:function(x,y,z){return wrap(new V(x,y,z))}},{get:(t,k)=>k in t?t[k]:stub()});
  const el=()=>stub();
  const doc={getElementById:el,createElement:el,body:{appendChild(){}}};
  const win={};
  const fn=new Function('THREE','document','window','navigator','performance','requestAnimationFrame','addEventListener','innerWidth','innerHeight','devicePixelRatio','location','Blob','URL','setTimeout',code);
  fn(THREE,doc,win,{userAgent:'node-harness',maxTouchPoints:0},{now:()=>0},()=>{},()=>{},800,600,1,{search:''},function(){},{createObjectURL(){return''}},()=>{});
  return {AYE:win.AYE,T:globalThis.__T,html};
}
if((process.argv[1]||'').endsWith('harness.mjs')){
  const r=load(process.argv[2]);
  console.log(r.AYE.world.id());
  if(process.argv[3])fs.writeFileSync(process.argv[3],r.AYE.world.manifestJSON());
}
