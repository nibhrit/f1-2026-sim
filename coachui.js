// ============================================================
// Driving Coach (2.2) — what you see: the Driving Analysis screen, the
// one-line tip after a lap, and the ghost car. Reads COACH (coach.js), never
// calculates anything itself.
// ============================================================
const COACHUI = (function () {
  'use strict';
  const el = id => document.getElementById(id);
  const TY = { soft: ['S', '#d02020'], medium: ['M', '#f5c518'], hard: ['H', '#e8e8e8'], inter: ['I', '#3fbf4f'], wet: ['W', '#2f7fd0'] };
  const fmt = s => { if (s == null || !isFinite(s)) return '–'; const m = Math.floor(s / 60); return m + ':' + (s - m * 60).toFixed(3).padStart(6, '0'); };
  const gap = d => (d == null ? '–' : (d > 0 ? '+' : d < 0 ? '−' : '±') + Math.abs(d).toFixed(3));
  const cls = d => (d == null || Math.abs(d) < 0.0005 ? '' : d < 0 ? 'co-up' : 'co-dn');
  const dot = c => '<i class="co-ty" style="background:' + (TY[c] || TY.medium)[1] + '">' + (TY[c] || TY.medium)[0] + '</i>';
  const tyreName = c => c === 'inter' ? 'intermediates' : c + 's';
  let back = null, sel = null;

  // ---------- the screen ----------
  function open(onBack) {
    back = onBack; sel = COACH.laps.length ? COACH.laps[COACH.laps.length - 1] : null;
    render();
  }
  function goBack() { const f = back; back = null; if (f) f(); }

  function render() {
    const laps = COACH.laps, t = COACH.track;
    const tabs = el('co-tabs'), body = el('co-body'); if (!tabs || !body) return;
    const best = laps.reduce((a, l) => (!a || l.time < a.time ? l : a), null);
    tabs.innerHTML = '';
    laps.forEach(l => {
      const b = document.createElement('button');
      b.className = 'btn small co-tab' + (l === sel ? ' selected' : '');
      b.innerHTML = 'Lap ' + l.no + ' <span>' + fmt(l.time) + '</span>' + (l === best ? ' <em>best</em>' : '');
      b.addEventListener('click', () => { sel = l; render(); });
      tabs.appendChild(b);
    });
    body.scrollTop = 0;
    if (!t) { body.innerHTML = '<div class="co-empty">Drive a lap first.</div>'; return; }
    body.innerHTML = (sel ? lapHTML(sel, t) : emptyHTML()) + historyHTML(sel) + skippedHTML();
  }

  function emptyHTML() {
    return '<div class="co-empty"><b>No full lap to look at yet.</b><br>Complete one clean flying lap. The first lap away from the grid doesn\'t count, because it starts slowly.</div>';
  }
  function skippedHTML() {
    if (!COACH.bad.length) return '';
    return '<div class="co-note">Not analysed: ' + COACH.bad.slice(-6).map(b => 'lap ' + b.no + ' (' + b.text + ')').join(', ') + '.</div>';
  }

  function lapHTML(l, t) {
    const r = l.result, ref = l.ref;
    if (!r) {
      return '<div class="co-row co-top"><div class="co-big"><span>This lap ' + dot(l.meta.compound) + '</span><b>' + fmt(l.time) + '</b></div></div>'
        + '<div class="co-empty"><b>This is now your reference lap here.</b><br>Do another clean lap and it will be compared with this one, corner by corner.</div>';
    }
    let h = '<div class="co-row co-top">'
      + '<div class="co-big"><span>This lap ' + dot(l.meta.compound) + '</span><b>' + fmt(l.time) + '</b></div>'
      + '<div class="co-big"><span>' + (l.time < ref.time && l.newBest ? 'Previous best ' : 'Your best ') + dot(ref.meta.compound) + '</span><b>' + fmt(ref.time) + '</b></div>'
      + '<div class="co-big"><span>Gap</span><b class="' + cls(r.lap.diff) + '">' + gap(r.lap.diff) + '</b></div>'
      + '<div class="co-secs">' + r.sectors.map((s, i) => '<div class="co-sec"><span>S' + (i + 1) + '</span><b class="' + cls(s.diff) + '">' + gap(s.diff) + '</b><small>' + (s.cur ? s.cur.toFixed(3) : '–') + '</small></div>').join('') + '</div>'
      + '<div class="co-tag" title="From the game\'s own lap clock">MEASURED</div></div>';
    if (r.compat.level === 'none') {
      return h + '<div class="co-empty"><b>These two laps can\'t be compared fairly.</b><br>' + r.compat.notes.join(' ')
        + (l.newBest ? ' This lap is saved as your reference for these conditions.' : '') + '</div>';
    }
    const gl = r.gripLoss, grip = Math.abs(gl) >= 0.05 ? 'About ' + Math.abs(gl).toFixed(2) + ' s of the lap (estimated) was ' + (gl > 0 ? 'lost to' : 'gained from') + ' having ' + (gl > 0 ? 'less' : 'more') + ' grip than on that lap: tyre wear, temperature or type. The corner times below leave that out.' : '';
    if (r.compat.level === 'adjusted') h += '<div class="co-note co-warn">Not quite like for like: ' + r.compat.notes.join(', ') + '. ' + (grip || 'The effect on grip was small.') + '</div>';
    else if (grip) h += '<div class="co-note">' + grip + '</div>';

    h += '<div class="co-row co-main"><div class="co-cards"><div class="co-h">Where to find time <span class="co-tag">ESTIMATED</span></div>';
    if (!r.top.length) h += '<div class="co-card' + (r.lap.diff <= 0 ? ' co-ok' : '') + '"><b>' + (r.lap.diff <= 0 ? 'Quicker or level everywhere.' : 'No corner stands out.') + '</b><p>'
      + (r.lap.diff <= 0 ? 'No corner lost 0.04 s or more to your ' + (l.newBest ? 'previous ' : '') + 'best.' : 'The gap is spread thinly round the lap. No single corner cost 0.04 s more than conditions explain.') + '</p></div>';
    r.top.forEach((z, i) => { h += card(z, i + 1); });
    r.good.forEach(z => { h += card(z, 0); });
    if (r.skipped && r.skipped.length) h += '<div class="co-note">Left out because of contact or a yellow flag: ' + r.skipped.join(', ') + '.</div>';
    h += '</div><div class="co-side">' + mapSVG(l, t) + '</div></div>';
    return h + '<div class="co-h">Speed and time gap round the lap <span class="co-key"><i style="background:#ffd12e"></i>this lap <i style="background:#6fa0ff"></i>reference</span></div>' + traceSVG(l, t);
  }

  function card(z, n) {
    const lost = z.time > 0, secs = Math.abs(z.time).toFixed(2);
    const good = z.evidence.filter(e => e.good), bad = z.evidence.filter(e => !e.good);
    const ev = lost ? bad.concat(good).slice(0, 4) : good;
    const where = !lost ? '' : z.exit > 2 * Math.max(0, z.entry) ? ', most of it on the way out' : z.entry > 2 * Math.max(0, z.exit) ? ', most of it on the way in' : '';
    return '<div class="co-card' + (lost ? '' : ' co-ok') + '"><div class="co-ct">' + (n ? '<i class="co-n">' + n + '</i>' : '') + '<b>' + z.name + '</b><span class="' + (lost ? 'co-dn' : 'co-up') + '">' + (lost ? '+' : '−') + secs + ' s</span></div>'
      + '<p>You ' + (lost ? 'lost' : 'gained') + ' approximately ' + secs + ' s here' + where + '.</p>'
      + (ev.length ? '<ul>' + ev.map(e => '<li class="' + (e.good ? 'g' : 'b') + '">' + e.text + '</li>').join('') + '</ul>' : '')
      + (!lost ? '' : z.advice ? '<div class="co-do"><b>Next lap</b> ' + z.advice + '</div>' : '<div class="co-note">The time went here, but no single cause is clear from the data.</div>')
      + (lost && z.traffic ? '<div class="co-note">A car was close ahead, which may explain some of this.</div>' : '') + '</div>';
  }

  // the circuit, each corner's stretch coloured by time lost or gained
  function mapSVG(l, t) {
    let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
    for (let k = 0; k < t.n; k += 4) { x0 = Math.min(x0, t.px[k]); x1 = Math.max(x1, t.px[k]); z0 = Math.min(z0, t.pz[k]); z1 = Math.max(z1, t.pz[k]); }
    const W = 340, H = 300, P = 24, sc = Math.min((W - 2 * P) / (x1 - x0), (H - 2 * P) / (z1 - z0)), ox = (W - (x1 - x0) * sc) / 2, oz = (H - (z1 - z0) * sc) / 2;
    const at = s => { const k = t.idxAtDist(s); return [ox + (t.px[k] - x0) * sc, oz + (t.pz[k] - z0) * sc]; };
    const path = (a, b) => { let d = ''; for (let s = a; s < b + 12; s += 12) { const q = at(Math.min(s, b) % t.length); d += (d ? 'L' : 'M') + q[0].toFixed(1) + ' ' + q[1].toFixed(1); } return d; };
    const T = COACH.TH.loss, col = d => d >= 0.1 ? '#ff5c5c' : d >= T ? '#ff9a6b' : d <= -T ? '#2ecc71' : '#8fa3c8';
    let s = '<svg class="co-map" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Circuit map: red where you lost time, green where you gained">';
    s += '<path d="' + path(0, t.length - 0.5) + '" fill="none" stroke="#1a2745" stroke-width="9" stroke-linejoin="round"/>';
    l.result.zones.forEach(z => { s += '<path d="' + path(z.s0, z.s1 - 0.5) + '" fill="none" stroke="' + col(z.disturbed ? 0 : z.time) + '" stroke-width="4" stroke-linejoin="round"/>'; });
    const a = at(0), b = at(14), dx = b[0] - a[0], dy = b[1] - a[1], m = Math.hypot(dx, dy) || 1, ux = dx / m * 8, uy = dy / m * 8;
    s += '<path d="M' + (a[0] - uy).toFixed(1) + ' ' + (a[1] + ux).toFixed(1) + 'L' + (a[0] + uy).toFixed(1) + ' ' + (a[1] - ux).toFixed(1) + '" stroke="#fff" stroke-width="2.5"/>';
    // number badges on the outside of the corner, off the line
    l.result.top.forEach((z, i) => {
      const k = t.idxAtDist(z.corner.apex), q = at(z.corner.apex), side = -z.corner.dir * 17;
      const X = Math.max(12, Math.min(W - 12, q[0] + t.nx[k] * side)), Y = Math.max(12, Math.min(H - 12, q[1] + t.nz[k] * side));
      s += '<circle cx="' + X.toFixed(1) + '" cy="' + Y.toFixed(1) + '" r="9.5" fill="#e10600"/><text x="' + X.toFixed(1) + '" y="' + (Y + 4.2).toFixed(1) + '" text-anchor="middle" font-size="12" font-weight="800" fill="#fff">' + (i + 1) + '</text>';
    });
    return s + '</svg><div class="co-key"><i style="background:#ff5c5c"></i>lost time <i style="background:#2ecc71"></i>gained <i style="background:#8fa3c8"></i>level</div>';
  }

  // speed on both laps, and the running gap underneath
  function traceSVG(l, t) {
    const C = l.trace, R = l.ref.trace, D = l.result.delta, n = C.n, W = 1000, H1 = 170, H2 = 64, top = 16, grey = '" font-size="11" fill="#7d8db0">';
    let vm = 0, dm = 0.1; for (let k = 0; k <= n; k++) { vm = Math.max(vm, C.v[k], R.v[k]); dm = Math.max(dm, Math.abs(D[k])); }
    vm = Math.ceil(vm * 3.6 / 50) * 50;
    const st = Math.max(1, Math.floor(n / 500)), x = k => (k / n * W).toFixed(1), X = s => s / t.length * W;
    const y = v => (top + (H1 - top) * (1 - v * 3.6 / vm)).toFixed(1), y2 = d => (H1 + 14 + H2 / 2 - d / dm * (H2 / 2 - 4)).toFixed(1);
    const line = f => { let d = ''; for (let k = 0; k <= n; k += st) d += (d ? 'L' : 'M') + x(k) + ' ' + f(k); return d; };
    let s = '<svg class="co-trace" viewBox="0 0 ' + W + ' ' + (H1 + H2 + 34) + '" role="img" aria-label="Speed on both laps and the time gap between them">', lastX = -40;
    l.result.zones.forEach(z => {
      const i = l.result.top.indexOf(z), xa = X(z.corner.apex);
      if (i >= 0) s += '<rect x="' + X(z.s0).toFixed(1) + '" y="0" width="' + X(z.s1 - z.s0).toFixed(1) + '" height="' + (H1 + H2 + 14) + '" fill="#e10600" opacity=".12"/>';
      if (xa - lastX > 30 || i >= 0) { s += '<text x="' + xa.toFixed(1) + '" y="' + (H1 + H2 + 29) + '" text-anchor="middle" font-size="11" fill="' + (i >= 0 ? '#ff8a85' : '#7d8db0') + '">' + z.short + '</text>'; lastX = xa; }
    });
    for (let v = 100; v < vm; v += 100) s += '<path d="M0 ' + y(v / 3.6) + 'H' + W + '" stroke="#1b2a4a"/><text x="4" y="' + (+y(v / 3.6) - 4) + grey + v + ' km/h</text>';
    s += '<path d="' + line(k => y(R.v[k])) + '" fill="none" stroke="#6fa0ff" stroke-width="1.6"/><path d="' + line(k => y(C.v[k])) + '" fill="none" stroke="#ffd12e" stroke-width="1.6"/>';
    s += '<path d="M0 ' + y2(0) + 'H' + W + '" stroke="#33456f"/><path d="' + line(k => y2(D[k])) + '" fill="none" stroke="#fff" stroke-width="1.6"/>';
    return s + '<text x="4" y="' + (H1 + 24) + grey + 'time lost ↑</text><text x="4" y="' + (H1 + H2 + 12) + grey + 'gained ↓</text></svg>';
  }

  // every clean lap you've done here, oldest to newest
  function historyHTML(l) {
    const all = COACH.history(); if (all.length < 2) return '';
    const group = c => (c === 'inter' || c === 'wet' ? c : 'dry'), g = group(l ? l.meta.compound : all[all.length - 1].c), H = all.filter(h => group(h.c) === g);
    if (H.length < 2) return '';
    const W = 1000, Ht = 120, ts = H.map(h => h.t), lo = Math.min(...ts), hi = Math.min(Math.max(...ts), lo * 1.08), sp = Math.max(0.3, hi - lo), grey = '" font-size="11" fill="#7d8db0"';
    const x = i => (66 + i / (H.length - 1) * (W - 90)).toFixed(1), y = v => (14 + (Ht - 34) * (Math.max(lo, Math.min(lo + sp, v)) - lo) / sp).toFixed(1);   // quicker = higher
    let best = 1e9, d = '', dots = '';
    H.forEach((h, i) => { best = Math.min(best, h.t); d += (i ? 'H' + x(i) + 'V' : 'M' + x(0) + ' ') + y(best);
      dots += '<circle cx="' + x(i) + '" cy="' + y(h.t) + '" r="4.5" fill="' + (TY[h.c] || TY.medium)[1] + '"><title>' + fmt(h.t) + ' on ' + tyreName(h.c) + '</title></circle>'; });
    return '<div class="co-h">Your progress here <span class="co-key">last ' + H.length + ' clean ' + (g === 'dry' ? 'dry' : g === 'inter' ? 'intermediate-tyre' : 'wet-tyre') + ' laps · best ' + fmt(lo) + ' · <i style="background:#a640ff"></i>best so far</span></div>'
      + '<svg class="co-hist" viewBox="0 0 ' + W + ' ' + Ht + '" role="img" aria-label="Lap times here, oldest to newest, quicker is higher">'
      + '<text x="0" y="' + (+y(lo) + 4) + grey + '>' + fmt(lo) + '</text><text x="0" y="' + (+y(lo + sp) + 4) + grey + '>' + fmt(lo + sp) + '</text>'
      + '<path d="' + d + '" fill="none" stroke="#a640ff" stroke-width="2"/>' + dots
      + '<text x="66" y="' + (Ht - 1) + grey + '>oldest</text><text x="' + (W - 14) + '" y="' + (Ht - 1) + grey + ' text-anchor="end">latest</text></svg>';
  }

  // ---------- one line after a lap, under the sector times ----------
  let tipT = 0;
  function tip(l, now) {
    const e = el('coach-line'); if (!e || !l) return;
    let t = '';
    if (!l.result) t = 'Reference lap saved';
    else if (l.result.compat.level !== 'none' && l.result.top[0]) { const z = l.result.top[0]; t = '<b>' + z.name + '</b> about +' + z.time.toFixed(2) + ' s' + (z.tip ? ' · ' + z.tip : ''); }
    if (!t) return;
    e.innerHTML = t; e.classList.add('on'); tipT = now + 9;
  }
  function clearTip() { tipT = 0; const e = el('coach-line'); if (e) e.classList.remove('on'); }
  function tick(now) { if (tipT && (now > tipT || now < tipT - 60)) clearTip(); }

  // ---------- the ghost ----------
  // your reference lap as one see-through car: the player's own model merged
  // into a single shape (2 draw calls, no textures, no shadow, no collisions)
  const gh = { mesh: null, ref: null, lap: -1, st: { k: 0 } };
  function buildGhost(car, scene) {
    car.updateMatrixWorld(true);
    const inv = car.matrixWorld.clone().invert(), parts = []; let total = 0;
    car.traverse(o => {
      if (!o.isMesh || !o.visible || o.userData.noShadow || !o.geometry || !o.geometry.attributes.position) return;
      const m = Array.isArray(o.material) ? o.material[0] : o.material; if (m && m.transparent) return;
      const g = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone();
      g.applyMatrix4(inv.clone().multiply(o.matrixWorld)); total += g.attributes.position.count; parts.push(g);
    });
    const pos = new Float32Array(total * 3), nor = new Float32Array(total * 3); let off = 0;
    parts.forEach(g => { pos.set(g.attributes.position.array, off); if (g.attributes.normal) nor.set(g.attributes.normal.array, off); off += g.attributes.position.count * 3; g.dispose(); });
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3)); geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    geo.computeBoundingSphere();
    // first pass writes depth only, so you don't see its insides through its skin
    const a = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ colorWrite: false, transparent: true }));
    const b = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ color: 0x3fb8ff, emissive: 0x0f6fb5, transparent: true, opacity: 0.55, depthWrite: false }));
    a.renderOrder = 5; b.renderOrder = 6;
    const grp = new THREE.Group(); grp.add(a); grp.add(b); grp.visible = false; grp.userData.skin = b.material;
    scene.add(grp); return grp;
  }
  // o: { on, scene, car, track, lapNo, t, compound, wet, x, z }
  function ghost(o) {
    if (!o.on) { if (gh.mesh) gh.mesh.visible = false; gh.lap = -1; return; }
    if (o.pose) {                                                         // Time Trial: a recorded lap, place and rotation
      if (!gh.mesh) gh.mesh = buildGhost(o.car, o.scene); const q = o.pose; place(q.x, q.z, q.h, o.track.nearest(q.x, q.z, gh.idx == null ? null : gh.idx, 40), o); return;
    }
    if (gh.lap !== o.lapNo) { gh.lap = o.lapNo; gh.ref = COACH.ghostRef(o); gh.st.k = 0; }
    if (!gh.ref) { if (gh.mesh) gh.mesh.visible = false; return; }
    if (!gh.mesh) gh.mesh = buildGhost(o.car, o.scene);
    const s = gh.st, t = o.track;
    if (!COACH.ghostAt(gh.ref, o.t, s)) { gh.mesh.visible = false; return; }
    const i = t.idxAtDist(s.s), j = (i + t.n - 1) % t.n, f = Math.max(0, Math.min(1, (t.dist[i] - s.s) / (t.length / t.n)));   // between sample j and i
    const mix = a => a[i] + (a[j] - a[i]) * f, x = mix(t.px) + mix(t.nx) * s.lat, z = mix(t.pz) + mix(t.nz) * s.lat;
    place(x, z, Math.atan2(mix(t.tx), mix(t.tz)), i, o);
  }
  // see-through, and fading out when it's on top of you
  function place(x, z, h, i, o) {
    const dx = x - o.x, dz = z - o.z, d = Math.sqrt(dx * dx + dz * dz), op = 0.55 * Math.max(0, Math.min(1, (d - 3) / 8)); gh.idx = i;
    gh.mesh.visible = op > 0.02 && d < 600; if (!gh.mesh.visible) return;
    gh.mesh.userData.skin.opacity = op;
    gh.mesh.position.set(x, o.track.surfaceY(x, z, i) + 0.05, z);
    gh.mesh.rotation.y = h;
  }
  function clearGhost(scene) {
    if (gh.mesh) { try { scene.remove(gh.mesh); gh.mesh.children[0].geometry.dispose(); gh.mesh.children.forEach(m => m.material.dispose()); } catch (e) {} }
    gh.mesh = null; gh.ref = null; gh.lap = -1; gh.idx = null;
  }

  return { open, goBack, render, tip, tick, clearTip, ghost, clearGhost, _gh: gh, get selected() { return sel; }, set selected(l) { sel = l; } };
})();
