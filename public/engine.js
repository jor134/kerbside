/* Race-car engine sound, shared by every part of Pitside: the recorded loop (sfx/engine_car.mp3, made by
   tools/engine_loop.py; see sfx/CREDITS.md). Three users:
   - your own car when you drive (KBEngine.player: in your head, pitch from the revs, louder on the throttle)
   - the cars around you: bots and friends when you drive, the live field going past the garage on the straight, and the
     little cars racing on the circuit table (KBEngine.pool: the nearest few each get a voice, placed where the car is,
     pitched by its speed and the doppler shift as it comes and goes, quieter with distance, muffled through walls)
   Every distance is measured in the car's own size, so a car on the table 40 cm away sounds like a real car a long way off.
   Nothing plays until the first tap or click (browsers need one); the recording loads then. */
window.KBEngine = (() => {
  const KB = window.KB, THREE = KB.THREE;
  // each sound: the file, its lead-in and loop length, the revs it was recorded at, and how the cars around you pitch it
  // (rate pb at a standstill, pb + ps at 85 m/s). The rally loop is a rally car at idle: pitched up for the revs.
  const SETS = {
    f1: { file: 'sfx/engine_car.mp3?v=1', pad: 0.25, len: 9.6543, rpm: 11000, pb: 0.56, ps: 0.52 }, // his recording (Dec 2026), its pull through one gear evened out at 410 Hz; at full revs it is where the recording itself tops out
    rally: { file: 'sfx/engine_rally.mp3?v=1', pad: 0.1, len: 4.806, rpm: 4350, pb: 1.12, ps: 1.32 } // revs about a fifth higher than first set
  };
  const bufs = {}, loading = {};
  let ctx = null, out = null, F = 0;
  const pools = [];
  function ensure() {
    if (ctx) return ctx;
    const C = window.AudioContext || window.webkitAudioContext; if (!C) return null;
    ctx = new C(); out = ctx.createGain(); out.gain.value = 0.9; out.connect(ctx.destination); load('f1'); return ctx;
  }
  function load(k) {
    if (loading[k] || !ctx) return; loading[k] = true;
    fetch(SETS[k].file).then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.arrayBuffer(); })
      .then(a => new Promise((res, rej) => ctx.decodeAudioData(a, res, rej))).then(b => { bufs[k] = b; })
      .catch(e => { loading[k] = false; window.KBLog && KBLog('engine sound ' + k + ': ' + (e && e.message || e)); });
  }
  // the sound to use: the one asked for once it has loaded, the F1 loop until then
  const pick = k => { k = SETS[k] ? k : 'f1'; if (!bufs[k]) { load(k); k = 'f1'; } return bufs[k] ? k : null; };
  const wake = () => { if (ensure() && ctx.state !== 'running' && ctx.resume) ctx.resume().catch(() => {}); };
  for (const ev of ['pointerdown', 'keydown', 'touchstart']) addEventListener(ev, wake, { passive: true });
  try { KB.renderer.xr.addEventListener('sessionstart', wake); } catch (e) { /* no headset support */ }
  document.addEventListener('visibilitychange', () => { if (!ctx) return; if (document.hidden) ctx.suspend && ctx.suspend(); else wake(); });

  function voice(spatial, k) {
    if (!ctx || !bufs[k]) return null;
    const LOOP = SETS[k], src = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
    src.buffer = bufs[k]; src.loop = true; src.loopStart = LOOP.pad; src.loopEnd = LOOP.pad + LOOP.len;
    f.type = 'lowpass'; f.frequency.value = 12000; f.Q.value = 0.7; g.gain.value = 0;
    src.connect(f); f.connect(g);
    let p = null;
    if (spatial) { p = ctx.createPanner(); p.panningModel = 'equalpower'; p.distanceModel = 'linear'; p.refDistance = 1; p.maxDistance = 1e5; p.rolloffFactor = 0; g.connect(p); p.connect(out); }
    else g.connect(out);
    src.start(0, LOOP.pad + Math.random() * LOOP.len); // each voice from its own point, so two cars never sound as one
    return {
      k,
      set(rate, gain, cut, pos) {
        const t = ctx.currentTime;
        src.playbackRate.setTargetAtTime(Math.min(3.2, Math.max(0.35, rate)), t, 0.04);
        g.gain.setTargetAtTime(Math.max(0, gain), t, 0.05); f.frequency.setTargetAtTime(cut, t, 0.1);
        if (p && pos) { if (p.positionX) { p.positionX.setTargetAtTime(pos.x, t, 0.02); p.positionY.setTargetAtTime(pos.y, t, 0.02); p.positionZ.setTargetAtTime(pos.z, t, 0.02); } else p.setPosition(pos.x, pos.y, pos.z); }
      },
      stop() { try { src.stop(); g.disconnect(); if (p) p.disconnect(); } catch (e) { /* already stopped */ } }
    };
  }
  // where you hear from: your head in the headset, the camera on a screen
  const head = new THREE.Vector3(), hq = new THREE.Quaternion(), fw = new THREE.Vector3(), up = new THREE.Vector3();
  let heardF = -1;
  function listen() {
    if (heardF === F || !ctx) return; heardF = F;
    const cam = KB.renderer.xr.isPresenting ? KB.renderer.xr.getCamera(KB.camera) : KB.camera; // three r128 needs the camera passed in
    cam.matrixWorld.decompose(head, hq, fw); fw.set(0, 0, -1).applyQuaternion(hq); up.set(0, 1, 0).applyQuaternion(hq);
    const L = ctx.listener, t = ctx.currentTime;
    if (L.positionX) {
      L.positionX.setTargetAtTime(head.x, t, 0.02); L.positionY.setTargetAtTime(head.y, t, 0.02); L.positionZ.setTargetAtTime(head.z, t, 0.02);
      L.forwardX.setTargetAtTime(fw.x, t, 0.02); L.forwardY.setTargetAtTime(fw.y, t, 0.02); L.forwardZ.setTargetAtTime(fw.z, t, 0.02);
      L.upX.setTargetAtTime(up.x, t, 0.02); L.upY.setTargetAtTime(up.y, t, 0.02); L.upZ.setTargetAtTime(up.z, t, 0.02);
    } else { L.setPosition(head.x, head.y, head.z); L.setOrientation(fw.x, fw.y, fw.z, up.x, up.y, up.z); }
  }

  // your own car: rpm, throttle 0..1, on
  // set: 'f1' or 'rally'; pitch: the vehicle's own pitch (a truck lower, a bike higher)
  let mine = null, mineF = -9;
  function player(rpm, thr, on, set, pitch = 1) {
    const k = ctx && pick(set || 'f1'); if (!k) return;
    if (mine && mine.k !== k) { mine.stop(); mine = null; }
    if (!mine) mine = voice(false, k); if (!mine) return; mineF = F;
    mine.set(rpm / SETS[k].rpm * pitch, on ? 0.16 + 0.3 * thr : 0, 2500 + 9500 * thr);
  }

  // the cars around you. sources: [{ key, obj, pitch }] (obj: the car's Object3D, measured in the world; its world scale says how
  // big the car is drawn, 1 = full size) plus opt { n, gain, ref, muffle, set }
  const tmp = new THREE.Vector3(), tsc = new THREE.Vector3(), rel = new THREE.Vector3();
  function pool(n0) {
    const P = { vs: [], prev: new Map(), last: -9, n: n0 };
    P.update = (srcs, opt = {}) => {
      P.last = F; const k = ctx && pick(opt.set || 'f1'); if (!k) return; listen();
      if (P.vs.length && P.vs[0].k !== k) { P.vs.forEach(v => v.stop()); P.vs = []; }
      const S = SETS[k];
      const dt = Math.max(1 / 120, KB.App.dtLast || 1 / 60), list = [], seen = new Set();
      for (const s of srcs) {
        s.obj.getWorldPosition(tmp); s.obj.getWorldScale(tsc); const sc = Math.max(1e-4, tsc.x);
        const pv = P.prev.get(s.key), pos = tmp.clone(); P.prev.set(s.key, pos); seen.add(s.key);
        const d = pos.distanceTo(head) / sc;
        let speed = 0, toward = 0;
        if (pv) { rel.subVectors(pos, pv).divideScalar(dt * sc); speed = rel.length(); if (speed > 140) speed = 0; else toward = d > 0.1 ? rel.dot(tmp.subVectors(head, pos).normalize()) : 0; }
        list.push({ pos, d, speed, toward, pitch: s.pitch || 1 });
      }
      for (const k of P.prev.keys()) if (!seen.has(k)) P.prev.delete(k);
      list.sort((a, b) => a.d - b.d);
      const n = opt.n || P.n; while (P.vs.length < n) { const v = voice(true, k); if (!v) break; P.vs.push(v); }
      P.vs.forEach((v, k) => {
        const c = list[k]; if (!c || k >= n) return v.set(1, 0, 900, null);
        const dop = 343 / Math.max(160, 343 - Math.max(-120, Math.min(120, c.toward)));
        const rate = (S.pb + Math.min(1, c.speed / 85) * S.ps) * dop * c.pitch;
        const gain = (opt.gain ?? 0.45) * Math.min(1, (opt.ref ?? 10) / Math.max(c.d, 2)) * (c.speed < 1 ? 0.35 : 1);
        v.set(rate, gain, opt.muffle ? 1100 : 12000, c.pos);
      });
    };
    P.silence = () => P.vs.forEach(v => v.set(1, 0, 900, null));
    pools.push(P); return P;
  }
  // once a frame (from the main loop): anything not updated last frame goes quiet, so leaving a place stops its cars
  function tick() {
    F++;
    for (const P of pools) if (P.last < F - 1) P.silence();
    if (mine && mineF < F - 1) mine.set(1, 0, 900);
  }
  return { player, pool, tick, wake, ready: () => !!bufs.f1, ctx: () => ensure() };
})();
