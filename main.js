// ============================================================
// Outlap — Grand Prix racing — main game loop, modes, UI
// ============================================================

(function(){
'use strict';

// ---------- renderer ----------
const canvas = document.getElementById('game-canvas');
// logical view size: touch.js may be drawing the game rotated inside a
// portrait page, where the window's width and height are swapped
const VW = () => (window.OUTLAP_VW ? window.OUTLAP_VW() : window.innerWidth);
const VH = () => (window.OUTLAP_VH ? window.OUTLAP_VH() : window.innerHeight);
// Phones / tablets (touch.js sets OUTLAP_LOWQ) open a notch lower; from there
// the adaptive GFX controller (below) finds what each device can hold.
// No canvas MSAA: everything renders through the post-processing chain into
// offscreen targets, where canvas MSAA never applied anyway. FXAA does it.
const LOWQ = !!window.OUTLAP_LOWQ;
const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
let pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
const REDUCED_MOTION = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
renderer.setPixelRatio(pixelRatio);
renderer.setSize(VW(), VH());
renderer.outputEncoding = THREE.sRGBEncoding;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.2;
// ---------- shadows ----------
// Soft sun shadows. The map follows the player (see updateSunRig) because a
// single frustum stretched over a 5 km circuit would be too coarse to see.
// SHADOW_STEPS is the quality ladder the FPS watchdog walks down.
// Starts at 1024, not 2048. Until Build 34 the post-processing chain was
// silently dead, so the GPU budget everything was tuned against was fiction.
// With composer + shadows both live, 2048 was too much to open with.
// Steps only change the map size (and "off" just empties the shadow camera),
// never the shadow TYPE or castShadow: either of those makes three recompile
// every lit shader, a visible freeze on phones each time quality moves.
const SHADOW_STEPS = [
  { size: 1024 },
  { size: 768 },
  { size: 512 },
  null, // off
];
let shadowStep = 0;
try {
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = LOWQ ? THREE.PCFShadowMap : THREE.PCFSoftShadowMap;
} catch (e) { /* stub renderer in tests */ }

// ---------- post-processing (bloom + speed blur) ----------
// The last pass does everything that works on the finished picture, in one
// go: speed blur, the circuit's colour grade (visuals.js gradeFor), rain on the
// lens in the onboard views, and the vignette. The HUD is HTML above it.
const SpeedBlurShader = {
  uniforms: {
    tDiffuse: { value: null },
    strength: { value: 0 },
    vignette: { value: 0.22 },
    sat: { value: 1 }, con: { value: 1 }, temp: { value: 0 }, gain: { value: 1 }, tint: { value: new THREE.Vector3() },
    drops: { value: 0 }, time: { value: 0 }, aspect: { value: 1.78 },
  },
  vertexShader: `
    varying vec2 vUv;
    void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: `
    uniform sampler2D tDiffuse;
    uniform float strength, vignette, sat, con, temp, gain, drops, time, aspect;
    uniform vec3 tint;
    varying vec2 vUv;
    float h1(vec2 p) { p = fract(p * vec2(443.897, 441.423)); p += dot(p, p.yx + 19.19); return fract((p.x + p.y) * p.x); }
    // one layer of drops on a grid: each cell holds one that swells, clings, then runs off
    vec3 dropLayer(vec2 uv, float n, float t) {
      vec2 g = uv * vec2(n * aspect, n); vec2 id = floor(g), f = fract(g) - 0.5;
      float r = h1(id), life = fract(t * (0.10 + r * 0.16) + r * 7.0);
      if (h1(id + 3.1) > drops * 0.62) return vec3(0.0);
      vec2 c = (vec2(h1(id + 1.7), h1(id + 5.3)) - 0.5) * 0.55; c.y -= life * life * 0.35;
      vec2 d = (f - c) * vec2(1.0, 0.82); float s = (0.10 + 0.16 * r) * smoothstep(0.0, 0.12, life) * (1.0 - smoothstep(0.75, 1.0, life));
      float m = smoothstep(s, s * 0.55, length(d));
      return vec3(d / max(s, 0.001) * m, m);
    }
    void main() {
      vec2 uv = vUv; float edge = 0.0;
      if (drops > 0.01) {
        vec3 a = dropLayer(uv, 9.0, time), b = dropLayer(uv + 0.37, 17.0, time * 1.3);
        vec2 off = a.xy * a.z * 0.013 + b.xy * b.z * 0.008; edge = (a.x * 0.35 + a.y * 0.65) * a.z + (b.x * 0.35 + b.y * 0.65) * b.z * 0.7;
        uv = clamp(uv - off, 0.001, 0.999);
      }
      vec2 dir = vUv - vec2(0.5, 0.46);
      float dist = length(dir * vec2(1.0, 0.8));
      vec4 col = texture2D(tDiffuse, uv);
      // only the edges of the picture move: the car, the road ahead and the
      // braking boards stay sharp
      float amt = strength * smoothstep(0.24, 0.70, dist);
      if (amt > 0.0015) {
        float total = 1.0;
        for (int i = 1; i <= 6; i++) {
          float t = float(i) / 6.0, w = 1.0 - t * 0.6;
          col += texture2D(tDiffuse, uv - dir * t * amt) * w; total += w;
        }
        col /= total;
      }
      vec3 c = col.rgb * gain;
      float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
      c = mix(vec3(l), c, sat);
      c = (c - 0.46) * con + 0.46;
      c *= vec3(1.0 + temp, 1.0, 1.0 - temp);
      c += tint * (1.0 - smoothstep(0.0, 0.55, l));
      c += edge * 0.10;
      float v = smoothstep(0.62 - strength * 1.2, 1.02, dist * 1.45);
      c *= 1.0 - v * vignette;
      gl_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0);
    }`
};

let composer = null, bloomPass = null, blurPass = null, fxaaPass = null;
// Render resolution. The composer keeps its OWN pixel ratio (captured when it
// was built), so it has to be told too — before BUILD 97 the FPS ladder only
// changed the canvas, and the offscreen passes kept rendering at full size.
function applyPixelRatio(pr) {
  pixelRatio = pr;
  renderer.setPixelRatio(pr);
  renderer.setSize(VW(), VH());
  if (composer) { composer.setPixelRatio(pr); composer.setSize(VW(), VH()); }
  if (fxaaPass) fxaaPass.material.uniforms.resolution.value.set(1 / (VW() * pr), 1 / (VH() * pr));
}
function setupComposer() {
  try {
    if (typeof THREE.EffectComposer === 'undefined' || typeof THREE.ShaderPass === 'undefined'
      || typeof THREE.Pass === 'undefined' || typeof THREE.RenderPass === 'undefined') return;
    const c = new THREE.EffectComposer(renderer);
    // Colour space (BUILD 151). The scene is lit in linear light and has to be
    // converted for the screen once. Drawn straight to the canvas three.js does
    // it (outputEncoding); drawn into the composer's buffers it didn't, so the
    // race was shown unconverted: near-black tarmac, harsh colours, and a
    // different picture the moment you paused. The buffers now hold the
    // converted picture, which is also what FXAA and the bloom threshold expect.
    c.renderTarget1.texture.encoding = c.renderTarget2.texture.encoding = THREE.sRGBEncoding;
    c.addPass(new THREE.RenderPass(scene, camera));
    try {
      if (typeof THREE.UnrealBloomPass !== 'undefined') {
        // only real highlights: sun on metal, lamps. Worked out at a quarter of
        // the screen's resolution, half what it was: a soft glow has no detail to lose.
        bloomPass = new THREE.UnrealBloomPass(new THREE.Vector2(VW(), VH()), 0.30, 0.55, 0.93);
        const full = bloomPass.setSize.bind(bloomPass); bloomPass.setSize = (w, h) => full(Math.max(2, Math.round(w / 2)), Math.max(2, Math.round(h / 2)));
        c.addPass(bloomPass);
      }
    } catch(e) { bloomPass = null; console.warn('bloom unavailable', e); }
    if (typeof THREE.FXAAShader !== 'undefined') {
      fxaaPass = new THREE.ShaderPass(THREE.FXAAShader);
      c.addPass(fxaaPass);
    }
    blurPass = new THREE.ShaderPass(SpeedBlurShader);
    c.addPass(blurPass);
    composer = c;
    applyPixelRatio(pixelRatio);
  } catch(e) {
    composer = null;
    console.warn('post-processing disabled', e);
  }
}
// NOTE: setupComposer() is deliberately NOT called here. It reads `scene` and
// `camera`, which are `const` and declared below — calling it at this point
// threw a temporal-dead-zone ReferenceError that the try/catch swallowed,
// leaving composer === null forever. The call now lives just after the camera.

// image-based lighting from the theme sky (reflections on car paint)
let envRT = null;
let envWet = false;
function setupEnvironment(themeName) {
  try {
    const th = themeFor(themeName, G.trackDef && G.trackDef.id), wet = (G.weather && G.weather.wetness) || 0;
    envWet = wet > 0.25;
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envScene = new THREE.Scene(), junk = [];
    const add = (geo, mat) => { const o = new THREE.Mesh(geo, mat); envScene.add(o); junk.push(geo, mat); return o; };
    const map = skyTex(th); junk.push(map);
    const dome = add(new THREE.SphereGeometry(60, 24, 16), VIS.sky(new THREE.MeshBasicMaterial({ map, side: THREE.BackSide, fog: false })));
    if (th.night) dome.material.color.setScalar(1.6);
    const gp = add(new THREE.PlaneGeometry(200, 200), new THREE.MeshBasicMaterial({ color: VIS.lin(parseInt(th.g1.slice(1), 16)).lerp(VIS.lin(0x6f706c), 0.6).multiplyScalar(th.night ? 0.25 : envWet ? 0.45 : 0.75) }));
    gp.rotation.x = -Math.PI / 2; gp.position.y = -2;
    const lamp = (x, y, z, s, k, c) => { const o = add(new THREE.SphereGeometry(s, 10, 8), new THREE.MeshBasicMaterial({ color: new THREE.Color(c || 0xffffff).multiplyScalar(k) })); o.position.set(x, y, z); };
    if (th.night) for (let i = -4; i <= 4; i++) for (const sd of [-1, 1]) lamp(sd * 13, 9 + Math.abs(i) * 0.2, i * 11, 1.0, 14, 0xf4f7ff);
    else if (!envWet) { const d = sunDir.clone().multiplyScalar(52); lamp(d.x, d.y, d.z, 3.4, 11, 0xfff0d8); }
    const was = VIS.U.uSkyWet.value; VIS.U.uSkyWet.value = envWet ? (th.night ? 0.5 : 0.95) : 0;
    const rt = pmrem.fromScene(envScene, 0.03);
    VIS.U.uSkyWet.value = was;
    if (envRT) envRT.dispose();
    envRT = rt;
    scene.environment = rt.texture;
    pmrem.dispose(); junk.forEach(j => j.dispose());
  } catch(e) { /* IBL optional */ }
}

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x87b5e0);
scene.fog = new THREE.Fog(0x87b5e0, 500, 1600);

// Near plane is per-camera-mode (see updateCamera). The cockpit needs 0.25 m
// so the steering wheel isn't clipped away; every other view keeps 1 m,
// because at 0.25 m the T-cam starts drawing the airbox and engine cover that
// sit right in front of it — a block filling the middle of the screen.
const NEAR_COCKPIT = 0.25, NEAR_DEFAULT = 1, NEAR_TCAM = 0.2;
const tcUp = new THREE.Vector3(), tcLook = new THREE.Vector3(), tcWorldUp = new THREE.Vector3(0, 1, 0);
const poseTmp = { pitch: 0, roll: 0 };
const camera = new THREE.PerspectiveCamera(72, VW()/VH(), NEAR_DEFAULT, 3000);

// now that scene and camera exist, the post-processing chain can be built
setupComposer();

// ---------- adaptive graphics (GFX) ----------
// One controller for every device — no per-model tables. Quality levels run
// best → lightest; the game measures its own frame rate and moves between
// them, both ways:
//  * the display's refresh rate ("cap") is learned from the best frame rate
//    seen (menus included), so a 30 Hz Low Power phone or a 120 Hz screen are
//    judged against what they can actually show
//  * steady misses (< 80% of cap) step DOWN; if a step down doesn't help, the
//    limit isn't the GPU (vsync / CPU / battery saver) — undo it, accept the cap
//  * steady hits (>= 90% of cap) PROBE a step up; a probe that misses is
//    undone and that level waits longer before the next try
// The level that sticks is remembered per device for the next launch.
const GFX = (() => {
  const DEV = window.devicePixelRatio || 1, top = Math.min(DEV, 2);
  const L = [
    { pr: top,                  sh: 0, bloom: true,  lod: 120 },
    { pr: Math.min(top, 1.75),  sh: 0, bloom: true,  lod: 90 },
    { pr: Math.min(top, 1.5),   sh: 1, bloom: true,  lod: 70 },
    { pr: Math.min(top, 1.5),   sh: 2, bloom: false, lod: 55 },
    { pr: Math.min(top, 1.25),  sh: 3, bloom: false, lod: 40 },
    { pr: Math.min(top, 1),     sh: 3, bloom: false, lod: 30 },
    { pr: Math.min(top, 0.85),  sh: 3, bloom: false, lod: 25 },
  ].filter((l, i, a) => i === 0 || JSON.stringify(l) !== JSON.stringify(a[i - 1]));
  const KEY = 'outlap_gfx';
  let saved = {}; try { saved = JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch (e) {}   // (|| {}: a file holding just `null` used to stop the game starting)
  const RATES = [30, 48, 60, 72, 75, 90, 100, 120, 144, 165, 240];
  const g = {
    levels: L, mode: saved.mode || 'auto', level: 0, lodDist: 120,
    cap: 60, maxSeen: 0, fps: 0, stats: !!saved.stats || /[?&]stats=1/.test(location.search),
    winN: 0, winT: 0, good: 0, bad: 0, settle: 0, check: null, fails: {}, noHelp: null,
  };
  const range = () => g.mode === 'sharp' ? [0, 0] : g.mode === 'smooth' ? [Math.min(4, L.length - 1), L.length - 1] : [0, L.length - 1];
  function save() { try { localStorage.setItem(KEY, JSON.stringify({ mode: g.mode, level: g.level, dev: DEV, stats: g.stats })); } catch (e) {} }
  function apply(i, why) {
    const [lo, hi] = range();
    g.level = Math.max(lo, Math.min(hi, i));
    const l = L[g.level];
    if (Math.abs(l.pr - pixelRatio) > 0.01) applyPixelRatio(l.pr);
    if (shadowStep !== l.sh) setShadowStep(l.sh);
    if (bloomPass) bloomPass.enabled = l.bloom;
    g.lodDist = l.lod;
    g.settle = 2; g.good = 0; g.bad = 0;
    if (why) console.log('[gfx]', why, '→ L' + g.level, JSON.stringify(l));
    save(); paintStats();
  }
  function setMode(m) { g.mode = m; g.fails = {}; g.check = null; apply(m === 'sharp' ? 0 : m === 'smooth' ? range()[0] : Math.min(g.level, L.length - 1), 'mode ' + m); }
  const snapCap = f => RATES.find(r => r >= f * 0.97) || f;
  function window1(fps, driving) {
    g.fps = fps;
    paintStats();
    if (!driving || g.mode === 'sharp') return;
    if (g.settle > 0) { g.settle--; return; }
    const hit = fps >= g.cap * 0.9, miss = fps < g.cap * 0.8;
    // judge the last change
    if (g.check) {
      const c = g.check; g.check = null;
      if (c.dir < 0 && miss) {                       // probe up failed: back down, wait longer next time
        g.fails[g.level] = (g.fails[g.level] || 0) + 1;
        apply(c.from, 'probe failed'); return;
      }
      if (c.dir > 0) {
        if (fps < c.fps * 1.08) {
          // this step didn't help. One such step can just be a cheap setting;
          // two in a row means the limit isn't the GPU (vsync / CPU / battery
          // saver): undo both and accept this frame rate as the cap
          if (g.noHelp) {
            const back = g.noHelp; g.noHelp = null;
            g.maxSeen = fps; g.cap = snapCap(fps); for (const k in capHits) delete capHits[k];
            apply(back, 'not GPU-limited, cap ' + g.cap); return;
          }
          g.noHelp = c.from;
        } else g.noHelp = null;
      }
    }
    if (miss && g.noHelp != null && g.level >= range()[1]) {   // at the floor and still no help
      const back = g.noHelp; g.noHelp = null; g.maxSeen = fps; g.cap = snapCap(fps); for (const k in capHits) delete capHits[k];
      apply(back, 'not GPU-limited, cap ' + g.cap); return;
    }
    if (miss) { g.good = 0; if ((g.noHelp != null || ++g.bad >= 2) && g.level < range()[1]) { g.check = { dir: 1, from: g.level, fps }; apply(g.level + 1, 'slow ' + fps.toFixed(0) + '/' + g.cap); } }
    else if (hit) {
      g.bad = 0;
      const need = Math.min(60, 4 * Math.pow(2, g.fails[g.level - 1] || 0));
      g.noHelp = null;
      if (++g.good >= need && g.level > range()[0]) { g.check = { dir: -1, from: g.level, fps }; apply(g.level - 1, 'headroom, probing up'); }
    } else { g.good = 0; g.bad = 0; }
  }
  // the cap is only raised by a rate seen in 3 separate windows, measured on
  // the MEDIAN frame time — one burst of catch-up frames after a stall must
  // not convince it the screen is 90 Hz (it would then chase an impossible
  // target all the way down to the lowest level)
  const dts = [], capHits = {};
  g.tick = (dt) => {
    if (!(dt > 0)) return;
    g.winN++; g.winT += dt; dts.push(dt);
    if (g.winT >= 1) {
      dts.sort((a, b) => a - b);
      const med = 1 / dts[dts.length >> 1], avg = g.winN / g.winT;
      dts.length = 0;
      const r = snapCap(Math.min(med, 250));
      capHits[r] = (capHits[r] || 0) + 1;
      if (r > g.cap && capHits[r] >= 3) { g.cap = r; g.maxSeen = med; }
      window1(avg, (G.state === 'driving' && G.simTime > 2) || G.state === 'replay');
      g.winN = 0; g.winT = 0;
    }
  };
  // tiny readout: FPS, cap, resolution, what's on (tap the build line, or ?stats=1)
  let el = null;
  function paintStats() {
    if (!g.stats) { if (el) el.style.display = 'none'; return; }
    if (!el) { el = document.createElement('div'); el.id = 'gfx-stats'; document.body.appendChild(el); }
    el.style.display = 'block';
    const l = L[g.level], sh = SHADOW_STEPS[l.sh];
    el.textContent = `${g.fps.toFixed(0)} fps / ${g.cap} · ${pixelRatio.toFixed(2)}x · shadows ${sh ? sh.size : 'off'} · bloom ${l.bloom ? 'on' : 'off'} · LOD ${l.lod}m · L${g.level} ${g.mode.toUpperCase()}`;
  }
  g.toggleStats = () => { g.stats = !g.stats; save(); paintStats(); };
  g.setMode = setMode;
  // first launch: desktops open at the top, touch devices two notches down
  // and probe upward within a few seconds if there's headroom
  const start = (saved.dev === DEV && saved.level != null) ? saved.level : (LOWQ ? Math.min(2, L.length - 1) : 0);
  g.init = () => apply(g.mode === 'sharp' ? 0 : start);
  return g;
})();
// the shader pass owns the vignette when post-processing is available; the
// CSS overlay stays behind purely as the no-composer fallback
{
  const vigEl = document.getElementById('vignette');
  if (vigEl && composer) vigEl.style.display = 'none';
}
camera.position.set(0, 30, 60);

const sun = new THREE.DirectionalLight(0xffffff, 0.85);
sun.position.set(300, 500, 200);
scene.add(sun);
// the shadow frustum is a box that rides along with the car
const SHADOW_HALF = 44;  // metres covered either side of its centre, which sits ahead of the car
const SUN_DIRS = { high: [120, 210, 80], late: [190, 120, 95], night: [40, 220, 26] };   // where the light comes from
const sunDir = new THREE.Vector3(120, 210, 80).normalize(), sunR = new THREE.Vector3(1, 0, 0), sunU = new THREE.Vector3(0, 0, 1), sunC = new THREE.Vector3();
function setSunDir(kind) {
  const d = SUN_DIRS[kind] || SUN_DIRS.high;
  sunDir.set(d[0], d[1], d[2]).normalize();
  sunR.set(0, 1, 0).cross(sunDir).normalize(); sunU.copy(sunDir).cross(sunR).normalize();   // the shadow map's own axes
}
setSunDir('high');
try {
  sun.castShadow = true;
  sun.shadow.mapSize.width = SHADOW_STEPS[shadowStep].size;
  sun.shadow.mapSize.height = SHADOW_STEPS[shadowStep].size;
  const sc = sun.shadow.camera;
  sc.left = -SHADOW_HALF; sc.right = SHADOW_HALF;
  sc.top = SHADOW_HALF;   sc.bottom = -SHADOW_HALF;
  sc.near = 20; sc.far = 520;
  sc.updateProjectionMatrix();
  // banked, sloping asphalt shadow-acnes badly without both of these
  sun.shadow.bias = -0.0005;
  sun.shadow.normalBias = 0.035;
  scene.add(sun.target);
} catch (e) { /* stub light in tests */ }
window.__GFX = GFX; GFX.init();   // needs the sun (shadow step) and the composer (bloom, pixel ratio)

// Keep the shadow box on what you can see. It is centred ahead of the car
// (behind the camera nobody sees shadows), at the car's own height (it used to
// sit at sea level, so on a hill the whole box slid tens of metres sideways and
// the shadows went missing: Spa, Austria), and it moves in whole texels along
// the map's OWN axes, which is what stops the edges crawling.
function updateSunRig(x, z, y, heading) {
  if (!sun.castShadow || !sun.shadow) return;
  const texel = (SHADOW_HALF * 2) / (sun.shadow.mapSize.width || 1024), ahead = heading == null ? 0 : 24;
  sunC.set(x + Math.sin(heading || 0) * ahead, y || 0, z + Math.cos(heading || 0) * ahead);
  const a = Math.round(sunC.dot(sunR) / texel) * texel, b = Math.round(sunC.dot(sunU) / texel) * texel, d = sunC.dot(sunDir);
  sun.target.position.set(0, 0, 0).addScaledVector(sunR, a).addScaledVector(sunU, b).addScaledVector(sunDir, d);
  sun.position.copy(sun.target.position).addScaledVector(sunDir, 260);
  sun.target.updateMatrixWorld();
}

// Set the shadow step (up or down) without a shader recompile.
function setShadowStep(i) {
  shadowStep = Math.max(0, Math.min(SHADOW_STEPS.length - 1, i));
  const st = SHADOW_STEPS[shadowStep];
  try {
    const size = st ? st.size : 16;
    if (sun.shadow.mapSize.width !== size) {
      sun.shadow.mapSize.width = sun.shadow.mapSize.height = size;
      if (sun.shadow.map) { sun.shadow.map.dispose(); sun.shadow.map = null; }
    }
    const sc = sun.shadow.camera;
    // "off": a 1 m deep frustum high in the sky — nothing to draw into it,
    // and everything outside a shadow frustum renders as lit
    sc.near = st ? 20 : 1; sc.far = st ? 520 : 2;
    sc.updateProjectionMatrix();
  } catch (e) {}
}
function shadowsOn() { return !!SHADOW_STEPS[shadowStep]; }
const ambient = new THREE.AmbientLight(0x8899bb, 0.45);
scene.add(ambient);
const hemi = new THREE.HemisphereLight(0xbfd8ff, 0x3a5a2a, 0.25);
scene.add(hemi);

function applyTheme(themeName) {
  const th = themeFor(themeName, G.trackDef && G.trackDef.id), id = G.trackDef && G.trackDef.id;
  G._night = !!th.night;
  setSunDir(th.night ? 'night' : VIS.gradeFor(th, id, 0).temp > 0.03 ? 'late' : 'high');
  applyLight(th, 0);
}
// sun, fill, haze, exposure and grade for this circuit at this wetness (visuals.js)
function applyLight(th, wet) {
  const L = VIS.lightFor(th, wet);
  sun.intensity = L.sun; sun.color.copy(L.sunC);
  ambient.intensity = L.amb; ambient.color.copy(L.ambC);
  hemi.intensity = L.hemi; hemi.color.copy(L.hemiSky); hemi.groundColor.copy(L.hemiGround);
  renderer.toneMappingExposure = L.exposure;
  // the track's own air (dust, smog, heat haze); rain pulls it in close: real reduced visibility
  const air = th.fogC != null ? th.fogC : th.night ? th.sky : mixHex(th.sky, 0xe6edf4, 0.45), k = VIS.ss(0.05, 0.6, wet);
  const col = mixHex(air, th.night ? 0x1b2230 : 0x8b949d, k);
  if (!scene.fog) scene.fog = new THREE.Fog(col, L.fogNear, L.fogFar);
  scene.fog.color.setHex(col); scene.fog.near = L.fogNear; scene.fog.far = L.fogFar;
  if (scene.background && scene.background.setHex) scene.background.setHex(col); else scene.background = new THREE.Color(col);
  if (blurPass) {
    const g = VIS.gradeFor(th, G.trackDef && G.trackDef.id, wet), u = blurPass.uniforms;
    u.sat.value = g.sat; u.con.value = g.con; u.temp.value = g.temp; u.gain.value = g.gain; u.tint.value.set(g.tint[0], g.tint[1], g.tint[2]);
  }
}

window.addEventListener('resize', () => {
  camera.aspect = VW()/VH();
  camera.updateProjectionMatrix();
  applyPixelRatio(pixelRatio);
});

// ---------- dom ----------
const $ = id => document.getElementById(id);
const screens = {
  main: $('screen-main'), track: $('screen-track'), raceopts: $('screen-raceopts'), team: $('screen-team'),
  opponent: $('screen-opponent'), results: $('screen-results'), pause: $('screen-pause'),
  career: $('screen-career'), standings: $('screen-standings'), seasons: $('screen-seasons'), garage: $('screen-garage'),
  coach: $('screen-coach'),
};
const hud = $('hud');
const banner = $('msg-banner');
const lightsEl = $('start-lights');
const lights = lightsEl.querySelectorAll('.light');

function showScreen(name) {
  Object.values(screens).forEach(s => s.classList.add('hidden'));
  if (name) screens[name].classList.remove('hidden');
  // BUILD 136: the studio (your car on its turntable) lives behind the main
  // menu and the garage; every other screen turns it off
  try { studioSync(name); } catch (e) { /* (before the garage code has loaded) */ }
  if (typeof globeShow === 'function') { try { globeShow(name === 'track'); } catch (e) {} }
  if (name === 'main' && typeof HOMEUI !== 'undefined') HOMEUI.render();
  if (name) focusHead(screens[name]);
}
// a new screen: the keyboard and a screen reader start from its heading
function focusHead(s) {
  const h = s && s.querySelector('h1, h2'); if (!h || (document.activeElement && document.activeElement !== document.body && s.contains(document.activeElement) && document.activeElement.offsetParent)) return;
  h.tabIndex = -1; try { h.focus({ preventScroll: true }); } catch (e) {}
}

// ---------- your seat ----------
// 2.2: in a career you race under your own name in a grid seat. CR.me is that
// seat with your name, code and number laid over it (the shared driver list is
// never changed); CR.on says whether Season mode is running for the career.
const CR = { on: false, me: null, prev: null, warn: '' };
const HAS_REPLAY = typeof REPLAY !== 'undefined' && typeof REPLAYUI !== 'undefined';
const HAS_SCEN = typeof SCEN !== 'undefined' && typeof SCENUI !== 'undefined' && typeof TRIAL !== 'undefined';
const HAS_TRIAL = typeof TRIAL !== 'undefined' && typeof TRIALUI !== 'undefined' && HAS_REPLAY;      // (its ghost is a one-car recording)
const HAS_CAREER = typeof CAREER !== 'undefined' && typeof CAREERUI !== 'undefined';
function playerDriver() { return (CR.on && CR.me) || DRIVERS.find(d => d.player) || DRIVERS[0]; }
function driverById(id) { return CR.on && CR.me && CR.me.id === id ? CR.me : DRIVERS.find(d => d.id === id); }
function tagOf(id) { return CR.on && CR.me && CR.me.id === id ? CR.me.code : id; }          // the 3 letters shown for a driver
function ownTag(text) { return CR.on && CR.me && typeof text === 'string' ? text.replace(CR.re, CR.me.code) : text; }   // ...inside a message
function setPlayerDriver(id, noSave) {
  if (!DRIVERS.some(d => d.id === id)) return;
  DRIVERS.forEach(d => { d.player = d.id === id; });
  if (!noSave) { try { localStorage.setItem('f1sim_driver', id); } catch (e) {} }
  updateMenuDriver();
}
function updateMenuDriver() {
  const d = playerDriver(), team = TEAMS[d.team];
  const card = document.getElementById('menu-driver');
  if (card) {
    const hex = '#' + team.color.toString(16).padStart(6, '0');
    card.style.borderColor = hex;
    card.innerHTML = '<span class="md-sw" style="background:' + hex + '"></span><span class="md-name">' + d.name + '</span><span class="md-team">' + team.name + '</span><span class="md-change">Change</span>';
  }
  document.title = 'Outlap — Grand Prix racing';
}
(function initPlayerDriver() {
  let id = null;
  try { id = localStorage.getItem('f1sim_driver'); } catch (e) {}
  if (id) setPlayerDriver(id, true); else updateMenuDriver();
})();

// ---------- team & driver select ----------
// Team grid (ordered by the pecking order) -> a spinning 3D preview of that
// team's car in its livery -> its two drivers as cards with a helmet avatar.
// (Team colours and names only: no real logos or driver likenesses.)
const TS = { renderer: null, scene: null, cam: null, car: null, team: null, raf: 0 };
function teamOrder() { return Object.keys(TEAMS).sort((a, b) => (TEAM_PACE[b] || 0) - (TEAM_PACE[a] || 0)); }
function hexOf(c) { return '#' + c.toString(16).padStart(6, '0'); }
function helmetAvatar(cv, d) {
  const t = TEAMS[d.team], ctx = cv.getContext('2d'), W = cv.width, H = cv.height;
  ctx.clearRect(0, 0, W, H);
  // helmet shell, side-on — the same design the car's driver wears (BUILD 134:
  // the second driver runs the colours the other way round)
  const L = typeof _liv === 'function' ? _liv(d.team) : { base: t.color, acc: t.accent };
  const mate = DRIVERS.filter(x => x.team === d.team).indexOf(d);
  const shell = mate === 1 ? L.acc : L.base, stripe = mate === 1 ? L.base : L.acc;
  ctx.save(); ctx.translate(W / 2, H / 2 + 4);
  ctx.fillStyle = hexOf(shell);
  ctx.beginPath(); ctx.ellipse(0, 0, W * 0.40, H * 0.36, 0, Math.PI * 0.95, Math.PI * 2.25); ctx.closePath(); ctx.fill();
  ctx.fillStyle = hexOf(shell); ctx.fillRect(-W * 0.40, -2, W * 0.70, H * 0.22);
  ctx.strokeStyle = hexOf(stripe); ctx.lineWidth = W * 0.07;
  ctx.beginPath(); ctx.ellipse(0, 0, W * 0.30, H * 0.26, 0, Math.PI * 1.05, Math.PI * 1.75); ctx.stroke();
  ctx.fillStyle = '#0d1018';
  ctx.beginPath(); ctx.moveTo(W * 0.05, -H * 0.10); ctx.lineTo(W * 0.40, -H * 0.06); ctx.lineTo(W * 0.38, H * 0.10); ctx.lineTo(W * 0.02, H * 0.08); ctx.closePath(); ctx.fill();
  ctx.fillStyle = 'rgba(160,200,255,0.35)'; ctx.fillRect(W * 0.08, -H * 0.08, W * 0.18, H * 0.03);
  ctx.restore();
  ctx.fillStyle = '#fff'; ctx.font = '900 ' + Math.round(H * 0.17) + 'px Arial'; ctx.textAlign = 'center';
  ctx.fillText(d.id, W / 2, H - 4);
}
function teamPreview(teamKey) {
  const cv = $('team-car'); if (!cv) return;
  try {
    if (!TS.renderer) {
      TS.renderer = new THREE.WebGLRenderer({ canvas: cv, antialias: true, alpha: true });
      TS.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
      TS.renderer.setSize(cv.width, cv.height, false);
      TS.renderer.outputEncoding = THREE.sRGBEncoding;
      TS.renderer.toneMapping = THREE.ACESFilmicToneMapping; TS.renderer.toneMappingExposure = 1.35;
      TS.scene = new THREE.Scene();
      // BUILD 136: lit like the garage studio — softbox reflections in the
      // paint, a key spot with a real shadow, a cool rim light, a dark turntable
      try { TS.scene.environment = garageEnv(TS.renderer).texture; } catch (e) {}
      TS.renderer.shadowMap.enabled = true; TS.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      TS.renderer.toneMappingExposure = 1.15;
      TS.scene.add(new THREE.HemisphereLight(0xcfe0ff, 0x101420, 0.55));
      const key = new THREE.SpotLight(0xffffff, 2.2, 30, 0.7, 0.6, 1); key.position.set(3.5, 7, 4.5); key.castShadow = true;
      key.shadow.mapSize.set(1024, 1024); key.shadow.bias = -0.0004; TS.scene.add(key); TS.scene.add(key.target);
      const rim = new THREE.DirectionalLight(0x9db8ff, 0.8); rim.position.set(-5, 3, -4); TS.scene.add(rim);
      const floor = new THREE.Mesh(new THREE.CylinderGeometry(4.2, 4.3, 0.06, 64), new THREE.MeshStandardMaterial({ color: 0x0a0c12, roughness: 0.5, metalness: 0.3, envMapIntensity: 0.4 }));
      floor.position.y = -0.03; floor.receiveShadow = true; TS.scene.add(floor);
      const ringE = new THREE.Mesh(new THREE.TorusGeometry(4.22, 0.02, 6, 96), TS.edgeM = new THREE.MeshBasicMaterial({ color: 0xffffff }));
      ringE.rotation.x = Math.PI / 2; ringE.position.y = 0.002; TS.scene.add(ringE);
      TS.cam = new THREE.PerspectiveCamera(32, cv.width / cv.height, 0.1, 100);
      TS.cam.position.set(0, 2.3, 9.2); TS.cam.lookAt(0, 0.45, 0);
    }
    if (TS.team !== teamKey) {
      if (TS.car) { TS.scene.remove(TS.car); disposeGroup(TS.car); }
      const tDrv = DRIVERS.find(d => d.team === teamKey && d.player) || DRIVERS.find(d => d.team === teamKey);
      TS.car = buildF1Car(teamKey, { helmet: TEAMS[teamKey].accent, driver: tDrv });
      if (TS.car.userData.blobShadow) TS.car.userData.blobShadow.visible = false;
      (TS.car.userData.lodDetail || []).forEach(o => { o.visible = true; });
      if (TS.edgeM) TS.edgeM.color.setHex(TEAMS[teamKey].accent);
      TS.scene.add(TS.car); TS.team = teamKey;
    }
    cancelAnimationFrame(TS.raf);
    const spin = () => {
      if ($('screen-team').classList.contains('hidden')) return;
      TS.car.rotation.y += 0.008;
      TS.renderer.render(TS.scene, TS.cam);
      TS.raf = requestAnimationFrame(spin);
    };
    spin();
  } catch (e) { /* preview is optional */ }
}
function selectTeam(teamKey) {
  document.querySelectorAll('.team-card').forEach(c => c.classList.toggle('sel', c.dataset.team === teamKey));
  const t = TEAMS[teamKey], order = teamOrder(), rank = order.indexOf(teamKey) + 1;
  $('team-name').textContent = t.name;
  $('team-rank').textContent = ordinal(rank) + ' fastest car of ' + order.length;
  const top = TEAM_PACE[order[0]], bot = TEAM_PACE[order[order.length - 1]];
  $('team-pacefill').style.width = Math.round(20 + 80 * ((TEAM_PACE[teamKey] - bot) / Math.max(1e-6, top - bot))) + '%';
  const box = $('driver-cards'); box.innerHTML = '';
  DRIVERS.filter(d => d.team === teamKey).forEach(d => {
    const card = document.createElement('button');
    card.className = 'drv-card' + (d.player ? ' me' : '');
    const cv = document.createElement('canvas'); cv.width = 144; cv.height = 144; helmetAvatar(cv, d);
    const wet = (typeof WET_SKILL !== 'undefined' && WET_SKILL[d.id] != null) ? WET_SKILL[d.id] : 0.9;
    card.appendChild(cv);
    const info = document.createElement('div'); info.style.flex = '1';
    info.innerHTML = '<div class="dc-name">' + d.name + '</div><div class="dc-code">' + d.id + '</div>'
      + '<div class="dc-stat">Racecraft</div><div class="dc-bar"><div style="width:' + Math.round(d.skill * 100) + '%"></div></div>'
      + '<div class="dc-stat">In the wet</div><div class="dc-bar"><div style="width:' + Math.round(wet * 100) + '%"></div></div>'
      + '<div class="dc-pick">' + (d.player ? 'Your seat' : 'Race as ' + d.name.split(' ').pop()) + '</div>';
    card.appendChild(info);
    card.addEventListener('click', () => { setPlayerDriver(d.id); showScreen('main'); });
    box.appendChild(card);
  });
  teamPreview(teamKey);
}
function openTeamSelect() {
  const grid = $('team-grid'); grid.innerHTML = '';
  teamOrder().forEach((key, i) => {
    const t = TEAMS[key];
    const c = document.createElement('button'); c.className = 'team-card'; c.dataset.team = key;
    c.style.background = 'linear-gradient(115deg,' + hexOf(t.color) + ' 0%,' + hexOf(t.color) + ' 55%,' + hexOf(t.accent) + ' 140%)';
    c.innerHTML = '<span class="tc-stripe" style="background:' + hexOf(t.accent) + '"></span><span class="tc-rank">#' + (i + 1) + '</span><span class="tc-name">' + t.name + '</span>';
    // light liveries need dark text
    const lum = ((t.color >> 16) * 0.3 + ((t.color >> 8) & 255) * 0.59 + (t.color & 255) * 0.11);
    if (lum > 170) c.style.color = '#111';
    c.addEventListener('click', () => selectTeam(key));
    grid.appendChild(c);
  });
  showScreen('team');
  const saved = (() => { try { return JSON.parse(localStorage.getItem('f1sim_season') || 'null'); } catch (e) { return null; } })();
  $('team-sub').textContent = saved && saved.round > 0 && saved.round < TRACKS.length
    ? 'A season is in progress as ' + (saved.playerId || 'VER') + ' — it continues in that seat. Your pick applies to other modes and a new season.'
    : "Your car's pace follows the team's pecking order — a top team to fight for wins, a midfield car for a challenge";
  selectTeam(playerDriver().team);
}
{ const md = document.getElementById('menu-driver'); if (md) md.addEventListener('click', openTeamSelect); }

// ---------- input ----------
const keys = {};
// typing in a text box isn't driving (N used to mute the game, R reset the car)
const typing = e => { const t = e.target; return !!t && /^(INPUT|TEXTAREA)$/.test(t.tagName || '') && !/^(range|button|checkbox|radio|file)$/.test(t.type); };
window.addEventListener('keydown', e => {
  if (typing(e)) return;
  keys[e.code] = true;
  AUDIO.init();
  if (e.code === 'KeyN') {
    const m = AUDIO.toggleMute();
    if (window.__audioLabels) window.__audioLabels();
    if (G.state === 'driving') showBanner(m ? 'SOUND OFF' : 'SOUND ON', 1.2, '#6fa0ff');
  }
  // M cycles the minimap zoom: whole circuit → 2x → 3.5x (follows the car)
  if (e.code === 'KeyM' && G.state === 'driving') {
    G.mapZoom = (G.mapZoom + 1) % MAP_ZOOMS.length;
    const z = MAP_ZOOMS[G.mapZoom];
    showBanner(z === 1 ? 'MAP: FULL CIRCUIT' : 'MAP ZOOM ' + z + '×', 1.2, '#6fa0ff');
  }
  if (G.state === 'replay') return;      // (the replay has its own keys: replayui.js)
  if (e.code === 'Escape') {
    if (HAS_COACH && !screens.coach.classList.contains('hidden')) COACHUI.goBack();
    else if (G.state === 'driving' || G.state === 'paused') togglePause();
    else { const s = Object.keys(screens).find(k => k !== 'garage' && !screens[k].classList.contains('hidden')), b = s && s !== 'main' && screens[s].querySelector('.back-link'); if (b) b.click(); }
  }
  if (e.code === 'KeyC' && G.state === 'driving') {
    G.camMode = (G.camMode+1)%4;
    const names = ['CHASE CAM','COCKPIT CAM','ONBOARD (T-CAM)','BROADCAST CAM'];
    showBanner(names[G.camMode], 1, '#6fa0ff');
  }
  if (G.scn && G.state === 'driving' && (e.code === 'KeyT' || (e.code === 'KeyP' && !G.scn.race))) { showBanner(e.code === 'KeyT' ? 'NO AUTOPILOT IN A SCENARIO' : 'NO PIT STOPS IN THIS ONE', 1.4, '#6fa0ff'); return; }
  if (e.code === 'KeyT' && G.state === 'driving') {
    G.autopilot = !G.autopilot;
    showBanner(G.autopilot ? 'AUTOPILOT ON' : 'AUTOPILOT OFF', 1.5, '#6fa0ff');
  }
  if (G.tt && G.state === 'driving' && (e.code === 'KeyR' || e.code === 'KeyP')) { if (G.raceStarted) ttRestart(); return; }
  if (G.tt && G.state === 'driving' && e.code === 'KeyG') { ttGhostNext(); return; }
  if (e.code === 'KeyR' && G.state === 'driving' && G.player) { G.player.phys.resetToTrack(); if (HAS_COACH) COACH.spoil('moved'); }
  if (e.code === 'KeyG' && G.state === 'driving') {
    G.assists.ghost = !G.assists.ghost; saveAssists(); syncAssistButtons();
    showBanner(G.assists.ghost ? 'GHOST ON — YOUR BEST LAP' + (G.mode === 'race' ? ' (PRACTICE AND QUALIFYING)' : '') : 'GHOST OFF', 1.4, '#6fa0ff');
  }
  if (e.code === 'KeyL' && G.state === 'driving' && G.track && typeof racingLineBuild === 'function') {
    G.assists.line = ({ off: 'corners', corners: 'full', full: 'off' })[G.assists.line || 'off'];
    saveAssists(); syncAssistButtons();
    racingLineBuild(G.track, G.trackGroup, G.assists.line);
    showBanner('RACING LINE: ' + G.assists.line.toUpperCase(), 1.2, '#2ecc71');
  }
  // box any lap, in any session — practice and qualifying included
  if (e.code === 'KeyP' && G.state === 'driving' && G.player
      && !G.player.finished && !G.player.pitState) {
    const c = G.player;
    if (c.pitArmed) {                       // press again to call it off
      c.pitArmed = false; c.pitArmLap = null; c.boxCall = null;
      showBanner('BOX CANCELLED', 1.4, '#8fa3c8');
    } else if (G.mode === 'practice' || !(c.pitPlan && c.pitPlan.length)) {
      // no planned stop left (practice, a short race, or the plan is used up)
      // — pick what to fit right now
      showTyrePicker('pit');
    } else {
      const nextLap = armPit(c);
      c.boxCall = suggestBoxTyre(c);
      showBanner(nextLap ? 'BOX NEXT LAP' : 'BOX THIS LAP', 1.8, '#ffd12e');
    }
  }
  // box call: 1-5 picks the compound for this stop until you're in the box
  const BOX_KEYS = { Digit1:'soft', Digit2:'medium', Digit3:'hard', Digit4:'inter', Digit5:'wet',
                     Numpad1:'soft', Numpad2:'medium', Numpad3:'hard', Numpad4:'inter', Numpad5:'wet' };
  if (BOX_KEYS[e.code] && G.state === 'driving' && G.player && G.player.pitArmed
      && (!G.player.pitState || G.player.pitState === 'entering') && !G.player.driveThrough) {
    const want = BOX_KEYS[e.code], c = G.player;
    if (boxMustChange(c) && want === c.phys.compound) {
      showBanner('DRY RACE — MUST CHANGE COMPOUND', 1.6, '#ff8a85');
    } else {
      c.boxCall = want;
      c.boxPanelUntil = G.simTime + 0.9;    // BUILD 123: show the pick, then get out of the way
      showBanner('BOX — ' + want.toUpperCase() + 'S', 1.2, '#ffd12e');
    }
  }
  // SPACE resolves the reaction-light pit game while stationary
  if (e.code === 'Space' && G.player && G.player.pitState === 'stopped' && G.pitGame && !G.pitGame.done) {
    pitGameKey();
  }
  // (2.2) only while driving: in the menus Space presses a button and the
  // arrows move between them, or move a slider
  if (['ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Space'].includes(e.code)) {
    const P = window.OUTLAP_PAD, slider = e.target && e.target.type === 'range', dir = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' }[e.code];
    if (G.state === 'driving') e.preventDefault();
    else if (dir && P && P.nav && !GR.on && !(slider && (dir === 'left' || dir === 'right'))) { e.preventDefault(); P.nav(dir); }
  }
});
window.addEventListener('keyup', e => { keys[e.code] = false; });
window.addEventListener('pointerdown', () => { AUDIO.init(); AUDIO.musicStart(); });
window.addEventListener('keydown', () => { AUDIO.musicStart(); }, { once: true });

function playerInput() {
  // touch / tilt (touch.js) and game controllers (gamepad.js) — the keyboard
  // still works alongside either
  const T = window.OUTLAP_TOUCH_INPUT, P = window.OUTLAP_PAD;
  const kSteer = ((keys['KeyA']||keys['ArrowLeft']) ? 1 : 0) + ((keys['KeyD']||keys['ArrowRight']) ? -1 : 0);
  let throttle = (keys['KeyW']||keys['ArrowUp']) ? 1 : 0;
  let brake = (keys['KeyS']||keys['ArrowDown']||keys['Space']) ? 1 : 0;
  let steer = kSteer, analog = false;
  if (T && T.active) {
    throttle = Math.max(throttle, T.throttle); brake = Math.max(brake, T.brake);
    if (!kSteer) { steer = T.steer; analog = !!T.analog; }
  }
  // BUILD 140: controller — left stick steers (analog), RT / LT are
  // throttle and brake, as far as you press them
  if (P && P.connected) {
    throttle = Math.max(throttle, P.throttle); brake = Math.max(brake, P.brake);
    if (!kSteer && P.active && (P.steer !== 0 || !(T && T.active))) { steer = P.steer; analog = true; }
  }
  const out = { throttle, brake, steer };
  if (analog || (T && T.active)) out.analog = analog;
  return out;
}

// BUILD 140: what the controller needs from the game (gamepad.js)
// the next tyre for a called stop: B / Circle, D-pad left / right
function boxCycle(dir) {
  const c = G.player;
  if (!c || G.state !== 'driving' || !c.pitArmed || (c.pitState && c.pitState !== 'entering') || c.driveThrough) return false;
  const w = G.weather || {};
  const rain = (w.wetness || 0) > 0.05 || (w.scenario && w.scenario !== 'dry');
  const seq = ['soft', 'medium', 'hard'].concat(rain ? ['inter', 'wet'] : []);
  let i = seq.indexOf(c.boxCall);
  if (i < 0) i = dir > 0 ? -1 : seq.length;
  for (let k = 0; k < seq.length; k++) {
    i = (i + dir + seq.length) % seq.length;
    if (!(boxMustChange(c) && seq[i] === c.phys.compound)) break;
  }
  c.boxCall = seq[i];
  c.boxPanelUntil = G.simTime + 0.9;
  showBanner('BOX — ' + seq[i].toUpperCase() + 'S', 1.2, '#ffd12e');
  return true;
}
window.OUTLAP_HOOKS = {
  // menus (and the tyre picker, the garage, the pause screen) take the pad
  uiActive: () => G.state !== 'driving' || (typeof GR !== 'undefined' && GR.on),
  back: () => { if (typeof GR !== 'undefined' && GR.on) { closeGarage(); return true; } return false; },
  banner: t => { if (G.state === 'driving') showBanner(t, 1.6, '#6fa0ff'); },
  introOn: () => !!G.intro,
  skipIntro: () => { if (G.intro) endRaceIntro(); },
  pitGame: () => { if (G.player && G.player.pitState === 'stopped' && G.pitGame && !G.pitGame.done) pitGameKey(); },
  cycleTyre: dir => boxCycle(dir),
};
// the prompt for the pit-stop lights names the button you'll press
function pitGamePrompt() {
  const P = window.OUTLAP_PAD;
  return (P && P.active ? (P.labels ? P.labels.A : 'A') : 'SPACE') + ' when the lights go out';
}

const MAP_ZOOMS = [1, 2, 3.5]; // minimap zoom steps (M cycles)

// ---------- game state ----------
const G = {
  state: 'menu',          // menu | driving | paused | results
  mode: null,             // practice | qualify | race
  trackDef: null,
  track: null,
  trackGroup: null,
  cars: [],               // {phys, mesh, driver, ai, lapTimes[], bestLap, curLapStart, finished, finishTime}
  player: null,
  camMode: 0,
  mapZoom: 0,             // index into MAP_ZOOMS
  raceLaps: 5,
  raceType: 'full',       // full | h2h
  opponent: null,
  simTime: 0,
  countdown: null,        // {phase, t}
  raceStarted: false,
  qualiLapsLimit: 3,      // legacy; quali now runs on a clock (QUALI_TIME)
  qualiTime: 0,          // seconds left on the qualifying clock
  qualiFlag: false,      // chequered flag out — finish your current lap
  qualiLapsDone: 0,      // laps completed this session (valid or deleted)
  bestCheckpoints: null,  // for live delta
  curCheckpoints: null,
  msgTimer: 0,
  difficulty: 1.06,       // AI ability multiplier (Pro default)
  penalties: {},          // stewards' time penalties per driver id
  raceDist: 'short',      // race distance: short | half | full
  weekend: false,         // Grand Prix weekend flow
  gpGrid: null,           // qualifying result → race grid
  seasonActive: false,    // championship season flow
  seasonData: { round: 0, points: {}, teamPoints: {}, history: [] }, // points keyed by driver id, teamPoints by team key
  // dynamic weather (see rollWeather / updateWeather)
  weather: { wetness:0, target:0, trend:0, raining:false, forecast:'DRY', scenario:'dry' },
  // sector timing benchmarks
  sectorSB: [null,null,null],   // session-best per sector (purple)
  pbLapSectors: [null,null,null], // sectors of personal-best lap (green)
  curSectors: [null,null,null],
  curSec: 0,
  sectorEntryTime: 0,
};

// ---------- menu wiring ----------
document.querySelectorAll('#screen-main .btn[data-mode]').forEach(b => {
  b.addEventListener('click', () => {
    const m = b.dataset.mode;
    if (m === 'season') { openSeason(); return; }
    G.tt = null; scnDrop();
    G.weekend = (m === 'gp');
    G.mode = G.weekend ? 'practice' : m;
    const label = G.weekend ? 'Full weekend: practice, qualifying, race' : ({ practice: 'Practice', qualify: 'Qualifying', race: 'Race' })[m] || m;
    $('track-mode-label').textContent = label + '. AI level ' + diffText(racePrefs.difficulty).replace(' · ', ', ') + '.';
    refreshRecordLabels();
    showScreen('track');
  });
});
// ---------- driving aids (player only; AI always runs AI_ASSISTS) ----------
// ABS on: no lockups, ~6% longer stops (ABS off + quick release on LOCK ≈ 3% shorter than that). Traction control is always on (no
// slides on a keyboard). Steering assist on:
// the steer key asks for a share of the grip that's left, so you can't over-
// drive the fronts (braking still eats into it). Saved between sessions.
const G_ASSIST_DEFAULT = { abs: true, steer: true, line: 'corners', brakeAssist: false, ghost: true, tips: true };
function loadAssists() {
  try { return Object.assign({}, G_ASSIST_DEFAULT, JSON.parse(localStorage.getItem('f1sim_assists') || '{}')); }
  catch (e) { return Object.assign({}, G_ASSIST_DEFAULT); }
}
function saveAssists() { try { localStorage.setItem('f1sim_assists', JSON.stringify(G.assists)); } catch (e) {} }
function playerAssists() {
  const a = G.assists || G_ASSIST_DEFAULT;
  // circle 0.6 = the same grip-sharing the AI drives with (BUILD 94: you
  // were on the full 1.0 while the AI had 0.6, so it turned better under
  // braking than you could)
  return { abs: !!a.abs, steer: !!a.steer, absEff: 0.94, circle: AI_ASSISTS.circle };
}
function syncAssistButtons() {
  const a = G.assists;
  const set = (id, txt, on) => { const b = $(id); if (b) { b.textContent = txt; b.classList.toggle('selected', on); } };
  set('as-abs', 'ABS ' + (a.abs ? 'ON' : 'OFF'), a.abs);
  set('as-steer', 'STEER ' + (a.steer ? 'ON' : 'OFF'), a.steer);
  set('as-line', 'LINE ' + ({ off: 'OFF', corners: 'CORNERS', full: 'FULL' })[a.line || 'off'], (a.line || 'off') !== 'off');
  set('as-brake', 'BRAKE AID ' + (a.brakeAssist ? 'ON' : 'OFF'), !!a.brakeAssist);
  set('as-ghost', 'GHOST ' + (a.ghost ? 'ON' : 'OFF'), !!a.ghost);
  set('as-tips', 'COACH TIPS ' + (a.tips ? 'ON' : 'OFF'), !!a.tips);
}
// engineer: on (text and voice) -> text only -> off (race control's orders only). See engineer.js.
// (the engineer itself is set up further down; this runs first when the page loads)
function engineerState() { try { return ENG ? ENG.mode : AUDIO.radioOn ? 'on' : 'text'; } catch (e) { return AUDIO.radioOn ? 'on' : 'text'; } }
function engineerCycle(to) { if (typeof ENGINEER === 'undefined') { AUDIO.setRadio(to ? to === 'on' : !AUDIO.radioOn); return; } engineerMode(to || ({ on: 'text', text: 'off', off: 'on' })[ENG.mode]); }
(function initAssists() {
  G.assists = loadAssists();
  const click = (id, fn) => { const b = document.getElementById(id); if (b) b.addEventListener('click', () => { fn(); saveAssists(); syncAssistButtons(); }); };
  click('as-abs', () => { G.assists.abs = !G.assists.abs; });
  click('as-steer', () => { G.assists.steer = !G.assists.steer; });
  click('as-line', () => { G.assists.line = ({ off: 'corners', corners: 'full', full: 'off' })[G.assists.line || 'off']; });
  click('as-brake', () => { G.assists.brakeAssist = !G.assists.brakeAssist; });
  click('as-ghost', () => { G.assists.ghost = !G.assists.ghost; });
  click('as-tips', () => { G.assists.tips = !G.assists.tips; });
  const gb = document.getElementById('as-gfx');
  const gfxLabel = () => { if (gb) { gb.textContent = 'GRAPHICS ' + GFX.mode.toUpperCase(); gb.classList.toggle('selected', GFX.mode !== 'auto'); } };
  if (gb) gb.addEventListener('click', () => { GFX.setMode(({ auto: 'sharp', sharp: 'smooth', smooth: 'auto' })[GFX.mode]); gfxLabel(); });
  gfxLabel();
  const rb = document.getElementById('as-replay'), rpLabel = () => { if (rb) { rb.textContent = 'REPLAYS ' + recMode.toUpperCase(); rb.classList.toggle('selected', recMode !== 'off'); } };
  if (rb) rb.addEventListener('click', () => { recSetMode(({ on: 'light', light: 'off', off: 'on' })[recMode]); rpLabel(); });
  setTimeout(rpLabel, 0);      // (the setting is read further down)
  // music / sound switches (menu + pause)
  const audioLabels = () => {
    const m = document.getElementById('as-music'), sd = document.getElementById('as-sound'), m2 = document.getElementById('btn-music2');
    if (m) { m.textContent = 'MUSIC ' + (AUDIO.musicOn ? 'ON' : 'OFF'); m.classList.toggle('selected', AUDIO.musicOn); }
    if (sd) { sd.textContent = 'SOUND ' + (AUDIO.muted ? 'OFF' : 'ON'); sd.classList.toggle('selected', !AUDIO.muted); }
    if (m2) m2.textContent = 'Music: ' + (AUDIO.musicOn ? 'On' : 'Off');
    const rd = document.getElementById('as-radio');
    const em = engineerState();
    if (rd) { rd.textContent = 'ENGINEER ' + ({ on: 'ON', text: 'TEXT ONLY', off: 'OFF' })[em]; rd.classList.toggle('selected', em !== 'off'); }
    const rd2 = document.getElementById('btn-engineer2'); if (rd2) rd2.textContent = 'Engineer: ' + ({ on: 'On', text: 'Text Only', off: 'Off' })[em];
    const rv = document.getElementById('as-radio-vol');
    if (rv && AUDIO.radioVol) rv.textContent = 'RADIO VOL ' + AUDIO.radioVol.toUpperCase();
    const rv2 = document.getElementById('btn-radiovol2');
    if (rv2 && AUDIO.radioVol) rv2.textContent = 'Radio Volume: ' + AUDIO.radioVol.charAt(0).toUpperCase() + AUDIO.radioVol.slice(1);
  };
  window.__audioLabels = audioLabels;
  const onClick = (id, fn) => { const b = document.getElementById(id); if (b) b.addEventListener('click', () => { AUDIO.init(); fn(); audioLabels(); }); };
  onClick('as-music', () => AUDIO.setMusic(!AUDIO.musicOn));
  onClick('btn-music2', () => AUDIO.setMusic(!AUDIO.musicOn));
  onClick('as-sound', () => AUDIO.toggleMute());
  ['as-radio', 'btn-engineer2'].forEach(id => onClick(id, () => engineerCycle()));
  // radio volume: low / med / high — plays a line so you can hear the level
  onClick('btn-radiovol2', () => { if (AUDIO.cycleRadioVol) AUDIO.cycleRadioVol(); if (!AUDIO.radioOn) engineerCycle('on'); AUDIO.radioLine('test', 'Radio check. Loud and clear.'); });
  onClick('as-radio-vol', () => { if (AUDIO.cycleRadioVol) AUDIO.cycleRadioVol(); if (!AUDIO.radioOn) engineerCycle('on'); AUDIO.radioLine('test', 'Radio check. Loud and clear.'); });
  // radio check: plays a line straight from the tap (which is also what lets
  // a phone speak at all) and says which voice is in use
  onClick('as-radio-test', () => {
    if (!AUDIO.radioOn) engineerCycle('on');
    const ok = AUDIO.radioLine('test', 'Radio check. Loud and clear.');
    const vi = AUDIO.voiceInfo ? AUDIO.voiceInfo() : {};
    const b = document.getElementById('as-radio-test');
    if (b) { b.textContent = !ok ? 'NO RADIO — SOUND OFF?' : vi.clips ? 'RADIO: RECORDED VOICE' : 'RADIO: DEVICE VOICE'; setTimeout(() => { b.textContent = 'TEST RADIO'; }, 2600); }
  });
  audioLabels();
  const ln = document.getElementById('loading-note'); if (ln) ln.addEventListener('click', () => GFX.toggleStats());
  syncAssistButtons();
})();

// AI difficulty slider — live, so no rebuild needed to retune the field.
// 0.95 (easy) .. 1.20 (hardest the AI can run clean). Tier name is cosmetic.
function diffTier(d) {
  if (d < 1.00) return 'Rookie';
  if (d < 1.05) return 'Casual';
  if (d < 1.095) return 'Pro';
  if (d < 1.15) return 'Elite';
  return 'Alien';
}
// ---------- race preferences (AI difficulty + race distance) ----------
// BUILD 101: saved, so they survive closing the app (they used to reset to
// Pro / Short on every launch), and editable from the main menu AND the
// Season standings screen. Read at the start of every session.
const RACE_PREFS_KEY = 'outlap_race_prefs';
const racePrefs = (() => {
  let p = {}; try { p = JSON.parse(localStorage.getItem(RACE_PREFS_KEY) || '{}') || {}; } catch (e) {}
  return { difficulty: (p.difficulty >= 0.95 && p.difficulty <= 1.20) ? p.difficulty : 1.06,
           raceDist: ['short', 'half', 'full'].includes(p.raceDist) ? p.raceDist : 'short',
           incidents: ['off', 'realistic', 'chaos'].includes(p.incidents) ? p.incidents : 'realistic' };
})();
function saveRacePrefs() {
  // (a career keeps its own AI level and distance: yours for free play stay as they are)
  if (CR.on && CR.prev) { careerPrefs(); try { localStorage.setItem(RACE_PREFS_KEY, JSON.stringify(Object.assign({}, racePrefs, CR.prev.prefs))); } catch (e) {} return; }
  try { localStorage.setItem(RACE_PREFS_KEY, JSON.stringify(racePrefs)); } catch (e) {} }
function diffText(d) { return diffTier(d) + ' · ' + Math.round((d - 0.95) / (1.20 - 0.95) * 100) + '%'; }
// the settings every new session uses (a resumed race keeps its own)
function applyRacePrefs() { G.difficulty = racePrefs.difficulty; G.raceDist = racePrefs.raceDist; G.incidents = racePrefs.incidents; }
function syncDiffUI() {
  [['diff-slider', 'diff-label'], ['st-diff', 'st-diff-label'], ['pause-diff', 'pause-diff-label']].forEach(([sid, lid]) => {
    const sl = document.getElementById(sid), lb = document.getElementById(lid);
    if (sl) { sl.value = racePrefs.difficulty; sl.setAttribute('aria-valuetext', diffText(racePrefs.difficulty)); }
    if (lb) lb.textContent = diffText(racePrefs.difficulty);
  });
  syncPauseAiNote();
}
// BUILD 132: which AI level is running, always in view. One setting drives
// every mode (practice traffic, qualifying, races, weekends, seasons); it's
// read when a session starts, so a change mid-session (pause menu) waits for
// the next session — or Restart Session — and a resumed race keeps its own.
function inSession() { return G.state !== 'menu' && !!G.track && !!G.player; }
function syncPauseAiNote() {
  const el = document.getElementById('pause-ai-note');
  if (!el) return;
  const now = G.difficulty, want = racePrefs.difficulty;
  el.innerHTML = 'This session: <b>' + diffText(now) + '</b>'
    + (Math.abs(now - want) > 1e-6 ? ' · new level <b>' + diffText(want) + '</b> from the next session — or Restart Session to use it now' : '');
}
function updateAiChip() {
  const el = document.getElementById('ai-chip');
  if (el) el.textContent = 'AI ' + diffText(G.difficulty).toUpperCase();
}
function setRaceDist(d) { racePrefs.raceDist = d; G.raceDist = d; saveRacePrefs(); syncDistButtons(); }
// BUILD 111: incidents (mechanical failures, VSC, safety car, red flags)
function setIncidents(k) { racePrefs.incidents = k; G.incidents = k; saveRacePrefs(); syncIncButtons(); }
function syncIncButtons() {
  document.querySelectorAll('#inc-row [data-inc], #st-inc-row [data-inc]').forEach(x =>
    x.classList.toggle('selected', x.dataset.inc === racePrefs.incidents));
}
(function initRacePrefs() {
  ['diff-slider', 'st-diff', 'pause-diff'].forEach(id => {
    const sl = document.getElementById(id); if (!sl) return;
    sl.addEventListener('input', () => {
      racePrefs.difficulty = parseFloat(sl.value);
      // (a session that's running keeps the level it started with)
      if (!inSession()) G.difficulty = racePrefs.difficulty;
      saveRacePrefs(); syncDiffUI();
    });
  });
  applyRacePrefs();
  syncDiffUI();
  syncDistButtons();
  syncIncButtons();
  document.querySelectorAll('#inc-row [data-inc], #st-inc-row [data-inc]').forEach(b =>
    b.addEventListener('click', () => setIncidents(b.dataset.inc)));
})();
// race distance selectors (main menu + season standings)
document.querySelectorAll('#dist-row [data-dist], #st-dist-row [data-dist]').forEach(b => {
  b.addEventListener('click', () => setRaceDist(b.dataset.dist));
});
// laps for a race at this track, honouring the race-distance setting
function raceLapsFor(def) { return G.raceDist==='full' ? def.fullLaps : G.raceDist==='half' ? Math.ceil(def.fullLaps/2) : def.laps; }

// keep both distance selectors in step and show real lap counts for the track
function syncDistButtons() {
  document.querySelectorAll('#dist-row [data-dist], #ro-dist-row [data-dist], #st-dist-row [data-dist]').forEach(x =>
    x.classList.toggle('selected', x.dataset.dist === G.raceDist));
  const def = G.trackDef;
  if (!def) return;
  const laps = { short: def.laps, half: Math.ceil(def.fullLaps/2), full: def.fullLaps };
  ['short','half','full'].forEach(k => {
    const el = $('ro-' + k);
    if (el) el.textContent = k[0].toUpperCase() + k.slice(1) + ' — ' + laps[k];
  });
}
document.querySelectorAll('.back-link').forEach(b => {
  if (b.dataset.back) b.addEventListener('click', () => showScreen(b.dataset.back));   // (the others have their own way back)
});

// ---------- persistent track records (lap-record per circuit) ----------
function loadRecords() {
  try {
    const r = JSON.parse(localStorage.getItem('f1sim_records') || '{}') || {};
    // (BUILD 144: drop "records" no car could set — a wait on the grid saved as
    // a lap. The quickest circuit takes over 70 s.)
    for (const id in r) if (!(r[id] > 50)) delete r[id];
    return r;
  } catch(e) { return {}; }
}
function saveRecord(trackId, time) {
  try {
    const r = loadRecords();
    if (r[trackId] == null || time < r[trackId]) {
      r[trackId] = time;
      localStorage.setItem('f1sim_records', JSON.stringify(r));
      return true;
    }
  } catch(e) {}
  return false;
}
const recordEls = {}; // track-card record labels, refreshed on menu return
function refreshRecordLabels() {
  const recs = loadRecords();
  Object.keys(recordEls).forEach(id => {
    recordEls[id].textContent = recs[id] != null ? 'REC ' + fmtTime(recs[id]) : '';
  });
}

// track cards
const trackGrid = $('track-grid');
TRACKS.forEach(def => {
  const card = document.createElement('button');
  card.className = 'track-card';
  const cv = document.createElement('canvas');
  cv.width = 120; cv.height = 78;
  card.appendChild(cv);
  const round = document.createElement('div');
  round.className = 't-round'; round.textContent = 'Round ' + def.round;
  card.appendChild(round);
  const nm = document.createElement('div');
  nm.className = 't-name'; nm.textContent = def.name;
  card.appendChild(nm);
  const cn = document.createElement('div');
  cn.className = 't-len'; cn.textContent = def.gp;
  card.appendChild(cn);
  const rec = document.createElement('div');
  rec.className = 't-len';
  rec.classList.add("r-fl");
  recordEls[def.id] = rec;
  card.appendChild(rec);
  // draw layout
  const ctx = cv.getContext('2d');
  const pts = def.points;
  let minX=1e9,maxX=-1e9,minZ=1e9,maxZ=-1e9;
  pts.forEach(p=>{minX=Math.min(minX,p.x);maxX=Math.max(maxX,p.x);minZ=Math.min(minZ,p.z);maxZ=Math.max(maxZ,p.z);});
  const sc=Math.min(108/(maxX-minX),66/(maxZ-minZ));
  const ox=(120-(maxX-minX)*sc)/2, oz=(78-(maxZ-minZ)*sc)/2;
  ctx.strokeStyle='#e4e8ed'; ctx.lineWidth=2; ctx.lineJoin='round';
  ctx.beginPath();
  pts.forEach((p,i)=>{
    const x=ox+(p.x-minX)*sc, y=oz+(p.z-minZ)*sc;
    if(i===0)ctx.moveTo(x,y);else ctx.lineTo(x,y);
  });
  ctx.closePath(); ctx.stroke();
  card.addEventListener('click', () => selectTrack(def));
  if (typeof globeRegisterCard === 'function') globeRegisterCard(def.id, card);   // BUILD 136
  trackGrid.appendChild(card);
});
refreshRecordLabels();

window.__OUTLAP_SELECT_TRACK = d => selectTrack(d);   // (the globe's pins)
function selectTrack(def) {
  G.trackDef = def;
  if (G.weekend) {
    // Grand Prix weekend always begins with Practice
    G.mode = 'practice';
    G.gpGrid = null;
    startSession();
  } else if (G.mode === 'race') {
    $('raceopts-track-label').textContent = def.gp + ', ' + def.name;
    syncDistButtons(); // label the buttons with this circuit's lap counts
    { const t = $('ro-track'); if (t && typeof HOMEUI !== 'undefined') t.innerHTML = HOMEUI.trackSVG(def, 420, 320); }
    showScreen('raceopts');
  } else {
    startSession();
  }
}

// race options
$('opt-fullgrid').addEventListener('click', () => { G.raceType='full'; startSession(); });
$('opt-h2h').addEventListener('click', () => {
  G.raceType='h2h';
  buildOpponentGrid();
  showScreen('opponent');
});
// race-setup distance buttons mirror the home-page setting — one shared value,
// editable from either screen, labelled with this circuit's real lap counts
document.querySelectorAll('#ro-dist-row [data-dist]').forEach(b => {
  b.addEventListener('click', () => setRaceDist(b.dataset.dist));
});

function buildOpponentGrid() {
  const grid = $('opp-grid');
  grid.innerHTML = '';
  DRIVERS.filter(d => !d.player).forEach(d => {
    const card = document.createElement('button');
    card.className = 'opp-card';
    const sw = document.createElement('div');
    sw.className = 'opp-swatch';
    sw.style.background = '#' + TEAMS[d.team].color.toString(16).padStart(6,'0');
    card.appendChild(sw);
    const info = document.createElement('div');
    info.innerHTML = '<div class="opp-name">'+d.name+'</div><div class="opp-team">'+TEAMS[d.team].name+'</div>';
    card.appendChild(info);
    card.addEventListener('click', () => { G.opponent = d; startSession(); });
    grid.appendChild(card);
  });
}

// results / pause buttons
$('btn-restart').addEventListener('click', () => startSession());
$('btn-restart2').addEventListener('click', () => startSession());
$('btn-menu').addEventListener('click', backToMenu);
$('btn-menu2').addEventListener('click', backToMenu);
$('btn-resume').addEventListener('click', togglePause);
['btn-coach', 'btn-coach2'].forEach((id, i) => { const b = $(id); if (b) b.addEventListener('click', () => openCoach(i ? 'pause' : 'results')); });
{ const b = $('co-back'); if (b) b.addEventListener('click', () => COACHUI.goBack()); }
// leaving the page mid-session pauses it (and audio.js silences the sound)
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) return;
  if (G.state === 'driving') togglePause();
  // the phone may kill a backgrounded app: keep the race where it is
  if (G.seasonActive && G.mode === 'race' && G.raceStarted && G.player && !G.player.finished) saveRaceSnapshot();
});
$('btn-next').addEventListener('click', () => {
  // season race finished → standings; otherwise drive the GP weekend forward
  if (G.seasonActive && G.mode === 'race') { if (CR.on) CAREERUI.home(); else showStandings(); }
  else advanceWeekend();
});
$('btn-next2').addEventListener('click', () => { showScreen(null); advanceWeekend(); });

function backToMenu() {
  // BUILD 102: quitting a season race keeps it EXACTLY where you left it
  // (it used to resume from the last line crossing — which, with pit lanes
  // that straddle the line, could be halfway down the pit lane)
  if (G.seasonActive && G.mode === 'race' && G.raceStarted && G.player && !G.player.finished) saveRaceSnapshot();
  teardownSession();
  G.tt = null; document.body.classList.remove('tt'); ttLabels(); scnDrop();
  G.state = 'menu';
  G.weekend = false;
  G.seasonActive = false;
  leaveCareer();
  hud.classList.remove('active');
  AUDIO.musicDuck(false);
  showScreen('main');
}

function togglePause() {
  if (G.state === 'driving') {
    G.state = 'paused';
    // during a GP practice, offer to move on to qualifying
    const showNext = G.weekend && G.mode === 'practice';
    $('btn-next2').classList.toggle('hidden', !showNext);
    if (showNext) $('btn-next2').textContent = 'Go to qualifying';
    weekendSteps('pause-steps');
    // during GP qualifying, offer to skip straight to the race
    const showSkipQ = G.weekend && G.mode === 'qualify';
    $('btn-skipq').classList.toggle('hidden', !showSkipQ);
    // during any qualifying, allow ending the session early (keeping your time)
    const showEndQ = G.mode === 'qualify' && G.raceStarted && !G.qualiFlag;
    $('btn-endq').classList.toggle('hidden', !showEndQ);
    // a race in progress: offer to stop and take the result as it stands
    const showEndRace = !G.scn && G.mode === 'race' && G.raceStarted && G.player && !G.player.finished && !G.player.retired;
    $('btn-endrace').classList.toggle('hidden', !showEndRace);
    // BUILD 134: practice / qualifying — stuck or damaged? back to the garage
    $('btn-tt-again').classList.toggle('hidden', !(G.tt && G.raceStarted)); $('btn-tt-end').classList.toggle('hidden', !G.tt);
    $('btn-scn-quit').classList.toggle('hidden', !G.scn); $('btn-restart2').textContent = G.scn ? 'Restart scenario' : 'Restart session';
    const showRec = !G.tt && !G.scn && (G.mode === 'practice' || G.mode === 'qualify') && G.raceStarted && G.player && !G.player.pitState && !G.qualiFlag;
    $('btn-recover').classList.toggle('hidden', !showRec);
    syncDiffUI();
    showScreen('pause');
  } else if (G.state === 'paused') {
    G.state = 'driving';
    showScreen(null);
    lastT = performance.now();
  }
}

// ---------- session setup ----------
function teardownSession() {
  document.body.classList.remove('picking');
  if (HAS_COACH) { COACH.stop(); COACHUI.clearGhost(scene); COACHUI.clearTip(); }
  if (G.endTimer) { clearTimeout(G.endTimer); G.endTimer = null; }
  if (HAS_REPLAY) recDrop();
  if (typeof rcClear === 'function') rcClear(G);
  if (G.trackGroup) { scene.remove(G.trackGroup); disposeGroup(G.trackGroup); G.trackGroup = null; }
  G.cars.forEach(c => { scene.remove(c.mesh); disposeGroup(c.mesh); });
  G.cars = [];
  G.player = null;
}

// THREE's material.dispose() does NOT free the textures hanging off it, so
// every session was leaving its canvas textures resident on the GPU: the
// asphalt albedo/normal/roughness, ground, sky dome, barriers, crowd, kerbs
// and signage. Start enough sessions in one sitting and the driver is juggling
// hundreds of dead textures, which is exactly what a slow creeping frame rate
// looks like. Textures flagged __shared (the per-team car liveries) are
// deliberately kept — they're a bounded set reused by every session.
const TEX_SLOTS = ['map','normalMap','roughnessMap','metalnessMap','emissiveMap',
                   'aoMap','alphaMap','bumpMap','displacementMap','envMap','lightMap'];

function disposeMaterial(m) {
  if (!m) return;
  for (const slot of TEX_SLOTS) {
    const tex = m[slot];
    if (tex && tex.dispose && !tex.__shared) tex.dispose();
  }
  const det = m.userData && m.userData.detail && m.userData.detail.tex;   // the grass detail sheet: not in a standard slot, so it was missed (one per session)
  if (det && det.dispose) det.dispose();
  m.dispose();
}

function disposeGroup(grp) {
  grp.traverse(o => {
    if (o.isInstancedMesh && o.dispose) o.dispose();       // (its per-copy positions live in a buffer of their own)
    if (o.geometry) o.geometry.dispose();
    if (o.material) {
      Array.isArray(o.material) ? o.material.forEach(disposeMaterial) : disposeMaterial(o.material);
    }
  });
}

// BUILD 134: roll a car's wheels at `speed` (m/s). Above ~30 km/h the real
// rate strobes (marks jump further than their own spacing each frame and look
// frozen), so the drawn spin is capped at a rate the eye can follow and the
// faces swap to smeared, then streaked looks (carmodel.js sidewallTex) — how a
// camera sees a fast wheel. `st` keeps the angle/look between frames.
function spinWheels(st, mesh, speed, dt) {
  const omega = speed / 0.355, aw = Math.abs(omega);
  const visRate = Math.sign(omega) * (aw < 24 ? aw : Math.min(32, 24 + (aw - 24) * 0.06));
  st._wAng = ((st._wAng || 0) + visRate * dt) % (Math.PI * 2);
  const w = mesh.userData.wheels;
  const lvl = aw < 24 ? 0 : aw < 60 ? 1 : 2;
  const swap = st._wLvl !== lvl; st._wLvl = lvl;
  [w.fl, w.fr, w.rl, w.rr].forEach(wh => {
    wh.children.forEach((ch, ci) => { if (ci < 2) ch.rotation.x = st._wAng; });
    const ring = wh.userData.ring, u = wh.userData;
    if (ring) ring.rotation.z = st._wAng * (u.outer || 1);
    if (swap) {
      if (ring && ring.userData.maps) { ring.material.map = ring.userData.maps[lvl]; ring.material.needsUpdate = true; }
      if (u.tyre && u.tyreMats) u.tyre.material = u.tyreMats[lvl ? 1 : 0];
      if (u.cover && u.coverMats) u.cover.material = u.coverMats[lvl ? 1 : 0];
    }
  });
}

function makeCar(driver, track) {
  // only the player's car needs a steering wheel and hands — nobody ever
  // sits in anyone else's cockpit
  const mesh = buildF1Car(driver.team, {
    helmet: driver.player ? (TEAMS[driver.team].accent || 0xe10600) : 0xdddddd,
    cockpit: !!driver.player,
    driver,                                    // BUILD 134: helmet design + race numbers
  });
  scene.add(mesh);
  const phys = new CarPhysics(track);
  if (driver.player) {
    phys.assists = playerAssists();
    // Your car is as good as your team's: the same pecking order the AI cars
    // run (TEAM_PACE + circuit traits). Grip scales with the team's car pace,
    // the best car on the day at full grip (a Haas runs ~4.5% less grip, which
    // is ~1.5-2% a lap off a McLaren — about the real 2025 qualifying gap).
    const cp = carPace(driver, G.trackDef.id, (G.weather && G.weather.wetness) || 0);
    phys.gripBonus = carGripFor(cp);
  }
  const car = {
    driver, mesh, phys,
    ai: driver.player ? null : null, // set after
    lapTimes: [], bestLap: null, curLapStart: 0,
    finished: false, finishTime: null,
    pitState: null, pitArmed: false, pitted: false, pitCompound: null, pitLap: null, pitTimer: 0,
    limitTimer: 0, limitStrikes: 0, lapInvalid: false, contactCd: 0,
  };
  if (!driver.player) {
    car.ai = new AIDriver(phys, track, driver);
    // difficulty drives cornering pace, braking depth and top speed
    car.ai.diff = G.difficulty;
    const perf = aiPerf(driver);
    car.ai.buildCornerSpeeds();
    car.ai.setSkill(perf.skill);
    phys.gripBonus = perf.gripBonus;
  }
  return car;
}

// AI car performance (BUILD 107). The AI drives the SAME car you would in that
// team — same grip, brakes, top speed and steering (the player formula below).
// Difficulty never touches the car: it sets how well the AI DRIVES it (see
// aiSkillFromLevel in ai.js: corner commitment, braking depth, exit
// throttle, line, consistency, mistakes).
// BUILD 138: the slider is a lap-time GAP to the perfect lap a flawless
// driver could do in that car, and it means the same gap on every circuit
// (ai.js AI_LEVEL_CURVE finds the level that runs it there):
//   0% Rookie 8%   28% Casual 5.5%   44% Pro 3.5%   68% Elite 1.5%   100% Alien 0% (the limit)
// (it was 6 / 4 / 2 / 1 / 0, and the same level ran ~0.9% off at Barcelona
// but ~2.5% at Monaco). On circuits made of long fast corners the AI leaves
// up to 2% more (aiFlowAllowance: Qatar, Barcelona, Suzuka, Hungary...).
// Each driver's own rating moves them about -0.3% .. +0.6% around that.
// Constructor spread (BUILD 107): x3.0 — the best car on the day at full grip,
// the slowest ~10% less, about 2.5% of lap time. Same for YOUR car in that team.
function carGripFor(cp) { return Math.min(1, Math.max(0.86, 1 - (1 - cp / CAR_PACE_TOP) * 3.0)); }
const DIFF_GAP = [[0.95, 8.0], [1.02, 5.5], [1.06, 3.5], [1.12, 1.5], [1.20, 0.0]];
function diffGapPct(d) {
  if (d <= DIFF_GAP[0][0]) return DIFF_GAP[0][1];
  for (let i = 1; i < DIFF_GAP.length; i++) {
    const [d1, g1] = DIFF_GAP[i], [d0, g0] = DIFF_GAP[i - 1];
    if (d <= d1) return g0 + (g1 - g0) * (d - d0) / (d1 - d0);
  }
  return DIFF_GAP[DIFF_GAP.length - 1][1];
}
// the lap-time gap (%) this driver runs to a perfect lap at this setting and circuit
function aiGapPct(driver) {
  const id = G.trackDef && G.trackDef.id;
  const flow = typeof aiFlowAllowance === 'function' ? aiFlowAllowance(id) : 0;
  if (driver && driver.player) return diffGapPct(G.difficulty) + flow;          // you count as an average driver
  return diffGapPct(G.difficulty) + flow - 10.5 * (((driver && driver.skill) || 0.93) - 0.93);
}
// the slider's level for this driver, the same on every circuit (≈ the
// pre-BUILD 138 scale): sets how often they make mistakes
function aiNominalLevel(driver) {
  return Math.max(0, Math.min(1.03, 1 - (0.75 * diffGapPct(G.difficulty) - 10.5 * (((driver && driver.skill) || 0.93) - 0.93)) / 7.0));
}
function aiSkillLevel(driver) {
  const id = G.trackDef && G.trackDef.id;
  return typeof aiLevelForGap === 'function' ? aiLevelForGap(id, aiGapPct(driver))
    : Math.max(0, Math.min(1.03, 1 - aiGapPct(driver) / 7.0));
}
function aiPerf(driver) {
  // car: team ranking x this circuit's character x wet ability — identical to the player's car
  const cp = carPace(driver, G.trackDef.id, (G.weather && G.weather.wetness) || 0);
  const s = aiSkillLevel(driver);
  return { cp, gripBonus: carGripFor(cp), level: s, gap: aiGapPct(driver), skill: aiSkillFromLevel(s, aiNominalLevel(driver)) };
}

// ---------- weather ----------
// progress through the current session (0..1) for drying/incoming scenarios
function sessionProgress() {
  if (G.mode === 'race' && G.raceLaps > 0 && G.player) {
    return Math.max(0, Math.min(1, (G.player.phys.lap - 1) / G.raceLaps));
  }
  if (G.mode === 'qualify') return Math.max(0, Math.min(1, (QUALI_TIME - (G.qualiTime || 0)) / QUALI_TIME));
  return Math.max(0, Math.min(1, G.simTime / 180));
}

// roll a fresh weather scenario for the session about to start
function rollWeather() {
  const t = G.trackDef;
  const w = G.weather;
  w.wetness = 0; w.target = 0; w.trend = 0; w.raining = false;
  w.scenario = 'dry'; w.peak = 0; w.arriveFrac = 1; w.arriveLap = 0;
  w._wxDir = 0; w._visWet = 0;
  w._hintRain = w._hintWet = w._hintDry = false; w.hintCd = 0;
  const chance = (t && t.rainChance != null) ? t.rainChance : 0.15;
  const laps = (G.mode === 'race') ? Math.max(1, G.raceLaps) : 1;
  if (Math.random() < chance) {
    const r = Math.random();
    if (r < 0.34) {                 // steady rain
      w.scenario = 'steady';
      w.wetness = 0.6 + Math.random()*0.3;   // 0.6-0.9
      w.target = w.wetness; w.raining = true;
    } else if (r < 0.6) {           // light drizzle
      w.scenario = 'drizzle';
      w.wetness = 0.3 + Math.random()*0.2;   // 0.3-0.5
      w.target = w.wetness; w.raining = true;
    } else if (r < 0.8) {           // drying track
      w.scenario = 'drying';
      w.wetness = 0.65 + Math.random()*0.1;  // starts ~0.7
      w.target = 0.08; w.raining = false;
    } else {                        // rain incoming later in the session
      w.scenario = 'incoming';
      w.wetness = 0; w.target = 0; w.raining = false;
      w.peak = 0.6 + Math.random()*0.3;      // arrives to 0.6-0.9
      w.arriveFrac = 0.3 + Math.random()*0.3; // at 30-60% distance
      w.arriveLap = Math.max(1, Math.round(w.arriveFrac * laps));
    }
  }
  w.forecast = forecastText();
  setWetness(w.wetness);
}

// broadcast-style forecast string from the live scenario/wetness
function forecastText() {
  const w = G.weather, wet = w.wetness;
  if (w.scenario === 'incoming' && wet < 0.15) {
    return G.mode === 'race' ? 'RAIN EXPECTED ~LAP ' + w.arriveLap : 'RAIN INCOMING';
  }
  if (w.scenario === 'drying' && wet > 0.12) return 'TRACK DRYING';
  if (wet < 0.12) return 'DRY';
  if (wet < 0.35) return 'LIGHT RAIN';
  if (wet < 0.70) return 'RAIN';
  return 'HEAVY RAIN';
}

// evolve wetness each sim step (called from stepSim)
function updateWeather(dt) {
  const w = G.weather;
  if (w.scenario === 'incoming') {
    const prog = sessionProgress();
    if (prog >= w.arriveFrac - 0.15) {
      const f = Math.max(0, Math.min(1, (prog - (w.arriveFrac - 0.15)) / 0.35));
      w.target = w.peak * f;
      if (w.target > 0.12) w.raining = true;
    }
  } else if (w.scenario === 'drying') {
    w.target = Math.max(0.05, 0.72 * (1 - sessionProgress()));
    w.raining = w.wetness > 0.5;
  }
  // ease wetness toward target (only the dynamic scenarios move on their own)
  if (w.scenario === 'incoming' || w.scenario === 'drying') {
    if (w.wetness < w.target)      w.wetness = Math.min(w.target, w.wetness + 0.05*dt);
    else if (w.wetness > w.target) w.wetness = Math.max(w.target, w.wetness - 0.04*dt);
  }
  w.forecast = forecastText();
  setWetness(w.wetness);
  weatherHints(dt);
}

// throttled radio-style engineer hints as the crossover approaches
function weatherHints(dt) {
  if (HAS_ENG) return;                       // (2.2: the engineer reads the forecast, engineer.js)
  if (G.mode !== 'race' || !G.raceStarted || !G.player || G.player.finished) return;
  const w = G.weather, wet = w.wetness;
  const slick = ((COMPOUNDS[G.player.phys.compound] || {}).wetOptimal || 0) === 0;
  w.hintCd = Math.max(0, (w.hintCd || 0) - dt);
  if (w.hintCd > 0) return;
  if (w.scenario === 'incoming' && slick && wet < 0.2 && !w._hintRain
      && sessionProgress() > w.arriveFrac - 0.14) {
    showBanner('RAIN IN ~2 LAPS — BOX FOR INTERS?', 3, '#6fa0ff');
    w._hintRain = true; w.hintCd = 8;
  } else if (slick && wet > WET_INTER + 0.03 && !w._hintWet) {
    showBanner(wet > WET_FULL ? 'CONDITIONS FOR WETS NOW' : 'INTERS NOW — SLICKS DONE', 3, '#6fa0ff');
    w._hintWet = true; w.hintCd = 8;
  } else if (!slick && wet < WET_INTER - 0.03 && !w._hintDry) {
    showBanner('TRACK DRYING — SLICKS COMING ALIVE', 3, '#6fa0ff');
    w._hintDry = true; w.hintCd = 8;
  }
}

// tyre "category": 0 slick, 1 intermediate, 2 full wet
function tyreCategory(name) { return name === 'wet' ? 2 : name === 'inter' ? 1 : 0; }
// Crossovers taken from the grip model itself (physics.js wetGrip): inters
// out-grip slicks from ~15% wetness (0.79 each; at 35% it's 0.85 vs 0.57), and
// full wets only overtake inters at ~74%. The old 40% / 70% thresholds had the
// AI on slicks with ~35% less grip in drizzle — and never coming back.
const WET_INTER = 0.17, WET_FULL = 0.74;
function idealCategory(wet) { return wet > WET_FULL ? 2 : wet > WET_INTER ? 1 : 0; }
function compoundForCategory(cat, slick) { return cat === 2 ? 'wet' : cat === 1 ? 'inter' : (slick || 'medium'); }

// Where the wetness will actually be `lapsAhead` laps from now, using the same
// scenario model updateWeather() runs. The old start-tyre logic read the
// drying scenario's END target (0.08) as the forecast, but that track dries
// linearly over the WHOLE race — so the grid started on slicks at ~0.7 wet and
// the pit check then called everyone in on lap 1.
function projectedWetness(lapsAhead) {
  const w = G.weather;
  const laps = Math.max(1, G.raceLaps || 1);
  const prog = Math.min(1, sessionProgress() + lapsAhead / laps);
  if (w.scenario === 'drying') return Math.min(w.wetness, Math.max(0.05, 0.72 * (1 - prog)));
  if (w.scenario === 'incoming') {
    const f = Math.max(0, Math.min(1, (prog - (w.arriveFrac - 0.15)) / 0.35));
    return Math.max(w.wetness, w.peak * f);
  }
  return w.wetness;
}

// Category with hysteresis: only leave the current category once the track is
// clearly past the crossover (±0.05), so a car sitting right on a threshold
// doesn't flip-flop into the pits.
function wantedCategory(have, wet) {
  const ideal = idealCategory(wet);
  if (ideal === have) return have;
  if (ideal > have) return idealCategory(wet - 0.05) > have ? ideal : have;
  return idealCategory(wet + 0.05) < have ? ideal : have;
}

// AI reacts to a conditions crossover: arm one weather stop per direction
function weatherPitCheck(c) {
  if (!G.raceStarted || c.phys.lap < 1) return;
  const w = G.weather;
  const have = tyreCategory(c.phys.compound);
  // Decide on the conditions the car will actually meet on the NEW tyres —
  // about a lap from now, once it's been round to the box. Reacting to the
  // wetness right now left the field 1-3 laps behind fast-changing rain (on
  // slicks at 30-46% wet, on inters at 80%: wrong tyre ~30% of car-laps).
  let want = wantedCategory(have, projectedWetness(1.2));
  // rain building fast: if wets will be needed within ~3 laps, skip the inters
  if (want === 1 && have === 0 && wantedCategory(1, projectedWetness(3)) === 2) want = 2;
  if (want === have) { c._wxAt = null; return; }
  // never go UP a category on a drying track, or DOWN while rain is building —
  // the conditions are moving back toward what you're already on
  if (w.scenario === 'drying' && want > have) return;
  if (w.scenario === 'incoming' && want < have && w.target > w.wetness) return;
  // only stop if the change still holds two laps from now (worth the stop)
  { const later = wantedCategory(have, projectedWetness(2.5));
    // still worth changing 2.5 laps out (in the same direction)?
    if (want > have ? later <= have : later >= have) return; }
  // Gate on the CATEGORY we last reacted to, not the direction. Gating on
  // direction blocked the second step of a drying track — wet → inter → slick
  // is two changes the same way, so cars got stranded on inters once the
  // circuit dried out.
  if (c._wxWant === want) return;         // already committed to this change
  // Stagger: a marginal crossover (within 0.12 of the threshold) splits the
  // field over two laps like real pit walls gambling; clearly wrong tyres
  // (e.g. slicks in proper rain) come in straight away.
  if (c._wxAt == null) {
    const thr = want > have ? (want === 2 ? WET_FULL : WET_INTER) : (have === 2 ? WET_FULL : WET_INTER);
    const marginal = Math.abs(w.wetness - thr) < 0.12;
    c._wxAt = c.phys.lap + (marginal && Math.random() < 0.5 ? 1 : 0);
  }
  if (c.phys.lap < c._wxAt) return;
  c._wxWant = want; c._wxAt = null;
  armPit(c);
  c.pitCompound = want === 2 ? 'wet' : want === 1 ? 'inter' : 'medium';
}

// BUILD 131: autopilot (T) runs your strategy too. It used to never box, so
// a car left on autopilot in a race over 20 laps was disqualified for missing
// the mandatory stop. It stops on your plan's laps (spread evenly through the
// race, as the End-race projection assumes), for the weather, for tyres that
// have gone off, and for the mandatory stop by 3 laps from the end — fitting
// what the box call would (suggestBoxTyre).
function autopilotPitCheck(c) {
  if (G.mode !== 'race' || !G.raceStarted || c.finished || c.retired || c.pitState || c.phys.lap < 1) return;
  const N = G.raceLaps, lap = c.phys.lap, left = N - lap;
  const owes = N > 20 && !c.pitted && !c.usedWet;
  const box = (tyre) => { armPit(c); c.boxCall = tyre; showBanner('AUTOPILOT — BOXING', 1.6, '#6fa0ff'); };
  // the weather: the tyre that suits the track about a lap from now
  // (and, as the AI does, straight to wets when rain is building fast: waiting for
  // both readings to agree kept it out on slicks for two laps of heavy rain)
  const have = tyreCategory(c.phys.compound); let want = wantedCategory(have, projectedWetness(1.2));
  if (want === 1 && have === 0 && wantedCategory(1, projectedWetness(3)) === 2) want = 2;
  const later = wantedCategory(have, projectedWetness(2.5));
  if (want !== have && (want > have ? later > have : later < have) && left >= 1) {
    if (c._apWx === want) return;
    c._apWx = want;
    return box(want === 2 ? 'wet' : want === 1 ? 'inter' : suggestBoxTyre(c));
  }
  if (have !== 0) return;
  // your planned stops, evenly through the race
  const plan = c.pitPlan || [];
  if (plan.length && left >= 2) {
    const tot = Math.max(plan.length, G.plannedStops || plan.length), done = tot - plan.length;
    if (lap >= Math.round(N * (done + 1) / (tot + 1))) return box(suggestBoxTyre(c));
  }
  if (N > 20 && aiWearStopDue(c)) return box(aiCompoundFor(left, owes ? c.phys.compound : null));
  if (owes && lap >= N - 3) return box(suggestBoxTyre(c));
}

// What this car should be on right now, used at the moment of a stop so a
// scheduled dry stop never refits the inters a shower called for ten laps ago.
function compoundForConditions(c) {
  // what suits the next lap or so (the car is about to go out on these)
  const cat = idealCategory(typeof projectedWetness === 'function' ? projectedWetness(1) : G.weather.wetness);
  if (cat === 2) return 'wet';
  if (cat === 1) return 'inter';
  // dry: keep whatever slick was planned, but never a wet-weather tyre
  const planned = c.pitCompound;
  return (planned && tyreCategory(planned) === 0) ? planned : 'medium';
}

// darken the scene when it's wet (greyer fog, lower sun); restore when dry
function mixHex(a, b, t) {
  const ar=(a>>16)&255, ag=(a>>8)&255, ab=a&255;
  const br=(b>>16)&255, bg=(b>>8)&255, bb=b&255;
  return (Math.round(ar+(br-ar)*t)<<16) | (Math.round(ag+(bg-ag)*t)<<8) | Math.round(ab+(bb-ab)*t);
}
function applyWeatherVisuals() {
  const wet = G.weather.wetness;
  applyLight(themeFor(G.trackDef.theme, G.trackDef.id), wet < 0.05 ? 0 : wet);
  if ((wet > 0.25) !== envWet) setupEnvironment(G.trackDef.theme);      // the reflections turn grey (or clear) once, not every step
}

// ---------- animated 3D rain ----------
// Real falling streaks in world space, kept in a box around the camera so they
// follow the car. Density/opacity/speed all scale with how wet the track is.
const RAIN_N = 1600, RAIN_BOX = 130, RAIN_H = 70;
let rainMesh = null;
function buildRain() {
  const geo = new THREE.BufferGeometry();
  const pos = new Float32Array(RAIN_N * 6);
  const vel = new Float32Array(RAIN_N);
  const len = new Float32Array(RAIN_N);
  for (let i = 0; i < RAIN_N; i++) {
    const x = (Math.random()-0.5)*RAIN_BOX, y = Math.random()*RAIN_H, z = (Math.random()-0.5)*RAIN_BOX;
    len[i] = 1.1 + Math.random()*1.9;
    pos[i*6+0]=x; pos[i*6+1]=y;         pos[i*6+2]=z;
    pos[i*6+3]=x; pos[i*6+4]=y-len[i];  pos[i*6+5]=z;
    vel[i] = 38 + Math.random()*28;
  }
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  rainMesh = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({
    color: 0xd4e4ff, transparent: true, opacity: 0, depthWrite: false, fog: false }));
  rainMesh.frustumCulled = false;
  rainMesh.visible = false;
  scene.add(rainMesh);
  rainMesh.userData.vel = vel;
  rainMesh.userData.len = len;
}

function updateRain(dt) {
  if (!rainMesh) return;
  const wet = (G.weather && G.weather.wetness) || 0;
  const mat = rainMesh.material;
  mat.opacity = wet > 0.05 ? Math.min(0.9, 0.2 + wet*0.8) : 0;
  rainMesh.visible = (G.state === 'driving' || G.state === 'replay') && mat.opacity > 0.02;
  if (!rainMesh.visible) return;
  const pos = rainMesh.geometry.attributes.position.array;
  const vel = rainMesh.userData.vel;
  const len = rainMesh.userData.len;
  const cx = camera.position.x, cy = camera.position.y, cz = camera.position.z;
  const half = RAIN_BOX/2;
  const speedMul = dt * (0.55 + wet*0.75);

  // Streak direction. The old version slanted every drop along world +X, so
  // driving along the X axis put the slant straight down the view axis and the
  // rain rendered as dead vertical lines. The slant now leans AGAINST the car's
  // direction of travel — apparent wind — so streaks always rake across the
  // screen and never collapse to vertical.
  const pp = G.player && G.player.phys;
  const spd = pp ? pp.speed : 0;
  const lean = Math.min(1.1, 0.30 + spd*0.013);   // how far the streak rakes
  const hx = pp ? -Math.sin(pp.heading)*lean : lean*0.7;
  const hz = pp ? -Math.cos(pp.heading)*lean : 0;
  // Normalise (hx, -1, hz) to a unit direction. Without this the lean is added
  // ON TOP of the drop length, so a 3 m streak became a 5.4 m one at racing
  // speed — long raking lines across the screen, exactly what we're removing.
  const inv = 1 / Math.hypot(hx, 1, hz);
  const ux = hx*inv, uy = -inv, uz = hz*inv;
  // gentle sideways drift of the whole volume, same direction as the lean
  const driftX = hx * 0.30, driftZ = hz * 0.30;

  const active = Math.floor(RAIN_N * Math.min(1, 0.25 + wet));
  rainMesh.geometry.setDrawRange(0, active*2);
  // drops closer than this to the camera are recycled — a 3 m streak passing
  // a few centimetres from the lens is what reads as a stray vertical line
  const NEAR_R = 3.5;
  for (let i = 0; i < active; i++) {
    const o = i*6;
    const d = vel[i]*speedMul;
    pos[o+1] -= d;
    pos[o+0] += d*driftX;
    pos[o+2] += d*driftZ;

    let x = pos[o+0], y = pos[o+1], z = pos[o+2];
    // respawn once it falls past the car, or if it would pass through the lens
    const dx = x - cx, dz = z - cz, dy = y - cy;
    if (y < cy - 22 || (dx*dx + dy*dy + dz*dz) < NEAR_R*NEAR_R) {
      x = cx + (Math.random()-0.5)*RAIN_BOX;
      y = cy + RAIN_H*0.55 + Math.random()*RAIN_H*0.45;
      z = cz + (Math.random()-0.5)*RAIN_BOX;
      pos[o+0]=x; pos[o+1]=y; pos[o+2]=z;
    } else {
      // wrap horizontally so the volume travels with the car at 300km/h
      if (x - cx >  half) { x -= RAIN_BOX; }
      if (x - cx < -half) { x += RAIN_BOX; }
      if (z - cz >  half) { z -= RAIN_BOX; }
      if (z - cz < -half) { z += RAIN_BOX; }
      pos[o+0]=x; pos[o+2]=z;
    }
    // the tail is always derived from the head, so a streak can never be
    // stretched or left behind by a wrap
    const L = len[i];
    pos[o+3] = x        + ux*L;
    pos[o+4] = pos[o+1] + uy*L;
    pos[o+5] = z        + uz*L;
  }
  rainMesh.geometry.attributes.position.needsUpdate = true;
}
buildRain();

// ---------- spray, tail-light glow, flag panels, start lights (visuals.js) ----------
const spray = VIS.makeSpray(scene, LOWQ ? 320 : 900), tails = VIS.makeTail(scene, 22);
const FX_SPRAY = [1, 1, 0.8, 0.6, 0.45, 0.35, 0.3];          // how much of it, by graphics level
const panelC = { off: new THREE.Color(0x07080a), y: new THREE.Color(0xffc400), r: new THREE.Color(0xff1a10), g: new THREE.Color(0x16d060) };
function updateEffects(dt) {
  if (G._fxTrack !== G.trackGroup) { G._fxTrack = G.trackGroup; spray.clear(); }
  const tg = G.trackGroup && G.trackGroup.userData, wet = (G.weather && G.weather.wetness) || 0, lvl = GFX.level, night = !!G._night;
  const o = { wet, night, cam: camera.position, fog: scene.fog, scale: renderer.domElement.height / (2 * Math.tan(camera.fov * Math.PI / 360)), cap: renderer.domElement.height * 0.30, budget: FX_SPRAY[Math.min(lvl, FX_SPRAY.length - 1)] };
  spray.update(dt, G.cars, G.camMode === 1 || G.camMode === 2 ? null : G.player, o);
  tails.update(G.cars, o);
  if (!tg) return;
  // tree shadows across the road: top two levels, and only while there's sun to cast them
  // (heavy rain takes 80% of it away; the shadows were still being drawn, unseen)
  const dull = tg._dull ? wet > 0.5 : wet > 0.6, ck = lvl + '|' + dull; tg._dull = dull;
  if (tg._lvl !== ck) { tg._lvl = ck; (tg.treeCasters || []).forEach(o => { o.castShadow = lvl <= 1 && !LOWQ && !dull; }); }
  if ((G._farT = (G._farT || 0) - dt) <= 0) { G._farT = 0.25; VIS.hideFar(G.trackGroup, camera.position, scene.fog); }
  if (tg.beams) tg.beams.visible = lvl <= 1 && !LOWQ;                  // night beams: top two levels only
  if (tg.lampGlow) { tg.lampGlow.material.uniforms.scale.value = o.scale; tg.lampGlow.material.uniforms.far.value = 1200; }
  // marshal panels show what the marshals show
  if (tg.panels && (G._panT = (G._panT || 0) - dt) <= 0) {
    G._panT = 0.12;
    const mode = G.rc && G.rc.mode, all = mode === 'red' ? 'r' : mode === 'sc' || mode === 'vsc' ? 'y' : null, blink = (G.simTime * 2.4) % 1 < 0.55, L = G.track.length, key = (all || '') + blink + (G.yellows || []).map(y => y.at | 0).join();
    if (tg._panKey !== key) { tg._panKey = key;
      tg.panels.userData.dist.forEach((d, i) => { const yel = (G.yellows || []).some(y => (d >= y.a - 60 && d <= y.b) || (d + L >= y.a - 60 && d + L <= y.b)); tg.panels.setColorAt(i, all ? (blink ? panelC[all] : panelC.off) : yel ? (blink ? panelC.y : panelC.off) : panelC.off); });
      if (tg.panels.instanceColor) tg.panels.instanceColor.needsUpdate = true; }
  }
  if (tg.startLamps) tg.startLamps.forEach((l, i) => { const on = lights[i] && lights[i].classList.contains('on'); if (l._on !== on) { l._on = on; l.material.color.setHex(on ? 0xff1c10 : 0x1a0404); } });
}

// ---------- off-track dust (BUILD 118) ----------
// A car that drops wheels onto the grass, gravel or sand of a dry circuit
// throws up a plume in the colour of that track's ground (theme.dust): pale
// sand at Sakhir and Zandvoort, red earth at Interlagos, grey at Spa. Soft
// round points that swell and fade; street circuits without a dust colour
// stay clean, and rain damps it out.
const DUST_N = LOWQ ? 140 : 280;
let dust = null;
function buildDust() {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(DUST_N * 3), 3));
  geo.setAttribute('alpha', new THREE.BufferAttribute(new Float32Array(DUST_N), 1));
  geo.setAttribute('size', new THREE.BufferAttribute(new Float32Array(DUST_N), 1));
  const mat = new THREE.ShaderMaterial({
    uniforms: { color: { value: new THREE.Color(0xb8a27a) }, scale: { value: 400 } },
    vertexShader:
      'attribute float alpha; attribute float size; varying float vA; uniform float scale;\n' +
      'void main() { vA = alpha; vec4 mv = modelViewMatrix * vec4(position, 1.0);\n' +
      '  gl_PointSize = alpha > 0.0 ? size * scale / max(1.0, -mv.z) : 0.0;\n' +
      '  gl_Position = projectionMatrix * mv; }',
    fragmentShader:
      'uniform vec3 color; varying float vA;\n' +
      'void main() { vec2 d = gl_PointCoord - 0.5; float r = dot(d, d) * 4.0;\n' +
      '  if (r > 1.0) discard; float f = 1.0 - r; gl_FragColor = vec4(color, vA * f * f); }',
    transparent: true, depthWrite: false });
  dust = new THREE.Points(geo, mat);
  dust.frustumCulled = false;
  dust.visible = false;
  dust.userData = { vel: new Float32Array(DUST_N * 3), life: new Float32Array(DUST_N), max: new Float32Array(DUST_N),
    grow: new Float32Array(DUST_N), next: 0, key: null, on: false };
  scene.add(dust);
}
function updateDust(dt) {
  if (!dust || !G.trackDef) return;
  const u = dust.userData;
  // colour follows the circuit (night: the plume sits in floodlight, darker)
  const key = G.trackDef.id + ':' + G.trackDef.theme;
  if (u.key !== key) {
    u.key = key;
    const th = themeFor(G.trackDef.theme, G.trackDef.id);
    u.on = th.dust != null || !th.buildings;
    dust.material.uniforms.color.value.setHex(th.dust != null ? th.dust : 0xa89a80).multiplyScalar(th.night ? 0.6 : 1);
    u.life.fill(0); u.max.fill(0);
  }
  const live = G.state === 'driving' || G.state === 'countdown' || G.state === 'replay';
  if (!live || !u.on || dt <= 0) { dust.visible = false; return; }
  dt = Math.min(dt, 0.05);
  const pos = dust.geometry.attributes.position.array, al = dust.geometry.attributes.alpha.array, sz = dust.geometry.attributes.size.array;
  const wet = (G.weather && G.weather.wetness) || 0;
  const damp = Math.max(0, 1 - wet * 4);
  const cx = camera.position.x, cz = camera.position.z;
  if (damp > 0) {
    for (const c of G.cars) {
      const p = c.phys;
      if (!p || c.retired || !p.offTrack || p.speed < 10 || !c.mesh) { if (c) c._dustAcc = 0; continue; }
      const dx = p.x - cx, dz = p.z - cz;
      if (dx * dx + dz * dz > 280 * 280) continue;
      c._dustAcc = (c._dustAcc || 0) + dt * Math.min(70, p.speed * 1.1) * damp;
      const fx = Math.sin(p.heading), fz = Math.cos(p.heading);
      while (c._dustAcc >= 1) {
        c._dustAcc -= 1;
        const i = u.next; u.next = (u.next + 1) % DUST_N;
        const side = (Math.random() < 0.5 ? -1 : 1) * (0.6 + Math.random() * 0.4);
        pos[i*3]   = c.mesh.position.x - fx * 1.9 + fz * side;
        pos[i*3+1] = c.mesh.position.y + 0.25;
        pos[i*3+2] = c.mesh.position.z - fz * 1.9 - fx * side;
        const back = p.speed * (0.10 + Math.random() * 0.10);
        u.vel[i*3]   = fx * back * 0.35 + fz * side * (1 + Math.random() * 2) + (Math.random() - 0.5) * 2;
        u.vel[i*3+1] = 1.2 + Math.random() * 2.6;
        u.vel[i*3+2] = fz * back * 0.35 - fx * side * (1 + Math.random() * 2) + (Math.random() - 0.5) * 2;
        u.life[i] = 0; u.max[i] = 1.2 + Math.random() * 1.4;
        u.grow[i] = 3.5 + Math.random() * 3.5;
      }
    }
  }
  let any = false;
  const drag = Math.exp(-1.8 * dt);
  for (let i = 0; i < DUST_N; i++) {
    if (u.max[i] <= 0) { al[i] = 0; continue; }
    u.life[i] += dt;
    const t = u.life[i] / u.max[i];
    if (t >= 1) { u.max[i] = 0; al[i] = 0; continue; }
    any = true;
    u.vel[i*3] *= drag; u.vel[i*3+2] *= drag; u.vel[i*3+1] = u.vel[i*3+1] * drag - 0.4 * dt;
    pos[i*3] += u.vel[i*3] * dt; pos[i*3+1] += u.vel[i*3+1] * dt; pos[i*3+2] += u.vel[i*3+2] * dt;
    al[i] = 0.42 * Math.min(1, t * 8) * Math.pow(1 - t, 1.3);
    sz[i] = 0.9 + u.grow[i] * Math.sqrt(t);
  }
  dust.visible = any;
  if (!any) return;
  dust.material.uniforms.scale.value = renderer.domElement.height / (2 * Math.tan(camera.fov * Math.PI / 360));
  dust.geometry.attributes.position.needsUpdate = true;
  dust.geometry.attributes.alpha.needsUpdate = true;
  dust.geometry.attributes.size.needsUpdate = true;
}
buildDust();

const QUALI_TIME = 300; // qualifying session length in seconds (F1-style clock)

// the circuit, its light and its scenery (a session or a replay)
function openTrack() {
  G.track = new TrackData(G.trackDef);
  G.track.computeDrsZones(G.trackDef.drs || 2);
  applyTheme(G.trackDef.theme);
  setupEnvironment(G.trackDef.theme);
  G.trackGroup = buildTrackScene(G.track, scene, G.trackDef.theme);
}

function startSession() {
  if (G.tt && !(G.mode === 'practice' && !G.weekend && !G.seasonActive)) G.tt = null;      // (a Time Trial is a practice session with its own rules)
  if (G.scn && (G.tt || G.weekend || G.seasonActive || G.mode !== (G.scn.race ? 'race' : 'practice'))) scnDrop();      // (a scenario is a race, or a few laps alone, set up from its definition)
  document.body.classList.toggle('tt', !!G.tt); document.body.classList.toggle('scn', !!G.scn); ttLabels();
  teardownSession();
  applyRacePrefs();   // the saved settings — restoreRace() overrides for a resumed race
  // (2.2) the AI's dice for this session; ?aiseed=123 replays the same ones
  if (typeof aiSetRaceSeed === 'function') {
    const forced = /[?&]aiseed=(\d+)/.exec(location.search || '');
    G.aiSeed = aiSetRaceSeed(forced ? +forced[1] : Math.floor(Math.random() * 4294967295) + 1);
  }
  G.champNews = null;
  showScreen(null);
  hud.classList.add('active');
  banner.style.display = 'none';
  lightsEl.style.display = 'none';

  openTrack();
  drawMinimapBase(G.track, $('minimap-canvas'));

  G.simTime = 0;
  G.raceStarted = false;
  G.playerDrsState = 0;
  G.drsInfo = '';
  G.countdown = null;
  G.intro = null; { const ri = document.getElementById('race-intro'); if (ri) ri.classList.add('hidden'); document.body.classList.remove('intro'); }
  G.firstFinish = null; G.winnerId = null; G._provCls = null; G._provT = 0;
  G.endedRace = false;
  G.bestCheckpoints = null;
  G.curCheckpoints = [];
  G.msgTimer = 0;
  // reset sector benchmarks for a fresh session
  G.sectorSB = [null,null,null];
  G.sectorPB = [null,null,null];
  G.pbLapSectors = [null,null,null];
  G.curSectors = [null,null,null];
  G.curSectorCls = [null,null,null];
  G.curSec = 0;
  G.sectorEntryTime = 0;
  G.sectorHold = 0;
  ['sec0','sec1','sec2'].forEach((id,i) => { $(id).textContent = 'S'+(i+1)+' --.-'; $(id).className='sec'; });
  // clear the timing HUD so a previous track's times don't linger
  $('cur-time').textContent = '--:--.---';
  $('last-time').textContent = '--:--.---';
  $('best-time').textContent = '--:--.---';
  $('delta-time').textContent = '--';
  $('delta-time').className = 't-val';
  // reset stewards for a fresh session
  G.penalties = {};
  G.penServed = {};
  G.yellows = [];
  G.penaltyFlash = {};
  G.raceFL = null;
  G.refCheckpoints = null;
  G.refTime = null;
  if ($('stewards')) $('stewards').innerHTML = '';

  // remember whether a record already existed (so the banner means "beaten", not "first lap")
  G.hadRecord = loadRecords()[G.trackDef.id] != null;

  const me = G.tt ? G.tt.driver : playerDriver();

  // resuming a season race exactly where it was left
  const snap = G.pendingRaceSnap;
  G.pendingRaceSnap = null;
  if (HAS_COACH) COACH.start(G.track, G.trackDef.id, { partial: !!((snap || (G.scn && G.scn.def.start.kind !== 'grid')) && G.mode === 'race') });
  if (snap && G.mode === 'race') { restoreRace(snap); updateLapPanel(); AUDIO.musicDuck(true); lastT = performance.now(); return; }

  if (G.scn && G.scn.race) scnRace();
  else if (G.mode === 'race') {
    // Grand Prix race length follows the race-distance setting
    G.raceLaps = raceLapsFor(G.trackDef); // one shared distance for every race
    setTyreWearScale(tyreWearScaleFor(G.raceLaps));
    rollWeather();
    let roster;
    if (G.raceType === 'h2h') roster = [me, G.opponent];
    else if (G.weekend && G.gpGrid) {
      // grid set by qualifying result
      roster = G.gpGrid.map(id => DRIVERS.find(d => d.id === id));
    }
    else {
      roster = DRIVERS.slice();
      // qualifying-ish grid order by skill with randomness; player P3-ish for fun
      roster.sort((a,b) => (b.skill + Math.random()*0.06) - (a.skill + Math.random()*0.06));
    }
    roster = roster.map(d => (d.player ? me : d));
    roster.forEach((d, i) => {
      const car = makeCar(d, G.track);
      const slot = gridSlot(G.track, i);
      car.phys.placeAt(slot.x, slot.z, slot.angle);
      car.phys.lap = 0; // becomes 1 at start-line cross
      // race progress must reflect the grid slot, otherwise every car reads as
      // level with every other: the field would order randomly and each driver
      // would think a rival was right on its nose and lift off the line
      car.phys.totalDist = -(G.track.length - G.track.dist[slot.idx]);
      // AI starting compound: wet-weather tyres if the track's wet, else the
      // usual 40/40/20 soft/medium/hard slick strategy with a pit tyre differing
      if (!d.player) {
        // Start compound has to read the FORECAST, not the current wetness.
        // On a drying track wetness starts around 0.7 and falls to 0.08, so
        // reading the instant value put the whole grid on full wets for a race
        // that was slick-dry by lap five. Teams look at where it's going.
        // Start on what the track will be over the opening laps (projected with
        // the real weather model, same thresholds as the in-race pit check), so
        // nobody starts on the wrong tyre and pits en masse on lap 1.
        const cat = idealCategory(projectedWetness(2));
        const late = projectedWetness(Math.max(3, G.raceLaps * 0.6));
        if (cat === 2) { car.phys.setTyre('wet'); car.pitCompound = 'inter'; }
        else if (cat === 1) { car.phys.setTyre('inter'); car.pitCompound = idealCategory(late) === 2 ? 'wet' : 'medium'; }
        else {
          const r = Math.random();
          // BUILD 114: the pit wall's character — aggressive teams like softs
          const ag = typeof teamAggr === 'function' ? teamAggr(d.team) : 0.5;
          const pS = 0.25 + 0.3 * ag;
          let start = r < pS ? 'soft' : r < pS + 0.42 ? 'medium' : 'hard';
          // BUILD 134: no mandatory stop (20 laps or fewer): start on whatever
          // is quickest over this distance without stopping. A near-tie goes
          // to the team's character (aggressive pit walls take the softer).
          if (!(G.raceLaps > 20)) { const sh = shortRaceStart(); start = sh.alt && ag > 0.5 ? sh.alt : sh.best; }
          car.phys.setTyre(start);
          const others = ['soft','medium','hard'].filter(n => n !== start);
          car.pitCompound = others[Math.floor(Math.random()*others.length)];
          car._dryMask = dryBit(start);
          // BUILD 131: plan the race — how many stops, when, on what — from
          // how the tyres really wear over THIS distance, with the team's
          // character on top (aggressive pit walls stop a lap or two earlier)
          if (G.raceLaps > 20) aiPlanStops(car, ag, 2.5);
        }
      }
      G.cars.push(car);
      if (d.player) G.player = car;
    });
    setupRival();
    // countdown is created once the player confirms a tyre choice
    showTyrePicker();
  } else {
    // practice / qualify: player alone
    setTyreWearScale(1);
    if (G.tt) ttWeather(); else if (G.scn) scnWeather(G.scn.def); else rollWeather();
    const car = makeCar(me, G.track);
    const slot = gridSlot(G.track, 0);
    car.phys.placeAt(slot.x, slot.z, slot.angle);
    G.cars.push(car);
    G.player = car;
    car._outOfGrid = true;               // the run to the line isn't a timed lap (BUILD 144)
    if (G.tt) ttBegin();
    else if (G.scn) scnLaps();
    else if (G.mode === 'qualify') {
      startQualiSim();
      G.qualiTime = QUALI_TIME;
      G.qualiFlag = false;
      G.qualiLapsDone = 0;
      // green flag waits for the tyre choice
      showTyrePicker();
    } else {
      // practice runs on the current conditions; hand the player sensible tyres
      const wet = G.weather.wetness;
      if (idealCategory(wet) > 0) car.phys.setTyre(compoundForCategory(idealCategory(wet)));
      spawnPracticeTraffic(wet);
      G.raceStarted = true;
      G.state = 'driving';
      const wx = G.weather.forecast !== 'DRY' ? ' · ' + G.weather.forecast : '';
      showBanner((G.weekend ? 'FREE PRACTICE — ' : 'PRACTICE — ') + G.trackDef.name.toUpperCase() + wx, 3);
    }
  }
  applyWeatherVisuals();
  updateLapPanel();
  // racing line assist (racingline.js), painted for the conditions right now
  if (typeof racingLineBuild === 'function') { RL.prof = null; racingLineBuild(G.track, G.trackGroup, (G.assists && G.assists.line) || 'off'); }
  // build every shader now, while the session loads, instead of the first time
  // each thing comes into view (those were the stutters early in a lap)
  try { renderer.compile(scene, camera); } catch (e) { /* stub renderer in tests */ }
  AUDIO.musicDuck(true);
  lastT = performance.now();
}

// Practice traffic: a handful of AI cars already on the move, spread around
// the lap, so there are other cars on track to judge speed and scale against
// (practice used to be the player alone). They lap at their normal pace with
// fresh-ish tyres, stay out of the pits, and never affect any timing.
const PRACTICE_TRAFFIC = 7;
function spawnPracticeTraffic(wet) {
  const t = G.track, N = t.n;
  const pool = DRIVERS.filter(d => !d.player).sort(() => Math.random() - 0.5).slice(0, PRACTICE_TRAFFIC);
  const comp = idealCategory(wet) > 0 ? compoundForCategory(idealCategory(wet)) : ['soft', 'medium', 'hard'];
  pool.forEach((d, k) => {
    const car = makeCar(d, t);
    // spread from ~15% to ~88% of the lap so nobody starts on top of the player
    const idx = Math.floor(N * (0.15 + 0.73 * k / Math.max(1, PRACTICE_TRAFFIC - 1))) % N;
    const lat = ((k % 3) - 1) * 1.2;
    const pos = t.posAt(idx, lat);
    car.phys.placeAt(pos.x, pos.z, Math.atan2(t.tx[idx], t.tz[idx]));
    car.phys.trackIdx = idx; car.phys.lapDist = t.dist[idx];
    car.phys.totalDist = t.dist[idx]; car.phys._lastCrossDist = t.dist[idx];
    car.phys.lap = 1;
    car.phys.speed = 35;
    car.phys.setTyre(Array.isArray(comp) ? comp[k % 3] : comp);
    car.practice = true;
    if (car.ai) { car.ai.laneBlend = 1; car.ai.launchT = 0; car.ai.gridLane = null; }
    G.cars.push(car);
  });
}

// Qualifying times are DRIVEN, not estimated. BUILD 117: and they're driven
// LIVE, on the session clock, in whatever the weather is doing at that moment.
// Every AI car leaves the garage at its own time — straight away when rain is
// forecast, later on a drying track — does an out-lap, then flying laps until
// the chequered flag, keeping its best. (They used to all be driven in the
// first seconds of the session, in the dry, so rain arriving on your first
// lap always left you last.)
function qualiTyreNow() {
  const wet = typeof TRACK_WETNESS !== 'undefined' ? TRACK_WETNESS : 0;
  return compoundForCategory(idealCategory(wet), 'soft');
}
function startQualiSim() {
  G.qualiAITimes = simulateQualiTimes();          // estimates (only used if a car never sets a time)
  const w = G.weather, T = QUALI_TIME;
  const rush = w.scenario === 'incoming';          // rain on the way: everyone out at once
  const late = w.scenario === 'drying';            // drying: the end of the session is quickest
  const runs = [];
  for (const q of G.qualiAITimes) {
    q.est = q.time; q.driven = false; q.tyre = qualiTyreNow();
    const start = rush ? Math.random() * 0.06 * T
                : late ? (0.25 + Math.random() * 0.25) * T
                : Math.random() * 0.3 * T;
    runs.push({ q, start, state: 'wait' });
  }
  G.qualiSim = { runs, done: false, flagAt: T };
}
function qualiRunSpawn(run) {
  const t = G.track, q = run.q;
  const c = new CarPhysics(t);
  // the same start you get: rolling up to the line from just behind it, so
  // the first lap is already timed (you have no out-lap either)
  const k0 = t.idxAtDist((t.length - 60) % t.length), p = t.posAt(k0, 0);
  c.placeAt(p.x, p.z, Math.atan2(t.tx[k0], t.tz[k0]));
  c.speed = 12;
  run.tyre = qualiTyreNow();
  c.setTyre(run.tyre); c.tyreTemp = 0.72;          // tyre blankets
  const perf = aiPerf(q.driver);
  c.gripBonus = perf.gripBonus;
  const ai = new AIDriver(c, t, q.driver);
  ai.diff = G.difficulty; ai.buildCornerSpeeds(); ai.laneBlend = 1;
  ai.setSkill(Object.assign({}, perf.skill, { mistake: 0 }));
  Object.assign(run, { c, ai, T: 0, t0: null, sec: null, splits: null, state: 'run' });
}
// one physics step of one run; returns true when it finished a timed lap
function qualiRunStep(run, dt, now) {
  const t = G.track, c = run.c;
  c.step(dt, run.ai.compute(dt, [c]));
  run.T += dt;
  if (run.t0 != null) {                           // sector splits on the flying lap
    const f = c.lapDist / t.length, sec = f < 1/3 ? 0 : f < 2/3 ? 1 : 2;
    if (run.sec == null) run.sec = 0;
    if (sec === run.sec + 1) { (run.splits = run.splits || []).push(run.T); run.sec = sec; }
  }
  if (c.crossedLine) {
    if (run.t0 != null) {
      if (run.splits && run.splits.length === 2) {
        const sp = [run.splits[0] - run.t0, run.splits[1] - run.splits[0], run.T - run.splits[1]];
        sp.forEach((x, i) => addAISector(i, x));
      }
      // a little lap-to-lap variability, more for the less consistent drivers
      const lap = (run.T - run.t0) * (1 + Math.random() * (0.006 - run.q.driver.skill * 0.004));
      if (!run.q.driven || lap < run.q.time) { run.q.time = lap; run.q.tyre = run.tyre; }
      run.q.driven = true;
      if (run.oneLap) { run.state = 'done'; return true; }
    }
    // the next lap is timed only if it starts before the chequered flag; and
    // a car on the wrong tyres for the conditions now pits and ends its run
    const wrong = wantedCategory(tyreCategory(c.compound), typeof TRACK_WETNESS !== 'undefined' ? TRACK_WETNESS : 0) !== tyreCategory(c.compound);
    if (now >= G.qualiSim.flagAt || wrong) {
      run.state = 'done';
      // time for another go on the right tyres?
      if (wrong && now + 25 + 2 * (run.q.est || 100) < G.qualiSim.flagAt + (run.q.est || 100) * 0.9)
        G.qualiSim.runs.push({ q: run.q, start: now + 25, state: 'wait' });
      return true;
    }
    run.t0 = run.T; run.sec = 0; run.splits = null;
  }
  if (run.T > 1200) run.state = 'done';             // never hang
  return false;
}
// every sim step of the session: the AI cars on track drive alongside you
function qualiSimStep(dt) {
  const S = G.qualiSim;
  if (!S || S.done || !G.raceStarted) return;
  const now = QUALI_TIME - G.qualiTime;            // session clock
  let active = 0;
  for (const run of S.runs) {
    if (run.state === 'wait' && now >= run.start && now < S.flagAt) qualiRunSpawn(run);
    if (run.state === 'run') { qualiRunStep(run, dt, now); active++; }
  }
}
// The session's over: laps already under way are completed (in the conditions
// right now); cars that never set a time get a calibrated estimate.
// fast (skipped / ended early): only calibrate, don't drive anything long.
function finishQualiSim(fast) {
  const S = G.qualiSim;
  if (!S || S.done || !G.qualiAITimes) return;
  const now = Math.max(S.flagAt, QUALI_TIME - (G.qualiTime || 0));
  if (!fast) {
    for (const run of S.runs) {
      if (run.state !== 'run' || run.t0 == null) continue;
      let n = 0;
      while (run.state === 'run' && n++ < 120 * 300) { if (qualiRunStep(run, FIXED, now)) break; }
    }
  }
  const rows = G.qualiAITimes;
  let need = rows.filter(q => !q.driven);
  if (need.length) {
    // calibrate the estimates on cars driven now (up to 3), or on what's been set
    let ratio = 0, k = 0;
    for (const q of rows) if (q.driven && q.est) { ratio += q.time / q.est; k++; }
    if (!k) {
      for (const q of need.slice(0, 3)) {
        const run = { q, state: 'wait', oneLap: true };     // one timed lap, then stop
        qualiRunSpawn(run);
        let n = 0;
        while (run.state === 'run' && n++ < 120 * 400) qualiRunStep(run, FIXED, 0);
        if (q.driven && q.est) { ratio += q.time / q.est; k++; }
      }
      need = rows.filter(q => !q.driven);
    }
    ratio = k ? ratio / k : 1;
    for (const q of need) { q.time = q.est * ratio; q.driven = true; }
  }
  for (const run of S.runs) if (run.state === 'run') run.state = 'done';
  S.done = true;
}

// simulate AI qualifying lap times via point-mass over corner speeds
function simulateQualiTimes() {
  const t = G.track;
  if (!t._cornerSpeed) {
    const cs = new Float32Array(t.n);
    for (let i=0;i<t.n;i++) {
      const c = Math.abs(t.curv[i]);
      if (c < 1e-4) { cs[i] = 999; continue; }
      const vCap = Math.sqrt(52 / c);
      const vMech = c > 0.0075 ? Math.sqrt(25.5 / (c - 0.0066)) : Infinity;
      cs[i] = Math.min(vCap, vMech);
    }
    t._cornerSpeed = cs;
  }
  const cs = t._cornerSpeed;
  function lapTime(paceMul) {
    // forward pass with accel limit, backward pass with braking limit
    const n = t.n;
    const v = new Float32Array(n);
    for (let i=0;i<n;i++) v[i] = Math.min(94, cs[i]*paceMul);
    for (let pass=0;pass<2;pass++) {
      for (let i=0;i<n*2;i++) {
        const a=i%n, b=(i+1)%n;
        const ds = t.length/n;
        const vmax = Math.sqrt(v[a]*v[a] + 2*11*ds);
        if (v[b] > vmax) v[b] = vmax;
      }
      for (let i=n*2;i>0;i--) {
        const a=i%n, b=(i-1+n)%n;
        const ds = t.length/n;
        const vmax = Math.sqrt(v[a]*v[a] + 2*26*ds);
        if (v[b] > vmax) v[b] = vmax;
      }
    }
    let time = 0;
    for (let i=0;i<n;i++) time += (t.length/n) / Math.max(v[i], 5);
    return time * 1.075; // calibration vs real driven laps
  }
  // everyone runs the quickest compound the conditions allow, as in real quali
  const wet = G.weather ? G.weather.wetness : 0;
  const qTyre = compoundForCategory(idealCategory(wet), 'soft');
  const base = lapTime(1);
  return DRIVERS.filter(d=>!d.player).map(d => {
    // same performance model the race AI uses, so the grid you qualify against
    // matches the cars you then race — plus a little driver variability
    // BUILD 107: the same model as the race AI — the car's grip (same as
    // yours) and how well this driver drives it (lap-time gap to perfect)
    const perf = aiPerf(d);
    const rel = (1 + perf.gap / 100) / Math.sqrt(perf.gripBonus);
    return { driver: d, tyre: qTyre, time: base * rel * (1 + Math.random()*0.004) };
  });
}

// ---------- tyre picker (before qualifying / race sessions) ----------
const tyrePicker = $('tyre-picker');
let tpStart = 'medium', tpPit = 'hard';

let tpPit2 = 'soft', tpStops = 1, tpMode = 'session';

// how many stops the recommendation works out to at the chosen race distance
function recommendedStops() {
  const full = G.trackDef.fullLaps || 60;
  const rec = G.trackDef.recStops || 1;
  const frac = G.raceLaps / full;
  if (G.raceLaps <= 20) return 0;          // short races: no mandatory stop
  return Math.max(1, Math.round(rec * Math.min(1, frac + 0.25)));
}

// FIA two-compound rule: only a dry RACE over 20 laps forces the first stop to
// change compound. In qualifying, practice and wet races you may refit the same.
function mustDifferNow() {
  return tpMode === 'session' && G.mode === 'race' && G.raceLaps > 20
    && !(G.weather && G.weather.wetness > WET_INTER);
}

function refreshTyrePicker() {
  document.querySelectorAll('#tp-start-row .tyre-btn').forEach(b =>
    b.classList.toggle('selected', b.dataset.tyre === tpStart));
  const mustDiffer = mustDifferNow();
  document.querySelectorAll('#tp-pit-row .tyre-btn').forEach(b => {
    b.disabled = mustDiffer && b.dataset.tyre === tpStart;
    b.classList.toggle('selected', b.dataset.tyre === tpPit);
  });
  document.querySelectorAll('#tp-pit2-row .tyre-btn').forEach(b => {
    b.disabled = false;
    b.classList.toggle('selected', b.dataset.tyre === tpPit2);
  });
  document.querySelectorAll('#tp-strat-row [data-stops]').forEach(b =>
    b.classList.toggle('selected', +b.dataset.stops === tpStops));
  // reveal only the compound rows the chosen strategy needs
  const race = tpMode === 'session' && G.mode === 'race';
  const showPit1 = race && tpStops >= 1;             // (qualifying has no planned stop: box, and you get the same tyre fresh, or pick another with 1-5)
  const showPit2 = race && tpStops >= 2;
  $('tp-pit-label').classList.toggle('hidden', !showPit1);
  $('tp-pit-row').classList.toggle('hidden', !showPit1);
  $('tp-pit2-label').classList.toggle('hidden', !showPit2);
  $('tp-pit2-row').classList.toggle('hidden', !showPit2);
}
// before a race: who starts where, two by two, with you picked out
function gridList(race) {
  const el = $('tp-grid'); if (!el) return;
  const cars = race && G.cars && G.cars.length > 2 ? G.cars.slice().sort((a, b) => (b.phys.totalDist || 0) - (a.phys.totalDist || 0)) : null;
  el.classList.toggle('hidden', !cars); if (!cars) { el.innerHTML = ''; return; }
  const at = cars.indexOf(G.player) + 1;
  el.innerHTML = '<p>You start P' + at + ' of ' + cars.length + '</p><ol>' + cars.map((c, i) => '<li class="' + (c === G.player ? 'me' : '') + '"><b>' + (i + 1) + '</b><i style="background:' + hexOf(TEAMS[c.driver.team].color) + '"></i>' + psEsc(tagOf(c.driver.id)) + '</li>').join('') + '</ol>';
}
const TYRE_ORDER = ['soft','medium','hard','inter','wet'];
document.querySelectorAll('#tp-start-row .tyre-btn').forEach(b => {
  b.addEventListener('click', () => {
    tpStart = b.dataset.tyre;
    if (mustDifferNow() && tpPit === tpStart) tpPit = TYRE_ORDER.find(n => n !== tpStart);
    refreshTyrePicker();
  });
});
document.querySelectorAll('#tp-pit-row .tyre-btn').forEach(b => {
  b.addEventListener('click', () => {
    if (mustDifferNow() && b.dataset.tyre === tpStart) return;
    tpPit = b.dataset.tyre;
    refreshTyrePicker();
  });
});

// mode 'session' = before qualifying/race; 'pit' = mid-session stop (practice)
function showTyrePicker(mode) {
  tpMode = mode || 'session';
  const wet = G.weather && G.weather.wetness > WET_INTER;
  // Inters/wets for the STOPS whenever rain is in play today (forecast
  // incoming, drying, drizzle, steady) — you used to only see them if the
  // track was already wet, so "rain expected ~lap 13" left no way to plan for
  // it. For the START they show only if the opening laps will be wet.
  const sc = G.weather ? G.weather.scenario : 'dry';
  const rainInPlay = wet || ['incoming', 'drying', 'drizzle', 'steady'].includes(sc);
  const wetStart = wet || (typeof projectedWetness === 'function' && projectedWetness(2) > WET_INTER);
  document.querySelectorAll('#tp-start-row .tyre-btn.wet-tyre').forEach(b => b.classList.toggle('hidden', !wetStart));
  document.querySelectorAll('#tp-pit-row .tyre-btn.wet-tyre, #tp-pit2-row .tyre-btn.wet-tyre')
    .forEach(b => b.classList.toggle('hidden', !rainInPlay));
  const isWetC = n => n === 'inter' || n === 'wet';
  if (wet) tpStart = G.weather.wetness > WET_FULL ? 'wet' : 'inter';
  else if (isWetC(tpStart)) tpStart = 'medium';
  // never leave a selection pointing at a compound whose button is hidden —
  // that's how a wet session's choice leaked into the next dry one
  if (!wet && !rainInPlay) {
    if (isWetC(tpPit)) tpPit = 'hard';
    if (isWetC(tpPit2)) tpPit2 = 'soft';
  } else if (!wet) {
    // dry now, rain in play: keep any wet choice the player made for a stop
  } else if (!isWetC(tpPit)) {
    tpPit = tpStart;              // sensible wet default: another set of the same
  }

  const race = tpMode === 'session' && G.mode === 'race';
  // strategy step comes first in a race, with a per-track recommendation
  if (race) {
    const rec = recommendedStops();
    tpStops = rec;
    // BUILD 134: short dry race — pre-select the quickest tyre for the distance
    let bestStart = '';
    if (!(G.raceLaps > 20) && !wetStart && typeof shortRaceStart === 'function') {
      const b = shortRaceStart().best; tpStart = b; bestStart = ' · BEST START: ' + b.toUpperCase();
    }
    $('tp-rec').textContent = 'RECOMMENDED HERE: ' + (rec === 0 ? 'NO STOP' : rec + (rec > 1 ? ' STOPS' : ' STOP')) + bestStart
      + (sc === 'incoming' && !wet ? ' · RAIN DUE ~LAP ' + G.weather.arriveLap + ' — PLAN INTERS/WETS FOR A STOP' : '')
      + (sc === 'drying' && wet ? ' · TRACK DRYING — PLAN SLICKS FOR A STOP' : '');
    document.querySelector('#tp-strat-row [data-stops="0"]').classList.toggle('hidden', G.raceLaps > 20);
  }
  $('tp-strat-label').classList.toggle('hidden', !race);
  $('tp-strat-row').classList.toggle('hidden', !race);
  $('tp-rec').classList.toggle('hidden', !race);

  $('tp-title-text').textContent = tpMode === 'pit' ? 'Pit stop: choose a tyre' : race ? 'Starting grid' : 'Choose your tyres';
  gridList(race);
  $('tp-confirm').textContent = tpMode === 'pit' ? 'Call the stop' : race ? 'To the grid' : 'Start qualifying';
  if (tpMode === 'pit') $('tp-start-label').textContent = 'Tyre to fit';
  else $('tp-start-label').textContent = race ? 'Starting tyre' : 'Tyre';

  const mustDiffer = race && G.raceLaps > 20 && !wet;
  if (mustDiffer && tpPit === tpStart) tpPit = TYRE_ORDER.find(n => n !== tpStart);
  const wxEl = $('tp-weather');
  if (wxEl) { wxEl.textContent = 'FORECAST: ' + (G.weather ? G.weather.forecast : 'DRY'); wxEl.style.color = wet ? '#6fb0ff' : '#7d8db0'; }
  refreshTyrePicker();
  tyrePicker.classList.remove('hidden');
  G.state = 'tyrepick';
  document.body.classList.toggle('picking', tpMode === 'session');     // the HUD still holds the last session's numbers
  { const h = $('tp-title-text'); h.tabIndex = -1; try { h.focus({ preventScroll: true }); } catch (e) {} }
}

document.querySelectorAll('#tp-strat-row [data-stops]').forEach(b => {
  b.addEventListener('click', () => { tpStops = +b.dataset.stops; refreshTyrePicker(); });
});
document.querySelectorAll('#tp-pit2-row .tyre-btn').forEach(b => {
  b.addEventListener('click', () => { tpPit2 = b.dataset.tyre; refreshTyrePicker(); });
});

$('tp-confirm').addEventListener('click', () => {
  if (G.state !== 'tyrepick' || !G.player) return;
  tyrePicker.classList.add('hidden'); document.body.classList.remove('picking');
  const c = G.player;

  if (tpMode === 'pit') {
    // mid-session stop: fit this compound at the next box
    c.pitPlan = [tpStart];
    const nextLap = armPit(c);
    c.boxCall = tpStart;              // still changeable with 1-5
    c.boxPanelUntil = -1;             // already picked: no panel over the track
    showBanner(nextLap ? 'BOX NEXT LAP' : 'BOX THIS LAP', 1.8, '#ffd12e');
    G.state = 'driving';
    lastT = performance.now();
    return;
  }

  c.phys.setTyre(tpStart);
  // planned stops, in order — the pit machine works through this list
  c.pitPlan = G.mode === 'race'
    ? [tpPit, tpPit2].slice(0, tpStops)
    : [tpStart];                     // qualifying: a fresh set of the same
  c.pitCompound = c.pitPlan[0] || null;
  G.plannedStops = G.mode === 'race' ? tpStops : 0;
  if (G.mode === 'race') {
    startRaceIntro();                // BUILD 136: flyover + grid, then the lights
    // (BUILD 132) the title can be settled today
    if (G.seasonActive && G.seasonData) {
      const pv = clinchPreview(G.seasonData);
      if (pv.length) {
        showBanner(pv[0].text.toUpperCase(), 3.2, '#e8b64c');
        const mine = pv.find(l => l.me);
        if (mine && AUDIO.radioLine) AUDIO.radioLine(mine.kind === 'decider' ? 'title_decider' : 'can_clinch',
          mine.kind === 'decider' ? 'Final race, title decider. Everything on the line.' : 'You can win the title this weekend. Keep it clean.');
      }
    }
  } else {
    G.raceStarted = true;
    showBanner('QUALIFYING — ' + Math.floor(QUALI_TIME/60) + ' MINUTES ON THE CLOCK', 3);
  }
  G.state = 'driving';
  lastT = performance.now();
});

// ---------- banner ----------
// BUILD 126: on-screen messages. The big centre banner sat right over the
// track and fired again and again in a fight (flags, limits, radio, penalties).
// Now only the big moments get it (lights out, the flag, the result, a red
// flag, a session starting); everything else is a small line in the race
// feed, out of the line of sight, two at a time, never repeated within a few
// seconds.
const BIG_BANNER = /^(LIGHTS OUT|CHEQUERED FLAG|FINAL LAP|RACE OVER|DISQUALIFIED|QUALIFYING —|PRACTICE —|FREE PRACTICE —|QUALIFIED P|QUALIFYING SKIPPED|SESSION ENDED|RED FLAG|RESUMING|STANDING RESTART)|WINS THE RACE$|^NEW (TRACK RECORD|BEST LAP)/;
function showBanner(text, secs, color, big) {
  text = ownTag(text);
  if (!big && !BIG_BANNER.test(text) && G.state === 'driving') { feedMsg(text, color, secs); return; }
  banner.textContent = text;
  banner.style.color = color || '#fff';
  banner.style.display = 'block';
  G.msgTimer = secs;
}
const FEED_MAX = 2, FEED_REPEAT_MS = 6000;
const feedSeen = new Map();
function feedMsg(text, color, secs, kind, tag) {
  const box = $('stewards');
  if (!box) return;
  const now = performance.now();
  // the same line again within a few seconds: just keep the one already up
  const last = feedSeen.get(text);
  if (last && now - last.t < FEED_REPEAT_MS && last.el && last.el.isConnected) { last.t = now; return; }
  const el = document.createElement('div');
  el.className = 'steward-msg feed' + (kind ? ' ' + kind : '');
  if (color) el.style.borderLeftColor = color;
  if (color && kind !== 'limits' && kind !== 'coll') el.style.color = color;
  el.textContent = text;
  if (tag) { const b = document.createElement('b'); b.className = 'rtag'; b.textContent = tag; el.insertBefore(b, el.firstChild); }
  box.appendChild(el);
  while (box.children.length > FEED_MAX) box.removeChild(box.firstChild);
  feedSeen.set(text, { t: now, el });
  if (feedSeen.size > 40) feedSeen.clear();
  const ms = Math.max(2200, Math.min(tag ? 7000 : 4200, (secs || 2.5) * 1000));
  setTimeout(() => { el.style.opacity = '0'; setTimeout(() => el.remove(), 600); }, ms);
}

// ---------- timing ----------
function fmtTime(s) {
  if (s == null || !isFinite(s)) return '--:--.---';
  const m = Math.floor(s/60);
  const sec = s - m*60;
  return m + ':' + sec.toFixed(3).padStart(6,'0');
}

// Race fastest lap: any car (AI or player) that betters it triggers the purple
// banner and takes the FL marker in the timing tower.
function noteRaceLap(car, lapTime) {
  if (G.mode !== 'race' || !(lapTime > 15)) return;
  // recent race pace (for "End race now" projections)
  (car._recent = car._recent || []).push(lapTime); if (car._recent.length > 3) car._recent.shift();
  const fl = G.raceFL;
  if (!fl || lapTime < fl.time - 1e-6) {
    G.raceFL = { time: lapTime, id: car.driver.id };
    // don't fanfare the very first lap of the race (everyone's is a "record")
    if (fl) {
      showBanner('FASTEST LAP  ·  ' + car.driver.id + '  ' + fmtTime(lapTime), 2.6, '#a640ff');
    }
  }
}

function onPlayerLapComplete() {
  const p = G.player;
  // BUILD 144: the first time over the line — off the grid, or from the start
  // of a practice / qualifying run — isn't a lap. Sit on the grid for 20 s and
  // that wait used to go down as a 20 s best lap, last sector and track record.
  // Time Trial from a standing start: the clock has been running since the lights, this is only the line going by
  if (G.tt && G.tt.launch) { G.tt.launch = false; G.curCheckpoints = []; if (HAS_COACH) COACH.lap({ outLap: true, time: 0 }); return; }
  const outLap = !!p._outOfGrid;
  p._outOfGrid = false;
  if (G.tt && !outLap) ttClose();
  if (G.scn && G.scn.judge && !outLap && !G.scn.judge.close().ok) p.lapInvalid = true;
  const lapTime = outLap ? 0 : G.simTime - p.curLapStart;
  // close out sector 3 (from last sector boundary to the line)
  if (!outLap) finishSector(2, G.simTime - G.sectorEntryTime);
  p.curLapStart = G.simTime;
  // a track-limits deletion voids this lap for best-time purposes
  const invalid = p.lapInvalid;
  p.lapInvalid = false;
  // keep a pace reference even from deleted laps, so the delta still works
  // on the next lap (a deletion voids the TIME, not your reference pace)
  if (lapTime > 15 && (G.refTime == null || lapTime < G.refTime)) {
    G.refTime = lapTime;
    G.refCheckpoints = G.curCheckpoints.slice();
  }
  if (lapTime > 15 && invalid) {
    $('last-time').textContent = fmtTime(lapTime) + ' ✗';
  } else if (lapTime > 15) { // sanity: ignore instant re-crossings
    p.lapTimes.push(lapTime);
    $('last-time').textContent = fmtTime(lapTime);
    noteRaceLap(p, lapTime);
    if (!p.bestLap || lapTime < p.bestLap) {
      p.bestLap = lapTime;
      p.bestLapTyre = p.phys.compound; // tyre the best lap was set on
      $('best-time').textContent = fmtTime(lapTime);
      G.bestCheckpoints = G.curCheckpoints.slice();
      G.pbLapSectors = G.curSectors.slice(); // this lap's sectors become the green benchmark
      const newRecord = !G.tt && !G.scn && saveRecord(G.trackDef.id, lapTime);      // (Time Trial has its own book: fresh tyres every lap)
      if (G.tt) { /* (it says it its own way: ttLap) */ }
      else if (newRecord && G.hadRecord) showBanner('NEW TRACK RECORD  ' + fmtTime(lapTime), 2.6, '#ffd12e');
      else if (p.lapTimes.length > 1) showBanner('NEW BEST LAP  ' + fmtTime(lapTime), 2.2, '#a640ff');
    }
    const d = p.bestLap ? lapTime - p.bestLap : 0;
    const el = $('delta-time');
    el.textContent = (d >= 0 ? '+' : '') + d.toFixed(3);
    el.className = 't-val ' + (d <= 0 ? 'delta-neg' : 'delta-pos');
  }
  if (HAS_COACH) coachLap(p, lapTime, outLap, invalid);
  if (G.tt) ttLap(lapTime, outLap, invalid);
  if (G.scn) scnLap(lapTime, outLap, invalid);
  G.curCheckpoints = [];
  // start a fresh lap of sectors and start timing again. BUILD 121: the bars
  // of the lap just completed (S3's colour included) stay up for 4 s before
  // they blank — S3 used to vanish the instant it was set.
  G.curSectors = [null,null,null];
  G.curSectorCls = [null,null,null];
  G.curSec = 0;
  G.sectorEntryTime = G.simTime;
  G.sectorHold = outLap ? 0 : G.simTime + SECTOR_HOLD_S;
  if (outLap && typeof clearSectorBars === 'function') clearSectorBars();

  // qualifying runs on the clock: every crossing counts as a lap (valid or
  // deleted). The session ends once the chequered flag is out and you've
  // completed the lap you were on.
  if (G.mode === 'qualify') {
    if (!outLap) G.qualiLapsDone++;       // (the run from the grid to the line isn't a lap)
    if (G.qualiFlag) endQualify();
  }
  // season races checkpoint once per lap, so quitting costs at most this lap
  if (G.seasonActive && G.mode === 'race' && !p.finished) saveRaceSnapshot();
}

// record a completed sector and colour it (purple/green/yellow)
function finishSector(i, ts) {
  if (!(ts > 3)) return; // ignore bogus splits
  G.curSectors[i] = ts;
  let cls;
  // purple = fastest of ANYONE this session (G.sectorSB holds the overall
  // best, fed by every AI car too); green = your own personal best; yellow =
  // slower than both. (It used to compare only against your own times, so
  // your first decent sector always went purple.)
  if (!G.sectorPB) G.sectorPB = [null,null,null];
  const pbBefore = G.sectorPB[i];
  if (pbBefore == null || ts < pbBefore) G.sectorPB[i] = ts;
  if (G.sectorSB[i] == null || ts < G.sectorSB[i]) { G.sectorSB[i] = ts; cls = 'sb'; }
  else if (pbBefore == null || ts < pbBefore) cls = 'pb';
  else cls = 'slow';
  if (!G.curSectorCls) G.curSectorCls = [null,null,null];
  G.curSectorCls[i] = cls;
  const el = $('sec'+i);
  el.textContent = 'S'+(i+1)+' '+ts.toFixed(1);
  el.className = 'sec ' + cls;
}

// AI cars' sector splits feed the session-best (purple) benchmark. Splits
// that touch the pit lane or the standing start don't count.
function trackAISectors(c) {
  const p = c.phys, frac = p.lapDist / G.track.length;
  const sec = frac < 1/3 ? 0 : frac < 2/3 ? 1 : 2;
  if (c._sec == null) { c._sec = sec; c._secT = null; c._secDirty = true; return; }
  if (c.pitState || p.inPit) c._secDirty = true;
  if (sec !== c._sec) {
    const done = c._sec, wrapped = done === 2 && sec === 0, fwd = sec === done + 1 || wrapped;
    if (fwd && c._secT != null && !c._secDirty) addAISector(done, G.simTime - c._secT);
    c._sec = sec; c._secT = G.simTime; c._secDirty = !fwd || !!c.pitState;
  }
}
function addAISector(i, ts) {
  if (!(ts > 3)) return;
  if (G.sectorSB[i] == null || ts < G.sectorSB[i]) G.sectorSB[i] = ts;
}

// called each frame while driving: detect sector boundary crossings
function updateSectors() {
  const p = G.player.phys;
  const frac = p.lapDist / G.track.length;
  const sec = frac < 1/3 ? 0 : frac < 2/3 ? 1 : 2;
  if (sec === G.curSec + 1) { // forward into next sector (S1→S2 or S2→S3)
    finishSector(G.curSec, G.simTime - G.sectorEntryTime);
    G.curSec = sec;
    G.sectorEntryTime = G.simTime;
  }
  // the last lap's sectors are still on show: leave them until the hold ends
  if (G.sectorHold) {
    if (G.simTime < G.sectorHold && G.curSec === 0) return;
    G.sectorHold = 0;
    clearSectorBars();
  }
  // live running time in the sector you're currently in
  const el = $('sec' + G.curSec);
  if (el && G.curSectors[G.curSec] == null) {
    el.textContent = 'S' + (G.curSec+1) + ' ' + (G.simTime - G.sectorEntryTime).toFixed(1);
    el.className = 'sec live';
  }
  // S3→S1 wrap is handled by onPlayerLapComplete
}

const SECTOR_HOLD_S = 4;   // how long a finished lap's sectors stay on screen
// blank all three sector bars (start of a new lap)
function clearSectorBars() {
  ['sec0','sec1','sec2'].forEach((id,i) => {
    const el = $(id);
    if (el) { el.textContent = 'S'+(i+1)+' --.-'; el.className = 'sec'; }
  });
}

// live delta via checkpoint buckets.
// BUILD 106: 200 buckets (every 0.5% of the lap) and the reference is
// INTERPOLATED, so the delta is live — it updates continuously like the F1
// games' instead of jumping every ~2% and sitting stale in between.
const CP_N = 200;
let deltaPaintT = 0;
function refTimeAt(ref, frac) {
  // older references (saves from before BUILD 106) have 50 buckets
  const n = ref.length <= 51 ? 50 : CP_N;
  const x = frac * n, i0 = Math.floor(x);
  const r0 = ref[i0]; if (r0 == null) return null;
  let r1 = ref[i0 + 1];
  if (r1 == null) { for (let j = i0 + 2; j < Math.min(n, i0 + 6); j++) if (ref[j] != null) { r1 = r0 + (ref[j] - r0) / (j - i0); break; } }
  return r1 != null ? r0 + (r1 - r0) * (x - i0) : r0;
}
function recordCheckpoint() {
  const p = G.player.phys;
  const frac = p.lapDist / G.track.length;
  const bucket = Math.floor(frac * CP_N);
  const now = G.simTime - G.player.curLapStart;
  if (G.curCheckpoints[bucket] == null) G.curCheckpoints[bucket] = now;
  // prefer the best VALID lap; fall back to the fastest lap of any kind so a
  // deleted lap doesn't leave you with no delta reference
  const ref = G.tt ? (G.tt.launch ? null : G.tt.ref) : G.bestCheckpoints || G.refCheckpoints;
  if (!ref) return;
  if (G.simTime - deltaPaintT < 0.1 && G.simTime >= deltaPaintT) return;   // ~10 updates a second is plenty
  deltaPaintT = G.simTime;
  // a few seconds into a lap only: right after the line the old lap's
  // lap-time delta stays up (the F1-game convention)
  if (now < 3) return;
  const rt = refTimeAt(ref, frac);
  if (rt == null) return;
  const d = now - rt;
  const el = $('delta-time');
  el.textContent = (d >= 0 ? '+' : '') + d.toFixed(2);
  el.className = 't-val ' + (HAS_TRIAL ? TRIAL.deltaClass(d) : d <= 0 ? 'delta-neg' : 'delta-pos');
}

// ---------- driving coach (2.2: coach.js, coachui.js) ----------
// This is all main.js does for it: feed the car's numbers in each step, say
// when a lap is over (with the times worked out above) or can't be used, and
// open the screen. Test pages that don't load coach.js run without it.
const HAS_COACH = typeof COACH !== 'undefined' && typeof COACHUI !== 'undefined';
let coachTrafficT = 0, coachTraffic = false;
function coachStep(c) {
  const p = c.phys, t = G.track, k = p.trackIdx;
  if (c.pitState || p.inPit) COACH.spoil('pit');
  else if (p.dead || c.retired) COACH.spoil('wreck');
  else if (c._limitFlagged) COACH.spoil('limits');
  else if (G.mode === 'race' && typeof rcNeutral === 'function' && rcNeutral(G)) COACH.spoil('neutral');
  else if (G.autopilot) COACH.spoil('auto');
  // metres from the line, smooth between the track's 1.6 m samples
  const s = Math.max(0, t.dist[k] + (p.x - t.px[k]) * t.tx[k] + (p.z - t.pz[k]) * t.tz[k]);
  if (--coachTrafficT <= 0) {                     // a car within ~25 m ahead (checked 12 times a second)
    coachTrafficT = 10; coachTraffic = false;
    for (const o of G.cars) if (o !== c && !o.retired && !o.pitState) { const d = o.phys.lapDist - p.lapDist; if (d > 0 && d < 25) { coachTraffic = true; break; } }
  }
  let fl = 0;
  if (p.drsOpen) fl |= COACH.FLAG.DRS;
  if (p.tow > 0.25) fl |= COACH.FLAG.TOW;
  if (coachTraffic) fl |= COACH.FLAG.TRAFFIC;
  if (p.offTrack) fl |= COACH.FLAG.OFF;
  if (c._contactT != null && G.simTime - c._contactT < 1.5) fl |= COACH.FLAG.DISTURB;
  if (G.yellows) for (const y of G.yellows) if ((s >= y.a && s <= y.b) || (s + t.length >= y.a && s + t.length <= y.b)) fl |= COACH.FLAG.DISTURB;
  // how much of a perfect dry car's grip this one has right now (physics.js)
  const g = p.tyreMul * p.tempMul * (p.wetGripMul || 1) * effGripBonus(p.gripBonus) * (1 - Math.min(0.55, p.dmgWing * 0.30 + p.dmgFloor * 0.28)) * (1 - p.puncture * 0.45) * (1 - 0.04 * (p.flatSpot || 0));
  COACH.feed(G.simTime - c.curLapStart, s, p.speed, p.throttle, p.brake, p.steer, t.lateral(p.x, p.z, k), g, G.weather.wetness || 0, fl, p._latUse);
}
function coachLap(c, time, outLap, deleted) {
  const p = c.phys, a = playerAssists();
  const l = COACH.lap({ no: G.mode === 'race' ? p.lap - 1 : 0, time, sectors: G.curSectors, outLap, deleted, compound: p.compound, team: c.driver.team, mode: G.mode,
    aids: (a.abs ? 'A' : '') + (a.steer ? 'S' : '') + (G.assists.brakeAssist ? 'B' : ''), wear: p.tyreMul, temp: p.tyreTemp, at: Date.now() });
  if (l && G.assists.tips && !c.finished) COACHUI.tip(l, G.simTime);
}
function coachFrame(alpha) {
  COACHUI.tick(G.simTime);
  const c = G.player; if (!c) return;
  const v = c.view || c.phys;
  const tg = G.tt ? ttGhost(G.simTime - c.curLapStart - (1 - alpha) * FIXED) : null;
  COACHUI.ghost({ pose: tg, on: G.tt ? !!tg : !!G.assists.ghost && (G.mode === 'practice' || G.mode === 'qualify') && G.raceStarted && !c._outOfGrid && !c.pitState && !c.finished,
    scene, car: c.mesh, track: G.track, lapNo: c.phys.lap, t: G.simTime - c.curLapStart - (1 - alpha) * FIXED, compound: c.phys.compound, wet: G.weather.wetness || 0, x: v.x, z: v.z });
}
function openCoach(from) {
  if (!HAS_COACH) return;
  COACHUI.open(() => showScreen(from));
  $('co-sub').textContent = G.trackDef ? G.trackDef.name + ' · ' + G.trackDef.gp : '';
  showScreen('coach');
}

// ---------- session end ----------
// compact tyre dot for the live position tower
function tyreDot(compound) {
  const cw = COMPOUNDS[compound];
  if (!cw) return '';
  const col = '#' + cw.color.toString(16).padStart(6,'0');
  const ink = (compound === 'medium' || compound === 'hard') ? '#151515' : '#fff';
  return '<span class="p-tyre" style="background:'+col+';color:'+ink+'">'+cw.label+'</span>';
}

// small coloured compound badge for results tables
function tyreTag(compound) {
  const cw = COMPOUNDS[compound];
  if (!cw) return '';
  const col = '#' + cw.color.toString(16).padStart(6,'0');
  const dark = (compound === 'medium' || compound === 'hard') ? '#151515' : '#fff';
  return ' <span style="display:inline-block;min-width:15px;text-align:center;background:'+col
    + ';color:'+dark+';font-size:9.5px;font-weight:900;padding:1px 4px;border-radius:3px;'
    + 'margin-left:6px;vertical-align:middle">'+cw.label+'</span>';
}

function endQualify() {
  finishQualiSim();
  const p = G.player;
  const rows = G.qualiAITimes.map(q => ({ id:q.driver.id, name:q.driver.name, team:q.driver.team, time:q.time, tyre:q.tyre, me:false }));
  const meD = playerDriver();
  rows.push({ id:meD.id, name:meD.name, team:meD.team, time:p.bestLap || 9999,
              tyre:p.bestLapTyre || p.phys.compound, me:true });
  rows.sort((a,b)=>a.time-b.time);
  if (G.seasonActive && G.seasonData) G.seasonData.quali = qualiRecord(rows);   // (BUILD 132) kept for Past Seasons
  if (G.weekend) {
    // this order becomes the race grid
    G.gpGrid = rows.map(r => r.id);
    // qualifying is done — bank the grid so quitting here resumes at the race
    if (G.seasonActive) saveSeasonProgress('race');
    const myPos = rows.findIndex(r => r.me) + 1;
    showBanner('QUALIFIED P' + myPos, 2.5, myPos<=3 ? '#a640ff' : '#fff');
  }
  showResults((G.weekend ? 'Qualifying (P' + (rows.findIndex(r=>r.me)+1) + ') — ' : 'Qualifying — ') + G.trackDef.gp,
    rows.map((r,i)=>({
      pos:i+1, name:r.name, team:r.team, me:r.me,
      val: (r.time >= 9999 ? 'NO TIME' : (i===0 ? fmtTime(r.time) : '+'+(r.time-rows[0].time).toFixed(3)))
        + (r.time < 9999 && r.tyre ? tyreTag(r.tyre) : ''),
    })), G.weekend ? 'Start race' : null);
}

// skip qualifying: AI grid from simulated times. BUILD 130: you go where your
// car and the difficulty put you (it used to be a random P1-P22): your time is
// estimated from every AI car's — scaled by car pace (your team's car on this
// circuit) and driver level (you count as an average driver at this difficulty).
function skipQualify() {
  finishQualiSim(true);
  const rows = G.qualiAITimes.map(q => ({ id:q.driver.id, name:q.driver.name, team:q.driver.team, time:q.time, tyre:q.tyre, me:false, driver:q.driver }));
  rows.sort((a,b) => a.time - b.time);
  const meD = playerDriver();
  const relMe = projRelPace({ driver: meD });
  const est = projMedian(rows.filter(r => r.time > 0 && r.time < 9999).map(r => r.time * relMe / projRelPace({ driver: r.driver })));
  let slot = rows.length;
  if (est) { slot = rows.findIndex(r => r.time > est); if (slot < 0) slot = rows.length; }
  rows.splice(slot, 0, { id:meD.id, name:meD.name, team:meD.team, time:est, me:true, est:true });
  G.gpGrid = rows.map(r => r.id);
  if (G.seasonActive && G.seasonData) G.seasonData.quali = qualiRecord(rows);   // (BUILD 132)
  if (G.seasonActive) saveSeasonProgress('race');  // grid banked
  const myPos = slot + 1;
  showBanner('QUALIFYING SKIPPED — P' + myPos, 2.5, '#ffd12e');
  showResults('Qualifying (P' + myPos + ', ESTIMATED) — ' + G.trackDef.gp,
    rows.map((r,i)=>({
      pos:i+1, name:r.name, team:r.team, me:r.me,
      val: r.me ? 'SKIPPED · est. ' + (est ? fmtTime(est) : '—') : fmtTime(r.time) + (r.tyre ? tyreTag(r.tyre) : ''),
    })), 'Start race');
}

$('btn-recover').addEventListener('click', () => {
  if (!(G.mode === 'practice' || G.mode === 'qualify') || !G.player) return;
  G.player._recoverReq = true;
  togglePause();
});

$('btn-skipq').addEventListener('click', () => {
  if (!(G.weekend && G.mode === 'qualify')) return;
  skipQualify();
});

// leave qualifying early: your lap time is locked, and the remaining session is
// simulated for the AI — with time still on the clock they push harder, so you
// can drop a position or two. The more time you leave on the table, the more
// they improve (weighted by driver skill).
function endQualifyEarly() {
  if (G.mode !== 'qualify') return;
  finishQualiSim(true);
  const fRemain = Math.max(0, Math.min(1, G.qualiTime / QUALI_TIME));
  // BUILD 130: only as much as the conditions allow. Rain on its way: nobody
  // improves once it's arrived (only the dry minutes before it count). A
  // drying track: everyone goes quicker as it dries.
  const w = G.weather, p0 = 1 - fRemain;
  const wetAt = p => {
    if (w.scenario === 'drying') return Math.min(w.wetness, Math.max(0.05, 0.72 * (1 - p)));
    if (w.scenario === 'incoming') return Math.max(w.wetness, w.peak * Math.max(0, Math.min(1, (p - (w.arriveFrac - 0.15)) / 0.35)));
    return w.wetness;
  };
  let fUse = fRemain, wetBest = w.wetness;
  for (let i = 1; i <= 20; i++) {
    const p = p0 + (1 - p0) * i / 20, x = wetAt(p);
    if (x > w.wetness + 0.05 && fUse === fRemain) fUse = fRemain * (i - 1) / 20;   // rain's here: no more improving
    if (fUse === fRemain) wetBest = Math.min(wetBest, x);
  }
  const tyreFor = x => idealCategory(x) === 2 ? 'wet' : idealCategory(x) === 1 ? 'inter' : 'soft';
  const lapF = x => 1 + PROJ.KW * (1 - Math.min(1, wetGrip(tyreFor(x), x)));
  const dryGain = Math.max(0, 1 - lapF(wetBest) / lapF(w.wetness));
  G.qualiAITimes.forEach(q => {
    // top drivers extract more from extra track time; up to ~2% at a full session
    const gain = fUse * (0.3 + q.driver.skill * 0.7) * 0.02 + dryGain * (0.75 + 0.25 * q.driver.skill);
    q.time *= (1 - gain);
  });
  G.state = 'driving';        // leave the pause screen
  showScreen(null);
  if (fRemain > 0.05) showBanner(fUse < fRemain - 0.02 ? 'SESSION ENDED — RAIN COMING, LITTLE LEFT TO GAIN'
    : dryGain > 0.005 ? 'SESSION ENDED — TRACK DRYING, RIVALS GO QUICKER…' : 'SESSION ENDED — RIVALS STILL PUSHING…', 2, '#ffd12e');
  endQualify();
}

$('btn-endq').addEventListener('click', endQualifyEarly);

// ---------- End race now (BUILD 107, BUILD 130) ----------
// Stop driving and take the result where the race stands. BUILD 130: the rest
// of the race is played out lap by lap, instantly (projectRest below) — pace,
// tyres, the stops every car still has to make, weather, penalties, traffic —
// and classified exactly like a normal finish. (BUILD 107 ran each car at its
// last 3 laps' pace and never made the stops: ending on lap 2 of a 50-lap race
// disqualified the whole field for a mandatory stop nobody had had time for.)
function endRaceNow() {
  if (G.mode !== 'race' || !G.raceStarted || G.endedRace || !G.track) return;
  const L = G.track.length, total = G.raceLaps * L, now = G.simTime;
  // (BUILD 111) a car already failing, or one whose failure was coming before
  // the flag, doesn't make it: it's out
  for (const c of G.cars) {
    if (c.finished || c.retired) continue;
    const plan = c.failPlan && c.failPlan.at < total ? c.failPlan.type : null;
    if (c.failing || plan) {
      c.retired = true; c.phys.dead = true; c.phys.speed = 0; c.retireAt = now; c._rcSeen = true;
      c.retireReason = (typeof rcFailName === 'function') ? rcFailName(c.failing ? c.failing.type : plan) : 'mechanical failure';
    }
  }
  G.projFromLap = projLeadLap();
  const pr = projectRest();
  if (pr) projApply(pr);
  if (G.endTimer) { clearTimeout(G.endTimer); G.endTimer = null; }
  G.raceEndedEarly = true;
  showScreen(null);
  G.state = 'driving';
  endRace();
}

// ---------- Rest-of-race projection (BUILD 130) ----------
// Plays out the laps still to run, for every car still racing, in a few
// milliseconds:
//  - PACE: each car's clean green-flag pace — no standing start, no in/out
//    laps, no safety car or VSC running — timed over its recent running against
//    a common lap profile (so half a lap counts as well as a whole one), with
//    the tyres, wetness and damage it had at the time taken out. Thin data (the
//    first laps) is blended with how the car qualified.
//  - TYRES: grip falls with each lap at the rate this car has been wearing them
//    (soft/medium/hard/inter/wet); a stop fits a fresh set.
//  - STOPS still to come: the AI's planned stops (one or two), worn-out tyres,
//    the mandatory stop (made in time — the late-race safety net the AI has),
//    your own planned stops, a stop already under way or called, drive-throughs,
//    and tyre changes the forecast calls for. Each costs this circuit's pit-lane
//    loss (lane length at the limiter vs the same stretch at race pace) plus the
//    stop and any repair; cheaper under a safety car or VSC.
//  - TRAFFIC: a faster car that catches a slower one sits ~0.7 s behind it
//    until its advantage has built up enough to pass on this circuit (Monaco
//    needs ~2.5 s a lap, Monza ~0.35 s).
//  - THE FLAG: the winner is the first to complete the distance; everyone else
//    finishes on their next crossing (lapped cars a lap or more down).
// Disqualified for no stop ONLY if the car genuinely can't make one before its
// flag (already past the pit entry on its final lap).
const PROJ = {
  KT: 0.45,         // lap time per unit of tyre grip lost (measured: ~0.45 x the lap per 1.0)
  KW: 0.70,         // ...per unit of wet-weather grip lost (dry vs wet gauntlet laps)
  KD: 0.20,         // ...per unit of aero lost to damage
  FOLLOW: 0.9,      // s: how close a car stuck behind another runs
  PIT_EXTRA: 5.0,   // s: box in/out, lane entry/exit, a cold out-lap
  Q: 0.3,           // pace = this quantile of the car's clean stretches (traffic only ever slows a car)
  PASS: 8,          // scale on PASS_NEED (validated: the AI passes far less than pace alone suggests)
  LAPS: 8,          // laps of running looked back over
  LAP1: 1.055,      // the opening lap's running (nose to tail, cold tyres) vs clean pace
  PRIOR: 1.2,       // laps of clean running the car/driver rating is worth
  W1: 0.35,         // weight of the opening lap's running (a nose-to-tail train) vs a clean lap
};
const PASS_NEED = {         // s/lap of pace needed to get by
  monaco: 2.5, singapore: 1.3, hungary: 1.1, netherlands: 1.0, madrid: 0.8, spain: 0.8,
  japan: 0.8, abudhabi: 0.7, qatar: 0.7, mexico: 0.6, britain: 0.6, usa: 0.6, australia: 0.6,
  miami: 0.5, austria: 0.45, brazil: 0.45, china: 0.45, canada: 0.45, azerbaijan: 0.4,
  saudi: 0.4, vegas: 0.35, bahrain: 0.35, belgium: 0.35, italy: 0.35,
};
function projLeadLap() {
  let m = 0;
  for (const c of G.cars) if (!c.retired) m = Math.max(m, Math.min(G.raceLaps, c.phys.lap));
  return m;
}
// every sim step, per car: which stretches of its running are NOT clean
// (pit lane, safety car / VSC, failing — and a little after each), its tyre
// stints, and when its damage last changed
function projTrack(c) {
  const p = c.phys, D = p.totalDist;
  // (a lap after a stop: cold tyres; half a lap after a restart: still in a queue)
  if (c.pitState || c.failing || (G.rc && G.rc.mode !== 'green')) c._pjDirty = D + (c.pitState ? G.track.length : 0.5 * G.track.length);
  if (c._pjDirty != null && D < c._pjDirty) (c._pjB || (c._pjB = []))[Math.floor(D / 50)] = 1;
  const st = c._pjSt || (c._pjSt = []), cur = st[st.length - 1];
  if (!cur || cur.comp !== p.compound || p.tyreWearKm < cur.w1 - 0.3)
    st.push({ d0: D, d1: D, w0: p.tyreWearKm, w1: p.tyreWearKm, comp: p.compound });
  else { cur.d1 = D; cur.w1 = p.tyreWearKm; }
  const dmg = Math.min(0.55, (p.dmgWing || 0) * 0.30 + (p.dmgFloor || 0) * 0.28) + (p.puncture ? 0.3 : 0);
  if (Math.abs(dmg - (c._pjDmgRef || 0)) > 0.02) { c._pjDmgPrev = c._pjDmgRef || 0; c._pjDmgD = D; c._pjDmgRef = dmg; }
  c._pjDmg = dmg;
}
// track wetness over the race, every 3 s
function projWetLog() {
  if (G._pjWT !== G.track) { G._pjWT = G.track; G._pjW = []; }
  const W = G._pjW;
  if (!W.length || G.simTime - W[W.length - 1][0] >= 3) W.push([G.simTime, TRACK_WETNESS]);
}
function projWetAt(time) {
  const W = G._pjWT === G.track ? G._pjW : null;
  if (!W || !W.length || time == null) return TRACK_WETNESS;
  let lo = 0, hi = W.length - 1;
  while (lo < hi) { const m = (lo + hi + 1) >> 1; if (W[m][0] <= time) lo = m; else hi = m - 1; }
  return W[lo][1];
}
// common lap profile: cumulative time round the lap at the AI's planned speeds
function projRef() {
  const t = G.track;
  if (t._projRef) return t._projRef;
  const src = G.cars.find(c => c.ai && c.ai._prof);
  const prof = src ? src.ai._prof : null;
  const n = t.n, cum = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) {
    const ds = (i + 1 < n ? t.dist[i + 1] : t.length) - t.dist[i];
    const v = prof ? Math.max(8, Math.min(95, prof[i])) : 55;
    cum[i + 1] = cum[i] + ds / v;
  }
  if (prof) t._projRef = cum;
  return cum;
}
// share of a lap's time between race distances d0 < d1 (may be > 1)
function projFrac(d0, d1) {
  const t = G.track, L = t.length, cum = projRef(), T = cum[t.n];
  const at = d => {
    const k = Math.floor(d / L), s = d - k * L;
    let lo = 0, hi = t.n - 1;
    while (lo < hi) { const m = (lo + hi + 1) >> 1; if (t.dist[m] <= s) lo = m; else hi = m - 1; }
    const ds = (lo + 1 < t.n ? t.dist[lo + 1] : L) - t.dist[lo];
    const f = ds > 0 ? Math.max(0, Math.min(1, (s - t.dist[lo]) / ds)) : 0;
    return k * T + cum[lo] + f * (cum[lo + 1] - cum[lo]);
  };
  return (at(d1) - at(d0)) / T;
}
function projTyreAt(c, d) {
  const st = c._pjSt;
  if (!st || !st.length) return { comp: c.phys.compound, mul: c.phys.tyreMul || 1 };
  let s = st[0];
  for (const x of st) if (x.d0 <= d) s = x;
  const f = s.d1 > s.d0 ? Math.max(0, Math.min(1, (d - s.d0) / (s.d1 - s.d0))) : 1;
  const w = s.w0 + f * (s.w1 - s.w0), cw = COMPOUNDS[s.comp] || COMPOUNDS.medium;
  return { comp: s.comp, mul: Math.max(0.90, cw.grip - cw.wearPerKm * w) };
}
// lap time multiplier for these conditions (1 = new softs, dry, no damage)
function projCond(comp, mul, wet, dmg) {
  return (1 + PROJ.KT * (1.02 - mul)) * (1 + PROJ.KW * (1 - Math.min(1, wetGrip(comp, wet)))) * (1 + PROJ.KD * (dmg || 0));
}
// a car's clean pace, normalised to new softs / dry / undamaged
function projPace(c) {
  const L = G.track.length, D = c.phys.totalDist, B = c._pjB || [];
  if (!c._td) return { base: null, w: 0 };
  const smp = [];
  const take = (a, b) => {
    if (b - a < 0.12 * L) return;
    const ta = timeAtDist(c, a), tb = timeAtDist(c, b);
    if (ta == null || tb == null || !(tb > ta)) return;
    const f = projFrac(a, b);
    if (!(f > 0.02)) return;
    const mid = (a + b) / 2, ty = projTyreAt(c, mid);
    const dmg = (c._pjDmgD != null && mid < c._pjDmgD) ? (c._pjDmgPrev || 0) : (c._pjDmg || 0);
    const k = projCond(ty.comp, ty.mul, projWetAt(timeAtDist(c, mid)), dmg);
    // the opening lap is run nose to tail: it counts, but for little; older
    // running counts for less than recent
    const ago = Math.max(0, (D - b) / L);
    smp.push({ v: (tb - ta) / f / k / (a < L ? PROJ.LAP1 : 1), w: Math.min(1, (b - a) / L) * (a < L ? PROJ.W1 : 1) * Math.pow(0.88, ago) });
  };
  const start = 0.35 * L;            // never the standing start
  let hi = null, used = 0, lastD = null;
  for (let d = Math.floor((D - 5) / 50) * 50; d >= start && used < PROJ.LAPS * L; d -= 50) {
    lastD = d;
    if (!B[Math.floor(d / 50)]) {
      if (hi == null) hi = Math.min(D - 5, d + 50);
      if (hi - d >= 0.5 * L) { take(d, hi); used += hi - d; hi = null; }
    } else if (hi != null) { take(d + 50, hi); used += hi - (d + 50); hi = null; }
  }
  if (hi != null && lastD != null) take(Math.max(start, lastD), hi);
  if (!smp.length) return { base: null, w: 0 };
  // a low weighted quantile, not the mean: a lap stuck behind a slower car,
  // a spin or a lock-up only ever make a car look SLOWER than it is
  smp.sort((x, y) => x.v - y.v);
  const W = smp.reduce((s, x) => s + x.w, 0);
  let acc = 0, q = smp[0].v;
  for (const x of smp) { acc += x.w; if (acc >= W * PROJ.Q) { q = x.v; break; } }
  return { base: q, w: Math.min(W, 4) };
}
// wetness `x` laps into the race (x = the lap counter; same scenario model as
// updateWeather/projectedWetness, keyed to the lap rather than to your car)
function projWetAtLap(x) {
  const w = G.weather, N = Math.max(1, G.raceLaps);
  const prog = Math.max(0, Math.min(1, (x - 1) / N));
  if (w.scenario === 'drying') return Math.min(w.wetness, Math.max(0.05, 0.72 * (1 - prog)));
  if (w.scenario === 'incoming') {
    const f = Math.max(0, Math.min(1, (prog - (w.arriveFrac - 0.15)) / 0.35));
    return Math.max(w.wetness, w.peak * f);
  }
  return w.wetness;
}
// the tyre category a pit wall would switch to at the end of lap k (mirrors weatherPitCheck)
function projWeatherWant(have, k) {
  const w = G.weather;
  let want = wantedCategory(have, projWetAtLap(k + 1.2));
  if (want === 1 && have === 0 && wantedCategory(1, projWetAtLap(k + 3)) === 2) want = 2;
  if (want === have) return have;
  if (w.scenario === 'drying' && want > have) return have;
  if (w.scenario === 'incoming' && want < have && projWetAtLap(k + 3) > projWetAtLap(k)) return have;
  const later = wantedCategory(have, projWetAtLap(k + 2.5));
  if (want > have ? later <= have : later >= have) return have;
  return want;
}
// worn out with enough laps left that fresh tyres win back the stop (aiWearStopDue)
function projWearDue(comp, mul, lapsLeft, owes, lapT) {
  if (!/^(soft|medium|hard)$/.test(comp) || lapsLeft < 3) return false;
  const cw = COMPOUNDS[comp];
  if (cw.grip - mul < 0.75 * (cw.grip - 0.90)) return false;
  return tyreStopGain(aiCompoundFor(lapsLeft, owes ? comp : null), mul, lapsLeft, lapT) > projPitLoss(lapT) + 3;
}
// time lost to a pit stop's lane run on this circuit at lap time `lapT`
function projPitLoss(lapT) {
  const g = pitLaneGeom(G.track);
  return Math.max(10, (g.laneTime || g.total / PIT_LIMIT_V) + PROJ.PIT_EXTRA - projFrac(g.entryStart, g.entryStart + g.total) * lapT);
}
// expected lap-time factor from the car and the driver (makeCar/aiPerf's own formulas)
function projRelPace(c) {
  const d = c.driver, cp = carPace(d, G.trackDef.id, TRACK_WETNESS);
  const carF = 1 + 0.4 * (1 - carGripFor(cp));     // ~4.5% less grip = ~1.5-2% a lap
  return carF * (1 + aiGapPct(d) / 100);             // the lap-time gap this driver runs (BUILD 138)
}
function projMedian(a) { if (!a.length) return null; const s = a.slice().sort((x, y) => x - y); return s[s.length >> 1]; }

function projectRest() {
  const t = G.track, L = t.length, N = G.raceLaps, now = G.simTime;
  const pitsOpen = N > 20, g = pitLaneGeom(t), id = G.trackDef && G.trackDef.id;
  const need = (PASS_NEED[id] || 0.6) * PROJ.PASS;
  const planCache = new Map();
  let planLapT = 0, planPit = 0;
  const planMemo = (from, comp, two, mask) => {
    const key = from + comp + (two ? 1 : 0) + ':' + mask;
    if (!planCache.has(key)) planCache.set(key, planStops(from, comp, 0, two, mask, planLapT, planPit));
    return planCache.get(key);
  };
  const run = G.cars.filter(c => !c.finished && !c.retired);
  if (!run.length) return null;
  // --- pace ---
  const P = new Map(), known = [];
  const rp0 = new Map(run.map(c => [c, projRelPace(c)])), rpMed0 = projMedian([...rp0.values()]) || 1;
  for (const c of run) { const pp = projPace(c); P.set(c, pp); if (pp.base && pp.w >= 0.5) known.push(pp.base / (rp0.get(c) / rpMed0)); }
  let fieldMed = projMedian(known);
  if (fieldMed == null) {
    // nobody has run clean yet (ended on lap 1): the field's speed since the start
    const xs = [];
    for (const c of run) {
      const D = c.phys.totalDist, a = 0.2 * L, ta = timeAtDist(c, a), tb = timeAtDist(c, D - 5);
      if (D > 0.45 * L && ta != null && tb != null && tb > ta) xs.push((tb - ta) / projFrac(a, D - 5) / (PROJ.LAP1 * 1.03) / projCond(c.phys.compound, c.phys.tyreMul || 1, TRACK_WETNESS, 0) / (rp0.get(c) / rpMed0));
    }
    fieldMed = projMedian(xs) || projRef()[t.n] * 1.05;
  }
  // (re-plans after a projected stop use a typical lap for the field)
  planLapT = fieldMed * 1.03; planPit = projPitLoss(planLapT) + 2.9 + 5;
  // the prior when data is thin: the car (team pace on this circuit) and the
  // driver (the AI's level on this difficulty; you count as an average one)
  const rp = new Map(run.map(c => [c, projRelPace(c)]));
  const rpMed = projMedian([...rp.values()]) || 1;
  const rel = c => rp.get(c) / rpMed;
  const vscNow = G.rc && (G.rc.mode === 'vsc' || G.rc.mode === 'vscEnding');
  const scNow = G.rc && /^(sc|scIn|restart|red|redGrid)$/.test(G.rc.mode);
  const init = () => run.map(c => {
    const p = c.phys, D = p.totalDist, pp = P.get(c), prior = fieldMed * rel(c);
    const base = pp.base ? (pp.w * pp.base + PROJ.PRIOR * prior) / (pp.w + PROJ.PRIOR) : prior;
    const st = c._pjSt && c._pjSt[c._pjSt.length - 1], km = st ? (st.d1 - st.d0) / 1000 : 0;
    const player = !!c.driver.player;
    const s = {
      c, player, D, base, comp: p.compound, wear: p.tyreWearKm || 0,
      rate: km > 1.5 ? Math.max(0.8, Math.min(2.5, (st.w1 - st.w0) / km / TYRE_WEAR_SCALE)) * TYRE_WEAR_SCALE : TYRE_WEAR_SCALE,
      dmg: c._pjDmg || 0, wing: p.dmgWing || 0, floor: p.dmgFloor || 0,
      pitted: !!c.pitted, pitted2: !!c.pitted2, usedWet: !!c.usedWet,
      pitLap: c.pitLap, pitLap2: c.pitLap2, plan: (c.pitPlan || []).slice(),
      pitLaps: c.pitLaps ? c.pitLaps.slice() : null, mask: c._dryMask || dryBit(p.compound),
      nextComp: c.pitCompound || null, armed: null, dt: !!(c.driveThrough && !c.driveThroughServed && !c.pitState),
      k0: Math.max(1, Math.floor(D / L) + 1), times: [], stopK: [], wetK: null, pr: {}, targets: [], inPit: null,
    };
    const lapD = ((D % L) + L) % L;
    s.canFirst = lapD < g.entryStart - 40 || (c.pitArmed && lapD < g.entryStart);
    if (c.pitArmed && !c.pitState && !c.driveThrough) s.armed = Math.max(s.k0, c.pitArmLap || p.lap);
    if (c.pitState) {
      const sl = pitS(t, p.lapDist), left = Math.max(0, g.total - sl);
      let hold = 0;
      if (c.pitState === 'entering' && !c.driveThrough) hold = (player ? 2.6 : 2.9) + (p.dmgWing > 0.15 ? 4.5 : 0) + (p.dmgFloor > 0.15 ? 3.5 : 0);
      if (c.pitState === 'stopped') hold = Math.max(0, c.pitTimer || 0) + Math.max(0, c.penHold || 0);
      let nx = null;
      if (!c.driveThrough) {
        nx = (c.pitPlan && c.pitPlan.length) ? c.pitPlan[0] : (c.pitCompound || p.compound);
        if (player && c.boxCall) nx = c.boxCall;
        if (!player) nx = compoundForConditions({ pitCompound: nx });
      }
      s.inPit = { comp: nx, rem: hold + Math.max(0, left / PIT_LIMIT_V - projFrac(D, D + left) * base * 1.02) };
    }
    // your planned stops: evenly through the race (as a strategist would place them)
    if (player && s.plan.length) {
      const tot = Math.max(s.plan.length, G.plannedStops || s.plan.length), done = tot - s.plan.length;
      for (let i = 1; i <= s.plan.length; i++) s.targets.push(Math.round(N * (done + i) / (tot + 1)));
    }
    return s;
  });
  const sim = (mand) => {
    const S = init();
    const kMin = Math.min(...S.map(s => s.k0));
    const headD = Math.max(...S.map(s => s.D)), kSC = Math.max(1, Math.floor(headD / L) + 1) + 1;
    for (let k = kMin; k <= N; k++) {
      const grp = S.filter(s => s.k0 <= k);
      for (const s of grp) {
        s.prevT = s.k0 < k ? s.times[k - 1] : timeAtDist(s.c, (k - 1) * L);
        if (s.prevT == null) s.prevT = now - projFrac((k - 1) * L, s.D) * s.base;
      }
      grp.sort((a, b) => a.prevT - b.prevT);
      for (const s of grp) {
        const first = k === s.k0, a = first ? s.D : (k - 1) * L;
        const frac = first ? projFrac(s.D, k * L) : 1;
        const cw = COMPOUNDS[s.comp] || COMPOUNDS.medium, km = (k * L - a) / 1000;
        const mulMid = Math.max(0.90, cw.grip - cw.wearPerKm * (s.wear + s.rate * km / 2));
        const lap1 = s.base * projCond(s.comp, mulMid, projWetAtLap(k), s.dmg);
        let cost = 0;
        s.wear += s.rate * km; s.lapT = lap1;
        if (first && (vscNow || scNow)) cost += (G.rc.timer || 0) * 0.3 + (scNow ? 0.4 * lap1 : 0);
        // --- stop at the end of lap k? ---
        let stop = null, cheap = 1;
        const lapsLeft = N - k, owes = pitsOpen && !s.pitted && !s.usedWet;
        if (first && s.inPit) { if (s.inPit.comp) stop = s.inPit.comp; cost += s.inPit.rem; }
        else if (k > s.k0 || s.canFirst) {
          const mulEnd = Math.max(0.90, cw.grip - cw.wearPerKm * s.wear);
          const have = tyreCategory(s.comp), want = projWeatherWant(have, k);
          if (s.dt) { cost += projPitLoss(lap1); s.dt = false; }
          else if (want !== have) stop = want === 2 ? 'wet' : want === 1 ? 'inter' : aiCompoundFor(Math.max(1, lapsLeft), null);
          else if (s.armed != null && k >= s.armed) stop = s.player ? (s.c.boxCall || s.plan[0] || s.nextComp || s.comp) : (s.plan[0] || s.nextComp || s.comp);
          else if (s.player && s.targets.length && k >= s.targets[0] && lapsLeft >= 1) stop = s.plan[0] || aiCompoundFor(lapsLeft, owes ? s.comp : null);
          else if (!s.player && pitsOpen && s.pitLaps && s.pitLaps.length && k >= s.pitLaps[0]) stop = s.plan[0] || aiCompoundFor(Math.max(1, lapsLeft), owes ? s.comp : null);
          else if (!s.player && pitsOpen && !s.pitLaps && !s.pitted && s.pitLap && k >= s.pitLap) stop = s.nextComp || aiCompoundFor(Math.max(1, lapsLeft), s.comp);
          else if (!s.player && pitsOpen && !s.pitLaps && s.pitted && !s.pitted2 && s.pitLap2 && k >= s.pitLap2) { stop = s.nextComp || aiCompoundFor(Math.max(1, lapsLeft), null); s.pitted2 = true; }
          else if (pitsOpen && projWearDue(s.comp, mulEnd, lapsLeft, owes, s.c.bestLap || lap1)) stop = aiCompoundFor(lapsLeft, owes ? s.comp : null);
          else if (owes && k >= mand(s)) stop = (s.nextComp && s.nextComp !== s.comp && tyreCategory(s.nextComp) === 0) ? s.nextComp : aiCompoundFor(Math.max(1, lapsLeft), s.comp);
          else if (first && (vscNow || scNow) && !s.player && pitsOpen && lapsLeft >= 3 && tyreCategory(s.comp) === 0) {
            // the cheap stop under a safety car / VSC (rcPitCheck)
            const life = 1 - (cw.grip - mulEnd) / 0.12, cur = Math.max(1, k - 1);
            let wnt = 0;
            if (owes && cur >= ((s.pitLaps && s.pitLaps[0]) || s.pitLap || N) - 6) wnt = 0.85; else if (owes && cur >= N * 0.25) wnt = 0.45; else if (life < 0.5) wnt = 0.6;
            const ag = typeof teamAggr === 'function' ? teamAggr(s.c.driver.team) : 0.5;
            if (wnt * (0.7 + 0.6 * ag) >= 0.5) { stop = aiCompoundFor(lapsLeft, owes ? s.comp : null); if (s.pitted && s.pitLap2 && !s.pitted2) s.pitted2 = true; cheap = scNow ? 0.5 : 0.65; }
          }
          if (stop) {
            // what suits the track as it goes out (compoundForConditions)
            const cat = idealCategory(projWetAtLap(k + 1));
            if (tyreCategory(stop) !== cat) stop = cat === 2 ? 'wet' : cat === 1 ? 'inter' : (tyreCategory(stop) === 0 ? stop : 'medium');
            cost += cheap * (k >= N ? 0.55 : 1) * projPitLoss(lap1) + (s.player ? 2.6 : 2.9)
                  + (s.wing > 0.15 ? 4.5 : 0) + (s.floor > 0.15 ? 3.5 : 0);
          }
        }
        if (stop) {
          s.nextComp = s.comp; s.comp = stop; s.wear = 0; s.pitted = true; s.stopK.push(k); s.armed = null;
          if (tyreCategory(stop) > 0) { s.usedWet = true; if (s.wetK == null) s.wetK = k; }
          s.mask |= dryBit(stop);
          if (s.player) { s.plan.shift(); s.targets.shift(); }
          else if (pitsOpen && tyreCategory(stop) === 0) {
            // the pit wall re-plans the rest of the race from here (aiPlanStops)
            const pl = planMemo(k + 1, stop, !s.usedWet, s.mask);
            s.pitLaps = pl.stops.slice(); s.plan = pl.comps.slice();
          } else if (!s.player) { s.pitLaps = []; s.plan = []; }
          if (s.wing > 0.15) { s.dmg = Math.max(0, s.dmg - s.wing * 0.30); s.wing = 0; }
          if (s.floor > 0.15) { s.dmg = Math.max(0, s.dmg - s.floor * 0.28 * 0.75); s.floor *= 0.25; }
          if (s.dmg >= 0.3 && s.c.phys.puncture) s.dmg -= 0.3;
        }
        s.free = (first ? now : s.times[k - 1]) + lap1 * frac + cost;
        s.inLane = !!stop || (first && !!s.inPit);
      }
      // --- on the road: stuck behind a slower car until there's pace to pass ---
      let prev = null;
      for (const s of grp) {
        let T = s.free;
        if (prev && !s.inLane && T < prev.T + PROJ.FOLLOW) {
          const key = prev.c.driver.id, adv = Math.max(0, prev.lapT - s.lapT);
          s.pr[key] = (s.pr[key] || 0) + adv / need;
          if (s.pr[key] >= 1) { s.pr[key] = 0; T += 0.25; prev.T += 0.15; prev.times[k] = prev.T; }
          else { T = prev.T + PROJ.FOLLOW; if (PROJ.DEBUG) (s.stuck || (s.stuck = [])).push(k + ':' + key); }
        }
        s.T = T; s.times[k] = T;
        if (!s.inLane) prev = s;
      }
      // safety car out now: by the restart the lead-lap field has closed up
      // nose to tail behind the leader
      if (scNow && k === kSC) {
        const lead = grp.filter(s => s.D > headD - L && !s.inLane).sort((a, b) => a.times[k] - b.times[k]);
        for (let r = 1; r < lead.length; r++) {
          const tgt = lead[0].times[k] + 0.8 * r;
          if (lead[r].times[k] > tgt) lead[r].times[k] = tgt;
        }
      }
    }
    return S;
  };
  const finish = (S) => {
    let TL = Infinity, winner = null;
    for (const c of G.cars) if (c.finished && c.finishTime < TL) { TL = c.finishTime; winner = c; }
    for (const s of S) if (s.times[N] < TL) { TL = s.times[N]; winner = s.c; }
    for (const s of S) {
      let kf = N;
      for (let k = s.k0; k <= N; k++) if (s.times[k] >= TL - 1e-6) { kf = k; break; }
      s.kf = kf; s.fin = s.times[kf];
    }
    return { TL, winner };
  };
  // pass 1 to see who's going to be lapped; pass 2 makes everyone's mandatory
  // stop in time for THEIR flag (a car two laps down takes it two laps early)
  const S1 = sim(() => N - 3), f1 = finish(S1);
  const kfOf = new Map(S1.map(s => [s.c, s.kf]));
  const S2 = sim(s => Math.min(N - 3, (kfOf.get(s.c) || N) - 1)), f2 = finish(S2);
  const rows = S2.map(s => {
    const stops = s.stopK.filter(k => k <= s.kf).length;
    const usedWet = s.c.usedWet || (s.wetK != null && s.wetK <= s.kf);
    const dsq = pitsOpen && !s.c.pitted && !usedWet && !stops;
    return { c: s.c, fin: s.fin, laps: s.kf, stops, stopLaps: s.stopK.filter(k => k <= s.kf), usedWet, dsq, base: s.base,
      dbg: PROJ.DEBUG ? { stuck: (s.stuck || []).join(' '), times: s.times.map(x => x == null ? null : +x.toFixed(1)), D: s.D } : null };
  });
  return { rows, TL: f2.TL, winner: f2.winner };
}
function projApply(pr) {
  const L = G.track.length;
  for (const r of pr.rows) {
    const c = r.c;
    c.finished = true; c.phys.finished = true; c.finishTime = r.fin;
    c.lapsDone = Math.min(G.raceLaps, r.laps); c.finishDist = c.lapsDone * L;
    if (r.stops > 0) c.pitted = true;
    if (r.usedWet) c.usedWet = true;
    c.projStops = r.stops;
  }
  if (!G.firstFinish || pr.TL < G.firstFinish) { G.firstFinish = pr.TL; if (pr.winner) G.winnerId = pr.winner.driver.id; }
}
(function initEndRaceNow() {
  const b = $('btn-endrace'); if (!b) return;
  let armed = 0;
  b.addEventListener('click', () => {
    if (Date.now() - armed > 3000) { armed = Date.now(); b.textContent = 'Tap again to end the race'; setTimeout(() => { b.innerHTML = 'End race now<small>Take the projected result</small>'; }, 3000); return; }
    armed = 0; endRaceNow();
  });
})();

// After YOU take the flag, everyone still running finishes on their next
// crossing. Rather than guess their times, fast-forward the real simulation
// (rendering paused) until they've all crossed — in small chunks so the page
// never freezes — then classify from genuine finishing times.
// Laps a car has really completed, from the distance it has covered — not the
// lap counter. The counter can be knocked out by one in rare cases (a jolt
// back across the line in a pit lane that straddles it, a reset, a resumed
// race), and since classification goes "most laps first", a counter that is
// one too high would put a P9 car on top of the results. Distance can't lie.
function lapsByDist(c) {
  const L = G.track.length;
  return Math.max(0, Math.floor((c.phys.totalDist + 0.02 * L) / L));
}

// Mandatory-stop rule, as the FIA writes it: in a dry race (> 20 laps here) a
// car must have pitted — but the requirement falls away if it ran
// intermediates or wets at any point.
function mandatoryStopMissed(c) {
  return G.mode === 'race' && G.raceLaps > 20 && !c.pitted && !c.usedWet;
}

function finishAndClassify() {
  if (G.endedRace) return;
  const t0 = G.simTime, t1 = performance.now();
  const pending = () => G.cars.some(c => !c.finished && !c.retired);
  while (pending() && G.simTime - G.firstFinish < 110 && performance.now() - t1 < 25) {
    stepSim(FIXED);
  }
  if (pending() && G.simTime - G.firstFinish < 110) { setTimeout(finishAndClassify, 0); return; }
  endRace();
}

function endRace() {
  // classify: finished cars by time, others by progress
  // mandatory-stop rule (races > 20 laps): +25s if a car never pitted
  // FIA: failing to use two dry compounds is a DISQUALIFICATION, not a time
  // penalty — so skipping the stop can never be the quick way out.
  if (G.endedRace) return;          // classify exactly once
  G.endedRace = true;
  // FIA classification (rules.js): laps completed, then race time INCLUDING
  // stewards' penalties — so a 45s penalty with a 7s lead drops you back.
  // Mandatory-stop rule (races > 20 laps) is a disqualification.
  const cls = classifyRace(G.cars.map(c => ({
    id: c.driver.id, retired: !!c.retired, dsq: !!c.dsq, finished: !!c.finished,
    dsqWhy: c.dsqWhy || null, why: c.retireReason ? c.retireReason.toLowerCase() : null,
    finishTime: c.finishTime,
    // laps from distance (see lapsByDist), never more than the race distance
    lapsDone: c.finished ? Math.min(G.raceLaps, c.finishDist != null
      ? Math.floor((c.finishDist + 0.02 * G.track.length) / G.track.length) : (c.lapsDone != null ? c.lapsDone : G.raceLaps)) : null,
    lap: Math.min(c.phys.lap, lapsByDist(c) + 1),
    lapDist: c.phys.lapDist, totalDist: c.phys.totalDist, bestLap: c.bestLap,
    pitted: !!c.pitted || !!c.usedWet, _car: c,
  })), {
    raceLaps: G.raceLaps, trackLen: G.track.length, simTime: G.simTime,
    penalties: G.penalties || {}, mandatoryStop: G.raceLaps > 20,
  });
  cls.forEach(r => {
    const c = r.src._car;
    c.stewPen = r.pen || 0;
    c.dsq = r.status === 'dsq';
    c._cls = r;
  });
  const rows = cls.map(r => r.src._car);
  const winner = rows[0];
  if (G.scn) { scnEnd(cls); return; }        // (its own result screen; nothing here is a championship or a record)
  if (HAS_REPLAY) recFinish(cls);
  // Sanity check: the car that took the chequered flag first must be the
  // winner unless a time penalty, a disqualification or fewer laps put it
  // behind. If not, something upstream went wrong — keep a record of every
  // input so the cause can be traced (localStorage 'f1sim_lastrace').
  try {
    const flag = G.winnerId && G.cars.find(c => c.driver.id === G.winnerId);
    const fr = flag && flag._cls;
    const explained = !flag || flag === winner || (fr && (fr.status !== 'run' || fr.pen > 0 || fr.laps < cls[0].laps));
    const dump = { when: Date.now(), track: G.trackDef.id, raceLaps: G.raceLaps, L: G.track.length, flagId: G.winnerId || null,
      ok: !!explained, rows: cls.map(r => ({ id: r.id, pos: r.pos, st: r.status, laps: r.laps, t: r.time, pen: r.pen,
        lapCtr: r.src._car.phys.lap, dist: +(r.src._car.phys.totalDist / G.track.length).toFixed(3),
        finDist: r.src._car.finishDist != null ? +(r.src._car.finishDist / G.track.length).toFixed(3) : null,
        pit: !!r.src._car.pitted, wet: !!r.src._car.usedWet })) };
    localStorage.setItem('f1sim_lastrace', JSON.stringify(dump));
    if (!explained) console.warn('[classification] flag winner', G.winnerId, 'not P1 without a reason', dump);
  } catch (e) {}
  const myPos = rows.findIndex(r => r.driver && r.driver.player) + 1;
  // fastest race lap across the whole field (AI laps timed in stepSim)
  let flCar = null;
  G.cars.forEach(c => {
    if (c.bestLap != null && (!flCar || c.bestLap < flCar.bestLap)) flCar = c;
  });
  let nextLabel = null;
  if (G.seasonActive) {
    if (!G.seasonData.teamPoints) G.seasonData.teamPoints = {};
    if (!G.seasonData.history) G.seasonData.history = [];
    // championship points by finishing order, then move the calendar on
    rows.forEach((r,i) => {
      if (i < SEASON_POINTS.length) {
        const id = r.driver.id, team = r.driver.team;
        G.seasonData.points[id] = (G.seasonData.points[id] || 0) + SEASON_POINTS[i];
        G.seasonData.teamPoints[team] = (G.seasonData.teamPoints[team] || 0) + SEASON_POINTS[i];
      }
    });
    // (BUILD 124: no fastest-lap point — F1 dropped it from 2025)
    // (BUILD 132) the whole weekend kept for Past Seasons
    if (!G.seasonData.rounds) G.seasonData.rounds = [];
    G.seasonData.rounds.push({
      round: G.seasonData.round + 1, trackId: G.trackDef.id, gp: G.trackDef.gp, laps: G.raceLaps,
      proj: G.projFromLap || null, fl: flCar ? { id: flCar.driver.id, time: +flCar.bestLap.toFixed(3) } : null,
      quali: G.seasonData.quali || null,
      race: rows.map((r, i) => {
        const k = r._cls;
        const o = { p: i + 1, id: r.driver.id, st: k.status, laps: k.laps, txt: (i === 0 && k.status === 'run' ? fmtTime(k.corrected) : k.text) };
        if (r.stewPen) o.pen = r.stewPen;
        if (i < SEASON_POINTS.length) o.pts = SEASON_POINTS[i];
        if (r.driver.player) o.me = 1;
        return o;
      }),
    });
    G.seasonData.quali = null;
    G.seasonData.history.push({
      round: G.seasonData.round + 1,
      trackId: G.trackDef.id,
      gp: G.trackDef.gp,
      winnerId: rows[0].driver.id,
      playerPos: myPos,
      flId: flCar ? flCar.driver.id : null,
    });
    if (G.rivalCar) {
      const rid = G.rivalCar.driver.id, myId = G.player.driver.id;
      const pm = G.seasonData.points[myId] || 0, pr = G.seasonData.points[rid] || 0;
      const before = G.rivalStart.me - G.rivalStart.rv, after = pm - pr;
      const rPos = rows.indexOf(G.rivalCar) + 1;
      G.rivalRecap = 'TITLE: YOU ' + pm + ' · ' + rid + ' ' + pr + ' (' + (after >= 0 ? '+' : '') + after
        + ', was ' + (before >= 0 ? '+' : '') + before + ') · ' + rid + ' ' + (G.rivalCar.retired ? 'DNF' : 'P' + rPos);
    }
    G.seasonData.round++;
    G.seasonData.session = null;   // weekend done — next entry lands on standings
    G.seasonData.grid = null;
    G.champNews = checkClinch(G.seasonData);   // (BUILD 132) a title decided today?
    if (G.champNews.length && AUDIO.radioLine) {
      const me = G.player.driver, dn = G.champNews.find(n => n.kind === 'driver'), tn = G.champNews.find(n => n.kind === 'team');
      if (dn && dn.id === me.id) AUDIO.radioLine('champion', "That's it! You are the world champion!");
      else if (tn && tn.key === me.team) AUDIO.radioLine('champion_team', "And that's the constructors' title for the team. Champions!");
      else if (dn && titleState(G.seasonData).d2.id === me.id) AUDIO.radioLine('title_rival', "That's the title gone to your rival, I'm afraid.");
    }
    const kept = saveSeason();
    if (G.seasonData.round >= TRACKS.length) archiveSeason(G.seasonData);   // season over: into the archive
    clearRaceSnapshot();
    nextLabel = 'Standings';
    if (CR.on) { careerAfterRace(kept); nextLabel = 'Career home'; }
  }
  // Time gap for cars that never took the flag. They have no finishTime, so
  // work one out from how far behind they actually were and the pace they were
  // running: distance still to cover / their own average speed. Real timing
  // screens just say "+1 Lap", but the seconds are more use when you want to
  // know how close it was.
  const resRows = rows.map((r,i)=>{
    const k = r._cls;
    return {
      pos:i+1, name:r.driver.name, team:r.driver.team, me:!!r.driver.player,
      val: (i === 0 && k.status === 'run' ? fmtTime(k.corrected) : k.text)
         + (r.stewPen ? ' (incl. +' + r.stewPen + 's PEN)' : '')
         + (r === flCar ? ' · <span class="r-fl">FL</span>' : ''),
    };
  });
  // (BUILD 130) a result played out by the projection says so
  const projLap = G.projFromLap || null;
  G.projFromLap = null;
  const title = 'Race — ' + G.trackDef.gp
    + (projLap ? ' · PROJECTED: race ended on lap ' + projLap : '')
    + (flCar ? ' · FASTEST LAP: ' + tagOf(flCar.driver.id) + ' ' + fmtTime(flCar.bestLap) : '')
    + (G.rivalRecap ? ' · ' + G.rivalRecap : '');
  G.rivalRecap = null;
  if (myPos >= 1 && myPos <= 3) {
    // podium finish: celebrate first, results follow on Continue
    G.pendingResults = { title, rows: resRows, nextLabel };
    showPodium(myPos);
  } else {
    showResults(title, resRows, nextLabel);
    // prominent finish position headline for off-podium results
    $('results-title').textContent = projLap
      ? 'Projected P' + myPos + ' (race ended on lap ' + projLap + ')'
      : 'You finished P' + myPos;
  }
}

// ---------- podium celebration ----------
function showPodium(pos) {
  G.state = 'results';
  hud.classList.remove('active');
  banner.style.display = 'none';
  const me = playerDriver();
  const posEl = $('podium-pos');
  posEl.textContent = 'P' + pos;
  posEl.className = 'p' + pos;
  $('podium-name').textContent = me.name;
  $('podium-sub').textContent = pos === 1
    ? 'Winner of the ' + G.trackDef.gp
    : (pos === 2 ? 'Second' : 'Third') + ' in the ' + G.trackDef.gp;
  { const el = $('podium-three'), pr = G.pendingResults;
    if (el) el.innerHTML = pr ? pr.rows.slice(0, 3).map((x, i) => '<li class="' + (x.me ? 'me' : '') + '"><b>' + (i + 1) + '</b>' + teamSwatch(x.team) + '<span>' + psEsc(x.name) + '</span></li>').join('') : ''; }
  showScreen(null);
  // your car on its turntable behind the podium (not on phones: two 3D scenes is a lot to ask)
  if (!document.body.classList.contains('touch')) { try { studioSync('podium'); } catch (e) {} }
  $('podium-screen').classList.remove('hidden');
  if (!REDUCED_MOTION) startConfetti();
  playFanfare(pos);
}

$('podium-continue').addEventListener('click', () => {
  $('podium-screen').classList.add('hidden');
  stopConfetti();
  const pr = G.pendingResults;
  G.pendingResults = null;
  if (pr) showResults(pr.title, pr.rows, pr.nextLabel);
});

// original ascending beep fanfare (simple arpeggio, nothing copied)
function playFanfare(pos) {
  AUDIO.crash(0.1); // crowd-noise burst
  const seq = pos === 1
    ? [[523,0,0.18],[659,160,0.18],[784,320,0.18],[1047,480,0.55]]
    : pos === 2
    ? [[440,0,0.14],[554,150,0.14],[659,300,0.4]]
    : [[392,0,0.14],[494,150,0.14],[587,300,0.35]];
  seq.forEach(s => setTimeout(() => AUDIO.beep(s[0], s[2], 0.13), s[1]));
}

let confettiActive = false;
function startConfetti() {
  const cv = $('confetti-canvas');
  const ctx = cv.getContext && cv.getContext('2d');
  if (!ctx) return;
  cv.width = VW() || 800;
  cv.height = VH() || 600;
  const colors = ['#ffd12e','#e10600','#3671c6','#2ecc71','#ffffff','#a640ff'];
  const parts = [];
  for (let i = 0; i < 120; i++) parts.push({
    x: Math.random()*cv.width, y: -Math.random()*cv.height,
    vx: (Math.random()-0.5)*40, vy: 60 + Math.random()*120,
    w: 4 + Math.random()*5, h: 6 + Math.random()*8,
    rot: Math.random()*Math.PI*2, vr: (Math.random()-0.5)*6,
    color: colors[Math.floor(Math.random()*colors.length)],
  });
  const t0 = performance.now();
  let last = t0;
  confettiActive = true;
  function tick(now) {
    if (!confettiActive || $('podium-screen').classList.contains('hidden')) {
      confettiActive = false;
      return;
    }
    const dt = Math.min(0.05, (now - last)/1000);
    last = now;
    const respawn = now - t0 < 6000; // keep raining for ~6s
    ctx.clearRect(0, 0, cv.width, cv.height);
    let alive = false;
    for (const p of parts) {
      p.vy += 60*dt;                       // gravity
      p.x += p.vx*dt + Math.sin(now/400 + p.rot)*20*dt; // drift
      p.y += p.vy*dt;
      p.rot += p.vr*dt;
      if (p.y > cv.height + 20) {
        if (!respawn) continue;
        p.y = -20; p.x = Math.random()*cv.width;
        p.vy = 60 + Math.random()*120;
      }
      alive = true;
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.fillStyle = p.color;
      ctx.fillRect(-p.w/2, -p.h/2, p.w, p.h);
      ctx.restore();
    }
    if (!alive) { confettiActive = false; return; }
    requestAnimationFrame(tick);
  }
  requestAnimationFrame(tick);
}
function stopConfetti() { confettiActive = false; }

// BUILD 110: your best lap against the fastest AI lap of the session, so the
// difficulty can be judged (and tuned) by a number rather than a feeling
function paceCheckText() {
  const pl = G.player;
  if (!pl || !pl.bestLap || !G.cars) return '';
  let ai = null;
  if (G.mode === 'qualify' && G.qualiAITimes) {
    for (const q of G.qualiAITimes) if (q.time && (!ai || q.time < ai.t)) ai = { t: q.time, id: q.driver.id };
  } else {
    for (const c of G.cars) if (c !== pl && c.bestLap && (!ai || c.bestLap < ai.t)) ai = { t: c.bestLap, id: c.driver.id };
  }
  if (!ai) return '';
  const pct = (pl.bestLap / ai.t - 1) * 100;
  return 'PACE CHECK  ·  your best ' + fmtTime(pl.bestLap) + '  ·  fastest AI ' + fmtTime(ai.t) + ' (' + ai.id + ')  ·  '
    + (pct >= 0 ? '+' : '') + pct.toFixed(2) + '%  ·  AI ' + diffText(G.difficulty);
}
function showResults(title, rows, nextLabel) {
  G.state = 'results';
  hud.classList.remove('active');
  AUDIO.musicDuck(false); // session over — music returns
  const t0 = title.split(' — ')[0], est = /ESTIMATED/.test(t0);
  $('results-title').textContent = t0.replace(/ \(.*\)/, '') + ' results';
  $('results-sub').textContent = (title.split(' — ')[1] || '') + (est ? '. You skipped the session, so your time is an estimate.' : '');
  { const pc = $('results-pace'); if (pc) pc.textContent = paceCheckText(); }
  weekendSteps('results-steps', true); resultsMe(rows);
  renderChampNews();
  { const el = $('results-career'); if (el) { const h = CR.on && G.mode === 'race' ? CAREERUI.raceHTML() : ''; el.innerHTML = h; el.classList.toggle('hidden', !h); screens.results.classList.toggle('with-career', !!h); } }
  // a counted season race can't be run again: that would score the round twice
  $('btn-restart').classList.toggle('hidden', !!(G.seasonActive && G.mode === 'race'));
  const tbl = $('results-table');
  tbl.innerHTML = '';
  rows.forEach(r => {
    const div = document.createElement('div');
    div.className = 'res-row' + (r.me ? ' me' : '');
    const sw = '#' + TEAMS[r.team].color.toString(16).padStart(6,'0');
    div.innerHTML = '<span class="r-pos">'+r.pos+'</span>'
      + '<span style="width:5px;height:14px;border-radius:2px;background:'+sw+'"></span>'
      + '<span class="r-name">'+r.name+'</span><span class="r-time">'+r.val+'</span>';
    tbl.appendChild(div);
  });
  // "Continue" button drives the Grand Prix weekend forward
  const nextBtn = $('btn-next');
  if (nextLabel) {
    nextBtn.textContent = nextLabel;
    nextBtn.classList.remove('hidden');
  } else {
    nextBtn.classList.add('hidden');
  }
  if (HAS_REPLAY) REPLAYUI.button(G.mode === 'race');
  showScreen('results');
  showMyRow(tbl);
}
// your own row is always in view when a table opens
function showMyRow(tbl) { const me = tbl && tbl.querySelector('.res-row.me'); tbl.scrollTop = 0; if (me && me.offsetTop + me.offsetHeight > tbl.clientHeight) tbl.scrollTop = me.offsetTop - tbl.clientHeight / 2; }
// where you are in the weekend: practice, qualifying, race, championship
function weekendSteps(id, done) {
  const el = $(id); if (!el) return;
  el.classList.toggle('hidden', !G.weekend); if (!G.weekend) { el.innerHTML = ''; return; }
  const S = [['practice', 'Practice'], ['qualify', 'Qualifying'], ['race', 'Race']], at = S.findIndex(s => s[0] === G.mode) + (done ? 1 : 0);
  if (G.seasonActive) S.push(['table', CR.on ? 'Career' : 'Championship']);
  el.innerHTML = S.map((s, i) => '<li class="' + (i < at ? 'done' : i === at ? 'now' : '') + '"' + (i === at ? ' aria-current="step"' : '') + '>' + s[1] + (i < at ? '<span class="sr"> (done)</span>' : '') + '</li>').join('');
}
// the numbers about you, beside the classification
function resultsMe(rows) {
  const el = $('results-me'), p = G.player; if (!el) return;
  const at = rows.findIndex(r => r.me), out = [], f = (l, v, x) => out.push('<div><span>' + l + '</span><b>' + v + '</b>' + (x ? '<small>' + x + '</small>' : '') + '</div>');
  if (at >= 0) {
    f(G.mode === 'race' ? 'Finished' : 'Position', 'P' + (at + 1));
    const g = G.mode === 'race' && G.weekend && G.gpGrid ? G.gpGrid.indexOf(playerDriver().id) + 1 : 0;
    if (g > 0) { const d = g - at - 1; f('Started', 'P' + g, d ? (d > 0 ? 'gained ' + d : 'lost ' + -d) : 'held position'); }
    if (G.mode === 'race' && G.seasonActive) f('Points', at < SEASON_POINTS.length ? SEASON_POINTS[at] : 0, (G.seasonData.points[playerDriver().id] || 0) + ' this season');
    if (p && p.bestLap) f('Your best lap', fmtTime(p.bestLap));
  }
  el.innerHTML = out.join(''); el.classList.toggle('hidden', !out.length);
}

// (BUILD 132) a title decided in this race: the moment, on the results screen
function champLines(news, sd) {
  const me = playerDriver(), out = [];
  for (const n of news || []) {
    const togo = n.left > 0 ? 'with ' + n.left + (n.left === 1 ? ' race' : ' races') + ' to go' : 'at the final round';
    if (n.kind === 'driver') {
      const d = driverById(n.id), mine = n.id === me.id;
      out.push({ big: '\u{1F451} ' + (mine ? 'You are the World Champion' : (d ? d.name : n.id) + ' — World Champion'),
        small: (sd ? seasonTitle(sd) + ' · ' : '') + 'Drivers\' title clinched ' + togo, mine });
    } else {
      const mine = n.key === me.team;
      out.push({ big: '\u{1F451} ' + TEAMS[n.key].name + ' — Constructors\' Champions', small: (mine ? 'Your team · ' : '') + 'clinched ' + togo, mine });
    }
  }
  return out;
}
function renderChampNews() {
  const el = $('results-champ'); if (!el) return;
  const lines = G.mode === 'race' && G.seasonActive !== undefined ? champLines(G.champNews, G.seasonData) : [];
  el.classList.toggle('hidden', !lines.length);
  el.innerHTML = lines.map(l => '<div class="rc-big">' + l.big + '</div><div class="rc-small">' + l.small + '</div>').join('');
}

// advance the Grand Prix weekend: practice → qualify → race
function advanceWeekend() {
  if (!G.weekend) return;
  if (G.mode === 'practice') { G.mode = 'qualify'; saveSeasonProgress('qualify'); startSession(); }
  else if (G.mode === 'qualify') {
    G.mode = 'race'; G.raceType = 'full';
    saveSeasonProgress('race');   // stores the qualifying grid too
    startSession();
  }
}

// ---------- season mode (24-round championship of GP weekends) ----------
const SEASON_POINTS = [25,18,15,12,10,8,6,4,2,1];
// (2.2) two save slots, one engine: Season mode's own, and the career's.
const FREE_SEASON = 'f1sim_season';
function seasonKey() { return CR.on ? CAREER.SEASON_KEY : FREE_SEASON; }
function raceKey() { return CR.on ? CAREER.RACE_KEY : 'f1sim_race'; }
function readSlot(k) { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch (e) { return null; } }
function bothSlots() { return HAS_CAREER ? [FREE_SEASON, CAREER.SEASON_KEY] : [FREE_SEASON]; }
function loadSeason() {
  try { return JSON.parse(localStorage.getItem(seasonKey()) || 'null'); }
  catch(e) { return null; }
}
function saveSeason() {
  try { localStorage.setItem(seasonKey(), JSON.stringify(G.seasonData)); return true; }
  catch(e) { console.warn('[season] not saved', e); showBanner('NOT SAVED — THIS BROWSER\'S STORAGE IS FULL', 5, '#ff8a85', true); return false; }
}
function clearSeason() {
  try { localStorage.removeItem(seasonKey()); } catch(e) {}
}
// rebuild constructors' points from driver points (migration for old saves)
function rebuildTeamPoints(points) {
  const tp = {};
  DRIVERS.forEach(d => {
    const p = (points && points[d.id]) || 0;
    if (p) tp[d.team] = (tp[d.team] || 0) + p;
  });
  return tp;
}
// normalize a loaded save: old saves lack teamPoints/history (and, before
// BUILD 132, a season number and the per-round results)
function normalizeSeason(saved) {
  const points = saved.points || {};
  const sd = Object.assign({}, saved, {
    round: saved.round,
    points,
    teamPoints: saved.teamPoints || rebuildTeamPoints(points),
    history: saved.history || [],
    playerId: saved.playerId || null,
    session: saved.session || null,
    grid: saved.grid || null,
    rounds: saved.rounds || [],
    quali: saved.quali || null,
  });
  if (!sd.num) { sd.num = nextSeasonNum(); try { localStorage.setItem(seasonKey(), JSON.stringify(sd)); } catch (e) {} }
  return sd;
}
function freshSeason() {
  const me = playerDriver();
  return Object.assign({ num: nextSeasonNum(), name: null, started: Date.now(), round: 0, points: {}, teamPoints: {}, history: [],
           rounds: [], quali: null, session: null, grid: null, playerId: me.id }, CR.on ? { careerId: me.careerId, playerName: me.name } : {});
}

// ---------- past seasons (BUILD 132) ----------
// Every season gets a number (1, 2, 3 ... — and a name if you give it one).
// Each round keeps its full qualifying order and race classification. A season
// is archived when it's finished, or when a new one is started over it (kept
// as unfinished). Stored on this device (localStorage), ~100 KB a season.
const SEASON_ARCHIVE_KEY = 'outlap_seasons', SEASON_SEQ_KEY = 'outlap_season_seq';
function loadArchive() {
  try { const a = JSON.parse(localStorage.getItem(SEASON_ARCHIVE_KEY) || '[]'); return Array.isArray(a) ? a : []; } catch (e) { return []; }
}
function saveArchive(a) {
  try { localStorage.setItem(SEASON_ARCHIVE_KEY, JSON.stringify(a)); return true; }
  catch (e) { console.warn('[seasons] could not save the archive', e); return false; }
}
// the next season's number: one more than any season seen on this device
function nextSeasonNum() {
  let n = 0;
  try { n = parseInt(localStorage.getItem(SEASON_SEQ_KEY) || '0', 10) || 0; } catch (e) {}
  loadArchive().forEach(x => { if (x.num > n) n = x.num; });
  bothSlots().forEach(k => { const cur = readSlot(k); if (cur && cur.num > n) n = cur.num; });
  n += 1;
  try { localStorage.setItem(SEASON_SEQ_KEY, String(n)); } catch (e) {}
  return n;
}
function seasonTitle(sd) { return 'Season ' + sd.num + (sd.name ? ' — ' + sd.name : ''); }
// final (or current) championship order
function seasonOrders(sd) {
  const pts = sd.points || {}, tp = sd.teamPoints || {};
  const drivers = Object.keys(pts).concat(DRIVERS.map(d => d.id)).filter((v, i, a) => a.indexOf(v) === i)
    .sort((a, b) => (pts[b] || 0) - (pts[a] || 0)).map(id => ({ id, pts: pts[id] || 0 }));
  const teams = Object.keys(TEAMS).sort((a, b) => (tp[b] || 0) - (tp[a] || 0)).map(k => ({ key: k, pts: tp[k] || 0 }));
  return { drivers, teams };
}
// ---------- championship clinch (BUILD 132) ----------
// A title is won the moment nobody can catch the leader with the races left:
// 25 a race for a driver (no fastest-lap point since 2025), 43 for a team
// (25 + 18). Level on points at the end: more wins takes it.
const MAX_DRV_PTS = 25, MAX_TEAM_PTS = 43;
function seasonWins(sd, id, team) {
  let n = 0;
  (sd.history || []).forEach(h => { const d = DRIVERS.find(x => x.id === h.winnerId); if (id ? h.winnerId === id : (d && d.team === team)) n++; });
  return n;
}
function titleState(sd) {
  const left = Math.max(0, TRACKS.length - sd.round), o = seasonOrders(sd);
  let [d1, d2] = o.drivers, [t1, t2] = o.teams;
  if (left === 0 && d1.pts === d2.pts && seasonWins(sd, d2.id) > seasonWins(sd, d1.id)) [d1, d2] = [d2, d1];
  if (left === 0 && t1.pts === t2.pts && seasonWins(sd, null, t2.key) > seasonWins(sd, null, t1.key)) [t1, t2] = [t2, t1];
  return { left, d1, d2, t1, t2, dGap: d1.pts - d2.pts, tGap: t1.pts - t2.pts,
    dDone: left === 0 ? d1.pts > 0 : d1.pts - d2.pts > MAX_DRV_PTS * left,
    tDone: left === 0 ? t1.pts > 0 : t1.pts - t2.pts > MAX_TEAM_PTS * left };
}
// after a round: record (and return) any title decided by it
function checkClinch(sd) {
  sd.clinch = sd.clinch || {};
  const st = titleState(sd), out = [];
  if (!sd.clinch.driver && st.dDone) { sd.clinch.driver = { id: st.d1.id, round: sd.round, left: st.left }; out.push({ kind: 'driver', id: st.d1.id, left: st.left }); }
  if (!sd.clinch.team && st.tDone) { sd.clinch.team = { key: st.t1.key, round: sd.round, left: st.left }; out.push({ kind: 'team', key: st.t1.key, left: st.left }); }
  return out;
}
// before the next round: who can settle it there, and is it a decider?
function clinchPreview(sd) {
  const st = titleState(sd), lines = [], gp = TRACKS[sd.round] ? TRACKS[sd.round].gp : '';
  if (st.left <= 0) return lines;
  const nm = id => { const d = driverById(id); return d ? d.name : id; };
  const cl = sd.clinch || {};
  if (!cl.driver && st.d1.pts > 0) {
    if (st.left === 1) lines.push({ kind: 'decider', text: 'TITLE DECIDER at the ' + gp + ' — ' + nm(st.d1.id) + ' leads ' + nm(st.d2.id) + ' by ' + st.dGap + (st.dGap === 1 ? ' point' : ' points'), me: [st.d1.id, st.d2.id].includes(playerDriver().id) });
    else if (st.dGap + MAX_DRV_PTS > MAX_DRV_PTS * (st.left - 1)) {
      const need = MAX_DRV_PTS * (st.left - 1) - st.dGap + 1;
      lines.push({ kind: 'can', text: nm(st.d1.id) + ' can clinch the title at the ' + gp + ' — ' + (need > 0
        ? 'by outscoring ' + nm(st.d2.id) + ' by ' + need + '+ ' + (need === 1 ? 'point' : 'points')
        : 'unless ' + nm(st.d2.id) + ' outscores them by more than ' + (-need) + (need === -1 ? ' point' : ' points')), me: st.d1.id === playerDriver().id });
    }
  }
  if (!cl.team && st.t1.pts > 0 && st.left > 1 && st.tGap + MAX_TEAM_PTS > MAX_TEAM_PTS * (st.left - 1)) {
    const need = MAX_TEAM_PTS * (st.left - 1) - st.tGap + 1;
    lines.push({ kind: 'canTeam', text: TEAMS[st.t1.key].name + ' can clinch the constructors\' title at the ' + gp + ' — ' + (need > 0
      ? 'by outscoring ' + TEAMS[st.t2.key].name + ' by ' + need + '+'
      : 'unless ' + TEAMS[st.t2.key].name + ' outscore them by more than ' + (-need)), me: st.t1.key === playerDriver().team });
  }
  return lines;
}

// put a season (finished or not) into the archive, replacing any older copy
function archiveSeason(sd) {
  if (!sd || !sd.num || !(sd.round > 0)) return;
  const a = loadArchive().filter(x => x.num !== sd.num);
  const me = DRIVERS.find(d => d.id === sd.playerId);
  a.push({
    num: sd.num, name: sd.name || null, started: sd.started || null, ended: Date.now(),
    done: sd.round >= TRACKS.length, roundsDone: sd.round, total: TRACKS.length,
    playerId: sd.playerId || null, playerName: sd.playerName || (me ? me.name : sd.playerId), playerTeam: me ? me.team : null, careerId: sd.careerId || undefined,
    points: sd.points, teamPoints: sd.teamPoints, history: sd.history || [], rounds: sd.rounds || [],
    clinch: sd.clinch || null,
  });
  a.sort((x, y) => x.num - y.num);
  if (!saveArchive(a)) {
    // out of room: keep the results, drop the qualifying detail of the oldest seasons
    for (const x of a) { if (x.rounds) x.rounds.forEach(r => { r.quali = null; }); if (saveArchive(a)) break; }
  }
}
// the saved season about to be replaced by a new one goes to the archive first
function archiveSavedSeason() {
  const saved = loadSeason();
  if (saved && typeof saved.round === 'number' && saved.round > 0) archiveSeason(normalizeSeason(saved));
}
// qualifying rows as kept for a round
// (kept compact: names and teams come from the driver list; flags only when set)
function qualiRecord(rows) {
  return rows.map((r, i) => {
    const o = { p: i + 1, id: r.id, time: (r.time > 0 && r.time < 9999) ? +r.time.toFixed(3) : null };
    if (r.tyre) o.tyre = r.tyre;
    if (r.me) o.me = 1;
    if (r.est) o.est = 1;
    return o;
  });
}

// Put a restored car back into the pit machine if it was saved in the pit
// lane. Snapshots from before BUILD 102 carry no pit state, so a car found
// inside the pit complex is handed to the pit machine too (stopping at its box
// if it hasn't reached it yet, otherwise driving out) — never left "on track"
// in the lane, where the track logic dragged it along the pit wall.
function restorePitState(car, cs) {
  const p = car.phys, t = G.track;
  if (car.retired || car.finished) return;
  let st = cs.pitState || null;
  const lat = t.lateral(p.x, p.z, p.trackIdx);
  const pSide = typeof pitSideAt === 'function' ? (pitSideAt(t, p.lapDist) || pitLaneGeom(t).side) : -1;
  if (!st && typeof inPitComplex === 'function' && inPitComplex(t, p.trackIdx, lat) && lat * pSide > t.width / 2 + 1.0) {
    const g = pitLaneGeom(t), sNow = pitS(t, p.lapDist);
    const boxS = (g.boxS && g.boxS[car.driver.team] != null) ? g.boxS[car.driver.team] : g.sBox;
    st = (sNow < boxS - 2 && !car.driveThrough) ? 'entering' : 'exiting';
  }
  if (!st) return;
  car.pitState = st; car.pitArmed = true; car.pitArmLap = null;
  p.inPit = true;
  car.pitLaneStart = G.simTime - (cs.pitLaneAgo != null ? cs.pitLaneAgo : 0);
  if (cs.boxCall) car.boxCall = cs.boxCall;
  if (st === 'stopped') {
    p.speed = 0;
    car.pitStopStart = G.simTime;
    if (car.driver.player) {
      // the release-lights game starts again from the top
      car.pitTimer = 99;
      G.pitGame = { t: 0, lights: 0, holdT: 0.45 + Math.random() * 0.85, done: false,
                    pressed: false, stationary: 0, msg: pitGamePrompt() };
    } else car.pitTimer = cs.pitTimer != null ? Math.max(0.5, cs.pitTimer) : 2.5;
  } else p.speed = Math.min(p.speed, 22);
}

// rebuild a race mid-flight from a snapshot: every car back where it was, on
// the tyres it was using, with its wear, damage to its strategy and penalties
function restoreRace(snap) {
  const t = G.track;
  G.raceLaps = snap.raceLaps;
  setTyreWearScale(tyreWearScaleFor(G.raceLaps));
  G.difficulty = snap.difficulty != null ? snap.difficulty : G.difficulty;
  G.simTime = snap.simTime || 0;
  G.firstFinish = snap.firstFinish || null; G.winnerId = snap.winnerId || null;
  G.penalties = snap.penalties || {};
  G.raceFL = snap.raceFL ? { time: snap.raceFL.time, id: snap.raceFL.id } : null;
  if (snap.weather) { G.weather = snap.weather; setWetness(G.weather.wetness); applyWeatherVisuals(); }

  snap.cars.forEach(cs => {
    const d = driverById(cs.id);
    if (!d) return;
    const car = makeCar(d, t);
    const p = car.phys;
    p.x = cs.x; p.z = cs.z; p.heading = cs.heading; p.speed = cs.speed;
    p.trackIdx = t.nearest(cs.x, cs.z, null);
    p.lapDist = t.dist[p.trackIdx];
    p.totalDist = cs.totalDist;
    p.lap = cs.lap;
    // where this car last crossed the line (saves can be mid-lap now: using
    // the save point itself made the next real crossing look too soon after
    // it, so that lap was never counted and the car ran a lap short)
    p._lastCrossDist = cs.totalDist - p.lapDist;
    p.setTyre(cs.compound);            // resets wear/temp, so restore them after
    p.tyreWearKm = cs.wear; p.tyreTemp = cs.temp;
    car.finished = cs.finished; car.finishTime = cs.finishTime; car.bestLap = cs.bestLap;
    p.finished = !!cs.finished; car.lapsDone = cs.lapsDone;
    car.pitted = cs.pitted; car.pitted2 = cs.pitted2; car.usedWet = !!cs.usedWet; car.finishDist = cs.finishDist;
    car.pitPlan = cs.pitPlan ? cs.pitPlan.slice() : null;
    car.pitCompound = cs.pitCompound; car.pitLap = cs.pitLap; car.pitLap2 = cs.pitLap2;
    car.pitLaps = cs.pitLaps ? cs.pitLaps.slice() : null; car._dryMask = cs.dryMask || 0;
    car.limitStrikes = cs.limitStrikes; car.collCount = cs.collCount;
    car.driveThroughServed = cs.dtServed;
    car._lapStart = cs.lapStart; car.curLapStart = cs.curLapStart;
    // damage, retirements and outstanding stewards' business
    p.dmgWing = cs.dmgWing || 0; p.dmgFloor = cs.dmgFloor || 0; p.puncture = cs.puncture || 0;
    car.dsq = !!cs.dsq; car.stewPen = cs.stewPen || 0;
    car.driveThrough = !!cs.driveThrough; car.dtDue = cs.dtDue != null ? cs.dtDue : (car.driveThrough && d.player ? car.phys.lap + 1 : null);
    car.pitArmed = !!cs.pitArmed; car.pitArmLap = cs.pitArmLap != null ? cs.pitArmLap : null;
    restorePitState(car, cs);
    if (cs.retired) {
      car.retired = true; p.dead = true; p.speed = 0;
      car.retireAt = G.simTime - 10;           // hidden straight away, stays OUT on the tower
      if (car.mesh) car.mesh.visible = false;
    }
    // a restored AI is already mid-race: no grid-lane blend, no launch phase
    if (car.ai) { car.ai.laneBlend = 1; car.ai.launchT = 0; }
    G.cars.push(car);
    if (d.player) G.player = car;
  });

  const pl = snap.player || {};
  if (G.player) {
    G.player.lapTimes = pl.lapTimes || [];
    G.player.bestLap = pl.bestLap || null;
    G.player.bestLapTyre = pl.bestLapTyre || null;
  }
  G.sectorSB = pl.sectorSB || [null,null,null];
  G.pbLapSectors = pl.pbLapSectors || [null,null,null];
  G.sectorPB = pl.sectorPB || [null,null,null];
  G.bestCheckpoints = pl.bestCheckpoints || null;
  G.refCheckpoints = pl.refCheckpoints || null;
  G.refTime = pl.refTime || null;
  const tm = pl.timing;
  if (tm && G.player) {
    // BUILD 105: the race is now saved mid-lap (quit / app switch), so the lap
    // in progress carries on: same lap clock, same sector, same delta. It used
    // to restart the lap clock on resume — fine when saves only happened on the
    // line, wrong (lap time, sectors and delta all off) once they didn't.
    G.player.curLapStart = tm.curLapStart;
    G.player.lapInvalid = !!tm.lapInvalid;
    G.curCheckpoints = (tm.curCheckpoints || []).slice();
    if (G.curCheckpoints.length && G.curCheckpoints.length <= 51) G.curCheckpoints = [];   // pre-BUILD-106 resolution
    G.curSectors = (tm.curSectors || [null,null,null]).slice();
    G.curSectorCls = (tm.curSectorCls || [null,null,null]).slice();
    G.curSec = tm.curSec || 0;
    G.sectorEntryTime = G.simTime - (tm.sectorAgo || 0);
    G.sectorHold = 0;
    for (let i = 0; i < 3; i++) {
      const el = $('sec' + i); if (!el) continue;
      if (G.curSectors[i] != null) { el.textContent = 'S' + (i+1) + ' ' + G.curSectors[i].toFixed(1); el.className = 'sec ' + (G.curSectorCls[i] || 'slow'); }
      else { el.textContent = 'S' + (i+1) + ' --.-'; el.className = 'sec'; }
    }
    if (tm.deltaText) { const d = $('delta-time'); d.textContent = tm.deltaText; d.className = tm.deltaCls || 't-val'; }
  } else {
    // older save (made on the line): the lap starts here
    G.curSectors = [null,null,null];
    G.curSectorCls = [null,null,null];
    G.curSec = 0;
    G.sectorEntryTime = G.simTime;
    G.sectorHold = 0;
    G.curCheckpoints = [];
    if (G.player) G.player.curLapStart = G.simTime;
  }
  if (G.player && G.player.lapTimes && G.player.lapTimes.length) {
    const lt = G.player.lapTimes[G.player.lapTimes.length - 1];
    const v = typeof lt === 'number' ? lt : (lt && lt.time);
    if (v) $('last-time').textContent = fmtTime(v);
  }
  if (pl.bestLap) $('best-time').textContent = fmtTime(pl.bestLap);

  setupRival();
  // race control: the neutralisation (if any), failures still to come
  G.incidents = snap.incidents || G.incidents || 'realistic';
  if (typeof rcRestore === 'function') rcRestore(G, snap.rc, snap.rcCars);
  // straight back to green — no countdown, no tyre picker
  G.countdown = null;
  G.raceStarted = true;
  G.state = 'driving';
  const changed = (snap.difficulty != null && Math.abs(snap.difficulty - racePrefs.difficulty) > 1e-6) || (snap.raceDist && snap.raceDist !== racePrefs.raceDist);
  showBanner((G.player && G.player.pitState ? 'RESUMING IN THE PIT LANE — LAP ' : 'RESUMING — LAP ') + Math.min(G.player ? G.player.phys.lap : 1, G.raceLaps) + ' / ' + G.raceLaps, 2.5, '#ffd12e');
  if (changed) stewardMsg('Resumed race keeps its original settings — your new difficulty / distance apply from the next session', 'limits');
}

// ---------- mid-race snapshot (season only, written once per lap) ----------
const RACE_SNAP_V = 1;                  // (the key: raceKey())

function saveRaceSnapshot() {
  if (!G.seasonActive || G.mode !== 'race' || !G.raceStarted) return;
  try {
    const snap = {
      v: RACE_SNAP_V,
      round: G.seasonData.round,
      trackId: G.trackDef.id,
      raceLaps: G.raceLaps,
      raceDist: G.raceDist,
      difficulty: G.difficulty,
      simTime: G.simTime,
      firstFinish: G.firstFinish, winnerId: G.winnerId || null,
      weather: JSON.parse(JSON.stringify(G.weather)),
      penalties: G.penalties,
      cars: G.cars.map(c => ({
        id: c.driver.id,
        x: c.phys.x, z: c.phys.z, heading: c.phys.heading, speed: c.phys.speed,
        lap: c.phys.lap, totalDist: c.phys.totalDist,
        compound: c.phys.compound, wear: c.phys.tyreWearKm, temp: c.phys.tyreTemp,
        finished: c.finished, finishTime: c.finishTime, bestLap: c.bestLap, lapsDone: c.lapsDone,
        pitted: c.pitted, pitted2: c.pitted2, pitPlan: c.pitPlan || null, usedWet: !!c.usedWet, finishDist: c.finishDist,
        pitCompound: c.pitCompound, pitLap: c.pitLap, pitLap2: c.pitLap2, pitLaps: c.pitLaps || null, dryMask: c._dryMask || 0,
        limitStrikes: c.limitStrikes || 0, collCount: c.collCount || 0,
        dtServed: !!c.driveThroughServed,
        lapStart: c._lapStart || 0, curLapStart: c.curLapStart || 0,
        // full race state: damage, retirements, outstanding pit calls/penalties
        dmgWing: c.phys.dmgWing || 0, dmgFloor: c.phys.dmgFloor || 0,
        puncture: c.phys.puncture || 0,
        retired: !!c.retired, dsq: !!c.dsq,
        driveThrough: !!c.driveThrough, dtDue: c.dtDue != null ? c.dtDue : null,
        pitArmed: !!c.pitArmed, pitArmLap: c.pitArmLap != null ? c.pitArmLap : null,
        stewPen: c.stewPen || 0,
        // pit-lane state, so a car saved mid-stop resumes IN the pit lane
        pitState: c.pitState || null, inPit: !!c.phys.inPit,
        pitTimer: c.pitTimer != null ? c.pitTimer : null,
        pitLaneAgo: c.pitLaneStart != null ? G.simTime - c.pitLaneStart : null,
        boxCall: c.boxCall || null,
      })),
      raceFL: G.raceFL ? { time: G.raceFL.time, id: G.raceFL.id } : null,
      incidents: G.incidents || 'realistic',
      rc: typeof rcSnapshot === 'function' ? rcSnapshot(G) : null,
      rcCars: typeof rcCarSnapshot === 'function' ? Object.fromEntries(G.cars.map(c => [c.driver.id, rcCarSnapshot(c)])) : null,
      player: {
        lapTimes: G.player.lapTimes, bestLap: G.player.bestLap, bestLapTyre: G.player.bestLapTyre,
        // the lap in progress (saves can now happen mid-lap)
        timing: {
          curLapStart: G.player.curLapStart, lapInvalid: !!G.player.lapInvalid,
          curCheckpoints: G.curCheckpoints || [], curSectors: G.curSectors || [null,null,null],
          curSectorCls: G.curSectorCls || [null,null,null], curSec: G.curSec || 0,
          sectorAgo: G.simTime - (G.sectorEntryTime || G.simTime),
          deltaText: ($('delta-time') || {}).textContent || null, deltaCls: ($('delta-time') || {}).className || null,
        },
        sectorSB: G.sectorSB, pbLapSectors: G.pbLapSectors, sectorPB: G.sectorPB,
        bestCheckpoints: G.bestCheckpoints, refCheckpoints: G.refCheckpoints, refTime: G.refTime,
      },
    };
    localStorage.setItem(raceKey(), JSON.stringify(snap));
  } catch(e) {}
}
function loadRaceSnapshot() {
  try {
    const s = JSON.parse(localStorage.getItem(raceKey()) || 'null');
    return (s && s.v === RACE_SNAP_V) ? s : null;
  } catch(e) { return null; }
}
function clearRaceSnapshot() { try { localStorage.removeItem(raceKey()); } catch(e) {} }

// remember exactly where we are inside a weekend, so quitting mid-session
// resumes there instead of restarting the round
function saveSeasonProgress(session) {
  if (!G.seasonActive) return;
  G.seasonData.session = session;
  G.seasonData.grid = G.gpGrid || null;
  saveSeason();
}

function openSeason() {
  const saved = loadSeason();
  const inProgress = saved && typeof saved.round === 'number' && saved.round < TRACKS.length
    && (saved.round > 0 || saved.session);
  if (inProgress) {
    G.seasonData = normalizeSeason(saved);
    // a season is raced in one seat: resume as the driver it was started with
    if (saved.playerId) { G.seasonData.playerId = saved.playerId; setPlayerDriver(saved.playerId, true); }
    if (G.seasonData.session) {
      // mid-weekend: drop straight back into the session that was running
      G.weekend = true;
      G.seasonActive = true;
      G.trackDef = TRACKS[G.seasonData.round];
      G.mode = G.seasonData.session;
      G.gpGrid = G.seasonData.grid || null;
      // a race in progress resumes exactly where it stopped
      const rs = loadRaceSnapshot();
      G.pendingRaceSnap = (G.mode === 'race' && rs && rs.round === G.seasonData.round
        && rs.trackId === G.trackDef.id) ? rs : null;
      startSession();
    } else {
      showStandings();   // between rounds
    }
  } else {
    archiveSavedSeason();
    clearSeason();
    G.seasonData = freshSeason();
    startSeasonRound();
  }
}
function startSeasonRound() {
  const def = TRACKS[G.seasonData.round];
  if (!def) { showStandings(); return; } // calendar exhausted → season complete
  G.weekend = true;
  G.seasonActive = true;
  G.trackDef = def;
  G.mode = 'practice';
  G.gpGrid = null;
  clearRaceSnapshot();   // new weekend — any old race snapshot is stale
  saveSeasonProgress('practice');
  startSession();
  if (G.seasonData.round === 0) showBanner(seasonTitle(G.seasonData).toUpperCase() + ' — ROUND 1', 2.6, '#ffd12e');
}
let standingsView = 'drivers'; // drivers | teams | calendar
function swatchHtml(hex) {
  return '<span style="width:5px;height:14px;border-radius:2px;background:'+hex+'"></span>';
}
function teamSwatch(teamKey) {
  return swatchHtml('#' + TEAMS[teamKey].color.toString(16).padStart(6,'0'));
}
function renderStandingsTable() {
  const sd = G.seasonData;
  const tbl = $('standings-table');
  tbl.innerHTML = '';
  if (standingsView === 'teams') {
    const tp = sd.teamPoints || {};
    const order = Object.keys(TEAMS).sort((a,b) => (tp[b]||0) - (tp[a]||0));
    order.forEach((key,i) => {
      const div = document.createElement('div');
      div.className = 'res-row' + (key === playerDriver().team ? ' me' : '');
      const crownT = sd.clinch && sd.clinch.team && sd.clinch.team.key === key ? ' \u{1F451}' : '';
      div.innerHTML = '<span class="r-pos">'+(i+1)+'</span>'
        + teamSwatch(key)
        + '<span class="r-name">'+TEAMS[key].name+crownT+'</span><span class="r-time">'+(tp[key]||0)+' pts</span>';
      tbl.appendChild(div);
    });
  } else if (standingsView === 'calendar') {
    const hist = sd.history || [];
    TRACKS.forEach((def,i) => {
      const h = hist.find(e => e.round === def.round) || (i < sd.round ? hist[i] : null);
      const isNext = !h && i === sd.round;
      const div = document.createElement('div');
      div.className = 'res-row' + (isNext ? ' me' : '');
      let val, sw = '<span style="width:5px;height:14px"></span>';
      if (h) {
        const winner = DRIVERS.find(d => d.id === h.winnerId);
        if (winner) sw = teamSwatch(winner.team);
        val = 'W: ' + tagOf(h.winnerId) + ' · You: P' + h.playerPos
          + (h.flId ? ' · <span class="r-fl">FL ' + tagOf(h.flId) + '</span>' : '');
      } else if (isNext) {
        val = 'NEXT →';
      } else {
        val = '—';
        div.style.opacity = '0.45';
      }
      div.innerHTML = '<span class="r-pos">'+def.round+'</span>' + sw
        + '<span class="r-name">'+def.gp+'</span><span class="r-time">'+val+'</span>';
      tbl.appendChild(div);
    });
  } else {
    const order = DRIVERS.slice().sort((a,b) => (sd.points[b.id]||0) - (sd.points[a.id]||0));
    order.forEach((d,i) => {
      const div = document.createElement('div');
      div.className = 'res-row' + (d.player ? ' me' : '');
      const crownD = sd.clinch && sd.clinch.driver && sd.clinch.driver.id === d.id ? ' \u{1F451}' : '';
      div.innerHTML = '<span class="r-pos">'+(i+1)+'</span>'
        + teamSwatch(d.team)
        + '<span class="r-name">'+psEsc(driverById(d.id).name)+crownD+'</span><span class="r-time">'+(sd.points[d.id]||0)+' pts</span>';
      tbl.appendChild(div);
    });
  }
}
function setStandingsView(view) {
  standingsView = view;
  [['st-view-drivers','drivers'],['st-view-teams','teams'],['st-view-calendar','calendar']].forEach(([id,v]) => {
    $(id).classList.toggle('selected', v === view); $(id).setAttribute('aria-pressed', v === view);
  });
  renderStandingsTable(); showMyRow($('standings-table'));
}
$('st-view-drivers').addEventListener('click', () => setStandingsView('drivers'));
$('st-view-teams').addEventListener('click', () => setStandingsView('teams'));
$('st-view-calendar').addEventListener('click', () => setStandingsView('calendar'));
function showStandings() {
  const sd = G.seasonData;
  if (!sd.teamPoints) sd.teamPoints = rebuildTeamPoints(sd.points);
  if (!sd.history) sd.history = [];
  const done = sd.round >= TRACKS.length || !TRACKS[sd.round];
  const order = DRIVERS.slice().sort((a,b) => (sd.points[b.id]||0) - (sd.points[a.id]||0));
  $('standings-sub').textContent = (CR.on && CM.state.season ? 'Career season ' + CM.state.season.index : seasonTitle(sd)) + ' · ' + (done
    ? 'Season complete. Champion: ' + driverById(order[0].id).name
    : 'After round ' + sd.round + ' of ' + TRACKS.length);
  // (BUILD 132) champions decided, or who can settle it next time out
  {
    const el = $('standings-title'), cl = sd.clinch || {}, parts = [];
    const nm = id => { const d = driverById(id); return d ? d.name : id; };
    if (cl.driver) parts.push('\u{1F451} ' + nm(cl.driver.id) + ' — World Champion · clinched in Round ' + cl.driver.round);
    if (cl.team) parts.push('\u{1F451} ' + TEAMS[cl.team.key].name + ' — Constructors\' Champions · clinched in Round ' + cl.team.round);
    if (!done) clinchPreview(sd).forEach(l => parts.push(l.text));
    if (el) el.innerHTML = parts.map(p => '<div>' + psEsc(p) + '</div>').join('');
  }
  setStandingsView('drivers'); // default view is always Drivers
  if (!done) $('btn-nextround').innerHTML = 'Next round<small>' + psEsc(TRACKS[sd.round].gp) + ', ' + (sd.round + 1) + ' of ' + TRACKS.length + '</small>';
  $('btn-nextround').classList.toggle('hidden', done);
  $('btn-newseason').classList.toggle('hidden', CR.on);
  { const b = $('btn-career-home'); if (b) b.classList.toggle('hidden', !CR.on); }
  hud.classList.remove('active');
  showScreen('standings');
  showMyRow($('standings-table'));
}
$('btn-nextround').addEventListener('click', startSeasonRound);
$('btn-newseason').addEventListener('click', () => {
  archiveSavedSeason();   // (BUILD 132) the old one is kept, finished or not
  clearSeason();
  clearRaceSnapshot();
  G.seasonData = freshSeason();
  startSeasonRound();
});
$('btn-standings-menu').addEventListener('click', backToMenu);
{ const b = $('btn-career-home'); if (b) b.addEventListener('click', () => CAREERUI.home()); }

// ---------- driver career (2.2: career.js, careerui.js) ----------
// The career IS Season mode, run in its own save slot (seasonKey / raceKey).
// This is the bridge: step in and out of it, pass each result on, and start,
// resume or finish its seasons.
const CM = HAS_CAREER ? new CAREER.CareerManager(CAREER.makeEnv({ TEAMS, TEAM_PACE, DRIVERS, TRACKS, carPace }), (() => { try { return window.localStorage; } catch (e) { return null; } })()) : null;
function careerPrefs() { if (CM && CM.state) { CM.state.settings.difficulty = racePrefs.difficulty; CM.state.settings.raceDist = racePrefs.raceDist; careerSave(); } }
function careerSave() { const ok = CM.save(); CR.warn = ok ? '' : CM.saveError; return ok; }
function careerCar() {
  const st = CM.state, id = st.season ? st.season.seat : st.contract.seat, seat = DRIVERS.find(d => d.id === id), p = st.profile;
  return seat && Object.assign(Object.create(seat), { name: p.name, code: p.code, number: p.number, careerId: st.id });
}
function careerSeat() {
  const st = CM.state, id = st.season ? st.season.seat : st.contract.seat;
  CR.me = careerCar();
  CR.re = new RegExp('\\b' + id + '\\b', 'g');
  setPlayerDriver(id, true);
}
function enterCareer() {
  if (!CM || !CM.state) return false;
  if (!CR.on) {
    CR.prev = { seat: (DRIVERS.find(d => d.player) || DRIVERS[0]).id, prefs: { difficulty: racePrefs.difficulty, raceDist: racePrefs.raceDist } };
    CR.on = true;
    racePrefs.difficulty = CM.state.settings.difficulty; racePrefs.raceDist = CM.state.settings.raceDist;
    applyRacePrefs(); syncDiffUI(); syncDistButtons();
  }
  careerSeat();
  const sd = loadSeason();
  G.seasonData = sd && typeof sd.round === 'number' ? normalizeSeason(sd) : { round: 0, points: {}, teamPoints: {}, history: [], rounds: [] };
  if (CM.state.phase === 'season') CM.sync(G.seasonData);
  return true;
}
function leaveCareer() {
  if (!CR.on) return;
  CR.on = false; CR.me = null;
  Object.assign(racePrefs, CR.prev.prefs); applyRacePrefs(); syncDiffUI(); syncDistButtons();
  setPlayerDriver(CR.prev.seat, true);
  CR.prev = null;
  const sd = loadSeason();                                  // Season mode's own save again
  G.seasonData = sd && typeof sd.round === 'number' ? normalizeSeason(sd) : { round: 0, points: {}, teamPoints: {}, history: [] };
}
// is the career's season where the career says it is?  ok | missing
function careerSeasonOK() { const sd = G.seasonData; return CM.state.phase !== 'season' || (sd && sd.num === CM.state.season.num && Array.isArray(sd.rounds) && sd.rounds.length === sd.round); }
function careerAfterRace(kept) {
  CM.sync(G.seasonData);
  CR.last = CM.view && CM.view.ledger.length ? { row: CM.view.ledger[CM.view.ledger.length - 1], rep: CM.state.rep } : null;
  if (G.seasonData.round >= TRACKS.length) { const h = CM.finishSeason(G.seasonData); if (CR.last) CR.last.end = h; }
  const ok = careerSave();
  if (!kept) CR.warn = 'This race was not saved: this browser\'s storage is full. Export your career now, or free some space.';
  if (!ok || !kept) showBanner('CAREER NOT SAVED', 5, '#ff8a85', true);
}
// the one button: whatever comes next in this career
function careerContinue() {
  if (!enterCareer()) return;
  const st = CM.state;
  if (st.phase === 'review') { CAREERUI.review(); return; }
  if (st.phase === 'ready') {
    archiveSavedSeason(); clearSeason(); clearRaceSnapshot();
    G.seasonData = freshSeason(); CM.beginSeason(G.seasonData.num); saveSeason(); careerSave();
    startSeasonRound(); return;
  }
  if (!careerSeasonOK()) { CAREERUI.home(); return; }        // (the dashboard explains and offers a way out)
  if (G.seasonData.round >= TRACKS.length) { CM.finishSeason(G.seasonData); careerSave(); CAREERUI.review(); return; }
  if (G.seasonData.session) openSeason(); else startSeasonRound();
}
// the season's own save is gone or unreadable: run that season again from round 1
function careerRestartSeason() {
  enterCareer(); clearSeason(); clearRaceSnapshot();
  G.seasonData = freshSeason(); CM.beginSeason(G.seasonData.num); saveSeason(); careerSave(); CAREERUI.home();
}
function careerRetire() {                                    // -> finished careers; the season so far goes to Past Seasons
  enterCareer(); archiveSavedSeason();
  if (!CM.archive()) { CR.warn = CM.saveError; return false; }
  clearSeason(); clearRaceSnapshot(); return true;
}
function careerCreate(f) {
  if (CM.state && !careerRetire()) return false;
  leaveCareer(); CM.create(f); careerSave(); enterCareer(); return true;
}
function careerExport() { enterCareer(); return CM.exportJSON(CM.state.phase === 'season' ? loadSeason() : null, loadArchive()); }
// all or nothing: if any part can't be written, everything goes back as it was
function careerImport(txt) {
  const x = CAREER.CareerManager.read(CM.env, txt);          // throws, with the reason, before anything is touched
  if (CM.state) enterCareer();
  const keys = [CAREER.KEY, CAREER.BAK, CAREER.OLD, CAREER.SEASON_KEY, CAREER.RACE_KEY, SEASON_ARCHIVE_KEY], was = keys.map(k => localStorage.getItem(k));
  try {
    if (CM.state && CM.state.id !== x.career.id) { if (!careerRetire()) throw new Error(CM.saveError); }
    leaveCareer();
    let arch = loadArchive().filter(a => a.careerId !== x.career.id);
    const free = readSlot(FREE_SEASON), used = new Set(arch.map(a => a.num).concat(free && free.num ? [free.num] : []));
    // a season number already taken here gets a new one, everywhere it's mentioned
    const map = {}, renum = q => { const old = q.num; if (used.has(old)) q.num = Math.max(nextSeasonNum(), ...Array.from(used, n => n + 1)); used.add(q.num); map[old] = q.num; };
    x.seasons.sort((a, b) => a.num - b.num).forEach(renum); if (x.season) renum(x.season);
    x.career.history.forEach(h => { h.num = map[h.num] || h.num; }); if (x.career.season) x.career.season.num = map[x.career.season.num] || x.career.season.num;
    arch = arch.concat(x.seasons).sort((a, b) => a.num - b.num);
    localStorage.setItem(SEASON_ARCHIVE_KEY, JSON.stringify(arch));
    if (x.season) localStorage.setItem(CAREER.SEASON_KEY, JSON.stringify(x.season)); else localStorage.removeItem(CAREER.SEASON_KEY);
    localStorage.removeItem(CAREER.RACE_KEY);
    CM.state = x.career; CM.status = 'none'; CM.view = null;
    if (!CM.save()) throw new Error(CM.saveError);
  } catch (e) {
    keys.forEach((k, i) => { try { if (was[i] == null) localStorage.removeItem(k); else localStorage.setItem(k, was[i]); } catch (er) {} });
    leaveCareer(); CM.load();
    throw new Error(/quota|exceeded/i.test(e.name + e.message) ? 'there is not enough storage space in this browser' : e.message);
  }
  CR.warn = ''; enterCareer(); return true;
}
if (CM) {
  CM.load();
  CAREERUI.init({ CM, CR, G, showScreen, fmtTime, diffText, racePrefs, enter: enterCareer, leave: leaveCareer, seasonOK: careerSeasonOK, go: careerContinue, restartSeason: careerRestartSeason, retire: careerRetire, create: careerCreate, exportText: careerExport, importText: careerImport,
    standings: () => { enterCareer(); showStandings(); }, past: () => showPastSeasons('career'), menu: backToMenu, save: careerSave, hud: () => hud.classList.remove('active') });
}

// ---------- home screen (2.2: homeui.js) ----------
// Plain facts for the dashboard. The career is read from its own save slot
// without stepping into it, so free play stays exactly as it was.
function homeCareer() {
  if (!CM || !CM.state) return null;
  const st = CM.state, s = st.season, p = st.profile, key = (s || st.contract).team, T = TEAMS[key], sd = s ? readSlot(CAREER.SEASON_KEY) : null, N = TRACKS.length;
  const ok = !s || !!(sd && sd.num === s.num && Array.isArray(sd.rounds) && sd.rounds.length === sd.round);
  let v = null; if (s && ok) { try { v = CM.sync(sd); } catch (e) {} }
  const L = v ? v.ledger : [], done = ok && s ? sd.round : 0, nx = TRACKS[done], h = st.history[st.history.length - 1], c = new THREE.Color(T.color);
  const sess = ok && sd ? sd.session : null;
  return { name: p.name, number: p.number, teamName: T.name, color: hexOf(T.color), onColor: 0.299 * c.r + 0.587 * c.g + 0.114 * c.b > 0.55 ? '#0a0b0d' : '#fff',
    phase: st.phase, season: CM.index, reviewed: h ? h.index : 0, champ: !!(h && h.champ), finalPos: h ? h.pos : 0, wins: h ? h.stats.wins : 0, podiums: h ? h.stats.podiums : 0, rep: st.rep, total: N, cars: DRIVERS.length,
    pos: st.phase === 'review' ? h.pos : v && v.stats.starts ? v.stats.champPos : 0, pts: st.phase === 'review' ? h.stats.pts : v ? v.stats.pts : 0, rounds: L,
    next: nx ? { gp: nx.gp, name: nx.name, round: done + 1, points: nx.points } : null,
    what: st.phase === 'review' ? 'Season review and contract' : !ok ? 'This season\'s file needs attention' : sess === 'race' ? 'Back to the race' : sess === 'qualify' ? 'Back to qualifying' : sess === 'practice' ? 'Back to practice' : st.phase === 'ready' ? 'Start season ' + CM.index : 'Start the ' + (nx ? nx.gp.replace(/ GP$/, '') + ' ' : '') + 'weekend' };
}
function homeSeason() {
  const sd = readSlot(FREE_SEASON); if (!sd || typeof sd.round !== 'number' || !(sd.round > 0 || sd.session)) return null;
  const order = DRIVERS.slice().sort((a, b) => ((sd.points || {})[b.id] || 0) - ((sd.points || {})[a.id] || 0));
  return { title: sd.name || 'Season ' + (sd.num || 1), done: sd.round >= TRACKS.length, round: Math.min(sd.round + 1, TRACKS.length), total: TRACKS.length, pos: sd.round > 0 ? order.findIndex(d => d.id === sd.playerId) + 1 : 0 };
}
if (typeof HOMEUI !== 'undefined') HOMEUI.init({ career: homeCareer, season: homeSeason, go: careerContinue, newCareer: () => CAREERUI.newCareer(), oldCareers: () => (CM ? CM.oldCareers().length : 0),
  records: () => ({ laps: Object.keys(loadRecords()).length, total: TRACKS.length, seasons: psAll().length }),
  settingsLine: () => 'AI ' + diffText(racePrefs.difficulty).replace(' · ', ' ') + ', ' + racePrefs.raceDist + ' races' });

// ---------- Past Seasons screen (BUILD 132) ----------
// Seasons list -> one season (rounds, drivers, constructors, rename) -> one
// round (qualifying / race). The season you're racing shows too, live.
const PS = { view: 'list', home: 'seasons', num: null, round: null, tab: 'rounds', rtab: 'race', from: 'main' };
function psEsc(x) { return String(x == null ? '' : x).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }
// every season: the archive, plus the one being raced if it isn't in there yet
function psAll() {
  const a = loadArchive().map(x => Object.assign({ live: false }, x));
  for (const slot of bothSlots()) {
    const cur = readSlot(slot);
    if (!(cur && cur.num && cur.round > 0 && !a.some(x => x.num === cur.num))) continue;
    const me = DRIVERS.find(d => d.id === cur.playerId);
    a.push({ num: cur.num, name: cur.name || null, live: true, done: cur.round >= TRACKS.length, roundsDone: cur.round, total: TRACKS.length,
      playerId: cur.playerId, careerId: cur.careerId, playerName: cur.playerName || (me ? me.name : cur.playerId), playerTeam: me ? me.team : null,
      points: cur.points || {}, teamPoints: cur.teamPoints || {}, history: cur.history || [], rounds: cur.rounds || [], clinch: cur.clinch || null });
  }
  return a.sort((x, y) => y.num - x.num);
}
function psDriverName(id, fallback) { if (PS.ctx && PS.ctx.careerId && PS.ctx.playerId === id && PS.ctx.playerName) return PS.ctx.playerName; const d = DRIVERS.find(x => x.id === id); return d ? d.name : (fallback || id); }
function psTeamOf(id, fallback) { const d = DRIVERS.find(x => x.id === id); return d ? d.team : fallback; }
function psSw(team) { return TEAMS[team] ? teamSwatch(team) : '<span style="width:5px;height:14px"></span>'; }
function psStatus(x) {
  return x.live && !x.done ? '<span class="ps-st ps-live">IN PROGRESS · R' + x.roundsDone + '/' + x.total + '</span>'
    : x.done ? '<span class="ps-st ps-done">COMPLETE</span>'
    : '<span class="ps-st ps-unf">UNFINISHED · R' + x.roundsDone + '/' + x.total + '</span>';
}
function psTabs(list, cur, on) {
  const el = $('ps-tabs'); el.innerHTML = '';
  list.forEach(([k, label]) => {
    const b = document.createElement('button');
    b.className = 'btn small' + (k === cur ? ' selected' : '');
    b.textContent = label; b.addEventListener('click', () => on(k));
    el.appendChild(b);
  });
}
function psRow(html, onClick, cls) {
  const div = document.createElement(onClick ? 'button' : 'div');
  div.className = 'res-row' + (onClick ? ' click' : '') + (cls ? ' ' + cls : '');
  div.innerHTML = html;
  if (onClick) div.addEventListener('click', onClick);
  $('ps-body').appendChild(div);
  return div;
}
function psRender() {
  const body = $('ps-body'); body.innerHTML = ''; $('ps-foot').textContent = '';
  const all = psAll();
  if (PS.view === 'list') {
    $('ps-head').textContent = 'Records and statistics';
    psTabs([['seasons', 'Seasons'], ['totals', 'Totals'], ['laps', 'Lap records']].concat(HAS_REPLAY ? [['replays', 'Replays']] : []), PS.home, k => { PS.home = k; psRender(); });
    $('ps-sub').textContent = PS.home === 'replays' ? 'Your last ' + REPLAYUI.store.lim.keep + ' races, kept on this device' : PS.home === 'laps' ? 'Your quickest lap at each circuit, any mode' : PS.home === 'totals' ? 'Every season on this device' : all.length ? 'Open a season for every round\'s qualifying and race' : '';
    if (PS.home === 'laps') { psLaps(); return; }
    if (PS.home === 'replays') { REPLAYUI.list(body, () => PS.view === 'list' && PS.home === 'replays'); return; }
    if (PS.home === 'totals') { psTotals(all); return; }
    if (!all.length) { body.innerHTML = '<div class="ps-empty">No seasons yet. Finish a round in Season mode and it will be kept here — qualifying and race, every round.</div>'; return; }
    all.forEach(x => {
      PS.ctx = x;
      const o = seasonOrders(x), champ = o.drivers[0], myPos = o.drivers.findIndex(d => d.id === x.playerId) + 1;
      const lead = x.done ? 'Champion ' : 'Leader ';
      psRow('<span class="r-name">' + psEsc(seasonTitle(x)) + ' &nbsp;' + psStatus(x) + (x.careerId ? ' <span class="ps-st ps-car">CAREER</span>' : '') + '<br><span class="r-more">'
        + lead + psEsc(psDriverName(champ.id)) + ' · Constructors: ' + psEsc(TEAMS[o.teams[0].key] ? TEAMS[o.teams[0].key].name : '') + '</span></span>'
        + '<span class="r-time">You (' + psEsc(x.playerName || '') + '): P' + (myPos || '-') + ' · ' + ((x.points || {})[x.playerId] || 0) + ' pts</span>',
        () => { PS.view = 'season'; PS.num = x.num; PS.tab = 'rounds'; psRender(); });
    });
    return;
  }
  const x = all.find(e => e.num === PS.num);
  if (!x) { PS.view = 'list'; return psRender(); }
  PS.ctx = x;
  if (PS.view === 'season') {
    $('ps-head').textContent = seasonTitle(x);
    $('ps-sub').innerHTML = psStatus(x) + ' &nbsp; Your seat: ' + psEsc(x.playerName || '') + (x.playerTeam && TEAMS[x.playerTeam] ? ' · ' + psEsc(TEAMS[x.playerTeam].name) : '');
    psTabs([['rounds', 'Rounds'], ['drivers', 'Drivers'], ['teams', 'Constructors'], ['rename', 'Rename']], PS.tab, k => { PS.tab = k; psRender(); });
    const o = seasonOrders(x);
    if (PS.tab === 'rounds') {
      const rounds = x.rounds || [];
      TRACKS.forEach((def, i) => {
        const r = rounds.find(e => e.round === i + 1), h = (x.history || []).find(e => e.round === i + 1);
        if (!r && !h) { if (i < (x.roundsDone || 0)) psRow('<span class="r-pos">' + (i + 1) + '</span><span class="r-name">' + psEsc(def.gp) + '</span><span class="r-time">—</span>'); return; }
        const win = r ? r.race[0] : null, pole = r && r.quali ? r.quali[0] : null;
        const meR = r ? r.race.find(e => e.me) : null, meQ = r && r.quali ? r.quali.find(e => e.me) : null;
        const winId = win ? win.id : h.winnerId;
        psRow('<span class="r-pos">' + (i + 1) + '</span>' + psSw(psTeamOf(winId))
          + '<span class="r-name">' + psEsc(def.gp) + '<br><span class="r-more">Winner ' + psEsc(psDriverName(winId))
          + (pole ? ' · Pole ' + psEsc(psDriverName(pole.id)) : '') + (r && r.proj ? ' · projected from lap ' + r.proj : '') + '</span></span>'
          + '<span class="r-time">You: ' + (meQ ? 'Q' + meQ.p + (meQ.est ? '*' : '') + ' → ' : '') + (meR ? (meR.st === 'run' ? 'P' + meR.p : meR.st.toUpperCase()) : (h ? 'P' + h.playerPos : '—')) + '</span>',
          r ? () => { PS.view = 'round'; PS.round = i + 1; PS.rtab = 'race'; psRender(); } : null);
      });
      if (!(x.rounds || []).length) $('ps-foot').textContent = 'Full results are kept from BUILD 132 on — earlier rounds show the winner and your finish only.';
    } else if (PS.tab === 'drivers') {
      o.drivers.forEach((d, i) => psRow('<span class="r-pos">' + (i + 1) + '</span>' + psSw(psTeamOf(d.id))
        + '<span class="r-name">' + psEsc(psDriverName(d.id)) + (d.id === x.playerId ? ' (YOU)' : '')
        + (x.clinch && x.clinch.driver && x.clinch.driver.id === d.id ? ' 👑' : '') + '</span><span class="r-time">' + d.pts + ' pts</span>', null, d.id === x.playerId ? 'me' : ''));
      if (x.clinch && x.clinch.driver) $('ps-foot').textContent = 'Drivers\' title clinched in Round ' + x.clinch.driver.round + ' (' + (TRACKS[x.clinch.driver.round - 1] || {}).gp + ')';
    } else if (PS.tab === 'teams') {
      o.teams.forEach((t, i) => psRow('<span class="r-pos">' + (i + 1) + '</span>' + psSw(t.key)
        + '<span class="r-name">' + psEsc(TEAMS[t.key].name) + (x.clinch && x.clinch.team && x.clinch.team.key === t.key ? ' 👑' : '') + '</span><span class="r-time">' + t.pts + ' pts</span>',
        null, t.key === x.playerTeam ? 'me' : ''));
      if (x.clinch && x.clinch.team) $('ps-foot').textContent = 'Constructors\' title clinched in Round ' + x.clinch.team.round + ' (' + (TRACKS[x.clinch.team.round - 1] || {}).gp + ')';
    } else if (PS.tab === 'rename') {
      body.innerHTML = '<div class="ps-k">NAME FOR SEASON ' + x.num + ' (blank = just the number)</div>'
        + '<div id="ps-rename"><input id="ps-name" maxlength="40" value="' + psEsc(x.name || '') + '" placeholder="e.g. The comeback year"><button class="btn small accent" id="ps-save">Save</button></div>';
      $('ps-save').addEventListener('click', () => { psRename(x.num, $('ps-name').value.trim()); PS.tab = 'rounds'; psRender(); });
    }
    return;
  }
  // one round
  const r = (x.rounds || []).find(e => e.round === PS.round);
  if (!r) { PS.view = 'season'; return psRender(); }
  $('ps-head').textContent = 'R' + r.round + ' · ' + r.gp;
  $('ps-sub').textContent = seasonTitle(x) + ' · ' + r.laps + ' laps' + (r.proj ? ' · PROJECTED from lap ' + r.proj + ' (End Race Now)' : '');
  psTabs([['quali', 'Qualifying'], ['race', 'Race']], PS.rtab, k => { PS.rtab = k; psRender(); });
  if (PS.rtab === 'quali') {
    if (!r.quali) { body.innerHTML = '<div class="ps-empty">No qualifying on record for this round.</div>'; return; }
    const p1 = r.quali[0] && r.quali[0].time;
    r.quali.forEach(q => psRow('<span class="r-pos">' + q.p + '</span>' + psSw(psTeamOf(q.id, q.t)) + '<span class="r-name">' + psEsc(psDriverName(q.id, q.n)) + (q.me ? ' (YOU)' : '') + '</span>'
      + '<span class="r-time">' + (q.time == null ? 'NO TIME' : (q.p === 1 ? fmtTime(q.time) : '+' + (q.time - p1).toFixed(3)) + (q.est ? ' (est.)' : '')) + (q.tyre ? tyreTag(q.tyre) : '') + '</span>',
      null, q.me ? 'me' : ''));
    if (r.quali.some(q => q.est)) $('ps-foot').textContent = 'Qualifying skipped: your grid slot was estimated from your car and the difficulty';
  } else {
    r.race.forEach(e => psRow('<span class="r-pos">' + e.p + '</span>' + psSw(psTeamOf(e.id, e.t)) + '<span class="r-name">' + psEsc(psDriverName(e.id, e.n)) + (e.me ? ' (YOU)' : '')
      + (r.fl && r.fl.id === e.id ? ' <span class="r-fl">FL</span>' : '') + '</span>'
      + '<span class="r-time">' + psEsc(e.txt || '') + (e.pen ? ' (incl. +' + e.pen + 's)' : '') + (e.pts ? ' · ' + e.pts + (e.pts === 1 ? ' pt' : ' pts') : '') + '</span>',
      null, e.me ? 'me' : ''));
    if (r.fl) $('ps-foot').textContent = 'Fastest lap: ' + psDriverName(r.fl.id) + ' ' + fmtTime(r.fl.time);
  }
}
function psLaps() {
  const rec = loadRecords(), n = Object.keys(rec).length;
  TRACKS.forEach(t => psRow('<span class="r-pos">' + t.round + '</span><span class="r-name">' + psEsc(t.name) + ' <small>' + psEsc(t.gp) + '</small></span><span class="r-time">' + (rec[t.id] != null ? fmtTime(rec[t.id]) : 'No lap yet') + '</span>', null, rec[t.id] != null ? '' : 'none'));
  $('ps-foot').textContent = n + ' of ' + TRACKS.length + ' circuits have a time';
}
// your results added up: career, Season mode, and both together
function psTotals(all) {
  const T = [0, 1, 2].map(() => ({ races: 0, wins: 0, pod: 0, poles: 0, pts: 0, fl: 0, titles: 0, best: 0 }));
  all.forEach(x => {
    const set = [T[0], x.careerId ? T[1] : T[2]], champ = x.done && seasonOrders(x).drivers[0].id === x.playerId;
    set.forEach(t => { t.pts += (x.points || {})[x.playerId] || 0; if (champ) t.titles++; });
    const R0 = x.rounds || [];
    (x.history || []).forEach(h => {
      const r = R0.find(e => e.round === h.round), me = r && r.race.find(e => e.me), q = r && r.quali && r.quali.find(e => e.me), p = me ? (me.st === 'run' ? me.p : 0) : h.playerPos;
      set.forEach(t => { t.races++; if (p === 1) t.wins++; if (p >= 1 && p <= 3) t.pod++; if (q && q.p === 1 && !q.est) t.poles++; if (h.flId === x.playerId) t.fl++; if (p && (!t.best || p < t.best)) t.best = p; });
    });
  });
  if (!T[0].races) { $('ps-body').innerHTML = '<div class="ps-empty">Nothing to add up yet. Race a round in a career or in Season mode.</div>'; return; }
  const L = [['Races', 'races'], ['Wins', 'wins'], ['Podiums', 'pod'], ['Pole positions', 'poles'], ['Fastest laps', 'fl'], ['Points', 'pts'], ['Championships', 'titles'], ['Best finish', 'best']];
  $('ps-body').innerHTML = '<table class="ps-tot"><thead><tr><th scope="col"><span class="sr">Statistic</span></th><th scope="col">All</th><th scope="col">Career</th><th scope="col">Season mode</th></tr></thead><tbody>'
    + L.map(([l, k]) => '<tr><th scope="row">' + l + '</th>' + T.map(t => '<td>' + (k === 'best' ? (t.best ? 'P' + t.best : '–') : t[k]) + '</td>').join('') + '</tr>').join('') + '</tbody></table>';
}
function psRename(num, name) {
  const a = loadArchive(), e = a.find(x => x.num === num);
  if (e) { e.name = name || null; saveArchive(a); }
  bothSlots().forEach(k => { const cur = readSlot(k); if (cur && cur.num === num) { cur.name = name || null; try { localStorage.setItem(k, JSON.stringify(cur)); } catch (er) {} } });
  if (G.seasonData && G.seasonData.num === num) G.seasonData.name = name || null;
}
function showPastSeasons(from) {
  PS.view = 'list'; PS.home = 'seasons'; PS.from = from || 'main';
  psRender();
  showScreen('seasons');
}
$('ps-back').addEventListener('click', () => {
  if (PS.view === 'round') { PS.view = 'season'; return psRender(); }
  if (PS.view === 'season') { PS.view = 'list'; return psRender(); }
  if (PS.from === 'career') CAREERUI.home(); else if (PS.from === 'standings') showStandings(); else showScreen('main');
});
$('btn-past-seasons').addEventListener('click', () => showPastSeasons('main'));

// ---------- BUILD 134: garage ----------
// Every car on a turntable in a lit studio: drag to orbit, scroll / pinch to
// zoom, view presets (front, side, rear, top, cockpit, wheel), browse the
// teams and both drivers, roll the wheels slow or fast, open the DRS, change
// tyres. Its own canvas and renderer (antialiased), drawn only while open —
// the game's own render loop stands down meanwhile.
const GR = { r: null, on: false, live: false, mode: 'off', raf: 0, team: null, drv: null, car: null, spin: true, roll: 0, drs: false, tyre: 'soft',
  yaw: 0, th: 0.75, ph: 1.18, rad: 7.4, tgt: null, want: null, view: 'front', drag: null, pts: new Map(), pinch: 0 };
const GR_VIEWS = {
  front:   { th: 0.75, ph: 1.18, rad: 7.4, t: [0, 0.55, 0.1] },
  side:    { th: Math.PI / 2, ph: 1.47, rad: 7.6, t: [0, 0.55, 0] },
  rear:    { th: 2.55, ph: 1.20, rad: 7.0, t: [0, 0.60, -0.4] },
  top:     { th: 0.0001, ph: 0.10, rad: 9.0, t: [0, 0.3, 0] },
  cockpit: { th: 3.0, ph: 0.92, rad: 2.3, t: [0, 0.78, 0.35], still: true },
  home:    { th: 0.95, ph: 1.25, rad: 9.4, t: [0, 0.5, 0] },
  wheel:   { th: 1.15, ph: 1.40, rad: 2.0, t: [0.80, 0.36, 1.80], still: true },
};
function garageEnv(r) {
  // studio reflections: dark room, bright softboxes overhead, a horizon strip
  const cv = document.createElement('canvas'); cv.width = 1024; cv.height = 512;
  const c = cv.getContext('2d');
  const g = c.createLinearGradient(0, 0, 0, 512);
  g.addColorStop(0, '#20263a'); g.addColorStop(0.5, '#0d1018'); g.addColorStop(1, '#040506');
  c.fillStyle = g; c.fillRect(0, 0, 1024, 512);
  c.fillStyle = '#ffffff';
  for (let i = 0; i < 4; i++) c.fillRect(70 + i * 250, 34, 160, 30);
  c.fillStyle = 'rgba(255,255,255,0.75)'; c.fillRect(0, 214, 1024, 8);
  c.fillStyle = 'rgba(150,185,255,0.45)'; c.fillRect(250, 110, 50, 150); c.fillRect(760, 110, 50, 150);
  const tex = new THREE.CanvasTexture(cv);
  tex.mapping = THREE.EquirectangularReflectionMapping; tex.encoding = THREE.sRGBEncoding;
  const pm = new THREE.PMREMGenerator(r), rt = pm.fromEquirectangular(tex);
  pm.dispose(); tex.dispose();
  return rt;
}
function garageBuild() {
  const cv = $('garage-canvas');
  const r = GR.r = new THREE.WebGLRenderer({ canvas: cv, antialias: true });
  r.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
  r.outputEncoding = THREE.sRGBEncoding; r.toneMapping = THREE.ACESFilmicToneMapping; r.toneMappingExposure = 1.15;
  r.shadowMap.enabled = true; r.shadowMap.type = THREE.PCFSoftShadowMap;
  const sc = GR.scene = new THREE.Scene();
  sc.background = new THREE.Color(0x06080d);
  sc.fog = new THREE.Fog(0x06080d, 16, 34);
  GR.envRT = garageEnv(r); sc.environment = GR.envRT.texture;
  sc.add(new THREE.HemisphereLight(0xc8d6ff, 0x0c0e14, 0.5));
  const key = new THREE.SpotLight(0xffffff, 2.4, 30, 0.62, 0.55, 1);
  key.position.set(4.5, 8.5, 5.5); key.castShadow = true; key.shadow.mapSize.set(2048, 2048); key.shadow.bias = -0.0004;
  sc.add(key); sc.add(key.target);
  const rim = new THREE.DirectionalLight(0x9db8ff, 0.8); rim.position.set(-6, 4, -6); sc.add(rim);
  const fill = new THREE.DirectionalLight(0xfff2e0, 0.35); fill.position.set(-5, 3, 6); sc.add(fill);
  // polished floor, turntable with a lit edge, curved wall with light strips
  const floor = new THREE.Mesh(new THREE.CircleGeometry(30, 72), new THREE.MeshStandardMaterial({ color: 0x040506, roughness: 0.6, metalness: 0.0, envMapIntensity: 0.35 }));
  floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true; sc.add(floor);
  const table = GR.table = new THREE.Mesh(new THREE.CylinderGeometry(3.7, 3.8, 0.06, 96), new THREE.MeshStandardMaterial({ color: 0x0a0b0e, roughness: 0.45, metalness: 0.3, envMapIntensity: 0.5 }));
  table.position.y = 0.03; table.receiveShadow = true; sc.add(table);
  GR.edgeM = new THREE.MeshBasicMaterial({ color: 0xffffff });
  const edge = new THREE.Mesh(new THREE.TorusGeometry(3.74, 0.018, 6, 128), GR.edgeM);
  edge.rotation.x = Math.PI / 2; edge.position.y = 0.062; sc.add(edge);
  const wall = new THREE.Mesh(new THREE.CylinderGeometry(15, 15, 8, 72, 1, true), new THREE.MeshStandardMaterial({ color: 0x0f1117, roughness: 0.85, side: THREE.BackSide }));
  wall.position.y = 4; sc.add(wall);
  GR.stripM = new THREE.MeshBasicMaterial({ color: 0xffffff });
  for (let i = 0; i < 12; i++) {
    const a = i / 12 * Math.PI * 2, s = new THREE.Mesh(new THREE.BoxGeometry(0.14, 4.6, 0.14), GR.stripM);
    s.position.set(Math.sin(a) * 14.6, 3.2, Math.cos(a) * 14.6); sc.add(s);
  }
  const panM = new THREE.MeshBasicMaterial({ color: 0xf2f5ff, side: THREE.DoubleSide });
  for (const z of [-2, 0, 2]) { const p = new THREE.Mesh(new THREE.PlaneGeometry(3.4, 0.5), panM); p.rotation.x = Math.PI / 2; p.position.set(0, 6.8, z); sc.add(p); }
  GR.cam = new THREE.PerspectiveCamera(36, 1, 0.05, 90);
  GR.tgt = new THREE.Vector3(0, 0.55, 0.1);
  garageInput(cv);
}
function garageLoadCar() {
  if (GR.car) { GR.scene.remove(GR.car); disposeGroup(GR.car); }
  const car = GR.car = buildF1Car(GR.team, { driver: GR.drv, helmet: TEAMS[GR.team].accent, cockpit: true });
  if (car.userData.blobShadow) car.userData.blobShadow.visible = false;     // real shadows here
  (car.userData.lodDetail || []).forEach(o => { o.visible = true; });
  GR.scene.add(car);
  GR._wLvl = null;
  garageTyre(GR.tyre, true);
  const t = TEAMS[GR.team];
  GR.stripM.color.setHex(t.color); GR.edgeM.color.setHex(t.accent);
  garageUI();
}
function garageTyre(name, quiet) {
  GR.tyre = name;
  const col = (COMPOUNDS[name] || {}).color;
  if (GR.car && col != null) (GR.car.userData.tyreRings || []).forEach(m => m.color.setHex(col));
  if (!quiet) garageUI();
}
function garageUI() {
  const t = TEAMS[GR.team], d = GR.drv, hex = '#' + t.color.toString(16).padStart(6, '0');
  $('gr-sw').style.background = hex;
  $('gr-team').textContent = t.name;
  const order = teamOrder(), i = order.indexOf(GR.team), me = playerDriver(), top = TEAM_PACE[order[0]], bot = TEAM_PACE[order[order.length - 1]];
  $('gr-facts').textContent = ordinal(i + 1) + ' fastest car of ' + order.length;
  $('gr-pacefill').style.width = Math.round(20 + 80 * ((TEAM_PACE[GR.team] - bot) / Math.max(1e-6, top - bot))) + '%';
  $('gr-best').textContent = 'Best at ' + garageBest(GR.team).map(b => b.name + ' (' + ordinal(b.rank) + ')').join(', ');
  const no = d.number != null ? d.number : (typeof CAR_NUMBERS !== 'undefined' ? CAR_NUMBERS[d.id] : null), wet = (typeof WET_SKILL !== 'undefined' && WET_SKILL[d.id] != null) ? WET_SKILL[d.id] : 0.9;
  $('gr-driver').innerHTML = (no != null ? '<span class="gr-no">' + no + '</span>' : '') + '<strong>' + psEsc(d.name) + '</strong>' + (d.id === me.id ? '<b>YOUR SEAT</b>' : '');
  const bar = (l, v) => '<div><span>' + l + '</span><i><b style="width:' + Math.round(v * 100) + '%"></b></i></div>';
  $('gr-skill').innerHTML = bar('Racecraft', d.skill) + bar('In the wet', wet);
  $('gr-race').textContent = d.id === me.id ? 'You race as ' + d.name.split(' ').pop() : 'Race as ' + d.name; $('gr-race').disabled = d.id === me.id;
  const mate = DRIVERS.find(x => x.team === GR.team && x.id !== d.id);
  $('gr-mate').textContent = mate ? 'Show ' + mate.name : 'Team-mate';
  $('gr-tname').textContent = (i + 1) + ' / ' + order.length;
  document.querySelectorAll('#gr-list [data-team]').forEach(b => { const on = b.dataset.team === GR.team; b.classList.toggle('selected', on); b.setAttribute('aria-pressed', on); });
  $('gr-spin').textContent = 'Turntable: ' + (GR.spin ? 'On' : 'Off');
  $('gr-roll').textContent = 'Wheels: ' + ['Still', 'Rolling', 'Flat out'][GR.roll];
  $('gr-drs').textContent = 'DRS: ' + (GR.drs ? 'Open' : 'Closed');
  $('gr-tyre').textContent = ({ soft: 'Soft: quickest, wears fastest', medium: 'Medium: the middle ground', hard: 'Hard: slowest, lasts longest', inter: 'Intermediate: damp track', wet: 'Wet: heavy rain' })[GR.tyre];
  document.querySelectorAll('#gr-bar [data-gt]').forEach(b => { const on = b.dataset.gt === GR.tyre; b.classList.toggle('selected', on); b.setAttribute('aria-pressed', on); });
  document.querySelectorAll('#gr-bar [data-gv]').forEach(b => { const on = b.dataset.gv === GR.view; b.classList.toggle('selected', on); b.setAttribute('aria-pressed', on); });
}
function ordinal(n) { const s = ['th', 'st', 'nd', 'rd'], v = n % 100; return n + (s[(v - 20) % 10] || s[v] || s[0]); }
// the circuits where this team's car ranks highest against the others
const _grBest = {};
function garageBest(team) {
  if (_grBest[team]) return _grBest[team];
  const keys = Object.keys(TEAMS), p = (k, id) => carPace({ id: '', team: k }, id, 0);
  return (_grBest[team] = TRACKS.map(t => { const mine = p(team, t.id), o = keys.filter(k => p(k, t.id) > mine + 1e-9).length; const next = Math.max(...keys.filter(k => k !== team).map(k => p(k, t.id))); return { name: t.name.replace(/ (International|Intl\.).*$/, ''), rank: o + 1, gap: mine - next }; })
    .sort((a, b) => a.rank - b.rank || b.gap - a.gap).slice(0, 2));
}
function garageView(name, snap) {
  const v = GR_VIEWS[name] || GR_VIEWS.front;
  GR.view = name;
  // a narrow (portrait) window needs the camera further back to fit the car
  const asp = (window.innerWidth || 16) / Math.max(1, window.innerHeight || 9);
  const fit = v.still ? Math.max(1, 1.2 / asp) : Math.max(1, 1.55 / asp);
  GR.want = { th: v.th, ph: v.ph, rad: v.rad * fit, t: new THREE.Vector3(v.t[0], v.t[1], v.t[2]) };
  if (v.still) GR.spin = false;
  if (snap) { GR.th = v.th; GR.ph = v.ph; GR.rad = GR.want.rad; GR.tgt.copy(GR.want.t); }
  if (GR.car && GR.car.userData.cockpitRig) GR.car.userData.cockpitRig.visible = name === 'cockpit';
  garageUI();
}
function garageInput(cv) {
  const stopAuto = () => { if (GR.spin) { GR.spin = false; garageUI(); } GR.view = null; GR.want = null; garageUI(); };
  cv.addEventListener('pointerdown', e => {
    GR.pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    try { cv.setPointerCapture(e.pointerId); } catch (_) {}
    if (GR.pts.size === 2) { const [a, b] = [...GR.pts.values()]; GR.pinch = Math.hypot(a.x - b.x, a.y - b.y); }
  });
  cv.addEventListener('pointermove', e => {
    if (GR.want && GR.pts.size) GR.want = null;
    const p = GR.pts.get(e.pointerId); if (!p) return;
    const dx = e.clientX - p.x, dy = e.clientY - p.y;
    p.x = e.clientX; p.y = e.clientY;
    if (GR.pts.size === 1) {
      if (Math.abs(dx) + Math.abs(dy) > 0) stopAuto();
      GR.th -= dx * 0.008; GR.ph = Math.max(0.08, Math.min(1.52, GR.ph - dy * 0.006));
    } else if (GR.pts.size === 2) {
      const [a, b] = [...GR.pts.values()], d = Math.hypot(a.x - b.x, a.y - b.y);
      if (GR.pinch > 0) { GR.rad = Math.max(1.6, Math.min(14, GR.rad * GR.pinch / Math.max(1, d))); stopAuto(); }
      GR.pinch = d;
    }
  });
  const up = e => { GR.pts.delete(e.pointerId); if (GR.pts.size < 2) GR.pinch = 0; };
  cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up); cv.addEventListener('pointerleave', up);
  cv.addEventListener('wheel', e => { e.preventDefault(); GR.rad = Math.max(1.6, Math.min(14, GR.rad * (1 + Math.sign(e.deltaY) * 0.08))); stopAuto(); }, { passive: false });
  cv.addEventListener('dblclick', () => { GR.spin = true; garageView('front'); });
}
function garageTick(now) {
  if (!GR.live) return;
  GR.raf = requestAnimationFrame(garageTick);
  const dt = Math.min(0.05, Math.max(0, (now - (GR.last || now)) / 1000)); GR.last = now;
  const r = GR.r, cv = r.domElement, w = cv.clientWidth, h = cv.clientHeight;
  if (w && h && (GR._w !== w || GR._h !== h)) { GR._w = w; GR._h = h; r.setSize(w, h, false); GR.cam.aspect = w / h; GR.cam.updateProjectionMatrix(); }
  // turntable (the views that look at one detail bring the car square on)
  if (GR.spin) GR.yaw += dt * 0.32;
  else if (GR.view && GR_VIEWS[GR.view] && GR_VIEWS[GR.view].still) { let d = -GR.yaw % (Math.PI * 2); if (d > Math.PI) d -= Math.PI * 2; if (d < -Math.PI) d += Math.PI * 2; GR.yaw += d * Math.min(1, dt * 4); }
  GR.car.rotation.y = GR.yaw; GR.table.rotation.y = GR.yaw;
  // ease toward the chosen view
  if (GR.want) {
    const k = Math.min(1, dt * 3.5);
    let dth = GR.want.th - GR.th; dth = Math.atan2(Math.sin(dth), Math.cos(dth));
    GR.th += dth * k; GR.ph += (GR.want.ph - GR.ph) * k; GR.rad += (GR.want.rad - GR.rad) * k; GR.tgt.lerp(GR.want.t, k);
  }
  // wheels, DRS, a touch of steering lock when parked (looks like a car posed for photos)
  spinWheels(GR, GR.car, [0, 7, 80][GR.roll], dt);
  const ww = GR.car.userData.wheels, lock = GR.roll ? 0 : 0.22;
  ww.fl.rotation.y += (lock - ww.fl.rotation.y) * Math.min(1, dt * 4); ww.fr.rotation.y = ww.fl.rotation.y;
  const f = GR.car.userData.drsFlap; if (f) f.rotation.x += ((GR.drs ? -0.5 : 0) - f.rotation.x) * Math.min(1, dt * 8);
  const sp = Math.sin(GR.ph);
  GR.cam.position.set(GR.tgt.x + GR.rad * sp * Math.sin(GR.th), Math.max(0.12, GR.tgt.y + GR.rad * Math.cos(GR.ph)), GR.tgt.z + GR.rad * sp * Math.cos(GR.th));
  GR.cam.lookAt(GR.tgt);
  // home: on a wide screen the menu sits on the left, so the car is drawn
  // shifted to the right half
  if (GR.mode === 'home' && w > h * 1.3 && !document.body.classList.contains('short')) GR.cam.setViewOffset(w, h, -w * 0.21, h * 0.06, w, h);
  // phones: the controls take the bottom of the garage, so the car moves up
  else if (GR.mode === 'garage' && document.body.classList.contains('short')) GR.cam.setViewOffset(w, h, -w * 0.06, h * 0.13, w, h);
  else if (GR.mode === 'garage') GR.cam.setViewOffset(w, h, 0, h * 0.045, w, h);
  else if (GR.cam.view && GR.cam.view.enabled) GR.cam.clearViewOffset();
  r.render(GR.scene, GR.cam);
}
// the car on the home screen: your career car, or your free-play seat
function homeDriver() { return (!CR.on && CM && CM.state && careerCar()) || playerDriver(); }
function sameSeat(a, b) { return a === b || !!(a && b && a.id === b.id && a.number === b.number && a.name === b.name); }
// turn the studio on as the home backdrop, as the garage, or off
function studioSync(name) {
  const want = name === 'main' || name === 'podium' ? 'home' : name === 'garage' ? 'garage' : 'off';
  if (want === GR.mode) return;
  GR.mode = want;
  const cl = document.body.classList;
  cl.toggle('studio', want !== 'off'); cl.toggle('studio-garage', want === 'garage');
  const caf = id => { if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(id); };
  if (want === 'off') { GR.live = false; caf(GR.raf); return; }
  try {
    if (!GR.r) garageBuild();
    if (want === 'home') {
      const me = homeDriver();
      if (!GR.car || GR.team !== me.team || !sameSeat(GR.drv, me)) { GR.team = me.team; GR.drv = me; garageLoadCar(); }
      GR.spin = !REDUCED_MOTION; GR.roll = 0; GR.drs = false;
      garageView('home', true);
    }
  } catch (e) { GR.mode = 'off'; cl.remove('studio', 'studio-garage'); GR.live = false; return; }
  if (!GR.live) { GR.live = true; GR.last = 0; caf(GR.raf); GR.raf = requestAnimationFrame(garageTick); }
}
function openGarage() {
  try { if (!GR.r) garageBuild(); } catch (e) { return; }
  const me = playerDriver();
  GR.spin = !REDUCED_MOTION; GR.roll = 0; GR.drs = false;
  if (!GR.car || GR.team !== me.team || GR.drv !== me) { GR.team = me.team; GR.drv = me; try { garageLoadCar(); } catch (e) { return; } }
  showScreen('garage'); GR.on = true;
  garageView('front');                       // eases over from the home shot
}
function closeGarage() {
  GR.on = false;
  showScreen('main');
}
function garageTeam(step) {
  const order = teamOrder(); let i = order.indexOf(GR.team);
  i = (i + step + order.length) % order.length;
  GR.team = order[i];
  GR.drv = DRIVERS.find(d => d.team === GR.team && d.player) || DRIVERS.find(d => d.team === GR.team);
  garageLoadCar();
  if (GR.view === 'cockpit' && GR.car.userData.cockpitRig) GR.car.userData.cockpitRig.visible = true;
}
$('btn-garage').addEventListener('click', openGarage);
// the main menu is up when the page loads: start the studio behind it (after
// the rest of the script has run; a failure here must never stop the game)
setTimeout(() => { try { if (!screens.main.classList.contains('hidden')) studioSync('main'); } catch (e) {} }, 0);
$('gr-back').addEventListener('click', closeGarage);
teamOrder().forEach(k => {
  const b = document.createElement('button'); b.className = 'gr-row'; b.dataset.team = k;
  b.innerHTML = '<i style="background:' + hexOf(TEAMS[k].color) + '"></i>' + TEAMS[k].name;
  b.addEventListener('click', () => { if (k !== GR.team) { GR.team = k; garageTeam(0); } });
  $('gr-list').appendChild(b);
});
$('gr-race').addEventListener('click', () => { setPlayerDriver(GR.drv.id); GR.drv = playerDriver(); garageUI(); });
document.querySelectorAll('#gr-bar [data-gt]').forEach(b => b.addEventListener('click', () => garageTyre(b.dataset.gt)));
$('gr-prev').addEventListener('click', () => garageTeam(-1));
$('gr-next').addEventListener('click', () => garageTeam(1));
$('gr-mate').addEventListener('click', () => {
  const mate = DRIVERS.find(x => x.team === GR.team && x.id !== GR.drv.id); if (!mate) return;
  GR.drv = mate; garageLoadCar();
  if (GR.view === 'cockpit' && GR.car.userData.cockpitRig) GR.car.userData.cockpitRig.visible = true;
});
$('gr-spin').addEventListener('click', () => { GR.spin = !GR.spin; if (GR.spin && GR.view && GR_VIEWS[GR.view].still) GR.view = null; garageUI(); });
$('gr-roll').addEventListener('click', () => { GR.roll = (GR.roll + 1) % 3; garageUI(); });
$('gr-drs').addEventListener('click', () => { GR.drs = !GR.drs; garageUI(); });
$('gr-tyre').addEventListener('click', () => {
  const seq = ['soft', 'medium', 'hard', 'inter', 'wet'];
  garageTyre(seq[(seq.indexOf(GR.tyre) + 1) % seq.length]);
});
document.querySelectorAll('#gr-bar [data-gv]').forEach(b => b.addEventListener('click', () => garageView(b.dataset.gv)));
window.addEventListener('keydown', e => {
  if (!GR.on) return;
  if (e.code === 'Escape') closeGarage();
  else if (e.code === 'ArrowLeft') garageTeam(-1);
  else if (e.code === 'ArrowRight') garageTeam(1);
  else if (/^(Equal|Minus|NumpadAdd|NumpadSubtract)$/.test(e.code)) { GR.want = null; GR.rad = Math.max(1.6, Math.min(14, GR.rad * (/Equal|Add/.test(e.code) ? 0.92 : 1.08))); }
});
$('btn-st-past').addEventListener('click', () => showPastSeasons('standings'));
// restore any saved season at boot
{
  const s = loadSeason();
  if (s && typeof s.round === 'number') G.seasonData = normalizeSeason(s);
}

// ---------- HUD ----------
function updateLapPanel() {
  const p = G.player;
  if (!p) return;
  updateAiChip();
  if (G.mode === 'race') {
    $('lap-val').textContent = Math.min(Math.max(p.phys.lap,1), G.raceLaps) + ' / ' + G.raceLaps;
    $('lap-label').textContent = 'LAP';
  } else if (G.mode === 'qualify') {
    $('lap-val').textContent = String(G.qualiLapsDone);
    $('lap-label').textContent = 'LAPS DONE';
  } else if (G.tt) {
    const n = G.tt.laps.length, of = G.tt.cfg.laps; $('lap-val').textContent = of ? Math.min(n + 1, of) + ' / ' + of : String(n);
    $('lap-label').textContent = of ? 'LAP' : 'LAPS DONE';
  } else {
    $('lap-val').textContent = String(p.lapTimes.length);
    $('lap-label').textContent = 'LAPS DONE';
  }
}

// purple FL marker for whoever holds the race fastest lap
function flTag(c) {
  return (G.raceFL && G.raceFL.id === c.driver.id)
    ? ' <span class="p-fl">FL</span>' : '';
}

// ---------- championship rivalry (Season) ----------
// Your title rival is the driver closest to you on points (nobody until the
// first points of the season are given). They race you harder (ai.rivalTarget), you get the live points swing, radio calls for the
// moments that matter, and a recap on the results screen.
function setupRival() {
  if (HAS_ENG) engineerReset();
  G.rivalCar = null; G._rv = null; G.radioQ = [];
  if (!G.seasonActive || G.mode !== 'race' || !G.player || !G.seasonData) return;
  const me = G.player, pts = G.seasonData.points || {}, myPts = pts[me.driver.id] || 0;
  const others = G.cars.filter(c => c !== me && c.ai);
  if (!Object.values(pts).some(v => v > 0)) return;
  let best = null, score = Infinity;
  others.forEach(c => {
    const sc = Math.abs((pts[c.driver.id] || 0) - myPts) - (pts[c.driver.id] || 0) * 0.001;
    if (sc < score) { score = sc; best = c; }
  });
  if (!best) return;
  G.rivalCar = best;
  G.rivalStart = { me: myPts, rv: pts[best.driver.id] || 0 };
  if (best.ai) best.ai.rivalTarget = me.phys;
}

// ---------- battle stakes (BUILD 123) ----------
// What each fight is worth, for every pair of cars: the AI reads it (through
// AI_STAKES) to decide how hard to attack, how early to defend, how often to
// throw a lunge and how quickly it cracks under pressure. Refreshed twice a
// second: running order, championship order (Season) and laps left.
let stakesT = 0;
function updateBattleStakes(dt) {
  if (G.mode !== 'race' || !G.raceStarted || !G.cars) return;
  stakesT -= dt; if (stakesT > 0) return; stakesT = 0.5;
  const run = G.cars.filter(c => !c.retired).sort((a, b) => b.phys.totalDist - a.phys.totalDist);
  const pts = (G.seasonActive && G.seasonData && G.seasonData.points) ? G.seasonData.points : null;
  let crank = null;
  if (pts && Object.values(pts).some(v => v > 0)) {
    crank = {};
    G.cars.map(c => c.driver.id).sort((a, b) => (pts[b] || 0) - (pts[a] || 0)).forEach((id, i) => { crank[id] = i + 1; });
  }
  run.forEach((c, i) => {
    c.phys._stk = { pos: i + 1, team: c.driver.team, cpos: crank ? crank[c.driver.id] : 0, cpts: pts ? (pts[c.driver.id] || 0) : 0 };
  });
  const leadLap = run.length ? run[0].phys.lap : 1;
  G._stkCtx = {
    lapsLeft: Math.max(0, (G.raceLaps || 0) - leadLap + 1),
    season: !!crank,
    rival: G.rivalCar ? G.rivalCar.phys : null,
    player: G.player ? G.player.phys : null,
  };
}
function battleStakes(a, b) {
  const A = a && a._stk, B = b && b._stk, X = G._stkCtx;
  if (!A || !B || !X) return 0;
  let s = 0;
  // the title rival (Season): everything
  if (X.rival && X.player && ((a === X.rival && b === X.player) || (a === X.player && b === X.rival))) s = 1;
  // championship neighbours (Season): next to each other in the standings,
  // within a race win of each other — closer = more; the top 3 a bit more
  if (X.season && A.cpos && B.cpos && Math.abs(A.cpos - B.cpos) === 1) {
    const dp = Math.abs(A.cpts - B.cpts);
    if (dp <= 25) s = Math.max(s, 0.55 + 0.35 * (1 - dp / 25) + (Math.min(A.cpos, B.cpos) <= 3 ? 0.1 : 0));
  }
  // what the position itself is worth today
  const hi = Math.min(A.pos, B.pos), lo = Math.max(A.pos, B.pos);
  if (lo - hi <= 2) {
    if (hi === 1) s = Math.max(s, 0.7);                      // the lead
    else if (hi <= 3 && lo >= 3) s = Math.max(s, 0.6);       // the podium
    else if (hi <= 10 && lo >= 10) s = Math.max(s, 0.5);     // the last point
    else s = Math.max(s, 0.25);
  }
  if (A.team === B.team) s = Math.max(s, 0.45);              // teammates: nobody wants to lose that one
  if (X.lapsLeft <= 3) s += X.lapsLeft <= 1 ? 0.35 : 0.2;    // the closing laps
  return Math.min(1, s);
}
if (typeof window !== 'undefined') window.AI_STAKES = battleStakes;

// battle radio: a word from the engineer at the moments that matter in a
// fight (one call per ~25 s at most, never under neutralisation)
function updateBattleRadio(dt) {
  if (G.mode !== 'race' || !G.raceStarted || !G.player || G.player.finished || G.player.retired) return;
  if (G.rc && G.rc.mode !== 'green') return;
  const me = G.player, mp = me.phys, L = G.track.length;
  G._brT = (G._brT || 0) - dt;
  const say = (id, banner, line) => {
    if (G._brT > 0) return false;
    if (HAS_ENG && /^b_(attack|defend)$/.test(id)) { const g = ENG.adv.said['g:fight']; if (g && G.simTime - g.t < 40) return false; ENG.adv.said['g:fight'] = { t: G.simTime, lap: mp.lap }; }   // (the engineer has just said much the same)
    G._brT = 25;
    radioCall(id, banner, line);
    return true;
  };
  const rel = c => { const raw = c.phys.totalDist - mp.totalDist; return ((raw % L) + L + L / 2) % L - L / 2; };
  for (const c of G.cars) {
    if (c === me || !c.ai || c.retired || c.finished || c.pitState) continue;
    const a = c.ai, g = rel(c);
    // an AI throwing a lunge down your inside
    if (a._lunge && a.attack && a.attack.target === mp && a._lungeSaid !== a.lunges) {
      a._lungeSaid = a.lunges;
      if (say('b_lunge', c.driver.id + ' IS DIVING DOWN THE INSIDE — LEAVE ROOM', 'Car on the inside! Leave him room.')) return;
    }
    // a mistake just up the road
    if ((a.mistakes || 0) !== (a._mistSaid || 0)) {
      a._mistSaid = a.mistakes || 0;
      if (g > 0 && g < 90 && a._mist && a._mist.kind === 'late') {
        if (say('b_mistake', c.driver.id + ' HAS LOCKED UP — GO FOR IT', "He's locked up! Go, go, go!")) return;
      }
    }
  }
  // positions lost / gained to a car right next to you
  const pos = me.phys._stk ? me.phys._stk.pos : null;
  if (pos != null && G._brPos != null && pos > G._brPos && mp.lap >= 2 && !me.pitState) {
    const by = G.cars.find(c => c !== me && c.phys._stk && c.phys._stk.pos === pos - 1 && rel(c) > 0 && rel(c) < 30);
    if (by && !by.pitState && say('b_counter', by.driver.id + ' IS PAST — SWITCHBACK ON THE EXIT', "He's past. Switchback on the exit, get him back.")) { G._brPos = pos; return; }
  }
  if (pos != null) G._brPos = pos;
  // a long fight in a battle that matters
  const ahead = G.cars.find(c => c !== me && !c.retired && rel(c) > 0 && rel(c) < 30);
  const behind = G.cars.find(c => c !== me && !c.retired && rel(c) < 0 && rel(c) > -25);
  if (ahead && battleStakes(mp, ahead.phys) >= 0.5) {
    G._brAtt = (G._brAtt || 0) + dt;
    if (G._brAtt > 12) { G._brAtt = -40; say('b_attack', ahead.driver.id + ' IS COVERING THE INSIDE — TRY THE OUTSIDE OR THE SWITCHBACK', "He's covering the inside. Try the outside, or set up the switchback."); return; }
  } else if (G._brAtt > 0) G._brAtt = 0;
  if (behind && battleStakes(mp, behind.phys) >= 0.5) {
    G._brDef = (G._brDef || 0) + dt;
    if (G._brDef > 12) { G._brDef = -40; say('b_defend', behind.driver.id + ' IS ALL OVER YOU — COVER THE INSIDE INTO THE BRAKING ZONES', "He's all over you. Cover the inside into the braking zones."); }
  } else if (G._brDef > 0) G._brDef = 0;
}

// ---------- race engineer (2.2: engineer.js) ----------
// main.js gives it the facts twice a second and puts out what it says. Every
// radio call in the game goes through its queue: one at a time, the most
// important first. Test pages without engineer.js keep the old radio.
const HAS_ENG = typeof ENGINEER !== 'undefined';
const ENG = HAS_ENG ? { adv: new ENGINEER.Advisor(), radio: new ENGINEER.Radio(), t: 0, est: null, estKey: '', estT: 0, ev: null, rc: 'green', rcAt: 0, rcN: 0, voiceAt: -99, mode: 'on' } : null;
const ENG_KEY = 'outlap_engineer';
if (HAS_ENG) { let m = null; try { m = localStorage.getItem(ENG_KEY); } catch (e) {} ENG.mode = ['on', 'text', 'off'].includes(m) ? m : (AUDIO.radioOn ? 'on' : 'text'); if ((ENG.mode === 'on') !== AUDIO.radioOn) ENG.mode = AUDIO.radioOn ? 'on' : (ENG.mode === 'on' ? 'text' : ENG.mode); }
if (HAS_ENG && window.__audioLabels) window.__audioLabels();   // (the ENGINEER button, now its setting has been read)
function engineerMode(m) { ENG.mode = m; AUDIO.setRadio(m === 'on'); try { localStorage.setItem(ENG_KEY, m); } catch (e) {} if (window.__audioLabels) window.__audioLabels(); }
function engineerReset() { ENG.adv.reset(); ENG.radio.reset(); ENG.t = 0; ENG.est = null; ENG.estKey = ''; ENG.ev = null; ENG.rc = 'green'; ENG.rcAt = 0; ENG.rcN = 0; ENG.voiceAt = -99; }
// one call: text for the screen, a line to say, or both
function radioCall(id, text, line, pri) {
  if (!HAS_ENG) { if (text) radio(text); if (line && AUDIO.radioLine) AUDIO.radioLine(id, line); return; }
  ENG.radio.offer({ id: id || undefined, text: text ? ownTag(text) : null, say: line || null, pri }, engineerNow());
}
function engineerNow() { return performance.now() / 1000; }
function engineerPump() {
  const now = engineerNow(), busy = now - ENG.voiceAt < 9 && !!(AUDIO.radioBusy && AUDIO.radioBusy());
  const m = ENG.radio.next(now, busy); if (!m || !ENGINEER.allow(ENG.mode, m)) return;
  if (m.text) feedMsg('\uD83D\uDCFB ' + m.text, null, 2.2 + m.text.length * 0.045, 'radio p' + m.pri, ENGINEER.PRI_LABEL[m.pri]);
  if (m.say && ENG.mode === 'on') { ENG.voiceAt = now; if (AUDIO.radioLine) AUDIO.radioLine(m.id, m.say); }
}
function engineerStep(dt) {
  if (!HAS_ENG) return;
  ENG.t -= dt; if (ENG.t > 0) return; ENG.t = 0.5;
  if (G.mode !== 'race' || !G.raceStarted || !G.player || ENG.mode === 'off') { ENG.ev = null; return; }
  const s = engineerSnap(); ENG.ev = null;
  for (const m of ENG.adv.tick(s)) { m.text = ownTag(m.text); ENG.radio.offer(m, engineerNow()); }
}
// what a stop costs and wins back, from the game's own tyre and pit model.
// Worked out once a lap, and again when something changes (a safety car, new tyres)
function engineerEst(c, order, rc) {
  const p = c.phys, N = G.raceLaps, left = N - p.lap, lapT = aiLapGuess(c), key = [p.lap, rc, p.compound, tyreCategory(p.compound) === 0].join();
  if (ENG.est && ENG.estKey === key && G.simTime - ENG.estT < 25) return ENG.est;
  const lane = projPitLoss(lapT), box = 2.6 + (p.dmgWing > 0.15 ? 4.5 : 0) + (p.dmgFloor > 0.15 ? 3.5 : 0), must = boxMustChange(c);
  const M = { comps: COMPOUNDS, floor: 0.90, scale: TYRE_WEAR_SCALE, lapKm: G.track.length / 1000, perGrip: PROJ.KT * lapT };
  const E = { loss: lane + box, lossNow: lane * (rc === 'sc' ? 0.5 : rc === 'vsc' ? 0.65 : 1) + box, perGrip: M.perGrip, cold: 0.8, best: null, gain: 0, next: null, over: 0 };
  // where a stop would drop you: everyone who'd come past while you're in the
  // lane. Running in their traffic costs time too: 8 s plus 2 s a place, fitted
  // to six pairs of test races, with and without the stop (docs/RACE_ENGINEER.md)
  const here = order.indexOf(c) + 1; let pos = here;
  for (const o of order) if (o !== c && !o.retired && o.phys.totalDist < p.totalDist) { const g = timingGap(o, c); if (g != null && g < E.lossNow && !o.pitState) pos++; }
  E.rejoin = { pos }; E.traffic = pos > here ? Math.min(24, 8 + 2 * (pos - here)) : 0;
  if (tyreCategory(p.compound) === 0 && left > 0) {
    const g = {}; for (const n of ['soft', 'medium', 'hard']) if (!(must && n === p.compound)) g[n] = ENGINEER.stopGain(M, n, p.compound, p.tyreWearKm, left);
    E.best = Object.keys(g).reduce((a, b) => (g[b] > g[a] ? b : a)); E.gain = g[E.best];
    const pl = c.pitPlan && c.pitPlan[0]; E.over = pl && g[pl] != null ? E.gain - g[pl] : 0;
    const st = planStops(p.lap, p.compound, p.tyreWearKm, N > 20 && !c.pitted && !c.usedWet, c._dryMask || 0, lapT, lane + box + Math.max(5, E.traffic));   // (two dry tyres only matter while the stop is still owed)
    E.next = st.stops.length ? st.stops[0] : null;
  } else if (left > 0) E.best = aiCompoundFor(left, null);
  E.freshGrip = E.best ? COMPOUNDS[E.best].grip : 1;
  ENG.est = E; ENG.estKey = key; ENG.estT = G.simTime;
  return E;
}
function engineerSnap() {
  const c = G.player, p = c.phys, L = G.track.length, N = G.raceLaps, w = G.weather, wet = w.wetness || 0;
  const order = liveOrder().filter(o => !o.retired || o === c), i = order.indexOf(c), mate = G.cars.find(o => o !== c && o.driver.team === c.driver.team && !o.retired);
  const md = (G.rc && G.rc.mode) || 'green', rc = md === 'sc' ? 'sc' : md === 'vsc' ? 'vsc' : md === 'green' ? 'green' : 'other';
  if (rc !== ENG.rc) { ENG.rc = rc; ENG.rcAt = G.simTime; if (rc === 'sc' || rc === 'vsc') ENG.rcN++; }
  const nStops = o => (o.pitted ? 1 : 0) + (o.pitted2 ? 1 : 0);
  const near = (o, gap) => (o && !o.finished ? { id: o.driver.id, gap, pit: !!o.pitState || !!o.pitArmed && !!o.phys.pitBound, stops: nStops(o), grip: o.phys.tyreMul || 1, wetTyre: tyreCategory(o.phys.compound) > 0 } : null);
  const A = order[i - 1], B = order[i + 1], cw = COMPOUNDS[p.compound], mul = p.tyreMul != null ? p.tyreMul : cw.grip, floorG = Math.max(0.01, cw.grip - 0.90);
  // the weather, the way the AI's pit wall reads it: about a lap ahead, and still so a lap later
  const have = tyreCategory(p.compound); let want = wantedCategory(have, projectedWetness(1.2));
  if (want === 1 && have === 0 && wantedCategory(1, projectedWetness(3)) === 2) want = 2;
  if (want !== have && wantedCategory(have, projectedWetness(2.5)) === have) want = have;
  const when = f => { for (let k = 0; k <= 8; k += 0.5) if (f(idealCategory(projectedWetness(k)))) return k; return null; };
  const moving = w.scenario === 'incoming' || w.scenario === 'drying', g = pitLaneGeom(G.track), toEntry = (((g.entryStart - p.lapDist) % L) + L) % L, E = engineerEst(c, order, rc);
  const s = {
    t: G.simTime, dt: 0.5, lap: Math.max(1, p.lap), laps: N, left: N - Math.max(1, p.lap), frac: p.lapDist / L, dist: p.totalDist / L, over: !!(c.finished || c.retired || p.dead), pit: !!c.pitState, armed: !!c.pitArmed || !!c.driveThrough,
    pos: i + 1, grid: G.cars.indexOf(c) + 1, rc, rcN: ENG.rcN, rcT: G.simTime - ENG.rcAt, best: c.bestLap, stops: nStops(c), owes: N > 20 && !c.pitted && !c.usedWet && wet <= WET_INTER,
    ahead: near(A, A ? timingGap(c, A) : null), behind: near(B, B ? timingGap(B, c) : null), mate: mate ? { id: mate.driver.id, pos: order.indexOf(mate) + 1 } : null, rival: G.rivalCar ? G.rivalCar.driver.id : null,
    drs: !!p.drsOpen || G.playerDrsState >= 1, drsOn: p.lap >= 2 && wet < 0.3 && !(G.rc && G.rc.drsOffUntilLap > p.lap),
    tyre: { comp: p.compound, grip: mul, life: p.tyreLife, gone: (cw.grip - mul) / floorG, temp: p.tyreTemp, puncture: p.puncture > 0, cliff: Math.max(0, (mul - (0.90 + (1 - ENGINEER.CFG.worn) * floorG)) / (cw.wearPerKm * TYRE_WEAR_SCALE * L / 1000)) },
    wx: { wet, now: idealCategory(wet), have, want, rainIn: moving && have === 0 ? when(k => k >= 1) : null, dryIn: moving && have > 0 ? when(k => k === 0) : null, wetIn: moving && have === 1 ? when(k => k === 2) : null },
    est: E, planned: c.pitPlan && c.pitPlan[0], decide: !c.pitState && p.lap >= 1 && toEntry > ENGINEER.CFG.decideTo && toEntry < L * ENGINEER.CFG.decideFrom, champ: null, ev: ENG.ev,
  };
  if (G.seasonActive && G.seasonData && s.left <= Math.max(3, N * 0.15)) {
    const pts = G.seasonData.points || {}, now = {}, ids = G.cars.map(o => o.driver.id); ids.forEach(id => { now[id] = pts[id] || 0; }); order.forEach((o, k) => { if (!o.retired) now[o.driver.id] += SEASON_POINTS[k] || 0; });
    const me = c.driver.id, rank = q => ids.filter(id => id !== me && (q[id] || 0) > (q[me] || 0)).length + 1, togo = TRACKS.length - (G.seasonData.round || 0) - 1;
    const next = Math.max(...ids.filter(id => id !== me).map(id => now[id]));
    if (Object.keys(pts).length) s.champ = { was: rank(pts), now: rank(now), title: !(G.seasonData.clinch && G.seasonData.clinch.driver) && now[me] - next > MAX_DRV_PTS * togo };
  }
  return s;
}

// radio: queued engineer calls, one at a time, never over another banner
function radio(text) {
  if (HAS_ENG) { ENG.radio.offer({ text: ownTag(text), pri: 4, ttl: 30 }, engineerNow()); return; }   // (title-rival news: worth waiting for)
  if (!G.radioQ) G.radioQ = [];
  if (G.radioQ.length < 4) G.radioQ.push(ownTag(text));
}
function pumpRadio() {
  if (HAS_ENG) { engineerPump(); return; }
  if (!G.radioQ || !G.radioQ.length) return;
  const now = performance.now();
  if (G._radioFeedT && now - G._radioFeedT < 2500) return;     // one line at a time
  G._radioFeedT = now;
  feedMsg('📻 ' + G.radioQ.shift(), '#7fd1ff', 3.5, 'radio');
}

// current running order, the same way the timing tower ranks it
function liveOrder() {
  return G.cars.slice().sort((a, b) => {
    if (!!a.retired !== !!b.retired) return a.retired ? 1 : -1;
    if (a.finished && b.finished) return a.finishTime - b.finishTime;
    if (a.finished) return -1;
    if (b.finished) return 1;
    return b.phys.totalDist - a.phys.totalDist;
  });
}

function updateRivalry() {
  const el = $('title-battle');
  const rv = G.rivalCar, me = G.player;
  if (!el) return;
  if (!rv || !me || G.mode !== 'race' || !G.raceStarted) { el.classList.add('hidden'); pumpRadio(); return; }
  // live points swing "if it ended now"
  const order = liveOrder();
  const pos = c => order.indexOf(c) + 1;
  const ptsFor = c => c.retired ? 0 : (SEASON_POINTS[pos(c) - 1] || 0);
  const nowMe = G.rivalStart.me + ptsFor(me), nowRv = G.rivalStart.rv + ptsFor(rv);
  const diff = nowMe - nowRv, rid = rv.driver.id;
  el.classList.remove('hidden');
  el.innerHTML = '<span class="tb-k">TITLE IF IT ENDS NOW</span> YOU <b>' + nowMe + '</b> · ' + rid + ' <b>' + nowRv
    + '</b> <span class="' + (diff >= 0 ? 'tb-up' : 'tb-dn') + '">' + (diff >= 0 ? '+' : '') + diff + '</span>';

  // radio moments
  const st = G._rv || (G._rv = { ahead: null, closeCall: false, huntCall: false, pitCall: false, pen: 0, out: false });
  const inPit = me.pitState || rv.pitState;
  const meAhead = me.phys.totalDist > rv.phys.totalDist;
  if (st.ahead !== null && st.ahead !== meAhead && !inPit && !me.finished && !rv.finished && !rv.retired) {
    radio(meAhead ? 'YOU\'RE AHEAD OF ' + rid + ' — P' + pos(me) + '. KEEP HIM BEHIND' : rid + ' HAS GOT PAST. HE\'S P' + pos(rv));
    st.closeCall = st.huntCall = false;
  }
  st.ahead = meAhead;
  if (!inPit && !rv.retired) {
    // (only when he's the very next car: on the opening lap the whole field is within
    // a second, and "go get him" about a leader twelve cars up the road is nonsense)
    const next = Math.abs(pos(me) - pos(rv)) === 1;
    const gBehind = meAhead && next ? timingGap(rv, me) : null, gAhead = !meAhead && next ? timingGap(me, rv) : null;
    const drsOK = me.phys.lap >= 2 && !((G.weather && G.weather.wetness) > 0.55) && !(typeof rcDrsBlocked === 'function' && rcDrsBlocked(G));   // (as updateDRS has it)
    if (gBehind != null) {
      if (gBehind < 1.0 && !st.closeCall) { radio(rid + ' IS ' + gBehind.toFixed(1) + 's BEHIND — DEFEND'); st.closeCall = true; }
      if (gBehind > 2.0) st.closeCall = false;
    }
    if (gAhead != null) {
      if (gAhead < 1.0 && !st.huntCall) { radio(rid + ' ' + gAhead.toFixed(1) + 's AHEAD — ' + (drsOK ? 'DRS RANGE, ' : '') + 'GO GET HIM'); st.huntCall = true; }
      if (gAhead > 2.0) st.huntCall = false;
    }
  }
  if (rv.pitState === 'entering' && !st.pitCall) { radio(rid + ' IS PITTING — PUSH NOW'); st.pitCall = true; }
  if (!rv.pitState) st.pitCall = false;
  const pen = (G.penalties && G.penalties[rid]) || 0;
  if (pen > st.pen) radio(rid + ' HAS A ' + (pen - st.pen) + 's PENALTY');
  st.pen = pen;
  if (rv.retired && !st.out) { radio(rid + ' IS OUT OF THE RACE! BIG POINTS SWING'); st.out = true; }
  pumpRadio();
}

// Cars within a second of you, ahead and behind, with the trend over the last
// second: green = going your way (closing on the car ahead / pulling away from
// the one behind), red = the opposite.
function updateCloseGaps() {
  const box = $('close-gaps'); if (!box) return;
  const me = G.player;
  if (!(G.mode === 'race' && G.raceStarted && me && !me.finished && !me.retired && !me.pitState)) {
    box.classList.add('hidden'); return;
  }
  let ahead = null, behind = null, da = 1e9, db = 1e9;
  const L = G.track.length;
  for (const o of G.cars) {
    if (o === me || o.finished || o.retired || o.pitState) continue;
    const d = o.phys.totalDist - me.phys.totalDist;
    if (d > 0 && d < da && d < L * 0.5) { da = d; ahead = o; }
    if (d < 0 && -d < db && -d < L * 0.5) { db = -d; behind = o; }
  }
  const ga = ahead ? timingGap(me, ahead) : null;
  const gb = behind ? timingGap(behind, me) : null;
  if (!G._cg) G._cg = {};
  const row = (el, car, gap, isAhead) => {
    const show = car && gap != null && gap <= 1.0;
    el.classList.toggle('hidden', !show);
    if (!show) return false;
    const key = (isAhead ? 'a:' : 'b:') + car.driver.id;
    const hist = G._cg[key] || (G._cg[key] = []);
    hist.push([G.simTime, gap]);
    while (hist.length && G.simTime - hist[0][0] > 1.0) hist.shift();
    const trend = gap - hist[0][1];                       // + = gap growing
    const goodWay = isAhead ? trend < -0.02 : trend > 0.02;
    const badWay = isAhead ? trend > 0.02 : trend < -0.02;
    el.className = 'cg-row ' + (goodWay ? 'good' : badWay ? 'bad' : 'flat') + (car === G.rivalCar ? ' rival' : '');
    el.querySelector('.cg-name').textContent = car.driver.id;
    el.querySelector('.cg-val').textContent = (isAhead ? '+' : '−') + gap.toFixed(2);
    return true;
  };
  const a = row($('cg-ahead'), ahead, ga, true), b = row($('cg-behind'), behind, gb, false);
  box.classList.toggle('hidden', !(a || b));
}

// ---------- spotter ----------
// Edge arrows light up for the direction a nearby car is in (ahead, left,
// right, behind-left, behind, behind-right), brighter the closer it is; red
// when it's very close or closing fast. A red bar on the screen edge = a car
// overlapping alongside on that side. Range ~1s at the current speed.
function updateSpotter() {
  const box = $('spotter'); if (!box) return;
  const me = G.player;
  if (!(G.state === 'driving' && me && !me.finished && !me.retired && !me.pitState)) {
    box.classList.add('hidden'); return;
  }
  box.classList.remove('hidden');
  if (!G._sp) G._sp = { arrows: {}, prev: {}, t: G.simTime };
  const S = G._sp;
  if (!S.arrows.a) box.querySelectorAll('.sp-arrow').forEach(el => S.arrows[el.dataset.s] = el);
  const dtS = Math.max(1e-3, G.simTime - S.t); S.t = G.simTime;
  const p = me.phys, h = p.heading;
  const fx = Math.sin(h), fz = Math.cos(h), rx = -Math.cos(h), rz = Math.sin(h); // forward / screen-right
  const range = Math.max(30, Math.abs(p.speed) * 1.0);
  const lvl = { a:0, l:0, r:0, bl:0, b:0, br:0 }, hot = {};
  let barL = 0, barR = 0;
  for (const o of G.cars) {
    if (o === me || o.retired || o.pitState || o.phys.inPit) continue;
    const dx = o.phys.x - p.x, dz = o.phys.z - p.z, d = Math.hypot(dx, dz);
    const id = o.driver.id, prev = S.prev[id]; S.prev[id] = d;
    if (d > range) continue;
    const along = dx * fx + dz * fz, side = dx * rx + dz * rz;
    if (Math.abs(along) < 5.8 && Math.abs(side) < 4.8) {      // overlapping, wheel to wheel
      if (side >= 0) barR = 1; else barL = 1;
      continue;
    }
    const closing = prev != null ? (prev - d) / dtS : 0;
    const k = 0.25 + 0.75 * (1 - d / range);
    const ang = Math.atan2(side, along) * 180 / Math.PI;
    const a = Math.abs(ang);
    const s = a <= 25 ? 'a' : a <= 115 ? (ang > 0 ? 'r' : 'l') : a <= 170 ? (ang > 0 ? 'br' : 'bl') : 'b';
    lvl[s] = Math.max(lvl[s], k);
    if (d < 12 || closing > 4) hot[s] = 1;
  }
  for (const s in lvl) {
    const el = S.arrows[s]; if (!el) continue;
    el.style.opacity = lvl[s] ? lvl[s].toFixed(2) : '0';
    el.classList.toggle('hot', !!hot[s]);
  }
  $('sp-bar-l').style.opacity = barL ? '1' : '0';
  $('sp-bar-r').style.opacity = barR ? '1' : '0';
}

// ---------- BUILD 133: shift lights ----------
// 15 LEDs (5 green, 5 red, 5 blue) across the useful band, ~10,000 rpm to the
// shift point; all blue and flashing = shift now (not in top gear).
function updateShiftLights(ph) {
  const el = $('shift-lights'); if (!el) return;
  if (!el._leds) el._leds = Array.from(el.children);
  const f = ph.rpmFrac || 0;
  const n = Math.max(0, Math.min(15, Math.round((f - 0.62) / 0.35 * 15)));
  const g = ph.gear, limit = f > 0.965 && g !== 8 && g !== 'N' && g !== 'R' && ph.throttle > 0.3;
  const flash = limit && (performance.now() % 160) < 80;
  if (el._n !== n) {
    el._n = n;
    el._leds.forEach((d, i) => { const on = i < n; if (d._on !== on) { d._on = on; d.className = on ? 'on' : ''; } });
  }
  if (el._flash !== flash) { el._flash = flash; el.classList.toggle('limit', flash); }
}

// ---------- BUILD 133: name tags over the cars ahead ----------
// Up to three cars within 160 m ahead get a broadcast tag (position, team
// colour, code, distance), placed over the car in screen space.
const _tagV = new THREE.Vector3();
function updateCarTags() {
  const box = $('car-tags'); if (!box) return;
  const me = G.player;
  if (!box._pool) {
    box._pool = [];
    for (let i = 0; i < 3; i++) {
      const t = document.createElement('div');
      t.className = 'ctag';
      t.innerHTML = '<span class="ct-p"></span><span class="ct-sw"></span><span class="ct-n"></span><span class="ct-d"></span>';
      t._p = t.children[0]; t._sw = t.children[1]; t._n = t.children[2]; t._d = t.children[3];
      box.appendChild(t); box._pool.push(t);
    }
  }
  const pool = box._pool;
  const show = G.state === 'driving' && me && me.mesh && !me.pitState && !keys['KeyV'];
  const picks = [];
  if (show) {
    const L = G.track.length;
    for (const o of G.cars) {
      if (o === me || o.retired || o.finished || o.pitState || !o.mesh || (o.phys && o.phys.inPit)) continue;
      const d = (((o.phys.lapDist - me.phys.lapDist) % L) + L) % L;
      if (d > 6 && d < 160) picks.push([d, o]);
    }
    picks.sort((a, b) => a[0] - b[0]);
  }
  const hud = $('hud'), W = hud ? hud.clientWidth : VW(), H = hud ? hud.clientHeight : VH();
  if (picks.length) camera.updateMatrixWorld();
  let used = 0;
  const placed = [];                       // tags already placed: nearer cars win, farther ones stack above
  for (let i = 0; i < picks.length && used < pool.length; i++) {
    const [d, o] = picks[i];
    _tagV.copy(o.mesh.position); _tagV.y += 1.35;
    _tagV.project(camera);
    if (_tagV.z > 1 || _tagV.z < -1 || Math.abs(_tagV.x) > 0.96 || _tagV.y > 0.96 || _tagV.y < -0.9) continue;
    const t = pool[used++];
    const x = (_tagV.x + 1) / 2 * W;
    let y = (1 - _tagV.y) / 2 * H - 6;
    const TW = 112, TH = 21;               // tag footprint (px) for the overlap check
    for (let guard = 0; guard < 4; guard++) {
      const hit = placed.find(q => Math.abs(q.x - x) < TW && Math.abs(q.y - y) < TH);
      if (!hit) break;
      y = hit.y - TH;
    }
    placed.push({ x, y });
    t.style.transform = 'translate(' + x.toFixed(1) + 'px,' + y.toFixed(1) + 'px) translate(-50%,-100%)';
    t.style.opacity = d > 110 ? Math.max(0.2, 1 - (d - 110) / 60).toFixed(2) : '1';
    const pos = G._posOf && G._posOf.get(o);
    const pt = pos ? String(pos) : '';
    if (t._p.textContent !== pt) { t._p.textContent = pt; t._p.style.display = pt ? '' : 'none'; }
    if (t._n.textContent !== o.driver.id) {
      t._n.textContent = o.driver.id;
      t._sw.style.background = '#' + TEAMS[o.driver.team].color.toString(16).padStart(6, '0');
    }
    const dt = Math.round(d) + ' m';
    if (t._d.textContent !== dt) t._d.textContent = dt;
    const rv = o === G.rivalCar;
    if (t._rv !== rv) { t._rv = rv; t.classList.toggle('rival', rv); }
    if (t.style.display !== 'flex') t.style.display = 'flex';
  }
  for (let i = used; i < pool.length; i++) if (pool[i].style.display !== 'none') pool[i].style.display = 'none';
}

// Timing tower scrolls (mouse wheel), and on its own keeps your row in view —
// so in P15 you still see your time and the cars around you. A manual scroll
// is respected for 4 s before it follows you again.
function keepMeInView(panel) {
  if (!panel || panel.style.display === 'none') return;
  if (!panel._wheelHooked) {
    panel._wheelHooked = true;
    panel.addEventListener('wheel', () => { panel._userScrollT = performance.now(); }, { passive: true });
  }
  if (panel._userScrollT && performance.now() - panel._userScrollT < 4000) return;
  const me = panel.querySelector('.pos-row.me');
  if (!me || panel.scrollHeight <= panel.clientHeight + 2) { panel.scrollTop = 0; return; }
  // centre my row, but never scroll past the leader when I'm near the top
  const want = me.offsetTop - panel.clientHeight / 2 + me.offsetHeight / 2;
  panel.scrollTop = Math.max(0, Math.min(panel.scrollHeight - panel.clientHeight, want));
}

function updateBoxCall() {
  const el = $('box-call'); if (!el) return;
  const c = G.player;
  let show = c && c.pitArmed && c.boxCall && !c.driveThrough && (!c.pitState || c.pitState === 'entering')
    && G.state === 'driving';
  // BUILD 123: the panel sat over the track until the stop. Now it's up for
  // 8 s when the box is called (or until you pick a tyre, then 0.9 s more to
  // show your pick) and goes away; 1-5 still change the call and flash it.
  if (c && !c.pitArmed) c.boxPanelUntil = null;
  if (show) {
    if (c.boxPanelUntil == null) c.boxPanelUntil = G.simTime + 8;
    if (!(G.simTime < c.boxPanelUntil)) show = false;
  }
  el.classList.toggle('hidden', !show);
  if (!show) return;
  const lapNow = c.pitArmLap == null || c.phys.lap >= c.pitArmLap;
  $('bc-title').textContent = (lapNow ? 'BOX THIS LAP' : 'BOX NEXT LAP') + ' — TYRE';
  const must = boxMustChange(c);
  el.querySelectorAll('.bc-chip').forEach(ch => {
    ch.classList.toggle('sel', ch.dataset.t === c.boxCall);
    ch.classList.toggle('off', must && ch.dataset.t === c.phys.compound);
  });
  const w = G.weather ? G.weather.wetness : 0, ideal = idealCategory(w), cat = tyreCategory(c.boxCall);
  $('bc-hint').textContent = cat < ideal ? (ideal === 2 ? 'TRACK SOAKED — WETS ADVISED' : 'TRACK WET — INTERS ADVISED')
    : cat > ideal ? (ideal === 0 ? 'TRACK DRY ENOUGH FOR SLICKS' : 'INTERS WOULD BE QUICKER')
    : (G.weather && G.weather.scenario === 'incoming' && w < 0.15 ? 'RAIN DUE ~LAP ' + G.weather.arriveLap : '1-5 TO CHANGE · P TO CANCEL');
}

function updateHUD() {
  updateBoxCall();
  updateCloseGaps();
  updateSpotter();
  updateRivalry();
  // key help fades once you're under way — it sat over the speedo all race
  { const ch = $('controls-hint'); if (ch) ch.classList.toggle('faded', G.simTime > 12); }
  const p = G.player;
  if (!p) return;
  $('speed-val').textContent = p.phys.kmh;
  $('gear-val').textContent = p.phys.gear;
  $('rpm-fill').style.width = (p.phys.rpmFrac*100).toFixed(0) + '%';
  updateShiftLights(p.phys);
  // tyre compound + wear
  {
    const cw = COMPOUNDS[p.phys.compound];
    $('tyre-dot').style.borderColor = '#' + cw.color.toString(16).padStart(6,'0');
    $('tyre-letter').textContent = cw.label;
    const life = p.phys.tyreLife;
    $('tyre-fill').style.width = (life*100).toFixed(0) + '%';
    $('tyre-fill').style.background = life > 0.5 ? '#2ecc71' : life > 0.25 ? '#f5c518' : '#e74c3c';
    // pulse a pit reminder while the mandatory stop is outstanding
    const needPit = G.mode === 'race' && G.raceLaps > 20 && !p.pitted && !p.usedWet && !p.pitState && p.phys.lap >= 2;
    // an outstanding drive-through: how many laps are left to serve it
    const dtLeft = (G.mode === 'race' && p.driveThrough && p.dtDue != null && !p.pitState) ? p.dtDue - p.phys.lap + 1 : 0;
    const set = (id, t) => { const e = $(id); if (e && e.textContent !== t) e.textContent = t; };
    set('tyre-name', ({ soft: 'Soft', medium: 'Medium', hard: 'Hard', inter: 'Intermediate', wet: 'Wet' })[p.phys.compound] || '');
    set('tyre-life', Math.round(life * 100) + '%');
    // the next stop: a drive-through to serve, the stop you still owe, or the plan
    const pp = $('pit-plan');
    if (pp) {
      const nextT = p.pitPlan && p.pitPlan[0], TN = { soft: 'soft', medium: 'medium', hard: 'hard', inter: 'intermediate', wet: 'wet' };
      const on = p.phys.pitBound && !p.pitState;
      set('pit-plan', G.mode !== 'race' ? '' : dtLeft > 0 ? 'D-T: BOX WITHIN ' + dtLeft + (dtLeft === 1 ? ' LAP' : ' LAPS') : on ? 'Boxing now' : needPit ? 'Stop still to make: P to pit' : p.pitPlan && p.pitPlan.length ? 'Next stop: ' + (TN[nextT] || '') + (p.pitPlan.length > 1 ? ', then ' + (TN[p.pitPlan[1]] || '') : '') : p.pitted ? 'No more stops planned' : 'No stop planned');
      const cls = dtLeft > 0 ? 'dt' : needPit || on ? 'due' : ''; if (pp.className !== cls) pp.className = cls;
    }
    // tyre temperature: blue = cold, green = in the window, red = overheating
    const T = p.phys.tyreTemp;
    const tempC = Math.round(45 + T * 75); // display as ~50-130°C
    const te = $('tyre-temp');
    te.textContent = tempC + '° ' + (T < 0.45 ? 'cold' : T < 0.92 ? 'good' : 'too hot');
    te.style.color = T < 0.45 ? '#8cc2ff' : T < 0.92 ? '#5fe39a' : '#ff8a80';
    // DRS badge + detection readout
    // aids / grip lights: ABS working, TC cutting, a locked wheel
    {
      const ph = p.phys, now = G.simTime;
      const lit = (id, on, cls) => { const e = $(id); if (e) e.className = on ? cls : ''; };
      lit('aid-abs', ph.absActive, 'on');
      lit('aid-tc', ph.tcActive, 'on');
      lit('aid-lock', ph.locked, 'bad');
      const fs = $('aid-flat');
      if (fs) { const f = ph.flatSpot || 0; fs.style.display = f > 0.1 ? '' : 'none'; fs.textContent = 'FLAT SPOT ' + Math.round(f * 100) + '%'; }
    }
    const db = $('drs-badge');
    const s = G.playerDrsState;
    db.className = s === 2 ? 'open' : (s === 1 || s === 1.5) ? 'armed' : (s ? 'zone' : '');
    // damage readout — only appears once something is actually broken
    {
      const dmgEl = $('dmg-info');
      if (dmgEl) {
        const bits = [];
        if (p.phys.puncture > 0) bits.push('PUNCTURE');
        if (p.phys.dmgWing > 0.12) bits.push('WING ' + Math.round(p.phys.dmgWing*100) + '%');
        if (p.phys.dmgFloor > 0.12) bits.push('FLOOR ' + Math.round(p.phys.dmgFloor*100) + '%');
        dmgEl.textContent = bits.join(' · ');
        dmgEl.style.display = bits.length ? 'block' : 'none';
      }
    }
    const di = $('drs-info');
    if (di) {
      const tow = G.playerTow || 0;
      const towTxt = tow > 0.12 ? 'TOW ' + Math.round(tow * 100) + '%' : '';
      di.textContent = towTxt && G.drsInfo ? (towTxt + ' · ' + G.drsInfo)
                     : (towTxt || G.drsInfo || '');
      di.className = s === 2 ? 'open' : (s === 1 || s === 1.5) ? 'armed' : '';
    }
  }
  $('cur-time').textContent = G.raceStarted ? fmtTime(G.simTime - p.curLapStart) : '--:--.---';
  if (G.mode === 'qualify') {
    // count-down clock: mm:ss, red under 30s, "FLAG" once time is up
    const rem = Math.max(0, G.qualiTime);
    const mm = Math.floor(rem/60), ss = Math.floor(rem%60);
    const sc = $('session-clock');
    sc.textContent = G.qualiFlag ? '🏁 FINISH LAP' : ('Q  ' + mm + ':' + String(ss).padStart(2,'0'));
    sc.style.color = (!G.qualiFlag && rem < 30) ? '#ff5c5c' : '#dfe8ff';
  } else {
    $('session-clock').style.color = '#dfe8ff';
    $('session-clock').textContent = G.mode === 'race' ? '' : fmtTime(G.simTime);
  }

  // positions
  const panel = $('pos-panel');
  let myPos = 0, fieldN = 0;
  G._posOf = null;
  if (G.mode === 'race' && G.cars.length > 1) {
    let order = G.cars.slice().sort((a,b) => {
      if (!!a.retired !== !!b.retired) return a.retired ? 1 : -1;
      if (a.finished && b.finished) return a.finishTime - b.finishTime;
      if (a.finished) return -1;
      if (b.finished) return 1;
      return b.phys.totalDist - a.phys.totalDist;
    });
    // Once the chequered flag is out, the tower shows the provisional RESULT —
    // the same classification the results screen uses (laps first, then time
    // including penalties). Ordering finished cars purely by crossing time put
    // lapped cars that happened to cross the line just ahead of you above you
    // (you'd see "P6" at the flag and then get P3 in the results).
    let provisional = null;
    if (G.firstFinish) {
      if (!G._provCls || G.simTime - G._provT > 0.25) {
        G._provT = G.simTime;
        G._provCls = classifyRace(G.cars.map(c => ({
          id: c.driver.id, retired: !!c.retired, dsq: !!c.dsq, finished: !!c.finished, finishTime: c.finishTime,
          lapsDone: c.finished ? Math.min(G.raceLaps, c.finishDist != null
            ? Math.floor((c.finishDist + 0.02 * G.track.length) / G.track.length) : (c.lapsDone != null ? c.lapsDone : G.raceLaps)) : null,
          lap: Math.min(c.phys.lap, lapsByDist(c) + 1), lapDist: c.phys.lapDist, totalDist: c.phys.totalDist,
          bestLap: c.bestLap, pitted: !!c.pitted || !!c.usedWet, _car: c })),
          { raceLaps: G.raceLaps, trackLen: G.track.length, simTime: G.simTime, penalties: G.penalties || {}, mandatoryStop: G.raceLaps > 20 });
      }
      provisional = new Map(G._provCls.map(r => [r.src._car, r]));
      order = G._provCls.map(r => r.src._car);
    }
    let html = '';
    const leader = order[0];
    G._posOf = new Map(order.map((c, i) => [c, i + 1]));
    myPos = G._posOf.get(p) || 0; fieldN = order.length;
    order.forEach((c,i) => {
      const sw = '#' + TEAMS[c.driver.team].color.toString(16).padStart(6,'0');
      let gap = '';
      const pr = provisional && provisional.get(c);
      if (c.retired) gap = 'OUT';
      else if (pr && i > 0) gap = pr.status === 'dsq' ? 'DSQ' : (pr.text || '');
      else if (i === 0) gap = c.finished ? 'FIN' : 'Leader';
      else if (c.finished) gap = '+' + (c.finishTime - leader.finishTime).toFixed(1);
      else {
        let g = timingGap(c, leader);
        if (g == null) {
          const dd = leader.phys.totalDist - c.phys.totalDist;   // fallback: first lap / after resume
          g = dd / Math.max(c.phys.speed, 20);
        }
        gap = '+' + g.toFixed(1) + 's';
      }
      // broadcast-style in-pit tag next to the driver
      const pitTag = c.retired
        ? ' <span class="p-pen">DNF</span>'
        : (c.pitState ? ' <span class="p-pit">' + (c.driveThrough ? 'D-T' : 'PIT') + '</span>'
           : c.phys.pitBound ? ' <span class="p-pit">BOX</span>'
           : c.blueBy ? ' <span class="p-blue">BLUE</span>' : '');
      // outstanding penalties, exactly as the real timing tower carries them:
      // accumulated time penalties, plus an unserved drive-through
      const secs = (G.penalties && G.penalties[c.driver.id]) || 0;
      const flashed = G.penaltyFlash && G.penaltyFlash[c.driver.id];
      const fresh = flashed != null && (G.simTime - flashed) < 5;
      let penTag = '';
      if (c.driveThrough && !c.pitState)
        penTag += ' <span class="p-pen' + (fresh ? ' new' : '') + '">D-T</span>';
      if (secs > 0)
        penTag += ' <span class="p-pen' + (fresh ? ' new' : '') + '">+' + secs + 's</span>';
      html += '<div class="pos-row'+(c.driver.player?' me':'')+(c===G.rivalCar?' rival':'')+'">'
        + '<span class="p-num">'+(i+1)+'</span>'
        + '<span class="p-swatch" style="background:'+sw+'"></span>'
        + tyreDot(c.phys.compound)
        + '<span class="p-name">'+tagOf(c.driver.id)+pitTag+penTag+flTag(c)+'</span>'
        + '<span class="p-gap">'+gap+'</span></div>';
    });
    panel.style.display = 'block';
    panel.innerHTML = html;
  } else if (G.mode === 'qualify' && G.qualiAITimes) {
    // AI times appear as each car actually completes its lap
    const rows = G.qualiAITimes.map(q => ({ name:q.driver.id, time:q.driven ? q.time : 99998, me:false, team:q.driver.team, tyre:q.tyre }));
    // the player's badge tracks the tyre they're on right now
    rows.push({ name:tagOf(p.driver.id), time:p.bestLap || 99999, me:true, team:p.driver.team, tyre:p.phys.compound });
    rows.sort((a,b)=>a.time-b.time);
    myPos = rows.findIndex(r => r.me) + 1; fieldN = rows.length;
    if (!(p.bestLap > 0)) myPos = 0;            // no time set yet: no position
    let html = '';
    rows.forEach((r,i) => {
      const sw = '#' + TEAMS[r.team].color.toString(16).padStart(6,'0');
      html += '<div class="pos-row'+(r.me?' me':'')+'">'
        + '<span class="p-num">'+(i+1)+'</span>'
        + '<span class="p-swatch" style="background:'+sw+'"></span>'
        + tyreDot(r.tyre)
        + '<span class="p-name">'+r.name+'</span>'
        + '<span class="p-gap">'+(r.time>9000?'—':fmtTime(r.time))+'</span></div>';
    });
    panel.style.display = 'block';
    panel.innerHTML = html;
  } else {
    panel.style.display = 'none';
  }
  keepMeInView(panel);
  // red position box over the tower (race + qualifying)
  {
    const box = $('pos-box');
    if (box) {
      const on = G.mode === 'race' ? G.cars.length > 1 : G.mode === 'qualify' && !!G.qualiAITimes;
      box.classList.toggle('off', !on);
      if (on) {
        const t = myPos ? 'P' + myPos : 'P–', of = fieldN ? '/' + fieldN : '';
        const pe = $('pos-box-p'), oe = $('pos-box-of');
        if (pe.textContent !== t) pe.textContent = t;
        if (oe.textContent !== of) oe.textContent = of;
      }
    }
  }
  updateCarTags();

  // weather indicator + rain overlay
  {
    const w = G.weather;
    const wt = $('weather-text'), wf = $('weather-fill'), ro = $('rain-overlay');
    if (wt) wt.textContent = w.forecast || 'DRY';
    if (wf) {
      wf.style.width = Math.round(w.wetness*100) + '%';
      wf.style.background = w.wetness > WET_FULL ? '#2f7fd0' : w.wetness > WET_INTER ? '#3fbf4f' : '#6fb0ff';
    }
    // 3D rain does the heavy lifting now; the screen streaks are just a light
    // windscreen effect on top
    if (ro) ro.style.opacity = w.wetness > 0.05 ? Math.min(0.30, 0.08 + w.wetness*0.26).toFixed(2) : '0';
    const haze = $('rain-haze');
    if (haze) haze.style.opacity = w.wetness > 0.35 ? Math.min(0.7, (w.wetness-0.35)*1.1).toFixed(2) : '0';
    // re-derive scene lighting/fog only when wetness shifts meaningfully
    if (Math.abs((w._visWet || 0) - w.wetness) > 0.03) { w._visWet = w.wetness; applyWeatherVisuals(); }
  }

  // minimap dots (zoomed views follow the player's car)
  // BUILD 133: zoomed views roll with the car (your heading always points up)
  const mz = MAP_ZOOMS[G.mapZoom], roll = mz > 1.01;
  { const mm = $('minimap'); if (mm && mm.classList.contains('roll') !== roll) mm.classList.toggle('roll', roll); }
  drawMinimapBase(G.track, $('minimap-canvas'), mz, p.phys.x, p.phys.z, roll ? p.phys.heading : null);
  const ctx = $('minimap-canvas').getContext('2d');
  // local yellow flags: the marshal sector in yellow (BUILD 124)
  if (G.yellows && G.yellows.length) {
    const t = G.track;
    ctx.save(); ctx.lineWidth = 5; ctx.lineCap = 'round';
    for (const y of G.yellows) {
      ctx.strokeStyle = y.double ? 'rgba(255,200,0,0.95)' : 'rgba(255,220,60,0.75)';
      ctx.beginPath();
      for (let d = y.a; d <= y.b; d += 12) {
        const k = t.idxAtDist(((d % t.length) + t.length) % t.length), q = mapPoint(t, t.px[k], t.pz[k]);
        if (d === y.a) ctx.moveTo(q.x, q.y); else ctx.lineTo(q.x, q.y);
      }
      ctx.stroke();
    }
    ctx.restore();
  }
  G.cars.forEach(c => {
    if (c.retired) return;                     // out of the race, off the map
    const pt = mapPoint(G.track, c.phys.x, c.phys.z);
    ctx.fillStyle = c.driver.player ? '#ffffff' : '#'+TEAMS[c.driver.team].color.toString(16).padStart(6,'0');
    ctx.beginPath();
    ctx.arc(pt.x, pt.y, c.driver.player ? 5 : 2.9, 0, Math.PI*2);
    ctx.fill();
    if (c.driver.player) { ctx.lineWidth = 2.5; ctx.strokeStyle = '#ff6a1f'; ctx.stroke(); }
  });
}

// ---------- camera ----------
const camTmp = new THREE.Vector3();
let camHead = null, camSway = 0;
// ---------- BUILD 136: race intro ----------
// Before the lights: a flyover down to the back of the grid under the Grand
// Prix title card, then the camera runs up the grid from the last car to pole
// with each driver named as it passes. Any key or tap skips it. Then the
// usual start lights. (Skipped for red-flag restarts and in headless tests.)
function startRaceIntro() {
  const headless = /jsdom/i.test((typeof navigator !== 'undefined' && navigator.userAgent) || '');
  if (headless || G.introOff || !G.track || G.cars.length < 2) { G.countdown = { phase: 0, t: 1.2 }; return; }
  G.intro = { t: 0, fly: 4.6, grid: Math.min(7, 3.2 + G.cars.length * 0.16) };
  const def = G.trackDef, w = G.weather;
  const round = G.seasonActive && G.seasonData ? 'ROUND ' + ((G.seasonData.round || 0) + 1) : 'ROUND ' + def.round;
  $('ri-round').textContent = round + '  ·  ' + (def.country || '').toUpperCase();
  $('ri-title').textContent = def.gp.replace(/GP$/, 'GRAND PRIX').toUpperCase();
  $('ri-sub').textContent = def.name.toUpperCase() + '  ·  ' + G.raceLaps + ' LAPS  ·  ' + ((w && w.forecast) || 'DRY');
  $('ri-card').style.display = ''; $('ri-car').classList.add('hidden');
  $('race-intro').classList.remove('hidden'); document.body.classList.add('intro');
}
function endRaceIntro() {
  if (!G.intro) return;
  G.intro = null;
  $('race-intro').classList.add('hidden'); document.body.classList.remove('intro');
  G.countdown = { phase: 0, t: 1.2 };
  camHead = null;
  if (G.player && G.player.mesh) camera.position.copy(G.player.mesh.position).add(new THREE.Vector3(0, 3, 0));
}
// BUILD 137: the camera rides smooth spline paths built once at the start of
// the intro. It used to be placed straight from the track's sample points
// every frame — each step snapped to the next sample (and its normal), which
// read as a shaky handheld camera. Points are taken every ~18 m, averaged
// with their neighbours, then run through a centripetal Catmull-Rom curve
// and followed by arc length, so speed and framing are steady.
function introPaths() {
  const t = G.track, L = t.length, hw = t.width / 2;
  const wrap = d => ((d % L) + L) % L;
  const pole = G.cars[0].phys.lapDist;
  const rel = c => { let r = c.phys.lapDist - pole; if (r > L / 2) r -= L; if (r < -L / 2) r += L; return r; };
  const relBack = Math.min.apply(null, G.cars.map(rel));
  const at = (d, lat, h) => { const k = t.idxAtDist(wrap(d)), p = t.posAt(k, lat); return new THREE.Vector3(p.x, t.py[k] + h, p.z); };
  const smooth = pts => pts.map((p, i) => i === 0 || i === pts.length - 1 ? p.clone()
    : p.clone().multiplyScalar(0.5).addScaledVector(pts[i - 1], 0.25).addScaledVector(pts[i + 1], 0.25));
  const curve = pts => new THREE.CatmullRomCurve3(smooth(smooth(pts)), false, 'centripetal');
  const ss = u => u * u * (3 - 2 * u);
  // flyover: 420 m out to the back of the grid, high and wide → low and close
  const f0 = pole + relBack - 420, f1 = pole + relBack - 30, n = 24, fly = [], flyL = [];
  for (let i = 0; i <= n; i++) {
    const u = i / n, e = ss(u), d = f0 + (f1 - f0) * u;
    fly.push(at(d, 24 * (1 - e) + 10 * e, 40 * (1 - e) + 7 * e));
    flyL.push(at(d + 90 + 40 * e, 0, 1));
  }
  // down the grid: from behind the last car to just past pole, alongside
  const g0 = relBack - 6, g1 = 14, m = Math.max(6, Math.round((g1 - g0) / 6)), grid = [], gridL = [];
  for (let i = 0; i <= m; i++) {
    const d = pole + g0 + (g1 - g0) * i / m;
    grid.push(at(d, hw + 3.4, 2.4)); gridL.push(at(d + 7, -1.5, 0.6));
  }
  return { fly: curve(fly), flyL: curve(flyL), grid: curve(grid), gridL: curve(gridL), g0, g1, rel };
}
function introCamera(dt) {
  const I = G.intro;
  if (!I.paths) {
    I.paths = introPaths();
    // build every shader now, while the shot is still, not mid-flyover
    try { if (renderer && renderer.compile) renderer.compile(scene, camera); } catch (e) {}
  }
  // the clock runs on a smoothed frame time: uneven frames (a slow one, a
  // GC pause) no longer jolt the camera forward — it glides at a steady
  // pace. The first few frames hold still while everything settles.
  I.n = (I.n || 0) + 1;
  // (the first frame after a session starts can report a negative time — the
  // clock is reset mid-frame — which ran the spline backwards off its start)
  const d0 = Math.max(0, Math.min(dt || 0, 0.05));
  I.dtS = I.dtS == null ? 1 / 60 : I.dtS + (d0 - I.dtS) * 0.06;
  if (I.n > 4) I.t += I.dtS;
  if (I.t >= I.fly + I.grid) { endRaceIntro(); return false; }
  const P = I.paths, ss = u => u * u * (3 - 2 * u);
  const look = I._look || (I._look = new THREE.Vector3());
  if (I.t < I.fly) {
    const e = ss(Math.max(0, Math.min(1, I.t / I.fly)));
    camera.position.copy(P.fly.getPointAt(e));
    look.copy(P.flyL.getPointAt(e));
    camera.fov = 55;
  } else {
    const e = ss(Math.max(0, Math.min(1, (I.t - I.fly) / I.grid)));
    if (!I._gridShown) { I._gridShown = true; $('ri-card').style.display = 'none'; $('ri-car').classList.remove('hidden'); }
    camera.position.copy(P.grid.getPointAt(e));
    look.copy(P.gridL.getPointAt(e));
    camera.fov = 48;
    // name the car the camera is passing
    const camD = P.g0 + (P.g1 - P.g0) * e;
    let best = null, bd = 1e9;
    G.cars.forEach((c, i) => { const dd = Math.abs(P.rel(c) - (camD + 6)); if (dd < bd) { bd = dd; best = i; } });
    if (best != null && I._shown !== best) {
      I._shown = best;
      const c = G.cars[best], tm = TEAMS[c.driver.team];
      $('ri-pos').textContent = 'P' + (best + 1);
      $('ri-sw').style.background = '#' + tm.color.toString(16).padStart(6, '0');
      $('ri-code').textContent = tagOf(c.driver.id);
      $('ri-name').textContent = c.driver.name.toUpperCase() + '  ·  ' + tm.name.toUpperCase();
    }
  }
  camera.up.set(0, 1, 0);
  camera.lookAt(look);
  camera.near = NEAR_DEFAULT;
  camera.updateProjectionMatrix();
  return true;
}
// any key, click or tap skips it
['keydown', 'pointerdown'].forEach(ev => window.addEventListener(ev, () => { if (G.intro) endRaceIntro(); }, true));

function updateCamera(dt) {
  if (G.intro && introCamera(dt)) return;
  const p = G.player.view || G.player.phys;   // interpolated pose (smooth at any refresh rate)
  const back = keys['KeyV'] ? -1 : 1; // hold V to look behind
  const sx = Math.sin(p.heading) * back, cz = Math.cos(p.heading) * back;
  const rx = cz, rz = -sx; // right vector
  const baseY = G.player.mesh ? G.player.mesh.position.y : 0;
  // full-size halo strut in every view except the helmet cam (set below)
  if (G.player && G.player.mesh && G.player.mesh.userData.haloStrut && G.camMode !== 1)
    G.player.mesh.userData.haloStrut.scale.set(1, 1, 1);
  if (G.camMode === 0) {
    // Tilt steering (phones): the camera follows a SMOOTHED heading, doesn't
    // roll with the steering, and counter-rolls by the phone's own tilt so
    // the horizon stays level in the real world — the whole picture swinging
    // with every small wrist movement is most of what reads as "twitchy".
    const TI = window.OUTLAP_TOUCH_INPUT, tiltCam = !!(TI && TI.active && TI.analog);
    let sx = Math.sin(p.heading) * back, cz = Math.cos(p.heading) * back, rx = cz, rz = -sx;
    if (tiltCam) {
      if (camHead == null) camHead = p.heading;
      let dh = p.heading - camHead; dh = Math.atan2(Math.sin(dh), Math.cos(dh));
      camHead += dh * Math.min(1, dt * 7);
      sx = Math.sin(camHead) * back; cz = Math.cos(camHead) * back; rx = cz; rz = -sx;
    } else camHead = null;
    // F1-game chase: low, tight behind the rear wing
    // F1 25-style framing: closer and lower, so the car fills more of the
    // screen (the old 6.3 m / 2.05 m / wide-angle view made it look tiny)
    const dist = 4.5 + p.speed*0.010;
    const h = 1.45 + p.speed*0.004;
    camSway += ((-p.steer * Math.min(1, p.speed/25) * (tiltCam ? 0.35 : 0.85)) - camSway) * Math.min(1, dt*(tiltCam ? 3 : 6));
    camTmp.set(
      p.x - sx*dist + rx*camSway,
      baseY + h,
      p.z - cz*dist + rz*camSway
    );
    // stiff follow
    camera.position.lerp(camTmp, Math.min(1, dt*14));
    // subtle high-speed vibration
    if (p.speed > 60 && !REDUCED_MOTION) {
      const sh = (p.speed-60)*0.0006;
      // smooth (not random) high-speed buzz: random per-frame jitter read as
      // the car/camera "vibrating"
      const tt = performance.now() * 0.001;
      camera.position.y += Math.sin(tt * 23) * sh * 0.25;
    }
    // look ahead through corners along the track direction
    const tA = G.track, kA = (p.trackIdx + Math.floor(14 / (tA.length/tA.n))) % tA.n;
    camera.lookAt(p.x + sx*6 + tA.tx[kA]*3*back, baseY + 0.85, p.z + cz*6 + tA.tz[kA]*3*back);
    if (tiltCam) camera.rotation.z -= (TI.tilt || 0) * Math.PI / 180 * 0.75;   // level horizon
    else camera.rotation.z += camSway * 0.035; // slight roll into corners
    camera.fov = 52 + Math.min(8, p.speed*0.07);   // narrower lens = bigger car, less fish-eye
  } else if (G.camMode === 1) {
    // cockpit / helmet cam: driver's-eye height, halo strut and nose in frame
    // Two eyes see past the 6cm halo strut; a single camera can't, so it read
    // as a solid black bar down the middle of the view. Slim it for this
    // camera only (every other view, and every other car, keeps the real one).
    if (G.player.mesh.userData.haloStrut) G.player.mesh.userData.haloStrut.scale.set(0.4, 1, 0.6);
    const tA = G.track, kA = (p.trackIdx + Math.floor(12 / (tA.length/tA.n))) % tA.n;
    camera.position.set(p.x + sx*0.05, baseY + 1.02 * CAR_SCALE, p.z + cz*0.05);
    // look ahead, biased into the upcoming corner like a driver's gaze
    camera.lookAt(
      p.x + sx*22 + tA.tx[kA]*4*back, baseY + 0.62, p.z + cz*22 + tA.tz[kA]*4*back);
    camera.rotation.z += -p.steer * 0.03; // head leans with the g-force
    if (p.speed > 55 && !REDUCED_MOTION) {
      const sh = (p.speed-55)*0.0007;
      const tt = performance.now() * 0.001;
      camera.position.y += Math.sin(tt * 27) * sh * 0.3;
    }
    camera.fov = 68;
  } else if (G.camMode === 2) {
    // The T-cam: on top of the airbox, right behind the driver's head, looking
    // forward and down through the halo: helmet at the bottom of the screen,
    // the halo hoop across the middle, front tyres either side. Bolted to the
    // car, so it pitches over crests and into compressions (Eau Rouge).
    // BUILD 119, steadier: no artificial buzz (the cockpit shivered in frame
    // and the far track blurred), the body's pitch and roll are eased (see the
    // mesh update), and the horizon is half-locked: the camera takes only
    // half of the car's roll, like a stabilised broadcast mount.
    // Hold V: the rear-facing T-cam, over the engine cover to the rear wing.
    const m = G.player.mesh;
    m.updateMatrixWorld();
    const lookBack = back < 0;
    if (lookBack) camTmp.set(0, 1.34 * CAR_SCALE, -0.02 * CAR_SCALE);
    else camTmp.set(0, 1.30 * CAR_SCALE, 0.04 * CAR_SCALE);
    m.localToWorld(camTmp);
    camera.position.copy(camTmp);
    tcUp.set(0, 1, 0).applyQuaternion(m.quaternion).lerp(tcWorldUp, 0.5).normalize();
    camera.up.copy(tcUp);
    if (lookBack) tcLook.set(0, 1.0 * CAR_SCALE, -14 * CAR_SCALE);
    else tcLook.set(0, (1.30 - 6.53) * CAR_SCALE, 14.04 * CAR_SCALE);
    m.localToWorld(tcLook);
    camera.lookAt(tcLook);
    camera.up.set(0, 1, 0);
    camera.fov = lookBack ? 64 : 72;
  } else {
    // Broadcast chase: wide and high enough to hold the whole car in frame so
    // the livery reads, but it tracks the car like a chase cam and is meant to
    // be driven in. Replaces the old static TV orbit, which you couldn't
    // usefully drive from.
    const dist = 11.5 + p.speed*0.030;
    const h = 4.1 + p.speed*0.010;
    camSway += ((-p.steer * Math.min(1, p.speed/28) * 1.5) - camSway) * Math.min(1, dt*4.5);
    camTmp.set(
      p.x - sx*dist + rx*camSway,
      baseY + h,
      p.z - cz*dist + rz*camSway
    );
    // looser follow than the chase cam, so it swings like a trackside shot
    camera.position.lerp(camTmp, Math.min(1, dt*6));
    const tB = G.track, kB = (p.trackIdx + Math.floor(20 / (tB.length/tB.n))) % tB.n;
    camera.lookAt(p.x + sx*4 + tB.tx[kB]*4*back, baseY + 0.75, p.z + cz*4 + tB.tz[kB]*4*back);
    camera.rotation.z += camSway * 0.02;
    camera.fov = 50;
  }
  // only the cockpit gets the close near plane; the others keep 1 m so
  // bodywork sitting right in front of the lens stays clipped out of frame
  camera.near = G.camMode === 2 ? NEAR_TCAM : (G.camMode === 1) ? NEAR_COCKPIT : NEAR_DEFAULT;
  camera.updateProjectionMatrix();
}

// ---------- collisions (car vs car) ----------
// ---------- stewards: penalties + ticker (semi-lenient) ----------
// Tunable thresholds — err toward NOT penalizing (racing incidents are fine).
const STEW = {
  rearFaultOverlap: 0.30,   // hitter this far behind (<30% alongside) = at fault
  entitledOverlap: 0.50,    // >=50% alongside = entitled to room
  contactCooldown: 5,       // s between penalties for the same car
  limitTime: 0.75,          // s all-wheels-off before a strike (was 0.45 — a brief combat clip should not count, only a sustained run-wide)
  limitSpeed: 24,           // only strike when carrying real speed (not a spin)
  // FIA ladder: 3 track-limits warnings (black & white flag), then
  // 4th = 5s, 5th = 10s, 6th+ = drive-through. Collisions escalate the same way.
  warnLimit: 3,
  penColl: 5, penColl2: 10, // collision: 1st 5s, 2nd 10s, 3rd+ drive-through
};

// serve a drive-through: forced pass through the pit lane at pit speed with no
// stop and no tyre change (does NOT satisfy the mandatory compound rule)
// Arm a pit stop from anywhere on the lap. If we're already past the pit entry
// the stop rolls over to the next lap, so a late call never yanks the car
// sideways into a box it has already driven past.
// FIA two-compound rule: a dry race over 20 laps must use a different slick
// at the first stop (wet tyres are exempt).
function boxMustChange(c) {
  return G.mode === 'race' && G.raceLaps > 20 && !c.pitted && !c.usedWet
    && !(G.weather && G.weather.wetness > WET_INTER) && tyreCategory(c.phys.compound) === 0;
}
// What the box call is pre-set to when you press P: your planned tyre, unless
// the conditions have moved to a different category (slick/inter/wet), in
// which case the tyre that suits the track right now.
function suggestBoxTyre(c) {
  const planned = (c.pitPlan && c.pitPlan.length) ? c.pitPlan[0] : (c.pitCompound || c.phys.compound);
  const ideal = idealCategory(G.weather ? G.weather.wetness : 0);
  if (tyreCategory(planned) === ideal) return planned;
  if (ideal === 2) return 'wet';
  if (ideal === 1) return 'inter';
  const slick = tyreCategory(planned) === 0 ? planned : 'medium';
  return (boxMustChange(c) && slick === c.phys.compound) ? (slick === 'hard' ? 'medium' : 'hard') : slick;
}

// BUILD 134: races with no mandatory stop (20 laps or fewer) — the dry tyre
// that's quickest over the whole distance without stopping: the highest
// average grip from the game's own wear model at this race's wear rate. In a
// 5-lap race that's the soft almost everywhere; from ~8 laps the medium or
// hard often wins. `alt` = a softer tyre within 0.15% grip (a near-tie).
function shortRaceStart(laps) {
  laps = laps || G.raceLaps || 5;
  const lapKm = (G.track ? G.track.length : 5000) / 1000, sc = (typeof TYRE_WEAR_SCALE !== 'undefined' ? TYRE_WEAR_SCALE : 1);
  const avg = n => { const cw = COMPOUNDS[n]; let s = 0; for (let k = 0; k < laps; k++) s += Math.max(0.90, cw.grip - cw.wearPerKm * sc * lapKm * (k + 0.5)); return s / laps; };
  const g = { soft: avg('soft'), medium: avg('medium'), hard: avg('hard') };
  const best = ['soft', 'medium', 'hard'].reduce((a, b) => g[b] > g[a] ? b : a);
  const softer = best === 'hard' ? 'medium' : best === 'medium' ? 'soft' : null;
  const alt = softer && g[best] - g[softer] < 0.0015 ? softer : null;
  return { best, alt, grip: g };
}

// BUILD 108: AI tyre strategy from how long each compound really lasts on
// this track. Laps until a compound has lost ~0.08 grip (a clear pace drop —
// ~3 s/lap), from its wear rate, this race's wear scale and the lap length.
function compoundLifeLaps(name) {
  const cw = COMPOUNDS[name];
  if (!cw || !G.track) return 99;
  return Math.max(2, 0.08 / (cw.wearPerKm * TYRE_WEAR_SCALE) / (G.track.length / 1000));
}
// BUILD 131: this race's tyre wear scale (physics.js setTyreWearScale): a hard
// lasts ~60% of the distance — never faster wear than the base rate
function tyreWearScaleFor(laps) {
  if (!G.track || !(laps > 0)) return 1;
  const lifeH = 0.08 / COMPOUNDS.hard.wearPerKm / (G.track.length / 1000);
  return Math.max(0.2, Math.min(1, lifeH / (0.6 * laps)));
}
function dryBit(name) { return name === 'soft' ? 1 : name === 'medium' ? 2 : name === 'hard' ? 4 : 0; }
// the softest dry compound that lasts `laps` (else the hardest), never `avoid`
function aiCompoundFor(laps, avoid) {
  for (const n of ['soft', 'medium', 'hard']) if (n !== avoid && compoundLifeLaps(n) >= laps) return n;
  return avoid === 'hard' ? 'medium' : 'hard';
}
// a race lap at full pace, before anyone has set one
function aiLapGuess(c) { return (c && c.bestLap > 15) ? c.bestLap : G.track.length / 62; }
// time a fresh set of `nx` wins back over `lapsLeft` laps vs carrying on at
// grip `mulNow` (lap time moves ~0.45 x the lap per unit of grip: PROJ.KT)
function tyreStopGain(nx, mulNow, lapsLeft, lapT) {
  const cw = COMPOUNDS[nx], lapKm = G.track.length / 1000;
  let gain = 0;
  for (let k = 0; k < lapsLeft; k++) gain += Math.max(0, Math.max(0.90, cw.grip - cw.wearPerKm * TYRE_WEAR_SCALE * lapKm * (k + 0.5)) - mulNow) * PROJ.KT * lapT;
  return gain;
}
// Box now? Only when the tyres have gone off AND fresh ones win back more than
// the stop costs over the laps left. BUILD 131: "gone off" = three quarters of
// the way to the grip floor. It used to wait for the HUD's life bar to read
// 15% — which a medium or a hard (bottoming out at 17% / 29% on that bar)
// never reaches, so only a soft could ever trigger it.
function aiWearStopDue(c) {
  const comp = c.phys.compound, cw = COMPOUNDS[comp];
  if (!/^(soft|medium|hard)$/.test(comp)) return false;
  if (cw.grip - c.phys.tyreMul < 0.75 * (cw.grip - 0.90)) return false;
  const lapsLeft = G.raceLaps - c.phys.lap;
  if (lapsLeft < 3) return false;
  const owes = G.raceLaps > 20 && !c.pitted && !c.usedWet;
  const lapT = aiLapGuess(c);
  return tyreStopGain(aiCompoundFor(lapsLeft, owes ? comp : null), c.phys.tyreMul, lapsLeft, lapT) > projPitLoss(lapT) + 3;
}
// BUILD 131: plan the rest of a dry race. From lap `fromLap` (the one being
// run now) on `comp` with `wearKm` on it: the stops (end of which lap) and the
// compound for each new stint that lose the least time to worn tyres plus the
// stops themselves — the game's own tyre model and this circuit's pit loss —
// using two dry compounds if the mandatory stop still has to be made.
// (Exact search over stint lengths; minimum stint 3 laps.)
function planStops(fromLap, comp, wearKm, needTwo, mask, lapT, pit) {
  const N = G.raceLaps, R = N - fromLap + 1;
  if (R <= 0 || tyreCategory(comp) !== 0) return { stops: [], comps: [] };
  const names = ['soft', 'medium', 'hard'], lapKm = G.track.length / 1000, K = PROJ.KT * lapT;
  const cum = (cw, w0) => { const a = [0]; for (let i = 0; i < R; i++) a.push(a[i] + K * (1.02 - Math.max(0.90, cw.grip - cw.wearPerKm * (w0 + TYRE_WEAR_SCALE * lapKm * (i + 0.5))))); return a; };
  const fresh = names.map(n => cum(COMPOUNDS[n], 0)), cur = cum(COMPOUNDS[comp], wearKm || 0);
  const pc = m => (m & 1) + ((m >> 1) & 1) + ((m >> 2) & 1);
  const ok = m => !needTwo || pc(m) >= 2;
  const MIN = r => Math.min(3, r);
  const f = new Float64Array((R + 1) * 8).fill(Infinity), chC = new Int8Array((R + 1) * 8), chN = new Int16Array((R + 1) * 8);
  for (let r = 1; r <= R; r++) for (let m = 0; m < 8; m++) {
    let best = Infinity, bc = 0, bn = r;
    for (let ci = 0; ci < 3; ci++) {
      const m2 = m | (1 << ci), cu = fresh[ci];
      for (let n = MIN(r); n <= r; n++) {
        const v = cu[n] + (n === r ? (ok(m2) ? 0 : Infinity) : pit + f[(r - n) * 8 + m2]);
        if (v < best) { best = v; bc = ci; bn = n; }
      }
    }
    f[r * 8 + m] = best; chC[r * 8 + m] = bc; chN[r * 8 + m] = bn;
  }
  const m0 = (mask || 0) | dryBit(comp);
  let best = Infinity, n1 = R;
  for (let n = 1; n <= R; n++) {
    const v = cur[n] + (n === R ? (ok(m0) ? 0 : Infinity) : (R - n >= 3 ? pit + f[(R - n) * 8 + m0] : Infinity));
    if (v < best) { best = v; n1 = n; }
  }
  if (!isFinite(best)) return { stops: [], comps: [] };
  const stops = [], comps = [];
  let lap = fromLap + n1 - 1, r = R - n1, m = m0;
  while (r > 0) {
    stops.push(lap);
    const ci = chC[r * 8 + m], n = chN[r * 8 + m];
    comps.push(names[ci]); m |= (1 << ci); lap += n; r -= n;
  }
  return { stops, comps, cost: best };
}
// an AI car's plan from where it is now (race start, or just out of the pits),
// with up to `jit` laps of the pit wall's own judgement on each stop
function aiPlanStops(c, ag, jit) {
  if (G.mode !== 'race' || !(G.raceLaps > 20) || !c.ai) return;
  const p = c.phys, from = Math.max(1, p.lap || 1);
  if (tyreCategory(p.compound) !== 0) { c.pitLaps = []; return; }
  const lapT = aiLapGuess(c);
  // (+5 s a stop on top of the lane: rejoining in traffic / giving up track
  // position — why real pit walls stop as few times as the tyres allow)
  const pl = planStops(from, p.compound, p.tyreWearKm, !c.usedWet, c._dryMask || 0, lapT, projPitLoss(lapT) + 2.9 + 5);
  const a = ag == null ? (typeof teamAggr === 'function' ? teamAggr(c.driver.team) : 0.5) : ag;
  let prev = from;
  c.pitLaps = pl.stops.map(l => {
    const j = Math.round((Math.random() - 0.5) * jit - (a - 0.5) * jit);
    // (2.2) a driver who looks after the tyres can run a lap or so longer
    const care = c.ai.P ? Math.round((c.ai.P.tyres - 0.5) * 2.4) : 0;
    const x = Math.max(prev + 3, Math.min(G.raceLaps - 2, l + j + care));
    prev = x; return x;
  }).filter(x => x < G.raceLaps);
  c.pitPlan = pl.comps.slice(0, c.pitLaps.length);
  c.pitCompound = c.pitPlan[0] || c.pitCompound;
  c.pitLap = c.pitLaps[0] || null; c.pitLap2 = c.pitLaps[1] || null;   // (read elsewhere)
  c.pitted2 = false;
}

// BUILD 114: a car has just dived into the pit lane. The cars racing it on
// the road (and your engineer) react — the undercut and its cover.
function pitEvent(c) {
  if (G.mode !== 'race' || !G.track) return;
  const ev = { c, t: G.simTime, seen: new Set() };
  G.__pitEv = (G.__pitEv || []).filter(e => G.simTime - e.t < 20);
  G.__pitEv.push(ev);
  const pl = G.player;
  if (pl && c !== pl && !pl.pitState && !pl.pitArmed && !pl.finished && !pl.retired) {
    const L = G.track.length, raw = c.phys.totalDist - pl.phys.totalDist;
    const g = ((raw % L) + L + L / 2) % L - L / 2;
    const left = G.raceLaps - pl.phys.lap;
    const owes = G.raceLaps > 20 && !pl.pitted && !pl.usedWet;
    if (Math.abs(g) < Math.max(40, pl.phys.speed * 2.5) && left >= 4 && (owes || pl.phys.tyreLife < 0.6) && !/^(inter|wet)$/.test(c.phys.compound))
      { if (HAS_ENG) { ENG.ev = { pit: { id: c.driver.id, ahead: g > 0 } }; return; }      // (2.2: cover it or go long? engineer.js decides)
        radio(c.driver.id + (g > 0 ? ' ahead' : ' behind') + ' has pitted — box this lap to cover the undercut?');
        if (AUDIO.radioLine) AUDIO.radioLine(g > 0 ? 'cover_ahead' : 'cover_behind', (g > 0 ? 'The car ahead' : 'The car behind') + ' has pitted. Box this lap to cover?'); }
  }
}
// an AI car racing the one that just pitted covers it, or not, by character
function aiUndercutCheck(c) {
  if (!G.__pitEv || !G.__pitEv.length || c.failing) return;
  const L = G.track.length, left = G.raceLaps - c.phys.lap;
  if (left < 4 || /^(inter|wet)$/.test(c.phys.compound)) return;
  const owes = G.raceLaps > 20 && !c.pitted && !c.usedWet;
  const windowOpen = (owes && c.phys.lap >= (c.pitLap || G.raceLaps) - 6) || c.phys.tyreLife < 0.55;
  if (!windowOpen) return;
  for (const ev of G.__pitEv) {
    if (ev.c === c || ev.seen.has(c) || G.simTime - ev.t > 6) continue;
    ev.seen.add(c);
    const raw = ev.c.phys.totalDist - c.phys.totalDist, g = ((raw % L) + L + L / 2) % L - L / 2;
    if (Math.abs(g) > Math.max(45, c.phys.speed * 2.2)) continue;      // not racing it
    if (ev.c.driver.team === c.driver.team) continue;                  // not against the team-mate
    const ag = typeof teamAggr === 'function' ? teamAggr(c.driver.team) : 0.5;
    if (Math.random() < 0.25 + 0.55 * ag) {
      c.pitCompound = aiCompoundFor(left, owes ? c.phys.compound : null);
      if (c.pitted && c.pitLap2 && !c.pitted2) c.pitted2 = true;
      c.rcStop = 'cover';
      armPit(c);
      return;
    }
  }
}

function armPit(c) {
  c.pitArmed = true;
  // too late to get across to the pit side and slow down safely this lap?
  // then the stop rolls over to next lap rather than diving in at speed
  const g = pitLaneGeom(G.track), L = G.track.length;
  const toEntry = ((g.entryStart - c.phys.lapDist) % L + L) % L;
  const inLane = pitS(G.track, c.phys.lapDist) <= g.total;
  // BUILD 124: count to the pit entry the car will actually use, then which
  // lap it'll be on when it gets there. (It used to just add a lap — but the
  // entry sits before the line, so a car armed just past the line got sent
  // round an extra time.)
  const dist = inLane ? toEntry : (toEntry < 120 ? toEntry + L : toEntry);
  c.pitArmLap = c.phys.lap + Math.floor((c.phys.lapDist + dist) / L);
  return c.pitArmLap > c.phys.lap; // true = it'll be next lap
}

// ---------- pit approach ----------
// A car told to box used to stay on the racing line at full speed until 300m
// before the line — 40m AFTER the pit entry — then swerve across and brake,
// arriving in the lane at ~200 km/h and clipping walls. Now, over the
// approach before the entry, it moves to the pit side of the track and brakes
// on a curve that reaches pit-entry speed exactly at the entry point.
const PIT_APPROACH = 420;   // metres before the pit entry the approach starts
const PIT_LIMIT_V = 22;     // m/s (~80 km/h) pit-lane speed limit
// BUILD 124: braking for the pit limit happens ON THE PIT ENTRY ROAD, the way
// it does in F1, not on the track. A car used to brake from racing speed to
// 86 km/h before the entry even began — through the last corner and its exit,
// often on the racing line — and anyone behind arrived flat out into it. Now
// it moves to the pit side early, keeps its speed to the entry line and
// brakes in the lane down to the limit at the speed-limit line.
function pitEntryRoad(g, wg) {
  // braking the pit road allows: entry speed that still makes the limit by
  // the speed-limit line, at a firm (not maximum) deceleration
  const decIn = Math.max(8, 20 * (0.35 + 0.65 * (wg == null ? 1 : wg)));
  const limLine = Math.max(10, g.sEntryEnd - 6);
  // (BUILD 137: and no faster than the entry road's own bends allow)
  const vRoad = typeof pitCurveSpeed === 'function' && g.vCurve ? pitCurveSpeed(g, 0, wg) : 1e9;
  return { decIn, limLine, v0: Math.min(vRoad, Math.sqrt(PIT_LIMIT_V * PIT_LIMIT_V + 2 * decIn * limLine)) };
}
function pitApproachTarget(c) {
  const g = pitLaneGeom(G.track), ld = c.phys.lapDist, L = G.track.length;
  if (!c.pitArmed || c.pitState || (c.pitArmLap != null && c.phys.lap < c.pitArmLap)) return null;
  const toEntry = ((g.entryStart - ld) % L + L) % L;
  if (toEntry <= 0 || toEntry > PIT_APPROACH) return null;
  const t = G.track, k = c.phys.trackIdx;
  // straight from here to the entry? (no corner left to take on the way in)
  let straight = true, peakJ = 0, peakK = 0;
  const segM = t.length / t.n, steps = Math.ceil(toEntry / segM);
  for (let j = 0; j <= steps; j += 2) {
    const kk = Math.abs(t.curv[(k + j) % t.n]);
    if (kk > 0.006) straight = false;
    if (kk > peakK) { peakK = kk; peakJ = j; }
  }
  // BUILD 130: the last corner's apex still ahead -> hold the racing line
  // through it (moving across before the apex ran cars wide onto the grass
  // at Albert Park's T14, whose exit is only ~100 m from the pit entry)
  const apexAhead = !straight && peakJ * segM > 12;
  const wg = typeof wetGrip === 'function' ? wetGrip(c.phys.compound, TRACK_WETNESS) : 1;
  const dec = Math.max(8, 16 * (0.35 + 0.65 * wg));
  const road = pitEntryRoad(g, wg);
  // over to the pit side: on the straight run to the entry, and through the
  // last corner too once inside ~160 m (part of the way, at a touch under
  // racing speed — a full move across a corner put cars in the wall in the wet)
  let lane = null, vCap = Math.sqrt(road.v0 * road.v0 + 2 * dec * toEntry);
  if (straight) lane = g.side * (g.edgeOff - 0.6);
  else if (toEntry < 160 && !apexAhead) {
    // ...and only as the corner opens out: still loaded up in it (here or in
    // the next ~30 m) stay near the racing line, fading over to the pit side
    // as the curvature eases (R 80 m -> 170 m)
    let kNear = 0;
    for (let j = 0; j * segM <= 30; j++) kNear = Math.max(kNear, Math.abs(t.curv[(k + j) % t.n]));
    const f = Math.max(0, Math.min(1, (0.012 - kNear) / 0.006));
    const rlk = t._raceLine ? t._raceLine[k] : 0, tgt = g.side * (g.edgeOff - 0.6) * 0.6;
    lane = rlk + (tgt - rlk) * f;
    vCap = Math.min(vCap, c.phys.speed > 30 ? c.phys.speed * 0.995 : 1e9);
  }
  return { lane, vCap };
}
// where the pit entry's white line leaves the track edge (metres into the
// entry road): before it the entry road is still the track's edge
function pitLineStart(g, t) {
  if (g._line0 != null) return g._line0;
  const hw = t.width / 2;
  let s0 = g.sEntryEnd;
  for (let s = 0; s < g.sEntryEnd; s += 1) {
    const o = pitLaneOffset(t, (g.entryStart + s) % t.length);
    const mag = o == null ? g.edgeOff : Math.abs(o);
    if (mag - g.laneHalf - 0.15 > hw + 0.12) { s0 = s; break; }
  }
  return (g._line0 = s0);
}
// the car ahead of you on the road is pitting this lap: your engineer says so
// (BUILD 124), with the car's BOX tag on the timing tower
function updatePitWarn() {
  if (G.mode !== 'race' || !G.raceStarted || !G.player || G.player.finished || G.player.retired) return;
  const me = G.player, mp = me.phys;
  if (me.pitState || mp.pitBound) return;
  const L = G.track.length, g = pitLaneGeom(G.track);
  if ((((g.entryStart - mp.lapDist) % L) + L) % L > 900) return;
  for (const c of G.cars) {
    if (c === me || c.retired || c.finished || c.pitState || !c.phys.pitBound) continue;
    const raw = c.phys.totalDist - mp.totalDist, gap = ((raw % L) + L + L / 2) % L - L / 2;
    if (gap > 0 && gap < 220 && c._boxWarnLap !== c.phys.lap) {
      c._boxWarnLap = c.phys.lap;
      radioCall('car_boxing', c.driver.id + ' AHEAD IS BOXING', 'Car ahead is boxing.');
      break;
    }
  }
}
function updatePitApproach(c) {
  // visible to the AI around it: a car slowing for the pit entry isn't an
  // obstacle to swerve round (BUILD 110)
  c.phys.pitBound = !!(c.pitArmed && !c.pitState && (c.pitArmLap == null || c.phys.lap >= c.pitArmLap));
  // (your car on autopilot is driven by its own AI and approaches the same way)
  const ai = c.ai || (c.driver.player && G.autopilot ? c.autoAi : null);
  if (!ai || c.failing) return;          // (a failing car: race control is pulling it over)
  const a = pitApproachTarget(c);
  ai.laneOverride = a ? a.lane : null;
  ai.speedCap = a ? a.vCap : null;
}

// FIA: a drive-through must be served within three laps of being notified,
// and one handed out too late to serve becomes 20 s on race time. You pick
// the lap (BUILD 118 — it used to steer you straight in); the AI serves at once.
const DT_LAPS = 3;
function orderDriveThrough(car, reason) {
  if (car.finished || car.driveThroughServed || car.driveThrough) return;
  G.penaltyFlash = G.penaltyFlash || {};
  G.penaltyFlash[car.driver.id] = G.simTime;
  if (G.mode === 'race' && G.raceLaps - car.phys.lap < DT_LAPS) {
    car.driveThroughServed = true;
    addPenalty(car, 20, reason + ' (drive-through too late to serve)');
    return;
  }
  car.driveThrough = true;
  stewardMsg('STEWARDS: ' + car.driver.id + '  DRIVE-THROUGH — ' + reason, 'coll');
  if (car.driver.player) {
    car.dtDue = car.phys.lap + DT_LAPS - 1;     // the last lap on which you can come in
    showBanner('DRIVE-THROUGH — ' + reason.toUpperCase() + ' · SERVE WITHIN ' + DT_LAPS + ' LAPS (PIT)', 3.5, '#ff5c5c');
    radioCall('dt', 'Drive-through penalty. Serve it within ' + DT_LAPS + ' laps — box when you choose.', 'Drive-through penalty. Serve it within three laps. Box when you choose.');
  } else armPit(car);
}
// your outstanding drive-through: reminders, and the black flag if it's ignored
function dtWatch() {
  const pl = G.player;
  if (!pl || G.mode !== 'race' || !pl.driveThrough || pl.dtDue == null || pl.finished || pl.retired) return;
  if (pl.pitState || pl.pitArmed) return;                      // on its way in
  const left = pl.dtDue - pl.phys.lap;                         // laps after this one
  if (left !== pl._dtLeft) {
    pl._dtLeft = left;
    if (left === 0) {
      showBanner('LAST LAP TO SERVE YOUR DRIVE-THROUGH — BOX THIS LAP', 3.5, '#ff5c5c');
      radioCall('dt_last', null, 'Last lap to serve the drive-through. Box this lap, box this lap.');
    }
  }
  if (left < 0) {
    pl.dsq = true; pl.dsqWhy = 'drive-through not served';
    pl.retireReason = 'BLACK FLAG — DRIVE-THROUGH NOT SERVED';
    pl.phys.dead = true;
    stewardMsg('STEWARDS: ' + pl.driver.id + ' BLACK FLAG — drive-through not served', 'coll');
  }
}

function addPenalty(car, secs, reason, kind) {
  const id = car.driver.id;
  G.penalties[id] = (G.penalties[id] || 0) + secs;
  // timestamp it so the timing tower can flash the new total
  G.penaltyFlash = G.penaltyFlash || {};
  G.penaltyFlash[id] = G.simTime;
  const who = car.driver.id;
  stewardMsg((kind === 'limits' ? 'TRACK LIMITS: ' : 'STEWARDS: ') + who + '  +' + secs + 's — ' + reason, kind);
  // (BUILD 126: the stewards' line above is highlighted when it's yours — no
  // second, bigger copy of it)
}

function stewardMsg(text, kind) {
  // (other cars' business stays small and short; yours is highlighted)
  const mine = G.player && text.indexOf(G.player.driver.id) >= 0;
  feedMsg(ownTag(text), null, mine ? 4 : 3, (kind === 'limits' ? 'limits' : 'coll') + (mine ? ' me' : ''));
}

// track-limits monitor: all four wheels beyond the line, carrying speed, for a
// sustained moment = a strike. Quali → lap deleted; race → 3 strikes = +5s.
// ---------- leaving the track and gaining an advantage (BUILD 124) ----------
// A pass made with all four wheels off the road (cutting a chicane, round the
// outside on the run-off) has to be handed back: the passed car must be in
// front again within ~30 s, or it's 5 s. The AI gives such places back on its
// own (lifts, moves aside); you get the call from race control.
const ADV_WINDOW = 2.0, ADV_GIVEBACK = 30;
function updateOffTrackAdvantage(dt) {
  if (G.mode !== 'race' || !G.raceStarted || !G.track) return;
  const t = G.track, L = t.length, hw = t.width / 2, now = G.simTime;
  const neutral = typeof rcNeutral === 'function' && rcNeutral(G);
  const run = G.cars.filter(c => !c.finished && !c.retired);
  const rel = (a, b) => { const raw = a.phys.totalDist - b.phys.totalDist; return ((raw % L) + L + L / 2) % L - L / 2; };
  for (const c of run) {
    const p = c.phys;
    if (c.pitState) { c._advUntil = 0; continue; }
    const off = Math.abs(t.lateral(p.x, p.z, p.trackIdx)) > hw + 1.9;
    const shoved = c._contactT != null && now - c._contactT < 1.5;     // forced off: no case to answer
    if (off && p.speed > 20 && !shoved && !pitApproachTarget(c)) c._advUntil = now + ADV_WINDOW;
    c._advRel = c._advRel || {};
    for (const x of run) {
      if (x === c) continue;
      const g = rel(x, c);                       // + = x ahead of c
      if (Math.abs(g) > 40) { c._advRel[x.driver.id] = null; continue; }
      const was = c._advRel[x.driver.id];
      const now1 = g > 2 ? 1 : g < -2 ? -1 : was;
      // (BUILD 124: passing a running car in a yellow zone counts the same —
      // a stopped or crawling car, or one in trouble, may be passed)
      const yel = typeof inYellow === 'function' ? inYellow(c.phys.lapDist) : null;
      const yelPass = yel && x.phys.speed > 12 && !x.rcSlow && !x.failing;
      const xRacing = x.phys.speed > 15 && !x.rcSlow && !x.failing && !((x._stopT || 0) > 0.3);   // (BUILD 125: going round a spun or crawling car is fine)
      if (was === 1 && now1 === -1 && (now < (c._advUntil || 0) || yelPass) && xRacing && !neutral && !x.pitState && !c._owe
          && !(x._advUntil > now) && !(c.blueBy === x || x.blueBy === c) && (x.phys.totalDist - c.phys.totalDist) < L / 2) {
        const why = now < (c._advUntil || 0) ? 'off track' : 'under yellow flags';
        c._owe = { to: x, until: now + ADV_GIVEBACK, why };
        if (!c.driver.player) stewardMsg('RACE CONTROL: ' + c.driver.id + ' GAINED A PLACE ' + why.toUpperCase() + ' — MUST GIVE IT BACK TO ' + x.driver.id, 'limits');
        if (c.driver.player) {
          showBanner((why === 'off track' ? 'GAINED OFF TRACK' : 'OVERTOOK UNDER YELLOW') + ' — GIVE THE PLACE BACK TO ' + x.driver.id, 3, '#ff8a85');
          radioCall(why === 'off track' ? 'give_back_track' : 'give_back_yellow', null, why === 'off track' ? 'You gained that off the track. Give the place back.' : 'You passed under yellow. Give the place back.');
        }
        if (c.ai) c.ai.yieldTo = x.phys;
        if (x.ai) x.ai.passOk = c.phys;
      }
      if (now1 != null) c._advRel[x.driver.id] = now1;
    }
    // owed: handed back, gone, or out of time
    const o = c._owe;
    if (o) {
      const x = o.to, settle = () => { if (c.ai) c.ai.yieldTo = null; if (x.ai && x.ai.passOk === c.phys) x.ai.passOk = null; c._owe = null; };
      if (x.retired || x.finished || x.pitState || neutral) settle();
      else if (rel(x, c) > 2) { settle(); if (c.driver.player) showBanner('PLACE GIVEN BACK', 1.4, '#2ecc71'); }
      else if (now > o.until) { settle(); addPenalty(c, 5, o.why === 'under yellow flags' ? 'overtaking under yellow flags' : 'leaving the track and gaining an advantage'); }
    }
  }
}

// ---------- local yellow flags (BUILD 124) ----------
// A car stopped or spun on or beside the road gets the marshal post's yellow:
// the zone from ~200 m before it to 60 m past it. Single waved: lift, no
// overtaking; double waved (a car on the road): slow right down. Overtaking
// in a yellow zone has to be handed back (the same 30 s as an off-track
// gain); racing through a double yellow at full speed is 5 s. The AI obeys.
const YEL_BEFORE = 200, YEL_AFTER = 60;
function addYellow(lapDist, dur, double, why) {
  G.yellows = G.yellows || [];
  const a = lapDist - YEL_BEFORE, b = lapDist + YEL_AFTER;
  const ex = G.yellows.find(y => Math.abs(y.at - lapDist) < 80);
  if (ex) { ex.until = Math.max(ex.until, G.simTime + dur); ex.double = ex.double || double; return; }
  G.yellows.push({ at: lapDist, a, b, until: G.simTime + dur, double: !!double });
  if (typeof stewardMsg === 'function') stewardMsg((double ? 'DOUBLE YELLOW' : 'YELLOW FLAG') + ' — ' + why, 'limits');
}
function inYellow(lapDist) {
  if (!G.yellows || !G.yellows.length) return null;
  const L = G.track.length;
  let best = null;
  for (const y of G.yellows) {
    const d = ((lapDist - y.a) % L + L) % L;
    if (d <= y.b - y.a && (!best || y.double)) best = y;
  }
  return best;
}
function updateYellows(dt) {
  if (G.mode !== 'race' || !G.raceStarted || !G.track) return;
  const t = G.track, hw = t.width / 2, now = G.simTime;
  G.yellows = (G.yellows || []).filter(y => y.until > now);
  const neutral = typeof rcNeutral === 'function' && rcNeutral(G);
  // stopped / spun cars raise the yellow where they are
  for (const c of G.cars) {
    if (c.finished || c.pitState) continue;
    const p = c.phys;
    if (c.retired) {
      if (!c._yelDone && c.retireAt != null && now - c.retireAt < 2) { c._yelDone = true; if (!neutral) addYellow(p.lapDist, 60 + Math.random() * 30, Math.abs(t.lateral(p.x, p.z, p.trackIdx)) < hw + 0.5, c.driver.id + ' STOPPED'); }
      continue;
    }
    const stopped = p.speed < 6 && p.lap >= 1 && now > 20;
    c._stopT = stopped ? (c._stopT || 0) + dt : 0;
    if (c._stopT > 1.5 && !neutral) {
      const onRoad = Math.abs(t.lateral(p.x, p.z, p.trackIdx)) < hw + 0.5;
      addYellow(p.lapDist, 14, onRoad, c.driver.id + (onRoad ? ' STOPPED ON TRACK' : ' OFF TRACK'));
      c._stopT = -30;                              // one call per stop
    }
  }
  // the AI: no attacking in a yellow zone, and lift (more for a double)
  for (const c of G.cars) {
    const ai = c.ai || (c.driver.player && G.autopilot ? c.autoAi : null);
    if (!ai) continue;
    const y = !neutral && !c.pitState ? inYellow(c.phys.lapDist) : null;
    ai.yellow = y ? (y.double ? 2 : 1) : 0;
  }
  // you: the flag on the HUD, and the double-yellow speed check
  const me = G.player;
  if (me && !me.finished && !me.retired && !me.pitState && !neutral) {
    const y = inYellow(me.phys.lapDist);
    if (y && !me._yelShown) { me._yelShown = true; showBanner(y.double ? 'DOUBLE YELLOW — SLOW DOWN, NO OVERTAKING' : 'YELLOW FLAG — NO OVERTAKING', 2.2, '#ffd12e'); }
    if (!y) me._yelShown = false;
    // double yellow, judged like the FIA does: your time through the zone
    // against your own best lap over the same stretch (BUILD 125: it used to
    // be a fixed share of race pace — unfair to a quick driver who did lift,
    // and no check at all on a slower one who didn't). At least 0.3 s down.
    const L = G.track.length, frac = me.phys.lapDist / L;
    if (y && y.double && !me._dy) me._dy = { y, t0: G.simTime, f0: frac };
    if (me._dy && (!y || y !== me._dy.y)) {
      const d = me._dy; me._dy = null;
      const ref = G.bestCheckpoints || G.refCheckpoints;
      if (ref && frac > d.f0 && frac - d.f0 < 0.2 && !d.y._penMe) {
        const r0 = refTimeAt(ref, d.f0), r1 = refTimeAt(ref, frac);
        if (r0 != null && r1 != null && r1 > r0 && (G.simTime - d.t0) < (r1 - r0) + 0.3) {
          d.y._penMe = true; addPenalty(me, 5, 'not slowing for double yellow flags');
        }
      }
    }
  }
}

// ---------- defending: one move, no moving under braking (BUILD 124) ----------
// With a car close behind on a straight: weaving (changing direction again
// and again) or moving across once you're on the brakes is unsporting. The
// first offence is the black-and-white flag, after that 5 s. (Your car only:
// the AI already makes a single move.)
function updateDefendingRules(dt) {
  if (G.mode !== 'race' || !G.raceStarted || !G.player || G.autopilot) return;
  const me = G.player, p = me.phys, t = G.track, L = t.length;
  if (me.finished || me.retired || me.pitState) return;
  if (typeof rcNeutral === 'function' && rcNeutral(G)) return;
  const st = me._def || (me._def = { ext: null, dir: 0, moves: 0, brakeT: 0, brakeLat: null, warned: 0, cool: 0 });
  st.cool -= dt;
  let att = null, ag = 1e9, aheadG = 1e9;
  for (const c of G.cars) {
    if (c === me || c.retired || c.finished || c.pitState) continue;
    const raw = p.totalDist - c.phys.totalDist, g = ((raw % L) + L + L / 2) % L - L / 2;
    if (g > 0 && g < ag) { ag = g; att = c; }
    if (g < 0 && -g < aheadG) aheadG = -g;
  }
  const lat = t.lateral(p.x, p.z, p.trackIdx);
  const straight = Math.abs(t.curv[p.trackIdx]) < 0.003 && Math.abs(t.curv[(p.trackIdx + 20) % t.n]) < 0.004;
  // BUILD 125: only while you're DEFENDING — a car right behind that is
  // actually having a go (closing on you, or already pulled out to the side
  // within a car length or two), and nobody just ahead of you (moving about
  // to line up your own pass is racing, not blocking). Moving on an empty
  // straight, or with a car sat behind not attacking, is never penalised.
  const attLat = att ? t.lateral(att.phys.x, att.phys.z, att.phys.trackIdx) : 0;
  const attacking = att && p.speed > 35 && (
    (ag < 15 && att.phys.speed > p.speed + 1) ||                 // closing fast in the tow
    (ag < 9 && Math.abs(attLat - lat) > 1.5));                   // pulled out, a car length or two back
  const threat = attacking && aheadG > 40;
  const offence = (why) => {
    st.cool = 10; st.moves = 0; st.dir = 0; st.ext = lat;
    st.warned++;
    if (st.warned === 1) {
      showBanner('BLACK & WHITE FLAG — ' + why.toUpperCase(), 2.6, '#e8e8e8');
    } else addPenalty(me, 5, why);
  };
  // moving under braking: a lateral shift once the brakes are on, with the
  // other car right there
  // (only a move TOWARDS the attacker's side — shutting the door on a car
  // that has pulled out beside you; moving away from it is fine)
  if (p.brake > 0.4 && p.speed > 30 && att && ag < 10 && straight && Math.abs(attLat - lat) > 1.5 && aheadG > 40) {
    if (st.brakeLat == null) { st.brakeLat = lat; st.brakeT = 0; st.brakeSide = Math.sign(attLat - lat); }
    st.brakeT += dt;
    const shift = (lat - st.brakeLat) * st.brakeSide;              // + = towards the attacker
    if (st.brakeT < 0.9 && shift > 1.0 && st.cool <= 0) offence('moving under braking');
  } else { st.brakeLat = null; st.brakeT = 0; }
  if (!straight || !threat) { st.ext = null; st.dir = 0; st.moves = 0; return; }
  // direction changes: a move is 1.2 m or more of travel one way
  if (st.ext == null) { st.ext = lat; st.dir = 0; st.moves = 0; }
  if (st.dir === 0) { if (Math.abs(lat - st.ext) > 1.2) { st.dir = Math.sign(lat - st.ext); st.moves = 1; st.ext = lat; } }
  else if (Math.sign(lat - st.ext) === st.dir) st.ext = lat;              // still going the same way
  else if (Math.abs(lat - st.ext) > 1.2) {                               // changed direction
    st.dir = -st.dir; st.moves++; st.ext = lat;
    // one move, and back towards the line once, is allowed; a third is weaving
    if (st.moves >= 3 && st.cool <= 0) offence('more than one change of direction');
  }
}

function checkTrackLimits(dt) {
  if (!G.raceStarted) return;
  for (const c of G.cars) {
    if (c.finished || c.pitState) continue;
    // lining up for the pit entry: the car is meant to be on the pit-side edge
    if (pitApproachTarget(c)) { c.limitTimer = 0; c._limitFlagged = false; continue; }
    const p = c.phys;
    const t = G.track;
    const lat = t.lateral(p.x, p.z, p.trackIdx);
    const off = Math.abs(lat) > t.width/2 + 1.9; // clearly all wheels beyond
    // A car pushed off by contact isn't running wide of its own accord, so it
    // gets a 1.5 s grace — real stewards don't penalise a forced-off car, and
    // without this a mid-pack tangle handed strikes to the innocent party too.
    if (c._contactT != null && G.simTime - c._contactT < 1.5) {
      c.limitTimer = 0; c._limitFlagged = false; continue;
    }
    if (off && p.speed > STEW.limitSpeed) {
      c.limitTimer = (c.limitTimer || 0) + dt;
      if (c.limitTimer >= STEW.limitTime && !c._limitFlagged) {
        c._limitFlagged = true; // one strike per excursion
        if (G.mode === 'qualify') {
          if (c.driver.player) { c.lapInvalid = true; stewardMsg('TRACK LIMITS: ' + c.driver.id + ' — LAP DELETED', 'limits'); }
        } else if (G.mode === 'race') {
          // FIA ladder: 3 warnings, then 5s, then 10s, then drive-through
          c.limitStrikes = (c.limitStrikes || 0) + 1;
          const n = c.limitStrikes;
          if (n <= STEW.warnLimit) {
            stewardMsg('TRACK LIMITS: ' + c.driver.id + ' — WARNING (' + n + '/' + STEW.warnLimit + ')', 'limits');
            // (the stewards' line above is yours, highlighted — no second copy)
          } else if (n === STEW.warnLimit + 1) {
            addPenalty(c, 5, 'track limits', 'limits');
          } else if (n === STEW.warnLimit + 2) {
            addPenalty(c, 10, 'repeated track limits', 'limits');
          } else {
            orderDriveThrough(c, 'persistent track limits');
            c.limitStrikes = STEW.warnLimit + 1; // further breaches re-escalate
          }
        }
      }
    } else {
      c.limitTimer = 0;
      c._limitFlagged = false;
    }
  }
}

function resolveCollisions() {
  const cars = G.cars;
  for (let i=0;i<cars.length;i++) {
    for (let j=i+1;j<cars.length;j++) {
      // pit-lane and retired cars are ghosts to everyone else
      // pit-lane, retired and FINISHED cars are ghosts to everyone else — a car
      // cruising after the flag sat on the racing line and got hit at full
      // speed by the next car taking the flag (finish-line DNFs)
      if (cars[i].pitState || cars[j].pitState || cars[i].retired || cars[j].retired
          || cars[i].finished || cars[j].finished) continue;
      const a = cars[i].phys, b = cars[j].phys;
      const dx = b.x-a.x, dz = b.z-a.z;
      const dd = dx*dx+dz*dz;
      const R = 2.6;
      // Height-aware: two cars on parallel track sections at different
      // elevations (or one sunk off in a dip) shouldn't collide just because
      // they line up in the x/z plane. Skip if they're more than 2 m apart
      // vertically.
      const ay = cars[i].mesh && cars[i].mesh.userData.groundY;
      const by = cars[j].mesh && cars[j].mesh.userData.groundY;
      if (ay != null && by != null && Math.abs(ay - by) > 2) continue;
      if (dd < R*R && dd > 0.0001) {
        const d = Math.sqrt(dd);
        const push = (R-d)/2;
        const ux = dx/d, uz = dz/d;
        a.x -= ux*push; a.z -= uz*push;
        b.x += ux*push; b.z += uz*push;
        // remember the moment of contact so the stewards don't strike a car
        // that a rival has just shoved off the road
        cars[i]._contactT = G.simTime; cars[j]._contactT = G.simTime;
        // Closing speed along the line between the two cars — that, not raw
        // speed, is what decides whether this is a brush or a shunt.
        const closeV = Math.abs((a.speed * Math.sin(a.heading) - b.speed * Math.sin(b.heading)) * ux
                     + (a.speed * Math.cos(a.heading) - b.speed * Math.cos(b.heading)) * uz);
        const rear = a.totalDist > b.totalDist ? b : a;
        const front = rear === a ? b : a;
        // Contact response. It used to set the rear car to 92% of the front
        // car's speed on EVERY touch — side-by-side rubs included — and the
        // cars behind then hit that car and lost 8% more, a chain that turned
        // one touch into a train of cars bumping into each other. Now only a
        // nose-to-tail hit (cars more than half a length apart) costs the car
        // behind its closing speed; wheel-to-wheel contact just pushes apart.
        const along = Math.abs(a.totalDist - b.totalDist);
        if (along > 2.5 && rear.speed > front.speed) {
          rear.speed = front.speed + (rear.speed - front.speed) * 0.25;
        }
        // Damage lands ONCE per contact, not every frame the two cars overlap.
        // Without this gate, two cars running nose-to-tail (drafting, or bunched
        // in wet-race traffic) racked up wing and floor damage at 120 Hz and the
        // whole field wrote itself off — which is exactly the all-cars-DNF the
        // rain produced. A short cooldown per car lets a genuine second hit
        // count while ignoring the sustained rub of side-by-side running.
        // Damage lands once per contact (0.6 s cooldown). Racing is full of
        // gentle rubs — 85% of all contact is under 5 m/s closing — so light
        // touches must cost nothing, or a whole field trades paint into
        // oblivion. Only a firm hit marks the car, and a race-ending shunt has
        // to be both very hard AND unlucky, so DNFs stay in the real 0-3 range
        // rather than the dozen the rain was producing.
        const dmgReady = (rear.dmgCd || 0) <= 0 && (front.dmgCd || 0) <= 0;
        // Player contact keeps full consequences; pure AI-vs-AI contact is
        // heavily attenuated. A 22-car spec field on a tight circuit trades
        // paint constantly, and at full damage that ground the whole field down
        // to a dozen DNFs a race (unrealistic — real races see 0-4). Softening
        // AI/AI damage keeps racing hard-but-survivable while YOUR mistakes
        // still cost you. aiOnly scales both the accrual and the dice rolls.
        const playerHit = G.player && (a === G.player.phys || b === G.player.phys);
        const aiOnly = !playerHit;
        if (closeV > 7 && dmgReady) {
          rear.dmgCd = front.dmgCd = 0.6;   // seconds
          if (HAS_REPLAY) recContact(i, j, closeV);
          if (G.scn && (cars[i] === G.player || cars[j] === G.player)) G.scn.f.hits++;
          rear.lastImpact = Math.max(rear.lastImpact, closeV);
          front.lastImpact = Math.max(front.lastImpact, closeV);
          if (aiOnly) {
            // AI-vs-AI contact is near-cosmetic: no wing/floor damage, no spin,
            // no speed kill, no punctures — the field races hard without bleeding
            // pace to paint-trading. Only a genuinely huge, square shunt can
            // still end a race, and rarely.
            if (closeV > 30 && Math.random() < 0.03) rear.dead = true;
          } else {
            // Anything involving the player keeps full, realistic consequences.
            const bite = Math.min(1, (closeV - 7) / 20);
            rear.dmgWing  = Math.min(1, rear.dmgWing  + bite * 0.35);
            front.dmgFloor = Math.min(1, front.dmgFloor + bite * 0.10);
            // a heavy hit spins them. The spin is capped and does NOT feed back
            // into the next frame's closing-speed calc (that loop is what let a
            // single tangle cascade into the whole field wiping out).
            if (closeV > 14) {
              const spin = Math.min(0.25, (closeV - 14) * 0.02);
              rear.heading  += (Math.random()-0.5) * spin;
              front.heading += (Math.random()-0.5) * spin;
              rear.speed *= 0.75; front.speed *= 0.88;
              if (Math.random() < (closeV - 14) * 0.03) front.puncture = 1;
              // terminal only on a big, square, unlucky hit
              if (closeV > 30 && Math.random() < 0.5) rear.dead = true;
            }
          }
        }
        if (G.player && (a === G.player.phys || b === G.player.phys) && (G.crashCd||0) <= 0) {
          AUDIO.crash(Math.min(1, 0.35 + closeV * 0.05));
          G.crashCd = 0.5;
        }
        // ---- stewards: classify fault (semi-lenient) ----
        // AI-vs-AI contact is cosmetic, so it isn't investigated either; any
        // incident involving the player still is, from both sides.
        if (!aiOnly && G.state === 'driving' && G.raceStarted && G.mode === 'race') {
          const carA = cars[i], carB = cars[j];
          const gap = Math.abs(a.totalDist - b.totalDist);
          const overlap = 1 - Math.min(1, gap / 5); // 1 = side by side, 0 = a car-length apart
          const t = G.track;
          const latA = t.lateral(a.x, a.z, a.trackIdx), latB = t.lateral(b.x, b.z, b.trackIdx);
          const closing = (rear.speed) > (front.speed) + 4;
          const rearCar = rear === a ? carA : carB;
          const frontCar = rear === a ? carB : carA;
          if (overlap < STEW.rearFaultOverlap && closing && (rearCar.contactCd||0) <= 0) {
            // clear rear-end: the car behind caused it
            rearCar.contactCd = STEW.contactCooldown;
            rearCar.collCount = (rearCar.collCount || 0) + 1;
            if (rearCar.collCount === 1) addPenalty(rearCar, STEW.penColl, 'causing a collision');
            else if (rearCar.collCount === 2) addPenalty(rearCar, STEW.penColl2, 'causing a collision (repeat)');
            else orderDriveThrough(rearCar, 'repeated collisions');
          } else if (overlap >= STEW.entitledOverlap) {
            // side-by-side: if one gets shoved off the track, the other squeezed
            const aOff = Math.abs(latA) > t.width/2 + 1.6;
            const bOff = Math.abs(latB) > t.width/2 + 1.6;
            if (aOff !== bOff) {
              const victim = aOff ? carA : carB;
              const guilty = aOff ? carB : carA;
              if ((guilty.contactCd||0) <= 0) {
                guilty.contactCd = STEW.contactCooldown;
                guilty.collCount = (guilty.collCount || 0) + 1;
                if (guilty.collCount === 1) addPenalty(guilty, STEW.penColl, 'forcing a car off track');
                else if (guilty.collCount === 2) addPenalty(guilty, STEW.penColl2, 'forcing a car off track (repeat)');
                else orderDriveThrough(guilty, 'repeated incidents');
              }
            }
            // otherwise: hard racing, let them race (no penalty)
          }
        }
      }
    }
  }
}

// ---------- race countdown ----------
function updateCountdown(dt) {
  const cd = G.countdown;
  if (!cd) return;
  cd.t -= dt;
  if (cd.phase === 0) {
    lightsEl.style.display = 'flex';
    lights.forEach(l=>l.classList.remove('on'));
    if (cd.t <= 0) { cd.phase = 1; cd.t = 0.9; }
  } else if (cd.phase >= 1 && cd.phase <= 5) {
    for (let i=0;i<cd.phase;i++) lights[i].classList.add('on');
    if (cd.t <= 0) {
      AUDIO.beep(440, 0.18, 0.14);
      cd.phase++;
      cd.t = cd.phase === 6 ? 0.4 + Math.random()*1.4 : 0.9;
    }
  } else if (cd.phase === 6) {
    if (cd.t <= 0) {
      lights.forEach(l=>l.classList.remove('on'));
      lightsEl.style.display = 'none';
      G.countdown = null;
      G.raceStarted = true;
      const redRestart = !!(G.rc && G.rc.redRestart);   // BUILD 113: standing restart after a red flag
      if (!redRestart) G.simTime = 0;
      G.cars.forEach(c => {
        c.curLapStart = redRestart ? G.simTime : 0; c._lapStart = redRestart ? G.simTime : 0;
        c._outOfGrid = true;           // the run to the line isn't a timed lap (BUILD 144)
        if (c.ai) {
          c.ai.launchT = 6;      // everyone launches hard off the line
          c.ai.laneBlend = 0;    // and holds its grid lane before fanning out
          c.ai.gridLane = null;
          if (c.ai.onLightsOut) c.ai.onLightsOut();   // (2.2) a human reaction each, not one instant for all
        }
      });
      if (G.tt) ttLights();
      if (redRestart) { if (typeof rcRedLightsOut === 'function') rcRedLightsOut(G); }
      else if (typeof rcInit === 'function') rcInit(G);   // BUILD 111: race control
      AUDIO.beep(880, 0.5, 0.16);
      showBanner("LIGHTS OUT AND AWAY WE GO!", 2.2, '#2ecc71');
      if (G.rivalCar && !redRestart) {
        const d = G.rivalStart.me - G.rivalStart.rv, rid = G.rivalCar.driver.id;
        radio('TITLE RIVAL: ' + rid + (d === 0 ? ' — LEVEL ON POINTS' : d > 0 ? ' — ' + d + ' PTS BEHIND YOU' : ' — ' + (-d) + ' PTS AHEAD OF YOU'));
      }
    }
  }
}

// ---------- main loop ----------
let lastT = performance.now();
const FIXED = 1/120;
let acc = 0;

function frame(now) {
  requestAnimationFrame(frame);
  const rawDt = Math.max(0, Math.min(0.1, (now - lastT)/1000));   // (never negative: lastT is reset mid-frame at a session start)
  lastT = now;
  GFX.tick(rawDt);
  const replaying = G.state === 'replay';
  if (G.state !== 'driving' && !replaying) {
    if (rainMesh) rainMesh.visible = false;
    AUDIO.update(null, rawDt, null, false); // silence engine on pause/menu/results
    // (the studio draws itself). Paused: the same graded picture you were driving in
    if (!GR.live) { if (composer && G.state === 'paused') composer.render(); else renderer.render(scene, camera); }
    return;
  }

  if (replaying) replayFrame(rawDt);
  else {
  acc += rawDt;
  while (acc >= FIXED) {
    // remember where every car was before this physics step, so the frame can
    // be drawn BETWEEN steps (see "render interpolation" below)
    for (const c of G.cars) { const q = c.phys; const pv = c._prev || (c._prev = {}); pv.x = q.x; pv.z = q.z; pv.h = q.heading; }
    stepSim(FIXED);
    acc -= FIXED;
  }
  // Render interpolation. Physics runs at a fixed 120 Hz but the screen
  // refreshes at 60/90/144 Hz with uneven frame times, so drawing the raw
  // physics pose made the car move 0, 1 or 2 steps per frame — a constant
  // judder that read as the car vibrating. Draw it at the exact point between
  // the last two physics states instead.
  const alpha = Math.max(0, Math.min(1, acc / FIXED));
  for (const c of G.cars) {
    const q = c.phys, pv = c._prev;
    const v = c.view || (c.view = Object.create(q));
    if (Object.getPrototypeOf(v) !== q) Object.setPrototypeOf(v, q);
    if (!pv || Math.hypot(q.x - pv.x, q.z - pv.z) > 20) { v.x = q.x; v.z = q.z; v.heading = q.heading; continue; }
    v.x = pv.x + (q.x - pv.x) * alpha; v.z = pv.z + (q.z - pv.z) * alpha;
    let dh = q.heading - pv.h; while (dh > Math.PI) dh -= 2 * Math.PI; while (dh < -Math.PI) dh += 2 * Math.PI;
    v.heading = pv.h + dh * alpha;
  }
  // the AI's qualifying laps are driven in the background, a slice per frame
  if (typeof racingLineUpdate === 'function') racingLineUpdate();
  if (HAS_COACH) coachFrame(alpha);
  }

  // visuals
  const trk = G.track, simDt = replaying ? rawDt * (RP.playing ? RP.speed : 0) : rawDt;      // (a paused replay's wheels and spray stand still)
  G.cars.forEach(c => {
    const p = c.view || c.phys;        // interpolated pose for drawing
    // Ride height follows whatever the car is actually on. surfaceY only knows
    // about the road, so once a car ran wide it stayed pinned at road height
    // and hovered above the grass, which sits below the tarmac. Past the verge
    // we blend onto the terrain instead.
    const roadY = trk.surfaceY(p.x, p.z, p.trackIdx) + 0.05;
    let y = roadY;
    // The pit lane is a paved surface sitting beside the track at road level, but
    // it lies BEYOND the track edge — so the terrain-blend below (meant for cars
    // running wide onto grass) used to drag a pitting car down onto the lower
    // ground mesh, sinking it "underground". Cars in the pit stay at road height.
    if (trk.terrainY && !p.inPit) {
      const lat = Math.abs(trk.lateral(p.x, p.z, p.trackIdx));
      const edge = trk.width/2 + 1.15;          // outside edge of the turf strip
      if (lat > edge) {
        const t01 = Math.min(1, (lat - edge) / 2.5);
        y = y*(1-t01) + (trk.terrainY(p.x, p.z) + 0.05)*t01;
      }
    }
    // Hard floor: never let the car drop more than 0.5 m below the road it's
    // nearest to. Where a circuit doubles back at different elevations,
    // terrainY references the LOWER section and a car running wide sank
    // metres "underground" then popped back up on return — which also fed the
    // height-blind collision check. Clamping to the local road kills both.
    y = Math.max(y, roadY - 0.5);
    c.mesh.userData.groundY = y;                // for the height-aware collision check
    c.mesh.position.set(p.x, y, p.z);
    // BUILD 137: out of sight while it's under the track (Yas Marina's pit exit tunnel)
    const tunNow = !!(c.pitState && typeof pitInTunnel === 'function' && pitInTunnel(trk, c.phys.lapDist));
    if (tunNow !== !!c._inTun) { c._inTun = tunNow; if (!c.retired) c.mesh.visible = !tunNow; }
    c.mesh.rotation.order = 'YXZ';
    c.mesh.rotation.y = p.heading;
    // Pitch and roll from the road under the axles and wheels (BUILD 120):
    // the car sits flat on the surface up and down hills and over camber.
    // A light ease (~0.05 s) only takes the edge off sample-to-sample steps.
    trk.carPose(p.x, p.z, p.heading, p.trackIdx, poseTmp);
    const kE = 1 - Math.exp(-rawDt * 20);
    if (c._visP == null || Math.abs(poseTmp.pitch - c._visP) > 0.5 || Math.abs(poseTmp.roll - c._visR) > 0.5) { c._visP = poseTmp.pitch; c._visR = poseTmp.roll; }
    else { c._visP += (poseTmp.pitch - c._visP) * kE; c._visR += (poseTmp.roll - c._visR) * kE; }
    c.mesh.rotation.x = c._visP;
    c.mesh.rotation.z = c._visR;
    // wheels: real rate at low speed, capped + smeared/streaked above ~30 km/h
    // (see spinWheels — BUILD 134)
    spinWheels(c, c.mesh, p.speed, simDt);
    const w = c.mesh.userData.wheels;
    w.fl.rotation.y = p.steer*0.35; w.fr.rotation.y = p.steer*0.35;
    // sidewall band shows the compound actually fitted (updates after a stop)
    if (c._ringComp !== p.compound && c.mesh.userData.tyreRings) {
      const col = (COMPOUNDS[p.compound] || {}).color;
      if (col != null) c.mesh.userData.tyreRings.forEach(m => m.color.setHex(col));
      c._ringComp = p.compound;
    }
    if (c.retired && !c.mesh.visible) return;   // recovered by the marshals
    // the soft dark patch where the car meets the road. On its own when shadow
    // maps are off; with them on, or in the rain, a lighter one still grounds the car
    { const b = c.mesh.userData.blobShadow; if (b) { b.visible = true; b.material.opacity = shadowsOn() ? 0.62 : 1; } }
    // distant cars drop their small parts (wheel covers, rims, discs, tyre
    // bands): invisible at that range, and ~half of each car's draw calls
    const lod = c.mesh.userData.lodDetail;
    if (lod) {
      const dx = c.mesh.position.x - camera.position.x, dz = c.mesh.position.z - camera.position.z;
      const near = dx * dx + dz * dz < GFX.lodDist * GFX.lodDist;
      if (c.mesh.userData._lodNear !== near) { c.mesh.userData._lodNear = near; for (const o of lod) o.visible = near; }
    }
    // cockpit rig: visible from the helmet cam only. Read-only mirror of the
    // steer value the physics already produced — roughly 120° of wheel at
    // full lock. Nothing here feeds back into the car's behaviour.
    const rig = c.mesh.userData.cockpitRig;
    if (rig) {
      rig.visible = (G.camMode === 1 || G.camMode === 2);
      // steer is positive for a LEFT turn here, and the driver views the wheel
      // from behind, so the sign flips twice: right lock reads clockwise.
      if (rig.visible) c.mesh.userData.steeringWheel.rotation.z = -p.steer * 2.1;
    }
    // Visible damage: the wing droops and skews as it breaks up, then drops
    // away entirely once it's gone. Cheap, and instantly readable from behind.
    const fw = c.mesh.userData.frontWing;
    if (fw) {
      const d = p.dmgWing;
      const gone = d >= 0.98;
      fw.forEach((part, k) => {
        part.visible = !gone;
        if (!gone) {
          part.rotation.z = d * 0.22 * (k % 2 ? 1 : -1);
          part.position.y = part.userData.y0 != null
            ? part.userData.y0 - d * 0.09
            : (part.userData.y0 = part.position.y, part.position.y);
        }
      });
    }
    if (c.mesh.userData.brakeLight) {
      // brake lights; in the wet the rear lights flash, as the rules ask
      const wetL = G.weather && G.weather.wetness > 0.17 && ((G.simTime * 4 + c.driver.id.charCodeAt(0) * 0.13) % 1) < 0.5, lit = p.brake > 0.25 || wetL;
      if (c._lit !== lit) { c._lit = lit; c.mesh.userData.brakeLight.color.setHex(lit ? 0xff2414 : 0x4a0a0a); }
      // brake discs: heat up with speed and pedal, cool over a second or two
      const D = c.mesh.userData.brakeDisc;
      if (D) { const h = c._bHeat = Math.max(0, Math.min(1, (c._bHeat || 0) + simDt * (p.brake * Math.min(1, p.speed / 60) * 1.6 - 0.45))); D.emissiveIntensity = h * h * 2.2; }
    }
    if (c.mesh.userData.drsFlap) {
      // flap swings up when DRS is open
      const f = c.mesh.userData.drsFlap;
      // pivot group: closed = the flap's built-in angle of attack, open = flattened
      const tgt = p.drsOpen ? -0.50 : 0;
      f.rotation.x += (tgt - f.rotation.x) * 0.3;
    }
  });

  if (replaying) replayCamera(rawDt); else { updateCamera(rawDt); padRumble(); }
  if (G.player) { const v = G.player.view || G.player.phys; updateSunRig(v.x, v.z, G.player.mesh.position.y, v.heading); }
  VIS.update(G.simTime, (G.weather && G.weather.wetness) || 0, G._night);
  if (G.trackGroup && G.trackGroup.userData.dome) G.trackGroup.userData.dome.position.set(camera.position.x, 0, camera.position.z);
  updateRain(simDt);
  updateEffects(simDt);
  updateDust(simDt);
  if (replaying) REPLAYUI.frame();
  else { updateHUD(); updatePitUI(); }

  // audio
  // (no engine under a red flag: the race is frozen and the cars are in the pit lane)
  AUDIO.update(G.player && G.player.phys, rawDt, G.cars, (G.state === 'driving' && !(G.rc && G.rc.mode === 'red')) || (replaying && RP.playing && RP.speed <= 1 && !G.player.retired));
  // overtake whoosh: passing close to another car at a speed difference
  if (G.player && G.state === 'driving') {
    const pp = G.player.phys;
    for (const c of G.cars) {
      if (c === G.player) continue;
      const dx = c.phys.x - pp.x, dz = c.phys.z - pp.z;
      const dd = dx*dx + dz*dz;
      c._whooshCd = Math.max(0, (c._whooshCd || 0) - rawDt);
      if (dd < 20 && c._whooshCd <= 0) {
        const rel = Math.abs(pp.speed - c.phys.speed);
        if (rel > 4) {
          AUDIO.whoosh(0.1 + Math.min(0.18, rel * 0.01));
          c._whooshCd = 2;
        }
      }
    }
  }
  // kerb rumble: rapid soft ticks while riding a kerb
  if (!replaying && G.player && G.player.phys.onKerb && G.player.phys.speed > 12) {
    G.kerbT = (G.kerbT || 0) - rawDt;
    if (G.kerbT <= 0) {
      AUDIO.crash(0.06);
      G.kerbT = 0.05;
    }
  }
  G.crashCd = Math.max(0, (G.crashCd||0) - rawDt);
  if (!replaying && G.player && G.player.phys.wallHit > 0.2 && G.crashCd <= 0) {
    AUDIO.crash(G.player.phys.wallHit);
    G.crashCd = 0.4;
  }

  if (G.msgTimer > 0) {
    G.msgTimer -= rawDt;
    if (G.msgTimer <= 0) banner.style.display = 'none';
  }

  if (composer) {
    // Speed blur: starts later (55 m/s ≈ 200 km/h, not 126) and peaks at a
    // third of what it did. The old 0.35 smeared the whole frame.
    // BUILD 119: none from the onboard cameras. A radial smear centred on the
    // screen also smeared the halo, helmet and nose (which don't move relative
    // to an onboard lens) and the braking boards you need to read.
    if (blurPass) blurPass.uniforms.strength.value = (REDUCED_MOTION || G.camMode === 1 || G.camMode === 2) ? 0 :
      Math.pow(Math.max(0, Math.min(1, (G.player.phys.speed - 55) / 40)), 1.5) * (G.camMode === 3 ? 0.05 : 0.085);
    if (blurPass) { const u = blurPass.uniforms, on = G.camMode === 1 || G.camMode === 2; u.time.value = G.simTime; u.aspect.value = camera.aspect;
      const w = (G.weather && G.weather.raining && G.weather.wetness) || 0; u.drops.value = on && !REDUCED_MOTION && GFX.level < 4 ? VIS.ss(0.12, 0.8, w) : 0; }
    composer.render();
  } else {
    renderer.render(scene, camera);
  }
}

// pit-lane driving override: pursuit toward the pit-side lane, limited speed,
// 2.8s standstill at 120m before the line (simplified pit model, no lane geometry)
function pitInput(c, dt) {
  const p = c.phys, t = G.track;
  p.inPit = true;                              // exempt from the track wall
  const g = pitLaneGeom(t);
  // Follow the pit-lane corridor: in the lane use its offset, before it hug the
  // pit-side edge, and aim at a point a little further along the same corridor.
  const lookM = Math.max(6, p.speed * 0.45);
  const aheadDist = (p.lapDist + lookM) % t.length;
  // each team stops at its own box in the working lane
  const boxS = (g.boxS && g.boxS[c.driver.team] != null) ? g.boxS[c.driver.team] : g.sBox;
  let aheadTgt = pitCarOffset(t, aheadDist, c.driveThrough ? null : boxS);
  if (aheadTgt == null) {
    // just out of the corridor: hold the edge of the side the exit road came
    // in on (Yas Marina's comes up on the other side of the track)
    const sA = pitS(t, aheadDist);
    aheadTgt = (sA > g.total && sA < g.total + 300 ? (g.exitSide || g.side) : g.side) * g.edgeOff;
  }
  const kAhead = (p.trackIdx + Math.ceil(lookM / (t.length / t.n))) % t.n;
  const target = t.posAt(kAhead, aheadTgt);
  let da = Math.atan2(target.x - p.x, target.z - p.z) - p.heading;
  while (da > Math.PI) da -= 2*Math.PI;
  while (da < -Math.PI) da += 2*Math.PI;
  const steer = Math.max(-1, Math.min(1, da * 2.2));

  if (c.pitState === 'stopped') {
    // BUILD 124: an outstanding time penalty is served first — the car sits
    // stationary for it, nobody touches it, then the stop begins
    if (c.penHold > 0) {
      c.penHold -= dt;
      if (c.driver.player) { const el = document.getElementById('msg-banner'); if (el && G.msgTimer > 0 && /PENALTY/.test(el.textContent)) el.textContent = 'SERVING PENALTY — ' + Math.max(0, c.penHold).toFixed(1) + 's'; }
      p.speed = 0;
      return { throttle: 0, brake: 0, steer: 0 };
    }
    // player's stationary time is decided by the reaction-light game
    if (c.driver.player && G.pitGame && !G.pitGame.done) {
      advancePitGame(c, dt);
    } else {
      c.pitTimer -= dt;
    }
    if (c.pitTimer <= 0) {
      // BUILD 124: no unsafe release. The crew holds the car while another is
      // coming down the fast lane alongside the box (within ~30 m behind it).
      const sB = pitS(t, p.lapDist);
      const coming = (G.cars || []).some(o => {
        if (o === c || o.retired || !(o.pitState === 'entering' || o.pitState === 'exiting')) return false;
        const d = sB - pitS(t, o.phys.lapDist);
        return d > -4 && d < 30 && o.phys.speed > 4;
      });
      if (coming) {
        c.pitTimer = 0;
        if (c.driver.player && !c._holdSaid) { c._holdSaid = true; showBanner('HOLD — CAR IN THE FAST LANE', 1.2, '#ffd12e'); }
      } else {
        c._holdSaid = false;
        c.pitState = 'exiting';
        if (c.driver.player) AUDIO.beep(700, 0.2, 0.12); // wheel-gun release
      }
    }
    // Pin the car dead still. Returning brake:1 made the physics engage reverse
    // gear (braking at zero speed backs the car up), so the car crept backwards
    // in the box until the player released — now it just sits there like a real
    // stop. throttle:0 + brake:0 with speed forced to 0 holds position.
    p.speed = 0;
    return { throttle: 0, brake: 0, steer: 0 };
  }
  let vTarget = PIT_LIMIT_V; // pit speed limit (auto-enforced)
  // BUILD 137: the limit runs between the speed-limit lines; past the exit
  // one the car accelerates away along the exit road (they're long at some
  // circuits — Monza's runs most of the way to the first chicane), and on
  // either road it takes the bends at a speed they allow
  const sHere = pitS(t, p.lapDist);
  const wgHere = typeof wetGrip === 'function' ? wetGrip(p.compound, TRACK_WETNESS) : 1;
  const limOutS = Math.min(g.total, g.sExitStart + 6);
  const freeExit = c.pitState === 'exiting' && sHere > limOutS && sHere <= g.total + 2;
  // ...and on a long entry road it keeps its speed until it brakes for the limit
  const freeEntry = c.pitState === 'entering' && sHere < Math.max(10, g.sEntryEnd - 6) - 12;
  if (freeExit) vTarget = 90;
  if (g.vCurve && sHere <= g.total) vTarget = Math.min(vTarget, pitCurveSpeed(g, sHere + Math.max(2, p.speed * 0.35), wgHere));
  if (c.pitState === 'entering') {
    const sNow = pitS(t, p.lapDist);
    // still on the entry road: brake down to the limit by the speed-limit line
    const wgE = typeof wetGrip === 'function' ? wetGrip(p.compound, TRACK_WETNESS) : 1;
    const road = pitEntryRoad(g, wgE);
    // (read a moment ahead: the pedal takes a beat to bite)
    const sLook = sNow + p.speed * 0.2;
    const entryRamp = sLook < road.limLine ? Math.sqrt(PIT_LIMIT_V * PIT_LIMIT_V + 2 * road.decIn * (road.limLine - sLook)) : PIT_LIMIT_V;
    // double-stack: if the team-mate is still in the box, queue just behind it
    const mate = (G.cars || []).find(o => o !== c && o.driver.team === c.driver.team && o.pitState === 'stopped');
    const stopAt = mate ? boxS - 7.5 : boxS;
    const dBox = Math.max(0, stopAt - sNow);      // distance to the stop point
    const vRoadE = g.vCurve ? pitCurveSpeed(g, sLook, wgE) : 1e9;
    vTarget = Math.min(entryRamp, vRoadE, Math.sqrt(2 * 4.5 * dBox));   // (BUILD 128: slow enough to turn into the box)
    // a drive-through never stops: stay at pit speed and rejoin
    if (c.driveThrough) {
      vTarget = Math.min(entryRamp, vRoadE);
      if (sNow > g.sExitStart && sNow <= g.total) c.pitState = 'exiting';
    } else if (mate && sNow >= stopAt - 1.5 && sNow <= g.total) {
      p.speed = Math.max(0, p.speed - 9 * dt);  // waiting for the team-mate
      if (p.speed < 1) { p.speed = 0; return { throttle: 0, brake: 0, steer: 0 }; }
    } else if (sNow >= boxS - 1.5 && sNow <= g.total && p.speed < 3) {
      c.pitState = 'stopped';
      c.pitStopStart = G.simTime;
      // a time penalty still owed is served here, before any work (FIA): it
      // comes off the race-time total and the car is held for it instead
      const owed = (G.mode === 'race' && G.penalties && G.penalties[c.driver.id]) || 0;
      c.penHold = 0;
      if (owed > 0) {
        c.penHold = owed;
        G.penalties[c.driver.id] = 0;
        G.penServed = G.penServed || {};
        G.penServed[c.driver.id] = (G.penServed[c.driver.id] || 0) + owed;
        stewardMsg('STEWARDS: ' + c.driver.id + ' SERVES ' + owed + 's PENALTY AT THE STOP', 'coll');
        if (c.driver.player) showBanner('SERVING PENALTY — ' + owed.toFixed(1) + 's', owed + 0.5, '#ff8a85');
      }
      if (c.driver.player) {
        // stationary time resolved by the reaction-light game
        c.pitTimer = 99;
        G.pitGame = { t: 0, lights: 0, holdT: 0.45 + Math.random()*0.85, done: false,
                      pressed: false, stationary: 0, msg: pitGamePrompt() };
        AUDIO.crash(0.15); // car drops on the jacks
      } else {
        // AI crews: 2.0-3.5s, with the occasional botched stop
        c.pitTimer = Math.random() < 0.06 ? 5 + Math.random()*2 : 2.0 + Math.random()*1.5;
      }
      p.speed = 0;                              // pin in the box, don't reverse
      return { throttle: 0, brake: 0, steer: 0 };
    }
  }
  // BUILD 124: follow the car ahead in the pit lane (cars now arrive at road
  // speed and brake in the lane — a train of them used to run into each other)
  if (c.pitState === 'entering' || c.pitState === 'exiting') {
    const sMe = pitS(t, p.lapDist), latMe = t.lateral(p.x, p.z, p.trackIdx);
    let gapA = 1e9, vA = 0;
    for (const o of (G.cars || [])) {
      // (BUILD 128: a car sat in its box is in the working lane, never in your
      // way — following it is what parked you behind the car in the box ahead
      // of yours until its stop was done)
      if (o === c || !o.pitState || o.pitState === 'stopped' || o.retired) continue;
      const gs = pitS(t, o.phys.lapDist) - sMe;
      if (gs <= 0 || gs > 60 || gs >= gapA) continue;
      if (Math.abs(t.lateral(o.phys.x, o.phys.z, o.phys.trackIdx) - latMe) > 2.2) continue;   // a box, not the fast lane
      gapA = gs; vA = o.phys.speed;
    }
    if (gapA < 1e9) vTarget = Math.min(vTarget, Math.sqrt(vA * vA + 2 * 14 * Math.max(0, gapA - 8)));
  }
  let throttle = 0, brake = 0;
  if (p.speed > vTarget + 0.5) brake = Math.min(1, (p.speed - vTarget) * 0.3);
  else if ((freeExit || freeEntry) && p.speed < Math.min(vTarget, 85) - 0.8) throttle = Math.min(1, 0.5 + (Math.min(vTarget, 85) - p.speed) * 0.1);   // along the entry / exit road
  else if (p.speed < Math.min(vTarget, PIT_LIMIT_V) - 0.8) throttle = 0.7;   // (never accelerate past the limit in the lane)
  return { throttle, brake, steer };
}

// Watchdog: a stop is ~20-25s. If a car is somehow still in the pit lane well
// past that (stuck against the pit wall, an odd position, a botched entry), end
// the stop cleanly and hand it back to normal driving so it can never hang the
// race for 50s+. It keeps whatever progress it made; the AI/racing line pulls it
// back onto track from the lane edge on the next frames.
function forcePitComplete(c) {
  const p = c.phys;
  if (p.dmgWing > 0.15) p.dmgWing = 0;
  if (p.dmgFloor > 0.15) p.dmgFloor *= 0.25;
  p.puncture = 0;
  const next = (c.pitPlan && c.pitPlan.length) ? c.pitPlan.shift() : (c.pitCompound || p.compound);
  p.setTyre(c.ai ? compoundForConditions({ pitCompound: next }) : next);
  c.pitted = true; c.pitState = null; c.pitArmed = false; c.pitArmLap = null; c._outLap = p.lap;
  c._dryMask = (c._dryMask || 0) | dryBit(p.compound);
  if (c.ai && !c.driver.player) aiPlanStops(c, null, 1.5);
  c.driveThrough = false; p.inPit = false;
  if (p.speed < 12) p.speed = 12;                  // get it moving again
  if (c.driver.player) showBanner('OUT OF PITS', 2, '#2ecc71');
}

// BUILD 140: controller rumble — a knock off a wall or another car, a
// locked wheel, the kerbs (gamepad.js does nothing if the pad can't rumble
// or it's switched off)
function padRumble() {
  const P = window.OUTLAP_PAD, c = G.player;
  if (!P || !P.active || !c || G.state !== 'driving' || G.intro) return;
  const p = c.phys;
  const wall = !!p._wallTouch, hitNow = wall && !c._padWall;
  c._padWall = wall;
  const contact = c._contactT != null && c._contactT !== c._padContact && G.simTime - c._contactT < 0.2;
  if (contact) c._padContact = c._contactT;
  if (hitNow) P.rumble(0.5 + Math.min(0.5, (p.lastImpact || 0) / 30), 0.7, 260);
  else if (contact) P.rumble(0.55, 0.45, 170);
  else if (p.locked && p.speed > 8) P.rumble(0.0, 0.4, 90);
  else if (p.onKerb && p.speed > 12) P.rumble(0.12, 0.28, 70);
}

// ---------- reaction-light pit stop game ----------
// Five red lights come on one by one, hold, then go out. Press SPACE the
// instant they're out: reaction < 0.20s = perfect ~2.0s stop; slower adds time;
// jumping the start (press while lights still on) = a penalty ~4.5s stop.
function advancePitGame(c, dt) {
  const g = G.pitGame;
  g.t += dt;
  if (g.lights < 5) {
    // sequence the five lights on ~0.25s apart
    const nextAt = (g.lights + 1) * 0.25;
    if (g.t >= nextAt) { g.lights++; AUDIO.beep(440, 0.12, 0.12); }
    g.phase = 'sequencing';
    return;
  }
  // all five on: hold, then out
  const outAt = 5 * 0.25 + g.holdT;
  if (g.t < outAt) { g.phase = 'hold'; }
  else if (!g.done) {
    g.phase = 'go';
    if (g.outTime == null) g.outTime = g.t; // moment the lights went out
  }
  // (BUILD 131) on autopilot the crew's reaction is a decent one, not the
  // 'asleep at the wheel' timeout
  if (g.phase === 'go' && !g.done && G.autopilot) resolvePitGame(2.6, 'AUTOPILOT STOP');
  // resolve when pressed (handled in keydown) or auto-finish if they never press
  if (g.done) {
    c.pitTimer -= dt; // count down the resolved stationary time
  } else if (g.t > outAt + 3) {
    // never pressed → treat as a slow 5s stop
    resolvePitGame(6.0, 'TOO SLOW — asleep at the wheel');
  }
}

function resolvePitGame(stationary, msg) {
  const g = G.pitGame;
  if (!g || g.done) return;
  g.done = true;
  g.stationary = stationary;
  g.msg = msg;
  // remaining stationary time the stop machine still has to wait
  const player = G.player;
  const elapsed = G.simTime - (player.pitStopStart || G.simTime);
  player.pitTimer = Math.max(0.05, stationary - elapsed);
  AUDIO.beep(880, 0.15, 0.12);
}

function pitGameKey() {
  const g = G.pitGame;
  if (!g || g.done) return;
  if (g.phase === 'go') {
    const reaction = g.t - g.outTime; // seconds after lights out
    let stationary, msg;
    if (reaction < 0.20)      { stationary = 2.0; msg = 'PERFECT STOP ' + reaction.toFixed(2) + 's'; }
    else if (reaction < 0.40) { stationary = 2.4; msg = 'GREAT ' + reaction.toFixed(2) + 's'; }
    else if (reaction < 0.70) { stationary = 3.0; msg = 'OK ' + reaction.toFixed(2) + 's'; }
    else                      { stationary = 3.8; msg = 'SLOW ' + reaction.toFixed(2) + 's'; }
    resolvePitGame(stationary, msg);
  } else {
    // jumped the start
    resolvePitGame(4.5, 'JUMP START — penalty');
  }
}

function updatePitUI() {
  const c = G.player;
  const inPit = c && c.pitState;
  const el = $('pit-ui');
  if (!inPit) { el.style.display = 'none'; return; }
  el.style.display = 'block';
  // pit-lane running time
  const lane = c.pitLaneStart != null ? (G.simTime - c.pitLaneStart) : 0;
  $('pit-lane-time').textContent = 'PIT LANE ' + lane.toFixed(1) + 's';
  const g = G.pitGame;
  const lights = document.querySelectorAll('#pit-lights .plight');
  if (c.pitState === 'stopped' && g) {
    const on = g.phase === 'go' || g.done ? 0 : g.lights;
    lights.forEach((l,i) => l.classList.toggle('on', i < on));
    const stat = g.done ? g.stationary : (G.simTime - (c.pitStopStart || G.simTime));
    $('pit-stationary').textContent = stat.toFixed(1);
    $('pit-msg').textContent = g.msg || '';
  } else {
    lights.forEach(l => l.classList.remove('on'));
    $('pit-stationary').textContent = '--.-';
    $('pit-msg').textContent = c.pitState === 'entering' ? 'ENTERING PIT LANE' : 'REJOINING';
  }
}

// ---------- DRS ----------
// FIA procedure, as close as this sim can get:
//   • Each zone has a DETECTION point and, further on, an ACTIVATION line.
//   • The gap to the car ahead is measured ONCE, at detection. Within 1.000s
//     you are armed for that zone — and you stay armed even if you complete
//     the pass, because the measurement already happened.
//   • The wing opens at the activation line and closes the moment you first
//     touch the brakes (or at the end of the zone). Nothing else shuts it.
//   • Race: enabled from lap 2 (one lap after the start). Practice and
//     qualifying: free in every zone, no gap requirement.
//   • Heavy rain: the race director disables DRS entirely.
const DRS_GAP = 1.0;      // seconds at the detection point
const DRS_DET_WINDOW = 24; // metres of road over which detection is sampled

function inSpan(d, a, b, L) {
  if (a <= b) return d >= a && d <= b;
  return d >= a || d <= b; // span wraps the start/finish line
}

// How far ahead another car is ON TRACK, regardless of which lap either of
// you is on. Using totalDist (race distance) breaks the moment lapping
// starts: a backmarker sitting right in front of you reads as a whole lap
// BEHIND, so you get no DRS and no tow off a car you are about to pass —
// the opposite of real F1, where you very much do.
// Returns Infinity when the other car isn't genuinely just up the road.
// ---------- live timing (distance-time, continuous) ----------
// Each car logs WHEN it reached every 5 m of race distance (interpolated
// between frames, so it's exact to well under a millisecond). The gap from
// car c to car ref is then simply: now − the moment ref was where c is now.
// That updates every frame with no steps. The previous version used 64
// timing loops a lap: between loops the gap froze, and a car sitting in its
// pit box passed no loops at all, so its gap stood still and then leapt
// ~20 s when it moved off (measured spikes of 13-17 s per half-second).
const TIMING_STEP = 5, TIMING_OFF = 4000;      // m; OFF covers the grid's negative distance
function recordTiming(c, L, now) {
  const d = c.phys.totalDist;
  if (c._td == null) { c._td = []; c._tdMax = -1; c._pd = d; c._pt = now; }
  const idx = Math.floor((d + TIMING_OFF) / TIMING_STEP);
  if (idx > c._tdMax && d > c._pd) {
    for (let k = Math.max(c._tdMax + 1, Math.floor((c._pd + TIMING_OFF) / TIMING_STEP) + 1); k <= idx; k++) {
      const dk = k * TIMING_STEP - TIMING_OFF;
      c._td[k] = c._pt + (dk - c._pd) / (d - c._pd) * (now - c._pt);
    }
    if (c._tdMax < 0) c._td[idx] = now;
    c._tdMax = idx;
  }
  if (d > c._pd) { c._pd = d; c._pt = now; }
  c._tNow = now;
}
// the race time `c` reached race distance D (null if it hasn't yet)
function timeAtDist(c, D) {
  if (!c._td) return null;
  const x = (D + TIMING_OFF) / TIMING_STEP, i = Math.floor(x);
  if (i + 1 > c._tdMax) return null;
  const a = c._td[i], b = c._td[i + 1];
  if (a == null || b == null) return null;
  return a + (x - i) * (b - a);
}
// seconds `c` is behind `ref` on the road; null if ref hasn't been here yet
// (ref is behind c) or there's no history (start, just after a resume)
function timingGap(c, ref) {
  if (c._tNow == null) return null;
  const tr = timeAtDist(ref, c.phys.totalDist);
  return tr == null ? null : Math.max(0, c._tNow - tr);
}

function roadGapAhead(p, op, t) {
  const L = t.length;
  let g = op.lapDist - p.lapDist;
  if (g < 0) g += L;                    // wrap: they're round the lap in front
  if (g > L * 0.5) return Infinity;     // more than half a lap = actually behind
  // sanity check against the geometry, so a car on a parallel section of the
  // circuit doesn't count as being in front of us
  if (Math.hypot(op.x - p.x, op.z - p.z) > g + 30) return Infinity;
  return g;
}

// signed distance from d to target going forwards around the lap
function fwdDist(d, target, L) {
  let g = target - d;
  while (g < 0) g += L;
  return g;
}

// gap in seconds to the nearest car ahead on the road
function gapAheadSec(c) {
  const p = c.phys;
  const t = G.track;
  let best = Infinity, bestCar = null;
  for (const o of G.cars) {
    if (o === c || o.finished || o.pitState) continue;
    // on-track gap, so lapped cars and cars you're lapping both count —
    // in real F1 you get DRS behind a backmarker just the same
    const gap = roadGapAhead(p, o.phys, t);
    if (gap > 1 && gap < best) { best = gap; bestCar = o; }
  }
  if (!isFinite(best)) return Infinity;
  // real timing-loop gap when both cars share a checkpoint (same lap)
  const tg = bestCar ? timingGap(c, bestCar) : null;
  if (tg != null && tg < 5) return tg;
  return best / Math.max(14, p.speed); // fallback: metres → seconds at current pace
}

// ---------- slipstream ----------
// Running in another car's wake cuts your drag. It reaches roughly ten car
// lengths back, is strongest directly behind, and fades as you move offline —
// which is why a driver dives out of the tow at the last moment to brake.
// Only matters at speed, so it does nothing through slow corners.
const TOW_RANGE = 55;   // metres of usable wake
const TOW_WIDTH = 3.4;  // metres of lateral offset before it's gone

function updateSlipstream() {
  const t = G.track;
  if (!t) return;
  for (const c of G.cars) {
    const p = c.phys;
    if (c.finished || c.retired || c.pitState || p.speed < 33) { p.tow = 0; continue; }
    let best = 0;
    const myLat = t.lateral(p.x, p.z, p.trackIdx);
    for (const o of G.cars) {
      if (o === c || o.finished || o.pitState) continue;
      const op = o.phys;
      // on-track gap: a car's wake doesn't care whose lap it is
      const gap = roadGapAhead(p, op, t);
      if (gap <= 2 || gap > TOW_RANGE) continue;
      const dLat = Math.abs(t.lateral(op.x, op.z, op.trackIdx) - myLat);
      if (dLat > TOW_WIDTH) continue;
      const byGap = 1 - (gap - 2) / (TOW_RANGE - 2);
      const byLat = 1 - dLat / TOW_WIDTH;
      const strength = byGap * byGap * byLat;   // falls off fast with distance
      if (strength > best) best = strength;
    }
    p.tow = Math.min(1, best);
  }
  if (G.player) G.playerTow = G.player.phys.tow;
}

function updateDRS() {
  const t = G.track;
  if (!t || !t.drsZones || !t.drsZones.length || !G.raceStarted) return;
  const L = t.length;
  const raceMode = G.mode === 'race';
  const rainedOff = G.weather && G.weather.wetness > 0.55; // race director call
  const rcOff = raceMode && typeof rcDrsBlocked === 'function' && rcDrsBlocked(G);   // VSC / SC
  for (const c of G.cars) {
    const p = c.phys;
    if (c.finished || c.retired || c.pitState || rainedOff || rcOff) {
      p.drsOpen = false; c.drsArmed = -1; c.drsShut = -1;
      if (c.driver.player) { G.playerDrsState = 0; G.drsInfo = rainedOff ? 'DRS DISABLED — WET' : rcOff ? 'DRS DISABLED' : ''; }
      continue;
    }
    if (c.drsArmed == null) { c.drsArmed = -1; c.drsShut = -1; }

    // ---- detection ----
    let inDet = -1;
    t.drsZones.forEach((z, zi) => {
      if (inSpan(p.lapDist, z.det, (z.det + DRS_DET_WINDOW) % L, L)) inDet = zi;
    });
    if (inDet >= 0) {
      let ok = true;
      if (raceMode) ok = p.lap >= 2 && gapAheadSec(c) <= DRS_GAP;
      c.drsArmed = ok ? inDet : -1;
      if (ok) c.drsShut = -1;
    }

    // ---- activation ----
    let zi = -1;
    t.drsZones.forEach((z, i) => { if (inSpan(p.lapDist, z.start, z.end, L)) zi = i; });
    // BUILD 122: leaving a zone uses up its arming. It used to stay armed, so
    // the HUD read "DRS ARMED" all the way round to the next detection point
    // with no DRS coming (and a car could carry it into the wrong zone).
    if (c._drsZi != null && c._drsZi >= 0 && zi !== c._drsZi) {
      if (c.drsArmed === c._drsZi) c.drsArmed = -1;
      if (c.drsShut === c._drsZi) c.drsShut = -1;
    }
    c._drsZi = zi;
    if (zi < 0) {
      p.drsOpen = false;
    } else {
      if (p.brake > 0.05) c.drsShut = zi;      // first brake application closes it
      p.drsOpen = (c.drsArmed === zi) && c.drsShut !== zi && p.speed > 15;
    }

    // ---- player HUD state ----
    if (c.driver.player) {
      if (zi >= 0) {
        if (p.drsOpen) { G.playerDrsState = 2; G.drsInfo = 'DRS ACTIVE'; }
        else if (c.drsShut === zi) { G.playerDrsState = 0.5; G.drsInfo = 'DRS CLOSED — BRAKED'; }
        else { G.playerDrsState = 0.5; G.drsInfo = 'NO DRS THIS ZONE'; }
      } else {
        // nearest detection point ahead, with the live gap so you can see
        // whether you'll be inside the second when you get there
        let bestD = Infinity, armedFor = -1;
        t.drsZones.forEach((z, i) => {
          const d = fwdDist(p.lapDist, z.det, L);
          if (d < bestD) { bestD = d; armedFor = i; }
        });
        const g = gapAheadSec(c);
        const free = !raceMode;
        const az = c.drsArmed >= 0 ? t.drsZones[c.drsArmed] : null;
        const toStart = az ? fwdDist(p.lapDist, az.start, L) : Infinity;
        if (az && toStart < fwdDist(p.lapDist, az.end, L) && toStart < 1500) {
          G.playerDrsState = 1;                  // detection passed, its zone is next
          G.drsInfo = 'DRS ARMED · ' + Math.round(toStart) + 'm';
        } else if (bestD < 900) {
          G.playerDrsState = 0.5;
          G.drsInfo = free
            ? 'DETECTION ' + Math.round(bestD) + 'm'
            : 'DETECTION ' + Math.round(bestD) + 'm · GAP ' + (isFinite(g) ? g.toFixed(2) + 's' : '--');
        } else {
          G.playerDrsState = 0;
          G.drsInfo = '';
        }
      }
    }
  }
}

// BUILD 134: practice and qualifying — a wrecked car goes back to the garage.
// A big shunt (chassis "dead") used to leave you sat in the wreck for good:
// the car is now recovered after a moment, appears in its pit box fully
// repaired on a fresh set of the same compound, and the crew sends it out.
// The lap it happened on is deleted; the session clock keeps running.
// (Also on the pause menu: "Back to the pits" for when you're stuck.)
function checkSessionRecovery() {
  const c = G.player;
  if (!c || G.state !== 'driving' || !(G.mode === 'practice' || G.mode === 'qualify')) return;
  if (G.tt || G.scn) return;                   // (Time Trial puts you back at the start instead; in a scenario that's the end of it)
  const p = c.phys;
  if (c.pitState || c.finished) { c._wreckT = null; return; }
  if (c._recoverReq) { c._recoverReq = false; recoverToPits(c, 'BACK TO THE PITS'); return; }
  if (!p.dead) { c._wreckT = null; return; }
  if (c._wreckT == null) {
    c._wreckT = G.simTime;
    showBanner('BIG ONE — RECOVERING THE CAR', 2.4, '#ff8a85');
  }
  if (G.simTime - c._wreckT > 2.6) {
    c._wreckT = null;
    // chequered flag already out in qualifying: that was your last lap
    if (G.mode === 'qualify' && G.qualiFlag && typeof endQualify === 'function') { endQualify(); return; }
    recoverToPits(c, 'CAR REPAIRED');
  }
}
function recoverToPits(c, why) {
  const p = c.phys, t = G.track, g = pitLaneGeom(t);
  const boxS = (g.boxS && g.boxS[c.driver.team] != null) ? g.boxS[c.driver.team] : g.sBox;
  const k = t.idxAtDist((g.entryStart + boxS) % t.length);
  const pos = t.posAt(k, g.side * g.workOff);
  p.x = pos.x; p.z = pos.z; p.heading = Math.atan2(t.tx[k], t.tz[k]);
  p.trackIdx = k; p._syncProgress(true);
  p.speed = 0; p.vLatDrift = 0; p.locked = false; p.steer = 0;
  if (c._prev) { c._prev.x = p.x; c._prev.z = p.z; c._prev.h = p.heading; }   // no interpolated streak across the map
  // full repair + a fresh set of the same tyres
  p.dead = false; p.dmgWing = 0; p.dmgFloor = 0; p.puncture = 0;
  p.setTyre(p.compound);
  c.retireReason = null;
  // the crew holds it in the box for a few seconds, then the pit machine
  // drives it out down the lane as after any stop
  c.pitState = 'stopped'; c.pitArmed = true; c.pitArmLap = null; c.boxCall = null;
  c.pitTimer = 4; c.penHold = 0; c.driveThrough = false;
  c.pitStopStart = G.simTime; c.pitLaneStart = G.simTime;
  p.inPit = true;
  G.pitGame = null;
  c.lapInvalid = true;                         // the lap it happened on doesn't count
  if (c.mesh) { c.mesh.position.set(p.x, c.mesh.position.y, p.z); c.mesh.rotation.y = p.heading; }
  camHead = null;
  showBanner(why + ' — IN THE BOX', 2.6, '#2ecc71');
}

// A car whose chassis has failed is out. Park it, tell the stewards' ticker,
// and let the classification treat it as a non-finisher.
function checkRetirements() {
  if (G.mode !== 'race' || !G.raceStarted) return;
  for (const c of G.cars) {
    // New retirement this frame.
    if (!c.retired && !c.finished && c.phys.dead) {
      c.retired = true;
      c.phys.speed = 0;
      c.retireAt = G.simTime;
      const why = c.retireReason || 'terminal damage';
      stewardMsg('RETIREMENT: ' + c.driver.id + ' — ' + why.toLowerCase(), 'coll');
      if (c.driver.player) {
        showBanner('RACE OVER — ' + why.toUpperCase(), 4, '#ff5c5c');
        // your race is done: let the rest play out on paper and go to results
        if (!G.endTimer) G.endTimer = setTimeout(() => { simulateRemainder(); endRace(); }, 4000);
      }
    }
    // Recover a retired car once the moment has passed. This has to run for
    // cars that are ALREADY retired, so it can't sit behind a `continue` that
    // skips them — which is exactly the bug that left ghost cars on track.
    if (c.retired && c.mesh && c.mesh.visible && G.simTime - (c.retireAt || 0) > 2.5) {
      c.mesh.visible = false;
    }
  }

  // If every car that isn't the player is out (retired or classified), there
  // is no race left to run — end it rather than leaving the player circulating
  // alone forever.
  if (!G.endTimer && G.player && !G.player.retired && !G.player.finished) {
    const others = G.cars.filter(c => c !== G.player);
    // BUILD 152: last on the road with the flag already out? You still get to take
    // it: your race ends at the line like anyone else's. (It used to stop 3 s after
    // the car ahead finished, and score you a lap down.) 200 s is the limit, for a
    // car that's parked.
    const flagOut = G.firstFinish && G.simTime - G.firstFinish <= 200;
    if (!flagOut && others.length && others.every(c => c.retired || c.finished)) {
      showBanner(G.firstFinish ? 'RACE OVER — TIME LIMIT' : 'RACE OVER — ALL OTHERS OUT', 3.5, '#ffd12e');
      G.endTimer = setTimeout(() => {
        // the player is the only runner: hand them the win and classify.
        if (!G.player.finished && !G.player.retired) {
          G.player.finished = true;
          G.player.finishTime = G.simTime;
          G.player.finishDist = G.player.phys.totalDist;
        }
        endRace();
      }, 3000);
    }
  }
}

// The player is out, so nobody is watching the remaining laps. Project each
// running car to the flag from the pace it has actually been setting, so the
// classification is plausible rather than frozen at the moment you crashed.
function simulateRemainder() {
  // BUILD 130: you're out — the rest of the race is played out by the same
  // lap-by-lap projection as "End race now" (it used to freeze the gaps and
  // hand every car a phantom stop)
  if (!G.cars.some(c => !c.finished && !c.retired)) return;
  G.projFromLap = projLeadLap();
  const pr = projectRest();
  if (pr) projApply(pr);
}

// ---------- blue flags ----------
// A car about to be lapped gets blue flags once the faster car is within ~1 s
// behind it on the road. AI backmarkers stop defending, move off the racing
// line and lift so the leader can go by; ignoring the flags for ~15 s (three
// marshal posts) costs a 5 s time penalty. The player gets the same flag, and
// sees who they're lapping on the HUD.
const BLUE_GAP_S = 1.0, BLUE_IGNORE_S = 15, BLUE_PEN = 5;
function updateBlueFlags(dt) {
  if (G.mode !== 'race' || !G.raceStarted) return;
  // BUILD 121: no blue flags under the VSC, safety car, red flag or a restart
  // in progress. Nobody may overtake then, so a backmarker moving aside for a
  // faster car only opened gaps in the queue. Clear any that are showing.
  if (typeof rcNeutral === 'function' && rcNeutral(G)) {
    for (const c of G.cars) {
      c.blueBy = null; c.blueT = 0;
      if (c.ai) { c.ai.blueFor = null; c.ai.blueBy = null; c.ai.blueHold = 0; }
    }
    return;
  }
  const L = G.track.length;
  const live = G.cars.filter(c => !c.finished && !c.retired && !c.pitState);
  for (const c of live) {
    let flagBy = null, best = 1e9;
    for (const o of live) {
      if (o === c) continue;
      if (o.phys.totalDist - c.phys.totalDist < L * 0.5) continue;   // o isn't a lap up on c
      // road distance from o forward to c (o behind c on track)
      const road = ((c.phys.lapDist - o.phys.lapDist) % L + L) % L;
      if (road > L * 0.5) continue;
      const secs = road / Math.max(15, o.phys.speed);
      if (secs < BLUE_GAP_S && road < best) { best = road; flagBy = o; }
    }
    const was = c.blueBy;
    c.blueBy = flagBy;
    if (c.ai) c.ai.blueFor = flagBy ? flagBy.phys : null;
    if (flagBy) {
      c.blueT = (was === flagBy ? (c.blueT || 0) : 0) + dt;
      if (c.driver.player && was !== flagBy) showBanner('BLUE FLAG — LET ' + flagBy.driver.id + ' THROUGH', 2.2, '#3d8bff');
      if (flagBy.driver.player && was !== flagBy) showBanner('BLUE FLAGS FOR ' + c.driver.id, 1.4, '#3d8bff');
      if (c.blueT > BLUE_IGNORE_S && !c.bluePenalised) {
        c.bluePenalised = true;
        addPenalty(c, BLUE_PEN, 'ignoring blue flags');
        stewardMsg('STEWARDS: ' + c.driver.id + ' +' + BLUE_PEN + 's — IGNORING BLUE FLAGS', 'coll');
        // (shown once, as the stewards' line)
      }
    } else c.blueT = 0;
  }
}

function stepSim(dt) {
  // red flag: the race is frozen until it resumes
  if (G.scn && G.scn.hold > 0) { scnHold(dt); return; }      // (3, 2, 1 before a rolling start: everything waits)
  if (G.rc && G.rc.mode === 'red' && G.mode === 'race') { checkRetirements(); if (typeof rcRedTick === 'function') rcRedTick(G, dt); return; }
  updateCountdown(dt);
  const started = G.raceStarted;
  if (started) G.simTime += dt;
  updateSlipstream();
  updateDRS();
  checkRetirements();
  checkSessionRecovery();
  if (started && typeof rcStep === 'function') rcStep(G, dt);
  if (started) dtWatch();
  updateBlueFlags(dt);
  updateBattleStakes(dt);
  if (started) { updateBattleRadio(dt); updatePitWarn(); engineerStep(dt); updateYellows(dt); updateOffTrackAdvantage(dt); updateDefendingRules(dt); }
  // qualifying clock: count down; drop the chequered flag at zero
  if (started && G.mode === 'qualify') {
    if (G.qualiTime > 0) {
      G.qualiTime -= dt;
      if (G.qualiTime <= 0 && !G.qualiFlag) {
        G.qualiTime = 0;
        G.qualiFlag = true;
        AUDIO.beep(660, 0.4, 0.12);
        showBanner('CHEQUERED FLAG — COMPLETE YOUR LAP', 3.5, '#ffd12e');
      }
    } else if (G.qualiFlag) {
      // safety net: if the player parks after the flag, end the session
      G.qualiTime -= dt;
      if (G.qualiTime < -150) endQualify();
    }
  }
  updateWeather(dt);
  if (started && G.mode === 'qualify') qualiSimStep(dt);   // the AI's live runs (BUILD 118)
  const pitsOpen = G.mode === 'race' && G.raceLaps > 20;
  // cars in the pit are ghosts: other cars' AI ignores them entirely
  const physList = [];
  for (const c of G.cars) if (!c.pitState) physList.push(c.phys);
  if (G.rc && G.rc.sc) physList.push(G.rc.sc.phys);     // the safety car: everyone sees it

  // pit arming / zone entry (zone = last 300m before the start/finish line).
  // Weather stops work at any race length; the mandatory strategy stop only
  // applies to races over 20 laps.
  // (the player can box in any session; AI strategy stops are race-only)
  if (started) {
    for (const c of G.cars) {
      // safety net: no stop may take longer than 60s (runs before the pit-state
      // skip below, so it can actually catch a car stuck IN the pit lane)
      if (c.pitState && c.pitLaneStart != null && G.simTime - c.pitLaneStart > 60) {
        forcePitComplete(c);
        continue;
      }
      if (c.finished || c.pitState || c.failing) continue;
      if (G.mode !== 'race' && c.ai) continue; // no AI stops outside a race
      if (/^(inter|wet)$/.test(c.phys.compound)) c.usedWet = true;   // waives the mandatory stop
      // BUILD 131: the car's planned stops (aiPlanStops; re-planned after every stop)
      if (pitsOpen && c.ai && !c.pitArmed && c.pitLaps && c.pitLaps.length && c.phys.lap >= c.pitLaps[0]) armPit(c);
      else if (pitsOpen && c.ai && !c.pitArmed && !c.pitLaps && !c.pitted && c.pitLap && c.phys.lap >= c.pitLap) armPit(c);
      // a dry-race AI that somehow hasn't stopped by 3 laps from the end must
      // still make its mandatory stop (it would otherwise be disqualified)
      if (pitsOpen && c.ai && !c.pitArmed && !c.pitted && !c.usedWet && G.raceLaps > 20 && c.phys.lap >= G.raceLaps - 3) { c.pitCompound = c.pitCompound || 'medium'; armPit(c); }
      // BUILD 108: worn out with too many laps left — box now (any race length;
      // races of 20 laps or fewer had every AI stop 3 laps from the end)
      // (BUILD 141: never in the two laps after a stop — fresh tyres aren't worn)
      const justOut = c._outLap != null && c.phys.lap - c._outLap < 2;
      if (pitsOpen && c.ai && !c.pitArmed && !justOut && aiWearStopDue(c)) {
        const owes = G.raceLaps > 20 && !c.pitted && !c.usedWet;
        const left = G.raceLaps - c.phys.lap;
        c.pitCompound = aiCompoundFor(left, owes ? c.phys.compound : null);
        if (c.pitted && c.pitLap2 && !c.pitted2) c.pitted2 = true;   // this IS the second stop
        armPit(c);
      }
      // planned second stop for AI two-stoppers in long races
      if (pitsOpen && c.ai && !c.pitArmed && !c.pitLaps && c.pitted && !c.pitted2 && c.pitLap2 && c.phys.lap === c.pitLap2) {
        armPit(c); c.pitted2 = true;
      }
      if (c.ai && !c.pitArmed) weatherPitCheck(c);
      if (!c.ai && c.driver.player && G.autopilot && !c.pitArmed) autopilotPitCheck(c);
      if (pitsOpen && c.ai && !c.pitArmed && !justOut) aiUndercutCheck(c);
      if (!c.ai) { c._wasPit = c._wasPitNow; c._wasPitNow = !!c.pitState; if (c.pitState) c._wasPit = false; }
      updatePitApproach(c);
      // the pit-lane machine takes over AT the pit entry (it used to start 40m
      // past it, so cars had already missed the entry when it kicked in)
      const pg = pitLaneGeom(G.track);
      // Crossing the pit entry line commits you to a stop, like the real
      // thing: once the player is over on the pit side inside the entry,
      // the stop is on (box call = suggested tyre). A pit wall in physics.js
      // keeps everyone else out of the lane further down.
      if (!c.ai && !c.pitState) {
        const sP = pitS(G.track, c.phys.lapDist);
        const latP = G.track.lateral(c.phys.x, c.phys.z, c.phys.trackIdx);
        // BUILD 124: the pit exit line. Just out of the pits, keep to the pit
        // side of the white line until it ends; crossing it is 5 s.
        if (c._wasPit) { c._exitWatch = true; if (G.mode === 'race') showBanner('PIT EXIT — STAY ON THE PIT SIDE OF THE WHITE LINE', 2.2, '#e8e8e8'); }
        if (c._exitWatch) {
          const d = sP - pg.total;
          if (d < -2 || d > (pg.exitBlend || 0)) c._exitWatch = false;
          else if (d > 0 && latP * (pg.exitSide || pg.side) < pitExitLineMag(pg, G.track.width / 2, d) - 0.3) {
            c._exitWatch = false;
            if (G.mode === 'race' && G.raceStarted) addPenalty(c, 5, 'crossing the pit exit line');
          }
        }
        // BUILD 124: the pit entry line. You have to be over on the pit side
        // of the track (within ~2.6 m of that edge) by the time the white line
        // leaves the track edge; diving across it later is a 5 s penalty.
        const l0 = pitLineStart(pg, G.track);
        // boxing this lap: a heads-up before the entry line (BUILD 125)
        if (c.pitArmed && (c.pitArmLap == null || c.phys.lap >= c.pitArmLap) && G.mode === 'race') {
          const toE = (((pg.entryStart - c.phys.lapDist) % G.track.length) + G.track.length) % G.track.length;
          if (toE < 450 && toE > 50 && !c._entryHint) { c._entryHint = true; showBanner('BOX — MOVE TO THE PIT SIDE BEFORE THE ENTRY LINE', 2.4, '#ffd12e'); }
        } else c._entryHint = false;
        const latS = latP * pg.side;               // (BUILD 137: toward this circuit's pit side)
        if (sP <= l0 + 3) { if (latS > G.track.width / 2 - 2.6) c._pitSideOK = true; }
        else if (sP > pg.total) c._pitSideOK = false;
        // BUILD 139: putting a wheel over the entry line no longer pits you.
        // You box when you've called it (PIT) and head in, or when you really
        // drive into the pit road: all four wheels over the line and on the
        // lane for ~25 m. A wheel or two over (running wide out of the last
        // corner on a flying lap) only gets a warning.
        const hwP = G.track.width / 2, inEntry = sP < pg.sEntryEnd;
        const boxing = c.pitArmed && (c.pitArmLap == null || c.phys.lap >= c.pitArmLap);
        const oE = inEntry ? pitLaneOffset(G.track, c.phys.lapDist) : null;
        const magE = oE == null ? 0 : Math.abs(oE);
        const lineE = Math.max(hwP + 0.12, magE - pg.laneHalf - 0.15);   // the painted entry line (centre)
        const CAR_HALF = 1.0;
        const allOver = inEntry && sP > l0 - 2 && latS - CAR_HALF > lineE + 0.15 && Math.abs(latS - magE) < pg.laneHalf + 1.5;
        if (allOver) { if (c._entryS0 == null) c._entryS0 = sP; } else c._entryS0 = null;
        const droveIn = allOver && (sP - c._entryS0 >= 25 || sP > pg.sEntryEnd - 20);
        if (!boxing && !droveIn && inEntry && sP > l0 && latS + CAR_HALF > lineE - 0.15) {
          if (!(G.simTime - (c._lineWarnT || -99) < 3)) {
            c._lineWarnT = G.simTime;
            showBanner('PIT ENTRY LINE — NOT BOXING, STAY ON TRACK', 1.6, '#ffd12e', true);
            if (AUDIO.beep) AUDIO.beep(520, 0.08, 0.06);
          }
        }
        if (inEntry && ((boxing && latS > hwP + 1.0 && (oE == null || latS > magE - pg.laneHalf - 1.2)) || droveIn)) {
          c._entryS0 = null;
          if (!c._pitSideOK && G.mode === 'race' && G.raceStarted) addPenalty(c, 5, 'crossing the pit entry line');
          c._pitSideOK = false;
          c.pitArmed = true; c.pitArmLap = null;
          c.pitState = 'entering'; c.pitLaneStart = G.simTime; pitEvent(c);
          // (in big letters if the line warning is still up, so it's replaced)
          const bigE = G.simTime - (c._lineWarnT || -99) < 3;
          if (c.driveThrough) showBanner('PIT ENTRY — DRIVE-THROUGH', 2.0, '#ff8a85', bigE);
          else {
            if (!c.boxCall) c.boxCall = suggestBoxTyre(c);
            showBanner('PIT ENTRY — BOXING  ' + c.boxCall.toUpperCase(), 2.0, '#ffd12e', bigE);
          }
          continue;
        }
      }
      if (c.pitArmed && !c.pitState && (c.pitArmLap == null || c.phys.lap >= c.pitArmLap)
          && pitS(G.track, c.phys.lapDist) < Math.min(pg.sEntryEnd * 0.6, pitLineStart(pg, G.track) + 25)) {
        if (c.ai) { c.ai.laneOverride = null; c.ai.speedCap = null; }
        c.pitState = 'entering';
        c.pitLaneStart = G.simTime; // start the pit-lane clock
        pitEvent(c);
        if (c.driver.player) showBanner('IN PIT', 1.6, '#6fa0ff');
      }
    }
  }

  for (const c of G.cars) {
    if (c.finished) {
      // cruise slowly after finish
      if (c.ai) {
        const inp = c.ai.compute(dt, physList);
        inp.throttle = Math.min(inp.throttle, 0.3);
        c.phys.step(dt, inp);
      } else {
        c.phys.step(dt, { throttle:0, brake:0.4, steer:0 });
      }
      continue;
    }
    let inp;
    // Before lights out nobody gets to think. Running the AI here used to trip
    // its stuck-recovery (2.5s below 2.5 km/h) during the countdown, which called
    // resetToTrack() and snapped every car onto the centreline — the staggered
    // grid collapsed into a single queue.
    if (!started) { c.phys.speed = 0; c.phys.step(dt, { throttle:0, brake:0, steer:0 }); continue; }
    if (c.pitState) inp = pitInput(c, dt); // pit machine overrides all input
    else if (c.driver.player) {
      // the autopilot drives like the AI, on the AI's aids
      c.phys.assists = G.autopilot ? null : playerAssists();
      if (G.autopilot) {
        if (!c.autoAi) c.autoAi = new AIDriver(c.phys, G.track, c.driver);
        inp = c.autoAi.compute(dt, physList);
      } else {
        inp = playerInput();
        // touch steering assist (tilt or buttons): see racingline.js
        const TA = window.OUTLAP_TOUCH_INPUT;
        if (TA && TA.active && TA.assist && typeof steerAssistInput === 'function') {
          // boxing this lap (PIT pressed): the assist takes you across to the pit entry
          const pa = pitApproachTarget(c);
          if (pa && pa.lane != null) inp.pitLane = pa.lane;
          inp = steerAssistInput(inp, TA.assist);
        }
        if (typeof brakeAssistInput === 'function') inp = brakeAssistInput(inp);
      }
    }
    else inp = c.ai.compute(dt, physList);
    c.phys.step(dt, inp);
    if (c.ai && !c.finished) trackAISectors(c);

    // pit exit: crossing the line rejoins the race on fresh tyres. The compound
    // just removed becomes the default for a further stop (multi-stop allowed);
    // the weather logic can override pitCompound at any time.
    // Rejoin at the END of the pit corridor. (It used to be the start/finish
    // line, but lanes now straddle the line, so that can be mid-lane.)
    const pgx = pitLaneGeom(G.track), sx = pitS(G.track, c.phys.lapDist);
    if (c.pitState === 'exiting' && (sx >= pgx.total - 2 && sx <= pgx.total + 40)) {
      if (c.driveThrough) {
        // penalty served: no tyres, no stop, does not count as the mandatory stop
        c.driveThrough = false; c.driveThroughServed = true;
        c.pitState = null; c.pitArmed = false; c.pitArmLap = null; c.phys.inPit = false;
        if (c.ai && c.ai.onPitExit) c.ai.onPitExit();
        if (c.driver.player) showBanner('PENALTY SERVED', 2, '#ffd12e');
        continue;
      }
      // a nose change costs time but restores the front wing
      if (c.phys.dmgWing > 0.15) {
        c.phys.dmgWing = 0;
        c.pitTimer = (c.pitTimer || 0) + 4.5;
        if (c.driver.player) showBanner('NEW FRONT WING  +4.5s', 2.2, '#ffd12e');
      }
      // the crew can patch the floor too — most of it back, for extra time
      if (c.phys.dmgFloor > 0.15) {
        c.phys.dmgFloor *= 0.25;
        c.pitTimer = (c.pitTimer || 0) + 3.5;
        if (c.driver.player) showBanner('FLOOR REPAIR  +3.5s', 2.2, '#ffd12e');
      }
      c.phys.puncture = 0;
      const removed = c.phys.compound;
      // work through the planned stops; once the plan runs out, refit fresh
      // tyres of the compound just removed
      let next = (c.pitPlan && c.pitPlan.length) ? c.pitPlan.shift() : (c.pitCompound || removed);
      // the player's call at the box overrides the plan for this stop
      if (c.driver.player && c.boxCall) { next = c.boxCall; c.boxCall = null; }
      // Sanity-check against the weather at the moment of the stop. Without
      // this, a car that armed a wet stop earlier would come in later for its
      // scheduled dry stop and bolt on inters again — twice in a row.
      if (!c.driver.player) next = compoundForConditions({ pitCompound: next });
      c.phys.setTyre(next);
      c.pitCompound = (c.pitPlan && c.pitPlan.length) ? c.pitPlan[0] : removed;
      c.pitted = true; c.pitState = null; c.pitArmed = false; c.pitArmLap = null; c.phys.inPit = false;
      c._outLap = c.phys.lap;                     // (BUILD 141: no tyre-wear re-call on the next lap)
      c._dryMask = (c._dryMask || 0) | dryBit(next);
      if (/^(inter|wet)$/.test(next)) c.usedWet = true;
      // (BUILD 131) the rest of the race re-planned from here, whatever the stop was for
      if (c.ai && !c.driver.player) aiPlanStops(c, null, 1.5);
      if (c.ai && c.ai.onPitExit) c.ai.onPitExit();
      if (c.driver.player) {
        const lane = c.pitLaneStart != null ? (G.simTime - c.pitLaneStart) : 0;
        showBanner('OUT — ' + c.phys.compound.toUpperCase() + 'S · PIT LANE ' + lane.toFixed(1) + 's', 2.4, '#2ecc71');
        G.pitGame = null;
      }
    }

    if (started && c.phys.crossedLine) {
      // lightweight AI lap timing (player timing lives in onPlayerLapComplete)
      if (c.practice) c.phys.tyreWearKm = 0;   // practice traffic never runs its tyres to the canvas
      if (!c.driver.player) {
        const aiLap = G.simTime - (c._lapStart || 0);
        c._lapStart = G.simTime;
        const offGrid = c._outOfGrid; c._outOfGrid = false;
        if (!offGrid && aiLap > 15 && (c.bestLap == null || aiLap < c.bestLap)) c.bestLap = aiLap;
        if (!offGrid && aiLap > 15) noteRaceLap(c, aiLap);
      }
      if (c.driver.player) {
        onPlayerLapComplete();
        updateLapPanel();
        if (G.mode === 'race') {
          if (lapsByDist(c) >= G.raceLaps || G.firstFinish) {
            // your race is over when you take the chequered flag — on the lead
            // lap, or on your next crossing once someone else has won
            c.finished = true; c.finishTime = G.simTime; c.lapsDone = lapsByDist(c); c.finishDist = c.phys.totalDist; c.phys.finished = true;
            if (!G.firstFinish) { G.firstFinish = G.simTime; G.winnerId = c.driver.id; }
            if (mandatoryStopMissed(c)) showBanner('DISQUALIFIED — NO MANDATORY PIT STOP', 3, '#ff5c5c');
            else showBanner('CHEQUERED FLAG', 3, '#ffd12e');
            G.endTimer = setTimeout(finishAndClassify, 1800);
          } else if (c.phys.lap === G.raceLaps) {
            showBanner('FINAL LAP', 2, '#ffd12e');
          }
        }
      } else if (G.mode === 'race' && (lapsByDist(c) >= G.raceLaps || G.firstFinish)) {
        c.finished = true; c.finishTime = G.simTime; c.lapsDone = lapsByDist(c); c.finishDist = c.phys.totalDist; c.phys.finished = true;
        if (!G.firstFinish) {
          G.firstFinish = G.simTime; G.winnerId = c.driver.id;
          showBanner(c.driver.id + ' WINS THE RACE', 2.5, '#ff5c5c');
        }
      }
    }
  }
  if (started && G.player && !G.player.finished) { recordCheckpoint(); updateSectors(); if (HAS_COACH) coachStep(G.player); }
  // safety: classify stragglers 45s after the winner
  // AI won: once every runner has taken the flag (or 110s), classify. If you're
  // still out there you finish on your next crossing, which triggers it anyway.
  const meOut = !G.player || G.player.finished || G.player.retired;
  if (G.mode === 'race' && G.firstFinish && !G.endTimer && meOut
      && (G.cars.every(c => c.finished || c.retired) || G.simTime - G.firstFinish > 110)) {
    G.endTimer = setTimeout(endRace, 100);
  }
  resolveCollisions();
  if (started && G.mode === 'race') {
    for (const c of G.cars) if (!c.finished && !c.retired) { recordTiming(c, G.track.length, G.simTime); projTrack(c); }
    projWetLog();
  }
  // stewards: decay contact cooldowns, monitor track limits
  for (const c of G.cars) { if (c.contactCd > 0) c.contactCd -= dt; if (c.phys.dmgCd > 0) c.phys.dmgCd -= dt; }
  checkTrackLimits(dt);
  if (HAS_REPLAY && started && G.mode === 'race' && !G.scn) recStep();
  if (G.tt && started) ttStep();
  if (G.scn && started) scnStep(dt);
}

// ---------- race replay (BUILD 154: replay.js, replayui.js) ----------
// Recording: after each physics step of a race, a snapshot if one is due. The
// recorder only ever reads the cars. Playing: the recorded poses go into the
// same car objects the race draws from, so tyres, lights, spray, rain and the
// cameras are the race's own. Nothing here touches results, points or saves.
const REC_KEY = 'outlap_replay';
let recMode = (() => { let m = null; try { m = localStorage.getItem(REC_KEY); } catch (e) {} return ['on', 'light', 'off'].includes(m) ? m : LOWQ ? 'light' : 'on'; })();
const REC = { r: null, off: false, cars: [], env: {}, sc: {}, last: null, saving: null, note: '' };
function recSetMode(m) { recMode = m; try { localStorage.setItem(REC_KEY, m); } catch (e) {} if (m === 'off') recDrop(true); }
function recDrop(all) { REC.r = null; REC.off = false; if (all) REC.last = null; }
const recSnap = (c, o) => { const p = c.phys, t = G.track, k = p.trackIdx || 0;
  // (race distance moves in steps of a track sample, 1.6 m or so: add how far past the sample the car is)
  const past = (p.x - t.px[k]) * t.tx[k] + (p.z - t.pz[k]) * t.tz[k];
  o.x = p.x; o.z = p.z; o.dist = p.totalDist + Math.max(-2, Math.min(2, past || 0)); o.h = p.heading; o.v = p.speed; o.steer = p.steer; o.thr = p.throttle; o.brk = p.brake; o.comp = p.compound; o.drs = p.drsOpen;
  o.inPit = !!c.pitState; o.stop = c.pitState === 'stopped'; o.ret = c.retired; o.fin = c.finished; o.hid = c.retired && G.simTime - (c.retireAt || 0) > 2.5; o.off = p.offTrack; o.wing = p.dmgWing;
  o.spun = Math.abs(p.speed) > 3 && t.tx[k] * Math.sin(p.heading) + t.tz[k] * Math.cos(p.heading) < -0.2; return o; };
function recStart() {
  REC.last = null; REC.note = '';
  const cars = G.cars.map(c => { const d = c.driver, o = {}; for (const k in d) if (typeof d[k] !== 'function' && typeof d[k] !== 'object') o[k] = d[k];
    return { id: d.id, code: tagOf(d.id), name: d.name, team: d.team, me: !!d.player, driver: o }; });
  REC.r = new REPLAY.Recorder({ id: 'r' + Date.now().toString(36) + Math.floor(Math.random() * 1e6).toString(36), when: Date.now(), track: G.trackDef.id, gp: G.trackDef.gp, laps: G.raceLaps, L: G.track.length,
    kind: CR.on ? 'career' : G.seasonActive ? 'season' : G.raceType === 'h2h' ? 'h2h' : 'race', season: G.seasonActive && G.seasonData ? { num: G.seasonData.num, round: G.seasonData.round + 1 } : null, cars }, REPLAY.CFG[recMode]);
  REC.cars = G.cars.map(() => ({}));
}
function recStep() {
  if (REC.off || G.endedRace) return;
  if (!REC.r) { if (recMode === 'off' || !G.cars.length) { REC.off = true; return; } try { recStart(); } catch (e) { console.warn('[replay] not recording', e); REC.off = true; return; } }
  const r = REC.r, t = G.simTime;
  for (let i = 0; i < G.cars.length; i++) { const c = G.cars[i], p = c.phys; if (p.wallHit > 0.15 && !c.retired && !c.pitState) r.event('wall', t, { a: i, v: Math.min(1, p.wallHit * Math.abs(p.speed) / 30), lap: Math.max(1, p.lap) }); }
  if (!r.due(t)) return;
  for (let i = 0; i < G.cars.length; i++) recSnap(G.cars[i], REC.cars[i]);
  const e = REC.env, sc = G.rc && G.rc.sc; e.wet = G.weather.wetness; e.rain = !!G.weather.raining; e.rc = (G.rc && G.rc.mode) || 'green'; e.sc = null;
  if (sc) { const q = sc.phys, o = e.sc = REC.sc; o.x = q.x; o.z = q.z; o.dist = q.totalDist; o.h = q.heading; o.v = q.speed; }
  r.sample(t, REC.cars, e);
}
function recContact(i, j, v) { if (REC.r) REC.r.event('contact', G.simTime, { a: i, b: j, v, lap: Math.max(1, Math.min(G.cars[i].phys.lap, G.cars[j].phys.lap)) }); }
// the race has been classified: close the recording, and save it in the background
function recFinish(cls) {
  const r = REC.r; REC.r = null; REC.off = true; if (!r) return;
  try {
    const at = new Map(G.cars.map((c, i) => [c, i])), early = !!G.projFromLap;
    cls.forEach(k => { const c = k.src._car, m = r.meta.cars[at.get(c)]; if (!m) return; m.finishTime = c.finished && c.finishTime != null && c.finishTime <= G.simTime + 0.01 ? c.finishTime : null; m.why = c.retireReason ? c.retireReason.toLowerCase() : null; });
    const rep = r.finish({ early, results: cls.map((k, i) => ({ id: k.src._car.driver.id, code: tagOf(k.src._car.driver.id), name: k.src._car.driver.name, team: k.src._car.driver.team, me: !!k.src._car.driver.player, st: k.status, text: i === 0 && k.status === 'run' ? fmtTime(k.corrected) : k.text, pen: k.pen || 0 })) });
    if (!rep) return;
    REC.last = rep; REC.note = 'saving';
    REC.saving = REPLAYUI.store.save(rep).then(s => { REC.note = s.ok ? 'saved' : s.full ? 'full' : 'unsaved'; }, () => { REC.note = 'unsaved'; }).then(() => REPLAYUI.button());
  } catch (e) { console.warn('[replay] not kept', e); REC.last = null; }
}

// ---- playing ----
const RP = { p: null, t: 0, playing: false, speed: 1, cam: 'tv', cut: true, was: null, sc: null, stands: null, stand: -1, look: null };
const RP_CAM = { chase: 0, cockpit: 1, onboard: 2, tv: 3 };
function replayOpen(rep) {
  const m = rep.meta, def = TRACKS.find(t => t.id === m.track); if (!def) return 'This circuit is no longer in the game.';
  const p = new REPLAY.Player(rep);
  RP.was = { state: G.state, mode: G.mode, trackDef: G.trackDef, simTime: G.simTime, weather: G.weather, rc: G.rc, cam: G.camMode, yellows: G.yellows, track: G.track, started: G.raceStarted, intro: G.intro };
  teardownSession();
  G.mode = 'replay'; G.trackDef = def; G.rc = { mode: 'green' }; G.yellows = []; G.intro = null; G.weather = { wetness: 0, raining: false, scenario: 'dry', forecast: 'DRY', _visWet: 0 };
  openTrack();
  if (Math.abs(G.track.length - m.L) > 3) { replayClose(); return 'This circuit has been rebuilt since this race, so the replay no longer fits it.'; }
  m.cars.forEach(c => { const d = Object.assign({}, DRIVERS.find(x => x.id === c.id) || {}, c.driver, { player: c.me });
    const mesh = buildF1Car(d.team, { helmet: c.me ? (TEAMS[d.team].accent || 0xe10600) : 0xdddddd, cockpit: c.me, driver: d }); scene.add(mesh);
    G.cars.push({ driver: d, mesh, phys: new CarPhysics(G.track), ai: null, finished: false, retired: false, pitState: null, lapTimes: [] }); });
  RP.p = p; RP.speed = 1; RP.stands = null; RP.cam = 'tv'; replayFollow(Math.max(0, m.cars.findIndex(c => c.me))); replaySeek(p.from); RP.playing = true;
  hud.classList.remove('active'); banner.style.display = 'none'; AUDIO.musicDuck(true); document.body.classList.add('replaying');
  G.state = 'replay'; lastT = performance.now();
  return null;
}
function replayClose() {
  const w = RP.was; teardownSession(); if (RP.sc) { scene.remove(RP.sc); disposeGroup(RP.sc); RP.sc = null; }
  RP.p = null; RP.playing = false; RP.was = null; document.body.classList.remove('replaying'); AUDIO.musicDuck(false); G.state = w ? w.state : 'menu';
  if (w) { G.mode = w.mode; G.trackDef = w.trackDef; G.simTime = w.simTime; G.weather = w.weather; G.rc = w.rc; G.camMode = w.cam; G.yellows = w.yellows; G.track = w.track; G.raceStarted = w.started; G.intro = w.intro; }
}
function replayFollow(k) { G.player = G.cars[k]; RP.cut = true; }
function replaySeek(t) { RP.t = Math.max(RP.p.from, Math.min(RP.p.to, t)); RP.cut = true; spray.clear(); }
function replayFrame(dt) {
  if (RP.playing) { RP.t += dt * RP.speed; if (RP.t >= RP.p.to) { RP.t = RP.p.to; RP.playing = false; } }
  const P = RP.p.seek(RP.t), n = G.track.n; G.simTime = RP.t; G.rc.mode = P.env.rc; G.weather.wetness = P.env.wet; G.weather.raining = P.env.rain;
  if (Math.abs(G.weather._visWet - P.env.wet) > 0.03 || (RP.cut && G.weather._visWet !== P.env.wet)) { G.weather._visWet = P.env.wet; applyWeatherVisuals(); }
  for (let i = 0; i < G.cars.length; i++) { const c = G.cars[i], q = P.cars[i], p = c.phys; c.view = null;
    p.x = q.x; p.z = q.z; p.heading = q.h; p.speed = q.v; p.steer = q.steer; p.throttle = q.thr; p.brake = q.brk; p.compound = q.comp; p.drsOpen = q.drs; p.inPit = q.inPit; p.offTrack = q.off; p.dmgWing = q.wing;
    p.totalDist = q.dist; p.lapDist = ((q.dist % G.track.length) + G.track.length) % G.track.length; p.trackIdx = G.track.nearest(q.x, q.z, RP.cut ? G.track.idxAtDist(p.lapDist) : p.trackIdx, RP.cut ? 60 : 40);
    c.pitState = q.stop ? 'stopped' : q.inPit ? 'entering' : null; c.retired = q.ret; c.finished = q.fin; c._inTun = false; c.mesh.visible = !q.hid;
    if (c === G.player) p._drivetrain(); }
  if (P.env.sc && !RP.sc) { RP.sc = rcScMesh(); if (RP.sc) scene.add(RP.sc); }
  if (RP.sc) { RP.sc.visible = P.env.sc; if (P.env.sc) { const k = G.track.nearest(P.sc.x, P.sc.z, G.track.idxAtDist(((P.sc.dist % G.track.length) + G.track.length) % G.track.length), 60); RP.sc.position.set(P.sc.x, G.track.surfaceY(P.sc.x, P.sc.z, k) + 0.05, P.sc.z); RP.sc.rotation.y = P.sc.h; } }
}
// Trackside cameras: one every 170 m or so, on the outside of the bend, on
// the track side of the barrier, so no tree, fence or stand can get in the way. Each holds its place, turns with the car and zooms to keep
// it the same size, and hands over when the next one is nearer.
function replayStands() {
  const t = G.track, n = Math.max(8, Math.round(t.length / 170)), out = [];
  for (let i = 0; i < n; i++) { const k = t.idxAtDist((i + 0.5) * t.length / n); let c = 0; for (let j = -25; j <= 25; j++) c += t.curv[(k + j + t.n) % t.n];
    const g = typeof pitLaneGeom === 'function' ? pitLaneGeom(t) : null, s = pitS(t, t.dist[k]), pits = g && s > -60 && s < g.total + 60, side = pits ? -g.side : c > 0 ? 1 : -1, lat = side * (t.wallOff - 0.9), a = t.posAt(k, lat);
    out.push({ x: a.x, z: a.z, y: Math.max(t.surfaceY(a.x, a.z, k), t.terrainY ? t.terrainY(a.x, a.z) : -1e9) + 3.4, d: t.dist[k] }); }
  return out;
}
// nothing but road and run-off between the two: no barrier, fence, tree or stand
function replaySees(s, p) {
  const t = G.track; for (let f = 0.15; f < 0.95; f += 0.16) { const x = p.x + (s.x - p.x) * f, z = p.z + (s.z - p.z) * f, k = t.nearest(x, z, p.trackIdx, 130); if (Math.abs(t.lateral(x, z, k)) > t.wallOff || Math.hypot(x - t.px[k], z - t.pz[k]) > t.wallOff + 1) return false; }
  return true;
}
function replayCamera(dt) {
  const cut = RP.cut; RP.cut = false; if (!cut && !RP.playing) return;      // paused: the picture holds still
  if (RP.cam !== 'track') { G.camMode = RP_CAM[RP.cam]; updateCamera(cut ? 1 : dt * (RP.playing ? Math.max(1, RP.speed) : 1)); return; }
  G.camMode = 3; if (!RP.stands) RP.stands = replayStands();
  const c = G.player, p = c.phys, L = G.track.length, gap = s => { const d = Math.abs(s.d - p.lapDist) % L; return Math.min(d, L - d); };
  // the nearest one that can see the car along the road (at a hairpin the nearest may be across the infield)
  let k = RP.stand; const keep = !cut && k >= 0 && k < RP.stands.length && gap(RP.stands[k]) < 170 && replaySees(RP.stands[k], p), better = RP.stands.map((s, i) => [gap(s), i]).sort((a, b) => a[0] - b[0]).slice(0, 5);
  if (!keep || gap(RP.stands[k]) > better[0][0] + 30) { const v = better.find(b => replaySees(RP.stands[b[1]], p)); if (v) { if (v[1] !== k) { RP.stand = k = v[1]; RP.look = null; } } else if (!keep) { RP.stand = -1; updateCamera(cut || k >= 0 ? 1 : dt); return; } }
  const s = RP.stands[k], y = c.mesh.position.y + 0.6; if (!RP.look) RP.look = new THREE.Vector3(p.x, y, p.z); else RP.look.lerp(camTmp.set(p.x, y, p.z), 1 - Math.exp(-dt * 14 * Math.max(1, RP.speed)));
  camera.position.set(s.x, s.y, s.z); camera.up.set(0, 1, 0); camera.lookAt(RP.look);
  const d = camera.position.distanceTo(RP.look); camera.fov = Math.max(7, Math.min(58, 2 * Math.atan(6.5 / d) * 180 / Math.PI)); camera.near = NEAR_DEFAULT; camera.updateProjectionMatrix();
}
if (HAS_REPLAY) REPLAYUI.init({ RP, REC, open: replayOpen, close: replayClose, follow: replayFollow, seek: replaySeek, swatch: teamSwatch, time: fmtTime, mode: () => recMode,
  show: showScreen, lowq: LOWQ, tracks: id => TRACKS.find(t => t.id === id), followed: () => G.cars.indexOf(G.player) });

// ---------- Time Trial (BUILD 155: timetrial.js, trialui.js) ----------
// A practice session, alone on the track, with fixed conditions and fresh tyres
// every lap. The lap clock, sectors, delta and track limits are the same ones
// every other mode uses; here they are only judged, kept and compared.
function ttStart(cfg) {
  leaveCareer(); G.weekend = false; G.seasonActive = false; G.mode = 'practice'; G.raceType = 'full';
  const def = TRACKS.find(t => t.id === cfg.track) || TRACKS[0], seat = DRIVERS.find(d => d.team === cfg.team) || DRIVERS[0], book = TRIALUI.book;
  G.trackDef = def; G.autopilot = false;
  G.tt = { cfg: Object.assign({}, cfg, { track: def.id, team: seat.team }), driver: Object.assign({}, seat, { player: true, name: book.name || 'You' }), judge: null, rec: null, launch: false, laps: [], by: {}, g: null, kind: null, pb: null, ref: null, refPB: null, wreck: null, endAt: null };
  startSession();
}
// the Pit button and the P key put you back at the start here
function ttLabels() {
  const on = !!G.tt, k = document.querySelector('.tc-btn[data-k="KeyP"]'), h = x => [...document.querySelectorAll('#controls-hint .kc')].find(c => c.querySelector('kbd') && c.querySelector('kbd').textContent === x), r = h('R'), p = h('P'), b = $('best-label');
  if (k) k.textContent = on ? 'Restart' : 'Pit'; if (r && r.lastChild) r.lastChild.nodeValue = on ? 'Restart lap' : 'Reset'; if (p) p.style.display = on ? 'none' : ''; if (b) b.textContent = on ? 'Session best' : 'Best';
}
const ttCond = () => TRIAL.COND[G.tt.cfg.cond] || TRIAL.COND.dry;
const ttKey = kind => Object.assign({}, G.tt.cfg, { kind });
function ttWeather() {
  const w = G.weather, c = ttCond(); Object.assign(w, { wetness: c.wet, target: c.wet, trend: 0, peak: c.wet, raining: c.rain, scenario: c.wet ? 'steady' : 'dry', arriveFrac: 1, arriveLap: 0, _wxDir: 0, _visWet: 0, _hintRain: true, _hintWet: true, _hintDry: true, hintCd: 1e9, forecast: c.name.toUpperCase() });
  setWetness(c.wet);
}
// Laps of one kind (a flying lap, or one from a standing start) have their own best, ghost and sectors
function ttUse(kind) {
  const tt = G.tt, sec = x => (x == null ? null : x / 1000), k = ttKey(kind), pb = TRIALUI.book.pb(k); tt.kind = kind;
  let o = tt.by[kind]; if (!o) { o = tt.by[kind] = { pb: null, last: null, lastCp: null }; TRIALUI.ghost(k, G.track.length).then(r => { if (!o.pb) o.pb = r; }); }
  tt.pb = pb; tt.g = o; tt.refPB = pb && pb.cp ? pb.cp.map(sec) : null; G.sectorSB = pb ? pb.best.map(sec) : [null, null, null]; G.sectorPB = [null, null, null]; ttRef();
}
function ttRef() { const tt = G.tt; tt.ref = tt.cfg.ghost === 'last' && tt.g.lastCp ? tt.g.lastCp : tt.refPB; }
// the session is ready: your bests, your ghost, and the first run
function ttBegin() { G.tt.judge = new TRIAL.Judge(G.track.length); ttRestart(true); G.state = 'driving'; }
// Back to where a run begins: on the move some way before the line, or on the grid.
// Repaired, tyres fresh and warm. Nothing is rebuilt, so it takes no time at all.
function ttRestart(first) {
  const tt = G.tt, c = G.player, p = c.phys, t = G.track, standing = tt.cfg.start === 'standing'; ttUse(standing ? 'standing' : 'flying'); tt.rec = null; tt.judge.live = false; tt.wreck = null; tt.launch = false; tt.lost = null; c.lapInvalid = false; c.limitTimer = 0; c._limitFlagged = false; c.pitState = null; c.pitArmed = false; c._outOfGrid = true;
  p.dead = false; p.dmgWing = p.dmgFloor = p.puncture = 0; p.setTyre(ttCond().tyre); p.tyreTemp = 0.75; p.inPit = false; p.steer = p.throttle = p.brake = 0;
  if (standing) { const s = gridSlot(t, 0); p.placeAt(s.x, s.z, s.angle); }
  else placeMoving(c, tt.cfg.cond === 'dry' ? 0.93 : tt.cfg.cond === 'damp' ? 0.82 : 0.72);
  beforeTheLine(c);
  G.curCheckpoints = []; G.curSectors = [null, null, null]; G.curSectorCls = [null, null, null]; G.curSec = 0; G.sectorHold = 0; G.sectorEntryTime = G.simTime; if (typeof clearSectorBars === 'function') clearSectorBars(); $('delta-time').textContent = '--'; $('delta-time').className = 't-val'; c.curLapStart = G.simTime;
  if (HAS_COACH) { COACH.spoil('moved'); COACH.lap({ outLap: true, time: 0 }); COACHUI._gh.idx = null; }
  if (standing) { G.raceStarted = false; G.countdown = { phase: 0, t: first ? 1.2 : 0.3 }; } else { G.raceStarted = true; G.countdown = null; lightsEl.style.display = 'none'; }
  // the camera is there at once, instead of flying across the circuit
  try { c.view = null; camHead = null; c.mesh.position.set(p.x, t.surfaceY(p.x, p.z, p.trackIdx) + 0.05, p.z); c.mesh.rotation.y = p.heading; updateCamera(1); } catch (e) {}
  if (first) showBanner(standing ? 'STANDING START — THE CLOCK STARTS WITH THE LIGHTS' : 'ROLLING START — THE CLOCK STARTS AT THE LINE', 3);
  TRIALUI.lost(null); TRIALUI.hud(tt); updateLapPanel();
}
function placeMoving(c, pace) { const t = G.track, p = c.phys, k = ttRunUp(), a = t.posAt(k, t._raceLine ? t._raceLine[k] : 0); p.placeAt(a.x, a.z, Math.atan2(t.tx[k], t.tz[k])); p.trackIdx = k; p._syncProgress(true); p.speed = rcRefProfile(t)[k] * pace; p.gearN = 8; p._drivetrain(); }
function beforeTheLine(c) { const p = c.phys; p.totalDist = p.lapDist - G.track.length; p._lastCrossDist = -1e9; p._backPending = 0; p.lap = 0; p.crossedLine = false; if (c._prev) { c._prev.x = p.x; c._prev.z = p.z; c._prev.h = p.heading; } }
// where a rolling run begins: a straight bit of road 350 to 950 m before the line
function ttRunUp() {
  const t = G.track; if (t._ttRun != null) return t._ttRun; let best = t.idxAtDist(t.length - 600), score = 1e9;
  for (let d = 350; d <= 950; d += 20) { let c = 0; for (let x = -20; x <= 130; x += 10) c = Math.max(c, Math.abs(t.curv[t.idxAtDist(t.length - d + x)])); const s = c * 1000 + Math.abs(d - 550) / 400; if (s < score) { score = s; best = t.idxAtDist(t.length - d); } }
  return (t._ttRun = best);
}
function ttLights() { const tt = G.tt, c = G.player; c._outOfGrid = false; c.curLapStart = 0; tt.launch = true; G.sectorEntryTime = 0; tt.judge.reset(c.phys.lapDist - G.track.length); ttRecord(); }
function ttRecord() { G.tt.rec = new REPLAY.Recorder({ id: 'x', when: 0, track: G.trackDef.id, gp: G.trackDef.gp, L: G.track.length, laps: 1, cars: [{ id: 'me', code: 'ME', name: G.tt.driver.name, team: G.tt.cfg.team, me: true }] }, { hz: 20, maxBytes: 1e6 }); G.tt.snap = [{}]; }
function ttStep() {
  const tt = G.tt, c = G.player, p = c.phys, t = G.track, now = G.simTime; p.tyreWearKm = 0;
  if (tt.endAt != null && now >= tt.endAt) { ttEnd(); return; }
  if (p.dead) { if (tt.wreck == null) { tt.wreck = now; showBanner('CRASH — BACK TO THE START', 1.6, '#ff8a85'); } else if (now - tt.wreck > 1.6) { if (!tt.endAt) ttRestart(); return; } }
  if (c._outOfGrid) return;
  const off = Math.abs(t.lateral(p.x, p.z, p.trackIdx)) > t.width / 2 + 1.9;
  const why = tt.judge.step({ s: p.lapDist, x: p.x, z: p.z, off, limits: c._limitFlagged, pit: !!c.pitState, dead: p.dead, auto: G.autopilot });
  if (why) { tt.lost = why; c.lapInvalid = true; TRIALUI.lost(why); showBanner('LAP INVALID — ' + TRIAL.REASONS[why].toUpperCase(), 2.4, '#ff8a85'); }
  const at = now - c.curLapStart; if (tt.rec && tt.rec.due(at)) { recSnap(c, tt.snap[0]); tt.rec.sample(at, tt.snap, { wet: G.weather.wetness, rc: 'green' }); }
}
// over the line: is it a lap?
function ttClose() { const r = G.tt.judge.close(); if (!r.ok) { G.player.lapInvalid = true; G.tt.lost = G.tt.lost || r.why; } }
function ttLap(time, outLap, invalid) {
  const tt = G.tt, c = G.player, book = TRIALUI.book;
  if (!outLap && time > 15) {
    const k = ttKey(tt.kind), a = playerAssists(), T = window.OUTLAP_TOUCH_INPUT, P = window.OUTLAP_PAD, sectors = G.curSectors.slice(), cp = G.curCheckpoints.slice(), was = book.pb(k);
    const lap = { no: tt.laps.length + 1, time, sectors, ok: !invalid, why: invalid ? tt.lost || 'limits' : null, kind: tt.kind, vs: was ? time - was.ms / 1000 : null };
    if (!invalid) {
      let rep = null; if (tt.rec) { recSnap(c, tt.snap[0]); tt.snap[0].dist = G.track.length; tt.rec.sample(time, tt.snap, {}); rep = tt.rec.finish({}); }
      const r = lap.res = book.submit({ track: tt.cfg.track, len: G.track.length, team: tt.cfg.team, cond: tt.cfg.cond, kind: tt.kind, tyre: c.phys.compound, aids: [a.abs && 'ABS', a.steer && 'steering', G.assists.brakeAssist && 'braking', G.assists.line !== 'off' && 'line'].filter(Boolean).join(', '), input: T && T.active ? 'touch' : P && P.active ? 'pad' : 'keyboard', name: book.name, time, sectors, cp, at: Date.now(), build: TRIALUI.build });
      if (r && r.pb) { tt.g.pb = rep; if (rep) TRIALUI.saveGhost(k, rep, time); }
      tt.g.last = rep; tt.g.lastCp = cp;
      if (r) showBanner(r.pb ? 'PERSONAL BEST  ' + fmtTime(time) + (r.gain != null ? '  (−' + r.gain.toFixed(3) + ')' : '') : fmtTime(time) + '  (+' + lap.vs.toFixed(3) + ')', 2.8, r.pb ? '#a640ff' : '#dfe8ff');
    }
    tt.laps.push(lap); const d = $('delta-time'); d.textContent = lap.vs == null ? '--' : (lap.vs >= 0 ? '+' : '') + lap.vs.toFixed(3); d.className = 't-val ' + TRIAL.deltaClass(lap.vs);
    if (tt.cfg.laps && tt.laps.length >= tt.cfg.laps && tt.endAt == null) tt.endAt = G.simTime + 1.5;
  }
  const s0 = G.sectorPB; ttUse('flying'); if (tt.laps.length) G.sectorPB = s0;      // (from here on every lap is a flying one)
  tt.lost = null; tt.judge.reset(0); ttRecord(); TRIALUI.lost(null); TRIALUI.hud(tt); updateLapPanel();
}
// the recorded lap you're racing, at this moment of yours; null = nothing to show
function ttGhost(at) {
  const tt = G.tt, c = G.player; if (!tt || tt.cfg.ghost === 'off' || c._outOfGrid || !G.raceStarted || at < 0) return null;
  const rep = tt.cfg.ghost === 'last' ? tt.g.last || tt.g.pb : tt.g.pb; if (!rep) return null;
  if (rep !== tt._gr) { tt._gr = rep; tt._gp = new REPLAY.Player(rep); COACHUI._gh.idx = null; }
  if (at > tt._gp.to) return null; return tt._gp.seek(at).cars[0];
}
function ttGhostNext() { const tt = G.tt, o = ['pb', 'last', 'off']; tt.cfg.ghost = o[(o.indexOf(tt.cfg.ghost) + 1) % 3]; ttRef(); TRIALUI.book.settings({ ghost: tt.cfg.ghost }); TRIALUI.hud(tt); showBanner({ pb: 'GHOST: PERSONAL BEST', last: 'GHOST: LAST LAP', off: 'GHOST OFF' }[tt.cfg.ghost], 1.4, '#6fa0ff'); }
function ttEnd() {
  const tt = G.tt; if (!tt) return; G.state = 'results'; G.raceStarted = false; hud.classList.remove('active'); banner.style.display = 'none'; lightsEl.style.display = 'none'; G.countdown = null; AUDIO.musicDuck(false); document.body.classList.remove('tt');
  TRIALUI.results(tt); showScreen('trial'); screens.trial.scrollTop = 0;
}
if (HAS_TRIAL) {
  screens.trial = $('screen-trial'); $('btn-tt-again').addEventListener('click', () => { togglePause(); ttRestart(); }); $('btn-tt-end').addEventListener('click', () => { G.state = 'driving'; ttEnd(); });
  TRIALUI.init({ start: ttStart, again: () => ttStart(G.tt.cfg), menu: backToMenu, show: showScreen, coach: () => openCoach('trial'), time: fmtTime, swatch: teamSwatch, tracks: TRACKS, teams: TEAMS, team: () => playerDriver().team, name: () => (CM && CM.state && CM.state.profile && CM.state.profile.name) || '', laps: () => COACH.laps.length });
}

// ---------- Scenarios (BUILD 156: scenarios.js, scenarioui.js) ----------
// A scenario is a normal race (or a few laps alone) whose starting situation
// comes from a definition instead of a grid and a dice roll. The cars, AI,
// tyres, weather, safety car, pit stops and stewards are the race's own. Here:
// setting that situation up, and telling the objectives what has happened.
function scnStart(id) {
  const def = SCEN.get(id), tr = def && TRACKS.find(t => t.id === def.track); if (!tr) return;
  leaveCareer(); G.tt = null; G.weekend = false; G.seasonActive = false; G.raceType = 'full'; G.gpGrid = null; G.autopilot = false;
  const was = G.scn ? G.scn.was : playerDriver().id, race = def.start.kind !== 'laps';
  G.trackDef = tr; G.mode = race ? 'race' : 'practice'; G.scn = { def, race, was, f: null, hold: 0 }; setPlayerDriver(def.seat, true); startSession();
}
// leaving: your own driver back in the seat
function scnDrop() { const s = G.scn; if (!s) return; G.scn = null; document.body.classList.remove('scn'); setPlayerDriver(s.was, true); }
function scnCtx(def, start) { return { start, pct: aiGapPct(Object.assign({}, driverById(def.seat), { player: true })), name: id => (driverById(id) || { name: id }).name }; }
function scnWeather(def) {
  const x = SCEN.WEATHER[def.weather], w = G.weather;
  Object.assign(w, { wetness: x.wet, target: x.wet, trend: 0, peak: x.peak || 0, raining: !!x.rain, scenario: x.peak ? 'incoming' : x.wet ? 'steady' : 'dry', arriveFrac: x.arrive || 1, arriveLap: x.peak ? Math.max(1, Math.round(x.arrive * G.raceLaps)) : 0, _wxDir: 0, _visWet: 0, _hintRain: false, _hintWet: false, _hintDry: false, hintCd: 0 });
  w.forecast = forecastText(); setWetness(w.wetness);
}
// how much of a tyre is used (0 new, 1 finished), as the distance that takes
const scnWear = ([comp, used]) => { const cw = COMPOUNDS[comp]; return /^(inter|wet)$/.test(comp) ? 0 : Math.max(0, used || 0) * (cw.grip - 0.90) / cw.wearPerKm; };
const scnTyre = p => { const cw = COMPOUNDS[p.compound]; p.tyreMul = Math.max(0.90, cw.grip - cw.wearPerKm * p.tyreWearKm); };      // (the tyre gauge reads this before the first metre)
// the last two minutes of driving up to here, so the gaps on the tower are right from the start
function scnTimes(c, now, sc) {
  const t = G.track, L = t.length, prof = rcRefProfile(t), D = c.phys.totalDist; let d = D, at = now; c._td = []; c._tdMax = Math.floor((D + TIMING_OFF) / TIMING_STEP); c._pd = D; c._pt = now; c._tNow = now;
  for (let i = c._tdMax; i >= 0 && now - at < 120; i--) { const x = i * TIMING_STEP - TIMING_OFF; at -= (d - x) / Math.max(12, prof[t.idxAtDist((((d + x) / 2 % L) + L) % L)] * (sc ? RC_SC_PACE : 0.93)); d = x; c._td[i] = at; }
}
// where you are `sec` seconds up (+) or down (−) the road from race distance D
function scnAlong(D, sec) {
  const t = G.track, L = t.length, prof = rcRefProfile(t), s = sec < 0 ? -1 : 1; let d = D, left = Math.abs(sec);
  while (left > 0) { const v = Math.max(14, prof[t.idxAtDist(((d % L) + L) % L)] * 0.93), st = Math.min(4, left * v); d += s * st; left -= st / v; if (st < 4) break; } return d;
}
function scnRace() {
  const S = G.scn, def = S.def, st = def.start, t = G.track, L = t.length, wet = SCEN.WEATHER[def.weather].wet;
  // (a scenario decides what happens, so nobody's engine fails by chance)
  G.raceLaps = def.laps; G.incidents = 'off'; setTyreWearScale(tyreWearScaleFor(def.laps)); scnWeather(def);
  const pace = d => carPace(d, def.track, wet) + 0.105 * (d.skill - 0.93), rows = SCEN.field(def, DRIVERS.slice().sort((a, b) => pace(b) - pace(a)).map(d => d.id)), other = c => ['medium', 'hard', 'soft'].find(x => x !== c);
  if (st.kind === 'grid') {
    rows.forEach((r, i) => { const d = driverById(r.id), car = makeCar(d, t), slot = gridSlot(t, i), p = car.phys; p.placeAt(slot.x, slot.z, slot.angle); p.lap = 0; p.totalDist = -(L - t.dist[slot.idx]); p.setTyre(r.tyre[0]); p.tyreWearKm = scnWear(r.tyre); car.pitCompound = other(r.tyre[0]); car._dryMask = dryBit(r.tyre[0]); scnTyre(p); G.cars.push(car); if (d.player) G.player = car; });
    setupRival(); G.countdown = { phase: 0, t: 1.6 }; G.state = 'driving';
  } else {
    // mid-race: the same rebuild that brings back a saved race
    const sc = st.kind === 'sc', prof = rcRefProfile(t), off = SCEN.offsets(rows), me = rows.findIndex(r => r.me), now = Math.round((st.lap - 1) * L / (0.9 * prof.reduce((a, v) => a + v, 0) / prof.length));
    const g = pitLaneGeom(t), lead = sc ? (st.lap - 1) * L + g.entryStart - (st.before || 900) : 0, D0 = (st.lap - 1) * L + (st.at || 0), stops = def.laps > 20;
    const cars = rows.map((r, i) => {
      const D = sc ? lead - 24 - i * (RC_SC_GAP + 3) : i === me ? D0 : scnAlong(D0, off[i]), ld = ((D % L) + L) % L, k = t.idxAtDist(ld), edge = t.width / 2 - 2.4, a = t.posAt(k, t._raceLine ? Math.max(-edge, Math.min(edge, t._raceLine[k])) : 0), c = r.tyre[0], stopped = !stops || (!r.me && !r.stops);
      return { id: r.id, x: a.x, z: a.z, heading: Math.atan2(t.tx[k], t.tz[k]), speed: sc ? Math.max(12, prof[k] * RC_SC_PACE) : prof[k] * 0.92, lap: Math.floor(D / L) + 1, totalDist: D, compound: c, wear: scnWear(r.tyre), temp: 0.75, finished: false, finishTime: null, bestLap: null,
        pitted: stops && stopped, pitted2: stops && stopped, pitPlan: r.me && stops ? [other(c)] : null, pitCompound: other(c), pitLaps: r.me ? null : r.stops ? [r.stops] : [], dryMask: stops && stopped ? 7 : dryBit(c), limitStrikes: 0, collCount: 0, lapStart: now, curLapStart: now };
    });
    restoreRace({ raceLaps: def.laps, simTime: now, cars, incidents: 'off', penalties: {}, rc: sc ? { mode: 'scIn', timer: 0, t: 0, scInT: 0, wasSC: true, scCount: 1, bunched: true, bunchMsg: true, unlapMsg: true, unlapDone: true, sc: { d: lead } } : null });
    banner.style.display = 'none'; G.cars.forEach(c => { const p = c.phys; c._outOfGrid = true; p.throttle = sc ? 0.3 : 1; p.gearN = sc ? 4 : 8; p._drivetrain(); scnTyre(p); scnTimes(c, now, sc); }); S.hold = 3.4;
  }
  scnBegin();
}
function scnLaps() {
  const S = G.scn, c = G.player; c.phys.setTyre(S.def.start.tyre[0]); c.phys.tyreTemp = 0.75; placeMoving(c, 0.93); beforeTheLine(c);
  S.judge = new TRIAL.Judge(G.track.length); S.hold = 3.4; G.raceStarted = true; G.state = 'driving'; scnBegin();
}
function scnBegin() {
  const S = G.scn, c = G.player, pos = S.race ? liveOrder().indexOf(c) + 1 : 1; G.__pitEv = [];
  S.t0 = G.simTime; S.lap0 = lapsByDist(c); S.end = null; S.T = 0; S.mem = { off: 0, spun: false, pit: false, wear: 0 };
  S.f = { t: 0, start: pos, pos, of: G.cars.length, order: [], lap: c.phys.lap, done: 0, offs: 0, spins: 0, hits: 0, pens: 0, stops: [], times: [], out: null, status: null };
  S.run = new SCEN.Run(S.def, scnCtx(S.def, pos)); try { c.view = null; camHead = null; c.mesh.position.set(c.phys.x, G.track.surfaceY(c.phys.x, c.phys.z, c.phys.trackIdx) + 0.05, c.phys.z); c.mesh.rotation.y = c.phys.heading; updateCamera(1); } catch (e) {}
  scnFacts(); S.run.step(S.f); SCENUI.hud(S.run, true);
}
function scnHold(dt) {
  const S = G.scn, a = Math.ceil(S.hold); S.hold -= dt; const b = Math.ceil(S.hold);
  if (S.hold <= 0) { banner.style.display = 'none'; AUDIO.beep(880, 0.4, 0.14); showBanner(G.rc && G.rc.sc ? 'SAFETY CAR IN THIS LAP' : 'GO', 1.2, '#2ecc71', true); } else if (b !== a || S.said !== b) { S.said = b; if (b <= 3) { AUDIO.beep(440, 0.15, 0.12); showBanner(String(b), 1.5, '#fff', true); } }
}
// what has happened so far, for the objectives
function scnFacts() {
  const S = G.scn, f = S.f, c = G.player, o = S.race ? liveOrder() : [c]; f.t = G.simTime - S.t0; f.order = o.map(x => x.driver.id); f.pos = o.indexOf(c) + 1; f.lap = c.phys.lap; f.done = S.race ? Math.max(0, lapsByDist(c) - S.lap0) : f.times.length;
  f.pens = (G.penalties[c.driver.id] || 0) + (c.driveThrough || c.driveThroughServed ? 20 : 0); f.out = c.retired || c.phys.dead ? c.retireReason || 'Crashed out' : null;
}
function scnStep(dt) {
  const S = G.scn, c = G.player, p = c.phys, t = G.track, f = S.f, m = S.mem; if (S.run.over) return;
  if (S.judge && !c._outOfGrid) { const why = S.judge.step({ s: p.lapDist, x: p.x, z: p.z, off: Math.abs(t.lateral(p.x, p.z, p.trackIdx)) > t.width / 2 + 1.9, limits: c._limitFlagged, pit: !!c.pitState, dead: p.dead, auto: false }); if (why) { c.lapInvalid = true; showBanner('LAP INVALID — ' + TRIAL.REASONS[why].toUpperCase(), 2.4, '#ff8a85'); } }
  if (!c.finished && !c.retired) {
    // all four wheels off the road for a quarter of a second = one trip off it
    const away = !c.pitState && !pitApproachTarget(c) && Math.abs(t.lateral(p.x, p.z, p.trackIdx)) > t.width / 2 + 1.9; m.off = away ? m.off + dt : Math.min(0, m.off - dt); if (away && m.off >= 0.25 && !m.gone) { m.gone = true; f.offs++; } if (!away && m.off < -0.5) m.gone = false; if (away && m.off < 0) m.off = 0;
    // pointing the wrong way while still moving = a spin, until it's straight again
    const dir = t.tx[p.trackIdx] * Math.sin(p.heading) + t.tz[p.trackIdx] * Math.cos(p.heading); if (!m.spun && Math.abs(p.speed) > 3 && dir < -0.2) { m.spun = true; f.spins++; } else if (m.spun && dir > 0.7) m.spun = false;
    if (c.pitState) { if (!m.pit) { m.pit = true; m.wear = p.tyreWearKm; } } else if (m.pit) { m.pit = false; if (p.tyreWearKm < m.wear + 0.01 && p.tyreWearKm < 1) { f.stops.push({ tyre: p.compound, lap: p.lap }); S.T = 0; } }
  }
  S.T -= dt; if (S.T <= 0 || c.finished) {
    S.T = 0.1; if (!c.finished) scnFacts(); const was = S.run.state, now = S.run.step(f); SCENUI.hud(S.run);
    if (now === 'lost' && was !== 'lost') showBanner('OBJECTIVE FAILED', 2.4, '#ff8a85', true);
    if (S.end == null && !c.finished && !c.retired && (S.run.settled || (!S.race && (p.dead || f.times.length >= S.def.laps)))) { S.end = G.simTime + (p.dead ? 1.6 : 2.4); if (now === 'won') showBanner('OBJECTIVE COMPLETE', 2.2, '#2ecc71', true); }
  }
  if (S.end != null && G.simTime >= S.end && !c.finished) scnEnd(null);
}
function scnLap(time, outLap, invalid) {
  const S = G.scn; if (S.judge) S.judge.reset(0); if (!outLap && time > 15) { S.f.times.push({ n: S.f.times.length + 1, time, ok: !invalid && !S.run.over }); S.T = 0; }
}
// over: classified at the flag (cls), or decided before it
function scnEnd(cls) {
  const S = G.scn, c = G.player; if (!S || S.run.over) return; if (G.endTimer) { clearTimeout(G.endTimer); G.endTimer = null; } G.endedRace = true;
  scnFacts(); const f = S.f; if (cls) { const k = cls.findIndex(r => r.src._car === c); f.pos = k + 1; f.order = cls.map(r => r.src._car.driver.id); f.status = cls[k].status === 'run' ? 'run' : cls[k].status === 'dsq' ? 'dsq' : 'dnf'; f.done = Math.max(0, (cls[k].laps || 0) - S.lap0); if (c.finished) f.t = c.finishTime - S.t0; } else { f.status = c.phys.dead ? 'dnf' : 'run'; f.early = true; }
  const res = S.run.finish(f); res.gap = cls && cls[0].src._car !== c && f.status === 'run' ? cls.find(r => r.src._car === c).text : null; res.saved = SCENUI.store.submit(res, { at: Date.now(), ai: diffText(G.difficulty) });
  G.state = 'results'; G.raceStarted = false; hud.classList.remove('active'); banner.style.display = 'none'; lightsEl.style.display = 'none'; G.countdown = null; AUDIO.musicDuck(false); SCENUI.results(res); showScreen('scen'); screens.scen.scrollTop = 0;
}
// back to the list from a race: stop it, keep nothing of the attempt
function scnQuit() { const id = G.scn && G.scn.def.id; backToMenu(); SCENUI.open(id); }
if (HAS_SCEN) {
  screens.scen = $('screen-scen'); $('btn-scn-quit').addEventListener('click', scnQuit);
  SCENUI.init({ start: scnStart, menu: backToMenu, leave: () => { if (G.scn) backToMenu(); }, show: showScreen, coach: () => openCoach('scen'), laps: () => COACH.laps.length, time: fmtTime, swatch: teamSwatch, tracks: TRACKS, teams: TEAMS, driver: id => DRIVERS.find(d => d.id === id), ai: () => diffText(racePrefs.difficulty),
    // your AI strength as a lap-time gap on that circuit, for target laps
    ctx: def => { const a = G.trackDef, b = G.difficulty; G.trackDef = TRACKS.find(t => t.id === def.track); G.difficulty = racePrefs.difficulty; const c = scnCtx(def, def.start.pos || 1); G.trackDef = a; G.difficulty = b; return c; } });
}

// keep simulation alive when tab is hidden (rendering stays paused)
let bgLast = performance.now();
setInterval(() => {
  const now = performance.now();
  if (document.hidden && G.state === 'driving') {
    let el = Math.min(2, (now - bgLast) / 1000);
    while (el > 0) { stepSim(FIXED); el -= FIXED; }
    lastT = now;
  }
  bgLast = now;
}, 100);

window.__G = G; // debug handle
G.__scene = scene;   // (race control adds the safety car to it)
// race control (racecontrol.js) lives outside this closure: its way in
G.__hooks = { showBanner, stewardMsg, radio, addPenalty, armPit, aiCompoundFor, say: (id, t) => radioCall(id, null, t), call: HAS_ENG ? radioCall : null };
requestAnimationFrame(frame);
$('loading-note').textContent = 'Ready — select a mode   ·   BUILD 156' + (window.OUTLAP_BETA ? '   ·   ' + window.OUTLAP_BETA + ' BETA' : '');
window.OUTLAP_READY = true;      // (index.html shows a message if this line is never reached)
})();
