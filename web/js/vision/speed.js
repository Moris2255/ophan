export const DIMS = {
  world: { car: { L: 4.7, W: 1.85, H: 1.6 }, bus: { L: 12, W: 2.55, H: 3.1 } },
  na: { car: { L: 4.9, W: 1.9, H: 1.7 }, bus: { L: 12.2, W: 2.6, H: 3.2 } },
  eu: { car: { L: 4.4, W: 1.8, H: 1.5 }, bus: { L: 12, W: 2.55, H: 3.1 } },
};
export const regionOf = (lat, lon) => (lat == null ? 'world' : lon < -50 && lat > 14 ? 'na' : lon > -25 && lon < 45 && lat > 34 ? 'eu' : 'world');
const CAR = DIMS.world.car;
const RAD = Math.PI / 180;
export const NEED = 12;

function shape(phi, w, dx, dy, D) {
  const sp = Math.sin(phi * RAD), a = Math.atan2(Math.abs(dy) / sp, Math.abs(dx));
  const s = w / (D.L * Math.cos(a) + D.W * Math.sin(a));
  return { a, s, sp };
}
export function measureCar(w, h, dx, dy, D = CAR) {
  let best = null;
  for (let phi = 3; phi <= 87; phi += 1) {
    const { a, s, sp } = shape(phi, w, dx, dy, D);
    const guess = s * (sp * (D.L * Math.sin(a) + D.W * Math.cos(a)) + Math.cos(phi * RAD) * D.H);
    const err = Math.abs(guess - h) / h;
    if (!best || err < best.err) best = { phi, s, err };
  }
  return best.err < 0.25 ? best : null;
}

function fit(points, key) {
  let list = points.map((p) => [p.y, p[key]]);
  const median = (xs) => { const s = [...xs].sort((a, b) => a - b); return s[Math.floor(s.length / 2)]; };
  const ys = list.map((p) => p[0]);
  if (Math.max(...ys) - Math.min(...ys) < 0.15) { const m = median(list.map((p) => p[1])); return () => m; }
  let k = 0, d = 0;
  for (let round = 0; round < 3; round++) {
    const n = list.length, my = list.reduce((s, p) => s + p[0], 0) / n, mv = list.reduce((s, p) => s + p[1], 0) / n;
    const cov = list.reduce((s, p) => s + (p[0] - my) * (p[1] - mv), 0), vy = list.reduce((s, p) => s + (p[0] - my) ** 2, 0);
    k = vy ? cov / vy : 0; d = mv - k * my;
    const keep = list.filter((p) => Math.abs(p[1] - (k * p[0] + d)) <= 0.35 * Math.abs(k * p[0] + d));
    if (keep.length < 6 || keep.length === list.length) break;
    list = keep;
  }
  return (y) => k * y + d;
}

export class Speedometer {
  constructor(region = 'world') { this.dims = DIMS[region] ?? DIMS.world; this.reset(); }
  reset() { this.samples = []; this.seen = new Map(); this.model = null; this.recent = new Map(); }
  get progress() { return Math.min(1, this.samples.length / NEED); }
  get ready() { return !!this.model; }

  learn(t, W, H, now) {
    const D = this.dims[t.type];
    if (!D || t.hits < 4) return;
    if (t.x < 0.01 || t.y < 0.01 || t.x + t.w > 0.99 || t.y + t.h > 0.99) return;
    const w = t.w * W, h = t.h * H, dx = t.vx * W * 1000, dy = t.vy * H * 1000;
    if (w < 12 || Math.hypot(dx, dy) < w * 0.25) return;
    const last = this.seen.get(t.id);
    if (last && (now - last.at < 1000 || last.n >= 3)) return;
    const m = measureCar(w, h, dx, dy, D);
    if (!m) return;
    this.seen.set(t.id, { at: now, n: (last?.n ?? 0) + 1 });
    this.samples.push({ y: t.y + t.h, s: m.s / W, phi: m.phi });
    if (this.samples.length > 200) this.samples.shift();
    if (this.samples.length >= NEED && this.seen.size >= 5) this.model = { s: fit(this.samples, 's'), phi: fit(this.samples, 'phi') };
  }

  kmh(t, W, H) {
    if (!this.model) return null;
    const y = t.y + t.h, s = this.model.s(y) * W, phi = Math.min(87, Math.max(3, this.model.phi(y)));
    if (!(s > 0)) return null;
    const dx = t.vx * W * 1000, dy = t.vy * H * 1000;
    return Math.hypot(dx / s, dy / (s * Math.sin(phi * RAD))) * 3.6;
  }

  note(t, v, now) { if (v != null && v >= 8) this.recent.set(t.id, { v, at: now, dx: t.vx, dy: t.vy }); }
  average(now) {
    for (const [id, r] of this.recent) if (now - r.at > 60e3) this.recent.delete(id);
    const all = [...this.recent.values()];
    if (!all.length) return [];
    const vertical = all.reduce((s, r) => s + Math.abs(r.dy) - Math.abs(r.dx), 0) > 0;
    const groups = vertical ? [['towards', (r) => r.dy > 0], ['away', (r) => r.dy <= 0]] : [['right', (r) => r.dx > 0], ['left', (r) => r.dx <= 0]];
    return groups.map(([dir, test]) => { const v = all.filter(test).map((r) => r.v).sort((a, b) => a - b); return { dir, n: v.length, v: v[v.length >> 1] }; }).filter((g) => g.n >= 3);
  }
}
