// SEEWEGE UND TIEFE
// Seeroute: kürzester Weg über das Seewege-Netz (marnet von Eurostat, aufbereitet im Paket searoute von genthalili, Apache-2.0),
// nur über Wasser. Meerengen und Kanäle sind im Netz markiert; zu tiefe oder zu breite Schiffe müssen außen herum.
// Tiefe/Höhe: GEBCO-Gitter über OpenTopoData (öffentlich, kostenlos, max. 1 Abruf pro Sekunde, 100 Punkte pro Abruf).
// Minus = unter dem Meeresspiegel (Meerestiefe), Plus = Höhe an Land.
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, cached, get, report } from '../util.js';

const R = 6371;
const rad = (d) => (d * Math.PI) / 180;
export function km(a, b) {
  const dLat = rad(b[0] - a[0]), dLon = rad(b[1] - a[1]);
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[0])) * Math.cos(rad(b[0])) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
}
// Markierte Engstellen im Netz: Name, größter Tiefgang (m), größte Breite (m). always = nie befahren (Eis).
export const PASSAGES = {
  suez: { name: 'Suez Canal', draft: 20.1 },
  panama: { name: 'Panama Canal', draft: 15.2, beam: 51.25 },
  'don-volga': { name: 'Volga-Don Canal', draft: 3.5, beam: 16.6 },
  northwest: { name: 'Northwest Passage', always: true },
  bering: { name: 'Bering Strait' }, malacca: { name: 'Strait of Malacca' }, sunda: { name: 'Sunda Strait' },
  gibraltar: { name: 'Strait of Gibraltar' }, babalmandab: { name: 'Bab-el-Mandeb' }, ormuz: { name: 'Strait of Hormuz' },
  bosporus: { name: 'Bosporus' }, dardanelles: { name: 'Dardanelles' }, south_africa: { name: 'Cape of Good Hope' }, chili: { name: 'Cape Horn' },
};
// ---------- Netz laden (einmal) ----------
let net = null;
function network() {
  if (net) return net;
  const geo = JSON.parse(fs.readFileSync(path.join(ROOT, 'server', 'data', 'marnet.json'), 'utf8'));
  const ids = new Map(), pts = [], adj = [], names = [];
  const node = ([lon, lat]) => {
    if (lon >= 179.999) lon = -180; // Datumsgrenze: 180 und -180 sind derselbe Ort, sonst gäbe es keinen Weg über den Pazifik
    const k = `${lon.toFixed(4)},${lat.toFixed(4)}`;
    let i = ids.get(k);
    if (i == null) { i = pts.length; ids.set(k, i); pts.push([lat, lon]); adj.push([]); }
    return i;
  };
  for (const f of geo.features) {
    const pass = f.properties?.passage ? names.push(f.properties.passage) - 1 : -1; // Nummer der Engstelle oder -1
    for (const c of f.geometry.type === 'MultiLineString' ? f.geometry.coordinates : [f.geometry.coordinates]) for (let j = 1; j < c.length; j++) {
      const a = node(c[j - 1]), b = node(c[j]);
      if (a === b) continue;
      // Über die Datumsgrenze: Strecke ist kurz, nicht einmal um die Welt
      const d = km(pts[a], pts[b]);
      adj[a].push([b, d, pass]); adj[b].push([a, d, pass]);
    }
  }
  net = { pts, adj, names };
  return net;
}

function nearest(p) {
  const { pts, adj } = network();
  let best = -1, bd = Infinity;
  for (let i = 0; i < pts.length; i++) {
    if (!adj[i].length) continue;
    const d = km(p, pts[i]);
    if (d < bd) { bd = d; best = i; }
  }
  return { i: best, km: bd };
}

// Kürzester Weg (Dijkstra mit kleinem Heap). blocked(a, b) sperrt einzelne Kanten.
function shortest(from, to, blocked) {
  const { pts, adj } = network();
  const dist = new Float64Array(pts.length).fill(Infinity), prev = new Int32Array(pts.length).fill(-1);
  const heap = [[0, from]];
  dist[from] = 0;
  const push = (x) => { heap.push(x); let i = heap.length - 1; while (i > 0) { const p = (i - 1) >> 1; if (heap[p][0] <= heap[i][0]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; } };
  const pop = () => {
    const top = heap[0], last = heap.pop();
    if (heap.length) {
      heap[0] = last; let i = 0;
      for (;;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (r < heap.length && heap[r][0] < heap[m][0]) m = r; if (m === i) break; [heap[m], heap[i]] = [heap[i], heap[m]]; i = m; }
    }
    return top;
  };
  while (heap.length) {
    const [d, a] = pop();
    if (a === to) break;
    if (d > dist[a]) continue;
    for (const [b, w, p] of adj[a]) {
      if (p >= 0 && blocked?.(p)) continue;
      const nd = d + w;
      if (nd < dist[b]) { dist[b] = nd; prev[b] = a; push([nd, b]); }
    }
  }
  if (!Number.isFinite(dist[to])) return null;
  const path = [];
  for (let i = to; i !== -1; i = prev[i]) path.push(i);
  path.reverse();
  const used = new Set();
  for (let k = 1; k < path.length; k++) { const e = adj[path[k - 1]].find(([b]) => b === path[k]); if (e && e[2] >= 0) used.add(network().names[e[2]]); }
  return { path, km: dist[to], used: [...used] };
}

// Linie nicht zu lang machen: höchstens max Punkte
function thin(points, max) {
  if (points.length <= max) return points;
  const step = (points.length - 1) / (max - 1);
  return Array.from({ length: max }, (_, i) => points[Math.round(i * step)]);
}
// Punkte gleichmäßig entlang der Linie (für die Tiefen-Probe)
function along(points, n) {
  const seg = []; let total = 0;
  for (let i = 1; i < points.length; i++) { const d = km(points[i - 1], points[i]); seg.push(d); total += d; }
  const out = [];
  for (let k = 0; k < n; k++) {
    let want = (total * k) / (n - 1), i = 0;
    while (i < seg.length - 1 && want > seg[i]) { want -= seg[i]; i++; }
    const f = seg[i] ? Math.min(1, want / seg[i]) : 0, a = points[i], b = points[i + 1] ?? a;
    out.push([a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, (total * k) / (n - 1)]);
  }
  return out;
}

// ---------- Tiefe / Höhe ----------
report('gebco', { name: 'GEBCO via OpenTopoData', what: 'Sea depth and land height', every: 'on request', link: 'https://www.opentopodata.org/datasets/gebco2020/', ok: null });
let lastCall = 0;
async function gebco(points) {
  const out = [];
  for (let i = 0; i < points.length; i += 100) {
    const part = points.slice(i, i + 100);
    const wait = lastCall + 1100 - Date.now(); // höchstens 1 Abruf pro Sekunde
    lastCall = Date.now() + Math.max(0, wait);
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    const q = part.map(([a, b]) => `${a.toFixed(4)},${b.toFixed(4)}`).join('|');
    try {
      const d = await get(`https://api.opentopodata.org/v1/gebco2020?locations=${q}`, { timeout: 30000 });
      if (d.status !== 'OK') throw new Error(d.error || d.status);
      out.push(...d.results.map((r) => (r.elevation == null ? null : Math.round(r.elevation))));
      report('gebco', { ok: true, last: Date.now(), error: null, count: (out.length) });
    } catch (err) {
      report('gebco', { ok: false, error: err.message });
      throw err;
    }
  }
  return out;
}
// Höhe (+) bzw. Meerestiefe (−) in Metern für bis zu 100 Punkte
export async function elevation(points) {
  points = points.filter((p) => Array.isArray(p) && Math.abs(p[0]) <= 90 && Math.abs(p[1]) <= 180).slice(0, 100);
  if (!points.length) throw Object.assign(new Error('no points'), { code: 400 });
  const key = points.map(([a, b]) => `${a.toFixed(3)},${b.toFixed(3)}`).join(';');
  const e = await cached(`elev-${key.length > 180 ? key.slice(0, 60) + key.length + key.slice(-60) : key}`, 7 * 24 * 3600e3, () => gebco(points));
  return { points: points.map(([lat, lon], i) => ({ lat, lon, m: e.value[i] })), by: 'GEBCO 2020 grid (about 450 m cells, coasts and ports are rough)' };
}

// ---------- Seeroute ----------
export async function route({ from, to, draft = 0, beam = 0, probe = true }) {
  if (![...from, ...to].every(Number.isFinite)) throw Object.assign(new Error('from/to missing'), { code: 400 });
  const a = nearest(from), b = nearest(to);
  const { pts, names } = network();
  const closed = Object.entries(PASSAGES).filter(([, p]) => p.always || (p.draft && draft > p.draft) || (p.beam && beam > p.beam)).map(([k]) => k);
  const r = shortest(a.i, b.i, closed.length ? (i) => closed.includes(names[i]) : null);
  if (!r) return { ok: false, error: 'no sea route found' };
  // Welche Abkürzung musste das Schiff auslassen, und warum? (Weg ohne Grenzen zum Vergleich)
  const free = shortest(a.i, b.i, (i) => PASSAGES[names[i]]?.always);
  const avoided = (free?.used ?? []).filter((k) => closed.includes(k)).map((k) => {
    const p = PASSAGES[k];
    const why = [p.draft && draft > p.draft && `draft ${draft} m > max ${p.draft} m`, p.beam && beam > p.beam && `beam ${beam} m > max ${p.beam} m`].filter(Boolean).join(', ');
    return { name: p.name, why: `ship does not fit (${why})`, extra_km: Math.round(r.km - free.km) };
  });
  const line = [from, ...r.path.map((i) => pts[i]), to];
  const total = r.km + a.km + b.km;
  const passages = r.used.map((k) => PASSAGES[k]?.name ?? k);
  // Tiefe entlang der Strecke prüfen (Anfang und Ende = Hafen, da ist das Gitter zu grob)
  let depth = null;
  if (probe) try {
    const probe = along(line, 60).filter(([, , d]) => d > 25 && d < total - 25);
    if (probe.length) {
      const m = (await elevation(probe.map(([x, y]) => [x, y]))).points;
      const all = m.map((p, i) => ({ ...p, at_km: Math.round(probe[i][2]) })).filter((p) => p.m != null);
      // Punkte, die im Gitter an Land liegen, sind Kanäle, Meerengen oder Küste: zu grob für eine Tiefe
      const sea = all.filter((p) => p.m < 0);
      const shallow = sea.reduce((s, p) => (s == null || p.m > s.m ? p : s), null);
      const tooShallow = draft ? sea.filter((p) => -p.m < draft + 2) : [];
      depth = {
        checked_points: all.length, shallowest_m: shallow ? -shallow.m : null,
        at: shallow && { lat: +shallow.lat.toFixed(3), lon: +shallow.lon.toFixed(3), km_from_start: shallow.at_km },
        narrow_or_coastal_points: all.length - sea.length || undefined,
        too_shallow_for_draft: tooShallow.length ? tooShallow.slice(0, 5).map((p) => ({ lat: +p.lat.toFixed(3), lon: +p.lon.toFixed(3), depth_m: -p.m })) : undefined,
        note: 'Depth from a ~450 m grid; channels, canals and ports are dredged deeper than the grid shows.',
      };
    }
  } catch { /* Tiefe ist nur eine Zugabe */ }
  return {
    ok: true, km: Math.round(total), nm: Math.round(total / 1.852), points: thin(line, 400).map(([x, y]) => [+x.toFixed(4), +y.toFixed(4)]),
    passages, avoided, start_off_km: Math.round(a.km), end_off_km: Math.round(b.km), depth,
  };
}
