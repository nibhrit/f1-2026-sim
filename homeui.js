// ============================================================
// Home screen (2.2): the career dashboard at the top, a line of live status
// on Season, Garage and Records, and the settings sheet. Reads only: main.js
// hands it the facts and the actions (see HOMEUI.init at the end of main.js).
// ============================================================
const HOMEUI = (function () {
  'use strict';
  let H = null;
  const el = id => document.getElementById(id);
  const esc = x => String(x == null ? '' : x).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const n1 = x => (x / 100).toFixed(1);
  const still = () => { try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) { return true; } };

  // a circuit as an SVG outline with its start line, and a dot that drives one lap
  function trackSVG(def, W, Ht) {
    const p = def.points; if (!p || !p.length) return '';
    let a = 1e9, b = -1e9, c = 1e9, d = -1e9;
    p.forEach(q => { a = Math.min(a, q.x); b = Math.max(b, q.x); c = Math.min(c, q.z); d = Math.max(d, q.z); });
    const m = 8, s = Math.min((W - 2 * m) / (b - a), (Ht - 2 * m) / (d - c)), ox = (W - (b - a) * s) / 2, oz = (Ht - (d - c) * s) / 2;
    const q = p.map(v => [ox + (v.x - a) * s, oz + (v.z - c) * s]), f = v => v[0].toFixed(1) + ' ' + v[1].toFixed(1);
    const path = 'M' + q.map(f).join('L') + 'Z', dx = q[1][0] - q[0][0], dy = q[1][1] - q[0][1], L = Math.hypot(dx, dy) || 1, nx = -dy / L * 8, ny = dx / L * 8;
    return '<svg class="hm-track" viewBox="0 0 ' + W + ' ' + Ht + '" aria-hidden="true"><path class="t0" d="' + path + '"/><path class="t1" d="' + path + '"/>'
      + '<line class="sf" x1="' + (q[0][0] - nx).toFixed(1) + '" y1="' + (q[0][1] - ny).toFixed(1) + '" x2="' + (q[0][0] + nx).toFixed(1) + '" y2="' + (q[0][1] + ny).toFixed(1) + '"/>'
      + (still() ? '' : '<circle class="dot" r="6" opacity="0"><set attributeName="opacity" to="1" begin="0.4s" fill="freeze"/><animateMotion dur="7s" begin="0.4s" fill="freeze" path="' + path + '"/></circle>') + '</svg>';
  }
  const stat = (l, v, x) => '<div><span>' + l + '</span><b>' + v + (x ? ' <small>' + x + '</small>' : '') + '</b></div>';
  const place = r => r.st === 'run' ? 'P' + r.p : r.st.toUpperCase();

  function careerHTML(c) {
    const next = c.next, done = c.rounds.map(r => r);
    let h = '<div class="hm-who"><div class="hm-no"><span>' + esc(c.number) + '</span></div><div><b>' + esc(c.name) + '</b><span>' + esc(c.teamName) + ', season ' + (c.phase === 'review' ? c.reviewed : c.season) + '</span></div></div>';
    if (c.phase === 'review') h += '<div class="hm-next solo"><div><h2>Season ' + c.reviewed + ' is over</h2><p>' + (c.champ ? 'You are the World Champion.' : 'You finished P' + c.finalPos + '.') + ' Your review and next contract are ready.</p></div></div>';
    else if (next) h += '<div class="hm-next"><div><h2>' + esc(next.gp) + '</h2><p>Round ' + next.round + ' of ' + c.total + ', ' + esc(next.name) + '</p></div>' + trackSVG(next, 190, 150) + '</div>';
    if (c.phase !== 'review') {
      const say = done.length ? done.length + ' of ' + c.total + ' rounds raced. ' + done.map(r => 'Round ' + r.round + ', ' + place(r)).join('. ') : 'No rounds raced yet';
      h += '<div class="hm-season" role="img" aria-label="' + esc(say) + '">';
      for (let i = 1; i <= c.total; i++) { const r = done.find(x => x.round === i);
        h += r ? '<i class="done' + (r.st === 'run' && r.p <= 10 ? ' pts' : '') + '" style="--h:' + (r.st === 'run' ? ((c.cars - r.p) / (c.cars - 1)).toFixed(2) : 0) + '" title="' + esc(r.gp + ': ' + place(r)) + '"></i>' : '<i' + (next && next.round === i ? ' class="next"' : '') + '></i>'; }
      h += '</div>';
    }
    const last = done[done.length - 1];
    h += '<div class="hm-stats">' + stat('Championship', c.pos ? 'P' + c.pos : '–', c.pts + (c.pts === 1 ? ' point' : ' points'))
      + stat('Reputation', n1(c.rep), last ? '<span class="sr">last race </span><i class="' + (last.d > 0 ? 'up' : last.d < 0 ? 'down' : '') + '" style="font-style:normal">' + (last.d > 0 ? '+' : last.d < 0 ? '−' : '±') + (Math.abs(last.d) / 100).toFixed(2) + '</i>' : 'of 100')
      + (c.phase === 'review' ? stat('Wins', c.wins, c.podiums + (c.podiums === 1 ? ' podium' : ' podiums')) : stat('Last race', last ? place(last) : '–', last ? esc(last.gp.replace(/ GP$/, '')) : 'none yet')) + '</div>';
    return h;
  }

  function render() {
    if (!H) return;
    const box = el('hm-career'), dash = el('hm-dash'), go = el('hm-go'), more = el('btn-career'), fresh = el('hm-new'); if (!box || !dash) return;
    closeSettings(true);
    let c = null; try { c = H.career(); } catch (e) { console.warn('[home] career', e); }
    box.classList.toggle('none', !c);
    if (c) {
      box.style.setProperty('--team', c.color); box.style.setProperty('--on-team', c.onColor);
      dash.innerHTML = careerHTML(c);
      go.innerHTML = 'Continue career<small>' + esc(c.what) + '</small>'; more.firstChild.nodeValue = 'Career home'; el('btn-career-sub').textContent = 'Results, contract, goals';
    } else {
      dash.innerHTML = '<h2>Start your driver career</h2><p class="hm-lead">Take a seat with any team, race full seasons, and earn your way into a faster car.</p>';
      go.innerHTML = 'New career<small>Choose your name, number and team</small>'; more.firstChild.nodeValue = 'Import a career'; el('btn-career-sub').textContent = H.oldCareers() ? 'Or see finished ones' : 'From a saved file';
    }
    fresh.classList.toggle('hidden', !c);
    const s = H.season(), sub = (id, t) => { const x = el(id); if (x) x.textContent = t; };
    sub('hm-season-sub', !s ? 'All 24 rounds, any team' : s.done ? s.title + ' is finished: P' + s.pos : s.title + ', round ' + s.round + ' of ' + s.total + (s.pos ? '. You are P' + s.pos : ''));
    const r = H.records(); sub('hm-records-sub', r.laps ? r.laps + ' of ' + r.total + ' lap records set' + (r.seasons ? ', ' + r.seasons + (r.seasons === 1 ? ' season' : ' seasons') : '') : r.seasons ? r.seasons + (r.seasons === 1 ? ' season' : ' seasons') + ' on record' : 'Lap records and past seasons');
    settingsLine();
  }
  function settingsLine() { const x = el('btn-settings-sub'); if (x && H) x.textContent = H.settingsLine(); }

  // ---------- settings sheet ----------
  function openSettings() {
    const s = el('hm-settings'); if (!s) return;
    s.classList.remove('hidden'); el('btn-settings').setAttribute('aria-expanded', 'true');
    document.querySelector('#screen-main .hm').inert = true; el('hm-set-close').focus();
  }
  function closeSettings(quiet) {
    const s = el('hm-settings'); if (!s || s.classList.contains('hidden')) return false;
    s.classList.add('hidden'); el('btn-settings').setAttribute('aria-expanded', 'false'); document.querySelector('#screen-main .hm').inert = false; settingsLine();
    if (!quiet) el('btn-settings').focus();
    return true;
  }

  function init(h) {
    H = h;
    const on = (id, f) => { const b = el(id); if (b) b.addEventListener('click', f); };
    on('hm-go', () => { let c = null; try { c = H.career(); } catch (e) {} if (c) H.go(); else H.newCareer(); });
    on('hm-new', () => H.newCareer());
    on('btn-settings', openSettings); on('hm-set-close', () => closeSettings());
    const s = el('hm-settings');
    if (s) { s.addEventListener('click', e => { if (e.target === s) closeSettings(); }); s.addEventListener('input', settingsLine); }
    window.addEventListener('keydown', e => { if (e.code === 'Escape' && closeSettings()) { e.stopPropagation(); e.preventDefault(); } }, true);
    render();
  }
  // every "selected" button also says so to a screen reader
  function pressed(root) {
    const set = b => { if (b.tagName === 'BUTTON' && b.classList.contains('btn')) b.setAttribute('aria-pressed', b.classList.contains('selected')); };
    const all = () => root.querySelectorAll('.seg .btn, .opts .btn, .tyre-btn, #ps-tabs .btn, #co-tabs .btn, .row-opts .btn[data-stops], .row-opts .btn[data-act]').forEach(set);
    all(); if (typeof MutationObserver === 'function') new MutationObserver(L => { if (L.some(x => x.type === 'childList')) all(); else L.forEach(x => { if (x.target.hasAttribute('aria-pressed')) set(x.target); }); }).observe(root, { subtree: true, childList: true, attributes: true, attributeFilter: ['class'] });
  }
  ['hm-settings', 'screen-raceopts', 'screen-standings', 'screen-seasons', 'screen-coach', 'screen-career', 'tyre-picker'].forEach(id => { const r = el(id); if (r) pressed(r); });
  return { init, render, closeSettings, trackSVG, openSettings };
})();
