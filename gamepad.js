// ============================================================
// Game controllers (BUILD 140) — Xbox, PlayStation, Switch Pro, 8BitDo
// and other pads through the browser Gamepad API (Mac or PC, Chrome /
// Edge / Safari / Firefox). Plug in or pair over Bluetooth, press any
// button.
//
// Driving:  left stick steers · RT throttle · LT brake (both analog)
//           X / Square   pit (press again to call it off)
//           B / Circle   next tyre for the stop (D-pad left/right too)
//           LB           camera
//           Y / Triangle look back (hold)
//           A / Cross    pit-stop lights
//           D-pad up     racing line
//           View / Share map zoom · Menu / Options pause
// Menus:    D-pad or left stick moves · A selects · B back · sliders: left/right
//
// main.js reads PAD.steer / throttle / brake in playerInput(), and gives
// this file a few hooks (window.OUTLAP_HOOKS). Buttons that match a key
// are sent as that key, so they do exactly what the keyboard does.
// ============================================================
(function () {
  'use strict';
  const PREF_KEY = 'outlap_pad';
  const prefs = (() => {
    let p = {}; try { p = JSON.parse(localStorage.getItem(PREF_KEY) || '{}') || {}; } catch (e) {}
    return {
      rumble: p.rumble !== false,
      sens: ['soft', 'normal', 'sharp'].includes(p.sens) ? p.sens : 'normal',
      dz: ['small', 'medium', 'large'].includes(p.dz) ? p.dz : 'medium',
    };
  })();
  function savePrefs() { try { localStorage.setItem(PREF_KEY, JSON.stringify(prefs)); } catch (e) {} }
  // stick dead zone, and the response curve (higher = gentler near the centre,
  // the same full lock at the end of the stick)
  const DZ = { small: 0.06, medium: 0.12, large: 0.2 };
  const EXPO = { soft: 1.8, normal: 1.4, sharp: 1.0 };
  const BT = { A: 0, B: 1, X: 2, Y: 3, LB: 4, RB: 5, LT: 6, RT: 7, VIEW: 8, MENU: 9, LS: 10, RS: 11, UP: 12, DOWN: 13, LEFT: 14, RIGHT: 15 };

  const PAD = window.OUTLAP_PAD = {
    connected: false, active: false, id: '', standard: true,
    steer: 0, throttle: 0, brake: 0, moved: false,
    prefs, savePrefs, rumble, poll, focusEl: null,
  };
  let idx = null, prev = [], navDir = null, navNext = 0, yHeld = false, lastPollT = 0;

  // button names as printed on the pad in your hands
  const XBOX = { A: 'A', B: 'B', X: 'X', Y: 'Y', LB: 'LB', LT: 'LT', RT: 'RT', VIEW: 'View', MENU: 'Menu' };
  const PS = { A: '✕', B: '○', X: '□', Y: '△', LB: 'L1', LT: 'L2', RT: 'R2', VIEW: 'Create', MENU: 'Options' };
  const NS = { A: 'B', B: 'A', X: 'Y', Y: 'X', LB: 'L', LT: 'ZL', RT: 'ZR', VIEW: '−', MENU: '+' };
  function labelsFor(id) {
    id = (id || '').toLowerCase();
    // (not "Wireless Controller (STANDARD..." alone: Chrome names the Xbox pad that too)
    if (/054c|sony|dualsense|dualshock|playstation/.test(id)) return PS;
    if (/057e|nintendo|pro controller|joy-con/.test(id)) return NS;
    return XBOX;
  }
  PAD.labels = XBOX;
  // the on-screen key hints swap to the pad's buttons while you use it
  let kbHint = null;
  function hintHTML(L) {
    const k = (b, t) => '<span class="kc"><kbd>' + b + '</kbd>' + t + '</span>';
    return k('Stick', 'Steer') + k(L.RT, 'Throttle') + k(L.LT, 'Brake') + k(L.X, 'Pit') + k(L.B, 'Pit tyre')
      + k(L.LB, 'Camera') + k(L.Y, 'Look back') + k('D-pad ↑', 'Racing line') + k(L.VIEW, 'Map') + k(L.MENU, 'Pause');
  }
  function swapHint(on) {
    const el = document.getElementById('controls-hint');
    if (!el) return;
    if (kbHint == null) kbHint = el.innerHTML;
    el.innerHTML = on ? hintHTML(PAD.labels) : kbHint;
  }

  function hooks() { return window.OUTLAP_HOOKS || {}; }
  function list() {
    try { return navigator.getGamepads ? Array.from(navigator.getGamepads() || []) : []; } catch (e) { return []; }
  }
  function getPad() {
    const all = list();
    if (idx != null && all[idx] && all[idx].connected) return all[idx];
    // the pad someone is actually pressing, else the first one connected
    for (const g of all) if (g && g.connected && g.buttons.some(b => b.pressed)) { idx = g.index; return g; }
    for (const g of all) if (g && g.connected) { idx = g.index; return g; }
    idx = null;
    return null;
  }
  function key(code, up) {
    window.dispatchEvent(new KeyboardEvent(up ? 'keyup' : 'keydown', { code, key: code, bubbles: true }));
  }
  function tap(code) { key(code); key(code, true); }
  function toast(text) {
    const H = hooks();
    if (H.banner) H.banner(text);
  }
  function setActive(on) {
    if (PAD.active === on) return;
    PAD.active = on;
    document.body.classList.toggle('pad-active', on);
    swapHint(on);
    if (!on) clearFocus();
  }
  // a real key or the mouse hands the hints (and menus) back to the keyboard
  window.addEventListener('keydown', e => { if (e.isTrusted) setActive(false); }, true);
  window.addEventListener('mousedown', e => { if (e.isTrusted) setActive(false); }, true);
  window.addEventListener('gamepadconnected', e => {
    document.body.classList.add('pad-on');
    toast('CONTROLLER CONNECTED');
  });
  window.addEventListener('gamepaddisconnected', e => {
    if (idx === e.gamepad.index) idx = null;
    if (!list().some(g => g && g.connected)) { document.body.classList.remove('pad-on'); setActive(false); PAD.connected = false; }
    PAD.steer = PAD.throttle = PAD.brake = 0;
    toast('CONTROLLER DISCONNECTED');
  });

  // ---------- rumble ----------
  // strong / weak motor 0..1 for ms milliseconds (Chrome / Edge with Xbox and
  // PlayStation pads; quietly nothing where it isn't supported)
  let rumbleUntil = 0;
  function rumble(strong, weak, ms) {
    if (!prefs.rumble || !PAD.active) return;
    const g = getPad(), now = performance.now();
    if (!g || !g.vibrationActuator || now < rumbleUntil - ms * 0.5) return;
    rumbleUntil = now + ms;
    try {
      g.vibrationActuator.playEffect('dual-rumble', {
        startDelay: 0, duration: ms,
        strongMagnitude: Math.max(0, Math.min(1, strong)), weakMagnitude: Math.max(0, Math.min(1, weak)),
      });
    } catch (e) {}
  }

  // ---------- menus: move a highlight between what's on screen ----------
  const NAV_SEL = 'button, .btn, .back-link, .track-card, .team-card, .drv-card, .opp-card, .tyre-btn, .tc-opt, [data-gv], [data-act], input[type=range]';
  function visible(el) {
    if (!el || el.disabled || el.offsetParent === null) return false;
    const r = el.getBoundingClientRect();
    if (r.width < 4 || r.height < 4) return false;
    if (r.bottom < 0 || r.right < 0 || r.top > innerHeight || r.left > innerWidth) return false;
    const st = getComputedStyle(el);
    if (st.visibility === 'hidden' || st.pointerEvents === 'none' || +st.opacity === 0) return false;
    // not behind another screen or panel
    const cx = Math.min(innerWidth - 1, Math.max(0, r.left + r.width / 2)), cy = Math.min(innerHeight - 1, Math.max(0, r.top + r.height / 2));
    const top = document.elementFromPoint ? document.elementFromPoint(cx, cy) : el;
    return !top || top === el || el.contains(top) || top.contains(el);
  }
  function candidates() { return Array.from(document.querySelectorAll(NAV_SEL)).filter(visible); }
  function clearFocus() {
    if (PAD.focusEl) PAD.focusEl.classList.remove('pad-focus');
    PAD.focusEl = null;
  }
  function setFocus(el) {
    if (PAD.focusEl === el) return;
    clearFocus();
    if (!el) return;
    PAD.focusEl = el;
    el.classList.add('pad-focus');
    try { el.focus({ preventScroll: true }); } catch (e) {}
    try { el.scrollIntoView({ block: 'nearest', inline: 'nearest' }); } catch (e) {}
  }
  function centre(el) { const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; }
  function firstFocus(c) {
    // the screen's main button if it has one, else the top-left one
    const pri = c.find(el => el.classList.contains('accent') && el.classList.contains('btn'));
    if (pri) return pri;
    const go = c.filter(el => !el.classList.contains('back-link'));          // (not the way out, if there's anything else)
    return (go.length ? go : c).slice().sort((a, b) => { const A = centre(a), B2 = centre(b); return (A.y - B2.y) || (A.x - B2.x); })[0];
  }
  function move(dir) {
    // Driving Analysis is a page to read: up / down scroll it first
    const page = document.getElementById('co-body');
    if (page && (dir === 'up' || dir === 'down') && visible(page)) {
      const was = page.scrollTop; page.scrollTop += dir === 'down' ? 160 : -160;
      if (page.scrollTop !== was) return;
    }
    const c = candidates();
    if (!c.length) { clearFocus(); return; }
    if (!PAD.focusEl || !c.includes(PAD.focusEl)) { setFocus(firstFocus(c)); return; }
    // a slider takes left / right itself
    const cur = PAD.focusEl;
    if (cur.matches('input[type=range]') && (dir === 'left' || dir === 'right')) {
      const step = parseFloat(cur.step) || 1, min = parseFloat(cur.min), max = parseFloat(cur.max);
      const v = Math.max(min, Math.min(max, parseFloat(cur.value) + (dir === 'right' ? step : -step) * 2));
      cur.value = v;
      cur.dispatchEvent(new Event('input', { bubbles: true }));
      cur.dispatchEvent(new Event('change', { bubbles: true }));
      return;
    }
    // the nearest one that way: distance along the move, plus the sideways
    // GAP between the two boxes (0 when they overlap — the Season button
    // under the wide Grand Prix Weekend button is straight below it)
    const p = centre(cur), R0 = cur.getBoundingClientRect(), V = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] }[dir];
    const vert = dir === 'up' || dir === 'down';
    let best = null, bs = Infinity;
    for (const el of c) {
      if (el === cur || el.contains(cur) || cur.contains(el)) continue;
      const r = el.getBoundingClientRect(), q = centre(el);
      // edge to edge along the move (so a tall neighbour isn't penalised)
      const along = dir === 'down' ? r.top - R0.bottom : dir === 'up' ? R0.top - r.bottom : dir === 'right' ? r.left - R0.right : R0.left - r.right;
      const cAlong = (q.x - p.x) * V[0] + (q.y - p.y) * V[1];
      if (cAlong <= 2 || along < -Math.min(R0.height, R0.width) * 0.5) continue;
      const gap = vert ? Math.max(0, r.left - R0.right, R0.left - r.right) : Math.max(0, r.top - R0.bottom, R0.top - r.bottom);
      const off = vert ? Math.abs(q.x - p.x) : Math.abs(q.y - p.y);
      const score = Math.max(0, along) + gap * 3 + off * 0.15;
      if (score < bs) { bs = score; best = el; }
    }
    if (best) setFocus(best);
  }
  // the keyboard's arrows in the menus: the same moves, from wherever Tab left you
  PAD.nav = dir => { const a = document.activeElement; if (a && a !== PAD.focusEl && a.matches && a.matches(NAV_SEL)) { clearFocus(); PAD.focusEl = a; } move(dir); };
  window.addEventListener('pointerdown', () => { if (PAD.focusEl) clearFocus(); }, true);
  function activate() {
    const el = PAD.focusEl;
    if (!el || !visible(el)) { const c = candidates(); if (c.length) setFocus(firstFocus(c)); return; }
    if (el.matches('input[type=range]')) return;
    el.click();
    // the screen may change under it: re-pick on the next move
    setTimeout(() => { if (PAD.focusEl && !visible(PAD.focusEl)) { const c = candidates(); setFocus(c.length ? firstFocus(c) : null); } }, 120);
  }
  function back() {
    const H = hooks();
    if (H.back && H.back()) return;
    const b = candidates().find(el => el.classList.contains('back-link'));
    if (b) { b.click(); return; }
    const cr = document.querySelector('#screen-career:not(.hidden) [data-act="no"], #screen-career:not(.hidden) [data-act="home"], #screen-career:not(.hidden) [data-act="menu"]');
    if (cr) { cr.click(); return; }
    tap('Escape');
  }

  // ---------- the poll, every frame ----------
  function poll(now) {
    now = now == null ? performance.now() : now;
    lastPollT = now;
    const gp = getPad();
    if (!gp) { PAD.steer = PAD.throttle = PAD.brake = 0; PAD.moved = false; prev = []; return; }
    if (!PAD.connected) { PAD.connected = true; document.body.classList.add('pad-on'); }
    if (PAD.id !== gp.id) { PAD.id = gp.id; PAD.labels = labelsFor(gp.id); if (PAD.active) swapHint(true); syncSettings(); }
    PAD.standard = gp.mapping === 'standard';
    const val = i => { const b = gp.buttons[i]; return b ? (typeof b.value === 'number' && b.value > 0 ? b.value : (b.pressed ? 1 : 0)) : 0; };
    const pressed = i => val(i) > 0.5;
    const down = i => pressed(i) && !prev[i];
    const x = gp.axes[0] || 0, y = gp.axes[1] || 0;
    // driving values
    const dz = DZ[prefs.dz], ax = Math.abs(x);
    const sx = ax < dz ? 0 : Math.sign(x) * Math.pow(Math.min(1, (ax - dz) / (1 - dz)), EXPO[prefs.sens]);
    const pedal = v => v < 0.04 ? 0 : Math.min(1, (v - 0.04) / 0.92);
    PAD.steer = -sx;                       // the game's steer is + for left
    PAD.throttle = pedal(val(BT.RT));
    PAD.brake = pedal(val(BT.LT));
    PAD.moved = sx !== 0 || PAD.throttle > 0 || PAD.brake > 0;
    const anyBtn = gp.buttons.some((b, i) => (i === BT.LT || i === BT.RT) ? (b.value || 0) > 0.2 : b.pressed);
    if (anyBtn || ax > 0.35 || Math.abs(y) > 0.35) setActive(true);

    const H = hooks();
    const ui = H.uiActive ? H.uiActive() : true;
    if (ui) {
      if (yHeld) { yHeld = false; key('KeyV', true); }
      let dir = null;
      if (pressed(BT.UP) || y < -0.6) dir = 'up';
      else if (pressed(BT.DOWN) || y > 0.6) dir = 'down';
      else if (pressed(BT.LEFT) || x < -0.6) dir = 'left';
      else if (pressed(BT.RIGHT) || x > 0.6) dir = 'right';
      if (dir) {
        if (dir !== navDir) { navDir = dir; navNext = now + 380; move(dir); }
        else if (now >= navNext) { navNext = now + 130; move(dir); }
      } else navDir = null;
      if (down(BT.A)) activate();
      if (down(BT.B)) back();
      if (down(BT.MENU)) tap('Escape');
    } else {
      clearFocus(); navDir = null;
      if (H.introOn && H.introOn() && gp.buttons.some((b, i) => down(i))) { H.skipIntro && H.skipIntro(); }
      else {
        if (down(BT.X)) tap('KeyP');
        if (down(BT.LB)) tap('KeyC');
        if (down(BT.UP)) tap('KeyL');
        if (down(BT.VIEW)) tap('KeyM');
        if (down(BT.MENU)) tap('Escape');
        if (down(BT.A) && H.pitGame) H.pitGame();
        if ((down(BT.B) || down(BT.RIGHT)) && H.cycleTyre) H.cycleTyre(1);
        if (down(BT.LEFT) && H.cycleTyre) H.cycleTyre(-1);
      }
      // look back while Y is held
      const yNow = pressed(BT.Y);
      if (yNow && !yHeld) { yHeld = true; key('KeyV'); }
      else if (!yNow && yHeld) { yHeld = false; key('KeyV', true); }
    }
    prev = gp.buttons.map((b, i) => (i === BT.LT || i === BT.RT) ? val(i) > 0.5 : !!b.pressed);
  }
  // ---------- settings (main menu, shown once a pad has been seen) ----------
  const SENS_NAME = { soft: 'SOFT', normal: 'NORMAL', sharp: 'SHARP' }, DZ_NAME = { small: 'SMALL', medium: 'MEDIUM', large: 'LARGE' };
  function syncSettings() {
    const r = document.getElementById('as-pad-rumble'), st = document.getElementById('as-pad-steer'), dz = document.getElementById('as-pad-dz');
    if (r) { r.textContent = 'PAD RUMBLE ' + (prefs.rumble ? 'ON' : 'OFF'); r.classList.toggle('selected', prefs.rumble); }
    if (st) st.textContent = 'PAD STEERING ' + SENS_NAME[prefs.sens];
    if (dz) dz.textContent = 'STICK DEAD ZONE ' + DZ_NAME[prefs.dz];
  }
  const cyc = (arr, v) => arr[(arr.indexOf(v) + 1) % arr.length];
  function bind(id, fn) { const b = document.getElementById(id); if (b) b.addEventListener('click', () => { fn(); savePrefs(); syncSettings(); }); }
  bind('as-pad-rumble', () => { prefs.rumble = !prefs.rumble; if (prefs.rumble) rumble(0.4, 0.4, 160); });
  bind('as-pad-steer', () => { prefs.sens = cyc(['soft', 'normal', 'sharp'], prefs.sens); });
  bind('as-pad-dz', () => { prefs.dz = cyc(['small', 'medium', 'large'], prefs.dz); });
  syncSettings();

  function loop(t) { requestAnimationFrame(loop); poll(t); }
  if (typeof requestAnimationFrame === 'function' && !/jsdom/i.test(navigator.userAgent || '')) requestAnimationFrame(loop);
})();
