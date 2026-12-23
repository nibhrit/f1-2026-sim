// ============================================================
// OUTLAP 2.2 BETA — development build (branch outlap-2.2).
// Loaded first, before every other script. REMOVE THIS FILE (and its
// <script> tag in index.html) when 2.2 is rolled out to the live game.
//
// 1. Its own saves. The beta site (nibhrit.github.io/outlap-beta) and the
//    live game (nibhrit.github.io/f1-2026-sim) share one browser storage,
//    so every key the beta reads or writes gets an "o22beta:" prefix — a
//    2.2 change to a save format can never touch the live game's season,
//    records or settings. On the beta's first run it starts from a COPY of
//    your live settings and saves (read only; the originals are untouched).
// 2. A badge, so you always know which game you're playing.
// ============================================================
(function () {
  'use strict';
  window.OUTLAP_BETA = '2.2';
  const P = 'o22beta:';
  try {
    const S = Storage.prototype, get = S.getItem, set = S.setItem, rem = S.removeItem;
    const ls = window.localStorage;
    // first run: copy the live game's keys across once
    if (get.call(ls, P + '__init') == null) {
      const keys = [];
      for (let i = 0; i < ls.length; i++) { const k = ls.key(i); if (k && k.indexOf(P) !== 0) keys.push(k); }
      for (const k of keys) { const v = get.call(ls, k); if (v != null) set.call(ls, P + k, v); }
      set.call(ls, P + '__init', String(Date.now()));
    }
    S.getItem = function (k) { return get.call(this, this === ls ? P + k : k); };
    S.setItem = function (k, v) { return set.call(this, this === ls ? P + k : k, v); };
    S.removeItem = function (k) { return rem.call(this, this === ls ? P + k : k); };
  } catch (e) { /* storage blocked: the game copes without saves */ }

  function badge() {
    if (document.getElementById('beta-badge')) return;
    const b = document.createElement('div');
    b.id = 'beta-badge';
    b.textContent = 'OUTLAP 2.2 BETA';
    b.style.cssText = 'position:fixed;top:6px;right:8px;z-index:9999;pointer-events:none;font:800 10px/1 system-ui,sans-serif;' +
      'letter-spacing:2px;color:#0a0d16;background:#ffd12e;padding:4px 8px;border-radius:4px;opacity:.85;';
    document.body.appendChild(b);
  }
  if (document.body) badge(); else document.addEventListener('DOMContentLoaded', badge);
})();
