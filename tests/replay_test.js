// node tests/replay_test.js — recording, reading back, highlights and saving (replay.js), no browser needed
const R = require('../replay.js'); let n = 0, bad = 0;
const ok = (t, c, i) => { n++; if (!c) bad++; console.log((c ? '  ok   ' : '  FAIL ') + t + (c || i === undefined ? '' : '   -> ' + JSON.stringify(i).slice(0, 400))); };
const near = (a, b, e) => Math.abs(a - b) <= e;
// ---- a made-up race on a 2 km ring: each car's distance is a function of time
const L = 2000, RAD = L / (2 * Math.PI), W = 120;
const where = (d, lane) => { const a = d / RAD, r = RAD + (lane || 0); return { x: r * Math.sin(a), z: r * Math.cos(a), h: a + Math.PI / 2, dist: d }; };
const meta = (k, x) => Object.assign({ id: 'r1', when: 1000, track: 'test', gp: 'Test GP', laps: 5, L, kind: 'race', cars: Array.from({ length: k }, (_, i) => ({ id: 'C' + i, code: 'C' + i, name: 'Car ' + i, team: 't', me: i === 1 })) }, x || {});
// drive(t) -> [{ d, v, ...flags }]; runs the recorder as the game does, at 120 Hz
function race(k, secs, drive, o) {
  o = o || {}; const r = new R.Recorder(meta(k, o.meta), o.rec); let t = 0;
  for (let i = 0; i <= secs * W; i++) { t = i / W; if (!r.due(t)) continue; const c = drive(t); r.sample(t, c.map(q => Object.assign(where(q.d, q.lane), { v: q.v, comp: 'soft' }, q)), Object.assign({ wet: 0, rc: 'green' }, o.env ? o.env(t) : {})); }
  (o.events || []).forEach(e => r.event(e.k, e.t, e)); return r.finish(Object.assign({}, o.more, o.fin ? {} : {})) ;
}
const fin = (rep, a) => { a.forEach((t, i) => { rep.meta.cars[i].finishTime = t; }); return rep; };

console.log('\nRecording');
{
  const rep = race(3, 60, t => [0, 1, 2].map(i => ({ d: 60 * t - i * 20, v: 60, steer: 0.5, thr: 0.8, brk: 0.2, comp: ['soft', 'wet', 'hard'][i], drs: i === 1, inPit: i === 2, wing: 0.4 })));
  ok('ten snapshots a second', near(rep.meta.frames, 601, 2), rep.meta.frames); ok('20 bytes a car, 4 cars\' worth a row', rep.meta.bytes < rep.meta.frames * (4 * R.CAR_BYTES + 12) + 50, rep.meta.bytes); ok('it checks out', R.problem(rep) === null, R.problem(rep));
  const P = new R.Player(rep), o = {}; P.raw(100, 1, o); const t = P.t[100], w = where(60 * t - 20);
  ok('place to 1 mm, heading to 0.01 degrees, speed to 0.01 m/s', Math.hypot(o.x - w.x, o.z - w.z) < 1e-3 && near(Math.sin(o.h - w.h), 0, 2e-4) && near(o.v, 60, 0.01), o);
  ok('tyres, pedals, wheel, flags all come back', o.comp === 'wet' && o.drs && !o.inPit && !o.ret && near(o.thr, 0.8, 0.04) && near(o.brk, 0.2, 0.04) && near(o.steer, 0.5, 0.01) && near(o.wing, 0.4, 0.04), o);
  ok('the same moment twice is one snapshot', (() => { const r = new R.Recorder(meta(1)); const c = [Object.assign(where(0), { v: 0 })]; return r.sample(0, c, {}) && !r.sample(0, c, {}); })());
  ok('a race of a few moments is not kept', race(1, 1, t => [{ d: t, v: 1 }]) === null);
  ok('reversing is remembered', (() => { const q = race(1, 5, t => [{ d: 100 - t, v: -1 }]), p = new R.Player(q), x = {}; p.raw(20, 0, x); return near(x.v, -1, 0.01); })());
}
console.log('\nA bounded buffer');
{
  const max = 600e3, r = new R.Recorder(meta(22), { hz: 10, maxBytes: max }); let top = 0, slow = 0; const cars = Array.from({ length: 22 }, () => ({}));
  for (let i = 0; i < 2400 * 10; i++) { const t = i / 10; if (!r.due(t)) continue; cars.forEach((c, k) => Object.assign(c, where(60 * t - k * 15), { v: 60, comp: 'soft' })); r.sample(t, cars, {}); top = Math.max(top, r.bytes); }
  const rep = r.finish(), P = new R.Player(rep); ok('40 minutes, never more than the limit and one pass of thinning (' + Math.round(top / 1e3) + ' KB of ' + max / 1e3 + ')', top < max * 1.35 && rep.meta.bytes < max * 1.1, [top, rep.meta.bytes]);
  ok('still from start to finish', P.from === 0 && P.to > 2395, [P.from, P.to]); let gap = 0; for (let i = 1; i < P.n; i++) { gap = Math.max(gap, P.t[i] - P.t[i - 1]); if (!(P.t[i] > P.t[i - 1])) slow++; } ok('in order, no holes (longest ' + gap.toFixed(1) + ' s)', slow === 0 && gap < 6, [slow, gap]); ok('it checks out', R.problem(rep) === null);
}
console.log('\nBetween snapshots');
{
  const d = t => 60 * t + 8 * Math.sin(t * 0.9), v = t => 60 + 7.2 * Math.cos(t * 0.9);
  for (const hz of [10, 5, 2.5]) { const rep = race(1, 40, t => [{ d: d(t), v: v(t) }], { rec: { hz, maxBytes: 1e9 } }), P = new R.Player(rep); let e = 0, eh = 0, jerk = 0, px = null, pv = null;
    for (let t = 1; t < 39; t += 1 / 60) { P.seek(t); const c = P.cars[0], w = where(d(t)); e = Math.max(e, Math.hypot(c.x - w.x, c.z - w.z)); eh = Math.max(eh, Math.abs(Math.sin(c.h - w.h))); if (px) { const s = Math.hypot(c.x - px[0], c.z - px[1]) * 60; if (pv != null) jerk = Math.max(jerk, Math.abs(s - pv)); pv = s; } px = [c.x, c.z]; }
    const lim = { 10: [0.01, 0.002, 0.4], 5: [0.03, 0.002, 0.4], 2.5: [0.2, 0.01, 1] }[hz]; ok(hz + ' a second: never more than ' + (e * 100).toFixed(1) + ' cm off, no jumps in speed', e < lim[0] && eh < lim[1] && jerk < lim[2], [e, eh, jerk]); }
  const rep = race(1, 10, t => [{ d: t < 5 ? 10 * t : 700 + 10 * t, v: 10 }]), P = new R.Player(rep); let mid = false; for (let t = 4.8; t < 5.2; t += 0.005) { P.seek(t); const x = P.cars[0].dist; if (x > 60 && x < 700) mid = true; } ok('moved by the marshals: a cut, not a slide', !mid);
  P.seek(-5); ok('before the start is the start', P.cars[0].dist < 0.1); P.seek(1e9); ok('after the end is the end', near(P.cars[0].dist, 800, 0.1)); P.seek(3); const a = P.cars[0].x; P.seek(8); P.seek(3); ok('the same moment always looks the same, in any order', P.cars[0].x === a);
}
console.log('\nHighlights');
const ev = (rep, t) => R.index(rep).filter(e => !t || e.type === t);
{
  // 1 closes on 0 and goes by at t = 60
  const gain = t => (t < 40 ? -12 : t < 70 ? -12 + (t - 40) * 0.6 : 6), two = t => [{ d: 50 * t, v: 50 }, { d: 50 * t + gain(t), v: 50 }, { d: 50 * t - 200, v: 50 }];
  let e = ev(race(3, 120, two), 'pass'); ok('one real overtake: found once, right cars, right moment, right place', e.length === 1 && e[0].cars.join() === '1,0' && near(e[0].t, 60, 0.3) && e[0].pos === 1 && /C1 takes the lead from C0/.test(e[0].text) && e[0].lap === 2, e);
  ok('jumping to it starts a few seconds before', near(e[0].t - e[0].go, 4, 0.01));
  e = ev(race(3, 120, t => two(t).map((c, i) => (i === 0 && t > 55 && t < 80 ? Object.assign(c, { inPit: true }) : c)))); ok('he was in the pits: not an overtake, but a new leader and why', !e.some(x => x.type === 'pass') && e.some(x => x.type === 'lead' && /C0 is in the pits/.test(x.text)), e);
  e = ev(race(3, 120, t => two(t).map((c, i) => (i === 0 && t > 61 ? Object.assign(c, { inPit: true }) : c))), 'pass'); ok('he was peeling off into the pits: not an overtake', e.length === 0, e);
  e = ev(race(3, 120, t => two(t).map((c, i) => (i === 0 && t > 30 && t < 56 ? Object.assign(c, { inPit: true }) : c))), 'pass'); ok('he had only just rolled out of the pits: not an overtake', e.length === 0, e);
  e = ev(race(3, 120, t => two(t).map((c, i) => (i === 0 && t > 58 ? Object.assign(c, { ret: true, v: 0 }) : c)))); ok('he had retired: not an overtake', !e.some(x => x.type === 'pass') && e.some(x => x.type === 'out'), e);
  e = ev(race(3, 120, two, { env: t => ({ rc: t > 50 && t < 90 ? 'sc' : 'green' }) })); ok('behind the safety car: not an overtake, and the safety car is listed', !e.some(x => x.type === 'pass') && e.filter(x => x.type === 'sc').length === 1 && e.filter(x => x.type === 'green').length === 1, e);
  e = ev(race(3, 120, t => [{ d: 50 * t, v: 50 }, { d: 50 * t + (t > 60 && t < 61.5 ? 1 : -3), v: 50 }, { d: 50 * t - 200, v: 50 }]), 'pass'); ok('ahead for a second and a half, then back: not an overtake', e.length === 0, e);
  e = ev(race(3, 120, t => [{ d: 50 * t, v: 50 }, { d: 50 * t + (t > 50 && t < 80 ? 4 : -4), v: 50 }, { d: 50 * t - 200, v: 50 }]), 'pass'); ok('passed, then passed back: two overtakes', e.length === 2 && e[1].cars.join() === '0,1', e);
  e = ev(race(3, 120, t => two(t).map((c, i) => (i === 0 && t > 58 && t < 59.5 ? Object.assign(c, { off: true }) : c))), 'pass'); ok('he ran wide first: it says so', e.length === 1 && /ran wide/.test(e[0].text), e);
  e = ev(race(3, 60, t => [{ d: 50 * t, v: 50 }, { d: 50 * t + (t > 8 ? 5 : -5), v: 50 }, { d: 50 * t - 90, v: 50 }])); ok('the scramble off the line is one line: the start', !e.some(x => x.type === 'pass') && e.filter(x => x.type === 'start').length === 1 && /P2 to P1/.test(e.find(x => x.type === 'start').text) && e.some(x => x.type === 'lead'), e);
  e = ev(race(2, 120, t => [{ d: 50 * t, v: 50 }, { d: 50 * t - (t > 45 && t < 85 ? (t > 60 && t < 61 ? 10 : 25) : 90), v: 50 }]), 'battle'); ok('40 s nose to tail: one battle, with its length, and it takes you to the closest moment', e.length === 1 && near(e[0].len, 40, 1) && /40 s nose to tail for the lead/.test(e[0].text) && near(e[0].t, 60, 1), e);
  e = ev(race(2, 120, t => [{ d: 50 * t, v: 50 }, { d: 50 * t - (t > 45 && t < 53 ? 25 : 90), v: 50 }]), 'battle'); ok('8 s is not a battle', e.length === 0); e = ev(race(2, 120, t => [{ d: 50 * t, v: 50 }, { d: 50 * t - 45, v: 50 }]), 'battle'); ok('following 0.9 s behind all race is not a battle', e.length === 0);
  e = ev(race(2, 120, t => [{ d: 50 * t, v: 50 }, { d: 50 * t - 300, v: 50, inPit: t > 40 && t < 62, stop: t > 50 && t < 53, comp: t > 53 ? 'hard' : 'soft' }]), 'pit'); ok('a pit stop: once, with the tyres that went on', e.length === 1 && near(e[0].t, 40, 0.3) && /C1 pits from P2: hards/.test(e[0].text), e);
  e = ev(race(2, 120, t => [{ d: 50 * t, v: 50 }, { d: 50 * t - 300, v: 50, inPit: t > 40 && t < 62 }]), 'pit'); ok('no stop: a drive-through', e.length === 1 && /drives through/.test(e[0].text), e);
  e = ev(race(2, 60, t => [{ d: 50 * t, v: 50 }, { d: 50 * t - 300, v: 20, spun: t > 40 && t < 41.5 }]), 'spin'); ok('a spin', e.length === 1 && near(e[0].t, 40, 0.3)); ok('a wobble is not a spin', ev(race(2, 60, t => [{ d: 50 * t, v: 50 }, { d: 50 * t - 300, v: 20, spun: t > 40 && t < 40.15 }]), 'spin').length === 0);
  e = ev(race(3, 60, t => [0, 1, 2].map(i => ({ d: 50 * t - i * 100, v: 50 })), { events: [{ k: 'contact', t: 30, a: 0, b: 1, v: 8 }, { k: 'contact', t: 30.6, a: 1, b: 0, v: 18 }, { k: 'contact', t: 31, a: 1, b: 2, v: 9 }, { k: 'wall', t: 45, a: 2, v: 0.9 }, { k: 'wall', t: 50, a: 1, v: 0.1 }] })); ok('one coming-together reported twice is one event, at its hardest', e.filter(x => x.type === 'contact').length === 2 && /C0 and C1 collide/.test(e.find(x => x.type === 'contact').text), e); ok('a real hit on the wall counts, a scrape does not', e.filter(x => x.type === 'hit').length === 1 && e.find(x => x.type === 'hit').cars[0] === 2);
  const res = [{ id: 'C0', code: 'C0', st: 'run' }, { id: 'C1', code: 'C1', st: 'run', me: true }, { id: 'C2', code: 'C2', st: 'run' }], full = () => race(3, 210, t => [0, 1, 2].map(i => { const d = 50 * t - i * 10 - (i === 2 ? 60 : 0); return { d, v: 50, fin: d >= 5 * L }; }), { more: { results: res } });
  e = ev(fin(full(), [200, 200.2, 201.6])); const ph = e.filter(x => x.type === 'final'); ok('the finish, the podium, and the one that was close (0.200 s)', e.filter(x => x.type === 'finish').length === 1 && e.filter(x => x.type === 'podium').length === 1 && ph.length === 1 && /0\.200 s, for P1/.test(ph[0].text), e.slice(-4));
  e = ev(fin(full(), [null, null, null])); ok('ended early: no finish and no podium made up', !e.some(x => ['finish', 'podium', 'final'].includes(x.type)), e); e = ev(fin(full(), [900, 901, 902])); ok('...nor from projected times', !e.some(x => ['finish', 'podium', 'final'].includes(x.type)));
  const all = R.index(race(6, 180, t => [0, 1, 2, 3, 4, 5].map(i => ({ d: 50 * t - i * 20 + 15 * Math.sin(t / (6 + i)), v: 50 })))); ok('in time order, and only the best are highlights (' + all.filter(x => x.top).length + ' of ' + all.length + ')', all.every((x, i) => !i || x.t >= all[i - 1].t) && all.filter(x => x.top).length <= R.HL.top && all.every(x => x.go >= 0 && x.go <= x.t && R.TYPES[x.type] && x.lap >= 1 && x.lap <= 5));
}
console.log('\nDamaged recordings');
{
  const good = () => race(2, 30, t => [{ d: 50 * t, v: 50 }, { d: 50 * t - 30, v: 50 }]); const t = (n, f) => { const r = good(); f(r); ok(n, typeof R.problem(r) === 'string', R.problem(r)); };
  t('no card', r => { delete r.meta; }); t('no recording', r => { r.chunks = []; }); t('a piece missing', r => { r.chunks[0].f = r.chunks[0].f.slice(0, 50); }); t('time runs backwards', r => { r.chunks[0].t[20] = 0; }); t('nonsense places', r => { r.chunks[0].f[33] = NaN; }); t('no cars', r => { r.meta.cars = []; }); t('from a newer game', r => { r.meta.v = 99; }); ok('nothing at all', typeof R.problem(null) === 'string' && typeof R.problem({}) === 'string' && typeof R.problem('x') === 'string');
}
// ---- a small stand-in for IndexedDB: two stores, real copies, a size limit
function fakeIDB(quota) {
  const db = { cards: new Map(), data: new Map() }, size = () => [...db.data.values()].reduce((a, d) => a + (d.meta ? d.meta.bytes : 0), 0);
  const later = f => setTimeout(f, 0); return { db, open() { const r = {}; later(() => { r.result = { objectStoreNames: { contains: () => false }, createObjectStore() {}, close() {}, transaction(_, mode) { const tx = {}, q = []; let err = null; const st = n => { const rq = v => { const x = { result: v }; return x; };
    return { getAll: () => rq([...db[n].values()].map(x => structuredClone(x))), get: k => rq(structuredClone(db[n].get(k))), put: v => { q.push(() => { if (n === 'data' && quota && size() + v.meta.bytes > quota) { err = Object.assign(new Error('full'), { name: 'QuotaExceededError' }); return; } db[n].set(v.id, structuredClone(v)); }); return rq(); }, delete: k => { q.push(() => db[n].delete(k)); return rq(); } }; };
    tx.objectStore = st; later(() => { const keep = { cards: new Map(db.cards), data: new Map(db.data) }; q.forEach(f => f()); if (err) { db.cards = keep.cards; db.data = keep.data; tx.error = err; tx.onabort && tx.onabort(); } else tx.oncomplete && tx.oncomplete(); }); return tx; } }; r.onupgradeneeded && r.onupgradeneeded(); r.onsuccess && r.onsuccess(); }); return r; } };
}
(async () => {
  console.log('\nSaving');
  const mk = (i, secs) => { const r = race(3, secs || 40, t => [0, 1, 2].map(k => ({ d: 50 * t - k * 20, v: 50 })), { meta: { id: 'r' + i, when: 1000 + i }, more: { results: [{ id: 'C0', name: 'Car 0' }, { id: 'C1', name: 'Car 1', me: true }] } }); return r; };
  const idb = fakeIDB(), A = new R.Store(idb, 'x', { keep: 3, bytes: 1e9 }), one = mk(1); ok('saved', (await A.save(one)).ok);
  const B = new R.Store(idb, 'x', { keep: 3, bytes: 1e9 }), l = await B.list(); ok('still there after a refresh, with its card', l.length === 1 && l[0].id === 'r1' && l[0].pos === 2 && l[0].win === 'Car 0' && l[0].me.code === 'C1', l);
  const g = await B.load('r1'), P = new R.Player(one).seek(17.33), Q = new R.Player(g.replay).seek(17.33); ok('and plays exactly the same', g.replay && P.cars.every((c, i) => c.x === Q.cars[i].x && c.h === Q.cars[i].h) && JSON.stringify(R.index(one)) === JSON.stringify(R.index(g.replay)));
  for (let i = 2; i <= 5; i++) await B.save(mk(i)); ok('the newest three are kept, newest first', (await B.list()).map(x => x.id).join() === 'r5,r4,r3' && idb.db.data.size === 3);
  ok('deleted: card and recording both', (await B.remove('r4')) && (await B.list()).length === 2 && !idb.db.data.has('r4')); ok('opening one that is gone: says so', /no longer/.test((await B.load('r4')).error));
  idb.db.data.get('r3').chunks[0].t[5] = 0; ok('opening a damaged one: says so, others fine', /damaged/.test((await B.load('r3')).error) && !!(await B.load('r5')).replay);
  const size = mk(9).meta.bytes, small = new R.Store(fakeIDB(size * 2.5), 'x', { keep: 10, bytes: 1e9 }); for (let i = 1; i <= 2; i++) await small.save(mk(i)); const s = await small.save(mk(3)); ok('storage full: the oldest makes room', s.ok && s.dropped === 1 && (await small.list()).map(x => x.id).join() === 'r3,r2', s);
  const tiny = await new R.Store(fakeIDB(10), 'x').save(mk(1)); ok('no room at all: says so, nothing thrown', !tiny.ok && tiny.full);
  const limit = new R.Store(fakeIDB(), 'x', { keep: 10, bytes: size * 2.5 }); for (let i = 1; i <= 4; i++) await limit.save(mk(i)); ok('never over its own limit', (await limit.list()).length === 2);
  const none = new R.Store(null); ok('a browser without storage: an empty list, and a plain no', (await none.list()).length === 0 && !(await none.save(mk(1))).ok && !!(await none.load('x')).error && (await none.remove('x')) === false);
  const deny = new R.Store({ open() { throw new Error('SecurityError'); } }); ok('storage forbidden: the same', (await deny.list()).length === 0 && !(await deny.save(mk(1))).ok);
  console.log('\n' + (bad ? bad + ' FAILED of ' + n : 'REPLAY: all ' + n + ' pass')); process.exit(bad ? 1 : 0);
})();
