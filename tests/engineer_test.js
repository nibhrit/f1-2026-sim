// Race Engineer unit tests. No browser, no randomness: node tests/engineer_test.js
'use strict';
const path = require('path'), fs = require('fs'), E = require('../engineer.js');
let fails = 0, n = 0;
const ok = (name, c, info) => { n++; if (!c) fails++; console.log((c ? '  ok   ' : '  FAIL ') + name + (c || info === undefined ? '' : '   -> ' + JSON.stringify(info))); };
// a quiet moment in a 30-lap race: lap 8, P7, fresh-ish mediums, nobody near, dry
const deep = (a, b) => { const o = Object.assign({}, a); for (const k in b) o[k] = b[k] && typeof b[k] === 'object' && !Array.isArray(b[k]) && a && a[k] && typeof a[k] === 'object' ? deep(a[k], b[k]) : b[k]; return o; };
const BASE = { t: 700, dt: 0.5, lap: 8, laps: 30, left: 22, frac: 0.5, dist: 7.5, over: false, pit: false, armed: false, pos: 7, grid: 9, rc: 'green', rcN: 0, rcT: 700, best: 80.5, stops: 0, owes: true,
  ahead: { id: 'RUS', gap: 9, pit: false, stops: 0, grip: 0.97, wetTyre: false }, behind: { id: 'HUL', gap: 9, pit: false, stops: 0, grip: 0.97, wetTyre: false }, mate: { id: 'BOR', pos: 14 }, rival: null, drs: false, drsOn: true,
  tyre: { comp: 'medium', grip: 0.97, life: 0.75, gone: 0.3, temp: 0.75, puncture: false, cliff: 9 }, wx: { wet: 0, now: 0, have: 0, want: 0, rainIn: null, dryIn: null, wetIn: null },
  est: { loss: 22, lossNow: 22, best: 'hard', gain: 30, freshGrip: 0.985, perGrip: 36, cold: 0.8, next: 16, over: 0, rejoin: { pos: 15 } }, planned: 'hard', decide: false, champ: null, ev: null };
const S = o => deep(BASE, o || {});
const said = (steps, adv) => { adv = adv || new E.Advisor(); const out = []; steps.forEach(s => out.push(...adv.tick(s))); return out; };
const ids = a => a.map(m => m.id);
// the same situation held for `secs`
const hold = (o, secs, f) => Array.from({ length: Math.round(secs * 2) }, (_, i) => S(deep(o, Object.assign({ t: 700 + i * 0.5, dist: 7.5 + i * 0.5 / 80 }, f ? f(i) : {}))));

console.log('\nStrategy: box, stay or extend');
{
  const st = o => E.strategy(S(o)), is = (r, act, why, comp) => r.act === act && r.why === why && (!comp || r.comp === comp);
  ok('nothing to do yet: stay out', is(st(), 'stay', 'plan'));
  ok('planned lap reached: box', is(st({ lap: 16, left: 14, tyre: { life: 0.4 } }), 'box', 'plan', 'hard'));
  ok('planned lap, tyres still good: extend', is(st({ lap: 16, left: 14, tyre: { life: 0.7 } }), 'extend', 'tyres'));
  ok('...but not for ever', is(st({ lap: 19, left: 11, tyre: { life: 0.7 } }), 'box', 'plan'));
  ok('planned lap, rain 4 laps away: extend, one stop not two', is(st({ lap: 15, left: 15, wx: { rainIn: 4 } }), 'extend', 'rain'));
  ok('slicks on a wet track: box for inters', is(st({ wx: { want: 1 } }), 'box', 'weather', 'inter')); ok('...very wet: full wets', is(st({ wx: { want: 2 } }), 'box', 'weather', 'wet')); ok('inters on a dry track: box for slicks', is(st({ wx: { have: 1, want: 0 } }), 'box', 'weather', 'hard'));
  ok('last lap: too late to change', st({ lap: 29, left: 1, owes: false, est: { next: null }, wx: { want: 1 } }).act === 'stay');
  ok('worn out, a stop wins 20 s net: box', is(st({ owes: false, est: { next: null, gain: 42 }, tyre: { gone: 0.8, life: 0.25 } }), 'box', 'worn')); ok('worn out, a stop loses 15 s: stay and manage', is(st({ owes: false, left: 6, est: { next: null, gain: 7 }, tyre: { gone: 0.8, life: 0.25 } }), 'stay', 'worn'));
  const c = st({ owes: false, est: { next: null, gain: 24 }, tyre: { gone: 0.8, life: 0.25 } }); ok('worn out, only 2 s in it: called close', c.act === 'box' && c.conf === 'close' && c.err > Math.abs(c.net), c);
  ok('still owe a stop with 3 left: box', is(st({ lap: 27, left: 3, est: { next: null } }), 'box', 'owe')); ok('puncture beats everything', is(st({ tyre: { puncture: true } }), 'box', 'puncture'));
  ok('safety car, stop still owed: box, it\'s cheap', is(st({ rc: 'sc', est: { lossNow: 12 } }), 'box', 'cheap') && Math.abs(st({ rc: 'sc', est: { lossNow: 12 } }).saves - 10) < 1e-9); ok('...on lap 2: too early', is(st({ rc: 'sc', lap: 2, left: 28 }), 'stay', 'early'));
  ok('safety car, no stop needed, tyres fine: stay', is(st({ rc: 'sc', owes: false, est: { next: null, gain: 3, lossNow: 12 } }), 'stay', 'sc')); ok('VSC, tyres shot: box', is(st({ rc: 'vsc', owes: false, est: { next: null, gain: 30, lossNow: 15 } }), 'box', 'cheap'));
  ok('the bigger the numbers, the bigger the doubt', E.errOf(40, 25) > E.errOf(10, 20) && E.errOf(0, 0) === E.CFG.errBase);
  const M = { comps: { soft: { grip: 1.02, wearPerKm: 0.003 }, hard: { grip: 0.985, wearPerKm: 0.0011 } }, floor: 0.9, scale: 1, lapKm: 5, perGrip: 36 };
  ok('fresh tyres win more the longer they run', E.stopGain(M, 'hard', 'soft', 30, 12) > E.stopGain(M, 'hard', 'soft', 30, 5) && E.stopGain(M, 'hard', 'soft', 30, 0) === 0); ok('swapping new for the same new wins about one lap\'s wear', Math.abs(E.stopGain(M, 'hard', 'hard', 0, 5) - 5 * 0.0055 * 36) < 1e-6);
}

console.log('\nEvery message: says it when it\'s true, stays quiet when it isn\'t');
const seen = new Set();
const say = (id, steps, re, quiet, adv) => { const a = said(steps, adv), m = a.find(x => x.id === id); if (m) seen.add(id); ok(id.padEnd(14) + (m ? m.text : ''), !!m && (!re || re.test(m.text)), ids(a)); if (quiet) { const q = said(quiet); ok(id.padEnd(14) + '(not without the reason)', !ids(q).includes(id), ids(q)); } };
ok('a quiet moment: silence', said(hold({}, 60)).length === 0, ids(said(hold({}, 60))));
say('e_puncture', [S({ tyre: { puncture: true } })], /Puncture/, [S({ tyre: { puncture: true }, armed: true })]);
say('e_box', [S({ decide: true, lap: 16, left: 14, tyre: { life: 0.4 } })], /Box this lap for hards.*about P15/, [S({ decide: true })]);
say('e_box_close', [S({ decide: true, owes: false, est: { next: null, gain: 24 }, tyre: { gone: 0.8, life: 0.4 } })], /Close call.*about \d+ s/, [S({ decide: true, owes: false, est: { next: null, gain: 60 }, tyre: { gone: 0.8, life: 0.4 } })]);
say('e_inter', [S({ decide: true, wx: { want: 1, now: 1 } })], /inters. The track is too wet for these/, [S({ decide: true })]);
ok('                 ...or that it\'s about to be', /will be too wet for these by next lap/.test(said([S({ decide: true, wx: { want: 1, now: 0 } })])[0].text));
say('e_wet', [S({ decide: true, wx: { want: 2, wet: 0.8 } })], /full wets/, [S({ decide: true, wx: { want: 1 } })]);
say('e_slick', [S({ decide: true, wx: { have: 1, want: 0, now: 0 } })], /is dry enough/, [S({ decide: true, wx: { have: 1, want: 1 } })]);
say('e_owe', [S({ decide: true, lap: 28, left: 2, est: { next: null } })], /still owe a tyre stop, 2 laps left/, [S({ decide: true, lap: 28, left: 2, owes: false, est: { next: null } })]);
say('box_cheap', hold({ rc: 'sc', rcN: 1, est: { lossNow: 12 } }, 6, i => ({ rcT: i / 2 })), /Safety car: stopping now is about 10 s cheaper/, hold({}, 6));
say('e_stay_sc', hold({ rc: 'vsc', rcN: 1, owes: false, est: { next: null, gain: 2, lossNow: 15 } }, 6, i => ({ rcT: i / 2 })), /VSC: stay out/, hold({ rc: 'other' }, 6));
say('e_stay_worn', [S({ decide: true, owes: false, lap: 25, left: 5, est: { next: null, gain: 6 }, tyre: { gone: 0.8, life: 0.4 } })], /Stay out.*loses about \d+ s/, [S({ decide: true })]);
say('e_extend', [S({ decide: true, lap: 16, left: 14 })], /Extend. Tyres still at 75%/, [S({ decide: true, lap: 12, left: 18 })]);
say('e_extend_rain', [S({ decide: true, lap: 16, left: 14, wx: { rainIn: 5 } })], /rain in about 5 laps/, [S({ decide: true, lap: 16, left: 14 })]);
say('e_window', [S({ lap: 14, left: 16 })], /looks like 16, for hards/, [S({ lap: 13, left: 17 })]);
say('e_change', [S({ lap: 14, left: 16, planned: 'soft', est: { over: 6 } })], /hards look about 6 s quicker than softs/, [S({ lap: 14, left: 16, planned: 'hard', est: { over: 0 } })]);
const UC = { decide: true, lap: 13, left: 17, ahead: { gap: 1.2, grip: 0.92 } };
say('e_undercut', [S(UC)], /Undercut on RUS could work: 1.2 s ahead/, [S(deep(UC, { ahead: { grip: 0.98 } }))]);
say('e_overcut', [S({ ev: { pit: { id: 'RUS', ahead: true } } })], /RUS has boxed. Stay out and push/, [S({ ev: { pit: { id: 'RUS', ahead: true } }, tyre: { life: 0.3 } })]);
say('cover_ahead', [S({ ev: { pit: { id: 'RUS', ahead: true } }, tyre: { life: 0.38, gone: 0.6 } })], /stay with him/); say('cover_behind', [S({ ev: { pit: { id: 'HUL', ahead: false } } })], /cover the undercut/, [S()]);
say('e_deg1', [S({ tyre: { life: 0.5, cliff: 6 } })], /50% left. Good for about 6 more laps\./, [S({ tyre: { life: 0.6 } })]); ok('                 ...or says they\'ll make it', /make the finish/.test(said([S({ left: 4, lap: 26, est: { next: null }, tyre: { life: 0.5, cliff: 6 } })])[0].text));
say('e_deg2', [S({ tyre: { life: 0.25, cliff: 1 } })], /25% left/, [S({ left: 0, lap: 30, frac: 0.9, tyre: { life: 0.25, cliff: 1 } })]);
say('e_hot', hold({ tyre: { temp: 1.02 } }, 7), /overheating, 122°/, hold({ tyre: { temp: 1.02 } }, 3)); ok('                 softs overheat sooner', ids(said(hold({ tyre: { comp: 'soft', temp: 0.95 } }, 7))).includes('e_hot') && !ids(said(hold({ tyre: { temp: 0.95 } }, 7))).includes('e_hot'));
say('e_cold', [S({ rc: 'sc', tyre: { temp: 0.35 } }), S({ t: 701, tyre: { temp: 0.35 } })], /cold, 71°/, [S({ rc: 'sc' }), S({ t: 701 })]);
say('e_rain', [S({ wx: { rainIn: 3 } })], /about 3 laps/, [S({ wx: { rainIn: 6 } })]); say('e_drying', [S({ wx: { have: 1, want: 1, dryIn: 2 } })], /Slicks could be quicker in about 2 laps/, [S({ wx: { have: 1, want: 1 } })]); say('e_heavier', [S({ wx: { have: 1, want: 1, wetIn: 2 } })], /Full wets could be needed/, [S({ wx: { have: 1, want: 1 } })]);
const PASS = (after, o) => [S({ ahead: { id: 'NOR' } })].concat(hold(deep({ pos: 6, ahead: { id: 'VER' }, behind: { id: 'NOR', gap: 0.8 } }, o || {}), after));
say('e_pass', PASS(5), /Good move on NOR. That's P6/, PASS(2)); ok('                 not when he only pitted', !ids(said(PASS(5, { behind: { pit: true } }))).includes('e_pass')); ok('                 not when he takes it straight back', !ids(said(PASS(1).concat(hold({ ahead: { id: 'NOR' } }, 5)))).includes('e_pass'));
const CH = r => Array.from({ length: 170 }, (_, i) => S({ t: 700 + i / 2, dist: 7.5 + i / 160, behind: { gap: 3.4 - r * i / 160 } }));
say('e_chase', CH(0.6), /HUL is \d\.\d s behind and closing, 0\.6 a lap/, CH(0.1));
say('e_attack', hold({ ahead: { gap: 0.8, grip: 0.93 } }, 7), /Attack RUS: 0\.8 s ahead and your tyres are fresher/, hold({ ahead: { gap: 0.8, grip: 0.97 } }, 7)); ok('                 or with DRS', ids(said(hold({ drs: true, ahead: { gap: 0.8 } }, 7))).includes('e_attack'));
say('e_defend', hold({ behind: { gap: 0.7 } }, 7), /HUL is 0\.7 s behind and in DRS range/, hold({ drsOn: false, behind: { gap: 0.7 } }, 7)); say('e_mate', hold({ behind: { id: 'BOR', gap: 0.8 } }, 10), /BOR is your teammate, 0\.8 s behind/, hold({ behind: { gap: 0.8 }, drsOn: false }, 10));
say('e_lap1', [S({ lap: 2, left: 28 })], /P7 after lap one, up 2/, [S({ lap: 3, left: 27 })]); say('e_out', [S({ pit: true }), S({ t: 701, ahead: { gap: 2.1 } })], /Out in P7, RUS 2\.1 s ahead/, [S(), S()]);
const CL = c => [S({ lap: 28, left: 2, owes: false, est: { next: null }, champ: c })]; say('e_champ_up', CL({ was: 4, now: 3 }), /P3 in the championship, up from P4/, CL({ was: 4, now: 4 })); say('e_champ_dn', CL({ was: 4, now: 5 }), /down from P4/); say('e_title', CL({ was: 1, now: 1, title: true }), /World Champion/, CL({ was: 1, now: 1, title: false }));
say('e_best', [S({}), S({ t: 780, best: 80.1 })], /best so far/, [S(), S({ t: 780 })]); say('e_last', [S({ lap: 30, left: 0, frac: 0.1, owes: false, est: { next: null } })], /Last lap. P7/, [S({ lap: 29, left: 1, frac: 0.1, owes: false, est: { next: null } })]);
ok('every message in the catalogue has a test', Object.keys(E.CAT).every(id => seen.has(id)), Object.keys(E.CAT).filter(id => !seen.has(id)));

console.log('\nNo spam');
{
  const a = said(hold({ behind: { gap: 0.7 }, ahead: { gap: 0.8, grip: 0.93 }, tyre: { temp: 1.05, life: 0.5, cliff: 5 } }, 80)); const c = {}; a.forEach(m => { c[m.id] = (c[m.id] || 0) + 1; }); ok('a busy lap, 160 checks: each call once', Object.values(c).every(x => x === 1) && a.length <= 5, c);
  { const ad = new E.Advisor(), at = {}; hold({ behind: { gap: 0.7 }, ahead: { gap: 0.8, grip: 0.93 } }, 80).forEach(s => ad.tick(s).forEach(m => { at[m.id] = s.t; })); ok('attack and defend are at least 40 s apart', at.e_attack && (!at.e_defend || Math.abs(at.e_defend - at.e_attack) >= 40), at); }
  const adv = new E.Advisor(), all = []; for (let lap = 16; lap <= 30; lap++) for (let i = 0; i < 20; i++) all.push(...adv.tick(S({ t: 700 + (lap - 16) * 80 + i, lap, left: 30 - lap, decide: true, est: { next: 16 }, tyre: { life: 0.3, gone: 0.8, cliff: 0 } }))); const b = all.filter(m => /box/.test(m.id)).length; ok('ignored "box" calls: every other lap, five at most (' + b + ')', b >= 3 && b <= 5); ok('...then the deadline call, every lap', all.filter(m => m.id === 'e_owe').length >= 3);
  const x = hold({ behind: { gap: 0.7 }, tyre: { temp: 1.02 } }, 30); ok('same race, same calls, every time', JSON.stringify(said(x)) === JSON.stringify(said(x))); ok('race over: silence', said([S({ over: true, tyre: { puncture: true } })]).length === 0);
  ok('stop already called: no more strategy talk', !said([S({ armed: true, decide: true, lap: 16, left: 14 }), S({ armed: true, ahead: { gap: 1 }, decide: true })]).some(m => m.pri === 2));
}

console.log('\nThe radio: one at a time, most important first');
{
  const R = () => new E.Radio(), T = (id, pri, o) => Object.assign({ id, pri, text: id }, o);
  let r = R(); r.offer(T('a', 5), 0); r.offer(T('b', 2), 0); r.offer(T('sc', 1), 0.1); ok('safety car first, then the pit call, then the pat on the back', [r.next(1, false), r.next(10, false)].map(x => x.id).join() === 'sc,b');
  r = R(); r.offer(T('sc', 1), 0); ok('nobody is cut off, not even for a safety car', r.next(1, true) === null && r.next(1.2, false) === null && r.next(1.4, false).id === 'sc');
  r = R(); r.offer(T('x', 4), 0); r.next(1, false); ok('the same words again: dropped', r.offer(T('x', 4), 20) === false); ok('...allowed later', r.offer(T('x', 4), 60) === true);
  r = R(); r.offer(T('gap', 4, { ttl: 8, text: 'gap 1.2' }), 0); r.offer(T('gap', 4, { ttl: 8, text: 'gap 0.9' }), 1); ok('a newer version replaces the old one', r.q.length === 1 && r.q[0].text === 'gap 0.9'); ok('stale calls are dropped', r.next(12, false) === null && r.q.length === 0);
  r = R(); r.offer(T('p', 2), 0); r.next(0, false); r.offer(T('chat', 4, { ttl: 30 }), 1); ok('chatty calls wait for 14 s of quiet', r.next(10, false) === null && r.next(15, false).id === 'chat'); r.offer(T('red', 1), 15.5); ok('critical ones only wait for the last one to finish', r.next(15.6, false) === null && r.next(16.5, false).id === 'red');
  r = R(); for (let i = 0; i < 20; i++) r.offer(T('m' + i, 4), 0); r.offer(T('vsc', 1), 0); ok('queue is limited, and never pushes out race control', r.q.length === E.CFG.maxQueue && r.q[0].id === 'vsc');
  ok('the game\'s own calls get the right priority', (() => { const q = R(); q.offer({ id: 'b_lunge', say: 'x' }, 0); q.offer({ id: 'sc', say: 'y' }, 0); return q.q[0].id === 'sc' && q.q[0].pri === 1 && q.q[1].ttl === 3; })());
  ok('settings: off lets only race control through', E.allow('off', { pri: 1 }) && !E.allow('off', { pri: 2 }) && E.allow('text', { pri: 5 }) && E.allow('on', { pri: 5 }));
}

console.log('\nThe catalogue');
{
  const C = E.CAT, src = fs.readFileSync(path.join(__dirname, '..', 'tools', 'Make Engineer Voice.command'), 'utf8');
  ok('every call has a priority, a cooldown, a life and words', Object.values(C).every(c => c.pri >= 1 && c.pri <= 5 && (c.cd || c.laps) && c.ttl > 0 && c.say.length && c.say.every(x => x.length < 90)));
  const miss = Object.keys(C).filter(id => !['box_cheap', 'cover_ahead', 'cover_behind'].includes(id)).flatMap(id => C[id].say.map(x => id + '|' + x)).filter(l => !src.includes('\n' + l + '\n')); ok('every new spoken line is in the voice recording script', !miss.length, miss);
  ok('no network, no page, no randomness in the engine', !/fetch\(|XMLHttp|document\.|window\.|Math\.random|Date\.now/.test(fs.readFileSync(path.join(__dirname, '..', 'engineer.js'), 'utf8')));
}
console.log('\n' + (fails ? fails + ' FAILED of ' + n : 'ENGINEER: all ' + n + ' pass')); process.exit(fails ? 1 : 0);
