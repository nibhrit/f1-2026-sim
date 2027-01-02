// node tests/timetrial_test.js — lap validation, personal bests, saving, leaderboard, ghost (timetrial.js, replay.js)
const T = require('../timetrial.js'), R = require('../replay.js');
let n = 0, bad = 0; const ok = (t, c, i) => { n++; if (!c) bad++; console.log((c ? '  ok   ' : '  FAIL ') + t + (c || i === undefined ? '' : '   -> ' + JSON.stringify(i).slice(0, 300))); };
const L = 3000, RAD = L / (2 * Math.PI), at = (s, r) => ({ x: (RAD + (r || 0)) * Math.sin(s / RAD), z: (RAD + (r || 0)) * Math.cos(s / RAD) });
// drive one lap at 60 m/s, 120 steps a second. f(i, s, o) may change a step; jump(i) adds metres to where the car is on the road
function lap(f, o) {
  const J = new T.Judge(L); o = o || {}; J.reset(o.s0 || 0); let s = o.s0 || 0, first = null, when = null;
  for (let i = 0; s < L - 0.01 && i < 20000; i++) { const q = Object.assign({ s: ((s % L) + L) % L, off: false }, at(s, 0)); const k = f ? f(i, s, q) : null; const w = J.step(q); if (w && !first) { first = w; when = s; } s += k != null ? k : 0.5; }
  return { end: J.close(), first, when, J };
}
console.log('\nDoes the lap count?');
{
  let r = lap(); ok('a clean lap counts', r.end.ok && !r.first, r); r = lap(null, { s0: -14 }); ok('a clean lap from the grid counts', r.end.ok, r.end);
  r = lap((i, s, q) => { if (s > 1000 && s < 1010) q.limits = true; }); ok('track limits: lost at that moment, and why', !r.end.ok && r.end.why === 'limits' && Math.abs(r.when - 1000) < 2, r);
  r = lap((i, s, q) => { if (s > 1000 && s < 1100) { q.off = true; Object.assign(q, at(s, -4)); } }); ok('a wheel off for a moment, nothing gained: still counts', r.end.ok, r.end);
  // off the road on the inside, half as far as the road goes
  r = lap((i, s, q) => { if (s > 1000 && s < 1100) { q.off = true; const a = at(1000), b = at(1100), k = (s - 1000) / 100; q.x = a.x + (b.x - a.x) * k * 0.5; q.z = a.z + (b.z - a.z) * k * 0.5; } }); ok('a corner cut across the grass', !r.end.ok && r.end.why === 'cut', r.end);
  r = lap((i, s, q) => { if (s > 1000 && s < 1100) Object.assign(q, at(s, -5)); }); ok('a tight line on the road is not a cut', r.end.ok, r.end);
  let back = 0; r = lap((i, s) => { if ((s > 1000 || back) && back < 40) { back++; return -0.5; } }); ok('20 m the wrong way', !r.end.ok && r.end.why === 'wrong', r.end); back = 0; r = lap((i, s) => { if ((s > 1000 || back) && back < 12) { back++; return -0.5; } }); ok('a spin that slides back 6 m is not', r.end.ok, r.end);
  r = lap((i, s) => (s > 1000 && s < 1001 ? 300 : null)); ok('300 m of road never driven', !r.end.ok && ['missed', 'moved'].includes(r.end.why), r.end);
  const J = new T.Judge(L); J.reset(0); let w = null; for (let s = 0; s < 600; s += 0.5) w = w || J.step(Object.assign({ s }, at(0))); const p = at(0); ok('the road going by without the car moving is no lap', J.close().ok === false);
  for (const [k, v] of [['pit', 'pit'], ['dead', 'crash'], ['auto', 'auto']]) { r = lap((i, s, q) => { if (s > 2000) q[k] = true; }); ok(T.REASONS[v] + ': does not count', !r.end.ok && r.end.why === v, r.end); }
  r = lap((i, s, q) => { if (s > 500 && s < 505) q.limits = true; if (s > 900) q.dead = true; }); ok('the first thing that went wrong is the reason', r.end.why === 'limits'); const K = new T.Judge(L); K.reset(0); for (let s = 0; s < 1000; s += 0.5) K.step(Object.assign({ s }, at(s))); ok('a third of a lap is not a lap', K.close().why === 'short');
  ok('every reason has words', Object.values(T.REASONS).every(x => x.length > 3));
}
console.log('\nPersonal bests');
const store = () => { const m = {}; return { m, getItem: k => (k in m ? m[k] : null), setItem(k, v) { if (this.full) throw Object.assign(new Error('full'), { name: 'QuotaExceededError' }); m[k] = String(v); } }; };
const go = (b, x) => b.submit(Object.assign({ track: 'spain', len: 4657, team: 'alpine', cond: 'dry', kind: 'flying', tyre: 'soft', name: 'Nib', time: 78, sectors: [22, 30, 26], cp: [0, 0.4, null, 1.2], at: 1000 }, x));
{
  const s = store(), b = new T.Book(s); let r = go(b, {}); ok('the first lap is a best', r.pb && r.first && r.rank === 1 && r.sec.every(Boolean), r);
  r = go(b, { time: 79, sectors: [21.5, 31, 26.5], at: 2000 }); const c = { track: 'spain', team: 'alpine', cond: 'dry', kind: 'flying' }; ok('a slower lap never replaces it', !r.pb && b.pb(c).ms === 78000 && b.board('spain').length === 1 && b.board('spain')[0].ms === 78000, [r, b.pb(c)]);
  ok('...but its first sector is your best sector', r.sec.join() === 'true,false,false' && b.pb(c).best.join() === '21500,30000,26000' && b.pb(c).sec[0] === 22000, b.pb(c).best); ok('and the best lap they add up to is shown', T.ideal(b.pb(c)) === 77.5);
  r = go(b, { time: 77.4, sectors: [21.8, 29.8, 25.8], at: 3000 }); ok('a faster one does, and says by how much', r.pb && !r.first && Math.abs(r.gain - 0.6) < 1e-9 && b.pb(c).ms === 77400 && b.pb(c).best.join() === '21500,29800,25800', r);
  go(b, { team: 'haas', time: 80 }); go(b, { cond: 'wet', tyre: 'wet', time: 95 }); go(b, { kind: 'standing', time: 82 }); go(b, { track: 'italy', len: 5793, time: 83 }); ok('car, conditions, start and circuit each keep their own', b.pb(c).ms === 77400 && b.pb(Object.assign({}, c, { team: 'haas' })).ms === 80000 && b.pb(Object.assign({}, c, { cond: 'wet' })).ms === 95000 && b.pb(Object.assign({}, c, { kind: 'standing' })).ms === 82000 && b.pb(Object.assign({}, c, { track: 'italy' })).ms === 83000);
  const d = new T.Book(s); ok('all there after a refresh', d.pb(c).ms === 77400 && d.pb(c).cp.join() === '0,400,,1200' && d.board('spain').length === 4 && d.board('italy').length === 1, d.board('spain').length); ok('the best at a circuit, any start', d.bestAt('spain', 'alpine', 'dry').ms === 77400 && d.bestAt('spain', 'haas').ms === 80000 && d.bestAt('monaco') === null);
  ok('times no car could do are refused', go(b, { time: 3 }) === null && go(b, { time: 30 }) === null && go(b, { time: NaN }) === null);
}
console.log('\nLeaderboard');
{
  const b = new T.Book(store()); [['Ann', 79.2, 5], ['Bob', 78.1, 9], ['Cid', 78.1, 2], ['Dee', 80, 1], ['Ann', 78.9, 11], ['Ann', 79.5, 12]].forEach(([name, time, at]) => go(b, { name, time, at })); const l = b.board('spain', { cond: 'dry', kind: 'flying' });
  ok('quickest first; a tie goes to whoever did it first', l.map(e => e.name).join() === 'Cid,Bob,Ann,Dee', l.map(e => [e.name, e.ms])); ok('one line each: their best', l.find(e => e.name === 'Ann').ms === 78900); const r = go(b, { name: 'Eve', time: 78.5, at: 20 }); ok('tells you where you came', r.rank === 3 && r.of === 5, r);
  go(b, { name: 'Fay', cond: 'wet', time: 70.1, at: 21 }); ok('wet times never mix with dry', b.board('spain', { cond: 'dry' }).every(e => e.cond === 'dry') && b.board('spain', { cond: 'wet' }).length === 1);
  for (let i = 0; i < 90; i++) go(b, { name: 'P' + i, time: 81 + i / 10, at: 100 + i }); ok('sixty lines at most, the quickest', b.board('spain').length === 60 && b.board('spain')[0].ms === 70100);
  const e = b.board('spain')[3]; ok('ready for an online board one day: id, version, build, input, times in whole milliseconds', typeof e.id === 'string' && e.v === 1 && 'build' in e && 'input' in e && Number.isInteger(e.ms) && e.sec.every(Number.isInteger)); b.clear('spain'); ok('one circuit cleared', b.board('spain').length === 0 && !b.bestAt('spain'));
}
console.log('\nTrouble with the file');
{
  for (const j of ['', '{', 'null', '[]', '7', '{"v":1,"pb":{"x":1},"board":{"spain":[null,{"ms":-4}]}}', '{"v":1,"pb":7,"board":"x"}']) { const s = store(); s.m[T.KEY] = j; const b = new T.Book(s); ok('damaged (' + (j.slice(0, 14) || 'empty') + '): starts clean, and works', b.board('spain').length === 0 && go(b, {}).pb && new T.Book(s).board('spain').length === 1); }
  const s = store(), b = new T.Book(s); go(b, {}); const d = JSON.parse(s.m[T.KEY]); d.board.spain.push({ track: 'spain', ms: 'fast' }); d.pb['spain|haas|dry|flying'] = { ms: 1 }; s.m[T.KEY] = JSON.stringify(d); const c = new T.Book(s); ok('one bad line: dropped, the rest kept', c.board('spain').length === 1 && Object.keys(c.d.pb).length === 1);
  const f = store(); f.m[T.KEY] = '{"v":9,"pb":{}}'; const q = new T.Book(f); go(q, {}); ok('a newer game\'s file is left alone', f.m[T.KEY] === '{"v":9,"pb":{}}'); const z = store(), y = new T.Book(z); z.full = true; const r = go(y, {}); ok('storage full: the lap still counts now, and it says it was not saved', r.pb && r.saved === false && y.board('spain').length === 1); ok('no storage at all: the same', go(new T.Book(null), {}).saved === false);
  const m = new T.Book(store()); m.setName('  <b>Nibhrit Mohanty the Quick</b> '); ok('names are trimmed and tidied', m.name === 'bNibhrit Mohanty the', m.name);
}
console.log('\nThe live delta');
ok('ahead, behind, level', T.deltaClass(-0.2) === 'delta-neg' && T.deltaClass(0.2) === 'delta-pos' && T.deltaClass(0.04) === 'delta-even' && T.deltaClass(-0.04) === 'delta-even' && T.deltaClass(null) === '');
console.log('\nThe ghost');
{
  // a lap with braking, sliding and a wheel-over-kerb wiggle: place AND rotation have to come back
  const v = t => 55 + 25 * Math.sin(t / 3), dist = t => 55 * t - 75 * Math.cos(t / 3) + 75, slip = t => 0.12 * Math.sin(t * 0.7), pose = t => { const s = dist(t), w = at(s, 5 * Math.sin(t * 0.5)); const e = 1e-4, a = at(dist(t - e), 5 * Math.sin((t - e) * 0.5)), b = at(dist(t + e), 5 * Math.sin((t + e) * 0.5)); return { x: w.x, z: w.z, h: Math.atan2(b.x - a.x, b.z - a.z) + slip(t), dist: s, v: Math.hypot(b.x - a.x, b.z - a.z) / (2 * e), comp: 'soft' }; };
  const r = new R.Recorder({ id: 'g', track: 'x', L, laps: 1, when: 1, cars: [{ id: 'me', code: 'ME', me: true }] }, { hz: 20, maxBytes: 1e9 }); for (let i = 0; i <= 60 * 120; i++) { const t = i / 120; if (r.due(t)) r.sample(t, [pose(t)], {}); } const g = r.finish({}), P = new R.Player(g); let e = 0, h = 0;
  for (let t = 0.5; t < 59.5; t += 1 / 144) { P.seek(t); const c = P.cars[0], w = pose(t); e = Math.max(e, Math.hypot(c.x - w.x, c.z - w.z)); h = Math.max(h, Math.abs(Math.sin(c.h - w.h))); }
  ok('follows the lap to ' + (e * 100).toFixed(1) + ' cm and ' + (h * 57.3).toFixed(2) + ' degrees, even sliding', e < 0.05 && h < 0.005, [e, h]); ok('a lap is ' + Math.round(g.meta.bytes / 1024) + ' KB', g.meta.bytes < 80e3, g.meta.bytes); ok('goes the right way round, never backwards', (() => { let p = -1; for (let t = 0; t < 60; t += 0.1) { const d = P.seek(t).cars[0].dist; if (d < p) return false; p = d; } return true; })());
}
console.log('\n' + (bad ? bad + ' FAILED of ' + n : 'TIME TRIAL: all ' + n + ' pass')); process.exit(bad ? 1 : 0);
