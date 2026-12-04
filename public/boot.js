// PitSide store app boot: a plain script (no three.js) that runs before the app loads. The packaged app must go straight
// into the headset and show head-tracked graphics within 4 s (VRC.Quest.Performance.3), but three.js and the app take
// longer than that to download on a first launch. So, when opened as the store app (?app=1, the APK's start address), this
// asks for the mixed-reality session at once and draws a small "loading" card fixed in the room with raw WebGL; the app
// takes the same session over when it is ready (window.__boot.take(), in enterXR). In an ordinary browser tab nothing
// happens here: the page works as before, with its own Enter mixed reality button.
// (Adapted from You Can't Hide's js/store/boot.js.)
(function () {
  // PitSide runs on Meta Quest headsets only: anything else gets a page saying so (the Worker refuses its rooms and data too)
  if (!/OculusBrowser|Quest|Oculus|Horizon/i.test(navigator.userAgent)) { location.replace('/quest-only.html'); return; }
  var Q = new URLSearchParams(location.search), store = Q.get('app') === '1';
  var B = window.__boot = { store: store, session: null, taken: false, failed: '', listeners: [], mode: 'immersive-ar' };
  if (store) document.documentElement.classList.add('store');
  if (!store || !navigator.xr) return;

  var gl = null, layer = null, ref = null, prog = null, tex = null, buf = null, card = null, anchor = null, t0 = 0, dots = -1;
  // high-fixed-foveation-level: Meta's way of asking for strong fixed foveation at the session's start (the layer setting alone left
  // OVR Metrics at FOV 0); PERFORMANCE wants it, and QUALITY turns it down on the layer once the game runs
  var FEAT = { requiredFeatures: ['local-floor'], optionalFeatures: ['hit-test', 'hand-tracking'] }; // the same as enterXR asks for

  function drawCard(n) {   // the text on the card, redrawn as the dots move
    var c = card || (card = document.createElement('canvas')); c.width = 1024; c.height = 512; var g = c.getContext('2d');
    g.fillStyle = '#20262B'; g.fillRect(0, 0, 1024, 512);
    for (var x = 0; x < 1024; x += 64) { g.fillStyle = (x / 64) % 2 ? '#E9E6DF' : '#D2342B'; g.fillRect(x, 0, 64, 22); }
    g.fillStyle = '#E9E6DF'; g.textAlign = 'center'; g.font = 'bold 110px sans-serif'; g.fillText('PITSIDE', 512, 210);
    g.fillStyle = '#D2342B'; g.font = 'bold 44px sans-serif'; g.fillText('LOADING' + '...'.slice(0, n), 512, 315);
    g.fillStyle = '#94A1A8'; g.font = '30px sans-serif'; g.fillText(B.failed || 'The first launch downloads the app once.', 512, 405);
    return c;
  }
  function viewMatrix(t) {   // inverse of a rigid transform (rotation + translation); XRRigidTransform.inverse when there is one
    if (t.inverse) return t.inverse.matrix; var m = t.matrix, r = new Float32Array(16);
    r[0] = m[0]; r[1] = m[4]; r[2] = m[8]; r[4] = m[1]; r[5] = m[5]; r[6] = m[9]; r[8] = m[2]; r[9] = m[6]; r[10] = m[10]; r[15] = 1;
    r[12] = -(r[0] * m[12] + r[4] * m[13] + r[8] * m[14]); r[13] = -(r[1] * m[12] + r[5] * m[13] + r[9] * m[14]); r[14] = -(r[2] * m[12] + r[6] * m[13] + r[10] * m[14]);
    return r;
  }
  function shader(type, src) { var s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); return s; }
  function setupGL() {
    var cv = document.createElement('canvas');
    gl = cv.getContext('webgl2', { xrCompatible: true, antialias: false }) || cv.getContext('webgl', { xrCompatible: true, antialias: false });
    prog = gl.createProgram();
    gl.attachShader(prog, shader(gl.VERTEX_SHADER, 'attribute vec2 p;uniform mat4 P,V,M;varying vec2 uv;void main(){uv=vec2(p.x+.5,.5-p.y);gl_Position=P*V*M*vec4(p.x*1.6,p.y*.8,0.,1.);}'));
    gl.attachShader(prog, shader(gl.FRAGMENT_SHADER, 'precision mediump float;uniform sampler2D T;varying vec2 uv;void main(){gl_FragColor=texture2D(T,uv);}'));
    gl.linkProgram(prog);
    buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-.5, -.5, .5, -.5, -.5, .5, .5, .5]), gl.STATIC_DRAW);
    tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }
  function frame(t, f) {
    var s = B.session; if (!s || B.taken) return; s.requestAnimationFrame(frame);
    var pose = ref && f.getViewerPose(ref); if (!pose) return;
    if (!anchor) {   // place the card 2 m ahead of where the player first looks, level, at eye height: it then stays put
      var o = pose.transform.position, q = pose.transform.orientation, fx = -2 * (q.x * q.z + q.w * q.y), fz = -(1 - 2 * (q.x * q.x + q.y * q.y)), l = Math.hypot(fx, fz) || 1;
      fx /= l; fz /= l; var yaw = Math.atan2(-fx, -fz), c = Math.cos(yaw), sn = Math.sin(yaw);
      anchor = new Float32Array([c, 0, -sn, 0, 0, 1, 0, 0, sn, 0, c, 0, o.x + fx * 2, o.y, o.z + fz * 2, 1]); t0 = t;
    }
    var n = Math.floor((t - t0) / 400) % 4; if (n !== dots) { dots = n; gl.bindTexture(gl.TEXTURE_2D, tex); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, drawCard(n)); }
    gl.bindFramebuffer(gl.FRAMEBUFFER, layer.framebuffer); gl.clearColor(0, 0, 0, 0); /* see-through: your room shows around the card */ gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.useProgram(prog); gl.bindBuffer(gl.ARRAY_BUFFER, buf); var pl = gl.getAttribLocation(prog, 'p'); gl.enableVertexAttribArray(pl); gl.vertexAttribPointer(pl, 2, gl.FLOAT, false, 0, 0);
    gl.uniformMatrix4fv(gl.getUniformLocation(prog, 'M'), false, anchor);
    for (var i = 0; i < pose.views.length; i++) {
      var v = pose.views[i], vp = layer.getViewport(v); gl.viewport(vp.x, vp.y, vp.width, vp.height);
      gl.uniformMatrix4fv(gl.getUniformLocation(prog, 'P'), false, v.projectionMatrix);
      gl.uniformMatrix4fv(gl.getUniformLocation(prog, 'V'), false, viewMatrix(v.transform));
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }
  }
  function onSession(s) {
    B.session = s; setupGL();
    s.addEventListener('end', function () { B.session = null; if (!B.taken) B.emit('end'); });
    return gl.makeXRCompatible ? gl.makeXRCompatible() : Promise.resolve();
  }
  B.emit = function (what) { for (var i = 0; i < B.listeners.length; i++) try { B.listeners[i](what); } catch (e) { } };
  B.on = function (fn) { B.listeners.push(fn); if (B.session) fn('session'); };
  B.start = function () {   // call from a tap when the automatic request was refused
    if (B.session || B.pending) return B.pending;
    return B.pending = navigator.xr.requestSession(B.mode, FEAT).then(function (s) {
      return onSession(s).then(function () {
        layer = new XRWebGLLayer(s, gl, { alpha: true }); s.updateRenderState({ baseLayer: layer });
        return s.requestReferenceSpace('local-floor').catch(function () { return s.requestReferenceSpace('local'); });
      }).then(function (r) { ref = r; s.requestAnimationFrame(frame); B.pending = null; B.emit('session'); return s; });
    }).catch(function (e) { B.pending = null; B.failed = String(e && e.message || e); B.emit('refused'); throw e; });
  };
  // index.html (enterXR): stop drawing the card and hand the session over to three.js
  B.take = function () { B.taken = true; return B.session; };
  // the packaged app counts the icon tap as the user's action, so this succeeds there; a browser tab refuses it
  // The Quest can't show the microphone prompt once the app is inside VR (the request just waits). So, until it has been
  // answered once, ask before going in: the prompt shows first, then the session starts. Bounded, so a prompt that
  // can't appear never holds up the start for long; once allowed (or refused) it's never asked here again.
  function micFirst() {
    var asked = false; try { asked = localStorage.getItem('ps_micAsked') === '1'; } catch (e) { }
    if (asked || !navigator.permissions || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return Promise.resolve();
    return navigator.permissions.query({ name: 'microphone' }).then(function (st) {
      if (st.state !== 'prompt') return;
      try { localStorage.setItem('ps_micAsked', '1'); } catch (e) { }
      var ask = navigator.mediaDevices.getUserMedia({ audio: true, video: false }).then(function (m) { m.getTracks().forEach(function (t) { t.stop(); }); }, function () { });
      return Promise.race([ask, new Promise(function (r) { setTimeout(r, 12000); })]);
    }).catch(function () { });
  }
  B.auto = micFirst().then(function () { return B.start(); }).catch(function () { });
})();
