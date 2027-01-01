// ============================================================
// Race replay (2.2, BUILD 154) — recording, reading back, highlights, saving.
//
//   Recorder   one compact snapshot of every car a few times a second, in a
//              bounded buffer, plus the few things a snapshot can't show
//              (contact between cars, a hit on the barrier)
//   Player     where everything was at any moment, smooth between snapshots
//   index()    the highlights, worked out after the race from what was recorded
//   Store      finished replays in IndexedDB, newest first, within a limit
//
// No DOM, no three.js, no game state: main.js hands it plain numbers and
// replayui.js shows the result. See docs/REPLAY.md. Tests: tests/replay_test.js.
// ============================================================
const REPLAY = (function () {
  'use strict';
  const VER = 1, CHUNK = 256, TAU = Math.PI * 2;
  const CFG = {
    // snapshots a second, and the most memory a race may use. When a long race
    // reaches it, every other old snapshot goes and recording halves its rate.
    on:    { hz: 10, maxBytes: 16e6 },
    light: { hz: 5,  maxBytes: 7e6 },
    keep: 10, keepBytes: 80e6,           // replays kept on this device
  };
  const COMP = ['soft', 'medium', 'hard', 'inter', 'wet'];
  const RC = ['green', 'vsc', 'vscEnding', 'sc', 'scIn', 'restart', 'red'];
  // one car in one snapshot: 3 floats (x, z, race distance), 2 shorts (heading, speed), 4 bytes = 20 bytes
  const F = 3, U = 2, B = 4, E = 4, CAR_BYTES = F * 4 + U * 2 + B;
  const clamp = (x, a, b) => Math.max(a, Math.min(b, x));

  function newChunk(K, cap) {
    return { n: 0, t: new Float64Array(cap), e: new Uint8Array(cap * E), f: new Float32Array(cap * K * F), u: new Uint16Array(cap * K * U), b: new Uint8Array(cap * K * B) };
  }
  const chunkBytes = c => c.t.byteLength + c.e.byteLength + c.f.byteLength + c.u.byteLength + c.b.byteLength;
  // a chunk cut to `idx` rows (used to trim the last one, and to thin old ones)
  function pick(c, K, idx) {
    const o = newChunk(K, idx.length); o.n = idx.length;
    idx.forEach((i, j) => {
      o.t[j] = c.t[i]; o.e.set(c.e.subarray(i * E, i * E + E), j * E);
      o.f.set(c.f.subarray(i * K * F, (i + 1) * K * F), j * K * F); o.u.set(c.u.subarray(i * K * U, (i + 1) * K * U), j * K * U); o.b.set(c.b.subarray(i * K * B, (i + 1) * K * B), j * K * B);
    });
    return o;
  }

  // ---------- 1. recording ----------
  // cars: [{ x, z, dist, h, v, steer, thr, brk, comp, drs, inPit, stop, ret, fin, hid, off, spun, wing }], read, never kept.
  // The last slot (K - 1) is the safety car.
  class Recorder {
    constructor(meta, opts) {
      const o = Object.assign({}, CFG.on, opts || {});
      this.meta = meta; this.N = meta.cars.length; this.K = this.N + 1; this.dt = 1 / o.hz; this.max = o.maxBytes;
      this.chunks = []; this.cur = null; this.next = -1; this.bytes = 0; this.thin = -1; this.events = []; this.last = null; this.frames = 0;
    }
    due(t) { return t >= this.next; }
    sample(t, cars, env) {
      if (this.last != null && t <= this.last) return false;
      if (!this.cur || this.cur.n >= CHUNK) { this.cur = newChunk(this.K, CHUNK); this.chunks.push(this.cur); this.bytes += chunkBytes(this.cur); }
      const c = this.cur, i = c.n, K = this.K;
      c.t[i] = t; c.e[i * E] = Math.round(clamp(env.wet || 0, 0, 1) * 255); c.e[i * E + 1] = Math.max(0, RC.indexOf(env.rc || 'green')); c.e[i * E + 2] = env.rain ? 1 : 0; c.e[i * E + 3] = env.sc ? 1 : 0;
      for (let k = 0; k < this.N; k++) put(c, i, k, K, cars[k]);
      if (env.sc) put(c, i, K - 1, K, env.sc);
      c.n++; this.frames++; this.last = t; this.next = t + this.dt - 1e-4;
      if (this.bytes > this.max && this.thin < 0) { this.thin = 0; this.dt *= 2; }
      if (this.thin >= 0) this._thin();
      return true;
    }
    // one old chunk per snapshot, so a long race never stops for it
    _thin() {
      const k = this.thin; if (this.chunks[k] === this.cur || k >= this.chunks.length) { this.thin = -1; return; }
      const c = this.chunks[k], idx = []; for (let i = 0; i < c.n; i += 2) idx.push(i);
      const o = pick(c, this.K, idx); this.bytes += chunkBytes(o) - chunkBytes(c); this.frames += o.n - c.n; this.chunks[k] = o; this.thin++;
    }
    event(k, t, d) { if (this.events.length < 4000) this.events.push(Object.assign({ k, t }, d)); }
    // the finished recording, or null if there's nothing worth keeping
    finish(more) {
      const ch = this.chunks.filter(c => c.n > 0).map(c => (c.n === c.t.length ? c : pick(c, this.K, Array.from({ length: c.n }, (_, i) => i))));
      if (!ch.length || this.frames < 20) return null;
      const meta = Object.assign({}, this.meta, more || {}, { v: VER, from: ch[0].t[0], to: this.last, frames: this.frames, bytes: ch.reduce((a, c) => a + chunkBytes(c), 0), raw: this.events });
      return { meta, chunks: ch };
    }
  }
  function put(c, i, k, K, q) {
    const f = (i * K + k) * F, u = (i * K + k) * U, b = (i * K + k) * B;
    c.f[f] = q.x; c.f[f + 1] = q.z; c.f[f + 2] = q.dist;
    c.u[u] = Math.round((((q.h % TAU) + TAU) % TAU) / TAU * 65535); c.u[u + 1] = Math.round(clamp(Math.abs(q.v), 0, 130) * 500);
    c.b[b] = Math.round(clamp(q.steer || 0, -1, 1) * 127) + 128; c.b[b + 1] = Math.round(clamp(q.thr || 0, 0, 1) * 15) << 4 | Math.round(clamp(q.brk || 0, 0, 1) * 15);
    c.b[b + 2] = Math.max(0, COMP.indexOf(q.comp)) | (q.drs ? 8 : 0) | (q.inPit ? 16 : 0) | (q.stop ? 32 : 0) | (q.ret ? 64 : 0) | (q.fin ? 128 : 0);
    c.b[b + 3] = (q.hid ? 1 : 0) | (q.off ? 2 : 0) | (q.v < 0 ? 4 : 0) | (q.spun ? 8 : 0) | Math.round(clamp(q.wing || 0, 0, 1) * 15) << 4;
  }

  // ---------- 2. reading back ----------
  const blank = () => ({ x: 0, z: 0, dist: 0, h: 0, v: 0, steer: 0, thr: 0, brk: 0, comp: 'soft', drs: false, inPit: false, stop: false, ret: false, fin: false, hid: false, off: false, spun: false, wing: 0 });
  class Player {
    constructor(rep) {
      const m = rep.meta; this.meta = m; this.chunks = rep.chunks; this.N = m.cars.length; this.K = this.N + 1;
      let n = 0; this.base = rep.chunks.map(c => { const b = n; n += c.n; return b; }); this.n = n;
      this.t = new Float64Array(n); rep.chunks.forEach((c, i) => this.t.set(c.t.subarray(0, c.n), this.base[i]));
      this.from = this.t[0]; this.to = this.t[n - 1];
      this.cars = Array.from({ length: this.N }, blank); this.sc = blank(); this.env = { wet: 0, rc: 'green', rain: false, sc: false };
      this._ch = 0;
    }
    // the last snapshot at or before t
    at(t) { let a = 0, b = this.n - 1; if (t >= this.t[b]) return b; while (b - a > 1) { const m = (a + b) >> 1; if (this.t[m] <= t) a = m; else b = m; } return a; }
    _loc(i) { let k = this._ch; while (k > 0 && this.base[k] > i) k--; while (k + 1 < this.base.length && this.base[k + 1] <= i) k++; this._ch = k; return [this.chunks[k], i - this.base[k]]; }
    raw(i, k, o) {
      const [c, r] = this._loc(i), K = this.K, f = (r * K + k) * F, u = (r * K + k) * U, b = (r * K + k) * B, s = c.b[b + 2], q = c.b[b + 3];
      o.x = c.f[f]; o.z = c.f[f + 1]; o.dist = c.f[f + 2]; o.h = c.u[u] / 65535 * TAU; o.v = c.u[u + 1] / 500 * (q & 4 ? -1 : 1);
      o.steer = (c.b[b] - 128) / 127; o.thr = (c.b[b + 1] >> 4) / 15; o.brk = (c.b[b + 1] & 15) / 15;
      o.comp = COMP[s & 7] || 'soft'; o.drs = !!(s & 8); o.inPit = !!(s & 16); o.stop = !!(s & 32); o.ret = !!(s & 64); o.fin = !!(s & 128);
      o.hid = !!(q & 1); o.off = !!(q & 2); o.spun = !!(q & 8); o.wing = (q >> 4) / 15;
      return o;
    }
    envAt(i, o) { const [c, r] = this._loc(i); o.wet = c.e[r * E] / 255; o.rc = RC[c.e[r * E + 1]] || 'green'; o.rain = !!c.e[r * E + 2]; o.sc = !!c.e[r * E + 3]; return o; }
    // fill this.cars / this.sc / this.env for time t
    seek(t) {
      t = clamp(t, this.from, this.to); const i = this.at(t), j = Math.min(this.n - 1, i + 1), h = this.t[j] - this.t[i], s = h > 0 ? clamp((t - this.t[i]) / h, 0, 1) : 0;
      this.envAt(i, this.env); const w = this.envAt(j, EB); this.env.wet += (w.wet - this.env.wet) * s;
      const z = Math.max(0, i - 1), y = Math.min(this.n - 1, j + 1);
      for (let k = 0; k < this.N; k++) this._mix(z, i, j, y, k, s, h, this.cars[k]);
      if (this.env.sc) { if (w.sc) this._mix(z, i, j, y, this.K - 1, s, h, this.sc, true); else this.raw(i, this.K - 1, this.sc); }
      return this;
    }
    _mix(z, i, j, y, k, s, h, o, noEnds) {
      this.raw(i, k, o); if (s <= 0 || i === j) return o;
      const a = QA, b = this.raw(j, k, QB); a.x = o.x; a.z = o.z; a.h = o.h; a.v = o.v;
      // put somewhere else between two snapshots (red flag, recovered by the marshals): a cut, not a slide
      if (Math.hypot(b.x - a.x, b.z - a.z) > (Math.max(Math.abs(a.v), Math.abs(b.v)) + 12) * h * 1.5 + 3) return o;
      // a curve through both places that leaves and arrives in the direction the car was going
      const s2 = s * s, s3 = s2 * s, h00 = 2 * s3 - 3 * s2 + 1, h10 = s3 - 2 * s2 + s, h01 = 3 * s2 - 2 * s3, h11 = s3 - s2, va = a.v * h, vb = b.v * h;
      o.x = h00 * a.x + h10 * va * Math.sin(a.h) + h01 * b.x + h11 * vb * Math.sin(b.h);
      o.z = h00 * a.z + h10 * va * Math.cos(a.h) + h01 * b.z + h11 * vb * Math.cos(b.h);
      // heading: the same kind of curve, its slopes from the snapshots either side
      const d = wrap(b.h - a.h), before = noEnds || z === i ? d : wrap(a.h - this.raw(z, k, QC).h), after = noEnds || y === j ? d : wrap(this.raw(y, k, QC).h - b.h);
      const ok = Math.abs(d) < 1 && Math.abs(before) < 1 && Math.abs(after) < 1, ma = ok ? (before + d) / 2 : d, mb = ok ? (d + after) / 2 : d;
      o.h = a.h + h10 * ma + h01 * d + h11 * mb;
      o.v = a.v + (b.v - a.v) * s; o.dist += (b.dist - o.dist) * s; o.steer += (b.steer - o.steer) * s; o.thr += (b.thr - o.thr) * s; o.brk += (b.brk - o.brk) * s;
      return o;
    }
    order() { return orderOf(this.cars, this.meta.cars); }
    lapOf(k) { return clamp(Math.floor(this.cars[k].dist / this.meta.L) + 1, 1, this.meta.laps); }
    sectorOf(k) { const f = ((this.cars[k].dist / this.meta.L) % 1 + 1) % 1; return f < 1 / 3 ? 1 : f < 2 / 3 ? 2 : 3; }
  }
  const QA = blank(), QB = blank(), QC = blank(), EB = {};
  const wrap = a => { while (a > Math.PI) a -= TAU; while (a < -Math.PI) a += TAU; return a; };
  // running order, the way the timing tower ranks it: finishers by when they finished, retired last
  function orderOf(cars, info) {
    const fin = k => (info[k].finishTime != null ? info[k].finishTime : 1e9);
    return cars.map((_, k) => k).sort((a, b) => {
      const A = cars[a], C = cars[b]; if (A.ret !== C.ret) return A.ret ? 1 : -1;
      if (A.fin && C.fin) return fin(a) - fin(b); if (A.fin !== C.fin) return A.fin ? -1 : 1;
      return C.dist - A.dist;
    });
  }

  // ---------- 3. highlights ----------
  // Worked out from the recording, never guessed. An overtake is a change of order
  // on the track that lasts: both cars out of the pits, racing (no safety car),
  // neither retired or already finished, and still that way round HOLD seconds later.
  // A battle is a car really attacking, not a line of cars: under 0.6 s, for 12 s or more, after lap 1.
  const HL = { step: 0.2, hold: 3, clear: 2.5, rejoin: 8, start: 20, battleGap: 0.6, battleMin: 12, battleRest: 2.5, top: 24, topBattles: 6 };
  const GREEN = { green: 1 };
  function index(rep, o) {
    const P = rep instanceof Player ? rep : new Player(rep), M = P.meta, N = P.N, L = M.L, info = M.cars, C = Object.assign({}, HL, o || {}), out = [];
    const me = info.findIndex(c => c.me), nm = k => info[k].code, lapAt = d => clamp(Math.floor(d / L) + 1, 1, M.laps);
    const add = (type, t, lead, cars, lap, text, score, x) => out.push(Object.assign({ type, t, go: Math.max(P.from, t - lead), cars, lap, text, score: score + (cars.includes(me) ? 4 : 0) }, x || {}));
    const q = Array.from({ length: N }, blank), env = {}, offT = new Float64Array(N).fill(-1e9), spunT = new Float64Array(N).fill(-1e9), spinOn = new Float64Array(N).fill(-1), spunSaid = new Float64Array(N).fill(-1e9), pitOut = new Float64Array(N).fill(-1e9);
    const pit = new Array(N).fill(null), was = { ret: new Array(N).fill(false), pos: null, rc: 'green', lead: -1 };
    let cand = [], lead = null; const fights = new Map(), word = p => (p === 1 ? 'the lead' : 'P' + p), contacts = mergeContacts(M.raw || []);
    const bumped = (a, b, t) => contacts.some(c => (c.a === a && c.b === b || c.a === b && c.b === a) && c.t > t - 3 && c.t <= t + 0.5);
    let grid = null, first = false, tPrev = -1e9, neutralAt = -1e9;
    const endFight = f => { const len = f.last - f.t0; if (len >= C.battleMin) { const [a, b] = f.pair, p = f.best; add('battle', f.tMin, 5, [b, a], f.lap, nm(a) + ' and ' + nm(b) + ', ' + Math.round(len) + ' s nose to tail for ' + word(p), (p <= 3 ? 3 : p <= 10 ? 1.5 : 0.5) + Math.min(1.5, len / 60), { len, from: f.t0, until: Math.min(f.last, f.tMin + 8) }); } };
    for (let i = 0; i < P.n; i++) {
      const t = P.t[i]; if (t - tPrev < C.step - 1e-3 && i < P.n - 1) continue; tPrev = t;
      for (let k = 0; k < N; k++) P.raw(i, k, q[k]); P.envAt(i, env);
      const ord = orderOf(q, info), pos = new Array(N); ord.forEach((k, p) => { pos[k] = p + 1; });
      if (!grid) { grid = pos.slice(); }
      // flags from race control
      if (env.rc !== was.rc) {
        const lapL = lapAt(q[ord[0]].dist);
        if (env.rc === 'sc') add('sc', t, 2, [], lapL, 'Safety car', 5); else if (env.rc === 'vsc') add('vsc', t, 2, [], lapL, 'Virtual safety car', 4);
        else if (env.rc === 'red') add('red', t, 4, [], lapL, 'Red flag', 6); else if (env.rc === 'green' && !/^vsc/.test(was.rc)) add('green', t, 4, [], lapL, 'Racing again', 3.5);
        was.rc = env.rc;
      }
      if (!GREEN[env.rc]) neutralAt = t; const racing = t - neutralAt > 1;
      for (let k = 0; k < N; k++) {
        const c = q[k]; if (c.off) offT[k] = t;
        // facing the wrong way for more than a moment, while still moving: a spin
        if (c.spun && !c.inPit && !c.ret) { if (spinOn[k] < 0) spinOn[k] = t; else if (t - spinOn[k] >= 0.35 && t - spunSaid[k] > 8) { spunSaid[k] = t; spunT[k] = t; add('spin', spinOn[k], 3, [k], lapAt(c.dist), nm(k) + ' spins', 3.5); } } else spinOn[k] = -1;
        if (c.ret && !was.ret[k]) add('out', t, 5, [k], lapAt(c.dist), nm(k) + ' is out' + (info[k].why ? ': ' + info[k].why : ''), 4 + (was.pos && was.pos[k] <= 3 ? 2 : 0));
        was.ret[k] = c.ret;
        // a visit to the pits, told when it's over: what it was and which tyres went on
        if (c.inPit && !pit[k]) { if (!c.ret && !c.fin) pit[k] = { t, pos: was.pos ? was.pos[k] : pos[k], comp: c.comp, lap: lapAt(c.dist), stop: false }; }
        else if (pit[k]) { const v = pit[k]; if (c.stop) v.stop = true;
          if (!c.inPit) { pit[k] = null; pitOut[k] = t; add('pit', v.t, 1, [k], v.lap, nm(k) + (v.stop ? ' pits from P' + v.pos + ': ' + tyres(c.comp) : ' drives through the pits from P' + v.pos), v.pos === 1 ? 2.5 : v.pos <= 3 ? 2 : 0.8); } }
      }
      if (was.pos && t - P.from >= C.start) {
        if (!first) { first = true; const d = me >= 0 ? grid[me] - pos[me] : 0;
          if (P.from < 5) add('start', P.from, 0, me >= 0 ? [me] : [], 1, 'The start' + (me >= 0 && !q[me].ret ? ': you go from P' + grid[me] + (d ? ' to P' + pos[me] : ' and hold it') : ''), 5); }
        else {
          // who got ahead of whom since the last look
          for (let a = 0; a < N; a++) if (pos[a] < was.pos[a]) for (let b = 0; b < N; b++) if (b !== a && was.pos[b] < was.pos[a] && pos[b] > pos[a]) {
            const A = q[a], D = q[b]; if (!racing || A.inPit || D.inPit || A.ret || D.ret || A.fin || D.fin || pit[a] || pit[b] || t - Math.max(pitOut[a], pitOut[b]) < C.rejoin) continue;
            const undo = cand.findIndex(c => c.a === b && c.b === a); if (undo >= 0) { cand.splice(undo, 1); continue; }      // straight back to how it was: neither was an overtake
            cand.push({ a, b, t, pos: pos[a], lap: lapAt(A.dist), off: t - offT[b] < 3, spun: t - spunT[b] < 4 || spinOn[b] >= 0 });
          }
        }
      }
      // does it last?
      cand = cand.filter(c => {
        const A = q[c.a], D = q[c.b]; if (pos[c.a] > pos[c.b] || D.inPit || A.inPit || D.ret || A.ret) return false;
        if (!(A.fin && D.fin) && (t - c.t < C.hold || A.dist - D.dist < C.clear)) return true;      // not over yet, or still side by side
        const last = c.lap >= M.laps, how = c.spun ? ', who had spun' : c.off ? ', who ran wide' : bumped(c.a, c.b, c.t) ? ' after contact' : '';
        add('pass', c.t, 4, [c.a, c.b], c.lap, (last ? 'Last lap: ' : '') + nm(c.a) + (c.pos === 1 ? ' takes the lead from ' + nm(c.b) : ' passes ' + nm(c.b)) + how + (c.pos === 1 ? '' : ' for P' + c.pos), (c.pos === 1 ? 6 : c.pos <= 3 ? 4 : c.pos <= 10 ? 2 : 1) + (last ? 2 : 0), { pos: c.pos, last, lead: c.pos === 1 });
        return false;
      });
      // a new leader, and why (an overtake for the lead is already told above)
      const p1 = ord[0]; if (was.lead < 0) was.lead = p1;
      if (p1 !== was.lead) { if (!lead || lead.k !== p1) lead = { k: p1, t, old: was.lead, lap: lapAt(q[p1].dist), pit: q[was.lead].inPit, ret: q[was.lead].ret };
        if (t - lead.t >= C.hold || q[p1].fin) { const l = lead; was.lead = p1; lead = null; if (!q[p1].fin && (l.pit || l.ret || t < P.from + C.start + C.hold)) add('lead', l.t, 3, [l.k], l.lap, nm(l.k) + ' leads' + (l.pit ? ': ' + nm(l.old) + ' is in the pits' : l.ret ? ': ' + nm(l.old) + ' is out' : ' after the start'), 4.5); } } else lead = null;
      // close fights
      if (racing && q[ord[0]].dist > L) for (let p = 0; p + 1 < N; p++) { const a = ord[p], b = ord[p + 1], A = q[a], D = q[b]; if (D.ret || A.fin || A.inPit || D.inPit || D.v < 12) continue;
        const gap = (A.dist - D.dist) / D.v; if (gap > C.battleGap) continue; const key = Math.min(a, b) + '|' + Math.max(a, b); let f = fights.get(key);
        if (f && t - f.last > C.battleRest) { endFight(f); f = null; } if (!f) fights.set(key, f = { pair: [a, b], t0: t, last: t, best: p + 1, lap: 0, tMin: t, min: 9 }); f.last = t; f.best = Math.min(f.best, p + 1); if (gap < f.min) { f.min = gap; f.tMin = t; f.pair = [a, b]; f.lap = lapAt(D.dist); } }
      was.pos = pos;
    }
    fights.forEach(endFight);
    for (const c of contacts) { const hard = c.v > 14; if (c.b == null) { if (c.v >= 0.35) add('hit', c.t, 3, [c.a], c.lap, nm(c.a) + ' hits the barrier', 2 + c.v * 2); } else add('contact', c.t, 3, [c.a, c.b], c.lap, nm(c.a) + ' and ' + nm(c.b) + (hard ? ' collide' : ' touch'), hard ? 3 : 1); }
    // the finish: only what was recorded (a race ended early from the pause menu has none)
    const fin = info.map((c, k) => ({ k, f: c.finishTime })).filter(x => x.f != null && x.f <= P.to + 0.5).sort((a, b) => a.f - b.f);
    if (fin.length) { add('finish', fin[0].f, 7, [fin[0].k], M.laps, nm(fin[0].k) + ' takes the chequered flag', 7);
      const r = (M.results || []).slice(0, 3).map(x => info.findIndex(c => c.id === x.id)); if (r.length === 3 && r.every(k => fin.some(f => f.k === k))) add('podium', Math.max(...r.map(k => info[k].finishTime)), 6, r, M.laps, 'The podium: ' + r.map(nm).join(', '), 6);
      fin.forEach((x, p) => { const y = fin[p - 1]; if (y && x.f - y.f < (p <= 3 || x.k === me || y.k === me ? 1 : 0.4)) add('final', x.f, 8, [y.k, x.k], M.laps, nm(y.k) + ' beats ' + nm(x.k) + ' to the line by ' + (x.f - y.f).toFixed(3) + ' s, for P' + p, (p <= 3 ? 5 : 2) + (x.f - y.f < 0.3 ? 1 : 0)); }); }
    // a fight that ended in an overtake is told once, as the overtake
    const told = e => e.type === 'battle' && out.some(x => x.type === 'pass' && Math.abs(x.t - e.t) < 8 && x.cars.includes(e.cars[0]) && x.cars.includes(e.cars[1]));
    out.sort((a, b) => a.t - b.t); [...out].filter(e => !told(e)).sort((a, b) => b.score - a.score || a.t - b.t).filter((() => { let n = 0; return x => x.type !== 'battle' || ++n <= C.topBattles; })()).slice(0, C.top).filter(e => e.score >= 2).forEach(e => { e.top = true; });
    return out;
  }
  const tyres = c => ({ soft: 'softs', medium: 'mediums', hard: 'hards', inter: 'inters', wet: 'full wets' })[c] || c;
  // one touch often reports several times: keep the hardest of each coming-together
  function mergeContacts(raw) {
    const out = []; for (const e of raw) { if (e.k !== 'contact' && e.k !== 'wall') continue; const b = e.k === 'wall' ? null : e.b, p = out.find(x => x.b === b && (b == null ? x.a === e.a : x.a === e.a || x.b === e.a && x.a === b) && e.t - x.end < 3) || (b != null && out.find(x => x.b != null && x.a === b && x.b === e.a && e.t - x.end < 3));
      if (p) { p.end = e.t; p.v = Math.max(p.v, e.v); } else out.push({ a: e.a, b, t: e.t, end: e.t, v: e.v, lap: e.lap || 1 }); }
    return out;
  }
  const TYPES = { start: 'Start', pass: 'Overtake', lead: 'New leader', battle: 'Battle', contact: 'Contact', hit: 'Crash', spin: 'Spin', out: 'Retirement', pit: 'Pit stop', sc: 'Safety car', vsc: 'Virtual safety car', red: 'Red flag', green: 'Restart', final: 'To the line', finish: 'Finish', podium: 'Podium' };

  // ---------- 4. checking and saving ----------
  // why a replay can't be used, or null when it's fine
  function problem(rep) {
    try {
      const m = rep && rep.meta; if (!m || !(m.v >= 1)) return 'This replay is damaged.'; if (m.v > VER) return 'This replay is from a newer version of the game.';
      if (!Array.isArray(m.cars) || !m.cars.length || !(m.L > 100) || !(m.laps >= 1) || !m.track) return 'This replay is damaged.';
      const K = m.cars.length + 1; if (!Array.isArray(rep.chunks) || !rep.chunks.length) return 'The recording is missing.'; let t = -1, n = 0;
      for (const c of rep.chunks) { if (!c || !(c.n > 0) || c.t.length < c.n || c.e.length < c.n * E || c.f.length < c.n * K * F || c.u.length < c.n * K * U || c.b.length < c.n * K * B) return 'Part of the recording is missing.';
        for (let i = 0; i < c.n; i++) { if (!(c.t[i] > t)) return 'This replay is damaged.'; t = c.t[i]; } for (let i = 0; i < c.n * K * F; i++) if (c.f[i] !== c.f[i]) return 'This replay is damaged.'; n += c.n; }
      return n < 20 ? 'The recording is too short.' : null;
    } catch (e) { return 'This replay is damaged.'; }
  }

  // IndexedDB, in two parts: a small card per replay for the list, and the
  // recording itself, read only when you open it. Every call answers; none throws.
  class Store {
    constructor(idb, name, lim) { this.idb = idb; this.name = name || 'outlap_replays'; this.lim = Object.assign({ keep: CFG.keep, bytes: CFG.keepBytes }, lim || {}); this._db = null; }
    open() {
      if (this._db) return this._db; if (!this.idb) return Promise.reject(new Error('no storage'));
      const p = new Promise((ok, no) => { let r; try { r = this.idb.open(this.name, 1); } catch (e) { return no(e); }
        r.onupgradeneeded = () => { const d = r.result; if (!d.objectStoreNames.contains('cards')) d.createObjectStore('cards', { keyPath: 'id' }); if (!d.objectStoreNames.contains('data')) d.createObjectStore('data', { keyPath: 'id' }); };
        r.onsuccess = () => { const d = r.result; d.onversionchange = () => { d.close(); this._db = null; }; ok(d); }; r.onerror = () => no(r.error); r.onblocked = () => no(new Error('blocked')); });
      this._db = p; p.catch(() => { this._db = null; }); return p;
    }
    _do(mode, fn) { return this.open().then(d => new Promise((ok, no) => { const tx = d.transaction(['cards', 'data'], mode); let v; tx.oncomplete = () => ok(v && 'result' in v ? v.result : v); tx.onerror = tx.onabort = () => no(tx.error || new Error('aborted')); v = fn(tx.objectStore('cards'), tx.objectStore('data')); })); }
    // newest first
    list() { return this._do('readonly', c => c.getAll()).then(a => a.filter(x => x && x.id).sort((x, y) => y.when - x.when), () => []); }
    load(id) { let card; return this._do('readonly', c => c.get(id)).then(c => { card = c; return this._do('readonly', (_, d) => d.get(id)); }).then(d => { const rep = { meta: d && d.meta, chunks: d && d.chunks }, bad = !card || !d ? 'This replay is no longer here.' : problem(rep); return bad ? { error: bad } : { replay: rep }; }, () => ({ error: 'This browser would not open the replay.' })); }
    remove(id) { return this._do('readwrite', (c, d) => { c.delete(id); d.delete(id); }).then(() => true, () => false); }
    // save, making room from the oldest first. { ok, dropped } or { ok: false, full }
    async save(rep) {
      const m = rep.meta, card = cardOf(m); let all = await this.list(), dropped = 0;
      const over = () => all.length + 1 > this.lim.keep || all.reduce((a, x) => a + (x.bytes || 0), m.bytes) > this.lim.bytes;
      while (all.length && over()) { const old = all.pop(); await this.remove(old.id); dropped++; }
      for (;;) {
        try { await this._do('readwrite', (c, d) => { c.put(card); d.put({ id: m.id, meta: m, chunks: rep.chunks }); }); return { ok: true, dropped }; }
        catch (e) { if (!/quota/i.test((e && e.name || '') + (e && e.message || '')) || !all.length) return { ok: false, full: /quota/i.test((e && e.name || '') + ''), dropped }; const old = all.pop(); await this.remove(old.id); dropped++; }
      }
    }
  }
  const cardOf = m => ({ id: m.id, v: m.v, when: m.when, track: m.track, gp: m.gp, laps: m.laps, kind: m.kind, bytes: m.bytes, secs: m.to - m.from, early: !!m.early, from: m.from, me: m.cars.filter(c => c.me).map(c => ({ name: c.name, code: c.code, team: c.team }))[0] || null,
    pos: (m.results || []).findIndex(r => r.me) + 1 || null, win: (m.results || [])[0] ? m.results[0].name : null, season: m.season || null });

  return { VER, CFG, HL, TYPES, COMP, RC, CAR_BYTES, Recorder, Player, Store, index, orderOf, problem, mergeContacts, cardOf, tyres };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = REPLAY;
