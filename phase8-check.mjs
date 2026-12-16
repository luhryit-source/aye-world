// Usage: node tools/phase8-check.mjs [index.html]   Headless checks for the Oyo capital (needs tools/harness-chunked.mjs).
// Flattens the chunked loader into one script, then: world id, spawn-to-everywhere navigation at player radius, building overlaps, draw-call proxies.
import fs from 'node:fs';import path from 'node:path';import {fileURLToPath} from 'node:url';
import {load} from './harness-chunked.mjs';
const here=path.dirname(fileURLToPath(import.meta.url)),src=process.argv[2]||path.join(here,'../index.html'),t=fs.readFileSync(src,'utf8');
const ch=[...t.matchAll(/<script type="text\/plain" data-aye-chunk="\d+"[^>]*>([\s\S]*?)<\/script>/g)].map(m=>m[1]);
const flat=path.join(here,'.flat.html');fs.writeFileSync(flat,t.slice(0,t.indexOf('<script type="text/plain" data-aye-chunk="0"'))+'<script>\n'+ch.join('\n')+'\n</script>\n</body></html>');
const w=load(flat);let fail=0;const ok=(c,m)=>{console.log((c?'ok   ':'FAIL ')+m);if(!c)fail++};
console.log('world id',w.run('AYE.world.id()'));
const blk=(x,z)=>w.run(`AYE.terrain.blocked(${x},${z},.45,0.75)`),key=(i,j)=>i*1000+j,inw=(x,z)=>(x/65)**2+((z+10)/71)**2<1;
const open=new Set();for(let i=-70;i<=70;i++)for(let j=-90;j<=70;j++)if(inw(i,j)&&!blk(i,j))open.add(key(i,j));
const seen=new Set([key(4,32)]),q=[[4,32]];ok(open.has(key(4,32)),'spawn (4,32) is open');
while(q.length){const[i,j]=q.pop();for(const[a,b]of[[1,0],[-1,0],[0,1],[0,-1]]){const k=key(i+a,j+b);if(open.has(k)&&!seen.has(k)){seen.add(k);q.push([i+a,j+b])}}}
ok(seen.size/open.size>.99,`${(100*seen.size/open.size).toFixed(1)}% of open cells reachable from spawn at player radius`);
const T={'N gate':[0,-80],'S gate':[0,60],'W gate':[-64,3.5],'E gate':[64,3.5],'palace front court':[0,-15],'throne court':[0,-27],'rear court':[0,-52],'market':[-13,17.5],'craft yard':[42,17],'shrine court':[-40,-42],'shrine approach':[-40,-28],'stables yard':[42,-21],'guard yard':[40,-42],'caravan inn':[-31,30.5],'west ward lane':[-48.5,0],'south plaza':[0,40],'granary row':[-22,44],'dye row':[22,44]};
for(const[n,[x,z]]of Object.entries(T)){let f=false;for(let a=-3;a<=3&&!f;a++)for(let b=-3;b<=3&&!f;b++)if(seen.has(key(Math.round(x)+a,Math.round(z)+b)))f=true;ok(f,'reachable: '+n)}
const AB=w.run('AB.map(a=>a.slice())'),wall=c=>{const a=c[1]-c[0],b=c[3]-c[2];return Math.abs(a-b)<.01&&(Math.abs(a-2.4)<.01||Math.abs(a-1.8)<.01)};
const city=AB.filter(c=>!wall(c)&&((c[0]+c[1])/2/68)**2+(((c[2]+c[3])/2+10)/74)**2<=1),thin=c=>Math.min(c[1]-c[0],c[3]-c[2])<=1.45||c[4]-.75>=5;let ov=0;
for(let i=0;i<city.length;i++)for(let j=i+1;j<city.length;j++){const a=city[i],b=city[j],dx=Math.min(a[1],b[1])-Math.max(a[0],b[0]),dz=Math.min(a[3],b[3])-Math.max(a[2],b[2]);if(dx>.35&&dz>.35&&!thin(a)&&!thin(b))ov++}
ok(ov===0,`building-vs-building overlaps: ${ov}`);
console.log('stats',JSON.stringify({colliders_in_city:city.length,AB_total:AB.length,BQ_colours_draw_calls:w.run('Object.keys(BQ).length'),BQ_instances:w.run('Object.values(BQ).reduce((a,b)=>a+b.length,0)'),NPCS:w.run('NPCS.length'),lanterns:w.run('LN.length'),banners:w.run('BAN.length'),housing_plots:w.run('PL8.length')}));
fs.rmSync(flat);process.exit(fail?1:0);
