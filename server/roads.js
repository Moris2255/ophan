// Straßen direkt an einer Kamera (OpenStreetMap über den freien Valhalla-Dienst der FOSSGIS): Verlauf, Richtung, Name.
// Damit rechnet die Oberfläche aus, wohin die Kamera schaut. Pro Ort dauerhaft gemerkt, Straßen ändern sich kaum.
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR, report } from './util.js';

const LOCATE = 'https://valhalla1.openstreetmap.de/locate';
const FILE = path.join(DATA_DIR, 'strassen.json');
let known = null;
const failedAt = new Map(), running = new Map();
report('roads', { name: 'Roads (OpenStreetMap / Valhalla)', what: 'Which way cameras look', every: 'once per camera', link: 'https://valhalla.github.io/valhalla/', ok: null });

export function parseRoads(d) {
  return (d?.[0]?.edges ?? []).filter((e) => e.edge_info && Number.isFinite(e.heading)).map((e) => ({
    names: (e.edge_info.names ?? []).slice(0, 4), cls: e.edge?.classification?.classification ?? '', link: !!e.edge?.classification?.link,
    heading: e.heading, dist: e.distance, lat: e.correlated_lat, lon: e.correlated_lon, line: e.edge_info.shape ?? '', // Linie: Polyline mit 6 Nachkommastellen
  }));
}

async function ask(key, lat, lon) {
  try {
    const res = await fetch(LOCATE, {
      method: 'POST', signal: AbortSignal.timeout(12000), headers: { 'Content-Type': 'application/json', 'User-Agent': 'Ophan/0.9' },
      body: JSON.stringify({ verbose: true, costing: 'auto', locations: [{ lat, lon, radius: 120 }] }),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    known[key] = parseRoads(await res.json());
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(FILE, JSON.stringify(known));
    report('roads', { ok: true, last: Date.now(), error: null });
    return { list: known[key] };
  } catch (err) {
    failedAt.set(key, Date.now());
    report('roads', { ok: false, error: err.message });
    return { list: [], later: true };
  } finally { running.delete(key); }
}
export async function roads(lat, lon) {
  if (!(Math.abs(lat) <= 85 && Math.abs(lon) <= 180)) return { list: [] };
  const key = `${lat.toFixed(5)},${lon.toFixed(5)}`;
  known ??= (() => { try { return JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { return {}; } })();
  if (known[key]) return { list: known[key] };
  if (Date.now() - (failedAt.get(key) ?? 0) < 60e3) return { list: [], later: true };
  if (!running.has(key)) running.set(key, ask(key, lat, lon));
  return running.get(key);
}
