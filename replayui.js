// ============================================================
// Race replay (2.2, BUILD 154) — what you see: the viewer over the race picture,
// the Replays list in Records and statistics, and the button on the results.
// main.js draws the cars and owns the cameras (see "race replay" there);
// REPLAY (replay.js) holds the recording. This file only shows and steers.
// ============================================================
const REPLAYUI = (function () {
  'use strict';
  const el = id => document.getElementById(id);
  const esc = x => String(x == null ? '' : x).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const clock = s => { s = Math.max(0, Math.floor(s)); const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), q = String(s % 60).padStart(2, '0'); return h ? h + ':' + String(m).padStart(2, '0') + ':' + q : m + ':' + q; };
  const idb = (() => { try { return window.indexedDB || null; } catch (e) { return null; } })();
  const store = new REPLAY.Store(idb, 'outlap_replays' + (window.OUTLAP_BETA ? '_beta' : ''), window.OUTLAP_LOWQ ? { keep: 6, bytes: 35e6 } : null);
  let H = null, back = null, rep = null, ev = [], tab = 'top', hudT = 0, rows = [], shown = '', drag = false, resume = false;

  // ---------- opening and closing ----------
  const load = (t, m, btn) => { el('rp-load').classList.toggle('hidden', !t); el('rp-load-t').textContent = t || ''; el('rp-load-m').textContent = m || ''; el('rp-load-x').classList.toggle('hidden', !btn); if (btn) el('rp-load-x').focus(); };
  const soon = f => new Promise(r => setTimeout(() => r(f()), 40));             // (lets the message appear before the work starts)
  // what: a replay in memory, or the id of a saved one. onBack: where the back button goes
  async function open(what, onBack) {
    back = onBack; load('Opening the replay', '');
    let r = what, err = null;
    if (typeof what === 'string') { const g = await store.load(what); if (g.error) err = g.error; else r = g.replay; } else err = REPLAY.problem(what);
    if (err) { fail(err); return false; }
    try { await soon(() => { err = H.open(r); }); } catch (e) { console.warn('[replay]', e); err = 'This replay could not be opened.'; try { H.close(); } catch (x) {} }
    if (err) { fail(err); return false; }
    rep = r; try { ev = REPLAY.index(r); } catch (e) { console.warn('[replay] highlights', e); ev = []; }
    H.show(null); build(); load(null); el('replay').classList.remove('hidden'); el('rp-play').focus();
    return true;
  }
  function fail(m) { rep = null; load('Can\'t play this replay', m, true); }
  function close() {
    if (!rep) { load(null); const f = back; back = null; if (f) f(); return; }
    el('replay').classList.add('hidden'); rep = null; ev = []; rows = []; shown = ''; el('rp-list').innerHTML = el('rp-marks').innerHTML = el('rp-order').innerHTML = ''; H.close();
    const f = back; back = null; if (f) f();
  }

  // ---------- the viewer ----------
  function build() {
    const m = rep.meta, P = H.RP.p, span = P.to - P.from;
    el('rp-gp').textContent = m.gp; el('rp-t1').textContent = clock(span);
    el('rp-seek').max = Math.round(span * 10); el('rp-seek').value = 0;
    el('rp-driver').innerHTML = m.cars.map((c, k) => [c, k]).sort((a, b) => a[0].name.localeCompare(b[0].name)).map(([c, k]) => '<option value="' + k + '">' + esc(c.name) + (c.me ? ' (you)' : '') + '</option>').join('');
    el('rp-order').innerHTML = m.cars.map(() => '<li><button><i></i><span></span><em></em></button></li>').join(''); rows = [...el('rp-order').querySelectorAll('button')];
    rows.forEach(b => b.addEventListener('click', () => { if (b._k != null) follow(b._k); }));
    el('rp-marks').innerHTML = ev.filter(e => e.top).map(e => '<i class="' + e.type + '" style="left:' + ((e.t - P.from) / span * 100).toFixed(2) + '%"></i>').join('');
    tab = ev.some(e => e.top) ? 'top' : 'sum'; panel(!document.body.classList.contains('short') && window.innerWidth > 900); tabs();
    el('rp-driver').value = H.followed(); speed(1); cam('tv'); play(true); hudT = 0; frame();
  }
  function tabs() {
    el('rp-tabs').querySelectorAll('button').forEach(b => b.classList.toggle('selected', b.dataset.tab === tab));
    const L = el('rp-list'); L.scrollTop = 0; shown = '';
    if (tab === 'sum') { L.innerHTML = summary(); return; }
    const list = tab === 'top' ? ev.filter(e => e.top) : ev;
    L.innerHTML = list.length ? list.map(e => '<button class="rp-ev ' + e.type + '" data-i="' + ev.indexOf(e) + '"><b>' + REPLAY.TYPES[e.type] + '</b><small>Lap ' + e.lap + ', ' + clock(e.t - rep.meta.from) + '</small><span>' + esc(e.text) + '</span></button>').join('')
      : '<p class="rp-empty">' + (tab === 'top' ? 'A quiet one: nothing stood out in this race. Everything that happened is under All events.' : 'Nothing happened while this was recorded.') + '</p>';
  }
  function summary() {
    const m = rep.meta, n = t => ev.filter(e => e.type === t).length, f = (l, v) => '<div><dt>' + l + '</dt><dd>' + v + '</dd></div>', r = m.results || [], me = r.findIndex(x => x.me);
    return '<dl class="rp-sum">' + (me >= 0 ? f('You finished', r[me].st === 'run' ? 'P' + (me + 1) : r[me].st === 'dsq' ? 'Disqualified' : 'Out') : '') + f('Laps', m.laps) + f('Overtakes', n('pass')) + f('Pit stops', n('pit')) + f('Contact', n('contact') + n('hit')) + f('Safety cars', n('sc') + n('vsc')) + '</dl>'
      + (m.early ? '<p class="rp-empty">This race was ended early. The replay stops there, and the result below is the projected one.</p>' : '') + (m.from > 5 ? '<p class="rp-empty">The race was resumed from a save, so the replay starts on lap ' + firstLap() + '.</p>' : '')
      + '<ol class="rp-res">' + r.map((x, i) => '<li class="' + (x.me ? 'me' : '') + '"><b>' + (i + 1) + '</b>' + H.swatch(x.team) + '<span>' + esc(x.name) + '</span><em>' + esc(x.text) + '</em></li>').join('') + '</ol>';
  }
  const firstLap = () => { const P = H.RP.p, o = {}; P.raw(0, 0, o); return Math.max(1, Math.min(rep.meta.laps, Math.floor(o.dist / rep.meta.L) + 1)); };
  function panel(on) { el('rp-panel').classList.toggle('hidden', !on); el('rp-panel-btn').setAttribute('aria-expanded', on); el('replay').classList.toggle('open', on); el('rp-panel-btn').textContent = on && window.innerWidth <= 900 ? 'Close' : 'Highlights'; }
  function play(on) { const R = H.RP; if (on && R.t >= R.p.to - 0.01) H.seek(R.p.from); R.playing = on; el('rp-play').textContent = on ? 'Pause' : 'Play'; }
  function speed(v) { H.RP.speed = v; el('rp-speed').querySelectorAll('button').forEach(b => b.classList.toggle('selected', +b.dataset.v === v)); }
  function cam(v) { H.RP.cam = v; H.RP.cut = true; el('rp-cam').querySelectorAll('button').forEach(b => b.classList.toggle('selected', b.dataset.v === v)); }
  function follow(k) { H.follow(k); el('rp-driver').value = k; hudT = 0; }
  function seek(t) { H.seek(t); hudT = 0; }
  function jump(e) { if (e.cars.length && !e.cars.includes(H.followed())) follow(e.cars[0]); seek(e.go); play(true); if (window.innerWidth <= 900) panel(false); }
  // the next or previous thing in the list you're looking at
  function step(d) { const L = ev.filter(e => tab !== 'top' || e.top), t = H.RP.t, e = d > 0 ? L.find(x => x.go > t + 0.5) : L.filter(x => x.go < t - 2).pop(); if (e) jump(e); else if (d < 0) seek(H.RP.p.from); }

  // once a drawn frame; the numbers five times a second
  function frame() {
    if (!rep) return; const R = H.RP, P = R.p, now = performance.now(); if (now - hudT < 200) return; hudT = now;
    const t = R.t - P.from; el('rp-t0').textContent = clock(t); if (!drag) el('rp-seek').value = Math.round(t * 10); el('rp-seek').setAttribute('aria-valuetext', clock(t) + ' of ' + clock(P.to - P.from));
    if (!R.playing && el('rp-play').textContent !== 'Play') el('rp-play').textContent = 'Play';
    const ord = P.order(), who = H.followed(), lead = P.lapOf(ord[0]); el('rp-lap').textContent = 'Lap ' + lead + ' of ' + rep.meta.laps;
    const fl = { sc: 'Safety car', scIn: 'Safety car in this lap', restart: 'Restart', vsc: 'Virtual safety car', vscEnding: 'VSC ending', red: 'Red flag' }[P.env.rc] || (P.env.rain && P.env.wet > 0.1 ? 'Rain' : ''), F = el('rp-flag'); F.classList.toggle('hidden', !fl); F.classList.toggle('wet', fl === 'Rain'); if (F.textContent !== fl) F.textContent = fl;
    rows.forEach((b, i) => { const k = ord[i], c = rep.meta.cars[k], q = P.cars[k], s = q.ret ? 'OUT' : q.inPit ? 'PIT' : q.fin ? 'FIN' : ''; if (b._k !== k) { b._k = k; b.firstChild.style.background = teamCol(c.team); b.children[1].textContent = (i + 1) + '  ' + c.code; b.setAttribute('aria-label', 'P' + (i + 1) + ' ' + c.name + '. Follow'); }
      if (b.children[2].textContent !== s) b.children[2].textContent = s; b.className = (k === who ? 'on' : '') + (c.me ? ' me' : '') + (q.ret ? ' out' : ''); });
    // what's happening now, and where you are in the list
    const e = ev.filter(x => x.go <= R.t && R.t <= (x.until || x.t + 5)).sort((a, b) => b.score - a.score)[0], c = rep.meta.cars[who], line = e ? e.text : c.name + ', P' + (ord.indexOf(who) + 1) + (P.cars[who].ret ? ', out' : P.cars[who].fin ? ', finished' : ', lap ' + P.lapOf(who) + ', sector ' + P.sectorOf(who)); if (el('rp-now').textContent !== line) { el('rp-now').textContent = line; el('rp-now').classList.toggle('ev', !!e); }
    const key = e ? String(ev.indexOf(e)) : ''; if (key !== shown) { shown = key; el('rp-list').querySelectorAll('.rp-ev').forEach(b => { const on = b.dataset.i === key; b.classList.toggle('on', on); if (on && R.playing && b.scrollIntoView && !el('rp-list').matches(':hover')) b.scrollIntoView({ block: 'nearest' }); }); }
  }
  const teamCol = t => { const d = document.createElement('div'); d.innerHTML = H.swatch(t); const s = d.firstChild && d.firstChild.style; return (s && (s.background || s.backgroundColor)) || '#7d8896'; };

  // ---------- the button on the results screen ----------
  function button(race) {
    const b = el('btn-replay'); if (!b || !H) return; if (race != null) b._race = race; const R = H.REC, on = b._race && !!R.last; b.classList.toggle('hidden', !on); if (!on) return;
    el('btn-replay-sub').textContent = { saving: 'Saving it on this device', saved: 'Saved on this device', full: 'Not saved: this browser\'s storage is full', unsaved: 'Not saved: this browser keeps no replays' }[R.note] || '';
  }

  // ---------- Replays, in Records and statistics ----------
  function list(body, still) {
    body.innerHTML = '<div class="ps-empty" role="status">Looking for replays</div>';
    store.list().then(all => {
      if (!still()) return; body.innerHTML = '';
      if (!all.length) { body.innerHTML = '<div class="ps-empty">' + (!idb ? 'This browser keeps no replays.' : H.mode() === 'off' ? 'No replays yet. Recording is off: turn on Replays in Settings, under Graphics and controls.' : 'No replays yet. Finish a race and it will be here.') + '</div>'; return; }
      const mb = x => (x / 1e6).toFixed(x < 1e7 ? 1 : 0) + ' MB';
      all.forEach(c => { const d = document.createElement('div'); d.className = 'rp-row'; const when = new Date(c.when);
        d.innerHTML = '<div><b>' + esc(c.gp) + '</b><span>' + when.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) + ', ' + c.laps + ' laps' + ({ career: ', career', season: ', season', h2h: ', head to head' }[c.kind] || '') + (c.early ? ', ended early' : '') + '</span></div>'
          + '<div><b>' + (c.pos ? 'P' + c.pos : '–') + '</b><span>' + esc(c.me ? c.me.name : '') + '</span></div><span class="rp-size">' + mb(c.bytes || 0) + '</span><button class="btn small accent">Watch</button><button class="btn small" aria-label="Delete the ' + esc(c.gp) + ' replay">Delete</button>';
        const [w, x] = d.querySelectorAll('button'); w.addEventListener('click', () => open(c.id, () => { H.show('seasons'); list(body, still); }));
        // asks once, in place
        x.addEventListener('click', () => { if (!x._ask) { x._ask = setTimeout(() => { x._ask = null; x.textContent = 'Delete'; }, 4000); x.textContent = 'Delete it?'; return; } clearTimeout(x._ask); store.remove(c.id).then(() => { if (H.REC.last && H.REC.last.meta.id === c.id) { H.REC.last = null; button(); } if (still()) list(body, still); }); });
        body.appendChild(d); });
      const f = document.createElement('p'); f.className = 'rp-foot'; f.textContent = mb(all.reduce((a, c) => a + (c.bytes || 0), 0)) + ' used. The newest ' + store.lim.keep + ' are kept; older ones make room for new.'; body.appendChild(f);
    });
  }

  function init(h) {
    H = h; const on = (id, ev, f) => { const b = el(id); if (b) b.addEventListener(ev, f); };
    if (!el('replay')) return;
    on('btn-replay', 'click', () => { if (H.REC.last) open(H.REC.last, () => H.show('results')); });
    on('rp-back', 'click', close); on('rp-load-x', 'click', close); on('rp-play', 'click', () => play(!H.RP.playing)); on('rp-restart', 'click', () => { seek(H.RP.p.from); play(true); });
    on('rp-prev', 'click', () => step(-1)); on('rp-next', 'click', () => step(1)); on('rp-panel-btn', 'click', () => panel(el('rp-panel').classList.contains('hidden')));
    on('rp-speed', 'click', e => { if (e.target.dataset.v) speed(+e.target.dataset.v); }); on('rp-cam', 'click', e => { if (e.target.dataset.v) cam(e.target.dataset.v); });
    on('rp-tabs', 'click', e => { if (e.target.dataset.tab) { tab = e.target.dataset.tab; tabs(); } }); on('rp-list', 'click', e => { const b = e.target.closest('.rp-ev'); if (b) jump(ev[+b.dataset.i]); });
    on('rp-driver', 'change', e => follow(+e.target.value));
    // dragging the timeline: the picture follows, and play goes on from where you let go
    const s = el('rp-seek'), grab = () => { if (!drag) { drag = true; resume = H.RP.playing; H.RP.playing = false; } }, drop = () => { if (!drag) return; drag = false; if (resume) play(true); };
    s.addEventListener('pointerdown', grab); s.addEventListener('input', () => { if (rep) { H.seek(H.RP.p.from + s.value / 10); hudT = 0; } }); ['pointerup', 'pointercancel', 'change', 'blur'].forEach(t => s.addEventListener(t, drop));
    window.addEventListener('keydown', e => {
      if (!rep || e.metaKey || e.ctrlKey || e.altKey) return; const tag = e.target && e.target.tagName; if (e.code === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); return; }
      if (tag === 'SELECT') return; const R = H.RP, k = e.code;
      if (k === 'Space') { if (tag === 'BUTTON' && e.target.id !== 'rp-play') return; play(!R.playing); } else if (k === 'KeyK') play(!R.playing);
      else if (k === 'ArrowLeft' || k === 'ArrowRight') { if (e.target === s) return; seek(R.t + (k === 'ArrowLeft' ? -5 : 5)); } else if (k === 'Home') seek(R.p.from);
      else if (k === 'KeyN') step(1); else if (k === 'KeyP') step(-1); else if (k === 'KeyC') { const a = ['tv', 'track', 'chase', 'onboard', 'cockpit']; cam(a[(a.indexOf(R.cam) + 1) % a.length]); } else return;
      e.preventDefault(); e.stopPropagation();
    }, true);
    document.addEventListener('visibilitychange', () => { if (document.hidden && rep && H.RP.playing) play(false); });
  }
  return { init, open, close, frame, list, button, store, get events() { return ev; }, get on() { return !!rep; } };
})();
