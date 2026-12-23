import { cached, get, report } from '../util.js';
import { decodePng, eumTime } from './earth.js';

const KM = 111.2;
const EUM = 'https://view.eumetsat.int/geoserver/mtg_fd/li_afa/ows';
const NOAA = 'https://nowcoast.noaa.gov/geoserver/lightning_detection/ows';
report('lightning-eum', { name: 'EUMETSAT MTG Lightning Imager', what: 'Lightning: Europe, Africa, Atlantic (from space)', every: 'every 5 min', link: 'https://view.eumetsat.int' });
report('lightning-noaa', { name: 'NOAA nowCOAST lightning density', what: 'Lightning: Americas, Pacific, East Asia', every: 'every 15 min', link: 'https://nowcoast.noaa.gov' });

const RAMP = [[255, 255, 204], [255, 237, 160], [254, 217, 118], [254, 178, 76], [253, 141, 60], [252, 78, 42], [227, 26, 28], [189, 0, 38], [128, 0, 38]];
export function flashes([r, g, b, a]) {
  if (a < 128) return 0;
  let best = 0, dist = Infinity;
  for (let i = 0; i < RAMP.length - 1; i++) {
    const p = RAMP[i], q = RAMP[i + 1], d = [q[0] - p[0], q[1] - p[1], q[2] - p[2]], v = [r - p[0], g - p[1], b - p[2]];
    const k = Math.min(1, Math.max(0, (v[0] * d[0] + v[1] * d[1] + v[2] * d[2]) / (d[0] ** 2 + d[1] ** 2 + d[2] ** 2)));
    const off = Math.hypot(v[0] - k * d[0], v[1] - k * d[1], v[2] - k * d[2]);
    if (off < dist) { dist = off; best = i + k; }
  }
  return dist < 40 ? 1 + (best / (RAMP.length - 1)) * 19 : 0;
}

const DENSITY = new Map([['255,255,204', 0.17], ['255,236,120', 0.37], ['255,255,0', 0.62], ['255,214,0', 0.87], ['255,164,0', 1.7], ['255,120,0', 3.7], ['255,69,0', 7.5], ['255,0,0', 12.5], ['188,0,37', 20],
  ['204,0,102', 37], ['255,0,255', 62], ['128,0,128', 87], ['64,0,192', 125], ['0,0,255', 175], ['0,199,255', 225], ['0,162,100', 275], ['0,255,0', 320]]);
export const strikes = ([r, g, b, a]) => (a < 128 ? 0 : ((DENSITY.get(`${r},${g},${b}`) ?? 0) / 1000) * 15);

export function spots(img, [w, s, e, n], value, keep = () => true, dense = false) {
  const out = [], look = new Map(), area = dense ? (((e - w) / img.w) * KM) * (((n - s) / img.h) * KM) : 0;
  for (let y = 0; y < img.h; y++) {
    for (let x = 0; x < img.w; x++) {
      const k = img.key(x, y);
      let v = look.get(k);
      if (v === undefined) look.set(k, v = value(img.at(x, y)));
      if (!v) continue;
      const lon = w + ((x + 0.5) / img.w) * (e - w), lat = n - ((y + 0.5) / img.h) * (n - s);
      if (keep(lat, lon)) out.push({ lat, lon, v: dense ? v * area * Math.cos((lat * Math.PI) / 180) : v });
    }
  }
  return out;
}

export function storms(points, reach = 40) {
  const size = reach / KM, grid = new Map(), spot = (p) => `${Math.floor(p.lat / size)}/${Math.floor(p.lon / size)}`;
  for (const p of points) { const k = spot(p); if (!grid.has(k)) grid.set(k, []); grid.get(k).push(p); }
  const out = [], used = new Set();
  for (const p of [...points].sort((a, b) => b.v - a.v || a.lat - b.lat || a.lon - b.lon)) {
    if (used.has(p)) continue;
    const wide = Math.cos((p.lat * Math.PI) / 180) || 0.01, span = Math.ceil(1 / Math.max(0.2, wide)), row = Math.floor(p.lat / size), col = Math.floor(p.lon / size);
    let sum = 0, lat = 0, lon = 0;
    for (let i = row - 1; i <= row + 1; i++) for (let j = col - span; j <= col + span; j++) for (const q of grid.get(`${i}/${j}`) ?? []) {
      if (used.has(q) || Math.hypot(q.lat - p.lat, (q.lon - p.lon) * wide) > size) continue;
      used.add(q);
      sum += q.v; lat += q.lat * q.v; lon += q.lon * q.v;
    }
    out.push({ lat: +(lat / sum).toFixed(3), lon: +(lon / sum).toFixed(3), peak: p.v, sum });
  }
  return out;
}

let next = 1;
export function follow(old, fresh, time, reach = 45) {
  const free = new Set(old);
  return [...fresh].sort((a, b) => b.n - a.n).map((s) => {
    const wide = Math.cos((s.lat * Math.PI) / 180);
    let hit = null, near = reach / KM;
    for (const o of free) {
      const d = Math.hypot(o.lat - s.lat, (o.lon - s.lon) * wide);
      if (d < near) { near = d; hit = o; }
    }
    if (!hit) return { ...s, id: `L${next++}`, since: time, was: null };
    free.delete(hit);
    return { ...s, id: hit.id, since: hit.since, was: hit.n };
  });
}
export const strength = (perFive) => (perFive >= 15 ? 'heavy' : perFive >= 5 ? 'many' : 'few');

const map = (base, layer, [w, s, e, n], width, height, time, format) => `${base}?SERVICE=WMS&VERSION=1.1.1&REQUEST=GetMap&LAYERS=${layer}&STYLES=&SRS=EPSG:4326&FORMAT=${encodeURIComponent(format)}&TRANSPARENT=true`
  + `&WIDTH=${width}&HEIGHT=${height}&BBOX=${w},${s},${e},${n}&TIME=${time}`;
const west = (lat, lon) => lon < -50 && lat > -25;

const SOURCES = [
  {
    id: 'lightning-eum', base: EUM, layer: 'li_afa', format: 'image/png8', minutes: 5, ttl: 2 * 60e3,
    boxes: [[-70, 0, 0, 70], [0, 0, 70, 70], [-70, -70, 0, 0], [0, -70, 70, 0]].map((b) => [b, 1400, 1400]),
    value: flashes, keep: (lat, lon) => !west(lat, lon), count: (c) => Math.max(1, Math.round(c.peak)),
  },
  {
    id: 'lightning-noaa', base: NOAA, layer: 'ldn_lightning_strike_density', format: 'image/png', minutes: 15, ttl: 5 * 60e3,
    boxes: [[[-180, -25, -50, 80], 1625, 1312], [[110, -25, 180, 80], 875, 1312]],
    value: strikes, dense: true, keep: () => true, count: (c) => Math.max(1, Math.round(c.sum)),
  },
];
const known = new Map();

async function load(src) {
  const xml = await get(`${src.base}?service=WMS&version=1.3.0&request=GetCapabilities`, { type: 'text', timeout: 30000 });
  const time = eumTime(xml, src.layer)?.latest;
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(time ?? '')) throw new Error('no time in the list');
  const at = Date.parse(time), old = known.get(src.id);
  if (old?.at === at) return old;
  const points = [];
  const pictures = await Promise.all(src.boxes.map(([box, w, h]) => get(map(src.base, src.layer, box, w, h, time, src.format), { type: 'buffer', timeout: 40000 })));
  for (const [i, png] of pictures.entries()) {
    if (png.readUInt32BE(0) !== 0x89504e47) throw new Error('no picture');
    points.push(...spots(decodePng(png), src.boxes[i][0], src.value, src.keep, src.dense));
    await new Promise((r) => setTimeout(r, 20));
  }
  const cells = storms(points).map((c) => ({ lat: c.lat, lon: c.lon, n: src.count(c) }));
  const list = follow(old && at - old.at < 40 * 60e3 ? old.list : [], cells, at).map((c) => ({ ...c, g: strength(c.n * (5 / src.minutes)), t: at, min: src.minutes, src: src.id === 'lightning-eum' ? 'EUMETSAT' : 'NOAA' }));
  known.set(src.id, { at, list });
  return known.get(src.id);
}

export async function lightning() {
  const got = await Promise.allSettled(SOURCES.map((src) => cached(src.id, src.ttl, () => load(src), { retry: 2 * 60e3 })));
  const list = [];
  got.forEach((r, i) => {
    const e = r.value, old = !e?.value || Date.now() - e.value.at > 60 * 60e3;
    report(SOURCES[i].id, { ok: r.status === 'fulfilled' && !e.error && !old, last: e?.value?.at ?? null, count: e?.value?.list.length ?? 0, error: r.reason?.message ?? e?.error?.message ?? (old ? 'no new data for an hour' : null) });
    if (!old) list.push(...e.value.list);
  });
  if (got.every((r) => r.status === 'rejected')) throw got[0].reason;
  return { time: Date.now(), list };
}
