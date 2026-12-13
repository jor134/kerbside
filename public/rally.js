/* PitSide desert rally: a point-to-point stage over one giant field of dunes, with numbered waypoint gates to pass in
   order, raced in a rally car, a rally truck, a buggy or a rally bike. Also the desert bivouac dressing for the garage.
   For now only on a headset that has it switched on: type dev:desert on the room keyboard (dev:desert off to switch it off).
   Used by index.html (the stage's ground, sky and gates, as the 'desert' circuit's model), drive.js (the vehicles, their
   handling, the stage rules) and garage.js (the desert look).
   Models (public/models/desert, see LICENSE.md there): tools/rally_vehicle.py and tools/rally_dunes.py. */
(function () {
'use strict';
const KB = window.KB, THREE = KB.THREE;
const V = '3';
const log = m => window.KBLog && KBLog('rally: ' + m);
const R = {};

/* ---------------- Switch and choices ---------------- */
const get = k => { try { return localStorage.getItem(k) || ''; } catch (e) { return ''; } };
const put = (k, v) => { try { localStorage.setItem(k, v); } catch (e) { } };
R.on = () => get('ps_desert') === '1';
R.toggle = () => { const on = !R.on(); put('ps_desert', on ? '1' : ''); return on; };
R.KEY = 'desert';
R.isKey = k => String(k) === R.KEY;
R.SESSION = { circuit_key: R.KEY, circuit_short_name: 'Desert rally stage', location: 'Desert', country_name: 'Desert', desert: true };

/* ---------------- Vehicles ---------------- */
// Handling on sand: no downforce, so grip and braking stay the same at any speed. eng/drag give the top speed.
function phys(o) {
  const pow = o.acc * 16, c2 = Math.max(1e-5, (pow / o.top - 0.25) / (o.top * o.top));
  return { top: o.top, wb: o.wb, eng: v => Math.min(o.acc, pow / Math.max(v, 4)), drag: v => c2 * v * v + 0.25, brk: () => o.brk, lat: () => o.lat, steerMax: v => o.steer / (1 + v / 16) };
}
// eye: where the driver's eyes are (car's own frame: nose +z, left +x, ground y = 0); wheel: the steering wheel's centre
const VEH = {
  car: { name: 'Rally car', file: 'car', lod: 'car.lod', len: 4.6, w: 2.2, h: 1.9, eye: { x: 0.38, y: 1.42, z: 0.05 }, wheel: { y: 1.08, z: 0.5, tilt: 0.75 },
    ph: phys({ top: 48, acc: 6.5, lat: 8.5, brk: 8.5, steer: 0.55, wb: 2.9 }) },
  truck: { name: 'Rally truck', file: 'truck', lod: 'truck.lod', len: 7.5, w: 2.6, h: 3.5, eye: { x: 0.55, y: 2.95, z: 0.3 }, wheel: { y: 2.45, z: 0.78, tilt: 1.0 },
    ph: phys({ top: 42, acc: 4.2, lat: 6.5, brk: 6.5, steer: 0.45, wb: 4.2 }) },
  buggy: { name: 'Buggy', file: 'buggy', lod: 'buggy.lod', len: 3.6, w: 1.6, h: 1.4, eye: { x: 0.32, y: 1.1, z: -0.35 }, wheel: { y: 0.8, z: 0.1, tilt: 0.6 },
    ph: phys({ top: 45, acc: 7, lat: 9, brk: 9, steer: 0.6, wb: 2.6 }) },
  bike: { name: 'Rally bike', file: 'bike', lod: 'bike', len: 2.2, w: 0.9, h: 1.4, eye: { x: 0, y: 1.58, z: -0.22 }, bars: { y: 1.2, z: 0.3, w: 0.3 }, seat: 0.95, rider: true,
    ph: phys({ top: 46, acc: 7.5, lat: 8, brk: 8, steer: 0.6, wb: 1.5 }) }
};
R.VEH = VEH;
R.KINDS = ['car', 'truck', 'buggy', 'bike'];
R.veh = () => VEH[get('ps_rallyVeh')] ? get('ps_rallyVeh') : 'car';
R.setVeh = k => { if (VEH[k]) put('ps_rallyVeh', k); };
R.spec = k => VEH[k] || VEH.car;

const cache = {}, loaded = {};
function loadGLB(name) {
  if (!cache[name]) cache[name] = fetch(`models/desert/${name}.glb?v=${V}`).then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.arrayBuffer(); }).then(parseVehicle).then(m => (loaded[name] = m))
    .catch(e => { log(name + ': ' + e.message); delete cache[name]; throw e; });
  return cache[name];
}
// Each frame: wheels turned by the distance travelled, the front ones steered; the body up or down on its suspension
R.animate = (g, dist, steer, sus) => {
  const W = g.userData.rwheels; if (!W) return;
  for (const w of W) { w.rotation.x = dist / Math.max(0.2, w.userData.r); w.rotation.y = w.userData.front ? steer : 0; }
  g.userData.body.position.y = sus || 0;
};
R.preload = kinds => Promise.all([].concat(kinds || R.KINDS).flatMap(k => [loadGLB(R.spec(k).file), loadGLB(R.spec(k).lod)]).map(p => p.catch(() => null)));
async function parseVehicle(buf) {
  const dv = new DataView(buf), jl = dv.getUint32(12, true), j = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 20, jl))), bin = 20 + jl + 8;
  const view = i => { const v = j.bufferViews[i]; return buf.slice(bin + (v.byteOffset || 0), bin + (v.byteOffset || 0) + v.byteLength); };
  const read = i => { const a = j.accessors[i], n = a.count * { SCALAR: 1, VEC2: 2, VEC3: 3 }[a.type];
    const T = { 5126: Float32Array, 5125: Uint32Array, 5123: Uint16Array }[a.componentType]; return new T(view(a.bufferView), 0, n); };
  const texs = await Promise.all((j.images || []).map(async im => {
    const url = URL.createObjectURL(new Blob([view(im.bufferView)], { type: im.mimeType }));
    const img = new Image(); img.src = url; await img.decode(); URL.revokeObjectURL(url);
    const t = new THREE.Texture(img); t.flipY = false; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 4; t.needsUpdate = true; return t;
  }));
  const mats = j.materials.map(md => {
    const pbr = md.pbrMetallicRoughness || {}, f = pbr.baseColorFactor || [1, 1, 1, 1], ti = pbr.baseColorTexture;
    // windows see-through whatever the source says; anything else with see-through bits is cut out, not blended (blended
    // parts drawn in the wrong order left holes in the bodywork)
    const glass = /glass|vidrio|windscreen|window|optic/i.test(md.name) || (md.alphaMode === 'BLEND' && f[3] < 0.5);
    const film = !glass && /translucent|decal|dirt|dust/i.test(md.name); // a thin see-through layer (dust on the truck): blended, never cut out
    const m = KBMat({ color: new THREE.Color(f[0], f[1], f[2]), map: ti ? texs[j.textures[ti.index].source] : null, side: THREE.DoubleSide }, glass ? 'glass' : /body|livery|Material\.00[12]/i.test(md.name) ? 'paint' : 'satin');
    if (glass) { m.transparent = true; m.depthWrite = false; m.opacity = Math.min(0.35, Math.max(0.22, f[3])); m.alphaMap = null; if (m.map) { m.map = null; m.color.setRGB(0.55, 0.62, 0.66); } } // the truck's glass texture was a dark, solid tint: plain light glass instead
    else if (film) { m.transparent = true; m.depthWrite = false; m.opacity = f[3]; }
    else if (md.alphaMode === 'BLEND' || md.alphaMode === 'MASK') m.alphaTest = md.alphaCutoff || 0.5;
    return m;
  });
  const parts = j.nodes.map(nd => {
    const p = j.meshes[nd.mesh].primitives[0], geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(read(p.attributes.POSITION), 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(read(p.attributes.NORMAL), 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(read(p.attributes.TEXCOORD_0), 2));
    geo.setIndex(new THREE.BufferAttribute(read(p.indices), 1)); geo.computeBoundingSphere();
    return { geo, mat: mats[p.material], transparent: mats[p.material].transparent, wheel: (nd.extras || {}).wheel || null };
  });
  return { parts, credit: (j.asset.extras || {}).credit || '' };
}
const standInGeo = new THREE.BoxGeometry(1, 1, 1);
const standInMat = new THREE.MeshLambertMaterial({ color: 0x8a8f94 });
function setLayer(o, layer) { if (layer == null) return; o.traverse(c => c.layers.set(layer)); }
// A vehicle: a stand-in box straight away, the model as soon as it has loaded. lod: the lighter copy (other people's).
R.vehicle = (kind, lod, color, layer) => {
  const S = R.spec(kind), g = new THREE.Group(); g.userData.rally = kind in VEH ? kind : 'car';
  // the body (and rider) in one group that rides on its suspension; each road wheel in its own, at its hub, to spin and steer
  const fill = m => {
    const body = new THREE.Group(); g.add(body); g.userData.body = body; g.userData.rwheels = [];
    for (const p of m.parts) {
      const o = new THREE.Mesh(p.geo, p.mat); if (p.transparent) o.renderOrder = 2;
      if (p.wheel) { const w = new THREE.Group(); w.position.fromArray(p.wheel.c); w.add(o); g.add(w); w.userData = p.wheel; w.rotation.order = 'YXZ'; g.userData.rwheels.push(w); }
      else body.add(o);
    }
    if (S.rider) addRider(body, S, color, g);
    setLayer(g, layer); g.userData.ready = true;
  };
  const name = lod ? S.lod : S.file;
  if (loaded[name]) { fill(loaded[name]); return g; } // already here: built now (so a clone of it is complete too)
  const box = new THREE.Mesh(standInGeo, standInMat); box.scale.set(S.w * 0.9, S.h * 0.7, S.len * 0.95); box.position.y = S.h * 0.4; g.add(box);
  setLayer(g, layer);
  loadGLB(name).then(m => { g.remove(box); fill(m); }).catch(() => {});
  return g;
};
// The bike's rider: the racing-driver avatar (driver.js) sat on it, hands on the bars
function addRider(g, S, color, root) {
  const go = () => {
    if (!window.KBDriver || !KBDriver.ready()) return false;
    const d = KBDriver.make(color || '#D2342B'); g.add(d.g); d.g.traverse(o => { o.frustumCulled = false; });
    const eye = new THREE.Vector3(S.eye.x, S.eye.y - 0.06, S.eye.z - 0.05), q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), 0.25);
    q.premultiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI)); // the model faces -z; the bike +z
    KBDriver.pose(d, { eye, headQ: q, fwd: new THREE.Vector3(0, 0, 1), floorY: 0.35, seated: { y: S.seat }, hands: [new THREE.Vector3(S.bars.w, S.bars.y, S.bars.z), new THREE.Vector3(-S.bars.w, S.bars.y, S.bars.z)] });
    (root || g).userData.rider = d.g; if (g.children[0]) d.g.traverse(o => o.layers.mask = g.children[0].layers.mask);
    return true;
  };
  if (go()) return;
  window.KBLoadDriver && KBLoadDriver();
  let n = 0; const t = setInterval(() => { if (go() || ++n > 60) clearInterval(t); }, 500);
}

/* ---------------- Dunes ---------------- */
let dunesP = null;
R.loadDunes = () => dunesP || (dunesP = fetch(`models/desert/dunes.bin?v=${V}`).then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.arrayBuffer(); }).then(buf => {
  const dv = new DataView(buf), n = dv.getInt32(0, true), size = dv.getFloat32(4, true), amp = dv.getFloat32(8, true), q = new Uint16Array(buf, 16, n * n);
  const H = new Float32Array(n * n); for (let i = 0; i < n * n; i++) H[i] = q[i] / 65535 * amp;
  let e = 0; for (let i = 0; i < n; i++) e += H[i] + H[(n - 1) * n + i] + H[i * n] + H[i * n + n - 1]; e /= 4 * n;
  const cell = size / (n - 1), half = size / 2;
  // height at (x, z) in the field's own metres (centre 0, 0); off the field, its edge's level plain
  const at = (x, z) => {
    let fx = (x + half) / cell, fz = (z + half) / cell;
    if (fx < 0 || fz < 0 || fx > n - 1 || fz > n - 1) { const out = Math.max(-fx, -fz, fx - (n - 1), fz - (n - 1)); fx = Math.max(0, Math.min(n - 1, fx)); fz = Math.max(0, Math.min(n - 1, fz)); const k = Math.min(1, out / 8); return at2(fx, fz) * (1 - k) + e * k; }
    return at2(fx, fz);
  };
  const at2 = (fx, fz) => {
    const i = Math.min(n - 2, Math.floor(fx)), k = Math.min(n - 2, Math.floor(fz)), u = fx - i, v = fz - k, a = H[k * n + i], b = H[k * n + i + 1], c = H[(k + 1) * n + i], d = H[(k + 1) * n + i + 1];
    return (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v;
  };
  let lo = Infinity; for (let i = 0; i < n * n; i++) lo = Math.min(lo, H[i]);
  return { n, size, amp, H, at, edge: e, cell, min: lo };
}).catch(e => { dunesP = null; throw e; }));

/* ---------------- The stage ---------------- */
// Waypoints across the dune field (4 km square, centre 0, 0; drawn on a 512 px map of it), start south-west, finish
// north-east. The loop is closed by a return leg well outside the dunes, which nobody drives.
const P2M = p => p / 512 * 4000 - 2000;
const WP = [[40, 490], [70, 440], [130, 400], [150, 330], [110, 250], [170, 170], [260, 120], [330, 190], [300, 280], [380, 340], [440, 270], [420, 160], [470, 60], [490, 25]].map(([x, y]) => [P2M(x), P2M(y)]);
const RETURN = [[2500, -2300], [2750, 0], [2600, 2600], [0, 2800], [-2200, 2650], [-2100, 2150]];
const GATES = [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]; // waypoint numbers 1..11 at these points; the last point is the finish
const GATE_W = 28; // pass within this many metres of the route at each gate
R.GATE_W = GATE_W;
function spline(pts, step) { // centripetal Catmull-Rom through open points, every `step` metres
  const out = [], P = [pts[0], ...pts, pts[pts.length - 1]];
  for (let i = 1; i < P.length - 2; i++) {
    const p0 = P[i - 1], p1 = P[i], p2 = P[i + 1], p3 = P[i + 2], n = Math.max(2, Math.round(Math.hypot(p2[0] - p1[0], p2[1] - p1[1]) / step));
    for (let k = 0; k < n; k++) {
      const t = k / n, t2 = t * t, t3 = t2 * t;
      const f = (a, b, c, d) => 0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
      out.push([f(p0[0], p1[0], p2[0], p3[0]), f(p0[1], p1[1], p2[1], p3[1])]);
    }
  }
  out.push(pts[pts.length - 1]); return out;
}
R.makeTrack = async () => {
  const D = await R.loadDunes();
  const stage = spline(WP, 10), back = spline([WP[WP.length - 1], ...RETURN], 25).slice(1);
  const raw = stage.concat(back).map(([x, z]) => ({ x, y: -z, z: D.at(x, z) }));
  const tr = new KB.Track(raw, R.KEY, { cx: 0, cy: 0 }); // local x = x, local z = z
  const y0 = tr.minz;
  for (const p of tr.pts) p.y = D.at(p.x, p.z) - y0;
  Object.assign(tr, { open: true, synthetic: true, rally: true, dunes: D, y0, hAt: (x, z) => D.at(x, z) - y0 });
  const v = new THREE.Vector3();
  const gates = GATES.map((k, i) => ({ s: tr.project(v.set(WP[k][0], 0, WP[k][1]), -1).s, n: i + 1, w: GATE_W }));
  const len = tr.project(v.set(...[WP[WP.length - 1][0], 0, WP[WP.length - 1][1]]), -1).s;
  tr.stage = { gates, len };
  log(`stage ${(len / 1000).toFixed(1)} km, ${gates.length} waypoints (loop ${Math.round(tr.length)} m)`);
  return tr;
};
R.sessionFor = () => R.SESSION;

/* ---------------- The stage's world: dunes, route, gates, bivouac ---------------- */
const loader = new THREE.TextureLoader();
let sandT = null;
function sandTex() {
  if (sandT) return sandT;
  const t = loader.load(`models/desert/sand.jpg?v=${V}`), n = loader.load(`models/desert/sandn.jpg?v=${V}`);
  for (const x of [t, n]) { x.wrapS = x.wrapT = THREE.RepeatWrapping; x.anisotropy = 8; }
  return (sandT = { t, n });
}
const SAND = new THREE.Color(0xd8b27a);
// One terrain sheet: n x n points over `size` metres, heights from hFn(x, z) (already in the world's frame)
function terrainMesh(hFn, x0, z0, size, n, tile, shade, skip) { // skip(x, z): leave out the cell centred here
  const pos = new Float32Array(n * n * 3), uv = new Float32Array(n * n * 2), col = new Float32Array(n * n * 3), step = size / (n - 1);
  for (let k = 0; k < n; k++) for (let i = 0; i < n; i++) {
    const v = k * n + i, x = x0 + i * step, z = z0 + k * step, y = hFn(x, z);
    pos[v * 3] = x; pos[v * 3 + 1] = y; pos[v * 3 + 2] = z; uv[v * 2] = x / tile; uv[v * 2 + 1] = z / tile;
  }
  const idx = new (n * n > 65535 ? Uint32Array : Uint16Array)((n - 1) * (n - 1) * 6); let o = 0;
  for (let k = 0; k < n - 1; k++) for (let i = 0; i < n - 1; i++) {
    if (skip && skip(x0 + (i + 0.5) * step, z0 + (k + 0.5) * step)) continue;
    const a = k * n + i, b = a + 1, c = a + n, d = c + 1; idx[o++] = a; idx[o++] = c; idx[o++] = b; idx[o++] = b; idx[o++] = c; idx[o++] = d; }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3)); geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); geo.setIndex(new THREE.BufferAttribute(idx.subarray(0, o), 1));
  geo.computeVertexNormals();
  // shade: sun-facing slopes lighter, lee slopes and hollows a warmer, deeper tone (reads as dune shapes from far off)
  const nr = geo.attributes.normal.array, sun = new THREE.Vector3(0.45, 0.8, 0.4).normalize();
  for (let v = 0; v < n * n; v++) {
    const l = nr[v * 3] * sun.x + nr[v * 3 + 1] * sun.y + nr[v * 3 + 2] * sun.z, k = shade ? 0.78 + 0.3 * Math.max(0, l) : 1;
    col[v * 3] = k; col[v * 3 + 1] = k * 0.97; col[v * 3 + 2] = k * 0.92;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  const T = sandTex(), mat = KBMat({ map: T.t, normalMap: T.n, normalScale: new THREE.Vector2(0.6, 0.6), vertexColors: true, color: 0xffffff }, 'matte');
  const m = new THREE.Mesh(geo, mat); m.name = 'dunes'; return m;
}
function canvasTex(w, h, draw) { const cv = document.createElement('canvas'); cv.width = w; cv.height = h; draw(cv.getContext('2d'), w, h); const t = new THREE.CanvasTexture(cv); t.anisotropy = 4; return t; }
const RED = 0xd2342b;
function banner(text, bg, fg) { // one tile of the banner (8:1); it repeats along the beam
  return canvasTex(1024, 128, (c, W, H) => {
    c.fillStyle = bg; c.fillRect(0, 0, W, H);
    c.fillStyle = fg; c.font = `800 ${Math.round(H * 0.62)}px "Barlow Condensed", Arial, sans-serif`; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.fillText(text, W / 2, H / 2 + H * 0.04, W * 0.94);
  });
}
const mats = {};
const mat = (k, f) => mats[k] || (mats[k] = f());
// An inflatable arch over the route: two fat pillars and a banner between them
function arch(group, A, B, text, color) {
  const red = mat('red', () => KBMat({ color: color || RED }, 'plastic')), white = mat('white', () => KBMat({ color: 0xf2f0ea }, 'plastic'));
  const H = 8, r = 0.85;
  for (const p of [A, B]) {
    const c = new THREE.Mesh(new THREE.CylinderGeometry(r, r * 1.15, H, 14), red); c.position.set(p.x, p.y + H / 2 - 0.3, p.z); group.add(c);
    const band = new THREE.Mesh(new THREE.CylinderGeometry(r * 1.02, r * 1.02, 0.6, 14), white); band.position.set(p.x, p.y + H * 0.62, p.z); group.add(band);
    const top = new THREE.Mesh(new THREE.SphereGeometry(r, 12, 8), red); top.position.set(p.x, p.y + H - 0.3, p.z); group.add(top);
  }
  const a = new THREE.Vector3(A.x, A.y + H - 1.3, A.z), b = new THREE.Vector3(B.x, B.y + H - 1.3, B.z), mid = a.clone().add(b).multiplyScalar(0.5), len = a.distanceTo(b);
  const tex = banner(text, '#d2342b', '#f7f5ef'); tex.wrapS = THREE.RepeatWrapping; tex.repeat.set(Math.max(1, Math.round(len / 19.2)), 1);
  const face = new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide });
  const beam = new THREE.Mesh(new THREE.BoxGeometry(len, 2.4, 0.5), [red, red, red, red, face, face]);
  beam.position.copy(mid); beam.lookAt(b); beam.rotateY(Math.PI / 2); group.add(beam);
  return beam;
}
// Bivouac tent: a ridge tent in canvas with a coloured fly
function tent(group, x, y, z, ry, s, colA, colB) {
  const g = new THREE.Group(); g.position.set(x, y, z); g.rotation.y = ry; g.scale.setScalar(s || 1);
  const shape = new THREE.Shape(); shape.moveTo(-2, 0); shape.lineTo(0, 2.3); shape.lineTo(2, 0); shape.lineTo(-2, 0);
  const geo = new THREE.ExtrudeGeometry(shape, { depth: 4.5, bevelEnabled: false }); geo.translate(0, 0, -2.25);
  g.add(new THREE.Mesh(geo, mat('canvas' + colA, () => KBMat({ color: colA || 0xe8dcc2 }, 'matte'))));
  const fly = new THREE.Mesh(new THREE.BoxGeometry(0.25, 0.08, 4.8), mat('fly' + colB, () => KBMat({ color: colB || RED }, 'plastic'))); fly.position.y = 2.33; g.add(fly);
  group.add(g); return g;
}
function flagPole(group, x, y, z, color) {
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 5, 6), mat('pole', () => KBMat({ color: 0xcfd3d6 }, 'metal'))); pole.position.set(x, y + 2.5, z); group.add(pole);
  const f = new THREE.Mesh(new THREE.PlaneGeometry(1.3, 2.6), mat('flag' + color, () => KBMat({ color, side: THREE.DoubleSide }, 'matte'))); f.position.set(x + 0.68, y + 3.6, z); group.add(f);
}
R.world = async tr => {
  const D = tr.dunes || await R.loadDunes(), y0 = tr.y0, g = new THREE.Group(); g.name = 'desert';
  await Promise.all(['truck.lod', 'buggy.lod', 'car.lod'].map(n => loadGLB(n).catch(() => null))); // the parked ones, whole before the world is copied
  const h = (x, z) => D.at(x, z) - y0;
  // the dune field, and lower-detail sand out to the horizon, with a hole where the field is (a layer under the field
  // showed through the deep hollows); its inner edge meets the field's own edge
  g.add(terrainMesh(h, -D.size / 2, -D.size / 2, D.size, D.n, 24, true));
  const far = 24000, edge = D.edge - y0, half = D.size / 2;
  g.add(terrainMesh((x, z) => {
    const out = Math.max(Math.abs(x), Math.abs(z)) - half;
    if (out < 1) return h(Math.max(-half, Math.min(half, x)), Math.max(-half, Math.min(half, z)));
    const k = Math.min(1, out / 900), n = Math.sin(x * 0.0021 + Math.cos(z * 0.0013) * 2) * Math.cos(z * 0.0017 + Math.sin(x * 0.0009)) * 40 + Math.sin(x * 0.006 + z * 0.004) * 8;
    return edge - 0.4 + Math.max(-8, n) * k;
  }, -far / 2, -far / 2, far, 97, 60, true, (x, z) => Math.abs(x) < half && Math.abs(z) < half));
  // the route: a pair of tyre tracks in the sand, a little above the ground
  const L = tr.length, len = tr.stage.len, ribbon = [], uv = [], ix = [], p = new THREE.Vector3(), tan = new THREE.Vector3();
  let n = 0;
  for (let s = -40; s <= len + 60; s += 4) {
    tr.at(((s % L) + L) % L / L, p, tan); const nx = tan.z, nz = -tan.x, W2 = 3.2;
    for (const sg of [-1, 1]) { const x = p.x + nx * W2 * sg, z = p.z + nz * W2 * sg; ribbon.push(x, h(x, z) + 0.12, z); uv.push(sg < 0 ? 0 : 1, s / 8); }
    if (n) { const a = (n - 1) * 2; ix.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); } n++;
  }
  const rg = new THREE.BufferGeometry(); rg.setAttribute('position', new THREE.Float32BufferAttribute(ribbon, 3)); rg.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); rg.setIndex(ix); rg.computeVertexNormals();
  const ruts = canvasTex(128, 256, (c, W, H) => {
    c.clearRect(0, 0, W, H);
    for (const cx of [W * 0.22, W * 0.78]) for (let y = 0; y < H; y += 2) { c.fillStyle = `rgba(120,82,45,${0.28 + Math.random() * 0.2})`; c.fillRect(cx - 12 + Math.random() * 3, y, 24, 2); }
  }); ruts.wrapT = THREE.RepeatWrapping;
  g.add(new THREE.Mesh(rg, KBMat({ map: ruts, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -6 }, 'matte')));
  // route markers: stakes either side every 120 m, orange tops
  const stake = new THREE.CylinderGeometry(0.06, 0.06, 1.4, 5), tip = new THREE.CylinderGeometry(0.09, 0.09, 0.35, 6);
  const nS = Math.floor(len / 120) * 2, sm = new THREE.InstancedMesh(stake, mat('stake', () => KBMat({ color: 0x2a2d30 }, 'matte')), nS), tm = new THREE.InstancedMesh(tip, mat('tip', () => KBMat({ color: 0xff7a1a }, 'plastic')), nS);
  const M4 = new THREE.Matrix4(); let k = 0;
  for (let s = 120; s < len - 60 && k < nS; s += 120) for (const sg of [-1, 1]) {
    tr.at(s / L, p, tan); const x = p.x + tan.z * 14 * sg, z = p.z - tan.x * 14 * sg, y = h(x, z);
    M4.makeTranslation(x, y + 0.7, z); sm.setMatrixAt(k, M4); M4.makeTranslation(x, y + 1.5, z); tm.setMatrixAt(k, M4); k++;
  }
  sm.count = tm.count = k; g.add(sm, tm);
  // gates, start and finish
  const gateAt = (s, w, text) => {
    tr.at(((s % L) + L) % L / L, p, tan); const nx = tan.z, nz = -tan.x;
    const A = { x: p.x + nx * w, z: p.z + nz * w }, B = { x: p.x - nx * w, z: p.z - nz * w }; A.y = h(A.x, A.z); B.y = h(B.x, B.z);
    arch(g, A, B, text);
  };
  for (const gt of tr.stage.gates) gateAt(gt.s, gt.w, `WAYPOINT ${gt.n}  ·  PITSIDE`);
  gateAt(0, 16, 'START  ·  PITSIDE DESERT RALLY');
  gateAt(len, 22, 'FINISH  ·  PITSIDE');
  // the bivouac beside the start: tents, flags and parked support vehicles
  tr.at(0, p, tan); const sx = p.x, sz = p.z, fx = tan.x, fz = tan.z, lx = tan.z, lz = -tan.x;
  const cols = [[0xe8dcc2, RED], [0xd9cfb8, 0x2e6fd9], [0xe8dcc2, 0xe8c33a], [0xcfc4ab, 0x2f8f4e], [0xe8dcc2, RED], [0xd9cfb8, 0xf28a1e]];
  cols.forEach(([a, b], i) => { const side = i % 2 ? 1 : -1, d = -30 - Math.floor(i / 2) * 9, o = 26 + (i % 3) * 3; const x = sx + fx * d + lx * o * side, z = sz + fz * d + lz * o * side; tent(g, x, h(x, z), z, Math.atan2(fx, fz) + (i % 2) * 0.3, 1.1, a, b); });
  [[-42, -34, 'truck'], [-56, 36, 'buggy'], [-20, 40, 'car']].forEach(([d, o, kind]) => { const x = sx + fx * d + lx * o, z = sz + fz * d + lz * o, v = R.vehicle(kind, true); v.position.set(x, h(x, z), z); v.rotation.y = Math.atan2(fx, fz) + 0.6; g.add(v); });
  for (let i = 0; i < 8; i++) { const d = -10 - i * 8, sd = i % 2 ? 1 : -1, x = sx + fx * d + lx * 19 * sd, z = sz + fz * d + lz * 19 * sd; flagPole(g, x, h(x, z), z, [RED, 0xf2f0ea, 0xe8c33a][i % 3]); }
  return { group: g, credit: 'Sand Dunes by Helindu (Sketchfab), CC BY 4.0' };
};
R.SKY = { top: 0x3f86cc, hor: 0xf0d9b0, bot: 0xd2ad78, fog: 0xead3ab, ground: 0xd2ad78, fogNear: 1500, fogFar: 14000 };

/* ---------------- The desert garage (garage.js, look 'desert') ---------------- */
// Everything here is in the garage's own frame: floor y = 0, the open front at -z (Dfront), the walls at x = +-W/2.
R.garage = async (G) => {
  const D = await R.loadDunes(), g = new THREE.Group(); g.name = 'desert-garage';
  const { W, Dfront, Dback, Ht } = G;
  // dunes all round: the field sits out in front, the garage on the flat sand at its southern edge
  const OZ = 1750, base = D.at(0, OZ);
  const h = (x, z) => { const r = Math.hypot(x, z), raw = D.at(x, z + OZ) - base, k = Math.min(1, Math.max(0, (r - 25) / 140)); return -0.06 + raw * k * k * (3 - 2 * k); };
  g.add(terrainMesh(h, -900, -1600, 1800, 129, 24, true));
  const far = 12000;
  g.add(terrainMesh((x, z) => { // out past the detailed sand: blends from its edge into big, low dunes to the horizon
    const out = Math.max(Math.abs(x) - 900, -1600 - z, z - 200); if (out < 0) return h(x, z) - 4;
    const k = Math.min(1, out / 700), cx = Math.max(-900, Math.min(900, x)), cz = Math.max(-1600, Math.min(200, z));
    return h(cx, cz) * (1 - k) + ((D.edge - base) + Math.sin(x * 0.002 + Math.cos(z * 0.0013) * 2) * Math.cos(z * 0.0017) * 35) * k;
  }, -far / 2, -far / 2, far, 65, 60, true));
  // the tent over your bay: canvas walls on three sides, a peaked roof, open at the front
  const canvas = KBMat({ color: 0xe9dfc8, side: THREE.DoubleSide }, 'matte'), trim = KBMat({ color: RED, side: THREE.DoubleSide }, 'plastic'), pole = KBMat({ color: 0x9aa1a6 }, 'metal');
  const D2 = Dback - Dfront, cz = (Dback + Dfront) / 2, peak = Ht + 1.4;
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(W, D2), KBMat({ map: rugTex(), color: 0xffffff }, 'matte')); floor.rotation.x = -Math.PI / 2; floor.position.set(0, 0.006, cz); g.add(floor);
  for (const sx of [-1, 1]) { const w = new THREE.Mesh(new THREE.PlaneGeometry(D2, Ht), canvas); w.rotation.y = Math.PI / 2; w.position.set(sx * (W / 2 + 0.02), Ht / 2, cz); g.add(w); }
  const back = new THREE.Mesh(new THREE.PlaneGeometry(W, Ht), canvas); back.position.set(0, Ht / 2, Dback + 0.02); g.add(back);
  const gable = new THREE.Shape(); gable.moveTo(-W / 2, 0); gable.lineTo(0, peak - Ht); gable.lineTo(W / 2, 0); gable.lineTo(-W / 2, 0);
  const gb = new THREE.Mesh(new THREE.ShapeGeometry(gable), canvas); gb.position.set(0, Ht, Dback + 0.02); g.add(gb);
  const slope = Math.hypot(W / 2, peak - Ht), ang = Math.atan2(peak - Ht, W / 2);
  for (const sx of [-1, 1]) { const rg = new THREE.PlaneGeometry(slope + 0.3, D2 + 0.6); rg.rotateX(-Math.PI / 2); const r = new THREE.Mesh(rg, canvas); r.rotation.z = -sx * ang; r.position.set(sx * W / 4, (Ht + peak) / 2, cz); g.add(r); }
  // red valance along the open front and the eaves, poles at the corners
  for (let k = 0; k < 9; k++) { const v = new THREE.Mesh(new THREE.PlaneGeometry(W / 9, 0.45), k % 2 ? trim : canvas); v.position.set(-W / 2 + (k + 0.5) * W / 9, Ht - 0.2, Dfront - 0.02); v.rotation.y = Math.PI; g.add(v); }
  for (const sx of [-1, 1]) { const e = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.3, D2), trim); e.position.set(sx * (W / 2 + 0.04), Ht - 0.15, cz); g.add(e); }
  for (const [x, z] of [[-W / 2, Dfront], [W / 2, Dfront], [-W / 2, Dback], [W / 2, Dback]]) { const c = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, Ht, 8), pole); c.position.set(x, Ht / 2, z); g.add(c); }
  const ridge = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, D2 + 0.6, 8), pole); ridge.rotation.x = Math.PI / 2; ridge.position.set(0, peak - 0.05, cz); g.add(ridge);
  const front = new THREE.Shape(); front.moveTo(-W / 2, 0); front.lineTo(0, peak - Ht); front.lineTo(W / 2, 0); front.lineTo(-W / 2, 0);
  const fg = new THREE.Mesh(new THREE.ShapeGeometry(front), canvas); fg.position.set(0, Ht, Dfront - 0.02); g.add(fg);
  // the screen gantry (the garage's own is hidden with the pit garage), with dark frames behind the four screens
  const steel = KBMat({ color: 0x6f7a82 }, 'metal'), dark = KBMat({ color: 0x1c1f22 }, 'carbon');
  const bx = (w, hh, d, x, y, z, m) => { const o = new THREE.Mesh(new THREE.BoxGeometry(w, hh, d), m); o.position.set(x, y, z); g.add(o); return o; };
  bx(8.3, 0.12, 0.12, 0, 3.75, -3.2, steel); for (const x of [-4.1, 4.1]) bx(0.08, Ht - 3.75 + 0.1, 0.08, x, (Ht + 3.75) / 2, -3.2, steel);
  for (const [x, hh] of [[-3, 1.18], [-1, 1.18], [1, 1.07], [3, 1.18]]) bx(1.96, hh + 0.06, 0.04, x, 3.05, -3.17, dark);
  // kit along the right wall: jerry cans, spare wheels, crates, sand ladders
  const jerry = KBMat({ color: 0xc23a2a }, 'satin'), olive = KBMat({ color: 0x5b6340 }, 'satin'), crate = KBMat({ map: crateTex(), color: 0xffffff }, 'matte'), ladder = KBMat({ color: 0xff7a1a }, 'plastic'), rubber = KBMat({ color: 0x1b1d1f }, 'matte');
  for (let i = 0; i < 8; i++) bx(0.17, 0.47, 0.34, W / 2 - 0.35, 0.24 + (i > 3 ? 0.5 : 0), 1.0 + (i % 4) * 0.4, i % 3 ? jerry : olive);
  bx(0.8, 0.04, 1.7, W / 2 - 0.4, 0.49, 1.6, steel);
  for (let i = 0; i < 4; i++) { const t = new THREE.Mesh(new THREE.TorusGeometry(0.38, 0.16, 8, 20), rubber); t.rotation.x = Math.PI / 2; t.position.set(W / 2 - 0.65, 0.16 + i * 0.32, 3.4); g.add(t); }
  for (let i = 0; i < 3; i++) bx(0.9, 0.6, 0.7, W / 2 - 0.6, 0.3 + (i === 2 ? 0.6 : 0), 4.4 + (i === 1 ? 0.75 : 0) - (i === 2 ? 0.35 : 0), crate);
  for (let i = 0; i < 2; i++) { const l = bx(0.35, 1.2, 0.05, W / 2 - 0.12, 0.8, -0.3 + i * 0.45, ladder); l.rotation.z = 0.08; }
  // outside: more tents, flags and parked support vehicles round your bay
  const t0 = [[-14, -16, 0.3], [-24, -4, -0.4], [15, -24, 0.9], [26, -6, 1.6], [-30, -34, 0.1], [34, -36, -0.3], [0, -46, 0]];
  t0.forEach(([x, z, r], i) => tent(g, x, h(x, z), z, r, 1.25, [0xe8dcc2, 0xd9cfb8, 0xcfc4ab][i % 3], [RED, 0x2e6fd9, 0xe8c33a, 0x2f8f4e][i % 4]));
  [[-10, -30, 'truck', 0.4], [12, -40, 'buggy', -0.6], [-22, -52, 'car', 0.9], [8, -14, 'bike', 2.2]].forEach(([x, z, k, r]) => { const v = R.vehicle(k, true); v.position.set(x, h(x, z), z); v.rotation.y = r; g.add(v); });
  for (let i = 0; i < 6; i++) { const x = -W / 2 - 2 + (i % 2 ? W + 4 : 0), z = Dfront - 2 - Math.floor(i / 2) * 7; flagPole(g, x, h(x, z), z, [RED, 0xf2f0ea, 0xe8c33a][i % 3]); }
  // the show vehicle where the race car usually stands
  const show = new THREE.Group(); show.position.set(2.5, 0, -1.6); show.rotation.y = Math.PI; g.add(show);
  return { group: g, show, h };
};
function rugTex() {
  const t = canvasTex(512, 512, (c, w, hh) => {
    c.fillStyle = '#c9a46e'; c.fillRect(0, 0, w, hh);
    const bands = ['#8f2a22', '#d9c39a', '#2d4d6b', '#d9c39a', '#8f2a22'];
    bands.forEach((b, i) => { c.fillStyle = b; c.fillRect(0, 40 + i * 18, w, 10); c.fillRect(0, hh - 50 - i * 18, w, 10); });
    c.strokeStyle = '#7a3a22'; c.lineWidth = 6; for (let x = 32; x < w; x += 64) { c.beginPath(); c.moveTo(x, 160); c.lineTo(x + 32, 256); c.lineTo(x, 352); c.lineTo(x - 32, 256); c.closePath(); c.stroke(); }
    const d = c.getImageData(0, 0, w, hh), a = d.data; for (let i = 0; i < a.length; i += 4) { const n = (Math.random() - 0.5) * 16; a[i] += n; a[i + 1] += n; a[i + 2] += n; } c.putImageData(d, 0, 0);
  });
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(2, 3); return t;
}
function crateTex() {
  return canvasTex(256, 256, (c, w, hh) => {
    c.fillStyle = '#9a7a4e'; c.fillRect(0, 0, w, hh);
    c.strokeStyle = '#6e5433'; c.lineWidth = 4; for (let y = 0; y < hh; y += 42) { c.beginPath(); c.moveTo(0, y); c.lineTo(w, y); c.stroke(); }
    c.lineWidth = 14; c.strokeRect(7, 7, w - 14, hh - 14);
    c.fillStyle = '#1d1f21'; c.font = '800 46px "Barlow Condensed", Arial'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText('PITSIDE', w / 2, hh / 2);
  });
}

window.KBRally = R;
})();
