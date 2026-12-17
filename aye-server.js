/* AYÉ online server (reference). Node 18+, `npm i ws`.
   Players: WebSocket on WS_PORT. Admin teleport: separate HTTPS server on ADMIN_PORT, protected by ADMIN_TOKEN (env only).
   Run:  ADMIN_TOKEN=$(openssl rand -hex 32) TLS_KEY=key.pem TLS_CERT=cert.pem node aye-server.js */
'use strict';
const https=require('https'),http=require('http'),fs=require('fs'),crypto=require('crypto'),{WebSocketServer}=require('ws');
const E=process.env,WS_PORT=+E.WS_PORT||8080,ADMIN_PORT=+E.ADMIN_PORT||8443,ADMIN_HOST=E.ADMIN_HOST||'127.0.0.1',STORE=E.STORE||'players.json';
const HALF=540,SPAWN={x:4,z:32,y:0,yaw:0};/* world is 1080 wide; Oyo spawn */
const SPEED={walk:11,donkey:13,horse:18,carriage:15};/* max units/second per travel mode (walk 11 = sprint) */
const TOKEN=E.ADMIN_TOKEN||'';
if(TOKEN.length<32||!E.TLS_KEY||!E.TLS_CERT){console.error('Refusing to start: set ADMIN_TOKEN (>=32 chars) and TLS_KEY/TLS_CERT. The admin endpoint is HTTPS-only.');process.exit(1)}
const TOKEN_HASH=crypto.createHash('sha256').update(TOKEN).digest();/* the token never leaves this process: not sent to clients, not in any page or WebSocket message */
const players=new Map();/* sid -> {x,y,z,yaw,t(last accepted ms),ws} ; position here is always the last SERVER-APPROVED one */
try{for(const [k,v] of Object.entries(JSON.parse(fs.readFileSync(STORE,'utf8'))))players.set(k,{...v,t:0,ws:null})}catch{}
let dirty=false;setInterval(()=>{if(!dirty)return;dirty=false;const o={};players.forEach((p,k)=>o[k]={x:p.x,y:p.y,z:p.z,yaw:p.yaw});fs.writeFile(STORE+'.tmp',JSON.stringify(o),e=>{if(!e)fs.rename(STORE+'.tmp',STORE,()=>{})})},2000);
const SID=/^[0-9a-f]{32}$/,num=v=>typeof v==='number'&&Number.isFinite(v),inb=(x,z)=>Math.abs(x)<=HALF&&Math.abs(z)<=HALF;
const send=(ws,m)=>{if(ws&&ws.readyState===1)ws.send(JSON.stringify(m))};
/* ---------- players (WebSocket). There is deliberately NO message type that sets a position directly. ---------- */
const wss=new WebSocketServer({port:WS_PORT,maxPayload:1024});
wss.on('connection',ws=>{let sid=null,p=null,n=0,w0=Date.now();
 ws.on('message',raw=>{const now=Date.now();if(now-w0>1000){w0=now;n=0}if(++n>40)return;/* 40 msgs/s cap */
  let m;try{m=JSON.parse(raw)}catch{return}
  if(m.t==='hello'&&!p){sid=SID.test(m.sid||'')?m.sid:crypto.randomBytes(16).toString('hex');p=players.get(sid);
   if(!p){p={...SPAWN,t:0,ws:null};players.set(sid,p)}
   if(p.ws&&p.ws!==ws)p.ws.close(4000,'replaced');p.ws=ws;p.t=now;/* reconnect: no credit for the time spent offline */
   send(ws,{t:'welcome',sid,x:p.x,y:p.y,z:p.z,yaw:p.yaw});dirty=true;return}
  if(!p||p.ws!==ws)return;
  if(m.t==='move'){const mode=SPEED[m.m]?m.m:'walk',dt=Math.min(1,Math.max(.05,(now-p.t)/1000));
   if(![m.x,m.z,m.y,m.yaw].every(num)||!inb(m.x,m.z)||m.y<-20||m.y>200){return send(ws,{t:'snap',x:p.x,y:p.y,z:p.z,yaw:p.yaw,why:'invalid'})}
   const d=Math.hypot(m.x-p.x,m.z-p.z);
   if(d>SPEED[mode]*1.25*dt+.5){return send(ws,{t:'snap',x:p.x,y:p.y,z:p.z,yaw:p.yaw,why:'speed'})}/* jump/teleport attempt: keep old position, tell client to go back */
   p.x=m.x;p.y=m.y;p.z=m.z;p.yaw=m.yaw;p.t=now;dirty=true}});
 ws.on('close',()=>{if(p&&p.ws===ws){p.ws=null;dirty=true}});/* whatever the client did while disconnected never reached us, so it is discarded */
 ws.on('error',()=>{})});
/* ---------- admin teleport: separate HTTPS listener, bearer token from env, never reachable via WebSocket ---------- */
const fails=new Map();/* ip -> [timestamps] */
const adm=https.createServer({key:fs.readFileSync(E.TLS_KEY),cert:fs.readFileSync(E.TLS_CERT)},(req,res)=>{
 const out=(c,o)=>{res.writeHead(c,{'content-type':'application/json','cache-control':'no-store'});res.end(JSON.stringify(o))};/* no CORS headers: browsers on other origins cannot call this */
 const ip=req.socket.remoteAddress,f=(fails.get(ip)||[]).filter(t=>Date.now()-t<60000);
 if(f.length>=5)return out(429,{error:'too many attempts'});
 if(req.method!=='POST'||req.url!=='/admin/teleport')return out(404,{error:'not found'});
 const a=crypto.createHash('sha256').update((req.headers.authorization||'').replace(/^Bearer /,'')).digest();
 if(!crypto.timingSafeEqual(a,TOKEN_HASH)){f.push(Date.now());fails.set(ip,f);console.warn('admin auth failed',ip);return out(401,{error:'unauthorized'})}
 let b='';req.on('data',c=>{b+=c;if(b.length>2048)req.destroy()});
 req.on('end',()=>{let m;try{m=JSON.parse(b)}catch{return out(400,{error:'bad json'})}
  const p=players.get(m.sid);if(!SID.test(m.sid||'')||!p)return out(404,{error:'unknown player'});
  if(![m.x,m.z].every(num)||!inb(m.x,m.z)||(m.y!==undefined&&!num(m.y)))return out(400,{error:'bad position'});
  p.x=m.x;p.z=m.z;p.y=num(m.y)?m.y:0;if(num(m.yaw))p.yaw=m.yaw;p.t=Date.now();dirty=true;
  console.log('ADMIN TELEPORT',m.sid,m.x,m.z,String(m.reason||'').slice(0,80));
  send(p.ws,{t:'snap',x:p.x,y:p.y,z:p.z,yaw:p.yaw,why:'admin'});/* player is moved by an ordinary server snap; the token is never sent */
  out(200,{ok:true,online:!!p.ws})})});
adm.listen(ADMIN_PORT,ADMIN_HOST,()=>console.log(`players ws://:${WS_PORT}  admin https://${ADMIN_HOST}:${ADMIN_PORT}/admin/teleport`));
