// Pitside pit garage: a fully virtual team garage built around the circuit table, with the pit lane,
// track and a grandstand out of the open front, and a pitwall stand across the pit lane you can jump to.
// Full-size cars drive down the straight and through the pit lane from the live or replay data, and the
// garage and pitwall screens show timing, the track map, weather and live camera views.
// Loaded on demand by index.html.
// In the headset the garage replaces your room; an optional cut-out window shows your real room (your TV).
// On an iPad or phone it's the background behind the table.
(function () {
'use strict';
const KB = window.KB, THREE = KB.THREE, App = KB.App, renderer = KB.renderer, scene = KB.scene;
const GARAGE_BUILD = 30;

/* ---------------- Materials ---------------- */
const toon = (c, gloss) => KBMat({ color: c }, gloss);
const paint = c => KBMat({ color: c, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 }, 'plastic');
const M = {
  floor: toon(0xb7bcc0, 'polished'), line: paint(0xe8c33a), white: toon(0xeeeeea, 'plastic'), paintWhite: paint(0xeeeeea), wall: toon(0x353d43), back: toon(0x2a3136),
  ceil: toon(0x22282c), steel: toon(0x6f7a82, 'metal'), dark: toon(0x1c1f22, 'carbon'), rubber: toon(0x17191b, 'matte'), asphalt: toon(0x3b4349, 'asphalt'),
  grass: toon(0x5b8a4e, 'matte'), concrete: toon(0x9aa1a6, 'matte'), stand: toon(0x7d8c99), roof: toon(0xeef0f1, 'metal'),
  glow: new THREE.MeshBasicMaterial({ color: 0xf4f6f8 }), screenOff: new THREE.MeshBasicMaterial({ color: 0x0e1215 }),
  inWall: toon(0x353d43), inBack: toon(0x2a3136) // your own garage's walls, so the casino look doesn't repaint the whole pit row
};
let teamMat = toon(0xd2342b, 'paint'); teamMat.side = THREE.DoubleSide; // also paints the show car, whose thin wings need both sides
// the show car's own paint: your race car's colour (Car setup ▸ Colour), apart from the garage's team colour
const carMat = toon(0xd2342b, 'paint'); carMat.side = THREE.DoubleSide;
const carHex = () => (window.KBDrive && KBDrive.setup && KBDrive.setup.cfg.color) || '#D2342B';
const garageDark = toon(0x1c1f22, 'carbon'); garageDark.side = THREE.DoubleSide;
function outsideWindow(mat) { // don't draw this where the window is
  mat.stencilWrite = true; mat.stencilWriteMask = 0x00; mat.stencilRef = 1; mat.stencilFuncMask = 0xff;
  mat.stencilFunc = THREE.NotEqualStencilFunc;
  mat.stencilFail = mat.stencilZFail = mat.stencilZPass = THREE.KeepStencilOp;
  return mat;
}
let teamHex = '#D2342B';
function setTeamColor(hex) { teamHex = hex || '#D2342B'; if (look_ !== 'casino' && look_ !== 'lemans' && look_ !== 'gt') teamMat.color.set(teamHex); }

/* ---------------- Building it ---------------- */
// Local frame: floor at y = 0, the table at the origin, +z towards where you stood when you placed the table,
// the open front onto the pit lane at -z.
const W = 9, Dback = 5.5, Dfront = -6.5, Ht = 4.6;
const STRAIGHT = 440, HALF = 270; // metres of pit lane either side of your garage, and of straight the cars are drawn on
const SPAN = { lo: -HALF, hi: HALF }; // where cars show along the straight: Spa's straight runs 210 m one way and 135 m the other (models/track/spa.glb)
let trackY = () => -0.02; // the track's height under a car on the straight (Spa's isn't quite level)
const Z = { work: Dfront - 2.6, fast: Dfront - 7.3, wall: Dfront - 10.5, track: Dfront - 18 }; // lanes, wall and track centre lines
// The wall across from the parked car (the left wall, facing into the garage): the menu (index.html puts it there with
// wallMenuPose) and the news board beside it, towards the back. The race bar stays under the screens.
const WALL = { x: -W / 2 + 0.17, /* clear of the wall's panel seams (they stand 14 cm out) */ menuZ: -1.7, menuY: 1.5, menuScale: 1.8, nbZ: 0.75, nbY: 1.62, nbW: 2.4 };
const STAND = { floor: 1.1, screenY: 3.32, feetZ: Dfront - 10.5 + 0.75 }; // pitwall platform height, screen height, where you stand
const teamMats = [];
function box(g, w, h, d, x, y, z, mat, ry) { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat); m.position.set(x, y, z); if (ry) m.rotation.y = ry; g.add(m); return m; }
function cyl(g, r, h, x, y, z, mat, axis) { const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, h, 20), mat); m.position.set(x, y, z); if (axis === 'x') m.rotation.z = Math.PI / 2; if (axis === 'z') m.rotation.x = Math.PI / 2; g.add(m); return m; }
const bandMat = {};
function tyre(g, x, y, z, band) {
  cyl(g, 0.33, 0.36, x, y, z, M.rubber);
  const t = new THREE.Mesh(new THREE.TorusGeometry(0.25, 0.018, 6, 24), bandMat[band] || (bandMat[band] = toon(band))); t.rotation.x = Math.PI / 2; t.position.set(x, y + 0.181, z); g.add(t);
  cyl(g, 0.17, 0.37, x, y, z, M.steel);
}
// A three-seat couch, facing +x (the room screen): base, seat and back cushions, arms and feet
function buildCouch() {
  const g = new THREE.Group(), fab = toon(0x3d4650), cush = toon(0x4b5662), foot = M.dark, L = COUCH.len, Dp = COUCH.d;
  box(g, Dp, 0.22, L, 0, 0.2, 0, fab); // base
  for (const sz of [-1, 0, 1]) box(g, Dp - 0.3, 0.14, L / 3 - 0.04, 0.08, 0.38, sz * L / 3, cush); // seat cushions, 45 cm up
  box(g, 0.22, 0.5, L, -Dp / 2 + 0.11, 0.56, 0, fab); // back
  for (const sz of [-1, 0, 1]) box(g, 0.14, 0.4, L / 3 - 0.06, -Dp / 2 + 0.28, 0.62, sz * L / 3, cush).rotation.z = -0.12; // back cushions, leaning back
  for (const sz of [-1, 1]) box(g, Dp, 0.36, 0.18, 0, 0.42, sz * (L / 2 + 0.09), fab); // arms
  for (const [fx, fz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) box(g, 0.06, 0.09, 0.06, fx * (Dp / 2 - 0.08), 0.045, fz * (L / 2 + 0.1), foot);
  g.position.set(COUCH.x, 0, COUCH.z); g.name = 'couch';
  return g;
}
/* What holds the show car up. The formula car stands on two pit-crew lift jacks, one under the nose and one under the tail:
   a tube frame on two wheels, a padded saddle and a long handle, latched down. The Le Mans and GT cars stand on their own
   built-in air jacks: four rams that come down from the floor. All in the show car's frame (nose +z, the floor LIFT below). */
const LIFT = 0.22;
// x, z and the car's underside there, for the front and the rear pair (measured on each model)
const RAMS = {
  hyper_ferrari: [[0.42, 0.7, 0.098], [0.42, -0.8, 0.116]], hyper_peugeot: [[0.38, 0.6, 0.075], [0.42, -0.7, 0.069]], hyper_alpine: [[0.42, 0.7, 0.125], [0.42, -0.8, 0.13]],
  gt_bmw: [[0.42, 0.7, 0.063], [0.42, -0.8, 0.063]], gt_porsche: [[0.42, 0.7, 0.058], [0.42, -0.8, 0.058]], gt_supra: [[0.42, 0.7, 0.07], [0.42, -0.8, 0.07]]
};
const F1JACKS = { nose: { z: 2.2, y: 0.234, w: 0.11 }, tail: { z: -2.65, y: 0.255, w: 0.075 } };
let jacksF1 = null, ramG = null; const ramKind = {};
const jackRed = toon(0xd2342b, 'plastic'), jackChrome = toon(0xc9d0d5, 'metal');
function jackKit() { // collects parts by material and hands them back as one mesh each
  const by = new Map(), UP = new THREE.Vector3(0, 1, 0);
  const put = (geo, mat, m) => { if (m) geo.applyMatrix4(m); if (!by.has(mat)) by.set(mat, []); by.get(mat).push(geo.toNonIndexed()); };
  const kit = {
    tube(a, b, r, mat, r2, seg = 14) { // a round bar from a to b
      const A = new THREE.Vector3(...a), d = new THREE.Vector3(...b).sub(A), L = d.length(), q = new THREE.Quaternion().setFromUnitVectors(UP, d.clone().normalize());
      put(new THREE.CylinderGeometry(r2 == null ? r : r2, r, L, seg), mat, new THREE.Matrix4().compose(A.addScaledVector(d, 0.5), q, new THREE.Vector3(1, 1, 1)));
    },
    ball(a, r, mat) { put(new THREE.SphereGeometry(r, 12, 8), mat, new THREE.Matrix4().makeTranslation(...a)); }, // rounds off where bars meet
    block(w, h, d, x, y, z, mat, rx = 0, rz = 0) { put(new THREE.BoxGeometry(w, h, d), mat, new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rx, 0, rz)).setPosition(x, y, z)); },
    plate(pts, x, t, mat) { // a flat side plate, its outline in (z, y), t thick, at x
      const sh = new THREE.Shape(pts.map(p => new THREE.Vector2(p[0], p[1]))), g = new THREE.ExtrudeGeometry(sh, { depth: t, bevelEnabled: false });
      put(g, mat, new THREE.Matrix4().makeRotationY(-Math.PI / 2).setPosition(x + t / 2, 0, 0));
    },
    done(g) {
      for (const [mat, list] of by) {
        const n = list.reduce((k, o) => k + o.attributes.position.count, 0), P = new Float32Array(n * 3), N = new Float32Array(n * 3); let k = 0;
        for (const o of list) { P.set(o.attributes.position.array, k); N.set(o.attributes.normal.array, k); k += o.attributes.position.array.length; o.dispose(); }
        const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(P, 3)); geo.setAttribute('normal', new THREE.BufferAttribute(N, 3)); g.add(new THREE.Mesh(geo, mat));
      }
      return g;
    }
  };
  return kit;
}
// One lift jack: the saddle's top at height h over the origin, the handle reaching out towards -z. w: half the saddle's width
function liftJack(h, w) {
  const K = jackKit(), F = teamMat, D = M.dark, S = jackChrome, R = M.rubber, ax = -0.24, wr = 0.075, hx = 0.17;
  // wheels: tyre, rim, hub nut
  for (const s of [-1, 1]) {
    const x = s * (hx + 0.065);
    K.tube([x - 0.025, wr, ax], [x + 0.025, wr, ax], wr, R, wr, 28); K.tube([x - 0.028, wr, ax], [x + 0.028, wr, ax], 0.05, S, 0.05, 24);
    K.tube([x - 0.034, wr, ax], [x + 0.034, wr, ax], 0.016, D, 0.016, 6);
    // side plates from the axle up to the saddle, and the leg down to the foot
    K.plate([[ax - 0.05, 0.05], [ax + 0.05, 0.05], [0.05, h - 0.09], [0.05, h - 0.045], [-0.05, h - 0.045], [ax - 0.05, 0.17]], s * hx, 0.012, F);
    K.tube([s * hx, h - 0.07, 0.02], [s * hx, 0.03, 0.1], 0.016, F); K.tube([s * hx, 0.1, ax + 0.03], [s * hx, 0.05, 0.095], 0.013, F);
    K.ball([s * hx, 0.03, 0.1], 0.016, F);
    // the handle's rails, closing in towards the grip
    K.tube([s * hx, 0.14, ax - 0.02], [s * 0.13, 0.25, -0.62], 0.017, F); K.ball([s * 0.13, 0.25, -0.62], 0.017, F); K.tube([s * 0.13, 0.25, -0.62], [s * 0.075, 0.5, -1.22], 0.017, F); K.ball([s * 0.075, 0.5, -1.22], 0.017, F);
    K.tube([s * 0.2, 0.5, -1.22], [s * 0.32, 0.5, -1.22], 0.021, R); K.tube([s * 0.32, 0.5, -1.22], [s * 0.328, 0.5, -1.22], 0.024, D); K.tube([s * 0.192, 0.5, -1.22], [s * 0.2, 0.5, -1.22], 0.024, D); // rubber grips
    // saddle horns that keep the car centred
    K.block(0.014, 0.05, 0.1, s * (w + 0.007), h + 0.003, 0, F, 0, -s * 0.25);
  }
  K.tube([-0.2, 0.5, -1.22], [0.2, 0.5, -1.22], 0.016, F); // the grip's bar
  K.tube([-hx - 0.06, wr, ax], [hx + 0.06, wr, ax], 0.013, S); // axle
  K.tube([-hx - 0.03, 0.022, 0.1], [hx + 0.03, 0.022, 0.1], 0.022, R); // the foot it rests on once it's up
  K.tube([-0.13, 0.25, -0.62], [0.13, 0.25, -0.62], 0.012, F); K.tube([-0.1, 0.4, -0.98], [0.1, 0.4, -0.98], 0.012, F); K.tube([-hx, 0.14, ax - 0.02], [hx, 0.14, ax - 0.02], 0.014, F);
  // saddle: a cross tube, a steel plate and the rubber pad the car sits on
  K.tube([-Math.max(hx, w), h - 0.065, 0], [Math.max(hx, w), h - 0.065, 0], 0.02, F); K.block(2 * w, 0.014, 0.11, 0, h - 0.037, 0, S); K.block(2 * w - 0.02, 0.03, 0.1, 0, h - 0.015, 0, R);
  // damper from the axle to the saddle, and the release: a red lever at the grip, its cable down to the latch
  K.tube([0, 0.1, ax + 0.01], [0, 0.1 + (h - 0.18) * 0.55, ax * 0.42], 0.021, D); K.tube([0, 0.1 + (h - 0.18) * 0.5, ax * 0.47], [0, h - 0.07, -0.01], 0.01, S);
  K.block(0.02, 0.012, 0.16, 0.05, 0.525, -1.17, jackRed, 0.35); K.block(0.05, 0.04, 0.05, 0.05, 0.5, -1.2, D);
  K.tube([0.05, 0.49, -1.18], [0.02, 0.36, -0.9], 0.004, R, 0.004, 6); K.tube([0.02, 0.36, -0.9], [0.02, 0.22, -0.56], 0.004, R, 0.004, 6); K.tube([0.02, 0.22, -0.56], [0, 0.15, ax - 0.03], 0.004, R, 0.004, 6);
  return K.done(new THREE.Group());
}
function buildJacks() { // the formula car's pair; the other cars' rams are made when one is shown (jacksFor)
  jacksF1 = new THREE.Group(); jacksF1.name = 'jacks';
  const J = F1JACKS;
  const f = liftJack(J.nose.y + LIFT, J.nose.w); f.position.set(0, -LIFT, J.nose.z); f.rotation.y = Math.PI;
  const r = liftJack(J.tail.y + LIFT, J.tail.w); r.position.set(0, -LIFT, J.tail.z);
  jacksF1.add(f, r); ramG = new THREE.Group(); ramG.name = 'air jacks';
  return [jacksF1, ramG];
}
function airJacks(kind) {
  const K = jackKit(), T = RAMS[kind], G = -LIFT;
  for (const [x, z, y] of T) for (const s of [-1, 1]) {
    const X = s * x;
    K.tube([X, y + 0.05, z], [X, y - 0.012, z], 0.034, M.dark, 0.034, 20); K.tube([X, y - 0.012, z], [X, y - 0.022, z], 0.04, jackChrome, 0.04, 20); // the cylinder's end and its collar, in the floor
    K.tube([X, y - 0.02, z], [X, G + 0.03, z], 0.021, jackChrome, 0.021, 20); // the ram
    K.tube([X, G + 0.036, z], [X, G + 0.02, z], 0.03, M.dark, 0.024, 20); K.tube([X, G, z], [X, G + 0.02, z], 0.056, M.steel, 0.05, 28); // its foot
    const top = y - 0.03, bot = G + 0.045; // the red safety collar clipped round the ram, so it can't sink
    K.tube([X, bot, z], [X, top, z], 0.029, jackRed, 0.029, 20); K.block(0.012, Math.min(0.06, (top - bot) * 0.6), 0.03, X + s * 0.036, (top + bot) / 2, z, jackRed);
  }
  return K.done(new THREE.Group());
}
function jacksFor(kind) { // null: the formula car
  jacksF1.visible = !kind; ramG.visible = !!kind;
  if (kind && RAMS[kind] && !ramKind[kind]) ramG.add(ramKind[kind] = airJacks(kind));
  for (const k in ramKind) ramKind[k].visible = k === kind;
}
function build() {
  const G = new THREE.Group(); G.name = 'garage';
  // floor with painted bay markings
  box(G, W, 0.2, Dback - Dfront, 0, -0.1, (Dback + Dfront) / 2, M.floor);
  for (const x of [-3.6, 3.6]) box(G, 0.08, 0.01, Dback - Dfront - 0.6, x, 0.005, (Dback + Dfront) / 2, M.line);
  box(G, W - 0.6, 0.01, 0.1, 0, 0.005, Dfront + 0.4, M.paintWhite);
  // walls and ceiling (boxes, so they look solid from either side)
  box(G, W, Ht, 0.2, 0, Ht / 2, Dback, M.inBack);
  box(G, W, 0.3, 0.22, 0, 2.45, Dback - 0.02, teamMat); // team stripe
  for (const sx of [-1, 1]) {
    box(G, 0.2, Ht, Dback - Dfront, sx * W / 2, Ht / 2, (Dback + Dfront) / 2, M.inWall);
    box(G, 0.22, 0.3, Dback - Dfront, sx * (W / 2 - 0.02), 2.45, (Dback + Dfront) / 2, teamMat);
    for (let z = Dfront + 1; z < Dback; z += 2) box(G, 0.22, Ht, 0.04, sx * (W / 2 - 0.03), Ht / 2, z, M.dark); // panel seams
  }
  box(G, W, 0.2, Dback - Dfront, 0, Ht + 0.1, (Dback + Dfront) / 2, M.ceil);
  for (const x of [-2.6, 0, 2.6]) box(G, 0.22, 0.05, Dback - Dfront - 1.5, x, Ht - 0.04, (Dback + Dfront) / 2, M.glow);
  // open front: header with the rolled-up shutter, side pillars
  box(G, W, 0.9, 0.35, 0, Ht - 0.45, Dfront, M.wall);
  cyl(G, 0.32, W - 0.4, 0, Ht - 1.1, Dfront + 0.15, M.steel, 'x');
  for (const sx of [-1, 1]) box(G, 0.45, Ht, 0.45, sx * (W / 2 - 0.1), Ht / 2, Dfront, M.wall);
  // overhead gantry with the video wall, facing back into the garage
  box(G, 8.3, 0.12, 0.12, 0, 3.75, -3.2, M.steel);
  for (const x of [-4.1, 4.1]) box(G, 0.08, Ht - 3.75, 0.08, x, (Ht + 3.75) / 2, -3.2, M.steel);
  // the race car on jacks, nose out
  const car = new THREE.Group();
  car.add(new THREE.Mesh(KB.CarGeo.body, carMat), new THREE.Mesh(KB.CarGeo.dark, garageDark));
  car.position.set(2.6, 0.22, -1.6); car.rotation.y = Math.PI; G.add(car);
  car.add(...buildJacks()); // the first two children are the formula car (syncHyper hides them for the other classes)
  // tool chests along the right wall, beside the car and under the room screen (screen.js)
  for (const z of [1.4, 2.85, 4.3]) {
    box(G, 0.62, 1.0, 1.4, W / 2 - 0.45, 0.5, z, teamMat);
    for (let k = 0; k < 4; k++) box(G, 0.01, 0.02, 1.2, W / 2 - 0.765, 0.2 + k * 0.22, z, M.dark);
    box(G, 0.66, 0.04, 1.44, W / 2 - 0.45, 1.02, z, M.dark);
  }
  // wheel guns and a tablet stand next to the chests
  cyl(G, 0.05, 0.4, W / 2 - 0.45, 1.25, 2.1, M.steel, 'z');
  // tyre racks along the left wall: soft, medium and hard sets
  const bands = [0xe8483b, 0xf2c84b, 0xe9e6df];
  box(G, 0.9, 0.06, 3.2, -W / 2 + 0.6, 1.7, 3.6, M.steel);
  for (let s = 0; s < 3; s++) for (let k = 0; k < 4; k++) tyre(G, -W / 2 + 0.6, 0.18 + k * 0.37, 2.4 + s * 0.95, bands[s]);
  // pit lane, pit wall, track, grass and a grandstand out front, long enough to watch cars come and go
  const L = STRAIGHT;
  box(G, L, 0.2, 10, 0, -0.1, Dfront - 5, M.asphalt);
  box(G, L, 0.01, 0.12, 0, 0.005, Dfront - 1.2, M.paintWhite);
  box(G, L, 0.01, 0.12, 0, 0.005, Dfront - 5.0, M.paintWhite); // working lane | fast lane
  box(G, L, 0.01, 0.12, 0, 0.005, Dfront - 9.5, M.paintWhite);
  box(G, L, 1.1, 0.4, 0, 0.55, Z.wall, M.concrete);
  // debris fence along the wall; behind your pitwall stand it steps back behind the screens, so no post or
  // rail sits between you and them
  const GAP = 4.2, FZ = Z.wall - 0.7;
  for (let x = -L / 2 + 1; x <= L / 2; x += 3) if (Math.abs(x) > GAP) box(G, 0.06, 2.4, 0.06, x, 2.3, Z.wall, M.steel);
  for (const sx of [-1, 1]) {
    const len = L / 2 - GAP; box(G, len, 0.04, 0.04, sx * (GAP + len / 2), 3.5, Z.wall, M.steel);
    box(G, 0.06, 3.5, 0.06, sx * GAP, 1.75, Z.wall, M.steel); box(G, 0.06, 3.5, 0.06, sx * GAP, 1.75, FZ, M.steel);
    box(G, 0.04, 0.04, Z.wall - FZ, sx * GAP, 3.5, (Z.wall + FZ) / 2, M.steel);
  }
  for (let x = -GAP + 2.1; x < GAP - 0.1; x += 2.1) box(G, 0.06, 3.5, 0.06, x, 1.75, FZ, M.steel);
  box(G, 2 * GAP, 0.04, 0.04, 0, 3.5, FZ, M.steel);
  // the plain track, grass and grandstand: shown only until Spa (models/track/spa.glb) has loaded, or if it can't
  const plain = new THREE.Group(); G.add(plain);
  box(plain, L, 0.2, 14, 0, -0.12, Z.track, M.asphalt); // track surface 2 cm below the pit lane
  for (const z of [Z.track + 6.6, Z.track - 6.6]) box(plain, L, 0.01, 0.2, 0, -0.015, z, M.paintWhite); // track edges
  for (let k = 0; k < 28; k++) for (let j = 0; j < 2; j++) box(plain, 0.5, 0.01, 0.5, (j - 0.5) * 0.5, -0.014, Z.track - 7 + 0.25 + k * 0.5, (k + j) % 2 ? M.white : M.dark); // chequered start/finish line
  const grass = new THREE.Mesh(new THREE.PlaneGeometry(1400, 1400), M.grass); grass.rotation.x = -Math.PI / 2; grass.position.y = -0.35; plain.add(grass); // well below everything, so it never flickers through at a distance
  box(plain, L + 20, 0.32, 9, 0, -0.19, Dfront - 29.5, M.grass); // verge between the track and the grandstand, level with the track
  for (let k = 0; k < 7; k++) box(plain, L * 0.7, 0.9 * (k + 1) + 0.35, 2.2, 0, 0.45 * (k + 1) - 0.175, Dfront - 34 - k * 2.2, M.stand); // down to the grass
  box(plain, L * 0.7 + 4, 0.5, 18, 0, 9.5, Dfront - 40, M.roof);
  for (let x = -L * 0.35; x <= L * 0.35; x += 40) box(plain, 0.6, 9.85, 0.6, x, 4.575, Dfront - 48, M.steel);
  // the rest of the pit row: other teams' garages either side of yours
  const TEAM = [0x3671c6, 0x27f4d2, 0xff8000, 0x229971, 0x0093cc, 0x64c4ff, 0xb6babd, 0x52e252, 0xe8002d, 0x6692ff];
  for (const sx of [-1, 1]) {
    const len = L / 2 - W / 2, cx = sx * (W / 2 + len / 2);
    box(G, len, Ht, 12, cx, Ht / 2, Dfront + 6.6, M.back); // dark garage interiors, set back from the front
    box(G, len, 2.2, 12.6, cx, Ht + 1.1, Dfront + 6.3, M.dark); // hospitality floor above, glass front
    box(G, len, 0.25, 13, cx, Ht + 2.3, Dfront + 6.5, M.roof);
    box(G, len, 0.2, 13, cx, -0.1, Dfront + 6.5, M.floor);
    for (let k = 0; k * 9 < len - 1; k++) {
      const x = sx * (W / 2 + 4.5 + k * 9);
      box(G, 9, 0.9, 0.35, x, Ht - 0.45, Dfront, M.wall);
      box(G, 8.6, 0.25, 0.37, x, Ht - 0.2, Dfront, teamMats[k % TEAM.length] || (teamMats[k % TEAM.length] = toon(TEAM[k % TEAM.length])));
      box(G, 0.45, Ht, 0.45, x + sx * 4.5, Ht / 2, Dfront, M.wall);
    }
  }
  // the pit building's face, dressed like Spa's: red-framed glazed floor above the garages (also above yours), a light
  // cladding parapet on the roof edge (textures: models/track/kit, from the Spa model; KBKit in index.html)
  if (window.KBKit) {
    const K = KBKit.panels(), I = new THREE.Matrix4(), zf = Dfront - 0.03;
    box(G, W, 2.2, 12.6, 0, Ht + 1.1, Dfront + 6.3, M.dark); box(G, W, 0.25, 13, 0, Ht + 2.3, Dfront + 6.5, M.roof);
    K.wall('pitupper', I, -L / 2, zf, L / 2, zf, Ht, Ht + 2.2, 9 * 16 / 10, 2.2);
    K.wall('cladding', I, -L / 2, zf - 0.02, L / 2, zf - 0.02, Ht + 2.2, Ht + 2.75, 2.5, 0.55);
    const face = K.meshes(); face.traverse(o => { if (o.material) outsideWindow(o.material); }); G.add(face);
  }
  // your team's pitwall stand on the wall: platform, roof and a row of screens
  const pwFrom = G.children.length; // (everything from here to the traffic is the pitwall: hidden in the desert look)
  const S = STAND;
  box(G, 7.4, 0.2, 1.9, 0, S.floor - 0.1, Z.wall + 0.55, M.steel);
  for (const x of [-3.5, 3.5]) { box(G, 0.12, S.floor, 0.12, x, S.floor / 2, Z.wall + 1.4, M.steel); box(G, 0.1, 3.9 - S.floor, 0.1, x, (3.9 + S.floor) / 2, Z.wall - 0.3, M.steel); }
  box(G, 7.4, 0.06, 0.06, 0, S.floor + 1.05, Z.wall + 1.45, M.steel); // handrail on the pit-lane side
  box(G, 7.8, 0.15, 2.6, 0, 3.95, Z.wall + 0.4, M.dark);
  box(G, 7.8, 0.32, 0.06, 0, 3.8, Z.wall + 1.7, teamMat);
  // steps up from the pit lane
  for (let k = 0; k < 5; k++) box(G, 1.0, 0.22, 0.3, -4.2, 0.11 + k * 0.22, Z.wall + 2.2 - k * 0.3, M.steel);
  // sky
  const sky = new THREE.Mesh(new THREE.SphereGeometry(420, 32, 16), new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false,
    uniforms: { top: { value: new THREE.Color(0x5d93c9) }, hor: { value: new THREE.Color(0xd6e0e6) } },
    vertexShader: 'varying vec3 vW; void main(){ vW = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
    fragmentShader: 'uniform vec3 top; uniform vec3 hor; varying vec3 vW; void main(){ float h = max(vW.y, 0.0); gl_FragColor = vec4(mix(hor, top, pow(h, 0.55)), 1.0); }'
  }));
  sky.renderOrder = -2; G.add(sky);
  // the stand the circuit model sits on (resized to the table every frame)
  const plinth = new THREE.Group();
  const top = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), M.dark); plinth.add(top);
  const edge = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), teamMat); plinth.add(edge);
  G.add(plinth);
  // screens: a video wall in the garage and a row on the pitwall, sharing the same pictures
  const keep = new Set([sky, plinth, car]);
  // Offsets are measured in the (possibly tilted) screen's own plane: du up the screen, dn out of it,
  // so frames, backing and labels stay flush with a tilted screen instead of poking through it.
  const along = (x, y, z, t, du, dn) => [x, y + du * Math.cos(t) - dn * Math.sin(t), z + du * Math.sin(t) + dn * Math.cos(t)];
  const screen = (tex, w, h, x, y, z, tilt = 0) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: tex }));
    m.position.set(x, y, z); m.rotation.x = tilt; G.add(m); keep.add(m);
    box(G, w + 0.06, h + 0.06, 0.04, ...along(x, y, z, tilt, 0, -0.03), M.dark).rotation.x = tilt; // frame, just behind the picture
    return m;
  };
  const camLabel = (lab, w, h, x, y, z, tilt = 0) => { // strip along the bottom of a camera screen
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, w * 0.11), new THREE.MeshBasicMaterial({ map: lab.tex, transparent: true }));
    m.position.set(...along(x, y, z, tilt, -h / 2 + w * 0.055, 0.01)); m.rotation.x = tilt; G.add(m); keep.add(m);
  };
  const SW = 1.9, SH = 1.18, SY = 3.05, SZ = -3.14, CH = SW * 9 / 16;
  screen(SCR.timing.tex, SW, SH, -3.0, SY, SZ); screen(SCR.map.tex, SW, SH, -1.0, SY, SZ);
  screen(SCR.cam[0].rt.texture, SW, CH, 1.0, SY, SZ); camLabel(SCR.cam[0].label, SW, CH, 1.0, SY, SZ);
  screen(SCR.weather.tex, SW, SH, 3.0, SY, SZ);
  const PW = 1.36, PH = PW * 0.625, PC = PW * 9 / 16, PZ = Z.wall - 0.24, PY = STAND.screenY, T = 0.22;
  box(G, 7.2, 0.94, 0.04, ...along(0, PY, PZ, T, 0, -0.09), M.dark).rotation.x = T; // backing panel, tilted with the screens
  screen(SCR.timing.tex, PW, PH, -2.8, PY, PZ, T); screen(SCR.map.tex, PW, PH, -1.4, PY, PZ, T);
  screen(SCR.cam[0].rt.texture, PW, PC, 0, PY, PZ, T); camLabel(SCR.cam[0].label, PW, PC, 0, PY, PZ, T);
  screen(SCR.cam[1].rt.texture, PW, PC, 1.4, PY, PZ, T); camLabel(SCR.cam[1].label, PW, PC, 1.4, PY, PZ, T);
  screen(SCR.weather.tex, PW, PH, 2.8, PY, PZ, T);
  const pitwall = G.children.slice(pwFrom);
  const traffic = new THREE.Group(); G.add(traffic); keep.add(traffic);
  bake(G, keep);
  const casino = buildCasino(); G.add(casino.group); // added after baking: it's switched on and off
  const couch = buildCouch(); G.add(couch); // the lounge's couch: shown in every look but the casino
  const carUI = buildCarUI(); G.add(carUI.group);
  const raceBar = buildRaceBar(); G.add(raceBar.mesh);
  const newsBoard = buildNewsBoard(); G.add(newsBoard.mesh);
  G.traverse(o => { if (o.material) [].concat(o.material).forEach(outsideWindow); });
  loadSpa(G, plain);
  return { G, plinth, top, edge, traffic, casino, carUI, raceBar, newsBoard, car, sky, plain, pitwall, couch };
}

// Merge the garage's ~130 fixed pieces into one mesh per material: a handful of draw calls per eye
// instead of hundreds, which keeps the headset at full frame rate.
function bake(G, keep) {
  try {
    const byMat = new Map(), drop = [];
    for (const m of G.children) {
      if (keep.has(m) || !m.isMesh || !m.geometry || Array.isArray(m.material)) continue;
      m.updateMatrix();
      const g = (m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone()); g.applyMatrix4(m.matrix);
      if (!byMat.has(m.material)) byMat.set(m.material, []);
      byMat.get(m.material).push(g); drop.push(m);
    }
    for (const [mat, list] of byMat) {
      let n = 0; for (const g of list) n += g.attributes.position.count;
      if (!n) return; // nothing measurable to merge (test stand-in); keep the pieces as they are
      const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3); let o = 0;
      for (const g of list) { pos.set(g.attributes.position.array, o * 3); nor.set(g.attributes.normal.array, o * 3); o += g.attributes.position.count; }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3)); geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
      geo.computeBoundingSphere();
      const mm = new THREE.Mesh(geo, mat); mm.userData.baked = true; G.add(mm);
    }
    for (const m of drop) G.remove(m);
  } catch (e) { /* if merging fails, the separate pieces still draw */ }
}

/* ---------------- Spa-Francorchamps outside ---------------- */
// "Circuit de Spa-Francorchamps 1992 layout" by Dave Love (Sketchfab, CC BY 4.0), laid out around the garage by
// tools/spa_model.py: the start/finish straight runs past the pit wall, La Source at one end, the run to Bus Stop at the
// other. Only scenery: whichever circuit is live, its cars are drawn on this straight.
async function loadSpa(G, plain) {
  try {
    const buf = await (await fetch('models/track/spa.glb?v=1')).arrayBuffer(), dv = new DataView(buf), jl = dv.getUint32(12, true);
    const j = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 20, jl))), bin = 20 + jl + 8;
    const read = i => {
      const a = j.accessors[i], v = j.bufferViews[a.bufferView], o = bin + (v.byteOffset || 0) + (a.byteOffset || 0);
      const n = a.count * { SCALAR: 1, VEC2: 2, VEC3: 3 }[a.type], T = { 5126: Float32Array, 5125: Uint32Array, 5123: Uint16Array, 5120: Int8Array }[a.componentType];
      return new T(buf.slice(o, o + n * T.BYTES_PER_ELEMENT));
    };
    const tex = await Promise.all(j.images.map(async im => {
      const iv = j.bufferViews[im.bufferView], url = URL.createObjectURL(new Blob([new Uint8Array(buf, bin + (iv.byteOffset || 0), iv.byteLength)], { type: im.mimeType }));
      const img = new Image(); img.src = url; await img.decode(); URL.revokeObjectURL(url);
      const t = new THREE.Texture(img); t.flipY = false; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 4; t.needsUpdate = true; return t;
    }));
    const spa = new THREE.Group(); spa.name = 'spa';
    for (const nd of j.nodes) {
      const p = j.meshes[nd.mesh].primitives[0], md = j.materials[p.material], g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(read(p.attributes.POSITION), 3));
      g.setAttribute('normal', new THREE.BufferAttribute(read(p.attributes.NORMAL), 3, true));
      g.setAttribute('uv', new THREE.BufferAttribute(read(p.attributes.TEXCOORD_0), 2));
      g.setIndex(new THREE.BufferAttribute(read(p.indices), 1));
      const ti = md.pbrMetallicRoughness.baseColorTexture, draw = (md.extras || {}).draw;
      const mat = KBMat({ map: ti ? tex[ti.index] : null, color: 0xffffff, side: THREE.DoubleSide }, 'matte');
      // In the headset the scene is drawn over passthrough, and any pixel left with alpha under 1 lets your real room show
      // through. Cut-out trees kept their texture's partial alpha (and the sky behind them is drawn later, so never fills
      // it in): your room showed through the leaves. They now write full alpha, and the painted-over kerbs leave it alone.
      if (draw === 'cutout') { mat.alphaTest = 0.5; mat.onBeforeCompile = sh => { sh.fragmentShader = sh.fragmentShader.replace('#include <alphatest_fragment>', '#include <alphatest_fragment>\n\tdiffuseColor.a = 1.0;'); }; mat.customProgramCacheKey = () => 'cutout-opaque'; } // trees, fences, frames
      if (draw === 'overlay') { mat.transparent = true; mat.depthWrite = false; mat.blending = THREE.CustomBlending; mat.blendSrc = THREE.SrcAlphaFactor; mat.blendDst = THREE.OneMinusSrcAlphaFactor; mat.blendSrcAlpha = THREE.ZeroFactor; mat.blendDstAlpha = THREE.OneFactor; mat.polygonOffset = true; mat.polygonOffsetFactor = -2; mat.polygonOffsetUnits = -2; } // kerbs and markings painted over the ground
      outsideWindow(mat);
      spa.add(new THREE.Mesh(g, mat));
    }
    // grass where the model's own paddock was cut away, behind the pit row
    const back = new THREE.Mesh(new THREE.PlaneGeometry(2 * KEEP_X, 110), M.grass); back.rotation.x = -Math.PI / 2; back.position.set(0, -0.15, 13 + 55); spa.add(back);
    G.add(spa); plain.visible = false; if (look_ === 'desert') spa.visible = false; // arrived while you're in the desert
    const ex = j.asset.extras || {};
    if (ex.span) { SPAN.lo = ex.span[0]; SPAN.hi = ex.span[1]; }
    if (ex.profile) { const pr = ex.profile; trackY = x => { const f = (x - pr.x0) / pr.step, i = Math.max(0, Math.min(pr.y.length - 2, Math.floor(f))), t = Math.max(0, Math.min(1, f - i)); return pr.y[i] + (pr.y[i + 1] - pr.y[i]) * t; }; }
  } catch (e) { if (window.KBLog) KBLog('Spa scenery not loaded: ' + (e.message || e)); }
}
const KEEP_X = 290;

/* ---------------- Casino look ---------------- */
// Same garage, dressed for a night in Vegas: patterned carpet, burgundy walls, gold trim, neon, chandeliers,
// slot machines and a poker table at the back. The host's choice applies to everyone in a hangout.
// The lounge (every look but the casino): a couch against the left wall facing the room screen (screen.js: right wall,
// z 2.85), and the circuit table moved in front of it as its coffee table. In the casino the table stays in the middle.
const COUCH = { x: -2.9, z: 2.85, len: 2.3, d: 0.95 }, LOUNGE_T = { x: -1.5, z: 2.85 }, MID_T = { x: 0, z: 0 };
const tableAt = () => look_ === 'casino' ? MID_T : LOUNGE_T; // where the circuit table stands in the room
const POKER = { x: -1.2, z: 3.1, top: 0.78, rx: 0.6, rz: 1.2 }; // poker table centre, felt height and size: the long way runs front to back, so more chairs see the room screen
const CHAIR_R = 0.5; // chairs sit this far beyond the felt's edge
const CASINO = { inWall: 0x4a1420, inBack: 0x3a0f19, ceil: 0x1a0d10, glow: 0xffd27a, team: 0xc9a13b };
const SAVED = { inWall: 0x353d43, inBack: 0x2a3136, ceil: 0x22282c, glow: 0xf4f6f8 };
// The Le Mans garage (dev preview, with Le Mans switched on): the team garage in endurance blue and yellow, the
// hypercar you'd race on the jacks and a banner on the back wall. More to come in it.
const LEMANS = { inWall: 0x1f3463, inBack: 0x172a52, ceil: 0x141d30, glow: 0xfff3d6, team: 0xf2c200 };
let look_ = 'team';
function canvasTex(w, h, draw, repeat) { const cv = document.createElement('canvas'); cv.width = w; cv.height = h; draw(cv.getContext('2d'), w, h); const t = new THREE.CanvasTexture(cv); if (repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(repeat[0], repeat[1]); } return t; }
function neonText(text, color, w, h) {
  return canvasTex(w, h, (c) => {
    c.font = `800 ${Math.round(h * 0.62)}px "Barlow Condensed", sans-serif`; c.textAlign = 'center'; c.textBaseline = 'middle';
    for (const [blur, a] of [[h * 0.3, 0.55], [h * 0.12, 0.8], [0, 1]]) { c.shadowColor = color; c.shadowBlur = blur; c.globalAlpha = a; c.fillStyle = blur ? color : '#fff6fb'; c.fillText(text, w / 2, h / 2); }
  });
}
// the racing-seat model: positions, normals and baked colours, one mesh (read here: no loader needed)
let seatModel = null;
function loadSeat() {
  if (!seatModel) seatModel = fetch('models/casino/seat.glb?v=3').then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.arrayBuffer(); }).then(buf => {
    const dv = new DataView(buf), jl = dv.getUint32(12, true), j = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 20, jl))), bin = 20 + jl + 8;
    const read = i => { const a = j.accessors[i], v = j.bufferViews[a.bufferView], o = bin + (v.byteOffset || 0), n = a.count * { SCALAR: 1, VEC3: 3 }[a.type];
      const T = { 5126: Float32Array, 5125: Uint32Array, 5123: Uint16Array, 5121: Uint8Array }[a.componentType]; return new T(buf.slice(o, o + n * T.BYTES_PER_ELEMENT)); };
    const p = j.meshes[0].primitives[0], geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(read(p.attributes.POSITION), 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(read(p.attributes.NORMAL), 3));
    geo.setAttribute('color', new THREE.BufferAttribute(read(p.attributes.COLOR_0), 3, true));
    geo.setIndex(new THREE.BufferAttribute(read(p.indices), 1));
    const mat = KBMat({ vertexColors: true }, 'satin'); mat.side = THREE.DoubleSide; // the source is double-sided
    return { geo, mat, plinth: j.asset.extras.plinth };
  }).catch(e => { window.KBLog && KBLog('seat model: ' + e.message); seatModel = null; return null; });
  return seatModel;
}
function buildCasino() {
  const g = new THREE.Group(); g.name = 'casino'; g.visible = false;
  const gold = toon(0xc9a13b, 'metal'), felt = toon(0x0f6b3a, 'matte'), wood = toon(0x4a2516, 'polished'), red = toon(0x9e1b2c, 'plastic'), black = toon(0x141012, 'plastic');
  // carpet: a Vegas-style pattern (gold rosettes with teal and red petals on a quatrefoil lattice, little gold
  // stars, a woven grain), drawn once at 1024 px and tiled every 1.8 m; a polished finish gives it a sheen
  const carpet = canvasTex(1024, 1024, (c, w) => {
    const T = w, gold = '#d4ac4a', goldD = '#8a6a26', teal = '#1f7f78', tealD = '#124c49', red = '#b3203a', base = '#4a0b17';
    c.fillStyle = base; c.fillRect(0, 0, T, T);
    const g0 = c.createRadialGradient(T / 2, T / 2, 40, T / 2, T / 2, T * 0.75); g0.addColorStop(0, 'rgba(120,20,40,.55)'); g0.addColorStop(1, 'rgba(0,0,0,0)'); c.fillStyle = g0; c.fillRect(0, 0, T, T);
    // the lattice: overlapping circles make a quatrefoil net (drawn at every tile corner and edge so it wraps)
    c.strokeStyle = goldD; c.lineWidth = 7;
    for (const [x, y] of [[0, 0], [T, 0], [0, T], [T, T], [T / 2, 0], [T / 2, T], [0, T / 2], [T, T / 2]]) { c.beginPath(); c.arc(x, y, T * 0.36, 0, Math.PI * 2); c.stroke(); }
    c.strokeStyle = 'rgba(212,172,74,.35)'; c.lineWidth = 2;
    for (const [x, y] of [[0, 0], [T, 0], [0, T], [T, T], [T / 2, 0], [T / 2, T], [0, T / 2], [T, T / 2]]) { c.beginPath(); c.arc(x, y, T * 0.39, 0, Math.PI * 2); c.stroke(); }
    // a rosette: eight petals, a ring and an eight-point star
    const rosette = (x, y, r) => {
      c.save(); c.translate(x, y);
      for (let k = 0; k < 8; k++) { c.save(); c.rotate(k * Math.PI / 4); c.beginPath(); c.ellipse(0, -r * 0.58, r * 0.2, r * 0.42, 0, 0, Math.PI * 2); c.fillStyle = k % 2 ? red : teal; c.fill(); c.lineWidth = 4; c.strokeStyle = gold; c.stroke(); c.restore(); }
      c.beginPath(); c.arc(0, 0, r * 0.36, 0, Math.PI * 2); c.fillStyle = tealD; c.fill(); c.lineWidth = 6; c.strokeStyle = gold; c.stroke();
      c.beginPath(); for (let k = 0; k < 16; k++) { const a = k * Math.PI / 8, rr = k % 2 ? r * 0.12 : r * 0.3; c.lineTo(Math.sin(a) * rr, -Math.cos(a) * rr); } c.closePath(); c.fillStyle = gold; c.fill();
      c.restore();
    };
    rosette(T / 2, T / 2, T * 0.2);
    for (const [x, y] of [[0, 0], [T, 0], [0, T], [T, T]]) rosette(x, y, T * 0.13); // quarter rosettes at the corners join up across tiles
    // diamonds on the edges, and scattered small stars
    const diamond = (x, y, r) => { c.beginPath(); c.moveTo(x, y - r); c.lineTo(x + r * 0.6, y); c.lineTo(x, y + r); c.lineTo(x - r * 0.6, y); c.closePath(); c.fillStyle = red; c.fill(); c.lineWidth = 3; c.strokeStyle = gold; c.stroke(); };
    for (const [x, y] of [[T / 2, 0], [T / 2, T], [0, T / 2], [T, T / 2]]) diamond(x, y, T * 0.05);
    const star = (x, y, r) => { c.beginPath(); for (let k = 0; k < 10; k++) { const a = k * Math.PI / 5, rr = k % 2 ? r * 0.42 : r; c.lineTo(x + Math.sin(a) * rr, y - Math.cos(a) * rr); } c.closePath(); c.fillStyle = gold; c.fill(); };
    for (const [x, y] of [[0.25, 0.25], [0.75, 0.25], [0.25, 0.75], [0.75, 0.75]]) star(x * T, y * T, T * 0.022);
    // woven grain
    const img = c.getImageData(0, 0, T, T), d = img.data;
    for (let i = 0; i < d.length; i += 4) { const px = (i / 4) % T, py = Math.floor(i / 4 / T), n = (Math.random() - 0.5) * 18 + ((px + py) % 4 < 2 ? 4 : -4); d[i] = Math.max(0, Math.min(255, d[i] + n)); d[i + 1] = Math.max(0, Math.min(255, d[i + 1] + n)); d[i + 2] = Math.max(0, Math.min(255, d[i + 2] + n)); }
    c.putImageData(img, 0, 0);
  }, [W / 1.8, (Dback - Dfront) / 1.8]);
  carpet.anisotropy = 8; // stays crisp looking across the floor at a low angle
  const cm = new THREE.Mesh(new THREE.PlaneGeometry(W - 0.2, Dback - Dfront - 0.5), KBMat({ map: carpet }, 'matte')); // matte: a reflective floor this big cost too much in the headset
  cm.rotation.x = -Math.PI / 2; cm.position.set(0, 0.012, (Dback + Dfront) / 2 + 0.2); g.add(cm);
  // neon: sign on the back wall, tubes along the walls, sign over the entrance outside
  const sign = (tex, w, h, x, y, z, ry) => { const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false })); m.position.set(x, y, z); if (ry) m.rotation.y = ry; g.add(m); return m; };
  sign(neonText('PITSIDE CASINO', '#ff3fa4', 1024, 160), 4.6, 0.72, 0, 3.35, Dback - 0.13);
  sign(neonText('POKER', '#3ff4ff', 512, 128), 1.5, 0.38, POKER.x, 2.75, Dback - 0.13);
  sign(neonText('CASINO', '#ffd23f', 768, 160), 3.6, 0.75, 0, Ht - 0.45, Dfront - 0.2, Math.PI);
  const pink = new THREE.MeshBasicMaterial({ color: 0xff3fa4 }), cyan = new THREE.MeshBasicMaterial({ color: 0x3ff4ff });
  for (const sx of [-1, 1]) { box(g, 0.04, 0.04, Dback - Dfront - 0.6, sx * (W / 2 - 0.12), 4.2, (Dback + Dfront) / 2, pink); box(g, 0.03, 0.03, Dback - Dfront - 0.6, sx * (W / 2 - 0.12), 0.12, (Dback + Dfront) / 2, cyan); }
  box(g, W - 0.4, 0.04, 0.04, 0, 4.2, Dback - 0.12, pink);
  // gold trim on the walls
  for (const sx of [-1, 1]) box(g, 0.03, 0.06, Dback - Dfront - 0.4, sx * (W / 2 - 0.11), 1.1, (Dback + Dfront) / 2, gold);
  box(g, W - 0.3, 0.06, 0.03, 0, 1.1, Dback - 0.11, gold);
  // chandeliers
  const crystal = new THREE.MeshBasicMaterial({ color: 0xfff4d6 }), cg = new THREE.OctahedronGeometry(0.05);
  for (const [x, z] of [[POKER.x, POKER.z], [1.6, -0.6]]) {
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.45, 0.025, 6, 28), gold); ring.rotation.x = Math.PI / 2; ring.position.set(x, 3.7, z); g.add(ring);
    box(g, 0.02, Ht - 3.7, 0.02, x, (Ht + 3.7) / 2, z, gold);
    for (let k = 0; k < 14; k++) { const a = k / 14 * Math.PI * 2, c = new THREE.Mesh(cg, crystal); c.position.set(x + Math.cos(a) * 0.45, 3.58 - (k % 2) * 0.08, z + Math.sin(a) * 0.45); c.scale.y = 1.8; g.add(c); }
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.14, 12, 8), crystal); bulb.position.set(x, 3.55, z); g.add(bulb);
  }
  // slot machines against the back wall
  const reels = canvasTex(256, 128, (c, w, h) => {
    c.fillStyle = '#fffbea'; c.fillRect(0, 0, w, h); c.font = '800 64px "Barlow Condensed", sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
    ['7', '🏁', '7'].forEach((t, i) => { c.fillStyle = i === 1 ? '#111' : '#d2342b'; c.fillText(t, w * (i + 0.5) / 3, h / 2); });
    c.strokeStyle = '#c9a13b'; c.lineWidth = 6; for (let i = 1; i < 3; i++) { c.beginPath(); c.moveTo(w * i / 3, 0); c.lineTo(w * i / 3, h); c.stroke(); }
  });
  for (const x of [1.9, 2.75]) {
    box(g, 0.66, 1.0, 0.55, x, 0.5, Dback - 0.42, red); box(g, 0.66, 0.7, 0.45, x, 1.35, Dback - 0.47, black); box(g, 0.7, 0.18, 0.58, x, 1.79, Dback - 0.43, gold);
    const scr = new THREE.Mesh(new THREE.PlaneGeometry(0.52, 0.26), new THREE.MeshBasicMaterial({ map: reels })); scr.position.set(x, 1.38, Dback - 0.24); g.add(scr);
    cyl(g, 0.02, 0.4, x + 0.37, 1.2, Dback - 0.42, gold); const knob = new THREE.Mesh(new THREE.SphereGeometry(0.05, 10, 8), red); knob.position.set(x + 0.37, 1.42, Dback - 0.42); g.add(knob);
    box(g, 0.66, 0.05, 0.2, x, 0.98, Dback - 0.2, gold);
  }
  // the poker table: wooden base, padded rail, green felt, and six chairs
  const ell = (rx, rz, h, y, mat, seg = 48) => { const m = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, h, seg), mat); m.scale.set(rx, 1, rz); m.position.set(POKER.x, y, POKER.z); g.add(m); return m; };
  ell(0.35, 0.22, POKER.top - 0.1, (POKER.top - 0.1) / 2, wood, 20);
  ell(POKER.rx + 0.16, POKER.rz + 0.16, 0.1, POKER.top - 0.05, black);
  ell(POKER.rx, POKER.rz, 0.02, POKER.top - 0.005, felt);
  const railT = new THREE.Mesh(new THREE.TorusGeometry(1, 0.06, 8, 48), black); railT.rotation.x = Math.PI / 2; railT.scale.set(POKER.rx + 0.1, POKER.rz + 0.1, 1); railT.position.set(POKER.x, POKER.top + 0.01, POKER.z); g.add(railT);
  const feltLine = new THREE.Mesh(new THREE.TorusGeometry(1, 0.006, 4, 48), gold); feltLine.rotation.x = Math.PI / 2; feltLine.scale.set(POKER.rx * 0.62, POKER.rz * 0.55, 1); feltLine.position.set(POKER.x, POKER.top + 0.006, POKER.z); g.add(feltLine);
  // racing bucket seats (models/casino/seat.glb, tools/seat_model.py) in casino red and gold, on gold plinths;
  // simple box chairs stand in until the model has loaded
  const chairs = [];
  for (let i = 0; i < 6; i++) {
    const s = seatSpot(i, POKER.rx + CHAIR_R, POKER.rz + CHAIR_R), ry = s.yaw;
    const ch = new THREE.Group(); ch.position.set(s.x, 0, s.z); ch.rotation.y = ry; g.add(ch);
    box(ch, 0.48, 0.1, 0.46, 0, 0.48, 0, red); box(ch, 0.48, 0.55, 0.08, 0, 0.8, -0.23, red); box(ch, 0.5, 0.04, 0.5, 0, 0.42, 0, gold);
    for (const [dx, dz] of [[-0.2, -0.2], [0.2, -0.2], [-0.2, 0.2], [0.2, 0.2]]) box(ch, 0.04, 0.42, 0.04, dx, 0.21, dz, gold);
    chairs.push(ch);
  }
  loadSeat().then(m => { if (!m) return; for (const ch of chairs) {
    while (ch.children.length) ch.remove(ch.children[0]);
    ch.add(new THREE.Mesh(m.geo, m.mat));
    const [x0, x1, z0, z1, h] = m.plinth; box(ch, x1 - x0 + 0.04, h, z1 - z0 + 0.04, (x0 + x1) / 2, h / 2, (z0 + z1) / 2, gold);
  } bakeInto(g, chairs); }).catch(() => {});
  const anchor = new THREE.Group(); anchor.position.set(POKER.x, POKER.top + 0.0065, POKER.z); g.add(anchor); // poker.js puts cards and chips here, 1.5 mm above the felt's surface so nothing lying on it fights with it
  // glowing seats: point at one and click (or pinch) to sit there. Shown in the headset while you're standing.
  const markers = [];
  for (let i = 0; i < 6; i++) {
    const s = seatSpot(i, POKER.rx + CHAIR_R, POKER.rz + CHAIR_R), m = new THREE.Group(); m.position.set(s.x, 0, s.z); g.add(m);
    const ringMat = new THREE.MeshBasicMaterial({ color: 0xffd27a, transparent: true, opacity: 0.55, depthWrite: false });
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.3, 0.36, 40), ringMat); ring.rotation.x = -Math.PI / 2; ring.position.y = 0.02; m.add(ring);
    const glow = null; // (a see-through glow column per seat was drawn over most of the view: dropped for frame rate)
    const hit = new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.38, 1.3, 12), new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false, colorWrite: false })); hit.position.y = 0.65; hit.visible = false; m.add(hit); // still picked by the pointer, never drawn
    const cv = document.createElement('canvas'); cv.width = 320; cv.height = 96; const tex = new THREE.CanvasTexture(cv);
    const label = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false })); label.scale.set(0.5, 0.15, 1); label.position.y = 1.35; m.add(label);
    markers.push({ g: m, ring, glow, hit, label, cv, tex, sig: '' });
  }
  bakeInto(g, g.children.filter(o => o !== anchor && !chairs.includes(o) && !markers.some(mk => mk.g === o)));
  return { group: g, anchor, markers };
}
// Merge the casino's fixed, untextured pieces (about a hundred) into one mesh per material, like the garage's bake.
function bakeInto(g, roots) {
  try {
    g.updateMatrixWorld(true); const inv = new THREE.Matrix4().copy(g.matrixWorld).invert(), byKey = new Map(), drop = [];
    for (const r of roots) r.traverse(m => {
      if (!m.isMesh || !m.geometry || Array.isArray(m.material) || m.material.map || !m.visible) return;
      const geo = (m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone()); geo.applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, m.matrixWorld));
      const k = m.material.uuid + (geo.attributes.color ? ':c' : ''); if (!byKey.has(k)) byKey.set(k, { mat: m.material, list: [] }); byKey.get(k).list.push(geo); drop.push(m);
    });
    for (const { mat, list } of byKey.values()) {
      let n = 0; for (const x of list) n += x.attributes.position.count; if (!n) return;
      const col = !!list[0].attributes.color, pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), cc = col ? new Float32Array(n * 3) : null; let o = 0;
      for (const x of list) { pos.set(x.attributes.position.array, o * 3); nor.set(x.attributes.normal.array, o * 3); if (cc) { const a = x.attributes.color, k = !a.normalized ? 1 : a.array instanceof Uint8Array ? 1 / 255 : a.array instanceof Uint16Array ? 1 / 65535 : 1; for (let i = 0; i < a.count; i++) { cc[(o + i) * 3] = a.getX(i) * k; cc[(o + i) * 3 + 1] = a.getY(i) * k; cc[(o + i) * 3 + 2] = a.getZ(i) * k; } } o += x.attributes.position.count; }
      const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(pos, 3)); geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3)); if (cc) geo.setAttribute('color', new THREE.BufferAttribute(cc, 3));
      geo.computeBoundingSphere(); g.add(new THREE.Mesh(geo, mat));
    }
    for (const m of drop) m.parent && m.parent.remove(m);
  } catch (e) { window.KBLog && KBLog('casino bake: ' + e.message); }
}
// Seat i around the poker table (0 nearest the circuit table, then clockwise seen from above), at
// distance (rx, rz) from the centre, facing the middle of the table.
function seatSpot(i, rx, rz) {
  const a = Math.PI / 2 - i * Math.PI / 3, x = POKER.x + rx * Math.sin(a), z = POKER.z + rz * Math.cos(a); // clockwise: seat 1 is on seat 0's left
  return { x, z, yaw: Math.atan2(POKER.x - x, POKER.z - z) };
}
let hoverSeat = -1, seatT = 0;
function seatsShown() { return !!built && look_ === 'casino' && App.env === 'garage' && renderer.xr.isPresenting && !(spot && spot.seat != null) && !(window.KBDrive && KBDrive.active); }
function seatHit(c) {
  if (!seatsShown()) return -1;
  KB.rayFrom(c); const hits = KB.raycaster.intersectObjects(built.casino.markers.map(m => m.hit), false);
  return hits.length ? built.casino.markers.findIndex(m => m.hit === hits[0].object) : -1;
}
function pickSeat(c) { const i = seatHit(c); if (i < 0) return -1; const P = window.KBPoker; if (P && P.seatName && P.seatName(i)) { KB.toast('That seat is taken.'); return -2; } return i; }
function updateSeats(dt) {
  if (!built) return;
  const on = seatsShown(); built.casino.markers.forEach(m => { m.g.visible = on; }); if (!on) { hoverSeat = -1; return; }
  let hv = -1; for (const c of KB.controllers) { const i = seatHit(c); if (i >= 0) hv = i; }
  if (hv >= 0 && window.KBPoker && KBPoker.seatName && KBPoker.seatName(hv)) hv = -1; // taken seats don't light up
  hoverSeat = hv; const pulse = 0.5 + 0.5 * Math.sin(performance.now() / 300);
  const P = window.KBPoker, tick = (seatT += dt) > 0.4; if (tick) seatT = 0;
  built.casino.markers.forEach((m, i) => {
    const taken = P && P.seatName ? P.seatName(i) : null, hot = i === hv && !taken;
    m.ring.material.opacity = taken ? 0.15 : hot ? 1 : 0.4 + 0.3 * pulse; if (m.glow) m.glow.material.opacity = taken ? 0 : hot ? 0.28 : 0.06 + 0.06 * pulse;
    m.ring.scale.setScalar(hot ? 1.12 : 1);
    if (!tick && m.sig) return;
    const sig = `${taken}|${hot}`; if (sig === m.sig) return; m.sig = sig; if (hot) window.KBLog && KBLog(`pointing at seat ${i}`);
    const c = m.cv.getContext('2d'); c.clearRect(0, 0, 320, 96);
    KB.rr(c, 4, 4, 312, 88, 16); c.fillStyle = hot ? 'rgba(201,161,59,.95)' : 'rgba(24,14,18,.85)'; c.fill(); c.strokeStyle = '#c9a13b'; c.lineWidth = 4; c.stroke();
    c.fillStyle = hot ? '#1c0f12' : '#E9E6DF'; c.font = '700 36px "Barlow Condensed", sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.fillText(taken ? taken : hot ? 'Click to sit' : `♠ Seat ${i + 1}`, 160, 48); m.tex.needsUpdate = true;
  });
}
/* ---------------- The show car: get in to race ----------------
   Point at the car on its jacks and click to sit in it (the host, in a hangout). A panel in front of you picks the
   circuit and whether bots fill the grid; Start race brings everyone in the hangout to the grid (drive.js carRace),
   Get out puts you back beside the car. */
const CAR_SEAT = { x: 2.6, y: 1.06, z: -1.45 }; // your eyes in the cockpit (the car sits at 2.6, 0.22, -1.6, facing the pit lane)
const CPW = 768, CPH = 540;
function buildCarUI() {
  const group = new THREE.Group();
  const hit = new THREE.Mesh(new THREE.BoxGeometry(2.1, 1.4, 5.6), new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false, colorWrite: false }));
  hit.position.set(2.6, 0.75, -1.6); group.add(hit);
  const lcv = document.createElement('canvas'); lcv.width = 420; lcv.height = 96; const ltex = new THREE.CanvasTexture(lcv);
  const label = new THREE.Sprite(new THREE.SpriteMaterial({ map: ltex, transparent: true, depthWrite: false })); label.scale.set(0.66, 0.15, 1); label.position.set(2.6, 1.75, -1.6); group.add(label);
  const pcv = document.createElement('canvas'); pcv.width = CPW; pcv.height = CPH; const ptex = new THREE.CanvasTexture(pcv);
  const panel = new THREE.Mesh(new THREE.PlaneGeometry(0.86, 0.86 * CPH / CPW), new THREE.MeshBasicMaterial({ map: ptex, transparent: true, depthTest: false }));
  panel.renderOrder = 30; panel.visible = false; scene.add(panel); // placed in front of you each frame (updateCar): just above the halo, so the wheel stays in view
  return { group, hit, label, lcv, ltex, lsig: '', panel, pcv, ptex, hits: [] };
}
const car = { list: [], i: 0, bots: true, hover: null, tab: 'race' };
/* Race buttons under the garage's front screens: go live, or pick a past session and play it back, without the menu. */
const RBW = 1600, RBH = 224;
function buildRaceBar() {
  const cv = document.createElement('canvas'); cv.width = RBW; cv.height = RBH; const tex = new THREE.CanvasTexture(cv);
  const w = 3.9, mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, w * RBH / RBW), new THREE.MeshBasicMaterial({ map: tex, transparent: true }));
  mesh.position.set(-2.0, 2.13, -3.1); mesh.rotation.x = 0.12; // under the timing and track screens, tipped towards you
  return { mesh, cv, tex, hits: [], sig: '' };
}
const rb = { i: -1, hover: null, loading: false };
function rbSessions() { return ((KB.getSessions && KB.getSessions()) || []).filter(x => !x.date_end || new Date(x.date_end) < new Date()); }
function drawRaceBar(force) {
  const B = built.raceBar, list = rbSessions(), live = App.source === 'live';
  if (rb.i < 0 || rb.i >= list.length) rb.i = 0; // the list is newest first
  const cur = list[rb.i];
  const R = KB.Replay, rp = App.source === 'replay' && R;
  const sig = [live, rb.i, list.length, rb.hover && Math.round(rb.hover.x / 20), rb.hover && Math.round(rb.hover.y / 40), rb.loading, App.modeLabel, rp && R.playing, rp && R.speed, rp && Math.floor((R.t - R.start) / 1000), live && KB.Live && KB.Live.delay].join('|'); if (!force && sig === B.sig) return; B.sig = sig;
  const c = B.cv.getContext('2d'), hits = B.hits = [];
  c.clearRect(0, 0, RBW, RBH); KB.rr(c, 0, 0, RBW, RBH, 20); c.fillStyle = 'rgba(14,18,21,.92)'; c.fill();
  const btn = (x, w, label, hot, fn, y = 14) => {
    const hv = rb.hover && rb.hover.x >= x && rb.hover.x <= x + w && rb.hover.y >= y && rb.hover.y <= y + 84;
    KB.rr(c, x, y, w, 84, 14); c.fillStyle = hot ? '#D2342B' : hv ? '#46525A' : '#2F383E'; c.fill(); if (hv) { c.strokeStyle = '#E9E6DF'; c.lineWidth = 4; c.stroke(); }
    c.fillStyle = '#E9E6DF'; c.font = '700 44px "Barlow Condensed", sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(label, x + w / 2, y + 44, w - 16);
    hits.push({ x, y, w, h: 84, fn });
  };
  btn(14, 300, live ? '● Live: on' : '● Go live', live, () => { if (KB.showSource) KB.showSource('live'); if (KB.Live && KB.Live.connect) KB.Live.connect(); });
  btn(332, 90, '◀', false, () => { if (list.length) rb.i = (rb.i - 1 + list.length) % list.length; });
  const name = cur ? `${cur.circuit_short_name || cur.location} · ${cur.session_name} · ${new Date(cur.date_start).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}` : (rb.loading ? 'Loading races…' : 'No past sessions yet');
  c.fillStyle = '#E9E6DF'; c.font = '600 40px "Barlow Condensed", sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(name, 786, 58, 520);
  btn(1058, 90, '▶', false, () => { if (list.length) rb.i = (rb.i + 1) % list.length; });
  btn(1164, 322, 'Watch replay', false, () => { if (!cur || !KB.Replay) return; KB.Replay.load(cur); KB.toast('Loading ' + (cur.circuit_short_name || cur.location) + ' · ' + cur.session_name + '…', 4000); });
  // second row: playback for a replay, the delay for live timing
  const y2 = 122; c.textAlign = 'center'; c.textBaseline = 'middle';
  if (rp) {
    btn(14, 200, '−30 s', false, () => R.seek(R.t - 30000), y2);
    btn(226, 230, R.playing ? 'Pause' : 'Play', R.playing, () => KB.togglePlay && KB.togglePlay(), y2);
    btn(468, 200, '+30 s', false, () => R.seek(R.t + 30000), y2);
    btn(680, 260, 'Speed ' + R.speed + '×', false, () => KB.cycleSpeed && KB.cycleSpeed(), y2);
    c.fillStyle = '#94A1A8'; c.font = '600 44px "Barlow Condensed"'; c.fillText(KB.fmtClock ? KB.fmtClock(R.t - R.start) : '', 1060, y2 + 44);
    btn(1180, 200, '−5 min', false, () => R.seek(R.t - 300000), y2); btn(1392, 194, '+5 min', false, () => R.seek(R.t + 300000), y2);
  } else if (live && KB.Live) {
    const L = KB.Live, d = n => () => KB.setDelay && KB.setDelay(L.delay + n);
    btn(14, 150, '−5 s', false, d(-5), y2); btn(176, 150, '−1 s', false, d(-1), y2);
    c.fillStyle = '#E9E6DF'; c.font = '700 44px "Barlow Condensed"'; c.fillText('Delay ' + L.delay + ' s', 470, y2 + 44);
    btn(620, 150, '+1 s', false, d(1), y2); btn(782, 150, '+5 s', false, d(5), y2);
    c.fillStyle = '#94A1A8'; c.font = '500 30px Barlow'; c.fillText('Match the delay to your stream', 1250, y2 + 44);
  } else { c.fillStyle = '#94A1A8'; c.font = '500 34px Barlow'; c.fillText('Go live, or pick a session and press Watch replay', RBW / 2, y2 + 44); }
  c.textAlign = 'left'; c.textBaseline = 'alphabetic'; B.tex.needsUpdate = true;
}
/* The race buttons and the news board can be folded away to a small tab (✕), and opened again from it. Remembered per headset. */
const folded = (() => { try { return JSON.parse(localStorage.getItem('kerbside:garage:folded') || '{}'); } catch (e) { return {}; } })();
function setFolded(k, on) { folded[k] = !!on; try { localStorage.setItem('kerbside:garage:folded', JSON.stringify(folded)); } catch (e) { } const B = k === 'race' ? built.raceBar : built.newsBoard; B.sig = ''; B.mesh.scale.setScalar(on ? 0.3 : 1); }
// a folded board: its whole canvas becomes one "Show …" tab (the mesh is shrunk to 30%, so the tab sits where the board was)
function drawTab(B, W, H, label, k, hover) {
  const sig = 'tab|' + label + '|' + !!hover; if (B.sig === sig) return; B.sig = sig;
  const c = B.cv.getContext('2d'); c.clearRect(0, 0, W, H); KB.rr(c, 0, 0, W, H, 60); c.fillStyle = hover ? '#46525A' : 'rgba(14,18,21,.92)'; c.fill();
  c.strokeStyle = '#D2342B'; c.lineWidth = 10; c.stroke();
  c.fillStyle = '#E9E6DF'; c.font = `700 ${Math.round(H * 0.55)}px "Barlow Condensed", sans-serif`; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(label, W / 2, H / 2 + 4, W - 60);
  c.textAlign = 'left'; c.textBaseline = 'alphabetic'; B.hits = [{ x: 0, y: 0, w: W, h: H, fn: () => setFolded(k, false) }]; B.tex.needsUpdate = true;
}
function raceBarHit(c) { const B = built.raceBar; if (!B.mesh.visible) return null; KB.rayFrom(c); const h = KB.raycaster.intersectObject(B.mesh, false)[0]; return h && h.uv ? { x: h.uv.x * RBW, y: (1 - h.uv.y) * RBH } : null; }
function updateRaceBar() {
  const B = built.raceBar; B.mesh.visible = App.env === 'garage' && renderer.xr.isPresenting && !(window.KBDrive && KBDrive.active) && !inCar();
  if (!B.mesh.visible) return;
  if (!rbSessions().length && !rb.loading && KB.loadSessionList) { rb.loading = true; KB.loadSessionList(new Date().getFullYear()).catch(() => {}).then(() => { rb.loading = false; rb.i = -1; }); }
  let hv = null; for (const c of KB.controllers) { const p = raceBarHit(c); if (p) { hv = p; break; } } rb.hover = hv;
  drawRaceBar();
}
/* News board and feedback, under the right-hand garage screens (the race buttons are under the left ones).
   NEWS: each item shows from `from` until `to` (Toronto time), newest first; the board fits four. `head` is the bold first line,
   `text` one or two short lines. An item can have a picture on its left: `img` (a file under public/, drawn once it has loaded)
   and/or `art` (a picture drawn here: 'desert'); the image wins once it's there, the art shows until then. "Send feedback" turns the board into a form (topic, keyboard, Send) that posts to /api/feedback,
   which forwards it to the studio's Discord channel (src/worker.js). */
const NT = s => Date.parse(s);
const NEWS = [
  { from: NT('2026-12-18T13:00:00-05:00'), to: NT('2027-03-31T00:00:00-04:00'), art: 'desert', ribbon: 'OUT NOW', head: 'DESERT RALLY IS HERE', text: 'Car, truck, buggy or bike over the dunes, through an old fort, a canyon and an oasis. Tap Look in the menu for the desert garage.' },
  { to: NT('2026-12-18T13:00:00-05:00'), art: 'desert', ribbon: 'COMING SOON', head: 'DESERT RALLY: COMING SOON', text: 'Car, truck, buggy or bike over the dunes, through an oasis and an old fort. With its own garage.' },
  { to: NT('2027-01-15T00:00:00-05:00'), head: 'PITSIDE IS OUT NOW', text: 'Thanks for playing! It’s launch week: fixes and improvements are already on the way.' },
  { to: NT('2027-06-30T00:00:00-04:00'), head: 'MONTREAL IS FREE TO RACE', text: 'Race Circuit Gilles Villeneuve on your own any time, against bots or the clock. Every other circuit comes with Pitside Pass.' },
  { to: NT('2027-02-28T00:00:00-05:00'), head: 'TRY THE SCREEN BROWSER FREE', text: 'The room screen’s web browser is free to try for 15 minutes. The full paid unlock is coming soon.' },
  { to: NT('2027-03-31T00:00:00-04:00'), head: 'PLEASE LEAVE A REVIEW', text: 'A review in the Meta Horizon Store helps more than you’d think. Every one gets read.' },
  { to: NT('2027-01-31T00:00:00-05:00'), head: 'JUST ADDED', text: 'Bot levels (Beginner, Amateur, Pro), optional wheelspin and lock-ups, and get-in-your-car race starts.' },
  { to: NT('2027-02-28T00:00:00-05:00'), head: 'ON THE WAY', text: 'Smoother racing, better performance and more for the garage. Tell us what you want next.' }
];
// The studio Discord's invite (the Join our Discord button shows only when this is set). Opens in its own window beside the
// game while the press still counts as yours; VR keeps running.
const DISCORD_URL = 'https://discord.gg/qZMVJyF8vQ';
function openDiscord() {
  let w = null; try { w = window.open(DISCORD_URL, '_blank'); if (w) w.opener = null; } catch (e) { }
  KB.toast(w ? 'Discord is opening in its own window: Pitside keeps running.' : 'Open ' + DISCORD_URL.replace(/^https?:\/\//, '') + ' on your phone.', 6000);
}
// Pitside's page in the Meta Horizon Store, where players can leave a review
const STORE_URL = 'https://www.meta.com/experiences/1783711359818317/';
function openStore() {
  let w = null; try { w = window.open(STORE_URL, '_blank'); if (w) w.opener = null; } catch (e) { }
  KB.toast(w ? 'The Pitside store page is opening in its own window. Thanks for leaving a review!' : 'Search Pitside in the Meta Horizon Store to leave a review. Thanks!', 6000);
}
const NBW = 1600, NBH = 400, NB_ROWS = ['QWERTYUIOP', 'ASDFGHJKL\'', 'ZXCVBNM,.?'];
const nb = { mode: 'news', topic: 'idea', text: '', hover: null, sending: false, note: '' };
function buildNewsBoard() {
  const cv = document.createElement('canvas'); cv.width = NBW; cv.height = NBH; const tex = new THREE.CanvasTexture(cv);
  const w = WALL.nbW, mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, w * NBH / NBW), new THREE.MeshBasicMaterial({ map: tex, transparent: true }));
  mesh.position.set(WALL.x, WALL.nbY, WALL.nbZ); mesh.rotation.y = Math.PI / 2; // on the wall across from the car, towards the back
  return { mesh, cv, tex, hits: [], sig: '' };
}
function sendFeedback() {
  const text = nb.text.trim(); if (text.length < 3 || nb.sending) return;
  nb.sending = true; nb.note = 'Sending…';
  const U = window.KBUnlock || {}, H = window.KBHang;
  const ri = KB.relayInfo && KB.relayInfo(), url = ri ? `${ri.base}/api/feedback?key=${encodeURIComponent(ri.key)}` : '/api/feedback';
  fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ topic: nb.topic, text, plat: 'Quest', full: !!U.owned, where: look_ === 'casino' ? 'casino' : 'garage', name: H && H.name ? H.name() : '' }) })
    .then(r => r.json()).then(j => {
      nb.sending = false;
      if (j.ok) { nb.text = ''; nb.mode = 'news'; KB.toast('Thanks! Your message went straight to the studio.', 5000); }
      else nb.note = j.why === 'slow' ? 'That’s a lot of messages: try again in a few minutes.' : 'Couldn’t send right now. You can email brecciastudiogames@gmail.com.';
    }).catch(() => { nb.sending = false; nb.note = 'Couldn’t send right now. Check your connection.'; });
}
// pictures for news items: loaded once, the board redrawn when one arrives (a missing file just leaves the drawn art)
const newsImgs = {};
function newsImg(src) {
  if (!src) return null;
  let r = newsImgs[src];
  if (!r) { r = newsImgs[src] = { im: new Image(), ok: false }; r.im.onload = () => { r.ok = true; if (built) drawNewsBoard(true); }; r.im.src = src; }
  return r.ok ? r.im : null;
}
// the desert rally teaser, drawn: dusk dunes, tyre tracks over them, palms by an oasis, the old fort's gateway
function drawDesertArt(c, x, y, w, h) {
  c.save(); KB.rr(c, x, y, w, h, 10); c.clip();
  let g = c.createLinearGradient(0, y, 0, y + h * 0.62); g.addColorStop(0, '#2f6fb0'); g.addColorStop(0.65, '#e9b98a'); g.addColorStop(1, '#f3d3a2');
  c.fillStyle = g; c.fillRect(x, y, w, h);
  c.fillStyle = 'rgba(255,236,190,0.9)'; c.beginPath(); c.arc(x + w * 0.72, y + h * 0.5, h * 0.11, 0, Math.PI * 2); c.fill();
  const dune = (top, amp, col, ph) => { c.fillStyle = col; c.beginPath(); c.moveTo(x, y + h); c.lineTo(x, y + h * top);
    for (let i = 0; i <= 24; i++) { const u = i / 24; c.lineTo(x + u * w, y + h * (top - amp * Math.sin(u * Math.PI * 2.2 + ph) * Math.sin(u * 3 + ph * 2))); }
    c.lineTo(x + w, y + h); c.closePath(); c.fill(); };
  // the fort on the far dune: two towers and the wall between, its gateway open
  c.fillStyle = '#b48a5e'; const fy = y + h * 0.5; c.fillRect(x + w * 0.16, fy - h * 0.14, w * 0.05, h * 0.16); c.fillRect(x + w * 0.33, fy - h * 0.14, w * 0.05, h * 0.16);
  c.fillRect(x + w * 0.05, fy - h * 0.08, w * 0.11, h * 0.1); c.fillRect(x + w * 0.38, fy - h * 0.08, w * 0.12, h * 0.1);
  dune(0.6, 0.05, '#d9a86e', 0.3); dune(0.7, 0.07, '#e2b47c', 1.7); dune(0.84, 0.06, '#edc690', 2.9);
  // palms by the oasis, on the right
  const palm = (px, ph) => { c.strokeStyle = '#4a3523'; c.lineWidth = 2.2; c.beginPath(); c.moveTo(px, y + h * 0.74); c.quadraticCurveTo(px + 4, y + h * (0.74 - ph / 2), px + 2, y + h * (0.74 - ph)); c.stroke();
    c.strokeStyle = '#2f5a2c'; c.lineWidth = 2.6; for (const a of [-2.6, -2, -1.2, -0.5, 0.2]) { c.beginPath(); c.moveTo(px + 2, y + h * (0.74 - ph)); c.quadraticCurveTo(px + 2 + Math.cos(a) * 10, y + h * (0.74 - ph) - 6, px + 2 + Math.cos(a) * 18, y + h * (0.74 - ph) + Math.abs(Math.sin(a)) * 3 + 6); c.stroke(); } };
  palm(x + w * 0.78, 0.26); palm(x + w * 0.86, 0.33); palm(x + w * 0.93, 0.22);
  c.fillStyle = 'rgba(80,150,170,0.75)'; c.beginPath(); c.ellipse(x + w * 0.86, y + h * 0.765, w * 0.09, h * 0.025, 0, 0, Math.PI * 2); c.fill();
  // tyre tracks sweeping over the near dune, and a dust trail
  c.strokeStyle = 'rgba(120,84,50,0.55)'; c.lineWidth = 2;
  for (const d of [0, 7]) { c.beginPath(); c.moveTo(x + w * 0.02 + d, y + h); c.bezierCurveTo(x + w * 0.3 + d, y + h * 0.84, x + w * 0.42 + d, y + h * 0.8, x + w * 0.6 + d * 0.5, y + h * 0.72); c.stroke(); }
  g = c.createRadialGradient(x + w * 0.62, y + h * 0.7, 2, x + w * 0.62, y + h * 0.7, w * 0.16); g.addColorStop(0, 'rgba(236,210,168,0.85)'); g.addColorStop(1, 'rgba(236,210,168,0)');
  c.fillStyle = g; c.fillRect(x, y, w, h);
  c.restore();
}
function drawRibbon(c, x, y, w, h, text) { // a red band across the picture's top-left corner
  c.save(); KB.rr(c, x, y, w, h, 10); c.clip();
  c.translate(x + 40, y + 40); c.rotate(-Math.PI / 4); c.fillStyle = '#D2342B'; c.fillRect(-120, -14, 240, 28);
  c.fillStyle = '#fff'; c.font = '700 16px "Barlow Condensed", sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(text, 0, 1, 104);
  c.restore();
}
function drawNewsBoard(force) {
  const B = built.newsBoard, now = Date.now();
  const items = NEWS.filter(n => !(n.from && now < n.from) && !(n.to && now >= n.to)).slice(0, 4);
  const sig = [nb.mode, nb.topic, nb.text, nb.sending, nb.note, items.length, nb.hover && Math.round(nb.hover.x / 20), nb.hover && Math.round(nb.hover.y / 20)].join('|'); if (!force && sig === B.sig) return; B.sig = sig;
  const c = B.cv.getContext('2d'), hits = B.hits = [];
  c.clearRect(0, 0, NBW, NBH); KB.rr(c, 0, 0, NBW, NBH, 20); c.fillStyle = 'rgba(14,18,21,.92)'; c.fill();
  const btn = (x, y, w, h, label, hot, fn, size = 40) => {
    const hv = nb.hover && nb.hover.x >= x && nb.hover.x <= x + w && nb.hover.y >= y && nb.hover.y <= y + h;
    KB.rr(c, x, y, w, h, 12); c.fillStyle = hot ? '#D2342B' : hv ? '#46525A' : '#2F383E'; c.fill(); if (hv) { c.strokeStyle = '#E9E6DF'; c.lineWidth = 3; c.stroke(); }
    c.fillStyle = '#E9E6DF'; c.font = `700 ${size}px "Barlow Condensed", sans-serif`; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(label, x + w / 2, y + h / 2 + 1, w - 14);
    c.textAlign = 'left'; c.textBaseline = 'alphabetic'; hits.push({ x, y, w, h, fn });
  };
  if (nb.mode === 'news') {
    c.fillStyle = '#D2342B'; c.fillRect(28, 26, 8, 40); c.fillStyle = '#E9E6DF'; c.font = '700 44px "Barlow Condensed", sans-serif'; c.fillText('NEWS', 48, 62);
    items.forEach((n, i) => {
      let x = 28 + (i % 2) * 580, tw = 550; const y = 104 + Math.floor(i / 2) * 146;
      if (n.img || n.art) { // a picture on the left (190 x 128), the words beside it
        const im = newsImg(n.img);
        if (im) { c.save(); KB.rr(c, x, y, 190, 128, 10); c.clip(); const k = Math.max(190 / im.width, 128 / im.height); c.drawImage(im, x + (190 - im.width * k) / 2, y + (128 - im.height * k) / 2, im.width * k, im.height * k); c.restore(); }
        else if (n.art === 'desert') drawDesertArt(c, x, y, 190, 128);
        if (n.ribbon) drawRibbon(c, x, y, 190, 128, n.ribbon);
        x += 204; tw = 346;
      }
      c.fillStyle = '#F2B233'; c.font = '700 32px "Barlow Condensed", sans-serif'; c.fillText(n.head, x, y + 26, tw);
      c.fillStyle = '#C9D0D4'; c.font = `500 ${n.img || n.art ? 23 : 25}px Barlow, sans-serif`;
      const lh = n.img || n.art ? 28 : 32;
      let line = '', ly = y + 58; for (const word of n.text.split(' ')) { const t = line ? line + ' ' + word : word; if (c.measureText(t).width > tw && line) { c.fillText(line, x, ly); line = word; ly += lh; if (ly > y + 130) break; } else line = t; }
      if (ly <= y + 130) c.fillText(line, x, ly);
    });
    btn(1200, 24, 290, 100, 'Send feedback', true, () => { nb.mode = 'form'; nb.note = ''; }, 42);
    if (DISCORD_URL) btn(1200, 134, 378, 88, 'Join our Discord', false, openDiscord, 38);
    btn(1200, 232, 378, 88, '★ Review Pitside', false, openStore, 38);
    c.fillStyle = '#94A1A8'; c.font = '500 23px Barlow, sans-serif'; c.textAlign = 'center';
    c.fillText('Enjoying Pitside? A store review helps a lot.', 1389, 362, 380); c.textAlign = 'left';
  } else {
    [['bug', 'Bug'], ['idea', 'Idea'], ['request', 'Request'], ['other', 'Other']].forEach(([k, l], i) => btn(24 + i * 170, 20, 158, 62, l, nb.topic === k, () => { nb.topic = k; }, 34));
    btn(1196, 20, 186, 62, nb.sending ? 'Sending…' : 'Send', nb.text.trim().length >= 3, sendFeedback, 36);
    btn(1394, 20, 182, 62, 'Cancel', false, () => { nb.mode = 'news'; nb.note = ''; }, 34);
    KB.rr(c, 24, 96, 1552, 64, 10); c.fillStyle = '#0d1114'; c.fill();
    c.font = '500 30px Barlow, sans-serif'; c.fillStyle = nb.text ? '#E9E6DF' : '#6E7A80';
    const shown = nb.text ? nb.text + '▏' : 'Type your message (up to 500 characters)…'; let t = shown; while (c.measureText(t).width > 1520 && t.length > 1) t = t.slice(1);
    c.fillText(t, 40, 138);
    if (nb.note) { c.fillStyle = '#F2B233'; c.font = '500 24px Barlow'; c.fillText(nb.note, 720, 62, 460); }
    const key = (ch) => () => { if (nb.text.length >= 500) return; const cap = !nb.text || /[.?!]\s$/.test(nb.text); nb.text += /[A-Z]/.test(ch) && !cap ? ch.toLowerCase() : ch; };
    NB_ROWS.forEach((row, r) => [...row].forEach((ch, i) => btn(24 + r * 40 + i * 112, 172 + r * 56, 104, 50, ch, false, key(ch), 30)));
    btn(24, 340, 220, 50, '⌫', false, () => { nb.text = nb.text.slice(0, -1); }, 30);
    btn(256, 340, 900, 50, 'space', false, () => { if (nb.text && !/ $/.test(nb.text) && nb.text.length < 500) nb.text += ' '; }, 28);
    '1234567890'.split('').forEach((d, i) => btn(1196 + (i % 5) * 76, 172 + Math.floor(i / 5) * 56, 68, 50, d, false, key(d), 28));
    btn(1196, 284, 372, 50, 'Clear', false, () => { nb.text = ''; }, 28);
    c.fillStyle = '#94A1A8'; c.font = '500 22px Barlow'; c.fillText('Sent with your player name. Nobody else sees it.', 1170, 375, 400);
  }
  B.tex.needsUpdate = true;
}
function newsHit(c) { const B = built.newsBoard; if (!B.mesh.visible) return null; KB.rayFrom(c); const h = KB.raycaster.intersectObject(B.mesh, false)[0]; return h && h.uv ? { x: h.uv.x * NBW, y: (1 - h.uv.y) * NBH } : null; }
function updateNewsBoard() {
  const B = built.newsBoard; B.mesh.visible = App.env === 'garage' && renderer.xr.isPresenting && !(window.KBDrive && KBDrive.active) && !inCar();
  if (!B.mesh.visible) return;
  let hv = null; for (const c of KB.controllers) { const p = newsHit(c); if (p) { hv = p; break; } } nb.hover = hv;
  drawNewsBoard();
}
const inCar = () => !!(spot && spot.car);
const isGuest = () => { const H = window.KBHang; return !!(H && H.active && H.active() && H.isHost && !H.isHost()); };
function carShown() { return !!built && App.env === 'garage' && renderer.xr.isPresenting && !(window.KBDrive && KBDrive.active) && !(spot && spot.seat != null) && !App.placing; }
function carCircuits() {
  const m = new Map();
  // (the timing data's 2026 "Kuala Lumpur", circuit 12, is filed under Bahrain in place of the cancelled round: not a real
  // second Bahrain circuit, so it's left out; Sakhir is the one)
  const bogus = x => String(x.circuit_key) === '12' && /bahrain/i.test(x.country_name || '');
  for (const x of (KB.getSessions && KB.getSessions()) || []) if (x.circuit_key != null && !m.has(x.circuit_key) && !bogus(x)) m.set(x.circuit_key, x);
  for (const x of (KB.getModelSessions && KB.getModelSessions()) || []) if (!m.has(x.circuit_key)) m.set(x.circuit_key, x); // circuits with a 3D model from other seasons (Imola)
  // in calendar order (Dec 15 2026; was newest race first, so Yas Marina led): by each race's date within its year, so
  // Melbourne comes first and Abu Dhabi last, and a circuit from another season (Imola) sits where its race falls
  const md = x => { const d = new Date(x.date_start || 0); return isNaN(d) ? 9999 : d.getUTCMonth() * 100 + d.getUTCDate(); };
  const list = [...m.values()].sort((a, b) => md(a) - md(b));
  if (window.KBRally && KBRally.on()) { const S = KBRally.SESSIONS || [KBRally.SESSION]; if (look_ === 'desert') list.unshift(...S); else list.push(...S); } // the desert's stages, and a random one
  if (window.KBLeMans && KBLeMans.on()) list.push(KBLeMans.SESSION); // Le Mans, in the making
  if (window.KBNring && KBNring.on()) list.push(KBNring.SESSION); // the Nürburgring, test track
  return list;
}
function seatSpotInCar() { // where your eyes go: the cockpit, moved by your seat setting (drive.js cfg)
  const st = window.KBDrive && KBDrive.setup ? KBDrive.setup.cfg : { seatDy: 0, seatDz: 0 };
  if (desertShown()) { // the rally vehicle's cab: it faces -z like the race car, so its left is -x here
    const E = KBRally.spec(desert.kind).eye, P = desert.g.show.position;
    return { pos: new THREE.Vector3(P.x - E.x, E.y - 1.2 + st.seatDy, P.z - E.z - st.seatDz), yaw: Math.PI, eye: 1.2, pitch: -0.1, car: true };
  }
  if (hyperShown()) { // the hypercar on the jacks: its own seat, off to the right of its middle
    const E = KBRally.spec(hyper.kind).eye, P = built.car.position;
    return { pos: new THREE.Vector3(P.x - E.x, P.y + E.y - 1.2 + st.seatDy, P.z - E.z - st.seatDz), yaw: Math.PI, eye: 1.2, pitch: -0.1, car: true };
  }
  return { pos: new THREE.Vector3(CAR_SEAT.x, CAR_SEAT.y - 1.2 + st.seatDy, CAR_SEAT.z - st.seatDz), yaw: Math.PI, eye: 1.2, pitch: -0.1, car: true }; // floor lowered so a seated player's eyes are in the cockpit; the car faces -z
}
function getInCar() {
  if (KB.loadModelSessions) KB.loadModelSessions().then(() => { if (car.list) { const cur = car.list[car.i]; car.list = carCircuits(); car.i = Math.max(0, car.list.indexOf(cur)); } });
  car.list = carCircuits(); const ck = App.track && App.track.circuitKey;
  car.i = Math.max(0, car.list.findIndex(x => String(x.circuit_key) === String(ck)));
  if (look_ === 'desert' && car.list[0] && car.list[0].desert) car.i = 0; // in the bivouac, the stage comes first
  car.tab = isGuest() ? 'setup' : 'race';
  setSpot(seatSpotInCar());
  if (window.KBCarPrep) KBCarPrep(); // load the drive code now, for the setup page and a quick start
  const H = window.KBHang; if (!isGuest() && H && H.active && H.active() && H.send) H.send({ t: 'carseat' }); // tell the room a race is coming
  window.KBLog && KBLog('got in the garage car');
  if (built) { built.carUI.panel.visible = true; try { drawCarPanel(); } catch (e) { window.KBLog && KBLog('car panel: ' + e.message); } }
}
function getOutOfCar() { if (window.KBDrive && KBDrive.setup) KBDrive.setup.garageRig(null); setSpot({ pos: new THREE.Vector3(CAR_SEAT.x - 1.4, 0, CAR_SEAT.z + 0.6), yaw: null, eye: 1.62, pitch: -0.14, free: true }); }
function startCarRace() {
  const sess = car.list[car.i] || null;
  if (!sess && !App.track) { KB.toast('Load a race first, so there’s a circuit to drive.', 5000); return; }
  if (window.KBCarRace) KBCarRace({ sess, bots: car.bots });
}
function drawCarPanel() {
  const U = built.carUI, c = U.pcv.getContext('2d'), hits = []; U.hits = hits;
  c.clearRect(0, 0, CPW, CPH); KB.rr(c, 0, 0, CPW, CPH, 24); c.fillStyle = 'rgba(24,28,32,.94)'; c.fill();
  for (let x = 0; x < CPW; x += 32) { c.fillStyle = (x / 32) % 2 ? '#E9E6DF' : '#D2342B'; c.fillRect(x, 0, 32, 10); }
  const btn = (x, y, w, label, hot, fn, sel, h = 60) => {
    const hv = car.hover && car.hover.x >= x && car.hover.x <= x + w && car.hover.y >= y && car.hover.y <= y + h;
    KB.rr(c, x, y, w, h, 12); c.fillStyle = hot ? '#D2342B' : sel ? '#3d6b8c' : hv ? '#46525A' : '#2F383E'; c.fill();
    if (hv) { c.strokeStyle = '#E9E6DF'; c.lineWidth = 3; c.stroke(); }
    c.fillStyle = '#E9E6DF'; c.font = '600 26px "Barlow Condensed", sans-serif'; c.textAlign = 'center'; c.fillText(label, x + w / 2, y + h / 2 + 9, w - 12); c.textAlign = 'left';
    hits.push({ x, y, w, h, fn });
  };
  const lab = (t, y) => { c.fillStyle = '#94A1A8'; c.font = '600 21px "Barlow Condensed"'; c.textAlign = 'left'; c.fillText(t, 24, y); };
  const guest = isGuest(), H = window.KBHang, n = H && H.active && H.active() && H.others ? H.others() : 0;
  btn(20, 22, 170, guest ? 'Waiting' : 'Race', false, () => { car.tab = 'race'; }, car.tab === 'race', 52);
  btn(200, 22, 200, 'Car setup', false, () => { car.tab = 'setup'; }, car.tab === 'setup', 52);
  btn(410, 22, 150, 'Colour', false, () => { car.tab = 'colour'; }, car.tab === 'colour', 52);
  btn(CPW - 170, 22, 150, 'Get out', false, getOutOfCar, false, 52);
  if (car.tab === 'race') {
    c.font = '500 22px Barlow, sans-serif'; c.fillStyle = '#94A1A8';
    if (guest) {
      c.fillStyle = '#E9E6DF'; c.font = '700 36px "Barlow Condensed"'; c.fillText('The host starts the race', 24, 130);
      c.font = '500 22px Barlow, sans-serif'; c.fillStyle = '#94A1A8';
      c.fillText('You’ll be brought to the grid when they press Start.', 24, 170); c.fillText('Meanwhile, set your seat, wheel and assists under Car setup.', 24, 200);
    } else {
      c.fillText(n ? `${n} friend${n > 1 ? 's' : ''} in your room will be brought to the grid.` : 'Just you: invite friends from the menu to race them.', 24, 108, CPW - 48);
      const L = car.list.length, cur = car.list[car.i];
      const name = cur ? (cur.circuit_short_name || cur.location || 'Circuit') : (App.track ? 'This circuit' : 'No circuits loaded');
      lab('CIRCUIT', 146); btn(24, 156, 80, '◀', false, () => { if (L) car.i = (car.i - 1 + L) % L; });
      c.fillStyle = '#E9E6DF'; c.font = '700 34px "Barlow Condensed"'; c.textAlign = 'center'; c.fillText(name, CPW / 2, 188, CPW - 260);
      if (cur) { // the country, and whether the circuit has its full 3D model yet or is still the outline from the timing data
        const full = !cur.desert && KB.hasCircuitModel && KB.hasCircuitModel(cur.circuit_key), country = cur.country_name || '';
        c.font = '600 20px Barlow, sans-serif'; const tag = cur.desert && window.KBRally && KBRally.released && KBRally.released() ? 'Desert rally' : cur.desert || cur.lemans || cur.ownline ? 'Dev preview' : full ? 'Fully modelled' : 'In progress', sep = country ? '  ·  ' : '';
        const wC = c.measureText(country + sep).width, wT = c.measureText(tag).width, x0 = CPW / 2 - (wC + wT) / 2;
        c.textAlign = 'left'; c.fillStyle = '#94A1A8'; c.fillText(country + sep, x0, 220); c.fillStyle = full ? '#6FCF7A' : '#E8B04A'; c.fillText(tag, x0 + wC, 220);
      }
      c.textAlign = 'left';
      btn(CPW - 104, 156, 80, '▶', false, () => { if (L) car.i = (car.i + 1) % L; });
      const S2 = window.KBDrive && KBDrive.setup, lvl = S2 ? S2.cfg.aiLevel || 'amateur' : 'amateur';
      if (cur && cur.desert && window.KBRally) { // the desert stage: grid, bots and your vehicle, a little tighter
        lab('GRID', 236); btn(24, 244, 352, 'Fill the field with bots', false, () => { car.bots = true; }, car.bots, 48);
        btn(392, 244, 352, n ? 'Friends only' : 'No bots (time trial)', false, () => { car.bots = false; }, !car.bots, 48);
        lab('BOTS', 312); [['beginner', 'Beginner'], ['amateur', 'Amateur'], ['pro', 'Pro']].forEach(([v, l], k) => btn(24 + k * 242, 320, 232, l, false, () => { if (S2) { S2.cfg.aiLevel = v; S2.save(); } }, lvl === v, 48));
        lab('YOUR VEHICLE', 388); const vk = KBRally.veh();
        KBRally.KINDS.forEach((k, i) => btn(24 + i * 182, 396, 172, KBRally.spec(k).name, false, () => { KBRally.setVeh(k); if (look_ === 'desert') { showVehicle(); if (inCar()) setSpot(seatSpotInCar()); } }, vk === k, 48));
        btn(24, 458, 330, 'Start stage', true, startCarRace, false, 60);
        // gravity: 3 is real, 1 three times as strong, 5 a third (the host's setting counts online)
        c.font = '700 22px "Barlow Condensed", sans-serif'; c.fillStyle = '#94A1A8'; c.fillText('GRAVITY', 372, 482); c.font = '500 16px Barlow, sans-serif'; c.fillText('3 = real', 372, 506);
        const gv = S2 ? S2.cfg.rallyG || 3 : 3;
        for (let k = 1; k <= 5; k++) btn(462 + (k - 1) * 57, 458, 51, String(k), false, () => { if (S2) { S2.cfg.rallyG = k; S2.save(); } }, gv === k, 60);
      } else {
      lab('GRID', 236); btn(24, 244, 352, 'Fill the grid with bots', false, () => { car.bots = true; }, car.bots, 48);
      btn(392, 244, 352, n ? 'Friends only' : 'No bots (time trial)', false, () => { car.bots = false; }, !car.bots, 48);
      lab('BOTS', 312);
      [['beginner', 'Beginner'], ['amateur', 'Amateur'], ['pro', 'Pro']].forEach(([v, l], k) => btn(24 + k * 242, 320, 232, l, false, () => { if (S2) { S2.cfg.aiLevel = v; S2.save(); } }, lvl === v, 48));
      // hypercars only in the Le Mans garage (a dev preview for now): there the whole field races them, and you pick
      // yours here; every other garage races the formula cars
      const R = window.KBRally;
      if ((look_ === 'lemans' || look_ === 'gt') && R && R.HYPER && (look_ !== 'gt' || R.GT)) { // the GT garage: the GT cars, picked the same way
        const K = R.cls(look_ === 'gt'); lab(K.label, 388); const hv = K.veh();
        K.list.forEach((k, i) => btn(24 + i * 242, 396, 232, R.spec(k).name, false, () => K.set(k), hv === k, 48));
      }
      btn(24, 458, 330, 'Start race', true, startCarRace, false, 60);
      // laps and pit stops (a pit stop race: tyres wear, at least one stop for fresh ones or +30 s; 2 laps or more)
      const laps = S2 ? S2.cfg.laps || 3 : 3, pits = !!(S2 && S2.cfg.pits), setL = v => { if (S2) { S2.cfg.laps = v; S2.save(); } }, setP = () => { if (S2) { S2.cfg.pits = !S2.cfg.pits; S2.save(); } };
      if (!(look_ === 'lemans' || look_ === 'gt')) {
        lab('LAPS AND PIT STOP', 388);
        [3, 5, 10].forEach((v, k) => btn(24 + k * 122, 396, 112, v + ' laps', false, () => setL(v), laps === v, 48));
        btn(392, 396, 352, pits ? 'Pit stop: on' : 'Pit stop: off', false, setP, pits, 48);
        c.font = '500 17px Barlow, sans-serif'; c.fillStyle = '#94A1A8';
        if (pits && car.bots) { c.fillText('Tyres wear. Stop once for fresh', 372, 482); c.fillText('tyres or get +30 s.', 372, 504); }
        else if (lvl === 'pro' && car.bots) { c.fillText('Pro: manual gears, no assists,', 372, 482); c.fillText('wheelspin and lock-ups on.', 372, 504); }
        else { c.fillText('Set your seat, wheel and assists', 372, 482); c.fillText('under Car setup first.', 372, 504); }
      } else { // the class picker has the row above: laps and pit stop beside Start race
        [3, 5, 10].forEach((v, k) => btn(372 + k * 66, 458, 60, String(v), false, () => setL(v), laps === v, 60));
        btn(576, 458, 168, pits ? 'Pits: on' : 'Pits: off', false, setP, pits, 60);
      }
      }
    }
  } else if (car.tab === 'colour') { // your race car's colour: the formula car (yours on the grid and here), not the hypercars' liveries
    const S = window.KBDrive && KBDrive.setup;
    if (S && S.colors) {
      lab('YOUR CAR’S COLOUR', 104);
      S.colors.forEach(([nm, col], k) => {
        const x = 24 + (k % 5) * 146, y = 116 + Math.floor(k / 5) * 112, sel = S.cfg.color === col;
        KB.rr(c, x, y, 136, 96, 14); c.fillStyle = col; c.fill();
        if (sel) { c.strokeStyle = '#E9E6DF'; c.lineWidth = 6; c.stroke(); }
        c.fillStyle = col === '#F2F2EF' || col === '#E8C33A' || col === '#C9CED3' ? '#1c1f22' : '#E9E6DF'; c.font = '600 22px "Barlow Condensed", sans-serif'; c.textAlign = 'center'; c.fillText(nm, x + 68, y + 56); c.textAlign = 'left';
        hits.push({ x, y, w: 136, h: 96, fn: () => S.paint(col) });
      });
      c.font = '500 20px Barlow, sans-serif'; c.fillStyle = '#94A1A8';
      c.fillText('Paints your formula car, here and on the grid. Hypercars race in their own liveries.', 24, 380, CPW - 48);
    }
  } else {
    const S = window.KBDrive && KBDrive.setup;
    if (!S) { c.fillStyle = '#94A1A8'; c.font = '500 24px Barlow'; c.fillText('Loading the car setup…', 24, 130); }
    else {
      const f = S.cfg, go = fn => () => { fn(); if (inCar()) setSpot(seatSpotInCar()); };
      lab('STEERING · GEARS', 104);
      btn(24, 112, 170, 'Wheel', false, () => { f.quest = 'wheel'; S.save(); }, f.quest === 'wheel');
      btn(202, 112, 170, 'Thumbstick', false, () => { f.quest = 'stick'; S.save(); }, f.quest === 'stick');
      btn(396, 112, 170, 'Auto gears', false, () => { f.gears = 'auto'; S.save(); }, f.gears !== 'manual');
      btn(574, 112, 170, 'Manual gears', false, () => { f.gears = 'manual'; S.save(); }, f.gears === 'manual');
      lab('ASSISTS AND COMFORT', 202);
      btn(24, 210, 170, 'Auto throttle', false, () => S.toggle('autoThrottle'), f.autoThrottle);
      btn(202, 210, 170, 'Brake assist', false, () => S.toggle('brakeAssist'), f.brakeAssist);
      btn(380, 210, 170, 'Steer assist', false, () => S.toggle('steerAssist'), f.steerAssist);
      btn(558, 210, 186, 'Vignette: ' + f.comfort, false, () => S.comfort(), f.comfort !== 'off');
      lab(`SEAT (you move with it)  ·  ${Math.round(f.seatDy * 100)} cm up, ${Math.round(f.seatDz * 100)} cm forward`, 300);
      btn(24, 308, 134, '▼ Lower', false, go(() => S.seat(-0.03, 0))); btn(166, 308, 134, '▲ Higher', false, go(() => S.seat(0.03, 0)));
      btn(308, 308, 134, '◀ Back', false, go(() => S.seat(0, -0.03))); btn(450, 308, 134, 'Forward ▶', false, go(() => S.seat(0, 0.03)));
      btn(592, 308, 152, 'Reset seat', false, go(() => S.resetSeat()));
      lab('WHEEL', 398);
      btn(24, 406, 110, '▼ Down', false, () => S.wheel(-0.03, 0)); btn(142, 406, 100, '▲ Up', false, () => S.wheel(0.03, 0));
      btn(250, 406, 120, '◀ Closer', false, () => S.wheel(0, -0.03)); btn(378, 406, 124, 'Further ▶', false, () => S.wheel(0, 0.03));
      btn(510, 406, 136, 'Fit to hands', false, () => S.fit()); btn(654, 406, 90, 'Reset', false, () => S.resetWheel());
      btn(24, 476, 352, 'Hands: auto pedals ' + (f.handsAuto !== false ? 'on' : 'off'), false, () => S.toggle('handsAuto'), f.handsAuto !== false, 48);
      btn(392, 476, 352, 'Wheelspin & lock-ups ' + (f.slip ? 'on' : 'off'), false, () => S.toggle('slip'), !!f.slip, 48);
    }
  }
  U.ptex.needsUpdate = true;
}
function carPanelHit(c) { const U = built.carUI; if (!U.panel.visible) return null; KB.rayFrom(c); const h = KB.raycaster.intersectObject(U.panel, false)[0]; return h && h.uv ? { x: h.uv.x * CPW, y: (1 - h.uv.y) * CPH } : null; }
function uiSelect(c) { // clicks on the garage's own controls: the race buttons, the car's panel, the car
  if (built && built.newsBoard.mesh.visible) { const p = newsHit(c); if (p) { const b = built.newsBoard.hits.find(b => p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h); if (b) { b.fn(); if (!folded.news) drawNewsBoard(true); } return true; } }
  if (built && built.raceBar.mesh.visible) { const p = raceBarHit(c); if (p) { const b = built.raceBar.hits.find(b => p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h); if (b) { b.fn(); if (!folded.race) drawRaceBar(true); } return true; } }
  return carPanelSelect(c);
}
function carPanelSelect(c) { // the panel above the halo, while you're in the car
  if (!carShown()) return false;
  const p = carPanelHit(c);
  if (p) { const b = built.carUI.hits.find(b => p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h); if (b) { b.fn(); if (inCar()) drawCarPanel(); } return true; }
  return false;
}
// Clicking the car itself to get in. index.html asks this LAST, after the menu, poker, rooms and every other panel:
// the car's click box is big (the whole car), and pointing at a panel past the car used to put you in it.
function carGetIn(c) {
  if (!carShown() || inCar()) return false;
  KB.rayFrom(c); if (!KB.raycaster.intersectObject(built.carUI.hit, false).length) return false;
  getInCar(); return true;
}
let carT = 0;
function updateCar(dt) {
  if (!built) return;
  syncHyper();
  const U = built.carUI, on = carShown();
  U.panel.visible = on && inCar(); U.label.visible = on && !inCar();
  U.label.position.y = desertShown() ? KBRally.spec(desert.kind).h + 0.4 : hyperShown() ? KBRally.spec(hyper.kind).h + 0.6 : 1.75; // over the show vehicle's roof
  const S = window.KBDrive && KBDrive.setup;
  if (S) S.garageRig(on && inCar() ? carHost() : null); // your wheel in the show car while you sit in it
  if (U.panel.visible) { // from where your head really is: just above the halo, straight ahead along the car (it faces the garage's -z), turned to you
    const head = KB.xrHead();
    if (!U.anchor || U.anchor.distanceTo(head) > 0.35) {
      U.anchor = head.clone(); const fwd = new THREE.Vector3(0, 0, -1).transformDirection(built.G.matrixWorld); fwd.y = 0; fwd.normalize();
      U.panel.position.copy(head).addScaledVector(fwd, 0.95); U.panel.position.y = head.y + 0.24;
    }
    U.panel.lookAt(head);
  } else U.anchor = null;
  if (!on) return;
  if (U.panel.visible) {
    let hv = null; for (const c of KB.controllers) { const p = carPanelHit(c); if (p) { hv = p; break; } }
    const was = car.hover; car.hover = hv;
    if ((carT += dt) > 0.25 || !!was !== !!hv || (hv && was && Math.abs(hv.x - was.x) + Math.abs(hv.y - was.y) > 6)) { carT = 0; try { drawCarPanel(); } catch (e) { window.KBLog && KBLog('car panel: ' + e.message); } }
    return;
  }
  let hot = false; for (const c of KB.controllers) { KB.rayFrom(c); if (KB.raycaster.intersectObject(U.hit, false).length) hot = true; }
  const sig = hot + '|' + isGuest(); if (sig === U.lsig) return; U.lsig = sig;
  const c = U.lcv.getContext('2d'); c.clearRect(0, 0, 420, 96);
  KB.rr(c, 4, 4, 412, 88, 16); c.fillStyle = hot ? 'rgba(210,52,43,.95)' : 'rgba(20,24,27,.85)'; c.fill(); c.strokeStyle = '#D2342B'; c.lineWidth = 4; c.stroke();
  c.fillStyle = '#E9E6DF'; c.font = '700 36px "Barlow Condensed", sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
  c.fillText(hot ? 'Click to get in' : isGuest() ? '🏁 Get in: car setup' : '🏁 Get in to race', 210, 50); U.ltex.needsUpdate = true;
}
function setLook(l) {
  const was = look_;
  look_ = l === 'casino' || (l === 'desert' && window.KBRally) || (l === 'lemans' && window.KBLeMans && KBLeMans.on() && window.KBRally) || (l === 'gt' && window.KBGT && KBGT.on() && window.KBRally && KBRally.GT) ? l : 'team';
  const C = look_ === 'casino' ? CASINO : look_ === 'lemans' || look_ === 'gt' ? LEMANS : SAVED; // the GT garage: the Le Mans garage's style
  M.inWall.color.setHex(C.inWall); M.inBack.color.setHex(C.inBack); M.ceil.color.setHex(C.ceil); M.glow.color.setHex(C.glow);
  teamMat.color.set(C.team != null ? C.team : teamHex);
  if (built) { const b = lemansBanner(); b.visible = look_ === 'lemans' || look_ === 'gt'; b.material.map = look_ === 'gt' ? bannerTex('PITSIDE  ·  GT  ·  SPRINT') : bannerTex('PITSIDE  ·  ENDURANCE  ·  24 HOURS'); }
  if (built) { built.casino.group.visible = look_ === 'casino'; built.couch.visible = look_ !== 'casino'; }
  if (look_ !== 'casino' && spot && spot.seat != null) setSpot(null);
  applyDesert();
  if (was !== look_ && inCar()) getOutOfCar(); // the show vehicle changed under you
}
/* ---------------- Desert look (the rally bivouac, rally.js) ---------------- */
// The pit garage, the pit lane, Spa and the pitwall are hidden; a tent bay in the dunes takes their place, with the
// screens, the circuit table, the menu, the news board and the race bar where they always are. The show vehicle is the
// rally vehicle you've picked; get in it to race the desert stage.
const desert = { g: null, loading: false, show: null, kind: '' };
function applyDesert() {
  if (!built) return;
  const on = look_ === 'desert';
  for (const o of built.G.children) if (o.userData.baked) o.visible = !on;
  for (const o of built.pitwall) o.visible = !on;
  built.car.visible = !on; built.traffic.visible = !on; built.plain.visible = false;
  const spa = built.G.getObjectByName('spa'); if (spa) spa.visible = !on; else if (!on) built.plain.visible = true;
  const su = built.sky.material.uniforms; su.top.value.setHex(on ? 0x3f86cc : 0x5d93c9); su.hor.value.setHex(on ? 0xf0d9b0 : 0xd6e0e6);
  if (desert.g) desert.g.group.visible = on;
  if (on && !desert.g && !desert.loading && window.KBRally) {
    desert.loading = true;
    KBRally.garage({ W, Dfront, Dback, Ht }).then(d => { desert.g = d; d.group.traverse(o => { if (o.material) [].concat(o.material).forEach(outsideWindow); }); built.G.add(d.group); d.group.visible = look_ === 'desert'; showVehicle(); })
      .catch(e => window.KBLog && KBLog('desert garage: ' + e.message)).finally(() => { desert.loading = false; });
  }
  if (on) showVehicle();
}
function showVehicle() { // the rally vehicle you'll race, where the race car usually stands
  if (!desert.g || !window.KBRally) return;
  const k = KBRally.veh(); if (desert.kind === k && desert.show) return;
  if (desert.show) desert.g.show.remove(desert.show);
  desert.kind = k; desert.show = KBRally.vehicle(k, false, teamHex, undefined, true); /* the bike parked without its rider: you can see its bars and set your seat */ desert.g.show.add(desert.show);
}
const desertShown = () => look_ === 'desert' && !!desert.show;
// The hypercar garage: the team garage with the hypercar you'll race standing on the jacks in place of the formula car,
// in the Le Mans garage look (a dev preview: hypercars appear nowhere else)
const hyper = { kind: null, g: null };
const hyperOn = () => !!window.KBRally && !!KBRally.HYPER && (look_ === 'lemans' || (look_ === 'gt' && !!KBRally.GT)); // and the GT cars in the GT garage
// the Le Mans garage's banner, high on the back wall
let lmBanner = null; const bannerTexs = {};
const bannerTex = text => bannerTexs[text] || (bannerTexs[text] = canvasTex(1024, 128, (c, w, h) => { // the Le Mans banner, or the GT garage's
  c.fillStyle = '#1b3d8f'; c.fillRect(0, 0, w, h); c.fillStyle = '#f2c200'; c.fillRect(0, h - 14, w, 14); c.fillRect(0, 0, w, 6);
  c.fillStyle = '#ffffff'; c.font = '700 78px "Barlow Condensed", sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(text, w / 2, h / 2 + 2);
}));
function lemansBanner() {
  if (lmBanner) return lmBanner;
  lmBanner = new THREE.Mesh(new THREE.PlaneGeometry(7, 0.875), new THREE.MeshBasicMaterial({ map: bannerTex('PITSIDE  ·  ENDURANCE  ·  24 HOURS') }));
  lmBanner.position.set(0, Ht - 0.55, Dback - 0.06); lmBanner.rotation.y = Math.PI; lmBanner.visible = false; built.G.add(lmBanner);
  return lmBanner;
}
function syncHyper() {
  if (!built) return;
  const want = hyperOn() ? KBRally.cls(look_ === 'gt').veh() : null;
  if (want !== hyper.kind) {
    if (hyper.g) built.car.remove(hyper.g);
    hyper.kind = want; hyper.g = want ? KBRally.vehicle(want, false, carHex()) : null;
    if (hyper.g) built.car.add(hyper.g); // the show car's group already faces out of the garage, on its jacks
    if (inCar()) setSpot(seatSpotInCar());
  }
  if (jacksF1) jacksFor(want);
  for (let k = 0; k < 2; k++) if (built.car.children[k]) built.car.children[k].visible = !want; // the formula car's body and dark parts
  if (carMat.userData.hex !== carHex()) { carMat.userData.hex = carHex(); carMat.color.set(carHex()); }
}
const hyperShown = () => !desertShown() && !!hyper.g;
const carHost = () => desertShown() ? desert.show : hyperShown() ? hyper.g : built.car; // what you sit in

/* ---------------- Screens ---------------- */
// Canvas screens (timing, track map, weather) redraw a few times a second; the two camera screens are
// small render targets of the full-size circuit, drawn in turn at about 12 frames a second each.
function canvasScreen(w, h) { const cv = document.createElement('canvas'); cv.width = w; cv.height = h; return { cv, tex: new THREE.CanvasTexture(cv) }; }
function camScreen(name) {
  const rt = new THREE.WebGLRenderTarget(640, 360);
  const cam = new THREE.PerspectiveCamera(name === 'tv' ? 34 : 72, 16 / 9, 0.3, 20000); cam.layers.set(KB.REAL); // far enough for the sky dome (9 km)
  return { name, rt, cam, label: canvasScreen(512, 56), pos: new THREE.Vector3(), look: new THREE.Vector3(), init: false, num: null };
}
const SCR = { timing: canvasScreen(768, 480), map: canvasScreen(768, 480), weather: canvasScreen(768, 480), cam: [camScreen('onboard'), camScreen('tv')] };
function header(c, W, title, right) {
  c.fillStyle = '#0e1215'; c.fillRect(0, 0, W, 480);
  c.fillStyle = teamMat.color.getStyle(); c.fillRect(0, 0, W, 8);
  c.fillStyle = '#E9E6DF'; c.font = '700 40px "Barlow Condensed", sans-serif'; c.textBaseline = 'alphabetic'; c.textAlign = 'left';
  c.fillText(title, 24, 58);
  if (right) { c.textAlign = 'right'; c.font = '500 26px Barlow, sans-serif'; c.fillStyle = '#94A1A8'; c.fillText(right, W - 24, 56); c.textAlign = 'left'; }
}
function drawTiming() {
  const c = SCR.timing.cv.getContext('2d'), W = 768;
  header(c, W, App.lapText || 'Timing');
  if (App.flag && App.flag.text) {
    c.font = '600 30px "Barlow Condensed"'; const w = c.measureText(App.flag.text).width + 24;
    c.fillStyle = App.flag.color || '#3A454C'; KB.rr(c, W - 24 - w, 22, w, 44, 8); c.fill();
    c.fillStyle = App.flag.color === '#F2B233' || App.flag.color === '#E9E6DF' ? '#20262B' : '#E9E6DF'; c.fillText(App.flag.text, W - 12 - w, 54);
  }
  const rows = (App.board || []).slice(0, 20);
  if (!rows.length) { c.fillStyle = '#94A1A8'; c.font = '500 28px Barlow'; c.fillText('Load a replay or go live to see timing here.', 24, 140); }
  rows.forEach((r, i) => {
    const col = i < 10 ? 0 : 1, x = 24 + col * 372, y = 92 + (i % 10) * 37;
    c.fillStyle = '#94A1A8'; c.font = '600 28px "Barlow Condensed"'; c.textAlign = 'right'; c.fillText(String(r.pos), x + 30, y + 28); c.textAlign = 'left';
    c.fillStyle = r.color; c.fillRect(x + 42, y + 6, 6, 26);
    c.fillStyle = r.num === App.chaseNum ? '#F2B233' : '#E9E6DF'; c.font = '700 30px "Barlow Condensed"'; c.fillText(r.tla, x + 58, y + 29);
    c.fillStyle = r.pit ? '#F2B233' : '#94A1A8'; c.font = '500 24px Barlow'; c.textAlign = 'right';
    c.fillText(r.pit ? 'pit' : (r.gap || ''), x + 340, y + 28); c.textAlign = 'left';
  });
  SCR.timing.tex.needsUpdate = true;
}
let mapFor = null, mapPath = null, mapK = 1, mapOx = 0, mapOy = 0;
function drawMap() {
  const c = SCR.map.cv.getContext('2d'), W = 768, H = 480, tr = App.track;
  header(c, W, 'Track', tr ? '' : 'no circuit loaded');
  if (!tr) { SCR.map.tex.needsUpdate = true; return; }
  if (mapFor !== tr) { // fit the circuit into the screen once per circuit
    mapFor = tr; let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const p of tr.pts) { x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); z0 = Math.min(z0, p.z); z1 = Math.max(z1, p.z); }
    mapK = Math.min((W - 80) / (x1 - x0 || 1), (H - 120) / (z1 - z0 || 1));
    mapOx = W / 2 - (x0 + x1) / 2 * mapK; mapOy = 72 + (H - 72) / 2 - (z0 + z1) / 2 * mapK;
    mapPath = new Path2D(); tr.pts.forEach((p, i) => i ? mapPath.lineTo(p.x * mapK + mapOx, p.z * mapK + mapOy) : mapPath.moveTo(p.x * mapK + mapOx, p.z * mapK + mapOy)); mapPath.closePath();
  }
  c.lineJoin = 'round'; c.strokeStyle = '#3A454C'; c.lineWidth = 16; c.stroke(mapPath); c.strokeStyle = '#6F7A82'; c.lineWidth = 6; c.stroke(mapPath);
  const p0 = tr.pts[0]; c.fillStyle = '#E9E6DF'; c.fillRect(p0.x * mapK + mapOx - 3, p0.z * mapK + mapOy - 12, 6, 24); // start/finish
  const order = new Map((App.board || []).map(r => [r.num, r]));
  const list = [...KB.Cars.values()].filter(car => car.valid).sort((a, b) => ((order.get(b.num) || {}).pos || 99) - ((order.get(a.num) || {}).pos || 99));
  c.font = '700 22px "Barlow Condensed"'; c.textBaseline = 'middle';
  for (const car of list) {
    const x = car.pos.x * mapK + mapOx, y = car.pos.z * mapK + mapOy, r = order.get(car.num), lead = r && r.pos <= 3, mine = car.num === App.chaseNum;
    c.beginPath(); c.arc(x, y, mine ? 11 : 8, 0, Math.PI * 2); c.fillStyle = car.color; c.fill();
    if (mine) { c.lineWidth = 3; c.strokeStyle = '#F2B233'; c.stroke(); }
    if (lead || mine) { c.fillStyle = '#E9E6DF'; c.fillText(car.tla, x + 14, y); }
  }
  c.textBaseline = 'alphabetic';
  SCR.map.tex.needsUpdate = true;
}
function drawWeather() {
  const c = SCR.weather.cv.getContext('2d'), W = 768, KW = window.KBWeather, d = KW && KW.data ? KW.data() : null, em = KW && KW.emoji ? KW.emoji : () => '';
  const m = d && d.meeting;
  header(c, W, m ? `${d.now && d.now.code != null ? em(d.now.code) + ' ' : ''}${m.location}` : 'Weather', d && d.now ? `now ${d.now.temp}°C, wind ${d.now.wind} km/h` : '');
  if (!m) { c.fillStyle = '#94A1A8'; c.font = '500 28px Barlow'; c.fillText(d && d.error ? 'Forecast unavailable right now.' : 'Loading the forecast…', 24, 140); SCR.weather.tex.needsUpdate = true; return; }
  const tf = new Intl.DateTimeFormat(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' });
  const list = (d.sessions || []).filter(s => s.end > Date.now()).slice(0, 5);
  list.forEach((s, i) => {
    const y = 104 + i * 74, w = s.w;
    c.font = '44px sans-serif'; c.fillText(w ? em(w.code || 0) : '·', 24, y + 44);
    c.fillStyle = '#E9E6DF'; c.font = '700 34px "Barlow Condensed"'; c.fillText(s.name, 96, y + 30);
    c.fillStyle = '#94A1A8'; c.font = '500 24px Barlow'; c.fillText(tf.format(new Date(s.start)) + (w ? ' · ' + w.text : ''), 96, y + 60);
    c.textAlign = 'right'; c.fillStyle = '#E9E6DF'; c.font = '700 36px "Barlow Condensed"';
    c.fillText(w ? `${w.temp}°  💧${w.prob}%` : 'soon', W - 24, y + 44); c.textAlign = 'left';
  });
  SCR.weather.tex.needsUpdate = true;
}
function drawCamLabel(sc, car) {
  const c = sc.label.cv.getContext('2d'); c.clearRect(0, 0, 512, 56);
  c.fillStyle = 'rgba(14,18,21,0.85)'; c.fillRect(0, 0, 512, 56);
  c.fillStyle = teamMat.color.getStyle(); c.fillRect(0, 0, 8, 56);
  c.font = '700 34px "Barlow Condensed", sans-serif'; c.textBaseline = 'middle'; c.fillStyle = '#E9E6DF';
  const row = car && (App.board || []).find(r => r.num === car.num);
  const what = sc.name === 'onboard' ? 'ONBOARD' : 'TV';
  c.fillText(car ? `${what} · ${row ? 'P' + row.pos + ' ' : ''}${car.tla}` : `${what} · no cars on track`, 22, 30);
  sc.label.tex.needsUpdate = true;
}
const vA = new THREE.Vector3(), vB = new THREE.Vector3(), vC = new THREE.Vector3();
function pickCar(which) {
  const valid = c => c && c.valid;
  if (which === 'onboard') { const f = App.chaseNum && KB.Cars.get(App.chaseNum); if (valid(f)) return f; }
  for (const r of App.board || []) { const c = KB.Cars.get(r.num); if (valid(c) && !r.pit) return c; } // TV follows the leader
  return [...KB.Cars.values()].find(valid) || null;
}
function aimCam(sc, dt) {
  const car = pickCar(sc.name), tr = App.track;
  if (car !== sc.car) { sc.car = car; sc.init = false; drawCamLabel(sc, car); }
  if (!car || !tr) return false;
  const f = vA.set(Math.sin(car.head), 0, Math.cos(car.head));
  if (sc.name === 'onboard') { // the T-cam view just above and behind the driver's head
    sc.cam.position.copy(car.pos).addScaledVector(f, -0.6); sc.cam.position.y += 1.25;
    const ahead = tr.pts[(car.idx + Math.round(40 / (tr.length / tr.N))) % tr.N];
    vB.copy(car.pos).addScaledVector(f, 40); vB.y = (ahead ? ahead.y : car.pos.y) + 0.6;
    sc.cam.up.set(0, 1, 0); sc.cam.lookAt(vB);
  } else { // a helicopter shot hanging off the car's left-rear quarter
    const side = vB.set(f.z, 0, -f.x);
    const want = vC.copy(car.pos).addScaledVector(f, -45).addScaledVector(side, 22); want.y = car.pos.y + 26;
    if (!sc.init) { sc.pos.copy(want); sc.look.copy(car.pos); sc.init = true; }
    sc.pos.lerp(want, Math.min(1, dt * 1.6)); sc.look.lerp(car.pos, Math.min(1, dt * 5));
    sc.cam.position.copy(sc.pos); sc.cam.up.set(0, 1, 0); sc.cam.lookAt(sc.look.x, sc.look.y + 1, sc.look.z);
  }
  return true;
}
let camTurn = 0, camT = [0, 0];
function renderCams(dt, both) {
  camT[0] += dt; camT[1] += dt;
  if ((camTurn = (camTurn + 1) % (look_ === 'casino' ? 6 : 3)) !== 0) return; // one camera every third frame (sixth in the casino, where they're behind you)
  const k = both ? (camT[0] >= camT[1] ? 0 : 1) : 0, sc = SCR.cam[k], cdt = camT[k]; camT[k] = 0;
  if (!aimCam(sc, cdt)) return;
  const xrOn = renderer.xr.enabled, fog = scene.fog, bg = scene.background;
  renderer.xr.enabled = false; scene.fog = KB.FOG; scene.background = null;
  renderer.setRenderTarget(sc.rt); renderer.render(scene, sc.cam); renderer.setRenderTarget(null);
  renderer.xr.enabled = xrOn; scene.fog = fog; scene.background = bg;
}
let scrT = 0, slowT = 0;
function drawScreens(dt) {
  if ((scrT += dt) > 0.33) { scrT = 0; drawTiming(); drawMap(); for (const sc of SCR.cam) if (sc.car) drawCamLabel(sc, sc.car); }
  if ((slowT += dt) > 5 || slowT === dt) { slowT = 0.0001; drawWeather(); }
}
drawCamLabel(SCR.cam[0], null); drawCamLabel(SCR.cam[1], null);

/* ---------------- Cars on the straight and in the pit lane ---------------- */
// Every car within reach of the start/finish line is drawn full size: its distance from the line becomes
// its place along the straight and its sideways offset its line on the track. Cars the timing shows in
// the pits (or far off the racing line) use the pit lane instead: the fast lane while moving, and the
// working lane in front of the garages while stopped for their stop.
const bodyMats = new Map();
const trafficDark = toon(0x1c1f22, 'carbon'); trafficDark.side = THREE.DoubleSide;
function trafficCar(car) {
  const g = new THREE.Group();
  let bm = bodyMats.get(car.color); if (!bm) { bm = toon(car.color, 'paint'); bm.side = THREE.DoubleSide; outsideWindow(bm); bodyMats.set(car.color, bm); }
  g.add(new THREE.Mesh(KB.CarGeo.body, bm), new THREE.Mesh(KB.CarGeo.dark, trafficDark), new THREE.Mesh(KB.CarGeo.post, trafficDark));
  return { g, color: car.color, x: 0, z: 0, vx: 0, vz: 0, on: false, slow: 0 };
}
const TR = new Map();
outsideWindow(trafficDark);
function updateTraffic(dt) {
  const tr = App.track, group = built.traffic;
  const pits = new Map((App.board || []).map(r => [r.num, !!r.pit]));
  for (const car of KB.Cars.values()) {
    let t = TR.get(car.num);
    if (t && t.color !== car.color) { group.remove(t.g); TR.delete(car.num); t = null; }
    let show = false;
    if (tr && car.valid) {
      const pr = tr.project(car.pos, car.idx), L = tr.length;
      let rel = pr.s % L; if (rel > L / 2) rel -= L; if (rel < -L / 2) rel += L;
      if (rel > SPAN.lo && rel < SPAN.hi) {
        show = true;
        if (!t) { t = trafficCar(car); TR.set(car.num, t); group.add(t.g); }
        const inPit = pits.get(car.num) || Math.abs(pr.lat) > 12;
        const vx = t.on ? (rel - t.x) / Math.max(dt, 1e-3) : 0;
        t.slow = Math.abs(vx) < 3 ? Math.min(2, t.slow + dt) : 0; // stopped for a second or more: it's in its box
        const zWant = inPit ? (t.slow > 1 ? Z.work : Z.fast) : Z.track - Math.max(-4.5, Math.min(4.5, pr.lat)); // Spa's straight is about 11 m wide
        if (!t.on) { t.x = rel; t.z = zWant; t.on = true; }
        const ox = t.x, oz = t.z;
        t.x = rel; t.z += (zWant - t.z) * Math.min(1, dt * (inPit ? 1.4 : 3));
        const dx = t.x - ox, dz = t.z - oz;
        const yaw = Math.abs(dx) + Math.abs(dz) > 0.02 ? Math.atan2(dx, dz) : t.g.rotation.y || Math.PI / 2;
        t.g.position.set(t.x, inPit || t.z > Z.wall ? 0 : trackY(t.x), t.z); t.g.rotation.y = yaw;
      }
    }
    if (t) { t.g.visible = show; if (!show) t.on = false; }
  }
  for (const [num, t] of TR) if (!KB.Cars.has(num)) { group.remove(t.g); TR.delete(num); }
  // their engines: you hear the field go by, muffled while you're inside the garage, full on at the pit wall
  if (window.KBEngine && KBEngine.ready()) {
    if (!trafficPool) trafficPool = KBEngine.pool(5);
    const srcs = []; for (const [num, t] of TR) if (t.g.visible) srcs.push({ key: num, obj: t.g });
    trafficPool.update(srcs, { gain: 0.55, ref: 14, muffle: !atPitwall() });
  }
}
let trafficPool = null;

/* ---------------- Going to the pitwall ---------------- */
// In the headset you jump across the pit lane by shifting where the room's floor is in the scene: every
// pose the headset reports (head, controllers, hands) is read through an offset space, so friends in a
// hangout see you standing on the pitwall too. On a flat screen the camera moves there instead.
// spot: null (at the circuit table), or where to stand: { pos: local feet position, yaw: local facing (or
// null to keep the way you're facing), eye: flat-screen eye height, seat: poker seat number }
let spot = null, OFF = null, BASE = null, offFor = null, settle = 0, offLift = 0, TURN = null; // TURN: the room after snap turns (an offset of the headset's own space)
// Seat height: how far the poker table's room is lowered under you (a positive lift puts your eyes higher
// above the table). Saved on this device, so the headset remembers how you like to sit.
let lift = (() => { try { const v = parseFloat(localStorage.getItem('kerbside:pokerLift')); return Number.isFinite(v) ? v : null; } catch (e) { return null; } })();
const liftFor = want => (want && want.seat != null ? lift || 0 : 0);
function setLift(v) { lift = Math.max(-0.6, Math.min(1.2, v)); try { localStorage.setItem('kerbside:pokerLift', String(lift)); } catch (e) {} }
// Fit: eyes 48 cm above the felt, about where they'd be sitting at a real card table.
function fitHeight() { const real = KB.xrHead().y - (OFF ? standW.y + offLift : 0); setLift(POKER.top + 0.48 - real); }
(function patchPoses() {
  if (typeof XRFrame === 'undefined') return;
  const P = XRFrame.prototype, swap = s => (s === renderer.xr.getReferenceSpace() ? OFF || TURN || s : s);
  const gv = P.getViewerPose, gp = P.getPose, gj = P.getJointPose;
  if (gv) P.getViewerPose = function (s) { return gv.call(this, swap(s)); };
  if (gp) P.getPose = function (a, s) { return gp.call(this, a, swap(s)); };
  if (gj) P.getJointPose = function (j, s) { return gj.call(this, j, swap(s)); };
})();
const standW = new THREE.Vector3();
const yawOf = v => Math.atan2(v.x, v.z);
function syncTeleport(show) {
  const want = spot && show && renderer.xr.isPresenting ? spot : null;
  // Moving from one spot to another: drop the old offset first, then wait two frames before measuring
  // where your head is. Until the headset has drawn a frame without the offset, the head position we
  // read is still the shifted one, and measuring from it would land you somewhere else entirely.
  if (OFF && (offFor !== want || offLift !== liftFor(want))) { OFF = null; BASE = null; offFor = null; settle = 2; if (!want) setTimeout(() => KB.positionPanels(), 150); return; }
  if (settle > 0) { settle--; return; }
  if (want && !OFF) {
    const ref = TURN || renderer.xr.getReferenceSpace(); if (!ref || typeof XRRigidTransform === 'undefined') return;
    const head = KB.xrHead(); standW.copy(want.pos); built.G.localToWorld(standW);
    // turn the room so that the way you're facing now becomes the way the spot faces
    const th = want.yaw == null ? 0 : yawOf(KB.xrForward()) - (want.yaw + built.G.rotation.y);
    const c = Math.cos(th), s = Math.sin(th);
    const rx = standW.x * c + standW.z * s, rz = -standW.x * s + standW.z * c;
    BASE = ref; offFor = want; offLift = liftFor(want);
    // in a car your eyes go exactly to the seat's eye point, whatever your real height (as the race does when it recentres
    // on your head), so the seat you set in Car setup puts you in the same place here and on the grid
    const ty = want.car ? head.y - standW.y - want.eye : -standW.y - offLift;
    OFF = ref.getOffsetReferenceSpace(new XRRigidTransform({ x: head.x - rx, y: ty, z: head.z - rz }, { x: 0, y: Math.sin(th / 2), z: 0, w: Math.cos(th / 2) }));
    setTimeout(() => KB.positionPanels(), 150);
  }
}
const PITWALL = { pos: new THREE.Vector3(0, STAND.floor, STAND.feetZ), yaw: null, eye: 1.62, pitch: -0.14 };
const look = { yaw: 0, pitch: -0.14, fov: 68 };
function setSpot(sp) { if (window.KBLog && renderer.xr.isPresenting) KBLog('spot: ' + (!sp ? 'standing (table)' : sp.seat != null ? 'seat ' + sp.seat : sp.car ? 'in the car' : sp === PITWALL ? 'pitwall' : 'teleport') + (sp && sp.pos ? ' at ' + sp.pos.x.toFixed(1) + ', ' + sp.pos.z.toFixed(1) : '')); spot = sp; look.yaw = sp && sp.yaw != null ? sp.yaw : 0; look.pitch = sp ? sp.pitch : -0.14; look.fov = 68; }
function setAway(on) { setSpot(on ? PITWALL : null); }
// Walking around: pinch and hold (or hold the trigger) while pointing at the floor. A ring shows where
// you'll land; let go to jump there. Works in your garage and along the pit lane, not at the poker table
// while you're seated. A quick pinch still just clicks.
const tp = { src: null, t0: 0, ok: false, stick: false, pt: new THREE.Vector3() };
const tpMark = new THREE.Mesh(new THREE.RingGeometry(0.2, 0.27, 40), new THREE.MeshBasicMaterial({ color: 0x3ff4ff, transparent: true, opacity: 0.9, side: THREE.DoubleSide, depthTest: false }));
tpMark.rotation.x = -Math.PI / 2; tpMark.visible = false; tpMark.renderOrder = 25;
const tpDot = new THREE.Mesh(new THREE.CircleGeometry(0.06, 20), tpMark.material); tpDot.position.z = 0.001; tpMark.add(tpDot);
const tpV = new THREE.Vector3(), _tOff = new THREE.Vector3(), _yAx = new THREE.Vector3(0, 1, 0);
function canTeleport() {
  return !!built && built.G.visible && App.env === 'garage' && renderer.xr.isPresenting && !App.placing && !App.placingWindow
    && !(window.KBDrive && KBDrive.active) && !(spot && spot.seat != null) && !App.dragging;
}
function onMenu(c) { KB.rayFrom(c); return KB.raycaster.intersectObjects([KB.uiMesh, KB.chaseMesh, window.KBTut && KBTut._mesh, ...(window.KBScreen && KBScreen.meshes ? KBScreen.meshes() : []), window.KBPoker && KBPoker.barDrag && KBPoker.barDrag() && KBPoker.barDrag().mesh].filter(m => m && m.visible), false).length > 0; }
function allowedFloor(x, z) {
  { const T = tableAt(); if (Math.hypot(x - T.x, z - T.z) < 1.0) return false; } // not onto the circuit table
  if (look_ !== 'casino' && Math.abs(x - COUCH.x) < COUCH.d / 2 + 0.25 && Math.abs(z - COUCH.z) < COUCH.len / 2 + 0.35) return false; // nor the couch
  if (look_ === 'casino' && Math.hypot((x - POKER.x) / (POKER.rx + 0.45), (z - POKER.z) / (POKER.rz + 0.45)) < 1) return false; // nor the poker table
  if (Math.abs(x) < W / 2 - 0.35 && z > Dfront && z < Dback - 0.35) return true; // inside your garage
  return z <= Dfront && z > Z.wall + 0.6 && Math.abs(x) < 40; // the pit lane, 40 m either way
}
// Inside a table (the circuit table's middle, or the poker table): where you can start after putting the headset on, as
// the room is placed from where you stood last time. After a moment there you're moved to the nearest clear floor. Only in
// the first few seconds after the garage appears, so leaning over a table later never moves you.
function insideTable(x, z) {
  { const T = tableAt(); if (Math.hypot(x - T.x, z - T.z) < 0.55) return true; }
  return look_ === 'casino' && Math.hypot((x - POKER.x) / POKER.rx, (z - POKER.z) / POKER.rz) < 1;
}
let insideT = 0, sinceShown = 0, wasShown = false;
const unstickP = new THREE.Vector3();
function unstick(dt, show) {
  const xr = renderer.xr.isPresenting, on = show && xr;
  if (on && !wasShown) sinceShown = 0; wasShown = on; sinceShown += dt;
  if (sinceShown > 5) { insideT = 0; return; }
  if (!xr || !built || App.placing || (spot && (spot.seat != null || spot.car || spot === PITWALL)) || (window.KBDrive && KBDrive.active)) { insideT = 0; return; }
  unstickP.copy(KB.xrHead()); built.G.worldToLocal(unstickP);
  if (!insideTable(unstickP.x, unstickP.z)) { insideT = 0; return; }
  insideT += dt; if (insideT < 0.6) return; insideT = 0;
  for (let r = 0.5; r <= 5; r += 0.25) for (let k = 0; k < 24; k++) {
    const a = k / 24 * Math.PI * 2, x = unstickP.x + Math.sin(a) * r, z = unstickP.z + Math.cos(a) * r;
    if (allowedFloor(x, z) && !insideTable(x, z)) {
      if (window.KBLog) KBLog(`started inside a table: moved ${r.toFixed(2)} m to clear floor`);
      setSpot({ pos: new THREE.Vector3(x, 0, z), yaw: null, eye: 1.62, pitch: -0.14, free: true }); return;
    }
  }
}
function tpRelease(c) {
  if (tp.src !== c) return;
  const go = tp.ok && canTeleport() && !onMenu(c); tp.src = null; tp.ok = false; tp.stick = false; tpMark.visible = false;
  if (go) { setSpot({ pos: tp.pt.clone(), yaw: null, eye: 1.62, pitch: -0.14, free: true }); window.KBTutEv && KBTutEv('teleport'); }
}
for (const c of KB.controllers) {
  c.addEventListener('selectstart', () => { if (canTeleport() && !onMenu(c)) { tp.src = c; tp.t0 = performance.now(); tp.ok = false; tp.stick = false; } });
  c.addEventListener('selectend', () => { if (!tp.stick) tpRelease(c); });
}
// Controllers can also teleport the usual way: push a thumbstick forward to aim, let it go to jump.
// (Thumbstick turning and resizing of the table is gone: it made people queasy. Teleporting stays.)
/* Snap turning: 45 degrees at a time, about where you stand. Controllers: flick either thumbstick left or right.
   Hand tracking: the turn buttons on the menu. */
function snapTurn(dir) {
  if (!renderer.xr.isPresenting || typeof XRRigidTransform === 'undefined' || App.env !== 'garage' || (window.KBDrive && KBDrive.active)) return false;
  const th = dir * Math.PI / 4, c = Math.cos(th), s = Math.sin(th), h = KB.xrHead();
  const turned = sp => sp.getOffsetReferenceSpace(new XRRigidTransform({ x: h.x - (c * h.x + s * h.z), y: 0, z: h.z - (-s * h.x + c * h.z) }, { x: 0, y: Math.sin(th / 2), z: 0, w: Math.cos(th / 2) }));
  TURN = turned(TURN || renderer.xr.getReferenceSpace());
  if (OFF) OFF = turned(OFF); // standing somewhere you teleported to: turn on the spot there too
  return true;
}
const stickX = c => { const gp = c.userData.src && !c.userData.src.hand && c.userData.src.gamepad; return gp && gp.axes.length >= 4 ? gp.axes[2] : 0; };
const snapArmed = new Map();
/* Moving around with controllers. Smooth walking (the default): the left thumbstick walks you the way you're looking,
   at a steady walking pace, sideways too; the right stick snap-turns (flick) and still teleports (push forward).
   Teleport mode (the wall menu's Move button): either stick teleports and turns, as before. Hand tracking always
   teleports (pinch and hold). You stay on the garage floor and the pit lane, same as the teleport ring. */
const MOVE = { mode: (() => { try { return localStorage.getItem('ps_move') || 'smooth'; } catch (e) { return 'smooth'; } })(), speed: 1.6 };
function setMove(m) { MOVE.mode = m === 'teleport' ? 'teleport' : 'smooth'; try { localStorage.setItem('ps_move', MOVE.mode); } catch (e) {} if (window.KBLog) KBLog('move: ' + MOVE.mode); }
const isWalkStick = c => MOVE.mode === 'smooth' && c.userData.src && c.userData.src.handedness === 'left';
const walkV = new THREE.Vector3(), walkP = new THREE.Vector3();
function smoothWalk(dt) {
  if (MOVE.mode !== 'smooth' || tp.src || App.sticks || !canTeleport() || typeof XRRigidTransform === 'undefined') return;
  const c = KB.controllers.find(isWalkStick); if (!c) return;
  let ax = stickX(c), ay = stickY(c); const m = Math.hypot(ax, ay); if (m < 0.2) return;
  const k = Math.min(1, (m - 0.2) / 0.7) / m; ax *= k; ay *= k; // dead zone, then a gentle ramp up to full pace
  const f = KB.xrForward(), fl = Math.hypot(f.x, f.z) || 1, fx = f.x / fl, fz = f.z / fl, step = MOVE.speed * Math.min(dt, 0.05);
  walkV.set((fx * -ay + -fz * ax) * step, 0, (fz * -ay + fx * ax) * step);
  const h = KB.xrHead(), ok = (dx, dz) => { walkP.set(h.x + dx, h.y, h.z + dz); built.G.worldToLocal(walkP); return allowedFloor(walkP.x, walkP.z); };
  // slide along walls; but if you're already somewhere you shouldn't be (started inside a table), any step is allowed so
  // you can walk out
  if (ok(0, 0) && !ok(walkV.x, walkV.z)) { if (ok(walkV.x, 0)) walkV.z = 0; else if (ok(0, walkV.z)) walkV.x = 0; else return; }
  const T = new XRRigidTransform({ x: -walkV.x, y: 0, z: -walkV.z }); // moving the room's origin back moves you forward
  if (OFF) OFF = OFF.getOffsetReferenceSpace(T); else TURN = (TURN || renderer.xr.getReferenceSpace()).getOffsetReferenceSpace(T);
}
function snapStick() {
  for (const c of KB.controllers) {
    if (isWalkStick(c)) continue;
    const x = stickX(c), armed = snapArmed.get(c) !== false;
    if (armed && Math.abs(x) > 0.75 && Math.abs(stickY(c)) < 0.6) { if (snapTurn(x > 0 ? 1 : -1)) snapArmed.set(c, false); }
    else if (Math.abs(x) < 0.3) snapArmed.set(c, true);
  }
}
const stickY = c => { const gp = c.userData.src && !c.userData.src.hand && c.userData.src.gamepad; return gp && gp.axes.length >= 4 ? gp.axes[3] : 0; };
let padHinted = false;
function teleportStick() {
  if (tp.src && tp.stick) { if (stickY(tp.src) > -0.35) tpRelease(tp.src); return; }
  if (tp.src || App.sticks || !canTeleport()) return;
  for (const c of KB.controllers) {
    const src = c.userData.src; if (!src || src.hand || !src.gamepad) continue;
    if (!padHinted) { padHinted = true; KB.toast(MOVE.mode === 'smooth' ? 'Controllers: walk with the left thumbstick. Flick the right one left or right to turn, push it forward to teleport. The grip button picks up cards and chips. Teleport only: Move on the menu.' : 'Controllers: push a thumbstick forward (or hold the trigger), aim at the floor and let go to teleport. Flick it left or right to turn. The grip button picks up cards and chips.', 9000); }
    if (isWalkStick(c)) continue;
    if (stickY(c) < -0.7) { tp.src = c; tp.stick = true; tp.t0 = performance.now() - 400; tp.ok = false; return; }
  }
}
function teleportAim(dt) {
  if (!tp.src) { snapStick(); smoothWalk(dt || 0.016); }
  teleportStick();
  if (!tp.src) return;
  if (!canTeleport()) { tp.src = null; tp.ok = false; tp.stick = false; tpMark.visible = false; return; }
  if (!tpMark.parent) built.G.add(tpMark);
  tp.ok = false;
  if (performance.now() - tp.t0 > 350) { // held long enough to mean it
    KB.rayFrom(tp.src); const o = KB.raycaster.ray.origin, d = KB.raycaster.ray.direction, floorY = built.G.position.y;
    if (d.y < -0.08) {
      const t = (floorY - o.y) / d.y;
      if (t > 0.3 && t < 14) { tpV.set(o.x + d.x * t, floorY, o.z + d.z * t); built.G.worldToLocal(tpV); if (allowedFloor(tpV.x, tpV.z)) { tp.ok = true; tp.pt.set(tpV.x, 0, tpV.z); } }
    }
  }
  tpMark.visible = tp.ok; if (tp.ok) tpMark.position.set(tp.pt.x, 0.03, tp.pt.z);
}
function away() { return !!spot && App.env === 'garage'; }
function atPitwall() { return spot === PITWALL && App.env === 'garage'; }
// Poker seats: you stand at the rail (headset) or look on from your chair (flat screen).
function seatAt(i, again) {
  if (i == null || i < 0) { // leaving the table: stand just behind the chair you were in, facing the table (not back at the room's origin, which can be out on the pit lane)
    if (spot && spot.seat != null) {
      const f = seatSpot(spot.seat, POKER.rx + CHAIR_R + 0.75, POKER.rz + CHAIR_R + 0.75);
      setSpot(allowedFloor(f.x, f.z) ? { pos: new THREE.Vector3(f.x, 0, f.z), yaw: f.yaw, eye: 1.62, pitch: -0.14, free: true } : null);
    }
    return;
  }
  if (spot && spot.seat === i && !again) return; // already there: keep the same spot, so you aren't moved again
  const f = seatSpot(i, POKER.rx + CHAIR_R - 0.06, POKER.rz + CHAIR_R - 0.06); // your eyes, just ahead of the chair's cushion
  setSpot({ pos: new THREE.Vector3(f.x, 0, f.z), yaw: f.yaw, eye: 1.25, pitch: -0.62, seat: i });
}
function flatCam(camera) { // flat screens: stand on the pitwall, or sit at the poker table, and look around
  if (!built || !built.G.visible || !spot || renderer.xr.isPresenting) return;
  const back = spot.seat != null ? 0.35 : 0; // a little behind your chair, so you see your own cards
  standW.set(spot.pos.x - Math.sin(look.yaw) * back, spot.pos.y + spot.eye, spot.pos.z - Math.cos(look.yaw) * back); built.G.localToWorld(standW);
  camera.position.copy(standW); camera.rotation.set(look.pitch, built.G.rotation.y + look.yaw + (spot.yaw == null ? 0 : Math.PI), 0, 'YXZ');
  if (camera.fov !== look.fov) { camera.fov = look.fov; camera.updateProjectionMatrix(); }
}
function lookBy(dx, dy) { look.yaw += dx * 0.004; look.pitch = Math.max(-1.2, Math.min(1.2, look.pitch + dy * 0.004)); }
function zoomBy(f) { look.fov = Math.max(20, Math.min(90, look.fov * f)); }

/* ---------------- Window to your real room ---------------- */
// The window marks its area in the stencil buffer, and the garage simply isn't drawn there, so your real
// room (passthrough) shows through. It writes no depth, so it can't fight with anything, and it never
// cuts into the table, cars, friends or panels: those are drawn on top as normal.
const SIZES = { S: 1.3, M: 1.9, L: 2.7 };
const holeMat = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false, depthTest: false,
  stencilWrite: true, stencilRef: 1, stencilFunc: THREE.AlwaysStencilFunc, stencilZPass: THREE.ReplaceStencilOp, stencilFail: THREE.ReplaceStencilOp, stencilZFail: THREE.ReplaceStencilOp });
const hole = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), holeMat);
hole.renderOrder = -10; hole.visible = false; scene.add(hole);
const rim = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(-0.5, -0.5, 0), new THREE.Vector3(0.5, -0.5, 0), new THREE.Vector3(0.5, 0.5, 0), new THREE.Vector3(-0.5, 0.5, 0)]),
  new THREE.LineBasicMaterial({ color: 0xe9e6df }));
rim.visible = false; scene.add(rim);
const win = { placed: false, pos: new THREE.Vector3(), quat: new THREE.Quaternion(), dist: 2.5 };
const rayM = new THREE.Matrix4(), rO = new THREE.Vector3(), rD = new THREE.Vector3(), headV = new THREE.Vector3();
function upright(out) { // stand the window up and turn it to face you, like a real window or TV
  headV.copy(KB.xrHead());
  const yaw = Math.atan2(headV.x - out.pos.x, headV.z - out.pos.z);
  out.quat.setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
}
function aimPose(out) { // along the right controller's ray, at the chosen distance; never below the floor
  const ctl = KB.controllers[1] || KB.controllers[0];
  rayM.identity().extractRotation(ctl.matrixWorld);
  rO.setFromMatrixPosition(ctl.matrixWorld); rD.set(0, 0, -1).applyMatrix4(rayM);
  if (rO.lengthSq() === 0) { rO.copy(KB.xrHead()); rD.copy(KB.xrForward()); }
  out.pos.copy(rO).addScaledVector(rD, out.dist);
  out.pos.y = Math.max(sizeOf()[1] / 2 + 0.3, out.pos.y);
  upright(out);
}
function sizeOf() { const w = SIZES[App.ptSize] || SIZES.M; return [w, w * 0.62]; }
function placeWindowDefault() { // straight ahead at eye height, not wherever the controller happens to point
  const h = KB.xrHead(), f = KB.xrForward();
  win.pos.copy(h).addScaledVector(f, win.dist); win.pos.y = Math.max(sizeOf()[1] / 2 + 0.3, h.y - 0.1);
  upright(win); win.placed = true;
}
function startWindowPlacing() { if (!canWindow()) return false; App.placingWindow = true; return true; }
function confirmWindow() { aimPose(win); win.placed = true; App.placingWindow = false; KB.toast('Window placed. Choose “Place window” again to move it.', 4000); }
function aimStick(dt) { // while aiming: right stick up/down moves the window farther or closer
  const session = renderer.xr.getSession(); if (!session) return;
  for (const src of session.inputSources) {
    if (src.handedness !== 'right' || !src.gamepad || src.gamepad.axes.length < 4) continue;
    const ay = src.gamepad.axes[3]; if (Math.abs(ay) > 0.15) win.dist = Math.max(1, Math.min(6, win.dist - ay * dt * 2));
  }
}
const canWindow = () => renderer.xr.isPresenting && App.xrMode === 'immersive-ar';

/* ---------------- Per frame ---------------- */
let built = null, frozenYaw = null, lastAnchor = new THREE.Vector3(1e9, 0, 0);
function shouldShow() {
  if (App.env !== 'garage') return false;
  const driving = window.KBDrive && KBDrive.active;
  if (driving && KBDrive._D.view !== 'rc') return false; // full-size driving has its own world
  if (renderer.xr.isPresenting && (!App.placed || App.placing || App.placingWindow)) return false; // see the real room while placing
  return true;
}
/* ---------------- Music ---------------- */
// Music loops quietly while you're in the garage, fading in and out; never during a race. The desert garage plays
// "Desert Wind" (sfx/garage_music.mp3), the team and casino garages the race track (sfx/garage_race.mp3); changing look
// fades one out and the other in. Its on/off is yours, remembered on this device: the Music button on the menu
// (index.html) and under the room screen (screen.js).
const MUSIC = { desert: 'sfx/garage_music.mp3?v=1', race: 'sfx/garage_race.mp3?v=1' };
const music = { el: null, on: true, cur: 0, tried: 0, VOL: 0.3 };
try { music.on = localStorage.getItem('ps_music') !== 'off'; } catch (e) { }
function musicTick(dt, show) {
  const file = look_ === 'desert' ? MUSIC.desert : MUSIC.race;
  let want = show && music.on && !(window.KBDrive && KBDrive.active);
  if (!want && !music.el) return;
  if (!music.el) { music.el = new Audio(file); music.el.loop = true; music.el.volume = 0; music.file = file; }
  if (music.file !== file) { // the other garage's track: fade this one out first, then swap
    want = false;
    if (music.cur <= 0.001) { music.el.pause(); music.el.src = file; music.file = file; music.tried = 0; }
  }
  music.cur += Math.max(-dt / 1.5, Math.min(dt / 3, (want ? music.VOL : 0) - music.cur)); // in over 3 s, out over 1.5 s
  music.el.volume = Math.max(0, Math.min(1, music.cur));
  const now = performance.now();
  if (want && music.el.paused && now - music.tried > 2000) { music.tried = now; music.el.play().catch(() => { }); } // waits for the first tap if the browser asks for one
  if (!want && music.cur <= 0.001 && !music.el.paused) music.el.pause();
}
const musicCtl = {
  on: () => music.on,
  toggle() { music.on = !music.on; try { localStorage.setItem('ps_music', music.on ? 'on' : 'off'); } catch (e) { } if (music.on && music.el) { music.tried = 0; } }
};
for (const ev of ['pointerdown', 'keydown']) addEventListener(ev, () => { if (music.el && music.el.paused && music.on) music.tried = 0; });

function frame(dt) {
  const show = shouldShow();
  musicTick(dt, show);
  if (KB.hideCircuitModel) KB.hideCircuitModel(show && look_ === 'desert' && !(window.KBDrive && KBDrive.active));
  if (show && !built) { built = build(); scene.add(built.G); setLook(look_); }
  const xr = renderer.xr.isPresenting;
  if (built) {
    built.G.visible = show;
    unstick(dt, show);
    if (show && look_ === 'desert') { // the desert look, held every frame: Spa's pit building hidden, the sky on
      const spa = built.G.getObjectByName('spa'); if (spa && spa.visible) spa.visible = false;
      built.sky.visible = true; built.sky.layers.enable(0); built.sky.frustumCulled = false;
    }
    if (show) {
      if (xr) {
        if (!lastAnchor.equals(App.anchor)) { lastAnchor.copy(App.anchor); frozenYaw = App.tableYaw; } // turning the table doesn't turn the room
        const ry = (frozenYaw ?? App.tableYaw) + (App.garageTurn || 0), T = tableAt(), off = _tOff.set(T.x, 0, T.z).applyAxisAngle(_yAx, ry);
        built.G.position.set(App.anchor.x - off.x, 0, App.anchor.z - off.z); // the room placed so its circuit table is your table
        built.G.rotation.y = ry;
      } else {
        const ry = App.garageTurn || 0, T = tableAt(), off = _tOff.set(T.x, 0, T.z).applyAxisAngle(_yAx, ry);
        built.G.position.set(-off.x, -0.78, -off.z); built.G.rotation.y = ry;
        if (!spot && KB.orbit.dist > 3.6) KB.orbit.dist = 3.6; // keep the camera inside the garage
      }
      // stand under the circuit model, sized to it
      const k = 1.1 * (xr ? App.tableScale : 1) * 0.97, topY = xr ? App.anchor.y : 0.75, tr = App.track;
      const wx = tr ? k * (tr.w / tr.extent + 0.1) : k, wz = tr ? k * (tr.d / tr.extent + 0.1) : k;
      built.top.scale.set(wx, 0.05, wz); built.top.position.y = topY - 0.003 - 0.025;
      built.edge.scale.set(wx * 0.92, Math.max(0.05, topY - 0.05), wz * 0.92); built.edge.position.y = (topY - 0.05) / 2;
      built.plinth.rotation.y = App.tableYaw - built.G.rotation.y; // follows the table when you turn it
      { const T = tableAt(); built.plinth.position.set(T.x, 0, T.z); }
      drawScreens(dt);
      updateTraffic(dt);
      renderCams(dt, atPitwall());
    }
    teleportAim(dt);
    updateSeats(dt);
    updateCar(dt);
    updateRaceBar(); updateNewsBoard();
    syncTeleport(show);
  }
  // passthrough window
  const [w, h] = sizeOf();
  if (App.placingWindow && canWindow()) {
    aimStick(dt); aimPose(win); rim.visible = true; hole.visible = false;
    rim.position.copy(win.pos); rim.quaternion.copy(win.quat); rim.scale.set(w, h, 1);
  } else {
    rim.visible = false;
    const want = show && xr && App.ptWindow && canWindow();
    if (want && !win.placed) placeWindowDefault();
    hole.visible = want;
    if (want) { hole.position.copy(win.pos); hole.quaternion.copy(win.quat); hole.scale.set(w, h, 1); }
  }
  if (!xr && App.placingWindow) App.placingWindow = false;
}
function sessionEnded() { TURN = null; win.placed = false; frozenYaw = null; lastAnchor.set(1e9, 0, 0); App.placingWindow = false; OFF = null; BASE = null; offFor = null; settle = 0; }

const _wq = new THREE.Quaternion(), _wy = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2);
// puts an object (the headset menu) on the garage wall, facing into the garage; false if there's no garage yet
function wallMenuPose(o) {
  if (!built) return false;
  built.G.updateMatrixWorld();
  o.position.set(WALL.x - 0.01, WALL.menuY, WALL.menuZ).applyMatrix4(built.G.matrixWorld);
  built.G.getWorldQuaternion(_wq); o.quaternion.copy(_wq).multiply(_wy); o.scale.setScalar(WALL.menuScale);
  return true;
}
// for the debug panel: what the desert garage's sky and Spa are doing
function skyInfo() {
  if (!built) return 'garage not built';
  const spa = built.G.getObjectByName('spa'), d = desert.g && desert.g.group.getObjectByName('desert-sky');
  return `garage sky ${built.sky.visible ? 'on' : 'OFF'} (in ${built.sky.parent === built.G ? 'garage' : 'elsewhere'}), desert sky ${d ? (d.visible ? 'on' : 'OFF') : 'none'}, Spa ${spa ? (spa.visible ? 'SHOWN' : 'hidden') : 'not loaded'}, far ${KB.camera.far}`;
}
window.KBGarage = { frame, music: musicCtl, skyInfo, wallMenuPose, carGetIn, look: () => look_, startWindowPlacing, confirmWindow, canWindow, sessionEnded, setTeamColor, setAway, away, atPitwall, flatCam, lookBy, zoomBy, build: GARAGE_BUILD,
  recenterCar: () => { if (!inCar()) return; setSpot(seatSpotInCar()); if (built) built.carUI.anchor = null; },
  carDbg: () => { if (!built) return 'not built'; const P = built.carUI.panel, h = KB.xrHead(); return `in car ${inCar()} · shown ${carShown()} · panel ${P.visible ? 'on' : 'off'} in scene ${!!P.parent} · ${P.position.distanceTo(h).toFixed(2)} m from you`; },
  setLook, look: () => look_, seatAt, carSelect: carPanelSelect, uiSelect, inCar, getOutOfCar, seated: () => spot && spot.seat != null ? spot.seat : -1,
  pokerAnchor: () => built && built.casino.anchor, pokerGeo: POKER, chairR: CHAIR_R, seatSpot, stencil: outsideWindow,
  snapTurn, moveMode: () => MOVE.mode, setMove, roaming: () => !!(spot && spot.free && App.env === 'garage'), pickSeat, group: () => built && built.G, setLift, lift: () => lift, fitHeight, hoverSeat: () => (seatsShown() ? hoverSeat : -1),
  _dbg: () => ({ TR, built, SCR, OFF, look, spot, tp, tpMark }) };
})();
