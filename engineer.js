// ============================================================
// Race Engineer (2.2) — what to tell you, and when. Pure logic: no page, no
// audio, no game globals, no randomness. Full write-up: docs/RACE_ENGINEER.md
//
// main.js hands it a small snapshot of the race twice a second (engineerSnap)
// and it hands back messages. Two halves:
//   Advisor — rules: each looks at the snapshot and either has something true
//             to say or says nothing.  strategy() picks box / stay / extend.
//   Radio   — one queue for EVERY radio call, the game's own as well: the most
//             important first, one at a time, never cut off, stale ones dropped.
// ============================================================
const ENGINEER = (function () {
  'use strict';

  // ---------- 1. settings: triggers and cooldowns ----------
  const PRI = { control: 1, pit: 2, weather: 3, race: 4, morale: 5 };
  const PRI_LABEL = { 1: 'RACE CONTROL', 2: 'STRATEGY', 3: 'WEATHER', 4: 'RACE', 5: '' };
  const CFG = {
    // tyres
    life1: 0.55, life2: 0.32,        // share of tyre life left: first and second warning
    worn: 0.75,                      // this far to the grip floor = "gone off" (the AI's own limit)
    hot: { soft: 0.92, other: 0.98 }, hotFor: 5,    // overheating starts here (physics.js), held for 5 s
    cold: 0.45,                      // blue on the HUD
    // strategy
    errBase: 3, errShare: 0.25,      // s: an estimate is only as good as this. Inside it = "close call"
    decideFrom: 0.45, decideTo: 450, // advice goes out between 45% of a lap and 450 m before the pit entry
    window: 2,                       // laps either side of the planned stop
    scShare: 0.2,                    // under a safety car, a stop you still owe is worth taking after this much of the race
    // weather
    rainLaps: 3.5, extendLaps: 7,
    // cars around you
    under: [0.4, 2.8],               // s: gap to the car ahead for an undercut
    chase: [1.2, 4.0], closing: 0.3, // s behind, and s a lap he's gaining
    attack: 1.3, defend: 1.1, tyreAdv: 0.02,
    hold: 3,                         // s a new position must hold before it's news
    // the radio
    gapAfter: { 1: 0.3, 2: 1.5, 3: 2, 4: 3, 5: 4 },     // s of silence before a call of this priority
    quiet: { 4: 14, 5: 25 },         // s since the last call of ANY kind before a chatty one
    talk: words => Math.min(6, 0.6 + String(words || '').length * 0.06),               // s: about how long it takes to say
    repeat: 45,                      // s: the same words aren't said twice inside this
    maxQueue: 6,
  };

  // ---------- 2. the catalogue ----------
  // pri: priority · cd: s before the same call again · laps: laps before it
  // again · ttl: s it stays worth saying · say: spoken lines (fixed words, so
  // they can be recorded; the details are in the text). tools/Make Engineer
  // Voice.command records these.
  const CAT = {
    e_box:       { pri: 2, laps: 2, ttl: 20, say: ['Box this lap. Box, box.', 'Box, box. Fresh tyres are ready.'] },
    e_box_close: { pri: 2, laps: 3, ttl: 20, say: ['We could box this lap. It is close, your call.'] },
    e_inter:     { pri: 2, laps: 1, ttl: 20, say: ['Box this lap for inters. Box, box.', 'Inters are the tyre now. Box, box.'] },
    e_wet:       { pri: 2, laps: 1, ttl: 20, say: ['Box this lap for full wets. Box, box.'] },
    e_slick:     { pri: 2, laps: 1, ttl: 20, say: ['Track is dry enough. Box for slicks.'] },
    e_owe:       { pri: 2, laps: 1, ttl: 20, say: ['You still have to make your stop. Box this lap.'] },
    e_puncture:  { pri: 2, laps: 1, ttl: 25, say: ['Puncture. Box this lap, bring it home carefully.'] },
    box_cheap:   { pri: 2, cd: 60, ttl: 15, say: ['Box this lap for a cheap stop. Your call.'] },
    e_stay_sc:   { pri: 2, cd: 60, ttl: 15, say: ['Stay out. A stop does not pay here.'] },
    e_stay_worn: { pri: 2, laps: 99, ttl: 25, say: ['Stay out. The tyres are going, but a stop costs too much. Look after them.'] },
    e_extend:    { pri: 2, laps: 5, ttl: 25, say: ['Tyres look good. Extend the stint.'] },
    e_extend_rain: { pri: 2, laps: 6, ttl: 25, say: ['Rain is coming. Try to extend this stint, so we only stop once.'] },
    e_window:    { pri: 2, laps: 99, ttl: 30, say: ['Pit window is opening.'] },
    e_change:    { pri: 2, laps: 99, ttl: 30, say: ['We are looking at a different tyre for the stop.'] },
    e_undercut:  { pri: 2, laps: 4, ttl: 15, say: ['Undercut is on. Box this lap?'] },
    e_overcut:   { pri: 2, laps: 4, ttl: 12, say: ['He has boxed. Stay out and push, we can overcut him.'] },
    cover_ahead: { pri: 2, laps: 3, ttl: 12, say: ['The car ahead has pitted. Box this lap to cover?'] },
    cover_behind:{ pri: 2, laps: 3, ttl: 12, say: ['The car behind has pitted. Box this lap to cover the undercut?'] },
    e_deg1:      { pri: 2, laps: 99, ttl: 30, say: ['Tyres are starting to drop off.'] },
    e_deg2:      { pri: 2, laps: 99, ttl: 30, say: ['Tyres are nearly gone.'] },
    e_hot:       { pri: 2, laps: 3, ttl: 12, say: ['Tyres are overheating. Ease off in the fast corners.'] },
    e_cold:      { pri: 2, laps: 3, ttl: 10, say: ['Tyres are cold. Build them up before you push.'] },
    e_rain:      { pri: 3, laps: 99, ttl: 30, say: ['Rain is on the way. Be ready to change tyres.'] },
    e_drying:    { pri: 3, laps: 99, ttl: 30, say: ['Track is drying. Slicks are coming soon.'] },
    e_heavier:   { pri: 3, laps: 99, ttl: 30, say: ['Rain is getting heavier. Full wets may be next.'] },
    e_pass:      { pri: 4, cd: 25, ttl: 8, say: ['Good move.', 'Nice pass. Keep going.', 'That is the place. Well done.'] },
    e_chase:     { pri: 4, laps: 3, ttl: 12, say: ['Car behind is closing on you.'] },
    e_attack:    { pri: 4, laps: 3, ttl: 10, group: 'fight', say: ['You are quicker than him. Attack.', 'He is there for the taking. Go for it.'] },
    e_defend:    { pri: 4, laps: 3, ttl: 10, group: 'fight', say: ['Car right behind. Defend the inside.'] },
    e_mate:      { pri: 4, laps: 8, ttl: 12, group: 'fight', say: ['That is your teammate. Race him clean.'] },
    e_lap1:      { pri: 4, laps: 99, ttl: 15, say: ['That is lap one done. Settle in.'] },
    e_out:       { pri: 4, cd: 30, ttl: 12, say: ['Out of the pits. Tyres are cold, bring them in.'] },
    e_champ_up:  { pri: 4, laps: 3, ttl: 25, say: ['This result helps us in the championship. Bring it home.'] },
    e_champ_dn:  { pri: 4, laps: 3, ttl: 25, say: ['We need more points for the championship. Push.'] },
    e_title:     { pri: 4, laps: 3, ttl: 25, say: ['As it stands, you win the championship. Stay calm, bring it home.'] },
    e_best:      { pri: 5, laps: 5, ttl: 10, say: ['Good lap. That is your best so far.'] },
    e_last:      { pri: 5, laps: 99, ttl: 15, say: ['Last lap. Bring it home.'] },
  };

  // the game's own calls that share the radio: their priority
  const GAME_PRI = { vsc: 1, vsc_end: 1, sc: 1, sc_in: 1, sc_lights: 1, sc_lights_you: 1, restart_go: 1, green: 1, red: 1, resume_grid: 1, resume_sc: 1, debris: 1, unlap: 1, failure: 1,
    give_back: 1, give_back_sc: 1, give_back_track: 1, give_back_yellow: 1, dt: 1, dt_last: 1, box_cheap: 2, cover_ahead: 2, cover_behind: 2, car_boxing: 4,
    b_lunge: 4, b_mistake: 4, b_counter: 4, b_attack: 4, b_defend: 4, title: 4 };
  const GAME_TTL = { b_lunge: 3, b_mistake: 5, b_counter: 5, car_boxing: 16, restart_go: 5, green: 8 };

  // ---------- 3. strategy ----------
  // seconds a fresh set of `nx` wins back over the laps left, against carrying on
  // with the set that's on (which keeps wearing too), using physics.js's numbers.
  // M: { comps, floor, scale, lapKm, perGrip } (perGrip = s a lap per unit of grip)
  function stopGain(M, nx, comp, wearKm, laps) {
    const g = (c, km) => Math.max(M.floor, M.comps[c].grip - M.comps[c].wearPerKm * km); let t = 0;
    for (let k = 0; k < laps; k++) { const d = M.scale * M.lapKm * (k + 0.5); t += (g(nx, d) - g(comp, wearKm + M.scale * M.lapKm + d)) * M.perGrip; }
    return t;
  }
  // s.est: { loss, lossNow, traffic, best, gain, freshGrip, next, over } — all from the game's own
  // tyre and pit model. Returns { act, comp, why, net, err, conf }.
  //   net  = what the stop wins back by the flag, minus what it costs in the
  //          pit lane and in the traffic it drops you into (s)
  //   err  = how wrong that could easily be; inside it the answer is "close"
  const errOf = (a, b) => CFG.errBase + CFG.errShare * (Math.abs(a) + Math.abs(b)) / 2;
  function strategy(s) {
    const T = s.tyre, W = s.wx, E = s.est || {}, slick = W.have === 0, lossNow = E.lossNow != null ? E.lossNow : E.loss;
    const net = (E.gain || 0) - (lossNow || 0) - (E.traffic || 0), err = errOf(E.gain || 0, lossNow || 0);
    const out = (act, why, o) => Object.assign({ act, why, comp: E.best || null, net, err, conf: 'clear' }, o);
    if (T.puncture) return out('box', 'puncture', { comp: W.want === 0 ? E.best : W.want === 2 ? 'wet' : 'inter' });
    if (s.left >= 2 && W.want !== W.have) return out('box', 'weather', { comp: W.want === 2 ? 'wet' : W.want === 1 ? 'inter' : E.best });
    if (!slick) return out('stay', 'wet');
    if (s.owes && s.left <= 3) return out('box', 'owe', { comp: E.best });
    const neutral = s.rc === 'sc' || s.rc === 'vsc';
    if (neutral && s.left >= 3) {
      if (s.owes) return s.lap >= s.laps * CFG.scShare ? out('box', 'cheap', { saves: (E.loss || 0) - (lossNow || 0) }) : out('stay', 'early');
      return net > err ? out('box', 'cheap', { saves: (E.loss || 0) - (lossNow || 0) }) : out('stay', 'sc', { conf: net > -err ? 'close' : 'clear' });
    }
    if (neutral) return out('stay', 'sc');
    const rain = W.rainIn != null && W.rainIn <= CFG.extendLaps && W.rainIn > 0;
    if (E.next != null && s.lap >= E.next - CFG.window) {
      // the stop is due: is there a reason to wait?
      if (rain && T.life > 0.15 && W.rainIn < s.left) return out('extend', 'rain');
      if (s.lap < E.next) return out('stay', 'window');
      if (T.life > CFG.life1 && s.lap < E.next + 3 && s.left > 5) return out('extend', 'tyres');
      return out('box', 'plan', { conf: s.owes || net > err ? 'clear' : net > -err ? 'close' : 'clear' });
    }
    if (T.gone >= CFG.worn && s.left >= 3) {
      if (rain && W.rainIn <= 3) return out('extend', 'rain');
      if (net > err) return out('box', 'worn');
      if (net > -err) return out('box', 'worn', { conf: 'close' });
      return out('stay', 'worn');
    }
    return out('stay', 'plan');
  }

  // ---------- 4. the rules ----------
  // Each returns null or { id, text, key? }. m = the advisor's memory.
  const cap = c => ({ soft: 'softs', medium: 'mediums', hard: 'hards', inter: 'inters', wet: 'full wets' }[c] || c);
  const sec = x => Math.abs(x).toFixed(1);
  const about = x => 'about ' + Math.max(1, Math.round(Math.abs(x))) + ' s';
  const lapsTxt = n => { const r = Math.max(1, Math.round(n)); return 'about ' + r + (r === 1 ? ' lap' : ' laps'); };
  const deg = t => Math.round(45 + t * 75) + '°';
  const green = s => s.rc === 'green';

  const RULES = [
    function puncture(s) { return s.tyre.puncture && !s.armed ? { id: 'e_puncture', text: 'Puncture. Box this lap.', now: 1 } : null; },

    // once a lap, in time to act on it
    function strategyCall(s, m) {
      if (s.armed || !s.decide || m.decidedLap === s.lap) return null;
      const r = strategy(s); m.last = r; m.decidedLap = s.lap;
      const back = s.est && s.est.rejoin ? ' You would come out ' + (s.est.rejoin.pos === s.pos ? 'still P' : 'about P') + s.est.rejoin.pos + '.' : '';
      if (r.act === 'box') {
        const why = r.why, T = cap(r.comp);
        if (why === 'plan' || why === 'worn') { if (m.boxFor !== s.stops) { m.boxFor = s.stops; m.boxN = 0; } if (++m.boxN > 5) return null; }   // you've heard us
        if (why === 'puncture') return null;                             // (its own rule, any time)
        if (why === 'weather') return { comp: r.comp, id: r.comp === 'inter' ? 'e_inter' : r.comp === 'wet' ? 'e_wet' : 'e_slick', text: 'Box this lap for ' + T + '. ' + 'The track ' + (s.wx.now === s.wx.have ? 'will be ' : 'is ') + (r.comp === 'inter' || r.comp === 'wet' ? 'too wet for these' : 'dry enough') + (s.wx.now === s.wx.have ? ' by next lap.' : '.') };
        if (why === 'owe') return { comp: r.comp, id: 'e_owe', text: 'You still owe a tyre stop, ' + (s.left <= 1 ? 'last chance' : s.left + ' laps left') + '. Box for ' + T + '.' };
        if (why === 'cheap') return null;                                // (said as soon as it's deployed)
        if (r.conf === 'close') return { comp: r.comp, id: 'e_box_close', text: 'Close call: box for ' + T + ', or stay out. Within ' + about(r.err) + ' either way.' + back };
        return { comp: r.comp, id: 'e_box', text: 'Box this lap for ' + T + '.' + (why === 'worn' && r.net > 0 ? ' Should gain ' + about(r.net) + ' by the flag.' : '') + back };
      }
      if (r.act === 'extend' && r.why === 'rain') return { id: 'e_extend_rain', text: 'Extend the stint: rain in ' + lapsTxt(s.wx.rainIn) + '. One stop instead of two.' };
      if (r.act === 'extend') return { id: 'e_extend', text: 'Extend. Tyres still at ' + Math.round(s.tyre.life * 100) + '%, no need to stop yet.' };
      if (r.why === 'worn') return { id: 'e_stay_worn', text: 'Stay out. Tyres are going, but a stop loses ' + about(r.net) + ' overall. Manage them.' };
      return null;
    },
    function safetyCarStop(s, m) {
      if (s.rc !== 'sc' && s.rc !== 'vsc') { m.scSaid = null; return null; }
      if (m.scSaid === s.rcN || s.armed || s.rcT < 3) return null;       // (let race control speak first)
      m.scSaid = s.rcN;
      const r = strategy(s), nm = s.rc === 'vsc' ? 'VSC' : 'Safety car';
      if (r.act === 'box' && r.why === 'cheap') return { comp: r.comp, id: 'box_cheap', text: nm + ': stopping now is ' + about(r.saves) + ' cheaper. Box for ' + cap(r.comp) + '?' };
      if (r.act === 'stay' && (r.why === 'sc' || r.why === 'early') && s.left >= 2) return { id: 'e_stay_sc', text: nm + ': stay out. ' + (r.why === 'early' ? 'Too early for our stop.' : r.conf === 'close' ? 'Close call, but track position wins.' : 'A stop does not pay back.') };
      return null;
    },
    function pitWindow(s, m) {
      const E = s.est || {}; if (s.armed || E.next == null || s.wx.have !== 0 || s.lap !== E.next - CFG.window || !green(s)) return null;
      return { id: 'e_window', key: 'w' + s.stops, text: 'Pit window opens now. Best lap to stop looks like ' + E.next + ', for ' + cap(E.best) + '.' };
    },
    // your planned tyre isn't the quickest one any more
    function changeTyre(s, m) {
      const E = s.est || {}; if (s.armed || s.wx.have !== 0 || s.wx.want !== 0 || E.next == null || !s.planned || s.planned === E.best || !(E.over > 2) || s.lap < E.next - CFG.window || s.lap > E.next) return null;
      return { id: 'e_change', key: 'c' + s.stops, text: 'Change of plan: ' + cap(E.best) + ' look ' + about(E.over) + ' quicker than ' + cap(s.planned) + ' over ' + s.left + ' laps.' };
    },
    function undercut(s, m) {
      const E = s.est || {}, A = s.ahead; if (!green(s) || s.armed || !s.decide || !A || A.gap == null || A.pit || s.wx.have !== 0 || s.wx.want !== 0 || A.wetTyre || s.left < 5) return null;
      if (E.next == null || s.lap < E.next - 5 || s.lap > E.next + 2 || A.stops > s.stops) return null;
      const win = (E.freshGrip - A.grip) * E.perGrip - (E.cold || 0);     // one lap on fresh tyres against his worn ones
      if (A.gap < CFG.under[0] || A.gap > CFG.under[1] || win < A.gap + 0.3) return null;
      return { id: 'e_undercut', text: 'Undercut on ' + A.id + ' could work: ' + sec(A.gap) + ' s ahead, fresh tyres worth ' + about(win) + ' next lap. Box?' };
    },
    // a car we're racing has just dived into the pits (event from main.js)
    function rivalPits(s, m) {
      const ev = s.ev && s.ev.pit; if (!ev || s.armed || !green(s) || s.wx.have !== 0 || s.left < 4) return null;
      if (!(s.owes || s.tyre.life < 0.6)) return null;
      const good = s.tyre.life >= 0.45 && s.tyre.gone < CFG.worn;
      if (ev.ahead && good) return { id: 'e_overcut', text: ev.id + ' has boxed. Stay out and push: his out-lap is on cold tyres. The overcut could work.' };
      return { id: ev.ahead ? 'cover_ahead' : 'cover_behind', text: ev.id + (ev.ahead ? ' ahead' : ' behind') + ' has boxed. ' + (ev.ahead ? 'Box this lap to stay with him?' : 'Box this lap to cover the undercut?') };
    },
    function tyreWear(s, m) {
      const T = s.tyre; if (s.wx.have !== 0 || s.wx.want !== 0 || s.armed || s.left < 1) return null;
      const make = T.cliff >= s.left + 0.5;
      if (T.life < CFG.life2 && !make) return { id: 'e_deg2', key: 'd2' + s.stops, text: 'Tyres nearly gone: ' + Math.round(T.life * 100) + '% left.' };
      if (T.life < CFG.life1 && T.life >= CFG.life2) return { id: 'e_deg1', key: 'd1' + s.stops, text: 'Tyres dropping off, ' + Math.round(T.life * 100) + '% left. ' + (make ? 'They should make the finish.' : 'Good for ' + lapsTxt(T.cliff).replace('lap', 'more lap') + '.') };
      return null;
    },
    function tyreHot(s, m) {
      const lim = s.tyre.comp === 'soft' ? CFG.hot.soft : CFG.hot.other, hot = s.tyre.temp > lim;
      m.hotT = hot ? (m.hotT || 0) + s.dt : 0;
      return m.hotT >= CFG.hotFor && !s.pit ? { id: 'e_hot', text: 'Tyres overheating, ' + deg(s.tyre.temp) + '. Ease off in the fast corners for a lap.' } : null;
    },
    function tyreCold(s, m) {                                            // after a safety car: about to go green
      const was = m.rc0; m.rc0 = s.rc; if (green(s) && was && was !== 'green') m.coldAt = s.t;
      return m.coldAt != null && s.t - m.coldAt < 6 && s.tyre.temp < CFG.cold && green(s) ? { id: 'e_cold', text: 'Tyres are cold, ' + deg(s.tyre.temp) + '. Careful in the first corners.' } : null;
    },
    function weatherAhead(s, m) {
      const W = s.wx; if (s.left < 2) return null;
      if (W.have === 0 && W.want === 0 && W.rainIn != null && W.rainIn > 0.4 && W.rainIn <= CFG.rainLaps && W.rainIn < s.left) return { id: 'e_rain', text: 'Rain expected in ' + lapsTxt(W.rainIn) + '. Be ready to change tyres.' };
      if (W.have > 0 && W.want === W.have && W.dryIn != null && W.dryIn > 0.4 && W.dryIn <= CFG.rainLaps && W.dryIn < s.left) return { id: 'e_drying', text: 'Track is drying. Slicks could be quicker in ' + lapsTxt(W.dryIn) + '.' };
      if (W.have === 1 && W.want === 1 && W.wetIn != null && W.wetIn > 0.4 && W.wetIn <= CFG.rainLaps && W.wetIn < s.left) return { id: 'e_heavier', text: 'Rain getting heavier. Full wets could be needed in ' + lapsTxt(W.wetIn) + '.' };
      return null;
    },
    // position gained on the road, and kept for 3 s
    function overtake(s, m) {
      const A0 = m.aheadId, p0 = m.posSeen; m.aheadId = s.ahead ? s.ahead.id : null;
      if (p0 != null && s.pos < p0 && s.pos === p0 - 1 && A0 && s.behind && s.behind.id === A0 && !s.behind.pit && green(s) && !s.pit && s.t > 40) m.passed = { id: A0, pos: s.pos, t: s.t };
      m.posSeen = s.pos;
      const P = m.passed; if (!P) return null;
      if (s.pos > P.pos || !s.behind || s.behind.id !== P.id) { m.passed = null; return null; }
      if (s.t - P.t < CFG.hold) return null;
      m.passed = null; if (P.id === s.rival) return null;                // (the title-rival calls cover him)
      return { id: 'e_pass', key: 'p' + P.id + s.lap, text: 'Good move on ' + P.id + '. That\'s P' + s.pos + '.' };
    },
    function chaser(s, m) {
      const B = s.behind, h = m.gapB || (m.gapB = { id: null, a: [] });
      if (!B || B.gap == null || !green(s) || s.pit) { h.id = null; return null; }
      if (h.id !== B.id) { h.id = B.id; h.a = []; }
      const last = h.a[h.a.length - 1]; if (!last || s.dist - last[0] >= 0.25) { h.a.push([s.dist, B.gap]); if (h.a.length > 9) h.a.shift(); }
      const old = h.a.find(x => s.dist - x[0] <= 1.05); if (!old || s.dist - old[0] < 0.7) return null;
      const rate = (old[1] - B.gap) / (s.dist - old[0]);                  // s a lap he's gaining
      B.rate = rate;
      return B.gap > CFG.chase[0] && B.gap < CFG.chase[1] && rate >= CFG.closing && s.left >= 2 ? { id: 'e_chase', key: 'ch' + B.id + Math.floor(s.lap / 3), text: B.id + ' is ' + sec(B.gap) + ' s behind and ' + (rate < 4 ? 'closing, ' + rate.toFixed(1) + ' a lap.' : 'much quicker. He will be with you soon.') + (s.mate && s.mate.id === B.id ? ' He\'s your teammate.' : '') } : null;
    },
    function teammate(s, m) {
      const M = s.mate; if (!M || !green(s) || s.pit || s.lap < 2) return null;
      const near = [s.ahead, s.behind].find(x => x && x.id === M.id && x.gap != null && x.gap < 1.2); if (!near) { m.mateT = 0; return null; }
      m.mateT = (m.mateT || 0) + s.dt; if (m.mateT < 8) return null;
      return { id: 'e_mate', text: M.id + ' is your teammate, ' + sec(near.gap) + ' s ' + (near === s.ahead ? 'ahead' : 'behind') + '. Race him clean.' };
    },
    function attack(s, m) {
      const A = s.ahead; if (!A || A.id === s.rival || A.gap == null || A.gap > CFG.attack || A.pit || !green(s) || s.pit || s.lap < 2 || (s.mate && s.mate.id === A.id)) { m.attT = 0; return null; }
      m.attT = (m.attT || 0) + s.dt; if (m.attT < 5) return null;
      const adv = s.tyre.grip - A.grip, why = adv >= CFG.tyreAdv ? 'your tyres are fresher' : s.drs && A.gap < 1 ? 'you have DRS' : null;
      return why ? { id: 'e_attack', text: 'Attack ' + A.id + ': ' + sec(A.gap) + ' s ahead and ' + why + '.' } : null;
    },
    function defend(s, m) {
      const B = s.behind; if (!B || B.id === s.rival || B.gap == null || B.gap > CFG.defend || B.pit || !green(s) || s.pit || s.lap < 2 || (s.mate && s.mate.id === B.id)) { m.defT = 0; return null; }
      m.defT = (m.defT || 0) + s.dt; if (m.defT < 5) return null;
      const adv = B.grip - s.tyre.grip, why = adv >= CFG.tyreAdv ? 'on fresher tyres' : B.gap < 1 && s.drsOn ? 'and in DRS range' : null;
      return why ? { id: 'e_defend', text: 'Defend: ' + B.id + ' is ' + sec(B.gap) + ' s behind ' + why + '.' } : null;
    },
    function lapOne(s, m) {
      if (m.grid == null) m.grid = s.grid; if (s.lap !== 2 || m.lap1 || s.laps < 3) return null; m.lap1 = 1;
      const d = (m.grid || s.pos) - s.pos; return { id: 'e_lap1', text: 'P' + s.pos + ' after lap one' + (d > 0 ? ', up ' + d + '.' : d < 0 ? ', down ' + -d + '. Long way to go.' : '.') };
    },
    function pitOut(s, m) {
      const was = m.wasPit; m.wasPit = s.pit; if (!was || s.pit) return null;
      const A = s.ahead; return { id: 'e_out', text: 'Out in P' + s.pos + (A && A.gap != null && A.gap < 30 ? ', ' + A.id + ' ' + sec(A.gap) + ' s ahead' : '') + '. Tyres are cold, bring them in.' };
    },
    // closing laps of a season race: what this finish would mean
    function championship(s, m) {
      const C = s.champ; if (!C || s.left > Math.max(3, s.laps * 0.15) || s.left < 0 || !green(s)) return null;
      const st = C.title ? 'title' : C.now < C.was ? 'up' : C.now > C.was ? 'dn' : ''; if (!st || m.champ === st + C.now) return null; m.champ = st + C.now;
      if (st === 'title') return { id: 'e_title', key: 'ti' + s.lap, text: 'As it stands, you are World Champion. Bring it home.' };
      return { id: st === 'up' ? 'e_champ_up' : 'e_champ_dn', key: 'cs' + C.now, text: 'As it stands: P' + C.now + ' in the championship, ' + (st === 'up' ? 'up' : 'down') + ' from P' + C.was + '.' };
    },
    function bestLap(s, m) { const b = m.best; m.best = s.best; return b != null && s.best != null && s.best < b - 1e-6 && s.lap >= 4 && green(s) ? { id: 'e_best', text: 'Good lap. That\'s your best so far.' } : null; },
    function lastLap(s, m) { return s.lap === s.laps && s.laps >= 3 && s.frac < 0.3 ? { id: 'e_last', text: 'Last lap. P' + s.pos + '. Bring it home.' } : null; },
  ];

  class Advisor {
    constructor() { this.reset(); }
    reset() { this.m = {}; this.said = {}; this.n = {}; }
    // may this call go out again yet?
    _free(id, key, s) {
      const c = CAT[id], g = c.group ? 'g:' + c.group : null, L = this.said[id], K = key && this.said['k:' + key];
      if (K) return false;
      if (L && ((c.cd != null && s.t - L.t < c.cd) || (c.laps != null && s.lap - L.lap < c.laps))) return false;
      if (g && this.said[g] && s.t - this.said[g].t < 40) return false;
      return true;
    }
    // -> messages [{ id, pri, text, say, ttl }]. Same snapshots in, same messages out.
    tick(s) {
      const out = [];
      if (!s || s.over) return out;
      for (const rule of RULES) {
        const r = rule(s, this.m); if (!r) continue;
        const c = CAT[r.id]; if (!this._free(r.id, r.key, s)) continue;
        const at = { t: s.t, lap: s.lap }; this.said[r.id] = at; if (r.key) this.said['k:' + r.key] = at; if (c.group) this.said['g:' + c.group] = at;
        const n = this.n[r.id] = (this.n[r.id] || 0) + 1;
        out.push({ id: r.id, pri: c.pri, text: r.text, say: c.say[(n - 1) % c.say.length], ttl: c.ttl, rule: rule.name, comp: r.comp || null });
      }
      return out;
    }
  }

  // ---------- 5. the radio: one queue for everything ----------
  class Radio {
    constructor() { this.reset(); }
    reset() { this.q = []; this.lastEnd = -99; this.lastPri = 0; this.recent = []; this.log = []; this.n = 0; }
    // m: { id, pri, text?, say?, ttl? }. now = seconds on any steady clock.
    offer(m, now) {
      if (!m || (!m.text && !m.say)) return false;
      const pri = m.pri || GAME_PRI[m.id] || 4, words = m.text || m.say;
      if (this.recent.some(r => r.w === words && now - r.t < CFG.repeat) || this.q.some(x => (x.text || x.say) === words)) return false;
      const it = Object.assign({}, m, { pri, t: now, n: this.n++, ttl: m.ttl || GAME_TTL[m.id] || (pri <= 1 ? 12 : pri <= 3 ? 20 : 10) });
      this.q = this.q.filter(x => !(m.id && x.id === m.id));              // the newer version of the same call wins
      this.q.push(it); this.q.sort((a, b) => a.pri - b.pri || a.n - b.n);
      while (this.q.length > CFG.maxQueue) this.q.pop();
      return this.q.includes(it);
    }
    // the next call to put out, or null. busy = someone's still talking.
    next(now, busy) {
      if (this.q.length) this.q = this.q.filter(x => now - x.t <= x.ttl);
      if (busy) { this.lastEnd = Math.max(this.lastEnd, now); return null; }
      const it = this.q[0]; if (!it) return null;
      const quiet = Math.max(CFG.gapAfter[it.pri] || 2, CFG.quiet[it.pri] || 0);
      // (a car diving down your inside can't wait for a polite pause)
      if (now - this.lastEnd < (it.ttl <= 5 ? 0.5 : quiet)) return null;
      this.q.shift(); this.lastEnd = now + CFG.talk(it.say || it.text); this.lastPri = it.pri;      // (even with the voice off, you need time to read it)
      this.recent.push({ w: it.text || it.say, t: now }); if (this.recent.length > 30) this.recent.shift();
      return it;
    }
  }

  // which calls get through: 'on' (text + voice), 'text' (no voice), 'off' (race control only, as text)
  function allow(mode, m) { return mode !== 'off' || (m.pri || GAME_PRI[m.id] || 4) <= 1; }

  return { PRI, PRI_LABEL, CFG, CAT, GAME_PRI, RULES, strategy, stopGain, errOf, Advisor, Radio, allow };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = ENGINEER;
