// Headless harness: runs the game's inline <script> in a Node vm with a small THREE/DOM stub.
// It exercises world generation, game logic and the AYE bridge. It does NOT render anything.
import fs from 'node:fs';
import vm from 'node:vm';

export const readScript = (htmlPath) => {
  const h = fs.readFileSync(htmlPath, 'utf8');
  // Chunked builds store the world script as ordered <script type="text/plain" data-aye-chunk> blocks that the loader runs in order in one global scope.
  const chunks = [...h.matchAll(/<script type="text\/plain" data-aye-chunk="[^"]*"[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  if (chunks.length) return { html: h, script: chunks.join('\n') };
  const a = h.indexOf('<script>') + 8, b = h.lastIndexOf('</script>');
  return { html: h, script: h.slice(a, b) };
};

const perm = (init) => new Proxy(Object.assign(function () {}, init || {}), {
  get(t, k) { if (k in t) return t[k]; if (k === Symbol.toPrimitive) return () => 0; return (t[k] = perm()); },
  set(t, k, v) { t[k] = v; return true; },
  apply() { return perm(); }, construct() { return perm(); },
});

function makeThree(DT) {
  class V3 { constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; }
    set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; } copy(v) { this.x = v.x; this.y = v.y; this.z = v.z; return this; }
    clone() { return new V3(this.x, this.y, this.z); } setScalar(v) { this.x = this.y = this.z = v; return this; } applyQuaternion() { return this; } sub2() { return this; } distanceTo(v) { return Math.hypot(this.x - v.x, this.y - v.y, this.z - v.z); } lerp(v, a) { this.x += (v.x - this.x) * a; this.y += (v.y - this.y) * a; this.z += (v.z - this.z) * a; return this; } fromArray(a) { this.x = a[0]; this.y = a[1]; this.z = a[2]; return this; } add(v) { this.x += v.x; this.y += v.y; this.z += v.z; return this; }
    sub(v) { this.x -= v.x; this.y -= v.y; this.z -= v.z; return this; } multiplyScalar(s) { this.x *= s; this.y *= s; this.z *= s; return this; }
    addScaledVector(v, s) { this.x += v.x * s; this.y += v.y * s; this.z += v.z * s; return this; } dot(v) { return this.x * v.x + this.y * v.y + this.z * v.z; }
    length() { return Math.hypot(this.x, this.y, this.z); } normalize() { return this.multiplyScalar(1 / (this.length() || 1)); }
    cross(v) { const { x, y, z } = this; this.x = y * v.z - z * v.y; this.y = z * v.x - x * v.z; this.z = x * v.y - y * v.x; return this; } }
  class Quat { constructor() { this.x = 0; this.y = 0; this.z = 0; this.w = 1; } setFromEuler(e) { const c1 = Math.cos(e.x / 2), c2 = Math.cos(e.y / 2), c3 = Math.cos(e.z / 2), s1 = Math.sin(e.x / 2), s2 = Math.sin(e.y / 2), s3 = Math.sin(e.z / 2); this.x = s1 * c2 * c3 + c1 * s2 * s3; this.y = c1 * s2 * c3 - s1 * c2 * s3; this.z = c1 * c2 * s3 + s1 * s2 * c3; this.w = c1 * c2 * c3 - s1 * s2 * s3; return this; } setFromAxisAngle(a, t) { const h = t / 2, s = Math.sin(h); this.x = a.x * s; this.y = a.y * s; this.z = a.z * s; this.w = Math.cos(h); return this; } }
  class M4 { constructor() { this.elements = [1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1]; }
    clone() { const m = new M4(); m.elements = this.elements.slice(); return m; }
    compose(p, q, s) { const e = this.elements, { x, y, z, w } = q, x2 = x + x, y2 = y + y, z2 = z + z, xx = x * x2, xy = x * y2, xz = x * z2, yy = y * y2, yz = y * z2, zz = z * z2, wx = w * x2, wy = w * y2, wz = w * z2;
      e[0] = (1 - (yy + zz)) * s.x; e[1] = (xy + wz) * s.x; e[2] = (xz - wy) * s.x; e[3] = 0; e[4] = (xy - wz) * s.y; e[5] = (1 - (xx + zz)) * s.y; e[6] = (yz + wx) * s.y; e[7] = 0;
      e[8] = (xz + wy) * s.z; e[9] = (yz - wx) * s.z; e[10] = (1 - (xx + yy)) * s.z; e[11] = 0; e[12] = p.x; e[13] = p.y; e[14] = p.z; e[15] = 1; return this; } }
  class Color { constructor(h) { this.r = 1; this.g = 1; this.b = 1; if (h !== undefined) this.setHex(h); }
    setHex(h) { this.r = (h >> 16 & 255) / 255; this.g = (h >> 8 & 255) / 255; this.b = (h & 255) / 255; return this; }
    getHex() { return (Math.round(this.r * 255) << 16) | (Math.round(this.g * 255) << 8) | Math.round(this.b * 255); }
    setRGB(r, g, b) { this.r = r; this.g = g; this.b = b; return this; } copy(c) { return this.setRGB(c.r, c.g, c.b); } clone() { return new Color().copy(this); }
    lerp(c, a) { this.r += (c.r - this.r) * a; this.g += (c.g - this.g) * a; this.b += (c.b - this.b) * a; return this; }
    lerpColors(a, b, t) { this.r = a.r + (b.r - a.r) * t; this.g = a.g + (b.g - a.g) * t; this.b = a.b + (b.b - a.b) * t; return this; }
    multiplyScalar(s) { this.r *= s; this.g *= s; this.b *= s; return this; }
    setHSL(h, s, l) { h = ((h % 1) + 1) % 1; s = Math.max(0, Math.min(1, s)); l = Math.max(0, Math.min(1, l));
      const f = (p, q, t) => { if (t < 0) t += 1; if (t > 1) t -= 1; if (t < 1 / 6) return q + (p - q) * 6 * t; if (t < .5) return p; if (t < 2 / 3) return q + (p - q) * 6 * (2 / 3 - t); return q; };
      if (s === 0) { this.r = this.g = this.b = l; } else { const p = l <= .5 ? l * (1 + s) : l + s - l * s, q = 2 * l - p; this.r = f(p, q, h + 1 / 3); this.g = f(p, q, h); this.b = f(p, q, h - 1 / 3); } return this; }
    getHSL(o) { const { r, g, b } = this, mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2; let h = 0, s = 0;
      if (mx !== mn) { const d = mx - mn; s = l <= .5 ? d / (mx + mn) : d / (2 - mx - mn); h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; h /= 6; } o.h = h; o.s = s; o.l = l; return o; }
    offsetHSL(h, s, l) { const o = {}; this.getHSL(o); return this.setHSL(o.h + h, o.s + s, o.l + l); } }
  class Obj { constructor() { this.position = new V3(); this.rotation = { x: 0, y: 0, z: 0, set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; } }; this.scale = new V3(1, 1, 1);
      this.matrix = new M4(); this.children = []; this.visible = true; this.castShadow = false; this.receiveShadow = false; }
    add(...c) { c.forEach(x => { x.parent = this; this.children.push(x); }); return this; } remove(c) { this.children = this.children.filter(x => x !== c); c.parent = null; return this; }
    lookAt(x, y, z) { this._look = [x, y, z]; }
    updateMatrix() { const { x, y, z } = this.rotation, a = Math.cos(x), b = Math.sin(x), c = Math.cos(y), d = Math.sin(y), e = Math.cos(z), f = Math.sin(z), ae = a * e, af = a * f, be = b * e, bf = b * f, te = this.matrix.elements, s = this.scale;
      te[0] = c * e * s.x; te[1] = (af + be * d) * s.x; te[2] = (bf - ae * d) * s.x; te[3] = 0; te[4] = -c * f * s.y; te[5] = (ae - bf * d) * s.y; te[6] = (be + af * d) * s.y; te[7] = 0;
      te[8] = d * s.z; te[9] = -b * c * s.z; te[10] = a * c * s.z; te[11] = 0; te[12] = this.position.x; te[13] = this.position.y; te[14] = this.position.z; te[15] = 1; } }
  class Geo { constructor(p) { this.attributes = { position: { count: 0, array: new Float32Array(0), getX: () => 0, getY: () => 0, getZ: () => 0, setXYZ() {}, setY() {}, needsUpdate: false }, normal: { count: 0, array: new Float32Array(0), needsUpdate: false } }; this.userData = {}; this.params = p || null; this.t = [0, 0, 0]; this.boundingSphere = null; }
    translate(x, y, z) { this.t[0] += x; this.t[1] += y; this.t[2] += z; return this; } rotateX() { return this; } rotateY() { return this; } scale() { return this; }
    clone() { const g = Object.create(Object.getPrototypeOf(this)); Object.assign(g, this); g.userData = { ...this.userData }; g.t = this.t.slice(); return g; }
    toNonIndexed() { const g = new Geo(); g.attributes = { position: { count: 0, array: new Float32Array(0) }, normal: { array: new Float32Array(0) } }; return g; }
    computeVertexNormals() {} dispose() {} applyMatrix4() { return this; } setAttribute(n, a) { this.attributes[n] = a; return this; } setIndex() { return this; } }
  const geoOf = (type, names) => class extends Geo { constructor(...a) { super({ type }); this.index = { array: new Uint16Array(0) }; names.forEach((n, i) => { this.params[n] = a[i]; }); } };
  class Plane extends Geo { constructor(w, h, sx, sy) { super({ type: 'Plane' }); const n = (sx + 1) * (sy + 1), arr = new Float32Array(n * 3); this.attributes.position = { count: n, array: arr, setY(k, v) { arr[k * 3 + 1] = v; }, getX: (k) => -w / 2 + (k % (sx + 1)) * w / sx, getZ: (k) => -h / 2 + Math.floor(k / (sx + 1)) * h / sy, getY: (k) => arr[k * 3 + 1] }; } }
  // Sphere with an empty position attribute: code that deforms sphere vertices in place (ellG) loops zero times, and _okG-guarded code keeps skipping, as before. Visual only, never hashed.
  class Sph extends Geo { constructor(r, w, h) { super({ type: 'Sphere' }); this.index = { array: new Uint16Array(0) }; this.params.r = r; this.params.w = w; this.params.h = h;
      this.attributes.position = { count: 0, array: new Float32Array(0), getX: () => 0, getY: () => 0, getZ: () => 0, setXYZ() {}, setY() {}, needsUpdate: false }; } }
  class Attr { constructor(arr, n) { this.array = arr; this.count = arr.length / n; this.needsUpdate = false; } }
  class Mat { constructor(o) { Object.assign(this, o || {}); if (o && o.color !== undefined) this.color = new Color(o.color); } }
  class Mesh extends Obj { constructor(g, m) { super(); this.geometry = g; this.material = m; } }
  class Inst extends Mesh { constructor(g, m, n) { super(g, m); this.count = n; this.instanceMatrix = { array: new Float32Array(n * 16), needsUpdate: false };
      this.setMatrixAt = (i, mt) => { for (let k = 0; k < 16; k++) this.instanceMatrix.array[i * 16 + k] = mt.elements[k]; };
      this.setColorAt = (i, c) => { if (!this.instanceColor) this.instanceColor = { array: new Float32Array(n * 3), needsUpdate: false }; this.instanceColor.array.set([c.r, c.g, c.b], i * 3); }; } }
  class Box3 { constructor() { this.min = new V3(1e9, 1e9, 1e9); this.max = new V3(-1e9, -1e9, -1e9); }
    expandByPoint(p) { for (const k of 'xyz') { this.min[k] = Math.min(this.min[k], p[k]); this.max[k] = Math.max(this.max[k], p[k]); } return this; }
    expandByScalar(s) { for (const k of 'xyz') { this.min[k] -= s; this.max[k] += s; } return this; }
    getBoundingSphere(sp) { sp.center.set((this.min.x + this.max.x) / 2, (this.min.y + this.max.y) / 2, (this.min.z + this.max.z) / 2); sp.radius = Math.hypot(this.max.x - this.min.x, this.max.y - this.min.y, this.max.z - this.min.z) / 2; return sp; } }
  class Sphere { constructor() { this.center = new V3(); this.radius = 0; } }
  class Light extends Obj { constructor(c, i) { super(); this.color = new Color(c); this.intensity = i; this.target = new Obj(); this.shadow = { mapSize: { set() {} }, camera: {} }; } }
  class Cam extends Obj { constructor() { super(); this.aspect = 1; } updateProjectionMatrix() {} }
  class Renderer { constructor() { this.shadowMap = {}; this.renders = 0; this.capabilities = { getMaxAnisotropy: () => 4 }; } setPixelRatio() {} setSize() {} render() { this.renders++; } }
  class Clock { constructor() { this.elapsedTime = 0; } getDelta() { this.elapsedTime += DT; return DT; } }
  class Scene extends Obj { constructor() { super(); } }
  class Euler { constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; } set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; } }
  const T = { Euler, Vector3: V3, Quaternion: Quat, Matrix4: M4, Color, Object3D: Obj, Group: Obj, Mesh, InstancedMesh: Inst, Box3, Sphere, Scene, Clock, WebGLRenderer: Renderer, PerspectiveCamera: Cam,
    HemisphereLight: class extends Light { constructor(...a) { super(...a); this.groundColor = new Color(a[1]); } }, DirectionalLight: Light, Fog: class { constructor(c, n, f) { this.color = new Color(c); this.near = n; this.far = f; } },
    BoxGeometry: geoOf('Box', ['w', 'h', 'd']), ConeGeometry: geoOf('Cone', ['r', 'h', 's']), CylinderGeometry: geoOf('Cyl', ['a', 'b', 'h', 's']), SphereGeometry: Sph, IcosahedronGeometry: geoOf('Ico', ['r', 'd']),
    PlaneGeometry: Plane, BufferGeometry: Geo, BufferAttribute: Attr, Float32BufferAttribute: Attr,
    MeshLambertMaterial: Mat, MeshBasicMaterial: Mat, ShaderMaterial: Mat, UniformsUtils: { merge: (a) => Object.assign({}, ...a) }, UniformsLib: { fog: {} }, BackSide: 1, DoubleSide: 2 };
  return new Proxy(T, { get: (t, k) => (k in t ? t[k] : class { constructor() { return perm(); } }) });
}

// eps>0: simulate a different engine's libm by nudging sin/cos/hypot results by a relative error (same input -> same output)
const perturbPrelude = (eps) => `(()=>{const E=${eps},s=Math.sin,c=Math.cos,h=Math.hypot,sg=x=>(Math.imul(Math.floor(x*1024)|0,2654435761)>>>31)?E:-E;
Math.sin=x=>s(x)*(1+sg(x));Math.cos=x=>c(x)*(1+sg(x)*.7);Math.hypot=(a,b)=>h(a,b)*(1+sg(a+b*.37));})();`;

export function load(htmlPath, { perturb = 0, search = '', dt = 1 / 60 } = {}) {
  const { script } = readScript(htmlPath);
  const els = {}, body = { children: [], appendChild(c) { this.children.push(c); return c; } };
  let pn = 0;
  const sb = {
    THREE: makeThree(dt), console, setTimeout, clearTimeout, URLSearchParams,
    document: new Proxy({ getElementById: (id) => els[id] || (els[id] = perm({ style: {} })), createElement: () => perm({ style: {}, children: [], appendChild(c) { this.children.push(c); } }), body }, { get: (t, k) => (k in t ? t[k] : () => perm({ style: {}, children: [], appendChild() {}, classList: { add() {}, remove() {} } })) }),
    addEventListener() {}, requestAnimationFrame() {}, innerWidth: 800, innerHeight: 600, devicePixelRatio: 1,
    navigator: { userAgent: 'node-harness', maxTouchPoints: 0 }, location: { search }, performance: { now: () => (pn += 16.67) },
  };
  sb.window = sb;
  const ctx = vm.createContext(sb);
  if (perturb) vm.runInContext(perturbPrelude(perturb), ctx);
  vm.runInContext(script, ctx, { filename: htmlPath });
  return { ctx, sb, body, run: (code) => vm.runInContext(code, ctx), frames(n) { for (let i = 0; i < n; i++) vm.runInContext('tick()', ctx); } };
}

// State fingerprints used by the differential tests (valid on both the original and the modified file)
export const GEN_FP = `JSON.stringify({sd,GH:Array.from(GH),trees,gr:gr.length,rk,ft,bsh,fl,pm,rd,cr2,bt2,bsh2,yam,bao,mil,kr,kc,AB,TR,PL,B:B.map(b=>[b.t,b.g.position.x,b.g.position.y,b.g.position.z,b.ld?B.indexOf(b.ld):-1])})`;
export const RUN_FP = `JSON.stringify({sd,P:{x:P.x,y:P.y,z:P.z,yaw:P.yaw,pitch:P.pitch,face:P.face,ph:P.ph,vy:P.vy,on:P.on},tod:_tod,sa:_sa,fog:[scene.fog.near,scene.fog.far,scene.fog.color.getHex()],cam:[cam.position.x,cam.position.y,cam.position.z,cam._look],me:[me.position.x,me.position.y,me.position.z,me.rotation.y,me.visible],limbs:[legs[0].rotation.x,legs[1].rotation.x,arms[0].rotation.x,arms[1].rotation.x],QL,pr:_pr,B:B.map(b=>[b.g.position.x,b.g.position.y,b.g.position.z,b.g.rotation.y,b.wait,b.tx,b.tz,b.ph])})`;
export const TREE_FP = `(function f(o){return{k:o.geometry?[o.geometry.params,o.geometry.t,o.material.color.getHex()]:null,p:[o.position.x,o.position.y,o.position.z],r:[o.rotation.x,o.rotation.y,o.rotation.z],c:!!o.castShadow,ch:o.children.map(f)}})`;
