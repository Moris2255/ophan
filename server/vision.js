// KAMERA-ANALYSE: Erkennungsmodell bereitstellen und Kamerabilder durchreichen.
// Das Modell (RF-DETR small, Apache 2.0) wird beim ersten Einschalten einmal geladen
// und liegt dann bei den Daten. Die Erkennung selbst läuft in der Oberfläche auf der Grafikkarte.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { DATA_DIR } from './util.js';
import { cameras, lookup, lookupHosts } from './sources/cameras.js';

export const MODEL = {
  // small statt medium (wieder seit 0.9.17): schneller, damit drei Kameras gleichzeitig laufen. medium findet etwas mehr weit entfernte Autos.
  file: path.join(DATA_DIR, 'modelle', 'rfdetr-small.onnx'),
  url: 'https://huggingface.co/onnx-community/rfdetr_small-ONNX/resolve/main/onnx/model.onnx',
  size: 114_680_416,
  sha256: '121cc1476a7b69d865ca4bdc2bca59a3239020d227e4c3f35a811bef81aeb7f1',
};
const state = { have: 0, error: null, pending: null };
const ready = () => { try { return fs.statSync(MODEL.file).size === MODEL.size; } catch { return false; } };

async function download() {
  const part = `${MODEL.file}.part`;
  fs.mkdirSync(path.dirname(part), { recursive: true });
  const res = await fetch(MODEL.url, { signal: AbortSignal.timeout(15 * 60e3) });
  if (!res.ok) throw new Error(`Model: HTTP ${res.status}`);
  const hash = crypto.createHash('sha256');
  state.have = 0;
  const count = new TransformStream({ transform(chunk, c) { state.have += chunk.length; hash.update(chunk); c.enqueue(chunk); } });
  await pipeline(Readable.fromWeb(res.body.pipeThrough(count)), fs.createWriteStream(part));
  if (hash.digest('hex') !== MODEL.sha256) { fs.rmSync(part, { force: true }); throw new Error('Model arrived damaged'); }
  fs.renameSync(part, MODEL.file);
}

// Stand des Modells. Mit start=1 beginnt der Download, falls es noch fehlt.
export function modelState(start) {
  if (!ready() && start && !state.pending) {
    state.error = null;
    state.pending = download().catch((err) => { state.error = err.message; }).finally(() => { state.pending = null; });
  }
  return { ready: ready(), loading: !!state.pending, have: state.have, total: MODEL.size, error: state.error };
}

// ---------- Tempolimit an einer Kamera (OpenStreetMap, über Overpass) ----------
// Nur zum Vergleichen: „fließt“, „zäh“ oder „Stau“ im Verhältnis zum Limit. Die Schätzung selbst nutzt es nicht,
// sonst käme immer ungefähr das Limit heraus. Ergebnis pro Kamera dauerhaft gemerkt (öffentliche Server sind oft voll).
const OVERPASS = ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter', 'https://maps.mail.ru/osm/tools/overpass/api/interpreter'];
const RANK = ['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'unclassified', 'residential', 'motorway_link', 'trunk_link', 'primary_link', 'secondary_link'];
const LIMITS = path.join(DATA_DIR, 'tempolimits.json');
let limits = null;
const failedAt = new Map();
// "65 mph" → 104.6 km/h, "50" → 50, "DE:urban" → 50, "none" (deutsche Autobahn) → kein Limit
export function parseLimit(v) {
  if (!v) return null;
  const zones = { urban: 50, rural: 100, motorway: 130, living_street: 7, walk: 7 };
  if (v === 'none') return { kmh: null, text: 'none' };
  const zone = /^[A-Z]{2}:(\w+)$/.exec(v);
  if (zone) return zones[zone[1]] ? { kmh: zones[zone[1]], text: `${zones[zone[1]]} km/h` } : null;
  const m = /^(\d+(?:\.\d+)?)\s*(mph|km\/h|kmh)?$/.exec(v.split(';')[0].trim());
  if (!m) return null;
  const n = +m[1];
  return m[2] === 'mph' ? { kmh: n * 1.609344, text: `${n} mph` } : { kmh: n, text: `${n} km/h` };
}
// Welche Straße zeigt die Kamera? Zuerst die mit der Nummer aus dem Kameranamen (I-405 → "I 405"), sonst die wichtigste.
export function pickRoad(ways, name = '') {
  const nums = [...name.matchAll(/\b(?:I|US|SR|CA|A|M|E|B|Hwy|Route)[- ]?(\d{1,4})\b/gi)].map((m) => m[1]);
  const list = ways.filter((w) => parseLimit(w.tags.maxspeed) && RANK.includes(w.tags.highway));
  const byRef = list.filter((w) => nums.some((n) => (w.tags.ref ?? '').split(';').some((r) => r.replace(/\D/g, '') === n)));
  const pool = byRef.length ? byRef : list;
  return pool.sort((a, b) => RANK.indexOf(a.tags.highway) - RANK.indexOf(b.tags.highway))[0] ?? null;
}
export async function speedLimit(lat, lon, name) {
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return { found: false };
  const key = `${lat.toFixed(4)},${lon.toFixed(4)}`;
  limits ??= (() => { try { return JSON.parse(fs.readFileSync(LIMITS, 'utf8')); } catch { return {}; } })();
  if (limits[key]) return limits[key];
  if (Date.now() - (failedAt.get(key) ?? 0) < 10 * 60e3) return { found: false, later: true };
  const q = `[out:json][timeout:15];way(around:120,${lat},${lon})[highway][maxspeed];out tags;`;
  for (const url of OVERPASS) {
    try {
      const res = await fetch(url, { method: 'POST', body: new URLSearchParams({ data: q }), signal: AbortSignal.timeout(20000), headers: { 'User-Agent': 'Ophan/0.9' } });
      if (!res.ok) continue;
      const d = await res.json().catch(() => null);
      if (!d?.elements) continue;
      const road = pickRoad(d.elements, name), lim = road && parseLimit(road.tags.maxspeed);
      const out = lim ? { found: true, ...lim, road: road.tags.ref || road.tags.name || '', kind: road.tags.highway } : { found: false };
      limits[key] = out;
      fs.mkdirSync(path.dirname(LIMITS), { recursive: true });
      fs.writeFileSync(LIMITS, JSON.stringify(limits));
      return out;
    } catch { /* nächster Server */ }
  }
  failedAt.set(key, Date.now());
  return { found: false, later: true };
}

// ---------- Kamerabilder und Live-Streams durchreichen ----------
// Fremde Bilder darf die Oberfläche nur anzeigen, nicht auslesen. Darum holt der Server sie ab.
// Erlaubt sind nur Server, die in den Kameralisten vorkommen – kein offener Durchreicher.
let hosts = null, hostsTime = 0;
async function allowed(url) {
  if (!hosts || Date.now() - hostsTime > 3600e3) {
    const { list } = await cameras();
    hosts = new Set();
    for (const c of list) for (const u of [c.video, c.stream, ...c.images.map((i) => i.url)]) if (u) try { hosts.add(new URL(u).host); } catch { /* kaputt */ }
    hostsTime = Date.now();
  }
  return hosts.has(url.host) || lookupHosts.has(url.host);
}

// Jede Adresse in einer Playlist (Zeilen und URI="…") wird absolut und zeigt auf diesen Server.
export function rewritePlaylist(text, base) {
  const own = (u) => `/api/vision/frame?url=${encodeURIComponent(new URL(u, base).href)}`;
  return text.split(/\r?\n/).map((l) => (!l.trim() ? l : l.startsWith('#') ? l.replace(/URI="([^"]+)"/g, (_, u) => `URI="${own(u)}"`) : own(l.trim()))).join('\n');
}

export async function frame(req, res, raw) {
  let url;
  try { url = new URL(raw); } catch { throw Object.assign(new Error('Address missing'), { code: 400 }); }
  if (url.protocol !== 'https:' || !(await allowed(url))) throw Object.assign(new Error('not allowed'), { code: 403 });
  const range = req.headers.range;
  // Eigener Abbruch statt AbortSignal.timeout: 30 s bis zur Antwort, danach darf der Inhalt laufen, solange Daten kommen.
  // Bricht der Betrachter ab (Fenster zu), wird auch der Abruf beendet. So landet nie ein Abbruch ungefangen im Hauptprozess.
  const ac = new AbortController(), stop = () => ac.abort();
  let timer = setTimeout(stop, 30000);
  res.once('close', stop);
  let up;
  try {
    up = await fetch(url, { signal: ac.signal, headers: { 'User-Agent': 'Ophan/0.9', 'Accept-Encoding': 'identity', ...(range ? { Range: range } : {}) } });
  } catch (err) { clearTimeout(timer); throw Object.assign(new Error(ac.signal.aborted ? 'Camera: no answer' : `Camera: ${err.message}`), { code: 504 }); }
  const type = up.headers.get('content-type') || '';
  if (!up.ok || !/^(image|video)\/|octet-stream|mpegurl/i.test(type)) throw Object.assign(new Error(`Camera: HTTP ${up.status}`), { code: up.status === 404 ? 404 : 502 });
  const head = { 'Content-Type': type, 'Cache-Control': 'no-store' };
  if (/mpegurl/i.test(type)) { // Playlist: alle Adressen darin zeigen ebenfalls auf diesen Server
    const text = rewritePlaylist(await up.text().finally(() => clearTimeout(timer)), url);
    res.writeHead(200, { ...head, 'Content-Length': Buffer.byteLength(text) });
    return res.end(text);
  }
  // ungepackt anfordern, sonst passt die weitergereichte Länge nicht zum entpackten Inhalt
  for (const k of ['content-length', 'content-range', 'accept-ranges']) if (up.headers.get(k) && !up.headers.get('content-encoding')) head[k] = up.headers.get(k);
  res.writeHead(up.status, head);
  const idle = () => { clearTimeout(timer); timer = setTimeout(stop, 30000); }; // 30 s ohne neue Daten = hängt
  const body = Readable.fromWeb(up.body);
  body.on('data', idle);
  idle();
  await pipeline(body, res).catch(() => { /* Betrachter weg oder Kamera hängt: nichts mehr zu tun */ }).finally(() => clearTimeout(timer));
}
