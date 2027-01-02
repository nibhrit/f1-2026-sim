// ============================================================
// Time Trial (2.2, BUILD 155) — what you see: choosing a circuit and a setup,
// the extra lines in the timing panel, and your laps afterwards with the
// leaderboard. main.js runs the session ("Time Trial" there); TRIAL
// (timetrial.js) holds the rules and the record book. Nothing is worked out here.
// ============================================================
const TRIALUI = (function () {
  'use strict';
  const el = id => document.getElementById(id);
  const esc = x => String(x == null ? '' : x).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const ls = (() => { try { return window.localStorage; } catch (e) { return null; } })(), idb = (() => { try { return window.indexedDB || null; } catch (e) { return null; } })();
  const book = new TRIAL.Book(ls);
  // ghosts: one recorded lap (about 70 KB) per personal best
  const ghosts = new REPLAY.Store(idb, 'outlap_trial_ghosts' + (window.OUTLAP_BETA ? '_beta' : ''), { keep: 300, bytes: 40e6 });
  let H = null, view = 'setup', sum = null, filter = null;
  const build = 155;
  const SEG = { cond: [['dry', 'Dry'], ['damp', 'Damp'], ['wet', 'Wet']], start: [['rolling', 'Rolling'], ['standing', 'Standing']], laps: [[0, 'No limit'], [3, '3'], [5, '5'], [10, '10']], ghost: [['pb', 'Personal best'], ['last', 'Last lap'], ['off', 'Off']] };
  const cfg = () => { const s = book.settings(), ok = (k, d) => (SEG[k].some(x => x[0] === s[k]) ? s[k] : d); return { track: H.tracks.some(t => t.id === s.track) ? s.track : H.tracks[0].id, team: H.teams[s.team] ? s.team : H.team(), cond: ok('cond', 'dry'), start: ok('start', 'rolling'), laps: ok('laps', 0), ghost: ok('ghost', 'pb') }; };
  const kindOf = c => (c.start === 'standing' ? 'standing' : 'flying');
  const t3 = x => (x == null ? '–' : H.time(x / 1000)), s3 = x => (x == null ? '–' : (x / 1000).toFixed(3)), sgn = d => (d >= 0 ? '+' : '−') + Math.abs(d).toFixed(3);
  const day = t => { const d = new Date(t); return isNaN(d) ? '' : d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }); };

  // ---------- ghosts ----------
  // the saved lap for a best, or null: gone, damaged, or recorded on a circuit that has changed since
  async function ghost(k, L) {
    const pb = book.pb(k); if (!pb) return null; const g = await ghosts.load(TRIAL.keyOf(k)), r = g.replay;
    if (!r || r.meta.track !== k.track || Math.abs(r.meta.L - L) > 3 || Math.abs(r.meta.ms - pb.ms) > 1) return null; return r;
  }
  function saveGhost(k, rep, time) { rep.meta = Object.assign({}, rep.meta, { id: TRIAL.keyOf(k), when: Date.now(), ms: Math.round(time * 1000), results: [] }); return ghosts.save(rep); }

  // ---------- choosing ----------
  function open() { view = 'setup'; render(); H.show('trial'); el('screen-trial').scrollTop = 0; const L = el('tt-tracks'), s = L.querySelector('.tt-trk.on'); if (s) { L.scrollTop = s.offsetTop - L.offsetTop - 60; L.scrollLeft = s.offsetLeft - L.offsetLeft - 60; } }
  const seg = (k, label, v) => '<div class="tt-opt"><span id="tt-l-' + k + '">' + label + '</span><div class="seg" role="group" aria-labelledby="tt-l-' + k + '">' + SEG[k].map(([x, t]) => '<button class="btn small' + (x === v ? ' selected' : '') + '" aria-pressed="' + (x === v) + '" data-k="' + k + '" data-v="' + x + '">' + t + '</button>').join('') + '</div></div>';
  function render() {
    const c = cfg(), def = H.tracks.find(t => t.id === c.track), k = Object.assign({}, c, { kind: kindOf(c) }), pb = book.pb(k), best = TRIAL.ideal(pb);
    el('tt-head').textContent = 'Time Trial'; el('tt-sub').textContent = 'Alone on the track, fresh tyres every lap. Only you and the clock.'; el('tt-back').innerHTML = '&larr; Home';
    el('tt-body').className = 'tt-setup'; el('tt-body').innerHTML = '<div id="tt-tracks" role="group" aria-label="Circuit">' + H.tracks.map(t => { const b = book.bestAt(t.id, c.team, c.cond); return '<button class="tt-trk' + (t.id === c.track ? ' on' : '') + '" aria-pressed="' + (t.id === c.track) + '" data-t="' + t.id + '">' + HOMEUI.trackSVG(t, 110, 76) + '<b>' + esc(t.name) + '</b><span>' + (b ? t3(b.ms) : 'No time yet') + '</span></button>'; }).join('') + '</div>'
      + '<div id="tt-side"><div class="tt-now"><h3>' + esc(def.name) + '</h3><p>' + esc(def.gp) + '</p>'
      + (pb ? '<dl><div><dt>Personal best</dt><dd>' + t3(pb.ms) + '</dd></div><div><dt>Best sectors</dt><dd class="s">' + pb.best.map(s3).join(' <i></i> ') + '</dd></div>' + (best != null && best * 1000 < pb.ms - 1 ? '<div><dt>If you put them together</dt><dd>' + H.time(best) + '</dd></div>' : '') + '</dl>' : '<p class="tt-none">No time here yet with this car, in these conditions, from this start. Your first clean lap sets it, and your ghost.</p>') + '</div>'
      + '<button class="btn accent" id="tt-go">Start</button>'
      + '<div class="tt-opts"><label class="tt-opt"><span>Car</span><select id="tt-team">' + Object.keys(H.teams).map(x => '<option value="' + x + '"' + (x === c.team ? ' selected' : '') + '>' + esc(H.teams[x].name) + '</option>').join('') + '</select></label>'
      + seg('cond', 'Track', c.cond) + seg('start', 'Start', c.start) + seg('laps', 'Laps', c.laps) + seg('ghost', 'Ghost', c.ghost)
      + '<label class="tt-opt"><span>Name on the board</span><input id="tt-name" maxlength="20" autocomplete="off" placeholder="' + esc(H.name() || 'You') + '" value="' + esc(book.name) + '"></label></div>'
      + boardHTML(c.track, { cond: c.cond, kind: kindOf(c) }, null) + '</div>';
    const q = s => el('tt-body').querySelectorAll(s); q('.tt-trk').forEach(b => b.addEventListener('click', () => set({ track: b.dataset.t }, '[data-t="' + b.dataset.t + '"]')));
    q('.tt-opt .btn').forEach(b => b.addEventListener('click', () => set({ [b.dataset.k]: b.dataset.k === 'laps' ? +b.dataset.v : b.dataset.v }, '[data-k="' + b.dataset.k + '"][data-v="' + b.dataset.v + '"]')));
    el('tt-team').addEventListener('change', e => set({ team: e.target.value }, '#tt-team')); el('tt-name').addEventListener('change', e => { book.setName(e.target.value); }); el('tt-go').addEventListener('click', go); boardWire();
  }
  // change one thing: the list keeps its place and the keyboard its button
  function set(x, back) { const L = el('tt-tracks'), y = L ? [L.scrollTop, L.scrollLeft] : [0, 0]; book.settings(x); filter = null; render(); const M = el('tt-tracks'); M.scrollTop = y[0]; M.scrollLeft = y[1]; const b = back && el('tt-body').querySelector(back); if (b) b.focus({ preventScroll: true }); }
  function go() { const n = el('tt-name'); if (n) book.setName(n.value || H.name()); const c = cfg(); book.settings(c); H.start(c); }

  // ---------- the leaderboard ----------
  function boardHTML(track, f, mine) {
    filter = f; const a = book.board(track, f);
    const pick = (k, list) => '<div class="seg" role="group">' + list.map(([v, t]) => '<button class="btn small' + (f[k] === v ? ' selected' : '') + '" aria-pressed="' + (f[k] === v) + '" data-b="' + k + '" data-v="' + v + '">' + t + '</button>').join('') + '</div>';
    return '<section class="tt-board" data-track="' + track + '"><h3>Leaderboard <small>on this device</small></h3><div class="tt-pick">' + pick('cond', SEG.cond) + pick('kind', [['flying', 'Flying lap'], ['standing', 'Standing start']]) + '</div>'
      + (a.length ? '<ol>' + a.slice(0, 20).map((e, i) => '<li' + (mine && e.id === mine ? ' class="me"' : '') + '><b>' + (i + 1) + '</b>' + (H.teams[e.team] ? H.swatch(e.team) : '') + '<span>' + esc(e.name) + '<small>' + esc(H.teams[e.team] ? H.teams[e.team].name : e.team) + ', ' + esc(day(e.at)) + (e.aids ? ', aids: ' + esc(e.aids) : ', no aids') + '</small></span><em>' + t3(e.ms) + '<small>' + (i ? '+' + ((e.ms - a[0].ms) / 1000).toFixed(3) : '') + '</small></em></li>').join('') + '</ol>' : '<p class="tt-none">Nobody has a time here yet.</p>') + '</section>';
  }
  function boardWire() {
    const s = el('tt-body').querySelector('.tt-board'); if (!s) return;
    s.querySelectorAll('[data-b]').forEach(b => b.addEventListener('click', () => { const f = Object.assign({}, filter, { [b.dataset.b]: b.dataset.v }), d = document.createElement('div'); d.innerHTML = boardHTML(s.dataset.track, f, sum && view === 'results' ? sum.mine : null); s.replaceWith(d.firstChild); boardWire(); const n = el('tt-body').querySelector('.tt-board [data-b="' + b.dataset.b + '"][data-v="' + b.dataset.v + '"]'); if (n) n.focus({ preventScroll: true }); }));
  }

  // ---------- during the session ----------
  function hud(tt) {
    const p = el('pb-time'); if (p) p.textContent = tt.pb ? t3(tt.pb.ms) : '--:--.---';
  }
  // the reason stays up until the next lap starts
  function lost(why) { const x = el('tt-line'), c = el('cur-time'); if (x) { x.textContent = why ? 'Lap invalid: ' + TRIAL.REASONS[why] : ''; x.classList.toggle('on', !!why); } if (c) c.classList.toggle('lost', !!why); }

  // ---------- afterwards ----------
  function results(tt) {
    const good = tt.laps.filter(l => l.ok), best = good.reduce((a, l) => (!a || l.time < a.time ? l : a), null), c = tt.cfg, kind = best ? best.kind : kindOf(c), pb = book.pb(Object.assign({}, c, { kind }));
    view = 'results'; sum = { mine: best && best.res && best.res.pb ? best.res.entry.id : pb ? (book.board(c.track, { cond: c.cond, kind }).find(e => e.name === (book.name || 'You') && e.team === c.team) || {}).id : null };
    const def = H.tracks.find(t => t.id === c.track), setup = H.teams[c.team].name + ', ' + TRIAL.COND[c.cond].name.toLowerCase() + ', ' + (c.start === 'standing' ? 'standing start' : 'rolling start'), rank = best ? book.board(c.track, { cond: c.cond, kind }).findIndex(e => e.id === sum.mine) + 1 : 0;
    const newPB = good.filter(l => l.res && l.res.pb).pop(), firstVs = good.find(l => l.vs != null), line = !best ? (tt.laps.length ? 'No clean lap this time.' : 'No lap finished.') : newPB ? (firstVs && newPB.res.gain != null ? 'A new personal best' + (good[0].vs != null ? ', ' + (-(newPB.time - (good[0].time - good[0].vs))).toFixed(3) + ' s quicker than when you started' : '') + '.' : 'Your first time here. That\'s your personal best.') : (best.time - pb.ms / 1000).toFixed(3) + ' s off your personal best, ' + t3(pb.ms) + '.';
    el('tt-head').textContent = best ? H.time(best.time) : 'Time Trial'; el('tt-sub').textContent = def.name + '. ' + setup; el('tt-back').innerHTML = '&larr; Change setup'; el('tt-body').className = 'tt-res';
    el('tt-body').innerHTML = '<div class="tt-l"><p class="tt-say">' + line + (rank ? ' P' + rank + ' on the board.' : '') + (!book.saved ? ' This browser could not save it.' : '') + '</p>'
      + (tt.laps.length ? '<table><thead><tr><th>Lap</th><th>Time</th><th>Sector 1</th><th>Sector 2</th><th>Sector 3</th><th>To your best</th></tr></thead><tbody>' + tt.laps.map(l => '<tr class="' + (l === best ? 'best' : '') + (l.ok ? '' : ' bad') + '"><td>' + l.no + (l.kind === 'standing' ? ' <small>standing</small>' : '') + '</td><td><b>' + H.time(l.time) + '</b></td>' + [0, 1, 2].map(i => '<td class="' + (l.res && l.res.sec[i] && !l.res.first ? 'pur' : '') + '">' + (l.sectors[i] ? l.sectors[i].toFixed(3) : '–') + '</td>').join('') + '<td>' + (!l.ok ? 'Invalid: ' + TRIAL.REASONS[l.why] : l.res && l.res.pb ? 'Personal best' : l.vs != null ? sgn(l.vs) : '') + '</td></tr>').join('') + '</tbody></table>' : '')
      + '<div class="tt-acts"><button class="btn accent" id="tt-again">Go again</button>' + (H.laps() ? '<button class="btn" id="tt-coach">Driving analysis</button>' : '') + '<button class="btn" id="tt-setup">Change setup</button><button class="btn" id="tt-menu">Main menu</button></div></div>'
      + boardHTML(c.track, { cond: c.cond, kind }, sum.mine);
    const on = (id, f) => { const b = el(id); if (b) b.addEventListener('click', f); }; on('tt-again', H.again); on('tt-coach', H.coach); on('tt-setup', open); on('tt-menu', H.menu); boardWire();
  }

  function init(h) {
    H = h; const b = el('btn-trial'); if (b) b.addEventListener('click', open); const k = el('tt-back'); if (k) k.addEventListener('click', () => (view === 'results' ? open() : H.menu()));
  }
  return { init, open, render, results, hud, lost, ghost, saveGhost, book, ghosts, build, cfg, get view() { return view; } };
})();
