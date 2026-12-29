// ============================================================
// Driver Career (2.2) — the CareerManager. Pure logic: no page, no 3D.
// Full write-up: docs/CAREER_MODE.md
//
// A career sits ON TOP of Season mode. main.js runs the championship exactly
// as before, in the career's own save slot; this file only reads the rounds
// that Season mode has recorded and works out what they mean for you:
// reputation, objectives, contracts, milestones.
//
// Nothing about the season in progress is added up as it goes. Every time,
// it's worked out again from the recorded rounds (readSeason), so it can't be
// counted twice, and a crash between two saves puts nothing out of step.
//
//   const CM = new CareerManager(env, storage)
//   CM.load() / save() / create() / beginSeason() / sync() / finishSeason()
//   CM.sign() / retire() / exportJSON() / importJSON()
// ============================================================
const CAREER = (function () {
  'use strict';

  const VER = 1;                         // save format
  const KEY = 'outlap_career', BAK = 'outlap_career_bak', BAD = 'outlap_career_damaged', OLD = 'outlap_career_archive';
  const SEASON_KEY = 'outlap_career_season', RACE_KEY = 'outlap_career_race';   // (used by main.js's season engine)
  const MAX_OLD = 20;

  // ---------- 1. the numbers (reputation is kept in hundredths: 3000 = 30.0) ----------
  const REP = {
    start: 3000, max: 10000,
    win: 50, podium: 30, points: 10,     // one of these, the best that applies
    place: 6, placeCap: 72, placeLoss: 48,   // each place better / worse than the car should manage at this circuit, and the most either way
    crash: -50, dsq: -100,
    pole: 20, qplace: 3, qplaceCap: 24,
    mateRace: 15, mateQuali: 5,
    pen5: -10, penCap: -50,              // each 5 s of penalties
    streak: 5, clean: 30, steady: 50,    // every 5th race in a row: clean / at or above expectation
    title: 800, top3: 400, champPlace: 60, champCap: 600, mateSeason: 200,
    objMain: 300, objSide: 150,          // + if met, - if missed
  };

  // ---------- 2. teams: what the game's car-pace model says about them ----------
  // tier from the gap to the quickest car; `need` = the reputation a team looks for
  const TIER = { front: 0.990, mid: 0.977 };
  const NEED = { low: 1500, high: 8000 };

  // src: { TEAMS, TEAM_PACE, DRIVERS, TRACKS, carPace } -> everything the rules need, read-only
  function makeEnv(src) {
    const keys = Object.keys(src.TEAMS), pace = k => src.TEAM_PACE[k] || 0.97;
    const top = Math.max(...keys.map(pace)), low = Math.min(...keys.map(pace));
    const order = keys.slice().sort((a, b) => pace(b) - pace(a));
    const teams = {};
    order.forEach((k, i) => {
      const q = pace(k) / top;
      teams[k] = { key: k, name: src.TEAMS[k].name, pace: pace(k), rank: i + 1, tier: q >= TIER.front ? 'front' : q >= TIER.mid ? 'mid' : 'dev',
        need: Math.round(NEED.low + (NEED.high - NEED.low) * (pace(k) - low) / Math.max(1e-9, top - low)) };
    });
    const seats = src.DRIVERS.map(d => ({ id: d.id, name: d.name, team: d.team, skill: d.skill }));
    const rounds = src.TRACKS.map(t => ({ id: t.id, gp: t.gp, name: t.name }));
    const cache = {};
    // this circuit's pecking order: 1 = quickest car here
    function rankAt(team, trackId) {
      if (!cache[trackId]) {
        const p = {}; order.forEach(k => { p[k] = src.carPace ? src.carPace({ id: '', team: k }, trackId, 0) : pace(k); });
        cache[trackId] = {}; order.slice().sort((a, b) => p[b] - p[a] || teams[a].rank - teams[b].rank).forEach((k, i) => { cache[trackId][k] = i + 1; });
      }
      return cache[trackId][team] || teams[team].rank;
    }
    return { teams, order, seats, rounds, rankAt,
      seat: id => seats.find(s => s.id === id) || null,
      mateOf: id => { const s = seats.find(x => x.id === id); return s ? seats.find(x => x.team === s.team && x.id !== id) || null : null; } };
  }
  // the places a car of this rank fills if everyone drives to their car: #3 = P5-P6
  const expected = rank => [2 * rank - 1, 2 * rank];

  // ---------- 3. one race weekend -> reputation, with reasons ----------
  const sgn = (x, cap) => Math.max(-cap, Math.min(cap, x));
  const isMechanical = r => r.st === 'dnf' && !/damage/i.test(r.txt || '');
  // run: { clean, steady } — races in a row so far (carried from round to round)
  function judgeRound(rd, seatId, mateId, rank, run) {
    const lines = [], me = (rd.race || []).find(e => e.id === seatId), mate = (rd.race || []).find(e => e.id === mateId);
    const add = (cat, d, t) => { if (d) lines.push({ c: cat, d, t }); };
    const [lo, hi] = expected(rank), want = 'P' + lo + '–P' + hi;
    if (!me) return { d: 0, lines, expect: want };
    const mech = isMechanical(me), out = me.st !== 'run';
    // ended early and played out on paper: gains count for the part you drove
    const share = rd.proj && rd.laps ? Math.max(0, Math.min(1, rd.proj / rd.laps)) : 1;
    let kept = true;
    if (me.st === 'dsq') { add('race', REP.dsq, 'Disqualified'); kept = false; }
    else if (mech) add('race', 0, '');
    else if (out) { add('race', REP.crash, 'Crashed out'); kept = false; }
    else {
      if (me.p === 1) add('race', REP.win, 'Won the race'); else if (me.p <= 3) add('race', REP.podium, 'Finished on the podium (P' + me.p + ')'); else if (me.p <= 10) add('race', REP.points, 'Finished in the points (P' + me.p + ')');
      const by = me.p < lo ? lo - me.p : me.p > hi ? hi - me.p : 0;
      add('race', Math.max(-REP.placeLoss, Math.min(REP.placeCap, by * REP.place)), 'P' + me.p + ': ' + Math.abs(by) + (Math.abs(by) === 1 ? ' place ' : ' places ') + (by > 0 ? 'better' : 'worse') + ' than the car should manage here (' + want + ')');
      kept = by >= 0;
    }
    // qualifying (a skipped session's grid slot is only an estimate: no change)
    const qm = (rd.quali || []).find(e => e.id === seatId), qt = (rd.quali || []).find(e => e.id === mateId);
    const drove = qm && !qm.est && qm.time != null;
    if (drove) {
      if (qm.p === 1) add('quali', REP.pole, 'Took pole position');
      const by = qm.p < lo ? lo - qm.p : qm.p > hi ? hi - qm.p : 0;
      add('quali', sgn(by * REP.qplace, REP.qplaceCap), 'Qualified P' + qm.p + ' (expected ' + want + ')');
      if (qt && qt.time != null) add('mate', qm.p < qt.p ? REP.mateQuali : -REP.mateQuali, (qm.p < qt.p ? 'Out-qualified' : 'Out-qualified by') + ' your teammate');
    }
    // teammate: only when neither car broke down
    if (mate && !mech && !isMechanical(mate) && (me.st === 'run' || mate.st === 'run')) add('mate', me.p < mate.p ? REP.mateRace : -REP.mateRace, me.p < mate.p ? 'Beat your teammate' : 'Beaten by your teammate');
    if (me.pen) add('clean', Math.max(REP.penCap, REP.pen5 * Math.ceil(me.pen / 5)), me.pen + ' s of penalties');
    if (!mech) {                                    // a breakdown neither helps nor breaks a run
      run.clean = me.pen || out ? 0 : run.clean + 1;
      run.steady = kept ? run.steady + 1 : 0;
      if (run.clean && run.clean % REP.streak === 0) add('clean', REP.clean, run.clean + ' clean races in a row');
      if (run.steady && run.steady % REP.streak === 0) add('steady', REP.steady, run.steady + ' races in a row at or above expectation');
    }
    if (share < 1) lines.forEach(l => { if (l.d > 0) l.d = Math.round(l.d * share); });
    return { d: lines.reduce((a, l) => a + l.d, 0), lines, expect: want, mech, share };
  }

  // ---------- 4. season objectives ----------
  // n is for a 24-race season and scales with the calendar
  const OBJ = {
    champ: { text: o => 'Finish top ' + o.n + ' in the championship', now: s => s.champPos, ok: (s, o) => s.champPos > 0 && s.champPos <= o.n, prog: s => (s.champPos ? 'P' + s.champPos + ' now' : 'not started') },
    wins: { text: o => 'Win ' + o.n + (o.n === 1 ? ' race' : ' races'), ok: (s, o) => s.wins >= o.n, prog: (s, o) => s.wins + ' of ' + o.n },
    podiums: { text: o => 'Score ' + o.n + ' podiums', ok: (s, o) => s.podiums >= o.n, prog: (s, o) => s.podiums + ' of ' + o.n },
    points: { text: o => 'Finish in the points ' + o.n + (o.n === 1 ? ' time' : ' times'), ok: (s, o) => s.pointsFin >= o.n, prog: (s, o) => s.pointsFin + ' of ' + o.n },
    quali: { text: o => 'Qualify in the top ' + o.k + ' at ' + o.n + ' races', ok: (s, o) => s.grids.filter(p => p <= o.k).length >= o.n, prog: (s, o) => s.grids.filter(p => p <= o.k).length + ' of ' + o.n },
    mate: { text: () => 'Finish the season ahead of your teammate', ok: s => s.pts > s.matePts, prog: s => s.pts + '–' + s.matePts + ' on points' },
    improve: { text: () => 'Finish higher on average in the second half of the season', ok: s => s.half2 != null && s.half1 != null && s.half2 < s.half1,
      prog: s => (s.half1 == null ? 'starts with round 1' : 'first half P' + s.half1.toFixed(1) + (s.half2 != null ? ', second half P' + s.half2.toFixed(1) : '')) },
    clean: { text: o => 'Lose no more than ' + o.n + ' races to crashes or disqualification', ok: (s, o) => s.crashes + s.dsq <= o.n, prog: (s, o) => (s.crashes + s.dsq) + ' so far, limit ' + o.n },
  };
  function objectivesFor(team, rounds) {
    const r = team.rank, n = x => Math.max(1, Math.round(x * rounds / 24));
    const main = o => Object.assign({ main: 1 }, o);
    if (team.tier === 'front') return [main({ t: 'champ', n: r + 1 }), { t: 'wins', n: n([5, 3, 2, 1][r - 1] || 1) }, { t: 'podiums', n: n([12, 9, 7, 6][r - 1] || 5) }];
    if (team.tier === 'mid') return [main({ t: 'champ', n: Math.min(20, 2 * r) }), { t: 'points', n: n(Math.max(3, 18 - 1.7 * r)) }, { t: 'quali', k: 2 * r, n: n(12) }];
    return [main({ t: 'mate' }), { t: 'improve' }, { t: 'points', n: n(Math.max(1, 13 - r)) }, { t: 'clean', n: n(4) }];
  }
  const objText = o => (OBJ[o.t] ? OBJ[o.t].text(o) : '');

  // ---------- 5. milestones and career goals ----------
  const MILE = {
    first_points: 'First points finish', first_podium: 'First podium', first_win: 'First victory', first_pole: 'First pole position',
    first_title: 'First World Championship', beat_mate: 'Beat your teammate over a season', streak5: '5 points finishes in a row', streak10: '10 points finishes in a row',
    starts50: '50 race starts', wins10: '10 victories', wins25: '25 victories', podiums25: '25 podiums', titles3: '3 World Championships', new_team: 'First move to another team',
    pb_finish: 'Best race finish', pb_grid: 'Best grid position', pb_season: 'Best championship finish',
  };
  const GOALS = {
    title: { text: 'Win the World Championship', prog: t => t.titles + ' of 1', ok: t => t.titles >= 1 },
    title3: { text: 'Win 3 World Championships', prog: t => t.titles + ' of 3', ok: t => t.titles >= 3 },
    wins10: { text: 'Win 10 races', prog: t => t.wins + ' of 10', ok: t => t.wins >= 10 },
    podiums30: { text: 'Reach 30 podiums', prog: t => t.podiums + ' of 30', ok: t => t.podiums >= 30 },
    underdog: { text: 'Win a race with a car outside the top four teams', prog: t => (t.underdogWins ? 'done' : 'not yet'), ok: t => t.underdogWins >= 1 },
    teams3: { text: 'Drive for 3 different teams', prog: t => t.teams + ' of 3', ok: t => t.teams >= 3 },
    rep80: { text: 'Reach a reputation of 80', prog: (t, rep) => (rep / 100).toFixed(0) + ' of 80', ok: (t, rep, peak) => peak >= 8000 },
  };

  // ---------- 6. a season's recorded rounds -> stats, reputation, milestones ----------
  const blank = () => ({ starts: 0, wins: 0, podiums: 0, pointsFin: 0, poles: 0, fl: 0, pts: 0, matePts: 0, crashes: 0, mech: 0, dsq: 0, penS: 0, bestP: null, bestGrid: null,
    mR: [0, 0], mQ: [0, 0], streak: 0, bestStreak: 0, grids: [], fins: [], half1: null, half2: null, champPos: 0 });
  const mean = a => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);

  // sd = Season mode's own record { num, round, rounds, points, clinch }.
  // before = career totals from earlier seasons (for milestones); had = milestones already earned
  function readSeason(env, ses, sd, before, had) {
    const s = blank(), mate = env.mateOf(ses.seat), mateId = mate ? mate.id : null, ledger = [], miles = [], run = { clean: 0, steady: 0 };
    const got = {}; (had || []).forEach(m => { got[m.id] = m; });
    let rep = ses.repStart, peak = rep, streak = (before && before.streak) || 0;
    const mark = (id, rd, v) => { if (!got[id]) { const m = { id, season: ses.index, round: rd.round, gp: rd.gp }; if (v != null) m.v = v; got[id] = m; miles.push(m); } };
    const best = (id, rd, v) => { if (got[id] && got[id].v <= v) return; const m = { id, season: ses.index, round: rd.round, gp: rd.gp, v }; const i = miles.indexOf(got[id]); if (i >= 0) miles.splice(i, 1); got[id] = m; miles.push(m); };
    const T = k => ((before && before[k]) || 0) + s[k];
    for (const rd of (sd && sd.rounds) || []) {
      const me = (rd.race || []).find(e => e.id === ses.seat); if (!me) continue;
      const mt = (rd.race || []).find(e => e.id === mateId), qm = (rd.quali || []).find(e => e.id === ses.seat), qt = (rd.quali || []).find(e => e.id === mateId);
      const j = judgeRound(rd, ses.seat, mateId, env.rankAt(ses.team, rd.trackId), run);
      const was = rep; rep = Math.max(0, Math.min(REP.max, rep + j.d)); peak = Math.max(peak, rep);
      ledger.push({ round: rd.round, trackId: rd.trackId, gp: rd.gp, d: rep - was, lines: j.lines, expect: j.expect, share: j.share, p: me.p, st: me.st, mech: j.mech ? 1 : 0, grid: qm ? qm.p : null, est: qm && qm.est ? 1 : 0 });
      s.starts++; s.pts += me.pts || 0; s.matePts += (mt && mt.pts) || 0; s.penS += me.pen || 0;
      if (rd.fl && rd.fl.id === ses.seat) s.fl++;
      if (me.st === 'run') {
        s.fins.push(me.p); if (s.bestP == null || me.p < s.bestP) s.bestP = me.p;
        if (me.p === 1) { s.wins++; mark('first_win', rd); if (env.teams[ses.team].rank > 4) s.underdogWins = (s.underdogWins || 0) + 1; }
        if (me.p <= 3) { s.podiums++; mark('first_podium', rd); }
        best('pb_finish', rd, me.p);
      } else if (me.st === 'dsq') s.dsq++; else if (j.mech) s.mech++; else s.crashes++;
      if (me.st === 'run' && me.p <= 10) { s.pointsFin++; mark('first_points', rd); streak++; } else streak = 0;
      s.bestStreak = Math.max(s.bestStreak, streak); if (streak >= 5) mark('streak5', rd); if (streak >= 10) mark('streak10', rd);
      if (qm && !qm.est && qm.time != null) { s.grids.push(qm.p); if (s.bestGrid == null || qm.p < s.bestGrid) s.bestGrid = qm.p; if (qm.p === 1) { s.poles++; mark('first_pole', rd); } best('pb_grid', rd, qm.p);
        if (qt && qt.time != null) s.mQ[qm.p < qt.p ? 0 : 1]++; }
      if (mt && !j.mech && !isMechanical(mt) && (me.st === 'run' || mt.st === 'run')) s.mR[me.p < mt.p ? 0 : 1]++;
      if (T('starts') >= 50) mark('starts50', rd); if (T('wins') >= 10) mark('wins10', rd); if (T('wins') >= 25) mark('wins25', rd); if (T('podiums') >= 25) mark('podiums25', rd);
    }
    s.streak = streak;
    const N = env.rounds.length, h = Math.floor(N / 2), f = ((sd && sd.rounds) || []).map(rd => ({ r: rd.round, e: (rd.race || []).find(x => x.id === ses.seat) })).filter(x => x.e && x.e.st === 'run');
    s.half1 = mean(f.filter(x => x.r <= h).map(x => x.e.p)); s.half2 = mean(f.filter(x => x.r > h).map(x => x.e.p));
    // championship place, the way the standings screen orders it
    if (s.starts) { const P = (sd && sd.points) || {}; s.champPos = env.seats.map((d, i) => ({ id: d.id, p: P[d.id] || 0, i })).sort((a, b) => b.p - a.p || a.i - b.i).findIndex(x => x.id === ses.seat) + 1; }
    return { stats: s, rep, peak, ledger, milestones: miles, got };
  }

  // what the finished season adds on top of its races
  function judgeSeason(env, ses, sd, r) {
    const s = r.stats, lines = [], add = (c, d, t) => { if (d) lines.push({ c, d, t }); };
    const champ = !!(sd.clinch && sd.clinch.driver && sd.clinch.driver.id === ses.seat), pos = champ ? 1 : Math.max(s.champPos, sd.clinch && sd.clinch.driver ? 2 : 1);
    const [lo, hi] = expected(env.teams[ses.team].rank), by = pos < lo ? lo - pos : pos > hi ? hi - pos : 0;
    if (champ) add('champ', REP.title, 'World Champion'); else if (pos <= 3) add('champ', REP.top3, 'P' + pos + ' in the championship');
    add('champ', sgn(by * REP.champPlace, REP.champCap), 'P' + pos + ' in the championship: ' + Math.abs(by) + (Math.abs(by) === 1 ? ' place ' : ' places ') + (by > 0 ? 'better' : 'worse') + ' than the car (P' + lo + '–P' + hi + ')');
    if (s.pts !== s.matePts) add('mate', s.pts > s.matePts ? REP.mateSeason : -REP.mateSeason, (s.pts > s.matePts ? 'Beat' : 'Beaten by') + ' your teammate over the season (' + s.pts + '–' + s.matePts + ')');
    s.champPos = pos;
    const objectives = ses.objectives.map(o => { const met = !!(OBJ[o.t] && OBJ[o.t].ok(s, o)), v = o.main ? REP.objMain : REP.objSide; add('team', met ? v : -v, (met ? 'Objective met: ' : 'Objective missed: ') + objText(o)); return Object.assign({}, o, { met: met ? 1 : 0 }); });
    return { champ, pos, lines, d: lines.reduce((a, l) => a + l.d, 0), objectives };
  }

  // ---------- 7. contracts ----------
  // deterministic "is there a seat free?": the same career always gets the same answer
  function hash(str) { let h = 2166136261; for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); } return (h ^ (h >>> 15)) >>> 0; }
  const r1 = x => (x / 100).toFixed(1);
  function makeOffers(env, st, last) {
    const out = [], rep = st.rep, notes = [], cur = env.teams[st.contract.team], main = last.objectives.find(o => o.main), met = !!(main && main.met);
    if (met || rep >= cur.need - 1000) out.push({ id: 'renew', kind: 'renew', team: cur.key, seat: st.contract.seat, max: met && rep >= cur.need ? 2 : 1,
      why: met ? 'You met the main objective.' : 'You missed the main objective, but your reputation (' + r1(rep) + ') is good enough.' });
    else notes.push(cur.name + ' will not renew: main objective missed, and your reputation (' + r1(rep) + ') is below the ' + r1(cur.need - 1000) + ' they would accept.');
    for (const k of env.order) {
      const t = env.teams[k]; if (k === cur.key || rep < t.need) continue;
      const free = rep >= Math.min(9000, t.need + 1000) || hash(st.id + ':' + st.history.length + ':' + k) % 100 < 60;
      if (free) out.push(moveOffer(env, st, t, rep >= Math.min(9000, t.need + 1500) ? 3 : rep >= Math.min(8500, t.need + 700) ? 2 : 1, 'Your reputation (' + r1(rep) + ') meets the ' + r1(t.need) + ' they look for.'));
      if (out.filter(o => o.kind === 'move').length >= 3) break;
    }
    if (!out.length) { const t = env.order.slice().reverse().map(k => env.teams[k]).find(x => x.key !== cur.key); out.push(moveOffer(env, st, t, 1, 'The only team with a seat for you. A chance to rebuild.')); }
    return { list: out, notes };
  }
  // a new team lets its lower-rated driver go: that's the seat you take
  function moveOffer(env, st, t, max, why) {
    const two = env.seats.filter(s => s.team === t.key).sort((a, b) => a.skill - b.skill || (a.id < b.id ? -1 : 1));
    return { id: 'move-' + t.key, kind: 'move', team: t.key, seat: two[0].id, max, why };
  }

  // ---------- 8. checking a save (ours, an old one or an imported one) ----------
  // Never trusts the text: a fresh object is built field by field, so nothing
  // unexpected gets through. Throws with a readable reason if it can't be used.
  const str = (x, n, d) => (typeof x === 'string' ? x.replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, n) : d);
  const int = (x, lo, hi, d) => (typeof x === 'number' && isFinite(x) ? Math.max(lo, Math.min(hi, Math.round(x))) : d);
  const num = (x, lo, hi, d) => (typeof x === 'number' && isFinite(x) ? Math.max(lo, Math.min(hi, x)) : d);
  const arr = (x, n) => (Array.isArray(x) ? x.slice(0, n) : []);
  const need = (c, why) => { if (!c) throw new Error(why); };
  const cleanObj = o => { if (!o || !OBJ[o.t]) return null; const r = { t: o.t }; if (o.main) r.main = 1; if (o.n != null) r.n = int(o.n, 0, 100, 1); if (o.k != null) r.k = int(o.k, 1, 22, 10); if (o.met != null) r.met = o.met ? 1 : 0; return r; };
  const cleanMile = m => (m && MILE[m.id] ? Object.assign({ id: m.id, season: int(m.season, 1, 999, 1), round: int(m.round, 0, 99, 0), gp: str(m.gp, 60, '') }, m.v != null ? { v: int(m.v, 0, 999, 0) } : {}) : null);
  const cleanLine = l => (l && typeof l.d === 'number' ? { c: str(l.c, 12, ''), d: int(l.d, -10000, 10000, 0), t: str(l.t, 160, '') } : null);
  function cleanStats(s) {
    const o = blank(); s = s || {};
    for (const k of ['starts', 'wins', 'podiums', 'pointsFin', 'poles', 'fl', 'pts', 'matePts', 'crashes', 'mech', 'dsq', 'penS', 'streak', 'bestStreak', 'champPos', 'underdogWins']) if (s[k] != null) o[k] = int(s[k], 0, 100000, 0);
    for (const k of ['bestP', 'bestGrid']) o[k] = s[k] == null ? null : int(s[k], 1, 22, null);
    for (const k of ['mR', 'mQ']) o[k] = [int(arr(s[k], 2)[0], 0, 999, 0), int(arr(s[k], 2)[1], 0, 999, 0)];
    for (const k of ['half1', 'half2']) o[k] = s[k] == null ? null : num(s[k], 1, 22, null);
    o.grids = arr(s.grids, 99).map(x => int(x, 1, 22, 22)); o.fins = arr(s.fins, 99).map(x => int(x, 1, 22, 22));
    return o;
  }
  function cleanCareer(env, x) {
    need(x && typeof x === 'object' && !Array.isArray(x), 'not a career save');
    need(x.v === VER, 'unknown save version');
    // the grid can change with a game update: a seat that moved keeps its driver, one that's gone falls back to the team's
    const seatFor = (seat, team) => env.seat(seat) || env.seats.find(s => s.team === team) || null;
    const past = (seat, team) => typeof seat === 'string' && /^[A-Z0-9]{2,4}$/.test(seat) && typeof team === 'string' && /^[a-z]{2,20}$/.test(team);
    const p = x.profile || {}, c = x.contract || {};
    need(typeof x.id === 'string' && /^[\w-]{4,40}$/.test(x.id), 'no career id');
    need(str(p.name, 24, ''), 'no driver name');
    const cs = seatFor(c.seat, c.team); need(cs, 'the contract names a seat that isn\'t on the grid');
    const o = {
      v: VER, id: x.id, created: int(x.created, 0, 1e14, 0), updated: int(x.updated, 0, 1e14, 0), status: x.status === 'retired' ? 'retired' : 'active', phase: ['ready', 'season', 'review'].includes(x.phase) ? x.phase : 'ready',
      profile: { name: str(p.name, 24, 'Driver'), code: /^[A-Z0-9]{3}$/.test(p.code) ? p.code : 'YOU', number: int(p.number, 1, 99, 99), country: str(p.country, 24, '') },
      settings: { difficulty: num(x.settings && x.settings.difficulty, 0.95, 1.20, 1.06), raceDist: x.settings && ['short', 'half', 'full'].includes(x.settings.raceDist) ? x.settings.raceDist : 'short' },
      goals: arr(x.goals, 3).filter(g => GOALS[g]), rep: int(x.rep, 0, REP.max, REP.start), peak: int(x.peak, 0, REP.max, REP.start),
      contract: { team: cs.team, seat: cs.id, length: int(c.length, 1, 5, 1), left: int(c.left, 0, 5, 1), from: int(c.from, 1, 999, 1) },
      season: null, history: [], offers: null, milestones: arr(x.milestones, 100).map(cleanMile).filter(Boolean),
    };
    if (x.season) {
      const s = x.season, ss = env.seat(s.seat); need(ss, 'the season names a seat that isn\'t on the grid');
      o.season = { num: int(s.num, 1, 99999, 1), index: int(s.index, 1, 999, 1), team: ss.team, seat: ss.id, repStart: int(s.repStart, 0, REP.max, REP.start), objectives: arr(s.objectives, 6).map(cleanObj).filter(Boolean) };
      need(o.season.objectives.length, 'the season has no objectives');
    }
    o.history = arr(x.history, 200).map(h => { need(h && past(h.seat, h.team), 'a past season is not readable');
      return { num: int(h.num, 1, 99999, 1), index: int(h.index, 1, 999, 1), team: h.team, seat: h.seat, pos: int(h.pos, 1, 22, 22), champ: h.champ ? 1 : 0, teamPos: int(h.teamPos, 1, 99, 11), stats: cleanStats(h.stats), objectives: arr(h.objectives, 6).map(cleanObj).filter(Boolean),
        repStart: int(h.repStart, 0, REP.max, 0), repEnd: int(h.repEnd, 0, REP.max, 0), lines: arr(h.lines, 20).map(cleanLine).filter(Boolean), raceRep: int(h.raceRep, -10000, 10000, 0) }; });
    if (x.offers) o.offers = { notes: arr(x.offers.notes, 6).map(n => str(n, 240, '')).filter(Boolean), list: arr(x.offers.list, 8).filter(f => f && env.seat(f.seat) && env.seat(f.seat).team === f.team).map(f => ({ id: str(f.id, 40, ''), kind: f.kind === 'renew' ? 'renew' : 'move', team: f.team, seat: f.seat, max: int(f.max, 1, 3, 1), why: str(f.why, 240, '') })) };
    if (o.phase === 'season' && !o.season) o.phase = 'ready';
    if (o.phase === 'review') { need(o.history.length, 'a season review with no season'); if (!o.contract.left && !(o.offers && o.offers.list.length)) o.offers = makeOffers(env, o, o.history[o.history.length - 1]); }
    return o;
  }
  // a Season mode record from an imported file
  function cleanSeason(env, x) {
    need(x && typeof x === 'object' && Array.isArray(x.rounds), 'the season part is not readable');
    const ids = env.seats.map(s => s.id), N = env.rounds.length, isId = i => ids.includes(i), rds = arr(x.rounds, N), pts = {}, tp = {};
    const rounds = rds.map((r, i) => {
      need(r && r.round === i + 1 && env.rounds[i] && r.trackId === env.rounds[i].id, 'round ' + (i + 1) + ' is out of order');
      const row = e => { need(e && isId(e.id), 'round ' + (i + 1) + ' has an unknown driver'); return e; };
      const race = arr(r.race, 22).map((e, k) => { row(e); const o = { p: k + 1, id: e.id, st: ['run', 'dnf', 'dsq'].includes(e.st) ? e.st : 'run', laps: int(e.laps, 0, 200, 0), txt: str(e.txt, 60, '') }; if (e.pen) o.pen = int(e.pen, 0, 999, 0); if (POINTS[k]) o.pts = POINTS[k]; if (e.me) o.me = 1; return o; });
      need(race.length === ids.length && new Set(race.map(e => e.id)).size === ids.length, 'round ' + (i + 1) + ' does not have all ' + ids.length + ' drivers');
      race.forEach(e => { if (e.pts) { pts[e.id] = (pts[e.id] || 0) + e.pts; const t = env.seat(e.id).team; tp[t] = (tp[t] || 0) + e.pts; } });
      const quali = r.quali ? arr(r.quali, 22).map((e, k) => { row(e); const o = { p: k + 1, id: e.id, time: e.time == null ? null : num(e.time, 20, 9999, null) }; if (e.tyre) o.tyre = str(e.tyre, 8, 'soft'); if (e.me) o.me = 1; if (e.est) o.est = 1; return o; }) : null;
      return { round: i + 1, trackId: r.trackId, gp: env.rounds[i].gp, laps: int(r.laps, 1, 200, 1), proj: r.proj ? int(r.proj, 0, 200, 0) : null, fl: r.fl && isId(r.fl.id) ? { id: r.fl.id, time: num(r.fl.time, 20, 9999, 100) } : null, quali, race };
    });
    const cl = x.clinch || {}, clinch = {};
    if (cl.driver && isId(cl.driver.id)) clinch.driver = { id: cl.driver.id, round: int(cl.driver.round, 1, N, N), left: int(cl.driver.left, 0, N, 0) };
    if (cl.team && env.teams[cl.team.key]) clinch.team = { key: cl.team.key, round: int(cl.team.round, 1, N, N), left: int(cl.team.left, 0, N, 0) };
    // points are added up again from the results, never taken from the file
    return { num: int(x.num, 1, 99999, 1), name: x.name ? str(x.name, 40, null) : null, started: int(x.started, 0, 1e14, 0), round: rounds.length, points: pts, teamPoints: tp, rounds, clinch, playerId: isId(x.playerId) ? x.playerId : null,
      history: rounds.map(r => { const me = r.race.find(e => e.id === x.playerId); return { round: r.round, trackId: r.trackId, gp: r.gp, winnerId: r.race[0].id, playerPos: me ? me.p : 0, flId: r.fl ? r.fl.id : null }; }) };
  }
  const POINTS = [25, 18, 15, 12, 10, 8, 6, 4, 2, 1];

  // old save -> this version, one step at a time: MIGRATE[n] turns version n into n + 1
  const MIGRATE = {};
  function upgrade(x, steps, to) {
    steps = steps || MIGRATE; to = to || VER;
    need(x && typeof x === 'object' && x.v >= 1, 'not a career save');
    while (x.v < to) { need(typeof steps[x.v] === 'function', 'no way to upgrade a version ' + x.v + ' save'); const v = x.v; x = steps[v](x); need(x && x.v === v + 1, 'upgrade from version ' + v + ' failed'); }
    return x;
  }

  // ---------- 9. the manager ----------
  class CareerManager {
    constructor(env, storage) { this.env = env; this.store = storage; this.state = null; this.status = 'none'; this.note = ''; this.saveError = ''; this.view = null; }
    _get(k) { try { return this.store ? this.store.getItem(k) : null; } catch (e) { return null; } }
    _set(k, v) { try { if (!this.store) return false; this.store.setItem(k, v); return true; } catch (e) { return false; } }
    _del(k) { try { if (this.store) this.store.removeItem(k); } catch (e) {} }

    _parse(txt) { const x = JSON.parse(txt); if (x && x.v > VER) return { newer: true }; return { state: cleanCareer(this.env, upgrade(x)) }; }
    // status: none | ok | restored (from the backup) | damaged | newer
    load() {
      this.state = null; this.view = null; this.note = ''; this.status = 'none';
      const txt = this._get(KEY), bak = this._get(BAK); let why = '';
      if (txt) { try { const r = this._parse(txt); if (r.newer) { this.status = 'newer'; this.note = 'This career was saved by a newer version of the game. It has been left untouched.'; return this.status; } this.state = r.state; this.status = 'ok'; return this.status; } catch (e) { why = e.message; this._set(BAD, txt); } }
      if (bak) { try { const r = this._parse(bak); if (r.state) { this.state = r.state; this.status = txt ? 'restored' : 'ok'; if (txt) { this.note = 'Your career save was damaged (' + why + '). The previous save has been restored, so check your last race is there.'; this._set(KEY, bak); } return this.status; } } catch (e) {} }
      if (txt) { this.status = 'damaged'; this.note = 'Your career save is damaged and there is no good backup (' + why + '). A copy has been kept. Your Season and records are not affected.'; }
      return this.status;
    }
    // the last good save becomes the backup, then the new one is written
    save() {
      this.saveError = '';
      if (!this.state) return false;
      if (this.status === 'newer') { this.saveError = 'The saved career is from a newer version of the game, so it was not overwritten.'; return false; }
      this.state.updated = Date.now();
      const txt = JSON.stringify(this.state), old = this._get(KEY);
      if (old && old !== txt) { try { if (JSON.parse(old).id === this.state.id) this._set(BAK, old); } catch (e) {} }
      if (this._set(KEY, txt) && this._get(KEY) === txt) { this.status = 'ok'; return true; }
      this.saveError = 'Career not saved: this browser\'s storage is full or blocked. Export your career to keep it.';
      return false;
    }

    // f: { name, code, number, country, seat, difficulty, raceDist, goals, contractYears }
    static check(env, f) {
      const e = {}, code = String(f.code || '').toUpperCase();
      if (!str(f.name, 24, '')) e.name = 'Enter a name.';
      if (!/^[A-Z0-9]{3}$/.test(code)) e.code = 'Use 3 letters or digits.'; else if (env.seat(code)) e.code = code + ' is already on the grid.';
      if (!(Number(f.number) >= 1 && Number(f.number) <= 99 && Number(f.number) % 1 === 0)) e.number = 'Use a number from 1 to 99.';
      if (!env.seat(f.seat)) e.seat = 'Pick a seat.';
      return e;
    }
    create(f, now, id) {
      const env = this.env, bad = CareerManager.check(env, f); if (Object.keys(bad).length) throw new Error(Object.values(bad)[0]);
      if (this.state) this.archive(now);
      const seat = env.seat(f.seat); now = now || Date.now();
      this.status = 'none'; this.note = '';
      this.state = cleanCareer(env, { v: VER, id: id || 'c' + now.toString(36) + Math.floor(Math.random() * 1e6).toString(36), created: now, updated: now, status: 'active', phase: 'ready',
        profile: { name: f.name, code: String(f.code).toUpperCase(), number: Number(f.number), country: f.country || '' }, settings: { difficulty: f.difficulty, raceDist: f.raceDist }, goals: f.goals || [],
        rep: REP.start, peak: REP.start, contract: { team: seat.team, seat: seat.id, length: 1, left: 1, from: 1 }, season: null, history: [], offers: null, milestones: [] });
      this.view = null;
      return this.state;
    }

    get index() { return this.state.history.length + 1; }
    // Season mode has opened a new season (number num) for this career
    beginSeason(seasonNum) {
      const st = this.state, c = st.contract; need(st.phase === 'ready' || st.phase === 'season', 'sign a contract first');
      const again = st.phase === 'season' && st.season;       // the season's own save was lost: start it over
      st.season = { num: seasonNum, index: this.index, team: c.team, seat: c.seat, repStart: again ? st.season.repStart : st.rep, objectives: objectivesFor(this.env.teams[c.team], this.env.rounds.length) };
      st.rep = st.season.repStart; st.phase = 'season'; this.view = null;
      return st.season;
    }
    totalsBefore() { return this.totals(false); }
    // bring the career in line with the season's recorded rounds. Safe to call any time.
    sync(sd) {
      const st = this.state; if (!st || st.phase !== 'season' || !st.season) return null;
      if (!sd || sd.num !== st.season.num) return null;
      const had = st.milestones.filter(m => m.season !== st.season.index), r = readSeason(this.env, st.season, sd, this.totals(false), had);
      st.rep = r.rep; st.peak = Math.max(st.peak, r.peak);
      // a "best" from this season replaces the older one
      st.milestones = had.filter(m => !(/^pb_/.test(m.id) && r.milestones.some(x => x.id === m.id))).concat(r.milestones);
      const from = st.season.index > 1 && st.history.length && st.history[st.history.length - 1].team !== st.season.team;
      if (from && r.stats.starts && !st.milestones.some(m => m.id === 'new_team')) st.milestones.push({ id: 'new_team', season: st.season.index, round: 1, gp: this.env.teams[st.season.team].name });
      this.view = r;
      return r;
    }
    // all 24 rounds are in: judge the season, move the contract on, make offers
    finishSeason(sd) {
      const st = this.state, env = this.env; const r = this.sync(sd);
      if (!r || r.stats.starts < env.rounds.length) return null;
      const ses = st.season, j = judgeSeason(env, ses, sd, r), was = st.rep;
      st.rep = Math.max(0, Math.min(REP.max, st.rep + j.d)); st.peak = Math.max(st.peak, st.rep);
      const tp = sd.teamPoints || {}, teamPos = env.order.map((k, i) => ({ k, p: tp[k] || 0, i })).sort((a, b) => b.p - a.p || a.i - b.i).findIndex(x => x.k === ses.team) + 1;
      const last = { num: ses.num, index: ses.index, team: ses.team, seat: ses.seat, pos: j.pos, champ: j.champ ? 1 : 0, teamPos, stats: r.stats, objectives: j.objectives, repStart: ses.repStart, repEnd: st.rep, raceRep: was - ses.repStart, lines: j.lines };
      st.history.push(last);
      const end = { round: env.rounds.length, gp: env.rounds[env.rounds.length - 1].gp }, has = id => st.milestones.some(m => m.id === id), mark = (id, v) => st.milestones.push(Object.assign({ id, season: ses.index }, end, v != null ? { v } : {}));
      if (j.champ && !has('first_title')) mark('first_title');
      if (this.totals(false).titles >= 3 && !has('titles3')) mark('titles3');
      if (r.stats.pts > r.stats.matePts && !has('beat_mate')) mark('beat_mate');
      const pb = st.milestones.find(m => m.id === 'pb_season'); if (!pb || j.pos < pb.v) { st.milestones = st.milestones.filter(m => m !== pb); mark('pb_season', j.pos); }
      st.contract.left = Math.max(0, st.contract.left - 1); st.season = null; st.phase = 'review'; this.view = null;
      st.offers = st.contract.left > 0 ? null : makeOffers(env, st, last);
      return last;
    }
    // sign an offer (or carry on under a contract that still runs)
    sign(offerId, years) {
      const st = this.state; need(st.phase === 'review', 'no contract to sign now');
      if (st.contract.left > 0) { st.phase = 'ready'; return st.contract; }
      const o = st.offers && st.offers.list.find(x => x.id === offerId); need(o, 'that offer is not on the table');
      const n = Math.max(1, Math.min(o.max, years || 1));
      st.contract = { team: o.team, seat: o.seat, length: n, left: n, from: this.index }; st.offers = null; st.phase = 'ready';
      return st.contract;
    }

    // career totals: finished seasons, plus the one in progress
    totals(live) {
      const st = this.state, t = { seasons: 0, titles: 0, starts: 0, wins: 0, podiums: 0, pointsFin: 0, poles: 0, fl: 0, pts: 0, crashes: 0, mech: 0, dsq: 0, underdogWins: 0, mR: [0, 0], mQ: [0, 0], mS: [0, 0], bestP: null, bestGrid: null, bestChamp: null, bestStreak: 0, streak: 0 }, teams = {};
      const eat = s => { for (const k of ['starts', 'wins', 'podiums', 'pointsFin', 'poles', 'fl', 'pts', 'crashes', 'mech', 'dsq', 'underdogWins']) t[k] += s[k] || 0; for (const k of ['mR', 'mQ']) { t[k][0] += s[k][0]; t[k][1] += s[k][1]; }
        for (const k of ['bestP', 'bestGrid']) if (s[k] != null && (t[k] == null || s[k] < t[k])) t[k] = s[k]; t.bestStreak = Math.max(t.bestStreak, s.bestStreak || 0); if (s.starts) t.streak = s.streak || 0; };
      st.history.forEach(h => { t.seasons++; if (h.champ) t.titles++; eat(h.stats); teams[h.team] = 1; if (t.bestChamp == null || h.pos < t.bestChamp) t.bestChamp = h.pos; if (h.stats.pts !== h.stats.matePts) t.mS[h.stats.pts > h.stats.matePts ? 0 : 1]++; });
      if (live !== false && this.view && st.season) eat(this.view.stats);
      if (st.season) teams[st.season.team] = 1;
      t.teams = Object.keys(teams).length;
      return t;
    }
    goals() { const st = this.state, t = this.totals(); return st.goals.map(id => ({ id, text: GOALS[id].text, prog: GOALS[id].prog(t, st.rep), met: GOALS[id].ok(t, st.rep, st.peak) })); }
    objectives() { const s = this.state.season, v = this.view ? this.view.stats : blank(); return s ? s.objectives.map(o => ({ text: objText(o), main: !!o.main, prog: OBJ[o.t].prog(v, o), ok: v.starts > 0 && OBJ[o.t].ok(v, o), sure: ['wins', 'podiums', 'points', 'quali'].includes(o.t) })) : []; }

    // ---------- finished careers ----------
    oldCareers() { try { const a = JSON.parse(this._get(OLD) || '[]'); return (Array.isArray(a) ? a : []).map(x => { try { return cleanCareer(this.env, upgrade(x)); } catch (e) { return null; } }).filter(Boolean); } catch (e) { return []; } }
    // puts the current career with the finished ones (its results stay in Past Seasons)
    archive(now) {
      const st = this.state; if (!st) return false;
      const a = this.oldCareers().filter(x => x.id !== st.id), c = JSON.parse(JSON.stringify(st)); c.status = 'retired'; c.updated = now || Date.now();
      a.push(c); while (a.length > MAX_OLD) a.shift();
      if (!this._set(OLD, JSON.stringify(a))) { this.saveError = 'Could not store the old career: this browser\'s storage is full.'; return false; }
      this._del(KEY); this._del(BAK); this.state = null; this.view = null; this.status = 'none';
      return true;
    }

    // ---------- export / import ----------
    exportJSON(seasonSave, archived) {
      const body = { career: this.state, season: seasonSave || null, seasons: (archived || []).filter(x => x.careerId === this.state.id) };
      return JSON.stringify({ kind: 'outlap-career', format: 1, exported: Date.now(), check: hash(JSON.stringify(body)), body });
    }
    // reads and checks a file. Changes nothing: returns { career, season, seasons } or throws with the reason.
    static read(env, txt) {
      need(typeof txt === 'string' && txt.length < 6e6, 'the file is too big');
      let x; try { x = JSON.parse(txt); } catch (e) { throw new Error('this is not a career file (it isn\'t valid JSON)'); }
      need(x && x.kind === 'outlap-career' && x.body, 'this is not an Outlap career file');
      need(x.format === 1 && !(x.body.career && x.body.career.v > VER), 'this file is from a newer version of the game');
      need(x.check === hash(JSON.stringify(x.body)), 'the file has been changed or cut short');
      const career = cleanCareer(env, upgrade(x.body.career)); career.status = 'active';
      const own = s => { const o = cleanSeason(env, s); o.careerId = career.id; o.playerName = career.profile.name; return o; };
      let season = x.body.season ? own(x.body.season) : null;
      if (career.phase === 'season') { need(season && season.num === career.season.num, 'the season in progress is missing from the file'); season.playerId = career.season.seat; season.session = null; season.grid = null; season.quali = null; } else season = null;
      const seasons = arr(x.body.seasons, 200).map(s => { const o = own(s); o.done = o.round >= env.rounds.length; o.roundsDone = o.round; o.total = env.rounds.length; o.ended = int(s.ended, 0, 1e14, 0); o.playerTeam = env.seat(o.playerId) ? env.seat(o.playerId).team : null; delete o.round; return o; });
      return { career, season, seasons };
    }
  }

  return { VER, KEY, BAK, BAD, OLD, SEASON_KEY, RACE_KEY, REP, TIER, NEED, OBJ, MILE, GOALS, POINTS, makeEnv, expected, judgeRound, objectivesFor, objText, readSeason, judgeSeason, makeOffers, cleanCareer, cleanSeason, upgrade, MIGRATE, hash, CareerManager };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = CAREER;
