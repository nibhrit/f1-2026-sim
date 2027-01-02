// racecontrol.js — Race Control (BUILD 111): incidents, mechanical failures
// and the Virtual Safety Car, following the FIA Sporting Regulations:
//   * VSC DEPLOYED — every car slows and must stay ABOVE a minimum time
//     (here: never ahead of a reference "ghost" running ~40% slower than race
//     pace), checked at each light-panel sector; no overtaking except in the
//     pit lane or past a car with an obvious problem
//   * VSC ENDING — 10-15 s later the panels go green and racing resumes
// A car that stops (crash damage, or one of the occasional mechanical
// failures) becomes an incident; Race Control decides between local yellows
// and a VSC. (Safety Car and red flag build on this: BUILD 112 / 113.)
// Every function takes G explicitly — other scripts must not use a bare G.

const RC_LEVELS = { off: 0, realistic: 1, chaos: 3 };
// BUILD 114: each pit wall's character. aggr = how readily it gambles (softs,
// early stops, undercuts, cheap stops under a safety car); the rest prefer
// track position and long stints. Invented tendencies, not real teams' data.
const TEAM_STRAT = {
  redbull: { aggr: 0.75 }, ferrari: { aggr: 0.55 }, mercedes: { aggr: 0.45 }, mclaren: { aggr: 0.65 },
  aston: { aggr: 0.4 }, alpine: { aggr: 0.6 }, williams: { aggr: 0.35 }, audi: { aggr: 0.3 },
  racingbulls: { aggr: 0.7 }, haas: { aggr: 0.5 }, cadillac: { aggr: 0.4 },
};
function teamAggr(team) { const t = TEAM_STRAT[team]; return t ? t.aggr : 0.5; }
const RC_VSC_PACE = 0.70;        // reference ghost speed, share of race pace
const RC_SECTORS = 10;           // light-panel (marshalling) sectors per lap
const RC_FAILS = [
  { id: 'engine', name: 'ENGINE FAILURE' },
  { id: 'hydraulics', name: 'HYDRAULICS FAILURE' },
  { id: 'gearbox', name: 'GEARBOX FAILURE' },
  { id: 'power', name: 'POWER UNIT FAILURE' },
];
// chance of a mechanical failure over a FULL race distance (scaled down for
// shorter races): roughly one AI retirement every race or two at full
// distance, and rare for you — not every race
const RC_FAIL_AI = 0.05, RC_FAIL_PLAYER = 0.03;

function rcLevel(G) {
  const k = G.incidents || 'realistic';
  return RC_LEVELS[k] != null ? RC_LEVELS[k] : 1;
}
function rcNeutral(G) { return !!(G.rc && G.rc.mode !== 'green'); }
// main.js runs inside its own closure: its functions reach race control as
// hooks on G (G.__hooks); the test harness has them in scope directly
let rcG = null;
function rcFn(name) {
  const h = rcG && rcG.__hooks && rcG.__hooks[name];
  if (h) return h;
  try { const f = { stewardMsg: typeof stewardMsg === 'function' ? stewardMsg : null, showBanner: typeof showBanner === 'function' ? showBanner : null,
    radio: typeof radio === 'function' ? radio : null, addPenalty: typeof addPenalty === 'function' ? addPenalty : null,
    armPit: typeof armPit === 'function' ? armPit : null, aiCompoundFor: typeof aiCompoundFor === 'function' ? aiCompoundFor : null }[name];
    return f || null; } catch (e) { return null; }
}
function rcRcMsg(text, kind) { const f = rcFn('stewardMsg'); if (f) f(text, kind || 'limits'); }
function rcBanner(text, secs, col) { const f = rcFn('showBanner'); if (f) f(text, secs, col); }
function rcRadio(text, id) {
  const c = rcFn('call'); if (c && !(rcG.player && rcG.player.retired && id !== 'failure')) { c(id, text, String(text).replace(/—/g, ','), 1); return; }   // (2.2: text and voice as one call, engineer.js)
  const f = rcFn('radio'); if (f) f(text); if (id) rcSay(id, text);
}
// the race engineer, out loud (AUDIO.say via the hook; silent in the harness)
// (BUILD 116: by line id — main.js plays the recorded line, or speaks the text)
function rcSay(id, text) { const f = rcG && rcG.__hooks && rcG.__hooks.say; if (f && rcG.player && !rcG.player.retired) f(id, String(text).replace(/—/g, ',')); }
function rcPick(a) { return a[Math.floor(Math.random() * a.length)]; }
function rcPenalty(car, secs, why) { const f = rcFn('addPenalty'); if (f) f(car, secs, why); }

// a full-grip race-pace speed profile of the circuit, cached on the track: the
// VSC reference runs at RC_VSC_PACE of it
function rcRefProfile(t) {
  if (t._rcProf) return t._rcProf;
  const c = new CarPhysics(t); c.gripBonus = 1;
  const ai = new AIDriver(c, t, { id: 'RC', skill: 0.9, team: 'redbull' });
  ai.buildCornerSpeeds();
  t._rcProf = Float64Array.from(ai.speedProfile(1.0, 0.9, 1.0));
  return t._rcProf;
}
function rcRefSpeed(t, idx) { return Math.max(12, rcRefProfile(t)[idx] * RC_VSC_PACE); }
function rcIdxAt(t, dist) { const L = t.length; return t.idxAtDist(((dist % L) + L) % L); }

// ---- race start: who (if anyone) will have a failure, and where ----
function rcInit(G) {
  rcG = G;
  G.rc = { mode: 'green', t: 0, timer: 0, vscCount: 0, scCount: 0, drsOffUntilLap: 0, incidents: [] };
  for (const c of G.cars) { c.failPlan = null; c.failing = null; c.rcGhost = null; c._rcSeen = !!c.retired; }
  const lvl = rcLevel(G);
  if (G.mode !== 'race' || !lvl || !G.track) return;
  const full = (G.trackDef && G.trackDef.fullLaps) || 60;
  const frac = Math.min(1, (G.raceLaps || 1) / full);
  const L = G.track.length;
  for (const c of G.cars) {
    const p = (c.driver.player ? RC_FAIL_PLAYER : RC_FAIL_AI) * lvl * frac;
    if (Math.random() < p) {
      c.failPlan = { at: (0.08 + 0.87 * Math.random()) * G.raceLaps * L,
                     type: RC_FAILS[Math.floor(Math.random() * RC_FAILS.length)].id };
    }
  }
}
function rcFailName(id) { const f = RC_FAILS.find(x => x.id === id); return f ? f.name : 'MECHANICAL FAILURE'; }

// ---- every step of a race ----
function rcStep(G, dt) {
  rcG = G;
  if (!G.rc || G.mode !== 'race' || !G.raceStarted || !G.track) return;
  const rc = G.rc, t = G.track;
  rc.t += dt;

  // 1. mechanical failures: power fades, the car pulls over and stops
  for (const c of G.cars) {
    if (c.finished || c.retired) continue;
    if (c.failPlan && !c.failing && !c.pitState && c.phys.totalDist >= c.failPlan.at) {
      c.failing = { type: c.failPlan.type, t: 0 }; c.failPlan = null;
      const nm = rcFailName(c.failing.type);
      rcRcMsg(c.driver.id + ' — ' + nm + ', slowing', 'coll');
      if (c.driver.player) {
        rcBanner(nm + ' — PULL OVER', 4, '#ff5c5c');
        rcRadio('We have lost the car. ' + nm.toLowerCase() + '. Pull over safely.', 'failure');
      }
    }
    if (c.failing) {
      const f = c.failing; f.t += dt;
      c.phys.powerCut = Math.min(1, f.t / 2.5);
      if (c.ai && !c.pitState) {
        // pull over to the nearer side of the road
        const lat = t.lateral(c.phys.x, c.phys.z, c.phys.trackIdx);
        c.ai.laneOverride = (Math.sign(lat) || 1) * (t.width / 2 - 1.0);
        c.ai.speedCap = Math.max(0, c.phys.speed - 6 * dt);
      }
      if ((c.phys.speed < 3 && f.t > 2) || f.t > 16) {
        c.phys.dead = true; c.retireReason = rcFailName(f.type);
      }
    }
  }

  // 2. a car that has just stopped for good is an incident; a heavy hit may
  //    leave debris on the road
  for (const c of G.cars) if (c.retired && !c._rcSeen) { c._rcSeen = true; rcIncident(G, c); }
  for (const c of G.cars) {
    const imp = c.phys.lastImpact || 0;
    if (imp > (c._rcImp || 0) + 4) {
      if (imp > 16 && !c.retired && rcLevel(G) && rc.mode === 'green' && Math.random() < 0.3 * rcLevel(G)) rcDebris(G, c);
      c._rcImp = imp;
    }
  }

  // torrential rain: red flag (once), restart behind the safety car
  const wetNow = typeof TRACK_WETNESS !== 'undefined' ? TRACK_WETNESS : 0;
  if (wetNow >= 0.95 && !rc.rainRed && rcLevel(G) && rc.mode !== 'red') {
    rc.rainRed = true;
    if (Math.random() < 0.5 * rcLevel(G)) { rcRedFlag(G, 'TORRENTIAL RAIN'); return; }
  }

  // 3. neutralisation lifecycle
  if (rc.mode === 'vsc') {
    rc.timer -= dt;
    if (rc.timer <= 0) {
      rc.mode = 'vscEnding'; rc.timer = 10 + Math.random() * 5;
      rcBanner('VSC ENDING', 2.5, '#ffd12e'); rcRcMsg('RACE CONTROL: VSC ENDING');
      rcSay('vsc_end', rcPick(['V S C ending. Get ready.', 'V S C ending, be ready to go on green.']));
    }
  } else if (rc.mode === 'vscEnding') {
    rc.timer -= dt;
    if (rc.timer <= 0) rcGreen(G);
  } else if (rc.mode === 'sc' || rc.mode === 'scIn' || rc.mode === 'restart') {
    rcScStep(G, dt);
  }

  // 4. VSC: hold every car behind its reference ghost
  if (rc.mode === 'vsc' || rc.mode === 'vscEnding') rcVscEnforce(G, dt);
  rcHud(G);
}

function rcIncident(G, c) {
  const rc = G.rc, t = G.track, p = c.phys;
  const lat = t.lateral(p.x, p.z, p.trackIdx), hw = t.width / 2;
  const onTrack = Math.abs(lat) < hw + 0.5;
  rc.incidents.push({ id: c.driver.id, lapDist: Math.round(p.lapDist), onTrack, at: +rc.t.toFixed(1), why: c.retireReason || 'damage' });
  if (!rcLevel(G)) return;
  // the last lap: nothing left to neutralise for (the field takes the flag)
  const leader = G.cars.reduce((a, b) => (!b.retired && b.phys.totalDist > (a ? a.phys.totalDist : -1e12)) ? b : a, null);
  if (leader && leader.phys.lap >= G.raceLaps) { rcRcMsg('YELLOW FLAG — ' + c.driver.id + ' stopped'); return; }
  // a car stopped in a safe spot off the road is often only local yellows;
  // one on (or at the edge of) the road needs marshals on track: VSC
  // a second car stopping on the road moments after the first (a multi-car
  // crash), or a big impact with the barriers: red flag
  const recent = rc.incidents.filter(x => rc.t - x.at < 12 && x.onTrack).length;
  const lvl = rcLevel(G);
  if (onTrack && ((recent >= 2 && Math.random() < Math.min(0.6, 0.3 * lvl)) || ((p.lastImpact || 0) > 32 && Math.random() < Math.min(0.3, 0.1 * lvl)))) {
    rcRedFlag(G, recent >= 2 ? 'MULTI-CAR INCIDENT' : 'BARRIER REPAIRS'); return;
  }
  const r = Math.random();
  // a crash (big impact) leaves debris and a wreck: usually a safety car;
  // a car that coasted to a stop can often be cleared under a VSC
  const crash = (p.lastImpact || 0) > 14;
  if (!onTrack) {
    if (crash) { if (r < 0.6) rcDeploySC(G, 70 + Math.random() * 60); else rcDeployVSC(G, 35 + Math.random() * 40); return; }
    if (r < 0.35) { rcRcMsg('YELLOW FLAG — ' + c.driver.id + ' stopped off the track'); return; }
    if (r < 0.85) { rcDeployVSC(G, 28 + Math.random() * 40); return; }
    rcDeploySC(G, 70 + Math.random() * 60);       // a crane job
    return;
  }
  // stopped on (or at the edge of) the road: marshals on track
  if (r < (crash ? 0.15 : 0.35)) rcDeployVSC(G, 45 + Math.random() * 40);
  else rcDeploySC(G, 80 + Math.random() * 70);
}
function rcDebris(G, c) {
  rcRcMsg('RACE CONTROL: DEBRIS ON TRACK after contact involving ' + c.driver.id);
  rcSay('debris', 'Debris on track.');
  G.rc.incidents.push({ id: c.driver.id, lapDist: Math.round(c.phys.lapDist), onTrack: true, at: +G.rc.t.toFixed(1), why: 'debris' });
  if (Math.random() < 0.55) rcDeployVSC(G, 30 + Math.random() * 30);
  else rcDeploySC(G, 60 + Math.random() * 50);
}

function rcDeployVSC(G, dur) {
  rcG = G;
  const rc = G.rc;
  if (rc.mode === 'vsc') { rc.timer = Math.max(rc.timer, dur); return; }
  if (rc.mode === 'sc' || rc.mode === 'scIn' || rc.mode === 'restart') { if (rc.mode !== 'restart') { rc.timer = Math.max(rc.timer, dur); rc.mode = 'sc'; } return; }
  rc.mode = 'vsc'; rc.timer = dur; rc.vscCount++; rc.since = rc.t;
  for (const c of G.cars) c.rcGhost = null;     // (re)started from where each car is
  if (rc.pl && rc.pl.pass) rcOwe(rc.pl.pass, null);
  rc.pl = { warned: 0, sec: null, pass: null, passT: 0 };
  rcBanner('VIRTUAL SAFETY CAR', 3, '#ffd12e');
  rcRcMsg('RACE CONTROL: VSC DEPLOYED');
  rcSay('vsc', rcPick(['Virtual safety car. Virtual safety car. Stay positive on the delta, no overtaking.', 'V S C deployed. Slow down, keep the delta positive.', 'Virtual safety car. Watch your delta.']));
  rcCheapStops(G, 'vsc');
}

function rcGreen(G) {
  rcG = G;
  const rc = G.rc;
  rc.mode0 = rc.mode;
  rc.mode = 'green'; rc.timer = 0;
  for (const c of G.cars) {
    c.rcGhost = null; c.rcUnlap = false; c.rcGo = false; c.rcQueued = false; c.rcPastSC = false; c._rcLap0 = null; c.rcDelta = null; c.rcOwed = null; c.rcJoined = false;
    for (const a of [c.ai, c.autoAi]) if (a) { a.rcCap = null; a.rcNeutral = false; a.rcUnlap = false; a.rcPassOk = null; a.rcRestart = false; a.rcRestartNear = false; }
    c._rcReact = null; c._rcGoAt = null; c._rcHoldV = null;
  }
  G.rc._packV = null;
  rcScRemove(G);
  const lead = Math.max(...G.cars.filter(c => !c.retired).map(c => c.phys.lap));
  rc.drsOffUntilLap = lead + (rc.wasSC ? 2 : 1);  // DRS back 2 laps after an SC restart, 1 after a VSC
  rc.wasSC = false;
  if (rc.mode0 !== 'restart') rcSay('green', rcPick(['Green flag. Push now.', 'Track is clear. Green, green, green.']));
  rcBanner('GREEN FLAG', 2, '#2ecc71'); rcRcMsg('RACE CONTROL: TRACK CLEAR — GREEN FLAG');
}

// the reference: each car's own ghost, started ~2 s up the road from where it
// was when the VSC came out (time to slow down), advancing at reference pace
function rcVscEnforce(G, dt) {
  const rc = G.rc, t = G.track;
  for (const c of G.cars) {
    if (c.finished || c.retired) continue;
    // the AI driving this car (yours too, on autopilot)
    const ai = c.ai || (c.driver.player && G.autopilot ? c.autoAi : null);
    if (c.pitState) { c.rcGhost = null; if (ai) ai.rcCap = null; continue; }   // pit lane: its own limit
    const p = c.phys;
    if (c.rcGhost == null) c.rcGhost = p.totalDist + Math.max(10, p.speed * 2.0);
    const gIdx = rcIdxAt(t, c.rcGhost);
    const vg = rcRefSpeed(t, gIdx);
    c.rcGhost += vg * dt;
    const vMe = rcRefSpeed(t, p.trackIdx);
    const delta = (c.rcGhost - p.totalDist) / Math.max(8, vMe);   // s, + = behind the ghost (legal)
    c.rcDelta = delta;
    if (ai) {
      ai.rcNeutral = true;
      // aim ~0.4 s behind the reference: legal with a margin, no time wasted
      const f = Math.max(0.55, Math.min(1.08, 1 + (delta - 0.4) * 0.35));
      ai.rcCap = c.failing ? 0 : Math.max(vMe * f, c.rcOwed ? rcOwedCap(t, c) : 0);
    }
  }
  rcPlayerChecks(G, dt);
}

// A car you passed under the VSC / safety car is owed the place (BUILD 122):
// it may go straight past you, at its own pace, instead of queueing behind you
// while you crawl to let it by. by = your car (null = settled).
// while it's still behind or alongside you: 6 m/s quicker than you
function rcOwedCap(t, c) {
  const o = c.rcOwed;
  if (!o) return 0;
  return rcRoadGap(t, o, c.phys) > -10 ? o.speed + 6 : 0;
}
function rcOwe(c, by) {
  if (!c) return;
  c.rcOwed = by ? by.phys : null;
  if (c.ai) c.ai.rcPassOk = by ? by.phys : null;
}

// BUILD 141: the leader has gone. Who reacts when: the car right behind
// the leader needs a driver's reaction (~0.3-0.65 s; now and then it reads
// the move and goes with you, now and then it's caught napping), each car after that goes a beat after the one in front
// of it — the accordion you see at a real restart. Quicker drivers react
// quicker. Until its moment a car keeps the speed it was doing.
function rcLeaderGo(G, order) {
  const rc = G.rc;
  rc.went = true; rc.wentAt = rc.t;
  let tPrev = rc.t, first = true;
  for (const c of order) {
    if (c.finished || c.retired || c.pitState) continue;
    if (first) { first = false; c._rcGoAt = rc.t; continue; }   // the leader
    const sk = (c.driver && c.driver.skill) || 0.9;
    const quick = Math.max(0.8, Math.min(1.2, 1.2 - (sk - 0.85) * 2.8));
    let react;
    if (tPrev === rc.t) {                                         // right behind the leader
      const r = Math.random();
      if (r < 0.12) react = 0.12 + Math.random() * 0.08;            // read it: went with the leader
      else {
        react = (0.30 + Math.random() * 0.35) * quick;
        if (r > 0.85) react += 0.3 + Math.random() * 0.4;           // caught napping
      }
    } else react = (0.12 + Math.random() * 0.16) * quick;
    c._rcGoAt = tPrev + react; tPrev = c._rcGoAt;
    c._rcHoldV = c.phys.speed;
  }
}

// You: the minimum time at every light panel, and no overtaking
function rcPlayerChecks(G, dt) {
  const pl = G.player, rc = G.rc, t = G.track;
  if (!pl || pl.finished || pl.retired || pl.pitState || pl.failing) return;
  if (pl.rcGo || (pl.rcUnlap && !pl.rcPastSC)) { for (const c of G.cars) c._rcRel = null; return; }   // free to race / unlapping
  const st = rc.pl || (rc.pl = { warned: 0, sec: null, pass: null, passT: 0 });
  const grace = rc.t - (rc.since || 0) < 6;
  const sec = Math.floor(pl.phys.lapDist / t.length * RC_SECTORS);
  // BUILD 127: the FIA rule, as written — be above the minimum time (a
  // positive delta) at least once in every marshalling sector, until you've
  // reached the queue. It used to judge the instant you crossed each light
  // panel, and penalise again at every panel after the first warning.
  // Now: a whole sector below the delta is an offence; the first is a
  // warning, then 5 s — and another only once you've been back on the right
  // side of the delta and gone under again (a new offence, not the same one).
  const dNow = pl.rcDelta;                         // null = in the queue: no delta to keep
  const okNow = dNow == null || dNow >= -0.15;
  if (st.sec == null || sec !== st.sec) {
    if (st.sec != null && !st.secOK && !grace) {
      if (!st.locked) {
        st.warned++;
        if (st.warned === 1) rcBanner('SLOW DOWN — KEEP THE DELTA POSITIVE', 2.6, '#ff8a85');
        else { rcPenalty(pl, 5, 'exceeding the ' + (rc.mode === 'vsc' || rc.mode === 'vscEnding' ? 'VSC' : 'safety car') + ' minimum time'); st.locked = true; }
      }
    }
    st.secOK = okNow;
  } else if (okNow) st.secOK = true;
  if (st.locked) { st.posT = dNow == null || dNow > 0 ? (st.posT || 0) + dt : 0; if (st.posT > 3) { st.locked = false; st.posT = 0; } }
  st.sec = sec;
  // overtaking: a car that was just ahead of you on the road is now behind,
  // and it wasn't in the pits or slowing with a problem — give it back
  const L = t.length;
  for (const c of G.cars) {
    if (c === pl || c.finished || c.retired) continue;
    const raw = c.phys.totalDist - pl.phys.totalDist;
    const g = ((raw % L) + L + L / 2) % L - L / 2;
    // (with 2 m of hysteresis, so two cars side by side don't flicker
    // "passed / given back / passed" as their noses swap)
    const was = c._rcRel;
    if (was == null || g > 2 || g < -2) c._rcRel = g;
    if (was != null && was > 2 && g < -2 && Math.abs(g) < 30 && !c.pitState && !c.failing && !c.rcUnlap
        && c.phys.speed > 0.5 * rcRefSpeed(t, c.phys.trackIdx) && !c.rcSlow && !st.pass) {
      st.pass = c; st.passT = 10;
      rcOwe(c, pl);
      rcBanner((rc.mode === 'vsc' || rc.mode === 'vscEnding' ? 'VSC' : 'SAFETY CAR') + ' — NO OVERTAKING: GIVE THE PLACE BACK TO ' + c.driver.id, 3, '#ff8a85');
      rcSay('give_back', 'No overtaking! Give the place back to ' + c.driver.id + '.');
    }
  }
  const vscNow = rc.mode === 'vsc' || rc.mode === 'vscEnding';
  // the safety car itself: nobody passes it (unless waved by to unlap)
  if (rc.sc && (rc.mode === 'sc' || rc.mode === 'scIn')) {
    const gSC = rcRoadGap(t, pl.phys, rc.sc.phys);           // + = you're ahead of it
    if (gSC > 4 && gSC < 600 && !st.scPass) {
      st.scPass = true; st.scPassT = 8;
      rcBanner('YOU PASSED THE SAFETY CAR — DROP BACK BEHIND IT', 3, '#ff5c5c');
      rcSay('give_back_sc', 'You passed the safety car! Drop back behind it, now.');
    }
    if (st.scPass) {
      st.scPassT -= dt;
      if (gSC < 0) st.scPass = false;                               // behind it again
      else if (st.scPassT <= 0) { rcPenalty(pl, 10, 'overtaking the safety car'); st.scPass = false; st.scPassDone = (st.scPassDone || 0) + 1; }
    }
  }
  if (st.pass) {
    const raw = st.pass.phys.totalDist - pl.phys.totalDist;
    const g = ((raw % L) + L + L / 2) % L - L / 2;
    st.passT -= dt;
    if (g > 2 || st.pass.retired || st.pass.pitState) { rcOwe(st.pass, null); st.pass = null; }   // given back
    else if (st.passT <= 0) {
      rcPenalty(pl, vscNow ? 5 : 10, vscNow ? 'overtaking under the VSC' : 'overtaking under the safety car');
      rcOwe(st.pass, null); st.pass = null;
    }
  }
}

// a neutralisation makes a stop cheaper (everyone else is slow): the pit wall
// brings in the cars whose window is open or whose tyres are going off
function rcCheapStops(G, kind) {
  rcG = G;
  if (G.mode !== 'race') return;
  const pitsOpen = G.raceLaps > 20;
  for (const c of G.cars) {
    if (!c.ai || c.finished || c.retired || c.pitState || c.pitArmed || c.failing) continue;
    if (c._outLap != null && c.phys.lap - c._outLap < 2) continue;  // just been in (BUILD 141)
    if (/^(inter|wet)$/.test(c.phys.compound)) continue;          // the weather decides those
    const left = G.raceLaps - c.phys.lap;
    if (left < 3) continue;
    const owes = pitsOpen && !c.pitted && !c.usedWet;
    const life = c.phys.tyreLife;
    let want = 0;
    if (owes && c.phys.lap >= (c.pitLap || G.raceLaps) - 6) want = 0.85;
    else if (owes && c.phys.lap >= G.raceLaps * 0.25) want = 0.45;
    else if (life < 0.5) want = 0.6;
    const ag = teamAggr(c.driver.team);
    want = Math.min(0.95, want * (0.7 + 0.6 * ag));
    // the team-mate is already coming in: a cautious pit wall keeps this car
    // out for track position unless its tyres are going
    const mate = G.cars.find(o => o !== c && o.driver.team === c.driver.team);
    if (mate && mate.pitArmed && mate.rcStop === kind && ag < 0.55 && life > 0.4) continue;
    if (!want || Math.random() >= want) continue;
    const acf = rcFn('aiCompoundFor');
    c.pitCompound = acf ? acf(left, owes ? c.phys.compound : null) : 'medium';
    if (c.pitted && c.pitLap2 && !c.pitted2) c.pitted2 = true;
    c.rcStop = kind;
    const ap = rcFn('armPit'); if (ap) ap(c);
  }
  const pl = G.player;
  if (rcFn('call')) return;                       // (2.2: the engineer works out whether it pays, engineer.js)
  if (pl && !pl.finished && !pl.retired && !pl.pitState) {
    const owes = pitsOpen && !pl.pitted && !pl.usedWet;
    if ((owes && pl.phys.lap >= G.raceLaps * 0.25) || pl.phys.tyreLife < 0.5)
      rcRadio((kind === 'vsc' ? 'VSC' : 'Safety car') + ' — a cheap stop if you box this lap.', 'box_cheap');
  }
}

// DRS: off while neutralised and for a lap after
function rcDrsBlocked(G) {
  if (!G.rc) return false;
  if (G.rc.mode !== 'green') return true;
  if (!G.rc.drsOffUntilLap) return false;
  const lead = Math.max(...G.cars.filter(c => !c.retired).map(c => c.phys.lap));
  return lead < G.rc.drsOffUntilLap;
}

// ---- HUD: the light panel + your VSC delta ----
let rcHudKey = null, rcHudEl = null;
// the session is over (finished, left or restarted): no safety car, no panel. (They used to stay: the panel over
// the menus, and the car itself as something the next session's traffic drove round.)
function rcClear(G) {
  if (G.rc && G.rc.sc) rcScRemove(G);
  G.rc = { mode: 'green', t: 0, timer: 0, vscCount: 0, scCount: 0, drsOffUntilLap: 0, incidents: [] };
  const el = typeof document !== 'undefined' && document.getElementById('rc-panel'); if (el) el.style.display = 'none'; rcHudKey = 'off';
}
function rcHud(G) {
  if (typeof document === 'undefined') return;
  // (cheap when nothing changed: this runs every physics step)
  const rc0 = G.rc;
  if ((!rc0 || rc0.mode === 'green' || G.mode !== 'race') && rcHudKey === 'off') return;
  let el = rcHudEl && rcHudEl.isConnected ? rcHudEl : (rcHudEl = document.getElementById('rc-panel'));
  if (!el) {
    el = document.createElement('div');
    el.id = 'rc-panel';
    el.style.cssText = 'position:fixed;top:calc(env(safe-area-inset-top,0px) + 54px);left:50%;transform:translateX(-50%);z-index:30;'
      + 'padding:5px 14px;border-radius:6px;font:700 14px/1.2 system-ui,sans-serif;letter-spacing:2px;display:none;text-align:center;pointer-events:none;';
    document.body.appendChild(el);
  }
  const rc = G.rc, pl = G.player;
  if (!rc || rc.mode === 'green' || G.mode !== 'race') { el.style.display = 'none'; rcHudKey = 'off'; return; }
  const ending = rc.mode === 'vscEnding' || rc.mode === 'scIn';
  if (rc.mode === 'red' || rc.mode === 'redGrid') { if (rcHudKey !== 'red') { el.style.display = 'none'; rcHudKey = 'red'; } return; }
  let txt = { vsc: 'VIRTUAL SAFETY CAR', vscEnding: 'VSC ENDING', sc: 'SAFETY CAR', scIn: 'SAFETY CAR IN THIS LAP', restart: 'RESTART — NO OVERTAKING UNTIL THE LINE' }[rc.mode] || rc.mode.toUpperCase();
  if (rc.mode === 'restart' && pl && pl.rcGo) { if (rcHudKey !== 'go') { el.style.display = 'none'; rcHudKey = 'go'; } return; }
  if (pl && pl.rcUnlap && !pl.rcPastSC) txt += '<div style="font-size:12px;letter-spacing:1px;margin-top:2px;color:#5dff9b">UNLAP: OVERTAKE THE SAFETY CAR</div>';
  else if (pl && (rc.mode === 'sc' || rc.mode === 'scIn') && pl.rcQueued && pl.rcGap < 1e8) txt += '<div style="font-size:12px;letter-spacing:1px;margin-top:2px;color:#cdd8f0">GAP AHEAD ' + Math.round(pl.rcGap) + ' m</div>';
  if (pl && !pl.pitState && pl.rcDelta != null && !pl.retired && !pl.finished) {
    const d = pl.rcDelta;
    // (BUILD 127: what the delta asks of you — stay positive until you reach the queue)
    txt += '<div style="font-size:12px;letter-spacing:1px;margin-top:2px;color:' + (d >= 0 ? '#5dff9b' : '#ff6b6b') + '">'
      + (d >= 0 ? ((rc.mode === 'sc' || rc.mode === 'scIn') ? 'CATCH THE QUEUE · ' : '') : 'SLOW DOWN · ') + 'DELTA ' + (d >= 0 ? '+' : '') + d.toFixed(1) + '</div>';
  }
  const key = txt + ending;
  if (key === rcHudKey) return;
  rcHudKey = key;
  el.style.background = ending ? '#2a2a10' : '#3b3200';
  el.style.color = '#ffd12e';
  el.style.border = '2px solid #ffd12e';
  el.style.display = 'block';
  el.innerHTML = txt;
}

// ---- save / resume ----
function rcSnapshot(G) {
  const rc = G.rc;
  if (!rc) return null;
  return { mode: rc.mode, timer: rc.timer, t: rc.t, vscCount: rc.vscCount, scCount: rc.scCount || 0,
           drsOffUntilLap: rc.drsOffUntilLap || 0, since: rc.since || 0, incidents: rc.incidents.slice(-20),
           wasSC: !!rc.wasSC, scLaps: rc.scLaps || 0, unlapMsg: !!rc.unlapMsg, unlapDone: !!rc.unlapDone, goAt: rc.goAt != null ? rc.goAt : null,
           sc: rc.sc ? { d: rc.sc.phys.totalDist } : null,
           redOrder: rc.redOrder || null, redWhy: rc.redWhy || null, redRolling: !!rc.redRolling, redCount: rc.redCount || 0, rainRed: !!rc.rainRed };
}
function rcCarSnapshot(c) {
  return { failPlan: c.failPlan || null, failing: c.failing || null, rcGhost: c.rcGhost != null ? c.rcGhost : null, rcSeen: !!c._rcSeen, retireReason: c.retireReason || null,
           rcUnlap: !!c.rcUnlap, rcPastSC: !!c.rcPastSC };
}
function rcRestore(G, snap, carsSnap) {
  rcG = G;
  G.rc = { mode: 'green', t: 0, timer: 0, vscCount: 0, scCount: 0, drsOffUntilLap: 0, incidents: [] };
  if (snap) Object.assign(G.rc, snap, { incidents: (snap.incidents || []).slice(), sc: null });
  if (snap && snap.sc && (snap.mode === 'sc' || snap.mode === 'scIn')) rcScSpawn(G, snap.sc.d);
  if (G.rc.mode === 'restart') rcGreen(G);              // (a restart in progress resumes as green)
  if (G.rc.mode === 'redGrid') { G.rc.mode = 'red'; G.rc.redT = 0; }   // back to the red-flag screen
  if (G.rc.mode === 'red') G.rc.redT = 0;
  if (carsSnap) for (const c of G.cars) {
    const s = carsSnap[c.driver.id];
    if (!s) { c._rcSeen = !!c.retired; continue; }
    c.failPlan = s.failPlan; c.failing = s.failing; c.rcGhost = s.rcGhost; c._rcSeen = s.rcSeen || !!c.retired; c.retireReason = s.retireReason;
    c.rcUnlap = !!s.rcUnlap; c.rcPastSC = !!s.rcPastSC;
  }
}


// ===================== SAFETY CAR (BUILD 112) =====================
// SAFETY CAR DEPLOYED -> the safety car picks up the leader and the field
// queues behind it (no overtaking; cars still catching the queue must stay
// above the minimum time). Pit lane open. Once the incident is cleared:
// LAPPED CARS MAY NOW OVERTAKE (they pass the queue and the safety car and
// rejoin at the back), then SAFETY CAR IN THIS LAP: it pulls into the pit
// lane at the end of the lap, the leader controls the pace and nobody may
// overtake until they cross the control line. DRS back two laps later.
const RC_SC_PACE = 0.60;          // safety car speed, share of race pace
// BUILD 115: the pack must actually form. Cars catching the queue run to a
// much quicker delta than the safety car (which crawls until they're all
// there), so a 40 s field closes up in about a lap instead of never.
const RC_SC_WAIT = 0.46;          // safety car while the field is still catching up
const RC_SC_CATCH = 0.86;         // catching cars' reference pace (the SC delta)
const RC_SC_GAP = 11;             // queue spacing, m

function rcRunning(G) { return G.cars.filter(c => !c.finished && !c.retired && !c.pitState && !c.failing); }
function rcRoadGap(t, a, b) {     // metres a is ahead of b along the road (-L/2..L/2)
  const L = t.length, raw = a.totalDist - b.totalDist;
  return ((raw % L) + L + L / 2) % L - L / 2;
}

function rcDeploySC(G, dur) {
  rcG = G;
  const rc = G.rc, t = G.track;
  if (rc.mode === 'sc' || rc.mode === 'scIn') { rc.timer = Math.max(rc.timer, dur); rc.mode = 'sc'; return; }
  if (rc.mode === 'restart') return;      // let this restart happen
  rc.mode = 'sc'; rc.timer = dur; rc.scCount = (rc.scCount || 0) + 1; rc.since = rc.t; rc.wasSC = true;
  rc.scLaps = 0; rc.unlapDone = false; rc.unlapMsg = false; rc.scInT = 0;
  rc.bunched = false; rc.bunchMsg = false; rc.lightsOut = false; rc.went = false; rc.goAt = null; rc.goDist = null; rc.hang = null; rc._packV = null;
  for (const c of G.cars) { c.rcGhost = null; c.rcUnlap = false; c.rcGo = false; c.rcQueued = false; c.rcJoined = false; }
  if (rc.pl && rc.pl.pass) rcOwe(rc.pl.pass, null);
  rc.pl = { warned: 0, sec: null, pass: null, passT: 0 };
  // the safety car comes out ahead of the leader
  const run = rcRunning(G);
  const lead = run.reduce((a, b) => (!a || b.phys.totalDist > a.phys.totalDist) ? b : a, null);
  rcScSpawn(G, lead ? lead.phys.totalDist + 260 : 0);
  rcBanner('SAFETY CAR DEPLOYED', 3.2, '#ffd12e');
  rcRcMsg('RACE CONTROL: SAFETY CAR DEPLOYED');
  rcSay('sc', rcPick(['Safety car. Safety car. Slow down, catch the queue on the delta. No overtaking.', 'Safety car deployed. Keep the delta positive and close up to the pack.', 'Safety car is out. Bring it back to the queue, no overtaking.']));
  rcCheapStops(G, 'sc');
}

function rcScSpawn(G, dist) {
  const rc = G.rc, t = G.track, L = t.length;
  const ld = ((dist % L) + L) % L, k = t.idxAtDist(ld);
  const ph = new CarPhysics(t);
  const rl = t._raceLine ? t._raceLine[k] : 0, pos = t.posAt(k, rl);
  ph.placeAt(pos.x, pos.z, Math.atan2(t.tx[k], t.tz[k]));
  ph.totalDist = dist; ph.lapDist = ld; ph.speed = rcRefSpeed(t, k) / RC_VSC_PACE * RC_SC_PACE;
  ph.gripBonus = 1; ph.isSC = true; ph.setTyre('medium'); ph.tyreTemp = 0.8;
  const ai = new AIDriver(ph, t, { id: 'SC', skill: 0.9, team: 'redbull' });
  ai.buildCornerSpeeds(); ai.laneBlend = 1;
  if (typeof aiSkillFromLevel === 'function') ai.setSkill(aiSkillFromLevel(0.7));
  rc.sc = { phys: ph, ai, mesh: null, lap0: Math.floor(dist / L) };
  const scene = G.__scene, g = scene ? rcScMesh() : null;
  if (g) { scene.add(g); rc.sc.mesh = g; rc.sc.bar = g.userData.bar; }
}
// what the safety car looks like (also used by the replay)
function rcScMesh() {
  if (typeof THREE === 'undefined' || !THREE.Group) return null;
  try {
    const g = new THREE.Group();
    const body = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.9, 4.6), new THREE.MeshLambertMaterial({ color: VIS.lin(0x2a2e36) }));
    body.position.y = 0.55; g.add(body);
    const roof = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.5, 2.2), new THREE.MeshLambertMaterial({ color: VIS.lin(0x1b1e24) }));
    roof.position.set(0, 1.2, -0.3); g.add(roof);
    const bar = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.14, 0.3), new THREE.MeshBasicMaterial({ color: VIS.lin(0xffb000) }));
    bar.position.set(0, 1.52, -0.3); g.add(bar);
    g.userData.bar = bar; return g;
  } catch (e) { return null; }
}
function rcScRemove(G) {
  const rc = G.rc;
  if (rc && rc.sc) {
    if (rc.sc.mesh && G.__scene) { try { G.__scene.remove(rc.sc.mesh); } catch (e) {} }
    rc.sc = null;
  }
}

function rcScStep(G, dt) {
  const rc = G.rc, t = G.track, L = t.length;
  const run = rcRunning(G);
  const lead = run.reduce((a, b) => (!a || b.phys.totalDist > a.phys.totalDist) ? b : a, null);
  const sc = rc.sc;

  // ---- the safety car itself ----
  if (sc) {
    const ph = sc.phys;
    // crawls until the field has bunched up behind it; lights out on its
    // last lap -> it pulls away to the pit lane while the leader hangs back
    const vSC = rcRefSpeed(t, ph.trackIdx) / RC_VSC_PACE * (rc.lightsOut ? 0.92 : rc.bunched ? RC_SC_PACE : RC_SC_WAIT);
    // waits for the leader if it has got away, never runs away from it
    let cap = vSC;
    if (lead && !rc.lightsOut) { const gap = rcRoadGap(t, ph, lead.phys); if (gap > 120) cap = Math.min(cap, Math.max(10, lead.phys.speed - 3)); }
    sc.ai.rcCap = cap;
    const inp = sc.ai.compute(dt, [ph]);
    ph.step(dt, inp);
    if (sc.mesh) {
      const y = (t.surfaceY ? t.surfaceY(ph.x, ph.z, ph.trackIdx) : 0) + 0.05;
      sc.mesh.position.set(ph.x, y, ph.z); sc.mesh.rotation.y = ph.heading;
      if (sc.bar && sc.bar.material) sc.bar.material.color.setHex(rc.mode === 'sc' && ((rc.t * 3) | 0) % 2 ? 0xffb000 : (rc.mode === 'sc' ? 0x6b4a00 : 0x222222));
    }
    rc.scLaps = Math.floor(ph.totalDist / L) - sc.lap0;
  }

  // ---- incident cleared: unlap, then "safety car in this lap" ----
  if (rc.mode === 'sc') {
    rc.timer -= dt;
    // everyone has caught up: lapped cars may now overtake (once)
    if (!rc.unlapMsg && lead && (rc.bunched || rc.timer < -60)) {
      const lapped = run.filter(c => c !== lead && lead.phys.totalDist - c.phys.totalDist > L - 150);
      rc.unlapMsg = true;
      if (lapped.length) {
        for (const c of lapped) c.rcUnlap = true;
        rcBanner('LAPPED CARS MAY NOW OVERTAKE', 3, '#ffd12e'); rcRcMsg('RACE CONTROL: LAPPED CARS MAY NOW OVERTAKE');
        if (G.player && G.player.rcUnlap) rcRadio('You are a lap down — you may overtake the safety car and unlap yourself.', 'unlap');
      } else rc.unlapDone = true;
    }
    if (rc.unlapMsg && !rc.unlapDone) {
      // done once every unlapping car is past the safety car
      rc.unlapDone = !G.cars.some(c => c.rcUnlap && !c.rcPastSC && !c.retired && !c.finished);
    }
    // called early enough in the lap that the leader has room to play with
    const gE = typeof pitLaneGeom === 'function' ? pitLaneGeom(t) : null;
    const toE = sc ? (((gE ? gE.entryStart : L - 300) - sc.phys.lapDist) % L + L) % L : L;
    if (rc.timer <= 0 && rc.unlapDone && (rc.bunched || rc.timer < -120) && toE > 0.45 * L) {
      rc.mode = 'scIn'; rc.scInT = 0;
      rcSay('sc_in', rcPick(['Safety car in this lap. Safety car in this lap.', 'Safety car is coming in this lap. Get ready for the restart.']));
      rcBanner('SAFETY CAR IN THIS LAP', 3, '#ffd12e'); rcRcMsg('RACE CONTROL: SAFETY CAR IN THIS LAP');
    }
  }
  if (rc.mode === 'scIn' && sc) {
    // into the pit lane at the end of the lap
    const g = typeof pitLaneGeom === 'function' ? pitLaneGeom(t) : null;
    const entry = g ? g.entryStart : L - 300;
    const ld = sc.phys.lapDist, prev = sc._ld != null ? sc._ld : ld;
    sc._ld = ld;
    rc.scInT += dt;
    const crossed = (prev < entry && ld >= entry) || (prev > ld && (entry > prev || entry <= ld));
    // lights out: some way before the pit entry (never the same place twice)
    // the safety car goes, the leader backs the pack up and picks its moment
    if (!rc.lightsOut) {
      if (rc.hang == null) rc.hang = 500 + Math.random() * Math.min(1300, L * 0.3);
      const toEntry = ((entry - ld) % L + L) % L;
      if (toEntry < rc.hang && rc.scInT > 2) {
        rc.lightsOut = true;
        // how slowly the leader backs the pack up, and where it goes: anywhere
        // from well before the last corners to right on the line
        rc.hangPace = 0.36 + Math.random() * 0.2;
        rc.goDist = 25 + Math.pow(Math.random(), 1.4) * Math.min(1100, L * 0.24);
        const ltd = lead ? lead.phys.totalDist : sc.phys.totalDist;
        rc.goAt = (Math.floor((ltd + toEntry + 1) / L) + 1) * L - rc.goDist;
        if (lead && lead === G.player) rcSay('sc_lights_you', 'Safety car lights are out. You control the restart, your call.');
        else rcSay('sc_lights', rcPick(['Lights are out on the safety car. Leader controls the pace, stay sharp.', 'Safety car lights out. Watch the leader, be ready.']));
      }
    }
    // (BUILD 135: watchdog — if the safety car hasn't made the pit entry a
    // full slow lap after "in this lap" (held up behind a stranded car, say),
    // it pulls off anyway; the race used to stay neutralised for good)
    if (rc.scInT > 3 && (crossed || rc.scInT > 240)) {
      rcScRemove(G);
      rc.mode = 'restart'; rc.timer = 0;
      if (rc.goAt == null) { rc.goDist = 25 + Math.random() * 150; rc.goAt = (Math.floor((lead ? lead.phys.totalDist : 0) / L) + 1) * L - rc.goDist; rc.hangPace = 0.45; rc.lightsOut = true; }
      // you lead: the restart is yours. (BUILD 141: the field used to be
      // released the moment the safety car pulled in, so it was already flat
      // out on your gearbox whenever you went. Now nobody goes until you do —
      // see rcLeaderGo — and they react like drivers, not all at once.)
      rc._packV = lead ? lead.phys.speed : 0; rc._plLead = !!(lead && lead === G.player && !G.autopilot);
    }
  }

  // ---- a car crawling or stopped in the queue (a problem, or you parking it)
  //      is not a car to queue behind: the cars behind go round it (BUILD 117)
  for (const c of run) {
    const vQ = rcRefSpeed(t, c.phys.trackIdx) / RC_VSC_PACE * RC_SC_WAIT;
    const slowNow = c.phys.speed < Math.max(5, 0.45 * vQ) && !(rc.lightsOut && c === lead);
    c.rcSlowT = slowNow ? (c.rcSlowT || 0) + dt : 0;
    c.rcSlow = c.rcSlowT > 1.2;
  }

  // ---- every car ----
  const order = run.slice().sort((a, b) => b.phys.totalDist - a.phys.totalDist);
  for (const c of G.cars) {
    if (c.finished || c.retired) continue;
    const ai = c.ai || (c.driver.player && G.autopilot ? c.autoAi : null);
    if (c.pitState) { c.rcGhost = null; c.rcJoined = false; if (ai) ai.rcCap = null; continue; }   // (out of the pits: catch the queue again, on the delta)
    const p = c.phys;
    // restart: released at the control line
    if (rc.mode === 'restart') {
      if (!c.rcGo) {
        const lineCrossed = c._rcLap0 != null && p.lap > c._rcLap0;
        if (c._rcLap0 == null) c._rcLap0 = p.lap;
        if (lineCrossed) c.rcGo = true;
        // (BUILD 141) a leader who never put the hammer down: the race goes
        // green as it crosses the line, and the field reacts from there
        if (lineCrossed && !rc.went && c === order[0]) rcLeaderGo(G, order);
      }
      if (c.rcGo) { if (ai) { ai.rcCap = null; ai.rcNeutral = false; ai.rcRestart = false; ai.rcRestartNear = false; } continue; }
    }
    // the car (or safety car) ahead of us on the road
    let ah = null, gap = 1e9;
    const objs = run.filter(x => !x.rcSlow && x.phys !== c.rcOwed).map(x => x.phys); if (sc) objs.push(sc.phys);
    for (const o of objs) {
      if (o === p) continue;
      const g = rcRoadGap(t, o, p);
      if (g > 0 && g < gap) { gap = g; ah = o; }
    }
    const vRef = rcRefSpeed(t, p.trackIdx);
    let cap;
    if (c.rcUnlap && !c.rcPastSC) {
      // unlapping: past the queue and the safety car at a brisk pace
      cap = vRef / RC_VSC_PACE * 0.82;
      if (sc && rcRoadGap(t, p, sc.phys) > 40) c.rcPastSC = true;
      if (ai) { ai.rcNeutral = false; ai.rcUnlap = true; }
    } else if (rc.lightsOut && c === order[0] && (rc.mode === 'restart' || rc.mode === 'scIn')) {
      // the leader after lights out: hangs back from the safety car, backs the
      // pack up at its own pace, then goes where it chooses (once the safety
      // car is in the pit lane)
      // the pace the leader is backing the pack up at (a slow average — a
      // launch shows up as a clear jump above it)
      rc._packV = rc._packV == null ? p.speed : rc._packV + (p.speed - rc._packV) * Math.min(1, dt / 2.0);
      const youLead = c.driver.player && !G.autopilot;
      if (!rc.went && rc.mode === 'restart' && youLead) {
        // you go when you floor it and pull clearly away from that pace
        if (p.speed > rc._packV + 3.5 && (p.throttle || 0) > 0.6) rcLeaderGo(G, order);
      } else if (!rc.went && rc.mode === 'restart' && rc.goAt != null && p.totalDist >= rc.goAt) {
        rcLeaderGo(G, order);
        rcBanner('RESTART — GREEN AT THE LINE', 2, '#2ecc71');
        rcSay('restart_go', rcPick(['Leader is going. Go, go, go! No overtaking before the line.', 'He has gone! Full power, pass after the line.']));
      }
      cap = rc.went ? null : vRef / RC_VSC_PACE * (rc.hangPace || 0.45) * (0.95 + 0.1 * Math.sin(rc.t * 0.5));
      if (!rc.went && sc && ah === sc.phys && gap < 45) cap = Math.min(cap, Math.max(0, ah.speed + 0.35 * (gap - 30)));
      c.rcQueued = true; c.rcGhost = null; c.rcDelta = null;
      if (ai) { ai.rcNeutral = true; ai.rcUnlap = false; }
    } else if (rc.mode === 'restart' && rc.went && rc.t < (c._rcGoAt != null ? c._rcGoAt : (rc.wentAt || 0) + 0.3)) {
      // BUILD 141: the leader has gone but this driver hasn't reacted yet —
      // still at the pace it was doing (never into the car ahead)
      c.rcQueued = true; c.rcGhost = null; c.rcDelta = null;
      const vA = ah ? ah.speed : vRef, want = RC_SC_GAP + 0.3 * p.speed;
      cap = Math.min(c._rcHoldV != null ? c._rcHoldV : p.speed, Math.max(0, vA + 0.4 * (gap - want)));
      if (ai) { ai.rcNeutral = true; ai.rcUnlap = false; ai.rcRestart = false; }
    } else if (rc.mode === 'restart' && rc.went) {
      // BUILD 122: the leader has gone, so everyone goes. Flat out from a
      // fraction of a second after the leader (a driver's reaction), tucked up
      // in the tow of the car ahead; still no passing before the line, but in
      // the last couple of hundred metres the AI picks its side for the move
      // it will make as it crosses it.
      cap = null;
      c.rcQueued = true; c.rcGhost = null; c.rcDelta = null;
      if (ai) {
        ai.rcNeutral = true; ai.rcUnlap = false; ai.rcRestart = true;
        const toLine = t.length - p.lapDist;
        ai.rcRestartNear = toLine < 220;
      }
    } else if (gap > 60 && rc.mode !== 'restart' && !rc.lightsOut && !c.rcJoined) {
      // still catching the queue: stay above the minimum time
      // (BUILD 127: only until you've reached it — a car that's joined the
      // queue and dropped back, or had the car ahead peel into the pits, used
      // to be put back on a fresh delta with a 2 s buffer and penalised for
      // closing up again)
      if (c.rcGhost == null) c.rcGhost = p.totalDist + Math.max(10, p.speed * 2.0);
      const kC = RC_SC_CATCH / RC_VSC_PACE;
      const vg = rcRefSpeed(t, rcIdxAt(t, c.rcGhost)) * kC;
      c.rcGhost += vg * dt;
      c.rcDelta = (c.rcGhost - p.totalDist) / Math.max(8, vRef * kC);
      cap = vRef * kC * Math.max(0.55, Math.min(1.08, 1 + (c.rcDelta - 0.4) * 0.35));
      c.rcQueued = false;
      if (ai) { ai.rcNeutral = true; ai.rcUnlap = false; }
    } else {
      // in the queue: hold station ~20 m behind the car ahead
      c.rcQueued = true; c.rcGhost = null; c.rcDelta = null;
      if (gap <= 60) c.rcJoined = true;
      const vA = ah ? ah.speed : vRef;
      const want = RC_SC_GAP + 0.3 * p.speed;      // ~1.5-2 car lengths in the slow stuff, more at speed
      cap = Math.max(0, Math.min(vA + 8, vA + 0.4 * (gap - want)));
      // (BUILD 141) while the leader is backing the pack up, the queue keeps
      // to the pace it has been setting — it doesn't jump on every twitch of
      // the throttle ahead, so a leader who goes can actually catch it out
      if (rc.lightsOut && !rc.went && (rc.mode === 'restart' || rc.mode === 'scIn') && rc._packV != null)
        cap = Math.min(cap, rc._packV + 2.5);
      c.rcTight = gap < want + 14;
      if (c.rcPastSC) { c.rcUnlap = false; }
      if (ai) { ai.rcNeutral = true; ai.rcUnlap = false; }
    }
    // owed a place: a brisk pass, not a crawl past at queue pace
    if (c.rcOwed && cap != null) cap = Math.max(cap, rcOwedCap(t, c));
    if (ai) ai.rcCap = c.failing ? 0 : cap;
    c.rcGap = gap;
  }
  // bunched: every car on the road has reached the queue
  if (rc.mode === 'sc') {
    // (re-checked all the time: cars rejoining from the pits have to catch up too)
    // (cars a lap down — or as good as: on the road just ahead of the leader —
    // are waved round rather than waited for)
    const q = run.filter(c => !c.rcUnlap && !c.rcSlow && !(lead && c !== lead && lead.phys.totalDist - c.phys.totalDist > L - 150));
    const all = q.length && q.every(c => c.rcQueued && c.rcTight) && !G.cars.some(c => c.pitState && !c.retired && !c.finished) && rc.t - (rc.since || 0) > 8;
    if (all && !rc.bunched && !rc.bunchMsg) { rc.bunchMsg = true; rcRcMsg('RACE CONTROL: FIELD BUNCHED UP BEHIND THE SAFETY CAR'); }
    rc.bunched = !!all;
  }
  // everyone's through the line (or 25 s after the leader went): racing
  if (rc.mode === 'restart' && rc.went) {
    rc.timer += dt;
    if (G.cars.every(c => c.finished || c.retired || c.pitState || c.rcGo) || rc.timer > 25) { rc.went = false; rcGreen(G); }
  }
  rcPlayerChecks(G, dt);
}


// ===================== RED FLAG (BUILD 113) =====================
// RED FLAG -> every car into the pit lane; the session is suspended. Teams may
// change tyres (the new compound counts toward the two-compound rule) and
// repair damage. The race resumes from a standing start on the grid in the
// order at the red flag — or, if the track is wet, behind the safety car.
function rcRedFlag(G, why) {
  rcG = G;
  const rc = G.rc, t = G.track, L = t.length;
  if (rc.mode === 'red' || rc.mode === 'redGrid') return;
  rcScRemove(G);
  rc.mode = 'red'; rc.redWhy = why || 'TRACK BLOCKED'; rc.redCount = (rc.redCount || 0) + 1; rc.wasSC = true;
  rc.redT = 0; rc.redAuto = 30;
  rc.redRolling = (typeof TRACK_WETNESS !== 'undefined' ? TRACK_WETNESS : 0) > 0.6;
  // classification at the red flag: race distance, retired cars out
  const order = G.cars.filter(c => !c.retired && !c.finished).sort((a, b) => b.phys.totalDist - a.phys.totalDist);
  rc.redOrder = order.map(c => ({ id: c.driver.id, laps: Math.max(0, Math.floor(c.phys.totalDist / L)) }));
  for (const c of G.cars) { c.rcGhost = null; c.rcUnlap = false; c.rcGo = false; c.rcQueued = false; c.rcPastSC = false; c.rcJoined = false; }
  rcBanner('RED FLAG — ' + rc.redWhy, 3.5, '#ff4040');
  rcRcMsg('RACE CONTROL: RED FLAG — ' + rc.redWhy + '. All cars to the pit lane.', 'coll');
  rcRadio('Red flag. Red flag. The race is stopped. We can change tyres and fix the car.', 'red');
}

// what a team fits for the rest of the race under a red flag
function rcRedTyre(G, c) {
  const L = G.track.length;
  const lapsLeft = Math.max(1, G.raceLaps - Math.floor(c.phys.totalDist / L));
  const wet = typeof TRACK_WETNESS !== 'undefined' ? TRACK_WETNESS : 0;
  if (wet > 0.74) return 'wet';
  if (wet > 0.17) return 'inter';
  const owes = G.raceLaps > 20 && !c.pitted && !c.usedWet;
  const acf = rcFn('aiCompoundFor');
  return acf ? acf(lapsLeft, owes ? c.phys.compound : null) : 'medium';
}

// called every step while the red flag is out (the race is frozen)
function rcRedTick(G, dt) {
  rcG = G;
  const rc = G.rc;
  rc.redT += dt;
  rcRedOverlay(G);
  if (G.__rcAutoResume !== false && rc.redT >= rc.redAuto) rcRedResume(G, null);
}

function rcRedResume(G, playerTyre) {
  rcG = G;
  const rc = G.rc, t = G.track, L = t.length;
  if (rc.mode !== 'red') return;
  const byId = Object.fromEntries(G.cars.map(c => [c.driver.id, c]));
  let i = 0;
  for (const e of rc.redOrder) {
    const c = byId[e.id];
    if (!c || c.retired || c.finished) continue;
    const slot = gridSlot(t, i++);
    const p = c.phys;
    p.placeAt(slot.x, slot.z, slot.angle);
    p.speed = 0; p.trackIdx = slot.idx; p.lapDist = t.dist[slot.idx];
    p.lap = e.laps;
    p.totalDist = e.laps * L - (L - t.dist[slot.idx]);
    p._lastCrossDist = p.totalDist - p.lapDist;
    p.inPit = false; p.dmgWing = 0; p.dmgFloor = 0; p.puncture = 0; p.flatSpot = 0; p.powerCut = 0;
    c.pitState = null; c.pitArmed = false; c.pitArmLap = null; c.boxCall = null;
    // free tyre change (tyre blankets: they go out warm)
    const want = (c.driver.player && playerTyre) ? playerTyre : rcRedTyre(G, c);
    const before = p.compound;
    p.setTyre(want); p.tyreTemp = 0.72;
    if (want !== before && !/^(inter|wet)$/.test(want)) c.pitted = true;   // a different compound: rule satisfied
    if (/^(inter|wet)$/.test(want)) c.usedWet = true;
    for (const a of [c.ai, c.autoAi]) if (a) {
      a.laneBlend = 0; a.gridLane = null; a.launchT = 6; a.laneOffsetNow = null; a._relOff = 0;
      a.rcCap = null; a.rcNeutral = false; a.rcUnlap = false; a.rcPassOk = null; a.rcRestart = false; a.rcRestartNear = false; a.speedCap = null; a.laneOverride = null;
      a._dodge = null; a._pitOut = null; a.attack = null; a._prof = null; a._profKey = null;
    }
    c._rcLap0 = null; c.rcDelta = null;
  }
  rcRedOverlay(G, true);
  if (rc.redRolling) {
    // wet: everyone behind the safety car from the grid, then a rolling restart
    rc.mode = 'green';
    rcDeploySC(G, 25);
    rcBanner('RESUMING BEHIND THE SAFETY CAR', 3, '#ffd12e');
  } else {
    // standing start: the start lights again (main.js runs the countdown)
    rc.mode = 'redGrid'; rc.redRestart = true;
    G.raceStarted = false;
    G.countdown = { phase: 0, t: 2.0 };
    rcBanner('STANDING RESTART', 2.5, '#ffd12e');
  }
  rcSay(rc.redRolling ? 'resume_sc' : 'resume_grid', rc.redRolling ? 'We are resuming behind the safety car.' : 'Standing restart. Back on the grid. Watch the lights.');
  rcRcMsg('RACE CONTROL: RACE RESUMING' + (rc.redRolling ? ' BEHIND THE SAFETY CAR' : ' — STANDING START'));
}

// main.js: lights out after a red flag — racing again
function rcRedLightsOut(G) {
  rcG = G;
  const rc = G.rc;
  rc.redRestart = false; rc.mode = 'green';
  const lead = Math.max(...G.cars.filter(c => !c.retired).map(c => c.phys.lap));
  rc.drsOffUntilLap = lead + 2;
}

function rcRedOverlay(G, hide) {
  if (typeof document === 'undefined') return;
  let el = document.getElementById('rc-red');
  if (hide) { if (el) { el.style.display = 'none'; el._k = null; } return; }
  const rc = G.rc;
  if (!el) {
    el = document.createElement('div');
    el.id = 'rc-red';
    el.style.cssText = 'position:fixed;inset:0;z-index:60;background:rgba(10,4,6,.86);color:#f2f4fa;display:flex;align-items:center;justify-content:center;font:14px system-ui,sans-serif;';
    document.body.appendChild(el);
    el.addEventListener('click', ev => {
      const b = ev.target.closest('[data-rcty]'); if (b) { rc._pick = b.dataset.rcty; rcRedOverlay(G); return; }
      if (ev.target.closest('#rc-red-go')) rcRedResume(G, rc._pick || null);
    });
  }
  if (el.style.display !== 'flex') el.style.display = 'flex';
  const pl = G.player;
  const wet = typeof TRACK_WETNESS !== 'undefined' ? TRACK_WETNESS : 0;
  const opts = wet > 0.17 ? ['inter', 'wet'] : ['soft', 'medium', 'hard'];
  if (!rc._pick && pl) rc._pick = rcRedTyre(G, pl);
  const rows = rc.redOrder.slice(0, 22).map((e, i) => '<div style="display:flex;gap:10px;' + (pl && e.id === pl.driver.id ? 'color:#ffd12e;font-weight:700' : '') + '"><span style="width:22px;text-align:right">' + (i + 1) + '</span><span>' + (pl && e.id === pl.driver.id && pl.driver.code || e.id) + '</span></div>').join('');
  const left = Math.max(0, Math.ceil(rc.redAuto - rc.redT));
  const rkey = left + '|' + rc._pick + '|' + rc.redOrder.length;
  if (el._k === rkey) return;
  el._k = rkey;
  el.innerHTML = '<div style="background:#160a0d;border:2px solid #ff4040;border-radius:12px;padding:16px 22px;max-width:520px;width:92%;max-height:86vh;overflow:auto">'
    + '<div style="color:#ff4040;font-weight:800;letter-spacing:3px;font-size:20px">RED FLAG</div>'
    + '<div style="opacity:.85;margin:4px 0 10px">' + rc.redWhy + ' — the race is suspended. Free tyre change and repairs. Resumes ' + (rc.redRolling ? 'behind the safety car' : 'with a standing start') + ' in this order.</div>'
    + '<div style="display:grid;grid-template-columns:1fr 1fr;gap:2px 18px;font-size:13px;margin-bottom:12px">' + rows + '</div>'
    + (pl && !pl.retired ? '<div style="letter-spacing:2px;font-size:11px;color:#9fb0d0;margin-bottom:6px">YOUR TYRES FOR THE RESTART</div><div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px">'
      + opts.map(o => '<button data-rcty="' + o + '" class="btn small' + (rc._pick === o ? ' selected' : '') + '">' + o.toUpperCase() + '</button>').join('') + '</div>' : '')
    + '<button id="rc-red-go" class="btn accent">RESUME (' + left + ')</button></div>';
}
