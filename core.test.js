// Renders a plate moving with known velocity, then checks what the engine reports.
require('../core.js'); const V = globalThis.VBT;
let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const gauss = () => Math.sqrt(-2 * Math.log(rnd() + 1e-9)) * Math.cos(6.2832 * rnd());
const W = 160, H = 280, r = 24, perM = 48 / .45;
const bg = new Float32Array(W * H); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) bg[y * W + x] = 125 + 40 * Math.sin(x / 9) * Math.cos(y / 17) + (x > 110 && x < 118 ? -60 : 0) + 12 * Math.sin(x * 1.3 + y * .7);
function frame(cx, cy, rot, noise, plate, block) {
  const d = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const D = Math.hypot(x - cx, y - cy), a = Math.atan2(y - cy, x - cx) + rot;
    let p = plate; if (D < 4) p = 200; else if (D < 9) p = plate + 30; else if (D > 13 && D < 18 && Math.sin(a * 3) > .6) p = plate + 90;
    const c = Math.max(0, Math.min(1, r - D + .5)); let g = p * c + bg[y * W + x] * (1 - c);
    if (block && y > 120 && y < 200) g = 90;
    g += noise * gauss(); const i = (y * W + x) * 4; d[i] = d[i + 1] = d[i + 2] = g; d[i + 3] = 255;
  } return d;
}
// Smooth stroke: height eases rom*(1-cos)/2, true mean = rom/dur, true peak = pi/2*mean
function script(reps, startTop, pause = .5) {
  const seg = []; let t = 1; for (const { rom, dur } of reps) {
    if (startTop) { seg.push([t, t + 1, -rom]); t += 1 + .1; seg.push([t, t + dur, rom]); t += dur + pause; }
    else { seg.push([t, t + dur, rom]); t += dur + pause; seg.push([t, t + 1, -rom]); t += 1 + pause; }
  }
  return { end: t + 1, y: u => { let y = 0; for (const [a, b, m] of seg) y += u <= a ? 0 : u >= b ? m : m * (1 - Math.cos(Math.PI * (u - a) / (b - a))) / 2; return y; } };
}
let bad = 0; const ok = (n, c, x = '') => { console.log(c ? 'ok  ' : 'FAIL', n, x); if (!c) bad++; };
function run(name, { fps, reps, top, noise = 4, plate = 40, jitter = 0, spin = 0, tol = .05, block }) {
  const s = script(reps, top), out = [], y0 = top ? 60 : 220; let tr, det = new V.RepDetector({ minRom: .2, needDescent: top }), ms = 0, n = 0, lost = 0;
  for (let i = 0; i / fps < s.end; i++) {
    const t = i / fps, f = frame(75.3 + 3 * s.y(t), y0 - s.y(t) * perM, spin * s.y(t), noise, plate, block && t > block[0] && t < block[1]);
    if (!tr) { tr = new V.PlateTracker(f, W, H, 75.3, y0, r); continue; }
    const q = performance.now(), p = tr.update(f, t, perM); ms += performance.now() - q; n++;
    if (!p.ok) { lost++; continue; } if (p.jump) det.reset();
    const R = det.push(t + (rnd() - .5) * jitter, -p.y / perM); if (R) out.push(R);
  }
  const R = det.flush(); if (R) out.push(R);
  if (block) { ok(name, out.length === reps.length - 1, `counted ${out.length} of ${reps.length}, lost frames ${lost}`); return; }
  ok(name + ' count', out.length === reps.length, `${out.length}/${reps.length}`);
  out.forEach((o, i) => { const m = reps[i].rom / reps[i].dur, e = o.mv / m - 1, pe = o.pv / (m * Math.PI / 2) - 1;
    ok(`  rep ${i + 1}`, Math.abs(e) < tol && Math.abs(pe) < .08, `true ${m.toFixed(3)} got ${o.mv.toFixed(3)} (${(e * 100).toFixed(1)}%)  peak ${(pe * 100).toFixed(1)}%  rom ${o.rom.toFixed(3)}/${reps[i].rom}`); });
  console.log('     ', (ms / n).toFixed(2), 'ms/frame, lost', lost);
}
const sq = [{ rom: .6, dur: .8 }, { rom: .6, dur: 1 }, { rom: .6, dur: 1.4 }, { rom: .6, dur: 2.2 }];
run('squat 60fps', { fps: 60, reps: sq, top: true });
run('squat 30fps', { fps: 30, reps: sq, top: true, spin: .3 });
run('squat 30fps noisy, jittered clock', { fps: 30, reps: sq, top: true, noise: 12, jitter: .012 });
run('deadlift 30fps', { fps: 30, reps: [{ rom: .55, dur: .9 }, { rom: .55, dur: 2.5 }] });
run('fast pull 30fps', { fps: 30, reps: [{ rom: 1, dur: .7 }, { rom: 1, dur: .6 }], tol: .07 });
run('fast pull 60fps', { fps: 60, reps: [{ rom: 1, dur: .7 }, { rom: 1, dur: .6 }], tol: .06 });
run('low contrast plate', { fps: 30, reps: sq, top: true, plate: 100 });
run('someone walks past during rep 2', { fps: 30, reps: sq, top: true, block: [4.0, 4.9] });
{ // sticking point: slows to a crawl half way, must stay one rep
  const d = new V.RepDetector({ minRom: .2 }); let c = 0, last; for (let i = 0; i < 200; i++) { const t = i / 30, u = Math.max(0, t - 1); const y = u < .6 ? .25 * u / .6 : u < 1.1 ? .25 + .012 * (u - .6) / .5 : Math.min(.5, .262 + .3 * (u - 1.1)); const R = d.push(t, y + .001 * gauss()); if (R) { c++; last = R; } } ok('sticking point is one rep', c === 1, JSON.stringify(last)); }
{ const f = frame(80.4, 140.7, 0, 5, 40), g = V.toGray(f, W * H, [.3, .6, .1], new Float32Array(W * H)); const c = V.snapCircle(g, W, H, 77, 144, 21); ok('snap to edge', c && Math.abs(c.r - r) < .8 && Math.hypot(c.x - 80.4, c.y - 140.7) < 1, JSON.stringify(c)); }
{ const l = V.loadVelocity([{ load: 60, v: 1 }, { load: 100, v: .6 }], .3); ok('load-velocity', Math.abs(l.max - 130) < .01); }
console.log(bad ? bad + ' FAILED' : 'all passed'); process.exit(bad ? 1 : 0);
