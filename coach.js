// ============================================================
// Driving Coach (2.2) — telemetry, lap comparison, advice.
// Pure logic: no DOM, no THREE, no game globals. main.js feeds it one car's
// numbers each physics step; coachui.js draws what it returns.
// Full write-up: docs/DRIVING_COACH.md
//
//   COACH.start(track, trackId)          new session on this circuit
//   COACH.feed(t, s, ...)                every sim step (no allocation)
//   COACH.spoil(reason)                  this lap can't be used
//   COACH.lap({...})                     over the line: finish, compare, save
//   COACH.laps / COACH.history()         what the screen shows
//   COACH.ghostRef(ctx) / ghostAt(...)   the reference lap, by lap time
//
// Times for the LAP and SECTORS are the game's own clock, passed in — they
// are "measured". Anything per corner is worked out from the 5 m trace, so it
// is always called an estimate.
// ============================================================
const COACH = (function () {
  'use strict';

  const STEP_M = 5;              // one sample every ~5 m of lap
  const MAX_LAPS = 12;           // laps kept (with traces) in a session
  const FLAG = { DRS: 1, TOW: 2, TRAFFIC: 4, DISTURB: 8, OFF: 16 };
  const CH = ['v', 'thr', 'brk', 'str', 'lat', 'g', 'wet', 'u'];

  // thresholds: below these a difference is noise, not a finding
  const TH = {
    loss: 0.04,        // s: smallest corner loss worth a card
    unclear: 0.10,     // s: ...if the data shows no cause for it
    worn: 2.5,         // x: the same test for laps saved without the grip-use channel: the loss must be this many times what the tyres explain
    brakeM: 7,         // m: braking point
    vKmh: 3,           // km/h: minimum / exit speed
    thrM: 10,          // m: back on the throttle
    lineM: 1.0,        // m: racing line at the apex
    coastM: 25,        // m: neither pedal (sampled every 5 m: under about 20 m is noise)
    gripLike: 0.015,   // under 1.5% grip difference = like for like
    gripMax: 0.10,     // over 10% = not comparable
    // what lost grip costs, as multiples of (sqrt(grip ratio) - 1) x time: while braking, in a
    // corner, and for the corner's downforce share (v² of the grip comes from the wings, so a
    // fast corner loses far more than a slow one). Fitted: steady driver, 7 laps on ageing
    // tyres, 8 circuits, 633 corners; typical error 0.05 s a corner (one number for all: 0.08)
    gripBrake: 1.15, gripTurn: 0.2, gripAero: 1.25,
    effort: 0.97,      // used at least this share of the grip the best lap used: a slower corner is the tyres
    wetMax: 0.25,      // track wetness difference that rules a comparison out
  };

  // ---------- 1. the trace ----------
  function newTrace(n) {
    const o = { n, t: new Float32Array(n + 1), flags: new Uint8Array(n + 1) };
    for (const c of CH) o[c] = new Float32Array(n + 1);
    return o;
  }

  const rec = { on: false, tr: null, n: 0, ds: STEP_M, L: 0, k: 0, bad: null, fed: false,
    pt: 0, ps: 0, pv: 0, pthr: 0, pbrk: 0, pstr: 0, plat: 0, pg: 0, pwet: 0, pu: 0 };

  // start a lap: same buffer, cursor back to the line
  function resetLap() { rec.k = 0; rec.fed = false; rec.bad = null; }

  function put(k, f, t, v, thr, brk, str, lat, g, wet, flags, u) {
    const r = rec, o = r.tr;
    o.t[k] = r.pt + (t - r.pt) * f;       o.v[k] = r.pv + (v - r.pv) * f;
    o.thr[k] = r.pthr + (thr - r.pthr) * f; o.brk[k] = r.pbrk + (brk - r.pbrk) * f;
    o.str[k] = r.pstr + (str - r.pstr) * f; o.lat[k] = r.plat + (lat - r.plat) * f;
    o.g[k] = r.pg + (g - r.pg) * f;       o.wet[k] = r.pwet + (wet - r.pwet) * f;
    o.u[k] = r.pu + (u - r.pu) * f;
    o.flags[k] = flags;
  }

  // one physics step. t = seconds since the line, s = metres from the line.
  // Samples are written only when the car passes the next 5 m mark, and are
  // interpolated to the mark itself, so frame rate and speed don't matter.
  function feed(t, s, v, thr, brk, str, lat, g, wet, flags, use) {
    const r = rec, u = use > 0 ? Math.min(1.25, use) : 0;      // u: share of the tyres' cornering grip in use (0 = not known)
    if (!r.on) return;
    if (!r.fed) {
      r.fed = true;
      if (s > 12) { spoil('partial'); }      // the lap was joined part-way round
      r.pt = t; r.ps = s; r.pv = v; r.pthr = thr; r.pbrk = brk; r.pstr = str; r.plat = lat; r.pg = g; r.pwet = wet; r.pu = u;
      put(0, 0, 0, v, thr, brk, str, lat, g, wet, flags, u);
      r.tr.t[0] = 0; r.k = 1;
      return;
    }
    const d = s - r.ps;
    if (d > 12 || d < -12) { spoil('moved'); r.ps = s; r.pt = t; return; }   // recovered, reset, backwards over the line
    while (r.k < r.n && s >= r.k * r.ds) {
      put(r.k, d > 1e-6 ? Math.max(0, Math.min(1, (r.k * r.ds - r.ps) / d)) : 1, t, v, thr, brk, str, lat, g, wet, flags, u);
      r.k++;
    }
    r.pt = t; r.ps = s; r.pv = v; r.pthr = thr; r.pbrk = brk; r.pstr = str; r.plat = lat; r.pg = g; r.pwet = wet; r.pu = u;
  }

  function spoil(reason) { if (rec.on && !rec.bad) rec.bad = reason; }

  const REASONS = {
    deleted: 'lap deleted', limits: 'track limits', pit: 'pit lap', auto: 'autopilot', neutral: 'safety car or VSC',
    grid: 'slow start off the grid', moved: 'car was recovered or reset', partial: 'joined part-way round',
    wreck: 'crash damage', short: 'incomplete recording',
  };

  // close the lap off with the game's official time
  function closeTrace(time) {
    const r = rec, o = r.tr;
    if (r.k < r.n - 2) return false;
    for (let k = r.k; k <= r.n; k++) {
      const f = r.n * r.ds - r.ps > 0.01 ? Math.min(1, (k * r.ds - r.ps) / (r.n * r.ds - r.ps)) : 1;
      o.t[k] = r.pt + (time - r.pt) * f;
      o.v[k] = r.pv; o.thr[k] = r.pthr; o.brk[k] = r.pbrk; o.str[k] = r.pstr; o.lat[k] = r.plat; o.g[k] = r.pg; o.wet[k] = r.pwet; o.u[k] = r.pu;
      o.flags[k] = o.flags[k - 1];
    }
    o.t[r.n] = time;
    for (let k = 1; k <= r.n; k++) if (!(o.t[k] >= o.t[k - 1] - 1e-4)) return false;
    return true;
  }

  // ---------- 2. corners ----------
  // Official turn numbers where a detected bend is certainly that turn
  // ("metres:number"). Bends with no entry are named by side and distance.
  const TURN_NO = {
    australia: '396:1 439:2 1115:3 1254:4 1472:5 1908:6 1988:7 2488:8 3342:9 3445:10 4121:11 4379:12 4638:13 4777:14',
    china: '807:1 894:3 1343:5 1581:6 1940:7 2000:7 2150:7 2357:8 2568:9 2656:10 3136:11 3223:12 4792:14 4888:15 5156:16',
    japan: '722:1 809:2 1111:3 1233:4 1412:5 1592:6 1711:7 1892:7 1982:7 2284:8 2462:9 2762:10 2912:11 3213:12 3781:13 3932:14 4954:15 5377:16 5435:17 5555:18',
    bahrain: '745:1 836:2 955:3 1525:4 1795:5 1884:6 2005:7 2277:8 2636:9 2725:10 3441:11 3743:12 3833:12 4044:13 4133:13 4914:14 5003:15',
    saudi: '445:1 505:2 2326:13 4238:22 5525:27',
    miami: '241:1 358:2 449:3 508:3 2998:11 3148:12 3237:13 3301:14 3348:15 3434:16 4754:17 5144:19',
    canada: '268:1 359:2 719:3 777:4 986:5 1257:6 1316:7 2008:8 2066:9 2694:10 3893:13 3924:14',
    monaco: '166:1 731:3 850:4 1085:5 1202:6 1272:7 1361:8 1716:9 2001:10 2041:11 2279:12 2441:13 2488:14 2606:15 2632:16 2770:17 2818:18 2909:19',
    spain: '835:1 934:2 1093:3 1691:4 2127:5 2527:7 2625:8 2883:9 3479:10 3836:12 4075:13 4373:14',
    austria: '448:1 1381:3 2210:4 2719:6 3019:7 3138:8 3767:9 3978:10',
    britain: '390:1 662:2 900:3 1046:4 1227:5 2008:6 2188:7 2547:8 3027:9 3119:9 3719:11 3900:12 4019:13 4200:14 5069:15 5519:16 5578:17 5759:18',
    belgium: '382:1 1047:2 1142:3 1268:4 2413:5 2509:6 2667:7 3080:8 3303:9 3876:10 4003:11 4544:12 4638:13 4957:14 5212:15 6199:17 6739:18 6796:19',
    hungary: '629:1 1106:2 1345:3 1826:4 2034:5 2393:6 2424:7 2604:8 2723:9 2931:10 3143:11 3531:12 3800:13 4009:14',
    netherlands: '450:1 748:2 867:3 1767:7 2095:8 2336:9 2605:10 3174:11 3231:12 3621:13',
    italy: '929:1 960:2 2154:4 2184:5 2513:6 2873:7 3952:8 4074:9 4133:10 5213:11',
    azerbaijan: '178:1 509:2 1375:3 1585:4 1938:5 1972:6 2383:7 2563:8 2590:9 2621:10 2652:11 2737:12 3576:15 3904:16',
    singapore: '298:1 390:2 446:3 837:5 1673:7 1879:8 2061:9 2540:10 2600:10 2634:11 2684:12 2921:13 3463:14 3670:15 4185:16 4237:17 4539:18 4657:19',
    usa: '658:1 863:2 1162:3 1253:4 1373:5 1582:6 1730:7 1849:8 1969:9 2178:10 2569:11 3764:12 3999:13 4086:14 4289:15 4500:16 4590:17 4680:18 5039:19 5338:20',
    mexico: '988:1 1078:2 1110:3 1825:4 1886:5 2033:6 2363:7 2483:8 2541:9 2752:10 2840:11 3413:12 3594:13 3650:14 3708:15 3768:16',
    brazil: '362:1 450:2 508:3 1413:4 1563:5 2013:6 2164:7 2345:8 2433:9 2734:10 3003:11 3244:12',
    vegas: '149:1 1406:5 1882:7 1939:8 2060:9 3073:12 5018:14 5048:15 5107:16 5947:17',
    qatar: '570:1 869:2 1049:3 1437:4 1616:5 1949:6 2308:7 2455:8 2667:9 2876:10 3476:12 3718:13 3896:14 4257:15 4677:16',
    abudhabi: '418:1 875:3 1491:5 2667:6 2725:7 3659:9 4893:15 5113:16',
  };
  const CURV_ON = 0.008, CURV_OFF = 0.0048, GROUP_GAP = 35, GROUP_MAX = 260;

  // Bends from the track's own curvature (the same rule that places the
  // kerbs), then close neighbours joined into one section (a chicane is one
  // thing to a driver). track: { n, length, dist, curv }.
  function findCorners(track, trackId) {
    const N = track.n, L = track.length, raw = [];
    const names = (TURN_NO[trackId] || '').split(' ').filter(Boolean).map(x => x.split(':').map(Number));
    let i = 0;
    while (i < N) {
      if (Math.abs(track.curv[i]) > CURV_ON) {
        let j = i; while (j < N && Math.abs(track.curv[j]) > CURV_OFF) j++;
        if (j - i > 6) {
          let a = i, km = 0;
          for (let s = i; s < j; s++) { const q = Math.abs(track.curv[s]); if (q > km) { km = q; a = s; } }
          raw.push({ s0: track.dist[i], s1: track.dist[Math.min(j, N - 1)], apex: track.dist[a], dir: track.curv[i] > 0 ? 1 : -1, k: km, no: null });
        }
        i = j + 1;
      } else i++;
    }
    for (const [d, no] of names) {
      let b = null; for (const c of raw) if (c.no == null && Math.abs(c.apex - d) < 45 && (!b || Math.abs(c.apex - d) < Math.abs(b.apex - d))) b = c;
      if (b) b.no = no;
    }
    const out = [];
    for (const c of raw) {
      const g = out[out.length - 1];
      const same = g && c.no != null && g.parts[g.parts.length - 1].no === c.no;      // one official turn, two bends in our data
      if (same || (g && c.s0 - g.s1 < GROUP_GAP && c.s1 - g.s0 < GROUP_MAX && g.parts.length < 3)) { g.parts.push(c); g.s1 = c.s1; }
      else out.push({ s0: c.s0, s1: c.s1, parts: [c] });
    }
    out.forEach((g, q) => {
      g.i = q;
      const tight = g.parts.reduce((a, b) => b.k > a.k ? b : a);
      g.apex = tight.apex; g.dir = tight.dir;
      const nos = g.parts.map(p => p.no).filter((x, q, a) => x != null && a.indexOf(x) === q);
      if (nos.length) g.name = nos.length > 1 ? 'Turns ' + nos[0] + '–' + nos[nos.length - 1] : 'Turn ' + nos[0];
      else g.name = (g.parts.length > 1 ? 'Bends' : g.dir > 0 ? 'Right-hander' : 'Left-hander') + ' at ' + (g.apex / 1000).toFixed(2) + ' km';
      g.short = nos.length ? 'T' + nos[0] : (g.apex / 1000).toFixed(1) + 'k';
    });
    return out;
  }

  // ---------- 3. can these two laps be compared? ----------
  const slick = c => c === 'soft' || c === 'medium' || c === 'hard';
  const tyreClass = c => slick(c) ? 'slick' : c;
  function compat(cur, ref) {
    const a = cur.meta, b = ref.meta, ratio = a.grip / b.grip, notes = [];
    const TY = { slick: 'slicks', inter: 'intermediates', wet: 'wets' };
    if (tyreClass(a.compound) !== tyreClass(b.compound)) return { level: 'none', ratio, notes: ['This lap was on ' + TY[tyreClass(a.compound)] + ', your reference on ' + TY[tyreClass(b.compound)] + '.'] };
    if (Math.abs(a.wet - b.wet) > TH.wetMax) return { level: 'none', ratio, notes: ['The track was much ' + (a.wet > b.wet ? 'wetter' : 'drier') + ' than on your reference lap.'] };
    if (!(Math.abs(ratio - 1) <= TH.gripMax)) return { level: 'none', ratio, notes: ['Your car had ' + Math.round(Math.abs(ratio - 1) * 100) + '% ' + (ratio < 1 ? 'less' : 'more') + ' grip than on your reference lap.'] };
    if (a.compound !== b.compound) notes.push(a.compound + 's now, ' + b.compound + 's then');
    if (a.team !== b.team) notes.push('different car');
    if (a.aids !== b.aids) notes.push('different driving aids');
    if (Math.abs(a.wet - b.wet) > 0.06) notes.push('track ' + (a.wet > b.wet ? 'wetter' : 'drier'));
    if (Math.abs(ratio - 1) > TH.gripLike) notes.push(Math.abs((ratio - 1) * 100).toFixed(1) + '% ' + (ratio < 1 ? 'less' : 'more') + ' grip overall');
    return { level: notes.length ? 'adjusted' : 'like', ratio, notes };
  }

  // fastest like-for-like reference; else the one with the closest grip
  function pickRef(lap, refs) {
    let like = null, adj = null, none = null;
    for (const r of refs) {
      const c = compat(lap, r);
      if (c.level === 'like') { if (!like || r.time < like.ref.time) like = { ref: r, compat: c }; }
      else if (c.level === 'adjusted') { if (!adj || Math.abs(c.ratio - 1) < Math.abs(adj.compat.ratio - 1)) adj = { ref: r, compat: c }; }
      else if (!none || r.time < none.ref.time) none = { ref: r, compat: c };
    }
    return like || adj || none;
  }

  // ---------- 4. measuring one corner on one lap ----------
  const lerpAt = (arr, x, n) => { x = Math.max(0, Math.min(n, x)); const i = Math.min(n - 1, Math.floor(x)); return arr[i] + (arr[i + 1] - arr[i]) * (x - i); };
  const lastApex = c => c.parts[c.parts.length - 1].apex;
  const BRK = 0.15, FULL = 0.95, POWER = 0.6;

  // where the brakes went on for a corner: metres, or null. `from` is the end of
  // the corner before; braking may start inside it, on its way out (after its
  // apex, `lo`), but braking carried over from its entry isn't ours.
  function brakePoint(tr, ds, from, to, lo) {
    let k = Math.max(1, Math.ceil(from / ds)); const e = Math.min(tr.n - 1, Math.floor(to / ds));
    if (tr.brk[k] > BRK) {
      let q = k; const m = Math.max(1, Math.ceil((lo == null ? from : lo) / ds));
      while (q > m && tr.brk[q - 1] > BRK) q--;
      if (q > m || tr.brk[q - 1] <= BRK) k = q; else while (k < e && tr.brk[k] > BRK) k++;
    }
    for (; k < e; k++) if (tr.brk[k] > BRK && tr.brk[k + 1] > BRK) {
      const a = tr.brk[k - 1], b = tr.brk[k];
      return (k - 1 + (b > a ? Math.max(0, Math.min(1, (BRK - a) / (b - a))) : 1)) * ds;
    }
    return null;
  }
  function measure(tr, ds, c, b0, b1, prevEnd, nextStart, lo) {
    const n = tr.n, a = Math.max(0, Math.floor((c.s0 - 20) / ds)), z = Math.min(n, Math.floor(Math.min(c.s1 + 30, nextStart, b1) / ds));
    let km = a; for (let k = a; k <= z; k++) if (tr.v[k] < tr.v[km]) km = k;
    const sMin = km * ds, brake = brakePoint(tr, ds, prevEnd, sMin + ds, lo);
    // back on the power for good after the slowest point: over 60% throttle, and
    // averaging 80% over the next 60 m (or to the end of the zone). A stab that
    // has to be taken back isn't it; a brief ease-off in a long exit still is.
    let power = null, lifted = false;
    for (let k = Math.max(0, Math.floor(Math.max(prevEnd, c.s0 - 60) / ds)); k <= z; k++) if (tr.thr[k] < 0.9 || tr.brk[k] > 0.05) { lifted = true; break; }
    if (lifted) {
      const e = Math.min(n, Math.floor(b1 / ds)), m = Math.round(60 / ds);
      for (let k = Math.max(1, km - 2); k <= e - 4 && power == null; k++) {
        if (tr.thr[k] < POWER || tr.brk[k] > 0.05) continue;
        let sum = 0, q = k; for (; q <= e && q < k + m && tr.brk[q] <= 0.05; q++) sum += tr.thr[q];
        if (q - k >= 4 && sum / (q - k) >= 0.8 && (q > e || q === k + m)) power = k * ds;
      }
    }
    let coast = 0, off = 0;
    for (let k = Math.ceil(b0 / ds), e = Math.floor(b1 / ds); k < e; k++) {
      if (tr.thr[k] < 0.1 && tr.brk[k] < 0.1) coast += ds;
      if (tr.flags[k] & FLAG.OFF) off += ds;
    }
    return { vMin: tr.v[km] * 3.6, sMin, brake, power, lifted, coast, off, exitS: Math.min(c.s1 + 50, b1) };
  }

  // ---------- 5. the comparison ----------
  // The lap is cut into zones, one per corner, meeting just before the braking
  // point of the next one, so the time a poor exit costs down the following
  // straight stays with the corner that caused it. The zones cover the whole
  // lap: their losses add up exactly to the lap-time difference.
  // downforce as a share of the tyres' own grip (physics.js: 17.6 + 0.0104 v², to a 53 m/s² ceiling)
  const aero = v => v < 58.3 ? 0.0104 * v * v / 17.6 : 0;
  // how much of the grip was used through a corner, off the brakes
  function effort(tr, ds, c) {
    let sum = 0, m = 0; for (let k = Math.ceil(c.s0 / ds), e = Math.min(tr.n, Math.floor(c.s1 / ds)); k <= e; k++) if (tr.brk[k] <= 0.05) { sum += tr.u[k]; m++; }
    return m >= 2 ? sum / m : 0;
  }

  function compare(cur, ref, corners, track) {
    const comp = compat(cur, ref), C = cur.trace, R = ref.trace;
    const out = { lap: { cur: cur.time, ref: ref.time, diff: cur.time - ref.time },
      sectors: [0, 1, 2].map(i => { const a = cur.sectors && cur.sectors[i], b = ref.sectors && ref.sectors[i]; return { cur: a || null, ref: b || null, diff: a && b ? a - b : null }; }),
      compat: comp, zones: [], top: [], good: [], delta: null, gripLoss: 0 };
    if (comp.level === 'none' || !C || !R || C.n !== R.n || !corners.length) {
      if (comp.level !== 'none') { out.compat = { level: 'none', ratio: comp.ratio, notes: ['The recordings don\'t line up.'] }; }
      return out;
    }
    const n = C.n, ds = track.length / n, L = track.length;
    const D = new Float32Array(n + 1); for (let k = 0; k <= n; k++) D[k] = C.t[k] - R.t[k];
    out.delta = D;

    // flat-out kinks on both laps aren't corners to coach
    const act = corners.filter(c => {
      for (const tr of [C, R]) for (let k = Math.max(0, Math.floor((c.s0 - 30) / ds)), e = Math.min(n, Math.ceil((c.s1 + 10) / ds)); k <= e; k++) if (tr.thr[k] < 0.8 || tr.brk[k] > BRK) return true;
      return false;
    });
    if (!act.length) return out;
    const cuts = [0];
    for (let i = 1; i < act.length; i++) {
      const p = act[i - 1], c = act[i], lo = lastApex(p), a = brakePoint(C, ds, p.s1, c.apex, lo), b = brakePoint(R, ds, p.s1, c.apex, lo);
      const on = Math.min(a == null ? 1e9 : a, b == null ? 1e9 : b, c.s0);
      cuts.push(Math.max(on < p.s1 ? lo : p.s1, Math.min(c.s0, on - 15)));
    }
    cuts.push(L);

    const at = (arr, s) => lerpAt(arr, s / ds, n);
    act.forEach((c, i) => {
      const b0 = cuts[i], b1 = cuts[i + 1], prevEnd = i ? act[i - 1].s1 : 0, lo = i ? lastApex(act[i - 1]) : 0, nextStart = i + 1 < act.length ? act[i + 1].s0 : L;
      const mc = measure(C, ds, c, b0, b1, prevEnd, nextStart, lo), mr = measure(R, ds, c, b0, b1, prevEnd, nextStart, lo);
      const A = mr.sMin;
      const loss = at(D, b1) - at(D, b0), entry = at(D, A) - at(D, b0), exit = loss - entry;
      // what the tyres / track / car explain, and what DRS or a tow explain
      let gl = 0, aid = 0, gc = 0, gr = 0, cnt = 0, disturb = 0, traffic = 0;
      for (let k = Math.ceil(b0 / ds), e = Math.min(n - 1, Math.floor(b1 / ds)); k < e; k++) {
        gc += C.g[k]; gr += R.g[k]; cnt++;
        const dtR = R.t[k + 1] - R.t[k];
        const x = R.brk[k] > 0.05 ? TH.gripBrake : R.thr[k] < FULL ? TH.gripTurn + TH.gripAero * aero(R.v[k]) : 0;
        if (x) gl += x * dtR * (Math.sqrt(R.g[k] / Math.max(0.2, C.g[k])) - 1);
        if ((C.flags[k] ^ R.flags[k]) & (FLAG.DRS | FLAG.TOW)) aid += D[k + 1] - D[k];
        if (C.flags[k] & FLAG.DISTURB) disturb += ds;
        if (C.flags[k] & FLAG.TRAFFIC) traffic += ds;
      }
      const ratio = cnt && gr > 0 ? gc / gr : 1, uc = effort(C, ds, c), ur = effort(R, ds, c);
      out.gripLoss += gl;
      const z = { corner: c, name: c.name, short: c.short, s0: b0, s1: b1, loss, entry, exit, gripLoss: gl, aidLoss: aid,
        net: loss - gl - aid, ratio, effort: uc > 0.2 && ur > 0.2 ? uc / ur : null, cur: mc, ref: mr, disturbed: disturb >= 10, traffic: traffic >= 40, evidence: [], advice: '', tip: '', estimated: true };
      z.vExit = { cur: at(C.v, mr.exitS) * 3.6, ref: at(R.v, mr.exitS) * 3.6 };
      const apexLat = { cur: at(C.lat, c.apex), ref: at(R.lat, c.apex) };
      z.line = { cur: apexLat.cur, ref: apexLat.ref, wide: (apexLat.ref - apexLat.cur) * c.dir };   // + = further from the inside than the reference
      explain(z);
      out.zones.push(z);
    });
    // a card needs time really lost on the clock AND more of it than the grip explains
    out.zones.forEach(z => { z.time = z.net > 0 ? Math.max(0, Math.min(z.net, z.loss)) : Math.min(0, Math.max(z.net, z.loss)); });
    const cand = out.zones.filter(z => z.time >= TH.loss && !z.disturbed && !z.tyres);
    const big = (a, b) => b.time - a.time || a.s0 - b.s0; cand.sort(big);
    // a loss with a cause you can act on comes before one without; a small loss
    // with no visible cause isn't worth a card at all
    out.top = cand.filter(z => !z.unclear).concat(cand.filter(z => z.unclear && z.time >= TH.unclear)).slice(0, 3).sort(big);
    out.good = out.zones.filter(z => !z.disturbed && !out.top.includes(z) && z.time <= -TH.loss && z.evidence.some(e => e.good)).sort((a, b) => a.time - b.time).slice(0, 2);
    out.skipped = out.zones.filter(z => z.disturbed && z.loss >= TH.loss).map(z => z.name);
    return out;
  }

  // differences -> sentences. Every line is one measured difference over its
  // threshold; where the grip differed (worn tyres, another compound), only the part
  // the grip doesn't explain counts.
  function explain(z) {
    const c = z.cur, r = z.ref, ev = z.evidence, g = Math.sqrt(z.ratio), f = x => Math.round(x);
    const F = {};
    const add = (kind, good, text, now, was, unit) => { ev.push({ kind, good, text, cur: now, ref: was, unit }); F[kind] = good ? 'good' : 'bad'; };
    if (c.off >= 10) add('off', false, 'You ran off the track here.', c.off, r.off, 'm');
    // braking
    if (c.brake != null && r.brake != null) {
      const zone = Math.max(0, r.sMin - r.brake), exp = zone * (1 / z.ratio - 1);
      const early = r.brake - c.brake - exp;
      z.brakeDiff = r.brake - c.brake;
      if (early >= TH.brakeM && z.brakeDiff >= TH.brakeM) { add('brake', false, 'You braked ' + f(z.brakeDiff) + ' m earlier than your reference lap.', c.brake, r.brake, 'm'); F.brake = 'early'; }
      else if (early <= -TH.brakeM && -z.brakeDiff >= TH.brakeM) { add('brake', true, 'You braked ' + f(-z.brakeDiff) + ' m later than your reference lap.', c.brake, r.brake, 'm'); F.brake = 'late'; }
    } else if (c.brake != null && r.brake == null) { add('brake', false, 'You braked here. On your reference lap you didn\'t.', c.brake, null, 'm'); F.brake = 'extra'; }
    else if (c.brake == null && r.brake != null) { add('brake', true, 'You didn\'t brake here. On your reference lap you did.', null, r.brake, 'm'); F.brake = 'none'; }
    // slowest point
    const dv = c.vMin - r.vMin * g; z.vMinDiff = c.vMin - r.vMin;
    if (Math.abs(dv) >= TH.vKmh && dv * z.vMinDiff > 0) add('vmin', dv > 0, 'Your lowest corner speed was ' + f(c.vMin) + ' km/h, ' + (dv > 0 ? 'up from ' : 'down from ') + f(r.vMin) + '.', c.vMin, r.vMin, 'km/h');
    // throttle
    if (c.power != null && r.power != null) {
      const d = c.power - r.power; z.powerDiff = d;
      if (Math.abs(d) >= TH.thrM) add('throttle', d < 0, 'You got back on the throttle ' + f(Math.abs(d)) + ' m ' + (d > 0 ? 'later' : 'earlier') + ' on the way out.', c.power, r.power, 'm');
    } else if (c.lifted && !r.lifted) add('throttle', false, 'You lifted off here. Your reference lap was flat out.', null, null, '');
    else if (!c.lifted && r.lifted) add('throttle', true, 'You stayed flat out here. Your reference lap lifted.', null, null, '');
    // exit speed
    const de = z.vExit.cur - z.vExit.ref * g; z.vExitDiff = z.vExit.cur - z.vExit.ref;
    if (Math.abs(de) >= TH.vKmh && de * z.vExitDiff > 0) add('exit', de > 0, 'Your exit speed was ' + f(Math.abs(z.vExitDiff)) + ' km/h ' + (de > 0 ? 'higher this lap. Good improvement.' : 'lower.'), z.vExit.cur, z.vExit.ref, 'km/h');
    // line
    if (Math.abs(z.line.wide) >= TH.lineM) { add('line', z.line.wide < 0, 'At the apex you were ' + Math.abs(z.line.wide).toFixed(1) + ' m ' + (z.line.wide > 0 ? 'wider' : 'tighter') + ' than your reference line.', z.line.cur, z.line.ref, 'm'); F.line = z.line.wide > 0 ? 'wide' : 'tight'; }
    // coasting
    if (c.coast - r.coast >= TH.coastM) add('coast', false, 'You rolled for ' + f(c.coast - r.coast) + ' m more with neither pedal pressed.', c.coast, r.coast, 'm');

    // one thing to try, from the strongest finding, with the reference's number
    if (Math.min(z.net, z.loss) < TH.loss) return;
    // On worn tyres a slower corner alone isn't a mistake. With nothing wrong on the pedals or the
    // line: if you used as much of the grip as on your best lap, the tyres were the limit, not you.
    if (!F.off && !F.brake && F.throttle !== 'bad' && !F.line && !F.coast && z.gripLoss > 0
      && (z.effort != null ? z.effort >= TH.effort : z.loss < TH.worn * z.gripLoss + TH.loss)) { z.tyres = true; return; }
    const before = r.brake != null ? f(Math.max(0, z.corner.apex - r.brake)) : null;
    const onExit = z.exit > z.entry;
    const say = (tip, advice) => { z.tip = tip; z.advice = advice; };
    if (F.off) say('stay on the road', 'Keep it on the road first. Take a little speed off on the way in.');
    else if (F.brake === 'extra') say('lift, don\'t brake', 'Try it without the brake. A lift was enough on your reference lap.');
    else if (F.brake === 'late' && (F.vmin === 'bad' || F.line === 'wide')) say('brake a little earlier', 'The late braking cost you more than it gained. Brake about ' + before + ' m before the apex and get the exit right.');
    else if (F.brake === 'early' && !onExit) say('brake later', 'Brake later: about ' + before + ' m before the apex, as on your reference lap.');
    else if (F.vmin === 'bad' && !onExit) say('carry more speed', 'Come off the brake sooner and carry more speed: aim for ' + f(r.vMin * g) + ' km/h at the slowest point.');
    else if (F.coast && c.coast - r.coast >= 30) say('no rolling', 'Don\'t roll. Go from brake to throttle with no gap.');
    else if (F.throttle === 'bad') { if (z.powerDiff != null) say('throttle sooner', 'Get back on the throttle about ' + f(z.powerDiff) + ' m sooner on the way out.'); else say('stay flat', 'Stay on the throttle. Your reference lap was flat here.'); }
    else if (F.line === 'wide') say('tighter apex', 'Turn in for a tighter apex: about ' + z.line.wide.toFixed(1) + ' m closer to the inside.');
    else if (F.exit === 'bad') say('better exit', 'Work on the exit: straighten the car earlier so you leave the corner faster.');
    else if (F.brake === 'early') say('brake later', 'Brake later: about ' + before + ' m before the apex, as on your reference lap.');
    else if (F.vmin === 'bad') say('carry more speed', 'Carry more speed: aim for ' + f(r.vMin * g) + ' km/h at the slowest point.');
    else if (F.coast) say('no rolling', 'Don\'t roll. Go from brake to throttle with no gap.');
    else { z.advice = ''; z.unclear = true; }
  }

  // ---------- 6. saving ----------
  // One key per circuit, plus a small index. Never touches another key. A save
  // from a newer version of the game is left alone; a broken one is dropped.
  const KEY = 'outlap_coach:', IDX = 'outlap_coach_index', VER = 1;
  const MAX_REFS = 4, MAX_HIST = 40, MAX_CHARS = 700000;
  let store = null, storeOK = true;
  const S = {
    get(k) { try { return store ? store.getItem(k) : null; } catch (e) { return null; } },
    set(k, v) { try { if (!store) return false; store.setItem(k, v); return true; } catch (e) { return false; } },
    del(k) { try { if (store) store.removeItem(k); } catch (e) {} },
  };

  function encodeTrace(tr) {
    const m = tr.n + 1, b = new Uint8Array(m * 12), dv = new DataView(b.buffer);
    let prev = 0;
    const u8 = (x, s) => Math.max(0, Math.min(255, Math.round(x * s)));
    for (let k = 0; k < m; k++) {
      const q = Math.round(tr.t[k] * 1e4), d = q - prev; if (d < 0 || d > 65535) return null; prev = q;
      const o = k * 12;
      dv.setUint16(o, d); dv.setUint16(o + 2, Math.max(0, Math.min(65535, Math.round(tr.v[k] * 100))));
      b[o + 4] = u8(tr.thr[k], 255); b[o + 5] = u8(tr.brk[k], 255); b[o + 6] = u8(tr.str[k] + 1, 127);
      b[o + 7] = Math.max(0, Math.min(255, Math.round(tr.lat[k] * 10) + 128)); b[o + 8] = u8(tr.g[k], 180); b[o + 9] = u8(tr.wet[k], 255); b[o + 10] = tr.flags[k]; b[o + 11] = u8(tr.u[k], 200);
    }
    let s = ''; for (let i = 0; i < b.length; i += 4096) s += String.fromCharCode.apply(null, b.subarray(i, i + 4096));
    return btoa(s);
  }
  function decodeTrace(str, n, time) {
    const s = atob(str), m = n + 1, w = s.length / m; if (w !== 11 && w !== 12) return null;      // (11: saved before BUILD 153, no grip-use channel)
    const b = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i);
    const dv = new DataView(b.buffer), tr = newTrace(n); let q = 0;
    for (let k = 0; k < m; k++) {
      const o = k * w; q += dv.getUint16(o);
      tr.t[k] = q / 1e4; tr.v[k] = dv.getUint16(o + 2) / 100; tr.thr[k] = b[o + 4] / 255; tr.brk[k] = b[o + 5] / 255;
      tr.str[k] = b[o + 6] / 127 - 1; tr.lat[k] = (b[o + 7] - 128) / 10; tr.g[k] = b[o + 8] / 180; tr.wet[k] = b[o + 9] / 255; tr.flags[k] = b[o + 10]; if (w === 12) tr.u[k] = b[o + 11] / 200;
    }
    return Math.abs(tr.t[n] - time) < 0.01 ? tr : null;
  }

  const slotOf = m => m.compound + (slick(m.compound) ? '' : '@' + Math.round(m.wet * 3));
  const okMeta = m => m && typeof m.compound === 'string' && m.grip > 0.1 && m.grip < 2 && m.wet >= 0 && m.wet <= 1;

  function loadCircuit(id, len, n) {
    const fresh = { refs: {}, hist: [], locked: false };
    const raw = S.get(KEY + id); if (!raw) return fresh;
    let d = null; try { d = JSON.parse(raw); } catch (e) {}
    if (!d || typeof d !== 'object' || !(d.v >= 1)) { S.del(KEY + id); return fresh; }
    if (d.v > VER) { fresh.locked = true; return fresh; }        // a newer game's save: hands off
    if (Array.isArray(d.hist)) fresh.hist = d.hist.filter(h => h && h.t > 20 && h.t < 1000 && isFinite(h.t)).slice(-MAX_HIST);
    if (Math.abs(d.len - len) > 2 || d.n !== n) return fresh;    // the circuit was rebuilt since: old traces no longer fit
    for (const k in (d.refs || {})) {
      try {
        const r = d.refs[k]; if (!r || !(r.time > 20) || !okMeta(r.meta)) continue;
        const tr = decodeTrace(r.data, n, r.time);
        if (tr) fresh.refs[k] = { time: r.time, sectors: Array.isArray(r.sectors) ? r.sectors : null, meta: r.meta, at: r.at || 0, trace: tr, data: r.data };
      } catch (e) { /* that one lap is unreadable: skip it */ }
    }
    return fresh;
  }

  function readIndex() {
    let x = null; try { x = JSON.parse(S.get(IDX) || 'null'); } catch (e) {}
    return x && x.v === VER && x.c && typeof x.c === 'object' ? x : { v: VER, c: {} };
  }
  function saveCircuit() {
    const st = cur.data; if (!st || st.locked) return false;
    const refs = {};
    for (const k in st.refs) {
      const r = st.refs[k]; if (!r.data) r.data = encodeTrace(r.trace);
      if (r.data) refs[k] = { time: r.time, sectors: r.sectors, meta: r.meta, at: r.at, data: r.data };
    }
    const txt = JSON.stringify({ v: VER, len: cur.track.length, n: rec.n, refs, hist: st.hist });
    const ix = readIndex(); ix.c[cur.id] = { n: txt.length, at: ++ix.q || (ix.q = 1) };
    const oldest = () => Object.keys(ix.c).filter(k => k !== cur.id).sort((a, b) => (ix.c[a].at || 0) - (ix.c[b].at || 0))[0];
    const total = () => Object.values(ix.c).reduce((a, c) => a + (c.n || 0), 0);
    const drop = id => { S.del(KEY + id); delete ix.c[id]; };
    while (total() > MAX_CHARS && oldest()) drop(oldest());
    // storage power: make room out of our own saves only, then give up quietly
    let ok = S.set(KEY + cur.id, txt);
    while (!ok && oldest()) { drop(oldest()); ok = S.set(KEY + cur.id, txt); }
    if (!ok) delete ix.c[cur.id];
    S.set(IDX, JSON.stringify(ix));
    storeOK = ok;
    return ok;
  }

  // ---------- 7. the session ----------
  const cur = { id: null, track: null, corners: [], data: null, laps: [], bad: [] };

  function start(track, trackId, opts) {
    if (opts && 'storage' in opts) store = opts.storage;
    else if (!store) { try { store = window.localStorage; } catch (e) { store = null; } }
    rec.n = Math.max(20, Math.round(track.length / STEP_M)); rec.L = track.length; rec.ds = track.length / rec.n;
    rec.tr = newTrace(rec.n); rec.on = true; resetLap();
    cur.id = trackId; cur.track = track; cur.laps = []; cur.bad = []; cur.count = 0;
    cur.corners = findCorners(track, trackId);
    cur.data = loadCircuit(trackId, track.length, rec.n);
    if (opts && opts.partial) spoil('partial');
  }
  function stop() { rec.on = false; }

  function meanMeta(tr, ctx) {
    let g = 0, w = 0; for (let k = 0; k < tr.n; k++) { g += tr.g[k]; w += tr.wet[k]; }
    return { compound: ctx.compound, team: ctx.team || '', aids: ctx.aids || '', mode: ctx.mode || '', wear: ctx.wear != null ? Math.round(ctx.wear * 1000) / 1000 : null,
      temp: ctx.temp != null ? Math.round(ctx.temp * 100) / 100 : null, grip: Math.round(g / tr.n * 1e4) / 1e4, wet: Math.round(w / tr.n * 1e3) / 1e3 };
  }

  // over the line. info: { time, sectors:[3], deleted, outLap, compound, team,
  // aids, wear, temp, mode, at }. Returns the finished lap (or null).
  function lap(info) {
    if (!rec.on) return null;
    if (info.outLap) { resetLap(); return null; }        // the run to the line isn't a lap
    cur.count++;
    if (info.deleted) spoil('deleted');
    let bad = rec.bad;
    const whole = closeTrace(info.time);
    if (!bad && !(info.time > 20 && whole)) bad = 'short';
    // a standing (or crawling) start: nothing at the line to compare with
    if (!bad && rec.tr.v[0] < 0.6 * rec.tr.v[rec.n]) bad = 'grid';
    if (bad) {
      cur.bad.push({ no: info.no || cur.count, time: info.time, why: bad, text: REASONS[bad] || bad });
      if (cur.bad.length > 20) cur.bad.shift();
      resetLap(); return null;
    }
    const tr = rec.tr; rec.tr = newTrace(rec.n);
    const L = { no: info.no || cur.count, time: info.time, sectors: (info.sectors || []).slice(0, 3), trace: tr, meta: meanMeta(tr, info), at: info.at || 0 };
    resetLap();
    const st = cur.data, refs = Object.keys(st.refs).map(k => st.refs[k]), pick = pickRef(L, refs);
    L.ref = pick ? pick.ref : null;                       // the best as it stood BEFORE this lap
    L.result = pick ? compare(L, pick.ref, cur.corners, cur.track) : null;
    const key = slotOf(L.meta), old = st.refs[key];
    L.newBest = !old || L.time < old.time;
    if (L.newBest) {
      st.refs[key] = { time: L.time, sectors: L.sectors, meta: L.meta, at: L.at, trace: tr };
      const ks = Object.keys(st.refs);
      if (ks.length > MAX_REFS) delete st.refs[ks.filter(k => k !== key).sort((a, b) => st.refs[a].at - st.refs[b].at)[0]];
    }
    st.hist.push({ t: Math.round(L.time * 1000) / 1000, s: L.sectors.map(x => x ? Math.round(x * 1000) / 1000 : null), c: L.meta.compound, w: L.meta.wet, m: L.meta.mode, d: L.at });
    if (st.hist.length > MAX_HIST) st.hist.splice(0, st.hist.length - MAX_HIST);
    cur.laps.push(L);
    if (cur.laps.length > MAX_LAPS) {                     // bounded: the oldest goes, never the session's best
      let b = 0; cur.laps.forEach((x, i) => { if (x.time < cur.laps[b].time) b = i; });
      cur.laps.splice(b === 0 ? 1 : 0, 1);
    }
    saveCircuit();
    return L;
  }

  // ---------- 8. ghost ----------
  // the lap to race right now: same tyre type and conditions, like for like
  // or close to it. Null = no fair ghost.
  function ghostRef(ctx) {
    const st = cur.data; if (!st) return null;
    let b = null;
    for (const k in st.refs) {
      const r = st.refs[k];
      if (tyreClass(r.meta.compound) !== tyreClass(ctx.compound) || Math.abs(r.meta.wet - ctx.wet) > TH.wetMax) continue;
      if (!b || r.time < b.time) b = r;
    }
    return b;
  }
  // where the ghost is t seconds into its lap -> out {s, lat, v}. `out.k` is
  // the cursor from last time, so this is a couple of comparisons a frame.
  function ghostAt(ref, t, out) {
    const tr = ref.trace, n = tr.n; if (!(t >= 0) || t >= tr.t[n]) return false;
    let k = out.k | 0; if (k >= n || tr.t[k] > t) k = 0;
    while (k < n - 1 && tr.t[k + 1] <= t) k++;
    const d = tr.t[k + 1] - tr.t[k], f = d > 1e-6 ? (t - tr.t[k]) / d : 0;
    out.k = k; out.s = (k + f) * rec.ds; out.lat = tr.lat[k] + (tr.lat[k + 1] - tr.lat[k]) * f; out.v = tr.v[k];
    return true;
  }

  return {
    FLAG, TH, STEP_M, REASONS, start, stop, feed, spoil, lap, ghostRef, ghostAt,
    get on() { return rec.on; }, get laps() { return cur.laps; }, get bad() { return cur.bad; }, get corners() { return cur.corners; },
    get track() { return cur.track; }, get trackId() { return cur.id; }, get saved() { return storeOK; }, get lapSpoilt() { return rec.bad; },
    history: () => (cur.data ? cur.data.hist : []), refs: () => (cur.data ? cur.data.refs : {}),
    // for tests
    _: { newTrace, findCorners, compare, compat, pickRef, encodeTrace, decodeTrace, measure, brakePoint, rec, KEY, IDX, VER, MAX_CHARS, MAX_LAPS, MAX_HIST, MAX_REFS, TURN_NO },
  };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = COACH;
