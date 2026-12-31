// Measurement engine: plate tracking and rep detection. No DOM access, so it can be tested in Node.
(function (root) {
'use strict';
const T = 48; // plate diameter in tracker pixels

// Pick the colour channel in which the plate stands out most, then track in that channel.
const MIX = [[.299, .587, .114], [1, 0, 0], [0, 1, 0], [0, 0, 1]];
function toGray(rgba, n, mix, out) {
  const [r, g, b] = mix;
  for (let i = 0, j = 0; i < n; i++, j += 4) out[i] = r * rgba[j] + g * rgba[j + 1] + b * rgba[j + 2];
  return out;
}

class PlateTracker {
  // rgba: pixels of a w*h frame; x,y: plate centre and r: plate radius in that frame
  constructor(rgba, w, h, x, y, r) {
    this.w = w; this.h = h;
    this.R = Math.ceil(r * 1.12);
    const dx = [], dy = [];
    for (let j = -this.R; j <= this.R; j++) for (let i = -this.R; i <= this.R; i++)
      if (i * i + j * j <= (r * 1.12) ** 2) { dx.push(i); dy.push(j); }
    this.n = dx.length;
    this.off = new Int32Array(this.n); // offsets into the frame
    this.dx = dx; this.dy = dy;
    for (let k = 0; k < this.n; k++) this.off[k] = dy[k] * w + dx[k];
    this.g = new Float32Array(w * h);
    let best = -1;
    for (const m of MIX) {
      toGray(rgba, w * h, m, this.g);
      const p = this.patch(Math.round(x), Math.round(y));
      if (p && p.sd > best * 1.15) { best = p.sd; this.mix = m; }
    }
    this.contrast = best;
    this.fx = x - Math.round(x); this.fy = y - Math.round(y);
    this.lost = 0; this.vx = 0; this.vy = 0; this.t = null; this.score = 1;
    this.x = Math.round(x); this.y = Math.round(y);
    if (best > 0) {
      toGray(rgba, w * h, this.mix, this.g);
      this.first = this.patch(this.x, this.y).v;
      this.run = Float32Array.from(this.first);
      this.tpl = Float32Array.from(this.first);
    }
  }
  patch(x, y) { // zero-mean, unit-length samples under the mask
    const { R, w, h, n, off, g } = this;
    if (x < R || y < R || x >= w - R || y >= h - R) return null;
    const v = new Float32Array(n), o = y * w + x;
    let s = 0, q = 0;
    for (let k = 0; k < n; k++) { const a = g[o + off[k]]; v[k] = a; s += a; q += a * a; }
    const m = s / n, l = Math.sqrt(Math.max(q - s * m, 1e-6));
    for (let k = 0; k < n; k++) v[k] = (v[k] - m) / l;
    return { v, sd: l / Math.sqrt(n) };
  }
  ncc(x, y, step) {
    const { R, w, h, n, off, g, tpl } = this;
    if (x < R || y < R || x >= w - R || y >= h - R) return -1;
    const o = y * w + x;
    let s = 0, q = 0, c = 0, tt = 0, ts = 0, m = 0;
    for (let k = 0; k < n; k += step) {
      const a = g[o + off[k]], b = tpl[k];
      s += a; q += a * a; c += a * b; ts += b; tt += b * b; m++;
    }
    const va = q - s * s / m, vb = tt - ts * ts / m;
    return va < m * 4 ? -1 : (c - s * ts / m) / Math.sqrt(va * vb);
  }
  search(cx, cy, rx, ry, step, sub) {
    let b = { s: -1, x: cx, y: cy };
    for (let y = cy - ry; y <= cy + ry; y += step) for (let x = cx - rx; x <= cx + rx; x += step) {
      const s = this.ncc(x, y, sub);
      if (s > b.s) b = { s, x, y };
    }
    return b;
  }
  // t in seconds; perM = tracker pixels per metre. Returns {x,y,ok,score,jump}
  update(rgba, t, perM) {
    const { w, h } = this;
    toGray(rgba, w * h, this.mix, this.g);
    const dt = this.t == null ? 1 / 30 : Math.max(t - this.t, 1e-3);
    this.t = t;
    let b, jump = false;
    if (!this.lost) {
      const px = Math.round(this.x + this.vx * dt), py = Math.round(this.y + this.vy * dt);
      const reach = Math.min(30, Math.ceil(3 * Math.min(dt, .1) * perM) + 3);
      b = this.search(px, py, Math.ceil(reach * .6), reach, 2, 3);
      b = this.search(b.x, b.y, 2, 2, 1, 1);
    }
    if (this.lost || b.s < .6) {
      this.lost++;
      // Whole-frame search, every third frame to keep the frame rate up
      if (this.lost % 3 === 1) {
        b = this.search(w >> 1, h >> 1, w >> 1, h >> 1, 4, 9);
        b = this.search(b.x, b.y, 4, 4, 1, 1);
        if (b.s > .72) { jump = this.lost > 1 || Math.hypot(b.x - this.x, b.y - this.y) > perM * 3.5 * dt + 4; this.lost = 0; }
      }
      if (this.lost) { this.vx = this.vy = 0; this.score = b ? b.s : 0; return { x: this.x, y: this.y, ok: false, score: this.score }; }
    }
    // Sub-pixel peak from a parabola through the neighbouring scores
    const sub = (a, c, d) => { const q = a - 2 * c + d; return q < -1e-9 ? Math.max(-.5, Math.min(.5, .5 * (a - d) / q)) : 0; };
    const l = this.ncc(b.x - 1, b.y, 1), r = this.ncc(b.x + 1, b.y, 1), u = this.ncc(b.x, b.y - 1, 1), d = this.ncc(b.x, b.y + 1, 1);
    const x = b.x + (l > -1 && r > -1 ? sub(l, b.s, r) : 0), y = b.y + (u > -1 && d > -1 ? sub(u, b.s, d) : 0);
    this.vx = jump ? 0 : (x - this.x) / dt; this.vy = jump ? 0 : (y - this.y) / dt;
    this.x = x; this.y = y; this.score = b.s;
    // Follow slow changes in lighting and plate rotation, anchored to the first view so it cannot drift away
    if (b.s > .8 && Math.abs(x - b.x) < .2 && Math.abs(y - b.y) < .2) {
      const p = this.patch(b.x, b.y);
      if (p) for (let k = 0; k < this.n; k++) { this.run[k] += .1 * (p.v[k] - this.run[k]); this.tpl[k] = .5 * this.first[k] + .5 * this.run[k]; }
    }
    return { x: x + this.fx, y: y + this.fy, ok: true, score: b.s, jump };
  }
}

// Move a roughly placed ring onto the nearest strong circular edge. Gray image g (w*h).
function snapCircle(g, w, h, x0, y0, r0) {
  const N = 64, cs = [], sn = [];
  for (let k = 0; k < N; k++) { cs.push(Math.cos(k * 2 * Math.PI / N)); sn.push(Math.sin(k * 2 * Math.PI / N)); }
  const at = (x, y) => { x = Math.round(x); y = Math.round(y); return x < 0 || y < 0 || x >= w || y >= h ? NaN : g[y * w + x]; };
  const score = (x, y, r) => {
    let s = 0, m = 0;
    for (let k = 0; k < N; k++) {
      const d = at(x + cs[k] * (r + 1.5), y + sn[k] * (r + 1.5)) - at(x + cs[k] * (r - 1.5), y + sn[k] * (r - 1.5));
      if (d === d) { s += Math.max(-60, Math.min(60, d)); m++; }
    }
    return m < N * .6 ? 0 : Math.abs(s) / m;
  };
  let b = { s: 0, x: x0, y: y0, r: r0 };
  const scan = (c, dr, dp, st) => {
    for (let r = c.r - dr; r <= c.r + dr; r += st) for (let y = c.y - dp; y <= c.y + dp; y += st) for (let x = c.x - dp; x <= c.x + dp; x += st) {
      const s = score(x, y, r); if (s > b.s) b = { s, x, y, r };
    }
  };
  scan({ x: x0, y: y0, r: r0 }, r0 * .25, r0 * .25, 2);
  scan({ ...b }, 2, 2, .5);
  return b.s > 6 ? b : null;
}

const HOLD = .6, TURN = .04, VTH = .04;

// Streaming rep detector. Feed it time (s) and height (m, up is positive).
class RepDetector {
  constructor({ minRom = .2, needDescent = false } = {}) { this.minRom = minRom; this.needDescent = needDescent; this.reset(); }
  reset() { this.S = []; this.up = false; this.lo = null; this.hi = null; }
  push(t, y, x = 0) {
    const S = this.S;
    if (S.length && t <= S[S.length - 1].t) return null;
    if (S.length && t - S[S.length - 1].t > .4) this.reset();
    const p = { t, y, x };
    this.S.push(p);
    if (this.S.length > 4000) this.S.splice(0, 1500);
    if (!this.up) {
      if (!this.lo || y <= this.lo.y) this.lo = p;
      if (y > this.lo.y + TURN) { this.up = true; this.hi = p; }
      return null;
    }
    if (y > this.hi.y + .002) this.hi = p;
    const turned = y < this.hi.y - TURN, held = t - this.hi.t > HOLD;
    if (turned || held) return this.finish(p);
    return null;
  }
  // Call when the video ends mid-hold
  flush() { return this.up ? this.finish(this.S[this.S.length - 1]) : null; }
  finish(p) {
    const { lo, hi, S } = this;
    this.up = false; this.lo = p;
    const rom = hi.y - lo.y;
    if (rom < this.minRom) return null;
    if (this.needDescent) {
      let top = lo.y;
      for (let i = S.length - 1; i >= 0 && S[i].t > lo.t - 12; i--) if (S[i].t < lo.t && S[i].y > top) top = S[i].y;
      if (top - lo.y < rom * .5) return null;
    }
    return measure(S, S.indexOf(lo), S.indexOf(hi));
  }
}

// Slope of a least-squares line through the samples around index i
function velAt(S, i, half) {
  let n = 0, st = 0, sy = 0, a = i, b = i;
  while (a > 0 && S[i].t - S[a - 1].t <= half) a--;
  while (b < S.length - 1 && S[b + 1].t - S[i].t <= half) b++;
  for (let k = a; k <= b; k++) { n++; st += S[k].t; sy += S[k].y; }
  const mt = st / n, my = sy / n; let c = 0, q = 0;
  for (let k = a; k <= b; k++) { c += (S[k].t - mt) * (S[k].y - my); q += (S[k].t - mt) ** 2; }
  return q ? c / q : 0;
}
const halfWin = dt => Math.max(.045, 2.1 * dt);

// Mean and peak concentric velocity between the turning points a (bottom) and b (top)
function measure(S, a, b) {
  const dt = (S[b].t - S[a].t) / Math.max(b - a, 1), half = halfWin(dt);
  const A = Math.max(0, a - 3), B = Math.min(S.length - 1, b + 3), v = [];
  for (let i = A; i <= B; i++) v[i] = velAt(S, i, half);
  let pv = 0; for (let k = a; k <= b; k++) if (v[k] > pv) pv = v[k];
  // Trim pauses at either end, but never a sticking point in the middle. Each end is found from where
  // velocity passes a low and a higher level, extended in a straight line to zero.
  const L1 = Math.max(VTH, .1 * pv), L2 = Math.max(.1, .3 * pv);
  const edge = (from, step, stop) => {
    let i = from; while (i !== stop && Math.abs(S[i].y - S[from].y) < .02) i += step;
    while (i !== from && v[i] > L1) i -= step;
    const at = L => { // first time, moving inward, that velocity reaches L
      let k = i; while (k !== stop && v[k + step] < L) k += step;
      if (k === stop) return null;
      const f = Math.max(0, Math.min(1, (L - v[k]) / (v[k + step] - v[k] || 1)));
      return S[k].t + f * (S[k + step].t - S[k].t);
    };
    const t1 = at(L1), t2 = at(L2);
    if (t1 == null) return S[from].t;
    const ext = t2 == null ? 0 : Math.min(.15, Math.abs(t2 - t1) * L1 / (L2 - L1));
    return t1 - step * ext;
  };
  const s = { t: edge(a, 1, b) }, e = { t: edge(b, -1, a) };
  const dur = e.t - s.t;
  if (dur < .08) return null;
  return { mv: (S[b].y - S[a].y) / dur, pv, rom: S[b].y - S[a].y, dur, t0: s.t, t1: e.t };
}

// Least-squares load-velocity line; solves for the load at velocity mvt
function loadVelocity(pts, mvt) {
  const n = pts.length; if (n < 2) return null;
  const mx = pts.reduce((s, p) => s + p.load, 0) / n, my = pts.reduce((s, p) => s + p.v, 0) / n;
  let c = 0, q = 0, yy = 0;
  for (const p of pts) { c += (p.load - mx) * (p.v - my); q += (p.load - mx) ** 2; yy += (p.v - my) ** 2; }
  if (!q) return null;
  const k = c / q, b = my - k * mx;
  if (k >= 0) return null;
  return { k, b, max: (mvt - b) / k, r2: yy ? c * c / (q * yy) : 1 };
}

root.VBT = { T, PlateTracker, RepDetector, snapCircle, toGray, velAt, halfWin, loadVelocity };
})(typeof self !== 'undefined' ? self : globalThis);
