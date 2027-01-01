// ============================================================
// OUTLAP visuals (2.2, BUILD 151) — the shared look of the game.
//
//   colour     lin(): sRGB hex -> the linear value three.js lights with
//   patch()    several small shader additions on one material, safely
//   surfaces   wet(): dry tarmac, damp sheen, standing puddles, light pools
//   light      lightFor(): sun, fill and exposure for a circuit + weather
//   grade      gradeFor(): one colour grade per kind of light, blended by rain
//   particles  spray behind cars, glows, floodlight beams
//
// Reads the simulation (wetness, car positions); never writes to it.
// Loaded before carmodel.js and trackbuilder.js. See docs/VISUALS.md.
// ============================================================
const VIS = (function () {
  'use strict';
  const lin = h => (h && h.isColor) ? h : new THREE.Color(h).convertSRGBToLinear();
  const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
  const ss = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
  const mix = (a, b, t) => a + (b - a) * t;

  // its own random numbers: drawing never uses up the race's
  let _r = 20260607; const rnd = () => (_r = (_r * 16807) % 2147483647) / 2147483647;

  // values shared by every patched material: set once a frame, no recompiles
  const U = { uWet: { value: 0 }, uTime: { value: 0 }, uPool: { value: 0 }, uSkyWet: { value: 0 }, uSkyGrey: { value: null } };
  let wetMats = [];                       // materials whose reflections grow when wet: [material, dry, wet]

  // ---------- one material, several shader additions ----------
  // three r128 has one onBeforeCompile per material and shares programs by its
  // source text, so two different additions could end up sharing a shader.
  // Each addition has a name; the names together are the cache key.
  function patch(mat, name, fn) {
    try {
      const L = mat._visPatches || (mat._visPatches = []), i = L.findIndex(p => p[0] === name);
      if (i >= 0) L[i] = [name, fn]; else L.push([name, fn]);
      mat.onBeforeCompile = sh => { for (const p of L) p[1](sh); };
      mat.customProgramCacheKey = () => L.map(p => p[0]).join('|');
      mat.needsUpdate = true;
    } catch (e) { /* stub three.js in tests */ }
    return mat;
  }

  // ---------- ground: dry, damp, puddles, and pools of light at night ----------
  // Water does three things to a road: it darkens the pores, it fills the
  // texture so the surface turns smooth and mirrors the sky, and it collects in
  // dips. All three follow the simulated wetness. No extra render pass: the
  // reflections are the sky lighting the cars already use.
  //   o.dark    colour left at full wet (0.5 = half as bright)
  //   o.gloss   roughness of the wet film        o.puddle  0..1 how much stands
  //   o.env     [dry, wet] strength of sky reflections   o.pool  floodlight pools
  const UWET = '#ifndef VIS_UWET\n#define VIS_UWET\nuniform float uWet;\n#endif\n';       // (two additions on one material may both want it)
  const NOISE = `
    float vH(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
    float vN(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
      return mix(mix(vH(i), vH(i + vec2(1.0, 0.0)), f.x), mix(vH(i + vec2(0.0, 1.0)), vH(i + vec2(1.0, 1.0)), f.x), f.y); }`;
  function wet(mat, o) {
    o = Object.assign({ dark: 0.55, gloss: 0.3, puddle: 0, env: null, pool: false }, o || {});
    if (o.env) wetMats.push([mat, o.env[0], o.env[1]]);
    const f = x => x.toFixed(3);
    return patch(mat, 'wet' + [o.dark, o.gloss, o.puddle, o.pool].join(','), sh => {
      sh.uniforms.uWet = U.uWet; sh.uniforms.uTime = U.uTime; sh.uniforms.uPool = U.uPool;
      sh.vertexShader = 'varying vec3 vWP;\n' + (o.pool ? 'attribute vec2 trk; varying vec2 vTrk;\n' : '') + sh.vertexShader.replace('#include <project_vertex>',
        '#include <project_vertex>\n  vWP = (modelMatrix * vec4(transformed, 1.0)).xyz;' + (o.pool ? ' vTrk = trk;' : ''));
      sh.fragmentShader = 'varying vec3 vWP;\n' + UWET + 'uniform float uTime, uPool;\n' + (o.pool ? 'varying vec2 vTrk;\n' : '') + NOISE + '\n' + sh.fragmentShader.replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        float vPud = 0.0;
        if (uWet > 0.02) {
          float film = smoothstep(0.02, 0.55, uWet);
          float n = ${o.pool ? 'vN(vec2(vTrk.x * 0.055, vTrk.y * 0.62)) * 0.58 + vN(vWP.xz * 0.55 + 7.3) * 0.42' : 'vN(vWP.xz * 0.16) * 0.62 + vN(vWP.xz * 0.61 + 7.3) * 0.38'};
          ${o.puddle > 0 ? `float lvl = mix(0.98, 0.50, smoothstep(0.22, 0.95, uWet)) ;
          vPud = smoothstep(lvl, lvl + 0.16, n) * ${f(o.puddle)} * (1.0 - 0.7 * uPool);` : ''}      // (at night standing water mirrors a black sky: keep it subtle)
          film *= 0.75 + 0.25 * n;
          diffuseColor.rgb *= mix(1.0, ${f(o.dark)}, film) * (1.0 - 0.45 * vPud);
          roughnessFactor = mix(roughnessFactor, ${f(o.gloss)}, film * 0.92);
          roughnessFactor = mix(roughnessFactor, 0.045, vPud);
          float near = 1.0 - smoothstep(18.0, 70.0, length(vViewPosition));
          vec2 rip = vec2(vN(vWP.xz * 5.0 + uTime * 3.1), vN(vWP.zx * 5.0 - uTime * 2.7)) - 0.5;
          normal = normalize(mix(normal, geometryNormal, film * 0.72 + vPud * 0.28) + (viewMatrix * vec4(rip.x, 0.0, rip.y, 0.0)).xyz * 0.05 * near * film);
        }`);
      if (o.pool) sh.fragmentShader = sh.fragmentShader.replace('#include <tonemapping_fragment>',
        // floodlights stand every 60 m, on alternate sides: brighter under each
        `if (uPool > 0.0) { float a = cos(vTrk.x * 0.10472), s = sign(cos(vTrk.x * 0.05236)) * vTrk.y;
           float pl = 0.74 + 0.46 * a + 0.10 * a * clamp(s * 0.12, -1.0, 1.0);
           gl_FragColor.rgb *= mix(1.0, pl, uPool); }
         #include <tonemapping_fragment>`);
    });
  }

  // harbour and lake water: moving ripples over the sky's reflection. No second
  // render of the scene (see docs/VISUALS.md for why).
  function water(mat) {
    return patch(mat, 'water', sh => { sh.uniforms.uTime = U.uTime; sh.uniforms.uWet = U.uWet;
      sh.vertexShader = 'varying vec3 vWP;\n' + sh.vertexShader.replace('#include <project_vertex>', '#include <project_vertex>\n  vWP = (modelMatrix * vec4(transformed, 1.0)).xyz;');
      sh.fragmentShader = 'varying vec3 vWP;\n' + UWET + 'uniform float uTime;\n' + NOISE + '\n' + sh.fragmentShader.replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        { float d = length(vViewPosition), k = 1.0 - smoothstep(60.0, 700.0, d); vec2 p = vWP.xz; float t = uTime;
          float a = vN(p * vec2(0.34, 0.62) + vec2(t * 0.35, t * 0.12)) + 0.5 * vN(p * 1.3 - vec2(t * 0.5, -t * 0.4)), b = vN(p * vec2(0.38, 0.66) + vec2(9.1 - t * 0.21, t * 0.33)) + 0.5 * vN(p.yx * 1.2 + t * 0.45);
          normal = normalize(normal + (viewMatrix * vec4(a - 0.75, 0.0, b - 0.75, 0.0)).xyz * mix(0.035, 0.13, k) * (1.0 + 0.8 * uWet)); }`); });
  }

  // dark marks on the road (rubber, skids) sink under the water
  function drown(mat, left) {
    return patch(mat, 'drown' + left, sh => { sh.uniforms.uWet = U.uWet;
      sh.fragmentShader = UWET + sh.fragmentShader.replace('#include <tonemapping_fragment>', 'gl_FragColor.a *= mix(1.0, ' + left.toFixed(3) + ', smoothstep(0.05, 0.6, uWet));\n#include <tonemapping_fragment>'); });
  }

  // ---------- sky: closes over with the rain ----------
  function sky(mat) {
    mat.toneMapped = false;                 // the painted sky is already the finished colour
    return patch(mat, 'sky', sh => {
      if (!U.uSkyGrey.value) U.uSkyGrey.value = new THREE.Color(0x8b949d);
      sh.uniforms.uSkyWet = U.uSkyWet; sh.uniforms.uSkyGrey = U.uSkyGrey;
      sh.fragmentShader = 'uniform float uSkyWet; uniform vec3 uSkyGrey;\n' + sh.fragmentShader.replace('#include <fog_fragment>',
        `if (uSkyWet > 0.0) { float l = dot(gl_FragColor.rgb, vec3(0.3, 0.59, 0.11));
           float up = clamp((vUv.y - 0.5) * 2.6, 0.0, 1.0);
           vec3 lid = uSkyGrey * mix(1.0, 0.72, up) * (0.90 + 0.18 * l);
           gl_FragColor.rgb = mix(gl_FragColor.rgb, lid, uSkyWet); }`);
    });
  }

  // ---------- light: what a circuit is lit with ----------
  // Day: one strong warm sun, a weaker blue fill from the sky. Night: cool
  // white floodlight from above and very little else. Rain takes the sun away
  // and leaves an even grey light; the exposure opens up as a camera's would.
  function lightFor(th, w) {
    const k = clamp(w, 0, 1), r = ss(0.05, 0.7, k), n = !!th.night, over = th.skyStyle === 'overcast';
    const sun = n ? 1.05 : th.sun * 2.25;
    return {
      sun: sun * (1 - (n ? 0.25 : 0.80) * r), sunC: lin(n ? 0xf2f5ff : (th.sunC || 0xfff6e6)),
      amb: (n ? 0.10 : th.amb * 0.42) * (1 + (n ? 0.1 : 0.55) * r), ambC: lin(n ? 0x7f93c8 : 0xb9cbe6),
      hemi: (n ? 0.16 : 0.42) * (1 + 0.35 * r), hemiSky: lin(n ? 0x8fa4d8 : 0xcfe0f5), hemiGround: lin(n ? 0x1a1d26 : 0x5a5850),
      exposure: n ? 1.05 : (over ? 0.88 : 0.74) + 0.18 * r,
      env: n ? 0.55 : 1,
      fogNear: th.fog[0] * mix(1, 0.10, r), fogFar: th.fog[1] * mix(1, n ? 0.34 : 0.25, r),
    };
  }

  // ---------- colour grades ----------
  // Small moves only. temp: + warm / - cool. lift tints the shadows. The HUD
  // is HTML on top of the picture, so a grade can never touch it.
  const GRADES = {
    day:      { sat: 1.06, con: 1.05, temp: 0.010, tint: [0.000, 0.002, 0.008], gain: 1.00 },
    overcast: { sat: 0.98, con: 1.05, temp: -0.006, tint: [0.000, 0.003, 0.008], gain: 1.00 },
    sunset:   { sat: 1.06, con: 1.05, temp: 0.034, tint: [0.006, 0.002, 0.008], gain: 1.00 },
    night:    { sat: 1.05, con: 1.09, temp: -0.010, tint: [0.000, 0.003, 0.013], gain: 1.02 },
    rain:     { sat: 0.84, con: 1.03, temp: -0.016, tint: [0.004, 0.008, 0.014], gain: 1.00 },
    fog:      { sat: 0.88, con: 0.97, temp: -0.004, tint: [0.012, 0.014, 0.018], gain: 1.00 },
  };
  const LATE = { japan: 1, brazil: 1, usa: 1 };                       // low, warm afternoon sun
  const _g = {};
  function gradeFor(th, id, w) {
    const base = GRADES[th.night ? 'night' : th.skyStyle === 'overcast' ? 'overcast' : LATE[id] ? 'sunset' : 'day'];
    const r = ss(0.08, 0.7, w), wetG = GRADES.rain, f = r * ss(0.75, 1, w) * 0.5, g = _g;
    for (const k of ['sat', 'con', 'temp', 'gain']) g[k] = mix(mix(base[k], wetG[k], th.night ? r * 0.6 : r), GRADES.fog[k], f);
    g.tint = base.tint.map((v, i) => mix(mix(v, wetG.tint[i], r), GRADES.fog.tint[i], f));
    return g;
  }

  // ---------- spray ----------
  // Water thrown up by the rear tyres and the diffuser. One set of points for
  // the whole field, so 22 cars cost one draw call. How much there is follows
  // the simulated wetness and each car's speed; what hangs in the air behind a
  // car is what the next one drives through. Points close to the lens fade out
  // and their size on screen is capped: that is where the cost of big
  // see-through sprites would be.
  function makeSpray(scene, N) {
    const geo = new THREE.BufferGeometry(), A = (n, k) => { const a = new THREE.BufferAttribute(new Float32Array(N * k), k); geo.setAttribute(n, a); return a; };
    const P = A('position', 3), S = A('look', 3);                       // look: alpha, size, seed
    const mat = new THREE.ShaderMaterial({ transparent: true, depthWrite: false,
      uniforms: { color: { value: new THREE.Color(0xb9c1c8) }, scale: { value: 600 }, cap: { value: 260 }, fogNF: { value: new THREE.Vector2(200, 800) } },
      vertexShader: 'attribute vec3 look; varying float vA, vS; uniform float scale, cap; uniform vec2 fogNF;\n'
        + 'void main() { vec4 mv = modelViewMatrix * vec4(position, 1.0); float d = max(0.1, -mv.z);\n'
        + '  vA = look.x * smoothstep(1.2, 4.2, d) * (1.0 - smoothstep(fogNF.x, fogNF.y, d)); vS = look.z;\n'
        + '  gl_PointSize = vA > 0.004 ? min(cap, look.y * scale / d) : 0.0; gl_Position = projectionMatrix * mv; }',
      fragmentShader: 'uniform vec3 color; varying float vA, vS;\n'
        + 'float h(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }\n'
        + 'float n(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(h(i), h(i + vec2(1.0, 0.0)), f.x), mix(h(i + vec2(0.0, 1.0)), h(i + vec2(1.0, 1.0)), f.x), f.y); }\n'
        + 'void main() { vec2 q = gl_PointCoord - 0.5; float r = dot(q, q) * 4.0; if (r > 1.0) discard;\n'
        + '  float f = 1.0 - r; f *= f * (0.45 + 0.85 * n(gl_PointCoord * 3.2 + vS * 40.0)); gl_FragColor = vec4(color, vA * f); }' });
    const mesh = new THREE.Points(geo, mat); mesh.frustumCulled = false; mesh.visible = false; mesh.renderOrder = 4; scene.add(mesh);
    const V = new Float32Array(N * 3), L = new Float32Array(N), M = new Float32Array(N), G0 = new Float32Array(N), A0 = new Float32Array(N); let next = 0;
    return { mesh, clear() { M.fill(0); S.array.fill(0); S.needsUpdate = true; mesh.visible = false; },
      update(dt, cars, me, o) {
        const p = P.array, s = S.array, wet = o.wet, k = ss(0.10, 0.75, wet) * o.budget; dt = Math.min(dt, 0.05);
        if (k > 0) for (const c of cars) {
          const q = c.view || c.phys; if (!c.mesh || !c.mesh.visible || c.retired || !(q.speed > 12)) { c._spr = 0; continue; }
          const pos = c.mesh.position, dx = pos.x - o.cam.x, dz = pos.z - o.cam.z, d2 = dx * dx + dz * dz; if (d2 > 48400) continue;
          const sp = Math.min(1, q.speed / 75), own = c === me, fx = Math.sin(q.heading), fz = Math.cos(q.heading);
          // half as many from the far ones: there each point covers a few pixels
          c._spr = (c._spr || 0) + dt * k * Math.pow(sp, 1.4) * (own ? 90 : d2 > 10000 ? 28 : 56);
          while (c._spr >= 1) { c._spr--;
            const i = next; next = (next + 1) % N; const w = rnd(), side = w < 0.4 ? 0.80 : w < 0.8 ? -0.80 : (rnd() - 0.5) * 0.7, back = (w < 0.8 ? 1.75 : 2.1) + rnd() * 0.5 + (own ? 0 : rnd() * q.speed * dt * 0.6);
            p[i * 3] = pos.x - fx * back + fz * side; p[i * 3 + 1] = pos.y + 0.18 + rnd() * 0.2; p[i * 3 + 2] = pos.z - fz * back - fx * side;
            const drag = q.speed * (own ? 0.66 + rnd() * 0.24 : 0.30 + rnd() * 0.34), out = (rnd() - 0.5) * 2.4 + side * 1.1;
            V[i * 3] = fx * drag + fz * out; V[i * 3 + 1] = 1.2 + sp * (1.8 + rnd() * 2.6); V[i * 3 + 2] = fz * drag - fx * out;
            L[i] = 0; M[i] = (own ? 0.35 : 0.9) + rnd() * (own ? 0.45 : 1.1); G0[i] = (own ? 1.4 : 3.0) + rnd() * (own ? 1.4 : 3.6) * sp;
            A0[i] = (own ? 0.26 : 0.46) * (0.45 + 0.55 * wet); s[i * 3 + 2] = rnd(); }
        }
        let any = false; const dr = Math.exp(-1.5 * dt);
        for (let i = 0; i < N; i++) { if (M[i] <= 0) continue; L[i] += dt; const t = L[i] / M[i]; if (t >= 1) { M[i] = 0; s[i * 3] = 0; continue; } any = true;
          V[i * 3] *= dr; V[i * 3 + 2] *= dr; V[i * 3 + 1] = V[i * 3 + 1] * dr - 1.1 * dt;
          p[i * 3] += V[i * 3] * dt; p[i * 3 + 1] += V[i * 3 + 1] * dt; p[i * 3 + 2] += V[i * 3 + 2] * dt;
          s[i * 3] = A0[i] * Math.min(1, t * 9) * Math.pow(1 - t, 1.4); s[i * 3 + 1] = 0.5 + G0[i] * Math.sqrt(t); }
        mesh.visible = any; if (!any) return;
        const u = mat.uniforms; u.scale.value = o.scale; u.cap.value = o.cap; u.fogNF.value.set(o.fog.near, o.fog.far); u.color.value.setHex(o.night ? 0x6d7787 : 0xbcc4ca);
        P.needsUpdate = S.needsUpdate = true;
      } };
  }

  // ---------- glows ----------
  // The bloom pass makes bright pixels glow, but a red lamp is never "bright" to
  // it. These are small soft sprites on the lamps themselves: tail lights, and
  // the floodlights at night. Plus the red smear a tail light leaves on a wet road.
  const GLOW_FRAG = 'uniform float uA; varying vec3 vC; varying float vK; void main() { vec2 q = gl_PointCoord - 0.5; float r = length(q) * 2.0; if (r > 1.0) discard; float f = pow(1.0 - r, 2.6) + 0.5 * pow(max(0.0, 1.0 - r * 3.2), 2.0); gl_FragColor = vec4(vC * f * vK * uA, 1.0); }';
  function glowMat() {
    return new THREE.ShaderMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { uA: { value: 1 }, scale: { value: 600 }, far: { value: 700 } },
      vertexShader: 'attribute vec3 tone; attribute float size; varying vec3 vC; varying float vK; uniform float scale, far; void main() { vec4 mv = modelViewMatrix * vec4(position, 1.0); float d = max(0.5, -mv.z); vC = tone; vK = (1.0 - smoothstep(far * 0.4, far, d)) * smoothstep(1.0, 6.0, d); mv.z += 0.35; gl_PointSize = min(220.0, size * scale / d); gl_Position = projectionMatrix * mv; }',
      fragmentShader: GLOW_FRAG });
  }
  function glowPoints(list) {                                           // static: [[x, y, z, size, r, g, b], ...]
    const g = new THREE.BufferGeometry(), n = list.length;
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3)); g.setAttribute('tone', new THREE.BufferAttribute(new Float32Array(n * 3), 3)); g.setAttribute('size', new THREE.BufferAttribute(new Float32Array(n), 1));
    list.forEach((q, i) => { g.attributes.position.array.set(q.slice(0, 3), i * 3); g.attributes.size.array[i] = q[3]; g.attributes.tone.array.set(q.slice(4, 7), i * 3); });
    const m = new THREE.Points(g, glowMat()); m.frustumCulled = false; m.renderOrder = 5; m.userData.still = true; m.userData.noShadow = true; return m;
  }
  function makeTail(scene, N) {
    const pts = glowPoints(Array.from({ length: N }, () => [0, -99, 0, 0, 1, 0.10, 0.05])); scene.add(pts);
    const g = new THREE.PlaneGeometry(1, 1); g.rotateX(-Math.PI / 2); g.translate(0, 0, -0.5);
    const mat = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { uA: { value: 0 } }, polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -6,
      vertexShader: 'varying vec2 vU; void main() { vU = uv; gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0); }',
      fragmentShader: 'uniform float uA; varying vec2 vU; void main() { float x = 1.0 - abs(vU.x - 0.5) * 2.0; gl_FragColor = vec4(vec3(1.0, 0.09, 0.05) * x * x * pow(vU.y, 1.8) * uA, 1.0); }' });
    const smear = new THREE.InstancedMesh(g, mat, N); smear.frustumCulled = false; smear.renderOrder = 3; scene.add(smear);
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), at = new THREE.Vector3(), sc = new THREE.Vector3();
    return { pts, smear, update(cars, o) {
      const w = ss(0.15, 0.6, o.wet), pos = pts.geometry.attributes.position.array, sz = pts.geometry.attributes.size.array; let any = false;
      for (let i = 0; i < N; i++) { const c = cars[i], v = c && (c.view || c.phys), on = c && c._lit && c.mesh && c.mesh.visible && !c.retired;
        sz[i] = on ? (o.night ? 1.5 : 0.9) + w * 0.7 : 0; any = any || on;
        if (on) { const p = c.mesh.position, fx = Math.sin(v.heading), fz = Math.cos(v.heading); pos[i * 3] = p.x - fx * 2.25; pos[i * 3 + 1] = p.y + 0.46; pos[i * 3 + 2] = p.z - fz * 2.25;
          at.set(p.x - fx * 2.0, p.y + 0.02, p.z - fz * 2.0); q.setFromAxisAngle(up, v.heading); sc.set(1.1, 1, 6.5); } else { at.set(0, -99, 0); sc.set(0.001, 0.001, 0.001); }
        m4.compose(at, q, sc); smear.setMatrixAt(i, m4); }
      pts.visible = any; smear.visible = any && w > 0.02; mat.uniforms.uA.value = w * (o.night ? 0.5 : 0.30); smear.instanceMatrix.needsUpdate = true;
      const u = pts.material.uniforms; u.scale.value = o.scale; u.uA.value = o.night ? 0.95 : 0.7; u.far.value = Math.min(600, o.fog.far);
      pts.geometry.attributes.position.needsUpdate = pts.geometry.attributes.size.needsUpdate = true; } };
  }

  // ---------- floodlight beams (night, top quality levels only) ----------
  // Not volumetric light: one soft cone under each lamp, added to the picture.
  // It fades out near the camera, so it can never sit between you and the road.
  function beams(list) {
    const H = 12.4, g = new THREE.CylinderGeometry(0.5, 6.0, H, 14, 1, true); g.translate(0, -H / 2, 0);
    const mat = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, uniforms: { uA: { value: 0.13 } },
      vertexShader: 'varying float vH, vD, vE; void main() { vH = uv.y; vec4 w = instanceMatrix * vec4(position, 1.0); vec4 mv = modelViewMatrix * w; vD = -mv.z; vec3 n = normalize(normalMatrix * mat3(instanceMatrix) * normal); vE = abs(dot(n, normalize(-mv.xyz))); gl_Position = projectionMatrix * mv; }',
      fragmentShader: 'uniform float uA; varying float vH, vD, vE; void main() { float a = pow(vH, 1.7) * pow(vE, 1.6) * smoothstep(12.0, 34.0, vD) * (1.0 - smoothstep(180.0, 420.0, vD)); gl_FragColor = vec4(vec3(0.86, 0.92, 1.0) * a * uA, 1.0); }' });
    const m = new THREE.InstancedMesh(g, mat, list.length), m4 = new THREE.Matrix4(); list.forEach((p, i) => { m4.makeTranslation(p[0], p[1], p[2]); m.setMatrixAt(i, m4); });
    m.frustumCulled = false; m.renderOrder = 6; m.userData.still = true; m.userData.noShadow = true; return m;
  }

  // ---------- fewer draw calls: join the parts that never move ----------
  // Boards, posts, stands, garages and gantries were hundreds of separate
  // meshes. Joined by material (materials that look the same count as one) and
  // by 450 m square, so what's behind you is still skipped.
  // Instanced scenery, split into squares with their real bounds. three r128 tests
  // an InstancedMesh for visibility as if all of it stood at the world's origin,
  // so whole forests could vanish when you looked away from the middle of the
  // map, and nothing behind you was ever skipped.
  function chunkInstances(grp) {
    const list = []; grp.traverse(o => { if (o.isInstancedMesh && !o.userData.still && !o.userData.dist && o.count > 6) list.push(o); });
    const m = new THREE.Matrix4(), p = new THREE.Vector3(), c = new THREE.Color(), S = new THREE.Vector3(), q = new THREE.Quaternion(), casters = [], far = grp.userData.far = [];
    for (const o of list) {
      const cells = new Map(); o.geometry.computeBoundingSphere(); const br = o.geometry.boundingSphere.radius + o.geometry.boundingSphere.center.length();
      for (let i = 0; i < o.count; i++) { o.getMatrixAt(i, m); m.decompose(p, q, S); const k = Math.floor(p.x / 200) + '_' + Math.floor(p.z / 200); let a = cells.get(k); if (!a) cells.set(k, a = { i: [], box: new THREE.Box3(), s: 0 }); a.i.push(i); a.box.expandByPoint(p); a.s = Math.max(a.s, S.x, S.y, S.z); }
      cells.forEach(a => {
        const g = new THREE.BufferGeometry(); for (const n in o.geometry.attributes) g.setAttribute(n, o.geometry.attributes[n]); if (o.geometry.index) g.setIndex(o.geometry.index);
        const sp = a.box.getBoundingSphere(new THREE.Sphere()); sp.radius += br * a.s; g.boundingSphere = sp;
        const n = new THREE.InstancedMesh(g, o.material, a.i.length); a.i.forEach((i, j) => { o.getMatrixAt(i, m); n.setMatrixAt(j, m); if (o.instanceColor) { o.getColorAt(i, c); n.setColorAt(j, c); } });
        n.castShadow = !!o.userData.tree; n.receiveShadow = o.receiveShadow; n.matrixAutoUpdate = false; if (o.userData.tree) casters.push(n); if (n.material.fog !== false) far.push([n, sp]); o.parent.add(n);
      });
      o.parent.remove(o);
    }
    grp.userData.treeCasters = casters;
  }

  function joinStatic(grp) {
    try {
      grp.updateMatrixWorld(true); chunkInstances(grp);
      const B = new Map(), kill = [], inv = grp.matrixWorld.clone().invert(), twin = new Map(), m4 = new THREE.Matrix4(), c = new THREE.Vector3();
      const sig = m => [m.type, m.color && m.color.getHex(), m.map && m.map.uuid, m.roughness, m.metalness, m.side, m.emissive && m.emissive.getHex(), m.emissiveMap && m.emissiveMap.uuid, m.flatShading, m.toneMapped, m.polygonOffset, m.roughnessMap && m.roughnessMap.uuid].join();
      grp.traverse(o => {
        if (!o.isMesh || o.isInstancedMesh || o.userData.still || o.renderOrder || !o.geometry.attributes.position || o.children.length) return;
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        if (mats.some(m => !m || m.transparent || m.vertexColors || m._visPatches || m.isShaderMaterial) || o.geometry.attributes.position.count > 6000) return;
        o.geometry.computeBoundingSphere(); m4.multiplyMatrices(inv, o.matrixWorld); c.copy(o.geometry.boundingSphere.center).applyMatrix4(m4);
        const cell = Math.floor(c.x / 450) + '_' + Math.floor(c.z / 450), idx = o.geometry.index, pos = o.geometry.attributes.position, nor = o.geometry.attributes.normal, uv = o.geometry.attributes.uv;
        const all = idx ? idx.count : pos.count, groups = Array.isArray(o.material) ? o.geometry.groups : [{ start: 0, count: all, materialIndex: 0 }], nm = new THREE.Matrix3().getNormalMatrix(m4), v = new THREE.Vector3();
        for (const gr of groups) { let m = mats[gr.materialIndex]; if (!m) continue; const sg = sig(m); if (twin.has(sg)) m = twin.get(sg); else twin.set(sg, m);
          const key = sg + '|' + o.castShadow + o.receiveShadow + '|' + cell; let b = B.get(key); if (!b) B.set(key, b = { m, cast: o.castShadow, rec: o.receiveShadow, p: [], n: [], u: [] });
          for (let i = gr.start, e = Math.min(all, gr.start + gr.count); i < e; i++) { const k = idx ? idx.getX(i) : i;
            v.fromBufferAttribute(pos, k).applyMatrix4(m4); b.p.push(v.x, v.y, v.z); if (nor) { v.fromBufferAttribute(nor, k).applyMatrix3(nm).normalize(); b.n.push(v.x, v.y, v.z); } else b.n.push(0, 1, 0);
            if (uv) b.u.push(uv.getX(k), uv.getY(k)); else b.u.push(0, 0); } }
        kill.push(o);
      });
      const used = new Set(twin.values());
      kill.forEach(o => { o.parent.remove(o); o.geometry.dispose(); [].concat(o.material).forEach(m => { if (!used.has(m)) m.dispose(); }); });
      B.forEach(b => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(b.p, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(b.n, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(b.u, 2));
        const o = new THREE.Mesh(g, b.m); o.castShadow = b.cast; o.receiveShadow = b.rec; o.matrixAutoUpdate = false; grp.add(o); if (b.m.fog !== false && grp.userData.far) { g.computeBoundingSphere(); grp.userData.far.push([o, g.boundingSphere]); } });
      return [kill.length, B.size];
    } catch (e) { console.warn('[visuals] join', e); return [0, 0]; }
  }

  // ---------- what the rain hides ----------
  // Heavy rain pulls the fog in to a few hundred metres. Scenery wholly behind it is
  // already the colour of the fog: don't draw it. In clear weather everything is drawn.
  function hideFar(grp, cam, fog) {
    const u = grp && grp.userData; if (!u || !u.far || !fog) return; const near = fog.far < 1000, R = fog.far * 1.04 + 10;
    if (!near && !u._hid) return; u._hid = near;
    for (const [o, s] of u.far) o.visible = !near || Math.hypot(s.center.x - cam.x, s.center.z - cam.z) - s.radius < R;
  }

  function reset() { wetMats = []; }
  // once a frame
  function update(time, wetness, night) {
    U.uTime.value = time % 1000; U.uPool.value = night ? 1 : 0;
    if (U.uWet.value !== wetness) {
      U.uWet.value = wetness; U.uSkyWet.value = night ? 0.55 * ss(0.1, 0.7, wetness) : ss(0.05, 0.6, wetness);
      const k = ss(0.05, 0.6, wetness); for (const [m, a, b] of wetMats) m.envMapIntensity = a + (b - a) * k;
    }
  }

  return { lin, mix, ss, clamp, U, patch, wet, water, drown, sky, lightFor, GRADES, gradeFor, makeSpray, makeTail, glowPoints, beams, joinStatic, hideFar, reset, update };
})();
