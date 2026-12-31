// ============================================================
// Driver Career (2.2) — the screens: career home, new career, season review
// and contract offers, and the reputation box on the race results. Everything
// shown comes from the CareerManager (career.js); main.js starts the racing.
// ============================================================
const CAREERUI = (function () {
  'use strict';
  let H = null, form = null, ask = null, msg = null, openRow = null, openSet = false, keepPos = false;
  const el = id => document.getElementById(id);
  const esc = x => String(x == null ? '' : x).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const r1 = x => (x / 100).toFixed(1);
  const chg = d => (d > 0 ? '+' : d < 0 ? '−' : '±') + (Math.abs(d) / 100).toFixed(Math.abs(d) >= 1000 ? 1 : 2);
  const col = d => (d > 0 ? 'cr-up' : d < 0 ? 'cr-dn' : '');
  const hex = c => '#' + c.toString(16).padStart(6, '0');
  const env = () => H.CM.env, team = k => env().teams[k] || { name: k, rank: 0 };
  const sw = k => '<i class="cr-sw" style="background:' + (typeof TEAMS !== 'undefined' && TEAMS[k] ? hex(TEAMS[k].color) : '#888') + '"></i>';
  const nm = id => { const s = env().seat(id); return s ? s.name : id; };
  const years = n => n + (n === 1 ? ' season' : ' seasons');
  const TIERS = { front: 'Front-running team', mid: 'Midfield team', dev: 'Developing team' };

  function init(h) {
    H = h;
    const b = el('btn-career'); if (b) b.addEventListener('click', () => { msg = null; ask = null; home(); });
    const s = el('screen-career'); if (s) { s.addEventListener('click', onClick); s.addEventListener('input', onInput); s.addEventListener('change', onInput); }
  }
  // from the home screen. A career already running is only ended if you say so
  function newCareer() {
    msg = null; ask = null; const st = H.CM.state;
    if (!st) { if (H.CM.status === 'newer') home(); else startForm(); return; }
    ask = { text: 'Start a new career? ' + st.profile.name + ' moves to your finished careers and can\'t be raced again. Export first if you want to keep a copy.', yes: 'renew', label: 'End it and start new' }; home();
  }
  function paint(html) { const was = document.activeElement && document.activeElement.dataset ? [document.activeElement.dataset.act, document.activeElement.dataset.arg] : null, stay = keepPos; keepPos = false; const c = el('career-body'); if (!c) return; c.innerHTML = html; const s = el('screen-career'); if (s && !stay) s.scrollTop = 0;
    // the page is redrawn on each click: put the keyboard back where it was
    if (was && was[0]) { const b = Array.from(c.querySelectorAll('[data-act]')).find(x => x.dataset.act === was[0] && x.dataset.arg === was[1]); if (b) b.focus({ preventScroll: true }); } }
  function head(t, sub, no, k) {
    const h = el('career-head'), c = no != null && TEAMS[k] ? TEAMS[k].color : null; h.textContent = t; el('career-sub').textContent = sub || '';
    if (c == null) h.removeAttribute('data-no'); else { h.setAttribute('data-no', no); h.style.setProperty('--team', hex(c)); h.style.setProperty('--on-team', (0.299 * (c >> 16) + 0.587 * (c >> 8 & 255) + 0.114 * (c & 255)) > 140 ? '#0a0b0d' : '#fff'); }
  }
  function show() { if (H.hud) H.hud(); H.showScreen('career'); }
  const note = () => (H.CR.warn ? '<div class="cr-msg bad">' + esc(H.CR.warn) + '</div>' : '') + (msg ? '<div class="cr-msg ' + (msg.bad ? 'bad' : '') + '">' + esc(msg.text) + '</div>' : '');
  const btn = (act, label, cls, arg) => '<button class="btn small ' + (cls || '') + '" data-act="' + act + '"' + (arg != null ? ' data-arg="' + esc(arg) + '"' : '') + '>' + label + '</button>';
  const confirmBox = () => (ask ? '<div class="cr-msg cr-ask"><span>' + esc(ask.text) + '</span>' + btn(ask.yes, ask.label, 'accent') + btn('no', 'Cancel') + '</div>' : '');

  // ---------- career home ----------
  function home() {
    const CM = H.CM;
    if (!CM.state) { landing(); return; }
    H.enter();
    const st = CM.state;
    if (st.phase === 'review') { review(); return; }
    const p = st.profile, s = st.season, k = (s || st.contract).team, t = team(k), sd = H.G.seasonData || {}, v = CM.view, T = CM.totals(), ok = H.seasonOK();
    const done = ok && s ? sd.round || 0 : 0, N = env().rounds.length, nx = env().rounds[done], N1 = CM.index;
    head(p.name, t.name + ', season ' + N1, p.number, k);
    let h = note() + confirmBox();
    if (!ok) h += '<div class="cr-msg bad">The results file for this season is missing or damaged. Your past seasons, titles and contract are safe, but this season has to start again from round 1.</div>';
    const change = v && v.ledger.length ? st.rep - s.repStart : 0, raced = !!(v && v.stats.starts), card = (title, body, cls) => '<section class="cr-sec ' + (cls || '') + '"><h3>' + title + '</h3>' + body + '</section>';

    // the one big action, and where you stand
    const sess = ok && s && sd.session, what = !ok ? 'Restart this season' : sess ? 'Continue career' : st.phase === 'ready' ? 'Start season ' + N1 : 'Continue career';
    const sub = !ok ? 'From round 1' : sess === 'race' ? 'Back to the race' : sess === 'qualify' ? 'Back to qualifying' : sess === 'practice' ? 'Back to practice' : 'Practice, qualifying, race';
    h += '<div class="cr-lead">';
    if (nx) { const def = typeof TRACKS !== 'undefined' && TRACKS[done], rk = env().rankAt(k, nx.id);
      h += '<section class="cr-next" aria-label="Next race"><div><h3>' + esc(nx.gp) + '</h3><p>Round ' + (done + 1) + ' of ' + N + ', ' + esc(nx.name) + '</p><p>Your car should finish P' + (2 * rk - 1) + '–P' + 2 * rk + ' here</p>'
        + '<button class="btn accent cr-go" data-act="' + (ok ? 'go' : 'restart') + '">' + what + '<small>' + sub + '</small></button></div>' + (def && typeof HOMEUI !== 'undefined' ? HOMEUI.trackSVG(def, 230, 190) : '') + '</section>'; }
    h += table(sd, s, ok) + '</div>';

    h += '<div class="cr-top"><div class="cr-stat"><span>Championship</span><b>' + (raced ? 'P' + v.stats.champPos : '–') + '</b><small>' + (v ? v.stats.pts : 0) + ' points</small></div>'
      + '<div class="cr-stat"><span>Best this season</span><b>' + (raced && v.stats.bestP ? 'P' + v.stats.bestP : '–') + '</b><small>' + (raced ? v.stats.wins + (v.stats.wins === 1 ? ' win, ' : ' wins, ') + v.stats.podiums + (v.stats.podiums === 1 ? ' podium' : ' podiums') : 'no races yet') + '</small></div>'
      + repScale(st.rep, change, k) + '</div>';

    // this season's objectives
    const obs = s ? CM.objectives() : CAREER.objectivesFor(t, N).map(o => ({ text: CAREER.objText(o), main: !!o.main, prog: '' }));
    h += '<div class="cr-cols"><div>' + card('Team objectives', '<div class="cr-list">' + obs.map(o => '<div class="cr-row"><span class="cr-tick ' + (o.ok ? (o.sure ? 'on' : 'half') : '') + '"></span><span class="cr-grow">' + esc(o.text) + (o.main ? ' <em class="cr-tag">Main</em>' : '') + '</span><small>' + (o.ok ? '<span class="sr">' + (o.sure ? 'met. ' : 'on course. ') + '</span>' : '') + esc(o.prog) + '</small></div>').join('') + '</div>');
    if (st.goals.length) h += card('Your career goals', '<div class="cr-list">' + CM.goals().map(g => '<div class="cr-row"><span class="cr-tick ' + (g.met ? 'on' : '') + '"></span><span class="cr-grow">' + esc(g.text) + '</span><small>' + esc(g.met ? 'done' : g.prog) + '</small></div>').join('') + '</div>');
    // recent results, with the reasons
    const L = v ? v.ledger.slice(-5).reverse() : [];
    h += '</div><div>' + card('Recent results', !L.length ? '<p class="cr-dim">' + (st.history.length ? 'No races yet this season.' : 'Your results will show here after your first race.') + '</p>'
      : '<div class="cr-list">' + L.map((r, i) => { const on = openRow == null ? i === 0 : openRow === r.round;
      return '<button class="cr-row cr-click" data-act="row" data-arg="' + r.round + '" aria-expanded="' + on + '"><span class="cr-pos">' + (r.st === 'run' ? 'P' + r.p : r.st.toUpperCase()) + '</span><span class="cr-grow">' + esc(r.gp) + (r.grid ? ' <small>from P' + r.grid + (r.est ? ' (est.)' : '') + '</small>' : '') + '</span><b class="' + col(r.d) + '">' + chg(r.d) + '</b></button>' + (on ? why(r) : ''); }).join('') + '</div>');
    h += card('Milestones', miles(st)) + '</div><div>';
    // driver and contract
    const c = st.contract, fact = (l, x) => '<div class="cr-row"><span class="cr-grow">' + l + '</span><b>' + x + '</b></div>';
    h += card('Contract', '<div class="cr-list"><p>' + sw(c.team) + '<b>' + esc(team(c.team).name) + '</b>. ' + (c.length === 1 ? 'One season' : 'Season ' + (c.length - c.left + 1) + ' of ' + c.length) + (c.left === 1 ? '; teams make offers when it ends.' : '.') + '</p>'
      + fact('Teammate', esc((env().mateOf(c.seat) || {}).name || '–')) + (T.starts ? fact('Races, you against teammates', T.mR.join('–')) + fact('Qualifying, you against teammates', T.mQ.join('–')) : '') + '</div>');
    h += card('Driver', '<div class="cr-list">' + fact('Code on the timing screen', esc(p.code)) + (p.country ? fact('Country', esc(p.country)) : '') + fact('Highest reputation', r1(st.peak)) + '</div>') + totals(T) + '</div></div>';
    if (st.history.length) h += card('Past seasons', seasonsTable(st));
    h += '<div class="cr-foot">' + btn('standings', 'Standings and calendar') + btn('past', 'All results') + btn('settings', 'AI level and distance', openSet ? 'selected' : '') + btn('export', 'Export career') + btn('import', 'Import career') + btn('retire', 'Retire') + '</div>';
    if (openSet) h += settings();
    paint(h); show();
  }
  // the top of the championship, and you
  function table(sd, s, ok) {
    const pts = (ok && s && sd.points) || {}, me = (s || H.CM.state.contract).seat, name = x => x.id === me ? H.CM.state.profile.name : x.name;
    const o = env().seats.map((x, i) => ({ x, i, p: pts[x.id] || 0 })).sort((a, b) => b.p - a.p || a.i - b.i), at = o.findIndex(q => q.x.id === me), show = at < 5 ? [0, 1, 2, 3, 4] : [0, 1, 2, at - 1, at];
    const any = o[0].p > 0;
    return '<section class="cr-sec cr-table"><h3>Drivers\' championship</h3>' + (any ? '<div class="cr-list">' + show.map((n, j) => (j && n > show[j - 1] + 1 ? '<div class="cr-gap" aria-hidden="true"></div>' : '') + '<div class="cr-row' + (n === at ? ' me' : '') + '"><span class="cr-pos">' + (n + 1) + '</span>' + sw(o[n].x.team) + '<span class="cr-grow">' + esc(name(o[n].x)) + '</span><b>' + o[n].p + '</b></div>').join('') + '</div>' : '<p class="cr-dim">Nobody has scored yet. The table starts after round 1.</p>') + '</section>';
  }
  // reputation, and the teams it is enough for: one mark per team, in its colour
  function repScale(rep, change, mine) {
    const T = env().order.map(k => team(k)).sort((a, b) => a.need - b.need), nxt = T.find(t => t.need > rep && t.key !== mine), n = T.filter(t => t.need <= rep && t.key !== mine).length;
    return '<div class="cr-stat cr-rep"><span>Reputation</span><b>' + r1(rep) + '<em>/100</em></b> <small class="cr-inl ' + col(change) + '">' + (change ? chg(change) + ' this season' : 'no change yet this season') + '</small><div class="cr-scale" aria-hidden="true"><i class="fill" style="width:' + rep / 100 + '%"></i>' + T.map(t => '<i class="t" title="' + esc(t.name) + ' looks for ' + r1(t.need) + '" style="left:' + t.need / 100 + '%;background:' + (TEAMS[t.key] ? hex(TEAMS[t.key].color) : '#888') + '"></i>').join('') + '</div>'
      + '<small>' + (n ? 'Enough for ' + n + (n === 1 ? ' other team' : ' other teams') : 'No other team is looking yet') + (nxt ? '. ' + esc(nxt.name) + ' wants ' + r1(nxt.need) : '') + '</small></div>';
  }
  function why(r) {
    return '<div class="cr-why">' + (r.mech ? '<p>Your car broke down, so this race doesn\'t count for or against you.</p>' : '') + r.lines.map(l => '<p><span>' + esc(l.t) + '</span><b class="' + col(l.d) + '">' + chg(l.d) + '</b></p>').join('')
      + (!r.lines.length && !r.mech ? '<p>You did what the car should do here (' + esc(r.expect) + '). No change.</p>' : '') + (r.share < 1 ? '<p class="cr-dim">You ended this race early, so gains count for the ' + Math.round(r.share * 100) + '% you drove.</p>' : '') + '</div>';
  }
  function totals(T) {
    const c = (n, l) => '<div><b>' + n + '</b><span>' + l + '</span></div>';
    return '<section class="cr-sec"><h3>Career totals</h3><div class="cr-tot">' + c(T.titles, T.titles === 1 ? 'title' : 'titles') + c(T.wins, T.wins === 1 ? 'win' : 'wins') + c(T.podiums, 'podiums') + c(T.poles, 'poles') + c(T.starts, 'races') + c(T.bestP ? 'P' + T.bestP : '–', 'best finish') + '</div></section>';
  }
  function miles(st) {
    const a = st.milestones.slice().sort((x, y) => y.season - x.season || y.round - x.round);
    if (!a.length) return '<p class="cr-dim">None yet. The first is a points finish.</p>';
    return '<div class="cr-list">' + a.slice(0, 8).map(m => '<div class="cr-row"><span class="cr-grow">' + esc(CAREER.MILE[m.id]) + (m.v != null ? ': P' + m.v : '') + '</span><small>Season ' + m.season + (m.gp ? ', ' + esc(m.gp) : '') + '</small></div>').join('') + '</div>' + (a.length > 8 ? '<p class="cr-dim">and ' + (a.length - 8) + ' more</p>' : '');
  }
  function seasonsTable(st) {
    return '<div class="cr-list">' + st.history.slice().reverse().map(h => '<div class="cr-row"><span class="cr-pos">' + h.index + '</span>' + sw(h.team) + '<span class="cr-grow">' + esc(team(h.team).name) + '</span><small>' + h.stats.wins + ' wins · ' + h.stats.podiums + ' podiums · ' + h.stats.pts + ' pts</small><b>' + (h.champ ? 'Champion' : 'P' + h.pos) + '</b></div>').join('') + '</div>';
  }
  function settings() {
    const st = H.CM.state.settings;
    return '<div class="cr-card cr-set"><b>For this career only</b><label>AI level <span id="cr-diff-l">' + esc(H.diffText(st.difficulty)) + '</span><input type="range" class="diff-range" data-f="cdiff" min="0.95" max="1.20" step="0.005" value="' + st.difficulty + '"></label><div class="row-opts">' + ['short', 'half', 'full'].map(d => btn('cdist', d[0].toUpperCase() + d.slice(1), st.raceDist === d ? 'selected' : '', d)).join('') + '</div><p class="cr-dim">Used from the next session. Reputation is judged on your car, not on the AI level.</p></div>';
  }

  // ---------- no career yet ----------
  function landing() {
    const CM = H.CM, old = CM.oldCareers();
    head('Driver Career', '');
    let h = (CM.note ? '<div class="cr-msg bad">' + esc(CM.note) + '</div>' : '') + note() + confirmBox();
    h += '<div class="cr-hero"><p>Pick a seat, race full seasons, and build a reputation. Do better than your car should and better teams will want you.</p><div class="cr-foot">' + (CM.status === 'newer' ? '' : btn('new', 'New career', 'accent')) + btn('import', 'Import career') + '</div></div>';
    if (old.length) h += '<h3>Finished careers</h3><div class="cr-list">' + old.slice().reverse().map(o => { const t = o.history.reduce((a, x) => ({ w: a.w + x.stats.wins, c: a.c + x.champ }), { w: 0, c: 0 });
      return '<div class="cr-row"><span class="cr-grow">' + esc(o.profile.name) + '</span><small>' + years(o.history.length) + ' · ' + t.c + (t.c === 1 ? ' title' : ' titles') + ' · ' + t.w + (t.w === 1 ? ' win' : ' wins') + '</small><b>' + r1(o.rep) + '</b></div>'; }).join('') + '</div><p class="cr-dim">The last figure is their final reputation.</p>';
    paint(h); show();
  }

  // ---------- new career ----------
  function startForm() { form = { name: '', code: '', number: 99, country: '', team: null, seat: null, difficulty: H.racePrefs.difficulty, raceDist: H.racePrefs.raceDist, goals: [], err: {}, codeTouched: false }; renderForm(); }
  function renderForm() {
    const f = form, E = env(), e = f.err, fld = (k, l, a) => '<label class="cr-f' + (e[k] ? ' bad' : '') + '">' + l + '<input data-f="' + k + '" value="' + esc(f[k]) + '" ' + a + '><small id="cr-e-' + k + '">' + esc(e[k] || '') + '</small></label>';
    head('New Career', '');
    let h = note() + '<h3>You</h3><div class="cr-form">' + fld('name', 'Driver name', 'maxlength="24" placeholder="Your name" autocomplete="off"') + fld('code', 'Three-letter code', 'maxlength="3" placeholder="ABC" autocomplete="off"') + fld('number', 'Race number', 'type="number" min="1" max="99"') + fld('country', 'Country (optional)', 'maxlength="24" autocomplete="off"') + '</div>';
    h += '<h3>Your first team</h3><p class="cr-dim">A quick car is judged harder. A slow one gives you more room to impress.</p><div class="cr-teams">' + E.order.map(k => { const t = E.teams[k]; return '<button class="cr-team' + (f.team === k ? ' sel' : '') + '" data-act="team" data-arg="' + k + '">' + sw(k) + '<b>' + esc(t.name) + '</b><small>' + TIERS[t.tier] + ' · car #' + t.rank + '</small></button>'; }).join('') + '</div>';
    if (f.team) { const t = E.teams[f.team], two = E.seats.filter(s => s.team === f.team);
      h += '<div class="cr-card"><b>Whose seat do you take?</b><div class="row-opts">' + two.map(s => btn('seat', esc(s.name), f.seat === s.id ? 'selected' : '', s.id)).join('') + '</div><p class="cr-dim">The other one is your teammate.</p><b>' + esc(t.name) + ' will expect</b><ul>' + CAREER.objectivesFor(t, E.rounds.length).map(o => '<li>' + esc(CAREER.objText(o)) + (o.main ? ' <em class="cr-tag">Main</em>' : '') + '</li>').join('') + '</ul></div>'; }
    if (e.seat) h += '<div class="cr-msg bad">' + esc(f.team ? 'Pick whose seat you take.' : 'Pick a team.') + '</div>';
    h += '<h3>AI level and race distance</h3><div class="cr-card cr-set"><label>AI level <span id="cr-diff-l">' + esc(H.diffText(f.difficulty)) + '</span><input type="range" class="diff-range" data-f="difficulty" min="0.95" max="1.20" step="0.005" value="' + f.difficulty + '"></label><div class="row-opts">' + ['short', 'half', 'full'].map(d => btn('dist', d[0].toUpperCase() + d.slice(1), f.raceDist === d ? 'selected' : '', d)).join('') + '</div><p class="cr-dim">For this career only. You can change both later.</p></div>';
    h += '<h3>Career goals</h3><p class="cr-dim">Pick up to three to chase. They don\'t change your reputation.</p><div class="row-opts cr-goals">' + Object.keys(CAREER.GOALS).map(g => btn('goal', esc(CAREER.GOALS[g].text), f.goals.includes(g) ? 'selected' : '', g)).join('') + '</div>';
    h += '<div class="cr-foot">' + btn('create', 'Start career', 'accent') + btn('home', 'Cancel') + '</div>';
    const keep = el('screen-career') ? el('screen-career').scrollTop : 0;
    paint(h); show(); const s = el('screen-career'); if (s) s.scrollTop = keep;
  }
  function onInput(ev) {
    const i = ev.target, k = i.dataset && i.dataset.f; if (!k) return;
    if (k === 'cdiff') { H.racePrefs.difficulty = parseFloat(i.value); el('cr-diff-l').textContent = H.diffText(H.racePrefs.difficulty); if (ev.type === 'change') { H.CM.state.settings.difficulty = H.racePrefs.difficulty; H.save(); } return; }
    if (!form) return;
    if (k === 'difficulty') { form.difficulty = parseFloat(i.value); el('cr-diff-l').textContent = H.diffText(form.difficulty); return; }
    form[k] = k === 'number' ? Number(i.value) : i.value;
    if (k === 'code') { form.codeTouched = true; form.code = i.value = i.value.toUpperCase().replace(/[^A-Z0-9]/g, ''); }
    // a code from the surname, until you type your own
    if (k === 'name' && !form.codeTouched) { const w = i.value.toUpperCase().normalize('NFD').replace(/[^A-Z ]/g, '').trim().split(/\s+/); let c = (w[w.length - 1] || '').slice(0, 3); if (env().seat(c)) c = (w[0] || '').slice(0, 3); form.code = c; const ci = document.querySelector('[data-f="code"]'); if (ci) ci.value = c; }
    if (form.err[k]) { delete form.err[k]; const s = el('cr-e-' + k); if (s) { s.textContent = ''; s.parentNode.classList.remove('bad'); } }
  }

  // ---------- season review + contract ----------
  function review() {
    H.enter();
    const st = H.CM.state, L = st.history[st.history.length - 1], s = L.stats;
    head('Season ' + L.index + ' Review', st.profile.name + ', ' + team(L.team).name, st.profile.number, L.team);
    let h = note() + confirmBox() + '<div class="cr-top"><div class="cr-stat"><span>Championship</span><b>' + (L.champ ? 'World Champion' : 'P' + L.pos) + '</b><small>' + s.pts + ' points</small></div><div class="cr-stat"><span>Team</span><b>P' + L.teamPos + '</b><small>constructors</small></div><div class="cr-stat"><span>Wins · podiums · poles</span><b>' + s.wins + ' · ' + s.podiums + ' · ' + s.poles + '</b><small>best finish ' + (s.bestP ? 'P' + s.bestP : '–') + '</small></div>'
      + '<div class="cr-stat cr-rep"><span>Reputation</span><b>' + r1(L.repEnd) + '<em>/100</em></b><div class="cr-bar"><i style="width:' + L.repEnd / 100 + '%"></i></div><small class="' + col(L.repEnd - L.repStart) + '">' + chg(L.repEnd - L.repStart) + ' over the season</small></div></div>';
    h += '<div class="cr-cols"><div><h3>What changed your reputation</h3><div class="cr-card cr-why"><p><span>The ' + env().rounds.length + ' races</span><b class="' + col(L.raceRep) + '">' + chg(L.raceRep) + '</b></p>' + L.lines.map(l => '<p><span>' + esc(l.t) + '</span><b class="' + col(l.d) + '">' + chg(l.d) + '</b></p>').join('') + '</div></div><div>';
    if (st.contract.left > 0) {
      h += '<h3>Contract</h3><div class="cr-card">' + sw(st.contract.team) + '<b>' + esc(team(st.contract.team).name) + '</b><p>' + years(st.contract.left) + ' left on your contract. You stay for season ' + H.CM.index + '.</p>' + btn('sign', 'Carry on', 'accent', '|1') + '</div>';
    } else {
      h += '<h3>Your offers</h3>' + st.offers.notes.map(n => '<p class="cr-dim">' + esc(n) + '</p>').join('') + st.offers.list.map(o => { const t = team(o.team), mate = env().mateOf(o.seat);
        return '<div class="cr-card">' + sw(o.team) + '<b>' + esc(t.name) + '</b> <em class="cr-tag">' + (o.kind === 'renew' ? 'Renewal' : 'New team') + '</em><p>' + esc(o.why) + '</p><p class="cr-dim">' + TIERS[t.tier] + ', car #' + t.rank + '. ' + (o.kind === 'move' ? 'You replace ' + esc(nm(o.seat)) + '. ' : '') + 'Teammate: ' + esc(mate ? mate.name : '–') + '.<br>Main objective: ' + esc(CAREER.objText(CAREER.objectivesFor(t, env().rounds.length)[0])) + '.</p><div class="row-opts">' + Array.from({ length: o.max }, (_, i) => btn('sign', 'Sign for ' + years(i + 1), i === 0 ? 'accent' : '', o.id + '|' + (i + 1))).join('') + '</div></div>'; }).join('');
    }
    h += '</div></div>' + totals(H.CM.totals()) + '<div class="cr-foot">' + btn('past', 'All results') + btn('export', 'Export career') + btn('retire', 'Retire') + '</div>';
    paint(h); show();
  }

  // ---------- on the race results ----------
  function raceHTML() {
    const L = H.CR.last; if (!L) return '';
    return (H.CR.warn ? '<div class="cr-msg bad">' + esc(H.CR.warn) + '</div>' : '') + '<div class="cr-res"><div class="cr-row"><span class="cr-grow">Reputation <b>' + r1(L.rep) + '</b></span><b class="' + col(L.row.d) + '">' + chg(L.row.d) + '</b></div>' + why(L.row) + (L.end ? '<p class="cr-dim">Season over. Your review and contract are waiting on the career screen.</p>' : '') + '</div>';
  }

  // ---------- files ----------
  function saveFile() {
    try {
      const st = H.CM.state, blob = new Blob([H.exportText()], { type: 'application/json' }), a = document.createElement('a');
      a.href = URL.createObjectURL(blob); a.download = 'outlap-career-' + st.profile.name.toLowerCase().replace(/[^a-z0-9]+/g, '-') + '-season-' + H.CM.index + '.json';
      document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
      msg = { text: 'Career exported to ' + a.download + '. A race you\'re part-way through is not in the file.' };
    } catch (e) { msg = { bad: 1, text: 'Export failed: ' + e.message }; }
    home();
  }
  function pickFile() {
    const i = document.createElement('input'); i.type = 'file'; i.accept = '.json,application/json';
    i.addEventListener('change', async () => { if (i.files && i.files[0]) loadText(await i.files[0].text()); });
    i.click();
  }
  let pending = null;
  function loadText(txt) {
    ask = null; msg = null;
    try {
      const x = CAREER.CareerManager.read(env(), txt), cur = H.CM.state;
      if (cur) { pending = txt; ask = { text: 'Import ' + x.career.profile.name + ', season ' + (x.career.history.length + 1) + '? ' + (cur.id === x.career.id ? 'It replaces this career as it stands now.' : cur.profile.name + ' moves to your finished careers.'), yes: 'doimport', label: 'Import' }; }
      else { H.importText(txt); msg = { text: 'Career imported: ' + x.career.profile.name + '.' }; }
    } catch (e) { msg = { bad: 1, text: 'Import failed: ' + e.message + '. Nothing was changed.' }; }
    home();
  }

  function onClick(ev) {
    const b = ev.target.closest ? ev.target.closest('[data-act]') : null; if (!b) return;
    const a = b.dataset.act, x = b.dataset.arg, keepMsg = a === 'row' || a === 'cdist';
    if (!keepMsg) msg = null; if (a !== 'row') { if (!['doretire', 'doimport', 'renew'].includes(a)) ask = null; }
    if (a === 'go') { ask = null; H.go(); }
    else if (a === 'restart') H.restartSeason();
    else if (a === 'row') { openRow = openRow === +x || (openRow == null && +x === H.CM.view.ledger.slice(-1)[0].round) ? -1 : +x; keepPos = true; home(); }
    else if (a === 'new') startForm();
    else if (a === 'team') { form.team = x; form.seat = null; delete form.err.seat; renderForm(); }
    else if (a === 'seat') { form.seat = x; delete form.err.seat; renderForm(); }
    else if (a === 'dist') { form.raceDist = x; renderForm(); }
    else if (a === 'goal') { const i = form.goals.indexOf(x); if (i >= 0) form.goals.splice(i, 1); else if (form.goals.length < 3) form.goals.push(x); renderForm(); }
    else if (a === 'create') { form.err = CAREER.CareerManager.check(env(), form); if (Object.keys(form.err).length) { renderForm(); const f = document.querySelector('.cr-f.bad input'); if (f) f.focus(); return; } const f = form; try { if (H.create(f)) form = null; } catch (e) { msg = { bad: 1, text: e.message }; } home(); }
    else if (a === 'home' || a === 'no') { form = null; pending = null; home(); }
    else if (a === 'standings') H.standings(); else if (a === 'past') H.past(); else if (a === 'menu') { H.menu(); }
    else if (a === 'settings') { openSet = !openSet; home(); const c = document.querySelector('.cr-set'); if (c && c.scrollIntoView) c.scrollIntoView({ block: 'center' }); }
    else if (a === 'cdist') { H.racePrefs.raceDist = x; H.CM.state.settings.raceDist = x; H.save(); home(); const c = document.querySelector('.cr-set'); if (c && c.scrollIntoView) c.scrollIntoView({ block: 'center' }); }
    else if (a === 'export') saveFile(); else if (a === 'import') pickFile();
    else if (a === 'retire') { ask = { text: 'End ' + H.CM.state.profile.name + '\'s career? It moves to your finished careers and can\'t be raced again.', yes: 'doretire', label: 'Retire' }; home(); }
    else if (a === 'renew') { ask = null; if (H.retire()) { H.leave(); startForm(); } else home(); }
    else if (a === 'doretire') { ask = null; const ok = H.retire(); if (ok) { H.leave(); msg = { text: 'Career ended. The results stay in Past Seasons.' }; } home(); }
    else if (a === 'doimport') { ask = null; const t = pending; pending = null; try { H.importText(t); msg = { text: 'Career imported.' }; } catch (e) { msg = { bad: 1, text: 'Import failed: ' + e.message + '. Your career is unchanged.' }; } home(); }
    else if (a === 'sign') { const [id, y] = x.split('|'); try { H.CM.sign(id, +y); H.save(); H.enter(); msg = { text: 'Signed. ' + team(H.CM.state.contract.team).name + ' is your team for season ' + H.CM.index + '.' }; } catch (e) { msg = { bad: 1, text: e.message }; } home(); }
  }

  return { init, home, newCareer, review, raceHTML, startForm, loadText, _form: () => form };
})();
