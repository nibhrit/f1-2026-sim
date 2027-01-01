// ============================================================
// Track sampling (with elevation + camber) + scene generation
// ============================================================

class TrackData {
  constructor(def) {
    this.def = def;
    this.width = def.width;
    this.aeroDrag = (def.aero && def.aero.drag) || 1;   // low-downforce circuits (TRACK_AERO)
    this.aeroDf = (def.aero && def.aero.df) || 1;
    // street circuits: walls hug the track; permanent circuits have run-off
    // Street circuits are lined with barriers, not run-off. At +5 m you could
    // straight-line a Monaco chicane across "grass" that costs almost nothing
    // and come out 6 s under the theoretical ideal lap. Real Monaco barriers
    // sit a metre or two off the white line, so the road is the only option.
    this.wallOff = (def.theme && def.theme.indexOf('street') === 0)
      ? this.width/2 + 2.0
      : this.width/2 + 8.2;
    this._sample(def.points);
  }

  _sample(pts) {
    const n = pts.length;
    let est = 0;
    for (let i = 0; i < n; i++) {
      const a = pts[i], b = pts[(i+1)%n];
      est += Math.hypot(b.x-a.x, b.z-a.z);
    }
    // ~1.6 m between samples, not 3 m. At 3 m a Monaco chicane was only a
    // handful of points long and could not survive the smoothing below.
    const SAMPLES = Math.max(900, Math.min(4200, Math.floor(est / 1.6)));
    this.n = SAMPLES;
    this.px = new Float32Array(SAMPLES);
    this.pz = new Float32Array(SAMPLES);
    this.py = new Float32Array(SAMPLES);
    this.tx = new Float32Array(SAMPLES);
    this.tz = new Float32Array(SAMPLES);
    this.nx = new Float32Array(SAMPLES);
    this.nz = new Float32Array(SAMPLES);
    this.curv = new Float32Array(SAMPLES);
    this.bank = new Float32Array(SAMPLES);
    this.dist = new Float32Array(SAMPLES);

    const cr = (p0,p1,p2,p3,t) => {
      const t2=t*t, t3=t2*t;
      return 0.5*((2*p1)+(-p0+p2)*t+(2*p0-5*p1+4*p2-p3)*t2+(-p0+3*p1-3*p2+p3)*t3);
    };
    for (let i = 0; i < SAMPLES; i++) {
      const u = i / SAMPLES * n;
      const seg = Math.floor(u) % n;
      const t = u - Math.floor(u);
      const p0 = pts[(seg-1+n)%n], p1 = pts[seg], p2 = pts[(seg+1)%n], p3 = pts[(seg+2)%n];
      this.px[i] = cr(p0.x,p1.x,p2.x,p3.x,t);
      this.pz[i] = cr(p0.z,p1.z,p2.z,p3.z,t);
    }
    // Kink smoothing. This exists to kill unphysical spikes in the source
    // centreline data, but it was capping curvature at a 9 m radius and
    // blending 60% toward the midpoint on every one of 120 passes — which
    // doesn't just clean up noise, it erases real corners. Monaco came out
    // 3032 m instead of 3337 m with only ONE corner under 30 m radius,
    // because the hairpin, Rascasse and both chicanes had been rounded off.
    // The path smoothing itself is kept as it was: the source centrelines are
    // polylines with points ~30 m apart, and interpolating them finely exposes
    // kinks that aren't real corners. What changed is the SAMPLING above and
    // the curvature window below, which is where the lost corners actually
    // went. Measured over ten circuits with known pole times, relaxing this
    // as well made every lap ~10% too slow for no extra braking zones.
    const MIN_R = 9.0;
    const limitCurv = () => {
    for (let pass = 0; pass < 120; pass++) {
      let worst = 0;
      const npx = new Float32Array(this.px), npz = new Float32Array(this.pz);
      for (let i = 0; i < SAMPLES; i++) {
        const a=(i-2+SAMPLES)%SAMPLES, b=(i+2)%SAMPLES;
        const mx=(this.px[a]+this.px[b])/2, mz=(this.pz[a]+this.pz[b])/2;
        const dev=Math.hypot(this.px[i]-mx, this.pz[i]-mz);
        const hc=Math.hypot(this.px[b]-this.px[a], this.pz[b]-this.pz[a])/2 || 1;
        const c = 2*dev/(hc*hc+dev*dev);
        if (c > worst) worst = c;
        if (c > 1/MIN_R) {
          npx[i]=this.px[i]*0.4+mx*0.6;
          npz[i]=this.pz[i]*0.4+mz*0.6;
        }
      }
      this.px=npx; this.pz=npz;
      if (worst <= 1/MIN_R) break;
    }
    };
    limitCurv();
    this._separateSections();
    limitCurv();   // the separation bumps can tighten a corner again
    // tangents, normals, distances
    let d = 0;
    for (let i = 0; i < SAMPLES; i++) {
      const j = (i+1)%SAMPLES, k = (i-1+SAMPLES)%SAMPLES;
      let dx = this.px[j]-this.px[k], dz = this.pz[j]-this.pz[k];
      const L = Math.hypot(dx,dz) || 1;
      dx/=L; dz/=L;
      this.tx[i]=dx; this.tz[i]=dz;
      this.nx[i]=-dz; this.nz[i]=dx;
      this.dist[i]=d;
      d += Math.hypot(this.px[j]-this.px[i], this.pz[j]-this.pz[i]);
    }
    this.length = d;
    const rawC = new Float32Array(SAMPLES);
    for (let i = 0; i < SAMPLES; i++) {
      const j=(i+1)%SAMPLES;
      const a1 = Math.atan2(this.tz[i], this.tx[i]);
      const a2 = Math.atan2(this.tz[j], this.tx[j]);
      let da = a2-a1;
      while (da>Math.PI) da-=2*Math.PI;
      while (da<-Math.PI) da+=2*Math.PI;
      const ds = Math.hypot(this.px[j]-this.px[i], this.pz[j]-this.pz[i]) || 1;
      rawC[i] = da/ds;
    }
    // Smooth the curvature over a fixed LENGTH of road, not a fixed number of
    // samples. At the old ±6 samples and 3 m spacing this averaged over ±18 m
    // — longer than a Monaco chicane, so chicanes measured as straight and the
    // sim never asked you to brake for them. ±8 m at the finer sampling keeps
    // source noise out while leaving genuine short corners intact: slow-corner
    // road across the calendar goes from 2.7% of the lap to 3.4%.
    const W = Math.max(1, Math.round(8 / (d / SAMPLES)));
    for (let i = 0; i < SAMPLES; i++) {
      let s = 0;
      for (let o=-W;o<=W;o++) s += rawC[(i+o+SAMPLES)%SAMPLES];
      this.curv[i] = s/(2*W+1);
    }

    // --- elevation profile ---
    // BUILD 118: the REAL one where we have it (elevations.js: measured car
    // heights along a qualifying lap — Eau Rouge, Suzuka's esses, the Red Bull
    // Ring's climb to T3, Casino Square...). Otherwise loop-periodic harmonics.
    const prof = (typeof ELEV_PROFILES !== 'undefined' && this.def.id) ? ELEV_PROFILES[this.def.id] : null;
    if (prof && prof.length > 8) {
      const M = prof.length;
      for (let i = 0; i < SAMPLES; i++) {
        const f = this.dist[i] / this.length * M, k = Math.floor(f) % M, w = f - Math.floor(f);
        this.py[i] = (prof[k] * (1 - w) + prof[(k + 1) % M] * w) / 10;
      }
    } else {
      const amp = this.def.elev != null ? this.def.elev : 6;
      const seed = (this.def.id ? this.def.id.length : 5) * 7 + (this.def.round || 1);
      for (let i = 0; i < SAMPLES; i++) {
        const u = this.dist[i] / this.length * Math.PI * 2;
        this.py[i] = amp * (
          0.55 * Math.sin(u + seed) +
          0.30 * Math.sin(2*u + seed*1.7) +
          0.15 * Math.sin(5*u + seed*2.3)
        );
      }
    }
    this._fixCrossings();
    // --- camber: corners tilt inward (positive camber) ---
    // BUILD 120: eased along the lap (triangular window, ~±20 m). Read raw
    // off the sample curvature it flipped from +4 to -0.5 degrees between
    // neighbouring samples at corner changes: a twist in the road a rigid
    // car could not sit on. Visual only: physics never reads the camber.
    const rawB = new Float32Array(SAMPLES);
    for (let i = 0; i < SAMPLES; i++) rawB[i] = Math.max(-0.07, Math.min(0.07, this.curv[i] * 8));
    const BW = Math.max(4, Math.round(20 / (this.length / SAMPLES)));
    for (let i = 0; i < SAMPLES; i++) {
      let acc = 0, wsum = 0;
      for (let o = -BW; o <= BW; o++) {
        const w = BW + 1 - Math.abs(o);
        acc += rawB[(i + o + SAMPLES) % SAMPLES] * w; wsum += w;
      }
      this.bank[i] = acc / wsum;
    }
  }

  // Figure-of-eight crossings (Suzuka). The elevation is a smooth synthetic
  // profile, so the two roads could meet at almost the same height — and with
  // the wrong one on top: the run to 130R went UNDER the bridge, blind. Find
  // each crossing, put the right section on top (TRACK_CROSS_OVER names the
  // lap fraction that goes over; default: whichever is already higher) and
  // lift/lower the two roads with smooth humps for a proper bridge clearance.
  _fixCrossings() {
    const N = this.n, L = this.length, hw = this.width / 2, CLEAR = 9.5;
    const done = [];
    for (let i = 0; i < N; i += 3) {
      for (let j = 0; j < N; j += 3) {
        let dd = Math.abs(this.dist[i] - this.dist[j]); dd = Math.min(dd, L - dd);
        if (dd < 300) continue;
        if (Math.hypot(this.px[i] - this.px[j], this.pz[i] - this.pz[j]) > hw) continue;
        const dot = Math.abs(this.tx[i] * this.tx[j] + this.tz[i] * this.tz[j]);
        if (dot > 0.85) continue;                                  // parallel, not a crossing
        if (done.some(([a, b]) => (Math.abs(this.dist[a] - this.dist[i]) < 120 && Math.abs(this.dist[b] - this.dist[j]) < 120) ||
                                  (Math.abs(this.dist[a] - this.dist[j]) < 120 && Math.abs(this.dist[b] - this.dist[i]) < 120))) continue;
        done.push([i, j]);
      }
    }
    const want = (typeof TRACK_CROSS_OVER !== 'undefined') ? TRACK_CROSS_OVER[this.def.id] : null;
    for (const [a, b] of done) {
      let over = this.py[a] >= this.py[b] ? a : b, under = over === a ? b : a;
      if (want != null) {
        const fa = this.dist[a] / L, fb = this.dist[b] / L;
        const da = Math.min(Math.abs(fa - want), 1 - Math.abs(fa - want)), db = Math.min(Math.abs(fb - want), 1 - Math.abs(fb - want));
        over = da < db ? a : b; under = over === a ? b : a;
      }
      const gap = this.py[over] - this.py[under];
      if (gap >= CLEAR) continue;
      const need = CLEAR - gap, SPAN = 260;                       // metres either side
      const bump = (c, amt) => {
        for (let k = 0; k < N; k++) {
          let d = Math.abs(this.dist[k] - this.dist[c]); d = Math.min(d, L - d);
          if (d > SPAN) continue;
          const t = 0.5 + 0.5 * Math.cos(Math.PI * d / SPAN);         // smooth hump
          this.py[k] += amt * t;
        }
      };
      bump(over, need * 0.6); bump(under, -need * 0.4);
      (this.crossings = this.crossings || []).push({ over, under });
    }
  }

  // Two parts of the lap that run side by side too closely (Monaco's
  // Fairmont hairpin: the legs were ~10 m apart) put one section's barrier on
  // the other's road — a wall across the track that cars ran into. Push such
  // near-parallel sections apart until each barrier clears the other road,
  // with a smooth bump so the line stays driveable. Real crossings (Suzuka's
  // bridge) are left alone: they cross at an angle and sit at different heights.
  _separateSections() {
    const N = this.n, hw = this.width / 2;
    const minSep = (this.wallOff + 0.8) + hw + 1.2;
    let len = 0; for (let i = 0; i < N; i++) { const j = (i + 1) % N; len += Math.hypot(this.px[j] - this.px[i], this.pz[j] - this.pz[i]); }
    const ds = len / N, minGapIdx = Math.ceil(minSep * 4 / ds), W = Math.ceil(45 / ds);
    for (let iter = 0; iter < 12; iter++) {
      // spatial hash
      const C = minSep, grid = new Map();
      for (let i = 0; i < N; i++) { const kx = Math.floor(this.px[i] / C), kz = Math.floor(this.pz[i] / C), k = kx + ',' + kz; let a = grid.get(k); if (!a) grid.set(k, a = []); a.push(i); }
      const tang = i => { const a = (i - 1 + N) % N, b = (i + 1) % N; const dx = this.px[b] - this.px[a], dz = this.pz[b] - this.pz[a], l = Math.hypot(dx, dz) || 1; return [dx / l, dz / l]; };
      const pushX = new Float32Array(N), pushZ = new Float32Array(N);
      let found = 0;
      for (let i = 0; i < N; i += 2) {
        const kx = Math.floor(this.px[i] / C), kz = Math.floor(this.pz[i] / C);
        let bj = -1, bd = minSep;
        for (let ox = -1; ox <= 1; ox++) for (let oz = -1; oz <= 1; oz++) {
          const a = grid.get((kx + ox) + ',' + (kz + oz)); if (!a) continue;
          for (const j of a) {
            let di = Math.abs(i - j); di = Math.min(di, N - di); if (di < minGapIdx) continue;
            const d = Math.hypot(this.px[i] - this.px[j], this.pz[i] - this.pz[j]);
            if (d < bd) { bd = d; bj = j; }
          }
        }
        if (bj < 0) continue;
        const ti = tang(i), tj = tang(bj);
        if (Math.abs(ti[0] * tj[0] + ti[1] * tj[1]) < 0.6) continue;     // a crossing, not a pinch
        let ux = this.px[i] - this.px[bj], uz = this.pz[i] - this.pz[bj]; const ul = Math.hypot(ux, uz) || 1; ux /= ul; uz /= ul;
        const need = (minSep - bd) / 2 + 0.3;
        if (need * ux > pushX[i] || need * ux < pushX[i]) { pushX[i] = need * ux; pushZ[i] = need * uz; }
        found++;
      }
      if (!found) break;
      // spread each push smoothly over the neighbouring samples
      const sx = new Float32Array(N), sz = new Float32Array(N), sw = new Float32Array(N);
      for (let i = 0; i < N; i++) {
        if (!pushX[i] && !pushZ[i]) continue;
        for (let o = -W; o <= W; o++) {
          const k = (i + o + N) % N, w = Math.exp(-(o * o) / (2 * (W / 2.2) ** 2));
          sx[k] += pushX[i] * w; sz[k] += pushZ[i] * w; sw[k] += w;
        }
      }
      for (let i = 0; i < N; i++) if (sw[i] > 0) { const n = Math.max(1, sw[i]); this.px[i] += sx[i] / n; this.pz[i] += sz[i] / n; }
    }
  }

  nearest(x, z, hint, win) {
    const N = this.n;
    if (hint == null) {
      let best=0, bd=Infinity;
      for (let i=0;i<N;i+=4) {
        const dx=this.px[i]-x, dz=this.pz[i]-z, dd=dx*dx+dz*dz;
        if (dd<bd){bd=dd;best=i;}
      }
      hint = best;
      win = 12;
    }
    const W = win || 30;
    let idx = hint, bd = Infinity;
    for (let o=-W;o<=W;o++) {
      const i=(hint+o+N)%N;
      const dx=this.px[i]-x, dz=this.pz[i]-z, dd=dx*dx+dz*dz;
      if (dd<bd){bd=dd;idx=i;}
    }
    return idx;
  }

  lateral(x, z, idx) {
    return (x-this.px[idx])*this.nx[idx] + (z-this.pz[idx])*this.nz[idx];
  }

  // nearest sample index for a lap distance in metres (wraps)
  idxAtDist(d) {
    const L = this.length;
    d = ((d % L) + L) % L;
    let lo = 0, hi = this.n - 1;
    while (lo < hi) { const m = (lo + hi) >> 1; if (this.dist[m] < d) lo = m + 1; else hi = m; }
    return lo;
  }

  posAt(idx, lat) {
    return {
      x: this.px[idx] + this.nx[idx]*lat,
      z: this.pz[idx] + this.nz[idx]*lat,
    };
  }

  // road surface height at sample + lateral offset (elevation + camber)
  heightAt(idx, lat) {
    return this.py[idx] - this.bank[idx] * lat;
  }

  // DRS zones: the track's N longest straights (matching the real circuit's
  // zone count). Each zone = {det, start, end} in lap-distance meters.
  computeDrsZones(count) {
    const N = this.n, L = this.length;
    // BUILD 121: the real zones where we have them (TRACK_DRS_ZONES, tracks.js)
    const real = (typeof TRACK_DRS_ZONES !== 'undefined' && this.def.id) ? TRACK_DRS_ZONES[this.def.id] : null;
    if (real && real.length) {
      const wrap = d => ((d % L) + L) % L;
      const inZone = (d, zs) => zs.some(z => { const a = z[0], b = z[1]; return a <= b ? (d >= a && d <= b) : (d >= a || d <= b); });
      // ends get 40 m of slack: the flap shuts at the first touch of the
      // brakes anyway, and a car braking a little later than the real one
      // shouldn't lose it early
      const zs = real.map(([a, b]) => [wrap(a * L), wrap(b * L + 40)]);
      this.drsZones = zs.map(([start, end]) => {
        // detection ~250 m before activation (before the corner leading onto
        // the straight, as the FIA places it), never inside another zone
        let det = wrap(start - 250);
        for (let k = 0; k < 30 && inZone(det, zs); k++) det = wrap(det + 10);
        return { det, start, end, detIdx: this.idxAtDist(det), startIdx: this.idxAtDist(start), endIdx: this.idxAtDist(end) };
      });
      return;
    }
    // collect straight runs (|curv| below threshold), incl. the wrap at S/F
    const flat = i => Math.abs(this.curv[((i % N) + N) % N]) < 0.0035;
    const runs = [];
    let i = 0;
    // step past a corner so runs don't start mid-straight at index 0
    while (i < N && flat(i)) i++;
    if (i >= N) { // entire track "straight" (never happens, safety)
      this.drsZones = [{ det: 0, start: 50, end: L * 0.4 }];
      return;
    }
    let scanned = 0, j = i;
    while (scanned < N) {
      // find next straight run starting at j
      while (scanned < N && !flat(j)) { j++; scanned++; }
      const s = j % N;
      let len = 0;
      while (scanned < N && flat(j)) { j++; scanned++; len++; }
      if (len > 8) {
        const e = (s + len) % N;
        const d0 = this.dist[s];
        let d1 = this.dist[e];
        if (d1 < d0) d1 += L; // wrapped past the line
        runs.push({ d0, d1, len: d1 - d0 });
      }
    }
    runs.sort((a, b) => b.len - a.len);
    const picked = runs.slice(0, Math.max(1, count));
    picked.sort((a, b) => a.d0 - b.d0);
    // FIA layout: a DETECTION point sits before the corner leading onto the
    // straight, then the ACTIVATION line a little way down the straight. The
    // gap is measured once, at detection — what happens afterwards (including
    // completing the pass) does not close the wing.
    this.drsZones = picked.map(r => {
      const det = ((r.d0 - 150) % L + L) % L;
      const start = (r.d0 + Math.min(120, r.len * 0.25)) % L;
      const end = r.d1 % L;
      return {
        det, start, end,
        detIdx: this.idxAtDist(det),
        startIdx: this.idxAtDist(start),
        endIdx: this.idxAtDist(end),
      };
    });
  }

  // smooth surface height at an exact world position: interpolates
  // elevation/camber between samples so cars sit flush on slopes
  surfaceY(x, z, idx) {
    const dx = x - this.px[idx], dz = z - this.pz[idx];
    const along = dx*this.tx[idx] + dz*this.tz[idx];
    const ds = this.length / this.n;
    const f = Math.max(-1, Math.min(1, along / ds));
    const j = f >= 0 ? (idx+1)%this.n : (idx-1+this.n)%this.n;
    const w = Math.abs(f);
    const py = this.py[idx]*(1-w) + this.py[j]*w;
    const bank = this.bank[idx]*(1-w) + this.bank[j]*w;
    const lat = dx*this.nx[idx] + dz*this.nz[idx];
    return py - bank * Math.max(-this.width, Math.min(this.width, lat));
  }

  // Body pitch and roll for a car sitting on the road (BUILD 120). Read off
  // the road height under the real axles and wheels, so the car lies flat on
  // the surface over crests, dips and camber. (It used to take the slope over
  // a 16 m window with the pitch sign reversed: uphill the nose dug into the
  // road, downhill it reared up.) Three.js 'YXZ' euler: +x pitches the nose
  // DOWN, +z lifts the car's local +X side, which is the -normal side here.
  // out = { pitch, roll } (reused, no garbage)
  carPose(x, z, heading, idx, out) {
    const fx = Math.sin(heading), fz = Math.cos(heading);
    const yAt = (qx, qz) => this.surfaceY(qx, qz, this.nearest(qx, qz, idx, 6));
    const hF = yAt(x + fx * 1.80, z + fz * 1.80), hB = yAt(x - fx * 1.60, z - fz * 1.60);
    const hL = yAt(x + fz * 0.85, z - fx * 0.85), hR = yAt(x - fz * 0.85, z + fx * 0.85);
    out.pitch = -Math.atan2(hF - hB, 3.40);
    out.roll = Math.atan2(hL - hR, 1.70);
    return out;
  }
}

// ------------------------------------------------------------
// Themes
// ------------------------------------------------------------
const THEMES = {
  green:       { sky:0x87b5e0, fog:[600,2400], sun:0.85, amb:0.45, ambC:0x8899bb, ground:'stripes', g1:'#2a6b28', g2:'#235c21', turf:0x1d4a1d, tree:'pine', treeCount:170, stands:true, buildings:false, night:false },
  forest:      { sky:0x9cc4e4, fog:[500,2100], sun:0.80, amb:0.42, ambC:0x8899bb, ground:'stripes', g1:'#1f5c20', g2:'#194e1a', turf:0x16401a, tree:'pine', treeCount:280, stands:true, buildings:false, night:false },
  dunes:       { sky:0xa8c8e8, fog:[500,2100], sun:0.90, amb:0.50, ambC:0x99a0b0, ground:'stripes', g1:'#6d7f4a', g2:'#617240', turf:0x556b3a, tree:'pine', treeCount:70, stands:true, buildings:false, night:false },
  desertNight: { sky:0x0b1026, fog:[450,2000], sun:0.20, amb:0.42, ambC:0x8899cc, ground:'sand', g1:'#77653f', g2:'#6b5a38', turf:0x5e5136, tree:'palm', treeCount:80, stands:true, buildings:false, night:true },
  streetDay:   { sky:0x9fc3e0, fog:[500,2100], sun:0.85, amb:0.50, ambC:0x8899bb, ground:'urban', g1:'#4a4a50', g2:'#404046', turf:0x44444c, tree:'palm', treeCount:50, stands:false, buildings:true, night:false },
  streetNight: { sky:0x080c1d, fog:[400,1800], sun:0.18, amb:0.40, ambC:0x8090cc, ground:'urban', g1:'#26262c', g2:'#1f1f25', turf:0x2a2a32, tree:'none', treeCount:0, stands:false, buildings:true, night:true },
  // ---- per-circuit looks (BUILD 84): real surroundings, real race time of day ----
  // Monaco: Riviera afternoon — hard Mediterranean light, harbour, pastel town
  monaco:      { sky:0x8cc3ef, fog:[700,2600], sun:1.0, amb:0.50, ambC:0x99a6bb, sunC:0xfff2dc, ground:'urban', g1:'#7c7466', g2:'#706a5d', turf:0x5d6a43, tree:'palm', treeCount:70, stands:false, buildings:true, buildStyle:'riviera', night:false },
  // Spa: Ardennes — low grey cloud, mist, tall dark conifers to the kerbs
  spa:         { sky:0xa7b1ba, fog:[320,1600], sun:0.50, amb:0.46, ambC:0xa9b2bf, sunC:0xe6ebf2, skyStyle:'overcast', ground:'stripes', g1:'#2a5524', g2:'#244c1f', turf:0x22461f, tree:'pine', treeCount:2800, treeNear:2, treeFar:130, treeScale:[1.5,2.6], treeColor:0x0c2410, stands:true, buildings:false, night:false },
  // Silverstone: flat old airfield — big skies, broken cloud, open grass
  silverstone: { sky:0x9fbfdc, fog:[800,2900], sun:0.82, amb:0.52, ambC:0x99a8c0, skyStyle:'broken', ground:'stripes', g1:'#4f8a3a', g2:'#477f34', turf:0x3f7a30, tree:'broadleaf', treeCount:110, treeNear:60, treeFar:260, treeScale:[0.9,1.4], stands:true, buildings:false, night:false },
  // Monza: the royal park — sunny late summer, dense old trees close to the track
  monza:       { sky:0x8dbbe8, fog:[600,2300], sun:0.95, amb:0.48, ambC:0x99a6bb, sunC:0xfff1d6, ground:'stripes', g1:'#3c6e2e', g2:'#356428', turf:0x2f5a26, tree:'broadleaf', treeCount:3600, treeNear:4, treeFar:95, treeScale:[1.2,2.1], stands:true, buildings:false, night:false },
  // Suzuka: spring afternoon in Mie — wooded hills, the funfair by the straight
  suzuka:      { sky:0x93c0ea, fog:[650,2500], sun:0.92, amb:0.48, ambC:0x99a6bb, sunC:0xfff3e0, ground:'stripes', g1:'#40752f', g2:'#3a6a2a', turf:0x33612a, tree:'mixed', treeCount:520, treeNear:14, treeFar:220, treeScale:[0.9,1.6], stands:true, buildings:false, night:false },
  // Singapore: night race under the floodlights, Marina Bay skyline
  singapore:   { sky:0x0a1024, fog:[600,2600], sun:0.18, amb:0.42, ambC:0x8090cc, ground:'urban', g1:'#24262e', g2:'#1e2027', turf:0x283228, tree:'palm', treeCount:60, stands:false, buildings:true, buildStyle:'tower', night:true },
};

// ---- per-track trackside look (BUILD 118) ----
// Laid over the base theme, so every circuit has its own grass, gravel,
// run-off, barriers and air. Fields:
//   ground 'mown' = real cut grass (stripes + worn patches) in g1/g2
//   gravel  trap colour          runoff 'gravel' | 'tarmac' | 'mixed' | 'none'
//   paint   painted strip(s) past the kerb on corner exits (hex or [a, b])
//   barrier 'tyre' (red/white tyre wall) | 'armco' (steel rail + boards)
//           | 'concrete' (blocks + boards)          boards  board colour
//   fogC    colour of the air: dust, smog, heat haze (defaults to the sky)
//   dust    colour of the plume a car throws up off the road (dry only)
const TRACK_LOOKS = {
  // Albert Park: autumn parkland round the lake, walls on the park roads
  australia:  { foliage:[0x2f3f26, 0x3a4a2e, 0x283820, 0x44502f], sky:0x8ec0ec, fog:[700,2600], sunC:0xfff4e2, ground:'mown', g1:'#4f7d34', g2:'#3f6a2a', tree:'broadleaf', treeCount:240, treeNear:30, treeFar:200, treeScale:[0.9,1.4], gravel:0xb9ab8c, runoff:'gravel', barrier:'concrete', boards:0x1d2a44, fogC:0xc4d6e6, dust:0xb8a98a },
  // Shanghai: humid grey-white haze, bright green, huge tarmac run-offs
  china:      { sky:0xb3c2cd, fog:[450,1900], sun:0.72, sunC:0xf4f1ea, skyStyle:'broken', ground:'mown', g1:'#4c8a3a', g2:'#3f7a31', tree:'broadleaf', treeCount:90, treeNear:60, treeFar:260, gravel:0xb4a88e, runoff:'tarmac', barrier:'tyre', fogC:0xc9cfd2, dust:0xa89c84 },
  // Suzuka in April (matched to a pole-lap onboard): straw-dry winter grass,
  // green-painted run-off past the kerbs, grey gravel, steel rails and dark
  // boards, low warm afternoon sun through haze, wooded hills
  japan:      { foliage:[0x2a3514, 0x16300f, 0x2a1d12, 0x2a3514, 0xc7808f, 0x1b3412], sky:0xa9c3dc, fog:[600,2300], sun:0.95, sunC:0xffe2bc, ground:'mown', g1:'#8d7f4c', g2:'#6f6a3c', gravel:0xa89f8e, runoff:'gravel', paint:0x0d4a1e, barrier:'armco', boards:0x1a2440, fogC:0xc9c6bc, dust:0x9c8e70 },
  // Sakhir at night: desert sand to the horizon, dust in the floodlights
  bahrain:    { ground:'sand', g1:'#8a7348', g2:'#7a6440', gravel:0xb39a6a, runoff:'tarmac', barrier:'tyre', fogC:0x2a2620, dust:0xb89c6c },
  // Jeddah: concrete canyon on the corniche
  saudi:      { barrier:'concrete', boards:0x1b1b2a, fogC:0x141a2c, runoff:'none' },
  // Miami: hard Florida sun, palms, teal paint on the run-off
  miami:      { sky:0x82bff0, sun:1.0, sunC:0xfff6e8, ground:'mown', g1:'#4e8f3c', g2:'#3f7d31', runoff:'tarmac', paint:0x066464, barrier:'concrete', boards:0x16324a, tree:'palm', treeCount:90, fogC:0xd6e6f0 },
  // Montreal: island park, broken cloud, walls close to the road
  canada:     { sky:0x8dbde8, skyStyle:'broken', ground:'mown', g1:'#4a8436', g2:'#3d7430', tree:'broadleaf', treeCount:300, treeNear:20, treeFar:160, treeScale:[0.9,1.5], gravel:0xb8ad94, runoff:'gravel', barrier:'concrete', boards:0x1c2a40, fogC:0xc8d8e4, dust:0xa49a82 },
  monaco:     { barrier:'armco', boards:0x1b2340, runoff:'none' },
  // Catalunya in June: dry Mediterranean scrub, pale gravel, heat haze
  spain:      { sky:0x9cc6ec, sun:0.95, sunC:0xfff1d8, ground:'mown', g1:'#7c8a48', g2:'#6a7a3c', tree:'broadleaf', foliage:[0x3c4a22, 0x47542a, 0x33421f, 0x525c30], treeScale:[0.7,1.15], treeCount:230, treeNear:14, treeFar:190, gravel:0xc9bfa6, runoff:'mixed', barrier:'tyre', fogC:0xd8d8cc, fog:[600,2300], dust:0xc2b494 },
  // Styria: lush alpine meadow, grey limestone gravel, mountain cloud
  austria:    { skyStyle:'broken', ground:'mown', g1:'#3f7f2e', g2:'#356f27', gravel:0xbab4a6, runoff:'mixed', barrier:'tyre', fogC:0xc5d4e2, dust:0xa8a294 },
  britain:    { ground:'mown', gravel:0xc6b48c, runoff:'mixed', barrier:'tyre', fogC:0xc2d0de, dust:0xa89a78 },
  // Spa: deep wet green, grey gravel, rails and boards in the forest
  belgium:    { ground:'mown', gravel:0xa7a397, runoff:'mixed', barrier:'armco', boards:0x1a2a22, dust:0x8e8a7e },
  // Hungaroring in high summer: burnt grass, beige gravel, dust and heat haze
  hungary:    { foliage:[0x34451c, 0x2d3c18, 0x3d4a20, 0x263616], sky:0x9cc8ee, sun:1.0, sunC:0xfff0d0, ground:'mown', g1:'#8a8a4c', g2:'#747a40', tree:'broadleaf', treeCount:260, treeNear:40, treeFar:220, treeScale:[0.8,1.3], gravel:0xcab58c, runoff:'gravel', barrier:'tyre', fogC:0xdcd6c4, fog:[550,2200], dust:0xc4ac80 },
  // Zandvoort: pale dune sand and marram grass, sea-wind cloud
  netherlands:{ sky:0x9db9d4, skyStyle:'broken', sunC:0xf2f2ea, ground:'sand', g1:'#c2b48c', g2:'#7d8a52', turf:0x435620, gravel:0xd6c59c, runoff:'gravel', barrier:'tyre', fogC:0xc6d0d8, dust:0xd2c098 },
  italy:      { ground:'mown', gravel:0xc8b48a, runoff:'gravel', barrier:'armco', boards:0x1a2c22, fogC:0xccd8e4, dust:0xb8a47c },
  // Madrid in September: dry, bright, dusty city edge
  madrid:     { sky:0x8fc0ee, sun:1.0, sunC:0xfff0d4, ground:'mown', g1:'#8b8650', g2:'#767240', tree:'broadleaf', treeCount:60, barrier:'concrete', boards:0x1a2238, fogC:0xdcd4c0, runoff:'tarmac' },
  // Baku: sandstone old town, dusty Caspian haze
  azerbaijan: { sky:0x9ac0e0, sunC:0xffeccc, g1:'#8a7f6a', g2:'#7a705c', barrier:'concrete', boards:0x1a2238, fogC:0xd6cdb8, runoff:'none' },
  singapore:  { barrier:'concrete', boards:0x101830, runoff:'none' },
  // COTA: Texas hill-country grass, red and blue paint on the run-offs
  usa:        { foliage:[0x2a3a18, 0x34401c, 0x243214, 0x3a4420], sky:0x8cbff0, sun:1.0, sunC:0xfff1d6, ground:'mown', g1:'#8c8a50', g2:'#767a42', tree:'broadleaf', treeCount:90, treeNear:60, treeFar:260, treeScale:[0.7,1.1], gravel:0xc2a77a, runoff:'tarmac', paint:[0x7a0806, 0x061454], barrier:'tyre', fogC:0xd8dccc, dust:0xb89c70 },
  // Mexico City at 2,200 m: pale smoggy sky, grey gravel, stadium walls
  mexico:     { sky:0xa9bccb, sunC:0xffefd6, fog:[450,1900], ground:'mown', g1:'#6c8240', g2:'#5c7236', tree:'broadleaf', treeCount:140, gravel:0xa69f90, runoff:'tarmac', barrier:'concrete', boards:0x1a2a3c, fogC:0xc3bdb0, dust:0xa09482 },
  // Interlagos: green bowl under grey-blue cloud, red earth in the gravel
  brazil:     { sky:0xa6b4c2, skyStyle:'broken', ground:'mown', g1:'#4f8a3a', g2:'#437b32', tree:'broadleaf', treeCount:160, gravel:0xb39a7a, runoff:'tarmac', barrier:'concrete', boards:0x1b2a3e, fogC:0xbfc6cc, dust:0xa8805c },
  vegas:      { barrier:'concrete', boards:0x14142a, fogC:0x0e1226, runoff:'none' },
  // Lusail at night: sand, green astroturf, huge tarmac run-offs
  qatar:      { ground:'sand', g1:'#9a8458', g2:'#8a7650', turf:0x144a12, gravel:0xc7b080, runoff:'tarmac', barrier:'tyre', fogC:0x2c2a26, dust:0xc0a676 },
  // Yas Marina: dusk into night, irrigated green against the sand
  abudhabi:   { ground:'sand', g1:'#8c7a54', g2:'#7c6c4a', turf:0x144a12, gravel:0xc4ad80, runoff:'tarmac', barrier:'concrete', boards:0x101c30, fogC:0x1e2430, dust:0xb8a070 },
};
const _lookCache = {};
// the theme a circuit is actually drawn with: its base theme + its own look
function themeFor(name, id) {
  const base = THEMES[name] || THEMES.green;
  const o = id && TRACK_LOOKS[id];
  if (!o) return base;
  const key = (name || 'green') + '@' + id;
  if (_lookCache[key]) return _lookCache[key];
  const t = Object.assign({}, base, o);
  // the synthetic verge strip: a lighter cut of the track's own grass
  if (o.g1 && o.turf == null) {
    const h = parseInt(o.g1.slice(1), 16), ch = sh => Math.min(255, Math.round(((h >> sh) & 255) * 1.06 + 6));
    t.turf = (ch(16) << 16) | (ch(8) << 8) | ch(0);
  }
  return (_lookCache[key] = t);
}

// ------------------------------------------------------------
// Procedural textures
// ------------------------------------------------------------
function canvasTex(w, h, draw, repX, repY) {
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  draw(cv.getContext('2d'), w, h);
  const tex = new THREE.CanvasTexture(cv);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.encoding = THREE.sRGBEncoding;
  if (repX) tex.repeat.set(repX, repY || repX);
  return tex;
}

// BUILD 133: a daytime sky with real clouds. The dome maps the canvas top to
// the zenith and its middle row to the horizon, so everything that shows sits
// in the top half. Cumulus are built from many soft puffs over a flat, shaded
// base, smaller and flatter toward the horizon (perspective), and the same
// texture lights the cars (main.js setupEnvironment), so the paint now picks up
// cloud reflections. Overcast and night skies keep their own painters.
function skyTexDay(theme) {
  const W = 2048, Hh = 1024, horizon = Hh * 0.5;
  return canvasTex(W, Hh, (ctx, w, h) => {
    const c = '#' + theme.sky.toString(16).padStart(6, '0');
    const hz = theme.fogC != null ? '#' + theme.fogC.toString(16).padStart(6, '0') : '#dfe9f2';
    const g = ctx.createLinearGradient(0, 0, 0, horizon);
    g.addColorStop(0, '#2a62a8'); g.addColorStop(0.35, '#3f7cc0'); g.addColorStop(0.72, c);
    g.addColorStop(0.92, hz); g.addColorStop(1, hz);
    ctx.fillStyle = g; ctx.fillRect(0, 0, w, horizon + 2);
    ctx.fillStyle = hz; ctx.fillRect(0, horizon, w, h - horizon);
    // clouds: count by the circuit's sky
    let sd = (theme.sky * 13 + 777) | 0; const r = () => (sd = (sd * 16807) % 2147483647) / 2147483647;
    const nClouds = theme.skyStyle === 'broken' ? 70 : 34;
    const puff = (x, y, rad, lit, a) => {
      const gr = ctx.createRadialGradient(x, y - rad * 0.25, rad * 0.1, x, y, rad);
      gr.addColorStop(0, 'rgba(' + lit + ',' + lit + ',' + Math.min(255, lit + 4) + ',' + a + ')');
      gr.addColorStop(0.6, 'rgba(' + (lit - 12) + ',' + (lit - 10) + ',' + (lit - 4) + ',' + (a * 0.55).toFixed(3) + ')');
      gr.addColorStop(1, 'rgba(' + (lit - 30) + ',' + (lit - 26) + ',' + (lit - 18) + ',0)');
      ctx.fillStyle = gr; ctx.beginPath(); ctx.arc(x, y, rad, 0, 6.2832); ctx.fill();
    };
    const cloud = (cx, baseY, size) => {
      // flat-bottomed heap: puffs piled higher in the middle
      const n = 7 + (size / 14 | 0), wid = size * (2.4 + r() * 1.6);
      for (let i = 0; i < n; i++) {
        const t = (i + r() * 0.8) / n - 0.5;                       // -0.5..0.5 across
        const heap = Math.cos(t * Math.PI) * size * (0.55 + r() * 0.35);
        const rad = size * (0.32 + r() * 0.3) * (0.6 + Math.cos(t * Math.PI) * 0.5);
        const x = cx + t * wid, y = baseY - heap * 0.6 - rad * 0.2;
        puff(x, y, rad, 236 + (r() * 16 | 0), (0.55 + r() * 0.3).toFixed(3));
      }
      // a few highlight puffs on top, and a soft grey underside
      for (let i = 0; i < 3; i++) puff(cx + (r() - 0.5) * wid * 0.5, baseY - size * (0.55 + r() * 0.3), size * (0.22 + r() * 0.15), 252, 0.5);
      const ug = ctx.createLinearGradient(0, baseY - size * 0.25, 0, baseY + size * 0.08);
      ug.addColorStop(0, 'rgba(160,170,186,0)'); ug.addColorStop(1, 'rgba(150,160,176,0.32)');
      ctx.fillStyle = ug;
      ctx.beginPath(); ctx.ellipse(cx, baseY - size * 0.08, wid * 0.52, size * 0.22, 0, 0, 6.2832); ctx.fill();
    };
    for (let i = 0; i < nClouds; i++) {
      // nearer the horizon = farther away: smaller, flatter, packed closer
      const v = Math.pow(r(), 0.55);                                // 0 high .. 1 at the horizon
      const baseY = horizon * (0.18 + v * 0.78);
      const size = (84 - v * 62) * (0.6 + r() * 0.8);
      const cx = r() * w;
      ctx.save(); ctx.translate(0, baseY); ctx.scale(1, 0.62 + (1 - v) * 0.3); ctx.translate(0, -baseY);
      cloud(cx, baseY, size);
      if (cx < size * 4) cloud(cx + w, baseY, size);                // wrap the seam
      if (cx > w - size * 4) cloud(cx - w, baseY, size);
      ctx.restore();
    }
    // haze over the lowest sky so it meets the fogged scenery without a seam
    const hg = ctx.createLinearGradient(0, horizon * 0.80, 0, horizon);
    hg.addColorStop(0, 'rgba(255,255,255,0)'); hg.addColorStop(1, 'rgba(236,242,248,0.55)');
    ctx.fillStyle = hg; ctx.fillRect(0, horizon * 0.80, w, horizon * 0.2 + 2);
  });
}

function skyTex(theme) {
  if (!theme.night && theme.skyStyle !== 'overcast') return skyTexDay(theme);
  // Night skies need real horizontal resolution: this canvas wraps the whole
  // sky dome, so at 64px wide every 1px star was stretched into a long grey
  // smear across the sky (and the moon into a streak). Day skies are pure
  // vertical gradients and stay cheap.
  const clouds = theme.skyStyle === 'overcast' || theme.skyStyle === 'broken';
  return canvasTex(theme.night ? 2048 : clouds ? 1024 : 64, 512, (ctx,w,h) => {
    const c = '#' + theme.sky.toString(16).padStart(6,'0');
    const grd = ctx.createLinearGradient(0,0,0,h);
    if (theme.skyStyle === 'overcast') {
      // a low grey lid: brighter where the sun is behind it, darker overhead
      grd.addColorStop(0, '#7d8792'); grd.addColorStop(0.45, '#9aa4ae');
      grd.addColorStop(0.72, '#c3cad0'); grd.addColorStop(0.82, '#d0d5d9'); grd.addColorStop(1, c);
    } else if (theme.night) {
      grd.addColorStop(0, '#03040c');
      grd.addColorStop(0.55, c);
      grd.addColorStop(0.75, '#232c52');
      grd.addColorStop(1, c);
    } else {
      // deeper blue overhead easing into a bright, hazy horizon band — this
      // gradient is what gives distant scenery its sense of depth
      // A circuit with its own air (dust, smog, heat haze) fades its horizon
      // into that colour, so the sky meets the fogged scenery without a seam.
      const hz = theme.fogC != null ? '#' + theme.fogC.toString(16).padStart(6,'0') : null;
      grd.addColorStop(0, '#2f6bb0');
      grd.addColorStop(0.28, '#4a86c8');
      grd.addColorStop(0.55, c);
      grd.addColorStop(0.70, hz ? c : '#cfe0f0');
      grd.addColorStop(0.78, hz || '#e8f0f7');
      grd.addColorStop(0.88, hz || '#dbe7f1');
      grd.addColorStop(1, hz || c);
    }
    ctx.fillStyle = grd; ctx.fillRect(0,0,w,h);
    if (clouds) {
      // soft cloud banks. Drawn 2x wide (the dome stretches x by 2) and
      // denser toward the horizon, where perspective packs cloud together.
      let sd = 4242; const r = () => (sd = (sd * 16807) % 2147483647) / 2147483647;
      const n = theme.skyStyle === 'overcast' ? 260 : 110;
      for (let i = 0; i < n; i++) {
        const y = h * (0.12 + Math.pow(r(), 0.6) * 0.62);
        const x = r() * w, rad = (theme.skyStyle === 'overcast' ? 30 : 18) + r() * 40 * (y / h);
        const shade = theme.skyStyle === 'overcast' ? 150 + r() * 60 : 225 + r() * 30;
        const a = theme.skyStyle === 'overcast' ? 0.18 + r() * 0.2 : 0.35 + r() * 0.4;
        ctx.save(); ctx.translate(x, y); ctx.scale(2.2, 0.8);
        const g = ctx.createRadialGradient(0, 0, 1, 0, 0, rad);
        g.addColorStop(0, 'rgba(' + shade + ',' + shade + ',' + (shade + 6) + ',' + a.toFixed(2) + ')');
        g.addColorStop(1, 'rgba(' + shade + ',' + shade + ',' + (shade + 6) + ',0)');
        ctx.fillStyle = g; ctx.fillRect(-rad, -rad, rad * 2, rad * 2);
        ctx.restore();
        // wrap the seam so the dome has no visible join
        if (x < rad * 2.2) { ctx.save(); ctx.translate(x + w, y); ctx.scale(2.2, 0.8); ctx.fillStyle = g; ctx.fillRect(-rad, -rad, rad*2, rad*2); ctx.restore(); }
      }
    }
    if (!theme.night && theme.skyStyle !== 'overcast') {
      // soft haze thickening toward the horizon line
      const haze = ctx.createLinearGradient(0, h*0.6, 0, h*0.82);
      haze.addColorStop(0, 'rgba(255,255,255,0)');
      haze.addColorStop(1, 'rgba(255,255,255,0.30)');
      ctx.fillStyle = haze; ctx.fillRect(0, h*0.6, w, h*0.24);
    }
    if (theme.night) {
      // stars: point-sized, thinning toward the horizon glow
      for (let i=0;i<1400;i++) {
        const y = Math.pow(Math.random(), 1.6) * h*0.52;
        const a = (0.25+Math.random()*0.75) * (1 - y/(h*0.6));
        ctx.fillStyle = 'rgba(235,240,255,' + a.toFixed(2) + ')';
        const s = Math.random() < 0.06 ? 2 : 1;
        ctx.fillRect(Math.random()*w, y, s * 2, s);        // (2 wide = round on the dome)
      }
      // moon with a soft halo. The dome maps 2048px round the full circle but
      // 512px over only half of it vertically, so a horizontal pixel covers
      // half the angle of a vertical one — draw everything 2x wide to land
      // round on screen.
      const mx = w*0.7, my = h*0.22;
      ctx.save(); ctx.translate(mx, my); ctx.scale(2, 1);
      const halo = ctx.createRadialGradient(0, 0, 2, 0, 0, 30);
      halo.addColorStop(0, 'rgba(232,228,216,0.35)'); halo.addColorStop(1, 'rgba(232,228,216,0)');
      ctx.fillStyle = halo; ctx.fillRect(-30, -30, 60, 60);
      ctx.fillStyle = '#ece8dc';
      ctx.beginPath(); ctx.arc(0, 0, 7, 0, 7); ctx.fill();
      ctx.restore();
    }
  });
}

// Barrier faces (BUILD 118): the track's own kind of wall. 'armco' = steel
// rails with dark advertising boards above (Suzuka, Spa, Monza, Monaco);
// 'concrete' = grey blocks carrying boards (street and park circuits). The
// boards are generic panels, no real brands. These textures cover only the
// 1.1 m that stands above the road (see the repeat/offset below), so the
// rails and panels stay crisp instead of being squeezed into a few pixels.
function barrierTex(theme) {
  const night = !!(theme && theme.night);
  const style = (theme && theme.barrier) || 'tyre';
  if (style === 'armco' || style === 'concrete') {
    const hex = c => '#' + c.toString(16).padStart(6, '0');
    const board = hex(theme.boards != null ? theme.boards : 0x1b2540);
    const t = canvasTex(128, 64, (ctx, w, h) => {
      if (style === 'armco') {
        // boards on top (52%), the double steel rail, dark posts at the foot
        ctx.fillStyle = board; ctx.fillRect(0, 0, w, h * 0.52);
        ctx.fillStyle = 'rgba(255,255,255,0.10)'; ctx.fillRect(0, 0, w, h * 0.06);
        ctx.fillStyle = night ? 'rgba(230,236,245,0.55)' : 'rgba(240,244,250,0.85)';
        ctx.fillRect(w * 0.10, h * 0.20, w * 0.38, h * 0.12);
        ctx.fillRect(w * 0.56, h * 0.18, w * 0.10, h * 0.16);
        ctx.fillStyle = 'rgba(255,255,255,0.35)'; ctx.fillRect(w * 0.70, h * 0.22, w * 0.20, h * 0.08);
        ctx.fillStyle = 'rgba(0,0,0,0.55)'; ctx.fillRect(w - 2, 0, 2, h * 0.52);   // board joint
        const rail = night ? '#7a8088' : '#b8bdc3';
        ctx.fillStyle = rail; ctx.fillRect(0, h * 0.52, w, h * 0.36);
        ctx.fillStyle = 'rgba(255,255,255,0.30)'; ctx.fillRect(0, h * 0.54, w, h * 0.04);
        ctx.fillStyle = 'rgba(0,0,0,0.30)'; ctx.fillRect(0, h * 0.66, w, h * 0.05); ctx.fillRect(0, h * 0.80, w, h * 0.04);
        ctx.fillStyle = night ? '#1c1e22' : '#2c2e31'; ctx.fillRect(0, h * 0.88, w, h * 0.12);
        ctx.fillStyle = night ? '#4a4e55' : '#6c7178'; ctx.fillRect(w * 0.48, h * 0.86, 4, h * 0.14);
      } else {
        // concrete block face, a board panel bolted on, grime at the foot
        ctx.fillStyle = night ? '#6a6c70' : '#a8a8a3'; ctx.fillRect(0, 0, w, h);
        for (let i = 0; i < 260; i++) {
          ctx.fillStyle = Math.random() < 0.5 ? 'rgba(0,0,0,0.06)' : 'rgba(255,255,255,0.06)';
          ctx.fillRect(Math.random() * w, Math.random() * h, 2, 2);
        }
        ctx.fillStyle = board; ctx.fillRect(w * 0.03, h * 0.10, w * 0.94, h * 0.58);
        ctx.fillStyle = night ? 'rgba(230,236,245,0.55)' : 'rgba(240,244,250,0.85)';
        ctx.fillRect(w * 0.12, h * 0.30, w * 0.42, h * 0.16);
        ctx.fillStyle = 'rgba(255,255,255,0.35)'; ctx.fillRect(w * 0.62, h * 0.32, w * 0.24, h * 0.10);
        const g = ctx.createLinearGradient(0, h * 0.72, 0, h);
        g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(0,0,0,0.45)');
        ctx.fillStyle = g; ctx.fillRect(0, h * 0.72, w, h * 0.28);
        ctx.fillStyle = 'rgba(0,0,0,0.45)'; ctx.fillRect(0, 0, 2, h);           // block joint
      }
    });
    // wall v runs 0..1 from 6 m below the road to 1.1 m above it: map just
    // the top 1.1 m onto one copy of the texture
    t.repeat.set(1, 7.1 / 1.1);
    t.offset.set(0, -6 / 1.1);
    return t;
  }
  return canvasTex(64, 32, (ctx,w,h) => {
    ctx.fillStyle = night ? '#31435f' : '#c8342c';
    ctx.fillRect(0,0,w/2,h);
    ctx.fillStyle = '#e8eaee';
    ctx.fillRect(w/2,0,w/2,h);
    ctx.fillStyle = 'rgba(0,0,0,0.25)';
    ctx.fillRect(0,h-5,w,5);
  });
}

const ASPHALT_GAIN = 6.0;
function asphaltTex() {
  return canvasTex(256, 256, (ctx,w,h) => {
    ctx.fillStyle = '#3d3d44'; ctx.fillRect(0,0,w,h);
    for (let i=0;i<4200;i++) {
      const v = 46 + Math.random()*28;
      ctx.fillStyle = 'rgb('+v+','+v+','+(v+6)+')';
      ctx.fillRect(Math.random()*w, Math.random()*h, 2, 2);
    }
    // (BUILD 133: no rubbered groove baked down the middle — the rubber is a
    // separate layer that follows the real racing line, see rubberLine)
    // faint longitudinal streaks
    for (let i=0;i<26;i++) {
      const x = w*0.3 + Math.random()*w*0.4;
      ctx.fillStyle = 'rgba(0,0,0,0.10)';
      ctx.fillRect(x, 0, 1.5, h);
    }
  }, 1, 40);
}

// Gravel trap grain: a light speckle sheet multiplied over the trap colour.
let _gravelTex = null, _apronTex = null;
function gravelTex() {
  if (_gravelTex) return _gravelTex;
  return (_gravelTex = canvasTex(128, 128, (ctx, w, h) => {
    ctx.fillStyle = '#e6e6e6'; ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 3600; i++) {
      const v = 150 + Math.random() * 105 | 0;
      ctx.fillStyle = 'rgb(' + v + ',' + v + ',' + v + ')';
      ctx.fillRect(Math.random() * w, Math.random() * h, 1 + Math.random() * 2, 1 + Math.random() * 2);
    }
  }));
}
// Run-off tarmac: the road's grain without the rubbered line down the middle.
function apronTex() {
  if (_apronTex) return _apronTex;
  return (_apronTex = canvasTex(128, 128, (ctx, w, h) => {
    ctx.fillStyle = '#3f3f45'; ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 2600; i++) {
      const v = 48 + Math.random() * 26;
      ctx.fillStyle = 'rgb(' + v + ',' + v + ',' + (v + 5) + ')';
      ctx.fillRect(Math.random() * w, Math.random() * h, 2, 2);
    }
  }));
}

function groundTex(theme) {
  return canvasTex(512, 512, (ctx,w,h) => {
    if (theme.ground === 'stripes') {
      for (let i=0;i<8;i++) {
        ctx.fillStyle = i%2 ? theme.g1 : theme.g2;
        ctx.fillRect(0, i*h/8, w, h/8);
      }
      for (let i=0;i<2500;i++) {
        ctx.fillStyle = 'rgba(0,40,0,0.15)';
        ctx.fillRect(Math.random()*w, Math.random()*h, 2, 2);
      }
    } else if (theme.ground === 'sand') {
      ctx.fillStyle = theme.g1; ctx.fillRect(0,0,w,h);
      for (let i=0;i<5000;i++) {
        ctx.fillStyle = Math.random()>0.5 ? theme.g2 : 'rgba(255,240,200,0.12)';
        ctx.fillRect(Math.random()*w, Math.random()*h, 2, 2);
      }
    } else if (theme.ground === 'urban') {
      // paving and old tarmac: patches laid at different times, slab joints, stains
      ctx.fillStyle = theme.g1; ctx.fillRect(0,0,w,h);
      for (let i=0;i<46;i++) { ctx.fillStyle = i % 2 ? 'rgba(255,255,255,0.045)' : 'rgba(0,0,0,0.06)'; ctx.fillRect((Math.random()*8|0)*w/8, (Math.random()*8|0)*h/8, w/8*(1+(Math.random()*2|0)), h/8*(1+(Math.random()*2|0))); }
      ctx.fillStyle = 'rgba(0,0,0,0.10)'; for (let i=0;i<16;i++) { ctx.fillRect(i*w/16, 0, 1, h); ctx.fillRect(0, i*h/16, w, 1); }
      for (let i=0;i<9000;i++) { ctx.fillStyle = Math.random() < 0.5 ? 'rgba(0,0,0,0.07)' : 'rgba(255,255,255,0.05)'; ctx.fillRect(Math.random()*w, Math.random()*h, 2, 2); }
      for (let i=0;i<26;i++) { const x = Math.random()*w, y = Math.random()*h, r = 8 + Math.random()*30, p = ctx.createRadialGradient(x,y,1,x,y,r); p.addColorStop(0,'rgba(20,20,22,0.16)'); p.addColorStop(1,'rgba(20,20,22,0)'); ctx.fillStyle = p; ctx.beginPath(); ctx.arc(x,y,r,0,7); ctx.fill(); }
    } else {
      // real mown grass: cut stripes at two scales, blade noise, wear patches
      ctx.fillStyle = theme.g1; ctx.fillRect(0,0,w,h);
      for (let i=0;i<16;i++) {
        ctx.fillStyle = i%2 ? 'rgba(255,255,255,0.055)' : 'rgba(0,0,0,0.07)';
        ctx.fillRect(0, i*h/16, w, h/16);
      }
      for (let i=0;i<4;i++) { // wider mower passes crossing the stripes
        ctx.fillStyle = i%2 ? 'rgba(255,255,255,0.035)' : 'rgba(0,0,0,0.04)';
        ctx.fillRect(i*w/4, 0, w/4, h);
      }
      ctx.strokeStyle = theme.g2; ctx.lineWidth = 1;
      for (let i=0;i<9000;i++) {
        const x = Math.random()*w, y = Math.random()*h;
        ctx.globalAlpha = 0.10 + Math.random()*0.22;
        ctx.beginPath(); ctx.moveTo(x,y);
        ctx.lineTo(x + (Math.random()*2-1)*1.8, y - 1 - Math.random()*2.6);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
      for (let i=0;i<40;i++) { // dry, worn patches
        const x = Math.random()*w, y = Math.random()*h, r = 10 + Math.random()*34;
        const p = ctx.createRadialGradient(x,y,1, x,y,r);
        p.addColorStop(0, 'rgba(158,146,88,0.22)');
        p.addColorStop(1, 'rgba(158,146,88,0)');
        ctx.fillStyle = p;
        ctx.beginPath(); ctx.arc(x,y,r,0,7); ctx.fill();
      }
    }
  }, 40, 40);
}

// Kerb wear: a greyscale scuff/dirt sheet multiplied over the red or white
// base colour, so painted concrete reads as worn rather than flat plastic.
// One texture serves both stripes — the material colour does the tinting.
function kerbWearTex() {
  return canvasTex(128, 128, (ctx,w,h) => {
    ctx.fillStyle = '#ffffff'; ctx.fillRect(0,0,w,h);
    // grime settling into the joints at each end of the block
    const edge = ctx.createLinearGradient(0,0,0,h);
    edge.addColorStop(0,   'rgba(60,55,50,0.55)');
    edge.addColorStop(0.14,'rgba(255,255,255,0)');
    edge.addColorStop(0.86,'rgba(255,255,255,0)');
    edge.addColorStop(1,   'rgba(60,55,50,0.55)');
    ctx.fillStyle = edge; ctx.fillRect(0,0,w,h);
    // rubber laid down on the inner half, where cars actually run over it
    const rub = ctx.createLinearGradient(0,0,w,0);
    rub.addColorStop(0,   'rgba(40,38,40,0.42)');
    rub.addColorStop(0.45,'rgba(255,255,255,0)');
    ctx.fillStyle = rub; ctx.fillRect(0,0,w,h);
    // chipped paint and aggregate speckle
    for (let i=0;i<420;i++) {
      const g = 150 + Math.random()*90;
      ctx.fillStyle = 'rgba('+(g|0)+','+(g|0)+','+((g*0.97)|0)+',' + (0.10+Math.random()*0.22) + ')';
      const s = 1 + Math.random()*2.6;
      ctx.fillRect(Math.random()*w, Math.random()*h, s, s);
    }
    for (let i=0;i<26;i++) { // knocks along the leading edge
      ctx.fillStyle = 'rgba(90,86,80,0.5)';
      ctx.fillRect(Math.random()*w*0.25, Math.random()*h, 2+Math.random()*5, 1+Math.random()*3);
    }
  });
}

// Roughness companion for the kerbs: worn/rubbered areas are smoother than
// the raw concrete, which is what makes them glint at a low sun angle.
function kerbRoughTex() {
  return canvasTex(128, 128, (ctx,w,h) => {
    ctx.fillStyle = '#b4b4b4'; ctx.fillRect(0,0,w,h); // rough concrete
    const rub = ctx.createLinearGradient(0,0,w,0);
    rub.addColorStop(0,   '#5a5a5a');   // polished by tyres
    rub.addColorStop(0.5, '#b4b4b4');
    ctx.fillStyle = rub; ctx.fillRect(0,0,w,h);
    for (let i=0;i<600;i++) {
      const g = 140 + Math.random()*80;
      ctx.fillStyle = 'rgba('+(g|0)+','+(g|0)+','+(g|0)+',0.5)';
      ctx.fillRect(Math.random()*w, Math.random()*h, 2, 2);
    }
  });
}

function windowTex(night) {
  return canvasTex(256, 512, (ctx,w,h) => {
    ctx.fillStyle = night ? '#0d1019' : '#98a0ab';
    ctx.fillRect(0,0,w,h);
    for (let y=8;y<h-8;y+=16) {
      const floor = night ? (Math.random() < 0.22 ? 0.04 : 0.18 + Math.random() * 0.5) : 0.3, cool = Math.random() < 0.3;
      if (!night) { ctx.fillStyle = 'rgba(255,255,255,0.16)'; ctx.fillRect(0, y + 12, w, 2); }
      for (let x=7;x<w-7;x+=14) {
        if (night) {
          if (Math.random() < floor) { const k = 0.35 + Math.random() * 0.65, c = cool ? [170, 205, 235] : [255, 206, 138]; ctx.fillStyle = 'rgb(' + c.map(q => (q * k) | 0).join() + ')'; } else ctx.fillStyle = '#161b28';
        } else {
          ctx.fillStyle = Math.random()<0.25 ? '#a9b6c4' : Math.random()<0.5 ? '#66727f' : '#74818f';
        }
        ctx.fillRect(x, y, 8, 11);
      }
    }
  });
}

// BUILD 135: one riser's worth of spectators — heads and shoulders in a row,
// shirts in every colour, a few flags held up, the odd empty seat. Repeats
// along a stand at ~0.55 m a person.
function crowdTex(seed) {
  let r = (seed || 7) * 9301 + 49297;
  const rnd = () => { r = (r * 16807) % 2147483647; return r / 2147483647; };
  return canvasTex(512, 128, (ctx, w, h) => {
    ctx.fillStyle = '#4a4e57'; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#5a5f69'; ctx.fillRect(0, h * 0.8, w, h * 0.2);           // seat-row edge
    const shirts = ['#a8483f', '#d8d9d6', '#4a668f', '#c2a24e', '#5b8068', '#b5714a', '#6b5a7d', '#2b2d33',
                    '#b27d8c', '#8fabb8', '#8d3b36', '#e6e6e2', '#c07a3c', '#2c3a5c', '#7f8a93', '#c9c4b8'];
    const skins = ['#f1c9a5', '#e0ac85', '#c68c62', '#8d5a3b', '#5e3b26', '#f6d7bd'];
    const hair = ['#1c1410', '#3b2414', '#6b4a2a', '#c9a35a', '#2a2a2a', '#8a8a8a'];
    for (let x = 8; x < w - 6; x += 19 + rnd() * 6) {
      if (rnd() < 0.07) continue;                                            // empty seat
      const sx = x + rnd() * 3, top = h * 0.22 + rnd() * h * 0.1, shirt = shirts[Math.floor(rnd() * shirts.length)];
      ctx.fillStyle = shirt;                                                 // shoulders + torso
      ctx.beginPath(); ctx.moveTo(sx - 9, h * 0.82); ctx.lineTo(sx - 9, top + 22); ctx.quadraticCurveTo(sx, top + 13, sx + 9, top + 22);
      ctx.lineTo(sx + 9, h * 0.82); ctx.closePath(); ctx.fill();
      ctx.fillStyle = skins[Math.floor(rnd() * skins.length)];               // head
      ctx.beginPath(); ctx.arc(sx, top + 10, 6.8, 0, 7); ctx.fill();
      ctx.fillStyle = rnd() < 0.25 ? shirt : hair[Math.floor(rnd() * hair.length)];   // hair or a cap
      ctx.beginPath(); ctx.arc(sx, top + 8.5, 6.9, Math.PI * 1.05, Math.PI * 1.95); ctx.fill();
      if (rnd() < 0.08) {                                                    // arms up
        ctx.strokeStyle = shirt; ctx.lineWidth = 4;
        ctx.beginPath(); ctx.moveTo(sx - 8, top + 24); ctx.lineTo(sx - 12, top - 4); ctx.moveTo(sx + 8, top + 24); ctx.lineTo(sx + 12, top - 4); ctx.stroke();
      } else if (rnd() < 0.07) {                                             // a flag
        ctx.strokeStyle = '#ddd'; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.moveTo(sx + 7, top + 26); ctx.lineTo(sx + 7, 2); ctx.stroke();
        const f = shirts[Math.floor(rnd() * shirts.length)];
        ctx.fillStyle = f; ctx.fillRect(sx + 8, 3, 20, 13);
        ctx.fillStyle = shirts[Math.floor(rnd() * shirts.length)]; ctx.fillRect(sx + 8, 8, 20, 4);
      }
    }
    // the row behind is in shadow
    const sh = ctx.createLinearGradient(0, 0, 0, h * 0.35);
    sh.addColorStop(0, 'rgba(0,0,0,0.45)'); sh.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = sh; ctx.fillRect(0, 0, w, h * 0.35);
  });
}

// BUILD 135: trackside board / banner — a gradient panel with a stripe, the
// text fitted to the panel, and a plain geometric mark. Made-up brands and the
// game's own name only.
function bannerTex(text, bg, fg, acc, mark) {
  return canvasTex(1024, 128, (ctx, w, h) => {
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, bg); g.addColorStop(1, '#000000');
    ctx.fillStyle = bg; ctx.fillRect(0, 0, w, h);
    ctx.globalAlpha = 0.35; ctx.fillStyle = g; ctx.fillRect(0, 0, w, h); ctx.globalAlpha = 1;
    ctx.fillStyle = acc; ctx.fillRect(0, h - 12, w, 12);
    ctx.beginPath(); ctx.moveTo(w - 210, 0); ctx.lineTo(w - 150, 0); ctx.lineTo(w - 230, h); ctx.lineTo(w - 290, h); ctx.closePath(); ctx.fill();
    let px = 84; ctx.font = 'italic 900 ' + px + 'px Arial';
    const room = w - 360, tw = ctx.measureText(text).width; if (tw > room) px = Math.floor(px * room / tw);
    ctx.font = 'italic 900 ' + px + 'px Arial'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    const x0 = 120;
    ctx.fillStyle = acc;                                                     // mark
    ctx.beginPath();
    if (mark === 'tri') { ctx.moveTo(40, 92); ctx.lineTo(70, 30); ctx.lineTo(100, 92); }
    else if (mark === 'diamond') { ctx.moveTo(70, 26); ctx.lineTo(102, 60); ctx.lineTo(70, 96); ctx.lineTo(38, 60); }
    else ctx.arc(70, 60, 30, 0, 7);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = fg; ctx.fillText(text, x0, h / 2 - 3);
  });
}

function boardTex(text, bg, fg) {
  return canvasTex(512, 64, (ctx,w,h) => {
    ctx.fillStyle = bg; ctx.fillRect(0,0,w,h);
    ctx.fillStyle = fg;
    ctx.font = '900 44px Arial';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(text, w/2, h/2+2);
  });
}

// normal map: procedural aggregate bumps (RGB-encoded surface normals)
function asphaltNormalTex() {
  const cv = document.createElement('canvas');
  cv.width = 128; cv.height = 128;
  const ctx = cv.getContext('2d');
  // height field
  const hgt = new Float32Array(128*128);
  for (let i=0;i<hgt.length;i++) hgt[i] = Math.random();
  // blur once
  const sm = new Float32Array(128*128);
  for (let y=0;y<128;y++) for (let x=0;x<128;x++) {
    let s=0;
    for (let oy=-1;oy<=1;oy++) for (let ox=-1;ox<=1;ox++)
      s += hgt[((y+oy+128)%128)*128 + ((x+ox+128)%128)];
    sm[y*128+x] = s/9;
  }
  const img = ctx.createImageData(128,128);
  for (let y=0;y<128;y++) for (let x=0;x<128;x++) {
    const dx = sm[y*128+((x+1)%128)] - sm[y*128+((x-1+128)%128)];
    const dy = sm[((y+1)%128)*128+x] - sm[((y-1+128)%128)*128+x];
    const i4 = (y*128+x)*4;
    img.data[i4]   = 128 + dx*220;
    img.data[i4+1] = 128 + dy*220;
    img.data[i4+2] = 255;
    img.data[i4+3] = 255;
  }
  ctx.putImageData(img,0,0);
  const tex = new THREE.CanvasTexture(cv);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

// roughness map: rubbered racing line is smoother (reflective) than the edges
function asphaltRoughTex() {
  return canvasTex(128, 128, (ctx,w,h) => {
    ctx.fillStyle = '#ececec'; ctx.fillRect(0,0,w,h);
    const grd = ctx.createLinearGradient(0,0,w,0);
    grd.addColorStop(0,'rgba(120,120,120,0)');
    grd.addColorStop(0.35,'rgba(120,120,120,0.85)');
    grd.addColorStop(0.65,'rgba(120,120,120,0.85)');
    grd.addColorStop(1,'rgba(120,120,120,0)');
    ctx.fillStyle = grd; ctx.fillRect(0,0,w,h);
  });
}

function upNormals(geo, count) {
  const n = new Float32Array(count*3);
  for (let i=0;i<count;i++) n[i*3+1] = 1;
  geo.setAttribute('normal', new THREE.BufferAttribute(n,3));
  // The faces have to look up as well. A two-sided material turns the normal
  // over on the back of a face, and the road's faces were wound looking DOWN:
  // it was lit from underneath, which is why tarmac was near black on every
  // circuit (BUILD 151).
  const ix = geo.index && geo.index.array, p = geo.attributes.position && geo.attributes.position.array;
  if (!ix || !p || !ix.length) return;
  for (let i = 0; i < ix.length; i += 3) {
    const a = ix[i] * 3, b = ix[i + 1] * 3, c = ix[i + 2] * 3;
    if ((p[b + 2] - p[a + 2]) * (p[c] - p[a]) - (p[b] - p[a]) * (p[c + 2] - p[a + 2]) < 0) { const q = ix[i + 1]; ix[i + 1] = ix[i + 2]; ix[i + 2] = q; }
  }
}

// ------------------------------------------------------------
// Photo surfaces (BUILD 133): real tarmac, grass and gravel from Poly Haven
// (free for any use, no credit needed) in assets/tex/ — colour, bump (normal)
// and roughness ("arm": AO / roughness / metal) maps. Loaded after the track
// is built and swapped in when all three of a set have arrived; until then,
// or if the files aren't there, the procedural textures stay. Phones and the
// SMOOTH graphics mode get the 512 px versions in assets/tex/512/.
// ------------------------------------------------------------
const SURF_SETS = { asphalt: 'asphalt_track', grass: 'sparse_grass', gravel: 'sandy_gravel' };
const _surf = {};
function surfLight() {
  try {
    const touch = typeof document !== 'undefined' && document.body && document.body.classList.contains('touch');
    const smooth = typeof window !== 'undefined' && window.__GFX && window.__GFX.mode === 'smooth';
    return !!(touch || smooth);
  } catch (e) { return false; }
}
// cb(set) once colour + normal + roughness are all in; {map, normalMap, roughnessMap}
function loadSurface(key, cb) {
  if (typeof THREE === 'undefined' || !THREE.TextureLoader || typeof document === 'undefined') return;
  const name = SURF_SETS[key]; if (!name) return;
  const dir = 'assets/tex/' + (surfLight() ? '512/' : '');
  let e = _surf[dir + key];
  if (!e) {
    e = _surf[dir + key] = { state: 'loading', set: {}, waiting: [], n: 0 };
    const L = new THREE.TextureLoader();
    const parts = [['map', '_diff_1k.jpg', true], ['normalMap', '_nor_gl_1k.jpg', false], ['roughnessMap', '_arm_1k.jpg', false]];
    parts.forEach(([slot, suf, srgb]) => {
      L.load(dir + name + suf, tex => {
        tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
        if (srgb) tex.encoding = THREE.sRGBEncoding;
        try { if (typeof renderer !== 'undefined') tex.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy()); } catch (er) {}
        e.set[slot] = tex;
        if (slot === 'map') {        // its average colour, so detail can be laid on without shifting the hue
          tex.userData = tex.userData || {};      // (r128 textures have no userData)
          try {
            const cv = document.createElement('canvas'); cv.width = cv.height = 16;
            const cx = cv.getContext('2d'); cx.drawImage(tex.image, 0, 0, 16, 16);
            const d = cx.getImageData(0, 0, 16, 16).data; let r = 0, g = 0, b = 0;
            for (let i = 0; i < d.length; i += 4) { r += d[i]; g += d[i + 1]; b += d[i + 2]; }
            tex.userData.mean = [r / 256 / 255, g / 256 / 255, b / 256 / 255];
          } catch (er) { tex.userData.mean = [0.4, 0.45, 0.3]; }
        }
        if (++e.n === parts.length) { e.state = 'ready'; e.waiting.splice(0).forEach(f => f(e.set)); }
      }, undefined, () => { e.state = 'missing'; e.waiting.length = 0; });
    });
  }
  if (e.state === 'ready') cb(e.set);
  else if (e.state === 'loading') e.waiting.push(cb);
}
// a copy of a loaded texture with its own tiling (textures share the image)
function surfTex(tex, rx, ry) {
  const t = tex.clone(); t.needsUpdate = true;
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(rx, ry);
  return t;
}
// put a photo set on a material with a tiling. The photo gives the detail —
// its light/dark grain and bumps — and the circuit keeps its own colour: the
// texture's brightness relative to its average multiplies the material colour
// (a raw photo is a brown-olive grass or a near-black brownish tarmac; this
// keeps our tuned tarmac grey and each circuit's grass green).
function _meanLum(set) {
  const m = (set.map.userData && set.map.userData.mean) || [0.3, 0.3, 0.3];
  const lin = m.map(c => Math.pow(c, 2.2));
  return Math.max(0.002, 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2]);
}
function applySurface(mat, set, rx, ry, opts) {
  opts = opts || {};
  mat.map = surfTex(set.map, rx, ry);
  mat.normalMap = surfTex(set.normalMap, rx, ry);
  mat.normalScale = new THREE.Vector2(opts.bump || 1, opts.bump || 1);
  mat.roughnessMap = surfTex(set.roughnessMap, rx, ry);
  mat.roughness = opts.rough != null ? opts.rough : 1.0;
  if (opts.tint != null) mat.color.copy(opts.tint instanceof THREE.Color ? opts.tint : new THREE.Color(opts.tint));
  const meanLum = _meanLum(set), strength = opts.strength != null ? opts.strength : 0.85;
  VIS.patch(mat, 'surf', (sh) => {
    sh.uniforms.surfMeanLum = { value: meanLum };
    sh.uniforms.surfStrength = { value: strength };
    sh.fragmentShader = 'uniform float surfMeanLum, surfStrength;\n' + sh.fragmentShader.replace(
      '#include <map_fragment>',
      '#ifdef USE_MAP\n'
      + '  vec4 texelColor = mapTexelToLinear(texture2D(map, vUv));\n'
      + '  float surfL = dot(texelColor.rgb, vec3(0.2126, 0.7152, 0.0722)) / surfMeanLum;\n'
      + '  diffuseColor.rgb *= mix(1.0, clamp(surfL, 0.15, 3.0), surfStrength);\n'
      + '#endif');
  });
  mat.needsUpdate = true;
}
// a photo texture laid over a big, coarsely-mapped surface (the terrain) as
// fine detail, fading out with distance so it never shimmers far away
function addDetailMap(mat, tex, scale, strength, fadeFar) {
  mat.userData.detail = { tex, scale, strength, fadeFar };
  const mean = (tex.userData && tex.userData.mean) || (tex._srcMean) || [0.4, 0.45, 0.3];
  VIS.patch(mat, 'detail', (sh) => {
    sh.uniforms.detailMap = { value: tex };
    sh.uniforms.detailMean = { value: new THREE.Vector3(mean[0], mean[1], mean[2]) };
    sh.uniforms.detailScale = { value: scale };
    sh.uniforms.detailStrength = { value: strength };
    sh.uniforms.detailFar = { value: fadeFar };
    sh.fragmentShader = 'uniform sampler2D detailMap;\nuniform vec3 detailMean;\nuniform float detailScale, detailStrength, detailFar;\n' + sh.fragmentShader.replace(
      '#include <map_fragment>',
      '#include <map_fragment>\n'
      + '  { vec3 dA = texture2D(detailMap, vUv * detailScale).rgb;\n'
      + '    vec3 dB = texture2D(detailMap, vUv * detailScale * 0.27 + vec2(0.37, 0.71)).rgb;\n'
      + '    vec3 dd = mix(dA, dB, 0.45);\n'
      + '    float d = dot(dd, vec3(0.2126, 0.7152, 0.0722)) / max(0.05, dot(detailMean, vec3(0.2126, 0.7152, 0.0722)));\n'
      + '    float fade = 1.0 - smoothstep(detailFar * 0.35, detailFar, length(vViewPosition));\n'
      + '    diffuseColor.rgb *= mix(1.0, clamp(d, 0.2, 2.2), detailStrength * fade); }');
  });
  mat.needsUpdate = true;
}

// ---------- BUILD 135: tree shapes ----------
// Merge simple geometries (non-indexed) into one, painting a vertex-colour
// gradient — darker underneath, lighter on top — so an instanced crown reads
// as a lit, lumpy canopy instead of a single flat-shaded blob.
function _mergeTreeGeo(parts, yLo, yHi, dark, light) {
  const geos = parts.map(([g, x, y, z]) => { const n = g.index ? g.toNonIndexed() : g; n.translate(x, y, z); return n; });
  let total = 0; geos.forEach(g => total += g.attributes.position.count);
  const pos = new Float32Array(total * 3), nor = new Float32Array(total * 3), col = new Float32Array(total * 3);
  let o = 0;
  geos.forEach(g => {
    pos.set(g.attributes.position.array, o * 3); nor.set(g.attributes.normal.array, o * 3);
    for (let i = 0; i < g.attributes.position.count; i++) {
      const t = Math.max(0, Math.min(1, (g.attributes.position.getY(i) - yLo) / (yHi - yLo)));
      const k = dark + (light - dark) * t;
      col[(o + i) * 3] = col[(o + i) * 3 + 1] = col[(o + i) * 3 + 2] = k;
    }
    o += g.attributes.position.count;
  });
  const m = new THREE.BufferGeometry();
  m.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  m.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  m.setAttribute('color', new THREE.BufferAttribute(col, 3));
  m.computeBoundingSphere();
  return m;
}
// broadleaf crown: five overlapping lumps (≈ the old 4.2 m icosahedron's size)
function broadCrownGeo() {
  return _mergeTreeGeo([
    [new THREE.IcosahedronGeometry(3.4, 1), 0, 0, 0],
    [new THREE.IcosahedronGeometry(2.6, 0), 2.1, -0.7, 0.9],
    [new THREE.IcosahedronGeometry(2.7, 0), -1.9, -0.5, -1.2],
    [new THREE.IcosahedronGeometry(2.3, 0), 0.5, 1.7, -0.5],
    [new THREE.IcosahedronGeometry(2.3, 0), -0.7, -1.0, 2.0],
  ], -3.4, 4.0, 0.55, 1.15);
}
// conifer: four uneven tiers, open underneath (nobody sees the bottoms)
function coniferGeo() {
  const tier = (r, h, y, turn) => [new THREE.ConeGeometry(r, h, 7, 1, true).rotateY(turn), Math.sin(turn * 5) * 0.12, y, Math.cos(turn * 3) * 0.12];
  return _mergeTreeGeo([tier(2.7, 3.6, -2.3, 0), tier(2.25, 3.4, -0.6, 0.5), tier(1.7, 3.2, 1.1, 1.1), tier(1.05, 2.8, 2.7, 1.7)], -4.1, 4.0, 0.42, 1.2);
}
// palm: nine arching fronds, each a folded strip that droops at the tip
function umbrellaCrownGeo() {
  const pos = [], nor = [], col = [];
  const tri = (a, b, c, k) => { const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], w = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    let n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]]; const l = Math.hypot(n[0], n[1], n[2]) || 1; if (n[1] < 0) { const q = b; b = c; c = q; n = n.map(x => -x); }
    for (const p of [a, b, c]) { pos.push(p[0], p[1], p[2]); nor.push(n[0] / l, n[1] / l, n[2] / l); col.push(k, k, k); } };
  for (let f = 0; f < 11; f++) {
    const a = f / 11 * Math.PI * 2 + (f % 3) * 0.14, up = 0.55 + (f % 2) * 0.35, L = 3.1 + (f % 4) * 0.35, dx = Math.cos(a), dz = Math.sin(a), px = -dz, pz = dx;
    const at = (s, o, d) => [dx * L * s + px * o, up * Math.sin(s * 2.4) - s * s * (1.5 + (f % 2) * 0.5) - d, dz * L * s + pz * o];
    const W = [0.10, 0.44, 0.40, 0.04], S = [0, 0.36, 0.72, 1];
    for (let i = 0; i < 3; i++) for (const sd of [-1, 1]) { const k = 0.62 + 0.42 * S[i + 1];
      const c0 = at(S[i], 0, 0), c1 = at(S[i + 1], 0, 0), e0 = at(S[i], sd * W[i], 0.16 * W[i] * 3), e1 = at(S[i + 1], sd * W[i + 1], 0.16 * W[i + 1] * 3);
      tri(c0, c1, e0, k); tri(e0, c1, e1, k * 0.9); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  return g;
}

// ------------------------------------------------------------
// Build all scene meshes for a track. Returns group.
// ------------------------------------------------------------
function buildTrackScene(track, scene, themeName) {
  const theme = themeFor(themeName, track.def && track.def.id);
  const grp = new THREE.Group();
  VIS.reset();
  const N = track.n, hw = track.width/2;
  const boff = track.wallOff + 0.8; // visual barrier just beyond the physics wall
  let rnd = 987654;
  const rand = () => { rnd = (rnd*16807)%2147483647; return rnd/2147483647; };
  const H = (k, lat) => track.heightAt(k, lat); // road-surface height helper

  // generic banked/elevated ribbon between lateral offsets o1..o2
  function ribbon(o1, o2, mat, yLift, uvAlong) {
    const v = new Float32Array((N+1)*2*3);
    const uv2 = new Float32Array((N+1)*2*2), trk = new Float32Array((N+1)*2*2);
    const ia = [];
    for (let i=0;i<=N;i++) {
      const k=i%N;
      v[i*6+0]=track.px[k]+track.nx[k]*o1; v[i*6+1]=H(k,o1)+yLift; v[i*6+2]=track.pz[k]+track.nz[k]*o1;
      v[i*6+3]=track.px[k]+track.nx[k]*o2; v[i*6+4]=H(k,o2)+yLift; v[i*6+5]=track.pz[k]+track.nz[k]*o2;
      uv2[i*4+0]=0; uv2[i*4+1]=i*(uvAlong||0.02);
      uv2[i*4+2]=1; uv2[i*4+3]=i*(uvAlong||0.02);
      trk[i*4+0]=trk[i*4+2]=i*track.length/N; trk[i*4+1]=o1; trk[i*4+3]=o2;
      if (i<N){const a=i*2;ia.push(a,a+1,a+2, a+1,a+3,a+2);}
    }
    const gg = new THREE.BufferGeometry();
    gg.setAttribute('trk', new THREE.BufferAttribute(trk,2));
    gg.setAttribute('position', new THREE.BufferAttribute(v,3));
    gg.setAttribute('uv', new THREE.BufferAttribute(uv2,2));
    gg.setIndex(ia);
    upNormals(gg, (N+1)*2);
    const m = new THREE.Mesh(gg, mat);
    m.userData.ground = true; // receives shadow, doesn't cast one
    return m;
  }

  // --- road (banked, elevated, PBR: albedo + normal + roughness) ---
  {
    const maxAniso = (typeof renderer !== 'undefined' && renderer.capabilities)
      ? renderer.capabilities.getMaxAnisotropy() : 8;
    const albedo = asphaltTex(); albedo.anisotropy = maxAniso;
    const nrm = asphaltNormalTex(); nrm.repeat.set(1, 40);
    const rgh = asphaltRoughTex(); rgh.repeat.set(1, 40);
    const roadMat = new THREE.MeshStandardMaterial({
      map: albedo,
      normalMap: nrm,
      normalScale: new THREE.Vector2(0.4, 0.4),
      roughnessMap: rgh,
      roughness: 1.0,
      metalness: 0.0,
      side: THREE.DoubleSide,
    });
    roadMat.envMapIntensity = 0.18; // asphalt barely reflects the sky/env
    // The canvas asphalt averages ~44/255 sRGB = ~2.6% linear reflectance;
    // real asphalt is 5-12%, and after ACES tone mapping 2.6% read as a black
    // void in every view, day and night. Lifting it 6x (linear) lands the
    // average near 15% — mid-grey tarmac with visible grain and a darker
    // rubbered line, and the car now stands out against it.
    roadMat.color.setScalar(ASPHALT_GAIN * 0.8);
    VIS.wet(roadMat, { dark: 0.36, gloss: 0.26, puddle: 0.85, env: [0.35, 0.95], pool: true });
    grp.add(ribbon(hw, -hw, roadMat, 0.05, 0.02));
    // (BUILD 133) photo tarmac when it's there: ~5 m tiles (ribbon v runs
    // 0.02 per sample of ~1.6 m along; u spans the width)
    const vPerM = 0.02 / (track.length / N);
    loadSurface('asphalt', set => applySurface(roadMat, set, track.width / 5, 1 / (5 * vPerM),
      { tint: new THREE.Color(0.078, 0.081, 0.087), bump: 0.55, strength: 0.62 }));
  }

  // --- white edge lines ---
  const lineMat = new THREE.MeshStandardMaterial({
    color: VIS.lin(0xcfcfcc), roughness: 0.62, metalness: 0.0, side: THREE.DoubleSide });
  VIS.wet(lineMat, { dark: 0.72, gloss: 0.2, env: [0.5, 1.1], pool: true });
  grp.add(ribbon(hw-0.35, hw, lineMat, 0.075));
  grp.add(ribbon(-hw, -hw+0.35, lineMat, 0.075));

  // --- synthetic turf strip outside the white lines ---
  const turfMat = new THREE.MeshStandardMaterial({
    color: VIS.lin(theme.turf), roughness: 0.95, metalness: 0.0, side: THREE.DoubleSide });
  VIS.wet(turfMat, { dark: 0.68, gloss: 0.7, env: [0.4, 0.7], pool: true });
  grp.add(ribbon(hw+0.02, hw+1.15, turfMat, 0.045));
  grp.add(ribbon(-hw-1.15, -hw-0.02, turfMat, 0.045));
  if (theme.ground !== 'sand') {
    const vPerM2 = 0.02 / (track.length / N);
    loadSurface('grass', set => applySurface(turfMat, set, 1.15 / 3, 1 / (3 * vPerM2), { bump: 0.9, strength: 0.9 }));
  }

  // --- kerbs (raised sawtooth blocks, merged: 2 draw calls total) ---
  // Painted concrete: a shared wear sheet tinted red or white, plus a
  // roughness map so the rubbered-in inner edge catches the sun.
  const kerbThresh = 0.008;
  const kerbWear = kerbWearTex(), kerbRough = kerbRoughTex();
  const kerbCols = theme.kerb || [0xc42a26, 0xd2d2ce];
  const kerbMatR = new THREE.MeshStandardMaterial({
    color: VIS.lin(kerbCols[0]), map: kerbWear, roughnessMap: kerbRough,
    roughness: 1.0, metalness: 0.0, side: THREE.DoubleSide });
  const kerbMatW = new THREE.MeshStandardMaterial({
    color: VIS.lin(kerbCols[1]), map: kerbWear, roughnessMap: kerbRough,
    roughness: 1.0, metalness: 0.0, side: THREE.DoubleSide });
  [kerbMatR, kerbMatW].forEach(m => VIS.wet(m, { dark: 0.66, gloss: 0.16, puddle: 0.35, env: [0.5, 1.2] }));
  const kerbAcc = { r: {v:[], uv:[], i:[]}, w: {v:[], uv:[], i:[]} };
  const cornerCenters = [];
  const corners = [];
  // which samples already carry a kerb, per side (+1 / -1), so kerbs that
  // meet (an exit kerb running into the next corner's apex kerb) don't double up
  const kerbOcc = { '1': new Uint8Array(N), '-1': new Uint8Array(N) };
  const kerbPit = (k, lat) => {
    if (typeof inPitComplex !== 'function') return false;
    try { return inPitComplex(track, k, lat); } catch (e) { return false; }
  };
  // one run of sawtooth blocks from sample s0 to s1 on `side` (+1 / -1),
  // `w` metres wide, raised `hi` / `lo` on alternate blocks
  const addKerb = (s0, s1, side, w, hi, lo, pitCheck) => {
    const step = 4;
    for (let s = s0; s < s1; s += step) {
      const k = ((s % N) + N) % N, k2 = ((Math.min(s + step, s1) % N) + N) % N;
      if (kerbOcc[side][k]) continue;
      if (pitCheck && (kerbPit(k, side * (hw + w)) || kerbPit(k2, side * (hw + w)))) continue;
      for (let q = s; q < Math.min(s + step, s1); q++) kerbOcc[side][((q % N) + N) % N] = 1;
      const even = Math.floor((s - s0) / step) % 2 === 0;
      const acc = even ? kerbAcc.r : kerbAcc.w;
      // (BUILD 133) a real kerb profile: flush with the road at the white
      // line, rising across its width to a raised outer lip, then a face
      // down to the verge — alternate blocks a touch higher (the ribs)
      const o1 = side*hw, o2 = side*(hw+w);
      const top = (even ? hi : lo) + 0.02;
      const b = acc.v.length / 3;
      acc.v.push(
        track.px[k]+track.nx[k]*o1, H(k,o1)+0.058, track.pz[k]+track.nz[k]*o1,
        track.px[k]+track.nx[k]*o2, H(k,o2)+top, track.pz[k]+track.nz[k]*o2,
        track.px[k2]+track.nx[k2]*o1, H(k2,o1)+0.058, track.pz[k2]+track.nz[k2]*o1,
        track.px[k2]+track.nx[k2]*o2, H(k2,o2)+top, track.pz[k2]+track.nz[k2]*o2,
        track.px[k]+track.nx[k]*o2, H(k,o2)+0.03, track.pz[k]+track.nz[k]*o2,
        track.px[k2]+track.nx[k2]*o2, H(k2,o2)+0.03, track.pz[k2]+track.nz[k2]*o2
      );
      // u runs across the kerb (0 = track edge, where the rubber is),
      // v runs along it, one texture tile per block
      acc.uv.push(0,0, 1,0, 0,1, 1,1, 1,0.08, 1,0.92);
      acc.i.push(b, b+1, b+2, b+1, b+3, b+2,  b+1, b+4, b+3, b+4, b+5, b+3);
    }
  };
  let i = 0;
  while (i < N) {
    if (Math.abs(track.curv[i]) > kerbThresh) {
      let j = i;
      while (j < N && Math.abs(track.curv[j % N]) > kerbThresh*0.6) j++;
      const side = track.curv[i] > 0 ? 1 : -1;
      const segLen = j - i;
      if (segLen > 6) {
        // the apex: where the corner is tightest
        let apex = i, kMax = 0;
        for (let s = i; s < j; s++) { const kk = Math.abs(track.curv[s % N]); if (kk > kMax) { kMax = kk; apex = s; } }
        corners.push({ start: i, end: j, side, apex, kMax });
        cornerCenters.push(Math.floor((i+j)/2) % N);
        addKerb(i, j, side, 1.4, 0.12, 0.08, false);          // the apex kerb, on the inside
      }
      i = j + 1;
    } else i++;
  }
  // BUILD 131: kerbs on the OUTSIDE too. Every corner gets an exit kerb from
  // the apex to past the exit, where the car runs out wide on the way out;
  // tighter corners (R < ~70 m) also get one where you turn in. Kerbs only
  // ever went on the inside, so turning in you saw one, and the outside of the
  // exit — which the physics has always treated as kerb (onKerb, 1.6 m past
  // the white line, either side) — was painted as grass. A touch flatter and
  // narrower than the apex kerb, the way exit kerbs are, and clear of the pit
  // lane's entry and exit roads.
  const segM = track.length / N;
  for (const c of corners) {
    const out = -c.side, len = c.end - c.start;
    const ext = Math.round(Math.min(45, Math.max(12, len * segM * 0.6)) / segM);
    addKerb(c.apex, c.end + ext, out, 1.15, 0.09, 0.06, true);
    if (c.kMax > 0.014) {
      const back = Math.round(Math.min(30, Math.max(10, len * segM * 0.35)) / segM);
      addKerb(c.start - back, c.start + Math.round(len * 0.3), out, 1.15, 0.09, 0.06, true);
    }
  }
  [[kerbAcc.r, kerbMatR], [kerbAcc.w, kerbMatW]].forEach(([acc, mat]) => {
    if (!acc.i.length) return;
    const gg = new THREE.BufferGeometry();
    gg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(acc.v), 3));
    gg.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(acc.uv), 2));
    gg.setIndex(acc.i);
    gg.computeVertexNormals();
    grp.add(new THREE.Mesh(gg, mat));
  });

  // --- rubber on the racing line + braking skid marks (BUILD 133) ---
  // The rubbered line used to be a dark band baked down the middle of the
  // road texture. Rubber is laid where the cars actually drive: a darker,
  // slightly glossier band following the racing line (two wheel tracks), and
  // black streaks in the braking zones of the slower corners.
  {
    const rl = (typeof racelineFor === 'function' ? racelineFor(track) : null) || track._raceLine || null;
    if (rl && rl.length === N) {
      const lineTex = canvasTex(64, 256, (ctx, w, h) => {
        ctx.clearRect(0, 0, w, h);
        for (let y = 0; y < h; y++) {
          const a = 0.75 + Math.random() * 0.25;
          for (const [c0, c1] of [[0.10, 0.42], [0.58, 0.90]]) {
            const g = ctx.createLinearGradient(c0 * w, 0, c1 * w, 0);
            g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(0.3, 'rgba(0,0,0,' + (0.5 * a).toFixed(3) + ')');
            g.addColorStop(0.7, 'rgba(0,0,0,' + (0.5 * a).toFixed(3) + ')'); g.addColorStop(1, 'rgba(0,0,0,0)');
            ctx.fillStyle = g; ctx.fillRect(c0 * w, y, (c1 - c0) * w, 1);
          }
          // the gap between the wheel tracks carries some too
          ctx.fillStyle = 'rgba(0,0,0,' + (0.14 * a).toFixed(3) + ')'; ctx.fillRect(0.42 * w, y, 0.16 * w, 1);
        }
      });
      lineTex.encoding = THREE.LinearEncoding;
      const lineMat = new THREE.MeshStandardMaterial({ color: VIS.lin(0x15161a), alphaMap: lineTex, transparent: true, opacity: 0.85,
        roughness: 0.72, metalness: 0, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
      VIS.wet(lineMat, { dark: 0.8, gloss: 0.2, env: [0.45, 1.2] }); VIS.drown(lineMat, 0.35);
      const v = [], uv = [], ix = [], HW2 = 1.35, lim = hw - 0.3;
      for (let i = 0; i <= N; i++) {
        const k = i % N, o = Math.max(-lim + HW2, Math.min(lim - HW2, rl[k]));
        for (const oo of [o - HW2, o + HW2]) v.push(track.px[k] + track.nx[k] * oo, H(k, oo) + 0.052, track.pz[k] + track.nz[k] * oo);
        uv.push(0, i * 0.03, 1, i * 0.03);
        if (i < N) { const a = i * 2; ix.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
      }
      const gg = new THREE.BufferGeometry();
      gg.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
      gg.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      gg.setIndex(ix); upNormals(gg, (N + 1) * 2);
      const m = new THREE.Mesh(gg, lineMat); m.userData.ground = true; m.renderOrder = 1;
      grp.add(m);
      // skid marks: braking into the slower corners (radius under ~60 m)
      const skidTex = canvasTex(16, 128, (ctx, w, h) => {
        for (let y = 0; y < h; y++) {
          const t = y / h, a = Math.sin(t * Math.PI) * (0.55 + Math.random() * 0.45);
          ctx.fillStyle = 'rgba(0,0,0,' + a.toFixed(3) + ')'; ctx.fillRect(2, y, w - 4, 1);
        }
      });
      skidTex.encoding = THREE.LinearEncoding;
      const skidMat = new THREE.MeshStandardMaterial({ color: VIS.lin(0x0b0b0d), alphaMap: skidTex, transparent: true, opacity: 0.8,
        roughness: 0.8, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 });
      VIS.drown(skidMat, 0.25);
      const sv = [], suv = [], six = [], segM = track.length / N;
      corners.forEach(c => {
        if (!(c.kMax > 0.016)) return;
        const zone = Math.round(140 / segM), nMarks = 3 + Math.floor(rand() * 4);
        for (let q = 0; q < nMarks; q++) {
          const len = Math.round((14 + rand() * 40) / segM);
          const s0 = c.start - zone + Math.floor(rand() * (zone - len * 0.5));
          const jit = (rand() - 0.5) * 1.4;
          for (const wheel of [-0.8, 0.8]) {
            const base = sv.length / 3;
            for (let j = 0; j <= len; j++) {
              const k = ((s0 + j) % N + N) % N, o = Math.max(-lim, Math.min(lim, rl[k] + jit + wheel));
              for (const oo of [o - 0.16, o + 0.16]) sv.push(track.px[k] + track.nx[k] * oo, H(k, oo) + 0.054, track.pz[k] + track.nz[k] * oo);
              suv.push(0, j / len, 1, j / len);
              if (j < len) { const a = base + j * 2; six.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
            }
          }
        }
      });
      if (six.length) {
        const sg = new THREE.BufferGeometry();
        sg.setAttribute('position', new THREE.Float32BufferAttribute(sv, 3));
        sg.setAttribute('uv', new THREE.Float32BufferAttribute(suv, 2));
        sg.setIndex(six); upNormals(sg, sv.length / 3);
        const sm = new THREE.Mesh(sg, skidMat); sm.userData.ground = true; sm.renderOrder = 2;
        grp.add(sm);
      }
    }
  }

  // --- run-off outside significant corners (BUILD 118: each track's own) ---
  // 'gravel' = a trap from just past the verge; 'tarmac' = a paved apron;
  // 'mixed' = paved first, gravel beyond. 'paint' lays a coloured strip (or
  // alternating blocks of two colours) over the first metres past the kerb,
  // like Suzuka's green or the red and blue at COTA. Each surface is merged
  // into one mesh for the whole lap, and never reaches through a barrier or
  // into the pit complex.
  {
    const style = theme.runoff || (theme.buildings ? 'none' : 'gravel');
    const lim = boff - 0.35;
    const P0 = hw + 1.18;
    const paints = theme.paint == null ? null : (Array.isArray(theme.paint) ? theme.paint : [theme.paint]);
    const PW = paints ? Math.min(2.4, Math.max(0, lim - P0)) : 0;
    const bands = [];     // [material, o1, o2, lift, paintIdx]
    const gravelMat = new THREE.MeshStandardMaterial({
      color: VIS.lin(theme.gravel != null ? theme.gravel : (theme.ground === 'sand' ? 0x94805a : 0xc2ad7e)),
      map: gravelTex(), roughness: 1.0, metalness: 0.0, side: THREE.DoubleSide });
    // (BUILD 133) photo gravel, tinted to the circuit's own (UVs: 4 m tiles)
    {
      loadSurface('gravel', set => applySurface(gravelMat, set, 1, 1, { bump: 1.2, strength: 1.0 }));
    }
    const apronMat = new THREE.MeshStandardMaterial({
      map: apronTex(), roughness: 0.95, metalness: 0.0, side: THREE.DoubleSide });
    apronMat.color.setScalar(ASPHALT_GAIN * 1.1);   // unrubbered: a shade lighter than the line
    apronMat.color.multiplyScalar(0.8);
    VIS.wet(apronMat, { dark: 0.45, gloss: 0.28, puddle: 0.8, env: [0.35, 1.15] });
    VIS.wet(gravelMat, { dark: 0.6, gloss: 0.7, env: [0.3, 0.5] });
    const g0 = P0 + PW;
    if (style !== 'none') {
      if (paints && PW > 0.3) paints.forEach((c, pi) => bands.push([new THREE.MeshStandardMaterial({
        color: VIS.lin(c), roughness: 0.75, metalness: 0.0, side: THREE.DoubleSide }), P0, P0 + PW, 0.05, pi, paints.length]));
      if (style === 'gravel') bands.push([gravelMat, g0, Math.min(hw + 7.5, lim), 0.04]);
      else if (style === 'tarmac') bands.push([apronMat, g0, Math.min(hw + 8.4, lim), 0.045]);
      else if (style === 'mixed') {
        const mid = Math.min(hw + 4.2, lim);
        bands.push([apronMat, g0, mid, 0.045]);
        bands.push([gravelMat, mid, Math.min(hw + 8.0, lim), 0.04]);
      }
    }
    const pitSide = (k, lat) => {
      if (typeof inPitComplex !== 'function') return false;
      try { return inPitComplex(track, k, lat); } catch (e) { return false; }
    };
    bands.forEach(([mat, o1, o2, lift, pi, np]) => {
      if (o2 - o1 < 0.25) return;
      const V = [], UV = [], I = [];
      const a = (side) => -side * o1, b = (side) => -side * o2;
      corners.forEach(({start, end, side}) => {
        if (end - start < 12) return;
        const oa = a(side), ob = b(side);
        for (let s = start - 3; s < end + 8; s += 3) {
          // two-colour paint: alternating blocks, one 3-sample quad each
          if (np > 1 && (Math.floor((s - start + 3) / 3) % np) !== pi) continue;
          const k = ((s % N) + N) % N, k2 = ((s + 3) % N + N) % N;
          if (pitSide(k, ob) || pitSide(k2, ob)) continue;
          const vi = V.length / 3;
          for (const kk of [k, k2]) {
            V.push(track.px[kk]+track.nx[kk]*oa, H(kk,oa)+lift, track.pz[kk]+track.nz[kk]*oa,
                   track.px[kk]+track.nx[kk]*ob, H(kk,ob)+lift-0.01, track.pz[kk]+track.nz[kk]*ob);
            const along = track.dist[kk] / 4;
            UV.push(o1 / 4, along, o2 / 4, along);
          }
          I.push(vi, vi+1, vi+2, vi+1, vi+3, vi+2);
        }
      });
      if (!I.length) return;
      const gg = new THREE.BufferGeometry();
      gg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(V), 3));
      gg.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(UV), 2));
      gg.setIndex(I);
      upNormals(gg, V.length / 3);
      const m = new THREE.Mesh(gg, mat);
      m.userData.ground = true;
      grp.add(m);
    });
  }

  // --- skid marks into braking zones ---
  {
    const skidMat = new THREE.MeshBasicMaterial({ color: VIS.lin(0x0c0c10), transparent: true, opacity: 0.17, side: THREE.DoubleSide });
    VIS.drown(skidMat, 0.2);
    const sampleM = track.length / N;
    corners.forEach(({start, side}, ci) => {
      if (ci % 2) return;
      const from = ((start - Math.round(55 / sampleM)) % N + N) % N;
      const len = Math.round(65 / sampleM);
      [-0.9, 0.9].forEach(lat0 => {
        const verts2 = [], idx2 = [];
        let vi = 0;
        for (let s=0; s<=len; s+=2) {
          const k = (from + s) % N;
          const drift = (s/len) * side * 1.6;
          const o1 = lat0 + drift - 0.13, o2 = lat0 + drift + 0.13;
          verts2.push(
            track.px[k]+track.nx[k]*o1, H(k,o1)+0.065, track.pz[k]+track.nz[k]*o1,
            track.px[k]+track.nx[k]*o2, H(k,o2)+0.065, track.pz[k]+track.nz[k]*o2
          );
          if (vi>0){ const a=(vi-1)*2; idx2.push(a,a+1,a+2, a+1,a+3,a+2); }
          vi++;
        }
        const gg = new THREE.BufferGeometry();
        gg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(verts2),3));
        gg.setIndex(idx2);
        upNormals(gg, vi*2);
        grp.add(new THREE.Mesh(gg, skidMat));
      });
    });
  }

  // --- brake marker boards: 150 / 100 / 50 m before EVERY braking corner ---
  // Real circuits carry white-on-blue distance boards on the outside of the
  // corner. Only proper braking corners get them — long open sweepers that are
  // taken flat have none, same as the real thing.
  {
    const mkTex = { 150: boardTex('150', '#0a2a6b', '#fff'),
                    100: boardTex('100', '#0a2a6b', '#fff'),
                     50: boardTex('50',  '#0a2a6b', '#fff') };
    const postMat = new THREE.MeshStandardMaterial({ color: VIS.lin(0x3c4350), roughness: 0.55, metalness: 0.25 });
    const sampleM = track.length / N;
    corners.forEach(({start, end, side}) => {
      // peak curvature through the corner decides whether it needs braking
      let peak = 0;
      for (let s = start; s < end; s++) peak = Math.max(peak, Math.abs(track.curv[s % N]));
      if (peak < 0.011) return; // fast kink — no boards
      [150, 100, 50].forEach(m => {
        const k = ((start - Math.round(m / sampleM)) % N + N) % N;
        const p = track.posAt(k, -side*(boff - 0.9));
        const y0 = track.py[k];
        const post = new THREE.Mesh(new THREE.BoxGeometry(0.12, 1.6, 0.12), postMat);
        post.position.set(p.x, y0+0.8, p.z);
        grp.add(post);
        const bd = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.9, 0.08),
          new THREE.MeshBasicMaterial({ map: mkTex[m] }));
        bd.position.set(p.x, y0+2.0, p.z);
        bd.rotation.y = Math.atan2(track.tx[k], track.tz[k]);
        grp.add(bd);
      });
    });
  }

  // --- DRS detection / activation signage ---
  // A painted line across the road plus a gantry board on both sides, so the
  // detection point is something you can actually aim for on the lap.
  if (track.drsZones && track.drsZones.length) {
    const lineMatY = new THREE.MeshBasicMaterial({ color: VIS.lin(0xffd12e) });
    const lineMatG = new THREE.MeshBasicMaterial({ color: VIS.lin(0x2ecc71) });
    const postMat  = new THREE.MeshStandardMaterial({ color: VIS.lin(0x3c4350), roughness: 0.55, metalness: 0.25 });
    const texDet = boardTex('DRS DETECTION', '#141414', '#ffd12e');
    const texAct = boardTex('DRS', '#0a2a0a', '#2ecc71');
    const texEnd = boardTex('DRS END', '#141414', '#9fb0cc');
    const mark = (k, mat, tex, width) => {
      const ang = Math.atan2(track.tx[k], track.tz[k]);
      // road line
      const ln = new THREE.Mesh(new THREE.PlaneGeometry(track.width, 0.55), mat);
      ln.rotation.order = 'YXZ';   // same convention as the start/finish squares
      ln.rotation.y = ang;
      ln.rotation.x = -Math.PI/2;
      const c = track.posAt(k, 0);
      ln.position.set(c.x, H(k, 0) + 0.035, c.z);
      grp.add(ln);
      // boards either side
      [1, -1].forEach(sd => {
        const p = track.posAt(k, sd*(boff - 0.8));
        const y0 = track.py[k];
        const post = new THREE.Mesh(new THREE.BoxGeometry(0.14, 2.2, 0.14), postMat);
        post.position.set(p.x, y0+1.1, p.z);
        grp.add(post);
        const bd = new THREE.Mesh(new THREE.BoxGeometry(width, 0.85, 0.08),
          new THREE.MeshBasicMaterial({ map: tex }));
        bd.position.set(p.x, y0+2.7, p.z);
        bd.rotation.y = ang;
        grp.add(bd);
      });
    };
    track.drsZones.forEach(z => {
      mark(z.detIdx, lineMatY, texDet, 5.2);
      mark(z.startIdx, lineMatG, texAct, 2.6);
      mark(z.endIdx, lineMatY, texEnd, 3.4);
    });
  }

  // --- start/finish checkers ---
  {
    const sq = 1.2;
    const cols = Math.floor(track.width / sq);
    const ang = Math.atan2(track.tx[2], track.tz[2]);
    for (let r=0;r<2;r++) {
      for (let c=0;c<cols;c++) {
        if ((r+c)%2) continue;
        const lat = -hw + c*sq + sq/2;
        const p = track.posAt(2 + r*2, lat);
        const m = new THREE.Mesh(new THREE.PlaneGeometry(sq, sq),
          new THREE.MeshBasicMaterial({ color: 0xffffff }));
        m.rotation.order = 'YXZ';
        m.rotation.y = ang;
        m.rotation.x = -Math.PI/2;
        m.position.set(p.x, H(2+r*2, lat)+0.11, p.z);
        grp.add(m);
      }
    }
  }

  // --- bounds ---
  let minX=1e9,maxX=-1e9,minZ=1e9,maxZ=-1e9;
  for (let k=0;k<N;k++){
    minX=Math.min(minX,track.px[k]); maxX=Math.max(maxX,track.px[k]);
    minZ=Math.min(minZ,track.pz[k]); maxZ=Math.max(maxZ,track.pz[k]);
  }
  const cx=(minX+maxX)/2, cz=(minZ+maxZ)/2;
  const span=Math.max(maxX-minX,maxZ-minZ)+1200;

  // --- per-circuit scenery (scenery.js): water mask first — the terrain needs it ---
  if (typeof prepareScenery === 'function') prepareScenery(track, theme);

  // --- terrain height query (blends toward track elevation near the circuit) ---
  function terrainY(x, z) {
    // Take the LOWEST nearby road elevation, not just the nearest sample's.
    // Where a circuit doubles back on itself — Monaco is full of it — a patch
    // of ground can sit between two road sections at different heights. Using
    // the nearest sample meant the terrain took the HIGHER of the two and then
    // punched up through the lower road. The search radius is deliberately
    // small: at 70 m it also dragged the ground far below the road on any
    // gradient, which on Monaco's 20 m of elevation opened gaps up to 10 m
    // deep beside the track that you could see straight through.
    let bd = Infinity, bi = 0, loY = Infinity;
    for (let q=0;q<N;q+=6){
      const dx=track.px[q]-x, dz=track.pz[q]-z;
      const dd=dx*dx+dz*dz;
      if (dd<bd){bd=dd;bi=q;}
      if (dd < 625 && track.py[q] < loY) loY = track.py[q];    // within 25 m
    }
    const d = Math.sqrt(bd);
    const base = Math.min(track.py[bi], isFinite(loY) ? loY : track.py[bi]);
    // 0.55 m is the smallest clearance that keeps the ground out of the road
    // on every circuit (measured); any less and Austria, Belgium and Brazil
    // start punching through again. Keeping it tight matters because the car
    // has to sit on this when it runs wide.
    const CLEAR = 0.55;
    // water (Monaco harbour, Marina Bay): drop the ground under the sea level
    // plane, keeping a margin of land along the road
    if (track._water && d > hw + 14 && track._water(x, z)) return track._seaY - 6;
    if (d < 55) return base - CLEAR;
    let t01 = Math.min(1, (d-55)/180);
    t01 = t01*t01*(3-2*t01); // smoothstep
    const rolling = 3.5*Math.sin(x*0.004)*Math.cos(z*0.0047) + 1.5*Math.sin(x*0.011+z*0.009);
    return (base-CLEAR)*(1-t01) + rolling*t01;
  }

  // --- terrain mesh (sculpted ground, no more flatland) ---
  {
    const RES = 150; // fine enough that hilly tracks don't clip the road
    const verts2 = new Float32Array((RES+1)*(RES+1)*3);
    const uv2 = new Float32Array((RES+1)*(RES+1)*2);
    const idx2 = [];
    for (let gy=0; gy<=RES; gy++) {
      for (let gx=0; gx<=RES; gx++) {
        const vi = gy*(RES+1)+gx;
        const x = cx - span/2 + gx/RES*span;
        const z = cz - span/2 + gy/RES*span;
        verts2[vi*3+0]=x;
        verts2[vi*3+1]=terrainY(x,z);
        verts2[vi*3+2]=z;
        uv2[vi*2+0]=gx/RES*40;
        uv2[vi*2+1]=gy/RES*40;
        if (gx<RES && gy<RES) {
          const a=vi, b=vi+1, c=vi+RES+1, dd=vi+RES+2;
          idx2.push(a,c,b, b,c,dd);
        }
      }
    }
    const gg = new THREE.BufferGeometry();
    gg.setAttribute('position', new THREE.BufferAttribute(verts2,3));
    gg.setAttribute('uv', new THREE.BufferAttribute(uv2,2));
    gg.setIndex(idx2);
    gg.computeVertexNormals();
    const tx = groundTex(theme);
    tx.repeat.set(1,1);
    const groundMat = new THREE.MeshStandardMaterial({
      map: tx, roughness: 0.98, metalness: 0.0,
      polygonOffset: true, polygonOffsetFactor: 4, polygonOffsetUnits: 4 });
    VIS.wet(groundMat, { dark: 0.66, gloss: 0.75, env: [0.35, 0.6] });
    const ground = new THREE.Mesh(gg, groundMat);
    ground.userData.ground = true;
    grp.add(ground);
    // (BUILD 133) real grass blades over the mown stripes, close up: the
    // terrain's UVs run 0..40 over the whole span, so ~4 m tiles = span/160
    if (theme.ground !== 'sand') loadSurface('grass', set => {
      const d = set.map.clone(); d.needsUpdate = true; d.wrapS = d.wrapT = THREE.RepeatWrapping;
      d.userData = { mean: set.map.userData && set.map.userData.mean };
      addDetailMap(groundMat, d, span / 40 / 4, 0.75, 180);
    });
  }

  // the car needs this to sit on the ground when it runs off the road
  track.terrainY = terrainY;

  // headroom check for barrier faces over a lower section of track
  const _uGrid = new Map(), _UC = 20;
  for (let q = 0; q < N; q += 2) { const k2 = Math.floor(track.px[q] / _UC) + ',' + Math.floor(track.pz[q] / _UC); let a = _uGrid.get(k2); if (!a) _uGrid.set(k2, a = []); a.push(q); }
  function underClear(x, z, by) {
    let lim = -Infinity; const gx = Math.floor(x / _UC), gz = Math.floor(z / _UC);
    for (let ox = -1; ox <= 1; ox++) for (let oz = -1; oz <= 1; oz++) {
      const a = _uGrid.get((gx + ox) + ',' + (gz + oz)); if (!a) continue;
      for (const q of a) {
        if (track.py[q] > by - 2) continue;                       // only roads well below
        if (Math.hypot(track.px[q] - x, track.pz[q] - z) > hw + 2) continue;
        lim = Math.max(lim, track.py[q] + 4.5 - by);
      }
    }
    return lim;
  }
  // --- bridges: a concrete deck under the upper road where two sections cross ---
  if (track.crossings) {
    const deckM = new THREE.MeshStandardMaterial({ color: VIS.lin(theme.night ? 0x3b3f4a : 0x9a9a94), roughness: 0.85 });
    for (const c of track.crossings) {
      const k = c.over, ang = Math.atan2(track.tx[k], track.tz[k]);
      const deckW = (track.wallOff + 0.8) * 2 + 1, deckL = 34;
      const d = new THREE.Mesh(new THREE.BoxGeometry(deckW, 1.6, deckL), deckM);
      d.position.set(track.px[k], track.py[k] - 0.9, track.pz[k]); d.rotation.y = ang;
      d.userData.caster = true; grp.add(d);
    }
  }

  // --- skirt under the road edge ---
  // The road is a ribbon floating above a separately generated ground mesh, so
  // wherever the two diverge there is an open gap you can see under. Rather
  // than trying to make the terrain follow the road exactly — impossible on a
  // 150x150 grid — close the gap with a vertical apron dropped from the verge
  // down past the ground on both sides.
  {
    const skirtM = new THREE.MeshStandardMaterial({
      color: VIS.lin(theme.night ? 0x1b1d24 : 0x3f4048), roughness: 0.95, metalness: 0.0,
      side: THREE.DoubleSide });
    [1, -1].forEach(side => {
      const off = side * (hw + 1.15);
      const v = new Float32Array((N+1)*2*3), uv = new Float32Array((N+1)*2*2), ia = [];
      for (let i2 = 0; i2 <= N; i2++) {
        const k = i2 % N;
        const p = track.posAt(k, off);
        const top = H(k, off) + 0.04;
        let ground = terrainY(p.x, p.z) - 1.5;     // always finish below the dirt
        if (underClear) { const uc = underClear(p.x, p.z, top); if (uc > ground - top) ground = top + uc; }
        v[i2*6+0]=p.x; v[i2*6+1]=top;    v[i2*6+2]=p.z;
        v[i2*6+3]=p.x; v[i2*6+4]=ground; v[i2*6+5]=p.z;
        uv[i2*4+0]=0; uv[i2*4+1]=i2*0.05; uv[i2*4+2]=1; uv[i2*4+3]=i2*0.05;
        if (i2 < N) { const b = i2*2; ia.push(b,b+1,b+2, b+1,b+3,b+2); }
      }
      const gg = new THREE.BufferGeometry();
      gg.setAttribute('position', new THREE.BufferAttribute(v,3));
      gg.setAttribute('uv', new THREE.BufferAttribute(uv,2));
      gg.setIndex(ia); gg.computeVertexNormals();
      const m = new THREE.Mesh(gg, skirtM);
      m.userData.ground = true;      // receives shadow, doesn't cast
      grp.add(m);
    });
  }

  // --- barriers (striped) + catch fencing, following elevation ---
  const bTex = barrierTex(theme);
  function wallStrip(off, y1, y2, mat, uvScale, offFn) {
    const v = new Float32Array((N+1)*2*3);
    const uv2 = new Float32Array((N+1)*2*2);
    const ia=[];
    const offs = [];
    for (let i2=0;i2<=N;i2++) offs.push(offFn ? offFn(i2%N) : off);
    for (let i2=0;i2<=N;i2++){
      const k=i2%N;
      const o = offs[i2] == null ? off : offs[i2];
      const bx=track.px[k]+track.nx[k]*o, bz=track.pz[k]+track.nz[k]*o;
      const by=track.py[k];
      // never hang down into another road passing underneath (Suzuka's
      // crossover): keep 4.5 m of headroom over it
      const yb = (y1 < 0 && underClear) ? Math.max(y1, underClear(bx, bz, by)) : y1;
      v[i2*6+0]=bx; v[i2*6+1]=by+yb; v[i2*6+2]=bz;
      v[i2*6+3]=bx; v[i2*6+4]=by+y2; v[i2*6+5]=bz;
      uv2[i2*4+0]=i2*uvScale; uv2[i2*4+1]=0;
      uv2[i2*4+2]=i2*uvScale; uv2[i2*4+3]=1;
      if(i2<N && offs[i2] != null && offs[i2+1] != null){const a=i2*2;ia.push(a,a+1,a+2, a+1,a+3,a+2);}
    }
    const gg=new THREE.BufferGeometry();
    gg.setAttribute('position', new THREE.BufferAttribute(v,3));
    gg.setAttribute('uv', new THREE.BufferAttribute(uv2,2));
    gg.setIndex(ia); gg.computeVertexNormals();
    return new THREE.Mesh(gg, mat);
  }
  const barrierMat = new THREE.MeshStandardMaterial({ map: bTex, side: THREE.DoubleSide, roughness: theme.barrier === 'armco' ? 0.45 : 0.75, metalness: theme.barrier === 'armco' ? 0.25 : 0 });
  VIS.wet(barrierMat, { dark: 0.8, gloss: 0.3, env: [0.6, 1.0] });
  // the barrier walls are the one piece of scenery whose shadow lands on the
  // racing line, so they're the only tagged casters
  // barrier faces run from 6 m below the road down into the ground, so there
  // is never a gap beneath them to see other parts of the circuit through
  // pit side: the barrier steps out around the pit lane, and the garages
  // themselves form the wall along the boxes (BUILD 137: on whichever side
  // the lane is — and both, where an exit road crosses under the track)
  const pitBarR = k => pitSideBarrierOff(track, k, boff, 1);
  const pitBar = k => pitSideBarrierOff(track, k, boff, -1);
  const wallA = wallStrip(boff, -6, 1.1, barrierMat, 0.35, pitBarR);
  const wallB = wallStrip(-boff, -6, 1.1, barrierMat, 0.35, pitBar);
  wallA.userData.caster = true; wallB.userData.caster = true;
  grp.add(wallA); grp.add(wallB);
  const fenceTex = canvasTex(64, 64, (ctx,w,h) => {
    ctx.clearRect(0,0,w,h);
    ctx.strokeStyle = 'rgba(120,126,136,0.62)';
    ctx.lineWidth = 1.4;
    for (let x=0;x<=w;x+=10) { ctx.beginPath(); ctx.moveTo(x,0); ctx.lineTo(x,h); ctx.stroke(); }
    for (let y=0;y<=h;y+=10) { ctx.beginPath(); ctx.moveTo(0,y); ctx.lineTo(w,y); ctx.stroke(); }
  });
  const fenceMat = new THREE.MeshBasicMaterial({ map: fenceTex, transparent: true, side: THREE.DoubleSide, depthWrite: false });
  grp.add(wallStrip(boff, 1.1, 3.4, fenceMat, 0.5, pitBarR));
  grp.add(wallStrip(-boff, 1.1, 3.4, fenceMat, 0.5, pitBar));

  {
    const every = Math.max(1, Math.round(N * (window.OUTLAP_LOWQ ? 9 : 5) / track.length)), at = [];
    for (let k = 0; k < N; k += every) for (const [fn, sd] of [[pitBarR, 1], [pitBar, -1]]) {
      const o = fn(k); if (o == null) continue;
      const lean = sd * 0.05; at.push([track.px[k] + track.nx[k] * (o + sd * 0.06), track.py[k] + 2.25, track.pz[k] + track.nz[k] * (o + sd * 0.06), Math.atan2(track.tx[k], track.tz[k]), lean]);
    }
    const posts = new THREE.InstancedMesh(new THREE.BoxGeometry(0.09, 2.5, 0.09), new THREE.MeshStandardMaterial({ color: VIS.lin(theme.night ? 0x4c525c : 0x7c828b), roughness: 0.5, metalness: 0.5 }), at.length);
    const mp = new THREE.Matrix4();
    at.forEach((a, i) => { mp.makeRotationY(a[3]); mp.setPosition(a[0], a[1], a[2]); posts.setMatrixAt(i, mp); });
    grp.add(posts);
  }

  // --- sky dome ---
  {
    const dome = new THREE.Mesh(
      new THREE.SphereGeometry(2600, 20, 14),
      VIS.sky(new THREE.MeshBasicMaterial({ map: skyTex(theme), side: THREE.BackSide, fog: false })));
    dome.position.set(cx, 0, cz); dome.renderOrder = -10; dome.frustumCulled = false;
    dome.userData.still = true; grp.userData.dome = dome;                // (main.js keeps it centred on the camera)
    grp.add(dome);
  }

  function clearOfTrack(x, z, r) {
    for (let q=0;q<N;q+=6){
      const dx=track.px[q]-x, dz=track.pz[q]-z;
      if (dx*dx+dz*dz < r*r) return false;
    }
    return true;
  }

  // --- ad boards along straights ---
  // BUILD 135: designed panels (gradient, stripe, a plain mark) printed on the
  // face toward the road only; the back and edges are plain dark. The game's
  // name, the Grand Prix, and made-up brands.
  const BOARDS = [
    ['OUTLAP', '#101218', '#ffffff', '#e10600', 'tri'],
    [track.def.gp.toUpperCase(), '#0a1a3a', '#ffffff', '#ffd12e', 'disc'],
    ['GRAND PRIX', '#c40500', '#ffffff', '#ffffff', 'diamond'],
    ['APEX FUEL', '#0d4d2a', '#ffd12e', '#ffd12e', 'disc'],
    ['VELOCITA', '#1a1d24', '#4ad1ff', '#4ad1ff', 'tri'],
    ['TURBO+', '#3a0d4d', '#ff7ad1', '#ff7ad1', 'diamond'],
    ['NORTHLINE', '#f2f2f2', '#14161c', '#1e5bff', 'disc'],
    ['KORVA TIME', '#121212', '#e8c46a', '#e8c46a', 'diamond'],
  ];
  const boardTexs = BOARDS.map(b => bannerTex(b[0], b[1], b[2], b[3], b[4]));
  const boardBack = new THREE.MeshStandardMaterial({ color: VIS.lin(0x1a1c22), roughness: 0.8 });
  {
    const boardFace = boardTexs.map(t => new THREE.MeshBasicMaterial({ map: t }));
    let bi = 0;
    const stepB = Math.floor(N / (track.length/170));
    for (let k=0;k<N;k+=stepB) {
      if (Math.abs(track.curv[k]) > 0.004) continue;
      const side = (bi%2===0) ? 1 : -1;
      const off = side*(boff - 0.6);
      if (inPitComplex(track, k, off)) { bi++; continue; }
      const p = track.posAt(k, off);
      const face = boardFace[bi % boardFace.length];
      const board = new THREE.Mesh(new THREE.BoxGeometry(13, 1.3, 0.25),
        [boardBack, boardBack, boardBack, boardBack, face, face]);
      board.position.set(p.x, track.py[k]+1.7, p.z);
      // long axis along the track, printed face toward the road
      board.rotation.y = Math.atan2(track.tx[k], track.tz[k]) - Math.PI/2 + (side > 0 ? Math.PI : 0);
      grp.add(board);
      bi++;
    }
  }

  // --- marshal posts (BUILD 135) ---
  // Orange cabins behind the barrier every ~550 m, alternating sides, the way
  // real circuits are dotted with them. Two instanced meshes for the whole lap.
  {
    const posts = [];
    const stepM = Math.max(1, Math.round(N * 550 / track.length));
    for (let k = Math.floor(stepM / 2), i = 0; k < N; k += stepM, i++) {
      const side = i % 2 ? 1 : -1, off = side * (boff + 3.2);
      if (inPitComplex(track, k, off)) continue;
      const p = track.posAt(k, off);
      if (!clearOfTrack(p.x, p.z, boff + 1.5)) continue;
      posts.push([p.x, terrainY(p.x, p.z), p.z, Math.atan2(track.tx[k], track.tz[k]), track.dist[k]]);
    }
    if (posts.length) {
      const cab = new THREE.InstancedMesh(new THREE.BoxGeometry(2.2, 2.3, 2.0),
        new THREE.MeshStandardMaterial({ color: new THREE.Color(0xff7a1a).convertSRGBToLinear(), roughness: 0.6 }), posts.length);
      const top = new THREE.InstancedMesh(new THREE.BoxGeometry(2.6, 0.25, 2.4),
        new THREE.MeshStandardMaterial({ color: new THREE.Color(0xf2f2f2).convertSRGBToLinear(), roughness: 0.5 }), posts.length);
      const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), one = new THREE.Vector3(1, 1, 1);
      posts.forEach((pp, i) => {
        q.setFromAxisAngle(up, pp[3]);
        m4.compose(new THREE.Vector3(pp[0], pp[1] + 1.15, pp[2]), q, one); cab.setMatrixAt(i, m4);
        m4.compose(new THREE.Vector3(pp[0], pp[1] + 2.42, pp[2]), q, one); top.setMatrixAt(i, m4);
      });
      grp.add(cab); grp.add(top);
      // a light panel on each post, facing the cars: dark on green, yellow under a yellow, SC, VSC, red (main.js)
      const pan = new THREE.InstancedMesh(new THREE.BoxGeometry(1.5, 1.0, 0.12), new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false }), posts.length), dark = new THREE.Color(0x07080a);
      posts.forEach((pp, i) => { q.setFromAxisAngle(up, pp[3]); m4.compose(new THREE.Vector3(pp[0] - Math.sin(pp[3]) * 1.3, pp[1] + 3.2, pp[2] - Math.cos(pp[3]) * 1.3), q, one); pan.setMatrixAt(i, m4); pan.setColorAt(i, dark); });
      pan.frustumCulled = false; pan.userData.dist = posts.map(pp => pp[4]); grp.userData.panels = pan; grp.add(pan);
    }
  }

  // --- overhead banner bridge (BUILD 135) ---
  // A footbridge across the longest straight away from the start line, carrying
  // banners on both faces — one of the things that makes a circuit read as an
  // F1 venue from the cockpit.
  {
    let bestK = -1, bestRun = 0;
    const win = Math.max(4, Math.round(N * 90 / track.length));
    for (let k = 0; k < N; k += 2) {
      const d = track.dist[k];
      if (d < 450 || d > track.length - 450) continue;                       // not on the start straight
      let ok = true;
      for (let j = -win; j <= win && ok; j += 2) if (Math.abs(track.curv[(k + j + N) % N]) > 0.0025) ok = false;
      if (!ok || inPitComplex(track, k, boff + 1) || inPitComplex(track, k, -boff - 1)) continue;
      let run = 0; for (let j = 0; j < N && Math.abs(track.curv[(k + j) % N]) < 0.0025; j += 2) run++;
      for (let j = 0; j < N && Math.abs(track.curv[(k - j + N) % N]) < 0.0025; j += 2) run++;
      if (run > bestRun) { bestRun = run; bestK = k; }
    }
    const towersClear = k => [1, -1].every(sd => { const q = track.posAt(k, sd * (boff + 1)); return clearOfTrack(q.x, q.z, hw + 1.5); });
    if (bestK >= 0 && towersClear(bestK)) {
      const k = bestK, p = track.posAt(k, 0), y0 = track.py[k], hdg = Math.atan2(track.tx[k], track.tz[k]);
      const span = (boff + 1.0) * 2, H = 7.2;                                // towers stand behind the barriers
      const br = new THREE.Group();
      const steel = new THREE.MeshStandardMaterial({ color: VIS.lin(0x30343c), roughness: 0.5, metalness: 0.6 });
      for (const sx of [-1, 1]) {
        const tw = new THREE.Mesh(new THREE.BoxGeometry(1.0, H + 1.6, 1.0), steel);
        tw.position.set(sx * span / 2, (H + 1.6) / 2 - 1, 0); br.add(tw);
      }
      const fA = new THREE.MeshBasicMaterial({ map: boardTexs[1] }), fB = new THREE.MeshBasicMaterial({ map: boardTexs[0] });
      // (-z faces the cars coming down the straight: the Grand Prix name)
      const deck = new THREE.Mesh(new THREE.BoxGeometry(span + 1.2, 2.0, 2.4), [steel, steel, steel, steel, fB, fA]);
      deck.position.set(0, H, 0); br.add(deck);
      const rail = new THREE.Mesh(new THREE.BoxGeometry(span + 1.2, 0.12, 2.4), steel);
      rail.position.set(0, H + 1.9, 0); br.add(rail);
      br.position.set(p.x, y0, p.z); br.rotation.y = hdg;                    // local x across the track (as the start gantry)
      grp.add(br);
    }
  }

  // --- grandstands ---
  if (theme.stands) {
    // BUILD 135: proper stands — seven stepped tiers, each riser a row of
    // spectators, coloured seat rows, end walls, a cantilevered roof on columns
    // with the Grand Prix name along its fascia, and a printed front wall.
    const sRGB = h => new THREE.Color(h).convertSRGBToLinear();
    const frameM = new THREE.MeshStandardMaterial({ color: sRGB(0xb4bac6), roughness: 0.55, metalness: 0.25, side: THREE.DoubleSide });
    const roofM = new THREE.MeshStandardMaterial({ color: sRGB(0xe6e9ee), roughness: 0.4, metalness: 0.35, side: THREE.DoubleSide });
    const seatCols = [0x1f4fb0, 0xc0262d, 0x3a3f4a, 0x1f8a4c];
    const crowdTexs = [crowdTex(3), crowdTex(11), crowdTex(29)];
    let si = 0;
    function buildStand(L, n) {
      const T = 7, rise = 0.78, d = 1.25, B = 1.8, top = B + T * rise, D = T * d;
      const crowdM = new THREE.MeshStandardMaterial({ map: crowdTexs[n % 3], roughness: 0.9, metalness: 0.0, side: THREE.DoubleSide });
      const seatM = new THREE.MeshStandardMaterial({ color: sRGB(seatCols[n % seatCols.length]), roughness: 0.6, side: THREE.DoubleSide });
      const acc = () => ({ p: [], uv: [], idx: [] });
      const quad = (A, a, b2, c, e, uv) => { const i = A.p.length / 3; A.p.push(...a, ...b2, ...c, ...e); A.uv.push(...uv); A.idx.push(i, i + 1, i + 2, i, i + 2, i + 3); };
      const geo = A => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(A.p, 3));
        g.setAttribute('uv', new THREE.Float32BufferAttribute(A.uv, 2)); g.setIndex(A.idx); g.computeVertexNormals(); return g; };
      const C = acc(), S = acc(), F = acc(), x0 = -L / 2, x1 = L / 2, U = L / 13;
      for (let i = 0; i < T; i++) {
        const zf = -i * d, ya = B + i * rise, yb = ya + rise, o = (i * 0.37) % 1;
        quad(C, [x0, ya, zf], [x1, ya, zf], [x1, yb, zf], [x0, yb, zf], [o, 0, o + U, 0, o + U, 1, o, 1]);          // riser: a row of people
        quad(S, [x0, yb, zf], [x1, yb, zf], [x1, yb, zf - d], [x0, yb, zf - d], [0, 0, 1, 0, 1, 1, 0, 1]);           // seat row
      }
      quad(F, [x1, 0, -D], [x0, 0, -D], [x0, top, -D], [x1, top, -D], [0, 0, 1, 0, 1, 1, 0, 1]);                    // back wall
      const g = new THREE.Group();
      g.add(new THREE.Mesh(geo(C), crowdM), new THREE.Mesh(geo(S), seatM), new THREE.Mesh(geo(F), frameM));
      const box = (w, h, dd, m, x, y, z) => { const o2 = new THREE.Mesh(new THREE.BoxGeometry(w, h, dd), m); o2.position.set(x, y, z); g.add(o2); return o2; };
      const front = new THREE.MeshBasicMaterial({ map: boardTexs[(n + 1) % boardTexs.length] });
      front.map = front.map.clone(); front.map.needsUpdate = true; front.map.repeat.set(L / (B * 8), 1);   // keep the 8:1 panel's proportions
      box(L, B, 0.4, [frameM, frameM, frameM, frameM, front, frameM], 0, B / 2, 0.2);                 // printed front wall
      for (const sx of [-1, 1]) box(0.5, top + 0.4, D + 0.4, frameM, sx * (L / 2 + 0.25), (top + 0.4) / 2, -D / 2); // end walls
      const roofY = top + 3.4;
      const roof = box(L + 2, 0.35, D + 3.2, roofM, 0, roofY, -D / 2 + 1.3);
      roof.rotation.x = -0.07;                                                                      // rising toward the track
      const nCol = Math.max(3, Math.round(L / 14));
      for (let c = 0; c < nCol; c++) box(0.5, roofY, 0.5, frameM, -L / 2 + 1 + c * (L - 2) / (nCol - 1), roofY / 2, -D + 0.4);
      const fascia = new THREE.Mesh(new THREE.PlaneGeometry(L, 1.3), new THREE.MeshBasicMaterial({ map: (() => { const t = boardTexs[1].clone(); t.needsUpdate = true; t.repeat.set(L / 10.4, 1); return t; })() }));
      fascia.position.set(0, roofY + 0.25, 2.9); g.add(fascia);                                     // GP name along the roof edge
      return g;
    }
    const spots = [{k:8, side:1}].concat(
      cornerCenters.filter((c,ii)=>ii%3===0).slice(0,5).map(k => ({
        k, side: Math.abs(track.curv[k])>0.004 ? (track.curv[k]>0?-1:1) : 1
      })));
    spots.forEach(({k, side}) => {
      // whole 60 x 12 m footprint behind the barrier line, not just its centre
      // (BUILD 104): pushed back further if a corner or another part of the lap
      // runs close, dropped if there's no room at all
      const hdg = Math.atan2(track.tx[k], track.tz[k]);
      let off = null, p = null;
      for (let push = 0; push <= 32 && off == null; push += 8) {
        const o = side*(boff + 26 + push), q = track.posAt(k, o);
        if (inPitComplex(track, k, o)) continue;
        if (typeof _scFootprintClear !== 'function' || _scFootprintClear(track, q.x, q.z, hdg, 60, 12, boff + 3)) { off = o; p = q; }
      }
      if (off == null) return;
      const y0 = terrainY(p.x, p.z);
      const stand = buildStand(58, si++);
      stand.position.set(p.x, y0, p.z);
      // long axis parallel to the track, crowd face toward the road
      stand.rotation.y = Math.atan2(track.tx[k], track.tz[k]) - Math.PI/2 + (side>0 ? Math.PI : 0);
      grp.add(stand);
    });
  }

  // --- pit complex: lanes, wall, lines, team boxes and garages (pitlane.js) ---
  buildPitComplex(track, grp, theme, terrainY);

  // --- city buildings for street circuits ---
  // buildStyle 'riviera' (Monaco): pastel stucco blocks with terracotta roofs,
  // stacked up the hillside in rows; 'tower' (Singapore): a dense skyline of
  // lit glass towers. Default: the generic street-circuit blocks.
  if (theme.buildings) {
    const wtex = windowTex(theme.night);
    const style = theme.buildStyle;
    const heights = style === 'tower' ? [30, 160] : style === 'riviera' ? [14, 42] : theme.night ? [18, 90] : [12, 45];
    const rows = style ? 3 : 1;
    const bStep = Math.round(Math.max(6, Math.floor(N/(style ? 180 : 140))) * (window.OUTLAP_LOWQ ? 1.5 : 1));
    const PASTEL = [0xd9a866, 0xe0906a, 0xe8c45c, 0xc9805c, 0xdcbb92, 0xeadbbf, 0xbf9a62, 0xdca0a4];
    const roofM = new THREE.MeshStandardMaterial({ color: VIS.lin(0xa2553a), roughness: 0.85 });
    // Riviera façades: pastel stucco, rows of shuttered windows, balconies
    const facade = c => canvasTex(128, 256, (ctx, w, h) => {
      ctx.fillStyle = '#' + c.toString(16).padStart(6, '0'); ctx.fillRect(0, 0, w, h);
      const shut = ['#4f6b45', '#6b4a32', '#3f5f6e'][c % 3];
      for (let y = 10; y < h - 8; y += 22) {
        ctx.fillStyle = 'rgba(255,255,255,0.35)'; ctx.fillRect(0, y + 15, w, 2);        // balcony ledge
        for (let x = 8; x < w - 8; x += 20) {
          ctx.fillStyle = '#2a2f36'; ctx.fillRect(x, y, 8, 12);                         // window
          ctx.fillStyle = shut; ctx.fillRect(x - 3, y, 3, 12); ctx.fillRect(x + 8, y, 3, 12); // shutters
        }
      }
    });
    const rivMats = PASTEL.map(c => new THREE.MeshStandardMaterial({ map: facade(c), roughness: 0.8, metalness: 0.0 }));
    const towerM = theme.night ? new THREE.MeshBasicMaterial({ map: wtex })
      : new THREE.MeshStandardMaterial({ map: wtex, roughness: 0.22, metalness: 0.55 });
    // styled towns are merged by material (Monaco was ~600 separate meshes)
    const bgrp = style ? new THREE.Group() : grp;
    for (let row = 0; row < rows; row++)
    for (let k=row*3;k<N;k+=bStep) {
      if (rand() < (style ? 0.15 : 0.25)) continue;
      const side = style ? (rand() < 0.5 ? 1 : -1) : ((Math.floor(k/bStep)%2===0) ? 1 : -1);
      const w = 16 + rand()*22, dpt = 14 + rand()*16;
      const off = side*(boff + (style === 'tower' ? 26 : 10) + w/2 + rand()*8 + row * 42); // w is the cross-track dimension
      const x = track.px[k]+track.nx[k]*off, z = track.pz[k]+track.nz[k]*off;
      if (inPitComplex(track, k, off - Math.sign(off)*w/2)) continue;
      const rad = Math.hypot(w, dpt)/2 + hw + 3;
      if (!clearOfTrack(x, z, rad)) continue;
      if (track._sceneryClear && !track._sceneryClear(x, z, Math.hypot(w, dpt) / 2)) continue;
      // further back = taller (the town climbs the hill / the skyline rises)
      let h = heights[0] + rand()*(heights[1]-heights[0]) * (style ? 0.55 + row * 0.3 : 1);
      const y0 = terrainY(x,z);
      const rotY = Math.atan2(track.tx[k], track.tz[k]);
      if (style === 'riviera') {
        const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, dpt), rivMats[Math.floor(rand() * rivMats.length)]);
        b.position.set(x, y0 + h/2, z); b.rotation.y = rotY; b.userData.caster = row === 0; bgrp.add(b);
        const r = new THREE.Mesh(new THREE.BoxGeometry(w + 1.2, 1.4, dpt + 1.2), roofM);
        r.position.set(x, y0 + h + 0.7, z); r.rotation.y = rotY; bgrp.add(r);
        continue;
      }
      const mat = style ? towerM : theme.night
        ? new THREE.MeshBasicMaterial({ map: wtex })
        : new THREE.MeshStandardMaterial({ map: wtex, roughness: 0.22, metalness: 0.55 });
      const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, dpt), mat);
      b.position.set(x, y0 + h/2, z);
      b.rotation.y = rotY;
      bgrp.add(b);
    }
    if (style) { if (typeof _mergeStatic === 'function') _mergeStatic(bgrp, new Set()); grp.add(bgrp); }
  }

  // --- floodlights for night circuits ---
  if (theme.night) {
    const count = Math.floor(track.length / 60);
    const poleGeo = new THREE.CylinderGeometry(0.16, 0.22, 13, 5);
    const headGeo = new THREE.BoxGeometry(2.6, 0.5, 0.9);
    const poleMesh = new THREE.InstancedMesh(poleGeo, new THREE.MeshStandardMaterial({ color: VIS.lin(0x646c80), roughness: 0.55, metalness: 0.25 }), count);
    const headMesh = new THREE.InstancedMesh(headGeo, new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false }), count), lampAt = [];
    const m4 = new THREE.Matrix4();
    for (let li=0; li<count; li++) {
      const k = Math.floor(li/count*N);
      const side = li%2===0 ? 1 : -1;
      const p = track.posAt(k, side*(boff+1.2));
      const y0 = track.py[k];
      m4.makeRotationY(Math.atan2(track.tx[k], track.tz[k]));
      m4.setPosition(p.x, y0+6.5, p.z);
      poleMesh.setMatrixAt(li, m4);
      m4.setPosition(p.x, y0+12.9, p.z);
      headMesh.setMatrixAt(li, m4); lampAt.push([p.x, y0 + 12.7, p.z]);
    }
    grp.add(poleMesh); grp.add(headMesh);
    grp.add(grp.userData.lampGlow = VIS.glowPoints(lampAt.map(q => [q[0], q[1] + 0.1, q[2], 7, 0.62, 0.68, 0.80])));
    grp.add(grp.userData.beams = VIS.beams(lampAt));
  }

  // --- vegetation (instanced, seated on terrain) ---
  if (theme.tree !== 'none' && theme.treeCount > 0) {
    const count = window.OUTLAP_LOWQ ? Math.round(theme.treeCount * 0.6) : theme.treeCount;
    const positions = [];
    let attempts = 0;
    while (positions.length < count && attempts < count*8) {
      attempts++;
      const k = Math.floor(rand()*N);
      const side = rand()>0.5?1:-1;
      const near = theme.treeNear != null ? theme.treeNear : 10, far = theme.treeFar || 140;
      const off = side*(boff + near + rand()*far);
      const x = track.px[k]+track.nx[k]*off, z = track.pz[k]+track.nz[k]*off;
      if (!clearOfTrack(x, z, boff + Math.min(5, near)) || inPitComplex(track, k, off)) continue;
      if (track._sceneryClear && !track._sceneryClear(x, z, 4)) continue;   // landmarks, water
      const sc = theme.treeScale ? theme.treeScale[0] + rand() * (theme.treeScale[1] - theme.treeScale[0]) : 0.7 + rand()*0.7;
      positions.push([x, z, sc, terrainY(x,z), rand()]);
    }
    const m4 = new THREE.Matrix4();
    if (theme.tree === 'broadleaf' || theme.tree === 'mixed') {
      // deciduous park trees (Monza, Silverstone) — round crowns in a few
      // greens; 'mixed' adds conifers (Suzuka's wooded hills)
      const conifer = theme.tree === 'mixed' ? positions.filter(p => p[4] < 0.4) : [];
      const broad = theme.tree === 'mixed' ? positions.filter(p => p[4] >= 0.4) : positions;
      // (BUILD 135: lumpy five-part crowns, shaded darker underneath, turned
      // at random; colours given in sRGB as intended — they were read as linear,
      // which washed every tree out to a pale mint)
      const crownG = broadCrownGeo();
      const trunkG = new THREE.CylinderGeometry(0.35, 0.55, 5, 6);
      const greens = theme.foliage || [0x1f4a1c, 0x29561f, 0x1b3f18, 0x335f26];
      const trunks = new THREE.InstancedMesh(trunkG, new THREE.MeshStandardMaterial({ color: new THREE.Color(0x4c3a28).convertSRGBToLinear(), roughness: 0.95 }), broad.length);
      const crowns = new THREE.InstancedMesh(crownG, new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.95, flatShading: true }), broad.length);
      const col = new THREE.Color(), qy = new THREE.Quaternion(), upY = new THREE.Vector3(0, 1, 0), v3 = new THREE.Vector3(), s3 = new THREE.Vector3();
      broad.forEach((p, ii) => {
        m4.makeScale(p[2], p[2], p[2]); m4.setPosition(p[0], p[3] + 2.5 * p[2], p[1]); trunks.setMatrixAt(ii, m4);
        const sq = 0.8 + p[4] * 0.4;
        qy.setFromAxisAngle(upY, p[4] * 37.1);
        m4.compose(v3.set(p[0], p[3] + 7.2 * p[2], p[1]), qy, s3.set(p[2] * sq, p[2] * (1.15 - p[4] * 0.2), p[2] * sq)); crowns.setMatrixAt(ii, m4);
        col.setHex(greens[Math.floor(p[4] * greens.length) % greens.length]).convertSRGBToLinear(); if (theme.night) col.multiplyScalar(0.45);
        crowns.setColorAt(ii, col);
      });
      crowns.userData.tree = 1; grp.add(trunks); grp.add(crowns);
      if (conifer.length) {
        const coneG = coniferGeo();
        const cones = new THREE.InstancedMesh(coneG, new THREE.MeshStandardMaterial({ color: new THREE.Color(0x1f4f22).convertSRGBToLinear(), vertexColors: true, roughness: 0.95, flatShading: true }), conifer.length);
        conifer.forEach((p, ii) => { m4.makeScale(p[2], p[2] * 1.2, p[2]); m4.setPosition(p[0], p[3] + 6.5 * p[2], p[1]); cones.setMatrixAt(ii, m4); });
        cones.userData.tree = 1; grp.add(cones);
      }
    } else if (theme.tree === 'pine') {
      const coneG = coniferGeo();
      const trunkG = new THREE.CylinderGeometry(0.4, 0.55, 2.6, 6);
      const cones = new THREE.InstancedMesh(coneG, new THREE.MeshStandardMaterial({ color: new THREE.Color(theme.night?0x0e2413:(theme.treeColor || 0x1d4d1e)).convertSRGBToLinear(), vertexColors: true, flatShading: true, roughness: 0.95, metalness: 0.0 }), positions.length);
      const coneTint = new THREE.Color();
      const trunks = new THREE.InstancedMesh(trunkG, new THREE.MeshStandardMaterial({ color: new THREE.Color(0x3b2a1c).convertSRGBToLinear(), roughness: 0.95, metalness: 0.0 }), positions.length);
      positions.forEach((p, ii) => {
        const tall = theme.treeScale ? 1.5 : 1;          // spruce: slimmer and taller
        m4.makeScale(p[2] / Math.sqrt(tall), p[2] * tall, p[2] / Math.sqrt(tall));
        m4.setPosition(p[0], p[3]+6*p[2]*tall, p[1]);
        cones.setMatrixAt(ii, m4);
        cones.setColorAt(ii, coneTint.setRGB(0.72 + p[4] * 0.62, 0.80 + p[4] * 0.42, 0.70 + ((p[4] * 7) % 1) * 0.5));   // no two trees quite the same green
        m4.makeScale(p[2],p[2],p[2]);
        m4.setPosition(p[0], p[3]+1.2*p[2], p[1]);
        trunks.setMatrixAt(ii, m4);
      });
      cones.userData.tree = 1; grp.add(cones); grp.add(trunks);
    } else {
      const trunkG = new THREE.CylinderGeometry(0.25, 0.4, 7, 6);
      const crownG = umbrellaCrownGeo();
      const trunks = new THREE.InstancedMesh(trunkG, new THREE.MeshStandardMaterial({ color: new THREE.Color(0x7a6244).convertSRGBToLinear(), roughness: 0.95, metalness: 0.0 }), positions.length);
      const crowns = new THREE.InstancedMesh(crownG, new THREE.MeshStandardMaterial({ color: VIS.lin(theme.night ? 0x2f4a2c : 0x55783a), vertexColors: true, side: THREE.DoubleSide, roughness: 0.8, metalness: 0.0 }), positions.length);
      positions.forEach((p, ii) => {
        m4.makeScale(p[2],p[2],p[2]);
        m4.setPosition(p[0], p[3]+3.5*p[2], p[1]);
        trunks.setMatrixAt(ii, m4);
        m4.makeScale(p[2],p[2],p[2]);
        m4.setPosition(p[0], p[3]+7.0*p[2], p[1]);
        crowns.setMatrixAt(ii, m4);
      });
      crowns.userData.tree = 1; grp.add(trunks); grp.add(crowns);
    }
  }

  // --- landmarks (scenery.js) ---
  if (typeof buildScenery === 'function') buildScenery(track, grp, theme, { terrainY, clearOfTrack, boff, rand });

  // --- start gantry ---
  {
    const p = track.posAt(4, 0);
    const y0 = track.py[4];
    const dirA = Math.atan2(track.tx[4], track.tz[4]);
    const gantry = new THREE.Group();
    const mG = new THREE.MeshStandardMaterial({ color: VIS.lin(0x222228), roughness: 0.82, metalness: 0.0 });
    const pl = new THREE.Mesh(new THREE.BoxGeometry(0.5,7,0.5), mG);
    pl.position.set(-hw-1.5,3.5,0); gantry.add(pl);
    const pr = pl.clone(); pr.position.set(hw+1.5,3.5,0); gantry.add(pr);
    const beam = new THREE.Mesh(new THREE.BoxGeometry((hw+1.5)*2+0.5,1.6,0.8),
      new THREE.MeshBasicMaterial({ map: boardTex(track.def.gp.toUpperCase(), '#0a0a0f', '#ffffff') }));
    beam.position.set(0,6.8,0); gantry.add(beam);
    const lampG = new THREE.CylinderGeometry(0.30, 0.30, 0.10, 20), boxM = new THREE.MeshStandardMaterial({ color: VIS.lin(0x15171b), roughness: 0.7 }), hood = new THREE.Mesh(new THREE.BoxGeometry(5.0, 1.0, 0.25), boxM);
    hood.position.set(0, 5.45, 0); gantry.add(hood); lampG.rotateX(Math.PI / 2);
    grp.userData.startLamps = [-2, -1, 0, 1, 2].map(i => { const l = new THREE.Mesh(lampG, new THREE.MeshBasicMaterial({ color: 0x1a0404, toneMapped: false })); l.position.set(i * 0.95, 5.45, -0.16); l.userData.still = true; gantry.add(l); return l; });
    gantry.position.set(p.x,y0,p.z);
    gantry.rotation.y = dirA;
    grp.add(gantry);
  }

  // --- tunnel (Monaco) ---
  // Roof and side walls over a stretch of the lap. Built unlit and dark so it
  // reads as a covered section, with the far end open to daylight.
  {
    const span = (typeof TRACK_TUNNEL !== 'undefined') && TRACK_TUNNEL[track.def.id];
    if (span) {
      const i0 = Math.floor(span[0] * N), i1 = Math.floor(span[1] * N);
      const H_ROOF = 7.2, OUT = hw + 2.6;
      const wallM = new THREE.MeshStandardMaterial({
        color: VIS.lin(theme.night ? 0x22252e : 0x6d6a63), roughness: 0.92, metalness: 0.0,
        side: THREE.DoubleSide });
      const roofM = new THREE.MeshStandardMaterial({
        color: VIS.lin(0x2a2823), roughness: 0.95, metalness: 0.0, side: THREE.DoubleSide });
      // sodium lamps down the middle, the thing that makes a tunnel read as one
      const lampM = new THREE.MeshBasicMaterial({ color: VIS.lin(0xffcc66) });
      const strip = (o1, o2, y1, y2, mat) => {
        const cnt = i1 - i0;
        const v = new Float32Array((cnt+1)*2*3), uv = new Float32Array((cnt+1)*2*2), ia = [];
        for (let s2 = 0; s2 <= cnt; s2++) {
          const k = (i0 + s2) % N;
          const a = track.posAt(k, o1), b = track.posAt(k, o2);
          v[s2*6+0]=a.x; v[s2*6+1]=track.py[k]+y1; v[s2*6+2]=a.z;
          v[s2*6+3]=b.x; v[s2*6+4]=track.py[k]+y2; v[s2*6+5]=b.z;
          uv[s2*4+0]=0; uv[s2*4+1]=s2*0.06; uv[s2*4+2]=1; uv[s2*4+3]=s2*0.06;
          if (s2 < cnt) { const q = s2*2; ia.push(q,q+1,q+2, q+1,q+3,q+2); }
        }
        const gg = new THREE.BufferGeometry();
        gg.setAttribute('position', new THREE.BufferAttribute(v,3));
        gg.setAttribute('uv', new THREE.BufferAttribute(uv,2));
        gg.setIndex(ia); gg.computeVertexNormals();
        const m = new THREE.Mesh(gg, mat);
        m.userData.noShadow = true;   // the tunnel shades itself, cheaply
        return m;
      };
      grp.add(strip(-OUT, -OUT, 0, H_ROOF, wallM));   // left wall
      grp.add(strip( OUT,  OUT, 0, H_ROOF, wallM));   // right wall
      grp.add(strip(-OUT,  OUT, H_ROOF, H_ROOF, roofM)); // roof
      // lamp strip just under the roof
      const lamp = strip(-0.9, 0.9, H_ROOF-0.35, H_ROOF-0.35, lampM);
      grp.add(lamp);
    }
  }

  // --- shadow flags ---
  // Unlit meshes (sky dome, painted lines, signage) sit out of the shadow pass
  // entirely. Ground surfaces receive but don't cast — the road casting onto
  // itself is invisible and doubles the shadow-pass cost.
  // Scenery RECEIVES shadows but almost none of it casts. Trees, grandstands,
  // fence posts and kerbs cast onto grass nobody is looking at, while costing
  // a full extra pass over thousands of instances. Only the barrier walls and
  // the pit building — the things that throw a shadow across the racing line —
  // are tagged as casters.
  grp.traverse(o => {
    if (!o.isMesh && !o.isInstancedMesh) return;
    const m = Array.isArray(o.material) ? o.material[0] : o.material;
    // printed boards and signs: the finished artwork, not put through the camera's
    // tone curve; dimmer after dark, when only the floodlights reach them
    (Array.isArray(o.material) ? o.material : [m]).forEach(q => { if (q && q.isMeshBasicMaterial && q.map && !o.userData.still && q.toneMapped !== false) { q.toneMapped = false; q.color.multiplyScalar(theme.night ? 0.55 : 0.82); } });
    if (o.userData.noShadow || (m && m.isMeshBasicMaterial)) {
      o.castShadow = false; o.receiveShadow = false; return;
    }
    o.receiveShadow = true;
    o.castShadow = !!o.userData.caster;
  });

  VIS.joinStatic(grp);
  scene.add(grp);
  return grp;
}

// ---------- pit lane geometry ----------
// BUILD 137: where each circuit's real pit lane is, from the circuit maps.
// side: +1 = on the driver's right as the cars run, -1 = on the left.
// a: where the pit entry road leaves the track; b: where the exit road
// rejoins it — metres from the start line (a before it, b after it), set
// against the corners of this game's version of each circuit.
// xb: how far the pit exit line runs on along the track (default 120 m;
// shorter where the exit road ends at a corner). tunnel: Yas Marina's exit
// dives under the track and comes up on the other side [from, to]. gar: the
// stretch the garages stand along, where the default doesn't fit.
const PIT_LAYOUT = {
  australia:   { side:  1, a: -475, b: 260 },            // in just before the final corner, out before T1
  china:       { side:  1, a: -235, b: 450 },            // straight on at T16, long exit road toward T1
  japan:       { side:  1, a: -450, b: 430 },            // in through the chicane, out before T1
  bahrain:     { side:  1, a: -420, b: 430 },            // inside the final corner, out before T1
  saudi:       { side: -1, a: -260, b: 600, xb: 60 },    // LEFT: out past T1, round the outside of T2
  miami:       { side:  1, a: -400, b: 390, xb: 60 },    // in between T18 and T19, out after T1 at T2
  canada:      { side: -1, a: -480, b: 400, xb: 60 },    // LEFT: in at the final chicane, out after T2
  monaco:      { side:  1, a: -400, b: 205, xb: 50 },    // in after Rascasse inside Noghes, out after Ste Devote
  spain:       { side:  1, a: -290, b: 430 },            // in before the final corner, out before T1
  austria:     { side:  1, a: -430, b: 455, xb: 50 },    // in between T9 and T10, out at T1 on the inside
  britain:     { side:  1, a: -600, b: 520, xb: 60 },    // in before Vale, inside Club; out after Abbey
  belgium:     { side:  1, a: -280, b: 470, xb: 60 },    // in at the Bus Stop, out after La Source
  hungary:     { side:  1, a: -390, b: 420 },            // inside T14, out before T1
  netherlands: { side:  1, a: -320, b: 485, xb: 50, gar: [-285, -70] },   // in on the straight, out inside Tarzan (boxes before the line: the Hugenholtz loop runs close behind the paddock here)
  italy:       { side:  1, a: -480, b: 720 },            // in after Parabolica, out before the first chicane
  madrid:      { side:  1, a: -380, b: 420, xb: 60 },    // in after T22, out after T3
  azerbaijan:  { side: -1, a: -400, b: 300, xb: 60 },    // LEFT (FIA event notes): in on the main straight, out round the inside of T1
  singapore:   { side: -1, a: -390, b: 300, xb: 50 },    // LEFT: in before T18, out at T1
  usa:         { side: -1, a: -165, b: 650, xb: 50 },    // LEFT: in inside T20, out at T1 on the inside
  mexico:      { side:  1, a: -540, b: 200 },            // in at the final corner, out early on the straight
  brazil:      { side: -1, a: -680, b: 520, xb: 60 },    // LEFT: in on the climb, out after T2 at Curva do Sol
  vegas:       { side: -1, a: -280, b: 230, xb: 60 },    // LEFT: in inside T17, out after T1
  qatar:       { side:  1, a: -640, b: 350 },            // in after T16, out before T1
  abudhabi:    { side:  1, a: -170, b: 780, xb: 40, tunnel: [470, 535] },   // out under the track after T1, up on the LEFT
};
// The lane is an offset corridor on the pit side (negative lateral) running
// along the final straight: the car peels off the track before the line, runs
// past the garages behind a pit wall, stops in its box, and rejoins. Modelled
// as a lateral-offset function of lap distance so it slots into the existing
// centreline+offset world. Shared by the renderer (trackbuilder) and the pit
// driving logic (main.js).
function pitLaneGeom(track) {
  if (track._pitG) return track._pitG;
  const L = track.length, hw = track.width / 2, N = track.n;
  // Fit the pit lane to THIS circuit's start/finish straight. It used to be
  // the fixed last 340m before the line, which on many tracks ran through a
  // tight corner (Spa's Bus Stop R11m, COTA's last corner R12m, Shanghai,
  // Abu Dhabi...). Offsetting a lane 11m round an 11m-radius corner folds the
  // lane back on itself — cars ended up chasing a scrambled line into walls.
  // Real pit lanes run along the straight and straddle the line; so do these.
  const THR = 0.006;               // |curvature| above this = no longer straight
  let back = 0, fwd = 0;
  for (let k = 1; k < N; k++) { const i = (N - k) % N; if (Math.abs(track.curv[i]) > THR) break; back = L - track.dist[i]; }
  for (let i = 1; i < N; i++) { if (Math.abs(track.curv[i]) > THR) break; fwd = track.dist[i]; }
  // corridor [a, b] in metres relative to the line (negative = before it)
  // leave some straight between the last corner's exit and the pit entry, so
  // a car can move across to the pit side on the straight rather than at the
  // exit of the corner (Hungary's entry used to begin 12m after T14)
  const lead = Math.min(60, back * 0.35);
  const sA = -Math.max(0, back - lead), sB = Math.max(0, fwd - 12);   // the straight
  let a = sA, b = sB;
  if (a < -300) a = -300;                       // long straights: don't start miles back
  if (b - a > 430) b = a + 430;                 // real pit lanes run ~350-450m
  if (b - a < 200) { b = a + 200; }             // floor (no track is this short; safety)
  // BUILD 137: each circuit's real pit lane — which side of the track it is
  // on, where its entry road leaves the track and where its exit road comes
  // back (PIT_LAYOUT). The garages and the pit wall stay on the straight
  // part around the line; the entry and exit roads run on past it, through
  // corners if that's where the real ones go.
  const lay = (track.def && typeof PIT_LAYOUT !== 'undefined' && PIT_LAYOUT[track.def.id]) || null;
  const side = lay && lay.side ? lay.side : -1;
  let A = a, B = b;
  if (lay) {
    A = Math.min(lay.a, -60); B = Math.max(lay.b, 60);
    // garages: on the straight inside [A, B], leaving each road room to turn
    a = Math.max(sA, A + 70); b = Math.min(sB, B - 60);
    if (lay.gar) { a = Math.max(A + 40, lay.gar[0]); b = Math.min(B - 40, lay.gar[1]); }   // placed by hand
    if (b - a > 330) {                          // ~330 m of lane past the boxes, around the line
      const mid = Math.max(a + 165, Math.min(b - 165, 10));
      a = mid - 165; b = mid + 165;
    }
    if (b - a < 200) {                          // a short straight: widen inside the corridor
      const need = 200 - (b - a);
      a = Math.max(A + 40, a - need / 2); b = Math.min(B - 40, a + 200);
    }
  }
  const total = B - A;
  const entryLen = lay ? a - A : Math.min(75, total * 0.20);
  const exitLen = lay ? B - b : Math.min(70, total * 0.18);
  const sExitStart = total - exitLen;
  // the box sits at the line where possible, otherwise as close as the lane allows
  const sBox = Math.max(entryLen + 30, Math.min(sExitStart - 40, -A));
  const entryStart = ((A % L) + L) % L;
  const at = s => (entryStart + s) % L;
  track._pitG = {
    side,                                     // +1 = right of the track, -1 = left
    laneOff:  hw + 5.5,                       // lane centreline, pit side
    laneHalf: 2.6,                            // half-width of the paved lane
    wallOff:  hw + 2.2,                       // pit wall between track and lane
    edgeOff:  hw - 1.6,                       // where the car hugs before peeling
    // corridor coordinates (metres from the pit entry; the lane may wrap past
    // the start/finish line, so ALWAYS compare positions with pitS(), never
    // raw lap distance)
    total, sEntryEnd: entryLen, sBox, sExitStart, sExitEnd: total,
    // BUILD 124: the pit exit line runs on along the track edge past the end
    // of the exit road — a rejoining car stays on its pit side until it ends
    exitBlend: lay && lay.xb != null ? lay.xb : 120, exitLineIn: 3.0,
    // absolute lap distances, for drawing and markers
    entryStart, entryEnd: at(entryLen), boxDist: at(sBox), exitStart: at(sExitStart), exitEnd: at(total),
    // working lane (where the boxes are) between the fast lane and the garages
    workOff:  hw + 10.8, workHalf: 2.7, garageOff: hw + 14.2,
  };
  _pitLaneProfile(track, track._pitG, lay, A);
  // one box per team along the straight part of the lane, in front of its
  // garage (order ~ last year's constructors' standings, leader nearest the exit)
  const G_ = track._pitG, straight = sExitStart - entryLen, nT = PIT_TEAM_ORDER.length;
  G_.boxSpacing = Math.min(14, (straight - 16) / nT);
  const s0 = entryLen + (straight - G_.boxSpacing * nT) / 2;
  G_.boxS = {};
  PIT_TEAM_ORDER.forEach((tm, i) => { G_.boxS[tm] = s0 + (nT - 1 - i + 0.5) * G_.boxSpacing; });
  G_.garageS0 = s0; G_.garageS1 = s0 + G_.boxSpacing * nT;
  return track._pitG;
}

const PIT_TEAM_ORDER = ['mclaren','mercedes','redbull','ferrari','williams','racingbulls','aston','haas','audi','alpine','cadillac'];

// point at lap distance d (interpolated between samples), lateral offset lat
function _pitPt(track, d, lat) {
  const L = track.length, N = track.n;
  d = ((d % L) + L) % L;
  const k1 = track.idxAtDist(d), k0 = (k1 - 1 + N) % N;
  const seg = ((track.dist[k1] - track.dist[k0]) % L + L) % L || 1;
  const t = Math.max(0, Math.min(1, (((d - track.dist[k0]) % L + L) % L) / seg));
  const a = track.posAt(k0, lat), b = track.posAt(k1, lat);
  return { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t };
}

// BUILD 137: the lane's signed lateral offset along the corridor (1 m steps),
// and the speed a car can carry along it. Through a bend whose inside is the
// lane's side the lane is pulled in toward the track (to 0.55 x the radius
// out, never closer than 1.3 m off the track edge), so the offset path never folds back on itself; the pull is
// spread out along the lane so it eases in and out of the corner.
function _pitLaneProfile(track, g, lay, A) {
  const L = track.length, N = track.n, T = g.total, n = Math.ceil(T) + 1, hw = track.width / 2;
  const segM = L / N, span = Math.max(1, Math.ceil(12 / segM)), ch = Math.max(2, Math.round(12 / segM));
  const rIn = Math.min(75, g.sEntryEnd), rOut = Math.min(70, T - g.sExitStart);
  const tun = lay && lay.tunnel ? [lay.tunnel[0] - A, lay.tunnel[1] - A] : null;
  const nominal = s => {
    if (s < rIn) return g.edgeOff + (g.laneOff - g.edgeOff) * _ss(0, rIn, s);
    if (s > T - rOut) return g.laneOff + (g.edgeOff - g.laneOff) * _ss(T - rOut, T, s);
    return g.laneOff;
  };
  // the bend's real radius, from the centreline points themselves (3-point
  // circle over ±6 m) — the tightest within ±12 m
  const kG = new Float32Array(N), cj = Math.max(1, Math.round(6 / segM));
  for (let k = 0; k < N; k++) {
    const a = (k - cj + N) % N, c = (k + cj) % N;
    const abx = track.px[k] - track.px[a], abz = track.pz[k] - track.pz[a], bcx = track.px[c] - track.px[k], bcz = track.pz[c] - track.pz[k];
    const acx = track.px[c] - track.px[a], acz = track.pz[c] - track.pz[a];
    const den = Math.hypot(abx, abz) * Math.hypot(bcx, bcz) * Math.hypot(acx, acz);
    kG[k] = Math.max(Math.abs(track.curv[k]), den > 1e-6 ? 2 * Math.abs(abx * bcz - abz * bcx) / den : 0);
  }
  const nom = new Float32Array(n), cap = new Float32Array(n), sgn = new Float32Array(n);
  const open = g.laneOff + 2;
  for (let i = 0; i < n; i++) {
    const k = track.idxAtDist(g.entryStart + i);
    let km = 0;
    for (let j = -span; j <= span; j++) km = Math.max(km, kG[(k + j + N) % N]);
    const ka = (k - ch + N) % N, kb = (k + ch) % N;
    const mx = (track.px[ka] + track.px[kb]) / 2 - track.px[k], mz = (track.pz[ka] + track.pz[kb]) / 2 - track.pz[k];
    const inside = Math.sign(mx * track.nx[k] + mz * track.nz[k]);
    const sd = tun && i > (tun[0] + tun[1]) / 2 ? -g.side : g.side;
    sgn[i] = sd;
    nom[i] = nominal(i);
    cap[i] = (km > 1e-5 && inside === sd) ? Math.min(open, Math.max(0.55 / km, hw + 1.3)) : open;
  }
  // ease the pull-in along the lane: min over ±20 m, then two ±10 m averages
  // (never above the cap anywhere it applies)
  const spread = (src, r, mode) => {
    const out = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      let acc = mode === 'min' ? Infinity : 0, c = 0;
      for (let j = Math.max(0, i - r); j <= Math.min(n - 1, i + r); j++) { if (mode === 'min') acc = Math.min(acc, src[j]); else { acc += src[j]; c++; } }
      out[i] = mode === 'min' ? acc : acc / c;
    }
    return out;
  };
  const capS = cap.some(v => v < open) ? spread(spread(spread(cap, 20, 'min'), 10, 'avg'), 10, 'avg') : cap;
  const off = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let m = Math.min(nom[i], capS[i]);
    if (i >= g.sEntryEnd && i <= g.sExitStart) m = g.laneOff;   // the garage straight
    off[i] = sgn[i] * m;
  }
  if (tun) {                                     // under the track, diagonally
    const t0 = Math.max(1, Math.round(tun[0])), t1 = Math.min(n - 2, Math.round(tun[1]));
    const o0 = off[t0], o1 = off[t1];
    for (let i = t0; i <= t1; i++) off[i] = o0 + (o1 - o0) * _ss(t0, t1, i);
    g.tunnel = [t0, t1];
  } else g.tunnel = null;
  g.off = off;
  g.exitSide = Math.sign(off[n - 1]) || g.side;
  // speed along it: ~2 g of cornering, braking at 12 m/s² for what's ahead
  const P = [];
  for (let i = 0; i < n; i++) P.push(_pitPt(track, g.entryStart + i, off[i]));
  const vC = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const a = P[Math.max(0, i - 5)], b = P[i], c = P[Math.min(n - 1, i + 5)];
    const abx = b.x - a.x, abz = b.z - a.z, bcx = c.x - b.x, bcz = c.z - b.z, acx = c.x - a.x, acz = c.z - a.z;
    const cross = Math.abs(abx * bcz - abz * bcx);
    const den = Math.hypot(abx, abz) * Math.hypot(bcx, bcz) * Math.hypot(acx, acz);
    const kp = den > 1e-6 ? 2 * cross / den : 0;
    vC[i] = kp > 1e-4 ? Math.sqrt(20 / kp) : 99;
  }
  for (let i = n - 2; i >= 0; i--) vC[i] = Math.min(vC[i], Math.sqrt(vC[i + 1] * vC[i + 1] + 2 * 12));
  g.vCurve = vC;
  // time a stop's lane run takes, door to door (no stop): the entry road at
  // road speed braking to the limit, the limit along the boxes, then the exit
  // road accelerating away
  const limIn = Math.max(10, g.sEntryEnd - 6), limOut = Math.min(T, g.sExitStart + 6);
  let tl = 0;
  for (let i = 0; i < n - 1; i++) {
    let v = i < limIn ? Math.sqrt(22 * 22 + 2 * 16 * (limIn - i)) : i <= limOut ? 22 : Math.sqrt(22 * 22 + 2 * 9 * (i - limOut));
    v = Math.max(6, Math.min(v, vC[i], 85));
    tl += 1 / v;
  }
  g.laneTime = tl;
}

// signed lane offset at corridor position s (null outside the corridor)
function _pitOffAt(g, s) {
  if (!(s >= 0 && s <= g.total)) return null;
  const o = g.off, i = Math.min(o.length - 1, Math.floor(s)), f = s - i;
  return o[i] + ((o[Math.min(o.length - 1, i + 1)] - o[i]) * f || 0);
}
// which side of the track the pit lane is on at this lap distance (+1 / -1),
// null outside the pit corridor
function pitSideAt(track, lapDist) {
  const g = pitLaneGeom(track), o = _pitOffAt(g, pitS(track, lapDist));
  return o == null ? null : (Math.sign(o) || g.side);
}
// true while a car at this lap distance would be under the track in a pit
// exit tunnel (Yas Marina)
function pitInTunnel(track, lapDist) {
  const g = pitLaneGeom(track);
  if (!g.tunnel) return false;
  const s = pitS(track, lapDist);
  return s >= g.tunnel[0] && s <= g.tunnel[1];
}
// speed a car can carry at corridor position s (curves on the entry/exit roads)
function pitCurveSpeed(g, s, wg) {
  const v = g.vCurve, i = Math.max(0, Math.min(v.length - 1, Math.round(s)));
  // (in the wet a margin more than the grip alone: a slide on an entry road
  // has nowhere to go — BUILD 137)
  return v[i] * Math.max(0.3, wg == null ? 1 : Math.min(1, wg));
}

// Lateral target for a car using the pit lane with its own box at corridor
// position boxS: the fast lane, swinging into the working lane for the box and
// back out after it. boxS == null (drive-through) = fast lane only.
function pitCarOffset(track, lapDist, boxS) {
  const base = pitLaneOffset(track, lapDist);
  if (base == null || boxS == null) return base;
  const g = pitLaneGeom(track), s = pitS(track, lapDist);
  // (BUILD 128: in and out of the box at a real angle — over ~13 m in and
  // ~10 m out, inside one box's length. The long 21 m swings passed within a
  // car's width of the cars stopped in the neighbouring boxes.)
  const w = s <= boxS ? _ss(boxS - 14, boxS - 1, s) : 1 - _ss(boxS + 1, boxS + 11, s);
  return base + (g.side * g.workOff - base) * w;
}

// distance along the pit corridor from its entry (wraps across the line).
// Values > g.total mean "not in the corridor".
function pitS(track, lapDist) {
  const g = pitLaneGeom(track), L = track.length;
  return ((lapDist - g.entryStart) % L + L) % L;
}

// smoothstep 0..1
function _ss(a, b, x) { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t*t*(3-2*t); }

// Target lateral offset (signed: g.side = the pit side) for a car following
// the pit lane at a given lap distance. Returns null outside the pit corridor
// (= on track).
function pitLaneOffset(track, lapDist) {
  const g = pitLaneGeom(track);
  return _pitOffAt(g, pitS(track, lapDist));
}

// grid slot: returns {x,z,angle} for grid position i (0 = pole)
function gridSlot(track, i) {
  const gap = 10;
  const backIdx = (idx, meters) => {
    let k = idx, remaining = meters;
    while (remaining > 0) {
      const k2 = (k-1+track.n)%track.n;
      remaining -= Math.hypot(track.px[k]-track.px[k2], track.pz[k]-track.pz[k2]);
      k = k2;
    }
    return k;
  };
  // proper staggered grid: alternate sides of the track, rows offset so the
  // second car of a row sits alongside the gap, not nose-to-tail
  const row = Math.floor(i/2);
  const lat = Math.max(3.2, track.width * 0.30);
  const sideOff = (i%2===0) ? -lat : lat;
  const stagger = (i%2===0) ? 0 : gap*0.55;
  const k = backIdx(0, 15 + row*gap + stagger);
  const p = track.posAt(k, sideOff);
  return { x:p.x, z:p.z, angle: Math.atan2(track.tx[k], track.tz[k]), idx:k };
}

// draw minimap onto a 2d canvas
// zoom = 1 fits the whole circuit; higher zooms in and follows the car
// (cxWorld/czWorld), so you can read the corner you're actually approaching.
// BUILD 133: pass `heading` (radians, the car's) with a zoom > 1 for a
// rolling map — the canvas is left rotated so the car's direction points up;
// anything the caller then draws through mapPoint() rotates with it.
function drawMinimapBase(track, canvas, zoom, cxWorld, czWorld, heading) {
  zoom = zoom || 1;
  const ctx = canvas.getContext('2d');
  const W = canvas.width, H = canvas.height;
  if (ctx.setTransform) ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0,0,W,H);
  if (heading != null && zoom > 1.01 && cxWorld != null && ctx.rotate) {
    // map space: x right, z down; the car moves along (sin h, cos h)
    const th = -Math.PI / 2 - Math.atan2(Math.cos(heading), Math.sin(heading));
    ctx.translate(W / 2, H / 2); ctx.rotate(th); ctx.translate(-W / 2, -H / 2);
  }
  let minX=1e9,maxX=-1e9,minZ=1e9,maxZ=-1e9;
  for (let k=0;k<track.n;k++){
    minX=Math.min(minX,track.px[k]); maxX=Math.max(maxX,track.px[k]);
    minZ=Math.min(minZ,track.pz[k]); maxZ=Math.max(maxZ,track.pz[k]);
  }
  const pad=10;
  const sc=Math.min((W-pad*2)/(maxX-minX),(H-pad*2)/(maxZ-minZ)) * zoom;
  let ox, oz;
  if (zoom > 1.01 && cxWorld != null) {
    // keep the car in the middle of the window
    ox = W/2 - (cxWorld-minX)*sc;
    oz = H/2 - (czWorld-minZ)*sc;
  } else {
    ox=(W-(maxX-minX)*sc)/2; oz=(H-(maxZ-minZ)*sc)/2;
  }
  track._mapScale = sc; track._mapMinX=minX; track._mapMinZ=minZ; track._mapOx=ox; track._mapOz=oz;
  ctx.strokeStyle='rgba(255,255,255,0.9)';
  ctx.lineWidth=3; ctx.lineJoin='round';
  ctx.beginPath();
  for (let k=0;k<=track.n;k+=2){
    const i=k%track.n;
    const x=ox+(track.px[i]-minX)*sc, y=oz+(track.pz[i]-minZ)*sc;
    if(k===0)ctx.moveTo(x,y);else ctx.lineTo(x,y);
  }
  ctx.closePath();
  ctx.stroke();
  ctx.strokeStyle='#e10600'; ctx.lineWidth=3;
  const sx=ox+(track.px[0]-minX)*sc, sy=oz+(track.pz[0]-minZ)*sc;
  ctx.beginPath();
  ctx.moveTo(sx-4,sy-4); ctx.lineTo(sx+4,sy+4);
  ctx.stroke();
}

function mapPoint(track, x, z) {
  return {
    x: track._mapOx + (x - track._mapMinX) * track._mapScale,
    y: track._mapOz + (z - track._mapMinZ) * track._mapScale,
  };
}
