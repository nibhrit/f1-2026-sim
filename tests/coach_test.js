// Driving Coach unit tests. No browser, no randomness: node tests/coach_test.js
'use strict';
const path = require('path'), fs = require('fs'), vm = require('vm');
const src = fs.readFileSync(path.join(__dirname, '..', 'coach.js'), 'utf8');
const load = () => { const m = { exports: {} }; vm.runInNewContext(src, { module: m, console, btoa, atob, Math, JSON, Float32Array, Uint8Array, DataView, String, Object, Array, isFinite }); return m.exports; };
let fails = 0, n = 0;
const ok = (name, c, info) => { n++; if (!c) fails++; console.log((c ? '  ok   ' : '  FAIL ') + name + (c || info === undefined ? '' : '   -> ' + JSON.stringify(info))); };
const near = (a, b, e) => Math.abs(a - b) <= e;

// --- a fake browser store with a size limit ---
function fakeStore(limit) {
  const m = {}; return { m, writes: 0, getItem: k => (k in m ? m[k] : null), removeItem: k => { delete m[k]; },
    setItem(k, v) { this.writes++; const t = Object.keys(m).reduce((a, q) => a + (q === k ? 0 : m[q].length + q.length), 0); if (limit && t + v.length + k.length > limit) throw new Error('QuotaExceededError'); m[k] = String(v); } };
}
// --- a made-up 3 km circuit: a right, a left, a flat-out kink, a chicane ---
function fakeTrack(len) {
  const L = len || 3000, N = Math.round(L / 1.6), t = { n: N, length: L, dist: new Float64Array(N), curv: new Float64Array(N) };
  for (let i = 0; i < N; i++) t.dist[i] = i * L / N;
  const bend = (a, b, k) => { for (let i = 0; i < N; i++) if (t.dist[i] >= a && t.dist[i] <= b) t.curv[i] = k; };
  bend(600, 680, 0.02); bend(1300, 1400, -0.02); bend(1800, 1850, 0.009); bend(2300, 2340, 0.03); bend(2360, 2400, -0.03);
  return t;
}
const APEX = [640, 1350, 2350];
// --- a simple driver: brake at a point, hold a corner speed, get back on it.
// o.brake/vmin/thr/lat are per corner; same input = same lap, to the bit.
const BASE = { brake: [90, 90, 90], vmin: [30, 28, 25], hold: [25, 25, 45], lat: [4, -4, 3], g: 1, wet: 0, vline: 70 };
function drive(C, track, o, info, hook) {
  o = Object.assign({}, BASE, o); const dt = 1 / (o.hz || 120), L = track.length; let s = 0, v = o.vline, t = 0, thr = 1, brk = 0, sec = [null, null, null], secT = 0, cs = 0;
  while (true) {
    let c = -1, mode = 'go'; for (let i = 0; i < 3; i++) if (s >= APEX[i] - o.brake[i] && s < APEX[i] + o.hold[i]) c = i;
    if (c >= 0) mode = v > o.vmin[c] + 0.2 ? 'brake' : 'hold';
    thr = mode === 'go' ? 1 : 0.3; brk = mode === 'brake' ? 1 : 0; if (mode === 'brake') thr = 0;
    const near = APEX.findIndex(a => Math.abs(s - a) < 120);
    if (hook) hook(C, s, t);
    C.feed(t, s, v, thr, brk, 0.1, near >= 0 ? o.lat[near] : 0, o.g, o.wet, o.flags ? o.flags(s) : 0, o.use);
    v += (mode === 'brake' ? -40 : mode === 'hold' ? 0 : 14 * (1 - v / 90)) * dt; s += v * dt; t += dt;
    const q = s / L < 1 / 3 ? 0 : s / L < 2 / 3 ? 1 : 2; if (q > cs) { sec[cs] = t - secT; secT = t; cs = q; }
    if (s >= L) break;
  }
  sec[2] = t - secT;
  return C.lap(Object.assign({ time: t, sectors: sec, compound: 'soft', team: 'x', aids: '', mode: 'practice', at: 1 }, info || {}));
}
const fresh = (store, len) => { const C = load(), T = fakeTrack(len); C.start(T, 'test', { storage: store || fakeStore() }); return { C, T }; };

console.log('\nCorners');
{
  const { C } = fresh(); const c = C.corners;
  ok('finds the four sections, chicane joined into one', c.length === 4 && c[3].parts.length === 2, c.map(x => x.name));
  ok('knows left from right', c[0].dir === 1 && c[1].dir === -1);
  ok('no official number = named by place, not a made-up number', /^Right-hander at 0\.\d+ km$/.test(c[0].name), c[0].name);
  const T = fakeTrack(); const D = load()._; D.TURN_NO.demo = '600:1 1300:2'; ok('official numbers used when known', D.findCorners(T, 'demo')[1].name === 'Turn 2', D.findCorners(T, 'demo').map(x => x.name));
}

console.log('\nRecorder');
{
  const { C, T } = fresh(); const a = drive(C, T);
  ok('one sample every 5 m, whatever the speed', a.trace.n === 600 && a.trace.v.length === 601);
  ok('last sample carries the official lap time', near(a.trace.t[600], a.time, 1e-4));
  const F = fresh(), b = drive(F.C, F.T, { hz: 60 });
  let e = 0; for (let k = 0; k <= 600; k++) e = Math.max(e, Math.abs(a.trace.v[k] - b.trace.v[k])); ok('half the step rate, same trace (max ' + e.toFixed(2) + ' m/s)', e < 1.5);
  ok('time never runs backwards', a.trace.t.every((x, k) => !k || x >= a.trace.t[k - 1]));
  const v0 = a.trace.v[300], b2 = drive(C, T, { vmin: [20, 20, 20] });
  ok('next lap starts clean, last lap untouched', a.trace.v[300] === v0 && b2.trace.t[0] === 0 && b2.trace !== a.trace);
  ok('same driving, same trace', (() => { const x = fresh(), y = drive(x.C, x.T); return y.time === a.time && y.trace.v.every((q, k) => q === a.trace.v[k]); })());
  for (let i = 0; i < 40; i++) drive(C, T, { vmin: [20 + i % 5, 20, 20] });
  ok('memory is bounded: ' + C.laps.length + ' laps kept, the best among them', C.laps.length === 12 && C.laps.some(l => l === a) && C.history().length === 40);
}

console.log('\nLaps that must not count');
{
  const { C, T } = fresh();
  ok('deleted lap', drive(C, T, {}, { deleted: true }) === null && C.bad[0].why === 'deleted');
  for (const r of ['pit', 'auto', 'neutral', 'limits', 'wreck']) ok(r, drive(C, T, {}, {}, (c, s) => { if (s > 1000 && s < 1010) c.spoil(r); }) === null && C.bad[C.bad.length - 1].why === r);
  ok('slow start off the grid', drive(C, T, { vline: 15 }) === null && C.bad[C.bad.length - 1].why === 'grid');
  C.feed(0, 0, 70, 1, 0, 0, 0, 1, 0, 0); C.feed(1, 5, 70, 1, 0, 0, 0, 1, 0, 0); C.feed(1.1, 900, 70, 1, 0, 0, 0, 1, 0, 0);
  ok('car recovered to another place', C.lapSpoilt === 'moved'); C.lap({ time: 60, sectors: [] });
  C.feed(0, 0, 70, 1, 0, 0, 0, 1, 0, 0); ok('half a lap recorded', C.lap({ time: 60, sectors: [], compound: 'soft' }) === null && C.bad[C.bad.length - 1].why === 'short');
  C.feed(0, 1500, 70, 1, 0, 0, 0, 1, 0, 0); ok('race resumed half-way round', C.lapSpoilt === 'partial'); C.lap({ time: 60, sectors: [] });
  C.feed(0, 0, 0, 0, 0, 0, 0, 1, 0, 0); const nb = C.bad.length; ok('the run from the grid to the line is not a lap at all', C.lap({ outLap: true, time: 0 }) === null && C.bad.length === nb);
  ok('none of them became a reference or history', Object.keys(C.refs()).length === 0 && C.history().length === 0);
  const g = drive(C, T); ok('the next good lap counts', g && g.newBest && g.ref === null && g.result === null);
}

console.log('\nComparison');
{
  const { C, T } = fresh(); const ref = drive(C, T);
  const same = drive(C, T);
  ok('identical laps: nothing to say', same.result.lap.diff === 0 && same.result.top.length === 0 && same.result.good.length === 0 && same.result.zones.every(z => z.loss === 0 && !z.evidence.length));
  const two = o => { const l = drive(C, T, o); return l.result; };
  const sum = r => r.zones.reduce((a, z) => a + z.loss, 0);

  let r = two({ brake: [120, 90, 90] });
  ok('braked 30 m earlier: found within 3 m, at the right corner', r.top[0] && r.top[0].corner.i === 0 && near(r.top[0].brakeDiff, 30, 3) && /earlier than/.test(r.top[0].evidence[0].text), r.top[0] && r.top[0].evidence.map(e => e.text));
  ok('...and only there', r.top.length === 1);
  ok('...advice gives the reference braking point', /^Brake later: about \d+ m before the apex/.test(r.top[0].advice), r.top[0].advice);
  ok('corner losses add up to the measured gap (' + sum(r).toFixed(3) + ' = ' + r.lap.diff.toFixed(3) + ')', near(sum(r), r.lap.diff, 0.002));
  ok('corner losses are marked as estimates', r.zones.every(z => z.estimated === true));
  ok('sector gaps add up too', near(r.sectors.reduce((a, s) => a + s.diff, 0), r.lap.diff, 1e-6));

  { // braking that starts before the corner in front has finished
    const { newTrace, brakePoint } = C._, tr = newTrace(100); for (let k = 38; k < 50; k++) tr.brk[k] = 1;
    ok('braking begun inside the previous corner is found at its start', near(brakePoint(tr, 5, 210, 260, 170), 186, 5), brakePoint(tr, 5, 210, 260, 170));
    ok('...but the previous corner\'s own braking is not ours', brakePoint(tr, 5, 210, 260, 200) === null, brakePoint(tr, 5, 210, 260, 200)); }

  r = two({ vmin: [30, 24, 25] });
  ok('slower mid-corner: found', r.top[0].corner.i === 1 && r.top[0].evidence.some(e => e.kind === 'vmin' && !e.good && near(e.ref - e.cur, 14.4, 1.5)), r.top[0].evidence.map(e => e.text));
  ok('unchanged corners stay quiet', r.zones.filter(z => z.corner.i === 0).every(z => !z.evidence.length));

  r = two({ hold: [25, 60, 45] });
  ok('late on the throttle: found', r.top[0].corner.i === 1 && r.top[0].evidence.some(e => e.kind === 'throttle' && !e.good && near(e.cur - e.ref, 35, 6)), r.top[0].evidence.map(e => e.text));
  ok('...slower exit seen as well', r.top[0].evidence.some(e => e.kind === 'exit' && !e.good));
  ok('...advice is about the throttle', /on the throttle about \d+ m sooner/.test(r.top[0].advice), r.top[0].advice);

  { const { newTrace, measure } = C._, c = C.corners[1], thr = f => { const tr = newTrace(600); for (let k = 0; k <= 600; k++) { tr.v[k] = 30 + Math.abs(k - 270) * 0.1; tr.thr[k] = k < 270 ? 0 : f(k); } return measure(tr, 5, c, 1200, 1700, 700, 1800, 640).power; };
    ok('a stab of throttle that is taken back does not count', thr(k => k < 274 ? 1 : k < 290 ? 0.2 : 1) === 1450, thr(k => k < 274 ? 1 : k < 290 ? 0.2 : 1));
    ok('a brief ease-off in a long exit does not hide an early throttle', thr(k => k > 278 && k < 282 ? 0.5 : 1) === 1350, thr(k => k > 278 && k < 282 ? 0.5 : 1)); }
  r = two({ lat: [1, -4, 3], vmin: [28, 28, 25] });
  ok('wide of the line: found, right way round', r.top[0].evidence.some(e => e.kind === 'line' && !e.good && /3\.0 m wider/.test(e.text)), r.top[0].evidence.map(e => e.text));
  r = two({ lat: [4, -1, 3], vmin: [30, 26, 25] });
  ok('...also in a left-hander', r.top[0].evidence.some(e => e.kind === 'line' && /3\.0 m wider/.test(e.text)), r.top[0].evidence.map(e => e.text));

  r = two({ brake: [120, 130, 125], vmin: [27, 24, 21], hold: [40, 40, 60] });
  ok('never more than three, biggest first', r.top.length === 3 && r.top[0].time >= r.top[1].time && r.top[1].time >= r.top[2].time);
  ok('worst corner and gap are the same both ways round', (() => { const x = C._.compare({ time: ref.time, sectors: ref.sectors, meta: ref.meta, trace: ref.trace }, C.laps[C.laps.length - 1], C.corners, T); return near(x.lap.diff, -r.lap.diff, 1e-9) && near(sum(x), -sum(r), 0.004) && x.top.length === 0; })());

  const quick = drive(C, T, { vmin: [34, 28, 25], hold: [20, 25, 45] }); r = quick.result;
  ok('a gain is praised, not corrected', r.lap.diff < 0 && r.good[0] && r.good[0].corner.i === 0 && r.top.length === 0 && r.good[0].evidence.some(e => /Good improvement/.test(e.text)), r.good.map(z => z.evidence.map(e => e.text)));
  ok('a new best is compared with the OLD best', quick.newBest && quick.ref.time === ref.time);
  ok('...then becomes the reference', drive(C, T).ref.time === quick.time);

  r = two({ brake: [97, 90, 90] }).top; ok('a 3-hundredths loss is not a "finding"', r.every(z => z.net >= C.TH.loss));
}

console.log('\nTraffic, DRS, conditions');
{
  let { C, T } = fresh(); const a = drive(C, T);
  let r = drive(C, T, { vmin: [22, 28, 25], flags: s => s > 560 && s < 700 ? C.FLAG.DISTURB : 0 }).result;
  ok('time lost to contact or a yellow flag is not coached', r.top.length === 0 && r.skipped.length === 1);
  r = drive(C, T, { vmin: [24, 28, 25], flags: s => s > 560 && s < 700 ? C.FLAG.TRAFFIC : 0 }).result;
  ok('a car just ahead is mentioned with the corner', r.top[0].traffic === true);
  const c = C._.compat, m = (o) => ({ meta: Object.assign({}, a.meta, o) });
  ok('same tyre, same grip: like for like', c(m({}), m({})).level === 'like');
  ok('hard vs soft: compared, with the difference allowed for', c(m({ compound: 'hard', grip: 0.965 }), m({})).level === 'adjusted');
  ok('other team, other aids: said so', c(m({ team: 'y', aids: 'abs' }), m({})).notes.length === 2);
  ok('wets vs slicks: refused', c(m({ compound: 'wet', wet: 0.8, grip: 0.7 }), m({})).level === 'none');
  ok('damp vs dry on slicks: refused', c(m({ wet: 0.4, grip: 0.95 }), m({})).level === 'none');
  ok('much less grip: refused', c(m({ grip: 0.85 }), m({})).level === 'none');
  { // (QA, BUILD 152) ageing tyres, driven the same way: a slower corner alone is not a mistake, and no sentence makes nonsense
    const { C, T } = fresh(); drive(C, T); const q = drive(C, T, { g: 0.94, vmin: [28.2, 26.3, 23.5], brake: [91, 91, 91] }).result;
    ok('worn tyres, slower corners, same pedals: no card', q.top.length === 0, q.top.map(z => [z.time, z.gripLoss, z.evidence.map(e => e.text)]));
    ok('...never "braked -1 m later"', q.zones.every(z => z.evidence.every(e => !/ -\d/.test(e.text))), q.zones.map(z => z.evidence.map(e => e.text)));
    const p = drive(C, T, { g: 0.94, vmin: [28.2, 26.3, 23.5], brake: [91, 91, 91], hold: [25, 75, 45] }).result;
    ok('...but a late throttle on the same tyres is still found', p.top[0] && p.top[0].corner.i === 1 && p.top[0].evidence.some(e => e.kind === 'throttle' && !e.good), p.top.map(z => z.evidence.map(e => e.text))); }
  { // (BUILD 153) the car reports how much of the grip is used: that settles whose fault a slow corner is
    const st = fakeStore(), { C, T } = fresh(st); drive(C, T, { use: 0.95 }); const slow = { g: 0.94, vmin: [26.5, 24.5, 23.5], brake: [91, 91, 91] };
    const full = drive(C, T, Object.assign({ use: 0.95 }, slow)).result, less = drive(C, T, Object.assign({ use: 0.85 }, slow)).result;
    ok('worn tyres, all of the grip used: no card', full.top.length === 0 && full.zones.some(z => z.tyres), full.top.map(z => [z.time, z.effort]));
    ok('...same speeds with grip to spare: that is a mistake', less.top.length > 0 && less.top[0].evidence.some(e => e.kind === 'vmin' && !e.good), less.zones.map(z => [z.time, z.effort]));
    const B = fresh(st).C.refs().soft; ok('...and it survives saving', B && Math.abs(B.trace.u[300] - 0.95) < 0.006, B && B.trace.u[300]);
    const d = JSON.parse(st.m['outlap_coach:test']), raw = atob(d.refs.soft.data); let old = ''; for (let i = 0; i < raw.length; i += 12) old += raw.slice(i, i + 11); d.refs.soft.data = btoa(old); st.m['outlap_coach:test'] = JSON.stringify(d);
    const O = fresh(st), o = O.C.refs().soft; ok('a lap saved by an older build still loads', !!o && o.trace.u[300] === 0 && Math.abs(o.time - d.refs.soft.time) < 1e-9); }
  // 6% less grip, driven exactly as 6% less grip allows
  const k = Math.sqrt(0.94);
  r = drive(C, T, { g: 0.94, vmin: BASE.vmin.map(v => v * k), brake: BASE.brake.map((b, i) => b / 0.94) }, { compound: 'hard' }).result;
  ok('slower only because of the tyre: no blame', r.compat.level === 'adjusted' && r.gripLoss > 0.05 && r.zones.every(z => !z.evidence.some(e => !e.good && e.kind === 'vmin')), r.zones.map(z => [z.loss, z.gripLoss, z.evidence.map(e => e.text)]));
  r = drive(C, T, { g: 0.7, wet: 0.8 }, { compound: 'wet' });
  ok('wet lap: lap time shown, no corner advice, own reference kept', r.result.compat.level === 'none' && !r.result.zones.length && r.result.lap.diff === r.time - a.time && Object.keys(C.refs()).length === 3 && r.newBest);
  const g = C.ghostRef({ compound: 'soft', wet: 0 }); ok('ghost: best lap for these conditions', g.time === a.time && C.ghostRef({ compound: 'inter', wet: 0.5 }) === null);
  const o = {}; C.ghostAt(g, 0, o); const s0 = o.s; C.ghostAt(g, g.time / 2, o); const mid = o.s;
  ok('ghost: starts at the line, moves on, ends with the lap', near(s0, 0, 0.01) && mid > 1000 && mid < 2200 && C.ghostAt(g, g.time + 1, o) === false);
  const kk = Math.round(mid / 5); ok('ghost: right place at the right time', near(g.trace.t[kk], g.time / 2, 0.1));
}

console.log('\nSaving');
{
  const st = fakeStore(); st.m.f1sim_records = '{"spain":71.2}'; st.m.f1sim_season = '{"round":4}';
  const A = fresh(st), a = drive(A.C, A.T);
  const B = fresh(st); const r = B.C.refs().soft;
  ok('survives a reload', r && near(r.time, a.time, 1e-9) && B.C.history().length === 1);
  let ev = 0, el = 0, et = 0; for (let k = 0; k <= 600; k++) { ev = Math.max(ev, Math.abs(r.trace.v[k] - a.trace.v[k])); el = Math.max(el, Math.abs(r.trace.lat[k] - a.trace.lat[k])); et = Math.max(et, Math.abs(r.trace.t[k] - a.trace.t[k])); }
  ok('...to 0.01 m/s, 6 cm, 0.1 ms', ev < 0.006 && el < 0.06 && et < 2e-4, [ev, el, et]);
  const again = drive(B.C, B.T); ok('...good enough to compare without false findings', again.result.top.length === 0 && again.result.good.length === 0 && again.result.zones.every(z => !z.evidence.length));
  ok('records and season keys untouched', st.m.f1sim_records === '{"spain":71.2}' && st.m.f1sim_season === '{"round":4}');
  console.log('       one 3 km circuit, one lap: ' + (st.m['outlap_coach:test'].length / 1000).toFixed(1) + ' KB');
  st.m['outlap_coach:test'] = '{"v":1,"refs":{'; let F = fresh(st); ok('cut-off save: dropped, game carries on', Object.keys(F.C.refs()).length === 0 && drive(F.C, F.T));
  const d = JSON.parse(st.m['outlap_coach:test']); d.refs.soft.data = d.refs.soft.data.slice(0, 500) + '!!' + d.refs.soft.data.slice(502); st.m['outlap_coach:test'] = JSON.stringify(d);
  F = fresh(st); ok('damaged lap: skipped, history kept', Object.keys(F.C.refs()).length === 0 && F.C.history().length === 1);
  for (const x of ['null', '5', '"x"', '[]', '{"v":1}', '{"v":1,"len":3000,"n":600,"refs":{"soft":null},"hist":[null,{"t":"a"},{"t":-1}]}']) { st.m['outlap_coach:test'] = x; F = fresh(st); if (Object.keys(F.C.refs()).length || F.C.history().length) ok('junk ' + x, false); }
  ok('junk saves are harmless', !!drive(F.C, F.T));
  st.m['outlap_coach:test'] = '{"v":99,"secret":1}'; F = fresh(st); drive(F.C, F.T); ok('a newer version\'s save is never overwritten', st.m['outlap_coach:test'] === '{"v":99,"secret":1}' && F.C.laps.length === 1);
  const st2 = fakeStore(); let G = fresh(st2); drive(G.C, G.T); G = fresh(st2, 3400); ok('circuit rebuilt: old trace not used, history kept', Object.keys(G.C.refs()).length === 0 && G.C.history().length === 1);
}
{
  const st = fakeStore(60000), T = fakeTrack(); st.m.f1sim_season = 'x'.repeat(20000); const C = load();
  for (let i = 0; i < 8; i++) { C.start(T, 'c' + i, { storage: st }); drive(C, T); }
  const mine = Object.keys(st.m).filter(k => k.startsWith('outlap_coach:'));
  ok('storage full: drops its own oldest circuit, keeps the newest and your season', mine.includes('outlap_coach:c7') && !mine.includes('outlap_coach:c0') && st.m.f1sim_season.length === 20000 && C.saved, mine);
  const no = fakeStore(10); C.start(T, 'z', { storage: no }); const a = drive(C, T), b = drive(C, T, { vmin: [25, 28, 25] });
  ok('no room at all: still works for this session', a && b.result.top.length === 1 && C.saved === false);
  C.start(T, 'z', { storage: null }); ok('storage blocked: still works', !!drive(C, T));
  const big = fakeStore(); for (let i = 0; i < 80; i++) { C.start(T, 'k' + i, { storage: big }); drive(C, T); }
  const tot = Object.keys(big.m).reduce((s, k) => s + big.m[k].length, 0); ok('own limit holds (' + Math.round(tot / 1000) + ' KB of ' + C._.MAX_CHARS / 1000 + ')', tot < C._.MAX_CHARS + 20000);
}
console.log('\n' + (fails ? fails + ' FAILED of ' + n : 'COACH: all ' + n + ' pass')); process.exit(fails ? 1 : 0);
