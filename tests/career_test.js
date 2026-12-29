// Career unit tests. No browser, no randomness: node tests/career_test.js
'use strict';
const path = require('path'), fs = require('fs'), vm = require('vm');
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const ctx = { console, Math, JSON, Date, module: undefined }; vm.createContext(ctx);
vm.runInContext(read('tracks.js') + ';globalThis.SRC={TEAMS,TEAM_PACE,DRIVERS,TRACKS,carPace};', Object.assign(ctx, { TRACK_DATA: undefined }), { filename: 'tracks.js' });
const C = require('../career.js');
const env = C.makeEnv(ctx.SRC), M = C.CareerManager;
let fails = 0, n = 0;
const ok = (name, c, info) => { n++; if (!c) fails++; console.log((c ? '  ok   ' : '  FAIL ') + name + (c || info === undefined ? '' : '   -> ' + JSON.stringify(info))); };
const throws = (f, re) => { try { f(); return false; } catch (e) { return re ? re.test(e.message) || e.message : true; } };
function fakeStore(limit) { const m = {}; return { m, getItem: k => (k in m ? m[k] : null), removeItem: k => { delete m[k]; }, setItem(k, v) { const t = Object.keys(m).reduce((a, q) => a + (q === k ? 0 : m[q].length), 0); if (limit && t + v.length > limit) throw new Error('QuotaExceededError'); m[k] = String(v); } }; }
const canon = x => JSON.stringify(x, (k, v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.keys(v).sort().map(q => [q, v[q]])) : v));   // field order doesn't matter
const PTS = C.POINTS, ids = env.seats.map(s => s.id);
// one round: where the named drivers finish and qualify; everyone else fills in
function round(i, race, quali, x) {
  const order = o => { const a = []; for (const id in o) a[o[id] - 1] = id; const rest = ids.filter(d => !(d in o)); for (let k = 0; k < 22; k++) if (!a[k]) a[k] = rest.shift(); return a; };
  x = x || {};
  return { round: i + 1, trackId: env.rounds[i].id, gp: env.rounds[i].gp, laps: 5, proj: x.proj || null, fl: { id: x.fl || 'NOR', time: 80 }, quali: quali ? order(quali).map((id, k) => Object.assign({ p: k + 1, id, time: 80 + k / 10 }, x.est && id in quali ? { est: 1 } : {})) : null,
    race: order(race).map((id, k) => Object.assign({ p: k + 1, id, st: 'run', laps: 5, txt: '+1' }, PTS[k] ? { pts: PTS[k] } : {}, (x.row || {})[id] || {})) };
}
function season(num, rounds) { const points = {}, teamPoints = {}; rounds.forEach(r => r.race.forEach(e => { if (e.pts) { points[e.id] = (points[e.id] || 0) + e.pts; const t = env.seat(e.id).team; teamPoints[t] = (teamPoints[t] || 0) + e.pts; } })); return { num, round: rounds.length, rounds, points, teamPoints, clinch: {}, playerId: 'ALB' }; }
const form = o => Object.assign({ name: 'Test Driver', code: 'TST', number: 99, seat: 'ALB', difficulty: 1.06, raceDist: 'short', goals: ['title', 'wins10'] }, o);
const start = (o, st) => { const m = new M(env, st || fakeStore()); m.create(form(o), 1000, 'career-1'); return m; };
const J = (rd, seat, mate, rank, run) => C.judgeRound(rd, seat, mate, rank, run || { clean: 0, steady: 0 });
const lines = j => j.lines.map(l => l.t + ' ' + l.d);

console.log('\nTeams, from the car-pace model');
{
  const T = env.teams, tiers = env.order.map(k => T[k].tier);
  ok('11 teams, 22 seats, 24 rounds', env.order.length === 11 && env.seats.length === 22 && env.rounds.length === 24);
  ok('quickest car first, three groups', T[env.order[0]].pace >= T[env.order[10]].pace && tiers.includes('front') && tiers.includes('mid') && tiers.includes('dev') && tiers.join() === tiers.slice().sort((a, b) => ['front', 'mid', 'dev'].indexOf(a) - ['front', 'mid', 'dev'].indexOf(b)).join(), env.order.map(k => k + ':' + T[k].tier));
  ok('quicker teams want more reputation (15 to 80)', T[env.order[0]].need === 8000 && T[env.order[10]].need === 1500);
  ok('the pecking order changes from circuit to circuit', new Set(env.rounds.map(r => env.rankAt('ferrari', r.id))).size > 1);
  const src = { TEAMS: ctx.SRC.TEAMS, TEAM_PACE: Object.fromEntries(Object.keys(ctx.SRC.TEAMS).map((k, i) => [k, 1 - i * 0.003])), DRIVERS: ctx.SRC.DRIVERS, TRACKS: ctx.SRC.TRACKS };
  ok('no team is hard-coded: another pace table gives another order', C.makeEnv(src).order[0] === Object.keys(ctx.SRC.TEAMS)[0]);
}

console.log('\nReputation after a race');
{
  let j = J(round(0, { ALB: 9, SAI: 10 }, { ALB: 9, SAI: 10 }), 'ALB', 'SAI', 5);
  ok('did what the car should: points +0.1, teammate +0.2, no more', j.d === 10 + 15 + 5, lines(j));
  j = J(round(0, { ALB: 12, SAI: 11 }, null), 'ALB', 'SAI', 6); ok('just finishing earns nothing (P12 expected, behind teammate)', j.d === -15, lines(j));
  j = J(round(0, { ALB: 12, HAD: 20 }, null), 'ALB', null, 6); ok('...and with no teammate to judge by: exactly 0', j.d === 0 && !j.lines.length);
  j = J(round(0, { ALB: 1, SAI: 8 }, { ALB: 1, SAI: 9 }), 'ALB', 'SAI', 5); ok('win from pole in a midfield car', j.d === 50 + 48 + 20 + 24 + 5 + 15, lines(j));
  j = J(round(0, { VER: 8, HAD: 12 }, null), 'VER', 'HAD', 1); ok('P8 in the quickest car is a bad day', j.d === 10 - 36 + 15, lines(j));
  { const a = env.rankAt('audi', 'australia'), p = q => J(round(0, { HUL: q, BOR: 20 }, { HUL: 9, BOR: 20 }), 'HUL', 'BOR', a).d; ok('P4 in an Audi: +1.26, and more than P9 earns', p(4) === 126 && p(9) < p(4), [p(4), p(9)]); }
  ok('every line says why', j.lines.every(l => l.t.length > 5 && l.d));
  j = J(round(0, { ALB: 20 }, null, { row: { ALB: { st: 'dnf', txt: 'DNF — terminal damage', pts: 0 } } }), 'ALB', 'SAI', 5); ok('crash: -0.5, and beaten by teammate', j.d === -65, lines(j));
  j = J(round(0, { ALB: 20 }, null, { row: { ALB: { st: 'dnf', txt: 'DNF — gearbox failure' } } }), 'ALB', 'SAI', 5); ok('breakdown: not your fault, no change', j.d === 0 && j.mech, lines(j));
  j = J(round(0, { ALB: 9, SAI: 21 }, null, { row: { SAI: { st: 'dnf', txt: 'DNF — engine failure' } } }), 'ALB', 'SAI', 5); ok('teammate broke down: beating him counts for nothing', !j.lines.some(l => l.c === 'mate'));
  j = J(round(0, { ALB: 9, SAI: 12 }, null, { row: { ALB: { pen: 10 } } }), 'ALB', 'SAI', 5); ok('10 s of penalties: -0.2', j.lines.find(l => l.c === 'clean').d === -20);
  j = J(round(0, { ALB: 22 }, null, { row: { ALB: { st: 'dsq', txt: 'DSQ' } } }), 'ALB', null, 5); ok('disqualified: -1.0', j.d === -100);
  j = J(round(0, { ALB: 9, SAI: 12 }, { ALB: 3 }, { est: 1 }), 'ALB', 'SAI', 5); ok('skipped qualifying earns nothing', !j.lines.some(l => l.c === 'quali'));
  const full = J(round(0, { ALB: 1, SAI: 8 }, null), 'ALB', 'SAI', 5).d, part = J(round(0, { ALB: 1, SAI: 8 }, null, { proj: 1 }), 'ALB', 'SAI', 5).d; ok('race ended on lap 1 of 5: a fifth of the gain', Math.abs(part - full / 5) <= 2, [full, part]);
  ok('...but a bad result still counts in full', J(round(0, { VER: 12 }, null, { proj: 1 }), 'VER', null, 1).d === -48);
  const run = { clean: 0, steady: 0 }, ds = []; for (let i = 0; i < 10; i++) ds.push(J(round(i, { ALB: 9, SAI: 12 }, null), 'ALB', 'SAI', 5, run).d);
  ok('every 5th clean, steady race in a row adds 0.8', ds.join() === '25,25,25,25,105,25,25,25,25,105', ds);
}

console.log('\nA season');
{
  const m = start(); m.beginSeason(7);
  ok('objectives fit the team', m.state.season.objectives[0].main && m.objectives().length === 3 && /championship/.test(m.objectives()[0].text), m.objectives());
  const R = []; for (let i = 0; i < 5; i++) R.push(round(i, { ALB: 9 - i, SAI: 14 }, { ALB: 10 - i, SAI: 15 }));
  m.sync(season(7, R)); const a = JSON.stringify(m.state), rep = m.state.rep;
  ok('reputation went up', rep > 3000, rep);
  m.sync(season(7, R)); m.sync(season(7, R)); ok('reading the same races again changes nothing', JSON.stringify(m.state) === a);
  const step = start(); step.beginSeason(7); for (let i = 1; i <= 5; i++) step.sync(season(7, R.slice(0, i))); ok('race by race = all at once', JSON.stringify(step.state) === a);
  ok('the ledger adds up to the change', m.view.ledger.reduce((x, l) => x + l.d, 0) === rep - 3000);
  ok('another season\'s results are refused', m.sync(season(8, R)) === null && m.state.rep === rep);
  ok('milestones: points, 5 in a row, best finish P5', ['first_points', 'streak5', 'pb_finish'].every(id => m.state.milestones.some(x => x.id === id)) && m.state.milestones.find(x => x.id === 'pb_finish').v === 5 && !m.state.milestones.some(x => x.id === 'first_podium'));
  ok('one "best finish" only, not one per improvement', m.state.milestones.filter(x => x.id === 'pb_finish').length === 1);
  ok('teammate record 5-0 and 5-0', m.totals().mR.join() === '5,0' && m.totals().mQ.join() === '5,0');
  ok('not finished until all 24 are in', m.finishSeason(season(7, R)) === null && m.state.phase === 'season');
  const m2 = start({ seat: 'BOT' }); m2.beginSeason(1); const low = []; for (let i = 0; i < 24; i++) low.push(round(i, { BOT: 22 }, null, { row: { BOT: { st: 'dsq', txt: 'DSQ' } } })); m2.sync(season(1, low)); ok('reputation never goes below 0', m2.state.rep >= 0);
}
const full = (seat, f, x) => { const R = [], mt = env.mateOf(seat).id; for (let i = 0; i < 24; i++) { const [p, q, mp] = f(i); R.push(round(i, { [seat]: p, [mt]: mp || (p === 22 ? 21 : p + 1) }, { [seat]: q, [mt]: q === 22 ? 21 : q + 1 }, x)); } return R; };

console.log('\nEnd of season, contracts');
{
  const m = start(); m.beginSeason(1); const sd = season(1, full('ALB', () => [1, 1])); sd.clinch = { driver: { id: 'ALB', round: 18 } };
  const h = m.finishSeason(sd), st = m.state;
  ok('champion in a midfield car', h.champ === 1 && h.pos === 1 && m.totals().titles === 1);
  ok('milestones kept: title, teammate, 10 wins', ['first_title', 'beat_mate', 'wins10', 'streak10', 'first_pole'].every(id => st.milestones.some(x => x.id === id)));
  ok('objectives all met, reputation capped at 100', h.objectives.every(o => o.met) && st.rep <= 10000 && st.rep > 9000, st.rep);
  ok('contract is up: renewal plus three better teams', st.phase === 'review' && st.offers.list[0].kind === 'renew' && st.offers.list.length === 4 && st.offers.list[1].team === env.order[0], st.offers.list.map(o => o.id));
  ok('every offer is a real seat in that team', st.offers.list.every(o => env.seat(o.seat).team === o.team));
  ok('goals: both done', m.goals().every(g => g.met));
  ok('same career, same offers', (() => { const q = start(); q.beginSeason(1); q.finishSeason(sd); return JSON.stringify(q.state.offers) === JSON.stringify(st.offers); })());
  ok('an offer that isn\'t there can\'t be signed', throws(() => m.sign('move-nobody', 1)));
  m.sign('move-' + env.order[0], 3); ok('signed for 3 seasons with the quickest team', st.contract.team === env.order[0] && st.contract.left === 3 && st.phase === 'ready');
  ok('the shared driver list is untouched', ctx.SRC.DRIVERS.length === 22 && ctx.SRC.DRIVERS.find(d => d.id === 'ALB').team === 'williams');
  const seat = st.contract.seat; m.beginSeason(2); const sd2 = season(2, full(seat, () => [3, 3])); m.sync(season(2, sd2.rounds.slice(0, 1)));
  ok('second season carries on: totals add up', m.totals().starts === 25 && m.totals().wins === 24 && m.totals().seasons === 1 && m.index === 2);
  ok('"first" milestones aren\'t given twice', st.milestones.filter(x => x.id === 'first_podium').length === 1 && st.milestones.some(x => x.id === 'new_team'));
  m.finishSeason(sd2); ok('two seasons left: no offers, just carry on', st.contract.left === 2 && st.offers === null); m.sign(); ok('...and go again', st.phase === 'ready' && st.contract.team === env.order[0]);

  const bad = start({ seat: 'VER' }); bad.beginSeason(1); const hb = bad.finishSeason(season(1, full('VER', () => [20, 20, 5])));
  ok('a bad season costs reputation', hb.repEnd < 3000 && hb.objectives.every(o => !o.met), hb.repEnd);
  ok('no renewal, with the reason', !bad.state.offers.list.some(o => o.kind === 'renew') && /will not renew/.test(bad.state.offers.notes[0]), bad.state.offers);
  ok('...but never without an offer', bad.state.offers.list.length >= 1 && bad.state.offers.list[0].team !== 'redbull');
  ok('missed objectives are listed with their cost', hb.lines.filter(l => l.c === 'team').length === 3 && hb.lines.every(l => l.d));
  let none = 0; for (const s of env.seats) for (const p of [2, 8, 14, 22]) { const q = start({ seat: s.id }); q.beginSeason(1); q.finishSeason(season(1, full(s.id, () => [p, p]))); if (!q.state.offers.list.length) none++; } ok('88 different careers: all get an offer', none === 0);
}

console.log('\nObjectives by team');
{
  const by = k => C.objectivesFor(env.teams[k], 24), f = by(env.order[0]), mid = by(env.order[5]), dev = by(env.order[10]);
  ok('front: championship, wins, podiums', f.map(o => o.t).join() === 'champ,wins,podiums'); ok('midfield: championship, points, qualifying', mid.map(o => o.t).join() === 'champ,points,quali'); ok('developing: teammate, improvement, points, clean', dev.map(o => o.t).join() === 'mate,improve,points,clean');
  ok('all have a readable text, one main each', env.order.every(k => by(k).every(o => C.objText(o).length > 8) && by(k).filter(o => o.main).length === 1));
  const q = start({ seat: 'BOT' }); q.beginSeason(1); const h = q.finishSeason(season(1, full('BOT', i => [i < 12 ? 20 : 15, 18]))); ok('"improve" is judged on the two halves', h.objectives.find(o => o.t === 'improve').met === 1 && h.stats.half1 === 20 && h.stats.half2 === 15);
}

console.log('\nNew career form');
{
  const e = o => Object.keys(M.check(env, form(o))).join();
  ok('good form passes', e({}) === ''); ok('no name', e({ name: '  ' }) === 'name'); ok('code taken by a driver', e({ code: 'nor' }) === 'code'); ok('code too short', e({ code: 'AB' }) === 'code'); ok('number 0, 100, 4.5', e({ number: 0 }) === 'number' && e({ number: 100 }) === 'number' && e({ number: 4.5 }) === 'number'); ok('no seat', e({ seat: 'XXX' }) === 'seat');
  ok('HTML in a name is stripped', start({ name: '<img src=x>Bob' }).state.profile.name === 'img src=xBob');
}

console.log('\nSaving');
{
  const st = fakeStore(); st.m.f1sim_season = '{"round":4}'; st.m.outlap_seasons = '[1]';
  const m = start({}, st); ok('saves', m.save()); m.beginSeason(3); m.sync(season(3, [round(0, { ALB: 5 }, { ALB: 5 })])); m.save();
  const L = new M(env, st); ok('loads back the same', L.load() === 'ok' && canon(L.state) === canon(m.state));
  st.m[C.KEY] = st.m[C.KEY].slice(0, 200); ok('cut-off save: the backup is used, and you\'re told', L.load() === 'restored' && L.state.profile.name === 'Test Driver' && /damaged/.test(L.note));
  st.m[C.KEY] = 'garbage'; st.m[C.BAK] = 'garbage'; ok('both broken: reported, a copy kept, no crash', L.load() === 'damaged' && L.state === null && st.m[C.BAD] === 'garbage');
  ok('season and past seasons never touched', st.m.f1sim_season === '{"round":4}' && st.m.outlap_seasons === '[1]');
  delete st.m[C.KEY]; delete st.m[C.BAK]; ok('nothing saved: simply no career', L.load() === 'none' && !L.note);
  st.m[C.KEY] = '{"v":99,"id":"future"}'; ok('newer version: left alone', L.load() === 'newer'); L.state = m.state; ok('...and not overwritten', L.save() === false && st.m[C.KEY] === '{"v":99,"id":"future"}' && /newer/.test(L.saveError));
  for (const x of ['null', '[]', '5', '{"v":1}', '{"v":1,"id":"abcd","profile":{"name":"A"},"contract":{"team":"nope","seat":"NOP"}}']) { st.m[C.KEY] = x; delete st.m[C.BAK]; const r = L.load(); if (r !== 'damaged') ok('junk ' + x, false, r); } ok('junk saves are all caught', true);
  const small = fakeStore(300), q = start({}, small); ok('storage full: says so', q.save() === false && /storage is full/.test(q.saveError)); ok('...and the career goes on in memory', !!q.state);
  const noSt = start({}, null); noSt.store = null; ok('storage blocked: says so', noSt.save() === false && noSt.saveError);
  const moved = JSON.parse(JSON.stringify(m.state)); moved.season = null; moved.phase = 'ready'; moved.contract.seat = 'ZZZ'; ok('driver gone from the grid after an update: you keep the team', C.cleanCareer(env, moved).contract.team === 'williams');
  const up = C.upgrade({ v: 1, a: 1 }, { 1: x => ({ v: 2, a: x.a + 1 }), 2: x => ({ v: 3, a: x.a * 10 }) }, 3); ok('old saves are upgraded one version at a time', up.v === 3 && up.a === 20); ok('a missing step is an error, not a guess', throws(() => C.upgrade({ v: 1 }, {}, 2), /upgrade/) === true);
}

console.log('\nNew career, old careers');
{
  const st = fakeStore(), m = start({}, st); m.save(); m.create(form({ name: 'Second', code: 'SEC' }), 2000, 'career-2'); m.save();
  ok('starting again keeps the old career', m.oldCareers().length === 1 && m.oldCareers()[0].profile.name === 'Test Driver' && m.state.profile.name === 'Second');
  ok('retiring: archived, no current career', m.archive(3000) && m.state === null && m.oldCareers().length === 2 && new M(env, st).load() === 'none');
  for (let i = 0; i < 30; i++) { m.create(form(), 1, 'career-x' + i); } ok('at most 20 are kept', m.oldCareers().length === 20);
}

console.log('\nExport and import');
{
  const m = start(); m.beginSeason(1); const s1 = season(1, full('ALB', () => [4, 5])); m.finishSeason(s1); const arch = Object.assign({ careerId: 'career-1', done: true }, s1); m.sign('renew', 1); m.beginSeason(2); const s2 = season(2, [round(0, { ALB: 3 }, { ALB: 2 })]); m.sync(s2);
  const txt = m.exportJSON(s2, [arch, { careerId: 'other', num: 9 }]); const r = M.read(env, txt);
  ok('comes back the same', canon(r.career) === canon(m.state) && r.season.num === 2 && r.seasons.length === 1 && r.seasons[0].rounds.length === 24);
  ok('works out the same reputation from the file', (() => { const q = new M(env, fakeStore()); q.state = r.career; q.sync(r.season); return q.state.rep === m.state.rep; })());
  ok('points are added up again, not trusted', r.season.points.ALB === 15 && r.seasons[0].points.ALB === 24 * 12);
  const bad = (f, re) => { const x = JSON.parse(txt); f(x); const t = JSON.stringify(x); return throws(() => M.read(env, t), re); };
  const re = f => x => { f(x.body); x.check = C.hash(JSON.stringify(x.body)); };
  ok('edited file refused', bad(x => { x.body.career.rep = 9999; }, /changed/) === true); ok('cut-off file refused', throws(() => M.read(env, txt.slice(0, 5000)), /JSON/) === true); ok('some other JSON refused', throws(() => M.read(env, '{"a":1}'), /not an Outlap/) === true);
  ok('unknown driver refused', bad(re(b => { b.season.rounds[0].race[4].id = 'HAX'; }), /unknown driver/) === true); ok('driver twice refused', bad(re(b => { b.season.rounds[0].race[4].id = b.season.rounds[0].race[5].id; }), /all 22/) === true);
  ok('rounds out of order refused', bad(re(b => { b.season.rounds[0].round = 3; }), /out of order/) === true); ok('missing season refused', bad(re(b => { b.season = null; }), /missing/) === true); ok('newer format refused', bad(x => { x.format = 2; }, /newer/) === true);
  const odd = JSON.parse(txt); re(b => { b.career.evil = 'x'; b.career.profile.name = '<script>x'; b.career.rep = 1e9; b.career.__proto__x = 1; })(odd); const o = M.read(env, JSON.stringify(odd)); ok('extra fields dropped, silly values limited', !('evil' in o.career) && o.career.rep === 10000 && o.career.profile.name === 'scriptx');
}
console.log('\n' + (fails ? fails + ' FAILED of ' + n : 'CAREER: all ' + n + ' pass')); process.exit(fails ? 1 : 0);
