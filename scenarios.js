// ============================================================
// Scenarios (2.2, BUILD 156) — short challenges set inside the normal race
// simulation. Three separate things live here, none of which touch the page or
// the cars:
//   DEFS   what each scenario is (data only: add one here and it is playable)
//   Run    the objective engine: fed facts from the race, says how it stands
//   Store  what you've completed, and your best results, on this device
// main.js ("Scenarios" there) sets the race up from a definition and feeds the
// facts; scenarioui.js draws the screens. See docs/SCENARIOS.md.
// ============================================================
(function (root) {
  'use strict';

  // ---------- the scenarios ----------
  // start: 'grid' = a normal standing start; 'rolling' = already racing, on
  //   `lap` of `laps`, `at` metres past the line; 'sc' = behind the safety car.
  // ahead / behind: the cars around you, nearest first. gap = seconds to the
  //   next car; everyone not named is filled in by pace, `spread` seconds apart.
  // tyre: [compound, share of its life used 0..1]. others = the rest of the field.
  // goals = what you must do (all of them). bonus = a star each.
  const DEFS = [
    {
      id: 'last-lap-defence', title: 'Last-Lap Defence', tag: 'Defend', level: 2, mins: 3,
      line: 'Two laps left, a podium to protect, and a faster car behind you.',
      brief: 'You are third for Williams on tired hard tyres. Max Verstappen is half a second back on fresh softs, with two laps to go. Place the car, cover the inside, and get to the flag in front.',
      tip: 'He is quicker in the corners. Good exits keep him behind on the straights.',
      track: 'austria', seat: 'SAI', laps: 20,
      start: { kind: 'rolling', lap: 19, at: 120, pos: 3, ahead: [{ id: 'NOR', gap: 2.6 }, { id: 'LEC', gap: 1.8 }], behind: [{ id: 'VER', gap: 0.6, tyre: ['soft', 0.2], chase: true }, { gap: 2.4 }], tyre: ['hard', 0.45], others: ['hard', 0.4], spread: 2.2, cars: 12 },
      weather: 'dry',
      goals: [{ kind: 'hold', pos: 3, grace: 6 }],
      bonus: [{ kind: 'hold', pos: 3, grace: 0, text: 'Never lose the place, not even for a moment' }, { kind: 'clean', hits: 0, pens: 0, text: 'No contact and no penalties' }],
      badge: 'Brick Wall',
    },
    {
      id: 'overtake-challenge', title: 'Overtake Challenge', tag: 'Attack', level: 1, mins: 7,
      line: 'A quick car in the wrong place. Make up three positions in four laps.',
      brief: 'Oscar Piastri\'s McLaren is stuck in ninth after a slow stop. Everyone ahead is on older tyres, and Monza has the longest straights of the year. Gain three places by the flag.',
      tip: 'Get within a second at the detection line for DRS, then brake late into the chicanes.',
      track: 'italy', seat: 'PIA', laps: 20,
      start: { kind: 'rolling', lap: 17, at: 150, pos: 9, ahead: [{ id: 'HUL', gap: 1.0 }, { id: 'OCO', gap: 1.2 }, { id: 'LAW', gap: 1.3 }, { id: 'ALO', gap: 1.4 }, { id: 'ALB', gap: 1.6 }], behind: [{ id: 'BEA', gap: 1.6 }], tyre: ['soft', 0.1], others: ['hard', 0.8], spread: 2, cars: 14 },
      weather: 'dry',
      goals: [{ kind: 'gain', n: 3 }],
      bonus: [{ kind: 'gain', n: 4 }, { kind: 'clean', hits: 0, pens: 0, text: 'No contact and no penalties' }],
      badge: 'Late Braker',
    },
    {
      id: 'wet-survival', title: 'Wet-Weather Survival', tag: 'Survive', level: 2, mins: 7,
      line: 'Three laps of Spa in heavy rain. Bring it home without a spin.',
      brief: 'The rain has not stopped at Spa. Start eleventh for Alpine on full wets. The position does not matter: finish all three laps without spinning, and without leaving the road more than three times.',
      tip: 'Brake early and in a straight line, and be gentle with the throttle out of the slow corners.',
      track: 'belgium', seat: 'GAS', laps: 3,
      start: { kind: 'grid', pos: 11, tyre: ['wet', 0], others: ['wet', 0], cars: 16 },
      weather: 'storm',
      goals: [{ kind: 'laps', n: 3 }, { kind: 'clean', spins: 0, offs: 3, text: 'No spins, off the road three times at most' }],
      bonus: [{ kind: 'finish', pos: 10 }, { kind: 'clean', offs: 0, hits: 0, text: 'Never leave the road, no contact' }],
      badge: 'Rain Master',
    },
    {
      id: 'comeback-drive', title: 'Comeback Drive', tag: 'Recover', level: 2, mins: 9,
      line: 'Last on the grid in one of the quickest cars. Get into the points.',
      brief: 'A gearbox change puts George Russell\'s Mercedes at the back of a 16-car grid in Bahrain. You have new soft tyres, everyone else is on used hards, and there are five laps to reach the top ten.',
      tip: 'Do not try to win it at the first corner. The places come on the straights.',
      track: 'bahrain', seat: 'RUS', laps: 5,
      start: { kind: 'grid', pos: 16, tyre: ['soft', 0], others: ['hard', 0.8], cars: 16 },
      weather: 'dry',
      goals: [{ kind: 'finish', pos: 10 }],
      bonus: [{ kind: 'finish', pos: 8 }, { kind: 'clean', pens: 0, out: true, text: 'No penalties' }],
      badge: 'Back to Front',
    },
    {
      id: 'pit-strategy', title: 'Pit Strategy', tag: 'Strategy', level: 2, mins: 9,
      line: 'You still owe a pit stop. Pick the lap, pick the tyre, finish in the points.',
      brief: 'Lap 24 of 30 in Austria. Charles Leclerc is third on worn mediums and has not stopped yet. Half the cars around you have. Make your stop, and finish in the top seven.',
      tip: 'Press P (or Pit) to call the stop, then choose the tyre. Fresh tyres are worth more the sooner you have them.',
      track: 'austria', seat: 'LEC', laps: 30,
      start: { kind: 'rolling', lap: 24, at: 150, pos: 3, ahead: [{ id: 'NOR', gap: 2.5, stopped: true }, { id: 'VER', gap: 2.0, stopped: true }], behind: [{ id: 'PIA', gap: 1.8, stops: 25 }, { id: 'RUS', gap: 2.2, stops: 26 }, { id: 'HAM', gap: 2.4, stopped: true }, { id: 'ANT', gap: 3.5, stops: 25 }, { id: 'HAD', gap: 3.5, stopped: true }, { id: 'SAI', gap: 4.5, stopped: true }], tyre: ['medium', 0.75], others: ['hard', 0.4], spread: 3.5, cars: 18 },
      weather: 'dry',
      goals: [{ kind: 'pit', n: 1, fit: ['soft', 'hard'], text: 'Make your pit stop and fit a different tyre' }, { kind: 'finish', pos: 7 }],
      bonus: [{ kind: 'finish', pos: 5 }, { kind: 'clean', pens: 0, out: true, text: 'No penalties, pit lane lines included' }],
      badge: 'Pit Wall',
    },
    {
      id: 'safety-car-restart', title: 'Safety-Car Restart', tag: 'Restart', level: 2, mins: 6,
      line: 'The safety car is coming in. Time the restart and take a place.',
      brief: 'The safety car pulls in at the end of this lap at Interlagos. You are fourth for Ferrari on new softs, nose to tail with three cars that stayed out on old hards, with three racing laps after the restart. Finish on the podium.',
      tip: 'No overtaking before the start line. Leave a small gap, then go when the leader goes.',
      track: 'brazil', seat: 'HAM', laps: 20,
      start: { kind: 'sc', lap: 17, pos: 4, ahead: [{ id: 'ALB' }, { id: 'RUS' }, { id: 'NOR' }], behind: [{ id: 'VER' }, { id: 'ALO' }], tyre: ['soft', 0.1], others: ['hard', 0.85], cars: 14 },
      weather: 'dry',
      goals: [{ kind: 'finish', pos: 3 }],
      bonus: [{ kind: 'finish', pos: 2 }, { kind: 'clean', pens: 0, hits: 0, text: 'No contact and no penalties' }],
      badge: 'Green Flag',
    },
    {
      id: 'qualifying-sprint', title: 'Qualifying Sprint', tag: 'One lap', level: 2, mins: 5,
      line: 'Three laps of Silverstone on fresh softs to beat the target.',
      brief: 'The end of qualifying, and Lando Norris has a target to beat. You get a rolling start and three flying laps on new soft tyres. One clean lap under the target is enough.',
      tip: 'Track limits count: all four wheels off the road and the lap is lost.',
      track: 'britain', seat: 'NOR', laps: 3,
      start: { kind: 'laps', tyre: ['soft', 0] },
      weather: 'dry',
      goals: [{ kind: 'lap', ref: 92.14, over: 0.25 }],
      bonus: [{ kind: 'lap', ref: 92.14, over: -0.35 }, { kind: 'lap', ref: 92.14, over: 0.25, first: true, text: 'Do it on your first flying lap' }],
      badge: 'Pole Lap',
    },
    {
      id: 'podium-chase', title: 'Podium Chase', tag: 'Attack', level: 3, mins: 7,
      line: 'Fifth on the grid, five laps, and only the top three will do.',
      brief: 'A scrappy qualifying leaves Max Verstappen fifth in Montreal, behind the quickest cars of all. You have new soft tyres against their used hards, and five laps to reach the podium.',
      tip: 'The hairpin and the last chicane are the places. A clean start is worth two cars.',
      track: 'canada', seat: 'VER', laps: 5,
      start: { kind: 'grid', pos: 5, tyre: ['soft', 0], others: ['hard', 0.75], cars: 16 },
      weather: 'dry',
      goals: [{ kind: 'finish', pos: 3 }],
      bonus: [{ kind: 'finish', pos: 2 }, { kind: 'clean', pens: 0, out: true, text: 'No penalties' }],
      badge: 'Champagne',
    },
    {
      id: 'hold-the-lead', title: 'Hold the Lead', tag: 'Defend', level: 1, mins: 3,
      line: 'Leading at Monaco on old tyres. Keep them behind for three minutes.',
      brief: 'Fernando Alonso leads at Monaco on well-used hard tyres, with Charles Leclerc and two more quick cars queueing behind on better ones. Stay in front for three minutes.',
      tip: 'Nobody passes at Monaco unless you leave a door open. Be slow in the right places.',
      track: 'monaco', seat: 'ALO', laps: 20,
      start: { kind: 'rolling', lap: 14, at: 60, pos: 1, ahead: [], behind: [{ id: 'LEC', gap: 1.2, tyre: ['medium', 0.3], chase: true }, { id: 'PIA', gap: 1.2, tyre: ['medium', 0.3] }, { id: 'RUS', gap: 1.4 }], tyre: ['hard', 0.5], others: ['medium', 0.4], spread: 2, cars: 10 },
      weather: 'dry',
      goals: [{ kind: 'hold', pos: 1, secs: 180, grace: 5 }],
      bonus: [{ kind: 'hold', pos: 1, secs: 180, grace: 0, text: 'Never lose the lead, not even for a moment' }, { kind: 'clean', hits: 0, pens: 0, text: 'No contact and no penalties' }],
      badge: 'Immovable',
    },
    {
      id: 'rain-gamble', title: 'Rain Gamble', tag: 'Strategy', level: 3, mins: 10,
      line: 'Slicks on, rain arriving. Stop at the right moment.',
      brief: 'Lap 13 of 18 at Zandvoort, dry for now, with rain about to arrive. You are sixth for Racing Bulls. Change to rain tyres at the right time and come out of it in the top five.',
      tip: 'Too early and you cook the tyres; too late and you slide off. Watch the wetness bar.',
      track: 'netherlands', seat: 'LAW', laps: 18,
      start: { kind: 'rolling', lap: 13, at: 120, pos: 6, ahead: [{ id: 'OCO', gap: 1.6 }, { id: 'SAI', gap: 1.8 }], behind: [{ id: 'GAS', gap: 1.5 }, { id: 'BOR', gap: 1.8 }], tyre: ['medium', 0.4], others: ['medium', 0.45], spread: 2, cars: 14 },
      weather: 'incoming',
      goals: [{ kind: 'pit', n: 1, fit: ['inter', 'wet'], text: 'Stop for rain tyres' }, { kind: 'finish', pos: 5 }],
      bonus: [{ kind: 'finish', pos: 4 }, { kind: 'clean', spins: 0, pens: 0, text: 'No spins and no penalties' }],
      badge: 'Weather Eye',
    },
  ];
  const LEVELS = { 1: 'Easy', 2: 'Medium', 3: 'Hard' };
  // wet: where it starts. to / from / over: for weather on the way: how wet, and between which shares of the race
  const WEATHER = {
    dry: { name: 'Dry', wet: 0 },
    damp: { name: 'Light rain', wet: 0.3, rain: true },
    storm: { name: 'Heavy rain', wet: 0.8, rain: true },
    incoming: { name: 'Dry, rain on the way', wet: 0, peak: 0.55, arrive: 0.86, rain: false },
  };

  // ---------- words ----------
  const ord = n => n + (n % 100 > 10 && n % 100 < 14 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th');
  const plural = (n, w) => n + ' ' + w + (n === 1 ? '' : 's');
  const clock = s => { s = Math.max(0, Math.ceil(s)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
  const lapT = s => { const m = Math.floor(s / 60), r = s - m * 60; return m + ':' + (r < 10 ? '0' : '') + r.toFixed(3); };
  // what an objective asks, in words. `c` = { start, target(o) }: the same everywhere it is shown
  function say(o, c) {
    if (o.kind === 'all') return o.text || o.of.map(x => say(x, c)).join(', and ');
    if (o.text && !(o.kind === 'lap' && !o.first)) return o.text;
    switch (o.kind) {
      case 'finish': return o.pos === 1 ? 'Win the race' : o.pos === 3 ? 'Finish on the podium' : 'Finish ' + ord(o.pos) + ' or better';
      case 'gain': return 'Gain ' + plural(o.n, 'place') + (c && c.start ? ' (finish ' + ord(Math.max(1, c.start - o.n)) + ' or better)' : '');
      case 'laps': return 'Finish all ' + plural(o.n, 'lap');
      case 'lap': return 'A clean lap under ' + lapT(target(o, c));
      case 'hold': return (o.pos === 1 ? 'Keep the lead' : 'Stay ' + ord(o.pos) + ' or better') + (o.secs ? ' for ' + clock(o.secs) : ' to the flag');
      case 'pit': return 'Make ' + plural(o.n || 1, 'pit stop');
      case 'beat': return 'Finish ahead of ' + (c && c.name ? c.name(o.id) : o.id);
      case 'clean': return [o.hits != null && (o.hits ? 'at most ' + plural(o.hits, 'contact') : 'no contact'), o.spins != null && (o.spins ? 'at most ' + plural(o.spins, 'spin') : 'no spins'), o.offs != null && (o.offs ? 'off the road at most ' + plural(o.offs, 'time') : 'never off the road'), o.pens != null && 'no penalties'].filter(Boolean).join(', ').replace(/^./, x => x.toUpperCase());
    }
    return o.kind;
  }
  // the small print, where there is some
  function note(o) {
    if (o.kind === 'hold' && o.grace) return 'Lose the place and you have ' + o.grace + ' seconds to take it back.';
    if (o.kind === 'clean' && o.offs) return 'Off the road means all four wheels over the line.';
    if (o.kind === 'lap' && !o.first) return 'The target follows your AI level.';
    if (o.kind === 'pit' && o.fit) return 'Any stop that fits ' + o.fit.join(' or ') + ' tyres counts.';
    return '';
  }
  // a target lap is set from the perfect lap in that car (ref), your AI level as a gap to it, and a margin, in
  // percent; never closer than 0.4% to perfect, so it can be done at every level
  const target = (o, c) => o.under || Math.round(1000 * o.ref * (1 + Math.max(0.4, (c && c.pct != null ? c.pct : 0) + (o.over || 0)) / 100)) / 1000;

  // ---------- the objective engine ----------
  // Facts, every step of the race (`f`): t seconds since the start, pos, lap,
  // laps done since the start, offs, spins, hits, pens (seconds), stops
  // [{tyre}], times [{n, time, ok}], out (retired). At the end finish(f) gets
  // the classified result: pos, status 'run' | 'dnf' | 'dsq', whole (flag taken).
  // Each objective is 'open', 'ok' or 'fail'; once decided it never changes.
  const ENGINE = {
    finish: { now: (o, f) => f.pos <= o.pos, live: (o, f) => ord(f.pos), end: (o, f) => f.status === 'run' && f.pos <= o.pos },
    gain: { now: (o, f) => f.start - f.pos >= o.n, live: (o, f) => { const g = f.start - f.pos; return (g > 0 ? '+' : g < 0 ? '−' : '') + Math.abs(g) + ' of ' + o.n; }, end: (o, f) => f.status === 'run' && f.start - f.pos >= o.n },
    beat: { now: (o, f) => f.order.indexOf(o.id) > f.pos - 1, live: (o, f) => (f.order.indexOf(o.id) > f.pos - 1 ? 'ahead' : 'behind'), end: (o, f) => f.status === 'run' && f.order.indexOf(o.id) > f.pos - 1 },
    laps: { now: (o, f) => !f.out, live: (o, f) => Math.min(o.n, f.done) + ' of ' + o.n, step: (o, f) => (f.done >= o.n ? 'ok' : 'open'), end: (o, f) => f.done >= o.n && f.status === 'run' },
    lap: {
      now: () => false, live: (o, f, s) => (s.best ? lapT(s.best) : 'no time yet'),
      // only clean laps count; `first` = on the first flying lap
      step: (o, f, s, c) => { const a = f.times.filter(x => x.ok); s.best = a.length ? Math.min.apply(null, a.map(x => x.time)) : null; const goal = target(o, c), hit = f.times.find(x => x.ok && x.time < goal); if (o.first) return f.times.length ? (f.times[0].ok && f.times[0].time < goal ? 'ok' : 'fail') : 'open'; return hit ? 'ok' : 'open'; },
      end: () => false,
    },
    // in the place (or better) the whole time; `grace` = how long it may be lost for. In the pits counts as lost.
    hold: {
      now: (o, f) => f.pos <= o.pos, live: (o, f, s) => (f.pos > o.pos && o.grace ? 'get it back: ' + clock(o.grace - (s.lost || 0)) : o.secs ? clock(o.secs - f.t) + ' left' : ord(f.pos)),
      step: (o, f, s) => { const d = f.t - (s.t == null ? f.t : s.t); s.t = f.t; s.lost = f.pos <= o.pos ? 0 : (s.lost || 0) + d; if (f.pos > o.pos && s.lost >= (o.grace || 0)) return 'fail'; return o.secs && f.t >= o.secs && f.pos <= o.pos ? 'ok' : 'open'; },
      end: (o, f) => f.status === 'run' && f.pos <= o.pos && !o.secs,
    },
    // `fit` = the tyres that count
    pit: { now: (o, f) => f.stops.length >= (o.n || 1), live: (o, f) => (f.stops.length ? plural(f.stops.length, 'stop') : 'not yet'), step: (o, f) => (f.stops.filter(x => !o.fit || o.fit.includes(x.tyre)).length >= (o.n || 1) ? 'ok' : 'open'), end: () => false },
    // limits on what may go wrong; out = only a broken limit loses it, so retiring does too
    clean: {
      now: () => true, live: (o, f) => { const a = [['hits', 'contact'], ['spins', 'spin'], ['offs', 'off']].filter(([k]) => o[k]).map(([k, w]) => f[k] + ' of ' + o[k] + ' ' + w + (o[k] === 1 ? '' : 's')); return a.join(', ') || 'clean'; },
      step: (o, f) => (['hits', 'spins', 'offs', 'pens'].some(k => o[k] != null && f[k] > o[k]) ? 'fail' : 'open'), end: (o, f) => f.status === 'run',
    },
  };
  class Goal {
    constructor(o, ctx) { this.o = o; this.ctx = ctx; this.state = 'open'; this.now = false; this.live = ''; this.mem = {}; this.parts = o.kind === 'all' ? o.of.map(x => new Goal(x, ctx)) : null; this.E = ENGINE[o.kind]; }
    get text() { return say(this.o, this.ctx); }
    _all() { const p = this.parts; this.state = p.some(x => x.state === 'fail') ? 'fail' : p.every(x => x.state === 'ok') ? 'ok' : 'open'; this.now = p.every(x => x.state === 'ok' || x.now); this.live = p.filter(x => x.state === 'ok').length + ' of ' + p.length; }
    step(f) {
      if (this.parts) { this.parts.forEach(x => x.step(f)); return this._all(); }
      const E = this.E; if (this.state === 'open' && E.step) this.state = E.step(this.o, f, this.mem, this.ctx); this.now = this.state === 'ok' || (this.state === 'open' && !!E.now(this.o, f, this.mem)); this.live = E.live(this.o, f, this.mem, this.ctx);
    }
    finish(f) {
      if (this.parts) { this.parts.forEach(x => x.finish(f)); return this._all(); }
      if (this.state === 'open') { this.state = this.E.end(this.o, f, this.mem) ? 'ok' : 'fail'; this.cut = this.state === 'fail' && !!f.early; } this.now = this.state === 'ok';
    }
  }
  class Run {
    // ctx: { start position, pct (your AI strength as a lap-time gap), name(id) }
    constructor(def, ctx) { this.def = def; this.ctx = ctx; this.goals = def.goals.map(o => new Goal(o, ctx)); this.bonus = (def.bonus || []).map(o => new Goal(o, ctx)); this.state = 'open'; this.over = false; this.f = null; this.why = null; }
    get done() { return this.goals.every(g => g.state === 'ok'); }
    // everything decided, or nothing left to play for (a clean record is settled by stopping)
    get settled() { return this.state !== 'open' && (this.state === 'lost' || this.bonus.every(b => b.state !== 'open' || b.o.kind === 'clean')); }
    step(f) {
      if (this.over) return this.state; this.f = f; this.goals.forEach(g => g.step(f)); this.bonus.forEach(g => g.step(f));
      const bad = this.goals.find(g => g.state === 'fail'); if (bad) { this.state = 'lost'; this.why = this.why || bad; } else this.state = this.done ? 'won' : 'open';
      return this.state;
    }
    // f.status: 'run' took the flag (or the scenario ran its course), 'dnf', 'dsq'; f.early = stopped before the flag
    finish(f) {
      if (this.over) return this.result; this.step(f); this.over = true;
      this.goals.forEach(g => g.finish(f)); this.bonus.forEach(g => g.finish(f));
      // a retirement or a disqualification loses it, whatever was already ticked
      const bad = this.goals.find(g => g.state === 'fail'), ok = !bad && f.status === 'run'; this.state = ok ? 'won' : 'lost'; this.why = this.why || bad || null;
      const good = f.times.filter(x => x.ok).map(x => x.time), row = g => ({ text: g.text, state: g.state, live: g.live, cut: !!g.cut });
      return (this.result = { id: this.def.id, ok, status: f.status, out: f.out || null, why: ok || !this.why ? null : this.why.text, pos: f.pos, of: f.of, start: f.start, time: f.t, lap: good.length ? Math.min.apply(null, good) : null, goals: this.goals.map(row), bonus: this.bonus.map(g => Object.assign(row(g), { got: ok && g.state === 'ok' })), stars: ok ? 1 + this.bonus.filter(g => g.state === 'ok').length : 0 });
    }
  }

  // ---------- who starts where ----------
  // ids: every driver, quickest first. Front to back: [{ id, me, gap to the car ahead (s), tyre, ... }]
  function field(def, ids) {
    const s = def.start, n = s.kind === 'laps' ? 1 : Math.min(ids.length, s.cars || ids.length), slots = new Array(n).fill(null), me = s.pos ? s.pos - 1 : 0, sp = s.spread || 2;
    slots[me] = { id: def.seat, me: true, gap: 0, tyre: s.tyre };
    (s.ahead || []).forEach((x, i) => { if (me - 1 - i >= 0) slots[me - 1 - i] = Object.assign({}, x); }); (s.behind || []).forEach((x, i) => { if (me + 1 + i < n) slots[me + 1 + i] = Object.assign({}, x); });
    const used = new Set([def.seat].concat((s.ahead || []).map(x => x.id), (s.behind || []).map(x => x.id)).filter(Boolean)), free = ids.filter(x => !used.has(x));
    for (let i = 0; i < n; i++) { const x = slots[i] = slots[i] || {}; if (!x.id) x.id = free.shift(); if (!x.tyre) x.tyre = s.others || ['medium', 0.3]; }
    // ahead[i].gap is from the car behind it, behind[i].gap from the car in front: store every gap to the car in front
    const g = new Array(n).fill(sp); (s.ahead || []).forEach((x, i) => { if (me - i >= 0 && x.gap != null) g[me - i] = x.gap; }); (s.behind || []).forEach((x, i) => { if (me + 1 + i < n && x.gap != null) g[me + 1 + i] = x.gap; });
    return slots.map((x, i) => Object.assign(x, { gap: i ? g[i] : 0 }));
  }
  // seconds ahead of (+) or behind (−) you, for each row of field()
  function offsets(rows) { const at = [0]; for (let i = 1; i < rows.length; i++) at.push(at[i - 1] - rows[i].gap); const me = at[rows.findIndex(r => r.me)]; return at.map(x => x - me); }

  // ---------- is a definition usable? ---------- (a list of what's wrong; empty = fine)
  function check(d, env) {
    const e = [], need = (c, m) => { if (!c) e.push(m); }; if (!d || typeof d !== 'object') return ['not a scenario'];
    need(/^[a-z0-9-]{3,40}$/.test(d.id || ''), 'id'); ['title', 'tag', 'line', 'brief', 'badge'].forEach(k => need(typeof d[k] === 'string' && d[k], k)); need(LEVELS[d.level], 'level'); need(WEATHER[d.weather], 'weather'); need(d.laps > 0 && d.laps === Math.round(d.laps), 'laps');
    const s = d.start || {}; need(['grid', 'rolling', 'sc', 'laps'].includes(s.kind), 'start'); if (s.kind === 'rolling' || s.kind === 'sc') need(s.lap >= 1 && s.lap <= d.laps, 'start lap'); if (s.kind !== 'laps') need(s.pos >= 1 && s.pos <= (s.cars || 22), 'start position');
    const goal = (o, w) => { if (!o || !(o.kind === 'all' || ENGINE[o.kind])) return e.push(w + ' kind'); if (o.kind === 'all') return Array.isArray(o.of) && o.of.length ? o.of.forEach(x => goal(x, w)) : e.push(w + ' empty'); if (o.kind === 'finish' || o.kind === 'hold') need(o.pos >= 1, w + ' pos'); if (o.kind === 'gain') need(o.n >= 1 && o.n < s.pos, w + ' places'); if (o.kind === 'laps') need(o.n >= 1, w + ' laps'); if (o.kind === 'lap') need(o.under > 0 || o.ref > 0, w + ' target'); };
    if (!Array.isArray(d.goals) || !d.goals.length) e.push('goals'); else d.goals.forEach(o => goal(o, 'goal')); (d.bonus || []).forEach(o => goal(o, 'bonus'));
    if (env) { need(env.tracks.includes(d.track), 'circuit ' + d.track); const ids = [d.seat].concat((s.ahead || []).map(x => x.id), (s.behind || []).map(x => x.id)).filter(Boolean); ids.forEach(x => need(env.drivers.includes(x), 'driver ' + x)); need(new Set(ids).size === ids.length, 'a driver twice'); }
    return e;
  }

  // ---------- what you've done ----------
  const KEY = 'outlap_scenarios', VER = 1;
  const RANKS = [[0, 'Rookie'], [3, 'Racer'], [8, 'Contender'], [15, 'Front-runner'], [22, 'Ace'], [30, 'Complete']];
  const int = (x, a, b) => (typeof x === 'number' && isFinite(x) ? Math.max(a, Math.min(b, Math.round(x))) : a);
  const okBest = b => b && typeof b === 'object' && b.stars >= 1 && b.stars <= 9 && b.time > 0 && isFinite(b.time);
  // which of two completed results is better: more stars, then the better place, then the quicker lap or finish
  const better = (a, b) => !b || (a.stars !== b.stars ? a.stars > b.stars : a.pos !== b.pos ? a.pos < b.pos : a.lap && b.lap && a.timed ? a.lap < b.lap : a.time < b.time);
  class Store {
    constructor(store, defs) { this.store = store; this.defs = defs || DEFS; this.saved = true; this.read(); }
    read() {
      let raw = null, d = null; try { raw = this.store && this.store.getItem(KEY); d = JSON.parse(raw || 'null'); } catch (e) {}
      this.locked = !!(d && d.v > VER); this.d = { v: VER, s: {} };                     // (a newer game's file: show nothing, touch nothing)
      if (raw && (!d || typeof d !== 'object' || Array.isArray(d))) { try { this.store.setItem(KEY + '_damaged', raw); } catch (e) {} return; }       // (kept aside, never thrown away)
      if (!d || this.locked) return;
      for (const id in (d.s || {})) { const x = d.s[id]; if (!x || typeof x !== 'object') continue; this.d.s[id] = { tries: int(x.tries, 0, 1e6), wins: int(x.wins, 0, 1e6), bonus: Array.isArray(x.bonus) ? x.bonus.map(Boolean).slice(0, 8) : [], best: okBest(x.best) ? x.best : null, at: x.at > 0 ? x.at : 0 }; }
    }
    write() { if (this.locked) return (this.saved = false); try { if (!this.store) return (this.saved = false); this.store.setItem(KEY, JSON.stringify(this.d)); return (this.saved = true); } catch (e) { return (this.saved = false); } }
    get(id) { return this.d.s[id] || { tries: 0, wins: 0, bonus: [], best: null, at: 0 }; }
    // one star for completing it, one for each bonus ever earned while completing it
    stars(id) { const x = this.get(id), d = this.defs.find(y => y.id === id), n = d ? (d.bonus || []).length : 0; return x.wins ? 1 + x.bonus.slice(0, n).filter(Boolean).length : 0; }
    max(id) { const d = this.defs.find(y => y.id === id); return d ? 1 + (d.bonus || []).length : 0; }
    get total() { return this.defs.reduce((a, d) => a + this.stars(d.id), 0); } get of() { return this.defs.reduce((a, d) => a + this.max(d.id), 0); } get won() { return this.defs.filter(d => this.get(d.id).wins).length; }
    rank() { const n = this.total; let k = 0; RANKS.forEach((r, i) => { if (n >= r[0]) k = i; }); return { name: RANKS[k][1], next: RANKS[k + 1] ? { name: RANKS[k + 1][1], left: RANKS[k + 1][0] - n } : null }; }
    // a finished attempt. r = Run.result, x = { at, ai (strength it was done at) } -> { first, best, was, stars, gained, rankUp }
    submit(r, x) {
      const was = this.get(r.id), before = this.stars(r.id), rank = this.rank().name, e = this.d.s[r.id] = { tries: was.tries + 1, wins: was.wins + (r.ok ? 1 : 0), bonus: was.bonus.slice(), best: was.best, at: (x && x.at) || 0 };
      let best = false;
      if (r.ok) { r.bonus.forEach((b, i) => { if (b.got) e.bonus[i] = true; else if (e.bonus[i] == null) e.bonus[i] = false; }); const def = this.defs.find(d => d.id === r.id), b = { stars: r.stars, pos: r.pos, time: Math.round(r.time * 1000) / 1000, lap: r.lap ? Math.round(r.lap * 1000) / 1000 : null, timed: !!(def && def.start.kind === 'laps'), at: e.at, ai: (x && x.ai) || '' }; if (better(b, was.best)) { e.best = b; best = true; } }
      this.write(); const now = this.rank().name; return { first: r.ok && !was.wins, best, was: was.best, stars: this.stars(r.id), gained: this.stars(r.id) - before, rankUp: now !== rank ? now : null, saved: this.saved };
    }
    // the first one after this that isn't complete yet; otherwise simply the next
    next(id) { const a = this.defs, k = a.findIndex(d => d.id === id), r = a.slice(k + 1).concat(a.slice(0, k)); return r.find(d => !this.get(d.id).wins) || r[0] || null; }
  }

  const SCEN = { DEFS, LEVELS, WEATHER, RANKS, KEY, VER, get: id => DEFS.find(d => d.id === id) || null, say, note, target, ord, lapT, clock, Run, Goal, Store, field, offsets, check, better };
  if (typeof module !== 'undefined' && module.exports) module.exports = SCEN; else root.SCEN = SCEN;
})(typeof window !== 'undefined' ? window : globalThis);
