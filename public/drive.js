// Pitside drive mode. Loaded on demand by index.html, so the viewer stays light.
// Race on the loaded circuit: time trial, the real field's fastest laps as ghosts,
// computer rivals, or friends online with a room code. Works on iPad and in the Quest 3 headset.
(function () {
'use strict';

/* =====================================================================
   Simulation (no page or DOM access, so it can be tested on its own)
   ===================================================================== */
function makeSim(THREE) {
  const HW = 7, KERB = 8.6, LIMIT = 9.5, WALL = 40, WHEELBASE = 3.6, VTOP = 93;
  const PH = {
    eng: v => Math.min(11, 950 / Math.max(v, 4)),     // engine push, m/s²
    drag: v => 0.00115 * v * v + 0.12,                 // air and rolling drag
    brk: v => 16 + 0.0032 * v * v,                     // braking, grows with downforce
    lat: v => 14 + 0.0042 * v * v,                     // cornering grip, grows with downforce
    steerMax: v => 0.38 / (1 + v / 18)                 // front wheel angle, smaller at speed
  };
  const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
  // Rival levels. pace: share of the planned speed. err: how much too fast it can arrive at a corner (and run wide).
  // wob: metres it wanders off its line. agg: follows close and pulls out to pass; otherwise it hangs back and waits.
  const AI_LV = {
    beginner: { pace: 0.92,  err: 0.12, wob: 1.2, agg: false, wide: 11 },
    amateur:  { pace: 0.9,   err: 0.03, wob: 0.35, agg: true, wide: 9 },
    pro:      { pace: 1.0,   err: 0.015, wob: 0.15, agg: true, wide: 7.6 }
  };
  // the desert rally's vehicles (rally.js) bring their own handling: no downforce, their own top speed and wheelbase
  const phOf = c => (c && c.vk) || PH, wbOf = c => (c && c.vk && c.vk.wb) || WHEELBASE;
  const wrapA = a => { a = (a + Math.PI) % (2 * Math.PI); if (a < 0) a += 2 * Math.PI; return a - Math.PI; };
  const wrapD = (d, L) => { d = ((d % L) + L) % L; return d > L / 2 ? d - L : d; };
  const tmp = new THREE.Vector3(), tmp2 = new THREE.Vector3(), tan = new THREE.Vector3();

  // a car's height: the circuit model's road right under it when there is one (index.html), else the line's height
  function carY(tr, c, s) { // the model's ground right here; on a road passing under another (a crossover), the lap's own height
    if (tr.open && tr.hAt) return tr.hAt(c.x, c.z); // open country (the desert): always the ground under the car
    const h = tr.hAt ? tr.hAt(c.x, c.z) : null, t = trackY(tr, s); if (h == null) return t;
    // only on the stretch that runs under a bridge (index.html tr.under) does the lap's own height win, and there as
    // soon as the ground reads a metre above it (the bridge's edge blends in gradually: the cars bounced under it);
    // everywhere else, and off the road (a bank beside it), the ground under the car
    const u = tr.under, i = u ? Math.floor((((s % tr.length) + tr.length) % tr.length) / tr.length * tr.N) % tr.N : 0;
    return u && u[i] && h - t > 1 && Math.abs(c.lat || 0) <= 9 ? t : h;
  }
  function trackY(tr, s) {
    const seg = tr.length / tr.N, f = ((s % tr.length) + tr.length) % tr.length / seg;
    const i = Math.floor(f) % tr.N, j = (i + 1) % tr.N, u = f - Math.floor(f);
    return tr.pts[i].y * (1 - u) + tr.pts[j].y * u;
  }
  function poseAt(tr, s, lat, out) { // world position on the track at distance s, lat metres to the left
    const i = tr.at(s / tr.length, out, tan);
    // sideways along the smooth direction here, not the outline point's own (that one jumps at each point, so a car off the
    // centre line used to hop sideways a little every few metres)
    let nx = tan.z, nz = -tan.x; const nl = Math.hypot(nx, nz) || 1; nx /= nl; nz /= nl;
    if (nx * tr.nrm[i].x + nz * tr.nrm[i].z < 0) { nx = -nx; nz = -nz; }
    out.x += nx * lat; out.z += nz * lat;
    return { i, yaw: Math.atan2(tan.x, tan.z) };
  }

  // The speed a driver would actually plan, for the computer cars and the corner boards. The point-by-point limit above
  // follows every wobble of the GPS outline, so on a 'straight' it dips and recovers every few hundred metres and the
  // cars followed it, surging back and forth. This keeps only the real corners: smooth out the wobble, ignore any dip of
  // less than about 20 km/h, then brake steadily into each corner's slowest point (the apex) and accelerate out of it.
  function planSpeeds(vmax, N, seg, kap, ph) {
    ph = ph || PH; const TOP = ph.top || VTOP, WB = ph.wb || WHEELBASE;
    // also slow enough for the front wheels to make the turn (they turn less at speed): a hairpin is steering-limited
    const vs = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      let lo = 5, hi = TOP; for (let n = 0; n < 18; n++) { const mid = (lo + hi) / 2; if (kap[i] * WB / Math.tan(ph.steerMax(mid) * 0.8) <= 1) lo = mid; else hi = mid; }
      vs[i] = Math.min(vmax[i], lo);
    }
    const r = Math.max(2, Math.round(32 / seg)), m = new Float32Array(N), v = new Float32Array(N);
    for (let i = 0; i < N; i++) { let a = Infinity; for (let k = -r; k <= r; k++) a = Math.min(a, vs[(i + k + N) % N]); m[i] = a; }
    const w = Math.max(3, Math.round(48 / seg));
    for (let i = 0; i < N; i++) { let a = 0; for (let k = -w; k <= w; k++) a += m[(i + k + N) % N]; v[i] = a / (2 * w + 1); }
    // apexes: slowest point within 120 m either side, and at least 5.5 m/s slower than the fastest point 300 m before and after
    const win = Math.round(120 / seg), far = Math.round(300 / seg), apex = [];
    for (let i = 0; i < N; i++) {
      let isMin = true; for (let k = 1; k <= win && isMin; k++) if (v[(i + k) % N] < v[i] || v[(i - k + N) % N] < v[i] - 1e-6) isMin = false;
      if (!isMin) continue;
      let before = 0, after = 0; for (let k = 1; k <= far; k++) { before = Math.max(before, v[(i - k + N) % N]); after = Math.max(after, v[(i + k) % N]); }
      if (Math.min(before, after) - v[i] >= 5.5) apex.push(i);
    }
    const out = new Float32Array(N).fill(TOP);
    for (const i of apex) out[i] = v[i];
    for (let k = 2 * N; k > 0; k--) { // brake into each apex a little under the car's best, so it looks committed but smooth
      const i = k % N, j = (k + 1) % N, lim = Math.sqrt(out[j] * out[j] + 2 * ph.brk(out[j]) * 0.7 * seg);
      if (out[i] > lim) out[i] = lim;
    }
    for (let k = 0; k < 2 * N; k++) { // and power out of it
      const i = k % N, j = (k + 1) % N, lim = Math.sqrt(out[i] * out[i] + 2 * Math.max(0.4, ph.eng(out[i]) - ph.drag(out[i])) * 0.9 * seg);
      if (out[j] > lim) out[j] = lim;
    }
    return out;
  }

  // Speed the circuit allows at each point, and a racing line that cuts to the inside of corners.
  // Where a computer car may put its middle, on a circuit whose road edges are known (index.html tr.edge): a car's half
  // width and a bit in from each edge, the edges evened out along the lap so it never has to jump sideways.
  function roadBand(tr) {
    const N = tr.N, E = tr.edge, seg = tr.length / N, IN = 1.25, k1 = Math.max(1, Math.round(5 / seg)), k2 = Math.max(1, Math.round(14 / seg)), lo = new Float32Array(N), hi = new Float32Array(N), a = new Float32Array(N), b = new Float32Array(N);
    for (let i = 0; i < N; i++) { let l = -99, h = 99; for (let k = -k1; k <= k1; k++) { const j = (i + k + N) % N; l = Math.max(l, E.lo[j]); h = Math.min(h, E.hi[j]); } l += IN; h -= IN; if (l > h - 0.4) { const m = (l + h) / 2; l = m - 0.2; h = m + 0.2; } a[i] = l; b[i] = h; }
    for (let i = 0; i < N; i++) { let l = 0, h = 0; for (let k = -k2; k <= k2; k++) { const j = (i + k + N) % N; l += a[j]; h += b[j]; } lo[i] = l / (2 * k2 + 1); hi[i] = h / (2 * k2 + 1); }
    return { lo, hi };
  }
  // The racing line inside that: the smoothest way round, as offsets from the lap's line, and how tightly it turns.
  function roadLine(tr, B, line) {
    const N = tr.N, seg = tr.length / N, L = Float32Array.from(line, (v, i) => clamp(v + (B.lo[i] + B.hi[i]) / 2, B.lo[i], B.hi[i])), X = i => tr.pts[i].x + tr.nrm[i].x * L[i], Z = i => tr.pts[i].z + tr.nrm[i].z * L[i];
    for (let it = 0; it < 400; it++) for (let i = 0; i < N; i++) {
      const p = (i - 1 + N) % N, q = (i + 1) % N, pp = (i - 2 + N) % N, qq = (i + 2) % N;
      const tx = it < 200 ? (X(p) + X(q)) / 2 : (4 * (X(p) + X(q)) - X(pp) - X(qq)) / 6, tz = it < 200 ? (Z(p) + Z(q)) / 2 : (4 * (Z(p) + Z(q)) - Z(pp) - Z(qq)) / 6;
      L[i] = clamp(L[i] + 0.6 * ((tx - X(i)) * tr.nrm[i].x + (tz - Z(i)) * tr.nrm[i].z), B.lo[i], B.hi[i]);
    }
    const kap = new Float32Array(N), w = Math.max(1, Math.round(7 / seg));
    for (let i = 0; i < N; i++) { const a = (i - w + N) % N, b = (i + w) % N, h1 = Math.atan2(X(i) - X(a), Z(i) - Z(a)), h2 = Math.atan2(X(b) - X(i), Z(b) - Z(i)), d = Math.hypot(X(b) - X(i), Z(b) - Z(i)) + Math.hypot(X(i) - X(a), Z(i) - Z(a)); kap[i] = Math.abs(wrapA(h2 - h1)) / Math.max(1, d / 2); }
    return { line: L, kap };
  }
  function buildProfile(tr, ph) {
    ph = ph || PH; const TOP = ph.top || VTOP;
    const N = tr.N, seg = tr.length / N, raw = new Float32Array(N), kap = new Float32Array(N);
    for (let i = 0; i < N; i++) { // turn angle over ±1 point (about 16 m), so short tight corners aren't averaged away
      const a = tr.tan[(i - 1 + N) % N], b = tr.tan[(i + 1) % N];
      raw[i] = Math.abs(Math.atan2(a.z * b.x - a.x * b.z, a.x * b.x + a.z * b.z)) / (2 * seg);
    }
    for (let i = 0; i < N; i++) { let m = 0; for (let k = -2; k <= 2; k++) m = Math.max(m, raw[(i + k + N) % N]); kap[i] = m; } // tightest nearby
    const line0 = new Float32Array(N), line = new Float32Array(N); // the line it drives, metres to the left of the lap's line
    for (let i = 0; i < N; i++) line0[i] = Math.sign(tr.curv[i]) * Math.min(4.5, kap[i] * 300);
    for (let i = 0; i < N; i++) { let s = 0; for (let k = -12; k <= 12; k++) s += line0[(i + k + N) % N]; line[i] = s / 25; }
    const band = tr.edge && !tr.open ? roadBand(tr) : null;
    if (band) { // the road's real edges are known: a line that stays on it, and speeds for the turns that line really makes
      const r = roadLine(tr, band, line); line.set(r.line);
      for (let i = 0; i < N; i++) { let m = 0; for (let k = -2; k <= 2; k++) m = Math.max(m, r.kap[(i + k + N) % N]); kap[i] = m; }
    }
    const vmax = new Float32Array(N);
    // (the race cars' grip grows with downforce; a rally vehicle's on sand doesn't: v = sqrt(grip / curvature))
    for (let i = 0; i < N; i++) vmax[i] = ph === PH ? (kap[i] > 0.0043 ? Math.min(VTOP, Math.sqrt(14 / (kap[i] - 0.0042))) : VTOP) : Math.min(TOP, Math.sqrt(ph.lat(0) * 0.9 / Math.max(1e-5, kap[i])));
    for (let k = 2 * N; k > 0; k--) {
      const i = k % N, j = (k + 1) % N, lim = Math.sqrt(vmax[j] * vmax[j] + 2 * ph.brk(vmax[j]) * 0.9 * seg);
      if (vmax[i] > lim) vmax[i] = lim;
    }
    for (let k = 0; k < 2 * N; k++) {
      const i = k % N, j = (k + 1) % N, lim = Math.sqrt(vmax[i] * vmax[i] + 2 * Math.max(0.4, ph.eng(vmax[i]) - ph.drag(vmax[i])) * seg);
      if (vmax[j] > lim) vmax[j] = lim;
    }
    return { vmax, line, band, seg, kap, vplan: planSpeeds(vmax, N, seg, kap, ph) };
  }
  const profIdx = (P, tr, s) => Math.floor((((s % tr.length) + tr.length) % tr.length) / P.seg) % tr.N;

  function newCar(tr, s, lat, speed) {
    const p = new THREE.Vector3(), pose = poseAt(tr, s, lat, p);
    // face the way the lap runs here (over 40 m), not just the outline's local direction, which a kink can flip
    const a = new THREE.Vector3(), b = new THREE.Vector3(); tr.at((((s - 20) % tr.length) + tr.length) % tr.length / tr.length, a); tr.at((((s + 20) % tr.length) + tr.length) % tr.length / tr.length, b);
    const cy = Math.atan2(b.x - a.x, b.z - a.z); if (Math.cos(cy - pose.yaw) < 0) pose.yaw = cy;
    // open country (the desert): on the sand, not on the route's line
    return {
      x: p.x, z: p.z, y: tr.open && tr.hAt ? tr.hAt(p.x, p.z) : p.y, h: pose.yaw, v: speed || 0, steer: 0, yawRate: 0, latAcc: 0, slide: 0,
      hint: pose.i, prevS: ((s % tr.length) + tr.length) % tr.length, dist: s, lat, surf: 1, offT: 0, invalid: false
    };
  }

  // One physics step for a driven car. Steer +1 is right. Heading h: forward is (sin h, 0, cos h).
  function stepCar(c, inp, dt, tr) {
    const pr = tr.project(tmp.set(c.x, 0, c.z), c.hint); c.hint = pr.i;
    const off = Math.abs(pr.lat), PH = phOf(c), WHEELBASE = wbOf(c), open = !!tr.open;
    c.lat = pr.lat;
    // pit stops (when the race has them): in the pit lane, or on the way into it
    const pit = c.pitOn && !open ? tr.pit : null;
    if (pit) pitTrack(c, pit, tr, pr);
    const inPit = !!(pit && c.inPit), pitZone = c.pitZone = inPit || !!(pit && c.pitNear);
    c.tyreG = c.pitOn ? 1 - TYRE_LOSS * Math.min(1, c.wear || 0) : 1;
    if (open && c.air) inp = { steer: 0, throttle: 0, brake: 0 }; // in the air: the wheels have nothing to push on
    // gravel traps and sand (from the map and the satellite photo, index.html KBGravel): less grip than grass and it drags hard
    const gravel = !open && off > KERB && !!(window.KBGravel && window.KBGravel(c.x, c.z));
    c.surf = open || inPit ? 1 : off <= HW ? 1 : off <= KERB ? 0.92 : gravel ? 0.38 : 0.5; // the desert: sand everywhere, and the vehicles' grip is for sand
    c.gravel = gravel && !inPit;
    c.surf *= c.tyreG; // worn tyres grip less
    const grass = c.surf < 0.6, v = c.v, av = Math.abs(v);
    let a = 0, spin = 0, lock = 0;
    // Optional tyre limits (Wheelspin and lock-ups): the tyres share their grip between cornering and driving or braking.
    // Too much throttle for the rear tyres spins them (less push, the rear steps out); too much brake for the grip
    // left locks the fronts (less braking, and the car won't turn until you ease off).
    const latUse = Math.abs(c.yawRate || 0) * av, G = PH.lat(av) * c.surf;
    if (inp.throttle > 0) {
      let push = PH.eng(av) * inp.throttle * (grass ? 0.6 : 1); // also stops a car rolling backwards
      if (c.slip && v >= 0) {
        const avail = Math.sqrt(Math.max(0, G * G - latUse * latUse)) * 0.62; // the rear tyres' share
        if (push > avail) { spin = clamp((push - avail) / 4, 0, 1); push = avail * 0.85 + (push - avail) * 0.15; }
      }
      a += push;
    }
    if (inp.brake > 0) {
      if (v > 0.3) {
        let b = PH.brk(av) * inp.brake * (grass ? 0.55 : 1) * (c.tyreG || 1);
        if (c.slip) {
          const Gb = PH.brk(av) * c.surf * (0.93 + Math.min(0.1, av / 600)), avail = Math.sqrt(Math.max(0, Gb * Gb - latUse * latUse * 0.8));
          if (b > avail) { lock = clamp((b - avail) / 3 + 0.4, 0, 1); b = avail * 0.8; }
        }
        a -= b;
      }
      else if (inp.throttle < 0.05) a -= 5 * inp.brake; // reverse at walking pace
    }
    c.spin = (c.spin || 0) + (spin - (c.spin || 0)) * Math.min(1, dt * 10); c.lock = (c.lock || 0) + (lock - (c.lock || 0)) * Math.min(1, dt * 12);
    if (open && tr.hAt && !c.air) { // up and down the dunes: gravity along the way the car points slows it climbing and speeds it down
      const fx = Math.sin(c.h), fz = Math.cos(c.h), g = (tr.hAt(c.x + fx * 1.5, c.z + fz * 1.5) - tr.hAt(c.x - fx * 1.5, c.z - fz * 1.5)) / 3;
      a -= (tr.g || 9.81) * g / Math.sqrt(1 + g * g) * 0.85;
    }
    a -= Math.sign(v) * (PH.drag(av) + (gravel ? 7 + 0.012 * v * v : grass ? 2.5 + 0.004 * v * v : 0));
    let nv = v + a * dt;
    if (v > 0.3 && nv < 0) nv = 0;
    if (v >= 0 && nv < 0 && !(inp.brake > 0)) nv = 0;
    if (v <= 0 && nv > 0 && !(inp.throttle > 0)) nv = 0;
    c.v = clamp(nv, -8, 100);
    if (inPit) pitSpeed(c, pit, dt);
    c.steer += (clamp(inp.steer, -1, 1) - c.steer) * Math.min(1, dt * 10);
    const delta = c.steer * PH.steerMax(Math.abs(c.v)) * (1 - 0.75 * (c.lock || 0)); // locked fronts barely steer
    c.wheelA = -delta; // shown on the car: the front wheels turn by this much (the car's heading turns the same way: h -= r)
    let r = c.v * Math.tan(delta) / WHEELBASE;
    // power oversteer: the rear steps out the way you're turning, in step with how far you're turning. Wheel held straight
    // (under about 4% lock, a hand's natural wobble) a spinning rear only costs drive: the car keeps going straight
    if (c.spin > 0.05) r += Math.sign(c.steer) * clamp((Math.abs(c.steer) - 0.04) / 0.3, 0, 1) * c.spin * 0.5 * Math.min(1, av / 15);
    const rMax = PH.lat(Math.abs(c.v)) * c.surf / Math.max(Math.abs(c.v), 1) * (1 + (c.spin || 0) * 0.6 * clamp(Math.abs(c.steer) / 0.3, 0, 1)); // a spinning rear lets the car rotate past the grip (when you're turning)
    if (Math.abs(r) > rMax) {
      c.v -= Math.sign(c.v) * Math.min(Math.abs(c.v), (Math.abs(r) - rMax) * Math.abs(c.v) * 0.35 * dt);
      r = Math.sign(r) * rMax; c.slide = Math.min(1, c.slide + dt * 4);
    } else c.slide = Math.max(0, c.slide - dt * 3);
    c.h = wrapA(c.h - r * dt);
    c.yawRate = r; c.latAcc = r * c.v;
    c.x += Math.sin(c.h) * c.v * dt; c.z += Math.cos(c.h) * c.v * dt;
    if (open && tr.blocks) bump(c, tr.blocks);
    // the circuit model's own walls where it has them (index.html loadCircuitModel), else an invisible barrier at the edge
    // of the run-off; the car's body is about a metre either side of its centre
    const wall = open || pitZone || c.onBand ? Infinity : tr.walls ? (pr.lat > 0 ? tr.walls.L[pr.i] : tr.walls.R[pr.i]) - 1 : WALL;
    if (off > wall) { // bounce back off it
      const n = tr.nrm[pr.i], sg = Math.sign(pr.lat), ex = off - wall + (tr.walls ? 0.3 : 0);
      c.x -= n.x * sg * ex; c.z -= n.z * sg * ex;
      const ty = Math.atan2(tr.tan[pr.i].x, tr.tan[pr.i].z);
      c.h = wrapA(c.h + wrapA(ty - c.h) * 0.5); c.v *= 0.6; c.wallHit = { s: pr.s, lat: pr.lat, wall, t: Date.now() };
    }
    if (off > LIMIT && !open && !pitZone) { c.offT += dt; if (c.offT > 0.25) c.invalid = true; } else c.offT = 0;
    // lost off the track (stuck on a bank, wedged, far out on the run-off): after 4 s slow and well wide, put the car back
    // on the line where it left, pointing along it. In the desert, anywhere is fair however far from the route (finding
    // your way back is part of the rally): only when dug in (full throttle, going nowhere) for 6 s.
    if (pitZone) c.lostT = 0;
    else if (open ? (inp.throttle > 0.5 && Math.abs(c.v) < 1.5 && !c.remote) : (off > 15 && Math.abs(c.v) < 4)) c.lostT = (c.lostT || 0) + dt; else c.lostT = 0;
    if (c.lostT > (open ? 6 : 4)) {
      const p = tr.pts[pr.i]; c.x = p.x; c.z = p.z; c.h = Math.atan2(tr.tan[pr.i].x, tr.tan[pr.i].z); c.v = 0; c.lostT = 0;
      KBLog(`back on the track at ${Math.round(pr.s)} m`);
    }
    // in the pit lane the car's place on the lap goes evenly from where the lane leaves the track to where it rejoins
    const sNow = inPit && c.inPit ? (((pit.sIn + c.pitA / pit.len * pit.span) % tr.length) + tr.length) % tr.length : pr.s;
    if (inPit) c.lat = pit.side * 50; // well away from the cars on the track, so they don't steer round it
    let ds = wrapD(sNow - c.prevS, tr.length);
    if (Math.abs(ds) > 80) ds = 0;
    c.dist += ds; c.prevS = sNow;
    if (c.pitOn) c.wear = (c.wear || 0) + Math.abs(ds) / (c.wearDist || 1e9);
    if (open && tr.hAt) flyAndLand(c, dt, tr); else c.y = inPit && tr.hAt ? (tr.hAt(c.x, c.z) ?? carY(tr, c, sNow)) : carY(tr, c, sNow);
    c.roll = (c.roll || 0) + c.v * dt; // distance the wheels have turned through
  }
  // Pit stops. tr.pit (pitlane.js): the lane's points every 2 m (pts, cum), where it is on the lap (sIn, span), which side
  // (side), the speed limit stretch (laneFrom-laneTo) and the boxes (box). A car goes in by driving into the lane past the
  // white line (a computer car that wants to pit, as soon as it is on the lane); on the limited stretch it is held to
  // 80 km/h; stopping at its box holds it for the tyre change (fresh tyres: wear back to 0). Out at the lane's end, or
  // by leaving the lane.
  const TYRE_LOSS = 0.14, PIT_V = 22.2, BOX_T = 2.6;
  function pitTrack(c, pit, tr, pr) {
    const P = pit.pts, n = P.length;
    if (!c.inPit) {
      const dIn = wrapD(pr.s - pit.sIn, tr.length);
      c.pitNear = dIn > -30 && dIn < pit.laneFrom + 40 && Math.sign(pr.lat) === pit.side && Math.abs(pr.lat) > HW - 1;
      if (!(dIn > -30 && dIn < pit.laneFrom + 40)) return;
      let bj = -1, bd = 1e9;
      for (let j = 0; j < n && pit.cum[j] <= pit.laneFrom + 40; j++) { const d = (P[j].x - c.x) ** 2 + (P[j].z - c.z) ** 2; if (d < bd) { bd = d; bj = j; } }
      if (bj >= 0 && bd < 16 && (c.wantPit || pit.dl[bj] > HW + 1)) { c.inPit = true; c.pitJ = bj; c.pitA = pit.cum[bj]; c.boxT = 0; c.boxed = false; c.pitNear = false; c.pitEvt = 'in'; }
      return;
    }
    let bj = c.pitJ, bd = 1e9;
    for (let k = Math.max(0, c.pitJ - 6); k < Math.min(n, c.pitJ + 14); k++) { const d = (P[k].x - c.x) ** 2 + (P[k].z - c.z) ** 2; if (d < bd) { bd = d; bj = k; } }
    c.pitJ = bj;
    const k2 = Math.min(n - 1, bj + 1), k1 = k2 - 1, sx = P[k2].x - P[k1].x, sz = P[k2].z - P[k1].z, sl = Math.hypot(sx, sz) || 1;
    c.pitA = clamp(pit.cum[k1] + ((c.x - P[k1].x) * sx + (c.z - P[k1].z) * sz) / sl, 0, pit.len);
    if (Math.sqrt(bd) > 12 || c.pitA >= pit.len - 2) { c.inPit = false; c.pitNear = false; c.pitEvt = c.boxed ? 'out' : 'through'; }
  }
  function pitSpeed(c, pit, dt) {
    if (c.pitA > pit.laneFrom - 5 && c.pitA < pit.laneTo && c.v > PIT_V) c.v = Math.max(PIT_V, c.v - 14 * dt); // the limiter
    if (!c.boxed && Math.abs(c.pitA - (c.boxA ?? pit.box)) < 8 && Math.abs(c.v) < 1.5) { // stopped at the box: the crew changes the tyres
      c.boxT = (c.boxT || 0) + dt; c.v = 0;
      if (c.boxT >= BOX_T) { c.boxed = true; c.pitDone = true; c.wantPit = false; c.wear = 0; c.pitEvt = 'tyres'; }
    }
    else if (c.boxT > 0 && !c.boxed) c.v = 0; // held still until the change is done
  }
  function pitPoint(pit, a, out) {
    a = clamp(a, 0, pit.len); const cum = pit.cum; let lo = 0, hi = cum.length - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (cum[m] <= a) lo = m; else hi = m; }
    const u = (a - cum[lo]) / ((cum[hi] - cum[lo]) || 1); out.x = pit.pts[lo].x + (pit.pts[hi].x - pit.pts[lo].x) * u; out.z = pit.pts[lo].z + (pit.pts[hi].z - pit.pts[lo].z) * u; return out;
  }
  // The desert's solid things (rally.js layout): fort walls and towers, palm trunks, camels, the oasis rocks. Hitting one
  // pushes the vehicle back out of it and costs it half its speed; the vehicle counts as a circle about a metre and a bit
  // round its centre (sliding along a wall still works).
  function bump(c, B) {
    const rad = 1.2;
    for (const b of B) {
      let dx = c.x - b.x, dz = c.z - b.z;
      if (b.r != null) {
        const d = Math.hypot(dx, dz), rr = b.r + rad; if (d >= rr || d < 1e-6) continue;
        c.x = b.x + dx / d * rr; c.z = b.z + dz / d * rr;
      } else {
        if (Math.abs(dx) > b.hx + b.hz + 4 || Math.abs(dz) > b.hx + b.hz + 4) continue;
        let lx = dx * b.c - dz * b.s, lz = dx * b.s + dz * b.c; const ex = b.hx + rad - Math.abs(lx), ez = b.hz + rad - Math.abs(lz);
        if (ex <= 0 || ez <= 0) continue;
        if (ex < ez) lx = Math.sign(lx || 1) * (b.hx + rad); else lz = Math.sign(lz || 1) * (b.hz + rad);
        c.x = b.x + lx * b.c + lz * b.s; c.z = b.z - lx * b.s + lz * b.c;
      }
      if (!c.bumpT || Date.now() - c.bumpT > 300) { c.v *= 0.5; c.wallHit = { s: c.prevS, lat: 0, wall: 0, t: Date.now() }; }
      c.bumpT = Date.now();
    }
  }
  // Open country (the desert): the vehicle has its own height and climb rate. On the ground it rides the sand; over a crest
  // that drops away faster than gravity can pull it down, it flies until it lands. Landing (and every bump) loads the
  // suspension: the body dips on its springs and settles back.
  function flyAndLand(c, dt, tr) {
    const g = tr.hAt(c.x, c.z);
    if (c.gy == null || c.y == null || Math.abs(c.y - g) > 30) { c.y = g; c.vy = 0; c.gy = g; c.air = false; c.sus = 0; c.susV = 0; return; }
    const gv = Math.max(-40, Math.min(40, (g - c.gy) / dt)); c.gy = g; // how fast the sand under the car rises or falls
    c.vy -= (tr.g || 9.81) * dt; c.y += c.vy * dt; // tr.g: the stage's gravity (the Gravity setting, 1 to 5)
    if (c.y > g && !c.lift) { c.lift = true; if (c.vy > 0) c.vy *= 0.55; } // leaving the sand: the springs soak up some of the kick
    if (c.y <= g) { // on the sand (or landing on it)
      c.lift = false;
      const hit = c.vy - gv; // how hard it meets the ground (negative: coming down on it)
      if (c.air && hit < -2) { c.susV += hit * 0.55; c.landed = hit; }
      else if (hit < 0) c.susV += hit * 0.12; // bumps
      c.y = g; c.vy = gv; c.air = false; c.airT = 0;
    } else if (c.y > g + 0.25) { c.air = true; c.airT = (c.airT || 0) + dt; }
    // the springs: stiff, well damped, travel limited
    c.susV += (-60 * c.sus - 9 * c.susV) * dt; c.sus += c.susV * dt;
    if (c.sus < -0.32) { c.sus = -0.32; c.susV = Math.max(0, c.susV); } if (c.sus > 0.12) { c.sus = 0.12; c.susV = Math.min(0, c.susV); }
  }

  // Computer rivals, the way a racing game does it: each one is a real car on the same physics as yours (engine, brakes,
  // grip, drag), driven by a simple driver. The driver looks ahead, steers towards its line, and works the throttle and
  // brake to hit the speed it planned for each corner. Speed comes only from the physics, so it can't jump or surge.
  const aimT = new THREE.Vector3();
  function stepAI(ai, dt, tr, P, others) {
    P = ai.prof || P; const PH = phOf(ai), WHEELBASE = wbOf(ai), VTOP = PH.top || 93;
    const L = tr.length, i = profIdx(P, tr, ai.dist), VP = P.vplan || P.vmax;
    // speed it wants: the plan a little ahead (so it brakes in time), scaled by skill
    const sa = ai.dist + Math.max(0, ai.v) * 0.35, ia = profIdx(P, tr, sa), sw = (((sa % L) + L) % L) / P.seg, fr = sw - Math.floor(sw), j = (ia + 1) % tr.N;
    // on the road (P.band: how far left and right its middle may go): running wide, it lifts until it's back in
    const band = P.band, inB = (v, k, m = 0) => band ? clamp(v, band.lo[k] - m, band.hi[k] + m) : v;
    const over = band ? Math.max(band.lo[i] - ai.lat, ai.lat - band.hi[i]) : -9;
    let vt = (VP[ia] + (VP[j] - VP[ia]) * fr) * ai.skill * Math.sqrt(ai.tyreG || 1); // worn tyres: slower through the corners
    // its pit stop: on its lap, into the lane, the limiter, stop at the box
    const pit = ai.pitOn ? tr.pit : null;
    if (pit && !ai.pitDone && ai.pitAt != null && ai.dist > ai.pitAt) ai.wantPit = true;
    const pIn = pit && !ai.inPit && ai.wantPit ? wrapD(pit.sIn - ai.prevS, L) : null; // metres to where the lane leaves the track
    // level: how accurate (mistakes: braking late into a corner, wandering off the line) and how aggressive (how close
    // it follows, how readily it pulls out to pass, how much room it leaves alongside)
    const lv = ai.lv || AI_LV.amateur;
    ai.mT = (ai.mT || 0) - dt;
    if (ai.mT <= 0) { ai.mT = 3 + Math.random() * 5; ai.over = 1 + lv.err * Math.random() * Math.random(); ai.wobT = (Math.random() * 2 - 1) * lv.wob; }
    ai.wob = (ai.wob || 0) + ((ai.wobT || 0) - (ai.wob || 0)) * Math.min(1, dt * 0.6);
    if (VP[ia] < VTOP * 0.8) vt *= ai.over || 1; // too quick into this corner
    if (over > 0.3 && ai.v > 8) vt = Math.max(8, vt * (1 - Math.min(0.4, (over - 0.3) * 0.35)));
    let lead = null, gap = 40;
    for (const o of others) {
      if (o === ai) continue;
      const d = wrapD(o.dist - ai.dist, L);
      if (d > 0 && d < gap && Math.abs(o.lat - ai.lat) < 3.2) { gap = d; lead = o; }
    }
    ai.laneT = Math.max(0, (ai.laneT || 0) - dt);
    if (lead && lead.v < ai.v + (lv.agg ? 3 : 0.5)) {
      if (!ai.laneT) { // look for a gap beside the car ahead and move over
        const side = lead.lat >= P.line[i] ? -3.4 : 3.4, fits = v => !band || v > band.lo[i] - 0.1 && v < band.hi[i] + 0.1;
        const want = band ? (fits(lead.lat + side) ? lead.lat + side : lead.lat - side) : clamp(lead.lat + side, -5.5, 5.5);
        const free = others.every(o => o === ai || Math.abs(wrapD(o.dist - ai.dist, L)) > 10 || Math.abs(o.lat - want) > 2.4);
        if (free && fits(want) && (lv.agg || gap > 18)) { ai.laneTarget = want; ai.laneT = 3.5; }
      }
      // tuck in behind at a steady gap, fading in as the cars overlap sideways (an on/off switch made it twitch)
      const ov = clamp((3.2 - Math.abs((ai.laneT ? ai.laneTarget : ai.lat) - lead.lat)) / 1.2, 0, 1);
      const vf = lead.v + (gap - (lv.agg ? Math.max(7, ai.v * 0.4) : Math.max(14, ai.v * 0.8))) * 0.35;
      if (vf < vt) vt += (vf - vt) * ov;
    }
    ai.vtF = ai.vtF == null ? vt : ai.vtF + (vt - ai.vtF) * Math.min(1, dt * 3); vt = ai.vtF;
    if (ai.wait > 0) { ai.wait -= dt; vt = 0; }
    if (pit && (ai.inPit || pIn != null)) {
      const a = ai.inPit ? ai.pitA : -Math.max(0, pIn), vIn = PIT_V - 0.7;
      if (a < pit.laneTo) vt = Math.min(vt, Math.sqrt(vIn * vIn + 2 * 7 * Math.max(0, pit.laneFrom - a)));
      const bx = ai.boxA ?? pit.box;
      if (!ai.boxed && a < bx + 6) vt = Math.min(vt, Math.sqrt(2 * 4 * Math.max(0, bx - a - 0.5))); // past the box: missed it, drives on out
    }
    // where to steer: the racing line, or the lane it is passing in, pushed over if a car is alongside
    let tLat = (ai.laneT ? ai.laneTarget : P.line[i]) + ai.wob;
    for (const o of others) {
      if (o === ai) continue;
      const d = wrapD(o.dist - ai.dist, L), dl = ai.lat - o.lat, room = (o.isPlayer ? 3.0 : 2.6) + (lv.agg ? -0.3 : 0.6);
      if (Math.abs(d) < 7 && Math.abs(dl) < room) tLat = band ? o.lat + (dl >= 0 ? room : -room) : clamp(o.lat + (dl >= 0 ? room : -room), -6, 6);
    }
    tLat = inB(tLat, i);
    const Ld = Math.max(band ? 7 : 10, ai.v * (band ? 0.45 : 0.6)), sAim = ai.dist + Ld;
    if (band) { // it steers for the line further on, plus however far off the line it wants to be (passing, making room), kept on the road there
      const k = profIdx(P, tr, sAim), dv = tLat - P.line[i]; ai.dv = ai.dv == null ? dv : ai.dv + clamp(dv - ai.dv, -2.5 * dt, 2.5 * dt); ai.tLat = inB(P.line[k] + ai.dv, k);
    } else ai.tLat = ai.tLat == null ? tLat : ai.tLat + clamp(tLat - ai.tLat, -2.5 * dt, 2.5 * dt); // drift across, never snap
    if (pit && pIn != null && pIn > Ld && pIn < 400) ai.tLat = ai.tLat + clamp(pit.side * 5.5 - ai.tLat, -2.5 * dt, 2.5 * dt); // over to the pit side
    if (pit && ai.inPit) pitPoint(pit, ai.pitA + Ld, aimT);
    else if (pit && pIn != null && pIn <= Ld && pIn > -60) pitPoint(pit, Ld - pIn, aimT);
    else poseAt(tr, sAim, ai.tLat, aimT);
    const dx = aimT.x - ai.x, dz = aimT.z - ai.z;
    const fwd = dx * Math.sin(ai.h) + dz * Math.cos(ai.h), left = dx * Math.cos(ai.h) - dz * Math.sin(ai.h);
    const alpha = Math.atan2(left, Math.max(0.5, fwd)), delta = Math.atan(2 * WHEELBASE * Math.sin(alpha) / Math.max(1, Math.hypot(dx, dz)));
    const steer = clamp(-delta / PH.steerMax(Math.abs(ai.v)), -1, 1);
    // pedals: hold speed with part throttle, feed in more or brake in proportion to the gap; the pedals move at a
    // human rate, so there is a real delay into braking and into acceleration
    const err = vt - ai.v, hold = clamp((PH.drag(ai.v)) / PH.eng(Math.max(ai.v, 4)), 0, 1);
    let thr = 0, brk = 0;
    if (err > 0) thr = clamp(hold + err / 4, 0, 1);
    else if (err > -3) thr = clamp(hold * (1 + err / 3), 0, 1); // a little too fast: lift and let drag do it
    else brk = clamp((-err - 3) / 6, 0, 1);
    if (ai.wait > 0) { thr = 0; brk = 1; }
    if (ai.inPit && !ai.boxed && err < 0) { thr = 0; brk = Math.max(brk, clamp(-err / 2, 0, 1)); } // stopping at the box: on the brakes properly
    ai.thr = (ai.thr || 0) + clamp(thr - (ai.thr || 0), -dt * 6, dt * 4);
    ai.brk = (ai.brk || 0) + clamp(brk - (ai.brk || 0), -dt * 6, dt * 5);
    ai.onBand = !!band; // held on the road by its edges (below), which stop short of the walls
    stepCar(ai, { steer, throttle: ai.thr, brake: ai.brk }, dt, tr);
    // How far off the road a rival can run: beginners into the run-off (11 m out from the middle), amateurs over the kerbs
    // (9 m), pros not past the white line (7.6 m). Past that it is eased back towards the road, losing speed and turning
    // back along it, instead of ploughing on into the scenery and being popped back on the track later.
    // Where the road's edges are known, every level stays on it: past the edge it is held back and scrubs off speed.
    const wide = lv.wide || 9, aOff = Math.abs(ai.lat);
    if (band) {
      const k = profIdx(P, tr, ai.dist), past = Math.max(band.lo[k] - 0.5 - ai.lat, ai.lat - band.hi[k] - 0.5);
      if (past > 0 && !ai.pitZone && !(pIn != null && pIn < 80)) {
        const n = tr.nrm[ai.hint], sg = ai.lat > band.hi[k] ? 1 : -1, ex = past * Math.min(1, dt * 9);
        ai.x -= n.x * sg * ex; ai.z -= n.z * sg * ex; ai.lat -= sg * ex;
        const ty = Math.atan2(tr.tan[ai.hint].x, tr.tan[ai.hint].z); if (wrapA(ai.h - ty) * sg > 0) ai.h = wrapA(ai.h + wrapA(ty - ai.h) * Math.min(1, dt * 4));
        ai.v *= 1 - Math.min(0.5, dt * 0.8);
      }
    } else if (aOff > wide && !ai.pitZone && !(pIn != null && pIn < 80)) {
      const n = tr.nrm[ai.hint], sg = Math.sign(ai.lat), k = Math.min(1, dt * 5), ex = (aOff - wide) * k;
      ai.x -= n.x * sg * ex; ai.z -= n.z * sg * ex; ai.lat -= sg * ex;
      const ty = Math.atan2(tr.tan[ai.hint].x, tr.tan[ai.hint].z);
      ai.h = wrapA(ai.h + wrapA(ty - ai.h) * Math.min(1, dt * 3)); ai.v *= 1 - Math.min(0.5, dt * 0.6);
      ai.tLat = clamp(ai.tLat, -wide + 2, wide - 2);
    }
    // stuck (spun or beached) for a few seconds: put it back on the track, like a racing game does
    if (ai.wait <= 0 && ai.v < 3 && !ai.inPit) ai.stuckT = (ai.stuckT || 0) + dt; else ai.stuckT = 0;
    if (!ai.pitZone && (ai.stuckT > 4 || Math.abs(ai.lat) > 30)) {
      const p = new THREE.Vector3(), pose = poseAt(tr, ai.dist, P.line[i], p);
      ai.x = p.x; ai.z = p.z; ai.h = pose.yaw; ai.v = 12; ai.stuckT = 0; ai.tLat = P.line[i]; ai.hint = pose.i;
    }
  }

  // Two circles per car (front and rear). Pushes cars apart and trades speed.
  const CR = 1.0, CO = 1.4;
  function collide(a, b, aWeight) {
    let hit = false;
    for (const sa of [-1, 1]) for (const sb of [-1, 1]) {
      const ax = a.x + Math.sin(a.h) * CO * sa, az = a.z + Math.cos(a.h) * CO * sa;
      const bx = b.x + Math.sin(b.h) * CO * sb, bz = b.z + Math.cos(b.h) * CO * sb;
      const dx = ax - bx, dz = az - bz, d = Math.hypot(dx, dz);
      if (d >= 2 * CR || d < 1e-6) continue;
      hit = true;
      const nx = dx / d, nz = dz / d, ov = 2 * CR - d;
      a.x += nx * ov * aWeight; a.z += nz * ov * aWeight;
      if (b.kinematic) b.lat -= (nx * b.nx + nz * b.nz) * ov * (1 - aWeight);
      else if (!b.remote) { b.x -= nx * ov * (1 - aWeight); b.z -= nz * ov * (1 - aWeight); }
      const vax = Math.sin(a.h) * a.v, vaz = Math.cos(a.h) * a.v, vbx = Math.sin(b.h) * b.v, vbz = Math.cos(b.h) * b.v;
      const vrel = (vax - vbx) * nx + (vaz - vbz) * nz;
      // Speed only trades in a real nose-to-tail hit. A side brush (the push mostly sideways) just separates the cars: trading
      // speed there made a car beside you drop back and surge forward again, over and over.
      const along = Math.abs(Math.sin(a.h) * nx + Math.cos(a.h) * nz);
      if (vrel < 0 && along > 0.5) {
        a.v += (Math.sin(a.h) * nx + Math.cos(a.h) * nz) * -vrel * 0.6;
        if (!b.remote) b.v = Math.max(0, b.v - (Math.sin(b.h) * nx + Math.cos(b.h) * nz) * -vrel * 0.4);
      }
    }
    return hit;
  }

  // Steering towards a point ahead on the racing line (pure pursuit). Used by the steering assist.
  const ppT = new THREE.Vector3();
  function autoSteer(c, tr, P) {
    const PH = phOf(c), WHEELBASE = wbOf(c);
    const Ld = Math.max(9, Math.abs(c.v) * 0.55), sAhead = c.dist + Ld;
    const i = profIdx(P, tr, sAhead);
    poseAt(tr, sAhead, P.line[i], ppT);
    const dx = ppT.x - c.x, dz = ppT.z - c.z;
    const fwd = dx * Math.sin(c.h) + dz * Math.cos(c.h), left = dx * Math.cos(c.h) - dz * Math.sin(c.h);
    const alpha = Math.atan2(left, Math.max(0.5, fwd)), dist = Math.hypot(dx, dz);
    const delta = Math.atan(2 * WHEELBASE * Math.sin(alpha) / Math.max(1, dist));
    return clamp(-delta / PH.steerMax(Math.abs(c.v)), -1, 1);
  }

  // Braking corners: the slow points of the speed profile that need a real brake from the straight before.
  // Turn-in is where the corner starts to bend; distance boards count down to it.
  function findCorners(tr, P) {
    const N = tr.N, seg = P.seg, L = tr.length, win = Math.max(2, Math.round(80 / seg)), back = Math.round(400 / seg);
    const found = [], V = P.vplan || V; // the planned speeds, so wobbles in the outline don't count as corners
    for (let i = 0; i < N; i++) {
      const v = V[i];
      let isMin = true;
      for (let k = 1; k <= win && isMin; k++) if (V[(i + k) % N] < v || V[(i - k + N) % N] < v) isMin = false;
      if (!isMin) continue;
      let entry = 0; for (let k = 1; k <= back; k++) entry = Math.max(entry, V[(i - k + N) % N]);
      if (entry - v < 12) continue; // under about 45 km/h of braking: a lift, not a braking zone
      const prev = found[found.length - 1];
      if (prev && (i - prev.i) * seg < 120) { if (v < prev.v) found[found.length - 1] = { i, v, entry }; continue; }
      found.push({ i, v, entry });
    }
    if (found.length > 1) { const a = found[0], z = found[found.length - 1]; if ((a.i + N - z.i) * seg < 120) { if (a.v <= z.v) found.pop(); else found.shift(); } }
    return found.map(c => {
      const th = P.kap[c.i] * 0.3; let j = c.i, steps = 0;
      while (steps < 200 / seg && P.kap[(j - 1 + N) % N] > th) { j--; steps++; }
      return { apexS: c.i * seg, turnS: ((j * seg) % L + L) % L, side: -(Math.sign(tr.curv[c.i]) || 1), entry: c.entry, apexV: c.v };
    });
  }
  function boardSpots(tr, P) {
    const cs = findCorners(tr, P), L = tr.length, out = [];
    cs.forEach((c, k) => {
      const prev = cs[(k - 1 + cs.length) % cs.length];
      const room = cs.length > 1 ? ((c.turnS - prev.apexS) % L + L) % L : L;
      if (room < 250) return; // boards only before a real braking zone at the end of a straight, not between the bends of a sequence
      for (const d of [200, 100, 50]) if (d + 40 < room) out.push({ s: c.turnS - d, side: c.side, n: d });
    });
    return { corners: cs, spots: out };
  }

  return { AI_LV, PH, HW, LIMIT, clamp, wrapA, wrapD, trackY, carY, poseAt, buildProfile, profIdx, newCar, stepCar, stepAI, collide, autoSteer, findCorners, boardSpots };
}
window.KBDriveSim = makeSim;
if (!window.KB) return; // loaded for testing only

/* =====================================================================
   Game: everything that touches the page, the 3D scene or the headset
   ===================================================================== */
const DRIVE_BUILD = 11;
const KB = window.KB, THREE = KB.THREE, App = KB.App, $ = KB.$, store = KB.store, toast = KB.toast;
const Sim = makeSim(THREE);
const { clamp, wrapA, wrapD } = Sim;
const renderer = KB.renderer, scene = KB.scene, camera = KB.camera;

const TEAM = [
  ['Red', '#D2342B'], ['Orange', '#F28A1E'], ['Teal', '#2BB5A0'], ['Blue', '#2E6FD9'], ['Navy', '#22336B'],
  ['Silver', '#C9CED3'], ['Green', '#2F8F4E'], ['Pink', '#E66BB0'], ['Yellow', '#E8C33A'], ['White', '#F2F2EF']
];
const AI_NAMES = ['ACE', 'BOX', 'DUX', 'FIN', 'GIL', 'HAL', 'IVO', 'JAX', 'KAI', 'LEX', 'MAX', 'NED', 'ODA', 'PIA', 'REX', 'SOL', 'TAJ', 'UMA', 'VIC'];
const AI_COLORS = ['#2E6FD9', '#F28A1E', '#2BB5A0', '#C9CED3', '#2F8F4E', '#E66BB0', '#E8C33A', '#8E5BD6', '#22336B', '#6B7A85'];

const cfg = Object.assign({
  type: 'tt', laps: 3, pits: false, pace: 85, rivals: 9, skill: 88, gridPos: 'back', view: 'chase',
  touch: 'tilt', tiltInv: false, quest: 'wheel', autoThrottle: false, brakeAssist: false, steerAssist: false, handsAuto: true,
  color: '#D2342B', sound: true, ownGhost: true, comfort: 'medium', name: '', drawTrack: true, boards: true, seatDy: -0.09, seatDz: 0.06, wheelDy: 0, wheelDz: 0, gears: 'manual', slip: false, aiLevel: 'amateur', rallyG: 3, carClass: 'formula'
}, store.get('drive:cfg', {}));
const SEAT0 = { y: -0.09, z: 0.06 }; // the starting seat (and Reset seat): 9 cm lower and 6 cm forward of the car's own driver position, set in the headset Dec 2026
const saveCfg = () => store.set('drive:cfg', cfg);

const D = {
  active: false, state: 'menu', track: null, prof: null, player: null, ais: [], ghosts: [], remotes: new Map(),
  raceT: 0, lightsT: 0, goHold: 1, accum: 0, lap: { n: 0, start: 0, best: null, last: null, sectors: [], invalid: false },
  ghostRec: [], ownGhost: null, results: null, finishT: null, menuOpen: true, xrMenu: false, seat: null,
  view: cfg.view
};

/* ---------------- Car meshes ---------------- */
function carGroup(color, opacity) {
  const g = KB.carLOD(new THREE.Group()), t = opacity < 1; // drawn lighter when far away (index.html updateCarLODs)
  g.add(new THREE.Mesh(KB.CarGeo.body, KBMat({ color, transparent: t, opacity, depthWrite: !t, side: THREE.DoubleSide }, t ? 'matte' : 'paint')));
  const darkM = t ? KBMat({ color: 0x1c1f22, transparent: true, opacity, depthWrite: false, side: THREE.DoubleSide }, 'matte') : KB.darkMat;
  g.add(new THREE.Mesh(KB.CarGeo.darkNF, darkM)); // the wheels are separate, so they can steer and roll
  const post = new THREE.Mesh(KB.CarGeo.post, darkM); g.add(post); g.userData.post = post;
  return KB.addSteerWheels(g, darkM, false, g.children[0].material); // spokes and hubs in the car's own paint
}
const RL = () => window.KBRally;
const isHyper = k => typeof k === 'string' && /^(hyper|gt)_/.test(k); // a hypercar or GT car (rally.js's Hypercar and GT classes), on a circuit
function addMeshes(ent, color, tla, opacity) {
  if ((D.rally || isHyper(ent.veh)) && RL()) { // the desert rally, or a hypercar: the vehicle's own model (the lighter copy for everyone but you)
    const k = ent.veh || 'car', lod = !ent.isPlayer;
    ent.model = RL().vehicle(k, lod, color); ent.real = RL().vehicle(k, lod, color, KB.REAL);
    if (opacity < 1) for (const g of [ent.model, ent.real]) g.traverse(o => { if (o.material && !o.material.userData.ghost) { o.material = o.material.clone(); o.material.transparent = true; o.material.opacity = opacity; o.material.depthWrite = false; o.material.userData.ghost = true; } });
    KB.modelGroup.add(ent.model); KB.realWorld.add(ent.real);
    ent.label = KB.labelSprite(tla, color); KB.modelGroup.add(ent.label);
    ent.color = color; ent.tla = tla; return;
  }
  ent.model = carGroup(color, opacity); KB.modelGroup.add(ent.model);
  ent.real = KB.onLayer(carGroup(color, opacity), KB.REAL); KB.realWorld.add(ent.real);
  ent.label = KB.labelSprite(tla, color); KB.modelGroup.add(ent.label);
  ent.color = color; ent.tla = tla;
}
function dropMeshes(ent) {
  if (!ent || !ent.model) return;
  KB.modelGroup.remove(ent.model); KB.realWorld.remove(ent.real); KB.modelGroup.remove(ent.label);
  ent.model = ent.real = ent.label = null;
}
const fullSizeXR = () => renderer.xr.isPresenting && D.view !== 'rc';
// Friends' cars online don't send their steering, so their front wheels are worked out from how the car is turning:
// at speed v, turning at r radians a second needs the wheels at atan(r x wheelbase / v). Smoothed, and held still below
// walking pace, where the estimate is mostly noise.
function estimateWheels(e) {
  const t = performance.now() / 1000, prev = e._wPrev;
  e._wPrev = { t, x: e.x, z: e.z, h: e.h };
  if (!prev || !e.live) return;
  const dt = t - prev.t; if (dt <= 0.001 || dt > 0.5) return;
  const v = Math.hypot(e.x - prev.x, e.z - prev.z) / dt;
  let want = e.wheelA || 0;
  if (v > 2) { const r = -wrapA(e.h - prev.h) / dt; want = -Math.atan(r * 3.6 / v); want = Math.max(-0.45, Math.min(0.45, want)); }
  e.wheelA = (e.wheelA || 0) + (want - (e.wheelA || 0)) * Math.min(1, dt * 8);
}
// Nose up or down with the road: the track's slope under the car, along the way the car points, eased so it doesn't twitch.
const pitchV = new THREE.Vector3();
function bumpWatch(c, y, p) {
  const now = performance.now(), dt = c._bt ? (now - c._bt) / 1000 : 0; c._bt = now;
  const tr = D.track, s = c.prevS != null ? c.prevS : 0, turn = Math.round(s), lap = tr ? Math.round(s / tr.length * 100) : 0;
  if (dt > 0 && dt < 0.1 && Math.abs(c.v || 0) > 4) {
    const dy = y - (c._by == null ? y : c._by), dp = (p - (c._bp == null ? p : c._bp)) * 57.3;
    if (Math.abs(dy) > 0.08 || Math.abs(dp) > 1.5) KBLog(`bump: ${dy >= 0 ? '+' : ''}${dy.toFixed(2)} m, pitch ${dp >= 0 ? '+' : ''}${dp.toFixed(1)}° at ${turn} m (${lap}% of the lap), ${Math.round(c.v * 3.6)} km/h, height ${y.toFixed(2)}${tr && tr.hAt && tr.hAt(c.x, c.z) == null ? ' (off the model)' : ''}`);
  }
  if (c.wallHit && Date.now() - c.wallHit.t < 200 && c.wallHit.t !== c._bw) { c._bw = c.wallHit.t; KBLog(`wall: hit at ${Math.round(c.wallHit.s)} m (${tr ? Math.round(c.wallHit.s / tr.length * 100) : 0}% of the lap), ${c.wallHit.lat.toFixed(1)} m off the line, wall at ${c.wallHit.wall.toFixed(1)} m`); }
  c._by = y; c._bp = p;
}
function carPitch(ent, x, z, h) {
  const tr = D.track; if (!tr) return 0;
  if (tr.open && tr.hAt) { // the desert: the ground's own slope under the wheels, along and across the vehicle
    const S = RL() ? RL().spec(ent.veh) : null, half = S ? S.len * 0.38 : 1.8, side = S ? Math.max(0.4, S.w * 0.42) : 0.9;
    const fx = Math.sin(h), fz = Math.cos(h), lx = Math.cos(h), lz = -Math.sin(h);
    const want = -Math.atan((tr.hAt(x + fx * half, z + fz * half) - tr.hAt(x - fx * half, z - fz * half)) / (2 * half));
    let roll = Math.atan((tr.hAt(x + lx * side, z + lz * side) - tr.hAt(x - lx * side, z - lz * side)) / (2 * side));
    if (ent.veh === 'bike') roll = clamp(Math.atan((ent.latAcc || 0) / 9.81), -0.7, 0.7); // a bike leans into the turn instead
    if (ent === D.player && D.view === 'cockpit') roll = 0; // your own cab stays level side to side (comfort): the dunes tilt past it
    if (ent.air && ent._pitch != null) { // in the air: the nose slowly follows the flight path
      const fly = clamp(-Math.atan((ent.vy || 0) / Math.max(5, Math.abs(ent.v || 0))) * 0.8, -0.6, 0.6);
      ent._pitch += (fly - ent._pitch) * 0.06; return ent._pitch;
    }
    ent._pitch = ent._pitch == null ? want : ent._pitch + (want - ent._pitch) * 0.2;
    ent._roll = ent._roll == null ? roll : ent._roll + (roll - ent._roll) * 0.2;
    return ent._pitch;
  }
  const pr = tr.project(pitchV.set(x, 0, z), ent._ph == null ? -1 : ent._ph); ent._ph = pr.i;
  const a = tr.pts[(pr.i - 3 + tr.N) % tr.N], b = tr.pts[(pr.i + 3) % tr.N], run = Math.hypot(b.x - a.x, b.z - a.z) || 1;
  const along = (Math.sin(h) * (b.x - a.x) + Math.cos(h) * (b.z - a.z)) / run; // +1 driving with the track, -1 against it
  // no real circuit climbs steeper than ~18% (0.18 rad): a bad height (a lap that lost its model) can't stand the world on end
  const want = clamp(-Math.atan((b.y - a.y) / run * along), -0.3, 0.3); // rotation.x: negative lifts the nose
  ent._pitch = ent._pitch == null ? want : ent._pitch + (want - ent._pitch) * 0.2;
  return ent._pitch;
}
function placeMesh(ent, x, y, z, h, visible) {
  if (!ent.model) return;
  ent.model.visible = ent.real.visible = visible;
  const rc = !fullSizeXR();
  const k = rc && D.view === 'rc' ? KB.modelCarLen() / KB.CAR_LEN : 1;
  ent.model.scale.setScalar(rc ? k : 1);
  // your own car in the cockpit stays level unless you've turned on Tilt on hills (then the world tilts round it instead)
  const p = visible ? carPitch(ent, x, z, h) : 0; // every car pitches with the road; in the cockpit the world then tilts round yours (always on)
  const roll = visible && D.rally ? ent._roll || 0 : 0;
  ent.model.position.set(x, y, z); ent.model.rotation.set(p, h, roll, 'YXZ');
  if (ent === D.player && App.debug && visible) bumpWatch(ent, y, p); // debug info on: log jumps in height or pitch, and wall hits, with where they happened
  ent.real.position.set(x, y, z); ent.real.rotation.set(p, h, roll, 'YXZ');
  if (ent.model.userData.rider) ent.model.userData.rider.visible = !(ent === D.player && D.view === 'cockpit'); // on the bike, you are the rider
  if (ent.real.userData.rider) ent.real.userData.rider.visible = !(ent === D.player && D.view === 'cockpit');
  // every vehicle's wheels turn with the ground covered (the F1 cars too, since Dec 14); a jump of 15 m or more is a reset, not driving
  if (visible) { if (ent._lx != null) { const d = Math.hypot(x - ent._lx, z - ent._lz); if (d < 15) ent._wd = (ent._wd || 0) + d * (ent.v < 0 ? -1 : 1); } ent._lx = x; ent._lz = z; }
  const own = (D.rally || isHyper(ent.veh)) && RL();
  const wa = visible ? ent.wheelA || 0 : 0, wd = own ? 0 : ent._wd || 0; KB.steerWheels(ent.model, wa, wd); KB.steerWheels(ent.real, wa, wd);
  if (own && visible) { // the rally vehicles' and hypercars' wheels turn their own way (rally.js), and their bodies ride the suspension
    const steer = clamp(ent === D.player && D.bars && D.wheelAngle != null ? D.wheelAngle : wa, -0.6, 0.6); // your bike's bars go where your hands put them
    RL().animate(ent.model, ent._wd || 0, steer, ent.sus || 0); RL().animate(ent.real, ent._wd || 0, steer, ent.sus || 0);
  }
  const showLabel = visible && D.view === 'rc' && !fullSizeXR();
  ent.label.visible = showLabel;
  if (showLabel) {
    const LL = (D.track ? D.track.extent * 0.012 : 5.6) * 2.5;
    ent.label.scale.set(LL * 1.25, LL * 0.55, 1);
    ent.label.position.set(x, y + KB.modelCarLen() * 0.6 + LL * 0.4, z);
  }
}

/* ---------------- Braking distance boards (200, 100, 50 m before each braking corner) ---------------- */
const boardTex = {};
function boardTexture(n) {
  if (boardTex[n]) return boardTex[n];
  const cv = document.createElement('canvas'); cv.width = 256; cv.height = 160; const x = cv.getContext('2d');
  x.fillStyle = '#F4F3EE'; x.fillRect(0, 0, 256, 160);
  x.lineWidth = 10; x.strokeStyle = '#1C1F22'; x.strokeRect(5, 5, 246, 150);
  x.fillStyle = '#1C1F22'; x.font = '700 112px "Barlow Condensed", Arial, sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle';
  x.fillText(String(n), 128, 86);
  const t = new THREE.CanvasTexture(cv); t.anisotropy = 4; return (boardTex[n] = t);
}
// Game-sized: about 3 × 1.9 m on two 2.4 m legs, so they read from 200 m away. The number is printed
// on the front of a single block (no separate panel that could flicker into the backing at table scale).
const boardGeo = new THREE.BoxGeometry(3.0, 1.9, 0.12), legGeo = new THREE.BoxGeometry(0.14, 2.4, 0.14);
const boardDarkMat = KBMat({ color: 0x2a2f33 }, 'satin');
const boardFaceMat = {};
function boardMesh(n) {
  const face = boardFaceMat[n] || (boardFaceMat[n] = new THREE.MeshBasicMaterial({ map: boardTexture(n) }));
  const g = new THREE.Group();
  const panel = new THREE.Mesh(boardGeo, [boardDarkMat, boardDarkMat, boardDarkMat, boardDarkMat, face, boardDarkMat]);
  panel.position.y = 2.4 + 0.95;
  const l1 = new THREE.Mesh(legGeo, boardDarkMat), l2 = new THREE.Mesh(legGeo, boardDarkMat);
  l1.position.set(-1.1, 1.2, -0.03); l2.position.set(1.1, 1.2, -0.03);
  g.add(panel, l1, l2); return g;
}
function buildBoards(tr) {
  if (D.boards) { KB.modelGroup.remove(D.boards.model); KB.realWorld.remove(D.boards.real); }
  const one = Sim.boardSpots(tr, D.prof).spots, spots = [];
  for (const sp of one) { spots.push(sp); spots.push({ s: sp.s, side: -sp.side, n: sp.n }); } // both sides of the track
  D.boardCorners = one.length ? new Set(one.map(sp => Math.round(sp.s + sp.n))).size : 0;
  const model = new THREE.Group(), real = new THREE.Group();
  for (const sp of spots) { model.add(boardMesh(sp.n)); real.add(boardMesh(sp.n)); }
  KB.onLayer(real, KB.REAL);
  KB.modelGroup.add(model); KB.realWorld.add(real);
  D.boards = { spots, model, real, key: null };
  layoutBoards(true);
}
const bPos = new THREE.Vector3();
function layoutBoards(force) {
  const B = D.boards, tr = D.track; if (!B || !tr) return;
  const show = D.active && cfg.boards && !(KB.circuitModelShown && KB.circuitModelShown()); // a full circuit model has its own boards
  B.model.visible = B.real.visible = show;
  if (!show) return;
  // In the table view the boards grow with the cars and sit just off the wider model track.
  const full = fullSizeXR() || D.view !== 'rc', k = full ? 1 : KB.modelCarLen() / KB.CAR_LEN;
  const hw = full ? Sim.HW : Sim.HW * (cfg.drawTrack ? (App.latK || 1) : 1);
  const key = k.toFixed(3) + '|' + hw.toFixed(2);
  if (!force && key === B.key) return;
  B.key = key;
  const put = (grp, kk, hww) => B.spots.forEach((sp, i) => {
    const o = grp.children[i], pose = Sim.poseAt(tr, sp.s, sp.side * (hww + 1.5 + 1.6 * kk), bPos);
    o.position.set(bPos.x, Sim.trackY(tr, sp.s), bPos.z);
    o.rotation.set(0, pose.yaw + Math.PI, 0); // face the cars coming towards them
    o.scale.setScalar(kk);
  });
  put(B.model, k, hw); put(B.real, 1, Sim.HW);
}
function setDrawTrack(on) { cfg.drawTrack = on; saveCfg(); App.trackOverride = on; KB.applyTrackVis(); layoutBoards(true); }
function setBoards(on) { cfg.boards = on; saveCfg(); layoutBoards(true); }
// the track's heights changed under the cars (a full circuit model arrived, index.html): sit every car back on the road
window.KBDriveTrackChanged = reshaped => {
  const tr = D.track; if (!tr) return;
  showPitLane();
  if (reshaped) { // the track itself changed shape (a circuit model's own line): new speed plans, and the grid put back on it
    // every car's plan is rebuilt for the new shape, each vehicle kind's own too (a hypercar kept its plan for the old
    // shape: a different number of points, so it read past its end and the race locked up, Melbourne Dec 2026)
    D.profs = {}; D.prof = Sim.buildProfile(tr); buildBoards(tr);
    for (const c of [D.player, ...(D.ais || [])]) if (c && c.veh && c.vk) c.prof = profFor(c.veh);
    if (D.player && D.player.vk) D.prof = D.player.prof;
    if (D.preStart || D.state === 'lights') for (const c of [D.player, ...(D.ais || [])]) {
      if (!c) continue; const p = new THREE.Vector3(), pose = Sim.poseAt(tr, c.dist, c.lat || 0, p);
      c.x = p.x; c.z = p.z; c.h = pose.yaw; c.hint = pose.i; c.prevS = ((c.dist % tr.length) + tr.length) % tr.length;
    }
  }
  else if (tr.edge && D.prof && !D.prof.band) { // the circuit model has arrived with the road's edges: plan again with them
    D.profs = {}; D.prof = Sim.buildProfile(tr); for (const c of [D.player, ...(D.ais || [])]) if (c && c.veh && c.vk) c.prof = profFor(c.veh);
    if (D.player && D.player.vk) D.prof = D.player.prof;
  }
  for (const c of [D.player, ...(D.ais || [])]) if (c && c.prevS != null) c.y = Sim.carY(tr, c, c.prevS);
  layoutBoards(true);
};

/* ---------------- Engine sound ---------------- */
const Snd = {
  ctx: null,
  start() {
    if (!cfg.sound) return;
    if (window.KBEngine) KBEngine.wake();
    const C = window.AudioContext || window.webkitAudioContext; if (!C) return;
    if (!this.ctx) {
      const ctx = this.ctx = new C();
      this.o1 = ctx.createOscillator(); this.o1.type = 'sawtooth';
      this.o2 = ctx.createOscillator(); this.o2.type = 'square';
      this.f = ctx.createBiquadFilter(); this.f.type = 'lowpass'; this.f.frequency.value = 900;
      this.g = ctx.createGain(); this.g.gain.value = 0;
      const g2 = ctx.createGain(); g2.gain.value = 0.35;
      this.o1.connect(this.f); this.o2.connect(g2); g2.connect(this.f); this.f.connect(this.g); this.g.connect(ctx.destination);
      this.o1.start(); this.o2.start();
    }
    this.ctx.resume && this.ctx.resume();
  },
  update(rpm, thr, on) { // the recorded engine (engine.js) once it has loaded; this synth only until then
    const E = window.KBEngine;
    if (E && E.ready()) { try { const p = D.player, k = p && p.vk && !p.vk.hyper ? 'rally' : 'f1'; E.player(rpm, thr, on && cfg.sound, k, vPitch(p)); } catch (e) { /* sound must never stop the race */ } if (this.ctx) this.g.gain.setTargetAtTime(0, this.ctx.currentTime, 0.05); return; }
    if (!this.ctx) return;
    const t = this.ctx.currentTime, f = rpm / 60 * 3;
    this.o1.frequency.setTargetAtTime(f, t, 0.03); this.o2.frequency.setTargetAtTime(f * 0.5, t, 0.03);
    this.f.frequency.setTargetAtTime(500 + thr * 2600, t, 0.05);
    this.g.gain.setTargetAtTime(on && cfg.sound ? 0.035 + 0.07 * thr : 0, t, 0.06);
  },
  stop() { if (this.ctx) { this.g.gain.setTargetAtTime(0, this.ctx.currentTime, 0.05); } }
};
let fieldPool = null;
// desert rally vehicles share one recorded engine, each pitched to its size: the truck deep, the bike high
const VPITCH = { car: 1, buggy: 1.08, truck: 0.68, bike: 1.22 };
const vPitch = c => (D.player && D.player.vk && c && VPITCH[c.veh]) || 1;
const GEAR_V = [0, 20, 30, 40, 50, 60, 70, 80, 200];
/* Manual gears (headset controllers: right grip up, left grip down; keyboard E / Q; game controller bumpers).
   Too high a gear bogs down; at the top of a gear the rev limiter cuts the power. */
function rpmIn(g, v) { const lo = GEAR_V[g - 1], hi = GEAR_V[g] === 200 ? 95 : GEAR_V[g]; return 5500 + 6500 * (Math.abs(v) - lo) / (hi - lo); }
// Pro bots mean pro rules: manual gears, no assists, wheelspin and lock-ups on (your own settings are kept for other races).
// Hand tracking is the exception: no grip buttons to shift with and no real pedals, so it keeps its auto pedals and gears.
const proRules = () => !!D.pro && !D.handsDriving;
const manual = () => (cfg.gears === 'manual' || proRules()) && !D.handsDriving;
const gv = v => v * (D.player && D.player.vk ? 88 / D.player.vk.top : 1); // a rally vehicle's gears spread over its own top speed
function playerGear(p) {
  const g = manual() ? (D.gear = D.gear || 1, { gear: D.gear, rpm: clamp(rpmIn(D.gear, gv(p.v)), 3000, 12400) }) : gearRpm(gv(p.v));
  if (p.spin > 0.05) g.rpm = Math.min(12400, g.rpm + p.spin * 3000); // spinning wheels: the revs flare
  return g;
}
/* Tyre feedback for Wheelspin and lock-ups: a squeal, and a buzz in the controller doing it (right: throttle, left: brake). */
const Tyre = {
  t: 0,
  update(c, dt) {
    const s = c && (cfg.slip || proRules()) && D.state === 'race' ? Math.max(c.spin || 0, c.lock || 0) : 0;
    try {
      const E = window.KBEngine, ctx = E && E.ctx && E.ctx();
      if (ctx && !this.g && cfg.sound) {
        const len = ctx.sampleRate, buf = ctx.createBuffer(1, len, ctx.sampleRate), d = buf.getChannelData(0);
        for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
        const src = ctx.createBufferSource(); src.buffer = buf; src.loop = true;
        this.f = ctx.createBiquadFilter(); this.f.type = 'bandpass'; this.f.frequency.value = 1500; this.f.Q.value = 6;
        this.g = ctx.createGain(); this.g.gain.value = 0; src.connect(this.f); this.f.connect(this.g); this.g.connect(ctx.destination); src.start();
      }
      if (this.g) { const t = this.g.context.currentTime; this.g.gain.setTargetAtTime(cfg.sound ? s * 0.22 : 0, t, 0.05); this.f.frequency.setTargetAtTime(1200 + Math.abs(c ? c.v : 0) * 8, t, 0.1); }
    } catch (e) { /* sound must never stop the race */ }
    this.t -= dt; if (this.t > 0 || s < 0.1) return; this.t = 0.07;
    const ses = renderer.xr.getSession && renderer.xr.getSession(); if (!ses) return;
    for (const src of ses.inputSources) {
      const h = src.gamepad && src.gamepad.hapticActuators && src.gamepad.hapticActuators[0]; if (!h || !h.pulse) continue;
      const v = src.handedness === 'right' ? c.spin : c.lock;
      if (v > 0.1) try { h.pulse(Math.min(1, 0.25 + v * 0.6), 80); } catch (e) { /* no rumble on this device */ }
    }
  }
};
function shift(d) {
  if (!manual() || !D.player) return;
  const g = clamp((D.gear || 1) + d, 1, 8);
  if (d < 0 && rpmIn(g, gv(D.player.v)) > 12600) { if (window.KBSfx) KBSfx('deny'); return; } // would over-rev: the box refuses
  D.gear = g;
}
function gearLimits(inp, p) {
  if (!manual()) return inp;
  const r = rpmIn(D.gear || 1, gv(p.v));
  if (r >= 12000) inp.throttle = 0; // the limiter
  else if (r < 5000) inp.throttle *= clamp(0.25 + 0.75 * (r - 1500) / 3500, 0.25, 1); // lugging in too high a gear
  return inp;
}
function gearRpm(v) {
  v = Math.abs(v); let g = 1; while (g < 8 && v > GEAR_V[g]) g++;
  const lo = GEAR_V[g - 1], hi = GEAR_V[g] === 200 ? 95 : GEAR_V[g];
  return { gear: g, rpm: 5500 + 6500 * clamp((v - lo) / (hi - lo), 0, 1) };
}

/* ---------------- Input ---------------- */
const keys = new Set();
addEventListener('keydown', e => { if (!D.active || /INPUT|SELECT|TEXTAREA/.test((e.target && e.target.tagName) || '')) return; keys.add(e.key.toLowerCase()); if (e.key === 'Escape' || e.key.toLowerCase() === 'p') togglePause(); if (!e.repeat && e.key.toLowerCase() === 'e') shift(1); if (!e.repeat && e.key.toLowerCase() === 'q') shift(-1); if (/^arrow/i.test(e.key)) e.preventDefault(); });
addEventListener('keyup', e => keys.delete(e.key.toLowerCase()));
const touch = { left: false, right: false, gas: false, brake: false, steer: 0 };
const Tilt = {
  raw: 0, zero: 0, seen: false, bound: false,
  async enable() {
    if (typeof DeviceMotionEvent !== 'undefined' && typeof DeviceMotionEvent.requestPermission === 'function') {
      const r = await DeviceMotionEvent.requestPermission();
      if (r !== 'granted') throw new Error('Motion access was declined. Allow it in Settings → Safari, or switch to buttons.');
    }
    if (!this.bound) { addEventListener('devicemotion', e => this.onMotion(e)); this.bound = true; }
  },
  onMotion(e) {
    const g = e.accelerationIncludingGravity; if (!g || g.x == null) return;
    const ang = ((screen.orientation && typeof screen.orientation.angle === 'number') ? screen.orientation.angle : (window.orientation || 0)) * Math.PI / 180;
    const sx = g.x * Math.cos(ang) - g.y * Math.sin(ang), sy = g.x * Math.sin(ang) + g.y * Math.cos(ang);
    this.raw = Math.atan2(sx, Math.hypot(sy, g.z || 0)); this.seen = true;
  },
  centre() { this.zero = this.raw; },
  value() { let r = this.raw - this.zero; if (cfg.tiltInv) r = -r; if (Math.abs(r) < 0.025) r = 0; return clamp(r / 0.42, -1, 1); }
};
const isTouch = () => matchMedia('(pointer: coarse)').matches;
let kbSteer = 0;
function gatherInput(dt, xrIn) {
  const out = { steer: 0, throttle: 0, brake: 0 };
  const pick = v => { if (Math.abs(v) > Math.abs(out.steer)) out.steer = v; };
  const kl = keys.has('arrowleft') || keys.has('a'), kr = keys.has('arrowright') || keys.has('d');
  kbSteer += ((kr ? 1 : 0) - (kl ? 1 : 0) - kbSteer) * Math.min(1, dt * 7);
  pick(kbSteer);
  if (keys.has('arrowup') || keys.has('w')) out.throttle = 1;
  if (keys.has('arrowdown') || keys.has('s') || keys.has(' ')) out.brake = 1;
  for (const gp of (navigator.getGamepads ? navigator.getGamepads() : [])) {
    if (!gp || !gp.connected || gp.mapping === 'xr-standard' || /oculus|meta|quest/i.test(gp.id)) continue;
    const ax = gp.axes[0] || 0; pick(Math.abs(ax) > 0.08 ? ax : 0);
    const b = i => (gp.buttons[i] ? gp.buttons[i].value || (gp.buttons[i].pressed ? 1 : 0) : 0);
    out.throttle = Math.max(out.throttle, b(7), b(0)); out.brake = Math.max(out.brake, b(6));
    if (b(9) && !D.gpStart) togglePause(); D.gpStart = b(9) > 0;
    if (b(5) && !D.gpUp) shift(1); if (b(4) && !D.gpDn) shift(-1); D.gpUp = b(5) > 0; D.gpDn = b(4) > 0;
  }
  if (cfg.touch === 'buttons') {
    touch.steer += ((touch.right ? 1 : 0) - (touch.left ? 1 : 0) - touch.steer) * Math.min(1, dt * 6);
    pick(touch.steer);
  } else if (Tilt.seen) pick(Tilt.value());
  if (touch.gas) out.throttle = 1;
  if (touch.brake) out.brake = 1;
  if (xrIn && xrIn.wheel) out.steer = xrIn.steer; // on the wheel, only the wheel steers: a brushed thumbstick (or the headset's controllers showing up as a game controller) can't take over
  else if (xrIn) pick(xrIn.steer);
  if (xrIn) { out.throttle = Math.max(out.throttle, xrIn.throttle); out.brake = Math.max(out.brake, xrIn.brake); }
  return out;
}
function applyAssists(inp, c) {
  const handsAuto = D.handsDriving && cfg.handsAuto; // hand tracking: the car does the throttle and brakes, your hands only steer
  if (handsAuto) { inp.throttle = 1; inp.brake = 0; }
  else if (cfg.autoThrottle && !proRules()) inp.throttle = inp.brake > 0.1 ? 0 : 1;
  const tr = D.track, P = D.prof;
  const i = Sim.profIdx(P, tr, c.dist), look = Sim.profIdx(P, tr, c.dist + Math.max(0, c.v) * 0.35);
  if ((cfg.brakeAssist && !proRules()) || handsAuto) {
    const vt = Math.min(P.vmax[i], P.vmax[look]) * 0.97;
    if (c.v > vt + 0.5) { inp.brake = Math.max(inp.brake, clamp((c.v - vt) / 5, 0.2, 1)); inp.throttle = 0; }
  }
  if (cfg.steerAssist && !proRules()) { // blends towards the racing line; your own steering still wins when you push harder
    const auto = Sim.autoSteer(c, tr, P), w = 1 - Math.min(1, Math.abs(inp.steer)) * 0.6;
    inp.steer = clamp(inp.steer * (1 - w * 0.7) + auto * w, -1, 1);
  }
  return inp;
}

/* ---------------- Headset input ---------------- */
const xrPos = { l: new THREE.Vector3(), r: new THREE.Vector3() };
function xrInput(frame) {
  const session = renderer.xr.getSession(), ref = renderer.xr.getReferenceSpace();
  const res = { steer: 0, throttle: 0, brake: 0, wheel: false, hands: false };
  if (!session || !frame || !ref) return res;
  let gotL = false, gotR = false, sticks = { l: null, r: null };
  D.xrButtons = D.xrButtons || {};
  for (const src of session.inputSources) {
    const side = src.handedness === 'left' ? 'l' : src.handedness === 'right' ? 'r' : null; if (!side) continue;
    if (src.hand && frame.getJointPose) {
      const w = src.hand.get('wrist'), th = src.hand.get('thumb-tip'), ix = src.hand.get('index-finger-tip');
      const pw = w && frame.getJointPose(w, ref), pt = th && frame.getJointPose(th, ref), pi = ix && frame.getJointPose(ix, ref);
      if (pw) { const p = pw.transform.position; xrPos[side].set(p.x, p.y, p.z); if (side === 'l') gotL = true; else gotR = true; }
      if (pt && pi) {
        const a = pt.transform.position, b = pi.transform.position, d = Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
        const pinch = clamp((0.05 - d) / 0.03, 0, 1);
        if (!cfg.handsAuto) { if (side === 'r') res.throttle = pinch; else res.brake = pinch; } // with auto pedals (the default) your fingers do nothing: gripping the wheel used to brake
      }
      res.hands = true;
      continue;
    }
    if (src.gripSpace) {
      const pose = frame.getPose(src.gripSpace, ref);
      if (pose) { const p = pose.transform.position; xrPos[side].set(p.x, p.y, p.z); if (side === 'l') gotL = true; else gotR = true; }
    }
    const gp = src.gamepad; if (!gp) continue;
    const trig = gp.buttons[0] ? gp.buttons[0].value : 0;
    if (side === 'r') res.throttle = Math.max(res.throttle, trig); else res.brake = Math.max(res.brake, trig);
    sticks[side] = gp.axes.length >= 4 ? gp.axes[2] : (gp.axes[0] || 0);
    const menuB = side === 'l' && gp.buttons[12] && gp.buttons[12].pressed; // the left ☰ button (Quest reports it as #12)
    const by = (gp.buttons[5] && gp.buttons[5].pressed) || menuB, st = gp.buttons[3] && gp.buttons[3].pressed;
    const sq = gp.buttons[1] && gp.buttons[1].pressed;
    if (sq && !D.xrButtons[side + 'g']) shift(side === 'r' ? 1 : -1); D.xrButtons[side + 'g'] = sq;
    if (by && !D.xrButtons[side + 'b']) togglePause();
    if (st && !D.xrButtons[side + 's']) { if (D.boarding) board(); else recenter(); }
    D.xrButtons[side + 'b'] = by; D.xrButtons[side + 's'] = st;
  }
  D.handsDriving = res.hands; // hand tracking has no grip buttons: gears stay automatic
  const wantWheel = cfg.quest === 'wheel' || res.hands;
  if (wantWheel && cockpit.rig.visible && (!D.noWheel || D.bars) && D.view === 'cockpit') { // the wheel (or the bike's bars) is there: only hands locked on its grips turn it
    const a = wheelHands(); D.wheelAngle = a; res.steer = clamp(-a / WHEEL.lock, -1, 1); res.wheel = true;
  } else if (wantWheel && gotL && gotR) { // other views: hold both hands up like on a wheel
    const f = KB.xrForward(), right = new THREE.Vector3(-f.z, 0, f.x);
    const d = xrPos.r.clone().sub(xrPos.l);
    const ang = Math.atan2(d.y, Math.max(0.05, d.dot(right)));
    res.steer = clamp(-ang / 1.15, -1, 1); res.wheel = true; D.wheelAngle = ang;
  } else {
    D.wheelAngle = null;
    const s = sticks.l != null ? sticks.l : sticks.r;
    if (s != null && Math.abs(s) > 0.08) res.steer = s;
  }
  D.bothHands = gotL && gotR;
  return res;
}

/* ---------------- Ghosts of the real field (OpenF1 fastest laps) ---------------- */
async function loadFieldGhosts(sess, progress) {
  const ck = 'drive:ghosts:' + sess.session_key, cached = store.get(ck, null);
  if (cached && cached.length) return cached;
  const laps = await KB.OF1.get(`/laps?session_key=${sess.session_key}`);
  const drivers = await KB.OF1.get(`/drivers?session_key=${sess.session_key}`);
  const best = new Map();
  for (const l of laps) {
    if (!(l.lap_duration > 30) || l.is_pit_out_lap || !l.date_start) continue;
    const b = best.get(l.driver_number); if (!b || l.lap_duration < b.lap_duration) best.set(l.driver_number, l);
  }
  if (!best.size) throw new Error('This session has no timed laps to race against');
  const out = [], tr = D.track, v = new THREE.Vector3();
  let n = 0;
  for (const [num, lap] of best) {
    progress && progress(++n, best.size);
    const s0 = KB.isoMs(lap.date_start), e0 = s0 + lap.lap_duration * 1000 + 400;
    let loc;
    try { loc = await KB.OF1.get(`/location?session_key=${sess.session_key}&driver_number=${num}&date>=${encodeURIComponent(KB.iso(s0))}&date<=${encodeURIComponent(KB.iso(e0))}`); }
    catch (e) { continue; }
    const pts = []; let hint = -1, prevS = null, dist = 0, last = null;
    for (const p of loc) {
      if (!p.x && !p.y) continue;
      if (last && p.x === last.x && p.y === last.y) continue; last = p;
      tr.toLocal(p.x / 10, p.y / 10, (p.z || 0) / 10, v);
      const pr = tr.project(v, hint); hint = pr.i;
      if (prevS != null) dist += wrapD(pr.s - prevS, tr.length);
      else dist = pr.s > tr.length / 2 ? pr.s - tr.length : pr.s;
      prevS = pr.s;
      pts.push([Math.round((KB.isoMs(p.date) - s0)), Math.round(dist * 10) / 10, Math.round(pr.lat * 10) / 10]);
    }
    if (pts.length < 40) continue;
    const span = pts[pts.length - 1][1] - pts[0][1];
    if (span < tr.length * 0.8 || span > tr.length * 1.2) continue; // didn't line up with this circuit
    const d = drivers.find(x => x.driver_number === num) || {};
    out.push({ tla: d.name_acronym || String(num), color: KB.hexColor(d.team_colour, '#9aa5ab'), T: lap.lap_duration * 1000, pts });
  }
  if (!out.length) throw new Error('No laps from this session lined up with the circuit');
  try { store.set(ck, out); } catch (e) {}
  return out;
}
function ghostAt(g, tMs) { // distance and side offset at time tMs into their lap
  const a = g.pts, T = g.T, loops = Math.floor(tMs / T), u = tMs - loops * T;
  let lo = 0, hi = a.length - 1;
  while (lo < hi - 1) { const m = (lo + hi) >> 1; if (a[m][0] <= u) lo = m; else hi = m; }
  const p = a[lo], q = a[hi], f = q[0] > p[0] ? clamp((u - p[0]) / (q[0] - p[0]), 0, 1) : 0;
  return { dist: loops * D.track.length + p[1] + (q[1] - p[1]) * f, lat: p[2] + (q[2] - p[2]) * f };
}

/* ---------------- Online rooms ---------------- */
const Net = {
  ws: null, id: null, host: null, code: '', peers: [], offset: 0, rttBest: 1e9, setup: null, startAt: null, finishes: new Map(),
  url(code) {
    const r = KB.relayInfo(); if (!r) return null;
    return r.base.replace(/^http/, 'ws') + '/room?code=' + encodeURIComponent(code) + '&key=' + encodeURIComponent(r.key);
  },
  now() { return Date.now() + this.offset; },
  connect(code) {
    const u = this.url(code);
    if (!u) { toast('Online races use your relay. Enter the relay key under Live first.', 7000); return; }
    this.leave();
    this.code = code; this.peers = []; this.setup = null; this.startAt = null; this.finishes = new Map(); D.remotes.clear();
    const ws = this.ws = new WebSocket(u);
    ws.onopen = () => {
      this.send({ t: 'hello', name: playerName(), color: cfg.color });
      clearInterval(this.pingT); this.pingT = setInterval(() => this.send({ t: 'ping', c: Date.now() }), 2000);
      this.send({ t: 'ping', c: Date.now() });
    };
    ws.onmessage = e => { let m; try { m = JSON.parse(e.data); } catch (err) { return; } this.onMsg(m); };
    ws.onclose = () => { if (this.ws === ws) { this.ws = null; clearInterval(this.pingT); UI.lobby('Disconnected from the room.'); } };
    UI.lobby('Connecting…');
  },
  leave() { const R = raceBets(); if (R && this.ws) R.void(); const w = this.ws; this.ws = null; clearInterval(this.pingT); if (w) try { w.close(); } catch (e) {} for (const r of D.remotes.values()) dropMeshes(r); D.remotes.clear(); },
  send(m) { if (this.ws && this.ws.readyState === 1) this.ws.send(JSON.stringify(m)); },
  isHost() { return this.id != null && this.id === this.host; },
  onMsg(m) {
    if (m.t === 'welcome') { this.id = m.you; this.host = m.host; this.peers = m.peers || []; if (m.setup) this.applySetup(m.setup); UI.lobby(); }
    else if (m.t === 'roster') {
      this.host = m.host; this.peers = m.peers;
      for (const [id, r] of D.remotes) if (!r.bot && !this.peers.some(p => p.id === id)) { dropMeshes(r); D.remotes.delete(id); }
      UI.lobby();
    }
    else if (m.t === 'pong') { const now = Date.now(), rtt = now - m.c; if (rtt < this.rttBest * 1.5) { this.rttBest = Math.min(this.rttBest, rtt); this.offset = m.s - (m.c + rtt / 2); } }
    else if (m.t === 'setup') { this.applySetup(m.setup); UI.lobby(); }
    else if (m.t === 'start') { this.startAt = m.at || null; this.grid = m.grid || []; const R = raceBets(); if (R) R.close(); if (this.trackP) this.trackP.then(() => startRace('online')); else startRace('online'); } // the desert stage may still be being made here
    else if (m.t === 'seated') {
      this.readyN = m.n; this.readyOf = m.of;
      if (D.preStart) drawStartCard();
      else if (D.kind === 'online' && !this.startAt && m.n < m.of) toast(`${m.n} of ${m.of} drivers ready…`, 2500);
      if (this.isHost() && !D.preStart && D.kind === 'online' && !this.startAt && m.n >= m.of) this.send({ t: 'go' }); // a flat-screen host has no Start button: go once all are ready
    }
    else if (m.t === 'go') { this.startAt = m.at; D.goHold = 0.6 + (m.at % 1000) / 1000 * 1.6; if (D.boarding) board(true); endPreStart(); toast('Everyone’s ready. Lights!', 2500); }
    else if (m.t === 'lobby') { this.startAt = null; if (D.state !== 'menu') { endRace(); openMenu(); } UI.lobby(); }
    else if (m.t === 'state') {
      if (m.id === this.id) return;
      let r = D.remotes.get(m.id);
      if (!r) {
        const p = this.peers.find(x => x.id === m.id) || {};
        r = { id: m.id, buf: [], remote: true, x: 0, z: 0, h: 0, v: 0, dist: -1e9, lat: 0, veh: m.s && m.s.k };
        addMeshes(r, p.color || '#9aa5ab', (p.name || '???').slice(0, 3).toUpperCase(), 1); D.remotes.set(m.id, r);
      }
      r.buf.push(m.s); if (r.buf.length > 40) r.buf.shift();
    }
    else if (m.t === 'finish') { this.finishes.set(m.id, m.time); }
    else if (m.t === 'bots' && Array.isArray(m.b) && !this.isHost()) { // the host's bots, shown like friends' cars
      for (const b of m.b.slice(0, 12)) {
        const [id, tla, color, x, z, y, h, v, dist, lat, k] = b; let r = D.remotes.get(id);
        if (!r) { r = { id, bot: true, buf: [], remote: true, x: 0, z: 0, h: 0, v: 0, dist: -1e9, lat: 0, veh: typeof k === 'string' ? k : undefined }; addMeshes(r, /^#[0-9a-f]{6}$/i.test(color) ? color : '#9aa5ab', String(tla).slice(0, 3), 1); D.remotes.set(id, r); }
        r.buf.push({ ts: m.ts, x, z, y, h, v, dist, lat }); if (r.buf.length > 40) r.buf.shift();
      }
    }
  },
  applySetup(s) {
    this.setup = s;
    if (s && s.rally) { // the desert stage: every headset makes the same one
      if (D.track && D.track.rally && String(D.track.circuitKey) === String(s.circuitKey)) return; // the host's stage (its key says which)
      this.trackP = KB.loadRally().then(() => { RL().preload(); return RL().makeTrack(s.circuitKey); }).then(tr => { KB.setTrack(tr); setDriveTrack(tr, s.name); }).catch(e => toast('Could not build the desert stage: ' + e.message, 7000)).finally(() => { this.trackP = null; });
      return;
    }
    if (!s || !s.outline) return;
    if (D.track && String(D.track.circuitKey) === String(s.circuitKey) && Math.abs(D.track.raw.length - s.outline.length) < 3) return;
    try {
      const tr = new KB.Track(s.outline.map(p => ({ x: p[0], y: p[1], z: p[2] })), s.circuitKey);
      KB.cacheTrack(tr); KB.setTrack(tr); setDriveTrack(tr, s.name);
    } catch (e) { toast('Could not build the host’s circuit: ' + e.message, 7000); }
  },
  publishSetup() {
    if (!D.track || !this.isHost()) return;
    if (D.track.rally) { this.send({ t: 'setup', setup: { circuitKey: D.track.circuitKey, rally: true, name: D.trackName || 'Desert rally', laps: 1, aiLevel: cfg.aiLevel, g: cfg.rallyG || 3 } }); return; }
    this.send({ t: 'setup', setup: { circuitKey: D.track.circuitKey, name: D.trackName || 'Circuit', laps: cfg.laps, pits: !!cfg.pits, aiLevel: cfg.aiLevel, hc: window.KBGarage && KBGarage.look() === 'gt' ? 'gt' : !!(window.KBGarage && KBGarage.look() === 'lemans'), outline: KB.packTrack(D.track) } }); // the host's bot level (and its rules) apply to everyone
  },
  sendBots() {
    const now = performance.now(); if (now - (this.lastBots || 0) < 95) return; this.lastBots = now;
    const r = v => Math.round(v * 100) / 100;
    this.send({ t: 'bots', ts: this.now(), b: D.ais.map(a => [a.botId, a.tla, a.color, r(a.x), r(a.z), r(a.y), Math.round(a.h * 1000) / 1000, Math.round(a.v * 10) / 10, Math.round(a.dist * 10) / 10, Math.round(a.lat * 10) / 10, a.veh || 0]) });
  },
  sendState(c) {
    const now = performance.now(); if (now - (this.lastSend || 0) < 95) return; this.lastSend = now;
    this.send({ t: 'state', s: { ts: this.now(), x: Math.round(c.x * 100) / 100, z: Math.round(c.z * 100) / 100, y: Math.round(c.y * 100) / 100, h: Math.round(c.h * 1000) / 1000, v: Math.round(c.v * 10) / 10, dist: Math.round(c.dist * 10) / 10, lat: Math.round(c.lat * 10) / 10, k: c.veh } });
  },
  interp(r) {
    const t = this.now() - 150, b = r.buf; if (!b.length) return false;
    let i = b.length - 1; while (i > 0 && b[i].ts > t) i--;
    const p = b[i], q = b[Math.min(i + 1, b.length - 1)];
    const f = q.ts > p.ts ? clamp((t - p.ts) / (q.ts - p.ts), 0, 1.2) : 0;
    r.x = p.x + (q.x - p.x) * f; r.z = p.z + (q.z - p.z) * f; r.y = p.y + (q.y - p.y) * f;
    r.h = p.h + wrapA(q.h - p.h) * f; r.v = p.v; r.dist = p.dist + (q.dist - p.dist) * f; r.lat = p.lat;
    return this.now() - b[b.length - 1].ts < 5000;
  }
};
const playerName = () => (cfg.name || (window.KBHang && KBHang.name && KBHang.active() && KBHang.name()) || 'You').trim().slice(0, 12) || 'You';
const playerTla = () => playerName().replace(/[^a-z0-9]/gi, '').slice(0, 3).toUpperCase() || 'YOU';
const roomCode = () => { const A = 'ABCDEFGHJKMNPQRSTUVWXYZ'; let s = ''; for (let i = 0; i < 4; i++) s += A[Math.floor(Math.random() * A.length)]; return s; };

/* ---------------- Circuit ---------------- */
function setDriveTrack(tr, name) {
  if (!tr.pit && !tr.rally && !tr.open && window.KBPitLane) tr.pit = KBPitLane(tr, null, null); // no circuit model (yet): a pit lane of our own
  D.track = tr; D.prof = Sim.buildProfile(tr); D.profs = {};
  if (name) D.trackName = name;
  const b = store.get('drive:best:' + tr.circuitKey + ':' + Math.round(tr.keyLen || tr.length), null);
  D.ttBest = b ? b.time : null; D.ownGhost = b && b.ghost ? b : null;
  buildBoards(tr);
  UI.refresh && UI.refresh();
}
async function loadCircuitFor(sess) {
  if (sess && (sess.desert || (RL() && RL().isKey(sess.circuit_key)))) { // the desert rally stage: made here, not from timing data
    await KB.loadRally(); RL().preload();
    const tr = await RL().makeTrack(sess.stage != null ? sess.stage : sess.circuit_key); KB.setTrack(tr); setDriveTrack(tr, 'Desert: ' + tr.stageName); return;
  }
  if (sess && window.KBNring && (sess.ownline || KBNring.isKey(sess.circuit_key))) { // the Nürburgring (test track): its model's own line
    const tr = await KBNring.track(); KB.setTrack(tr); setDriveTrack(tr, 'Nürburgring'); return;
  }
  if (sess && window.KBLeMans && (sess.lemans || KBLeMans.isKey(sess.circuit_key))) { // Le Mans: its model's own line, no timing data
    const tr = await KBLeMans.track(); KB.setTrack(tr); setDriveTrack(tr, 'Le Mans'); return;
  }
  let tr = KB.cachedTrack(sess.circuit_key) || await KB.sharedTrack(sess.circuit_key);
  if (!tr) { try { const raw = await KB.outlineFromSession(sess.session_key); if (raw) { tr = new KB.Track(raw, sess.circuit_key); KB.cacheTrack(tr); } } catch (e) { tr = null; } }
  if (!tr && KB.trackForCircuit) tr = await KB.trackForCircuit(sess.circuit_key, sess.session_key); // this session's positions were too coarse: another session there (other years too)
  if (!tr) throw new Error('No lap data to draw this circuit. Try another session there.');
  KB.setTrack(tr); setDriveTrack(tr, sess.circuit_short_name || sess.location);
}

/* ---------------- Race control ---------------- */
// The pit lane on the ground for a pit stop race: dark tarmac with white edges, and the yellow box. Most circuit models'
// road maps hold only the racing surface, so the lane is often one of our own (pitlane.js) and this is all there is of it.
function showPitLane() {
  const tr = D.track, pit = tr && tr.pit, on = !!(D.active && D.pits && pit);
  if (D.pitVis && (D.pitVis.pit !== pit || !on)) { KB.modelGroup.remove(D.pitVis.model); KB.realWorld.remove(D.pitVis.real); D.pitVis = null; }
  if (!on || D.pitVis) return;
  const P = pit.pts, n = P.length, hAt = (x, z, j) => { const h = tr.hAt ? tr.hAt(x, z) : null; return (h ?? Sim.trackY(tr, pit.s[j])) + 0.06; };
  const strip = (w0, w1, a0, a1, color, lift) => { // a band from w0 to w1 metres across the lane (left +), between a0 and a1 along it
    const pos = [], idx = [];
    for (let j = 0; j < n; j++) {
      if (pit.cum[j] < a0 - 2 || pit.cum[j] > a1 + 2) continue;
      const a = P[Math.max(0, j - 1)], b = P[Math.min(n - 1, j + 1)]; let dx = b.x - a.x, dz = b.z - a.z; const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l;
      const lx = dz, lz = -dx, y = hAt(P[j].x, P[j].z, j) + lift;
      pos.push(P[j].x + lx * w0, y, P[j].z + lz * w0, P[j].x + lx * w1, y, P[j].z + lz * w1);
    }
    for (let k = 0; k + 1 < pos.length / 6; k++) idx.push(2 * k, 2 * k + 1, 2 * k + 2, 2 * k + 1, 2 * k + 3, 2 * k + 2);
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx);
    return new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2 - lift * 100 }));
  };
  const make = () => {
    const g = new THREE.Group();
    g.add(strip(-3.2, 3.2, 0, pit.len, 0x3b4044, 0), strip(3.0, 3.3, 0, pit.len, 0xe9e6df, 0.01), strip(-3.3, -3.0, 0, pit.len, 0xe9e6df, 0.01),
      strip(-2.4, 2.4, pit.box - 4, pit.box + 4, 0xf2b233, 0.02), strip(-3.0, 3.0, pit.laneFrom - 0.5, pit.laneFrom + 0.5, 0xe9e6df, 0.02), strip(-3.0, 3.0, pit.laneTo - 0.5, pit.laneTo + 0.5, 0xe9e6df, 0.02));
    return g;
  };
  const model = make(), real = KB.onLayer(make(), KB.REAL);
  KB.modelGroup.add(model); KB.realWorld.add(real);
  D.pitVis = { pit, model, real };
}
function clearField() {
  if (RL() && RL().fx) RL().fx.reset(); // the desert's dust and tyre tracks
  for (const [id, r] of D.remotes) if (r.bot) { dropMeshes(r); D.remotes.delete(id); }
  for (const a of D.ais) dropMeshes(a); D.ais = [];
  for (const g of D.ghosts) dropMeshes(g); D.ghosts = [];
  if (D.ownGhostEnt) { dropMeshes(D.ownGhostEnt); D.ownGhostEnt = null; }
  if (D.player) dropMeshes(D.player);
}
function gridSlot(k) { return D.rally ? { s: -12 - 12 * k, lat: k % 2 ? -4.5 : 4.5 } : { s: -14 - 8 * k, lat: k % 2 ? -2.6 : 2.6 }; } // the desert: a mass start, wider apart
// the rally vehicles' handling, and the speed plan for each kind (bots of every kind, and the assists for yours)
const profFor = k => D.profs[k] || (D.profs[k] = Sim.buildProfile(D.track, RL().spec(k).ph));
const bestKey = tr => 'drive:best:' + tr.circuitKey + ':' + Math.round(tr.keyLen || tr.length) + ':' + D.player.veh;
function setVehicle(ent, k) { ent.veh = k; ent.vk = RL().spec(k).ph; ent.prof = profFor(k); return ent; }
// Gravity on the desert stage: 3 is real, 1 is three times as strong, 5 a third as strong (2 and 4 in between)
const gravityK = n => Math.pow(3, (3 - clamp(Math.round(n) || 3, 1, 5)) / 2);
const EYE0 = { x: 0, y: 0.84, z: -0.15 }, WHEEL0 = { y: 0.64, z: 0.30, tilt: 0.3, gw: 0.14, lock: 1.15 };
function setCabin(k) { // where you sit and where the wheel is: the race car's cockpit, or the rally vehicle's cab
  const S = k && RL() ? RL().spec(k) : null;
  // the bike's bars work like a wheel laid flat, square to the fork's raked axis (rally.js steer): your hands lock onto its grips and steer it by turning it
  // about its middle, which needs far less turn than a wheel (lock: the hands' turn for full steering)
  Object.assign(EYE, S ? S.eye : EYE0);
  Object.assign(WHEEL, WHEEL0, S && S.wheel ? S.wheel : S && S.bars ? { y: S.bars.y, z: S.bars.z, tilt: S.steer ? Math.atan2(S.steer.a[1], -S.steer.a[2]) : Math.PI / 2, gw: S.bars.w, lock: 0.5 } : {});
  D.noWheel = !!(S && S.bars); D.bars = !!(S && S.bars); // no race wheel drawn on the bike: its own bars are there
}
function startRace(kind) {
  const tr = D.track; if (!tr) { toast('Load a circuit first.'); return; }
  clearField(); Snd.start();
  D.gear = 1; D.wheelFitted = false; D.kind = kind || cfg.type; D.pro = D.kind === 'ai' ? cfg.aiLevel === 'pro' : D.kind === 'online' && (Net.grid || []).some(g => typeof g === 'string' && g[0] === 'b') && (Net.isHost() ? cfg.aiLevel : Net.setup && Net.setup.aiLevel) === 'pro'; D.raceT = 0; D.lightsT = 0; D.accum = 0; D.results = null; D.finishT = null; D.fieldT = 0;
  D.lap = { n: 0, start: 0, best: D.kind === 'tt' ? D.ttBest : null, last: null, sectors: [], invalid: false, sectorStart: 0, lastSectors: [] };
  D.ghostRec = [];
  D.rally = !!(tr.rally && RL()); D.wp = 0; D.pen = 0;
  // hypercars on a circuit: only from the Le Mans garage (a dev preview), or online the host's choice for everyone
  // and GT cars only from the GT garage (also a dev preview): D.cls is the class the field races
  const gtOn = kind === 'online' && !Net.isHost() ? !!(Net.setup && Net.setup.hc === 'gt') : !!(window.KBGarage && KBGarage.look() === 'gt');
  D.hyper = !D.rally && !!(RL() && RL().HYPER) && (kind === 'online' && !Net.isHost() ? !!(Net.setup && Net.setup.hc) : !!(window.KBGarage && /^(lemans|gt)$/.test(KBGarage.look())));
  if (D.hyper && gtOn && !RL().GT) D.hyper = false;
  D.cls = D.hyper ? RL().cls(gtOn) : null;
  setCabin(D.rally ? RL().veh() : D.hyper ? D.cls.veh() : null);
  if (D.rally) { const n = kind === 'online' && Net.setup && Net.setup.g ? Net.setup.g : cfg.rallyG || 3; tr.g = 9.81 * gravityK(n); } // online: the host's
  let slot = 0, field = 1;
  if (D.kind === 'ai') {
    field = cfg.rivals + 1;
    slot = cfg.gridPos === 'front' ? 0 : cfg.gridPos === 'middle' ? Math.floor(field / 2) : field - 1;
  }
  if (D.kind === 'online') {
    const ids = (Net.grid && Net.grid.length ? Net.grid : Net.peers.map(p => p.id));
    slot = Math.max(0, ids.indexOf(Net.id)); field = ids.length;
  }
  const rolling = !D.rally && (D.kind === 'tt' || D.kind === 'ghosts'); // a rally stage always starts standing
  if (rolling) D.player = Sim.newCar(tr, -320, 0, 45);
  else { const g = D.rally && D.kind === 'tt' ? { s: -6, lat: 0 } : gridSlot(slot); D.player = Sim.newCar(tr, g.s, g.lat, 0); }
  D.player.isPlayer = true;
  if (D.hyper) { // a hypercar keeps its own best lap (and ghost) on each circuit, apart from the formula car's
    setVehicle(D.player, D.cls.veh()); D.prof = D.player.prof;
    if (D.kind === 'tt') { const b = store.get(bestKey(tr), null); D.ttBest = b ? b.time : null; D.ownGhost = b && b.ghost ? b : null; D.lap.best = D.ttBest; }
  }
  if (D.rally) {
    setVehicle(D.player, RL().veh()); D.prof = D.player.prof;
    if (D.kind === 'tt') { const b = store.get('drive:best:' + tr.circuitKey + ':' + D.player.veh, null); D.ttBest = b ? b.time : null; D.ownGhost = b && b.ghost ? b : null; D.lap.best = D.ttBest; } // best stage per vehicle
  }
  addMeshes(D.player, cfg.color, playerTla(), 1);
  if (D.kind === 'ai') {
    let k = 0;
    for (let n = 0; n < field; n++) {
      if (n === slot) continue;
      const g = gridSlot(n), i = k++;
      const ai = Object.assign(Sim.newCar(tr, g.s, g.lat, 0), { wait: 0.15 + Math.random() * 0.35,
        lv: Sim.AI_LV[cfg.aiLevel] || Sim.AI_LV.amateur, skill: (Sim.AI_LV[cfg.aiLevel] || Sim.AI_LV.amateur).pace * (0.975 + Math.random() * 0.025) * (1 - n * 0.002), tla: AI_NAMES[i % AI_NAMES.length], nx: 0, nz: 0 });
      if (D.rally) setVehicle(ai, RL().KINDS[(i + 1) % 4]); // a mixed field: cars, trucks, buggies and bikes
      else if (D.hyper) setVehicle(ai, D.cls.list[(i + 1) % D.cls.list.length]);
      addMeshes(ai, AI_COLORS[i % AI_COLORS.length], ai.tla, 1);
      D.ais.push(ai);
    }
  }
  if (D.kind === 'online' && Net.isHost()) { // bots on a friends' grid: the host drives them and sends where they are
    const ids = Net.grid || []; let k = 0;
    ids.forEach((bid, n) => {
      if (typeof bid !== 'string' || bid[0] !== 'b') return;
      const g = gridSlot(n), i = k++;
      const ai = Object.assign(Sim.newCar(tr, g.s, g.lat, 0), { botId: bid, wait: 0.15 + Math.random() * 0.35,
        lv: Sim.AI_LV[cfg.aiLevel] || Sim.AI_LV.amateur, skill: (Sim.AI_LV[cfg.aiLevel] || Sim.AI_LV.amateur).pace * (0.975 + Math.random() * 0.025) * (1 - n * 0.002), tla: AI_NAMES[i % AI_NAMES.length], nx: 0, nz: 0 });
      if (D.rally) setVehicle(ai, RL().KINDS[(i + 1) % 4]); else if (D.hyper) setVehicle(ai, D.cls.list[(i + 1) % D.cls.list.length]);
      addMeshes(ai, AI_COLORS[i % AI_COLORS.length], ai.tla, 1); D.ais.push(ai);
    });
  }
  if (D.kind === 'ghosts') {
    for (const g of D.fieldGhosts || []) { const e = { g, dist: -1e9, lat: 0, v: 0 }; addMeshes(e, g.color, g.tla, 0.55); D.ghosts.push(e); }
  }
  if (D.kind === 'tt' && cfg.ownGhost && D.ownGhost) { D.ownGhostEnt = { dist: 0, veh: D.ownGhost.veh || (D.player && D.player.veh) }; addMeshes(D.ownGhostEnt, '#E9E6DF', 'PB', 0.4); }
  // pit stops (races of 2 laps or more, on a circuit with a pit lane): tyres wear, at least one stop for fresh ones or +30 s
  const pit = tr.pit, laps = cfg.laps;
  D.pits = !D.rally && !rolling && !!pit && laps >= 2 && (D.kind === 'online' && !Net.isHost() ? !!(Net.setup && Net.setup.pits) : !!cfg.pits);
  for (const car of [D.player, ...D.ais]) {
    Object.assign(car, { pitOn: D.pits, wear: 0, wearDist: 0.55 * laps * tr.length, pitDone: false, inPit: false, wantPit: false, pitAt: null });
    if (D.pits && !car.isPlayer) { // each computer car stops once, somewhere between a third and two thirds of the race
      const lo = Math.max(1, Math.ceil(laps * 0.35)), hi = Math.max(lo, Math.min(laps - 1, Math.floor(laps * 0.7)));
      car.pitAt = (lo + Math.floor(Math.random() * (hi - lo + 1))) * tr.length + wrapD(pit.sIn, tr.length) - 350;
      const nb = D.ais.indexOf(car); // its team's box: spread along the lane either side of yours (the yellow one)
      car.boxA = clamp(pit.box + (nb % 2 ? 1 : -1) * 14 * (1 + (nb >> 1) % 4), pit.laneFrom + 15, pit.laneTo - 15);
    }
  }
  showPitLane();
  if (D.pits) setTimeout(() => toast(`Pit stop race: tyres wear and lose grip. Stop at least once for fresh tyres or get +30 s. The pit lane is on the ${pit.side > 0 ? 'left' : 'right'}; 80 km/h limit; stop in the yellow box.`, 8000), 1500);
  D.state = rolling ? 'race' : 'lights';
  D.goHold = 0.6 + Math.random() * 1.6;
  if (D.kind === 'online' && Net.startAt) { const ms = Net.startAt % 1000; D.goHold = 0.6 + ms / 1000 * 1.6; }
  D.lapStarted = !rolling; // rolling starts begin timing at the line
  if (!rolling) D.lap.start = 0;
  closeMenu();
  // In the headset you start standing beside your car and get in yourself; the lights wait for you (and, with friends,
  // for everyone). The seat is measured half a second later, once the garage has let go of where it put you.
  // In the headset you're put straight into your seat with a card in front of you: Recenter, Ready, and (with friends)
  // the host's Start once everyone is ready. The lights wait. The seat is measured half a second later, once the garage
  // has let go of where it put you.
  D.boarding = false; D.boardT = performance.now();
  D.preStart = renderer.xr.isPresenting && fullSizeXR() && D.view === 'cockpit'; D.ready = false; Net.readyN = 0; Net.readyOf = D.kind === 'online' ? Math.max(1, Net.peers.length) : 1;
  if (D.preStart) { D.inCar = true; drawStartCard(); }
  if (renderer.xr.isPresenting) { D.seat = null; D.seatWait = 0.5; }
  if (D.pro) setTimeout(() => toast(D.handsDriving ? 'Pro bots. Hand tracking keeps auto pedals and gears.' : 'Pro bots, pro rules: manual gears, no assists, wheelspin and lock-ups on.', 5000), D.preStart ? 6000 : 400);
  if (D.preStart) setTimeout(() => toast('Sit comfortably. Recenter if the car isn’t round you, then press Ready.', 6000), 600);
  else if (D.kind === 'online' && !Net.startAt) Net.send({ t: 'seated' });
  UI.hud(true);
}
/* ---- the card in front of you before the start (headset, cockpit) ---- */
if (!CanvasRenderingContext2D.prototype.roundRect) CanvasRenderingContext2D.prototype.roundRect = function (x, y, w, h) { this.rect(x, y, w, h); }; // older browsers: square corners
const SCW = 1024, SCH = 500, scCv = document.createElement('canvas'); scCv.width = SCW; scCv.height = SCH;
const scTex = new THREE.CanvasTexture(scCv);
const startCard = new THREE.Mesh(new THREE.PlaneGeometry(0.66, 0.66 * SCH / SCW), new THREE.MeshBasicMaterial({ map: scTex, transparent: true, depthTest: false }));
startCard.renderOrder = 1001; startCard.visible = false; scene.add(startCard);
let scHits = [], scHover = -1, scLoading = false;
// while the circuit model loads: you sit in a dark room with the card, not under a half-built track
const loadShade = new THREE.Mesh(new THREE.SphereGeometry(3, 24, 16), new THREE.MeshBasicMaterial({ color: 0x0a0e12, side: THREE.BackSide, depthTest: false }));
loadShade.renderOrder = 1000; loadShade.visible = false; scene.add(loadShade);
function drawStartCard() {
  const c = scCv.getContext('2d'), online = D.kind === 'online', host = online && Net.isHost(), n = Net.readyN || 0, of = Net.readyOf || 1, all = n >= of;
  c.clearRect(0, 0, SCW, SCH);
  c.fillStyle = 'rgba(10,14,18,0.9)'; c.beginPath(); c.roundRect(0, 0, SCW, SCH, 36); c.fill();
  scHits = [];
  const b = (x, y, w, h, label, on, enabled, fn) => {
    const k = scHits.length; scHits.push({ x, y, w, h, fn: enabled ? fn : null });
    c.fillStyle = !enabled ? '#2a3238' : on ? '#2fd27a' : scHover === k ? '#3a4a55' : '#26323a'; c.beginPath(); c.roundRect(x, y, w, h, 24); c.fill();
    c.strokeStyle = enabled ? (on ? '#2fd27a' : '#3ff4ff') : '#3a444a'; c.lineWidth = 4; c.stroke();
    c.fillStyle = !enabled ? '#6b777e' : on ? '#06140c' : '#F2F5F7'; c.font = '700 64px "Barlow Condensed", sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.fillText(label, x + w / 2, y + h / 2 + 2);
  };
  const loading = !!(KB.circuitLoading && KB.circuitLoading()); scLoading = loading;
  b(36, 36, 460, 200, '⟲ Recenter', false, true, () => { recenter(); toast('Recentred.', 1500); });
  b(528, 36, 460, 200, loading ? 'Loading…' : D.ready ? '✓ Ready' : 'Ready', D.ready, !loading, pressReady);
  c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillStyle = '#C9D3D8'; c.font = '500 40px Barlow, sans-serif';
  if (host) b(36, 268, 952, 196, all ? 'Start race' : `Start race (${n} of ${of} ready)`, false, all, () => Net.send({ t: 'go' }));
  else if (online) c.fillText(D.ready ? `${n} of ${of} ready · the host starts the race` : `${n} of ${of} ready · press Ready when you’re set`, SCW / 2, 366);
  else c.fillText(loading ? 'Loading the circuit…' : 'Press Ready to start the lights', SCW / 2, 366);
  scTex.needsUpdate = true;
}
function pressReady() {
  if (window.KBSfx) KBSfx('click');
  if (D.kind !== 'online') { endPreStart(); return; } // on your own: the lights start now
  D.ready = !D.ready; Net.send({ t: D.ready ? 'seated' : 'unseated' }); drawStartCard();
}
function endPreStart() { if (!D.preStart) return; D.preStart = false; startCard.visible = false; }
function startCardTick() {
  const loading = !!(KB.circuitLoading && KB.circuitLoading());
  if (loading !== scLoading && D.preStart) drawStartCard();
  loadShade.visible = !!(D.preStart && loading && D.seat && renderer.xr.isPresenting);
  if (loadShade.visible) loadShade.position.copy(D.seat.pos);
  if (!D.preStart || !D.seat || !renderer.xr.isPresenting) { startCard.visible = false; return; }
  seatTo(0, -0.04, 0.85, startCard.position); startCard.lookAt(D.seat.pos); startCard.visible = true;
}
function startCardHit(ctl) {
  rm.identity().extractRotation(ctl.matrixWorld);
  ray.ray.origin.setFromMatrixPosition(ctl.matrixWorld); ray.ray.direction.set(0, 0, -1).applyMatrix4(rm);
  const hit = startCard.visible ? ray.intersectObject(startCard, false)[0] : null; if (!hit || !hit.uv) return { hit: null, k: -1 };
  const px = hit.uv.x * SCW, py = (1 - hit.uv.y) * SCH;
  return { hit, k: scHits.findIndex(q => px >= q.x && px <= q.x + q.w && py >= q.y && py <= q.y + q.h) };
}
function board(force) {
  if (!D.boarding || (!force && performance.now() - (D.boardT || 0) < 900)) return; // not the same click that pressed Start
  D.boarding = false; D.inCar = true; recenter();
  if (window.KBSfx) KBSfx('click');
  if (D.kind === 'online' && !Net.startAt) { Net.send({ t: 'seated' }); toast('You’re in. Waiting for the others…', 3000); }
}
function endRace() { endPreStart(); D.state = 'menu'; Snd.stop(); clearField(); UI.hud(false); UI.lights(-1); }
function togglePause() {
  if (!D.active) return;
  if (D.state === 'race' || D.state === 'lights' || D.state === 'finished') {
    if (D.kind === 'online') { D.menuOpen ? closeMenu() : openMenu(); return; } // online races don't pause
    D.paused = !D.paused; D.paused ? openMenu() : closeMenu();
  } else { D.menuOpen ? (D.track && closeMenu()) : openMenu(); }
}
function openMenu() { D.menuOpen = true; D.xrMenu = true; UI.menu(true); Snd.update(0, 0, false); placeXrMenu(); }
function closeMenu() { D.menuOpen = false; D.xrMenu = false; D.paused = false; UI.menu(false); }

function standings() {
  const L = D.track.length, rows = [];
  const add = (id, tla, color, dist, fin, you) => rows.push({ id, tla, color, dist, fin, you });
  if (D.player) add('you', playerTla(), cfg.color, D.player.dist, D.finishT, true);
  for (const a of D.ais) add(a.tla, a.tla, a.color, a.dist, a.fin ?? null, false);
  for (const g of D.ghosts) if (g.dist > -1e8) add(g.tla, g.tla, g.color, g.dist, null, false);
  if (D.kind === 'online') for (const [id, r] of D.remotes) add(id, r.tla, r.color, r.dist, Net.finishes.get(id) ?? null, false);
  rows.sort((a, b) => (a.fin != null && b.fin != null) ? a.fin - b.fin : (a.fin != null ? -1 : b.fin != null ? 1 : b.dist - a.dist));
  const lead = rows[0];
  for (const r of rows) {
    if (r === lead) r.gap = ''; else if (r.fin != null && lead.fin != null) r.gap = '+' + ((r.fin - lead.fin) / 1000).toFixed(1);
    else { const d = lead.dist - r.dist; r.gap = d > L ? '+' + Math.floor(d / L) + ' lap' + (d >= 2 * L ? 's' : '') : '+' + (d / Math.max(30, D.player ? D.player.v : 50)).toFixed(1); }
  }
  return rows;
}

/* ---------------- Per-step race logic ---------------- */
const tmpV = new THREE.Vector3();
/* Smooth motion: the physics runs in fixed 1/120 s steps, but the headset draws at 72-120 frames a second, so a frame gets
   one step, then two, then none: every car (yours, which the camera rides on, included) moved in uneven jumps and the
   cars around you looked choppy. Now each frame shows every car part-way between its last two steps, by how far time has
   got into the next one; the true positions come back before the physics runs again. */
function snapPrev(e) { e._p = [e.x, e.y, e.z, e.h]; }
function smooth(ents, a) {
  for (const e of ents) {
    if (!e._p) continue; e._t = [e.x, e.y, e.z, e.h];
    e.x = e._p[0] + (e.x - e._p[0]) * a; e.y = e._p[1] + (e.y - e._p[1]) * a; e.z = e._p[2] + (e.z - e._p[2]) * a; e.h = e._p[3] + wrapA(e.h - e._p[3]) * a; e._s = e.x;
  }
}
function unsmooth(ents) { for (const e of ents) if (e._t) { if (e.x !== e._s) { e._t = null; continue; } /* moved by something else (a reset): keep that */ e.x = e._t[0]; e.y = e._t[1]; e.z = e._t[2]; e.h = e._t[3]; e._t = null; } }
function simStep(dt, inp) {
  const tr = D.track, L = tr.length, P = D.prof, c = D.player;
  if (D.boarding || D.preStart) { // everything waits until you're ready, sitting on the road (its heights can change while the circuit model loads)
    if (D.state === 'lights') UI.lights(0);
    for (const a of [c, ...(D.ais || [])]) if (a && a.prevS != null) a.y = Sim.carY(tr, a, a.prevS);
    return;
  }
  if (D.state === 'lights') {
    let lt;
    if (D.kind === 'online' && Net.startAt) lt = (Net.now() - Net.startAt) / 1000;
    else if (D.kind === 'online') { UI.lights(0); c.v = 0; return; } // held until every driver is in their car
    else lt = (D.lightsT += dt);
    UI.lights(lt < 0 ? 0 : Math.min(5, Math.floor(lt) + 1));
    if (lt >= 5 + D.goHold) { D.state = 'race'; D.raceT = 0; UI.lights(-1); UI.flash('Go!'); }
    else { c.v = 0; return; } // held on the grid until the lights go out
  }
  const racing = D.state === 'race' || D.state === 'finished';
  if (racing) D.raceT += dt;
  c.slip = (!!cfg.slip || proRules()) && D.state !== 'finished';
  Sim.stepCar(c, D.state === 'finished' ? { steer: inp.steer, throttle: 0, brake: 0.25 } : inp, dt, tr);
  if (c.pitEvt) { // the pit lane
    const e = c.pitEvt; c.pitEvt = null;
    if (D.state === 'race') UI.flash(e === 'in' ? 'Pit lane · 80 km/h' : e === 'tyres' ? 'Fresh tyres' : e === 'through' ? 'No stop: tyres not changed' : 'Out of the pits');
    if (window.KBLog) KBLog(`pits: ${e} at ${fmt(D.raceT)}, tyres ${Math.round((1 - Math.min(1, c.wear)) * 100)}%`);
  }
  if (D.rally) rallyStep(c); else lapTiming(c, L, tr);
  rivalsAndNet(c, dt, tr, P, L);
}
// The desert stage: pass each numbered waypoint gate in order (within its width of the route; missing one costs 30 s),
// and the stage ends at the finish arch. A time trial keeps your best stage and its ghost.
function rallyStep(c) {
  const S = D.track.stage;
  while (D.wp < S.gates.length && c.dist >= S.gates[D.wp].s) {
    const g = S.gates[D.wp++], ok = Math.abs(c.lat) <= g.w;
    if (ok) UI.flash(`Waypoint ${g.n} ✓`); else { D.pen += 30; UI.flash(`Missed waypoint ${g.n} · +30 s`); if (window.KBSfx) KBSfx('deny'); }
    if (window.KBLog) KBLog(`rally: waypoint ${g.n} ${ok ? 'passed' : 'missed'} at ${fmt(D.raceT)} (${Math.abs(c.lat).toFixed(0)} m off the route)`);
  }
  if (D.kind === 'tt' && D.state === 'race') {
    const lt = D.raceT;
    if (!D.ghostRec.length || lt - D.ghostRec[D.ghostRec.length - 1][0] >= 0.1) D.ghostRec.push([Math.round(lt * 1000) / 1000, Math.round(c.x * 10) / 10, Math.round(c.z * 10) / 10, Math.round(c.h * 100) / 100, Math.round(c.y * 10) / 10]);
  }
  if (D.finishT == null && c.dist >= S.len) {
    const t = D.raceT + D.pen; D.finishT = t * 1000; D.lap.last = { time: t, valid: true }; D.lap.n = 1;
    if (D.lap.best == null || t < D.lap.best) {
      D.lap.best = t;
      if (D.kind === 'tt') { const rec = { time: t, ghost: D.ghostRec.slice(), veh: c.veh }; try { store.set('drive:best:' + D.track.circuitKey + ':' + c.veh, rec); } catch (e) {} D.ownGhost = rec; D.ttBest = t; }
    }
    D.state = 'finished';
    UI.flash(D.kind === 'tt' ? 'Stage ' + fmt(t) + (D.pen ? ` (with ${D.pen} s of penalties)` : '') : 'Finished P' + (standings().findIndex(r => r.you) + 1));
    if (D.kind === 'online') Net.send({ t: 'finish', time: D.finishT });
    setTimeout(() => { if (D.active && D.state === 'finished') showResults(); }, 3500);
  }
}
function lapTiming(c, L, tr) {
  // timing
  const lapsDone = Math.floor(c.dist / L);
  if (!D.lapStarted && c.dist >= 0) { D.lapStarted = true; D.lap.start = D.raceT; D.lap.sectorStart = D.raceT; D.lap.invalid = false; c.invalid = false; D.ghostRec = []; D.fieldT0 = D.raceT; }
  if (D.lapStarted && lapsDone > D.lap.n) {
    const t = D.raceT - D.lap.start, valid = !c.invalid;
    D.lap.last = { time: t, valid };
    if (valid && (D.lap.best == null || t < D.lap.best)) {
      D.lap.best = t;
      if (D.kind === 'tt') {
        const rec = { time: t, ghost: D.ghostRec.slice(), veh: c.veh };
        try { store.set(D.hyper ? bestKey(tr) : 'drive:best:' + tr.circuitKey + ':' + Math.round(tr.keyLen || L), rec); } catch (e) {}
        D.ownGhost = rec; D.ttBest = t;
      }
      UI.flash((D.lap.n === 0 && D.kind !== 'tt') ? '' : 'Best lap ' + fmt(t));
    } else if (D.kind === 'tt') UI.flash((valid ? 'Lap ' : 'Lap (track limits) ') + fmt(t));
    D.lap.n = lapsDone; D.lap.start = D.raceT; c.invalid = false; D.ghostRec = [];
    D.lap.lastSectors = D.lap.sectors; D.lap.sectors = []; D.lap.sectorStart = D.raceT;
    if (D.kind !== 'tt' && D.lap.n >= cfg.laps && D.finishT == null) {
      const noStop = D.pits && !c.pitDone;
      D.finishT = (D.raceT + (noStop ? 30 : 0)) * 1000; D.state = 'finished'; UI.flash((noStop ? 'No pit stop: +30 s · ' : '') + 'Finished P' + (standings().findIndex(r => r.you) + 1));
      if (D.kind === 'online') Net.send({ t: 'finish', time: D.finishT });
      setTimeout(() => { if (D.active && D.state === 'finished') showResults(); }, 3500);
    }
  }
  if (D.lapStarted) {
    const sec = Math.floor((((c.dist % L) + L) % L) / (L / 3));
    if (sec > D.lap.sectors.length && sec <= 2) { D.lap.sectors.push(D.raceT - D.lap.sectorStart); D.lap.sectorStart = D.raceT; }
    if (D.kind === 'tt') {
      const lt = D.raceT - D.lap.start;
      if (!D.ghostRec.length || lt - D.ghostRec[D.ghostRec.length - 1][0] >= 0.05) D.ghostRec.push([Math.round(lt * 1000) / 1000, Math.round(c.x * 10) / 10, Math.round(c.z * 10) / 10, Math.round(c.h * 100) / 100, Math.round(c.y * 10) / 10]);
    }
  }
}
function rivalsAndNet(c, dt, tr, P, L) {
  // rivals
  if (D.ais.length) {
    const field = D.ais.concat([c]);
    if (D.state === 'race' || D.state === 'finished') {
      for (const a of D.ais) {
        Sim.stepAI(a, dt, tr, P, field);
        if (a.fin == null && a.dist >= (D.rally ? D.track.stage.len : cfg.laps * L)) { a.fin = (D.raceT + (D.pits && !a.pitDone ? 30 : 0)) * 1000; if (a.botId && D.kind === 'online') Net.send({ t: 'finish', bot: a.botId, time: a.fin }); }
      }
    }
    for (const a of D.ais) Sim.collide(c, a, 0.75);
    for (let x = 0; x < D.ais.length; x++) for (let y = x + 1; y < D.ais.length; y++) Sim.collide(D.ais[x], D.ais[y], 0.5);
  }
  if (D.kind === 'online') {
    for (const r of D.remotes.values()) if (r.live) Sim.collide(c, r, 1);
    Net.sendState(c);
    if (D.ais.length && Net.isHost()) Net.sendBots();
  }
}
function showResults() {
  D.state = 'results'; Snd.stop();
  D.results = standings();
  if (D.kind === 'online') settleRaceBets(D.results);
  UI.results(D.results); openMenu();
}
const fmt = t => { if (t == null) return '–'; const m = Math.floor(t / 60), s = t - m * 60; return (m ? m + ':' + (s < 10 ? '0' : '') : '') + s.toFixed(3); };

/* ---------------- Cameras and views ---------------- */
const driveCam = new THREE.PerspectiveCamera(70, 1, 0.1, 16000); driveCam.layers.set(KB.REAL);
const camPos = new THREE.Vector3(), camLook = new THREE.Vector3(); let camYaw = 0, camInit = false;
function eyeFor(view, c, yaw, out) {
  const f = tmpV.set(Math.sin(yaw), 0, Math.cos(yaw));
  if (view === 'cockpit' && D.rally) { // the rally cab pitches over the dunes and rides its springs: your eyes go with the seat, not level with where it was
    const p = c._pitch || 0, lx = EYE.x || 0, ly = EYE.y + cfg.seatDy + (c.sus || 0), lz = EYE.z + cfg.seatDz;
    const y2 = ly * Math.cos(p) - lz * Math.sin(p), z2 = ly * Math.sin(p) + lz * Math.cos(p);
    return out.set(c.x + lx * Math.cos(yaw) + z2 * Math.sin(yaw), c.y + y2, c.z - lx * Math.sin(yaw) + z2 * Math.cos(yaw));
  }
  if (view === 'cockpit') return out.set(c.x + Math.cos(yaw) * (EYE.x || 0), c.y + EYE.y + cfg.seatDy, c.z - Math.sin(yaw) * (EYE.x || 0)).addScaledVector(f, EYE.z + cfg.seatDz); // your seat, moved as you set it (a rally cab's is off to the left)
  const S = D.rally && c.veh && RL() ? RL().spec(c.veh) : null, k = S ? Math.max(1, S.len / 4.2) : 1;
  return out.set(c.x, c.y + 2.6 * k, c.z).addScaledVector(f, -7.5 * k);
}
function updateFlatCam(dt) {
  KB.setGhostPost(D.view === 'cockpit' && D.player ? D.player.real : null);
  const c = D.player; if (!c) return;
  if (!camInit) { camYaw = c.h; camInit = true; }
  camYaw += wrapA(c.h - camYaw) * (D.view === 'cockpit' ? 1 : Math.min(1, dt * 6));
  eyeFor(D.view, c, camYaw, camPos);
  driveCam.position.copy(camPos);
  const ahead = D.view === 'cockpit' ? 30 : 8;
  camLook.set(c.x + Math.sin(camYaw) * ahead, Sim.trackY(D.track, c.prevS + ahead) + (D.view === 'cockpit' ? 0.85 : 0.9), c.z + Math.cos(camYaw) * ahead);
  driveCam.up.set(0, 1, 0); driveCam.lookAt(camLook);
}
function rcFollow() { // tabletop view on the iPad: keep the camera centred on your car
  const c = D.player; if (!c) return;
  KB.modelGroup.updateMatrixWorld();
  const w = KB.modelGroup.localToWorld(tmpV.set(c.x, c.y, c.z));
  KB.orbit.target.lerp(w, 0.2);
}

// Full-size views in the headset: the world moves so the car's eye point sits where your head was at recentre.
function recenter() {
  if (!renderer.xr.isPresenting) return;
  const h = KB.xrHead(), f = KB.xrForward();
  D.seat = { pos: h.clone(), yaw: Math.atan2(f.x, f.z) };
  placeXrMenu();
}
const seatTo = (x, y, z, out) => {
  const s = D.seat, c = Math.cos(s.yaw), n = Math.sin(s.yaw);
  return out.set(s.pos.x + x * c + z * n, s.pos.y + y, s.pos.z - x * n + z * c);
};
let xrYaw = 0;
const tiltQ = new THREE.Quaternion(), tiltQ2 = new THREE.Quaternion(), tiltQ3 = new THREE.Quaternion(), tiltE = new THREE.Vector3(), yAxis = new THREE.Vector3(0, 1, 0), xAxis = new THREE.Vector3(1, 0, 0);
function placeWorldXR(dt) {
  const c = D.player; if (!c || !D.seat) return;
  KB.sky.layers.enable(0); // (a circuit change while you sat in the car could leave it switched off: you saw your room through the sky)
  if (D.view === 'cockpit') xrYaw = c.h; else xrYaw += wrapA(c.h - xrYaw) * Math.min(1, dt * 4);
  const E = eyeFor(D.view, c, xrYaw, new THREE.Vector3());
  if (D.boarding) E.set(c.x + Math.cos(c.h) * 1.5 - Math.sin(c.h) * 0.3, c.y + 1.55, c.z - Math.sin(c.h) * 1.5 - Math.cos(c.h) * 0.3); // standing beside the cockpit, on the car's left
  const th = D.seat.yaw - xrYaw, g = KB.modelGroup;
  g.scale.setScalar(1);
  if (D.view === 'cockpit' && !D.preStart && c._pitch) { // the car stays level in front of you and the world pitches round it
    tiltQ.setFromAxisAngle(yAxis, D.seat.yaw).multiply(tiltQ2.setFromAxisAngle(xAxis, -c._pitch)).multiply(tiltQ3.setFromAxisAngle(yAxis, -xrYaw));
    g.quaternion.copy(tiltQ); tiltE.copy(E).applyQuaternion(tiltQ);
    g.position.set(D.seat.pos.x - tiltE.x, D.seat.pos.y - tiltE.y, D.seat.pos.z - tiltE.z);
    return;
  }
  g.rotation.set(0, th, 0);
  const cs = Math.cos(th), sn = Math.sin(th);
  g.position.set(D.seat.pos.x - (E.x * cs + E.z * sn), D.seat.pos.y - E.y, D.seat.pos.z - (-E.x * sn + E.z * cs));
}
function applyViewMode() {
  const full = fullSizeXR();
  if (App.forceRealModel !== full) { App.forceRealModel = full; KB.rebuildModelTrack(); }
  if (full) {
    KB.sky.layers.enable(0); KB.modelGround.visible = true; scene.fog = KB.FOG;
    for (const c of KB.controllers) c.userData.line.visible = D.xrMenu;
  } else {
    KB.layoutModel();
    if (renderer.xr.isPresenting) for (const c of KB.controllers) c.userData.line.visible = true;
  }
  layoutBoards();
}
function setView(v) {
  D.view = v; cfg.view = v; saveCfg(); camInit = false;
  if (renderer.xr.isPresenting && v === 'rc' && !App.placed) App.placing = true;
  applyViewMode(); UI.refresh();
}

/* ---------------- Comfort vignette (headset) ---------------- */
const vigMat = new THREE.ShaderMaterial({
  transparent: true, depthTest: false, depthWrite: false, uniforms: { k: { value: 0 } },
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: 'uniform float k; varying vec2 vUv; void main(){ float d = distance(vUv, vec2(0.5)) * 2.0; float inner = mix(1.25, 0.42, k); float a = smoothstep(inner, inner + 0.28, d); gl_FragColor = vec4(0.0, 0.0, 0.0, a); }'
});
const vig = new THREE.Mesh(new THREE.PlaneGeometry(1.3, 1.3), vigMat);
vig.position.z = -0.25; vig.renderOrder = 999; vig.frustumCulled = false; vig.visible = false;
camera.add(vig); if (!camera.parent) scene.add(camera);
let vigK = 0;
function updateVignette(dt) {
  const c = D.player, strength = { off: 0, low: 0.55, medium: 0.8, high: 1 }[cfg.comfort] || 0;
  const on = fullSizeXR() && c && strength > 0;
  vig.visible = !!on; if (!on) return;
  const want = clamp(Math.abs(c.yawRate) * 0.9 + Math.abs(c.latAcc) / 45, 0, 1) * strength;
  vigK += (want - vigK) * Math.min(1, dt * (want > vigK ? 6 : 2));
  vigMat.uniforms.k.value = vigK;
}

/* ---------------- Steering wheel (headset) ---------------- */
// The inside of the car you're sitting in. Everything is in the car's own coordinates (nose towards +z,
// your eyes at 0.98 m up, 0.45 m ahead of the middle) and rides on the car, on a screen and in the headset.
// In cockpit view your car swaps to a body with an open cockpit and no helmet, so you're not inside one.
/* Measured on the car model (models/f1/car.glb): the cockpit opening runs from 0.33 m behind the middle to 0.2 m ahead,
   the seat back is at the rear, the cockpit sides are at about 0.8 m, the halo bar runs at 0.84-0.88 m and the bodywork in
   front of you tops out at 0.89 m. Your eyes sit low in the cockpit, just under the halo bar (as in a real car); the wheel
   sits on the end of the car's own steering column, where it comes out under the front of the cockpit (z 0.33 m, 0.62 m up), leaning back about 25 degrees like a real
   one. The Wheel row of the driving menu moves it, or fits it to wherever your hands are. */
const EYE = { y: 0.84, z: -0.15 }, WHEEL = { y: 0.64, z: 0.30, tilt: 0.3, gw: 0.14, lock: 1.15 };
const dash = { cv: document.createElement('canvas') }; dash.cv.width = 256; dash.cv.height = 164; dash.tex = new THREE.CanvasTexture(dash.cv);
const cockpit = (() => {
  const rig = new THREE.Group(); rig.visible = false;
  const carbon = KBMat({ color: 0x1b1e21 }, 'carbon'), pad = KBMat({ color: 0x101214 }, 'matte'), grip = KBMat({ color: 0x15171a }, 'matte'),
    suit = KBMat({ color: 0xe9e6df }, 'satin'), glove = KBMat({ color: 0x1c1f22 }, 'satin'), metal = KBMat({ color: 0x9aa1a6 }, 'metal');
  const box = (p, w, h, d, x, y, z, m) => { const o = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); o.position.set(x, y, z); p.add(o); return o; };
  const cyl = (p, r, h, x, y, z, m, seg = 12) => { const o = new THREE.Mesh(new THREE.CylinderGeometry(r, r, h, seg), m); o.position.set(x, y, z); p.add(o); return o; };
  // the car model has its own cockpit, seat and halo: this adds only the wheel on its column (and, on a screen, arms)
  const arms = [-1, 1].map(() => { const a = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.036, 1, 10), suit); rig.add(a); return a; });
  // the steering wheel: carbon plate, hand grips, screen, shift lights, buttons, dials and paddles.
  // Built to be looked at from its -z side, which is the side that faces you.
  const wheel = new THREE.Group(), gloves = []; wheel.position.set(0, WHEEL.y, WHEEL.z); rig.add(wheel);
  const proc = new THREE.Group(); wheel.add(proc); // the simple wheel, shown until the model (loadWheel) arrives
  box(proc, 0.27, 0.15, 0.018, 0, 0, 0, carbon);
  box(proc, 0.2, 0.03, 0.018, 0, 0.085, 0, carbon); box(proc, 0.16, 0.025, 0.018, 0, -0.085, 0, carbon);
  for (const sx of [-1, 1]) {
    const g1 = cyl(proc, 0.019, 0.15, sx * 0.14, 0, 0, grip, 10); g1.rotation.z = sx * 0.12;
    box(proc, 0.05, 0.02, 0.02, sx * 0.125, 0.07, 0, grip); box(proc, 0.05, 0.02, 0.02, sx * 0.125, -0.07, 0, grip);
    box(proc, 0.07, 0.09, 0.006, sx * 0.105, 0.0, 0.03, metal); // shift paddles behind
    gloves.push(box(proc, 0.05, 0.085, 0.07, sx * 0.14, 0, -0.012, glove)); // your gloves on the grips (on a screen: in the headset you see your own hands)
    const th = box(proc, 0.022, 0.022, 0.06, sx * 0.11, 0.035, -0.03, glove); th.rotation.y = sx * 0.5; gloves.push(th);
  }
  const screen = new THREE.Mesh(new THREE.PlaneGeometry(0.105, 0.059), opaqueOut(new THREE.MeshBasicMaterial({ map: dash.tex }))); screen.rotation.y = Math.PI; screen.position.set(0, 0.022, -0.0095); proc.add(screen);
  const colours = [0xd2342b, 0x2f8f4e, 0xe8c33a, 0x2f6fd0, 0xf28a1e, 0xe9e6df, 0x8e5bd6, 0x2f8f4e];
  colours.forEach((cl, i) => { const sx = i < 4 ? -1 : 1, k = i % 4; const b = cyl(proc, 0.008, 0.008, sx * (0.075 + (k % 2) * 0.026), 0.045 - Math.floor(k / 2) * 0.03, -0.012, KBMat({ color: cl }, 'plastic'), 10); b.rotation.x = Math.PI / 2; });
  for (const x of [-0.045, 0, 0.045]) { const d = cyl(proc, 0.013, 0.012, x, -0.045, -0.014, metal, 12); d.rotation.x = Math.PI / 2; box(proc, 0.004, 0.012, 0.004, x, -0.038, -0.021, KBMat({ color: 0xd2342b }, 'plastic')); }
  const C = { rig, wheel, arms, gloves, suit, body: null, proc, f1W: null, rallyW: null, rallyLoading: false };
  loadWheel('models/f1/wheel.glb?v=2').then(g => { wheel.remove(proc); wheel.add(g); C.f1W = g; C.proc = null; }).catch(e => { window.KBLog && KBLog('wheel model: ' + e.message); });
  rig.traverse(o => { o.layers.enable(0); o.layers.enable(KB.REAL); });
  return C;
})();
// The steering wheel models, read here with no loader: the race car's (models/f1/wheel.glb, made by tools/wheel_model.py
// from "Race Steering wheel" by SDC PERFORMANCE, CC BY 4.0), its screen taken out and the shift-light strip glowing with the
// revs; and the rally vehicles' (models/desert/wheel.glb, the rally truck's own wheel, tools/rally_wheel.py). Each gets the
// app's own live screen (drawDash) where its extras say.
const shiftMat = { m: null };
// The wheel's textures carry an alpha channel; in mixed reality any alpha under 1 shows your room through (it did).
function opaqueOut(mat) {
  const prev = mat.onBeforeCompile;
  mat.onBeforeCompile = (sh, r) => { if (prev) prev(sh, r); sh.fragmentShader = sh.fragmentShader.replace(/}\s*$/, '  gl_FragColor.a = 1.0;\n}'); };
  mat.needsUpdate = true; return mat;
}
function loadWheel(url) {
  return fetch(url).then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.arrayBuffer(); }).then(async buf => {
    const dv = new DataView(buf), jl = dv.getUint32(12, true), j = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 20, jl))), bin = 20 + jl + 8;
    const view = i => { const v = j.bufferViews[i]; return buf.slice(bin + (v.byteOffset || 0), bin + (v.byteOffset || 0) + v.byteLength); };
    const read = i => { const a = j.accessors[i], n = a.count * { SCALAR: 1, VEC2: 2, VEC3: 3 }[a.type];
      const T = { 5126: Float32Array, 5125: Uint32Array, 5123: Uint16Array }[a.componentType]; return new T(view(a.bufferView), 0, n); };
    const texs = await Promise.all((j.images || []).map(im => createImageBitmap(new Blob([view(im.bufferView)], { type: im.mimeType })).then(b => {
      const t = new THREE.Texture(b); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.flipY = false; t.needsUpdate = true; return t; })));
    const g = new THREE.Group();
    for (const node of j.nodes) {
      const mesh = j.meshes[node.mesh], p = mesh.primitives[0], mt = j.materials[p.material], pbr = mt.pbrMetallicRoughness, geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(read(p.attributes.POSITION), 3));
      geo.setAttribute('normal', new THREE.BufferAttribute(read(p.attributes.NORMAL), 3));
      geo.setAttribute('uv', new THREE.BufferAttribute(read(p.attributes.TEXCOORD_0), 2));
      geo.setIndex(new THREE.BufferAttribute(read(p.indices), 1));
      const cf = pbr.baseColorFactor || [1, 1, 1, 1], prm = { color: new THREE.Color(cf[0], cf[1], cf[2]) };
      if (pbr.baseColorTexture) prm.map = texs[j.textures[pbr.baseColorTexture.index].source];
      let mat;
      if (mesh.name === 'shift') { mat = new THREE.MeshBasicMaterial({ color: 0x1b2228 }); shiftMat.m = mat; }
      else { // the source marks its carbon as metal, which turned it white under the sky's reflection: only the bare-metal knobs shine
        const knob = !pbr.baseColorTexture && (pbr.metallicFactor || 0) > 0.6 && (pbr.roughnessFactor || 0.5) < 0.3;
        mat = KBMat(prm, knob ? 'metal' : mt.name === 'carbon' ? 'carbon' : 'satin');
      }
      mat.side = THREE.DoubleSide; opaqueOut(mat); g.add(new THREE.Mesh(geo, mat));
    }
    const sc = j.asset.extras.screen, screen = new THREE.Mesh(new THREE.PlaneGeometry(sc.size[0], sc.size[1]), opaqueOut(new THREE.MeshBasicMaterial({ map: dash.tex })));
    screen.rotation.y = Math.PI; screen.position.set(sc.centre[0], sc.centre[1], sc.centre[2] - 0.0008); g.add(screen);
    g.traverse(o => { o.layers.enable(0); o.layers.enable(KB.REAL); });
    return g;
  });
}
// in a rally vehicle, its wheel instead of the race car's (loaded the first time you sit in one)
function pickWheel(rally) {
  const C = cockpit;
  if (rally && !C.rallyW && !C.rallyLoading) {
    C.rallyLoading = true;
    loadWheel('models/desert/wheel.glb?v=1').then(g => { C.rallyW = g; C.wheel.add(g); }).catch(e => { window.KBLog && KBLog('rally wheel: ' + e.message); C.rallyLoading = false; });
  }
  if (C.f1W) C.f1W.visible = !rally || !C.rallyW;
  if (C.proc) C.proc.visible = !rally || !C.rallyW;
  if (C.rallyW) C.rallyW.visible = rally;
}
const wheel = cockpit.wheel;
const armA = new THREE.Vector3(), armB = new THREE.Vector3(), armUp = new THREE.Vector3(0, 1, 0);
// Call every frame: puts the cockpit on your car (the full-size one in the headset, the camera's one on a
// screen), opens your car's body, turns the wheel and moves your arms with it.
function updateCockpit() {
  const p = D.player, on = !!(p && p.model && window.KBDrive && KBDrive.active && D.view === 'cockpit' && (!renderer.xr.isPresenting || fullSizeXR()));
  const host = on ? (renderer.xr.isPresenting ? p.model : p.real) : null;
  if (cockpit.body && (!on || cockpit.body.parent !== host)) { cockpit.body.geometry = KB.CarGeo.body; cockpit.body = null; }
  if (cockpit.rig.parent !== host) { if (cockpit.rig.parent) cockpit.rig.parent.remove(cockpit.rig); if (host) host.add(cockpit.rig); }
  cockpit.rig.visible = on; if (!on) return;
  const rally = !!host.userData.rally, seat = rally || !!host.userData.hyper; // a hypercar: its own seat, the race car's wheel
  cockpit.rig.position.x = seat ? EYE.x || 0 : 0; wheel.visible = !D.noWheel; pickWheel(rally);
  cockpit.rig.position.y = seat && host.userData.body ? host.userData.body.position.y : 0; // the wheel rides the springs with the cab
  if (!cockpit.body && !seat) { cockpit.body = host.children[0]; cockpit.body.geometry = KB.CarGeo.bodyOpen; }
  const a = D.wheelAngle != null ? D.wheelAngle : -p.steer * 1.15; // as seen by you: positive is anticlockwise
  wheel.position.set(0, WHEEL.y + (D.bars ? 0 : cfg.wheelDy), WHEEL.z + (D.bars ? 0 : cfg.wheelDz)); wheel.rotation.set(WHEEL.tilt, 0, -a, 'XYZ');
  const own = renderer.xr.isPresenting; // in the headset your own hands (the driver's gloves) show instead of the stand-ins
  for (const g of cockpit.gloves) g.visible = !own; for (const a2 of cockpit.arms) a2.visible = !own && !D.noWheel;
  const ct = Math.cos(WHEEL.tilt), st = Math.sin(WHEEL.tilt);
  cockpit.arms.forEach((arm, i) => {
    const sx = i ? 1 : -1, hx = sx * 0.14 * Math.cos(-a), hy = sx * 0.14 * Math.sin(-a), hz = -0.03; // hand on its grip, in the wheel's plane
    armB.set(hx, WHEEL.y + hy * ct - hz * st, WHEEL.z + hy * st + hz * ct); armA.set(sx * 0.19, EYE.y + cfg.seatDy - 0.2, EYE.z + cfg.seatDz - 0.06); // from your shoulders, wherever your seat is
    const d = armB.sub(armA), len = d.length();
    arm.position.copy(armA).addScaledVector(d, 0.5); arm.scale.set(1, len, 1); arm.quaternion.setFromUnitVectors(armUp, d.multiplyScalar(1 / len));
  });
}
/* Your hands lock onto the wheel's grips when you bring them within 15 cm, and stay there (turning with the wheel)
   until you pull them more than 32 cm away. gripPose gives where to draw a locked hand: a controller-style grip pose
   on the wheel grip, with the forearm running back towards you. */
const gripLock = { l: false, r: false }, _gq = new THREE.Quaternion(), _gw = new THREE.Vector3(), _gB = new THREE.Matrix4(), _gwq = new THREE.Quaternion();
_gB.makeBasis(new THREE.Vector3(-1, 0, 0), new THREE.Vector3(0, 0.552, -0.834), new THREE.Vector3(0, -0.834, -0.552)); // turned 90 degrees down from upright: forearm back towards you, fingers round the grip
const _gBq = new THREE.Quaternion().setFromRotationMatrix(_gB);
const _bUp = new THREE.Vector3(), _bAx = new THREE.Vector3(), _bSt = new THREE.Quaternion(), _bTilt = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), 0.3),
  _bRollL = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.PI / 2), _bRollR = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), -Math.PI / 2);
// puts the wheel where your hands are now: hold them as if on the grips and press the button (the menu waits 2 s first)
// The wheel goes where your hands are: by itself during the start lights (if you hold your hands up like on a wheel),
// or 2 s after you press Fit to my hands. Moving it with the buttons turns the automatic fit off; Reset turns it back on.
const WR = { dy: [-0.4, 0.4], dz: [-0.3, 0.5] };
if (cfg.ctlV !== 1) { cfg.ctlV = 1; cfg.gears = 'manual'; cfg.autoThrottle = false; cfg.brakeAssist = false; } // once: controllers drive manual with no pedal assists (hand tracking keeps auto pedals and gears)
if (cfg.wheelV !== 3) { cfg.wheelV = 3; cfg.wheelDy = 0; cfg.wheelDz = 0; cfg.wheelAuto = false; } // the wheel's home moved: drop old fits
function fitNow(quiet) {
  if (!cockpit.rig.parent || !D.bothHands) { if (!quiet) toast('Both hands need to be in view to fit the wheel.'); return false; }
  cockpit.rig.updateWorldMatrix(true, false);
  const l = cockpit.rig.worldToLocal(xrPos.l.clone()), r = cockpit.rig.worldToLocal(xrPos.r.clone()), spread = l.distanceTo(r), m = l.add(r).multiplyScalar(0.5);
  if (quiet && (spread < 0.18 || spread > 0.75 || m.z < EYE.z + cfg.seatDz + 0.08 || m.y > EYE.y + cfg.seatDy)) return false; // not holding a wheel (hands in your lap, on your helmet…)
  cfg.wheelDy = clamp(m.y - WHEEL.y, ...WR.dy); cfg.wheelDz = clamp(m.z - WHEEL.z + 0.03, ...WR.dz); saveCfg(); // grips sit 3 cm behind the wheel's centre
  return true;
}
function fitWheel() {
  toast('Hold your hands where the wheel should be…');
  setTimeout(() => { if (fitNow(false)) { cfg.wheelAuto = false; saveCfg(); toast('Wheel moved to your hands.'); } }, 2000);
}
function autoFitWheel() {
  if (D.wheelFitted || D.bars || cfg.wheelAuto === false || !renderer.xr.isPresenting || D.view !== 'cockpit' || !cockpit.rig.visible) return;
  if (D.state === 'lights' && (D.lightsT || 0) > 0.8 && fitNow(true)) { D.wheelFitted = true; toast('Wheel set to your hands.', 2000); }
}
function gripWorld(side, out) { const sx = side === 'l' ? 1 : -1; /* facing the nose (+z), your left is +x */ return out.set(sx * (WHEEL.gw || 0.14), 0, D.bars ? 0 : -0.03).applyMatrix4(wheel.matrixWorld); }
/* Steering with the wheel: it turns only with hands locked on its grips. Grabbing doesn't jerk it: from the moment the
   set of locked hands changes, the wheel follows how far they turn round its centre (both hands: the line between them;
   one hand: that hand round the centre). Let go and it stays where you left it. */
const WG = { held: 0, key: '', base: 0, at: 0 }, _wc = new THREE.Vector3(), _wx = new THREE.Vector3(), _wy = new THREE.Vector3(), _wv = new THREE.Vector3();
function wheelHands() {
  if (D.state === 'lights' || D.state === 'menu') { WG.held = 0; WG.key = ''; }
  const key = (gripLock.l ? 'l' : '') + (gripLock.r ? 'r' : ''), now = performance.now(), dt = Math.min(0.1, (now - (WG.t || now)) / 1000); WG.t = now;
  // hands off: the wheel straightens itself (most of the way in about half a second), as a real one does
  if (!key) { WG.key = ''; WG.held *= Math.exp(-dt * 5); if (Math.abs(WG.held) < 0.01) WG.held = 0; return WG.held; }
  const rig = wheel.parent; rig.updateWorldMatrix(true, false); wheel.updateWorldMatrix(true, false);
  const t = WHEEL.tilt, e = rig.matrixWorld.elements;
  _wx.set(e[0], e[1], e[2]).normalize(); // the wheel's own left-right and up, before it's turned
  _wy.set(0, Math.cos(t), Math.sin(t)).transformDirection(rig.matrixWorld);
  _wc.setFromMatrixPosition(wheel.matrixWorld);
  if (key === 'lr') _wv.copy(xrPos.l).sub(xrPos.r); else _wv.copy(xrPos[key]).sub(_wc);
  const ang = Math.atan2(_wv.dot(_wy), _wv.dot(_wx));
  if (key !== WG.key) { WG.key = key; WG.base = WG.held; WG.at = ang; }
  WG.held = clamp(WG.base - wrapA(ang - WG.at), -2.3, 2.3);
  return WG.held;
}
function updateGripLock() {
  if (KB.modelGroup) KB.modelGroup.updateMatrixWorld(true);
  wheel.updateWorldMatrix(true, false);
  const on = cockpit.rig.visible && renderer.xr.isPresenting && D.view === 'cockpit';
  for (const side of ['l', 'r']) {
    if (!on) { gripLock[side] = false; continue; }
    const d = gripWorld(side, _gw).distanceTo(xrPos[side]);
    // grab within 15 cm of a grip, let go past 32 cm (15 cm was tried Dec 15: hands kept coming off the wheel)
    if (!gripLock[side] && d < 0.15) gripLock[side] = true; else if (gripLock[side] && d > 0.32) gripLock[side] = false;
  }
}
function gripPose(handedness) {
  const side = handedness === 'left' ? 'l' : 'r'; if (!gripLock[side]) return null;
  if (D.bars) { // on the bars: the wheel's hand pose rolled a quarter turn (palm down over the grip, thumb in), turned with the bars
    const S = RL() && D.player && RL().spec(D.player.veh), ax = S && S.steer ? _bAx.fromArray(S.steer.a).normalize() : _bAx.set(0, 1, 0);
    cockpit.rig.getWorldQuaternion(_gwq); _gq.copy(_gwq).multiply(_bSt.setFromAxisAngle(ax, D.wheelAngle || 0)).multiply(_bTilt).multiply(side === 'l' ? _bRollL : _bRollR).multiply(_gBq);
  }
  else { wheel.getWorldQuaternion(_gwq); _gq.copy(_gwq).multiply(_gBq); }
  const pos = gripWorld(side, new THREE.Vector3());
  if (D.bars) { cockpit.rig.getWorldQuaternion(_gwq); pos.add(_bUp.set(0, 0.045, 0).applyQuaternion(_gwq)); } // the hand sits 4.5 cm up, round the grip (it sank through the bar)
  return { pos, quat: _gq.clone() };
}
function drawDash() { // the screen on the wheel: shift lights, gear, speed
  const c = dash.cv.getContext('2d'), p = D.player; c.fillStyle = '#05070a'; c.fillRect(0, 0, 256, 164);
  if (!p) { dash.tex.needsUpdate = true; return; }
  const { gear, rpm } = playerGear(p), lit = Math.round((rpm - 5500) / 6500 * 15);
  for (let i = 0; i < 15; i++) { c.fillStyle = i >= lit ? '#1b2228' : i < 5 ? '#34d058' : i < 10 ? '#e8362b' : '#3f8cff'; c.fillRect(8 + i * 16.2, 6, 12, 12); }
  c.textBaseline = 'middle'; c.textAlign = 'center'; c.fillStyle = '#E9E6DF';
  c.font = '700 96px "Barlow Condensed", sans-serif'; c.fillText(p.v < -0.5 ? 'R' : String(gear), 128, 96);
  c.font = '700 36px "Barlow Condensed", sans-serif'; c.textAlign = 'left'; c.fillText(String(Math.round(Math.abs(p.v) * 3.6)), 10, 70);
  c.font = '600 18px "Barlow Condensed", sans-serif'; c.fillStyle = '#94A1A8'; c.fillText('km/h', 10, 100);
  c.textAlign = 'right'; c.fillStyle = '#E9E6DF'; c.font = '700 30px "Barlow Condensed", sans-serif'; c.fillText('L' + ((D.lap && D.lap.n || 0) + 1), 246, 70);
  c.font = '600 18px "Barlow Condensed", sans-serif'; c.fillStyle = '#94A1A8'; c.fillText(cfg.gears === 'manual' && !D.handsDriving ? 'MAN' : 'AUTO', 246, 100);
  c.fillStyle = '#E9E6DF'; c.font = '600 20px "Barlow Condensed", sans-serif'; c.textAlign = 'center'; c.fillText(Math.round(rpm) + ' rpm', 128, 150);
  if (shiftMat.m) shiftMat.m.color.setHex(lit >= 15 ? ((performance.now() / 90 | 0) % 2 ? 0x3f8cff : 0x1b2228) : lit >= 10 ? 0xe8362b : lit >= 5 ? 0x34d058 : lit > 0 ? 0x2a6b3c : 0x1b2228);
  c.textAlign = 'left'; dash.tex.needsUpdate = true;
}

/* ---------------- Headset panels (menu and HUD) ---------------- */
const XW = 1024, XH = 1210, hudW = 768, hudH = 224;
const xmCanvas = document.createElement('canvas'); xmCanvas.width = XW; xmCanvas.height = XH;
const xmTex = new THREE.CanvasTexture(xmCanvas);
const xrMenuMesh = new THREE.Mesh(new THREE.PlaneGeometry(0.62, 0.62 * XH / XW), new THREE.MeshBasicMaterial({ map: xmTex, transparent: true, depthTest: false }));
xrMenuMesh.renderOrder = 1000; xrMenuMesh.visible = false; scene.add(xrMenuMesh);
const hudCanvas = document.createElement('canvas'); hudCanvas.width = hudW; hudCanvas.height = hudH;
const hudTex = new THREE.CanvasTexture(hudCanvas);
const hudMesh = new THREE.Mesh(new THREE.PlaneGeometry(0.36, 0.36 * hudH / hudW), new THREE.MeshBasicMaterial({ map: hudTex, transparent: true, depthTest: false }));
hudMesh.renderOrder = 1000; hudMesh.visible = false; scene.add(hudMesh);
let xmHits = [], xmHover = null;
function placeXrMenu() {
  if (!renderer.xr.isPresenting) return;
  const h = KB.xrHead(), f = KB.xrForward();
  xrMenuMesh.position.copy(h).addScaledVector(f, 0.75); xrMenuMesh.position.y = h.y - 0.12;
  xrMenuMesh.lookAt(h);
}
function placeHud() {
  if (!renderer.xr.isPresenting) return;
  if (fullSizeXR() && D.seat) {
    if (D.view === 'cockpit') seatTo(-0.42, 0.14, 1.1, hudMesh.position); else seatTo(0, -0.3, 0.6, hudMesh.position); // cockpit: up and to the left, clear of the wheel (its screen shows gear and speed)
    hudMesh.lookAt(D.seat.pos);
  } else {
    const h = KB.xrHead(), a = App.placed ? App.anchor : h.clone().addScaledVector(KB.xrForward(), 0.7);
    const toUser = h.clone().sub(a).setY(0).normalize();
    hudMesh.position.copy(a).addScaledVector(toUser, 0.45); hudMesh.position.y = a.y + 0.3; hudMesh.lookAt(h);
  }
}
function drawXrMenu() {
  const c = xmCanvas.getContext('2d'), hits = [];
  c.clearRect(0, 0, XW, XH);
  c.save(); KB.rr(c, 0, 0, XW, XH, 26); c.clip(); c.fillStyle = 'rgba(32,38,43,0.96)'; c.fillRect(0, 0, XW, XH);
  for (let x = 0; x < XW; x += 32) { c.fillStyle = (x / 32) % 2 ? '#E9E6DF' : '#D2342B'; c.fillRect(x, 0, 32, 12); }
  c.restore();
  c.fillStyle = '#E9E6DF'; c.font = '700 46px "Barlow Condensed", sans-serif'; c.textBaseline = 'alphabetic';
  const title = D.state === 'results' ? 'Results' : D.paused ? 'Paused' : 'Drive';
  c.fillText(title, 32, 70);
  c.font = '500 24px Barlow, sans-serif'; c.fillStyle = '#94A1A8';
  c.fillText((D.trackName || 'Circuit') + ' · ' + ({ tt: 'Time trial', ghosts: 'Real drivers', ai: 'AI race', online: 'Online ' + Net.code })[D.kind || cfg.type], 200, 66);
  const btn = (x, y, w, label, on, fn) => {
    const hv = xmHover && xmHover.x >= x && xmHover.x <= x + w && xmHover.y >= y && xmHover.y <= y + 64;
    KB.rr(c, x, y, w, 64, 12); c.fillStyle = on ? '#D2342B' : hv ? '#46525A' : '#2F383E'; c.fill();
    if (hv) { c.strokeStyle = '#E9E6DF'; c.lineWidth = 3; c.stroke(); }
    c.fillStyle = '#E9E6DF'; c.font = '600 28px "Barlow Condensed", sans-serif'; c.textAlign = 'center'; c.fillText(label, x + w / 2, y + 43, w - 14); c.textAlign = 'left';
    hits.push({ x, y, w, h: 64, fn });
  };
  if (D.state === 'results' && D.results) {
    D.results.slice(0, 8).forEach((r, i) => {
      const y = 110 + i * 40;
      c.fillStyle = r.you ? '#E9E6DF' : '#94A1A8'; c.font = '600 28px "Barlow Condensed"';
      c.fillText((i + 1) + '', 40, y + 28); c.fillStyle = r.color; c.fillRect(80, y + 6, 6, 26);
      c.fillStyle = '#E9E6DF'; c.fillText(r.tla, 100, y + 28);
      c.fillStyle = '#94A1A8'; c.fillText(r.fin != null ? fmt(r.fin / 1000) : r.gap, 220, y + 28);
    });
  }
  let y = D.state === 'results' ? 440 : 110;
  const canResume = D.paused && D.kind !== 'online';
  btn(32, y, 220, canResume ? 'Resume' : (D.state === 'menu' || D.state === 'results') ? 'Start' : 'Close menu', true, () => { if (canResume) closeMenu(); else if (D.state === 'menu' || D.state === 'results') startFromMenu(); else closeMenu(); });
  btn(266, y, 200, 'Restart', false, () => startFromMenu());
  btn(480, y, 200, 'Recentre', false, recenter);
  btn(694, y, 298, 'Exit drive mode', false, () => Drive.close());
  if (D.state !== 'results') {
    const racing = D.state === 'race' || D.state === 'lights' || D.state === 'finished';
    if (!racing) { // choose the race here, without leaving the headset
      y += 108;
      c.fillStyle = '#94A1A8'; c.font = '600 26px "Barlow Condensed"'; c.fillText('Race', 32, y - 8);
      let rx = 32;
      for (const [v, l] of [['tt', 'Time trial'], ['ai', 'AI race']]) { btn(rx, y, 200, l, cfg.type === v, () => { cfg.type = v; saveCfg(); UI.refresh(); }); rx += 214; }
      btn(rx, y, 240, 'Race friends', cfg.type === 'online', raceFriends); rx += 254;
      if (cfg.type === 'ghosts') { c.fillStyle = '#94A1A8'; c.font = '500 22px Barlow, sans-serif'; c.fillText('Real drivers (set on the page)', rx, y + 40); }
      if (cfg.type === 'online') {
        y += 76; c.font = '500 24px Barlow, sans-serif'; c.fillStyle = '#E9E6DF';
        const names = Net.peers.map(p => p.name).join(', ');
        c.fillText(!Net.ws ? (UI.lobbyMsg || 'Not in a race room yet.') : `Room ${Net.code} · ${Net.peers.length} driver${Net.peers.length === 1 ? '' : 's'}: ${names.length > 44 ? names.slice(0, 43) + '…' : names}`, 32, y + 20);
        c.fillStyle = '#94A1A8'; if (Net.ws) c.fillText(Net.isHost() ? 'You’re the race host: press Start when everyone is in.' : 'Waiting for the race host to start.', 32, y + 50);
        const R = raceBets();
        if (R && Net.ws) { // chips on who wins
          y += 64; const mk = R.market();
          if (!mk) { if (Net.isHost() && Net.peers.length >= 2) btn(32, y, 240, 'Open bets', false, openRaceBets); else { c.fillText(Net.isHost() ? 'Bets open once a second driver joins.' : 'The race host can open bets on the winner.', 32, y + 40); } }
          else if (mk.status === 'open') {
            let bx = 32; mk.options.slice(0, 4).forEach(o => { btn(bx, y, 190, `${o.label.slice(0, 8)} +500`, R.staked(o.k) > 0, () => R.bet(o.k, 500)); bx += 200; });
            c.fillStyle = '#F2B233'; c.font = '500 22px Barlow, sans-serif'; c.fillText(`Pool ${mk.pool.toLocaleString()}`, bx + 8, y + 28); c.fillText(`You ${R.staked().toLocaleString()}`, bx + 8, y + 54);
          } else { c.fillStyle = '#F2B233'; c.fillText(`Bets are closed. Pool ${mk.pool.toLocaleString()} chips, your stake ${R.staked().toLocaleString()}.`, 32, y + 40); }
        }
      }
    }
    y += 108;
    c.fillStyle = '#94A1A8'; c.font = '600 26px "Barlow Condensed"'; c.fillText('View', 32, y - 8);
    let x = 32;
    for (const [v, l] of [['cockpit', 'Cockpit'], ['chase', 'Chase'], ['rc', 'Table (RC)']]) { btn(x, y, 200, l, D.view === v, () => setView(v)); x += 214; }
    if (D.view !== 'rc' && window.KBBake && KBBake.has()) btn(x, y, 318, KBBake.busy() ? 'Shadows: loading' : KBBake.on() ? 'Shadows: on' : 'Shadows: off', KBBake.on(), () => KBBake.toggle()); // the circuit's baked light and shadow (bake.js)
    if (D.view === 'rc') btn(x, y, 230, 'Place table', App.placing, () => { App.placing = true; App.placed = false; });
    y += 108;
    c.fillStyle = '#94A1A8'; c.fillText('Steering', 32, y - 8);
    x = 32;
    for (const [v, l] of [['wheel', 'Wheel (both hands)'], ['stick', 'Thumbstick']]) { btn(x, y, 270, l, cfg.quest === v, () => { cfg.quest = v; saveCfg(); }); x += 282; }
    btn(x, y, 196, cfg.drawTrack ? 'Track: on' : 'Track: off', cfg.drawTrack, () => setDrawTrack(!cfg.drawTrack)); x += 208;
    btn(x, y, 196, cfg.boards ? 'Boards: on' : 'Boards: off', cfg.boards, () => setBoards(!cfg.boards));
    y += 108;
    c.fillStyle = '#94A1A8'; c.fillText('Assists and comfort', 32, y - 8);
    x = 32;
    btn(x, y, 220, 'Auto throttle', cfg.autoThrottle, () => { cfg.autoThrottle = !cfg.autoThrottle; saveCfg(); UI.refresh(); }); x += 234;
    btn(x, y, 220, 'Brake assist', cfg.brakeAssist, () => { cfg.brakeAssist = !cfg.brakeAssist; saveCfg(); UI.refresh(); }); x += 234;
    btn(x, y, 220, 'Steer assist', cfg.steerAssist, () => { cfg.steerAssist = !cfg.steerAssist; saveCfg(); UI.refresh(); }); x += 234;
    const lv = ['off', 'low', 'medium', 'high'];
    btn(x, y, 258, 'Vignette: ' + cfg.comfort, cfg.comfort !== 'off', () => { cfg.comfort = lv[(lv.indexOf(cfg.comfort) + 1) % 4]; saveCfg(); });
    y += 108; c.fillStyle = '#94A1A8'; c.font = '600 26px "Barlow Condensed"'; c.fillText('Gears', 32, y - 8);
    btn(32, y, 220, 'Automatic', cfg.gears !== 'manual', () => { cfg.gears = 'auto'; saveCfg(); });
    btn(266, y, 300, 'Manual (grip buttons)', cfg.gears === 'manual', () => { cfg.gears = 'manual'; D.gear = D.player ? gearRpm(D.player.v).gear : 1; saveCfg(); });
    btn(580, y, 330, cfg.slip ? 'Wheelspin & lock-ups: on' : 'Wheelspin & lock-ups: off', cfg.slip, () => { cfg.slip = !cfg.slip; saveCfg(); });
    if (D.view === 'cockpit') { // where you sit in the car: 3 cm a press
      y += 108; c.fillStyle = '#94A1A8'; c.font = '600 26px "Barlow Condensed"'; c.fillText('Seat', 32, y - 8);
      const seat = (dy, dz) => { cfg.seatDy = clamp(cfg.seatDy + dy, -0.25, 0.15); cfg.seatDz = clamp(cfg.seatDz + dz, -0.25, 0.2); saveCfg(); };
      btn(32, y, 180, '▼ Lower', false, () => seat(-0.03, 0)); btn(226, y, 180, '▲ Higher', false, () => seat(0.03, 0));
      btn(420, y, 180, '◀ Back', false, () => seat(0, -0.03)); btn(614, y, 180, 'Forward ▶', false, () => seat(0, 0.03));
      btn(808, y, 184, 'Reset seat', false, () => { cfg.seatDy = SEAT0.y; cfg.seatDz = SEAT0.z; saveCfg(); });
      y += 108; c.fillStyle = '#94A1A8'; c.font = '600 26px "Barlow Condensed"'; c.fillText('Wheel', 32, y - 8);
      const wh = (dy, dz) => { cfg.wheelDy = clamp(cfg.wheelDy + dy, ...WR.dy); cfg.wheelDz = clamp(cfg.wheelDz + dz, ...WR.dz); cfg.wheelAuto = false; saveCfg(); };
      btn(32, y, 130, '▼ Down', false, () => wh(-0.03, 0)); btn(172, y, 130, '▲ Up', false, () => wh(0.03, 0));
      btn(312, y, 150, '◀ Closer', false, () => wh(0, -0.03)); btn(472, y, 150, 'Further ▶', false, () => wh(0, 0.03));
      if (renderer.xr.isPresenting) btn(632, y, 220, 'Fit to my hands', false, fitWheel);
      btn(862, y, 130, 'Reset', false, () => { cfg.wheelDy = 0; cfg.wheelDz = 0; saveCfg(); });
    }
  }
  c.font = '400 20px Barlow'; c.fillStyle = '#94A1A8';
  c.fillText('B / Y: menu · thumbstick press: recentre · triggers: throttle and brake · hands: MENU button on your left wrist.', 32, XH - 24);
  xmHits = hits; xmTex.needsUpdate = true;
}
function pitText(p) {
  const pit = D.track.pit, life = Math.round((1 - Math.min(1, p.wear || 0)) * 100);
  const status = p.inPit ? (p.boxed ? 'Pit exit' : p.boxT > 0 ? 'Changing tyres' : 'Box in ' + Math.max(0, Math.round(pit.box - p.pitA)) + ' m') : p.pitDone ? 'Pitted' : 'Pit stop due';
  return { status, tyres: 'Tyres ' + life + '%', life };
}
function drawHud() {
  const c = hudCanvas.getContext('2d'), p = D.player;
  c.clearRect(0, 0, hudW, hudH);
  KB.rr(c, 0, 0, hudW, hudH, 22); c.fillStyle = 'rgba(32,38,43,0.88)'; c.fill();
  if (!p) { hudTex.needsUpdate = true; return; }
  const { gear } = playerGear(p);
  c.fillStyle = '#E9E6DF'; c.font = '700 96px "Barlow Condensed", sans-serif'; c.textBaseline = 'alphabetic';
  c.fillText(String(Math.round(Math.abs(p.v) * 3.6)), 28, 112);
  c.font = '600 28px "Barlow Condensed"'; c.fillStyle = '#94A1A8'; c.fillText('km/h', 30, 148);
  c.font = '700 80px "Barlow Condensed"'; c.fillStyle = '#E9E6DF'; c.fillText(p.v < -0.5 ? 'R' : String(gear), 230, 108);
  const st = standings(), pos = st.findIndex(r => r.you) + 1;
  c.font = '700 54px "Barlow Condensed"';
  if (D.kind !== 'tt') c.fillText('P' + pos + '/' + st.length, 340, 72);
  c.font = '600 34px "Barlow Condensed"'; c.fillStyle = '#94A1A8';
  const lapNo = Math.min(D.lap.n + 1, D.kind === 'tt' ? 999 : cfg.laps);
  if (D.rally) c.fillText('WP ' + D.wp + '/' + D.track.stage.gates.length + (D.pen ? '  +' + D.pen + 's' : ''), 340, 118);
  else c.fillText(D.kind === 'tt' ? 'Lap ' + lapNo : 'Lap ' + lapNo + '/' + cfg.laps, 340, 118);
  c.fillStyle = D.player.invalid ? '#F2B233' : '#E9E6DF';
  c.fillText(D.rally ? fmt(D.finishT != null ? D.finishT / 1000 : D.raceT + D.pen) : D.lapStarted ? fmt(D.raceT - D.lap.start) : '–', 540, 72);
  c.fillStyle = '#94A1A8'; c.fillText('Best ' + fmt(D.lap.best), 540, 118);
  if (D.pits) { c.font = '600 28px "Barlow Condensed"'; const t = pitText(p); c.fillStyle = p.inPit || !p.pitDone ? '#F2B233' : '#94A1A8'; c.fillText(t.status, 340, 160); c.fillStyle = '#94A1A8'; c.fillText(t.tyres, 540, 160); }
  const lights = UI.lightsN || 0;
  if (D.state === 'lights') for (let i = 0; i < 5; i++) { c.beginPath(); c.arc(80 + i * 120, 190, 22, 0, Math.PI * 2); c.fillStyle = i < lights ? '#D2342B' : '#3A454C'; c.fill(); }
  else if (UI.flashText && performance.now() < UI.flashUntil) { c.fillStyle = '#E9E6DF'; c.font = '700 40px "Barlow Condensed"'; c.fillText(UI.flashText, 28, 200); }
  hudTex.needsUpdate = true;
}
const ray = new THREE.Raycaster(), rm = new THREE.Matrix4();
// Race friends: everyone in your hangout who chooses this lands in the same race room (it uses the
// hangout's room code), so there's nothing to type in the headset.
function raceFriends() {
  const code = window.KBHang && KBHang.active() ? KBHang.code() : '';
  if (!code) { toast('Racing friends needs a hangout: go back and choose Invite friends on the menu first.', 7000); return; }
  if (!D.track) { toast('Load a circuit first: the race uses it.'); return; }
  cfg.type = 'online'; saveCfg();
  if (!Net.ws || Net.code !== code) { Net.connect(code); Net.pendingSetup = true; }
  KBHang.send({ t: 'drive', code }); // everyone else in the hangout is brought into this race
  UI.refresh();
}
// A friend in your hangout set up a race: join it, unless you're in the middle of a race of your own.
// Pitside Pass (the add-on, SKU room_screen): when window.KB_RACE_PAID is on (index.html), every race needs it: solo against
// bots, time trials and races with friends, as host or guest. Checked at each way in, while the tap that asked is still live,
// so Meta's purchase window can open straight away.
// Montreal (circuit 23) is free to race solo for everyone: against bots or a time trial, never with friends (or a free
// player could ride along in a paid player's race on any circuit).
const FREE_SOLO_CIRCUIT = 23;
const freeSolo = ck => String(ck) === String(FREE_SOLO_CIRCUIT);
function needRacePass(free) {
  if (free || !window.KB_RACE_PAID || Date.now() < (window.KB_RACE_FREE_UNTIL || 0)) return false;
  const U = window.KBUnlock; if (!U || (U.unlocked && U.unlocked()) || U.devicePurchase) return false; // a purchase Meta's window took counts for racing even before Meta's server confirms it
  toast('Racing is part of Pitside Pass' + (U.price ? ' (' + U.price + ')' : '') + ', with the room screen. Montreal is free to race on your own. Opening the store…', 7000);
  if (U.buy) U.buy().then(ok => { if (ok) toast('Thanks! Pitside Pass is unlocked: racing and the room screen are yours.', 6000); }).catch(() => {});
  return true;
}
function joinFriends(code, from) {
  if (needRacePass()) return;
  if (Net.ws && Net.code === code) return;
  if (D.active && (D.state === 'race' || D.state === 'lights')) { toast(`${from} set up a race with friends. Finish this one, then choose Race friends to join.`, 8000); return; }
  if (!D.active) KBDrive.open();
  cfg.type = 'online'; saveCfg();
  Net.connect(code); Net.pendingSetup = false;
  setView('cockpit'); closeMenu(); // set up in the garage car beforehand: no lobby menu
  toast(`${from} is starting a race and you’re in it. The lights come on in a moment.`, 7000);
  UI.refresh();
}
// Chips on a friends' race: the race host opens the bet, it closes at the start, and the winner settles it.
const raceBets = () => (window.KBPoker && KBPoker.race && window.KBHang && KBHang.active() ? KBPoker.race : null);
function openRaceBets() { const R = raceBets(); if (R && Net.isHost() && Net.peers.length >= 2) R.open(Net.peers.map(p => ({ k: String(p.id), label: p.name }))); }
function settleRaceBets(rows) {
  const R = raceBets(); if (!R || !R.mine()) return;
  const w = rows && rows[0];
  if (w && w.fin != null) R.settle(w.id === 'you' ? Net.id : w.id); else R.void();
}
function xrPointerTick() {
  let hp = null;
  for (const ctl of KB.controllers) {
    rm.identity().extractRotation(ctl.matrixWorld);
    ray.ray.origin.setFromMatrixPosition(ctl.matrixWorld); ray.ray.direction.set(0, 0, -1).applyMatrix4(rm);
    const hit = ray.intersectObjects([xrMenuMesh, hudMesh].filter(m => m.visible), false)[0];
    ctl.userData.line.scale.z = hit ? hit.distance : 2;
    if (hit && hit.object === xrMenuMesh && hit.uv) hp = { x: hit.uv.x * XW, y: (1 - hit.uv.y) * XH };
  }
  if (D.preStart && !D.xrMenu) { // the start card: pointer lines to it and hover
    let hk = -1;
    for (const ctl of KB.controllers) { const r = startCardHit(ctl); if (r.hit) { ctl.userData.line.scale.z = r.hit.distance; if (r.k >= 0) hk = r.k; } }
    if (hk !== scHover) { scHover = hk; drawStartCard(); }
  }
  const k = hp ? xmHits.findIndex(b => hp.x >= b.x && hp.x <= b.x + b.w && hp.y >= b.y && hp.y <= b.y + b.h) : -2;
  xmHover = hp;
  if (k !== D.hoverKey) { D.hoverKey = k; if (D.xrMenu) drawXrMenu(); }
}
function onSelectXR(e) {
  if (D.preStart && !D.xrMenu) { const { k } = startCardHit(e.target); if (k >= 0 && scHits[k].fn) { scHits[k].fn(); if (D.preStart) drawStartCard(); } return; }
  if (D.boarding && !D.xrMenu) { board(); return; }
  if (!D.xrMenu && fullSizeXR()) return; // driving: the triggers (and pinches) are throttle and brake, never clicks. B / Y or the wrist button open the menu
  const ctl = e.target;
  rm.identity().extractRotation(ctl.matrixWorld);
  ray.ray.origin.setFromMatrixPosition(ctl.matrixWorld); ray.ray.direction.set(0, 0, -1).applyMatrix4(rm);
  const hit = ray.intersectObjects([xrMenuMesh, hudMesh].filter(m => m.visible), false)[0];
  if (hit && hit.object === xrMenuMesh && hit.uv) {
    const px = hit.uv.x * XW, py = (1 - hit.uv.y) * XH;
    const b = xmHits.find(b => px >= b.x && px <= b.x + b.w && py >= b.y && py <= b.y + b.h);
    if (b) { b.fn(); drawXrMenu(); }
    return;
  }
  if (hit && hit.object === hudMesh) { togglePause(); return; }
  if (App.placing && D.view === 'rc') { KB.placeAtReticle(); return; }
}

/* ---------------- Page UI ---------------- */
const UI = {
  built: false,
  build() {
    if (this.built) return; this.built = true;
    const css = document.createElement('style');
    css.textContent = `
body.driving #bar, body.driving #dock, body.driving #board, body.driving #transport { display: none !important; }
#drive { position: fixed; inset: 0; z-index: 20; pointer-events: none; font: 400 15px/1.4 var(--body); color: var(--chalk); }
#drive * { box-sizing: border-box; }
#drive button { pointer-events: auto; font: 600 17px/1 var(--cond); color: var(--chalk); cursor: pointer; }
#dMenu { pointer-events: auto; position: absolute; left: 50%; top: 50%; transform: translate(-50%, -50%); width: min(560px, calc(100% - 24px)); max-height: calc(100% - 24px); overflow: auto; background: rgba(32,38,43,.97); border: 1px solid var(--tarmac-3); border-radius: 12px; padding: 18px 18px 14px; }
#dMenu[hidden] { display: none; }
#dMenu h2 { margin: 0; font: 700 32px/1 var(--cond); }
#dMenu h4 { margin: 16px 0 8px; font: 600 17px/1.1 var(--cond); color: var(--muted); }
#dMenu .sub { color: var(--muted); margin: 4px 0 0; font-size: 14px; }
#dMenu .seg { display: flex; flex-wrap: wrap; background: var(--tarmac-2); border-radius: 8px; padding: 3px; gap: 3px; }
#dMenu .seg button { flex: 1 1 auto; border: 0; background: none; border-radius: 6px; padding: 9px 8px; color: var(--muted); }
#dMenu .seg button.on { background: var(--chalk); color: var(--tarmac); }
#dMenu label { display: block; color: var(--muted); font-size: 13px; margin: 8px 0; }
#dMenu select, #dMenu input[type=text] { display: block; width: 100%; margin-top: 4px; background: var(--tarmac-2); border: 1px solid var(--tarmac-3); border-radius: 6px; padding: 9px; color: var(--chalk); font: inherit; font-size: 15px; }
#dMenu input[type=range] { width: 100%; accent-color: var(--kerb); }
#dMenu .chk { display: flex; align-items: center; gap: 8px; color: var(--chalk); font-size: 14px; margin: 6px 0; }
#dMenu .row { display: flex; gap: 8px; flex-wrap: wrap; }
#dMenu .row > * { flex: 1 1 140px; }
#dMenu .go { border: 0; background: var(--kerb); border-radius: 8px; padding: 13px; font-size: 20px; }
#dMenu .ghost { border: 1px solid var(--tarmac-3); background: none; border-radius: 8px; padding: 11px; }
#dMenu .sw { display: flex; gap: 6px; flex-wrap: wrap; }
#dMenu .sw button { width: 34px; height: 34px; border-radius: 50%; border: 2px solid transparent; }
#dMenu .sw button.on { border-color: var(--chalk); }
#dMenu .code { font: 700 46px/1 var(--cond); letter-spacing: .12em; }
#dMenu ol { margin: 6px 0; padding-left: 22px; }
#dMenu .res li { display: grid; grid-template-columns: 6px 54px 1fr; gap: 8px; align-items: center; padding: 3px 0; }
#dMenu .res .you { font-weight: 600; }
#dHud { position: absolute; left: 0; right: 0; top: calc(10px + env(safe-area-inset-top, 0px)); display: flex; justify-content: center; gap: 10px; }
#dHud[hidden] { display: none; }
#dHud .box { background: rgba(32,38,43,.85); border-radius: 8px; padding: 6px 12px; font: 600 22px/1.1 var(--cond); font-variant-numeric: tabular-nums; text-align: center; }
#dHud .box small { display: block; font: 500 12px/1 var(--body); color: var(--muted); }
#dPause { position: absolute; left: calc(10px + env(safe-area-inset-left, 0px)); top: calc(10px + env(safe-area-inset-top, 0px)); background: rgba(32,38,43,.85); border: 1px solid var(--tarmac-3); border-radius: 8px; padding: 10px 14px; }
#dStand { position: absolute; right: calc(10px + env(safe-area-inset-right, 0px)); top: calc(64px + env(safe-area-inset-top, 0px)); background: rgba(32,38,43,.8); border-radius: 8px; padding: 6px 8px; list-style: none; margin: 0; min-width: 130px; font: 600 15px/1.35 var(--cond); font-variant-numeric: tabular-nums; }
#dStand:empty { display: none; }
#dStand li { display: grid; grid-template-columns: 20px 4px 40px 1fr; gap: 6px; align-items: center; }
#dStand li.you { color: var(--flag); }
#dStand .c { height: 14px; }
#dStand .g { color: var(--muted); text-align: right; }
#dSpeed { position: absolute; left: 50%; bottom: calc(14px + env(safe-area-inset-bottom, 0px)); transform: translateX(-50%); background: rgba(32,38,43,.85); border-radius: 10px; padding: 6px 16px; font: 700 40px/1 var(--cond); font-variant-numeric: tabular-nums; display: flex; gap: 16px; align-items: baseline; }
#dSpeed small { font: 500 13px/1 var(--body); color: var(--muted); }
#dSpeed[hidden] { display: none; }
#dLights { position: absolute; left: 50%; top: 32%; transform: translateX(-50%); display: flex; gap: 14px; background: rgba(20,22,24,.85); padding: 14px 18px; border-radius: 14px; }
#dLights[hidden] { display: none; }
#dLights i { width: 44px; height: 44px; border-radius: 50%; background: #3A454C; }
#dLights i.on { background: var(--kerb); box-shadow: 0 0 18px var(--kerb); }
#dFlash { position: absolute; left: 50%; top: 22%; transform: translateX(-50%); font: 700 44px/1 var(--cond); text-shadow: 0 2px 8px rgba(0,0,0,.6); opacity: 0; transition: opacity .25s; white-space: nowrap; }
#dFlash.show { opacity: 1; }
#dTouch { position: absolute; inset: auto 0 0 0; height: 46%; display: flex; justify-content: space-between; align-items: flex-end; padding: 0 calc(12px + env(safe-area-inset-right, 0px)) calc(14px + env(safe-area-inset-bottom, 0px)) calc(12px + env(safe-area-inset-left, 0px)); }
#dTouch[hidden] { display: none; }
#dTouch .grp { display: flex; gap: 12px; align-items: flex-end; }
#dTouch button { pointer-events: auto; touch-action: none; user-select: none; -webkit-user-select: none; border: 2px solid rgba(233,230,223,.4); background: rgba(32,38,43,.55); border-radius: 18px; font-size: 22px; }
#dTouch .st { width: 96px; height: 96px; }
#dTouch .pedal { width: 104px; height: 150px; }
#dTouch .pedal.gas { height: 190px; border-color: rgba(79,125,69,.9); }
#dTouch .pedal.brk { border-color: rgba(210,52,43,.9); }
#dTouch button.on { background: rgba(233,230,223,.35); }
#dTouch .centre { position: absolute; left: 50%; bottom: calc(80px + env(safe-area-inset-bottom, 0px)); transform: translateX(-50%); padding: 8px 12px; font-size: 15px; border-radius: 8px; }
@media (max-height: 520px) { #dTouch .pedal { height: 110px; } #dTouch .pedal.gas { height: 140px; } #dTouch .st { width: 80px; height: 80px; } }
`;
    document.head.appendChild(css);
    const root = document.createElement('div'); root.id = 'drive';
    root.innerHTML = `
<div id="dHud" hidden>
  <div class="box"><span id="hPos">–</span><small>position</small></div>
  <div class="box"><span id="hLap">–</span><small>lap</small></div>
  <div class="box" id="hTyreB" hidden><span id="hTyre">–</span><small id="hTyreL">tyres</small></div>
  <div class="box"><span id="hTime">–</span><small id="hTimeL">lap time</small></div>
  <div class="box"><span id="hBest">–</span><small>best</small></div>
</div>
<button id="dPause" hidden>Menu</button>
<ol id="dStand"></ol>
<div id="dSpeed" hidden><span><span id="hKmh">0</span> <small>km/h</small></span><span><span id="hGear">1</span> <small>gear</small></span></div>
<div id="dLights" hidden><i></i><i></i><i></i><i></i><i></i></div>
<div id="dFlash"></div>
<div id="dTouch" hidden>
  <div class="grp"><button class="st" data-k="left">◀</button><button class="st" data-k="right">▶</button></div>
  <button class="centre" id="dCentre">Centre tilt</button>
  <div class="grp"><button class="pedal brk" data-k="brake">Brake</button><button class="pedal gas" data-k="gas">Throttle</button></div>
</div>
<div id="dMenu"></div>`;
    document.body.appendChild(root);
    root.querySelectorAll('#dTouch [data-k]').forEach(b => {
      const k = b.dataset.k, on = v => { touch[k] = v; b.classList.toggle('on', v); };
      b.addEventListener('pointerdown', e => { e.preventDefault(); b.setPointerCapture(e.pointerId); on(true); });
      for (const t of ['pointerup', 'pointercancel', 'lostpointercapture']) b.addEventListener(t, () => on(false));
    });
    $('#dCentre').onclick = () => { Tilt.centre(); this.flash('Tilt centred'); };
    $('#dPause').onclick = () => togglePause();
  },
  menu(show) {
    $('#dMenu').hidden = !show;
    if (show) this.refresh();
    xrMenuMesh.visible = show && renderer.xr.isPresenting;
    if (xrMenuMesh.visible) { placeXrMenu(); drawXrMenu(); }
  },
  hud(show) {
    $('#dHud').hidden = $('#dSpeed').hidden = $('#dPause').hidden = !show;
    if (!show) $('#dStand').replaceChildren();
    this.touchControls();
  },
  touchControls() {
    const racing = D.state !== 'menu' && D.state !== 'results';
    $('#dTouch').hidden = !(racing && isTouch() && !renderer.xr.isPresenting);
    $('#dTouch .grp').style.visibility = cfg.touch === 'buttons' ? 'visible' : 'hidden';
    $('#dCentre').hidden = cfg.touch !== 'tilt';
  },
  lightsN: 0,
  lights(n) {
    this.lightsN = n; const el = $('#dLights'); el.hidden = n < 0;
    el.querySelectorAll('i').forEach((i, k) => i.classList.toggle('on', k < n));
  },
  flash(text) {
    if (!text) return;
    this.flashText = text; this.flashUntil = performance.now() + 2200;
    const f = $('#dFlash'); f.textContent = text; f.classList.add('show');
    clearTimeout(this.ft); this.ft = setTimeout(() => f.classList.remove('show'), 2000);
  },
  tick() {
    const p = D.player; if (!p) return;
    const { gear } = playerGear(p);
    $('#hKmh').textContent = Math.round(Math.abs(p.v) * 3.6); $('#hGear').textContent = p.v < -0.5 ? 'R' : gear;
    const st = standings(), pos = st.findIndex(r => r.you) + 1;
    $('#hPos').textContent = D.kind === 'tt' ? 'TT' : 'P' + pos + '/' + st.length;
    $('#hLap').textContent = D.rally ? 'WP ' + D.wp + '/' + D.track.stage.gates.length : D.kind === 'tt' ? String(D.lap.n + 1) : Math.min(D.lap.n + 1, cfg.laps) + '/' + cfg.laps;
    $('#hTime').textContent = D.rally ? fmt(D.finishT != null ? D.finishT / 1000 : D.raceT + D.pen) : D.lapStarted ? fmt(D.raceT - D.lap.start) : '–';
    $('#hTime').style.color = p.invalid ? 'var(--flag)' : '';
    $('#hTimeL').textContent = D.rally ? (D.pen ? `stage time (+${D.pen} s)` : 'stage time') : p.invalid ? 'track limits' : 'lap time';
    $('#hBest').textContent = fmt(D.lap.best);
    $('#hTyreB').hidden = !D.pits;
    if (D.pits) { const t = pitText(p); $('#hTyre').textContent = t.life + '%'; $('#hTyreL').textContent = p.inPit || !p.pitDone ? t.status.toLowerCase() : 'tyres'; }
    if (D.kind !== 'tt') {
      const you = st.findIndex(r => r.you), lo = Math.max(0, Math.min(you - 2, st.length - 5)), show = st.slice(lo, lo + 5);
      $('#dStand').innerHTML = show.map((r, i) => `<li class="${r.you ? 'you' : ''}"><span>${lo + i + 1}</span><span class="c" style="background:${r.color}"></span><span>${r.tla}</span><span class="g">${r.gap}</span></li>`).join('');
    }
  },
  lobby(msg) { this.lobbyMsg = msg || ''; if (!$('#dMenu').hidden) this.refresh(); },
  results(rows) { this.resultRows = rows; },
  refresh() {
    if (!this.built) return;
    const m = $('#dMenu'), tr = D.track, sessions = KB.getSessions();
    const seg = (name, opts, val) => `<div class="seg" data-seg="${name}">${opts.map(([v, l]) => `<button data-v="${v}" class="${String(val) === String(v) ? 'on' : ''}">${l}</button>`).join('')}</div>`;
    const circuits = []; const seen = new Set();
    for (const s of sessions) if (!seen.has(s.circuit_key)) { seen.add(s.circuit_key); circuits.push(s); }
    const sameCircuit = tr ? sessions.filter(s => String(s.circuit_key) === String(tr.circuitKey)) : [];
    const ghostSessions = sameCircuit.length ? sameCircuit : [];
    const racing = D.state === 'race' || D.state === 'lights' || D.state === 'finished';
    let h = '';
    if (D.state === 'results' && this.resultRows) {
      h += `<h2>Results</h2><p class="sub">${D.trackName || 'Circuit'} · ${D.rally ? (D.track.stage.len / 1000).toFixed(1) + ' km stage' : cfg.laps + ' laps'}</p><ol class="res">` +
        this.resultRows.map(r => `<li class="${r.you ? 'you' : ''}"><span style="background:${r.color};height:18px"></span><span>${r.tla}</span><span>${r.fin != null ? fmt(r.fin / 1000) : r.gap || 'running'}</span></li>`).join('') + '</ol>';
      if (D.lap.best != null) h += `<p class="sub">${D.rally ? 'Your best stage' : 'Your best lap'} ${fmt(D.lap.best)}</p>`;
    } else {
      h += `<h2>${D.paused ? 'Paused' : 'Drive'}</h2><p class="sub">${tr ? (D.trackName || 'Loaded circuit') : 'Choose a circuit to drive.'}</p>`;
    }
    if (!racing) {
      h += `<h4>Circuit</h4><div class="row"><select id="dCirc">${circuits.map(s => `<option value="${s.session_key}" ${tr && String(s.circuit_key) === String(tr.circuitKey) ? 'selected' : ''}>${s.circuit_short_name || s.location} (${new Date(s.date_start).getFullYear()})</option>`).join('')}</select><button class="ghost" id="dLoadCirc">Load</button></div>`;
      h += `<h4>Race</h4>` + seg('type', [['tt', 'Time trial'], ['ghosts', 'Real drivers'], ['ai', 'AI race'], ['online', 'Online']], cfg.type);
      if (cfg.type === 'tt') h += `<label class="chk"><input type="checkbox" id="dOwnGhost" ${cfg.ownGhost ? 'checked' : ''}> Race my best-lap ghost</label><p class="sub">Flying laps. Leaving the track for more than a moment cancels the lap.</p>`;
      if (cfg.type !== 'tt' && !(cfg.type === 'online' && Net.ws && !Net.isHost())) h += `<h4>Laps</h4>` + seg('laps', [[1, '1'], [3, '3'], [5, '5'], [10, '10']], cfg.laps) +
        (cfg.type !== 'ghosts' ? `<h4>Pit stop</h4>` + seg('pits', [['0', 'Off'], ['1', 'On']], cfg.pits ? '1' : '0') + `<p class="sub">Tyres wear and lose grip; stop at least once for fresh ones or get +30 s. 2 laps or more.</p>` : '');
      if (cfg.type === 'ghosts') {
        h += `<label>Session to race<select id="dGhostSess">${ghostSessions.length ? ghostSessions.map(s => `<option value="${s.session_key}">${s.session_name} (${new Date(s.date_start).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })})</option>`).join('') : '<option value="">No sessions at this circuit this season</option>'}</select></label>`;
        h += `<label>Their pace: <b id="dPaceV">${cfg.pace}%</b> of real<input type="range" id="dPace" min="60" max="100" value="${cfg.pace}"></label>`;
        h += `<p class="sub">Every driver's fastest lap from that session, all starting at the line with you. Ghosts don't collide. Downloads once per session, about 20 to 60 seconds.</p>`;
      }
      if (cfg.type === 'ai') {
        h += `<label>Rivals: <b id="dRivV">${cfg.rivals}</b><input type="range" id="dRiv" min="1" max="19" value="${cfg.rivals}"></label>`;
        h += `<h4>Rivals' level</h4>` + seg('aiLevel', [['beginner', 'Beginner'], ['amateur', 'Amateur'], ['pro', 'Pro']], cfg.aiLevel);
        h += `<h4>Start from</h4>` + seg('gridPos', [['back', 'Back'], ['middle', 'Middle'], ['front', 'Pole']], cfg.gridPos);
      }
      if (cfg.type === 'online') {
        h += `<label>Your name<input type="text" id="dName" maxlength="12" value="${(cfg.name || '').replace(/"/g, '')}" placeholder="Shown to other players"></label>`;
        if (!Net.ws) {
          h += `<div class="row"><button class="go" id="dCreate">Create room</button></div><div class="row" style="margin-top:8px"><input type="text" id="dCode" maxlength="4" placeholder="Room code" style="text-transform:uppercase"><button class="ghost" id="dJoin">Join</button></div>`;
          h += `<p class="sub">Uses your relay and its key, so friends need your share link first. Computer rivals aren't available online.</p>`;
        } else {
          h += `<p class="sub">Room code</p><div class="code">${Net.code}</div><ol>${Net.peers.map(p => `<li><span style="color:${p.color}">●</span> ${p.name}${p.id === Net.host ? ' (host)' : ''}${p.id === Net.id ? ' (you)' : ''}</li>`).join('')}</ol>`;
          h += `<p class="sub">${this.lobbyMsg || (Net.isHost() ? 'Share the code. Start when everyone has joined.' : (Net.setup ? 'Waiting for the host to start.' : 'Waiting for the host to choose a circuit.'))}</p>`;
          const R = raceBets(), mk = R && R.market();
          if (R && !mk && Net.isHost() && Net.peers.length >= 2) h += `<div class="row"><button class="ghost" id="dBets">Open bets on the winner</button></div>`;
          else if (mk) h += `<p class="sub">Bets on the winner are ${mk.status === 'open' ? 'open' : 'closed'}: pool ${mk.pool.toLocaleString()} chips. Place them under Poker and race bets.</p>`;
          h += `<div class="row"><button class="ghost" id="dLeave">Leave room</button></div>`;
        }
      }
    }
    h += `<h4>View</h4>` + seg('view', [['cockpit', 'Cockpit'], ['chase', 'Chase'], ['rc', 'Table (RC)']], D.view);
    h += `<h4>Controls</h4>`;
    if (isTouch()) {
      h += seg('touch', [['tilt', 'Tilt to steer'], ['buttons', 'Steering buttons']], cfg.touch);
      if (cfg.touch === 'tilt') h += `<label class="chk"><input type="checkbox" id="dTiltInv" ${cfg.tiltInv ? 'checked' : ''}> Reverse tilt direction</label>`;
    }
    h += `<p class="sub">Keyboard: arrows or WASD. Game controller: left stick, right trigger, left trigger. Quest: choose wheel or thumbstick in the headset menu; hands work as a wheel, pinch for throttle (right) and brake (left).</p>`;
    h += `<label class="chk"><input type="checkbox" id="dAuto" ${cfg.autoThrottle ? 'checked' : ''}> Auto throttle</label>`;
    h += `<label class="chk"><input type="checkbox" id="dBrk" ${cfg.brakeAssist ? 'checked' : ''}> Braking assist</label>`;
    h += `<label class="chk"><input type="checkbox" id="dSteer" ${cfg.steerAssist ? 'checked' : ''}> Steering assist</label>`;
    h += `<label class="chk"><input type="checkbox" id="dSlip" ${cfg.slip ? 'checked' : ''}> Wheelspin and lock-ups (too much throttle spins the rear, too much brake locks the fronts)</label>`;
    h += `<label class="chk"><input type="checkbox" id="dSound" ${cfg.sound ? 'checked' : ''}> Engine sound</label>`;
    h += `<h4>Circuit display</h4><label class="chk"><input type="checkbox" id="dTrack" ${cfg.drawTrack ? 'checked' : ''}> Draw the track</label>`;
    h += `<label class="chk"><input type="checkbox" id="dBoards" ${cfg.boards ? 'checked' : ''}> Braking boards (200, 100, 50 m)</label>`;
    if (tr && D.boards) h += `<p class="sub">${D.boardCorners ? `Boards before ${D.boardCorners} braking corner${D.boardCorners > 1 ? 's' : ''} on this circuit.` : 'No corners here need heavy braking, so there are no boards.'}</p>`;
    if (!racing) h += `<h4>Your car</h4><div class="sw">${TEAM.map(([n, c]) => `<button data-col="${c}" title="${n}" style="background:${c}" class="${cfg.color === c ? 'on' : ''}"></button>`).join('')}</div>`;
    h += `<div class="row" style="margin-top:18px">`;
    if (D.paused) h += `<button class="go" id="dResume">Resume</button><button class="ghost" id="dRestart">Restart</button>`;
    else if (racing && D.kind === 'online') h += `<button class="go" id="dResume">Back to race</button>`;
    else if (cfg.type === 'online') { if (Net.ws && Net.isHost()) h += `<button class="go" id="dStart">Start race</button>`; }
    else h += `<button class="go" id="dStart">${D.state === 'results' ? 'Race again' : 'Start'}</button>`;
    h += `</div><div class="row" style="margin-top:8px">`;
    if (App.xrSupported && !renderer.xr.isPresenting) h += `<button class="ghost" id="dXR">${App.arOK ? 'Enter mixed reality' : 'Enter VR'}</button>`;
    h += `<button class="ghost" id="dExit">Exit drive mode</button></div><p class="sub" style="margin-top:10px">Drive mode build ${DRIVE_BUILD}</p>`;
    m.innerHTML = h;
    this.wire();
  },
  wire() {
    const m = $('#dMenu');
    m.querySelectorAll('[data-seg]').forEach(s => s.querySelectorAll('button').forEach(b => b.onclick = () => {
      const k = s.dataset.seg, v = b.dataset.v;
      if (k === 'view') setView(v);
      else { cfg[k] = k === 'laps' ? +v : k === 'pits' ? v === '1' : v; saveCfg(); if (k === 'pits' && Net.isHost()) Net.publishSetup(); if (k === 'touch' && v === 'tilt') Tilt.enable().catch(e => toast(e.message, 7000)); if (k === 'laps' && Net.isHost()) Net.publishSetup(); }
      this.refresh();
    }));
    const on = (id, ev, fn) => { const el = m.querySelector('#' + id); if (el) el[ev] = fn; };
    on('dLoadCirc', 'onclick', async () => {
      const sk = +$('#dCirc').value, s = KB.getSessions().find(x => x.session_key === sk); if (!s) return;
      this.flash('Loading circuit…');
      try { await loadCircuitFor(s); D.fieldGhosts = null; if (Net.isHost()) Net.publishSetup(); this.flash('Circuit ready'); } catch (e) { toast(e.message, 7000); }
      this.refresh();
    });
    on('dOwnGhost', 'onchange', e => { cfg.ownGhost = e.target.checked; saveCfg(); });
    on('dPace', 'oninput', e => { cfg.pace = +e.target.value; $('#dPaceV').textContent = cfg.pace + '%'; saveCfg(); });
    on('dRiv', 'oninput', e => { cfg.rivals = +e.target.value; $('#dRivV').textContent = cfg.rivals; saveCfg(); });
    on('dName', 'onchange', e => { cfg.name = e.target.value.trim(); saveCfg(); if (Net.ws) Net.send({ t: 'hello', name: playerName(), color: cfg.color }); });
    on('dTiltInv', 'onchange', e => { cfg.tiltInv = e.target.checked; saveCfg(); });
    on('dAuto', 'onchange', e => { cfg.autoThrottle = e.target.checked; saveCfg(); });
    on('dBrk', 'onchange', e => { cfg.brakeAssist = e.target.checked; saveCfg(); });
    on('dSlip', 'onchange', e => { cfg.slip = e.target.checked; saveCfg(); });
    on('dSteer', 'onchange', e => { cfg.steerAssist = e.target.checked; saveCfg(); });
    on('dSound', 'onchange', e => { cfg.sound = e.target.checked; saveCfg(); if (!cfg.sound) Snd.stop(); });
    on('dTrack', 'onchange', e => setDrawTrack(e.target.checked));
    on('dBoards', 'onchange', e => setBoards(e.target.checked));
    m.querySelectorAll('[data-col]').forEach(b => b.onclick = () => { cfg.color = b.dataset.col; saveCfg(); if (Net.ws) Net.send({ t: 'hello', name: playerName(), color: cfg.color }); this.refresh(); });
    on('dCreate', 'onclick', () => {
      if (!D.track) { toast('Load a circuit first; the room uses it.'); return; }
      if (window.KBHang && KBHang.active()) { raceFriends(); return; } // in a hangout: race the people in it
      Net.connect(roomCode()); Net.pendingSetup = true;
    });
    on('dJoin', 'onclick', () => { const c = ($('#dCode').value || '').toUpperCase().replace(/[^A-Z]/g, ''); if (c.length !== 4) { toast('Room codes are 4 letters.'); return; } Net.connect(c); });
    on('dLeave', 'onclick', () => { Net.leave(); this.refresh(); });
    on('dBets', 'onclick', () => { openRaceBets(); setTimeout(() => this.refresh(), 400); });
    on('dStart', 'onclick', () => startFromMenu());
    on('dResume', 'onclick', () => closeMenu());
    on('dRestart', 'onclick', () => startFromMenu());
    on('dXR', 'onclick', () => KB.enterXR());
    on('dExit', 'onclick', () => Drive.close());
  }
};
async function startFromMenu() {
  if (!D.track) { toast('Load a circuit first.'); return; }
  if (needRacePass(cfg.type !== 'online' && freeSolo(D.track.circuitKey))) return;
  Snd.start();
  if (isTouch() && cfg.touch === 'tilt' && !renderer.xr.isPresenting) {
    try { await Tilt.enable(); } catch (e) { toast(e.message, 8000); cfg.touch = 'buttons'; saveCfg(); }
  }
  if (cfg.type === 'online') {
    if (!Net.ws) { toast('Create or join a room first.'); return; }
    if (!Net.isHost()) { toast('The host starts the race.'); return; }
    Net.publishSetup(); Net.send({ t: 'start' }); return;
  }
  if (cfg.type === 'ghosts') {
    const sel = $('#dGhostSess'), sk = sel ? +sel.value : 0, sess = KB.getSessions().find(s => s.session_key === sk);
    if (!sess) { toast('Choose a session from this circuit to race.'); return; }
    if (!D.fieldGhosts || D.fieldGhostsKey !== sk) {
      try {
        UI.flash('Downloading laps…');
        D.fieldGhosts = await loadFieldGhosts(sess, (n, t) => { $('#dMenu .sub').textContent = `Downloading laps ${n} of ${t}…`; });
        D.fieldGhostsKey = sk;
      } catch (e) { toast('Couldn’t get the laps: ' + e.message + '. OpenF1 locks its free data during live sessions.', 9000); return; }
    }
  }
  if (D.state !== 'menu') endRace();
  startRace(cfg.type);
}

/* ---------------- Per-frame ---------------- */
let uiT = 0;
function frame(dt, xrFrame) {
  const tr = D.track, xr = renderer.xr.isPresenting;
  if (xr) {
    if (D.wasXR !== true) {
      D.wasXR = true; D.seat = null; D.inCar = false; applyViewMode(); UI.touchControls();
      App.placing = D.view === 'rc' && !App.placed; // only the table view needs a table
      if (D.menuOpen) { xrMenuMesh.visible = true; placeXrMenu(); drawXrMenu(); }
      setTimeout(() => toast(D.view === 'rc' ? 'Point at a table and pull the trigger (or pinch) to place the circuit.' : 'Sit comfortably, then press Start. Press a thumbstick in to recentre.', 7000), 50);
    }
    if (!D.seat && (D.seatWait = (D.seatWait || 0) - dt) <= 0) { const h = KB.xrHead(); if (h.lengthSq() > 0) recenter(); }
    if (D.boarding && D.seat && D.player) { // walked into the cockpit
      const ce = KB.modelGroup.localToWorld(eyeFor('cockpit', D.player, D.player.h, new THREE.Vector3())), h = KB.xrHead();
      if (Math.hypot(ce.x - h.x, ce.z - h.z) < 0.35) board();
    }
    KB.placementTick(xrFrame);
    xrPointerTick();
    startCardTick();
    const showRays = !fullSizeXR() || D.xrMenu || D.preStart; // hide pointer lines while driving full size
    for (const c of KB.controllers) c.userData.line.visible = showRays;
  } else if (D.wasXR) { D.wasXR = false; D.seat = null; D.inCar = false; D.boarding = false; endPreStart(); xrMenuMesh.visible = hudMesh.visible = vig.visible = false; applyViewMode(); UI.touchControls(); }
  const xin = xr ? xrInput(xrFrame) : null;
  const running = tr && D.player && (D.state === 'race' || D.state === 'lights' || D.state === 'finished') && !D.paused;
  if (running) {
    const ents = [D.player, ...D.ais];
    unsmooth(ents); // the physics works on the true positions
    const inp = gearLimits(applyAssists(gatherInput(dt, xin), D.player), D.player);
    D.accum = Math.min(D.accum + dt, 0.1);
    const STEP = 1 / 120;
    while (D.accum >= STEP) { for (const e of ents) snapPrev(e); simStep(STEP, inp); D.accum -= STEP; }
    smooth(ents, D.accum / STEP); // everything you see sits between the last two physics steps
    Tyre.update(D.player, dt);
    const { rpm } = playerGear(D.player);
    Snd.update(rpm, D.state === 'race' ? inp.throttle : 0.2, true);
  } else Tyre.update(null, dt);
  // others
  if (tr && D.player) {
    if (D.kind === 'ghosts' && D.lapStarted) {
      const t = (D.raceT - (D.fieldT0 || 0)) * 1000 * (cfg.pace / 100);
      for (const e of D.ghosts) {
        const g = ghostAt(e.g, t); e.dist = g.dist; e.lat = g.lat;
        const p = tmpV, pose = Sim.poseAt(tr, e.dist, e.lat, p);
        placeMesh(e, p.x, p.y, p.z, pose.yaw, true);
      }
    } else for (const e of D.ghosts) placeMesh(e, 0, 0, 0, 0, false);
    if (D.ownGhostEnt) {
      const g = D.ownGhost && D.ownGhost.ghost, t = D.raceT - D.lap.start;
      if (g && g.length > 2 && D.lapStarted && t <= g[g.length - 1][0]) {
        let lo = 0, hi = g.length - 1; while (lo < hi - 1) { const mm = (lo + hi) >> 1; if (g[mm][0] <= t) lo = mm; else hi = mm; }
        const a = g[lo], b = g[hi], f = b[0] > a[0] ? clamp((t - a[0]) / (b[0] - a[0]), 0, 1) : 0;
        placeMesh(D.ownGhostEnt, a[1] + (b[1] - a[1]) * f, a[4] + (b[4] - a[4]) * f, a[2] + (b[2] - a[2]) * f, a[3] + wrapA(b[3] - a[3]) * f, true);
      } else placeMesh(D.ownGhostEnt, 0, 0, 0, 0, false);
    }
    for (const a of D.ais) placeMesh(a, a.x, a.y, a.z, a.h, true);
    for (const r of D.remotes.values()) { r.live = Net.interp(r); estimateWheels(r); placeMesh(r, r.x, r.y, r.z, r.h, r.live); }
    const p = D.player;
    placeMesh(p, p.x, p.y, p.z, p.h, true);
    // the desert: dust kicked up behind every vehicle, and the tracks they leave in the sand
    if (D.rally && RL() && RL().fx && p.model) try {
      const ents = [], add = (e, key, show) => { if (!e || !e.model) return; const S = RL().spec(e.veh); ents.push({ key, x: e.x, y: e.y, z: e.z, h: e.h, v: e.v || 0, air: !!e.air, len: S.len, w: S.w, kind: e.veh, show }); };
      add(p, 'me', true); D.ais.forEach((a, i) => add(a, 'ai' + i, true));
      for (const [id, r] of D.remotes) add(r, 'net' + id, !!r.live);
      RL().fx.update(dt, ents, D.track, [p.model, p.real]);
    } catch (e) { if (!D.fxErr) { D.fxErr = 1; KBLog('desert dust: ' + e.message); } }
    // the bots and friends around you, heard where they are
    if (window.KBEngine && KBEngine.ready() && cfg.sound && running) try {
      if (!fieldPool) fieldPool = KBEngine.pool(4);
      const big = fullSizeXR(), srcs = [];
      D.ais.forEach((a, i) => { if (a.model) srcs.push({ key: 'ai' + i, obj: big ? a.real : a.model, pitch: vPitch(a) }); });
      for (const [id, r] of D.remotes) if (r.model && r.live) srcs.push({ key: 'net' + id, obj: big ? r.real : r.model, pitch: vPitch(r) });
      fieldPool.update(srcs, { gain: 0.5, ref: 9, set: D.player && D.player.vk && !D.player.vk.hyper ? 'rally' : 'f1' });
    } catch (e) { if (!fieldPool.err) { fieldPool.err = 1; window.KBLog && KBLog('drive sound: ' + e.message); } }
  }
  // online: the host's room setup arrives once the socket is open
  if (Net.pendingSetup && Net.ws && Net.ws.readyState === 1 && Net.id != null) { Net.pendingSetup = false; Net.publishSetup(); }
  if (performance.now() - uiT > 200) {
    uiT = performance.now();
    if (D.state !== 'menu' && D.state !== 'results') UI.tick();
    if (xr) { hudMesh.visible = !!D.player && D.state !== 'menu' && D.state !== 'results'; if (hudMesh.visible) drawHud(); if (D.xrMenu) drawXrMenu(); }
    if (cockpit.rig.visible) drawDash();
  }
  // render
  updateCockpit();
  if (xr) {
    KB.setGhostPost(null);
    const full = fullSizeXR();
    if (full) placeWorldXR(dt);
    updateGripLock(); // after the world is placed for this frame: before, the wheel's position was a frame behind the car (a metre at racing speed), so hands never locked on
    if (hudMesh.visible) placeHud();
    xrMenuMesh.visible = D.xrMenu;
    updateVignette(dt);
    renderer.render(scene, camera);
  } else if (D.view === 'rc' || !D.player) {
    if (D.player && D.state !== 'menu') rcFollow();
    KB.flatCamTick();
    renderer.render(scene, camera);
  } else {
    updateFlatCam(dt);
    driveCam.aspect = camera.aspect; driveCam.updateProjectionMatrix();
    const fog = scene.fog; scene.fog = KB.FOG;
    renderer.render(scene, driveCam);
    scene.fog = fog;
  }
}

/* Race from the garage car: the host sits in the show car, picks a circuit and whether bots fill the grid, and presses
   Start. With friends in the hangout everyone is brought into the race (the hangout's room code); alone it's an AI race,
   or a time trial with no bots. */
async function carRace(o) {
  o = o || {};
  const H0 = window.KBHang, alone = !(H0 && H0.active && H0.active() && H0.others && H0.others() > 0);
  if (needRacePass(alone && freeSolo(o.sess ? o.sess.circuit_key : D.track && D.track.circuitKey))) return;
  if (!D.active) Drive.open();
  if (o.sess && !(D.track && String(D.track.circuitKey) === String(o.sess.circuit_key))) {
    try { await loadCircuitFor(o.sess); D.fieldGhosts = null; } catch (e) { toast(e.message, 7000); return; }
  }
  if (!D.track) { toast('Load a circuit first.'); return; }
  setView('cockpit');
  const H = window.KBHang, friends = !!(H && H.active && H.active() && H.others && H.others() > 0);
  if (!friends) {
    cfg.type = o.bots ? 'ai' : 'tt'; if (o.bots) cfg.rivals = D.track && D.track.rally ? 7 : 9; saveCfg(); UI.refresh();
    closeMenu(); return startFromMenu();
  }
  cfg.type = 'online'; saveCfg(); raceFriends(); closeMenu();
  toast('Bringing everyone to the grid…', 5000);
  const want = H.others() + 1, t0 = performance.now();
  while (performance.now() - t0 < 10000) { // wait for friends to reach the race room (up to 10 s)
    await new Promise(r => setTimeout(r, 400));
    if (Net.ws && Net.ws.readyState === 1 && Net.id != null && Net.peers.length >= want) break;
  }
  if (!Net.ws || Net.ws.readyState !== 1 || !Net.isHost()) { toast('Couldn’t set up the race room. Try again from the car.', 7000); return; }
  Net.publishSetup();
  await new Promise(r => setTimeout(r, 600)); // friends build the circuit first
  closeMenu();
  Net.send({ t: 'start', hold: true, bots: o.bots ? Math.max(0, (D.track && D.track.rally ? 8 : 10) - Net.peers.length) : 0 }); // lights wait until everyone is ready and the host starts
}

/* Car setup from the garage car (garage.js): the same settings as the race menu, with your wheel shown in the show car
   so you can place it, and your seat moved where it'll be in the race. */
let garageBody = null;
const _gl = new THREE.Vector3(), _gr = new THREE.Vector3();
function garageRig(host) {
  if (!host || D.active) {
    if (cockpit.rig.parent && cockpit.rig.parent.userData.garageCar) cockpit.rig.parent.remove(cockpit.rig);
    if (garageBody) { garageBody.geometry = KB.CarGeo.body; garageBody = null; }
    return;
  }
  host.userData.garageCar = true;
  // the desert garage's rally vehicle or the hypercar garage's show car: its own cab (a hypercar keeps the race car's wheel)
  const rally = !!host.userData.rally, own = rally || !!host.userData.hyper; setCabin(own ? host.userData.rally || host.userData.hyper : null);
  if (!garageBody && !own) drawDash(); // a blank screen, not an empty (see-through) one
  if (cockpit.rig.parent !== host) { if (cockpit.rig.parent) cockpit.rig.parent.remove(cockpit.rig); host.add(cockpit.rig); }
  if (!garageBody && !own) { garageBody = host.children[0]; garageBody.geometry = KB.CarGeo.bodyOpen; }
  if (own) { drawDash(); cockpit.rig.position.x = EYE.x || 0; wheel.visible = !D.noWheel; } else cockpit.rig.position.x = 0;
  pickWheel(rally); // the rally vehicles' wheel here too, not the race car's
  cockpit.rig.visible = true;
  wheel.position.set(0, WHEEL.y + cfg.wheelDy, WHEEL.z + cfg.wheelDz); wheel.rotation.set(WHEEL.tilt, 0, 0, 'XYZ');
  for (const g of cockpit.gloves) g.visible = false; for (const a of cockpit.arms) a.visible = false;
}
function garageFit() {
  toast('Hold your hands where the wheel should be…', 2500);
  setTimeout(() => {
    let l = null, r = null;
    for (const c of KB.controllers) { const h = c.userData.src && c.userData.src.handedness; if (h === 'left') l = c.getWorldPosition(_gl); else if (h === 'right') r = c.getWorldPosition(_gr); }
    if (!l || !r || !cockpit.rig.parent) { toast('Both hands need to be in view to fit the wheel.'); return; }
    cockpit.rig.updateWorldMatrix(true, false);
    const a = cockpit.rig.worldToLocal(l.clone()), b = cockpit.rig.worldToLocal(r.clone()), m = a.add(b).multiplyScalar(0.5);
    cfg.wheelDy = clamp(m.y - WHEEL.y, ...WR.dy); cfg.wheelDz = clamp(m.z - WHEEL.z + 0.03, ...WR.dz); cfg.wheelAuto = false; saveCfg();
    toast('Wheel moved to your hands.');
  }, 2000);
}
const setup = {
  cfg, save: saveCfg, garageRig, fit: garageFit, colors: TEAM,
  paint(c) { cfg.color = c; saveCfg(); if (Net.ws) Net.send({ t: 'hello', name: playerName(), color: cfg.color }); UI.refresh && UI.refresh(); },
  seat(dy, dz) { cfg.seatDy = clamp(cfg.seatDy + dy, -0.25, 0.15); cfg.seatDz = clamp(cfg.seatDz + dz, -0.25, 0.2); saveCfg(); },
  resetSeat() { cfg.seatDy = SEAT0.y; cfg.seatDz = SEAT0.z; saveCfg(); },
  wheel(dy, dz) { cfg.wheelDy = clamp(cfg.wheelDy + dy, ...WR.dy); cfg.wheelDz = clamp(cfg.wheelDz + dz, ...WR.dz); cfg.wheelAuto = false; saveCfg(); },
  resetWheel() { cfg.wheelDy = 0; cfg.wheelDz = 0; saveCfg(); },
  toggle(k) { cfg[k] = !cfg[k]; saveCfg(); },
  comfort() { const lv = ['off', 'low', 'medium', 'high']; cfg.comfort = lv[(lv.indexOf(cfg.comfort) + 1) % 4]; saveCfg(); }
};

/* ---------------- Open and close ---------------- */
const Drive = {
  active: false,
  open() {
    UI.build();
    this.active = D.active = true;
    document.body.classList.add('driving');
    for (const c of KB.Cars.values()) { if (c.model) c.model.visible = c.real.visible = c.label.visible = false; }
    if (KB.Replay) KB.Replay.playing = false;
    KB.uiMesh.visible = false; KB.chaseMesh.visible = false;
    if (App.track && App.track !== D.track) setDriveTrack(App.track, (App.modeLabel || '').replace(/^(Replay|Live):\s*/, '').split(',')[0]);
    D.state = 'menu'; D.view = cfg.view; camInit = false; D.inCar = false; D.boarding = false;
    App.trackOverride = cfg.drawTrack; KB.applyTrackVis(); // the viewer's own track setting is left alone
    applyViewMode(); layoutBoards(true);
    openMenu();
    if (isTouch() && cfg.touch === 'tilt') Tilt.enable().catch(() => {});
  },
  close() {
    endRace(); Net.leave(); if (RL() && RL().fx) RL().fx.reset();
    this.active = D.active = false; showPitLane();
    document.body.classList.remove('driving');
    $('#dMenu').hidden = true; UI.hud(false); $('#dTouch').hidden = true;
    xrMenuMesh.visible = hudMesh.visible = vig.visible = false; updateCockpit();
    App.forceRealModel = false; KB.rebuildModelTrack(); KB.layoutModel();
    App.trackOverride = null; KB.applyTrackVis(); layoutBoards(true);
    KB.setGhostPost(null);
    if (renderer.xr.isPresenting) { KB.uiMesh.visible = true; for (const c of KB.controllers) c.userData.line.visible = true; KB.positionPanels(); }
  },
  frame, onSelect: onSelectXR, recenter, joinFriends, raceFriends, carRace, setup,
  allowMapGestures() { return D.view === 'rc'; },
  handsOn: () => fullSizeXR(), gripPose, pause: () => togglePause(), _D: D, _Sim: Sim, _cockpit: cockpit, _menu: () => xmHits, _net: Net
};
window.KBDrive = Drive;
})();
