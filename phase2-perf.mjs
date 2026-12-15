import {load} from './phase2-harness.mjs';
function stat(f){const {T}=load(f);let boxes=0,cones=0;const gs=new Map();let cols=0,tri=0;
 for(const c in T.BQ){cols++;for(const [g] of T.BQ[c])gs.set(g,(gs.get(g)||0)+1)}
 const arr=[...gs.values()].sort((a,b)=>b-a);boxes=arr[0]||0;cones=arr[1]||0;tri=boxes*12+cones*8;return{colours:cols,boxes,cones,tri,AB:T.AB.length,TR:T.TR.length}}
const a=stat('base.html'),b=stat('index.p2.html');
console.log('                 baseline   phase2   delta');
for(const k of Object.keys(a))console.log(k.padEnd(16),String(a[k]).padStart(8),String(b[k]).padStart(8),String(b[k]-a[k]).padStart(8));
