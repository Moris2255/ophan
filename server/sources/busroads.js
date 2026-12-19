import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR } from '../util.js';
import { gaps } from './trains.js';

export const ROAD = new Set(['bus', 'coach']);
const FILE = path.join(DATA_DIR, 'buswege.json'), KEEP = 800, RETRY = 24 * 3600e3;
let known = null, queue = new Map(), busy = false, fresh = 0;
const failed = new Map();

const keyOf = (a, b) => [a.lat, a.lon, b.lat, b.lon].map((v) => v.toFixed(4)).join(',');
function store() { return known ??= (() => { try { return JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { return {}; } })(); }

async function save() {
  if (!fresh) return;
  fresh = 0;
  const keys = Object.keys(known);
  for (const k of keys.slice(0, Math.max(0, keys.length - KEEP))) delete known[k];
  await fs.promises.writeFile(`${FILE}.neu`, JSON.stringify(known));
  await fs.promises.rename(`${FILE}.neu`, FILE);
}

export function to5(shape) {
  let i = 0, out = '', pa = 0, po = 0, a = 0, o = 0;
  const next = () => { let b, s = 0, v = 0; do { b = shape.charCodeAt(i++) - 63; v += (b & 31) * 2 ** s; s += 5; } while (b >= 32); return v % 2 ? -(v + 1) / 2 : v / 2; };
  const put = (v) => { v = v < 0 ? ~(v << 1) : v << 1; while (v >= 0x20) { out += String.fromCharCode((0x20 | (v & 0x1f)) + 63); v >>= 5; } out += String.fromCharCode(v + 63); };
  while (i < shape.length) { a += next(); o += next(); const x = Math.round(a / 10), y = Math.round(o / 10); if (out && Math.abs(x - pa) + Math.abs(y - po) < 18 && i < shape.length) continue; put(x - pa); put(y - po); pa = x; po = y; }
  return out;
}

async function work() {
  if (busy) return;
  busy = true;
  while (queue.size) {
    const [key, { a, b }] = queue.entries().next().value;
    queue.delete(key);
    try {
      const res = await fetch('https://valhalla1.openstreetmap.de/route', {
        method: 'POST', signal: AbortSignal.timeout(20000), headers: { 'Content-Type': 'application/json', 'User-Agent': 'Ophan/0.9' },
        body: JSON.stringify({ locations: [a, b].map(({ lat, lon }) => ({ lat, lon, radius: 60 })), costing: 'bus', directions_type: 'none' }),
      });
      if (res.status === 429 || res.status >= 500) { queue.clear(); throw new Error(`HTTP ${res.status}`); }
      const line = res.ok && (await res.json()).trip?.legs?.[0]?.shape;
      if (!line) throw new Error('no road');
      store()[key] = to5(line);
      if (++fresh >= 20) await save();
    } catch { failed.set(key, Date.now()); }
    await new Promise((r) => setTimeout(r, 1100));
  }
  await save().catch(() => {});
  busy = false;
}

export function roadLine(s, line) {
  const a = s.from, b = s.to;
  if (!Number.isFinite(a?.lat) || !Number.isFinite(b?.lat) || !gaps(line)) return line;
  const key = keyOf(a, b), far = Math.hypot(a.lat - b.lat, a.lon - b.lon);
  if (store()[key]) return known[key];
  if (far < 6 && queue.size < 60 && Date.now() - (failed.get(key) ?? 0) > RETRY && !process.env.NODE_TEST_CONTEXT) { queue.set(key, { a, b }); work(); }
  return line;
}
