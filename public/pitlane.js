// Finds a circuit's pit lane in its model's road map (index.html loadCircuitModel), for pit stops (drive.js).
// The pit lane runs beside the start/finish straight, on the model's tarmac but kept apart from the track by the pit wall
// (or grass). So: the cheapest way over the road from about a kilometre before the line to about a kilometre after it,
// where every metre of road joined straight across to the track costs 30 times more than a metre of road apart from it,
// takes the pit lane if there is one. Its part apart from the track is the pit lane; it is followed back to where it
// leaves the track and on to where it rejoins.
// Returns null when the road map has no such lane (some models' road maps hold only the racing surface).
// tr: the drive track (length, at(frac, out), project(v, hint)); G: readRoadGrid; F: the model fit (toModel, s, th, refl, tx, tz).
(function () {
  function findPitLane(tr, G, F, opt) {
    opt = opt || {};
    const L = tr.length, cell = G.cell, nx = G.nx, nz = G.nz;
    const W = Math.min(opt.window || 1100, (L - 300) / 2);
    const c = Math.cos(F.th || 0), sn = Math.sin(F.th || 0), fs = F.s || 1, fr = F.refl || 1;
    const fromModel = (mx, mz) => [fs * (c * fr * mx - sn * mz) + (F.tx || 0), fs * (sn * fr * mx + c * mz) + (F.tz || 0)];
    const v = vec();
    const gx = mx => (mx - G.x0) / cell, gz = mz => (mz - G.z0) / cell;
    const lineAt = s => { tr.at(((s % L) + L) % L / L, v); const [mx, mz] = F.toModel(v.x, v.z); return [gx(mx), gz(mz)]; };
    // the lap every 2 m, in grid cells; the window around the start line
    const all = [], win = [];
    for (let s = 0; s < L; s += 2) all.push(lineAt(s));
    for (let s = -W; s <= W; s += 2) win.push(lineAt(s));
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const [a, b] of win) { x0 = Math.min(x0, a); x1 = Math.max(x1, a); z0 = Math.min(z0, b); z1 = Math.max(z1, b); }
    const M = 45; x0 = Math.max(0, Math.floor(x0) - M); z0 = Math.max(0, Math.floor(z0) - M); x1 = Math.min(nx - 1, Math.ceil(x1) + M); z1 = Math.min(nz - 1, Math.ceil(z1) + M);
    const RW = x1 - x0 + 1, RH = z1 - z0 + 1, N = RW * RH;
    if (RW < 4 || RH < 4) return null;
    // distance from the lap (any part of it), in cells
    // distance from the lap (any part of it) in cells, and which lap cell is nearest (src)
    const dist = new Float32Array(N).fill(1e9), src = new Int32Array(N).fill(-1);
    for (const [a, b] of all) { const i = Math.round(a) - x0, k = Math.round(b) - z0; if (i >= 0 && k >= 0 && i < RW && k < RH) { dist[k * RW + i] = 0; src[k * RW + i] = k * RW + i; } }
    const D2 = Math.SQRT2, relax = (q, p, l) => { if (dist[p] + l < dist[q]) { dist[q] = dist[p] + l; src[q] = src[p]; } };
    for (let k = 0; k < RH; k++) for (let i = 0; i < RW; i++) { const q = k * RW + i;
      if (i > 0) relax(q, q - 1, 1); if (k > 0) { relax(q, q - RW, 1); if (i > 0) relax(q, q - RW - 1, D2); if (i < RW - 1) relax(q, q - RW + 1, D2); } }
    for (let k = RH - 1; k >= 0; k--) for (let i = RW - 1; i >= 0; i--) { const q = k * RW + i;
      if (i < RW - 1) relax(q, q + 1, 1); if (k < RH - 1) { relax(q, q + RW, 1); if (i < RW - 1) relax(q, q + RW + 1, D2); if (i > 0) relax(q, q + RW - 1, D2); } }
    const roadAt = q => { const i = q % RW, k = (q - i) / RW, gq = (k + z0) * nx + (i + x0); return G.sd[gq] <= 0 && !(G.walls && G.walls[gq] === 1); };
    const road = new Uint8Array(N);
    for (let q = 0; q < N; q++) road[q] = dist[q] * cell <= 60 && roadAt(q) ? 1 : 0;
    // apart from the track: the way straight to the nearest bit of lap crosses grass, a wall or a barrier (the pit wall).
    // A wide road or tarmac run-off beside the track is joined to it all the way across, so it doesn't count.
    const apart = new Uint8Array(N);
    for (let q = 0; q < N; q++) {
      if (!road[q] || dist[q] * cell <= 4 || src[q] < 0) continue;
      const i = q % RW, k = (q - i) / RW, si = src[q] % RW, sk = (src[q] - si) / RW, n = Math.ceil(dist[q] * 2);
      for (let t = 1; t < n; t++) { const ii = Math.round(i + (si - i) * t / n), kk = Math.round(k + (sk - k) * t / n), p = kk * RW + ii; if (!roadAt(p)) { apart[q] = 1; break; } }
    }
    const cellOf = ([a, b]) => { let i = Math.round(a) - x0, k = Math.round(b) - z0; i = Math.max(0, Math.min(RW - 1, i)); k = Math.max(0, Math.min(RH - 1, k));
      if (road[k * RW + i]) return k * RW + i;
      for (let r = 1; r < 6; r++) for (let dk = -r; dk <= r; dk++) for (let di = -r; di <= r; di++) { const ii = i + di, kk = k + dk; if (ii >= 0 && kk >= 0 && ii < RW && kk < RH && road[kk * RW + ii]) return kk * RW + ii; }
      return -1; };
    const st = cellOf(win[Math.round(win.length * 0.04)]), en = cellOf(win[Math.round(win.length * 0.96)]);
    if (st < 0 || en < 0) return null;
    // Dijkstra over the road (binary heap)
    const g = new Float32Array(N).fill(Infinity), from = new Int32Array(N).fill(-1), done = new Uint8Array(N);
    let hk = new Float32Array(1024), hv = new Int32Array(1024), hn = 0;
    const push = (key, val) => { if (hn === hk.length) { const a = new Float32Array(hn * 2), b = new Int32Array(hn * 2); a.set(hk); b.set(hv); hk = a; hv = b; }
      let i = hn++; while (i > 0) { const p = (i - 1) >> 1; if (hk[p] <= key) break; hk[i] = hk[p]; hv[i] = hv[p]; i = p; } hk[i] = key; hv[i] = val; };
    const pop = () => { const top = hv[0], k = hk[--hn], val = hv[hn]; let i = 0;
      for (;;) { let l = 2 * i + 1; if (l >= hn) break; if (l + 1 < hn && hk[l + 1] < hk[l]) l++; if (hk[l] >= k) break; hk[i] = hk[l]; hv[i] = hv[l]; i = l; } hk[i] = k; hv[i] = val; return top; };
    g[st] = 0; push(0, st);
    const NB = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, D2], [1, -1, D2], [-1, 1, D2], [-1, -1, D2]];
    while (hn) {
      const q = pop(); if (done[q]) continue; done[q] = 1; if (q === en) break;
      const i = q % RW, k = (q - i) / RW;
      for (const [di, dk, l] of NB) { const ii = i + di, kk = k + dk; if (ii < 0 || kk < 0 || ii >= RW || kk >= RH) continue; const p = kk * RW + ii; if (!road[p] || done[p]) continue;
        const ng = g[q] + l * (apart[p] ? 1 : 30); if (ng < g[p]) { g[p] = ng; from[p] = q; push(ng, p); } }
    }
    if (!done[en]) return null;
    const path = []; for (let q = en; q >= 0; q = from[q]) path.push(q); path.reverse();
    // the longest stretch apart from the track (short gaps in it bridged)
    const off = path.map(q => dist[q] * cell), sep = path.map(q => apart[q]);
    for (let j = 1; j < path.length - 1; j++) if (!sep[j] && off[j] > 5) { let a = j - 1, b = j + 1; while (a > 0 && !sep[a] && j - a < 8) a--; while (b < path.length - 1 && !sep[b] && b - j < 8) b++; if (sep[a] && sep[b]) sep[j] = 2; }
    let best = null, a = -1;
    for (let j = 0; j <= path.length; j++) { const o = j < path.length && sep[j]; if (o && a < 0) a = j; if (!o && a >= 0) { if (!best || j - a > best[1] - best[0]) best = [a, j - 1]; a = -1; } }
    if (!best || (best[1] - best[0]) * cell < 150) return null;
    let i0 = best[0], i1 = best[1];
    while (i0 > 0 && off[i0 - 1] > 1.5) i0--; while (i1 < path.length - 1 && off[i1 + 1] > 1.5) i1++;
    i0 = Math.max(0, i0 - 1); i1 = Math.min(path.length - 1, i1 + 1);
    // to the track's own coordinates, smoothed and spaced every 2 m
    let raw = path.slice(i0, i1 + 1).map(q => { const i = q % RW, k = (q - i) / RW; return fromModel(G.x0 + (i + x0 + 0.5) * cell, G.z0 + (k + z0 + 0.5) * cell); });
    for (let pass = 0; pass < 3; pass++) raw = raw.map((p, j) => { if (j === 0 || j === raw.length - 1) return p; let sx = 0, sz = 0, n = 0; for (let d = -3; d <= 3; d++) { const r = raw[Math.max(0, Math.min(raw.length - 1, j + d))]; sx += r[0]; sz += r[1]; n++; } return [sx / n, sz / n]; });
    const pts = [raw[0]]; let acc = 0;
    for (let j = 1; j < raw.length; j++) { const p = pts[pts.length - 1], q = raw[j], d = Math.hypot(q[0] - p[0], q[1] - p[1]); acc += d; if (acc >= 2 || j === raw.length - 1) { pts.push(q); acc = 0; } }
    return describe(tr, pts, 6, 'model');
  }
  // The lane as the drive sim uses it: points every 2 m with how far along (cum), where each is on the lap (s) and how far
  // to the left of the timing line (lat), the stretch well apart from the track (laneFrom-laneTo: the speed limit) and the
  // boxes (halfway along it).
  function describe(tr, pts, apartM, kind) {
    const L = tr.length, v = vec();
    const cum = new Float32Array(pts.length), lat = new Float32Array(pts.length), sArr = new Float32Array(pts.length);
    for (let j = 1; j < pts.length; j++) cum[j] = cum[j - 1] + Math.hypot(pts[j][0] - pts[j - 1][0], pts[j][1] - pts[j - 1][1]);
    let hint = -1;
    for (let j = 0; j < pts.length; j++) { const pr = tr.project(v.set(pts[j][0], 0, pts[j][1]), hint); hint = pr.i; lat[j] = pr.lat; sArr[j] = pr.s; }
    const sIn = sArr[0], sOut = sArr[pts.length - 1], len = cum[pts.length - 1], span = ((sOut - sIn) % L + L) % L;
    if (span > L / 2 || span < len * 0.5 || span > len * 1.6) return null; // it went round the wrong way, or doesn't follow the lap
    let a0 = -1, a1 = -1; for (let j = 0; j < pts.length; j++) if (Math.abs(lat[j]) > apartM) { if (a0 < 0) a0 = j; a1 = j; }
    if (a0 < 0 || cum[a1] - cum[a0] < 120) return null;
    let side = 0; for (let j = a0; j <= a1; j++) side += lat[j]; side = Math.sign(side) || 1;
    const box = cum[a0] + (cum[a1] - cum[a0]) * 0.55;
    return { kind, pts: pts.map(p => ({ x: p[0], z: p[1] })), cum, lat, s: sArr, dl: lat.map(Math.abs), len, sIn, sOut, span, side, box, laneFrom: cum[a0], laneTo: cum[a1] };
  }
  // the page's tracks want three.js vectors (tr.at normalizes the tangent); the Node test has none
  const vec = () => typeof THREE !== 'undefined' ? new THREE.Vector3() : ({ x: 0, y: 0, z: 0, set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; }, lerpVectors(a, b, t) { this.x = a.x + (b.x - a.x) * t; this.y = a.y + (b.y - a.y) * t; this.z = a.z + (b.z - a.z) * t; return this; }, normalize() { const l = Math.hypot(this.x, this.y, this.z) || 1; this.x /= l; this.y /= l; this.z /= l; return this; } });
  // No lane in the road map (most models' road maps hold only the racing surface): a lane of our own beside the start
  // straight (the straightest stretch near the line), 16 m out from the middle, on the side with more tarmac in the road map there (where the real pit lane
  // usually is), or with the walls further out. It leaves the track and runs alongside for about 530 m.
  function makeLane(tr, G, F) {
    const L = tr.length; if (L < 1500) return null;
    const v = vec(), t = vec(), OFF = 16, EDGE = 5;
    const at = (s, lat) => { tr.at(((s % L) + L) % L / L, v, t); let nx = t.z, nz = -t.x; const n = Math.hypot(nx, nz) || 1; nx /= n; nz /= n;
      const i = Math.round(((s % L) + L) % L / L * tr.N) % tr.N; if (tr.nrm && nx * tr.nrm[i].x + nz * tr.nrm[i].z < 0) { nx = -nx; nz = -nz; } return [v.x + nx * lat, v.z + nz * lat]; };
    // the straightest stretch near the line (the start straight; the line itself can sit at a corner's exit)
    const hd = s => { tr.at(((s % L) + L) % L / L, v, t); return Math.atan2(t.x, t.z); };
    let o0 = 0, bestBend = Infinity;
    for (let o = -700; o <= 300; o += 10) {
      let bend = 0, h0 = hd(o - 330); for (let s = o - 320; s <= o + 200; s += 10) { const h1 = hd(s); let d = h1 - h0; d = Math.atan2(Math.sin(d), Math.cos(d)); bend += Math.abs(d); h0 = h1; }
      bend += Math.abs(o) * 0.0004; // nearer the line when it's a close call
      if (bend < bestBend) { bestBend = bend; o0 = o; }
    }
    return laneAlong(tr, G, F, o0 - 330, o0 + 200, 0, 'made');
  }
  // a lane of our own from sA to sB round the lap (pit entry to pit exit): leaves the track over the first 70 m, 16 m
  // out from the middle, back on over the last 70 m; side 1 left, -1 right, 0 the side with more tarmac or room
  function laneAlong(tr, G, F, sA, sB, side, kind) {
    const L = tr.length, v = vec(), t = vec(), OFF = 16, EDGE = 5, span = ((sB - sA) % L + L) % L;
    if (span < 200 || span > L / 2) return null;
    const at = (s, lat) => { tr.at(((s % L) + L) % L / L, v, t); let nx = t.z, nz = -t.x; const n = Math.hypot(nx, nz) || 1; nx /= n; nz /= n;
      const i = Math.round(((s % L) + L) % L / L * tr.N) % tr.N; if (tr.nrm && nx * tr.nrm[i].x + nz * tr.nrm[i].z < 0) { nx = -nx; nz = -nz; } return [v.x + nx * lat, v.z + nz * lat]; };
    const score = sd => { let n = 0;
      for (let s = sA + 30; s <= sA + span - 30; s += 10) for (let o = 10; o <= 22; o += 3) {
        const [x, z] = at(s, sd * o);
        if (G && F) { const [mx, mz] = F.toModel(x, z), i = Math.floor((mx - G.x0) / G.cell), k = Math.floor((mz - G.z0) / G.cell); if (i >= 0 && k >= 0 && i < G.nx && k < G.nz && G.sd[k * G.nx + i] <= 0) n++; }
        if (tr.walls) { const pr = tr.project(v.set(x, 0, z), -1), w = (sd > 0 ? tr.walls.L : tr.walls.R)[pr.i]; if (w > o) n += 0.5; }
      }
      return n; };
    if (!side) side = score(1) >= score(-1) ? 1 : -1;
    const ease = u => u <= 0 ? 0 : u >= 1 ? 1 : u * u * (3 - 2 * u), R = Math.min(70, span / 4);
    const pts = [];
    for (let u = 0; u <= span; u += 2) { const o = EDGE + (OFF - EDGE) * (u < R ? ease(u / R) : u > span - R ? 1 - ease((u - span + R) / R) : 1); pts.push(at(sA + u, side * o)); }
    return describe(tr, pts, 10, kind);
  }
  // opt.a, opt.b: pit entry and exit set by hand (CIRCUIT_MODELS pit, or marked with the laser on the table circuit), as
  // [x, z] in the circuit model's own metres (opt.track: the track's own metres), and opt.side if known
  function pitLane(tr, G, F, opt) {
    let r = null;
    if (opt && opt.a && opt.b) try {
      const v = vec(), sOf = p => { const [x, z] = F && !opt.track ? fromModelF(F, p[0], p[1]) : p; return tr.project(v.set(x, 0, z), -1).s; };
      r = laneAlong(tr, G, F, sOf(opt.a), sOf(opt.b), opt.side || 0, 'set');
      if (r) return r;
    } catch (e) { r = null; }
    try { r = G && F && !(opt && opt.made) ? findPitLane(tr, G, F, opt) : null; } catch (e) { r = null; }
    if (!r) try { r = makeLane(tr, G, F); } catch (e) { r = null; if (typeof console !== 'undefined') console.warn('pit lane:', e); }
    return r; // never stops a circuit loading: no lane just means no pit stop races there
  }
  function fromModelF(F, mx, mz) { const c = Math.cos(F.th), sn = Math.sin(F.th), x = F.refl * mx; return [F.s * (c * x - sn * mz) + F.tx, F.s * (sn * x + c * mz) + F.tz]; }
  pitLane.fromModel = fromModelF;
  if (typeof window !== 'undefined') window.KBPitLane = pitLane;
  if (typeof module !== 'undefined') module.exports = pitLane;
})();
