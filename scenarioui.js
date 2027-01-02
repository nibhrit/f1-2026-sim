// ============================================================
// Scenarios (2.2, BUILD 156) — what you see: the list, the briefing, the
// objectives while you drive, and how it went. main.js sets the race up
// ("Scenarios" there); SCEN (scenarios.js) holds the definitions, judges the
// objectives and keeps your results. Nothing is decided here.
// ============================================================
const SCENUI = (function () {
  'use strict';
  const el = id => document.getElementById(id);
  const esc = x => String(x == null ? '' : x).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const ls = (() => { try { return window.localStorage; } catch (e) { return null; } })();
  const store = new SCEN.Store(ls), build = 156;
  let H = null, view = 'list', at = null, hudKey = '';
  const STAR = '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 1.6l2.6 5.4 5.9.8-4.3 4.1 1.05 5.9L10 15l-5.25 2.8 1.05-5.9L1.500 7.800l5.900-.8z"/></svg>';
  const stars = (n, of) => '<span class="sn-stars" role="img" aria-label="' + n + ' of ' + of + ' stars">' + Array.from({ length: of }, (_, i) => '<i class="' + (i < n ? 'on' : '') + '">' + STAR + '</i>').join('') + '</span>';
  const track = d => H.tracks.find(t => t.id === d.track), nm = id => (H.driver(id) || { name: id }).name;
  const tyre = a => a[0].charAt(0).toUpperCase() + a[0].slice(1) + 's' + (!a[1] ? ', new' : a[1] < 0.35 ? ', nearly new' : a[1] < 0.65 ? ', used' : ', worn');
  const level = d => '<span class="sn-lv l' + d.level + '">' + SCEN.LEVELS[d.level] + '</span>';
  const where = d => { const s = d.start; return s.kind === 'laps' ? d.laps + ' flying laps, alone on track' : s.kind === 'grid' ? SCEN.ord(s.pos) + ' of ' + (s.cars || 22) + ' on the grid, ' + d.laps + ' laps' : SCEN.ord(s.pos) + (s.kind === 'sc' ? ' behind the safety car' : ' and already racing') + ', lap ' + s.lap + ' of ' + d.laps; };
  function bestLine(d) { const x = store.get(d.id), b = x.best; if (!b) return x.tries ? 'Tried ' + x.tries + (x.tries === 1 ? ' time' : ' times') : 'Not tried yet'; return 'Best: ' + (d.start.kind === 'laps' ? H.time(b.lap || b.time) : SCEN.ord(b.pos)); }
  function shell(head, sub, back, cls, html) { el('sn-head').textContent = head; el('sn-sub').textContent = sub; el('sn-back').innerHTML = '&larr; ' + back; el('sn-body').className = cls; el('sn-body').innerHTML = html; }
  const on = (id, f) => { const b = el(id); if (b) b.addEventListener('click', f); };

  // ---------- the list ----------
  function open(id) {
    H.leave(); view = 'list'; const r = store.rank();
    shell('Scenarios', 'Short races with one job to do. Pick any; they are all open.', 'Home', 'sn-list',
      '<div class="sn-rank"><b>' + esc(r.name) + '</b><span>' + store.total + ' of ' + store.of + ' stars</span><span>' + store.won + ' of ' + SCEN.DEFS.length + ' completed</span>' + (r.next ? '<span>' + r.next.left + ' more to ' + esc(r.next.name) + '</span>' : '') + (store.locked ? '<span class="bad">Your scenario results were saved by a newer version of the game, so they are not shown or changed here.</span>' : '') + '</div>'
      + '<div class="sn-cards">' + SCEN.DEFS.map(d => '<button class="sn-card' + (store.get(d.id).wins ? ' done' : '') + '" data-id="' + d.id + '">' + HOMEUI.trackSVG(track(d), 110, 76) + '<span class="sn-tags">' + level(d) + '<span>' + esc(d.tag) + '</span></span><b>' + esc(d.title) + '</b><span class="sn-line">' + esc(d.line) + '</span><span class="sn-foot">' + stars(store.stars(d.id), store.max(d.id)) + '<span>' + esc(bestLine(d)) + '</span></span></button>').join('') + '</div>');
    el('sn-body').querySelectorAll('.sn-card').forEach(b => b.addEventListener('click', () => brief(b.dataset.id))); H.show('scen'); el('screen-scen').scrollTop = 0;
    const b = id && el('sn-body').querySelector('[data-id="' + id + '"]'); if (b) { if (b.scrollIntoView) b.scrollIntoView({ block: 'nearest' }); b.focus({ preventScroll: true }); }
  }

  // ---------- the briefing ----------
  function brief(id) {
    const d = SCEN.get(id); if (!d) return open(); H.leave(); view = 'brief'; at = id;
    const t = track(d), c = H.ctx(d), s = d.start, drv = H.driver(d.seat), x = store.get(id), got = i => x.wins && x.bonus[i], row = (k, v) => '<div><dt>' + k + '</dt><dd>' + v + '</dd></div>';
    // the cars around you that the scenario names, with their gap to you
    const gap = (a, i) => (a.slice(0, i + 1).every(y => y.gap != null) ? a.slice(0, i + 1).reduce((n, y) => n + y.gap, 0).toFixed(1) + ' s' : '');
    const near = (s.ahead || []).slice(0, 3).map((a, i) => [s.pos - 1 - i, a, 'ahead', gap(s.ahead, i)]).reverse().concat([[s.pos, { id: d.seat }, 'you']], (s.behind || []).slice(0, 2).map((a, i) => [s.pos + 1 + i, a, 'behind', gap(s.behind, i)])).filter(r => r[0] > 0 && r[1].id);
    shell(d.title, t.name + ', ' + t.gp, 'Scenarios', 'sn-brief',
      '<div class="sn-l"><p class="sn-tags">' + level(d) + '<span>' + esc(d.tag) + '</span><span>about ' + d.mins + ' minutes</span></p><p class="sn-say">' + esc(d.brief) + '</p>'
      + '<h3>To complete it</h3><ul class="sn-goals">' + d.goals.map(o => '<li><b>' + esc(SCEN.say(o, c)) + (SCEN.note(o) ? '<small>' + esc(SCEN.note(o)) + '</small>' : '') + '</b></li>').join('') + '</ul>'
      + '<h3>A star more for each</h3><ul class="sn-goals bonus">' + d.bonus.map((o, i) => '<li class="' + (got(i) ? 'got' : '') + '"><i class="' + (got(i) ? 'on' : '') + '">' + STAR + '</i><span>' + esc(SCEN.say(o, c)) + '</span></li>').join('') + '</ul>'
      + '<p class="sn-tip"><b>Tip.</b> ' + esc(d.tip) + '</p><div class="sn-acts"><button class="btn accent" id="sn-go">Start</button></div></div>'
      + '<div class="sn-r"><div class="sn-map">' + HOMEUI.trackSVG(t, 330, 190) + '</div><dl>'
      + row('You', H.swatch(drv.team) + '<span>' + esc(drv.name) + ', ' + esc(H.teams[drv.team].name) + '</span>') + row('Start', esc(where(d))) + row('Track', esc(SCEN.WEATHER[d.weather].name)) + row('Your tyres', esc(tyre(s.tyre)))
      + (s.kind === 'laps' ? '' : row('AI level', esc(H.ai()) + '<small>your setting, the same as every mode</small>'))
      + row('Your best', x.best ? stars(store.stars(id), store.max(id)) + '<span>' + esc(bestLine(d).replace('Best: ', '')) + (x.best.ai && s.kind !== 'laps' ? '<small>AI ' + esc(x.best.ai) + '</small>' : '') + '</span>' : esc(bestLine(d))) + '</dl>'
      + (near.length > 1 ? '<h3>Around you</h3><ol class="sn-near">' + near.map(([p, a, w, g]) => '<li class="' + (w === 'you' ? 'me' : '') + '"><b>' + p + '</b>' + H.swatch(H.driver(a.id).team) + '<span>' + esc(w === 'you' ? 'You' : nm(a.id)) + '</span><small>' + (w === 'you' ? '' : [g ? g + ' ' + w : '', a.tyre ? esc(tyre(a.tyre).toLowerCase()) : ''].filter(Boolean).join(', ')) + '</small></li>').join('') + '</ol>' : '') + '</div>');
    on('sn-go', () => H.start(id)); H.show('scen'); el('screen-scen').scrollTop = 0; el('sn-go').focus({ preventScroll: true });
  }

  // ---------- while you drive ----------
  // one line for each thing you must do, and the bonuses under it. Redrawn only when something changed
  const SIGN = { ok: '&#10003;', fail: '&#10005;', open: '' };
  const cls = g => (g.state === 'ok' ? 'ok' : g.state === 'fail' ? 'fail' : g.now ? 'now' : 'not');
  function hud(run, fresh) {
    const box = el('scn-hud'); if (!box) return;
    const line = (g, b) => '<li class="' + (b ? 'b ' : '') + cls(g) + '"><i>' + SIGN[g.state] + '</i><span>' + esc(g.text) + '</span><em>' + (g.state === 'open' ? esc(g.live) : g.state === 'ok' ? 'done' : b ? 'missed' : 'failed') + '</em></li>';
    const h = '<ul>' + run.goals.map(g => line(g, false)).join('') + run.bonus.map(g => line(g, true)).join('') + '</ul>'; if (!fresh && h === hudKey) return; hudKey = h; box.innerHTML = h;
  }

  // ---------- afterwards ----------
  function reason(r) {
    const low = x => x.charAt(0).toLowerCase() + x.slice(1), left = r.bonus.filter(b => !b.got).length;
    if (r.ok) return !left ? 'Everything done, bonuses included.' : 'Job done. ' + (left === 1 ? 'One bonus is' : 'Two bonuses are') + ' still out there.';
    if (r.status === 'dnf') return 'Your race ended early' + (r.out ? ': ' + String(r.out).toLowerCase() : '') + '.'; if (r.status === 'dsq') return 'Disqualified: you never made the pit stop you owed.';
    const bad = r.goals.filter(g => g.state === 'fail' && !g.cut); return bad.length ? 'You missed: ' + bad.map(g => low(g.text)).join('; ') + '.' : 'Not this time.';
  }
  function results(r) {
    const d = SCEN.get(r.id), t = track(d), s = r.saved, n = store.next(r.id), timed = d.start.kind === 'laps', row = (k, v) => (v ? '<div><dt>' + k + '</dt><dd>' + v + '</dd></div>' : ''); view = 'results'; at = r.id;
    const li = (g, b) => '<li class="' + (b ? (g.got ? 'ok' : 'fail') : g.state) + '"><i>' + (b ? STAR : SIGN[g.state] || '') + '</i><span>' + esc(g.text) + '</span><em>' + (b ? (g.got ? 'Earned' : g.state === 'ok' ? 'Done, but the scenario has to be completed too' : 'Missed') : g.state === 'ok' ? 'Done' : g.cut ? 'Not reached' : 'Missed') + '</em></li>';
    const news = []; if (s.first) news.push('Badge earned: <b>' + esc(d.badge) + '</b>'); if (s.rankUp) news.push('New rank: <b>' + esc(s.rankUp) + '</b>'); if (r.ok && s.best && !s.first) news.push('Your best result yet');
    if (!s.saved) news.push(store.locked ? 'Not saved: your results belong to a newer version of the game' : 'This browser could not save it');
    shell(r.ok ? 'Scenario complete' : 'Not this time', d.title + ', ' + t.name, 'Scenarios', 'sn-res ' + (r.ok ? 'won' : 'lost'),
      '<div class="sn-l"><div class="sn-big">' + stars(r.stars, store.max(r.id)) + '<p class="sn-say">' + esc(reason(r)) + '</p></div>' + (news.length ? '<p class="sn-news">' + news.join('<br>') + '</p>' : '')
      + '<ul class="sn-goals res">' + r.goals.map(g => li(g, false)).join('') + r.bonus.map(g => li(g, true)).join('') + '</ul>'
      + '<div class="sn-acts"><button class="btn' + (r.ok ? '' : ' accent') + '" id="sn-again">Try again</button>' + (n ? '<button class="btn' + (r.ok ? ' accent' : '') + '" id="sn-next">Next: ' + esc(n.title) + '</button>' : '') + (H.laps() ? '<button class="btn" id="sn-coach">Driving analysis</button>' : '') + '<button class="btn" id="sn-all">All scenarios</button></div></div>'
      + '<div class="sn-r"><dl>' + (timed ? '' : row('Position', r.status === 'run' ? SCEN.ord(r.pos) + '<small>of ' + r.of + ', started ' + SCEN.ord(r.start) + '</small>' : r.status === 'dsq' ? 'Disqualified' : 'Did not finish')) + row('Best lap', r.lap ? H.time(r.lap) : timed ? 'No clean lap' : '') + row('Time', H.time(r.time))
      + row('Your best', store.get(r.id).best ? esc(bestLine(d).replace('Best: ', '')) + '<small>' + store.stars(r.id) + ' of ' + store.max(r.id) + ' stars so far</small>' : 'Not completed yet') + row('Attempts', String(store.get(r.id).tries)) + '</dl></div>');
    on('sn-again', () => H.start(r.id)); on('sn-next', () => brief(n.id)); on('sn-coach', H.coach); on('sn-all', () => open(r.id));
    const f = el(r.ok && n ? 'sn-next' : 'sn-again'); if (f) setTimeout(() => f.focus({ preventScroll: true }), 0);
  }

  function home() { const x = el('hm-scen-sub'); if (x) x.textContent = store.total ? store.total + ' of ' + store.of + ' stars' : 'Ten short challenges'; }
  function init(h) { H = h; home(); on('btn-scen', () => open()); on('sn-back', () => { if (view === 'list') { home(); H.menu(); } else open(at); }); }
  return { init, open, brief, hud, results, home, store, build, get view() { return view; } };
})();
