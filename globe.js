// ============================================================
// BUILD 136: track-select globe. A small orthographic globe drawn on a 2D
// canvas (no WebGL): ocean, a lat/long grid, simplified continents and a pin
// per circuit. Hovering a circuit card spins the globe to it; hovering a pin
// lights up its card; clicking a pin picks the circuit; drag to spin.
// Continent outlines are hand-simplified (a few dozen points each) — enough to
// read at this size, nowhere near map accuracy.
// ============================================================

// circuit locations [lat, lon]
const TRACK_GEO = {
  australia: [-37.85, 144.97], china: [31.34, 121.22], japan: [34.84, 136.54], bahrain: [26.03, 50.51],
  saudi: [21.63, 39.10], miami: [25.96, -80.24], canada: [45.50, -73.52], monaco: [43.73, 7.42],
  spain: [41.57, 2.26], austria: [47.22, 14.76], britain: [52.07, -1.02], belgium: [50.44, 5.97],
  hungary: [47.58, 19.25], netherlands: [52.39, 4.54], italy: [45.62, 9.29], madrid: [40.46, -3.62],
  azerbaijan: [40.37, 49.85], singapore: [1.29, 103.86], usa: [30.13, -97.64], mexico: [19.40, -99.09],
  brazil: [-23.70, -46.70], vegas: [36.11, -115.17], qatar: [25.49, 51.45], abudhabi: [24.47, 54.60],
};

const GLOBE_LAND = [
  // North America
  [[70,-160],[71,-156],[70,-140],[69,-130],[70,-110],[73,-95],[72,-80],[66,-62],[60,-64],[53,-56],[47,-53],[45,-61],[44,-66],[41,-70],[35,-76],[30,-81],[25,-80],[30,-84],[29,-89],[29,-95],[26,-97],[22,-98],[19,-96],[18,-92],[21,-87],[16,-88],[13,-87],[9,-79],[8,-77],[7,-80],[9,-85],[13,-91],[16,-95],[20,-105],[23,-110],[30,-113],[32,-117],[38,-123],[43,-124],[48,-124],[55,-131],[59,-138],[60,-146],[58,-152],[55,-162],[60,-165],[65,-168],[70,-160]],
  // Greenland
  [[83,-35],[82,-20],[76,-18],[70,-22],[65,-38],[60,-44],[64,-52],[70,-54],[76,-70],[79,-68],[82,-50],[83,-35]],
  // South America
  [[12,-72],[11,-64],[8,-60],[5,-52],[2,-50],[-1,-48],[-5,-35],[-8,-35],[-13,-38],[-18,-39],[-23,-42],[-25,-48],[-30,-50],[-34,-53],[-36,-57],[-39,-62],[-42,-64],[-46,-67],[-50,-68],[-53,-69],[-55,-66],[-55,-70],[-50,-75],[-45,-74],[-40,-73],[-35,-72],[-30,-71],[-25,-70],[-18,-70],[-14,-76],[-6,-81],[-2,-80],[1,-79],[4,-77],[8,-77],[10,-75],[12,-72]],
  // Europe
  [[71,28],[70,20],[66,13],[62,5],[58,6],[56,8],[54,8],[53,5],[51,2],[49,-1],[48,-5],[46,-1],[43,-2],[43,-9],[37,-9],[36,-6],[37,-2],[39,0],[41,3],[43,4],[43,8],[44,9],[42,12],[41,15],[38,16],[40,18],[42,16],[45,13],[45,14],[43,17],[40,20],[38,21],[37,23],[40,24],[41,26],[36.5,27],[36.5,30],[36,36],[37,40],[41,42],[44,48],[50,50],[60,55],[66,60],[68,55],[70,50],[69,40],[67,41],[66,34],[69,33],[71,28]],
  // Great Britain, Ireland
  [[58,-5],[57,-2],[55,-1.5],[53,0],[51,1.4],[50.8,-1],[50,-5],[51.5,-4],[52,-5],[53.5,-3],[55,-5],[57,-6],[58,-5]],
  [[55,-7.5],[54,-6],[52,-6],[51.5,-9.5],[53,-10],[54.5,-8.5],[55,-7.5]],
  // Asia (with Arabia and the Gulf)
  [[70,50],[72,70],[73,80],[76,100],[77,105],[73,113],[72,130],[70,150],[69,160],[66,179],[62,177],[60,170],[58,162],[52,157],[56,155],[59,152],[59,143],[54,137],[50,140],[46,138],[43,135],[40,129],[38,129],[35,129],[34,126],[37,126],[39,124],[40,122],[38,118],[35,119],[31,122],[27,120],[23,117],[22,113],[21,110],[22,107],[19,106],[16,108],[11,109],[9,105],[10,104],[13,100],[10,99],[7,100],[3,101],[1,104],[4,103],[7,100],[10,98],[16,98],[16,95],[20,93],[22,90],[22,87],[20,86],[16,82],[13,80],[9,79],[8,77],[11,75],[15,74],[20,73],[22,69],[25,67],[25,62],[27,56],[28,51],[30,49],[27,49.5],[25.5,51.5],[24,54],[26,56.3],[22.5,59.8],[18,56],[16,52],[13,45],[15,42.8],[22,39],[28,34.6],[30,32.5],[33,35],[36,36],[37,40],[41,42],[44,48],[50,50],[60,55],[66,60],[70,50]],
  // Africa
  [[37,-6],[37,10],[33,11],[32,20],[31.5,25],[31,32],[22,37],[15,39.5],[12,43],[11,51],[2,46],[-4,40],[-10,40],[-16,41],[-25,35],[-34,26],[-35,20],[-30,17],[-23,14],[-17,12],[-12,14],[-5,12],[0,9],[4,8],[5,2],[5,-4],[6,-10],[10,-15],[15,-17],[21,-17],[26,-15],[30,-10],[35,-6],[37,-6]],
  [[-12,49],[-16,50],[-25,47],[-25,44],[-17,44],[-12,49]],                                   // Madagascar
  // Australia, New Zealand
  [[-11,142],[-17,146],[-23,151],[-28,153],[-33,152],[-38,148],[-39,146],[-38,141],[-35,138],[-32,134],[-32,128],[-34,121],[-35,117],[-32,115],[-26,113],[-22,114],[-20,119],[-16,123],[-14,127],[-15,129],[-12,132],[-12,136],[-15,136],[-17,140],[-11,142]],
  [[-35,173],[-37,176],[-41,176],[-46,170],[-44,168],[-41,172],[-38,174],[-35,173]],
  // Japan, Sumatra, Borneo, New Guinea
  [[45,142],[43,145],[40,142],[36,141],[35,139],[34,135],[33,131],[31,131],[33,129.5],[35,133],[37,137],[39,140],[41,140],[45,142]],
  [[5,95],[1,99],[-3,102],[-6,106],[-3,104],[0,101],[3,98],[5,95]],
  [[7,117],[1,119],[-4,116],[-3,111],[1,109],[4,113],[7,117]],
  [[-1,131],[-3,141],[-8,147],[-10,150],[-8,143],[-9,140],[-4,134],[-1,131]],
];

const GLOBE = { cv: null, ctx: null, raf: 0, on: false, lon0: 10, lat0: 25, want: null, hover: null, focus: null,
  drag: null, idle: 0, cards: {}, pins: [], last: 0 };

function globeProject(lat, lon) {
  const D = Math.PI / 180, la = lat * D, dl = (lon - GLOBE.lon0) * D, l0 = GLOBE.lat0 * D;
  const x = Math.cos(la) * Math.sin(dl);
  const y = Math.cos(l0) * Math.sin(la) - Math.sin(l0) * Math.cos(la) * Math.cos(dl);
  const z = Math.sin(l0) * Math.sin(la) + Math.cos(l0) * Math.cos(la) * Math.cos(dl);
  return [x, y, z];
}

function globeDraw() {
  const cv = GLOBE.cv, ctx = GLOBE.ctx; if (!ctx) return;
  const W = cv.width, H = cv.height, R = W * 0.44, cx = W / 2, cy = H / 2;
  ctx.clearRect(0, 0, W, H);
  // glow + ocean
  const glow = ctx.createRadialGradient(cx, cy, R * 0.9, cx, cy, R * 1.12);
  glow.addColorStop(0, 'rgba(80,140,255,0.35)'); glow.addColorStop(1, 'rgba(80,140,255,0)');
  ctx.fillStyle = glow; ctx.beginPath(); ctx.arc(cx, cy, R * 1.12, 0, 7); ctx.fill();
  const sea = ctx.createRadialGradient(cx - R * 0.35, cy - R * 0.35, R * 0.1, cx, cy, R);
  sea.addColorStop(0, '#1d4f8f'); sea.addColorStop(0.7, '#0c2a55'); sea.addColorStop(1, '#071a38');
  ctx.fillStyle = sea; ctx.beginPath(); ctx.arc(cx, cy, R, 0, 7); ctx.fill();
  ctx.save(); ctx.beginPath(); ctx.arc(cx, cy, R, 0, 7); ctx.clip();
  // grid
  ctx.strokeStyle = 'rgba(140,180,255,0.16)'; ctx.lineWidth = 1;
  const line = pts => { let pen = false; ctx.beginPath(); for (const [la, lo] of pts) { const [x, y, z] = globeProject(la, lo);
    if (z < 0) { pen = false; continue; } const X = cx + R * x, Y = cy - R * y; if (pen) ctx.lineTo(X, Y); else { ctx.moveTo(X, Y); pen = true; } } ctx.stroke(); };
  for (let lo = -180; lo < 180; lo += 30) { const p = []; for (let la = -90; la <= 90; la += 5) p.push([la, lo]); line(p); }
  for (let la = -60; la <= 60; la += 30) { const p = []; for (let lo = -180; lo <= 180; lo += 5) p.push([la, lo]); line(p); }
  // land: back-facing points are pushed out to the rim, so a coast that runs
  // over the horizon follows the edge of the disc
  ctx.fillStyle = '#2c5a4a'; ctx.strokeStyle = 'rgba(170,230,200,0.55)'; ctx.lineWidth = 1.2;
  for (const poly of GLOBE_LAND) {
    let any = false; ctx.beginPath();
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i], b = poly[(i + 1) % poly.length], n = Math.max(1, Math.ceil(Math.max(Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1])) / 3));
      for (let s = 0; s < n; s++) {
        const la = a[0] + (b[0] - a[0]) * s / n, lo = a[1] + (b[1] - a[1]) * s / n;
        let [x, y, z] = globeProject(la, lo);
        if (z < 0) { const m = Math.hypot(x, y) || 1; x /= m; y /= m; } else any = true;
        const X = cx + R * x, Y = cy - R * y;
        if (i === 0 && s === 0) ctx.moveTo(X, Y); else ctx.lineTo(X, Y);
      }
    }
    if (any) { ctx.closePath(); ctx.fill(); ctx.stroke(); }
  }
  // shading on the limb
  const shade = ctx.createRadialGradient(cx - R * 0.3, cy - R * 0.3, R * 0.2, cx, cy, R);
  shade.addColorStop(0, 'rgba(255,255,255,0.06)'); shade.addColorStop(0.75, 'rgba(0,0,0,0)'); shade.addColorStop(1, 'rgba(0,0,20,0.45)');
  ctx.fillStyle = shade; ctx.fillRect(0, 0, W, H);
  ctx.restore();
  // pins
  GLOBE.pins = [];
  const hot = GLOBE.hover || GLOBE.focus;
  for (const id in TRACK_GEO) {
    const [la, lo] = TRACK_GEO[id], [x, y, z] = globeProject(la, lo);
    if (z < 0.05) continue;
    const X = cx + R * x, Y = cy - R * y, on = id === hot;
    GLOBE.pins.push({ id, X, Y });
    ctx.fillStyle = on ? '#e10600' : '#ffd12e';
    ctx.beginPath(); ctx.arc(X, Y, on ? 7 : 4.5, 0, 7); ctx.fill();
    ctx.strokeStyle = 'rgba(0,0,0,0.6)'; ctx.lineWidth = 1.5; ctx.stroke();
    if (on) {
      const t = (performance.now() % 1200) / 1200;
      ctx.strokeStyle = 'rgba(225,6,0,' + (1 - t).toFixed(2) + ')'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(X, Y, 8 + t * 16, 0, 7); ctx.stroke();
    }
  }
  if (hot && typeof TRACKS !== 'undefined') {
    const def = TRACKS.find(d => d.id === hot), pin = GLOBE.pins.find(p => p.id === hot);
    if (def && pin) {
      const label = def.name.toUpperCase(), sub = 'ROUND ' + def.round + ' · ' + (def.country || '').toUpperCase();
      ctx.font = '900 24px Arial'; const tw = Math.max(ctx.measureText(label).width, 150);
      const lx = Math.min(W - tw - 30, Math.max(10, pin.X + 18)), ly = Math.max(30, pin.Y - 46);
      ctx.fillStyle = 'rgba(8,12,24,0.85)'; ctx.fillRect(lx - 8, ly - 24, tw + 22, 54);
      ctx.fillStyle = '#e10600'; ctx.fillRect(lx - 8, ly - 24, 5, 54);
      ctx.fillStyle = '#fff'; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic'; ctx.fillText(label, lx + 4, ly);
      ctx.font = '700 15px Arial'; ctx.fillStyle = '#9fb0d0'; ctx.fillText(sub, lx + 4, ly + 22);
    }
  }
}

function globeTick(now) {
  if (!GLOBE.on) return;
  GLOBE.raf = requestAnimationFrame(globeTick);
  const dt = Math.min(0.05, Math.max(0, (now - (GLOBE.last || now)) / 1000)); GLOBE.last = now;
  const target = GLOBE.hover || GLOBE.focus;
  if (target && !GLOBE.drag) {
    const [la, lo] = TRACK_GEO[target] || [0, 0];
    let dl = lo - GLOBE.lon0; dl = ((dl + 540) % 360) - 180;
    const k = Math.min(1, dt * 3.2);
    GLOBE.lon0 += dl * k; GLOBE.lat0 += (Math.max(-40, Math.min(55, la)) * 0.8 - GLOBE.lat0) * k;
  } else if (!GLOBE.drag && !(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches)) GLOBE.lon0 += dt * 6;                      // idle spin
  globeDraw();
}

function globeInit() {
  const cv = document.getElementById('track-globe'); if (!cv || GLOBE.cv) return;
  GLOBE.cv = cv; GLOBE.ctx = cv.getContext('2d');
  const pick = e => {
    const r = cv.getBoundingClientRect(), sx = cv.width / r.width, sy = cv.height / r.height;
    const X = (e.clientX - r.left) * sx, Y = (e.clientY - r.top) * sy;
    let best = null, bd = 18 * sx;
    for (const p of GLOBE.pins) { const d = Math.hypot(p.X - X, p.Y - Y); if (d < bd) { bd = d; best = p.id; } }
    return best;
  };
  cv.addEventListener('pointerdown', e => { GLOBE.drag = { x: e.clientX, y: e.clientY, moved: 0 }; try { cv.setPointerCapture(e.pointerId); } catch (_) {} });
  cv.addEventListener('pointermove', e => {
    if (GLOBE.drag) {
      const dx = e.clientX - GLOBE.drag.x, dy = e.clientY - GLOBE.drag.y;
      GLOBE.drag.x = e.clientX; GLOBE.drag.y = e.clientY; GLOBE.drag.moved += Math.abs(dx) + Math.abs(dy);
      GLOBE.lon0 -= dx * 0.5; GLOBE.lat0 = Math.max(-70, Math.min(70, GLOBE.lat0 + dy * 0.4));
      if (GLOBE.drag.moved > 4) { GLOBE.focus = null; }
      return;
    }
    const id = pick(e);
    if (id !== GLOBE.hover) { GLOBE.hover = id; globeCards(); cv.style.cursor = id ? 'pointer' : 'grab'; }
  });
  const up = e => {
    const d = GLOBE.drag; GLOBE.drag = null;
    if (d && d.moved < 5) {                                           // a click, not a spin
      const id = pick(e), def = id && typeof TRACKS !== 'undefined' && TRACKS.find(t => t.id === id);
      if (def && typeof window.__OUTLAP_SELECT_TRACK === 'function') window.__OUTLAP_SELECT_TRACK(def);
    }
  };
  cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', () => { GLOBE.drag = null; });
  cv.addEventListener('pointerleave', () => { if (!GLOBE.drag && GLOBE.hover) { GLOBE.hover = null; globeCards(); } });
}

// light up the card of the pin under the pointer
function globeCards() {
  for (const id in GLOBE.cards) GLOBE.cards[id].classList.toggle('globe-hot', id === GLOBE.hover);
}
// circuit cards register here so pin hover can light them and card hover can spin the globe
function globeRegisterCard(id, card) {
  GLOBE.cards[id] = card;
  card.addEventListener('mouseenter', () => { GLOBE.focus = id; });
  card.addEventListener('mouseleave', () => { if (GLOBE.focus === id) GLOBE.focus = null; });
}
function globeShow(on) {
  globeInit();
  if (!GLOBE.cv) return;
  if (on && !GLOBE.on) { GLOBE.on = true; GLOBE.last = 0; GLOBE.raf = requestAnimationFrame(globeTick); }
  else if (!on && GLOBE.on) { GLOBE.on = false; if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(GLOBE.raf); }
}
