// ============================================================
// AI driver controller — pure-pursuit steering + curvature-
// based speed planning, simple overtaking offsets.
// ============================================================

// Steering controller tunables (BUILD 107): curvature feed-forward from the
// racing line + pure-pursuit feedback at a short look-ahead.
let AI_CTRL = { look: 0.22, lookMin: 6, lookMax: 30, gain: 3.0, preview: 0.10, ffOff: 0, warn: 0.9, brakePreview: 0.25, traffic: 1, sep: 3.9, guardRate: 6 };
// The car's limit relative to the planner's model, per circuit (BUILD 107).
// skill = 1 drives exactly at these: the corner speed the tyres hold and the
// braking the car (with ABS, like yours) can deliver. The physics would let a
// car carry ~4-6% more into a corner by overdriving and letting the steering
// assist scrub the excess — the AI deliberately doesn't (in traffic it made
// cars slide into each other, and it isn't how a real driver takes a corner).
// Hairpin-heavy circuits leave less room (calibrated offline: lineopt/calib.sh).
// BUILD 110: where each circuit's REAL limit is, found by pushing one car
// harder and harder in clean air until it first left the road (harness
// lineopt/sweep.sh + rsweep.sh: three cars of different grip, dry and full
// wet, all had to stay clean), less a 2% margin. The planner's own
// grip model is cautious — a driver who leans on the tyres (as you do) is
// 3-10% a lap quicker — so this is a multiplier on it: [dry, wet].
const AI_EDGE = {"abudhabi":[1.117,1.039],"australia":[1.2,1.129],"austria":[1.117,1.117],"azerbaijan":[1.156,1.078],"bahrain":[1.2,1.11],"belgium":[1.121,0.997],"brazil":[1.162,1.156],"britain":[1.078,1.078],"canada":[1.078,1.078],"china":[1.078,0.997],"hungary":[1.2,1.078],"italy":[1.039,1.035],"japan":[1.035,1.073],"madrid":[1.176,1.078],"mexico":[1.162,1.078],"miami":[1.064,1.121],"monaco":[1.0,0.96],"netherlands":[1.039,1.078],"qatar":[1.117,1.039],"saudi":[1.156,1.078],"singapore":[1.2,1.156],"spain":[1.12,1.117],"usa":[1.039,1.035],"vegas":[1.176,1.11]};
// racing close (a car within ~1 s ahead, alongside or right behind) a driver
// leaves some of that margin back — full attack in clean air only
let AI_TRAFFIC_KEEP = 0.5;
let AI_GRIP_LO = 0.70;
// in a wet RACE (traffic, spray, cold tyres after a stop) only part of the
// clean-air wet margin is safe to use
let AI_WET_EDGE_KEEP = 0.5;
function aiLimitFor(id, wet, traffic, carGrip) {
  const e = AI_EDGE[id] || [1.08, 1.06];
  const k = Math.max(0, Math.min(1, (wet || 0) / 0.85));
  const wk = AI_CTRL.wetEdgeKeep != null ? AI_CTRL.wetEdgeKeep : AI_WET_EDGE_KEEP;
  let c = e[0] + (1 + (e[1] - 1) * wk - e[0]) * k;
  if (traffic) c = 1 + (c - 1) * AI_TRAFFIC_KEEP;
  // the margin found above is for a car with real grip: one far down on the
  // field's (a weak car in the rain, cold or worn tyres, damage) has less to
  // lean on, and leaning on it the same put it off the road lap after lap
  if (carGrip != null) c = 1 + (c - 1) * Math.max(0, Math.min(1, (carGrip - AI_GRIP_LO) / (0.95 - AI_GRIP_LO)));
  return { corner: c, brake: 1 + 0.8 * (c - 1) };
}
// ---- racing character (BUILD 123) ----
// Each driver's aggression, 0.3..0.95: how often they throw a late-braking
// lunge, how deep, how hard they come back after being passed. Fixed per
// driver (a hash of the id), so the same names race the same way every time.
function aiAggr(driver) {
  if (!driver) return 0.6;
  if (typeof aiPersonality === 'function') return 0.3 + 0.65 * aiPersonality(driver).aggression;
  if (driver._aggr != null) return driver._aggr;
  let h = 2166136261;
  const id = String(driver.id || driver.name || '');
  for (let i = 0; i < id.length; i++) { h ^= id.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
  return (driver._aggr = 0.3 + 0.65 * ((h % 1000) / 999));
}
// What a fight with `other` is worth to `me` (0..1), from main.js: the title
// and championship neighbours, the lead / podium / last point, teammates, the
// closing laps. 0 where the game doesn't provide it (headless tools).
function aiStakes(me, other) {
  if (!other || AI_CTRL.noStakes || typeof AI_STAKES !== 'function') return 0;
  try { return AI_STAKES(me, other) || 0; } catch (e) { return 0; }
}
// Difficulty -> driving skill (BUILD 107). s = 0 is a beginner, 1 the best
// driver the car allows. Everything is HOW the car is driven; nothing changes
// the car itself.
// ---- difficulty, circuit by circuit (BUILD 138) ----
// How much lap time a driver level s costs on each circuit: gap% to the
// s = 1 lap = a·x + b·x² + c·x³, x = 1 - s. Measured on every circuit with
// three cars (harness: tools/laptimer.js, curvefit2.js). The same s costs
// ~5% at Barcelona but ~9% at Monaco — fast, flat-out corners don't punish
// a cautious driver — so a slider setting meant a different gap on every
// track. Now the slider sets the GAP and each circuit finds its own s.
const AI_LEVEL_CURVE = {"australia":[7.003,-0.273,-0.078],"china":[5.157,1.651,-0.096],"japan":[5.18,1.539,-0.256],"bahrain":[6.882,-2.266,1.028],"saudi":[5.101,0.622,-0.08],"miami":[6.076,1.032,-0.217],"canada":[5.577,1.021,-0.095],"monaco":[8.541,1.26,-0.421],"spain":[2.783,3.049,-0.707],"austria":[5.523,0.016,0.119],"britain":[9.062,0.749,-0.445],"belgium":[5.32,1.974,-0.567],"hungary":[8.028,-0.715,0.502],"netherlands":[6.171,1.628,-0.295],"italy":[4.944,1.712,-0.542],"madrid":[6.896,-0.389,0.361],"azerbaijan":[6.742,1.714,-0.625],"singapore":[7.406,-0.315,0.222],"usa":[5.162,4.396,-1.505],"mexico":[6.63,-0.392,0.331],"brazil":[5.678,-0.169,0.143],"vegas":[5.012,0.241,0.167],"qatar":[7.021,0.614,-0.105],"abudhabi":[4.339,2.042,-0.566]};
// Share of a lap (%) spent in long, fast corners (over ~145 km/h, near the
// limit, for more than 1.2 s at a time). Holding a car on the limit through
// those is far harder for a person on keys or a screen than braking into a
// hairpin, so the AI leaves a little more on the table there (below).
const AI_FLOW = {"australia":3.6,"bahrain":1.8,"japan":14.3,"china":10.7,"canada":0,"monaco":2,"saudi":5.7,"miami":6.8,"spain":19.1,"austria":8.4,"britain":7.3,"belgium":6.6,"hungary":13.7,"netherlands":6.8,"italy":5.4,"madrid":10.7,"singapore":3.2,"azerbaijan":1.4,"mexico":0,"brazil":3.9,"usa":4.1,"vegas":7,"qatar":20.6,"abudhabi":8.5};
let AI_FLOW_RATE = 0.12, AI_FLOW_MAX = 2.0;
// extra lap-time gap (%) the AI gives a human on this circuit
function aiFlowAllowance(id) {
  const f = AI_FLOW[id];
  return f == null ? 0 : Math.min(AI_FLOW_MAX, AI_FLOW_RATE * Math.max(0, f - 4));
}
// the driver level s that runs `gap`% off the s = 1 lap on this circuit
function aiLevelForGap(id, gap) {
  const k = AI_LEVEL_CURVE[id] || [6.0, 0.8, -0.1];
  const f = x => k[0] * x + k[1] * x * x + k[2] * x * x * x;
  const X0 = -0.03, X1 = 1.8;                    // s 1.03 .. -0.8
  if (gap <= f(X0)) return 1 - X0;
  if (gap >= f(X1)) return 1 - X1;
  let lo = X0, hi = X1;
  for (let i = 0; i < 40; i++) { const m = (lo + hi) / 2; if (f(m) < gap) lo = m; else hi = m; }
  return 1 - (lo + hi) / 2;
}
// sNom (BUILD 138): the slider's own level, the same on every circuit —
// mistakes follow it, not the circuit's calibrated pace level (which runs
// low at Barcelona or Qatar: a driver set slower there, not a sloppier one)
function aiSkillFromLevel(s, sNom) {
  // (BUILD 110: up to 1.03 — the very best at the top setting carry a touch
  // more than the measured edge: "slightly beyond" a perfect lap)
  // (BUILD 138: down to -0.8 — on circuits where corner commitment costs
  // little, e.g. Barcelona's flat-out sweepers, the bottom of the slider
  // needs more room to reach its gap. Line, consistency and mistakes stop
  // at the s = 0 values: a slow driver, not a wild one.)
  const sc = Math.max(-0.8, Math.min(1.03, s)), s1 = Math.max(0, Math.min(1, sc));
  return {
    corner: 0.90 + 0.10 * sc,         // share of the corner limit carried
    brake: 0.84 + 0.16 * sc,          // how deep into the braking zone
    exit: 0.90 + 0.10 * sc,           // how early/hard back on the power
    line: 0.80 + 0.20 * s1,           // how much of the road the line uses
    sigma: 0.002 + 0.010 * (1 - s1),  // lap-to-lap inconsistency
    mistake: (m => 0.03 * (1 - m) * (1 - m))(sNom != null ? Math.max(0, Math.min(1, sNom)) : s1),   // chance per braking zone of misjudging it
  };
}
// extra fraction of planned pace the AI gives up per unit of wetness
let AI_WET_CAUTION = 0.05;   // BUILD 110: was 0.16 — a flat 16% corner-speed handicap in the rain (6-8% a lap)
// fraction of the pace optimism removed in slow corners (tuned by gauntlet)
let SLOW_CUT = 0.0;

function aiLineSpeeds(track, rl, grip) {
  const N = track.n; grip = grip || 1;
    // 4. Corner speeds from the curvature of THAT path. Taking a corner wide
  //    -> apex -> wide straightens it, so the usable radius is larger and
  //    the limit speed genuinely higher.
  const px = new Float64Array(N), pz = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    px[i] = track.px[i] + track.nx[i]*rl[i];
    pz[i] = track.pz[i] + track.nz[i]*rl[i];
  }
  const curv = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    const a = (i-3+N)%N, b = (i+3)%N;
    const x1 = px[a], z1 = pz[a], x2 = px[i], z2 = pz[i], x3 = px[b], z3 = pz[b];
    // curvature through three points = 4*area / (product of side lengths)
    const area2 = (x2-x1)*(z3-z1) - (z2-z1)*(x3-x1);
    const d1 = Math.hypot(x2-x1, z2-z1), d2 = Math.hypot(x3-x2, z3-z2), d3 = Math.hypot(x3-x1, z3-z1);
    curv[i] = (d1*d2*d3 > 1e-6) ? Math.abs(2*area2 / (d1*d2*d3)) : 0;
  }
  // light smoothing so a noisy sample can't spike the plan
  const cSm = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    let sum = 0;
    for (let o = -4; o <= 4; o++) sum += curv[(i+o+N)%N];
    cSm[i] = sum / 9;
  }
  // Must mirror physics.js exactly: latMax = min(53, 17.6 + 0.0104 v²).
  // Solve v² · c = latMax(v) for v — the speed where the corner demands
  // precisely the grip available. Done by bisection because latMax itself
  // depends on v. If these constants drift from the physics the AI plans
  // corner speeds the car cannot actually hold, and scrubs all the way round.
  const adf = track.aeroDf || 1;
  const LAT_CAP = 53 * adf, LAT_MECH = 17.6, LAT_AERO = 0.0104 * adf;
  const cs = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const c = cSm[i];
    if (c < 1e-4) { cs[i] = 999; continue; }
    let lo = 3, hi = 150;
    for (let k = 0; k < 26; k++) {
      const m = (lo + hi) / 2;
      const avail = Math.min(LAT_CAP, LAT_MECH + LAT_AERO * m * m) * grip;
      // and the steering lock: the line's radius must be one the car can turn
      const geomOK = typeof steerLockAt !== 'function' || (1 / c) >= 3.2 / Math.tan(steerLockAt(m));
      if (m * m * c <= avail && geomOK) lo = m; else hi = m;
    }
    cs[i] = lo;
  }

  // signed curvature in HEADING terms (d heading / d distance along the line):
  // the steering feed-forward. + = heading increasing = steer +.
  const kap = new Float32Array(N);
  { const th = new Float64Array(N), sd = new Float64Array(N);
    for (let i = 0; i < N; i++) { const a = (i - 1 + N) % N, b = (i + 1) % N; th[i] = Math.atan2(px[b] - px[a], pz[b] - pz[a]); }
    for (let i = 0; i < N; i++) { const j = (i + 1) % N; sd[i] = Math.hypot(px[j] - px[i], pz[j] - pz[i]); }
    for (let i = 0; i < N; i++) {
      let d = th[(i + 3) % N] - th[(i - 3 + N) % N]; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI;
      let len = 0; for (let o = -3; o < 3; o++) len += sd[(i + o + N) % N];
      kap[i] = len > 1e-3 ? d / len : 0;
    }
    const k2 = Float32Array.from(kap);
    for (let i = 0; i < N; i++) { let sum = 0; for (let o = -3; o <= 3; o++) sum += k2[(i + o + N) % N]; kap[i] = sum / 7; }
  }
  return { rl, cs, kap };
}
// Line variants by driving quality q (BUILD 107): 1 = the optimal line, lower =
// a narrower line that doesn't use all the road (early, tighter apexes — the
// way a less confident driver goes round). Corner speeds are planned for the
// line actually driven. Cached per track.
function aiLineData(track, q, grip) {
  q = Math.max(0.5, Math.min(1, Math.round((q || 1) * 20) / 20));
  // grip in 0.5% steps (BUILD 107): the corner speed is SOLVED for the car's
  // actual grip — a sqrt() scaling of a full-grip plan overstated what a
  // lower-grip car can carry through fast, downforce-heavy corners, and the
  // slower teams ran wide at Pouhon every lap
  const g = Math.max(0.6, Math.min(1.6, Math.round((grip || 1) * 200) / 200));
  const key = q + '|' + g;
  const V = track._lineVariants || (track._lineVariants = {});
  if (V[key]) return V[key];
  const base = track._raceLine, N = track.n, rl = new Float32Array(N);
  for (let i = 0; i < N; i++) rl[i] = base[i] * q;
  return (V[key] = aiLineSpeeds(track, rl, g));
}

// Reaction to the lights (s). BUILD 147: quicker. A person sees the lights,
// presses, and the pedal takes a moment: ~0.25 s before the car moves. The AI
// used to average about the same (BUILD 143), so its old edge off the line was
// gone and you gained places at every start. Now it averages ~0.04 s, still a
// bit different for each driver: near enough the live game's starts.
const AI_START = { base: 0, spread: 0.05, loose: 0.05, slow: 0.2 };

// ---- racecraft tuning (OUTLAP 2.2) — see docs/AI_RACECRAFT.md ----
const AI_RC = {
  range: 22,        // m: how far back a neutral driver starts thinking about a move
  need: 0.50,       // evidence (0..1) a neutral driver wants before it goes
  evalEvery: 12,    // sim steps between evaluations (120 Hz / 12 = 10 a second)
  pull: 2.5,        // s before the braking zone a neutral driver pulls out of the tow
  setup: 0.6,       // s: longest set-up, x patience
  room: 2.5,        // m between the target's side and the white line for a car to fit
  cool: 2.5,        // s of pause after a failed move, neutral patience
  clear: 6.5,       // m ahead before a passer goes back to the line
  cover: 10,        // m: how close a neutral defender lets a car get before covering
  coverLane: 0.66,  // how far across it covers (share of the half-width)
  coverWhen: 1.75,  // s before the braking zone a neutral driver covers (earlier spoils its own corner exit)
};
// how fast to roll past a parked car: walking pace until we're clear of its
// flank (sideways distance `off`, m), then away
function aiCreep(off, gap) { return off > 2.7 ? 9 : off > 1.6 ? 5 : gap > 6 ? 4 : 2.6; }
// the inside (+1 / -1) of the next real corner, for every point of the lap
function aiNextInside(track) {
  if (track._nextInside) return track._nextInside;
  const N = track.n, cs = track._cornerSpeed, out = new Int8Array(N);
  let cur = 0;
  for (let q = 2 * N - 1; q >= 0; q--) {
    const i = q % N, k = track.curv[i];
    if (cs[i] < 78 && Math.abs(k) > 0.004) cur = k > 0 ? 1 : -1;
    out[i] = cur;
  }
  return (track._nextInside = out);
}

class AIDriver {
  constructor(car, track, driver) {
    this.car = car;
    this.track = track;
    this.driver = driver;
    // who this is (personality.js) and its own seeded dice
    this.P = typeof aiPersonality === 'function' ? aiPersonality(driver)
      : { archetype: 'neutral', aggression: 0.5, defending: 0.5, patience: 0.5, risk: 0.5, consistency: 0.5, tyres: 0.5, pounce: 0, wild: 0 };
    this.rnd = typeof aiDriverRng === 'function' ? aiDriverRng(driver && driver.id) : Math.random;
    this.rcState = 'LINE';                 // LINE SETUP ATTACK COMMIT SIDE CLEAR ABORT
    this.rcStats = { setup: 0, attack: 0, commit: 0, side: 0, done: 0, abort: 0, switchback: 0, cover: 0, rejoin: 0 };
    // pace: skill 0.85→0.99 maps to ~96%→98.5% of the car's physical limit,
    // (× G.difficulty in main.js). Still leaves a clean, precise player room to win.
    // fraction of the car's true limit this driver runs at, before difficulty.
    // Base leaves headroom so difficulty ×0.94..×1.06 spans ~87%..~98.5%.
    this.paceMul = 0.80 + driver.skill * 0.13;   // legacy (pre-BUILD 107); unused by compute()
    this.diff = 1; // difficulty multiplier (main.js sets it from G.difficulty)
    // BUILD 107: the AI runs the SAME car as you. How fast it goes is purely
    // how well it drives — these are the skills difficulty turns up or down:
    //  corner  fraction of the car's corner-speed limit it dares to carry
    //  brake   fraction of the car's braking capability it plans with (how late)
    //  exit    how early/hard it gets on the power out of a corner (traction use)
    //  line    1 = the full optimal line; lower = narrower, earlier apexes
    //  sigma   lap-to-lap inconsistency (sd of the corner fraction)
    //  mistake chance per braking zone of getting it wrong (too late / too early)
    this.skill = { corner: 0.96, brake: 0.92, exit: 1, line: 1, sigma: 0, mistake: 0 };
    this._lapVar = 1;
    this.launchT = 0; // >0 = launching off the grid, ignore the follow limiter
    // Off the line every car would otherwise snap straight onto the single
    // racing line, which bunches 22 cars into one lane and makes them all lift.
    // Hold the grid lane at first and blend onto the line over the opening
    // stretch, the way a real field fans out.
    this.gridLane = null;
    this.laneBlend = 1;
    this.laneOffset = (this.rnd()*2-1) * 1.2;
    this.targetLane = this.laneOffset;
    this.avoidTimer = 0;
    this.noise = this.rnd()*1000;
    this.buildCornerSpeeds();
  }

  setSkill(o) { Object.assign(this.skill, o || {}); this._prof = null; }

  // ---- racing line + corner speeds -------------------------------------
  // Both are properties of the LINE, not the centreline. The old version
  // smoothed the line so hard that its amplitude collapsed (mean lateral
  // position 0.9 m on a 5.5 m half-width road) and then took corner speeds
  // from centreline curvature — so the AI drove down the middle at the
  // middle's radius, and lapped ~7 s off the car's actual capability.
  buildCornerSpeeds() {
    const track = this.track;
    if (track._cornerSpeed && track._csKey === 'line') return;
    const N = track.n, hw = track.width / 2;
    // How close to the white line the racing line runs. With realistic high
    // downforce, a TIGHTER line (further from the edges) is faster than the
    // textbook wide line: the shorter path beats the wider radius, because the
    // car has the grip to take the tighter corner. Measured across COTA,
    // Barcelona, Monaco and Monza, hw-2.0 is worth ~1.5s a lap over the old
    // hw-1.6. Tight corners still push to the edge via the relaxation below;
    // this mainly straightens the medium and fast corners.
    const EDGE = Math.max(1.2, hw - 2.0);

    // Minimum-curvature relaxation. Repeatedly pull every point toward the
    // midpoint of its neighbours (which is what straightens a curve) while
    // clamping it inside the track edges. This is what actually turns a
    // corner into a wide-entry / apex / wide-exit line — the previous
    // "hug the inside then blur it" approach produced a wavy path that was
    // SLOWER than the centreline over 20% of the lap.
    // BUILD 107: the pre-computed global line (racelines.js) when there is one;
    // the old local relaxation below only as a fallback for unknown geometry
    const pre = (typeof racelineFor === 'function') ? racelineFor(track) : null;
    const rl = pre || new Float32Array(N);
    const K = 3;                       // neighbour span used for straightening
    if (!pre) for (let pass = 0; pass < 400; pass++) {
      for (let i = 0; i < N; i++) {
        const a = (i-K+N)%N, b = (i+K)%N;
        const ax = track.px[a] + track.nx[a]*rl[a], az = track.pz[a] + track.nz[a]*rl[a];
        const bx = track.px[b] + track.nx[b]*rl[b], bz = track.pz[b] + track.nz[b]*rl[b];
        // where the straight line between the neighbours crosses this normal
        const mx = (ax+bx)/2, mz = (az+bz)/2;
        const target = (mx - track.px[i])*track.nx[i] + (mz - track.pz[i])*track.nz[i];
        const clamped = Math.max(-EDGE, Math.min(EDGE, target));
        rl[i] += (clamped - rl[i]) * 0.35;
      }
    }
    track._raceLine = rl;
    const LS = aiLineSpeeds(track, rl);
    const cs = LS.cs;
    track._lineKappa = LS.kap;
    track._lineVariants = { '1|1': LS };
    track._cornerSpeed = cs;
    track._csKey = 'line';
  }

  // ---- velocity profile (forward-backward pass) ------------------------
  // The established racing-AI approach: precompute the target speed at every
  // point of the lap in one shot, respecting the corner limit, then braking
  // (backward), then acceleration (forward). Replaces the old per-frame
  // braking scan — cleaner, and the base the friction-circle step builds on.
  // Cached per (pace, decel, traction); recomputed only when grip shifts.
  speedProfile(pace, brakeFac, tractionMul) {
    const t = this.track, N = t.n, seg = t.length / N;
    const cs = this._cs || t._cornerSpeed;
    // Quantise the inputs into coarse buckets so the O(N) rebuild fires only
    // when grip really shifts (a few times a lap at most), not every frame.
    // brakeFac / tractionMul / pace all move slowly (grip, tyre temp, wetness);
    // the profile itself is a global plan, so nothing here may depend on the
    // car's instantaneous speed or the key would churn every frame.
    const key = (Math.round(pace * 400) * 1e7) + (Math.round(brakeFac * 200) * 1e4) + Math.round(tractionMul * 40) * 10 + (this._csQ || 0) * 1e-6;
    if (this._prof && this._profKey === key) return this._prof;
    this._profKey = key;
    const v = this._prof && this._prof.length === N ? this._prof : new Float64Array(N);
    // corner cap (grip-scaled via pace), clamped to a sane top end
    // Slow-corner realism: the pace factor carries some optimism (the 1.05
    // late-braking lift) and the AI's steering only ever asks for 88% of grip.
    // Fast corners absorb that; a 6m-radius hairpin doesn't — the car needed
    // ~60% more grip than it had and slid across to the outside wall (China
    // T14, Monaco). Below ~40 m/s the optimism is taken back out, fully by 20.
    for (let i = 0; i < N; i++) {
      const slow = Math.max(0, Math.min(1, (40 - cs[i]) / 20));
      v[i] = Math.min(115, cs[i] * pace * (1 - SLOW_CUT * slow));
    }
    // backward pass: never carry more speed than we can brake off for what's
    // ahead. Braking capability is downforce-limited, so it rises with speed at
    // each point (18 m/s^2 low, up to 58 flat out) — computed per segment from
    // the profile's own speed, then scaled by the slow grip/skill/diff factor.
    const bDf = 0.005 * (t.aeroDf || 1), cDrag = 0.0006 * (t.aeroDrag || 1);
    for (let s = 0; s < 2; s++)
      for (let i = N - 1; i >= 0; i--) {
        const j = (i + 1) % N;
        // + aero drag and rolling resistance, which slow the car on top of the
        // brakes (BUILD 107: the plan used to ignore them — ~5 m/s^2 at 300 km/h)
        // evaluated at the speed the car would actually have here (from the
        // point ahead) — not at v[i], which before this pass is still the raw
        // corner limit (on a straight: 150 m/s) and overstated both the
        // downforce braking and the drag (BUILD 107)
        // (inlined brakeGripAt + drag: this loop runs N×2 per re-plan)
        const vj = v[j], vj2 = vj * vj;
        const d0 = Math.min(58, 15 + bDf * vj2) * brakeFac + cDrag * vj2 + 0.4;
        const u2 = vj2 + 2 * d0 * seg;
        const dec = Math.min(58, 15 + bDf * u2) * brakeFac + cDrag * u2 + 0.4;
        const cap = Math.sqrt(vj2 + 2 * dec * seg);
        if (cap < v[i]) v[i] = cap;
      }
    // forward pass: never demand more speed than the engine can build from the
    // point behind (traction-limited low down, power-limited up top, minus drag).
    // Friction circle: while a tyre is spending grip on cornering it has less to
    // spare for driving forward, so tractive effort is scaled by how much
    // lateral grip is already in use ((u/cornerSpeed)^2 = fraction of the budget
    // spent turning). Near a corner's limit this cuts acceleration to ~0, which
    // stops the AI getting on the power mid-corner and washing wide on exit —
    // exactly what was pitching cars off at Austria's fast Turn 6/7.
    for (let s = 0; s < 2; s++)
      for (let i = 0; i < N; i++) {
        const j = (i - 1 + N) % N, u = v[j];
        // limit at this point is the grip-scaled corner speed (cs × pace), not
        // the raw one — in the wet pace drops, and comparing against raw cs
        // made the circle think the tyres had grip to spare on corner exit
        // (only ever tightens: in the dry pace sits above 1, and loosening the
        // circle there brought back the Austria exit run-wide BUILD 64 fixed)
        const lim = cs[j] * Math.min(1, pace);
        const latFrac = lim > 1 ? Math.min(1, (u / lim) * (u / lim)) : 0;
        // physically-correct circle: drive available falls as cornering grip is
        // spent, reaching ~0 at the limit. Kills the exit-understeer that pitched
        // cars off at Austria's fast corners, at every difficulty.
        const circle = Math.sqrt(Math.max(0, 1 - latFrac * latFrac));
        const tractive = Math.min((8.6 + 0.22 * Math.min(u, 25)) * tractionMul, 470 / Math.max(u, 10));
        const acc = tractive * circle - (cDrag * u * u + 0.4);
        const cap = Math.sqrt(Math.max(1, u * u + 2 * Math.max(0.3, acc) * seg));
        if (cap < v[i]) v[i] = cap;
      }
    this._prof = v; this._profPace = pace; this._profBrake = brakeFac; this._profTr = tractionMul;
    return v;
  }

  // lights out: a human reaction, not the same instant for 22 cars. Quicker
  // and more repeatable for a consistent driver; now and then a poor getaway.
  onLightsOut() {
    const loose = 1 - this.P.consistency;
    this._react = AI_START.base + AI_START.spread * this.rnd() + AI_START.loose * loose * this.rnd() + Math.max(0, 1 - (this.skill.exit || 1)) * AI_START.slow;
    if (this.rnd() < 0.08 * loose) this._react += 0.10 + 0.10 * this.rnd();   // the odd one is caught napping
    this._openT = 45;                      // s: opening-lap traffic, everyone just finds a gap
    this.attack = null; this._setup = null; this._def = null; this._rejoin = null; this._cede = null; this.rcState = 'LINE';
  }

  // How good is a move on `target` down side `sd` (+1 right / -1 left)?
  // -1 = impossible (no room, or a car in the way), else roughly 0..1.
  // Only looks at what a driver can see: places, speeds, road, tyres, rain.
  scoreMove(target, sd, x) {
    const t = this.track, car = this.car, hw = t.width / 2, P = this.P;
    const room = hw - sd * x.otherLat - 1.0;                 // from the target's flank to the white line
    if (room < AI_RC.room) return -1;
    const lane = Math.max(-x.edge, Math.min(x.edge, sd * Math.max(sd * x.otherLat + 2.9, x.edge * (sd === x.inside ? 0.9 : 0.75))));
    for (const o of x.cars) {                                  // anyone in that piece of road?
      if (o === car || o === target || o.finished || o.dead || o.inPit) continue;
      const g = x.roadGap(o);
      if (g < -7 || g > x.gap + 14) continue;
      if (g > x.gap && o.speed > target.speed + 3) continue;
      if (Math.abs(t.lateral(o.x, o.z, o.trackIdx) - lane) < 2.4) return -1;
    }
    // can we be alongside by the time braking starts?
    const time = Math.min(4, Math.min(x.dBrake, 240) / Math.max(20, x.v));
    // (closing speed now, plus what DRS and the tow still have to give)
    const rel = x.closing + (car.drsOpen ? 5 : 0) + 2.5 * (car.tow || 0);
    const gapThen = x.gap - rel * time, reachable = 4.5 + 4 * P.risk + (x.loose || 0) - (sd === x.inside ? 0 : 2.5);
    if (gapThen > reachable) return -1;                        // it isn't on: stay in the tow
    const reach = Math.max(0, Math.min(1, 1 - Math.max(0, gapThen) / (reachable + 4)));
    const space = Math.max(0, Math.min(1, (room - AI_RC.room) / 1.8));
    let sc = 0.50 * reach + 0.30 * space + (sd === x.inside ? 0.18 : 0.02 + 0.10 * P.risk + 0.02 * (t.width - 11));
    // tyres: fresher than his helps; on worn ones a driver who cares holds back
    sc += Math.max(-0.12, Math.min(0.12, ((car.tyreMul || 1) - (target.tyreMul || 1)) * 2));
    sc -= 0.25 * P.tyres * Math.max(0, 0.45 - (car.tyreLife != null ? car.tyreLife : 1));
    sc -= 0.18 * x.wet * (1.4 - P.risk);
    // no way out: a wall right beside the road on the outside
    if (sd !== x.inside && (t.wallOff || 99) - hw < 3) sc -= 0.10 * (1.4 - P.risk);
    return sc;
  }

  // called by the game as the car leaves the pit lane
  onPitExit() { this._pitOut = { side: null, d: 0 }; }

  compute(dt, allCars) {
    const car = this.car, t = this.track;
    // stuck recovery — but never teleport onto another car. resetToTrack snaps
    // to the centreline at the current index; in a bunched pack that used to
    // drop several stuck cars onto the same point, spawning instant overlaps
    // that fed the collision/damage cascade. Only reset if the landing spot is
    // clear; otherwise wait it out (collision resolution will nudge us free).
    this.stuck = (car.speed < 2.5) ? (this.stuck||0) + dt : 0;
    if (this.stuck > 2.5) {
      const ti = car.trackIdx, rx = t.px[ti], rz = t.pz[ti];
      let clear = true;
      for (const o of allCars) {
        if (o === car) continue;
        if (Math.hypot(o.x - rx, o.z - rz) < 4.5) { clear = false; break; }
      }
      if (clear) { car.resetToTrack(); this.stuck = 0; }
      else this.stuck = 1.5; // re-check shortly rather than reset into traffic
    }
    if (this.launchT > 0) this.launchT -= dt;
    if (this._openT > 0) this._openT -= dt;
    if (this._react > 0) { this._react -= dt; if (car.speed < 1) return { throttle: 0, brake: 0, steer: 0 }; }
    this._tick = (this._tick || 0) + 1;
    const cs = t._cornerSpeed;
    const N = t.n;
    const idx = car.trackIdx;
    const v = car.speed;

    // wet weather: everyone plans slower & brakes earlier. Scale planned pace by
    // sqrt(grip) so corner speeds drop with the available grip. Dry+slick → 1.
    const wetness = (typeof TRACK_WETNESS !== 'undefined') ? TRACK_WETNESS : 0;
    const gripFac = (typeof wetGrip === 'function') ? wetGrip(car.compound, wetness) : 1;
    // plan with the grip that's actually available: wet AND tyre temperature
    // (latMax scales linearly, so corner speed scales with the square root)
    // wet also makes drivers tentative beyond the raw grip loss
    const caution = 1 - (AI_CTRL.wetCaution != null ? AI_CTRL.wetCaution : AI_WET_CAUTION) * wetness;
    // 1.05: the global velocity profile plans a hair more conservatively than
    // the old per-frame scan (it never carries speed it can't justify), so a
    // small corner-cap lift restores hotlap pace without any off-track cost.
    const sk = this.skill;
    // the line this driver drives (and corner speeds planned for it)
    const dmgMul = (1 - Math.min(0.55, (car.dmgWing || 0) * 0.30 + (car.dmgFloor || 0) * 0.28)) * (1 - (car.puncture || 0) * 0.45);
    const gripNow = dmgMul * gripFac * (car.tempMul || 1) * (car.tyreMul || 1) * (typeof effGripBonus === 'function' ? effGripBonus(car.gripBonus) : (car.gripBonus || 1));
    // plan for falling grip at once, rising grip only once it has really moved
    if (this._planGrip == null || gripNow < this._planGrip * 0.997 || gripNow > this._planGrip * 1.01) this._planGrip = gripNow;
    const LD = (typeof aiLineData === 'function' && t._raceLine) ? aiLineData(t, sk.line, this._planGrip) : null;
    if (LD) { this._cs = LD.cs; this._csQ = Math.round(sk.line * 20) * 1000 + Math.round(this._planGrip * 200); }
    // corner speed = the car's real limit (its actual grip right now: tyres,
    // temperature, wet) x how much of it this driver dares to use
    // (traffic: decided last frame, held ~1.5 s so the plan doesn't flicker)
    if (this._trafT > 0) this._trafT -= dt;
    const LIM = aiLimitFor(t.def && t.def.id, wetness, this._trafT > 0 || this.laneBlend < 1, this._planGrip / Math.max(0.05, gripFac));
    // (corner speeds above are already solved for the grip; pace is how much of
    // that the driver carries. Without a pre-built line, fall back to scaling.)
    const pace = sk.corner * LIM.corner * (AI_CTRL.limScale || 1) * (this._lapVar || 1) * caution * (LD ? 1 : Math.sqrt(gripNow))
      * (1 - 0.012 * this.P.tyres * Math.max(0, Math.min(1, ((car.tyreTemp || 0) - 0.86) / 0.08)));   // hot tyres: a driver who looks after them eases off

    // ---- speed planning: scan braking distance ahead ----
    // Braking is the AI's main pace limiter. The car can physically brake at
    // ~34 m/s²; low difficulty brakes early and safely, Elite brakes deep.
    // (diff³ spreads the presets: Rookie ~23, Casual ~26, Pro ~30, Elite ~33.)
    // braking is grip-limited too: in the wet they must brake much earlier
    // Braking is downforce-limited now, so the planner has to use the speed it
    // is actually travelling at rather than one flat figure. Skill and
    // difficulty decide how close to that limit a driver dares to run.
    // How deep a driver dares to brake, as a fraction of the car's downforce-
    // limited capability. Skill and difficulty push it toward the limit; grip
    // (wet) pulls it back. Speed-independent so the profile cache stays stable —
    // the actual per-segment m/s^2 is derived inside speedProfile from downforce.
    // wet term matches physics' own longitudinal grip (0.35 + 0.65·wetGrip), and
    // in the wet the planner never assumes more than 95% of it — otherwise it
    // plans braking the car can't deliver and overshoots corners in the rain.
    const wetLong = 0.35 + 0.65 * gripFac;
    // braking: the car's real capability (ABS on, like yours) x how deep this
    // driver dares to brake
    const ABS_EFF = (car.assists && car.assists.absEff) || 0.94;
    let brakeFac = sk.brake * LIM.brake * (AI_CTRL.brakeLimScale || 1) * ABS_EFF * wetLong;
    if (wetness > 0.05) brakeFac = Math.min(brakeFac, wetLong * 0.95 * ABS_EFF * LIM.brake * (AI_CTRL.brakeLimScale || 1));
    // Precomputed velocity profile: the target speed at every point of the lap,
    // solved once (corner cap -> braking -> acceleration) instead of scanned
    // every frame. tractionMul feeds the wet traction drop into the forward pass.
    const tractionMul = (0.55 + 0.45 * gripFac) * sk.exit;
    // Plan with a STEADY grip estimate. Tyre temperature moves all the time;
    // re-planning the whole lap at every flicker made the braking plan jump
    // mid-braking-zone (a corner suddenly 2% slower = brake NOW), asking for
    // more deceleration than the car has — the China T14 / Canada hairpin
    // overshoots. Re-plan only when the grip has really moved (>1.2%).
    // (asymmetric: grip falling — worn or cooling tyres — is planned for at
    // once; only rises wait for a real change. Planning on stale, higher grip
    // ran worn-tyre cars wide at Pouhon lap after lap.)
    if (this._planPace == null || pace < this._planPace * 0.996 || pace > this._planPace * 1.012) this._planPace = pace;
    if (this._planBrake == null || brakeFac < this._planBrake * 0.996 || brakeFac > this._planBrake * 1.012) this._planBrake = brakeFac;
    if (this._planTr == null || Math.abs(tractionMul - this._planTr) > 0.02 * this._planTr) this._planTr = tractionMul;
    // consistency: a new lap, a slightly different commitment (sigma)
    if (car.lap !== this._lvLap) {
      this._lvLap = car.lap;
      let g = 0; for (let q = 0; q < 6; q++) g += this.rnd(); g = (g - 3) / 0.7071;   // ~N(0,1)
      // one-sided: an off lap is SLOWER than the driver's best, never beyond
      // the car's limit (a +1.5% lap at Pouhon put cars on the grass)
      this._lapVar = 1 - Math.min(2.5, Math.abs(g)) * (sk.sigma || 0) * (1.5 - this.P.consistency);
    }
    // mistakes: arriving at a braking zone, a less skilled driver sometimes
    // gets it wrong — brakes too late (runs wide, locks up) or too early
    let pm = 1, bm = 1;
    if (this._mist && this._mist.t > 0) { this._mist.t -= dt; pm = this._mist.pm; bm = this._mist.bm; }
    else if ((sk.mistake > 0 || (this._pressT || 0) > 3) && !AI_CTRL.noMistake && this.laneBlend >= 1 && this._prof) {
      const ahead = this._prof[(idx + Math.ceil(Math.max(30, v * 1.2) / (t.length / N))) % N];
      const braking = ahead < v - 8;
      if (braking && !this._inBz) {
        this._inBz = true;
        // (BUILD 108: rarer for the best but never zero, twice as likely with a
        // car filling the mirrors; a late one now really goes PAST the limit —
        // it was relative to the driver's own margin, so a rookie's "mistake"
        // was a better corner than usual)
        // BUILD 123: and sustained pressure in a fight that matters cracks
        // anyone: up to +1.2% a braking zone after ~20 s with a car on the
        // gearbox (a mistake roughly every 5-8 laps under full pressure)
        const pressX = 0.012 * Math.min(1, (this._pressT || 0) / 20) * (0.35 + 0.65 * (this._pressS || 0));
        if (this.rnd() < ((sk.mistake + 0.0003) * (this._pressured ? 2 : 1) + pressX) * (1.6 - 1.2 * this.P.consistency)) {
          this._mist = this.rnd() < 0.6
            ? { t: 3.5, pm: 1.015 / (sk.corner || 1), bm: 1.06 / (sk.brake || 1), kind: 'late' }
            : { t: 3.0, pm: 0.96, bm: 0.85, kind: 'early' };
          pm = this._mist.pm; bm = this._mist.bm; this.mistakes = (this.mistakes || 0) + 1;
        }
      } else if (!braking) this._inBz = false;
    }
    const prof = this.speedProfile(this._planPace * pm, this._planBrake * bm, this._planTr);
    // aim a touch ahead so the car reacts to the corner it's arriving at, not
    // the one under its wheels — the equivalent of the old exit-release logic.
    // The backward pass already guarantees prof[idx] is a speed we can brake off
    // for every corner ahead, so we can target it directly. A tiny 1-sample peek
    // ahead only guards against discrete-step overshoot at the actual turn-in.
    const kSoon = (idx + 1) % N;
    let vAllow = Math.min(prof[idx], prof[kSoon] + 0.5);
    // racing the title rival (0.8%), or any fight that matters (up to 0.4%):
    // a touch more commitment on the plan itself
    if (this._pushS) vAllow *= this._pushS >= 2 ? 1.008 : 1 + 0.004 * Math.min(1, this._pushS);
    // local yellow (set by main.js, BUILD 124): lift; a double yellow, slow right down
    if (this.yellow) vAllow *= this.yellow >= 2 ? 0.86 : 0.97;
    // BUILD 123: a late-braking lunge reads its plan a few metres back, so it
    // brakes that much later and carries the extra speed into the corner —
    // with the risk that brings (a lock-up, running wide, the cutback)
    if (this._lunge && this._lunge.t > 0) {
      this._lunge.t -= dt;
      if (this._lunge.abort) this._lunge.t = 0;
      const kBk = ((idx - Math.round(this._lunge.m / (t.length / N))) % N + N) % N;
      vAllow = Math.max(vAllow, Math.min(prof[kBk], prof[(kBk + 1) % N] + 0.5));
      if (this._lunge.t <= 0) this._lunge = null;
    }
    // Brake-onset lag: the pedal takes ~0.17s to reach full pressure, so a car
    // that starts braking exactly on the profile arrives ~15m late and, already
    // at the physical braking limit, never claws it back. Into a normal corner
    // that overshoot is absorbed; into a slow hairpin after a long straight it
    // meant arriving at twice the planned speed (China T14, Monaco). So
    // anticipate the ramp — but only when the corner ahead is genuinely slow,
    // keeping the late braking that makes the AI quick everywhere else.
    {
      const segM = t.length / N;
      const kLag = (idx + Math.ceil(v * 0.18 / segM)) % N;
      let minAhead = 1e9;
      const span = Math.ceil(Math.max(60, v * 2.2) / segM);
      for (let s = 0; s < span; s += 2) { const q = prof[(idx + s) % N]; if (q < minAhead) minAhead = q; }
      const wSlow = Math.max(0, Math.min(1, (24 - minAhead) / 8));    // hairpins only: 0 above ~86 km/h, 1 below ~58
      // ...and only for a HUGE stop (shedding 45+ m/s into it, like the end of
      // China's back straight) — ordinary slow corners keep the late braking
      const wBig = Math.max(0, Math.min(1, (v - minAhead - 45) / 15));
      const w = wSlow * wBig;
      if (w > 0 && prof[kLag] < vAllow) vAllow = vAllow + (prof[kLag] - vAllow) * w;
    }
    // AI top speed sits just below the player's (~308-312 vs 315 km/h). Wet
    // barely dents top speed (drag-limited); the corner-pace drop handles the rest.
    // DRS open raises the cap so the tow actually completes overtakes.
    // Top speed. DRS and the tow both raise the ceiling, otherwise the AI
    // would sit in another car's wake at its own still-air top speed and
    // never complete a pass the physics is already handing it.
    // (BUILD 107: no separate AI top-speed figure any more — the physics' power
    // and drag decide top speed for the AI exactly as for you)

    // ---- base lane = racing line (clean air) ----
    // Look-ahead distance for the pursuit target. A long peek made the car cut
    // corners and run wide through fast flowing sequences (Qatar, Suzuka),
    // tripping the running-wide speed-cut and bleeding ~10 s/lap there. A
    // shorter peek tracks the line tightly; going below ~0.4 gets twitchy in the
    // slow stuff (Monaco), so this is the sweet spot across the calendar.
    const lookM = Math.min(40, Math.max(9, v * 0.40));
    const kAhead = (idx + Math.ceil(lookM / (t.length/N))) % N;
    const edge = t.width/2 - 1.6;
    const lineEdge0 = t.width / 2 - 0.5;
    const rl = (LD && LD.rl) || t._raceLine;
    let baseLane = rl ? rl[kAhead] : this.laneOffset;
    if (this.laneBlend < 1) {
      // 12 s to come fully onto the racing line
      this.laneBlend = Math.min(1, this.laneBlend + dt / 12);
      if (this.gridLane == null) this.gridLane = t.lateral(car.x, car.z, car.trackIdx);
      const b = this.laneBlend * this.laneBlend * (3 - 2*this.laneBlend); // smoothstep
      baseLane = this.gridLane * (1 - b) + baseLane * b;
    }

    // ---- wheel-to-wheel combat ----
    this.avoidTimer -= dt;
    if (this.attackCool > 0) this.attackCool -= dt;
    const carLen = 5;
    let combatLane = null;
    // inside of the corner coming up (for dives / defensive cover)
    // (OUTLAP 2.2: of the next REAL corner. It was the sign of the curvature
    // 35 m ahead, which on a straight is noise — dives and covers could go to
    // the wrong side of the road)
    const insideSign = aiNextInside(t)[(idx + Math.ceil(12 / (t.length / N))) % N] || (baseLane >= 0 ? 1 : -1);

    // nearest car ahead and behind. Ahead is scanned further now (a car at
    // 90 m/s needs ~35 m of buffer) so following can start easing early instead
    // of only waking up at 13 m and rear-ending the car in front.
    let ahead=null, aheadGap=1e9, behind=null, behindGap=1e9;
    // ...and, separately, the nearest car ahead IN OUR LANE. Following used to
    // key off the nearest car ahead by distance only — off the grid that is the
    // car in the other column, 6 m to the side, so nobody followed the car
    // actually in front of them and the whole field piled into turn 1 at full
    // speed while the front rows braked.
    let laneAhead=null, laneGap=1e9;
    const myLatF = t.lateral(car.x, car.z, car.trackIdx);
    // BUILD 103: gaps are measured along the ROAD (modulo a lap). They used
    // to be raw race distance, so a car that had just lapped us — physically
    // a few metres ahead, but a whole lap ahead in race distance — was
    // invisible: no following, no side guard. A lapped car that had just
    // moved over for blue flags would swing straight back onto the racing
    // line into it. aheadLaps / behindLaps record a lap difference.
    const L = t.length;
    const roadGap = o => { const raw = o.totalDist - car.totalDist; const g = ((raw % L) + L + L / 2) % L - L / 2; return g; };
    let aheadLaps = 0, behindLaps = 0;
    let mirror = null, mirrorGap = 1e9;     // nearest car up to 30 m behind (defending early)
    for (const other of allCars) {
      if (other === car || other.finished || other.dead) continue;  // finished/retired cars aren't racing
      const gap = roadGap(other);
      const dd = Math.hypot(other.x-car.x, other.z-car.z);
      // (a car already in the pit lane is behind the white line, not in our way)
      if (gap > 0 && gap < 55 && dd < 58 && gap < aheadGap && !(other.inPit && !car.inPit)) { aheadGap = gap; ahead = other; aheadLaps = Math.round((other.totalDist - car.totalDist - gap) / L); }
      if (gap > 0 && gap < 70 && dd < 72 && gap < laneGap && !other.inPit
          && Math.abs(t.lateral(other.x, other.z, other.trackIdx) - myLatF) < 3.0) { laneGap = gap; laneAhead = other; }
      if (gap < 0 && gap > -15 && dd < 22 && -gap < behindGap) { behindGap = -gap; behind = other; behindLaps = Math.round((other.totalDist - car.totalDist - gap) / L); }
      if (gap < 0 && gap > -30 && dd < 36 && -gap < mirrorGap && Math.abs(Math.round((other.totalDist - car.totalDist - gap) / L)) === 0) { mirrorGap = -gap; mirror = other; }
    }
    // car-following against the car in our lane (the obstacle we'd hit). The
    // second rule is for braking zones: the car ahead may be braking far harder
    // than 17 m/s^2 (5-6 g into turn 1), so plan to be able to stop in the room
    // it leaves — our stopping distance <= its stopping distance + the gap.
    // going round a slow car (BUILD 109): once our centre is a car's width to
    // its side we're past its bodywork — stop following it; while still moving
    // out, follow closer so the car keeps the rolling speed it needs to steer out
    const dodgeCar = this._dodge ? this._dodge.car : null;
    const dodgeClear = o => o === dodgeCar && Math.abs(t.lateral(o.x, o.z, o.trackIdx) - myLatF) > 2.7;
    const tucked = this._tuck; this._tuck = false;            // in the tow, lining up a move (decided last step)
    if (laneAhead && !dodgeClear(laneAhead)) {
      // (BUILD 144: round a car that isn't MOVING — left on the grid, broken
      // down — get right up to it and keep rolling: a car can only steer out
      // while it rolls. Stopping 5.8 m short, half out of the lane, is how one
      // stalled car plugged a whole column of the grid. But only once the road
      // beside it is really open; until then wait back where there's room to turn.)
      const parked = laneAhead === dodgeCar && laneAhead.speed < 3 && this._dodgeFree;
      const minGap = parked ? 3.4 : laneAhead === dodgeCar ? (laneAhead.speed < 3 ? 7.5 : 5.8) : tucked ? 6.6 - 0.9 * this.P.risk : 7;
      const eff = Math.max(0, laneGap - minGap);
      const creep = parked && laneGap > 3 ? aiCreep(Math.abs(t.lateral(laneAhead.x, laneAhead.z, laneAhead.trackIdx) - myLatF), laneGap) : 0;
      vAllow = Math.min(vAllow, Math.max(creep, Math.sqrt(laneAhead.speed * laneAhead.speed + 2 * (parked ? 4 : 17) * eff)));
      const aL = laneAhead.decelNow || 0;
      if (aL > 8) {
        const aF = 0.8 * brakeGripAt(v, t.aeroDf);
        const room = laneAhead.speed * laneAhead.speed / (2 * aL) + eff;
        vAllow = Math.min(vAllow, Math.sqrt(2 * aF * room));
      }
    }

    // ---- a much slower car in our lane: go round it (BUILD 109) ----
    // Someone bogs down off the line, or a car is crawling (damage, a spin):
    // that's an obstacle, not a duel. A real driver jinks out from behind it
    // straight away — the attack logic below waits for a straight and a
    // braking zone (and is off for the grid fan-out), so the car directly
    // behind a bad starter used to sit there while the other column streamed by.
    // the lane with the most room round car `oc` (on side `side` if given):
    // a three-wide gap between the grid columns counts — that's where real
    // drivers go. null = no gap a car fits through.
    const dodgeLane = (oc, gapAhead, side) => {
      const oLat = t.lateral(oc.x, oc.z, oc.trackIdx);
      const nearLat = [oLat];
      for (const o of allCars) {
        if (o === car || o === oc || o.finished || o.dead || o.inPit) continue;
        const g = roadGap(o);
        // (round a parked car: someone already on the way through the gap
        // isn't blocking it — follow him)
        if (oc.speed < 1.5 && g > 4 && o.speed > 2.5) continue;
        if (g > -10 && g < gapAhead + 15) nearLat.push(t.lateral(o.x, o.z, o.trackIdx));
      }
      let best = null, bestScore = -1e9;
      for (let cand = -edge - 0.4; cand <= edge + 0.4; cand += 0.25) {
        if (side && Math.sign(cand - oLat) !== side) continue;
        let clear = 1e9;
        for (const l of nearLat) clear = Math.min(clear, Math.abs(l - cand));
        if (clear < 2.9) continue;
        const score = Math.min(clear, 5) - 0.35 * Math.abs(cand - myLatF);
        if (score > bestScore) { bestScore = score; best = cand; }
      }
      return best;
    };
    // BUILD 144: a car standing still in our lane up the road (it never left the
    // grid, or it's stopped): pick a side early, whoever else is in between.
    // (BUILD 147: not in the first 1.2 s after the lights. A car that's a tenth
    // slower to react isn't stranded, and swerving round it slowed the whole grid)
    if (!AI_CTRL.noDodge && !this._dodge && this.laneOverride == null && !this.rcNeutral && v > 1.5 && !(this._openT > 43.8) && this._tick % 6 === 0) {
      let pk = null, pg = Math.max(35, v * 2);
      for (const o of allCars) {
        if (o === car || o.finished || o.dead || o.inPit || o.speed > 1.2) continue;
        const g = roadGap(o);
        if (g > 1 && g < pg && Math.abs(t.lateral(o.x, o.z, o.trackIdx) - myLatF) < 2.7) { pk = o; pg = g; }
      }
      if (pk) { const lane = dodgeLane(pk, pg, 0); if (lane != null) this._dodge = { lane, car: pk, t: 4 }; }
    }
    if (this._dodge) {
      const d = this._dodge; d.t -= dt;
      const g = roadGap(d.car);
      // (held until we're past it — dropping it alongside swung the car back
      // onto its line and into the slow car)
      if ((d.t <= 0 && (g > 12 || g < -6)) || g < -6 || g > 70 || d.car.finished || d.car.dead) this._dodge = null;
      else {
        // keep to a gap that's really there as the cars around move: same
        // side, re-picked every frame; none left = tuck back in behind it
        const oL = t.lateral(d.car.x, d.car.z, d.car.trackIdx);
        const lane = dodgeLane(d.car, Math.max(0, g), Math.sign(d.lane - oL) || 1);
        if (lane != null) d.lane = lane;
        else if (g > 6) this._dodge = null;   // (alongside already: hold the lane we have)
      }
    }
    // (not mid-corner: swerving round a car that's just rejoined from the pits
    // in the middle of a wet turn-1 complex put cars off — wait for the road
    // to straighten; the grid start is on a straight anyway)
    if (!AI_CTRL.noDodge && !this._dodge && laneAhead && this.laneOverride == null && laneGap < Math.max(30, v * 1.6) && ((this._latDem || 0) < 5 || v < 12)) {
      // "much slower" = well below the pace of the cars around it (off the
      // grid everyone is slow at first; a bad starter is slow RELATIVE to the
      // field), or, with nobody else near, well below what the road allows
      let sum = 0, n = 0;
      for (const o of allCars) {
        if (o === car || o === laneAhead || o.finished || o.dead || o.inPit) continue;
        const g = roadGap(o);
        if (g > -30 && g < 40) { sum += o.speed; n++; }
      }
      const ref = n >= 2 ? sum / n : prof[laneAhead.trackIdx];
      const vs = laneAhead.speed;
      // (off the grid — the fan-out — a car clearly down on the cars around
      // it is already one to go round: everyone else is accelerating)
      const launch = this.laneBlend < 1;
      // (and always well below what the road allows where IT is — a car
      // slowing for a hairpin in a lap-1 queue is racing, not an obstacle)
      const roadOK = vs < 0.7 * prof[laneAhead.trackIdx] - 1 && !(this.rcNeutral && vs > 0.5 * (this.rcCap || v));
      // BUILD 122: the car that overtook us under the VSC / safety car is
      // giving the place back — go straight round it
      const owed = (this.rcPassOk && laneAhead === this.rcPassOk) || (this.passOk && laneAhead === this.passOk);
      if (owed || ((roadOK || (this.rcUnlap && vs < v + 1)) && !laneAhead.pitBound && (this.rcUnlap || vs < 0.7 * ref - 1 || (launch && vs < 0.8 * ref - 0.5 && v > vs - 1) || (launch && vs < 1 && v > 1.5 && !(this._openT > 43.8))) && (laneAhead.decelNow || 0) < 8)) {
        const best = dodgeLane(laneAhead, laneGap, 0);
        if (best != null) this._dodge = { lane: best, car: laneAhead, t: 4 };
      }
    }
    if (this._dodge) combatLane = Math.max(-edge, Math.min(edge, this._dodge.lane));

    // distance to the next braking zone (where the plan sheds 8+ m/s)
    let dBrake = 1e9;
    if (ahead || mirror) { const segM = t.length / N; for (let q = 1; q * segM < 260; q += 2) { if (prof[(idx + q) % N] < v - 8) { dBrake = q * segM; break; } } }
    // CLEAR: past the car we attacked. Hold our side of the road until we're a
    // car length clear of its nose, then go back to the line.
    if (this.attack && this.attack.target !== ahead) {
      const at = this.attack, g = roadGap(at.target);
      at.tc = (at.tc || 0) + dt;
      if (g > 0 || g < -AI_RC.clear || at.tc > 5 || at.side == null || this.rcNeutral) {
        if (g <= 0 && at.side != null) { this.rcStats.done++; this.attackCool = Math.max(this.attackCool || 0, 0.8); }
        this.attack = null; this.rcState = 'LINE';
      } else { this.rcState = 'CLEAR'; if (combatLane == null) combatLane = at.side * edge * 0.8; }
    }
    else if (this.attack && this.rcState === 'CLEAR') this.rcState = 'SIDE';   // he's got his nose back in front
    if (ahead) {
      const otherLat = t.lateral(ahead.x, ahead.z, ahead.trackIdx);
      const myLat = t.lateral(car.x, car.z, car.trackIdx);
      const latOff = Math.abs(otherLat - myLat);
      const closing = v - ahead.speed;
      // Adaptive car-following. Maintain a speed-scaled safe bubble behind the
      // car in front whenever we are still lined up behind it (not clearly
      // alongside/passing). Inside the bubble the target speed drops below the
      // car ahead, proportional to how far in we are, so we settle at the bubble
      // edge instead of closing to a hit. This is what stops the field
      // rear-ending itself into a damage cascade over a full race. The launch
      // phase uses a tighter bubble so the pack doesn't all lift at once on the
      // run to turn 1 (the old over-eager version handed the player the lead).
      // Treat the car ahead as a moving obstacle and cap our speed to what we
      // can physically brake down to ITS speed before we reach it — the same
      // backward-pass maths the velocity profile uses for corners. This makes a
      // rear-end impossible while we're lined up behind it, whatever it does
      // (brakes for a corner, is damaged and crawling, etc). It naturally eases
      // off early on a straight and only bites hard when we're genuinely closing
      // too fast. Using the 3-D distance (not just along-track progress) so it
      // holds through corners where the two differ.
      const blocked = latOff < (ahead === dodgeCar ? 2.7 : 3.0);
      // a lunge is called off the moment the two cars start to converge
      if (this._lunge && latOff < 2.6) this._lunge.abort = true;
      if (blocked) {
          const parked = ahead === dodgeCar && ahead.speed < 3 && this._dodgeFree;
        const minGap = parked ? 3.4 : ahead === dodgeCar ? (ahead.speed < 3 ? 7.5 : 5.8) : tucked ? 6.6 - 0.9 * this.P.risk : 7;   // ~1.5 car lengths of buffer
        const eff = Math.max(0, aheadGap - minGap);
        const DEC = 17;                          // firm, comfortably achievable
        const maxApproach = Math.max(parked && aheadGap > 3 ? aiCreep(latOff, aheadGap) : 0, Math.sqrt(ahead.speed * ahead.speed + 2 * DEC * eff));
        vAllow = Math.min(vAllow, maxApproach);

      }
      // ---- attacking: pick the moment, then commit or back out ----
      // BUILD 103. It used to dive for the inside whenever it was roughly as
      // fast and within 24 m — anywhere on the lap, every lap — and the dive
      // dropped the following brake (it was "not lined up" any more), so it
      // arrived at the turn-in point on top of the car ahead. Now:
      //  * never race a car that is LAPPING us (it was just let by on blue
      //    flags) — and a lapped car is only "attacked" to pass it cleanly
      //  * a move starts on a straight, needs real pace (closing, DRS or the
      //    tow), and only into a braking zone close enough to get there
      //  * if it isn't at least a third alongside by the time braking starts,
      //    it aborts, tucks back in and keeps the following brake
      const huntingRival = this.rivalTarget && ahead === this.rivalTarget;
      const lappingUs = aheadLaps > 0;
      // BUILD 123: what this fight is worth (title / championship neighbours,
      // lead, podium, last point, teammate, closing laps) and who we are
      const Sa = huntingRival ? 1 : (aheadLaps === 0 ? aiStakes(car, ahead) : 0);
      const aggr = aiAggr(this.driver);
      // just been passed by this car: the counter-attack window (switchback)
      const counter = this._counter && this._counter.t > 0 && this._counter.target === ahead ? this._counter : null;
      const cornering = cs[idx] < 90 || (this._latDem || 0) > 10;
      const backmarker = aheadLaps < 0;                          // a car we're lapping
      const pace = backmarker || closing > (counter ? 0.1 : 0.7 - 0.4 * Sa) || car.drsOpen || (car.tow || 0) > (counter ? 0.15 : 0.4);
      const overlapAhead = aheadGap < carLen * 0.67;            // our nose past its rear third
      if (lappingUs || this.laneBlend < 1 || (this.rcNeutral && !this.rcRestartNear) || this.yellow) { this.attack = null; this._setup = null; this.rcState = 'LINE'; }
      else if (this.rcState !== 'CLEAR') {
        const P = this.P, evalNow = this._tick % AI_RC.evalEvery === 0;
        // the target is in trouble: off, locked up or well off its pace
        const tp = prof[ahead.trackIdx];
        const hurt = !!(ahead.offTrack || ahead.locked || (ahead.speed < 0.86 * tp && (ahead.decelNow || 0) < 6));
        const look = () => ({ otherLat, edge, cars: allCars, roadGap, gap: aheadGap, dBrake, v, closing, inside: insideSign, wet: wetness,
          loose: (counter ? 1.5 : 0) + (hurt ? 1 + 3 * P.pounce : 0) + (this._setup && this._setup.wild ? 3 : 0) });
        // how much evidence this driver wants for this fight
        const need = () => AI_RC.need - 0.24 * (P.aggression - 0.5) - 0.28 * (P.risk - 0.5) - 0.12 * Sa
          - (counter ? 0.12 : 0) - (hurt ? 0.08 + 0.22 * P.pounce : 0) - (this._setup && this._setup.wild ? 0.22 : 0);
        const range = (counter ? 32 : AI_RC.range + 8 * Sa) * (0.8 + 0.4 * P.aggression) + (hurt ? 8 * P.pounce : 0);
        // SETUP: a chance is there. Watch it, then pick the better side and go.
        const chance = !this.attack && !((this.attackCool || 0) > (counter ? 1.5 : 0)) && !cornering && (pace || (hurt && P.pounce > 0.5)) && aheadGap < range
          // when: late enough on the straight to finish it into the braking
          // zone (until then, stay tucked in the tow) — or now, with real
          // speed in hand
          && (backmarker || dBrake < (counter ? 240 : v * (AI_RC.pull + 0.8 * (P.aggression - 0.5))) || closing > 2.5);
        this._tuck = !cornering && !this.attack && aheadGap < 26 && dBrake > 70 && !backmarker;
        if (!chance) { if (this._setup && (this.attack || (this._setup.lost = (this._setup.lost || 0) + dt) > 0.6)) { this._setup = null; if (!this.attack) this.rcState = 'LINE'; } }
        else {
          if (!this._setup || this._setup.target !== ahead) {
            this._setup = { target: ahead, t: 0, wild: P.wild > 0 && this.rnd() < P.wild };
            this.rcState = 'SETUP'; this.rcStats.setup++;
          }
          const su = this._setup; su.t += dt; su.lost = 0;
          // (no waiting about: a lapped car, a counter-attack, a rival in
          // trouble, or a braking zone that's nearly here)
          const wait = backmarker || counter || (hurt && P.pounce > 0) || dBrake < v * 1.1 ? 0 : AI_RC.setup * P.patience;
          if (su.t >= wait && (evalNow || su.t <= dt)) {
            let side = null;
            if (backmarker) side = -(Math.sign(otherLat) || insideSign);   // it moves over for blue flags: go by on the other side
            else {
              const x = look(), si = this.scoreMove(ahead, insideSign, x), so = this.scoreMove(ahead, -insideSign, x), best = Math.max(si, so);
              if (best >= need()) side = si >= so ? insideSign : -insideSign;
            }
            if (side != null) {
              // will this one be a lunge (brake later than it should)? More
              // often from the aggressive, and when it matters
              const lc = backmarker ? 0 : 0.12 + 0.45 * aggr + 0.30 * Sa + (counter ? 0.15 : 0);
              this.attack = { target: ahead, side, inside: insideSign, t: 0, need: need(), lunge: !AI_CTRL.noLunge && this.rnd() < lc ? (1.5 + 3 * Math.min(1, 0.45 * aggr + 0.55 * Sa)) * (0.7 + 0.6 * P.risk) : 0 };
              this._setup = null; this.rcState = 'ATTACK'; this.rcStats.attack++;
            }
          }
        }
        if (this.attack) {
          const at = this.attack;
          at.t += dt;
          // the door shuts: change sides once, early, if the other one is
          // open — otherwise it's over
          let shut = false;
          if (evalNow && !backmarker && !overlapAhead && !at.lunged && t.width / 2 - at.side * otherLat - 1.0 < AI_RC.room - 0.3) {
            shut = true;
            if (!at.switched && dBrake > 80 && this.scoreMove(ahead, -at.side, look()) >= at.need) { at.side = -at.side; at.switched = true; shut = false; }
          }
          if (overlapAhead || (this.rcState === 'SIDE' && aheadGap < carLen * 1.2)) { if (!at.sided) { at.sided = true; this.rcStats.side++; } this.rcState = 'SIDE'; }
          else if (this.rcState !== 'COMMIT' && dBrake < 70 && aheadGap < carLen * 1.6 && latOff > 2.2) { if (!at.commit) { at.commit = true; this.rcStats.commit++; } this.rcState = 'COMMIT'; }
          // the lunge: down the inside, off its racing line and at least half
          // a car length up its gearbox as the braking zone arrives — brake
          // later than the plan says. (Never from directly behind: that's
          // just a rear-ending.)
          if (at.commit && !at.late && !at.lunged && at.side === insideSign && latOff > 2.7) {
            // committed down the inside: brake a touch later than usual
            at.late = true;
            this._lunge = { m: (1 + 3 * P.risk) * (1 - 0.6 * wetness), t: 2.6 };
          }
          if (at.lunge > 0 && !at.lunged && at.side === insideSign && latOff > 2.9 && aheadGap < carLen * 1.4 && dBrake < 70) {
            at.lunged = true;
            this._lunge = { m: at.lunge, t: 2.6 };
            this.lunges = (this.lunges || 0) + 1;
          }
          // ABORT: not alongside by the time braking starts, or the move is over
          // (a lunge commits from half a car length back, not a third alongside)
          // (OUTLAP 2.2: a committed move down the inside, a full car's width
          // clear of him, may finish UNDER braking — it's settled at turn-in.
          // The old rule gave up as braking began, so only a car already
          // alongside on the straight ever got by.)
          const turnIn = cs[idx] < Math.max(30, v * 1.2);
          at.deep = !!(at.commit && at.side === insideSign && latOff > 2.7 && aheadGap < 5.5 + 3 * P.risk - 2 * wetness && !turnIn);
          const late = !backmarker && (dBrake < Math.max(18, v * 0.35) || turnIn) && !overlapAhead && !at.deep && !(at.lunged && aheadGap < carLen * 1.4);
          if (late || shut || at.t > (backmarker ? 20 : overlapAhead ? 14 : 8) || (closing < -3 && !overlapAhead)) {
            this.attack = null; this.attackCool = backmarker ? 0.5 : AI_RC.cool * (0.5 + P.patience);
            this.rcState = 'ABORT'; this.rcStats.abort++;
            if (this._lunge && !overlapAhead) this._lunge = null;
            // he's gone in tight to keep us out: a wide entry and the better
            // exit are on — the switchback
            if ((late || shut) && !backmarker && aheadGap < 9 && otherLat * insideSign > 0.8 && this.rnd() < 0.05 + 0.25 * P.aggression + 0.25 * P.risk) {
              this._counter = { target: ahead, t: 6, side: insideSign };
              this.attackCool = Math.min(this.attackCool, 1.4); this.rcStats.switchback++;
            }
          }
          else if (!((this._latDem || 0) > 10 && !overlapAhead)) combatLane = at.side * edge * (at.side === insideSign ? 1 : 0.85);
        } else if (this.rcState === 'ABORT' && !((this.attackCool || 0) > 0)) this.rcState = 'LINE';
      }
      // the switchback: just passed, and the car that did it is a few metres
      // up the road through the corner — cross behind it to the other side,
      // for the better exit and a run at it down the next straight
      if (counter && !this.attack && cornering && aheadGap < 18 && combatLane == null) {
        combatLane = -counter.side * edge * 0.55;
      }
      // until we're properly alongside, keep the right to stop behind it:
      // the following brake applies even while offset for a move
      if (!blocked && !overlapAhead && !(backmarker && latOff > 3.6) && (dBrake < 60 || cornering) && !(this.attack && this.attack.deep) && !(this._dodge && this._dodge.car === ahead)) {
        const eff = Math.max(0, aheadGap - 4);
        vAllow = Math.min(vAllow, Math.sqrt(ahead.speed * ahead.speed + 2 * 15 * eff));
      }
    } else { this._setup = null; if (this.rcState !== 'CLEAR') { this.attack = null; this.rcState = 'LINE'; } }
    if (this.rcState === 'CLEAR' && !this.attack) this.rcState = 'LINE';

    // Title rival defending: watches the player in the mirrors from further
    // back and covers the inside before they're alongside (still one move,
    // and never squeezes a car that's already >=50% alongside — FIA rule below).
    if (this.rivalTarget && !behind) {
      const rg = car.totalDist - this.rivalTarget.totalDist;
      if (rg > 0 && rg < 30 && this.rivalTarget.speed > v - 1) combatLane = insideSign * edge * 0.6;
    }
    // ---- defending: ONE move per straight, decided once and held ----
    // (OUTLAP 2.2) A car closing in the mirrors on the way to a braking zone:
    // how near it gets before we react, and whether we do, is the driver's
    // character and what the place is worth. We cover the inside of the
    // corner that's coming, never the piece of road he already has.
    if (cs[idx] < 78) this._defUsed = false;                  // a corner: the next straight is a new one
    if (this._def) {
      const d = this._def, g = roadGap(d.car);
      // (door shut and he isn't alongside: back to the proper line for the
      // corner, or covering costs more than it saves)
      if (cs[idx] < 78 || (dBrake < 45 && g < -7) || g > 0 || g < -34 || this.rcNeutral || this.blueFor || this.attack || d.car.inPit || d.car.pitBound) this._def = null;
    }
    if (!this._def && !this._defUsed && mirror && !this.attack && !AI_CTRL.noMirror && this._tick % AI_RC.evalEvery === 0
        && this.laneBlend >= 1 && !this.rcNeutral && !this.blueFor && !this.yieldTo && !this._dodge && !this.yellow
        && dBrake > 40 && dBrake < v * (AI_RC.coverWhen + 0.5 * (this.P.defending - 0.5)) && (this._latDem || 0) < 6 && mirror.speed > v - 0.5 && !mirror.pitBound) {
      const Sm = aiStakes(car, mirror), reach = AI_RC.cover * (0.5 + this.P.defending) + 14 * Math.max(0, Sm - 0.4);
      if (mirrorGap < reach) {
        const mLat = t.lateral(mirror.x, mirror.z, mirror.trackIdx);
        const his = mirrorGap < 6 && Math.sign(mLat - myLatF) === insideSign && Math.abs(mLat - myLatF) > 1.6;
        this._defUsed = true;                                   // the decision is made for this straight
        if (!his && this.rnd() < 0.70 * this.P.defending + 0.15 * Sm) { this._def = { car: mirror, side: insideSign }; this.rcStats.cover++; }
      }
    }
    if (this._def && combatLane == null) combatLane = this._def.side * edge * AI_RC.coverLane;
    // never defend against a car that is lapping us — that's what blue
    // flags are for (and it has usually just been waved through)
    if (behind && behindLaps > 0) behind = null;
    this._pressured = !!(behind && behindGap < 15);
    // pressure that builds: seconds with a car filling the mirrors (decays
    // twice as fast once it drops back), and what that fight is worth
    if (behind && behindGap < 14 && v > 20) { this._pressT = (this._pressT || 0) + dt; this._pressS = aiStakes(car, behind); }
    else this._pressT = Math.max(0, (this._pressT || 0) - 2 * dt);
    // just been passed? The car that was in the mirrors is now up the road:
    // open a counter-attack window on it (aggressive drivers almost always
    // have a go back; the calm ones when it matters)
    if (!AI_CTRL.noCounter && this._lastBehind && ahead === this._lastBehind && aheadGap > 2 && aheadGap < 15 && !this.rcNeutral && aheadLaps === 0 && !ahead.inPit && !car.inPit
        && !(this._counter && this._counter.target === ahead)) {
      const want = aiAggr(this.driver) * 0.8 + aiStakes(car, ahead) * 0.6;
      if (this.rnd() < Math.min(0.95, 0.25 + want)) {
        const aLat = t.lateral(ahead.x, ahead.z, ahead.trackIdx);
        this._counter = { target: ahead, t: 6, side: Math.sign(aLat - myLatF) || 1 };
        this.counters = (this.counters || 0) + 1;
      }
    }
    if (this._counter) { this._counter.t -= dt; if (this._counter.t <= 0 || this.rcNeutral) this._counter = null; }
    // (clearly behind — two cars side by side swap "ahead" and "behind" every
    // frame, and that's not a pass) — kept until it's clearly gone
    if (behind && behindGap > 3) this._lastBehind = behind;
    else if (!behind && !(mirror && mirrorGap < 20)) this._lastBehind = null;
    if (this._lastBehind && ahead === this._lastBehind && aheadGap > 2) this._lastBehind = null;
    if ((ahead && aheadGap < Math.max(20, v * 1.0)) || (behind && behindGap < 8) || this._guard > 0) this._trafT = 1.5;
    if (behind) {
      const attLat = t.lateral(behind.x, behind.z, behind.trackIdx);
      const overlap = 1 - Math.min(1, behindGap / carLen); // 1 = fully alongside
      // (BUILD 108: his side of ME — was his side of the road, so with both
      // cars on the same half "leaving room" could steer into him)
      const attSide = Math.sign(attLat - myLatF) || 1;
      if (overlap >= 0.5) {
        // FIA: a car >=50% alongside is entitled to room — do not squeeze it off
        if (combatLane == null) combatLane = baseLane;
        combatLane -= attSide * 0.7; // yield a little space on the attacker's side
      }
      // (OUTLAP 2.2) He's alongside on the INSIDE as we turn in: it's his
      // corner. Either concede it (lift, slot in behind, try the exit) or hang
      // it out round the outside — one decision per corner. Before this the
      // outside car always kept its foot in, and its wider line nearly always
      // won the place back.
      const turning = cs[idx] < 78 || dBrake < 35;
      if (overlap >= 0.35 && attSide === insideSign && turning && !(this._openT > 0) && !(laneAhead && laneGap < 12) && !(this._cede && this._cede.car === behind)) {
        const p = 0.80 - 0.45 * this.P.defending + 0.20 * (0.5 - this.P.risk) - 0.15 * (this._pressS || 0);
        this._cede = { car: behind, give: this.rnd() < p, t: 4 };
        if (this._cede.give) this.rcStats.cede = (this.rcStats.cede || 0) + 1;
      }
    }
    if (this._cede) {
      const c = this._cede, g = roadGap(c.car); c.t -= dt;
      if (c.t <= 0 || g > 5 || g < -9) this._cede = null;
      else if (c.give) vAllow = Math.min(vAllow, Math.max(8, 0.85 * prof[idx], c.car.speed - (g < 0 ? 1.2 : 0.4)));   // (a lift, never a crawl)
    }

    // Blue flags (set by main.js): a car is about to lap us. Stop fighting,
    // get off the racing line on the side away from it, and lift a little so
    // it's past within a few hundred metres.
    // (BUILD 124: the same when we owe a car a place we gained off the track)
    if (this.blueFor || this.yieldTo) {
      const lp = this.blueFor || this.yieldTo;
      const myLat = t.lateral(car.x, car.z, car.trackIdx);
      const hisLat = t.lateral(lp.x, lp.z, lp.trackIdx);
      const lineHere = rl ? rl[kAhead] : 0;
      // give it the racing line: move to the side of the road away from the line
      // (or away from the lapping car if it has already picked a side)
      // (OUTLAP 2.2: chosen once for each car that laps us — re-picking it every
      // frame could swap sides right in front of it)
      const away = this.blueBy === lp && this.blueSide ? this.blueSide : Math.abs(hisLat - myLat) > 1.2 ? Math.sign(myLat - hisLat) : -(Math.sign(lineHere) || 1);
      combatLane = away * edge * 0.85;
      const gapB = Math.hypot(lp.x - car.x, lp.z - car.z);
      if (gapB < 45) vAllow *= 0.92;          // lift and let it by
      this.blueSide = away; this.blueBy = lp; this.blueHold = 3;
    } else if (this.blueHold > 0 && this.blueBy) {
      // just been lapped: stay on our side until the lapping car is clear
      // ahead (2+ car lengths), THEN rejoin the line — no swinging back
      // across its rear wheels
      const g = roadGap(this.blueBy);
      if (g > 0 && g < 12) { combatLane = this.blueSide * edge * 0.75; vAllow = Math.min(vAllow, Math.max(10, this.blueBy.speed - 0.5)); }
      else if (g >= 12 || g < -20) this.blueHold -= dt;
      if (g >= 12) this.blueHold = Math.min(this.blueHold, 0.6);
      if (this.blueHold <= 0) this.blueBy = null;
    }
    // Rejoining after running wide (OUTLAP 2.2): with a car coming, come back
    // on at our own edge of the road and stay there until it has gone by
    const wide = !car.inPit && Math.abs(myLatF) > t.width / 2 + 1.9 && v > 5;
    if (wide) { if (!this._wide) this.rcStats.rejoin++; this._rejoin = { side: Math.sign(myLatF), t: 4 }; }
    this._wide = wide;
    if (this._rejoin) {
      const r = this._rejoin; r.t -= dt;
      let coming = false;
      for (const o of allCars) {
        if (o === car || o.finished || o.dead || o.inPit) continue;
        const g = roadGap(o);
        if (g > 3 || g < -45) continue;
        if (g > -7 || (o.speed > v + 1 && -g / (o.speed - v) < 2.2)) { coming = true; break; }
      }
      if (!coming || r.t <= 0) this._rejoin = null;
      else if (combatLane == null) combatLane = r.side * edge;
    }
    // Rejoining from the pit lane (BUILD 110): stay on the pit-exit side of
    // the road until the next corner is done — F1's pit-exit line. Swinging
    // straight across to the racing line had cars crossing the whole track
    // into turn 1 (Singapore) and sliding off in the wet.
    if (this._pitOut && this._pitOut.side == null) this._pitOut.side = Math.sign(myLatF) || 1;
    if (this._pitOut) {
      this._pitOut.d += v * dt;
      if (this._pitOut.d > 450 || (this._pitOut.d > 150 && (this._latDem || 0) < 3 && Math.abs(t.curv[kAhead]) < 0.003)) this._pitOut = null;
      else if (combatLane == null) combatLane = this._pitOut.side * edge * 0.85;
    }
    // BUILD 124: a car ahead heading for the pits will be on the pit side and
    // braking into the lane — stay off that side of the road behind it
    if (combatLane == null && ahead && ahead.pitBound && !car.pitBound && aheadGap < 140 && aheadLaps === 0)
      combatLane = Math.max(baseLane, Math.min(edge, 1.5));
    let targetLane = combatLane != null ? combatLane : baseLane;
    this._dbgCombat = combatLane;
    // pit approach (set by main.js): hold the pit-lane side of the track
    if (this.laneOverride != null) targetLane = this.laneOverride;
    targetLane = Math.max(-edge, Math.min(edge, targetLane));
    // Don't cut back across the nose of a much slower car ahead (BUILD 109): a
    // car beside a bad starter's lane, heading back to its line, swung right
    // into it. Stay on our side of it until we're past.
    if (this.laneOverride == null && !AI_CTRL.noCutBack) {
      for (const o of allCars) {
        if (o === car || o.finished || o.dead || o.inPit) continue;
        const g = roadGap(o);
        if (g <= 4 || g > 40) continue;
        if (!((this.laneBlend < 1 && o.speed < v - 3) || o.speed < 0.7 * prof[o.trackIdx] - 1)) continue;
        if (this.rcNeutral && o.speed > 0.5 * (this.rcCap || v)) continue;
        const oLat = t.lateral(o.x, o.z, o.trackIdx), dMe = myLatF - oLat;
        if (Math.abs(dMe) < 2.0) continue;          // behind it: following / going round handle that
        if (Math.abs(targetLane - oLat) < 2.9 || Math.sign(targetLane - oLat) !== Math.sign(dMe))
          targetLane = Math.max(-edge - 0.4, Math.min(edge + 0.4, oLat + Math.sign(dMe) * 2.9));
      }
    }
    // Side guard. Whatever line it wants (racing line, a dive, the fan-out off
    // the grid), a car must not move across into one that is alongside it —
    // that is how a three-wide turn 1 became a train of contacts. Hold at least
    // a car's width (+margin) from anything overlapping, and if there's no room
    // on the road, back out of it instead of squeezing.
    if (this.laneOverride == null) {
      const myLat = t.lateral(car.x, car.z, car.trackIdx);
      // (three-wide past a bad starter: real drivers squeeze to ~1 m apart)
      const SEP = this._dodge ? Math.min(3.0, AI_CTRL.sep || 3.4) : (AI_CTRL.sep || 3.4);
      // (BUILD 109: every car alongside bounds the lane at once — one at a
      // time, the last car checked won, and a car three-wide between two
      // others was pushed into one of them)
      let lo = -edge - 0.4, hi = edge + 0.4, loT = lo, hiT = hi, anyNear = false;
      const near = [];
      for (const o of allCars) {
        if (o === car || o.finished || o.dead || o.inPit) continue;
        const g = roadGap(o);
        if (Math.abs(g) > 6.5) continue;
        if (Math.hypot(o.x - car.x, o.z - car.z) > 12) continue;
        const oLat = t.lateral(o.x, o.z, o.trackIdx);
        // a car alongside: steer by the absolute lane until it's clear (the
        // line's own swing across the road must not carry us into it)
        if (Math.abs(g) < 5.5 && Math.abs(myLat - oLat) < SEP + 1.2) this._guard = 0.6;
        if (Math.abs(targetLane - oLat) < SEP) anyNear = true;
        const side = (this._dodge && this._dodge.car === o ? Math.sign(this._dodge.lane - oLat) : 0) || Math.sign(myLat - oLat) || (myLat >= 0 ? 1 : -1);
        if (side > 0) { lo = Math.max(lo, oLat + SEP); loT = Math.max(loT, oLat + 2.9); }
        else { hi = Math.min(hi, oLat - SEP); hiT = Math.min(hiT, oLat - 2.9); }
        near.push({ o, g });
      }
      if (anyNear || targetLane < lo || targetLane > hi) {
        this._guard = 0.6;
        if (lo <= hi) targetLane = Math.max(lo, Math.min(hi, targetLane));
        else if ((this._dodge || this.laneBlend < 1) && loT <= hiT) targetLane = (loT + hiT) / 2;   // three-wide, tight
        else {
          // boxed in: stay put and drop back rather than squeeze through
          targetLane = Math.max(-edge - 0.4, Math.min(edge + 0.4, myLat));   // (never hold a lane off the road)
          // (OUTLAP 2.2: only for a car that's AHEAD of us, by however
          // little. It was mutual: two rows side by side each backed off from
          // the other and crawled round at 37 km/h for over a minute.)
          for (const n of near) if (n.g > 0) vAllow = Math.min(vAllow, Math.max(10, n.o.speed - 1.5));
        }
      }
    }
    // is the road round the parked car ours yet, or is someone alongside?
    this._dodgeFree = !!(this._dodge && Math.abs(targetLane - this._dodge.lane) < 0.7);
    this.laneOffsetNow = this.laneOffsetNow == null ? targetLane : this.laneOffsetNow;
    // (moving across for the pit entry at speed: gently — with the AI on the
    // same grip as you, a 6 m dart at 220 km/h slid it off at Parabolica)
    const laneRate = this.laneOverride != null && v > 40 ? 1.4 : (this._dodgeFree && this._dodge.car.speed < 3 ? 12 : this._guard > 0 ? (AI_CTRL.guardRate || 3) : 3);
    this.laneOffsetNow += (targetLane - this.laneOffsetNow) * Math.min(1, laneRate * dt);
    // the deliberate offset from the racing line (a move, a defence, room for a
    // car alongside), smoothed on its own — so it carries along the line's
    // shape without picking up the lag of following the line itself
    // (bounded: holding a lane while the line swings 7 m across the road for
    // the next corner stretched it to the far side, and the car followed it
    // off — Les Combes on lap 1. Without a car alongside, rejoin the line briskly.)
    { // through corners keep close to the line (a car alongside is given room
      // by the speed plan below, not by leaving the line for the far side);
      // the big lane changes for a move happen on the straights
      // a "bend" by how hard the line is turning at this speed — flat-out
      // sweepers (Eau Rouge, Pouhon, 130R) count, not just slow corners
      const kapL = (LD && LD.kap) || t._lineKappa;
      let latDem = 0;
      if (kapL) for (let q = 0; q <= 3; q++) { const kk = (idx + Math.round(q * (kAhead - idx + N) % N / 3)) % N; latDem = Math.max(latDem, v * v * Math.abs(kapL[kk])); }
      this._latDem = latDem;
      const maxRel = latDem > 14 ? 1.2 : latDem > 6 ? 2.2 : 3.5;
      const want = Math.max(-maxRel, Math.min(maxRel, rl ? targetLane - rl[kAhead] : 0));
      const rr = this._guard > 0 ? (AI_CTRL.guardRate || 3) : (combatLane != null ? 3 : 5);
      this._relOff = this._relOff == null ? want : this._relOff + (want - this._relOff) * Math.min(1, rr * dt); }
    // Off the racing line in a corner (alongside another car, a move, a
    // defence) the car is on a different radius — on the inside of a hairpin a
    // much TIGHTER one. Plan the speed for the lane actually being driven, a
    // second or so ahead, with the braking to get there (BUILD 107: a car
    // squeezed onto the inside used to carry racing-line speed, run wide and
    // lean on the car outside it).
    // (BUILD 110: plan for where the car IS, not just where it's heading — a
    // car still 4 m off the line from an abandoned move, or squeezed wide,
    // used to brake for the line's corner speed and run off in the wet)
    const offNow = rl ? myLatF - rl[idx] : 0;
    // (a metre of ordinary tracking error is not a different line)
    const offX = Math.sign(offNow) * Math.max(0, Math.abs(offNow) - (1.2 - 0.9 * Math.min(1, wetness / 0.6)));
    const relPlan = Math.abs(offX) > Math.abs(this._relOff || 0) ? offX : (this._relOff || 0);
    if (rl && Math.abs(relPlan) > 0.6) {
      const segQ = t.length / N, span = Math.ceil(Math.max(40, v * 1.4) / segQ);
      const latK = 17.6, aeroK = 0.0104 * (t.aeroDf || 1), capL = 53 * (t.aeroDf || 1);
      const gScale = (this._planGrip || 1) * caution * caution;               // the car's grip right now
      const dec = brakeGripAt(Math.max(v, 1), t.aeroDf) * 0.85 * (car.assists && car.assists.absEff || 0.94);
      for (let q = 0; q < span; q += 3) {
        const k = (idx + q) % N, kc = t.curv[k];
        if (Math.abs(kc) < 2e-3) continue;
        const laneK = Math.max(-lineEdge0, Math.min(lineEdge0, rl[k] + relPlan));
        const R = 1 / Math.abs(kc) - laneK * Math.sign(kc);
        const Rl = 1 / Math.abs(kc) - rl[k] * Math.sign(kc);
        if (R >= Rl - 0.3) continue;                      // not tighter than the line there
        // closed form of v²/R = min(capL, latK + aeroK·v²)·g (bisection only
        // when the steering lock, not grip, is the limit — hairpins)
        const g2 = gScale * sk.corner * sk.corner, Rm = Math.max(1, R);
        const den = 1 / Rm - aeroK * g2;
        let lo = Math.min(100, Math.sqrt(capL * g2 * Rm), den > 1e-9 ? Math.sqrt(latK * g2 / den) : 100);
        if (typeof steerLockAt === 'function' && R < 3.2 / Math.tan(steerLockAt(lo))) {
          let a = 3, b = lo;
          for (let it = 0; it < 12; it++) { const m = (a + b) / 2; if (R >= 3.2 / Math.tan(steerLockAt(m))) a = m; else b = m; }
          lo = a;
        }
        const cap = Math.sqrt(lo * lo + 2 * dec * q * segQ);
        if (cap < vAllow) vAllow = cap;
      }
    }
    // Off-line penalty: the velocity profile's corner speeds assume the racing
    // line. A car diving down the inside or running a defensive line through a
    // corner is on a tighter radius and must carry less speed, or it runs wide
    // and collects track-limit strikes (the Austria traffic penalties).
    {
      const rlNow = rl ? rl[idx] : 0;
      const offLine = Math.abs(this.laneOffsetNow - rlNow);
      const inCorner = cs[idx] < 90;
      if (inCorner && offLine > 0.8) {
        vAllow *= 1 - 0.05 * Math.min(1, (offLine - 0.8) / 4);
      }
    }

    // Running-wide guard. Higher difficulties plan closer to the limit, so any
    // pursuit error costs more road — which is why Elite was ending up SLOWER
    // than Pro at Monza and China: it ran wide, and an excursion costs far more
    // than the extra corner speed earns. Bleed speed as the car approaches the
    // white line so it self-corrects before it runs out of track.
    {
      const latNow = Math.abs(t.lateral(car.x, car.z, car.trackIdx));
      // (BUILD 107: the line now uses the full width — the outside wheels on
      // the kerb — so the guard starts just past the white line, not 1.2 m inside it)
      const warn = t.width/2 + AI_CTRL.warn;
      if (latNow > warn) {
        const over = Math.min(1, (latNow - warn) / 1.6);
        vAllow = Math.min(vAllow, Math.max(14, v * (1 - 0.30 * over)));
      }
    }

    // Racing the title rival: a touch more commitment (~0.8% more speed) while
    // within ~150m of the player on the road.
    // (the push in a fight that matters is applied to the plan, up top — not
    // here, after the following limits, where it let a car creep into the
    // gearbox of the one it was fighting)
    this._pushS = (this.rivalTarget && Math.abs(this.rivalTarget.totalDist - car.totalDist) < 150) ? 2
      : (ahead && aheadGap < 40 && aheadLaps === 0 && !AI_CTRL.noPush) ? Math.max(0, aiStakes(car, ahead) - 0.4) / 0.6 : 0;

    // pit approach speed cap (set by main.js): arrive at the pit entry slowly
    if (this.speedCap != null) vAllow = Math.min(vAllow, this.speedCap);
    // Race Control (BUILD 111): VSC / safety car pace
    if (this.rcCap != null) vAllow = Math.min(vAllow, this.rcCap);
    // no overtaking while neutralised: the car ahead (any lane) sets the pace
    // once we've caught it — unless it's in trouble or heading into the pits
    if (this.rcNeutral && ahead && ahead !== this.rcPassOk && !ahead.pitBound && !ahead.inPit && ahead.speed > 0.5 * (this.rcCap || v)) {
      // (a restart under way: right up in its tow, ~1.5 car lengths back)
      const hold = this.rcRestart ? 7 : 9, dec = this.rcRestart ? 8 : 6;
      vAllow = Math.min(vAllow, Math.sqrt(ahead.speed * ahead.speed + 2 * dec * Math.max(0, aheadGap - hold)));
    }

    // ---- steering ----
    // BUILD 107: curvature FEED-FORWARD from the racing line (turn the wheel as
    // much as the line bends, scaled by what full lock gives right now — the
    // grip the driver feels) plus pure-pursuit FEEDBACK at a short look-ahead
    // to correct the error. The old pure pursuit alone needed a long look-ahead
    // to be stable, which cut every corner (early apex, 1-2 m wide on exit), and
    // its 88% steer cap meant it could never use the car's full grip.
    // the racing line may use the road out to the kerbs; the pit approach keeps
    // the old margin (the pit-entry wall is right there)
    const lineEdge = this.laneOverride != null ? edge : t.width / 2 - 0.5;
    const lane = Math.max(-lineEdge, Math.min(lineEdge, this.laneOffsetNow));
    const segL = t.length / N;
    const onLine = combatLane == null && this.laneOverride == null && this.laneBlend >= 1;
    const lookFB = Math.min(AI_CTRL.lookMax, Math.max(AI_CTRL.lookMin, v * AI_CTRL.look));
    const kFB = (idx + Math.ceil(lookFB / segL)) % N;
    // aim at the chosen lane, carried along the SHAPE of the line: the offset
    // from the racing line we want (zero on the line; the side guard, a move,
    // a defence or the pit approach shift it) applied at the feedback point
    const relOff = this._relOff || 0;
    if (this._guard > 0) this._guard -= dt;
    const guarded = this._guard > 0;
    const laneFB = rl && this.laneOverride == null && !guarded ? Math.max(-lineEdge, Math.min(lineEdge, rl[kFB] + relOff)) : lane;
    const target = t.posAt(kFB, laneFB);
    const dx = target.x - car.x, dz = target.z - car.z;
    const targetAng = Math.atan2(dx, dz);
    let da = targetAng - car.heading;
    while (da > Math.PI) da -= 2*Math.PI;
    while (da < -Math.PI) da += 2*Math.PI;
    let ff = 0;
    const kap = LD ? LD.kap : t._lineKappa;
    if (kap && car._yawCap > 1e-3 && v > 3) {
      const kFF = (idx + Math.ceil(Math.max(1, v * AI_CTRL.preview) / segL)) % N;
      ff = (v * kap[kFF]) / car._yawCap * (this.laneOverride == null && !guarded ? 1 : AI_CTRL.ffOff);
    }
    let steer = Math.max(-1, Math.min(1, ff + da * AI_CTRL.gain));
    // In traffic — a car alongside, racing for position, the grid fan-out or
    // the pit approach — steer the calm way: aim at the chosen lane a long way
    // ahead (pure pursuit, no line feed-forward) so the car holds its lane and
    // gives room instead of following the racing line's swing across the road.
    if (AI_CTRL.traffic && (AI_CTRL.forceTraffic || guarded || combatLane != null || this.laneBlend < 1 || this.laneOverride != null)) {
      // (jinking out from behind a slow car: a short look, a sharp turn)
      const lookT = Math.min(40, Math.max(this._dodge && v < 25 ? 4 : 9, v * 0.40));
      const kT = (idx + Math.ceil(lookT / segL)) % N;
      const tgt = t.posAt(kT, lane);
      let d2 = Math.atan2(tgt.x - car.x, tgt.z - car.z) - car.heading;
      while (d2 > Math.PI) d2 -= 2*Math.PI;
      while (d2 < -Math.PI) d2 += 2*Math.PI;
      let cap = 0.92 + 0.08 * Math.max(0, Math.min(1, (25 - v) / 10));
      // BUILD 107: in a fast sweeper add the turn the lane itself needs
      // (feed-forward from the centreline's curvature at this offset). Pursuit
      // alone steered about half what Pouhon or Eau Rouge needs at 270 km/h and
      // ran the car wide off the road. Slow corners and straights: unchanged.
      const w = Math.max(0, Math.min(1, ((this._latDem || 0) - 6) / 8)) * (AI_CTRL.ffT != null ? AI_CTRL.ffT : 1);
      if (w > 0 && t.curv && car._yawCap > 1e-3 && v > 3) {
        const kM = (idx + Math.ceil(lookT * 0.5 / segL)) % N;
        const kc = t.curv[kM], den = 1 - lane * kc;
        if (den > 0.2) {
          const kapLane = -kc / den;
          d2 -= w * lookT * kapLane * 0.5;              // the angle pursuit sees when ON the lane
          steer = w * (v * kapLane) / car._yawCap + d2 * 3.4;
          cap += (1 - cap) * w;
        } else steer = d2 * 3.4;
      } else steer = d2 * 3.4;
      steer = Math.max(-cap, Math.min(cap, steer));
    }
    if (AI_CTRL.debug) this._dbg = { ff, da, vAllow, kapNow: kap ? kap[idx] : 0 };

    // small human wobble
    this.noise += dt;
    steer += Math.sin(this.noise*1.3) * 0.01 * (1-this.driver.skill);

    // ---- throttle/brake ----
    // crisp pedal work: hold full throttle right up to the limit, then brake
    // hard. (The old half-throttle band and soft braking cost several s/lap.)
    let throttle = 0, brake = 0;
    const margin = vAllow - v;
    if (margin > 0.6) throttle = 1;
    else if (margin > 0) throttle = 0.65;   // feathering at the limit
    else if (margin > -0.6) throttle = 0.2; // hold speed through the corner
    else brake = Math.min(1, -margin * 0.45);
    // BUILD 107: brake FEED-FORWARD. Braking only in proportion to the speed
    // error meant the car needed ~2 m/s too much speed before the pedal was
    // fully in, so it trailed its own braking plan by 20-30 km/h all the way
    // into a hairpin and ran wide (the old AI hid that by planning 15% more
    // braking than the car had). Now the pedal goes in for the deceleration the
    // plan asks for a moment ahead (the pedal takes ~0.17 s to build).
    {
      const segB = t.length / N;
      const look = Math.max(2, v * AI_CTRL.brakePreview);
      const kB = (idx + Math.ceil(look / segB)) % N;
      const vB = Math.min(prof[kB], vAllow);
      const need = (v * v - vB * vB) / (2 * look);                 // m/s^2 the plan wants
      const drag = 0.0006 * (t.aeroDrag || 1) * v * v + 0.4;          // what lifting alone gives
      if (need > drag + 0.5 && !AI_CTRL.noBrakeFF) {
        const cap = brakeGripAt(Math.max(v, 1), t.aeroDf) * (car.gripBonus || 1) * ((car.assists && car.assists.absEff) || 0.94);
        let b = Math.min(1, (need - drag) / Math.max(1, cap) + Math.max(0, -margin) * 0.6);
        // friction circle: mid-corner the tyres are busy turning — brake only
        // with what's left (a driver modulates; slamming the pedal on a corner
        // exit for the pit-lane limit sent cars off at Parabolica)
        const latU = Math.min(1, car._latUse || 0);
        b = Math.min(b, Math.max(0.15, Math.sqrt(Math.max(0, 1 - latU * latU))));
        if (b > brake) { brake = b; throttle = 0; }
      }
    }

    // BUILD 144: nose up against a parked car, too close to steer out: back up
    // a few metres if there's nobody behind, then go round
    if (this._dodge && this._dodge.car.speed < 1 && laneAhead === this._dodge.car && v < 1.5) {
      const off = Math.abs(t.lateral(laneAhead.x, laneAhead.z, laneAhead.trackIdx) - myLatF);
      if (laneGap < 5 && off < 2.2) this._jam = (this._jam || 0) + dt;
      if (this._jam > 1 && laneGap < 7 && !(mirror && mirrorGap < 7.5)) { this.stuck = 0; return { throttle: 0, brake: 1, steer: 0 }; }
      if (laneGap >= 7) this._jam = 0;
    } else this._jam = 0;

    // Off-track recovery. Previously this just eased the throttle, so a car
    // that ran wide kept travelling at speed across the grass — at China that
    // was 185 m of a single excursion and three track-limit strikes a lap.
    // Now it lifts properly and brakes in proportion to how far out it is,
    // which lets the steering pull it back onto the road.
    if (car.offTrack) {
      throttle = Math.min(throttle, 0.25);
      const myLatNow = t.lateral(car.x, car.z, car.trackIdx);
      const over = Math.abs(myLatNow) - t.width/2;
      // brake harder the further out we are, which lets the existing pursuit
      // steering reel the car back without an explicit steer override (those
      // oscillate against the racing line at tight/street circuits).
      if (over > 0.6 && v > 20) brake = Math.max(brake, Math.min(0.9, over * 0.28));
    }

    return { throttle, brake, steer };
  }
}
