// WACHE HALTEN: eigene Regeln, die jede Minute geprüft werden. Treffer landen in der Glocke.
// Die Regeln legt meist die KI an („Sag Bescheid, wenn über Frankfurt ein Flugzeug kreist“), man kann sie aber auch direkt schicken.
// Arten:
//   aircraft  Flugzeuge in einem Umkreis (Pflicht), optional mit Rufzeichen-Anfang, Typ, Höhe, Squawk oder „kreist“
//   quake     Erdbeben ab einer Stärke, optional nur in einem Umkreis
//   disaster  Sturm, Flut, Vulkan, Waldbrand ab Warnstufe Orange oder Rot, optional nur in einem Umkreis
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR } from './util.js';
import { near } from './sources/flights.js';

const FILE = path.join(DATA_DIR, 'wachen.json');
const MAX_RULES = 20, MAX_HITS = 5;
let rules = [];
try { rules = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { /* noch keine */ }
const save = () => fs.writeFileSync(FILE, JSON.stringify(rules, null, 2));

export function distanceKm(lat1, lon1, lat2, lon2) {
  const r = Math.PI / 180, a = Math.sin(((lat2 - lat1) * r) / 2) ** 2 + Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin(((lon2 - lon1) * r) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(a));
}
const inArea = (area, lat, lon) => !area || distanceKm(area.lat, area.lon, lat, lon) <= area.km;

// Aus der Anfrage nur das übernehmen, was wir kennen. Fehlt etwas Wichtiges, gibt es eine verständliche Fehlermeldung.
export function cleanRule(r) {
  const num = (v, lo, hi) => (v == null || v === '' || !Number.isFinite(Number(v)) ? undefined : Math.min(hi, Math.max(lo, Number(v))));
  const str = (v, n = 40) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, n) : undefined);
  const type = ['aircraft', 'quake', 'disaster'].includes(r.type) ? r.type : null;
  if (!type) throw Object.assign(new Error('type must be aircraft, quake or disaster'), { code: 400 });
  const lat = num(r.lat, -90, 90), lon = num(r.lon, -180, 180);
  const area = lat != null && lon != null ? { lat, lon, km: num(r.radius_km, 1, type === 'aircraft' ? 450 : 5000) ?? (type === 'aircraft' ? 30 : 500) } : undefined;
  if (type === 'aircraft' && !area) throw Object.assign(new Error('an aircraft watch needs a place (lat/lon)'), { code: 400 });
  const out = { type, title: str(r.title, 80) ?? type, area, place: str(r.place, 60) };
  if (type === 'aircraft') Object.assign(out, {
    callsign: str(r.callsign_prefix, 10)?.toUpperCase(), aircraftType: str(r.aircraft_type, 30)?.toUpperCase(),
    maxAlt: num(r.max_altitude_m, 0, 20000), minAlt: num(r.min_altitude_m, 0, 20000), squawk: str(r.squawk, 4), circling: !!r.circling,
  });
  if (type === 'quake') out.minMag = num(r.min_magnitude, 4.5, 9.5) ?? 5;
  if (type === 'disaster') {
    const kinds = (Array.isArray(r.disaster_kinds) ? r.disaster_kinds : []).filter((k) => ['storm', 'flood', 'volcano', 'wildfire'].includes(k));
    Object.assign(out, { kinds: kinds.length ? kinds : undefined, minLevel: r.min_level === 'red' ? 'red' : 'orange' });
  }
  for (const k of Object.keys(out)) if (out[k] === undefined) delete out[k];
  return out;
}

export const list = () => rules;
export function add(raw) {
  if (rules.length >= MAX_RULES) throw Object.assign(new Error(`at most ${MAX_RULES} watches`), { code: 400 });
  const rule = { id: Math.random().toString(36).slice(2, 8), created: Date.now(), ...cleanRule(raw) };
  rules.push(rule);
  save();
  return rule;
}
export function remove(id) {
  const before = rules.length;
  rules = rules.filter((r) => r.id !== id);
  if (rules.length !== before) save();
  return { removed: before - rules.length };
}

// ---------- Kreisen erkennen: Kurs dreht sich in einer Richtung um mindestens einen ganzen Kreis ----------
const tracks = new Map(); // Kennung -> [{ t, trk, lat, lon }]
export function circles(samples, now) {
  const recent = samples.filter((s) => now - s.t < 15 * 60e3);
  if (recent.length < 4) return false;
  let turn = 0;
  for (let i = 1; i < recent.length; i++) turn += ((recent[i].trk - recent[i - 1].trk + 540) % 360) - 180;
  const spread = Math.max(...recent.map((s) => distanceKm(recent[0].lat, recent[0].lon, s.lat, s.lon)));
  return Math.abs(turn) >= 330 && spread < 40;
}

export function matchAircraft(rule, a) {
  if (!inArea(rule.area, a.lat, a.lon)) return false;
  if (rule.callsign && !(a.cs || '').toUpperCase().startsWith(rule.callsign)) return false;
  if (rule.aircraftType && !`${a.type} ${a.desc}`.toUpperCase().includes(rule.aircraftType)) return false;
  if (rule.squawk && a.sq !== rule.squawk) return false;
  if (rule.maxAlt != null && (a.ground || a.alt > rule.maxAlt)) return false;
  if (rule.minAlt != null && a.alt < rule.minAlt) return false;
  return true;
}

const firstSeen = new Map();
const stamp = (id, now) => { if (!firstSeen.has(id)) firstSeen.set(id, now); return firstSeen.get(id); };

async function checkAircraft(rule, now) {
  const { list: planes } = await near(rule.area.lat, rule.area.lon, rule.area.km / 1.852);
  const hits = [];
  for (const a of planes) {
    if (!matchAircraft(rule, a)) continue;
    if (rule.circling) {
      const key = `${rule.id}-${a.id}`, s = tracks.get(key) ?? [];
      if (!s.length || s.at(-1).t < a.t) s.push({ t: a.t, trk: a.trk, lat: a.lat, lon: a.lon });
      tracks.set(key, s.filter((x) => now - x.t < 20 * 60e3));
      if (!circles(s, now)) continue;
    }
    const id = `w-${rule.id}-${a.id}`;
    hits.push({
      id, kind: 'watch', level: 'watch', watch: rule.title, t: stamp(id, now), lat: a.lat, lon: a.lon,
      title: a.cs || a.reg || a.id.toUpperCase(), type: a.desc || a.type || '', alt: Math.round(a.alt), circling: rule.circling, ref: { layer: 'flights', id: a.id },
    });
    if (hits.length >= MAX_HITS) break;
  }
  for (const [k, s] of tracks) if (!s.length || now - s.at(-1).t > 20 * 60e3) tracks.delete(k);
  return hits;
}

// quakes / disasters: fertige Listen aus alerts.js
export function checkEvents(rule, { quakes = [], disasters = [] }) {
  if (rule.type === 'quake') return quakes.filter((q) => q.mag >= rule.minMag && inArea(rule.area, q.lat, q.lon))
    .map((q) => ({ ...q, id: `w-${rule.id}-${q.id}`, kind: 'watch', level: 'watch', watch: rule.title, event: 'quake' }));
  return disasters.filter((d) => (!rule.kinds || rule.kinds.includes(d.kind)) && (rule.minLevel !== 'red' || d.level === 'red') && inArea(rule.area, d.lat, d.lon))
    .map((d) => ({ ...d, id: `w-${rule.id}-${d.id}`, kind: 'watch', level: 'watch', watch: rule.title, event: d.kind }));
}

let lastPlanes = new Map(); // Regel -> letzte Treffer, falls ein Abruf einmal klemmt
export async function check(events, now = Date.now()) {
  const out = [];
  for (const rule of rules) {
    if (rule.type === 'aircraft') {
      try { lastPlanes.set(rule.id, await checkAircraft(rule, now)); } catch { /* beim nächsten Mal wieder */ }
      out.push(...(lastPlanes.get(rule.id) ?? []));
    } else out.push(...checkEvents(rule, events));
  }
  lastPlanes = new Map([...lastPlanes].filter(([id]) => rules.some((r) => r.id === id)));
  return out;
}
