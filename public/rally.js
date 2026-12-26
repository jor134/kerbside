/* Pitside desert rally: a point-to-point stage over one giant field of dunes, with numbered waypoint gates to pass in
   order, raced in a rally car, a rally truck, a buggy or a rally bike. Also the desert bivouac dressing for the garage.
   For now only on a headset that has it switched on: type dev:desert on the room keyboard (dev:desert off to switch it off).
   Used by index.html (the stage's ground, sky and gates, as the 'desert' circuit's model), drive.js (the vehicles, their
   handling, the stage rules) and garage.js (the desert look).
   Models (public/models/desert, see LICENSE.md there): tools/rally_vehicle.py and tools/rally_dunes.py. */
(function () {
'use strict';
const KB = window.KB, THREE = KB.THREE;
const V = '5';
const log = m => window.KBLog && KBLog('rally: ' + m);
const R = {};

/* ---------------- Switch and choices ---------------- */
const get = k => { try { return localStorage.getItem(k) || ''; } catch (e) { return ''; } };
const put = (k, v) => { try { localStorage.setItem(k, v); } catch (e) { } };
// Released to everyone Dec 18 2026, 1 p.m. Toronto time (racing it needs Pitside Pass like every circuit but Montreal);
// before that only a headset with the dev switch (dev:desert) sees it
R.RELEASE = Date.parse('2026-12-18T13:00:00-05:00');
R.released = () => Date.now() >= R.RELEASE;
R.on = () => R.released() || get('ps_desert') === '1';
R.toggle = () => { const on = !R.on(); put('ps_desert', on ? '1' : ''); return on; };
R.KEY = 'desert';
R.isKey = k => /^desert(\d|-random)?$/.test(String(k));
// the stages (see STAGES below), each a circuit of its own in the car's circuit list, plus one picked at random each start
const STAGE_NAMES = ['Dune Sea', 'Old Fort', 'Erg Crossing'];
const sess = (key, name, stage) => ({ circuit_key: key, circuit_short_name: 'Desert: ' + name, location: 'Desert', country_name: 'Desert', desert: true, stage });
R.SESSIONS = STAGE_NAMES.map((n, i) => sess(i ? R.KEY + (i + 1) : R.KEY, n, i)).concat([sess(R.KEY + '-random', 'random stage', 'random')]);
R.SESSION = R.SESSIONS[0];

/* ---------------- Vehicles ---------------- */
// Handling on sand: no downforce, so grip and braking stay the same at any speed. eng/drag give the top speed.
function phys(o) {
  const pow = o.acc * 16, c2 = Math.max(1e-5, (pow / o.top - 0.25) / (o.top * o.top));
  return { top: o.top, wb: o.wb, eng: v => Math.min(o.acc, pow / Math.max(v, 4)), drag: v => c2 * v * v + 0.25, brk: () => o.brk, lat: () => o.lat, steerMax: v => o.steer / (1 + v / 16) };
}
// eye: where the driver's eyes are (car's own frame: nose +z, left +x, ground y = 0); wheel: the steering wheel's centre
const VEH = {
  // the rally car (a Dakar pickup): its own wheel taken out and the shared one put on its column (tools/rally_ranger.py);
  // you sit on the left, the seat's cushion 1.15 m up, the hub 0.6 m in front of your eyes
  car: { name: 'Rally car', file: 'car', lod: 'car.lod', len: 5.53, w: 2.43, h: 2.28, eye: { x: 0.46, y: 1.85, z: -0.22 }, wheel: { y: 1.555, z: 0.34, tilt: 0.433 },
    ph: phys({ top: 48, acc: 6.5, lat: 8.5, brk: 8.5, steer: 0.55, wb: 3.44 }) },
  // the truck: you sit behind its own wheel (taken out of the model and turned here: tools/rally_wheel.py), at x 0.79
  truck: { name: 'Rally truck', file: 'truck', lod: 'truck.lod', len: 7.5, w: 2.6, h: 3.5, eye: { x: 0.79, y: 2.95, z: 0.42 }, wheel: { y: 2.416, z: 1.092, tilt: 0.375 },
    ph: phys({ top: 42, acc: 4.2, lat: 6.5, brk: 6.5, steer: 0.45, wb: 4.2 }) },
  // the buggy: eyes in front of its seat backs (they were behind them, in the bulkhead, until Dec 26)
  buggy: { name: 'Buggy', file: 'buggy', lod: 'buggy.lod', len: 3.6, w: 1.6, h: 1.4, eye: { x: 0.27, y: 1.15, z: 0.1 }, wheel: { y: 0.82, z: 0.60, tilt: 0.45 },
    ph: phys({ top: 45, acc: 7, lat: 9, brk: 9, steer: 0.6, wb: 2.6 }) },
  // the bike: seat top about 0.98 m up at z -0.15, grips (the black bar inside the hand guards) at +-0.39 m, 1.22 m up, z 0.25; footpegs +-0.27 m, 0.44 m up, z -0.2.
  // The rider sits on the seat leaning forward to the grips; eye is where you sit when you ride (moved 36 cm back Dec 17:
  // with the seat at its default you were almost over the front of the bike)
  bike: { name: 'Rally bike', file: 'bike', lod: 'bike', len: 2.2, w: 0.9, h: 1.4, eye: { x: 0, y: 1.71, z: -0.23 }, bars: { y: 1.22, z: 0.25, w: 0.39 }, seat: 0.98, rider: true,
    // the front end that steers (bars, number board, fork, front mudguard), turned about the fork's own raked axis
    steer: { p: [0, 0.97, 0.40], a: [0, 0.894, -0.447] },
    ride: { pelvis: [0, 1.10, -0.24], lean: 0.5, pegs: [0.25, 0.47, -0.18] },
    ph: phys({ top: 46, acc: 7.5, lat: 8, brk: 8, steer: 0.6, wb: 1.5 }) }
};
R.VEH = VEH;
// The Hypercar class (Le Mans prototypes, raced on the circuits in place of the formula cars: drive.js D.hyper):
// their own models (tools/hypercar.py), each one's own steering wheel taken out so the race car's goes in its place
// at the same spot. Eyes sit about 8 cm under each windscreen's top edge, as a driver's do. Grip and braking grow with speed (downforce) but less than a formula car's; about the same top speed.
const HYPER_PH = { top: 94, wb: 3.15, hyper: true, eng: v => Math.min(9.5, 830 / Math.max(v, 4)), drag: v => 0.00092 * v * v + 0.12,
  brk: () => 0, lat: () => 0, steerMax: v => 0.36 / (1 + v / 18) };
HYPER_PH.brk = v => 14.5 + 0.0026 * v * v; HYPER_PH.lat = v => 13.5 + 0.0031 * v * v;
Object.assign(VEH, {
  hyper_ferrari: { name: 'Red hypercar', file: 'hyper/ferrari', lod: 'hyper/ferrari.lod', len: 5.1, w: 2.07, h: 1.25, hyper: true,
    eye: { x: 0.15, y: 0.78, z: 0.12 }, wheel: { y: 0.62, z: 0.67, tilt: 0.3 }, ph: HYPER_PH },
  hyper_peugeot: { name: 'Black hypercar', file: 'hyper/peugeot', lod: 'hyper/peugeot.lod', len: 5.15, w: 2.06, h: 1.32, hyper: true,
    eye: { x: 0.15, y: 0.84, z: 0.05 }, wheel: { y: 0.65, z: 0.62, tilt: 0.3 }, ph: HYPER_PH },
  hyper_alpine: { name: 'Blue hypercar', file: 'hyper/alpine', lod: 'hyper/alpine.lod', len: 4.75, w: 1.98, h: 1.27, hyper: true,
    eye: { x: 0.17, y: 0.84, z: 0.05 }, wheel: { y: 0.64, z: 0.55, tilt: 0.3 }, ph: HYPER_PH }
});
R.HYPER = ['hyper_ferrari', 'hyper_peugeot', 'hyper_alpine'];
R.hyperVeh = () => R.HYPER.includes(get('ps_hyperVeh')) ? get('ps_hyperVeh') : R.HYPER[0];
R.setHyperVeh = k => { if (R.HYPER.includes(k)) put('ps_hyperVeh', k); };
R.preloadHyper = () => R.preload(R.HYPER);
// The GT class (dev preview, the GT garage look): GT3 cars, raced on the circuits like the hypercars (the same race-car
// wheel in place of each one's own, models from tools/gtcar.py). Less downforce and a lower top speed than a hypercar.
// The BMW and Porsche are left-hand drive (eye x +), the Supra right-hand (eye x -). Eyes about 8 cm under the windscreen's top.
const GT_PH = { top: 79, wb: 2.75, hyper: true, eng: v => Math.min(8.5, 600 / Math.max(v, 4)), drag: v => 0.00115 * v * v + 0.12,
  brk: v => 12.5 + 0.0014 * v * v, lat: v => 12 + 0.0016 * v * v, steerMax: v => 0.4 / (1 + v / 18) };
Object.assign(VEH, {
  gt_bmw: { name: 'BMW M4 GT3', file: 'gt/bmw', lod: 'gt/bmw.lod', len: 4.94, w: 2.06, h: 1.36, hyper: true, gt: true,
    eye: { x: 0.30, y: 1.05, z: -0.40 }, wheel: { y: 0.75, z: 0.09, tilt: 0.45 }, ph: GT_PH },
  gt_porsche: { name: 'Porsche 911 GT3 R', file: 'gt/porsche', lod: 'gt/porsche.lod', len: 4.62, w: 1.98, h: 1.21, hyper: true, gt: true,
    eye: { x: 0.29, y: 1.02, z: -0.26 }, wheel: { y: 0.69, z: 0.25, tilt: 0.45 }, ph: GT_PH },
  gt_supra: { name: 'Toyota GR Supra GT300', file: 'gt/supra', lod: 'gt/supra.lod', len: 4.53, w: 2.06, h: 1.39, hyper: true, gt: true,
    eye: { x: -0.40, y: 0.98, z: -0.40 }, wheel: { y: 0.69, z: -0.05, tilt: 0.15 }, ph: GT_PH }
});
R.GT = ['gt_bmw', 'gt_porsche', 'gt_supra'];
R.gtVeh = () => R.GT.includes(get('ps_gtVeh')) ? get('ps_gtVeh') : R.GT[0];
R.setGtVeh = k => { if (R.GT.includes(k)) put('ps_gtVeh', k); };
// the circuit-car class a garage look races: the Le Mans look's hypercars, the GT look's GT cars
R.cls = gt => gt ? { list: R.GT, veh: R.gtVeh, set: R.setGtVeh, label: 'YOUR GT CAR' } : { list: R.HYPER, veh: R.hyperVeh, set: R.setHyperVeh, label: 'YOUR HYPERCAR' };
R.KINDS = ['car', 'truck', 'buggy', 'bike'];
R.veh = () => VEH[get('ps_rallyVeh')] ? get('ps_rallyVeh') : 'car';
R.setVeh = k => { if (VEH[k]) put('ps_rallyVeh', k); };
R.spec = k => VEH[k] || VEH.car;

const cache = {}, loaded = {};
const VL = '7'; // the landmarks' models (oasis, palm, fort pieces, camel, mountain)
const HV = '6'; // the hypercars' and GT cars' models
function loadGLB(name, ver = V) {
  // a name with a folder (hyper/…) is under models/ itself, with its own version
  if (!cache[name]) cache[name] = fetch(`models/${name.includes('/') ? name : 'desert/' + name}.glb?v=${name.includes('/') ? HV : ver}`).then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.arrayBuffer(); }).then(buf => parseVehicle(buf, name)).then(m => (loaded[name] = m))
    .catch(e => { log(name + ': ' + e.message); delete cache[name]; throw e; });
  return cache[name];
}
// Each frame: wheels turned by the distance travelled, the front ones steered; the body up or down on its suspension
R.animate = (g, dist, steer, sus) => {
  const W = g.userData.rwheels; if (!W) return;
  for (const w of W) { w.rotation.x = dist / Math.max(0.2, w.userData.r); w.rotation.y = w.userData.front ? steer : 0; }
  const sg = g.userData.steerG; if (sg) sg.quaternion.setFromAxisAngle(sg.userData.axis, steer); // the bike's bars and fork
  g.userData.body.position.y = sus || 0;
};
R.preload = kinds => Promise.all([].concat(kinds || R.KINDS).flatMap(k => [loadGLB(R.spec(k).file), loadGLB(R.spec(k).lod)]).map(p => p.catch(() => null)));
async function parseVehicle(buf, name = '') {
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
    const glass = /glass|vidrio|windscreen|windshield|window|optic/i.test(md.name) || (md.alphaMode === 'BLEND' && f[3] < 0.5 && !/water/i.test(md.name));
    const water = /water/i.test(md.name);
    const film = !glass && !water && /translucent|decal|dirt|dust/i.test(md.name); // a thin see-through layer (dust on the truck): blended, never cut out
    const m = KBMat({ color: new THREE.Color(f[0], f[1], f[2]), map: ti ? texs[j.textures[ti.index].source] : null, side: THREE.DoubleSide }, glass ? 'glass' : /body|livery|Material\.00[12]/i.test(md.name) ? 'paint' : 'satin');
    if (water) { m.transparent = true; m.depthWrite = false; m.opacity = 0.82; m.color.setRGB(0.55, 0.78, 0.82); }
    // a hypercar's windscreen: clear, barely tinted. The Peugeot's is one sheet, the others' two, so the same tint through each
    else if (glass && /^(hyper|gt)\//.test(name)) { m.transparent = true; m.depthWrite = false; m.opacity = /peugeot/.test(name) ? 0.23 : 0.12; m.alphaMap = null; m.map = null; m.color.setRGB(0.78, 0.8, 0.82); }
    else if (glass) { m.transparent = true; m.depthWrite = false; m.opacity = Math.min(0.35, Math.max(0.22, f[3])); m.alphaMap = null; if (m.map) { m.map = null; m.color.setRGB(0.55, 0.62, 0.66); } } // the truck's glass texture was a dark, solid tint: plain light glass instead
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
R.vehicle = (kind, lod, color, layer, noRider) => { // noRider: the bike without its rider (the garage's, so you see the bars)
  const S = R.spec(kind), g = new THREE.Group(); if (S.hyper) g.userData.hyper = kind; else g.userData.rally = kind in VEH ? kind : 'car';
  // the body (and rider) in one group that rides on its suspension; each road wheel in its own, at its hub, to spin and steer
  const fill = m => {
    const body = new THREE.Group(); g.add(body); g.userData.body = body; g.userData.rwheels = [];
    let sg = null; // the bike's steering front end: its own group, pivoting on the steering axis
    if (S.steer) { const P = new THREE.Vector3().fromArray(S.steer.p); sg = new THREE.Group(); sg.position.copy(P); const inner = new THREE.Group(); inner.position.copy(P).negate(); sg.add(inner); body.add(sg); g.userData.steerG = sg; sg.userData.axis = new THREE.Vector3().fromArray(S.steer.a).normalize(); sg.userData.inner = inner; }
    for (const p of m.parts) {
      let geo = p.geo;
      if (sg && !p.wheel) { const [a, b] = p.split || (p.split = splitSteer(p.geo, S.steer)); if (b) sg.userData.inner.add(new THREE.Mesh(b, p.mat)); if (!a) continue; geo = a; } // split once, kept for every copy
      const o = new THREE.Mesh(geo, p.mat); if (p.transparent) o.renderOrder = 2;
      if (p.wheel) { const w = new THREE.Group(); w.position.fromArray(p.wheel.c); w.add(o); g.add(w); w.userData = p.wheel; w.rotation.order = 'YXZ'; g.userData.rwheels.push(w); }
      else body.add(o);
    }
    if (S.rider && !noRider) addRider(body, S, color, g);
    setLayer(g, layer); g.userData.ready = true;
  };
  const name = lod ? S.lod : S.file;
  if (loaded[name]) { fill(loaded[name]); return g; } // already here: built now (so a clone of it is complete too)
  const box = new THREE.Mesh(standInGeo, standInMat); box.scale.set(S.w * 0.9, S.h * 0.7, S.len * 0.95); box.position.y = S.h * 0.4; g.add(box);
  setLayer(g, layer);
  loadGLB(name).then(m => { g.remove(box); fill(m); }).catch(() => {});
  return g;
};
// Splits a body part of the bike into what stays with the frame and what steers (the triangles round the fork's axis, the
// mudguard under it, the bars and the number board above). Done once per model (fill keeps it on the part).
function splitSteer(geo, st) {
  const P = geo.attributes.position.array, I = geo.index.array, keep = [], turn = [], p0 = st.p, a = new THREE.Vector3().fromArray(st.a).normalize();
  for (let k = 0; k < I.length; k += 3) {
    let x = 0, y = 0, z = 0; for (let q = 0; q < 3; q++) { const v = I[k + q] * 3; x += P[v] / 3; y += P[v + 1] / 3; z += P[v + 2] / 3; }
    const dx = x - p0[0], dy = y - p0[1], dz = z - p0[2], t = dx * a.x + dy * a.y + dz * a.z, r = Math.hypot(dx - t * a.x, dy - t * a.y, dz - t * a.z), ax = Math.abs(x);
    const axZ = p0[2] - 0.5 * (y - p0[1]);
    const steers = (t > -0.86 && t < 0.05 && r < 0.17 && ax < 0.2) || (y > 0.75 && y < 1.02 && z > 0.47 && ax < 0.2) || (y > 1.18 && z > 0.12 && z < 0.5) || (y > 0.95 && y < 1.3 && z > axZ - 0.03 && ax < 0.2);
    (steers ? turn : keep).push(I[k], I[k + 1], I[k + 2]);
  }
  const mk = ix => { if (!ix.length) return null; const g2 = new THREE.BufferGeometry(); for (const n in geo.attributes) g2.setAttribute(n, geo.attributes[n]); g2.setIndex(ix); g2.computeBoundingSphere(); return g2; };
  return [mk(keep), mk(turn)];
}
// The bike's rider: the racing-driver avatar (driver.js) sat on it, hands on the bars
function addRider(g, S, color, root) {
  const go = () => {
    if (!window.KBDriver || !KBDriver.ready()) return false;
    const d = KBDriver.make(color || '#D2342B'); g.add(d.g); d.g.traverse(o => { o.frustumCulled = false; });
    const eye = new THREE.Vector3(S.eye.x, S.eye.y - 0.06, S.eye.z - 0.05), q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), 0.25);
    q.premultiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI)); // the model faces -z; the bike +z
    const Rd = S.ride, pg = Rd.pegs; // on the seat, leaning forward, hands on the grips, feet on the pegs
    KBDriver.pose(d, { eye, headQ: q, fwd: new THREE.Vector3(0, 0, 1), floorY: 0.35, hands: [new THREE.Vector3(S.bars.w, S.bars.y, S.bars.z), new THREE.Vector3(-S.bars.w, S.bars.y, S.bars.z)],
      ride: { pelvis: new THREE.Vector3(...Rd.pelvis), lean: Rd.lean, feet: [new THREE.Vector3(pg[0], pg[1], pg[2]), new THREE.Vector3(-pg[0], pg[1], pg[2])] } });
    if (d.eyeAt) log(`rider's eyes at ${d.eyeAt.x.toFixed(2)}, ${d.eyeAt.y.toFixed(2)}, ${d.eyeAt.z.toFixed(2)} (bike eye set to ${S.eye.y}, ${S.eye.z})`);
    (root || g).userData.rider = d.g; if (g.children[0]) d.g.traverse(o => o.layers.mask = g.children[0].layers.mask);
    return true;
  };
  if (go()) return;
  window.KBLoadDriver && KBLoadDriver();
  let n = 0; const t = setInterval(() => { if (go() || ++n > 60) clearInterval(t); }, 500);
}

/* ---------------- Dunes ---------------- */
let dunesP = null;
// the mountain pass's ground (tools/rally_mountain.py): its height grid and where things are in it
const fetchBin = url => fetch(url).then(r => { if (!r.ok) throw new Error('HTTP ' + r.status + ' ' + url); return r.arrayBuffer(); });
const loadMtn = () => Promise.all([fetchBin(`models/desert/mtn.bin?v=${VL}`), fetch(`models/desert/mtn.json?v=${VL}`).then(r => r.json())]).then(([b, meta]) => {
  const dv = new DataView(b), N = dv.getInt32(0, true), half = dv.getFloat32(4, true), lo = dv.getFloat32(8, true), step = dv.getFloat32(12, true);
  const cut = new Float32Array(N * N), orig = new Float32Array(N * N), qc = new Uint16Array(b, 16, N * N), qo = new Uint16Array(b, 16 + N * N * 2, N * N);
  for (let i = 0; i < N * N; i++) { cut[i] = lo + qc[i] * step; orig[i] = lo + qo[i] * step; }
  return { N, half, cell: 2 * half / (N - 1), cut, orig, meta };
}).catch(e => { log('mountain: ' + e.message); return null; });
R.loadDunes = () => dunesP || (dunesP = Promise.all([fetchBin(`models/desert/dunes.bin?v=${V}`), loadMtn()]).then(([buf, MT]) => {
  const dv = new DataView(buf), n = dv.getInt32(0, true), size = dv.getFloat32(4, true), amp = dv.getFloat32(8, true), q = new Uint16Array(buf, 16, n * n);
  const H = new Float32Array(n * n); for (let i = 0; i < n * n; i++) H[i] = q[i] / 65535 * amp;
  let e = 0; for (let i = 0; i < n; i++) e += H[i] + H[(n - 1) * n + i] + H[i * n] + H[i * n + n - 1]; e /= 4 * n;
  const cell = size / (n - 1), half = size / 2;
  // height at (x, z) in the field's own metres (centre 0, 0); off the field, its edge's level plain
  // the landmarks' ground, levelled in the height map itself (so the sand you see and the sand you drive on agree): the
  // oasis a little below the floor of its hollow, the fort on the average of its patch, blending back into the dunes
  const marks = {};
  for (const [k, L] of Object.entries(LANDMARKS)) {
    if (L.sq && !MT) continue; // the mountain's model didn't load: no pad for it
    // how far a grid point is outside the flat part: a circle of radius r, or a square of half-side sq
    const far = (i, k2) => L.sq ? Math.hypot(Math.max(0, Math.abs(i - ci) * cell - L.sq), Math.max(0, Math.abs(k2 - ck) * cell - L.sq)) : Math.max(0, Math.hypot(i - ci, k2 - ck) * cell - L.r);
    // ahead: the flat patch's centre that far along FORT_DIR from the mark (the fort's yard runs on past its gateway)
    const cx = P2M(L.px[0]), cz = P2M(L.px[1]), ax = cx + Math.cos(FORT_DIR) * (L.ahead || 0), az = cz + Math.sin(FORT_DIR) * (L.ahead || 0);
    const ci = (ax + half) / cell, ck = (az + half) / cell, rc = ((L.sq ? L.sq * 1.42 : L.r) + L.b) / cell;
    let lo = Infinity, sum = 0, cnt = 0;
    for (let k2 = Math.floor(ck - rc); k2 <= Math.ceil(ck + rc); k2++) for (let i = Math.floor(ci - rc); i <= Math.ceil(ci + rc); i++) {
      if (i < 0 || k2 < 0 || i >= n || k2 >= n || far(i, k2) > 0) continue;
      const v = H[k2 * n + i]; lo = Math.min(lo, v); sum += v; cnt++;
    }
    const y = L.low ? Math.max(0, lo - 1.5) : sum / cnt;
    for (let k2 = Math.floor(ck - rc); k2 <= Math.ceil(ck + rc); k2++) for (let i = Math.floor(ci - rc); i <= Math.ceil(ci + rc); i++) {
      if (i < 0 || k2 < 0 || i >= n || k2 >= n) continue;
      const d = far(i, k2); if (d > L.b) continue;
      const u = 1 - d / L.b, t = u * u * (3 - 2 * u);
      H[k2 * n + i] = H[k2 * n + i] * (1 - t) + y * t;
    }
    marks[k] = { x: cx, z: cz, y };
  }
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
  // the mountain: on its levelled square, the height is its own ground's (the passes cut through it) over the pad
  let mtn = null, atAll = at;
  if (MT && marks.mtn) {
    const M = marks.mtn; mtn = Object.assign({}, MT, { x: M.x, z: M.z, y: M.y });
    const g = (A, x, z) => { const fx = Math.max(0, Math.min(MT.N - 1.001, (x - M.x + MT.half) / MT.cell)), fz = Math.max(0, Math.min(MT.N - 1.001, (z - M.z + MT.half) / MT.cell)), i = Math.floor(fx), k = Math.floor(fz), u = fx - i, v = fz - k, N = MT.N;
      return (A[k * N + i] * (1 - u) + A[k * N + i + 1] * u) * (1 - v) + (A[(k + 1) * N + i] * (1 - u) + A[(k + 1) * N + i + 1] * u) * v; };
    mtn.hCut = (x, z) => g(MT.cut, x, z); mtn.hOrig = (x, z) => g(MT.orig, x, z);
    mtn.inside = (x, z, m = 0) => Math.abs(x - M.x) <= MT.half - m && Math.abs(z - M.z) <= MT.half - m;
    atAll = (x, z) => mtn.inside(x, z) ? M.y + mtn.hCut(x, z) : at(x, z);
    const bank = apron(H, n, cell, half, M, MT, mtn);
    // the dune grid's cells that touch the square (a rectangle on its grid lines): their ground is the bank's own,
    // worked out where you are (the grid there would mix in the square's flat pad), and the dunes' mesh leaves them out
    const rx0 = Math.floor((M.x - MT.half + half) / cell) * cell - half, rx1 = Math.ceil((M.x + MT.half + half) / cell) * cell - half;
    const rz0 = Math.floor((M.z - MT.half + half) / cell) * cell - half, rz1 = Math.ceil((M.z + MT.half + half) / cell) * cell - half;
    mtn.band = { x0: rx0, x1: rx1, z0: rz0, z1: rz1 };
    mtn.inBand = (x, z) => x >= rx0 && x <= rx1 && z >= rz0 && z <= rz1;
    mtn.bankAt = (x, z) => Math.max(at(x, z), M.y + bank(x - M.x, z - M.z)); // the dunes where they're higher (so it meets them at its outer edge)
    atAll = (x, z) => mtn.inside(x, z) ? M.y + mtn.hCut(x, z) : mtn.inBand(x, z) ? mtn.bankAt(x, z) : at(x, z);
  }
  return { n, size, amp, H, at: atAll, atBase: at, edge: e, cell, min: lo, marks, mtn };
}).catch(e => { dunesP = null; throw e; }));

// The sand banked up against the mountain all round (no sheer cliff standing out of flat dunes): from each point of its
// square's edge, a slope falling away at APRON_S (37 degrees, too steep to drive up: you slide back), the highest of them
// wherever it is over the dunes. Where a cut leaves the square, the bank opens into a channel the shape of the cut's
// valley inside (its floor's width, its sides' slope: mtn.json cut), so the dunes run into it.
const APRON_S = 0.75, APRON_UP = -3, CHANNEL_S = 0.9; // starting this far under its rim (the rock's face shows above the sand, the sand never climbs it); a way in's sides
function apron(H, n, cell, half, M, MT, mtn) {
  const E = [], hw2 = (MT.meta.cut || {}).hw2 || 38, step = 6;
  for (const [ax, az, dx, dz] of [[-1, -1, 1, 0], [1, -1, 0, 1], [1, 1, -1, 0], [-1, 1, 0, -1]]) {
    for (let d = 0; d < 2 * MT.half; d += step) {
      const lx = ax * MT.half + dx * d, lz = az * MT.half + dz * d, h = mtn.hCut(M.x + lx * 0.999, M.z + lz * 0.999) + APRON_UP;
      if (h > 1) E.push(lx, lz, h);
    }
  }
  const out = q => Math.abs(q[0]) > MT.half || Math.abs(q[1]) > MT.half;
  const P = MT.meta.passes.filter(p => out(p.a) || out(p.b)).map(p => { // only the ones that leave the square: from their outer end, outwards
    const [o, i] = out(p.a) ? [p.a, p.b] : [p.b, p.a], L = Math.hypot(o[0] - i[0], o[1] - i[1]);
    return { ax: o[0], az: o[1], ux: (o[0] - i[0]) / L, uz: (o[1] - i[1]) / L };
  });
  let top = 0; for (let i = 2; i < E.length; i += 3) top = Math.max(top, E[i]);
  const reach = top / APRON_S + cell;
  // the bank's height (over the pad) at (lx, lz) round the centre, outside the square: the highest of the slopes from
  // the rim, no higher than the slope up from the nearest bit of rim (so it never stands above a notch in it), and
  // in a pass's way out no higher than the channel's sides
  const at = (lx, lz) => {
    let a = 0;
    for (let e = 0; e < E.length; e += 3) { const v = E[e + 2] - APRON_S * Math.hypot(lx - E[e], lz - E[e + 1]); if (v > a) a = v; }
    if (a <= 0) return 0;
    const ex = Math.max(-MT.half, Math.min(MT.half, lx)), ez = Math.max(-MT.half, Math.min(MT.half, lz)), de = Math.hypot(lx - ex, lz - ez);
    a = Math.min(a, mtn.hCut(M.x + ex * 0.999, M.z + ez * 0.999) + APRON_UP + APRON_S * de);
    for (const p of P) {
      const t = (lx - p.ax) * p.ux + (lz - p.az) * p.uz; if (t < -100 || t > reach) continue;
      const lat = Math.abs((lx - p.ax) * p.uz - (lz - p.az) * p.ux); a = Math.min(a, CHANNEL_S * Math.max(0, lat - hw2));
    }
    return Math.max(0, a);
  };
  const i0 = Math.max(0, Math.floor((M.x - MT.half - reach + half) / cell)), i1 = Math.min(n - 1, Math.ceil((M.x + MT.half + reach + half) / cell));
  const k0 = Math.max(0, Math.floor((M.z - MT.half - reach + half) / cell)), k1 = Math.min(n - 1, Math.ceil((M.z + MT.half + reach + half) / cell));
  for (let k = k0; k <= k1; k++) for (let i = i0; i <= i1; i++) {
    const lx = i * cell - half - M.x, lz = k * cell - half - M.z;
    if (Math.abs(lx) < MT.half && Math.abs(lz) < MT.half) continue; // the mountain's own ground
    const j = k * n + i; H[j] = Math.max(H[j], M.y + at(lx, lz));
  }
  return at;
}

/* ---------------- The stage ---------------- */
// Waypoints across the dune field (4 km square, centre 0, 0; drawn on a 512 px map of it). Each stage starts and finishes
// near the field's edge; its loop is closed by a return leg well outside the dunes, which nobody drives.
const P2M = p => p / 512 * 4000 - 2000;
// The landmarks every stage passes: the oasis (in a deep hollow) and the old fort (its gateway on the route). px: on the map;
// r: levelled flat this far round; b: then blending back into the dunes over this far
// mtn: the mountain pass (sq: its square's half-side, levelled at the average of the dunes it stands on; the mountain rises
// from that, its passes at that level)
const LANDMARKS = { oasis: { px: [340, 292], r: 72, b: 95, low: true }, fort: { px: [230, 80], r: 70, b: 60, ahead: 42 }, mtn: { px: [110, 300], sq: 584, b: 150 } };
const FORT_DIR = Math.atan2(0.2, 1); // the fort's gateway faces along this heading (east, a little south): both stages through it run that way
// gates: waypoints from `from` to the one before the finish are numbered gates, except points marked 'n' (they only steer
// the route). 'MTN' is the mountain pass, north to south along its S ('MTN-REV': south to north): its points come from
// mtn.json, three of them gates (its west side, middle basin and east basin). Every stage goes through the oasis and the mountain; two through the fort.
const STAGES = [
  { wp: [[40, 490], [55, 440], [66, 410, 'n'], 'MTN-REV', [130, 168, 'n'], [170, 160], [260, 120], [330, 190], [300, 280], [340, 292], [380, 340], [440, 270], [420, 160], [470, 60], [490, 25]], from: 2 },
  { wp: [[30, 40], [90, 70], [160, 62], [230, 80], [300, 110], [335, 190], [315, 240], [305, 272], [340, 292], [300, 370], [220, 425], [130, 440], [80, 425], [66, 410, 'n'], 'MTN-REV', [130, 172]], from: 1 },
  { wp: [[250, 495], [280, 430], [300, 370], [340, 292], [400, 300], [430, 220], [420, 150], [370, 95], [300, 82], [230, 80], [150, 110], [131, 165, 'n'], 'MTN', [66, 410, 'n'], [75, 445], [85, 470]], from: 1 }
];
// the mountain's route as map points: from its metres round its centre; all steering points but the basin's middle (a gate)
const M2P = m => (m + 2000) / 4000 * 512;
function mtnPoints(D, rev) {
  if (!D.mtn) return [];
  const r = D.mtn.meta.route, G = D.mtn.meta.gates || [Math.floor(r.length / 2)];
  const pts = r.map(([x, z], i) => [M2P(D.mtn.x + x), M2P(D.mtn.z + z), G.includes(i) ? 'mtn' : 'n']);
  return rev ? pts.reverse() : pts;
}
const GATE_W = 28; // pass within this many metres of the route at each gate
R.GATE_W = GATE_W;
R.STAGE_NAMES = STAGE_NAMES;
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
// the return leg: on past the finish, out to a square 2.7 km out, round its corners the shorter way, and back in to come
// up behind the start (so the loop never doubles back on the stage at either end)
function returnLeg(wp) {
  const R0 = 2700, out = p => { const k = R0 / Math.max(Math.abs(p[0]), Math.abs(p[1]), 1); return [p[0] * k, p[1] * k]; };
  const ahead = (p, q, d) => { const l = Math.hypot(p[0] - q[0], p[1] - q[1]) || 1; return [p[0] + (p[0] - q[0]) / l * d, p[1] + (p[1] - q[1]) / l * d]; };
  const fin = wp[wp.length - 1], A1 = ahead(fin, wp[wp.length - 2], 500), B1 = ahead(wp[0], wp[1], 500);
  const A = out(A1), B = out(B1), a0 = Math.atan2(A[1], A[0]);
  let d = Math.atan2(B[1], B[0]) - a0; d = ((d + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI;
  const mid = [];
  for (const c of [[R0, R0], [-R0, R0], [-R0, -R0], [R0, -R0]]) {
    let e = Math.atan2(c[1], c[0]) - a0; e = ((e % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI); if (d < 0) e -= 2 * Math.PI;
    if (Math.abs(e) < Math.abs(d)) mid.push([c[0], c[1], e]);
  }
  mid.sort((p, q) => Math.abs(p[2]) - Math.abs(q[2]));
  return [A1, A, ...mid.map(([x, z]) => [x, z]), B, B1];
}
// a stage number (0, 1, 2), its key, or 'random'
R.stageIndex = k => {
  if (k === 'random' || /-random$/.test(String(k))) return Math.floor(Math.random() * STAGES.length);
  if (typeof k === 'number') return Math.max(0, Math.min(STAGES.length - 1, k));
  const m = /^desert(\d)?$/.exec(String(k || '')); return m && m[1] ? Math.max(0, Math.min(STAGES.length - 1, +m[1] - 1)) : 0;
};
// a little seeded random, so every headset lays the props out the same
const seeded = seed => () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
R.makeTrack = async (which) => {
  const D = await R.loadDunes(), si = R.stageIndex(which), S0 = STAGES[si];
  const S = { from: S0.from, wp: S0.wp.flatMap(w => w === 'MTN' ? mtnPoints(D, false) : w === 'MTN-REV' ? mtnPoints(D, true) : [w]) };
  const WP = S.wp.map(([x, y]) => [P2M(x), P2M(y)]);
  const stage = spline(WP, 10), back = spline([WP[WP.length - 1], ...(S.ret || returnLeg(WP))], 25).slice(1);
  // and points every 20 m on the last stretch back to the start: the lap's curve through one long gap beside 5 m steps
  // kinked into a little loop on the start line, which sent bots the wrong way
  const e = back[back.length - 1], gap = Math.hypot(WP[0][0] - e[0], WP[0][1] - e[1]), nGap = Math.floor(gap / 20);
  for (let k = 1; k < nGap; k++) back.push([e[0] + (WP[0][0] - e[0]) * k / nGap, e[1] + (WP[0][1] - e[1]) * k / nGap]);
  const raw = stage.concat(back).map(([x, z]) => ({ x, y: -z, z: D.at(x, z) }));
  const key = si ? R.KEY + (si + 1) : R.KEY;
  const tr = new KB.Track(raw, key, { cx: 0, cy: 0 }); // local x = x, local z = z
  const y0 = tr.minz;
  for (const p of tr.pts) p.y = D.at(p.x, p.z) - y0;
  Object.assign(tr, { open: true, synthetic: true, rally: true, dunes: D, y0, hAt: (x, z) => D.at(x, z) - y0, stageIndex: si, stageName: STAGE_NAMES[si] });
  const v = new THREE.Vector3(), isAt = (w, L) => Math.hypot(w[0] - L.px[0], w[1] - L.px[1]) < 1;
  const gates = [];
  for (let k = S.from; k < WP.length - 1; k++) {
    if (S.wp[k][2] === 'n') continue;
    gates.push({ s: tr.project(v.set(WP[k][0], 0, WP[k][1]), -1).s, n: gates.length + 1, w: GATE_W, at: S.wp[k][2] === 'mtn' ? 'mtn' : isAt(S.wp[k], LANDMARKS.fort) ? 'fort' : isAt(S.wp[k], LANDMARKS.oasis) ? 'oasis' : '' });
  }
  const len = tr.project(v.set(WP[WP.length - 1][0], 0, WP[WP.length - 1][1]), -1).s;
  tr.stage = { gates, len };
  layout(tr, D);
  log(`stage ${si + 1} ${STAGE_NAMES[si]}: ${(len / 1000).toFixed(1)} km, ${gates.length} waypoints (loop ${Math.round(tr.length)} m)`);
  return tr;
};
// What stands at the landmarks, in the world's frame (y from the sand), and what you can hit: tr.props for the world to draw,
// tr.blocks for the physics (circles {x, z, r}, or boxes {x, z, c, s, hx, hz}: half-sizes along the box's own x and z,
// turned by c = cos, s = sin of its yaw). Palms and camels keep clear of this stage's route.
function layout(tr, D) {
  const props = [], blocks = [], rnd = seeded(7), v = new THREE.Vector3(), h = tr.hAt;
  const clear = (x, z, m) => Math.abs(tr.project(v.set(x, 0, z), -1).lat) > m;
  // the oasis: its pond and rocks off to the north of the waypoint (every stage comes and goes to the west, south and
  // east), palms round the hollow, camels by the water
  const O = D.marks.oasis, px = O.x + 15, pz = O.z - 48;
  props.push({ m: 'oasis', x: px, z: pz, y: O.y - tr.y0 - 4.2, yaw: 0.4 });
  blocks.push({ x: px, z: pz, r: 17 });
  for (let i = 0; i < 22; i++) {
    const a = i / 22 * Math.PI * 2 + rnd() * 0.2, r = 24 + (i % 3) * 9 + rnd() * 5, x = O.x + Math.cos(a) * r, z = O.z + Math.sin(a) * r;
    if (Math.hypot(x - px, z - pz) < 20 || !clear(x, z, 13)) continue;
    props.push({ m: 'palm', x, z, y: h(x, z) - 0.3, yaw: rnd() * 6.28, s: 0.7 + rnd() * 0.35 });
    blocks.push({ x, z, r: 0.5 });
  }
  for (const [a, r, yaw] of [[0.2, 24, 2.2], [0.9, 23, 4.0], [-0.5, 26, 1.0], [1.5, 27, 0.4]]) {
    const x = px + Math.cos(a) * r, z = pz + Math.sin(a) * r; if (!clear(x, z, 12)) continue;
    props.push({ m: 'camel', x, z, y: h(x, z), yaw, phase: rnd() * 9 });
    blocks.push({ x, z, r: 1.4 });
  }
  // the mountain's two groves, where its own (giant) palms stood: oasis-sized ones, a few to each
  const MT = D.mtn;
  if (MT) for (const [gx, gz] of MT.meta.palms || []) {
    for (let i = 0; i < 6; i++) {
      const a = i / 6 * Math.PI * 2 + rnd() * 0.6, r = i ? 9 + rnd() * 14 : 0, x = MT.x + gx + Math.cos(a) * r, z = MT.z + gz + Math.sin(a) * r;
      if (!clear(x, z, 40)) continue;
      props.push({ m: 'palm', x, z, y: h(x, z) - 0.3, yaw: rnd() * 6.28, s: 0.75 + rnd() * 0.3 });
      blocks.push({ x, z, r: 0.5 });
    }
  }
  // the old fort: an enclosure 84 m square, its front wall across the route with the gateway in it, a second, much
  // wider gateway in the back wall (one stage leaves through it at an angle), towers at the corners, tents in the
  // yard either side of the track, obelisks before and inside, broken ruins outside
  const F = D.marks.fort, cu = Math.cos(FORT_DIR), su = Math.sin(FORT_DIR); // along the route (u) and across it (v)
  const piece = (f, u, vv, yaw, hx, hz) => {
    const x = F.x + cu * u - su * vv, z = F.z + su * u + cu * vv, ry = -(FORT_DIR + Math.PI / 2) + yaw; // its own x across the route
    const c = Math.cos(ry), s = Math.sin(ry), ys = [];
    for (const [a, b] of [[hx, hz], [-hx, hz], [hx, -hz], [-hx, -hz]]) ys.push(h(x + c * a + s * b, z - s * a + c * b));
    props.push({ m: 'fort' + f, x, z, y: Math.min(...ys) - 0.4, yaw: ry });
    blocks.push({ x, z, c, s, hx, hz });
  };
  for (const sg of [-1, 1]) {
    piece(8, 0, 12 * sg, 0, 1.97, 1.97); // the gateway's towers: 20 m clear between them
    piece(0, 0, 20.2 * sg, 0, 6, 1.27);
    piece(5, 0, 34 * sg, 0, 7.7, 2.6);
    piece(4, -16, 17 * sg, 0, 0.6, 1.8);
    piece(3, 16, 17 * sg, 0, 0.6, 1.8);
  }
  const DEEP = 84, Q = Math.PI / 2;
  for (const sg of [-1, 1]) {
    piece(8, 0, 42 * sg, 0, 1.97, 1.97); piece(8, DEEP, 42 * sg, 0, 1.97, 1.97); // corner towers
    for (let j = 0; j < 5; j++) piece(5, 9.7 + j * 15.4, 42 * sg, Q, 7.7, 2.6); // the side walls, the same pieces turned along the route
    piece(0, 76, 42 * sg, Q, 6, 1.27);
  }
  // the back wall: its gateway from 36 m on one side to 16 m on the other, where both stages cross it
  piece(8, DEEP, -38, 0, 1.97, 1.97); piece(8, DEEP, 18, 0, 1.97, 1.97);
  piece(5, DEEP, 27.7, 0, 7.7, 2.6); piece(0, DEEP, 36.5, 0, 6, 1.27);
  // tents in the yard, clear of both stages' lines through it
  for (const [u, vv, yaw] of [[12, 29, 0.1], [31, 31, -0.15], [52, 30, 0.12], [72, 31, -0.08], [12, -31, 0.2], [31, -33, -0.1], [51, -35, 0.15], [71, -36, -0.12]]) {
    const x = F.x + cu * u - su * vv, z = F.z + su * u + cu * vv, ry = -(FORT_DIR + Math.PI / 2) + yaw;
    props.push({ m: 'tent', x, z, y: h(x, z) - 0.15, yaw: ry });
    blocks.push({ x, z, c: Math.cos(ry), s: Math.sin(ry), hx: 3.2, hz: 3.2 });
  }
  piece(7, 3, 49.5, 0.08, 7.7, 1.75); // ruins: broken wall outside, on one side
  piece(1, -6, 62, 0.6, 6, 2.6);
  piece(2, -6, -62, -0.6, 5.95, 2.66);
  tr.props = props; tr.blocks = blocks;
}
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
// The dunes' sand: the mountain model's own (soft, smooth, stretched over about a kilometre, the look inside its basins),
// for all of the field, the mountain's cuts and the bank against it
let softT = null;
const SOFT_M = 1000; // metres one copy of it covers
function softSand() {
  if (softT) return softT;
  softT = loader.load(`models/desert/mtnsand.jpg?v=${VL}`); softT.wrapS = softT.wrapT = THREE.RepeatWrapping; softT.anisotropy = 8; return softT;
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
  const mat = KBMat({ map: softSand(), vertexColors: true, color: 0xffffff }, 'matte');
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
/* ---------------- Landmark props: oasis, palms, fort pieces, camels ---------------- */
function propGroup(m) { // a model with no wheels: its parts as they are
  const g = new THREE.Group();
  for (const p of m.parts) { const o = new THREE.Mesh(p.geo, p.mat); if (p.transparent) o.renderOrder = 2; g.add(o); }
  return g;
}
// Rock, sand, stone and leaves have no shine: the landmarks' materials made matte (not water; parseVehicle reads some
// of their names as car paint). Setting the gloss key keeps them matte when the gloss setting is switched.
function matte(m) {
  for (const p of m.parts) {
    const t = p.mat; if (!t || t.transparent || t.userData.gloss === 'matte') continue;
    t.userData.gloss = 'matte'; t.shininess = 4; t.specular.setScalar(0.02); t.reflectivity = 0; if (t.envMap) { t.envMap = null; t.needsUpdate = true; }
  }
  return m;
}
// The camel: one standing idle, baked from its skinned original into frames (tools/rally_camel.py, see LICENSE.md):
// header, then its first frame whole, then for each frame only the vertices that move (head, neck, tail). Each camel
// gets its own copy of the shape, played from its own point in the idle, only while it's being drawn.
let camelP = null;
function loadCamel() {
  return camelP || (camelP = Promise.all([fetch(`models/desert/camel.bin?v=${VL}`).then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.arrayBuffer(); }),
    new Promise((res, rej) => loader.load(`models/desert/camel.jpg?v=${VL}`, res, undefined, rej))]).then(([b, tex]) => {
    const dv = new DataView(b), nv = dv.getInt32(0, true), nt = dv.getInt32(4, true), nm = dv.getInt32(8, true), nf = dv.getInt32(12, true);
    const lo = [0, 1, 2].map(i => dv.getFloat32(16 + i * 4, true)), hi = [0, 1, 2].map(i => dv.getFloat32(28 + i * 4, true));
    const pad4 = n => n + ((4 - n % 4) % 4);
    let o = 40;
    const deq = (q, out) => { for (let i = 0; i < q.length; i++) out[i] = lo[i % 3] + q[i] / 65535 * (hi[i % 3] - lo[i % 3]); return out; };
    const pos = deq(new Uint16Array(b, o, nv * 3), new Float32Array(nv * 3)); o += nv * 6;
    const nrm = Float32Array.from(new Int8Array(b, o, nv * 3), x => x / 127); o += pad4(nv * 3);
    const uv = new Float32Array(b.slice(o, o + nv * 8)); o += nv * 8;
    const idx = new Uint16Array(b.slice(o, o + nt * 6)); o += pad4(nt * 6);
    const mv = new Uint16Array(b.slice(o, o + nm * 2)); o += pad4(nm * 2);
    const fp = [], fn = [];
    for (let f = 0; f < nf; f++) {
      fp.push(deq(new Uint16Array(b.slice(o, o + nm * 6)), new Float32Array(nm * 3))); o += pad4(nm * 6);
      fn.push(Float32Array.from(new Int8Array(b, o, nm * 3), x => x / 127)); o += pad4(nm * 3);
    }
    tex.flipY = false; tex.anisotropy = 4;
    const mat = KBMat({ map: tex, color: 0xffffff }, 'matte');
    return { pos, nrm, uv, idx, mv, fp, fn, nf, mat };
  }).catch(e => { camelP = null; log('camel: ' + e.message); throw e; }));
}
function camel(C, phase) {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(C.pos.slice(), 3)); geo.setAttribute('normal', new THREE.BufferAttribute(C.nrm.slice(), 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(C.uv, 2)); geo.setIndex(new THREE.BufferAttribute(C.idx, 1)); geo.computeBoundingSphere();
  geo.boundingSphere.radius += 0.5;
  const m = new THREE.Mesh(geo, C.mat); let last = -1;
  // kept on the shape (shared by copies of the world): copies get the same hook with R.hookCopies
  m.onBeforeRender = geo.userData.anim = () => { // the idle at 8 frames a second, eased between frames; once per frame however many eyes draw it
    const now = performance.now(); if (now - last < 12) return; last = now;
    const t = (now / 1000 + phase) * 8, f = Math.floor(t) % C.nf, g2 = (f + 1) % C.nf, a = t - Math.floor(t);
    const P = geo.attributes.position.array, N = geo.attributes.normal.array, A = C.fp[f], B = C.fp[g2], An = C.fn[f], Bn = C.fn[g2];
    for (let k = 0; k < C.mv.length; k++) {
      const v = C.mv[k] * 3, q = k * 3;
      P[v] = A[q] + (B[q] - A[q]) * a; P[v + 1] = A[q + 1] + (B[q + 1] - A[q + 1]) * a; P[v + 2] = A[q + 2] + (B[q + 2] - A[q + 2]) * a;
      N[v] = An[q] + (Bn[q] - An[q]) * a; N[v + 1] = An[q + 1] + (Bn[q + 1] - An[q + 1]) * a; N[v + 2] = An[q + 2] + (Bn[q + 2] - An[q + 2]) * a;
    }
    geo.attributes.position.needsUpdate = true; geo.attributes.normal.needsUpdate = true;
  };
  return m;
}
// The mountain pass: its model on its square, and sand wherever the cuts took it lower than the model's own ground (the
// cuts are valleys: tools/rally_mountain.py), the rock coming out where their slopes meet it; up their sides the fill is
// rock, textured from the side (a texture laid from above smears into streaks down a steep face). Round the outside,
// the sand banked against it from the dunes up to its edge and no further, and under that a strip of rock down the
// edge in case the bank falls short of the rim.
const ROCK_ABOVE = 10; // the cuts' sides are sand up to this many metres over the basin floor, rock above
const ROCK_SLOPE = 0.5; // and rock wherever steeper than this (rise over run across a triangle)
async function addMountain(g, D, y0) {
  const M = D.mtn, meta = M.meta, base = M.y - y0, half = M.half, N = M.N, cell = M.cell;
  const mdl = matte(await loadGLB('mtn', VL)), o = propGroup(mdl);
  o.position.set(M.x + meta.model[0], base + meta.model[1], M.z + meta.model[2]); g.add(o);
  const sand = KBMat({ map: softSand(), color: 0xffffff }, 'matte'); sand.side = THREE.DoubleSide;
  const rockTex = await new Promise(res => loader.load(`models/desert/mtnrock.jpg?v=${VL}`, res, undefined, () => res(null)));
  if (rockTex) { rockTex.wrapS = rockTex.wrapT = THREE.RepeatWrapping; rockTex.anisotropy = 4; }
  const rock = KBMat(rockTex ? { map: rockTex, color: new THREE.Color(0.438, 0.438, 0.438) } : { color: 0x5a463a }, 'matte'); rock.side = THREE.DoubleSide; // as dark as the model's own rock (its material darkens the same texture to 44%)
  const pos = [], uv = [], ix = [], rpos = [], ruv = []; // rpos/ruv: rock, a triangle at a time (each laid from its own side)
  const RT = 300; // metres one copy of the rock texture covers: the model's own rock is stretched about this much
  const rockTri = (A, B, C) => {
    const ux = B[0] - A[0], uy = B[1] - A[1], uz = B[2] - A[2], vx = C[0] - A[0], vy = C[1] - A[1], vz = C[2] - A[2];
    const nx = Math.abs(uy * vz - uz * vy), ny = Math.abs(uz * vx - ux * vz), nz = Math.abs(ux * vy - uy * vx);
    for (const P of [A, B, C]) { rpos.push(P[0], P[1], P[2]); ruv.push(...(ny >= nx && ny >= nz ? [P[0], P[2]] : nx >= nz ? [P[2], P[1]] : [P[0], P[1]]).map(v => v / RT)); }
  };
  // the cuts: every grid square with a corner the cuts lowered, at the cut ground (where a corner wasn't lowered,
  // that's the model's own ground, so the fill meets it), and two squares further round, 3 m under the rock where the
  // rock is still there (so it only shows through a gap at a cut's edge, never through the rock)
  const cut = new Uint8Array(N * N); for (let i = 0; i < N * N; i++) cut[i] = M.cut[i] < M.orig[i] - 0.02 ? 1 : 0;
  const wide = cut.slice();
  for (let k = 0; k < N; k++) for (let i = 0; i < N; i++) if (cut[k * N + i]) for (let dk = -2; dk <= 2; dk++) for (let di = -2; di <= 2; di++) { const kk = k + dk, ii = i + di; if (kk >= 0 && ii >= 0 && kk < N && ii < N) wide[kk * N + ii] = 1; }
  const P = (i, k) => { const q = k * N + i; return [M.x - half + i * cell, base + M.cut[q] - (cut[q] ? 0.05 : 3), M.z - half + k * cell]; };
  const vid = new Int32Array(N * N).fill(-1), vert = (i, k) => {
    const q = k * N + i; if (vid[q] >= 0) return vid[q];
    const p = P(i, k); vid[q] = pos.length / 3; pos.push(...p); uv.push(p[0] / SOFT_M, p[2] / SOFT_M); return vid[q];
  };
  for (let k = 0; k < N - 1; k++) for (let i = 0; i < N - 1; i++) {
    if (!(wide[k * N + i] || wide[k * N + i + 1] || wide[(k + 1) * N + i] || wide[(k + 1) * N + i + 1])) continue;
    const hs = [M.cut[k * N + i], M.cut[k * N + i + 1], M.cut[(k + 1) * N + i], M.cut[(k + 1) * N + i + 1]];
    // a triangle is rock if it's high up the side or steeper than about 1 in 2: the cuts' walls are stone right down
    // to the floor (sand up them met the model's rock in a row of teeth), and only the floor is sand
    for (const [A, B, C, ha, hb, hc] of [[[i, k], [i, k + 1], [i + 1, k], hs[0], hs[2], hs[1]], [[i + 1, k], [i, k + 1], [i + 1, k + 1], hs[1], hs[2], hs[3]]]) {
      if (Math.max(ha, hb, hc) > ROCK_ABOVE || Math.max(ha, hb, hc) - Math.min(ha, hb, hc) > cell * ROCK_SLOPE) rockTri(P(...A), P(...B), P(...C));
      else ix.push(vert(...A), vert(...B), vert(...C));
    }
  }
  // the mountain's face round the edge: every 5 m, from its ground at the edge leaning out and down into the sand
  // (steeper than the bank, so the bank covers it a few metres out and the rock goes into the sand, not the sand up it)
  const step = 5, n = Math.round(2 * half / step), FACE_S = 1.3;
  for (const [ax, az, dx, dz] of [[-1, -1, 1, 0], [1, -1, 0, 1], [1, 1, -1, 0], [-1, 1, 0, -1]]) {
    let prev = null; const ox = dz ? ax : 0, oz = dx ? az : 0; // outwards from this side
    for (let i = 0; i <= n; i++) {
      const x = M.x + ax * half + dx * i * step, z = M.z + az * half + dz * i * step, hx = Math.max(-half, Math.min(half, x - M.x)) * 0.999 + M.x, hz = Math.max(-half, Math.min(half, z - M.z)) * 0.999 + M.z;
      const top = Math.max(0, M.hCut(hx, hz)), out = (top + 8) / FACE_S;
      const cur = [[x + ox * out, base - 8, z + oz * out], [x, base + top, z]];
      if (prev) { rockTri(prev[0], cur[0], prev[1]); rockTri(prev[1], cur[0], cur[1]); }
      prev = cur;
    }
  }
  const sg = new THREE.BufferGeometry(); sg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); sg.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  sg.setIndex(ix); sg.computeVertexNormals(); g.add(new THREE.Mesh(sg, sand));
  const rg = new THREE.BufferGeometry(); rg.setAttribute('position', new THREE.Float32BufferAttribute(rpos, 3)); rg.setAttribute('uv', new THREE.Float32BufferAttribute(ruv, 2));
  rg.computeVertexNormals(); g.add(new THREE.Mesh(rg, rock));
  // the sand bank round the outside: the dune grid's cells that touch the square, finer, from the bank's own height,
  // up to the square's edge (its grid lines include the edge, so nothing of it reaches inside)
  const B = M.band, lines = (a0, a1, e0, e1) => { const L = new Set(); for (let v = a0; v <= a1 + 1e-6; v += 4) L.add(+v.toFixed(3)); for (const v of [a1, e0, e1]) L.add(+v.toFixed(3)); return [...L].sort((p, q) => p - q); };
  const XS = lines(B.x0, B.x1, M.x - half, M.x + half), ZS = lines(B.z0, B.z1, M.z - half, M.z + half), nx = XS.length;
  const bp = [], buv = [], bix = [];
  // where a cut reaches the square's edge, the bank's edge row starts at the cut's own floor (it started 3 m under the rim
  // all round, which left a step and a see-through slot at each way in and out of the canyon)
  const onEdge = (x, z) => (Math.abs(Math.abs(x - M.x) - half) < 1e-3 && Math.abs(z - M.z) <= half + 1e-3) || (Math.abs(Math.abs(z - M.z) - half) < 1e-3 && Math.abs(x - M.x) <= half + 1e-3);
  const cutAt = (x, z) => { const i = Math.round((x - M.x + half) / cell), k = Math.round((z - M.z + half) / cell); for (let dk = -1; dk <= 1; dk++) for (let di = -1; di <= 1; di++) { const ii = i + di, kk = k + dk; if (ii >= 0 && kk >= 0 && ii < N && kk < N && cut[kk * N + ii]) return true; } return false; };
  for (const z of ZS) for (const x of XS) {
    let yb = M.bankAt(x, z) - y0;
    if (onEdge(x, z) && cutAt(x, z)) yb = base + M.hCut(Math.max(-half, Math.min(half, x - M.x)) * 0.999 + M.x, Math.max(-half, Math.min(half, z - M.z)) * 0.999 + M.z) - 0.05;
    bp.push(x, yb, z); buv.push(x / SOFT_M, z / SOFT_M);
  }
  for (let k = 0; k < ZS.length - 1; k++) for (let i = 0; i < nx - 1; i++) {
    if (M.inside((XS[i] + XS[i + 1]) / 2, (ZS[k] + ZS[k + 1]) / 2)) continue;
    const a = k * nx + i, b2 = a + 1, c = a + nx, d = c + 1; bix.push(a, c, b2, b2, c, d);
  }
  const bg = new THREE.BufferGeometry(); bg.setAttribute('position', new THREE.Float32BufferAttribute(bp, 3)); bg.setAttribute('uv', new THREE.Float32BufferAttribute(buv, 2)); bg.setIndex(bix); bg.computeVertexNormals();
  const nr = bg.attributes.normal.array, col = new Float32Array(nr.length), sun = new THREE.Vector3(0.45, 0.8, 0.4).normalize(); // shaded like the dunes
  for (let v = 0; v < nr.length / 3; v++) { const l = nr[v * 3] * sun.x + nr[v * 3 + 1] * sun.y + nr[v * 3 + 2] * sun.z, kk = 0.78 + 0.3 * Math.max(0, l); col[v * 3] = kk; col[v * 3 + 1] = kk * 0.97; col[v * 3 + 2] = kk * 0.92; }
  bg.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.add(new THREE.Mesh(bg, KBMat({ map: softSand(), vertexColors: true, color: 0xffffff }, 'matte')));
}
// A tent in the fort's yard: a striped canvas ridge on poles, open at the front, 6.4 m by 4.4 m
let tentParts = null;
function fortTent() {
  if (!tentParts) {
    const cv = document.createElement('canvas'); cv.width = 64; cv.height = 8; const c = cv.getContext('2d');
    for (let i = 0; i < 8; i++) { c.fillStyle = i % 2 ? '#7a4a2a' : '#d9c7a2'; c.fillRect(i * 8, 0, 8, 8); }
    const t = new THREE.CanvasTexture(cv); t.wrapS = t.wrapT = THREE.RepeatWrapping;
    tentParts = { canvas: KBMat({ map: t, color: 0xffffff, side: THREE.DoubleSide }, 'matte'), plain: KBMat({ color: 0xcdb991, side: THREE.DoubleSide }, 'matte'), pole: KBMat({ color: 0x5b4632 }, 'satin') };
  }
  const T = tentParts, g = new THREE.Group(), W = 4.4, L = 6.4, eave = 1.3, peak = 2.6, sl = Math.hypot(W / 2, peak - eave), ang = Math.atan2(peak - eave, W / 2);
  for (const sx of [-1, 1]) { // the two roof slopes, then low side walls down to the sand
    const r = new THREE.Mesh(new THREE.PlaneGeometry(L, sl), T.canvas); r.rotation.set(-Math.PI / 2 + sx * (Math.PI / 2 - ang), 0, 0, 'YXZ'); r.rotation.y = Math.PI / 2;
    r.position.set(sx * W / 4, (peak + eave) / 2, 0); g.add(r);
    const w = new THREE.Mesh(new THREE.PlaneGeometry(L, eave), T.plain); w.rotation.y = Math.PI / 2; w.position.set(sx * W / 2, eave / 2, 0); g.add(w);
  }
  const sh = new THREE.Shape(); sh.moveTo(-W / 2, 0); sh.lineTo(-W / 2, eave); sh.lineTo(0, peak); sh.lineTo(W / 2, eave); sh.lineTo(W / 2, 0); sh.lineTo(-W / 2, 0);
  const back = new THREE.Mesh(new THREE.ShapeGeometry(sh), T.plain); back.position.z = -L / 2; g.add(back);
  for (const z of [-L / 2, 0, L / 2]) { const pl = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, peak, 6), T.pole); pl.position.set(0, peak / 2, z); g.add(pl); }
  return g;
}
async function addProps(g, tr) {
  const names = [...new Set(tr.props.filter(p => p.m !== 'camel' && p.m !== 'tent').map(p => p.m))];
  const models = {}; await Promise.all(names.map(n => loadGLB(n, VL).then(m => { models[n] = matte(m); }).catch(() => null)));
  const C = tr.props.some(p => p.m === 'camel') ? await loadCamel().catch(() => null) : null;
  for (const p of tr.props) {
    const o = p.m === 'camel' ? C && camel(C, p.phase) : p.m === 'tent' ? fortTent() : models[p.m] && propGroup(models[p.m]); if (!o) continue;
    o.position.set(p.x, p.y, p.z); o.rotation.y = p.yaw || 0; if (p.s) o.scale.setScalar(p.s); g.add(o);
  }
}
// The table's version of the stage (the full one is for full size only): the dune field as a block of sand standing on
// the table (dunes on top, sides following their edge down to base, the table's own slab hidden), the stage's route
// alone (not the loop back round that nobody drives), red marks at the gates, and little marks for the oasis and fort.
// base: the slab's underside (where the table is); hw, lift: the table route's half-width and height over the ground.
R.mini = (tr, base, hw, lift) => {
  const D = tr.dunes, y0 = tr.y0, g = new THREE.Group(), h = (x, z) => D.at(x, z) - y0, half = D.size / 2, n = 129;
  const t = terrainMesh(h, -half, -half, D.size, n, 24, true);
  t.material = KBMat({ color: 0xd8ae78, vertexColors: true }, 'matte'); g.add(t);
  // the sides: from the dunes' edge straight down to the table
  const sp = [], si = [], step = D.size / (n - 1);
  for (const [ax, az, dx, dz] of [[-half, -half, step, 0], [half, -half, 0, step], [half, half, -step, 0], [-half, half, 0, -step]]) {
    const o = sp.length / 3;
    for (let i = 0; i < n; i++) { const x = ax + dx * i, z = az + dz * i; sp.push(x, h(x, z), z, x, base, z); }
    for (let i = 0; i < n - 1; i++) { const a = o + i * 2; si.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
  }
  const sg = new THREE.BufferGeometry(); sg.setAttribute('position', new THREE.Float32BufferAttribute(sp, 3)); sg.setIndex(si); sg.computeVertexNormals();
  const sides = new THREE.Mesh(sg, KBMat({ color: 0xb98d5c }, 'matte')); sides.material.side = THREE.DoubleSide; g.add(sides);
  // the route: the stage only, a ribbon over the sand
  const L = tr.length, len = tr.stage.len, p = new THREE.Vector3(), tan = new THREE.Vector3(), rp = [], ri = [];
  for (let s = 0, k = 0; s <= len; s += 12, k++) {
    tr.at(Math.min(s, len) / L, p, tan);
    for (const sg2 of [-1, 1]) { const x = p.x + tan.z * hw * sg2, z = p.z - tan.x * hw * sg2; rp.push(x, h(x, z) + lift, z); }
    if (k) { const a = (k - 1) * 2; ri.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); }
  }
  const rg = new THREE.BufferGeometry(); rg.setAttribute('position', new THREE.Float32BufferAttribute(rp, 3)); rg.setIndex(ri); rg.computeVertexNormals();
  const route = new THREE.Mesh(rg, KBMat({ color: 0x6b4a2e }, 'matte')); route.material.side = THREE.DoubleSide; g.add(route);
  const gateM = KBMat({ color: 0xd2342b }, 'satin');
  for (const gt of [{ s: 0 }, ...tr.stage.gates, { s: len }]) {
    tr.at(gt.s / L, p, tan); const m = new THREE.Mesh(new THREE.CylinderGeometry(hw * 0.9, hw * 0.9, hw * 1.6, 10), gateM);
    m.position.set(p.x, h(p.x, p.z) + hw * 0.8, p.z); g.add(m);
  }
  // the oasis's pond and palms, the fort's two wall blocks either side of its gateway
  const O = D.marks.oasis, F = D.marks.fort;
  const pond = new THREE.Mesh(new THREE.CircleGeometry(45, 20), KBMat({ color: 0x4f9aa8 }, 'satin'));
  pond.rotation.x = -Math.PI / 2; pond.position.set(O.x + 15, O.y - y0 + 0.5, O.z - 48); g.add(pond);
  const palmM = KBMat({ color: 0x3e6b34 }, 'matte');
  for (let i = 0; i < 9; i++) { const a = i / 9 * Math.PI * 2, m = new THREE.Mesh(new THREE.ConeGeometry(9, 26, 6), palmM); m.position.set(O.x + Math.cos(a) * 60, O.y - y0 + 13, O.z + Math.sin(a) * 60); g.add(m); }
  const fortM = KBMat({ color: 0xb48a5e }, 'matte'), c = Math.cos(FORT_DIR), s2 = Math.sin(FORT_DIR);
  const fb = (u, v, lu, lv) => { const m = new THREE.Mesh(new THREE.BoxGeometry(lu, 22, lv), fortM); m.position.set(F.x + c * u - s2 * v, F.y - y0 + 11, F.z + s2 * u + c * v); m.rotation.y = -FORT_DIR; g.add(m); };
  for (const v of [-38, 38]) fb(0, v, 14, 56); // the front wall either side of the gateway
  for (const v of [-66, 66]) fb(66, v, 132, 14); // the side walls (the table's fort is drawn about half again as big)
  fb(132, -63, 14, 6); fb(132, 47, 14, 38); // the back wall either side of its gateway
  return g;
};
R.hookCopies = root => root.traverse(o => { if (o.geometry && o.geometry.userData.anim) o.onBeforeRender = o.geometry.userData.anim; });
R.world = async tr => {
  const D = tr.dunes || await R.loadDunes(), y0 = tr.y0, g = new THREE.Group(); g.name = 'desert';
  await Promise.all(['truck.lod', 'buggy.lod', 'car.lod'].map(n => loadGLB(n).catch(() => null))); // the parked ones, whole before the world is copied
  const h = (x, z) => D.at(x, z) - y0;
  // the dune field, and lower-detail sand out to the horizon, with a hole where the field is (a layer under the field
  // showed through the deep hollows); its inner edge meets the field's own edge
  // (the dune field leaves a hole where the mountain stands: the mountain's model and cliffs are its ground there)
  // the dunes, all but the cells round the mountain (its sand bank is drawn on its own, up to the square's edge and no further)
  g.add(terrainMesh((x, z) => D.atBase(x, z) - y0, -D.size / 2, -D.size / 2, D.size, D.n, SOFT_M, true, D.mtn ? (x, z) => D.mtn.inBand(x, z) : undefined));
  const far = 24000, edge = D.edge - y0, half = D.size / 2;
  g.add(terrainMesh((x, z) => {
    const out = Math.max(Math.abs(x), Math.abs(z)) - half;
    if (out < 1) return h(Math.max(-half, Math.min(half, x)), Math.max(-half, Math.min(half, z)));
    const k = Math.min(1, out / 900), n = Math.sin(x * 0.0021 + Math.cos(z * 0.0013) * 2) * Math.cos(z * 0.0017 + Math.sin(x * 0.0009)) * 40 + Math.sin(x * 0.006 + z * 0.004) * 8;
    return edge - 0.4 + Math.max(-8, n) * k;
  }, -far / 2, -far / 2, far, 97, SOFT_M, true, (x, z) => Math.abs(x) < half && Math.abs(z) < half));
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
  const nearMark = (x, z) => Object.entries(D.marks).some(([k, m]) => k === 'mtn' ? D.mtn && D.mtn.inside(x, z, -30) : Math.hypot(x - m.x, z - m.z) < 90); // no stakes in the oasis, the fort or the mountain
  for (let s = 120; s < len - 60 && k < nS; s += 120) for (const sg of [-1, 1]) {
    tr.at(s / L, p, tan); const x = p.x + tan.z * 14 * sg, z = p.z - tan.x * 14 * sg, y = h(x, z);
    if (nearMark(x, z)) continue;
    M4.makeTranslation(x, y + 0.7, z); sm.setMatrixAt(k, M4); M4.makeTranslation(x, y + 1.5, z); tm.setMatrixAt(k, M4); k++;
  }
  sm.count = tm.count = k; g.add(sm, tm);
  // gates, start and finish
  const gateAt = (s, w, text) => {
    tr.at(((s % L) + L) % L / L, p, tan); const nx = tan.z, nz = -tan.x;
    const A = { x: p.x + nx * w, z: p.z + nz * w }, B = { x: p.x - nx * w, z: p.z - nz * w }; A.y = h(A.x, A.z); B.y = h(B.x, B.z);
    arch(g, A, B, text);
  };
  for (const gt of tr.stage.gates) if (gt.at === 'fort') fortSign(gt); else gateAt(gt.s, gt.w, gt.at === 'oasis' ? `WAYPOINT ${gt.n}  ·  OASIS` : gt.at === 'mtn' ? `WAYPOINT ${gt.n}  ·  CANYON` : `WAYPOINT ${gt.n}  ·  PITSIDE`);
  // at the fort the gateway is the gate: just a banner across it, between the towers' tops
  function fortSign(gt) {
    tr.at(gt.s / L, p, tan); const F = D.marks.fort, y = F.y - tr.y0 + 9.5, nx = -Math.sin(FORT_DIR), nz = Math.cos(FORT_DIR);
    arch(g, { x: F.x + nx * 10.2, z: F.z + nz * 10.2, y: y - 9.5 }, { x: F.x - nx * 10.2, z: F.z - nz * 10.2, y: y - 9.5 }, `WAYPOINT ${gt.n}  ·  OLD FORT`);
  }
  await addProps(g, tr);
  if (D.mtn) await addMountain(g, D, y0).catch(e => log('mountain: ' + e.message));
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
// haze: the dunes fade into a warm, dusty horizon (the fog's colour is the sky's at the horizon, so they meet without a seam)
R.SKY = { top: 0x3f86cc, hor: 0xf0d9b0, bot: 0xd2ad78, fog: 0xeed7ad, ground: 0xd2ad78, fogNear: 260, fogFar: 4200 };

/* ---------------- Dust and tyre tracks (drive.js calls R.fx.update every frame of a stage) ---------------- */
// Dust: one pool of soft, camera-facing puffs, all drawn in one go. Every vehicle on the ground kicks them up behind its
// rear wheels (more the faster it goes); they billow out and up, slow, grow, drift back down and fade as they settle.
// Tracks: a ribbon of tyre marks behind every vehicle, laid a metre and a half at a time into one fixed-size strip that
// reuses its oldest pieces, so a long race costs no more than a short one. Puffs close to your eyes fade out (a screenful of
// see-through dust right in front of you is what costs the headset the most). Both are shared by the table model and the
// full-size stage (one copy in each, the same shapes).
R.fx = (() => {
  const MAXP = 560, MAXQ = 12000, SEG = 1.5; // about 30 s of the whole field's tracks
  let made = false, iPos, iSA, dustGeo, trackGeo, tPos, meshes = [], n = 0, q = 0, qMin = Infinity, qMax = -1, wrapped = false;
  const P = new Float32Array(MAXP * 3), Vv = new Float32Array(MAXP * 3), age = new Float32Array(MAXP).fill(99), life = new Float32Array(MAXP).fill(1), s0 = new Float32Array(MAXP), a0 = new Float32Array(MAXP);
  const marks = new Map(), owed = new Map();
  function make() {
    made = true;
    const base = new THREE.PlaneGeometry(1, 1);
    dustGeo = new THREE.InstancedBufferGeometry(); dustGeo.index = base.index; dustGeo.setAttribute('position', base.attributes.position); dustGeo.setAttribute('uv', base.attributes.uv);
    iPos = new THREE.InstancedBufferAttribute(new Float32Array(MAXP * 3), 3); iSA = new THREE.InstancedBufferAttribute(new Float32Array(MAXP * 2), 2);
    iPos.setUsage(THREE.DynamicDrawUsage); iSA.setUsage(THREE.DynamicDrawUsage);
    dustGeo.setAttribute('iPos', iPos); dustGeo.setAttribute('iSA', iSA); dustGeo.instanceCount = MAXP;
    const tp = new Float32Array(MAXQ * 4 * 3), tuv = new Float32Array(MAXQ * 4 * 2), ti = new Uint32Array(MAXQ * 6);
    for (let k = 0; k < MAXQ; k++) { tuv.set([0, 0, 1, 0, 0, 1, 1, 1], k * 8); ti.set([k * 4, k * 4 + 2, k * 4 + 1, k * 4 + 1, k * 4 + 2, k * 4 + 3], k * 6); }
    trackGeo = new THREE.BufferGeometry(); tPos = new THREE.BufferAttribute(tp, 3); tPos.setUsage(THREE.DynamicDrawUsage);
    trackGeo.setAttribute('position', tPos); trackGeo.setAttribute('uv', new THREE.BufferAttribute(tuv, 2)); trackGeo.setIndex(new THREE.BufferAttribute(ti, 1)); trackGeo.setDrawRange(0, 0);
  }
  const dustMat = () => new THREE.ShaderMaterial({
    transparent: true, depthWrite: false,
    uniforms: { col: { value: new THREE.Color(0xd9bb8c) } },
    vertexShader: 'attribute vec3 iPos; attribute vec2 iSA; varying vec2 vUv; varying float vA; void main(){ vUv = uv; vA = iSA.y; vec4 mv = modelViewMatrix * vec4(iPos, 1.0); float k = length(modelViewMatrix[0].xyz); mv.xy += position.xy * iSA.x * k; vA *= smoothstep(2.5 * k, 7.0 * k, -mv.z); gl_Position = projectionMatrix * mv; }',
    fragmentShader: 'uniform vec3 col; varying vec2 vUv; varying float vA; void main(){ vec2 d = vUv - 0.5; float r = length(d) * 2.0; if (r > 1.0) discard; float a = (1.0 - r * r) * (0.75 + 0.25 * sin(d.x * 23.0 + d.y * 17.0)); gl_FragColor = vec4(col, a * vA); }'
  });
  const trackMat = () => new THREE.MeshBasicMaterial({ color: 0x8c6a44, transparent: true, opacity: 0.32, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8 });
  const maskOf = o => { let m = null; o.traverse(c => { if (m == null && c.isMesh) m = c.layers.mask; }); return m == null ? o.layers.mask : m; };
  // puts a dust and a tracks mesh beside each of the given vehicle copies (the table's and the full-size one), once
  function attach(copies) {
    if (!made) make();
    for (const c of copies) {
      if (!c || !c.parent || meshes.some(m => m.parent === c.parent)) continue;
      const d = new THREE.Mesh(dustGeo, dustMat()), t = new THREE.Mesh(trackGeo, trackMat());
      d.frustumCulled = t.frustumCulled = false; d.renderOrder = 3; t.renderOrder = 1; d.layers.mask = t.layers.mask = maskOf(c);
      c.parent.add(t, d); meshes.push(d, t);
    }
  }
  function emit(x, y, z, vx, vz, spread) {
    const i = n; n = (n + 1) % MAXP;
    P[i * 3] = x; P[i * 3 + 1] = y; P[i * 3 + 2] = z;
    Vv[i * 3] = vx + (Math.random() - 0.5) * spread; Vv[i * 3 + 1] = 1.2 + Math.random() * 2.2; Vv[i * 3 + 2] = vz + (Math.random() - 0.5) * spread;
    age[i] = 0; life[i] = 2.2 + Math.random() * 1.8; s0[i] = 0.7 + Math.random() * 0.6; a0[i] = 0.22 + Math.random() * 0.16;
  }
  function lay(ax, az, bx, bz, h) { // one piece of tyre mark, a wheel's width, from a to b
    const dx = bx - ax, dz = bz - az, l = Math.hypot(dx, dz) || 1, nx = -dz / l * 0.2, nz = dx / l * 0.2, k = q * 12, A = tPos.array;
    A[k] = ax + nx; A[k + 1] = h(ax + nx, az + nz) + 0.06; A[k + 2] = az + nz;
    A[k + 3] = ax - nx; A[k + 4] = h(ax - nx, az - nz) + 0.06; A[k + 5] = az - nz;
    A[k + 6] = bx + nx; A[k + 7] = h(bx + nx, bz + nz) + 0.06; A[k + 8] = bz + nz;
    A[k + 9] = bx - nx; A[k + 10] = h(bx - nx, bz - nz) + 0.06; A[k + 11] = bz - nz;
    qMin = Math.min(qMin, q); qMax = Math.max(qMax, q); q++; if (q >= MAXQ) { q = 0; wrapped = true; }
  }
  // ents: { key, x, y, z, h, v, air, len, w, show } for every vehicle; tr: the stage (its hAt); dt in seconds
  function update(dt, ents, tr, copies) {
    attach(copies); if (!made || !tr || !tr.hAt) return;
    dt = Math.min(dt, 0.05); const h = tr.hAt;
    for (const e of ents) {
      if (!e.show) continue;
      const fx = Math.sin(e.h), fz = Math.cos(e.h), lx = fz, lz = -fx, sp = Math.abs(e.v), gy = h(e.x, e.z), ground = !e.air && e.y - gy < 0.6;
      // dust: from both rear wheels, more as the speed builds (a truck more, a bike less)
      if (ground && sp > 4) {
        let due = (owed.get(e.key) || 0) + dt * Math.min(26, (sp - 4) * 0.9) * (e.kind === 'truck' ? 1.4 : e.kind === 'bike' ? 0.6 : 1);
        while (due >= 1) {
          due -= 1; const sd = Math.random() < 0.5 ? -1 : 1, bx = e.x - fx * e.len * 0.42 + lx * e.w * 0.42 * sd, bz = e.z - fz * e.len * 0.42 + lz * e.w * 0.42 * sd;
          emit(bx, h(bx, bz) + 0.3, bz, fx * e.v * 0.12 - fx * 2.5, fz * e.v * 0.12 - fz * 2.5, 2.6);
        }
        owed.set(e.key, due);
      }
      // tracks: a piece for each rear wheel every metre and a half on the ground
      const m = marks.get(e.key);
      if (!ground || sp < 0.5) { marks.delete(e.key); continue; }
      if (!m) { marks.set(e.key, { x: e.x, z: e.z }); continue; }
      const d = Math.hypot(e.x - m.x, e.z - m.z);
      if (d > 40) { marks.set(e.key, { x: e.x, z: e.z }); continue; } // put back on the route: no mark across the gap
      if (d < SEG) continue;
      const half = e.w * 0.4, mfx = (e.x - m.x) / d, mfz = (e.z - m.z) / d, mlx = mfz, mlz = -mfx;
      for (const sd of e.kind === 'bike' ? [0] : [-1, 1]) lay(m.x + mlx * half * sd, m.z + mlz * half * sd, e.x + mlx * half * sd, e.z + mlz * half * sd, h);
      m.x = e.x; m.z = e.z;
    }
    // dust moves: drag slows it, it rises then settles back down, grows and fades
    const drag = Math.exp(-1.6 * dt), A = iPos.array, S = iSA.array;
    for (let i = 0; i < MAXP; i++) {
      if (age[i] >= life[i]) { S[i * 2 + 1] = 0; continue; }
      age[i] += dt; const t = age[i] / life[i];
      Vv[i * 3] *= drag; Vv[i * 3 + 2] *= drag; Vv[i * 3 + 1] = Vv[i * 3 + 1] * drag - 0.9 * dt;
      P[i * 3] += Vv[i * 3] * dt; P[i * 3 + 1] += Vv[i * 3 + 1] * dt; P[i * 3 + 2] += Vv[i * 3 + 2] * dt;
      A[i * 3] = P[i * 3]; A[i * 3 + 1] = P[i * 3 + 1]; A[i * 3 + 2] = P[i * 3 + 2];
      S[i * 2] = s0[i] * (1 + t * 3.5); S[i * 2 + 1] = a0[i] * Math.min(1, age[i] * 8) * Math.pow(1 - t, 1.4);
    }
    iPos.needsUpdate = true; iSA.needsUpdate = true;
    if (qMax >= 0) {
      tPos.updateRange.offset = qMin * 12; tPos.updateRange.count = (qMax - qMin + 1) * 12; tPos.needsUpdate = true; qMin = Infinity; qMax = -1;
      trackGeo.setDrawRange(0, (wrapped ? MAXQ : q) * 6);
    }
    for (const m of meshes) m.visible = true;
  }
  // a new stage, or leaving it: no dust in the air, no old tracks
  function reset() {
    age.fill(99); marks.clear(); owed.clear(); q = 0; wrapped = false; qMin = Infinity; qMax = -1;
    if (made) { iSA.array.fill(0); iSA.needsUpdate = true; trackGeo.setDrawRange(0, 0); }
    for (const m of meshes) { if (m.parent) m.parent.remove(m); m.material.dispose(); }
    meshes = [];
  }
  return { update, reset };
})();

/* ---------------- The desert garage (garage.js, look 'desert') ---------------- */
// Everything here is in the garage's own frame: floor y = 0, the open front at -z (Dfront), the walls at x = +-W/2.
R.garage = async (G) => {
  const D = await R.loadDunes(), g = new THREE.Group(); g.name = 'desert-garage';
  const { W, Dfront, Dback, Ht } = G;
  // its own sky dome, well out past the dunes' horizon (the garage's sky didn't show in the desert look: your room did)
  {
    const sg = new THREE.SphereGeometry(1300, 32, 16), cols = [], top = new THREE.Color(R.SKY.top), hor = new THREE.Color(R.SKY.hor), c = new THREE.Color();
    const pa = sg.attributes.position; for (let i = 0; i < pa.count; i++) { const h = Math.max(0, pa.getY(i) / 1300); c.copy(hor).lerp(top, Math.pow(h, 0.55)); cols.push(c.r, c.g, c.b); }
    sg.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
    const sky = new THREE.Mesh(sg, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, depthWrite: false, fog: false }));
    sky.name = 'desert-sky'; sky.renderOrder = -3; sky.frustumCulled = false; g.add(sky);
  }
  // dunes all round: the field sits out in front, the garage on the flat sand at its southern edge
  const OZ = 1750, base = D.at(0, OZ);
  const h = (x, z) => { const r = Math.hypot(x, z), raw = D.at(x, z + OZ) - base, k = Math.min(1, Math.max(0, (r - 25) / 140)); return -0.06 + raw * k * k * (3 - 2 * k); };
  g.add(terrainMesh(h, -900, -1600, 1800, 129, SOFT_M, true));
  const far = 12000;
  g.add(terrainMesh((x, z) => { // out past the detailed sand: blends from its edge into big, low dunes to the horizon
    const out = Math.max(Math.abs(x) - 900, -1600 - z, z - 200); if (out < 0) return h(x, z) - 4;
    const k = Math.min(1, out / 700), cx = Math.max(-900, Math.min(900, x)), cz = Math.max(-1600, Math.min(200, z));
    return h(cx, cz) * (1 - k) + ((D.edge - base) + Math.sin(x * 0.002 + Math.cos(z * 0.0013) * 2) * Math.cos(z * 0.0017) * 35) * k;
  }, -far / 2, -far / 2, far, 65, SOFT_M, true));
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
