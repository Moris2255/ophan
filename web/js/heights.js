const RAD = Math.PI / 180, A = 6378137, E2 = 6.69437999014e-3;

const parts = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
export function colorAt(stops, alt) {
  let i = 1;
  while (i < stops.length - 1 && alt > stops[i][0]) i++;
  const [a, from] = stops[i - 1], [b, to] = stops[i], k = Math.min(1, Math.max(0, (alt - a) / (b - a))), p = parts(from), q = parts(to);
  return p.map((x, j) => Math.round(x + (q[j] - x) * k));
}
export function light(hex) {
  const [r, g, b] = parts(hex).map((v) => { const x = v / 255; return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; });
  return 0.2104542553 * Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b) + 0.793617785 * Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b) - 0.0040720468 * Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
}
export function ecef(lat, lon, alt, out = [], i = 0) {
  const f = lat * RAD, l = lon * RAD, s = Math.sin(f), c = Math.cos(f), n = A / Math.sqrt(1 - E2 * s * s);
  out[i] = (n + alt) * c * Math.cos(l); out[i + 1] = (n + alt) * c * Math.sin(l); out[i + 2] = (n * (1 - E2) + alt) * s;
  return out;
}
export function between(a, b, k) {
  const [f, l, g, m] = [a[1], a[2], b[1], b[2]].map((x) => x * RAD);
  const p = [Math.cos(f) * Math.cos(l), Math.cos(f) * Math.sin(l), Math.sin(f)], q = [Math.cos(g) * Math.cos(m), Math.cos(g) * Math.sin(m), Math.sin(g)];
  const w = Math.acos(Math.min(1, Math.max(-1, p[0] * q[0] + p[1] * q[1] + p[2] * q[2]))), s = Math.sin(w);
  const u = s < 1e-9 ? 1 - k : Math.sin((1 - k) * w) / s, v = s < 1e-9 ? k : Math.sin(k * w) / s, x = p.map((y, i) => y * u + q[i] * v);
  return [a[0] + (b[0] - a[0]) * k, Math.atan2(x[2], Math.hypot(x[0], x[1])) / RAD, Math.atan2(x[1], x[0]) / RAD, a[3] + (b[3] - a[3]) * k, a[4] + (b[4] - a[4]) * k];
}
export const GAP = 20 * 60e3, FAR = 250_000;
export const steps = (a, b, metres) => Math.max(1, Math.ceil(metres / FAR));
