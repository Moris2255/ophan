import { cached, get, report } from '../util.js';

const URL_ = 'https://services.swpc.noaa.gov/json/ovation_aurora_latest.json';
report('swpc', { name: 'NOAA Space Weather Prediction Center', what: 'Earth data: chance of aurora (northern and southern lights)', every: 'every 5 min when shown', link: 'https://www.swpc.noaa.gov/products/aurora-30-minute-forecast' });

const stamp = (s) => { const t = Date.parse(s); if (!Number.isFinite(t)) throw new Error('aurora: no time'); return new Date(t).toISOString().replace(/\.\d+Z$/, 'Z'); };
export function parse(d) {
  const chance = new Array(360 * 181).fill(0);
  if (!(d.coordinates?.length > 60000)) throw new Error('aurora: empty list');
  for (const [lon, lat, v] of d.coordinates) if (lon >= 0 && lon < 360 && Math.abs(lat) <= 90) chance[(lat + 90) * 360 + lon] = v;
  return { time: stamp(d['Observation Time']), chance };
}
async function grid() {
  const e = await cached('aurora', 5 * 60e3, async () => parse(await get(URL_)), { retry: 2 * 60e3 });
  report('swpc', { ok: !e.error, last: e.time, error: e.error?.message ?? null });
  return e.value;
}
export function chanceAt({ chance }, lat, lon) {
  const x = ((lon % 360) + 360) % 360, y = Math.min(179.999, Math.max(0, lat + 90)), i = Math.floor(x), j = Math.floor(y), fx = x - i, fy = y - j;
  const v = (a, b) => chance[b * 360 + (a % 360)];
  return (v(i, j) * (1 - fx) + v(i + 1, j) * fx) * (1 - fy) + (v(i, j + 1) * (1 - fx) + v(i + 1, j + 1) * fx) * fy;
}

const STOPS = [[3, 24, 130, 70, 0], [8, 32, 160, 84, 110], [25, 62, 214, 110, 190], [50, 240, 222, 80, 220], [80, 232, 66, 46, 235], [100, 232, 66, 46, 235]];
export function shade(v) {
  if (v <= STOPS[0][0]) return [0, 0, 0, 0];
  const i = STOPS.findIndex((s) => v <= s[0]), b = STOPS[i < 0 ? STOPS.length - 1 : i], a = STOPS[(i < 0 ? STOPS.length : i) - 1], k = Math.min(1, (v - a[0]) / (b[0] - a[0] || 1));
  return [1, 2, 3, 4].map((n) => Math.round(a[n] + (b[n] - a[n]) * k));
}
export function draw(g, z, x, y, size = 256) {
  const px = Buffer.alloc(size * size * 4), n = 2 ** z;
  let any = false;
  for (let j = 0; j < size; j++) {
    const lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + (j + 0.5) / size)) / n))) * 180) / Math.PI;
    if (Math.abs(lat) < 30) continue;
    for (let i = 0; i < size; i++) {
      const c = shade(chanceAt(g, lat, ((x + (i + 0.5) / size) / n) * 360 - 180));
      if (c[3]) { px.set(c, (j * size + i) * 4); any = true; }
    }
  }
  return any ? { w: size, h: size, px } : null;
}

export const times = async () => { const { time } = await grid(); return { from: time.slice(0, 10), latest: time }; };
export const picture = async (z, x, y) => draw(await grid(), z, x, y);
export async function value(lat, lon) {
  const g = await grid(), v = Math.round(chanceAt(g, lat, lon));
  return v >= 1 ? { title: 'Chance of aurora', value: String(v), units: '%', time: g.time } : { value: null };
}
export const legend = () => ({ title: 'Chance of aurora', units: '%', min: '3', max: '≥ 80', colors: Array.from({ length: 24 }, (_, i) => `rgb(${shade(4 + i * 3.4).slice(0, 3).join(',')})`) });
