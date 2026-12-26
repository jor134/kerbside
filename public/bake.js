/* Baked light and shadow for the circuits that have it (CIRCUIT_MODELS light). On unless switched off in the race menu. tools/bake_light.py works out beforehand what the sun and the
   open sky reach; this puts it on the circuit's own surfaces, so it costs the headset a lookup and no shadow drawing.
   <name>.light.bin.gz: 4 bytes for each corner of the model (sky, sun, is it on the ground map); <name>.light.jpg: the
   ground from above. Off = the materials are exactly as they were (their shaders are put back), so frame rates can be compared. */
(() => {
  let cur = null; // the circuit in place: { base, v, group, sun (world direction), data, map, busy }
  const on = () => { try { return localStorage.getItem('ps_bake') !== '0'; } catch (e) { return true; } };
  const log = s => window.KBLog && KBLog('baked light: ' + s);
  const mats = () => { const s = new Set(); if (cur) cur.group.traverse(o => { if (o.isMesh && o.geometry.userData.kbl) s.add(o.material); }); return s; };
  async function load(c) {
    let [b, img] = await Promise.all([
      fetch(`${c.base}.light.bin.gz?v=${c.v}`).then(r => { if (!r.ok) throw new Error('no light file (' + r.status + ')'); return r.arrayBuffer(); }),
      (async () => { const i = new Image(); i.src = `${c.base}.light.jpg?v=${c.v}`; await i.decode(); return i; })()]);
    const h2 = new Uint8Array(b, 0, 2); if (h2[0] === 0x1f && h2[1] === 0x8b) b = await new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
    if (cur !== c) return;
    const dv = new DataView(b), n = dv.getInt32(4, true), w = dv.getInt32(8, true), h = dv.getInt32(12, true), x0 = dv.getFloat32(16, true), z0 = dv.getFloat32(20, true), cell = dv.getFloat32(24, true);
    c.toMap = new THREE.Matrix4().set(1 / (w * cell), 0, 0, -x0 / (w * cell), 0, 1, 0, 0, 0, 0, 1 / (h * cell), -z0 / (h * cell), 0, 0, 0, 1); // the model's metres to a place on the ground map
    c.sunM = [28, 32, 36].map(o => dv.getFloat32(o, true));
    const list = c.group.children.filter(m => m.isMesh && m.name !== 'fillGround'); let t = 0; for (const m of list) t += m.geometry.attributes.position.count;
    if (t !== n) throw new Error(`made for another version of the model (${n} corners, the model has ${t})`);
    let at = 40;
    for (const m of list) {
      const g = m.geometry, k = g.attributes.position.count, a = new Uint8Array(b, at, k * 4); at += k * 4;
      g.setAttribute('kbl', new THREE.BufferAttribute(a.slice(), 4, true));
      let gr = false; for (let i = 2; i < a.length; i += 4) if (a[i]) { gr = true; break; }
      if (gr) { // where each corner is on the ground map
        const P = g.attributes.position, uv = new Float32Array(k * 2), s = m.scale.x;
        for (let i = 0; i < k; i++) { uv[2 * i] = (P.getX(i) * s + m.position.x - x0) / (w * cell); uv[2 * i + 1] = (P.getZ(i) * s + m.position.z - z0) / (h * cell); }
        g.setAttribute('kblUv', new THREE.BufferAttribute(uv, 2));
      }
      g.userData.kbl = true;
    }
    const tx = new THREE.Texture(img); tx.flipY = false; tx.format = THREE.RedFormat; tx.internalFormat = 'R8'; tx.anisotropy = 4; tx.generateMipmaps = true; tx.minFilter = THREE.LinearMipmapLinearFilter; tx.needsUpdate = true; c.map = tx;
    log(`${n} corners, ground map ${w} x ${h} at ${cell.toFixed(2)} m`);
  }
  function patch(m, want) {
    if (!m.userData.kbl0) m.userData.kbl0 = { obc: m.onBeforeCompile, key: m.customProgramCacheKey };
    const o = m.userData.kbl0; if (!!m.userData.kblOn === want) return; m.userData.kblOn = want;
    if (!want) { m.onBeforeCompile = o.obc; m.customProgramCacheKey = o.key; m.needsUpdate = true; return; }
    const map = cur.map, k0 = o.key.call(m);
    m.onBeforeCompile = (sh, r) => {
      o.obc.call(m, sh, r); sh.uniforms.kblMap = { value: map };
      sh.vertexShader = 'attribute vec4 kbl; attribute vec2 kblUv; varying vec3 vKbl; varying highp vec2 vKblUv;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n\tvKbl = kbl.xyz; vKblUv = kblUv;');
      // three lights add up on a circuit's surfaces: the sun (direct), the sky (indirect) and a glow of its own colour (emissive)
      sh.fragmentShader = 'uniform sampler2D kblMap; varying vec3 vKbl; varying highp vec2 vKblUv;\n' + sh.fragmentShader.replace('#include <aomap_fragment>', `#include <aomap_fragment>
	{
		vec2 e = min(vKblUv, 1.0 - vKblUv); float g = vKbl.z * smoothstep(0.0, 0.015, min(e.x, e.y));
		float gl = texture2D(kblMap, clamp(vKblUv, 0.0, 1.0)).r, sk = vKbl.x, sn = vKbl.y;
		vec3 shade = vec3(0.93, 0.98, 1.06), warm = vec3(1.24, 1.18, 1.07); // shadows lean to the sky's blue, sunlit parts to the sun
		float all = mix(0.36, 1.0, gl); vec3 ground = mix(shade, warm, gl) * all;
		reflectedLight.directDiffuse *= mix(warm * 1.1 * sn, ground, g);
		reflectedLight.indirectDiffuse *= mix(mix(shade, warm, sn) * mix(0.35, 1.0, sk), ground, g);
		totalEmissiveRadiance *= mix(mix(shade, warm, sn) * mix(0.30, 1.0, 0.5 * sk + 0.5 * sn), ground, g);
	}`);
    };
    m.customProgramCacheKey = () => k0 + '|kbl'; m.needsUpdate = true;
  }
  async function apply() {
    const c = cur; if (!c || c.busy) return;
    const want = on();
    if (want && !c.map) { c.busy = true; try { await load(c); } catch (e) { log(e.message || e); c.bad = true; } c.busy = false; if (cur !== c || c.bad) return; if (on() !== want) return apply(); }
    if (c.map) mats().forEach(m => patch(m, want));
    c.on = want && !!c.map; if (want || c.map) log(c.on ? 'on' : 'off');
  }
  window.KBBake = {
    on, apply,
    attach(base, v, group, F, real) { cur = { base, v, group, F, real, map: null }; return apply(); },
    clear() { if (cur && cur.map) cur.map.dispose(); cur = null; if (window.KBShadeU) { KBShadeU.kbsOn.value = 0; KBShadeU.kbsMap.value = null; } },
    // before each drawing: where things in the scene are on the ground map (index.html shadeCompile). The headset draws the
    // circuit in modelGroup, the screen cameras the life-size copy (layer REAL): each has its own place in the world
    shade(cam) {
      const U = window.KBShadeU, c = cur; if (!U) return;
      const go = !!(c && c.on && c.map && window.KBDrive && KBDrive.active), g = go && ((cam.layers.mask & 1) ? c.group : c.real || c.group);
      U.kbsOn.value = go ? 1 : 0; if (!go) return;
      U.kbsMap.value = c.map; U.kbsM.value.copy(g.matrixWorld).invert().premultiply(c.toMap);
    },
    has: () => !!cur && !cur.bad, busy: () => !!(cur && cur.busy),
    toggle() { const w = !on(); try { localStorage.setItem('ps_bake', w ? '1' : '0'); } catch (e) {} apply(); return w; },
    // which way the baked sun shines on the circuit as it lies in the world (null: not in use): the live sun is turned to match
    sun() { const c = cur; if (!c || !c.on) return null; if (!c.dir) { const F = c.F, k = Math.cos(F.th), s = Math.sin(F.th), [x, y, z] = c.sunM; c.dir = new THREE.Vector3(k * F.refl * x - s * z, y, s * F.refl * x + k * z).normalize(); } return c.dir; }
  };
})();
