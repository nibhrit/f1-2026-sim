// ============================================================
// Time Trial (2.2, BUILD 155) — the rules and the record book.
//
//   Judge   watches one lap and says whether it counts, and if not why
//   Book    personal bests, best sectors and the leaderboard, saved on this
//           device, one entry per circuit / car / conditions / kind of start
//
// The lap clock, the sectors and the track-limits call are the game's own
// (main.js); the ghost is a one-car recording (replay.js). No DOM, no three.js.
// See docs/TIME_TRIAL.md. Tests: tests/timetrial_test.js.
// ============================================================
const TRIAL = (function () {
  'use strict';
  const VER = 1, KEY = 'outlap_trial';
  // fixed conditions: the same every lap, each with the tyre that suits it
  const COND = {
    dry:  { name: 'Dry',  wet: 0,    rain: false, tyre: 'soft' },
    damp: { name: 'Damp', wet: 0.35, rain: true,  tyre: 'inter' },
    wet:  { name: 'Wet',  wet: 0.8,  rain: true,  tyre: 'wet' },
  };
  const KINDS = { flying: 'Flying lap', standing: 'Standing start' };
  const LAPS = [0, 3, 5, 10];                    // 0 = as many as you like
  const REASONS = {
    limits: 'track limits', cut: 'cut the track', missed: 'missed part of the track', wrong: 'wrong way', moved: 'car was put back on the track',
    crash: 'crash', pit: 'pit lane', auto: 'autopilot', short: 'not a full lap',
  };
  const TH = {
    gates: 24,          // checkpoints a lap, evenly spaced; all of them, in order
    back: 12,           // m lost against the furthest point reached: going the wrong way, not just a spin
    cut: 6,             // m gained on the road while off it
    minShare: 0.9,      // of the circuit's length that has to be driven for it to be a lap (the racing line is a little shorter)
  };

  // ---------- 1. does this lap count? ----------
  // step() once a physics step, with s = metres from the line. The first thing
  // that goes wrong decides it; after that the lap can't be saved.
  class Judge {
    constructor(L) { this.L = L; this.reset(0); this.live = false; }
    // a lap begins: s0 = where (a standing lap begins behind the line, so s0 < 0)
    reset(s0) { this.live = true; this.why = null; this.s0 = s0 || 0; this.s = null; this.max = -1e9; this.gate = 0; this.px = this.pz = null; this.gain = 0; this.dist = 0; }
    fail(why) { if (!this.live || this.why) return null; this.why = why; return why; }
    // o: { s, x, z, off, limits, pit, dead, auto }. Returns the reason the moment a lap is lost, else null.
    step(o) {
      if (!this.live) return null;
      let s = o.s; if (this.s == null) { if (s > this.L / 2 && this.s0 < 0) s -= this.L; this.s = s; this.max = s; this.px = o.x; this.pz = o.z; }
      let d = s - ((this.s % this.L) + this.L) % this.L; if (this.s < 0 && s > this.L / 2) d = s - this.L - this.s; else if (this.s < 0 && s < this.L / 2) d = s - this.s;
      if (d < -this.L / 2) d += this.L; else if (d > this.L / 2) d -= this.L;
      const went = Math.hypot(o.x - this.px, o.z - this.pz); this.px = o.x; this.pz = o.z; this.s += d; this.dist += went;
      if (o.auto) return this.fail('auto'); if (o.pit) return this.fail('pit'); if (o.dead) return this.fail('crash');
      if (went > 25) return this.fail('moved');
      if (o.limits) return this.fail('limits');
      // off the road, how much further round the lap did you get than you drove? (a chicane taken straight)
      if (o.off) { this.gain += d - went; if (this.gain > TH.cut) return this.fail('cut'); } else this.gain = 0;
      if (this.s > this.max) this.max = this.s; else if (this.max - this.s > TH.back) return this.fail('wrong');
      const g = Math.floor(Math.max(0, this.s) / (this.L / TH.gates)); if (g > this.gate + 1) return this.fail('missed'); if (g > this.gate) this.gate = g;
      return null;
    }
    // over the line: { ok, why }
    close() {
      const whole = this.gate >= TH.gates - 1 && this.dist >= this.L * TH.minShare; if (!whole) this.fail('short');
      const r = { ok: this.live && !this.why, why: this.why }; this.live = false; return r;
    }
  }

  // ---------- 2. the record book ----------
  const keyOf = c => [c.track, c.team, c.cond, c.kind].join('|');
  const ms = t => Math.round(t * 1000);
  const good = (t, L) => isFinite(t) && t > 20 && t < 1000 && !(L > 0 && L / t > 110);             // (110 m/s average: nothing drives that)
  const clean = (x, n) => String(x == null ? '' : x).replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, n);
  function okEntry(e) {
    return e && typeof e === 'object' && typeof e.track === 'string' && typeof e.team === 'string' && COND[e.cond] && KINDS[e.kind] && good(e.ms / 1000)
      && Array.isArray(e.sec) && e.sec.length === 3 && e.sec.every(x => x === null || (isFinite(x) && x > 0)) && typeof e.name === 'string';
  }
  class Book {
    constructor(store) { this.store = store; this.saved = true; this.read(); }
    read() {
      let d = null; try { d = JSON.parse((this.store && this.store.getItem(KEY)) || 'null'); } catch (e) {}
      this.locked = !!(d && d.v > VER);                                          // a newer game's file: show nothing, touch nothing
      const s = this.d = { v: VER, name: '', set: {}, pb: {}, board: {} }; if (!d || typeof d !== 'object' || this.locked) return;
      s.name = clean(d.name, 20); if (d.set && typeof d.set === 'object') s.set = d.set;
      for (const k in (d.pb || {})) { const e = d.pb[k]; if (okEntry(e) && keyOf(e) === k) s.pb[k] = Object.assign({}, e, { best: Array.isArray(e.best) && e.best.length === 3 ? e.best.map(x => (isFinite(x) && x > 0 ? x : null)) : e.sec.slice(), cp: Array.isArray(e.cp) ? e.cp : null }); }
      for (const t in (d.board || {})) if (Array.isArray(d.board[t])) { const a = d.board[t].filter(e => okEntry(e) && e.track === t); if (a.length) s.board[t] = sortBoard(a); }
    }
    write() { if (this.locked) return (this.saved = false); try { if (!this.store) return (this.saved = false); this.store.setItem(KEY, JSON.stringify(this.d)); return (this.saved = true); } catch (e) { return (this.saved = false); } }
    pb(c) { return this.d.pb[keyOf(c)] || null; }
    // the best there is at a circuit for this car and these conditions, either kind of start
    bestAt(track, team, cond) { let b = null; for (const k in this.d.pb) { const e = this.d.pb[k]; if (e.track === track && (!team || e.team === team) && (!cond || e.cond === cond) && (!b || e.ms < b.ms)) b = e; } return b; }
    settings(x) { if (x) { Object.assign(this.d.set, x); this.write(); } return this.d.set; }
    get name() { return this.d.name; } setName(n) { this.d.name = clean(n, 20); this.write(); return this.d.name; }
    // a valid lap. l: { track, len, team, cond, kind, tyre, aids, input, name, time, sectors, cp, at, build }
    // -> { pb, first, gain, rank, of, sec:[was it the best sector ever], saved }
    submit(l) {
      if (!good(l.time, l.len) || !COND[l.cond] || !KINDS[l.kind]) return null;
      const k = keyOf(l), old = this.d.pb[k] || null, t = ms(l.time), sec = [0, 1, 2].map(i => (l.sectors && l.sectors[i] > 0 ? ms(l.sectors[i]) : null));
      const e = { id: l.id || 't' + l.at.toString(36) + Math.floor(Math.random() * 1e6).toString(36), v: VER, track: l.track, len: Math.round(l.len), team: l.team, cond: l.cond, kind: l.kind, tyre: l.tyre, aids: l.aids || '', input: l.input || '', name: clean(l.name, 20) || 'You', ms: t, sec, at: l.at, build: l.build || 0 };
      const was = old ? old.best : [null, null, null], secUp = sec.map((x, i) => x != null && (was[i] == null || x < was[i])), best = was.map((x, i) => (secUp[i] ? sec[i] : x)), isPB = !old || t < old.ms;
      // a slower lap never replaces a better one; its sectors can still be your best
      if (isPB) this.d.pb[k] = Object.assign({}, e, { best, cp: (l.cp || []).map(x => (x == null ? null : ms(x))) }); else old.best = best;
      const a = this.d.board[l.track] || (this.d.board[l.track] = []), same = a.findIndex(x => x.name === e.name && keyOf(x) === k);
      if (same < 0) a.push(e); else if (t < a[same].ms) a[same] = e;
      sortBoard(a); if (a.length > 60) a.length = 60;
      const view = this.board(l.track, { cond: l.cond, kind: l.kind }), mine = view.findIndex(x => x.name === e.name && x.team === e.team);
      this.write(); return { pb: isPB, first: !old, gain: old ? (old.ms - t) / 1000 : null, rank: mine + 1, of: view.length, sec: secUp, entry: e, saved: this.saved };
    }
    board(track, f) { return (this.d.board[track] || []).filter(e => !f || ((!f.cond || e.cond === f.cond) && (!f.kind || e.kind === f.kind) && (!f.team || e.team === f.team))); }
    // forget one circuit
    clear(track) { delete this.d.board[track]; for (const k in this.d.pb) if (this.d.pb[k].track === track) delete this.d.pb[k]; return this.write(); }
  }
  // quickest first; the same time: whoever did it first
  function sortBoard(a) { return a.sort((x, y) => x.ms - y.ms || (x.at || 0) - (y.at || 0)); }
  // best possible lap from your best sectors, or null until you have all three
  const ideal = pb => (pb && pb.best && pb.best.every(x => x != null) ? pb.best.reduce((a, b) => a + b, 0) / 1000 : null);

  // ---------- 3. ahead or behind ----------
  // hundredths either way are noise, not pace
  const deltaClass = d => (d == null || !isFinite(d) ? '' : Math.abs(d) < 0.05 ? 'delta-even' : d < 0 ? 'delta-neg' : 'delta-pos');

  return { VER, KEY, COND, KINDS, LAPS, REASONS, TH, Judge, Book, keyOf, ideal, deltaClass, sortBoard };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = TRIAL;
