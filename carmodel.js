// ============================================================
// Detailed low-poly F1 car (2026-style). Returns THREE.Group
// with .userData.wheels {fl,fr,rl,rr}. Car faces +Z.
// Built to 2025 proportions: 2000 mm wide on a 3400 mm wheelbase. The 2026
// rules actually narrow the car to 1900 mm, but the wider body is a deliberate
// choice — it makes the car harder to place on a street circuit, which is the
// point of driving one.
//
// Contract relied on by main.js and the test harnesses — do not change:
//   userData.wheels {fl,fr,rl,rr}   each wheel group's children[0] and [1]
//                                   are the spinning parts (tyre, rim group)
//   userData.drsFlap                mesh rotated open when DRS is active
//   userData.brakeLight             material tinted under braking
//   userData.blobShadow             fallback shadow, hidden when maps are on
//   userData.team                   team key
// ============================================================

// local canvas-texture helper (carmodel.js loads before trackbuilder.js)
function _carTex(w, h, draw) {
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  draw(cv.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(cv);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  if (THREE.sRGBEncoding) t.encoding = THREE.sRGBEncoding;
  return t;
}
const _hex = c => '#' + (c >>> 0).toString(16).padStart(6, '0');

// Canvas textures are expensive to build and expensive to keep on the GPU.
// Every car used to generate its own set, so a 22-car grid burned 132 of them
// even though there are only 11 liveries. They're cached per team here and
// flagged shared, so teardown leaves them alone and the next session reuses
// them instead of uploading a fresh copy.
const _texCache = new Map();
function _shared(key, make) {
  if (!_texCache.has(key)) {
    const t = make();
    t.__shared = true;      // disposeGroup skips these
    _texCache.set(key, t);
  }
  return _texCache.get(key);
}

// Sponsor wordmarks per team. Generic where a real one isn't obvious — this
// is a personal project, so these are hand-lettered approximations rather
// than reproductions of any brand's actual artwork.
const CAR_SPONSORS = {
  redbull:     ['ORACLE', 'TAG HEUER'],
  ferrari:     ['SANTANDER', 'SHELL'],
  mercedes:    ['PETRONAS', 'INEOS'],
  mclaren:     ['GOOGLE', 'OKX'],
  aston:       ['ARAMCO', 'COGNIZANT'],
  alpine:      ['BWT', 'CASTROL'],
  williams:    ['DURACELL', 'GULF'],
  audi:        ['REVOLUT', 'ADIDAS'],
  racingbulls: ['VISA', 'HUGO'],
  haas:        ['MONEYGRAM', 'CHARTER'],
  cadillac:    ['TOMMY', 'ARROW'],
};

// A charging-bull-and-disc motif, drawn as an original silhouette rather than
// traced from anyone's logo. Red Bull gets it; other teams get their initial.
function _drawBullMotif(ctx, cx, cy, s, accent) {
  ctx.save();
  ctx.translate(cx, cy);
  // sun disc behind
  ctx.fillStyle = '#f2c218';
  ctx.beginPath(); ctx.arc(0, 0, s * 0.52, 0, 7); ctx.fill();
  // two bulls charging at each other, reduced to blocky silhouettes
  ctx.fillStyle = accent;
  [-1, 1].forEach(dir => {
    ctx.save();
    ctx.scale(dir, 1);
    ctx.beginPath();
    ctx.moveTo(-s * 0.92, s * 0.10);      // hindquarters
    ctx.lineTo(-s * 0.60, -s * 0.22);     // back
    ctx.lineTo(-s * 0.18, -s * 0.30);     // shoulder
    ctx.lineTo(-s * 0.02, -s * 0.52);     // head up
    ctx.lineTo(s * 0.16, -s * 0.40);      // horn
    ctx.lineTo(s * 0.04, -s * 0.20);      // muzzle
    ctx.lineTo(-s * 0.06, -s * 0.02);     // chest
    ctx.lineTo(-s * 0.30, s * 0.30);      // foreleg
    ctx.lineTo(-s * 0.52, s * 0.12);
    ctx.lineTo(-s * 0.70, s * 0.34);      // hind leg
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  });
  ctx.restore();
}

// Main bodywork livery: base colour, swept accent flash, sponsor wordmark.
// BoxGeometry gives every face the full 0..1 UV square, so the composition is
// built to read on any panel it lands on.
function liveryTex(teamKey, kind) {
  const team = TEAMS[teamKey];
  const base = _hex(team.color), acc = _hex(team.accent);
  const sponsors = CAR_SPONSORS[teamKey] || ['F1', '2026'];
  return _carTex(256, 128, (ctx, w, h) => {
    ctx.fillStyle = base; ctx.fillRect(0, 0, w, h);
    // subtle top-lit sheen so flat panels don't look like cardboard
    const sheen = ctx.createLinearGradient(0, 0, 0, h);
    sheen.addColorStop(0, 'rgba(255,255,255,0.16)');
    sheen.addColorStop(0.45, 'rgba(255,255,255,0.02)');
    sheen.addColorStop(1, 'rgba(0,0,0,0.20)');
    ctx.fillStyle = sheen; ctx.fillRect(0, 0, w, h);

    if (kind === 'pod') {
      // sidepod: big graphic panel
      _drawBullMotif(ctx, w * 0.34, h * 0.5, h * 0.42, acc);
      ctx.fillStyle = '#ffffff';
      ctx.font = '900 26px Arial';
      ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
      ctx.fillText(sponsors[0], w * 0.56, h * 0.44);
      ctx.fillStyle = '#f2c218';
      ctx.font = '900 15px Arial';
      ctx.fillText(sponsors[1] || '', w * 0.56, h * 0.68);
    } else if (kind === 'cover') {
      // engine cover: diagonal accent flash running back off the airbox
      ctx.fillStyle = acc;
      ctx.beginPath();
      ctx.moveTo(0, h * 0.20); ctx.lineTo(w * 0.62, h * 0.02);
      ctx.lineTo(w * 0.86, h * 0.30); ctx.lineTo(0, h * 0.52);
      ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#f2c218';
      ctx.beginPath();
      ctx.moveTo(0, h * 0.54); ctx.lineTo(w * 0.86, h * 0.32);
      ctx.lineTo(w * 0.90, h * 0.42); ctx.lineTo(0, h * 0.64);
      ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.font = '900 22px Arial';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(sponsors[0], w * 0.5, h * 0.82);
    } else {
      // tub / general panels: thin accent chevron + small marks
      ctx.fillStyle = acc;
      ctx.beginPath();
      ctx.moveTo(w * 0.10, h); ctx.lineTo(w * 0.42, h * 0.30);
      ctx.lineTo(w * 0.56, h * 0.30); ctx.lineTo(w * 0.24, h);
      ctx.closePath(); ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.9)';
      ctx.font = '900 14px Arial';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(sponsors[1] || sponsors[0], w * 0.72, h * 0.5);
    }
  });
}

// BUILD 134: colours for the driver's helmet, race numbers and wheel covers
// (the bodywork livery above is unchanged)
const HELMET_THIRD = { redbull: 0xf2c218, ferrari: 0xffffff, mercedes: 0xc6cad2, mclaren: 0x5cc8ff, aston: 0xffffff,
  alpine: 0xffffff, williams: 0x0a1a3a, audi: 0x1a1a1a, racingbulls: 0xe10600, haas: 0x111111, cadillac: 0xffffff };
// race numbers (2026 entry list)
const CAR_NUMBERS = { VER: 3, HAD: 6, LEC: 16, HAM: 44, RUS: 63, ANT: 12, NOR: 1, PIA: 81, ALO: 14, STR: 18,
  GAS: 10, COL: 43, ALB: 23, SAI: 55, HUL: 27, BOR: 5, LAW: 30, LIN: 41, OCO: 31, BEA: 87, PER: 11, BOT: 77 };
function _lum(c) { return ((c >> 16 & 255) * 0.299 + (c >> 8 & 255) * 0.587 + (c & 255) * 0.114) / 255; }
function _liv(teamKey) {
  const t = TEAMS[teamKey] || { color: 0x888888, accent: 0xffffff };
  return { base: t.color, acc: t.accent, third: HELMET_THIRD[teamKey] != null ? HELMET_THIRD[teamKey] : 0xffffff,
    ink: _lum(t.color) > 0.62 ? 0x14161c : 0xffffff };
}

// Per-driver decal sheet, 512×384 in three rows of 128:
//   0 race number, big (nose top, fin)   1 driver code
//   2 number + code (nose sides)         3 team-accent chevron (nose top)
//   4 nose sponsor, full width (the game's own OUTLAP mark, nobody's brand)
// (2.2) a career driver has their own number and code
function _carNo(d) { return String(d.number != null ? d.number : CAR_NUMBERS[d.id] != null ? CAR_NUMBERS[d.id] : ''); }
function _drvKey(d) { return d.id + (d.code ? ':' + d.code + _carNo(d) : ''); }
function decalTex(driver, teamKey) {
  const L = _liv(teamKey), num = _carNo(driver);
  const ink = _hex(L.ink), edge = L.ink === 0xffffff ? 'rgba(0,0,0,0.55)' : 'rgba(255,255,255,0.6)';
  return _carTex(512, 384, (ctx) => {
    ctx.clearRect(0, 0, 512, 384);
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round';
    const txt = (t, font, x, y, lw) => { ctx.font = font; ctx.lineWidth = lw; ctx.strokeStyle = edge; ctx.strokeText(t, x, y); ctx.fillStyle = ink; ctx.fillText(t, x, y); };
    // 0: the number fills its cell (two digits stay inside 256 px)
    let px = 162; ctx.font = 'italic 900 ' + px + 'px Arial';
    const nw = ctx.measureText(num).width; if (nw > 236) px = Math.floor(px * 236 / nw);
    txt(num, 'italic 900 ' + px + 'px Arial', 128, 72, 10);
    txt(driver.code || driver.id || '', '900 60px Arial', 384, 69, 6);                 // 1
    txt(num, 'italic 900 80px Arial', 64, 197, 7);                       // 2: number …
    ctx.fillStyle = _hex(L.acc); ctx.fillRect(126, 162, 6, 70);          //    divider in the team accent
    txt(driver.code || driver.id || '', '900 44px Arial', 192, 199, 5);                 //    … and code
    // 3: chevron pointing at the nose tip (the cockpit is "up" in this cell)
    ctx.fillStyle = _hex(L.acc); ctx.strokeStyle = edge; ctx.lineWidth = 4;
    ctx.beginPath(); ctx.moveTo(384, 244); ctx.lineTo(500, 146); ctx.lineTo(456, 146); ctx.lineTo(384, 206);
    ctx.lineTo(312, 146); ctx.lineTo(268, 146); ctx.closePath(); ctx.stroke(); ctx.fill();
    // 4: nose sponsor — OUTLAP wordmark with an accent underline
    txt('OUTLAP', 'italic 900 96px Arial', 256, 314, 8);
    ctx.fillStyle = _hex(L.acc); ctx.fillRect(120, 364, 272, 9);
  });
}

// Helmet: the driver's own design (derived from the team colours, varied per
// driver), a top stripe, the race number on the back. Sphere UVs: u = 0.25 is
// the front (+z), 0.75 the back; v = 1 the crown.
function helmetTex(driver, teamKey) {
  const L = _liv(teamKey), mate = typeof DRIVERS !== 'undefined' ? DRIVERS.filter(d => d.team === teamKey).findIndex(d => d.id === driver.id) : 0;
  const shell = mate === 1 ? L.acc : L.base, stripe = mate === 1 ? L.base : L.acc;
  const swap = (_lum(shell) > 0.85 && _lum(stripe) > 0.85) ? 0x14161c : stripe;
  return _carTex(256, 128, (ctx, w, h) => {
    ctx.fillStyle = _hex(shell); ctx.fillRect(0, 0, w, h);
    // crown stripe running front to back over the top
    ctx.fillStyle = _hex(swap);
    ctx.fillRect(0, 0, w, h * 0.16);
    ctx.fillRect(w * 0.22, 0, w * 0.06, h * 0.45); ctx.fillRect(w * 0.72, 0, w * 0.06, h * 0.45);
    // side flashes
    ctx.fillStyle = _hex(L.third);
    for (const u of [0, 0.5]) { ctx.beginPath(); ctx.moveTo(w * (u + 0.02), h * 0.62); ctx.lineTo(w * (u + 0.20), h * 0.40); ctx.lineTo(w * (u + 0.24), h * 0.46); ctx.lineTo(w * (u + 0.06), h * 0.70); ctx.closePath(); ctx.fill(); }
    // number on the back
    const num = _carNo(driver);
    ctx.fillStyle = _hex(_lum(shell) > 0.6 ? 0x14161c : 0xffffff);
    ctx.font = '900 26px Arial'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(num, w * 0.75, h * 0.40);
    // lower rim darker (chin / neck seal)
    ctx.fillStyle = 'rgba(0,0,0,0.55)'; ctx.fillRect(0, h * 0.86, w, h * 0.14);
  });
}

// Wheel cover face. Modern F1 runs solid aero covers over the rim, so a
// drawn disc is closer to the real car than modelled spokes would be —
// and it costs one mesh per wheel instead of a dozen.
function wheelCoverTex(teamKey, blurred) {
  const team = TEAMS[teamKey];
  return _carTex(128, 128, (ctx, w, h) => {
    const c = w / 2;
    ctx.fillStyle = _hex(_liv(teamKey).base);
    ctx.beginPath(); ctx.arc(c, c, c, 0, 7); ctx.fill();
    if (blurred) {
      // BUILD 134: spinning — the vents average out into a darker band, with
      // a faint highlight chasing round
      ctx.strokeStyle = 'rgba(0,0,0,0.30)'; ctx.lineWidth = 7;
      ctx.beginPath(); ctx.arc(c, c, c * 0.62, 0, 7); ctx.stroke();
      _streaks(ctx, w, c * 0.45, 10, 1.6, 0.35, 'rgba(255,255,255,A)');
    } else {
      // recessed vent slots
      ctx.strokeStyle = 'rgba(0,0,0,0.55)';
      ctx.lineWidth = 5;
      for (let i = 0; i < 7; i++) {
        const a = i / 7 * Math.PI * 2;
        ctx.beginPath();
        ctx.arc(c, c, c * 0.62, a, a + 0.55);
        ctx.stroke();
      }
      // a bright spoke mark so the roll shows at walking pace
      ctx.fillStyle = 'rgba(255,255,255,0.55)';
      ctx.fillRect(c - 3, c * 0.28, 6, c * 0.42);
    }
    // accent ring and centre nut
    ctx.strokeStyle = _hex(_liv(teamKey).acc); ctx.lineWidth = 6;
    ctx.beginPath(); ctx.arc(c, c, c * 0.84, 0, 7); ctx.stroke();
    ctx.fillStyle = '#2a2a30';
    ctx.beginPath(); ctx.arc(c, c, c * 0.20, 0, 7); ctx.fill();
    ctx.fillStyle = '#c8c8d0';
    ctx.beginPath(); ctx.arc(c, c, c * 0.11, 0, 7); ctx.fill();
  });
}

// ---------- BUILD 134: wheels that read as turning at any speed ----------
// A wheel turning 30+ times a second can't be drawn at its real rate: at 60 fps
// the marks jump further than their own spacing each frame and the eye sees
// them standing still (the "wagon wheel" effect) — which is why the wheels
// looked frozen once a car got going. Cameras and the F1 games show a smeared
// sidewall with the lettering chasing round. So each spinning face has three
// looks, picked by main.js from the wheel's real rate, and above ~30 km/h the
// drawn spin is capped to a rate the eye can follow (see main.js):
//   0 sharp    — lettering / vents you can watch roll (pulling away, pit lane)
//   1 smeared  — the same, motion-blurred
//   2 streaked — bright fading streaks chasing round a smooth band
// Sidewall: compound band at the shoulder + the (invented) tyre maker's name
// twice round, in white — the material tints it to the fitted compound.
function _sidewallDraw(ctx, W) {
  const c = W / 2, s = W / 256;
  ctx.strokeStyle = '#fff'; ctx.lineWidth = 6 * s;
  ctx.beginPath(); ctx.arc(c, c, 118 * s, 0, 7); ctx.stroke();
  ctx.fillStyle = '#fff'; ctx.font = '900 ' + Math.round(20 * s) + 'px Arial';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  const word = 'OUTLAP', R = 99 * s, step = 0.15;
  for (const base of [0, Math.PI]) {
    for (let i = 0; i < word.length; i++) {
      const a = base + (i - (word.length - 1) / 2) * step;
      ctx.save(); ctx.translate(c + Math.cos(a) * R, c + Math.sin(a) * R); ctx.rotate(a + Math.PI / 2);
      ctx.fillText(word[i], 0, 0); ctx.restore();
    }
    for (const off of [-0.78, 0.78]) {                       // compound blocks either side
      const a = base + off;
      ctx.save(); ctx.translate(c + Math.cos(a) * R, c + Math.sin(a) * R); ctx.rotate(a + Math.PI / 2);
      ctx.fillRect(-14 * s, -5 * s, 28 * s, 10 * s); ctx.restore();
    }
  }
}
// draw `src` (a canvas) smeared through ±spread radians about the centre
function _smear(ctx, src, W, spread, n, alpha) {
  const c = W / 2;
  for (let k = 0; k < n; k++) {
    const a = -spread + 2 * spread * k / (n - 1);
    ctx.save(); ctx.globalAlpha = alpha;
    ctx.translate(c, c); ctx.rotate(a); ctx.translate(-c, -c);
    ctx.drawImage(src, 0, 0); ctx.restore();
  }
}
// fading streaks chasing round radius R (two, opposite)
function _streaks(ctx, W, R, width, len, peak, color) {
  const c = W / 2, N = 36;
  ctx.lineWidth = width; ctx.lineCap = 'butt';
  for (const base of [0, Math.PI]) for (let i = 0; i < N; i++) {
    const t0 = i / N, t1 = (i + 1) / N;
    ctx.strokeStyle = color.replace('A', (peak * Math.pow(1 - t0, 1.6)).toFixed(3));
    ctx.beginPath(); ctx.arc(c, c, R, base - t0 * len, base - t1 * len, true); ctx.stroke();
  }
}
function sidewallTex(level) {
  return _carTex(256, 256, (ctx, W) => {
    ctx.clearRect(0, 0, W, W);
    if (level === 0) { _sidewallDraw(ctx, W); return; }
    const cv = document.createElement('canvas'); cv.width = cv.height = W;
    _sidewallDraw(cv.getContext('2d'), W);
    if (level === 1) { _smear(ctx, cv, W, 0.17, 9, 0.3); return; }
    // streaked: smooth band, the lettering averaged into a faint ring, and two
    // bright streaks
    const c = W / 2, s = W / 256;
    ctx.strokeStyle = 'rgba(255,255,255,0.85)'; ctx.lineWidth = 6 * s;
    ctx.beginPath(); ctx.arc(c, c, 118 * s, 0, 7); ctx.stroke();
    ctx.strokeStyle = 'rgba(255,255,255,0.22)'; ctx.lineWidth = 18 * s;
    ctx.beginPath(); ctx.arc(c, c, 99 * s, 0, 7); ctx.stroke();
    _streaks(ctx, W, 99 * s, 18 * s, 1.9, 0.85, 'rgba(255,255,255,A)');
  });
}

// Tyre: circumferential tread grooves plus rubber grain. Cylinder side UVs
// run u around the circumference and v across the tread, so horizontal bands
// here become grooves running around the tyre. BUILD 134: the sharp version
// carries faint scuffs across the tread (so a slowly turning tyre reads as
// turning); the blurred one is the same rubber without them.
function tyreTex(blurred) {
  return _carTex(64, 128, (ctx, w, h) => {
    ctx.fillStyle = '#17171a'; ctx.fillRect(0, 0, w, h);
    [0.28, 0.5, 0.72].forEach(v => {
      ctx.fillStyle = '#0a0a0c';
      ctx.fillRect(0, h * v - 3, w, 6);
    });
    for (let i = 0; i < 900; i++) {
      const g = 20 + Math.random() * 26;
      ctx.fillStyle = 'rgba(' + (g | 0) + ',' + (g | 0) + ',' + ((g + 3) | 0) + ',0.6)';
      ctx.fillRect(Math.random() * w, Math.random() * h, blurred ? 6 : 2, 2);
    }
    if (!blurred) for (let i = 0; i < 6; i++) {
      ctx.fillStyle = 'rgba(120,120,128,0.22)';
      ctx.fillRect(i * w / 6 + 2, h * 0.18, 3, h * 0.64);
    }
    // shoulder shading at both edges
    const sh = ctx.createLinearGradient(0, 0, 0, h);
    sh.addColorStop(0, 'rgba(0,0,0,0.55)');
    sh.addColorStop(0.16, 'rgba(0,0,0,0)');
    sh.addColorStop(0.84, 'rgba(0,0,0,0)');
    sh.addColorStop(1, 'rgba(0,0,0,0.55)');
    ctx.fillStyle = sh; ctx.fillRect(0, 0, w, h);
  });
}

// Carbon fibre: a 2x2 twill, just enough light and dark to catch the eye close up.
function carbonTex() {
  return _carTex(32, 32, (ctx, w) => {
    const s = w / 8;
    for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) {
      const v = ((x + y) >> 1) % 2 ? 236 : 176; ctx.fillStyle = 'rgb(' + v + ',' + v + ',' + (v + 6) + ')'; ctx.fillRect(x * s, y * s, s, s);
    }
  });
}

// Steering wheel face: rev-light strip, small display, and the button/rotary
// cluster painted on rather than modelled, which keeps the part count down.
function wheelFaceTex(teamKey) {
  const team = TEAMS[teamKey];
  return _carTex(256, 128, (ctx, w, h) => {
    ctx.fillStyle = '#131317'; ctx.fillRect(0, 0, w, h);
    // carbon weave suggestion
    for (let i = 0; i < 900; i++) {
      ctx.fillStyle = 'rgba(255,255,255,' + (0.02 + Math.random() * 0.05) + ')';
      ctx.fillRect(Math.random() * w, Math.random() * h, 3, 1);
    }
    // rev-light strip across the top
    const cols = ['#2ecc71','#2ecc71','#2ecc71','#2ecc71','#ffd12e','#ffd12e','#ffd12e','#e10600','#e10600','#8a2be2'];
    cols.forEach((c, i) => {
      ctx.fillStyle = c;
      ctx.fillRect(14 + i * 23, 10, 16, 10);
    });
    // display panel
    ctx.fillStyle = '#04140a'; ctx.fillRect(66, 32, 124, 46);
    ctx.strokeStyle = '#3a4250'; ctx.lineWidth = 2; ctx.strokeRect(66, 32, 124, 46);
    ctx.fillStyle = '#7dffb0';
    ctx.font = '900 30px Arial'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    ctx.fillText('6', 78, 56);
    ctx.font = '900 15px Arial';
    ctx.fillText('1:18.4', 108, 50);
    ctx.fillStyle = '#ffd12e';
    ctx.font = '900 12px Arial';
    ctx.fillText('SOC 84%', 108, 68);
    // button cluster
    const btn = (x, y, c) => { ctx.fillStyle = c; ctx.beginPath(); ctx.arc(x, y, 9, 0, 7); ctx.fill();
      ctx.strokeStyle = 'rgba(0,0,0,0.6)'; ctx.lineWidth = 2; ctx.stroke(); };
    btn(30, 46, '#e10600'); btn(30, 74, '#2b7fe0');
    btn(226, 46, '#ffd12e'); btn(226, 74, '#2ecc71');
    btn(96, 100, '#c8ccd4'); btn(160, 100, '#c8ccd4');
    // team accent bar along the bottom
    ctx.fillStyle = _hex(team.accent);
    ctx.fillRect(0, h - 8, w, 8);
  });
}

// Driver's steering wheel + gloves, built only for the player's car (see the
// cockpit flag) since nobody ever sees anyone else's. Returns the mount group
// with .userData.spin — the child that rotates with steering input.
function buildCockpitRig(teamKey) {
  const mount = new THREE.Group();
  // sits in front of and below the driver's eye line; the mount is tilted so
  // the top of the wheel leans back toward the driver like the real thing
  mount.position.set(0, 0.72, 0.44);
  mount.rotation.x = -0.45;

  const spin = new THREE.Group();
  mount.add(spin);
  mount.userData.spin = spin;

  const mGrip = new THREE.MeshStandardMaterial({ color: VIS.lin(0x17171b), metalness: 0.25, roughness: 0.62 });
  const mFace = new THREE.MeshStandardMaterial({ map: _shared(teamKey+':face', () => wheelFaceTex(teamKey)), metalness: 0.3, roughness: 0.45 });
  const mMetal= new THREE.MeshStandardMaterial({ color: VIS.lin(0x8d919c), metalness: 0.85, roughness: 0.3 });
  const mGlove= new THREE.MeshStandardMaterial({ color: VIS.lin(0x1b1b22), metalness: 0.1, roughness: 0.78 });
  const mSuit = new THREE.MeshStandardMaterial({ color: VIS.lin(TEAMS[teamKey].color), metalness: 0.0, roughness: 0.8 });

  const part = (w,h,d,mat,x,y,z,rz) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w,h,d), mat);
    m.position.set(x,y,z);
    if (rz) m.rotation.z = rz;
    spin.add(m);
    return m;
  };

  // butterfly rim: flat top bar, two vertical grips, open at the bottom
  part(0.34, 0.048, 0.040, mGrip, 0, 0.104, 0);
  part(0.066, 0.180, 0.055, mGrip, -0.163, -0.012, 0, 0.10);
  part(0.066, 0.180, 0.055, mGrip,  0.163, -0.012, 0, -0.10);
  // hub carrying the display/button face (texture faces the driver, -z)
  part(0.245, 0.150, 0.030, mFace, 0, 0.010, -0.018);
  part(0.250, 0.160, 0.026, mGrip, 0, 0.010, 0.004);
  // rotary dials
  [[-0.082,-0.058],[0.082,-0.058]].forEach(([x,y]) => {
    const d = new THREE.Mesh(new THREE.CylinderGeometry(0.020, 0.020, 0.022, 10), mMetal);
    d.rotation.x = Math.PI/2;
    d.position.set(x, y, -0.026);
    spin.add(d);
  });
  // shift paddles behind the wheel
  part(0.055, 0.085, 0.010, mMetal, -0.118, -0.010, 0.046, 0.22);
  part(0.055, 0.085, 0.010, mMetal,  0.118, -0.010, 0.046, -0.22);

  // gloves gripping the rim, with forearms running back out of frame
  [[-1],[1]].forEach(([s]) => {
    const hand = new THREE.Mesh(new THREE.BoxGeometry(0.058, 0.115, 0.078), mGlove);
    hand.position.set(s*0.170, -0.012, -0.030);
    hand.rotation.z = s * -0.10;
    spin.add(hand);
    const thumb = new THREE.Mesh(new THREE.BoxGeometry(0.026, 0.052, 0.030), mGlove);
    thumb.position.set(s*0.140, 0.050, -0.040);
    spin.add(thumb);
    // forearm hangs off the mount, not the spinning part — it shouldn't
    // cartwheel with the wheel
    const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.043, 0.052, 0.30, 8), mSuit);
    arm.rotation.x = Math.PI/2 - 0.35;
    arm.rotation.z = s * 0.18;
    arm.position.set(s*0.172, -0.075, 0.14);
    mount.add(arm);
  });

  mount.traverse(o => { if (o.isMesh) { o.castShadow = false; o.receiveShadow = false; } });
  return mount;
}

// ---------- shaped-geometry helpers (replace the old all-box bodywork) ----------
// Side profile [[z,y],...] extruded across the car's width, edges rounded by a
// bevel. Centred on x=0; returns the geometry.
function _sideProfileGeo(pts, width, bevel) {
  const sh = new THREE.Shape();
  pts.forEach((p, i) => i ? sh.lineTo(p[0], p[1]) : sh.moveTo(p[0], p[1]));
  const b = bevel || 0, depth = Math.max(0.002, width - 2 * b);
  const geo = new THREE.ExtrudeGeometry(sh, { depth, bevelEnabled: b > 0, bevelThickness: b,
    bevelSize: b * 0.85, bevelSegments: 3, curveSegments: 6 });
  geo.rotateY(-Math.PI / 2);          // shape x → car z, extrusion → car −x
  geo.translate(depth / 2, 0, 0);     // centre across the width
  return geo;
}
// Plan-view outline [[x,z],...] extruded downward by `thick` (floors, plates).
function _planGeo(pts, thick) {
  const sh = new THREE.Shape();
  pts.forEach((p, i) => i ? sh.lineTo(p[0], p[1]) : sh.moveTo(p[0], p[1]));
  const geo = new THREE.ExtrudeGeometry(sh, { depth: thick, bevelEnabled: false });
  geo.rotateX(Math.PI / 2);           // shape y → car z, extrusion → car −y
  return geo;
}
// Cambered airfoil (NACA-style thickness) spanning the car's width. Leading
// edge toward +z, centred on the mid-chord so it pivots naturally. Negative
// camber = inverted wing (downforce), which is how every F1 wing is shaped.
function _airfoilGeo(span, chord, thick, camber) {
  const n = 14, up = [], lo = [];
  for (let i = 0; i <= n; i++) {
    const t = (1 - Math.cos(Math.PI * i / n)) / 2;          // cosine spacing
    const yt = 5 * thick * (0.2969 * Math.sqrt(t) - 0.126 * t - 0.3516 * t * t + 0.2843 * t ** 3 - 0.1015 * t ** 4);
    const yc = camber * 4 * t * (1 - t);
    const a = (0.5 - t) * chord;
    up.push([a, (yc + yt) * chord]); lo.push([a, (yc - yt) * chord]);
  }
  const pts = up.concat(lo.reverse().slice(1, -1));
  const sh = new THREE.Shape();
  pts.forEach((p, i) => i ? sh.lineTo(p[0], p[1]) : sh.moveTo(p[0], p[1]));
  const geo = new THREE.ExtrudeGeometry(sh, { depth: span, bevelEnabled: false });
  geo.rotateY(-Math.PI / 2);
  geo.translate(span / 2, 0, 0);
  return geo;
}
// Thin round tube between two points (wishbones, pushrods, stalks).
function _tubeGeo(a, b, r) {
  const A = new THREE.Vector3(a[0], a[1], a[2]), B = new THREE.Vector3(b[0], b[1], b[2]);
  const len = A.distanceTo(B);
  const geo = new THREE.CylinderGeometry(r, r, len, 6);
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), B.clone().sub(A).normalize());
  geo.applyMatrix4(new THREE.Matrix4().makeRotationFromQuaternion(q));   // r128 has no geometry.applyQuaternion
  const m = A.clone().add(B).multiplyScalar(0.5);
  geo.translate(m.x, m.y, m.z);
  return geo;
}
// Remap a geometry's UVs to 0..1 across its extent so a livery texture laid
// out for one panel covers a shaped panel once, instead of tiling per metre.
function _normUV(geo) {
  const uv = geo.attributes.uv; if (!uv) return geo;
  let u0 = 1e9, u1 = -1e9, v0 = 1e9, v1 = -1e9;
  for (let i = 0; i < uv.count; i++) { const u = uv.getX(i), v = uv.getY(i);
    if (u < u0) u0 = u; if (u > u1) u1 = u; if (v < v0) v0 = v; if (v > v1) v1 = v; }
  const du = (u1 - u0) || 1, dv = (v1 - v0) || 1;
  // Side panels are flat caps whose u runs along car +z. Seen from the car's
  // left (+x) that runs right-to-left, so sponsor text read mirrored on that
  // side. Flip u on +x-facing faces so both sides read correctly.
  const nrm = geo.attributes.normal;
  for (let i = 0; i < uv.count; i++) {
    let u = (uv.getX(i) - u0) / du;
    if (nrm && nrm.getX(i) > 0.5) u = 1 - u;
    uv.setXY(i, u, (uv.getY(i) - v0) / dv);
  }
  uv.needsUpdate = true;
  return geo;
}
// Merge the static parts of a car by material (and shadow role) into one mesh
// each. A detailed car is ~120 parts; 22 of them unmerged would be ~2,600
// draw calls. Merged it's ~25 per car — fewer than the old box model.
function _mergeStatic(g, keep) {
  const buckets = new Map(), victims = [];
  g.children.forEach(o => {
    if (!o.isMesh || keep.has(o) || Array.isArray(o.material)) return;
    const key = o.material.uuid + (o.userData.caster ? ':c' : ':n');
    if (!buckets.has(key)) buckets.set(key, { mat: o.material, caster: !!o.userData.caster, parts: [] });
    buckets.get(key).parts.push(o);
  });
  buckets.forEach(bk => {
    if (bk.parts.length < 2) return;
    let total = 0; const geos = bk.parts.map(o => {
      o.updateMatrix();
      const src = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone();
      src.applyMatrix4(o.matrix); total += src.attributes.position.count; return src;
    });
    const pos = new Float32Array(total * 3), nor = new Float32Array(total * 3), uvs = new Float32Array(total * 2);
    let off = 0;
    geos.forEach(ge => {
      const c = ge.attributes.position.count;
      pos.set(ge.attributes.position.array, off * 3);
      if (ge.attributes.normal) nor.set(ge.attributes.normal.array, off * 3);
      if (ge.attributes.uv) uvs.set(ge.attributes.uv.array, off * 2);
      off += c; ge.dispose();
    });
    const mg = new THREE.BufferGeometry();
    mg.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    mg.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    mg.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    mg.computeBoundingSphere();
    const mm = new THREE.Mesh(mg, bk.mat);
    mm.userData.caster = bk.caster;
    bk.parts.forEach(o => { victims.push(o); });
    g.add(mm);
  });
  victims.forEach(o => { g.remove(o); o.geometry.dispose(); });
}

// 1.0 = the model's own size. (BUILD 88 shrank it to the real 2026 dimensions,
// but on screen the cars already read SMALL next to F1 25 — that's mostly the
// camera; see the chase/onboard cameras in main.js.)
const CAR_SCALE = 1.0;
function buildF1Car(teamKey, opts) {
  opts = opts || {};
  const team = TEAMS[teamKey];
  const g = new THREE.Group();

  // PBR paint + carbon: picks up sky reflections via scene.environment (IBL)
  const liveryMain  = _shared(teamKey+':main',  () => liveryTex(teamKey, 'main'));
  const liveryPod   = _shared(teamKey+':pod',   () => liveryTex(teamKey, 'pod'));
  const liveryCover = _shared(teamKey+':cover', () => liveryTex(teamKey, 'cover'));
  // BUILD 134: lacquered paint — a clear coat over the colour (two specular
  // layers), so the bodywork carries sharp sky reflections like a real car.
  // Phones / smooth mode keep the single-layer paint (cheaper to shade).
  const lite = (typeof window !== 'undefined') && ((window.__GFX && window.__GFX.mode === 'smooth') ||
    (typeof document !== 'undefined' && document.body && document.body.classList.contains('touch')));
  const paint = o => lite || !THREE.MeshPhysicalMaterial ? new THREE.MeshStandardMaterial(Object.assign({ metalness: 0.32, roughness: 0.34 }, o))
    : new THREE.MeshPhysicalMaterial(Object.assign({ metalness: 0.08, roughness: 0.5, clearcoat: 1.0, clearcoatRoughness: 0.07 }, o));
  // (BUILD 134: hex colours are sRGB; three r128 takes material.color as
  // linear, so flat-colour parts came out lighter than the same colour in the
  // livery textures — a Ferrari nose read pink, a Red Bull nose pale blue.
  // Converted, the nose and wings now match the bodywork.)
  const srgb = hex => { const c = new THREE.Color(hex); return c.convertSRGBToLinear ? c.convertSRGBToLinear() : c; };
  const mBody = paint({ color: srgb(_liv(teamKey).base) });
  const mLivery = paint({ map: liveryMain });
  const mPod  = paint({ map: liveryPod });
  const mCover= paint({ map: liveryCover });
  // Values are physical ones: paint and rubber are not metals, bare metal is,
  // and carbon is a very dark, half-glossy weave (BUILD 151; it was drawn from
  // an unconverted colour and came out mid grey)
  const mAcc  = paint({ color: srgb(team.accent) });
  const mDark = new THREE.MeshStandardMaterial({ color: srgb(0x232429), metalness: 0.0, roughness: 0.72 });
  const weave = lite ? null : _shared('carbon', carbonTex); if (weave) weave.repeat.set(16, 16);
  const mCarb = new THREE.MeshStandardMaterial(Object.assign({ color: srgb(0x34363c), metalness: 0.15, roughness: 0.36 }, weave ? { map: weave } : {}));
  const mTyre = new THREE.MeshStandardMaterial({ map: _shared('tyre', () => tyreTex(false)), color: 0xffffff, metalness: 0.0, roughness: 0.86 });
  const mTyreB = new THREE.MeshStandardMaterial({ map: _shared('tyreB', () => tyreTex(true)), color: 0xffffff, metalness: 0.0, roughness: 0.80 });
  const mRim  = new THREE.MeshStandardMaterial({ color: srgb(0xb4b6bd), metalness: 1.0, roughness: 0.28 });
  const mCover2 = new THREE.MeshStandardMaterial({ map: _shared(teamKey+':wheel', () => wheelCoverTex(teamKey)), metalness: 0.65, roughness: 0.35, side: THREE.DoubleSide });
  const mCover2B = new THREE.MeshStandardMaterial({ map: _shared(teamKey+':wheelB', () => wheelCoverTex(teamKey, true)), metalness: 0.65, roughness: 0.35, side: THREE.DoubleSide });
  // carbon brake discs: they glow when the brakes are hot (main.js sets the heat)
  const mDisc = new THREE.MeshStandardMaterial({ color: srgb(0x3c3b3a), metalness: 0.1, roughness: 0.6, emissive: srgb(0xff5a1a), emissiveIntensity: 0 });
  const drv = opts.driver || null;
  const mHelm = drv
    ? paint({ map: _shared('helmet:' + _drvKey(drv), () => helmetTex(drv, teamKey)) })
    : new THREE.MeshStandardMaterial({ color: opts.helmet || 0xffffff, metalness: 0.3, roughness: 0.25 });
  const mVisor = new THREE.MeshStandardMaterial({ color: srgb(0x4a4f5c), metalness: 0.9, roughness: 0.08 });    // tinted, mirror-coated; also the wing mirrors' glass
  const mSuit = new THREE.MeshStandardMaterial({ color: srgb(_liv(teamKey).base), metalness: 0.05, roughness: 0.8 });
  const mDecal = drv ? new THREE.MeshStandardMaterial({ map: _shared('decal:' + _drvKey(drv), () => decalTex(drv, teamKey)),
    transparent: true, alphaTest: 0.35, metalness: 0.2, roughness: 0.4, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }) : null;
  [mBody, mLivery, mPod, mCover, mAcc, mHelm].forEach(m => { m.envMapIntensity = 0.5; m.color.multiplyScalar(0.82); }); mCarb.envMapIntensity = 0.8; mDark.envMapIntensity = 0.6;

  function box(w,h,d,mat,x,y,z,rx,ry,rz) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w,h,d), mat);
    m.position.set(x,y,z);
    if (rx) m.rotation.x = rx;
    if (ry) m.rotation.y = ry;
    if (rz) m.rotation.z = rz;
    g.add(m);
    return m;
  }

  // shaped part helper: add a prebuilt geometry at a position
  function part(geo, mat, x, y, z, rx, ry, rz) {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x || 0, y || 0, z || 0);
    if (rx) m.rotation.x = rx; if (ry) m.rotation.y = ry; if (rz) m.rotation.z = rz;
    g.add(m);
    return m;
  }
  const tube = (a, b, r, mat) => part(_tubeGeo(a, b, r || 0.018), mat || mCarb);

  // ---------- survival cell: nose → tub → engine cover ----------
  // Rounded extruded side profiles instead of stacked boxes. The nose is a
  // flat, tapering 2026-style nose; the tub carries the livery; the engine
  // cover rises into the airbox and sweeps down to the gearbox.
  // BUILD 134: shorter nose and front wing — the overhang ahead of the front
  // axle was ~1.3 m; the 2026 cars are shorter (~1.0 m), so everything ahead
  // of z = 1.6 is pulled back by 0.2 m.
  const NK = (2.84 - 1.6) / (3.04 - 1.6), nz = z => z > 1.6 ? 1.6 + (z - 1.6) * NK : z;
  const nzp = pts => pts.map(([z, y]) => [nz(z), y]);
  part(_sideProfileGeo(nzp([[3.02,0.30],[3.04,0.37],[2.70,0.44],[2.20,0.50],[1.60,0.58],[1.30,0.60],
                        [1.30,0.24],[1.80,0.25],[2.40,0.27],[2.85,0.28]]), 0.30, 0.06), mBody).userData.caster = true;
  part(_sideProfileGeo(nzp([[3.06,0.31],[3.08,0.36],[2.92,0.39],[2.86,0.29]]), 0.26, 0.03), mAcc);   // nose tip
  part(_normUV(_sideProfileGeo([[1.45,0.22],[1.45,0.60],[1.10,0.64],[0.70,0.65],[0.20,0.64],
                                [-0.40,0.62],[-0.40,0.20],[0.30,0.18],[1.00,0.19]], 0.74, 0.09)), mLivery).userData.caster = true;
  // cockpit rim
  part(_sideProfileGeo([[0.78,0.62],[0.78,0.70],[0.10,0.72],[-0.18,0.74],[-0.18,0.62]], 0.60, 0.04), mCarb);
  part(_normUV(_sideProfileGeo([[0.02,0.58],[0.02,1.10],[-0.18,1.17],[-0.45,1.14],[-0.85,1.02],
                                [-1.30,0.86],[-1.70,0.70],[-1.98,0.58],[-2.04,0.46],[-2.04,0.30],
                                [-1.00,0.30],[-0.30,0.40]], 0.40, 0.10)), mCover).userData.caster = true;
  // airbox intake mouth + roll-hoop T-cam and antenna
  part(_sideProfileGeo([[0.05,0.96],[0.07,1.10],[0.00,1.12],[-0.02,0.97]], 0.20, 0.03), mDark);
  box(0.10, 0.05, 0.14, mDark, 0, 1.20, -0.20);                                 // T-cam pod
  box(0.10, 0.012, 0.14, mAcc, 0, 1.228, -0.20);
  tube([0, 1.10, -0.55], [0, 1.30, -0.62], 0.006, mDark);                        // antenna
  // shark fin (thin, trailing into the rear wing)
  part(_sideProfileGeo([[-0.45,1.10],[-0.62,1.22],[-1.60,1.13],[-1.78,0.92],[-1.60,0.80],[-0.90,0.98]], 0.03, 0), mBody);
  part(_sideProfileGeo([[-0.62,1.22],[-1.60,1.13],[-1.62,1.08],[-0.66,1.17]], 0.034, 0), mAcc);

  // ---------- front wing: airfoil elements + shaped endplates ----------
  // Built as one group so damage can droop it and then drop it off whole.
  const fwGrp = new THREE.Group();
  const fwPart = (geo, mat, x, y, z, rx) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); if (rx) m.rotation.x = rx; m.userData.caster = true; fwGrp.add(m); return m; };
  // (BUILD 134: 0.2 m further back with the shorter nose; the flaps still
  // clear the front tyres by ~4 cm)
  fwPart(_airfoilGeo(1.92, 0.52, 0.09, -0.05), mCarb, 0, 0.12, 2.66, 0.05);       // main plane
  fwPart(_airfoilGeo(1.90, 0.30, 0.10, -0.06), mCarb, 0, 0.20, 2.44, 0.30);       // flap 1
  fwPart(_airfoilGeo(1.88, 0.22, 0.10, -0.06), mBody, 0, 0.28, 2.32, 0.55);       // flap 2
  fwPart(_airfoilGeo(1.86, 0.15, 0.10, -0.05), mAcc,  0, 0.35, 2.24, 0.75);       // top flap
  [-1, 1].forEach(s => {
    fwPart(_sideProfileGeo([[2.94,0.06],[2.92,0.20],[2.76,0.30],[2.44,0.42],[2.25,0.43],
                            [2.23,0.34],[2.32,0.10],[2.50,0.06]], 0.035, 0), mCarb, s * 0.965, 0, 0);
    fwPart(_sideProfileGeo([[2.76,0.30],[2.44,0.42],[2.25,0.43],[2.27,0.395],[2.44,0.385],[2.75,0.275]], 0.04, 0), mAcc, s * 0.965, 0, 0);
    fwPart(_sideProfileGeo([[2.70,0.12],[2.66,0.30],[2.50,0.31],[2.54,0.12]], 0.02, 0), mCarb, s * 0.14, 0, 0); // nose pylons
  });
  g.add(fwGrp);

  // ---------- suspension: tube wishbones + pushrods ----------
  [[1.80, 0.85], [-1.60, 0.80]].forEach(([z, wx]) => {
    [-1, 1].forEach(s => {
      const ux = s * (wx - 0.10);
      tube([s * 0.30, 0.54, z + 0.22], [ux, 0.50, z]);        // upper wishbone, front leg
      tube([s * 0.30, 0.54, z - 0.20], [ux, 0.50, z]);        // upper wishbone, rear leg
      tube([s * 0.28, 0.30, z + 0.26], [ux, 0.24, z]);        // lower wishbone
      tube([s * 0.28, 0.30, z - 0.24], [ux, 0.24, z]);
      tube([s * 0.32, 0.58, z - 0.05], [ux, 0.26, z + 0.02], 0.014);   // pushrod
      tube([s * 0.30, 0.44, z + 0.10], [ux, 0.40, z + 0.12], 0.012);   // track rod
    });
  });

  // ---------- sidepods: undercut inlet + downwash ramp ----------
  [-1, 1].forEach(s => {
    part(_normUV(_sideProfileGeo([[0.66,0.42],[0.70,0.70],[0.40,0.75],[-0.10,0.69],[-0.70,0.54],
                                  [-1.25,0.38],[-1.45,0.28],[-1.20,0.20],[-0.20,0.20],[0.30,0.30]], 0.44, 0.10)),
         mPod, s * 0.60, 0, 0).userData.caster = true;
    part(_sideProfileGeo([[0.73,0.46],[0.75,0.66],[0.70,0.67],[0.68,0.47]], 0.32, 0.02), mDark, s * 0.60, 0, 0); // inlet
    part(_sideProfileGeo([[0.40,0.75],[-0.10,0.69],[-0.70,0.54],[-0.70,0.515],[-0.10,0.665],[0.40,0.725]], 0.40, 0), mAcc, s * 0.60, 0.01, 0);
    // floor-edge wing and bargeboard-style vanes ahead of the pod
    box(0.09, 0.03, 1.9, mCarb, s * 0.92, 0.15, 0.10);
    part(_sideProfileGeo([[1.10,0.14],[1.05,0.40],[0.80,0.44],[0.78,0.14]], 0.03, 0), mCarb, s * 0.80, 0, 0);
    part(_sideProfileGeo([[0.95,0.14],[0.92,0.34],[0.72,0.36],[0.70,0.14]], 0.03, 0), mCarb, s * 0.70, 0, 0);
    // mirrors: stalk + shaped housing + glass
    tube([s * 0.34, 0.66, 0.70], [s * 0.52, 0.76, 0.66], 0.012);
    part(_sideProfileGeo([[0.70,0.73],[0.70,0.81],[0.62,0.82],[0.60,0.74]], 0.18, 0.02), mCarb, s * 0.55, 0, 0);
    box(0.15, 0.06, 0.005, mVisor, s * 0.55, 0.775, 0.595);
  });

  // ---------- floor, edge fences, diffuser ----------
  part(_planGeo([[-0.34,1.40],[0.34,1.40],[0.78,1.00],[0.96,0.60],[0.96,-1.25],[0.64,-1.78],
                 [-0.64,-1.78],[-0.96,-1.25],[-0.96,0.60],[-0.78,1.00]], 0.035), mCarb, 0, 0.12, 0).userData.caster = true;
  [-1, 1].forEach(s => {
    box(0.02, 0.10, 0.9, mCarb, s * 0.55, 0.13, 1.05, 0, s * 0.10);      // floor fences
    box(0.02, 0.10, 0.9, mCarb, s * 0.40, 0.13, 1.10, 0, s * 0.06);
  });
  box(1.20, 0.025, 0.60, mCarb, 0, 0.22, -1.86, 0.45).userData.caster = true;   // diffuser ramp
  [-0.45, -0.15, 0.15, 0.45].forEach(x => box(0.018, 0.26, 0.55, mCarb, x, 0.22, -1.86)); // strakes
  // gearbox / crash structure + rain light + exhaust
  box(0.26, 0.20, 0.30, mCarb, 0, 0.40, -2.00);
  const exh = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.055, 0.14, 12, 1, true), mDisc);
  exh.rotation.x = Math.PI / 2; exh.position.set(0, 0.58, -2.02); g.add(exh);

  // ---------- halo ----------
  const haloRing = new THREE.Mesh(new THREE.TorusGeometry(0.40, 0.04, 8, 24, Math.PI), mCarb);
  haloRing.position.set(0, 0.90, 0.42);
  haloRing.rotation.x = Math.PI/2;
  g.add(haloRing);
  g.userData.haloStrut = box(0.06, 0.38, 0.09, mCarb, 0, 0.84, 0.82); // centre strut
  box(0.05, 0.12, 0.10, mCarb, -0.40, 0.86, 0.42);          // side mounts
  box(0.05, 0.12, 0.10, mCarb,  0.40, 0.86, 0.42);

  // ---------- driver ----------
  // BUILD 134: a proper figure — painted helmet (the driver's own design and
  // number), a curved tinted visor that catches the light, a small crown
  // spoiler, team-colour suit shoulders, HANS collar and the cockpit headrest
  // wrapped round the helmet.
  const helmet = new THREE.Mesh(new THREE.SphereGeometry(0.160, 24, 16), mHelm);
  helmet.scale.set(0.96, 0.98, 1.10);
  helmet.position.set(0, 0.80, 0.28);
  g.add(helmet);
  // visor: a band of a slightly larger sphere across the front (phi around y;
  // three's sphere puts phi = 3π/2 at +z, the front)
  const visor = new THREE.Mesh(new THREE.SphereGeometry(0.1625, 20, 6, Math.PI * 0.5 - 0.95, 1.9, Math.PI * 0.36, Math.PI * 0.16), mVisor);
  visor.scale.copy(helmet.scale); visor.position.copy(helmet.position);
  g.add(visor);
  // chin bar under the visor
  const chin = new THREE.Mesh(new THREE.SphereGeometry(0.158, 16, 4, Math.PI * 0.5 - 0.7, 1.4, Math.PI * 0.55, Math.PI * 0.17), mHelm);
  chin.scale.set(0.97, 0.98, 1.16); chin.position.copy(helmet.position);
  g.add(chin);
  box(0.11, 0.025, 0.07, mHelm, 0, 0.955, 0.18, -0.25);     // crown spoiler
  box(0.40, 0.09, 0.22, mSuit, 0, 0.665, 0.21);             // shoulders
  box(0.30, 0.05, 0.16, mDark, 0, 0.70, 0.22);              // HANS collar
  // headrest: back + two side pads round the helmet
  box(0.42, 0.13, 0.09, mDark, 0, 0.73, 0.10);
  [-1, 1].forEach(s => box(0.07, 0.11, 0.30, mDark, s * 0.20, 0.73, 0.26));
  // race numbers: on the nose and both sides of the fin
  if (mDecal) {
    // one cell of the sheet (cell 4 spans the full bottom row). `curve` bends
    // the decal over the nose's rounded top edges (the bevel drops ~5 cm over
    // the outer 6 cm each side), so a wide one sits on the paint, not above it.
    const dec = (wd, ht, cell, x, y, z, rx, ry, curve) => {
      const geo = new THREE.PlaneGeometry(wd, ht, curve ? 16 : 1, 1);
      const row = cell === 4 ? 2 : (cell >> 1), cu = cell === 4 ? 0 : (cell % 2) * 0.5, du = cell === 4 ? 1 : 0.5;
      const uv = geo.attributes.uv, v0 = 1 - (row + 1) / 3;
      for (let i = 0; i < uv.count; i++) uv.setXY(i, cu + uv.getX(i) * du, v0 + uv.getY(i) / 3);
      if (curve) {
        const pos = geo.attributes.position;
        for (let i = 0; i < pos.count; i++) {
          const u = Math.max(0, Math.abs(pos.getX(i)) - 0.09);
          pos.setZ(i, -0.051 * (1 - Math.sqrt(Math.max(0, 1 - Math.pow(Math.min(1, u / 0.06), 2)))));
        }
        geo.computeVertexNormals();
      }
      const m = new THREE.Mesh(geo, mDecal); m.position.set(x, y, z);
      m.rotation.order = 'YXZ'; if (ry) m.rotation.y = ry; if (rx) m.rotation.x = rx;
      g.add(m); return m;
    };
    // nose top, reading from the front: sponsor toward the tip, a big number,
    // the team chevron behind it
    dec(0.27, 0.0675, 4, 0, 0.503, 2.50, -Math.PI / 2 + 0.14, 0, true); // nose sponsor
    dec(0.30, 0.15, 0, 0, 0.543, 2.22, -Math.PI / 2 + 0.14, 0, true);   // race number, nose-wide
    dec(0.16, 0.08, 3, 0, 0.585, 1.93, -Math.PI / 2 + 0.155, 0);        // team chevron
    dec(0.34, 0.17, 2, 0.152, 0.40, 2.33, 0, Math.PI / 2);             // nose sides: number + driver code
    dec(0.34, 0.17, 2, -0.152, 0.40, 2.33, 0, -Math.PI / 2);
    dec(0.32, 0.13, 0, 0.0175, 1.08, -1.25, 0, Math.PI / 2);           // fin, right side
    dec(0.32, 0.13, 0, -0.0175, 1.08, -1.25, 0, -Math.PI / 2);         // fin, left side
  }
  // ---------- rear wing: shaped endplates, airfoil planes, beam wing ----------
  [-1, 1].forEach(s => {
    part(_sideProfileGeo([[-1.74,0.62],[-1.72,1.10],[-1.82,1.18],[-2.20,1.14],[-2.24,0.94],[-2.12,0.62]], 0.03, 0), mCarb, s * 0.52, 0, 0);
    part(_sideProfileGeo([[-1.72,1.10],[-1.82,1.18],[-2.20,1.14],[-2.21,1.09],[-1.83,1.13],[-1.74,1.06]], 0.034, 0), mAcc, s * 0.52, 0, 0);
    part(_sideProfileGeo([[-1.78,0.62],[-1.86,0.92],[-1.96,0.92],[-1.90,0.62]], 0.03, 0), mCarb, s * 0.10, 0, 0); // swan necks
  });
  part(_airfoilGeo(1.02, 0.30, 0.10, -0.07), mBody, 0, 0.90, -2.00, 0.28).userData.caster = true;   // main plane
  // DRS flap: pivot group (main.js swings pivot.rotation.x); the airfoil sits
  // inside at its closed angle of attack
  const drsFlap = new THREE.Group();
  drsFlap.position.set(0, 1.03, -1.95);
  const flapFoil = new THREE.Mesh(_airfoilGeo(1.00, 0.22, 0.10, -0.06), mCarb);
  flapFoil.rotation.x = 0.55; flapFoil.userData.caster = true;
  drsFlap.add(flapFoil);
  g.add(drsFlap);
  g.userData.drsFlap = drsFlap;
  part(_airfoilGeo(0.95, 0.20, 0.10, -0.05), mCarb, 0, 0.58, -2.02, 0.35);        // beam wing
  // rain/brake light (brightens under braking)
  const brakeLightMat = new THREE.MeshBasicMaterial({ color: srgb(0x5a0d0d), toneMapped: false });
  box(0.10, 0.15, 0.03, brakeLightMat, 0, 0.44, -2.16);
  [-1, 1].forEach(s => box(0.022, 0.20, 0.02, brakeLightMat, s * 0.52, 0.86, -2.235));
  box(0.13, 0.18, 0.02, mCarb, 0, 0.44, -2.148);                                // light housing
  // brake ducts: the scoops inboard of each wheel
  [[1.80, 0.63, 0.30], [-1.60, 0.52, 0.30]].forEach(([z, x, y]) => [-1, 1].forEach(s => {
    box(0.05, 0.26, 0.24, mCarb, s * x, y + 0.04, z); box(0.09, 0.10, 0.12, mDark, s * (x - 0.03), y + 0.10, z + 0.16);
  }));
  // your own car, and the garage: the small aero nobody would see on a rival
  if (opts.cockpit) {
    [-1, 1].forEach(s => {
      for (let i = 0; i < 5; i++) box(0.012, 0.05 + i * 0.006, 0.16, mCarb, s * 0.94, 0.17, 0.45 - i * 0.24, 0, s * 0.22);        // floor-edge vanes
      for (let i = 0; i < 4; i++) box(0.10, 0.012, 0.05, mDark, s * 0.15, 0.93 - i * 0.055, -0.80 - i * 0.15, 0.35, 0, s * -0.55); // cooling louvres
      for (let i = 0; i < 3; i++) box(0.006, 0.09, 0.30, mCarb, s * (0.30 + i * 0.20), 0.24, 2.40, 0.32);                          // front-wing strakes
      box(0.010, 0.06, 0.16, mCarb, s * 0.50, 0.70, 0.90, 0, s * 0.3);                                                             // cockpit winglet
      for (let i = 0; i < 3; i++) box(0.036, 0.012, 0.16, mDark, s * 0.522, 0.72 + i * 0.045, -1.98, 0.3);                         // endplate louvres
      tube([s * 0.30, 0.50, -1.44], [s * 0.70, 0.36, -1.50], 0.016);                                                               // driveshaft
    });
    tube([0, 0.73, 0.98], [0, 0.79, 0.985], 0.006, mDark);                                                                         // pitot
  }
  g.userData.brakeLight = brakeLightMat;

  // ---------- wheels ----------
  // children[0] = tyre, children[1] = rim assembly. main.js spins exactly
  // those two, so anything that should turn with the wheel goes inside the
  // rim group and anything static goes after index 1.
  const tyreRings = [], lodDetail = [];
  function wheel(x, z, front) {
    const w = new THREE.Group();
    const r = front ? 0.345 : 0.36;
    const tw = front ? 0.30 : 0.40;
    const outer = (x > 0 ? 1 : -1);

    // tyre with rounded shoulders and a sidewall (lathe profile) instead of a
    // sharp-edged cylinder — the single most visible "boxy" cue at speed
    const prof = [[r*0.62,-tw/2],[r-0.055,-tw/2],[r-0.018,-tw/2+0.025],[r-0.002,-tw/2+0.065],
                  [r,-tw/2+0.09],[r,tw/2-0.09],[r-0.002,tw/2-0.065],[r-0.018,tw/2-0.025],[r-0.055,tw/2],[r*0.62,tw/2]]
                 .map(q => new THREE.Vector2(q[0], q[1]));
    const tyre = new THREE.Mesh(new THREE.LatheGeometry(prof, opts.cockpit ? 44 : 26), mTyre);
    tyre.rotation.z = Math.PI/2;
    tyre.userData.caster = true;
    w.add(tyre);                                   // child 0 — spins

    const rimGrp = new THREE.Group();
    rimGrp.rotation.z = Math.PI/2;                 // child 1 — spins
    const rim = new THREE.Mesh(new THREE.CylinderGeometry(r*0.60, r*0.60, tw+0.02, 18), mRim);
    rimGrp.add(rim);
    // polished rim lip on the outer face
    const lip = new THREE.Mesh(new THREE.TorusGeometry(r*0.60, 0.012, 6, 24), mRim);
    // (BUILD 134: the rim group is turned 90° about z, which maps its +y to
    // the car's −x — so "outboard" here is −outer. The cover and lip used to sit
    // on the INBOARD face and the brake disc on the outboard one: from outside
    // you saw a plain disc and metal cap with nothing to show the wheel turning.)
    lip.rotation.x = Math.PI/2; lip.position.y = -outer * (tw/2 + 0.004);
    rimGrp.add(lip);
    // aero wheel cover on the outboard face (real 2022+ cars run these)
    const cover = new THREE.Mesh(new THREE.CircleGeometry(r*0.60, 20), mCover2);
    cover.rotation.x = Math.PI/2 * outer;
    cover.position.y = -outer * (tw/2 + 0.014);
    rimGrp.add(cover);
    // brake disc visible on the inboard side
    const disc = new THREE.Mesh(new THREE.CylinderGeometry(r*0.50, r*0.50, 0.035, 16), mDisc);
    disc.position.y = outer * (tw/2 - 0.03);
    rimGrp.add(disc);
    if (opts.cockpit) {                                    // wheel nut on the cover
      const nut = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.034, 0.03, 6), mAcc); nut.position.y = -outer * (tw/2 + 0.026); rimGrp.add(nut);
    }
    w.add(rimGrp);

    // coloured compound band on the outer sidewall (static, reads at speed)
    // compound band on the sidewall — main.js tints it to the fitted compound
    // (it used to be fixed red on every car, whatever tyre was on)
    // The band has gaps and lettering blocks so you can SEE it roll; above
    // ~50 km/h main.js swaps in a smeared copy (motion blur), as a real
    // sidewall looks at speed.
    // BUILD 134: three sidewall looks (sharp / smeared / streaked), see sidewallTex
    const swMaps = [0, 1, 2].map(l => _shared('sidewall' + l, () => sidewallTex(l)));
    const ringMat = new THREE.MeshBasicMaterial({ color: 0xd02020, side: THREE.DoubleSide, map: swMaps[0], transparent: true, alphaTest: 0.04, depthWrite: false });
    tyreRings.push(ringMat);
    const ring = new THREE.Mesh(new THREE.CircleGeometry(r * 0.99, 32), ringMat);
    ring.userData.maps = swMaps;
    w.userData.tyre = tyre; w.userData.cover = cover;
    w.userData.tyreMats = [mTyre, mTyreB]; w.userData.coverMats = [mCover2, mCover2B];
    ring.rotation.order = 'YXZ';
    ring.rotation.y = Math.PI/2 * outer;
    ring.position.x = outer * (tw/2 + 0.012);
    w.add(ring);                                   // child 2 — spun by main.js (rotation.z)
    w.userData.ring = ring; w.userData.outer = outer;
    _mergeStatic(rimGrp, new Set([cover, disc]));      // rim, lip and nut turn as one
    lodDetail.push(cover, disc, ring);

    w.position.set(x, r, z);
    g.add(w);
    return w;
  }
  const wheels = {
    fl: wheel(-0.85, 1.80, true),
    fr: wheel( 0.85, 1.80, true),
    rl: wheel(-0.80, -1.60, false),
    rr: wheel( 0.80, -1.60, false),
  };

  // ---------- soft blob shadow ----------
  {
    const stex = _shared('blob', () => _carTex(128, 64, (ctx) => {
      // under the floor (long and soft), and darker where each tyre stands
      const spot = (x, y, rx, ry, a) => { ctx.save(); ctx.translate(x, y); ctx.scale(rx, ry); const q = ctx.createRadialGradient(0, 0, 0.1, 0, 0, 1);
        q.addColorStop(0, 'rgba(0,0,0,' + a + ')'); q.addColorStop(0.55, 'rgba(0,0,0,' + a * 0.62 + ')'); q.addColorStop(1, 'rgba(0,0,0,0)'); ctx.fillStyle = q; ctx.fillRect(-1, -1, 2, 2); ctx.restore(); };
      spot(64, 32, 27, 31, 0.62);
      [[17, 22], [111, 22], [17, 100], [111, 100]].forEach(([x, y]) => spot(x, y * 0.5 + 1, 15, 7.5, 0.72));
    }));
    const shadow = new THREE.Mesh(new THREE.PlaneGeometry(2.35, 5.7),
      new THREE.MeshBasicMaterial({ map: stex, transparent: true, depthWrite: false }));
    shadow.rotation.x = -Math.PI/2;
    shadow.position.y = 0.07;
    shadow.userData.noShadow = true;
    g.add(shadow);
    // kept as a fallback: main.js hides it whenever real shadow maps are on,
    // otherwise the car sits in two shadows at once
    g.userData.blobShadow = shadow;
  }

  // Collapse the static parts into one mesh per material (see _mergeStatic).
  // Animated parts stay separate: wheels/front wing/DRS flap are groups (never
  // merged), and the halo strut is rescaled by the cockpit camera.
  _mergeStatic(g, new Set([g.userData.haloStrut]));
  _mergeStatic(fwGrp, new Set());
  // what a rival 100 m away doesn't need: numbers, visor, suit, small dark parts
  g.children.forEach(o => { if (o.isMesh && !o.userData.caster && [mDecal, mVisor, mSuit, mDark, mHelm].includes(o.material)) lodDetail.push(o); });
  g.userData.brakeDisc = mDisc;

  // Shadow flags. Everything solid RECEIVES, but only the dozen parts that
  // define the car's silhouette from the sun CAST. A 22-car grid at ~85 parts
  // each would push ~1,800 meshes through the shadow pass every frame, and a
  // wing mirror's shadow is invisible anyway. Tagged parts: tub, nose, floor,
  // sidepods, engine cover, both wings and the four tyres.
  g.traverse(o => {
    if (!o.isMesh) return;
    const m = Array.isArray(o.material) ? o.material[0] : o.material;
    o.castShadow = !!o.userData.caster && !o.userData.noShadow;
    o.receiveShadow = !(o.userData.noShadow || (m && m.isMeshBasicMaterial));
  });

  // One stand-in casts the whole car's shadow. The dozen real parts did it
  // before: on a full grid that was over 200 extra draws every frame for the
  // same shadow. It draws nothing itself.
  try {
    g.updateMatrixWorld(true);
    const P = [], v = new THREE.Vector3();
    g.traverse(o => { if (!o.isMesh || !o.castShadow) return; o.castShadow = false; const ge = o.geometry, ps = ge.attributes.position, ix = ge.index;
      for (let i = 0, n = ix ? ix.count : ps.count; i < n; i++) { v.fromBufferAttribute(ps, ix ? ix.getX(i) : i).applyMatrix4(o.matrixWorld); P.push(v.x, v.y, v.z); } });
    const sg = new THREE.BufferGeometry(); sg.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); sg.computeBoundingSphere();
    const sh = new THREE.Mesh(sg, new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false })); sh.castShadow = true; sh.renderOrder = -5; g.add(sh); g.userData.shadowBody = sh;
  } catch (e) { /* stub three.js in tests */ }

  // ---------- cockpit rig (player car only) ----------
  // Added after the shadow pass above so it stays out of the shadow maps —
  // it lives inside the car and would only ever cast onto the driver.
  if (opts.cockpit) {
    const rig = buildCockpitRig(teamKey);
    rig.visible = false; // main.js shows it in the cockpit camera only
    g.add(rig);
    g.userData.cockpitRig = rig;
    g.userData.steeringWheel = rig.userData.spin;
  }

  // front-wing assembly, so damage can bend it and then tear it off
  g.userData.frontWing = [fwGrp];
  g.userData.wheels = wheels;
  g.userData.tyreRings = tyreRings;
  g.userData.lodDetail = lodDetail;
  g.userData.team = teamKey;
  g.scale.setScalar(CAR_SCALE);
  return g;
}
