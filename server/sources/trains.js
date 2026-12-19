// ZÜGE
// GPS live: Finnland (Digitraffic) und USA/Kanada (Amtraker), immer geladen.
// Rest der Welt: Transitous, aus Fahrplan + Verspätung berechnet, nur im Ausschnitt.
// Transitous ist ein Freiwilligen-Dienst: nur nicht-kommerziell und sparsam abfragen.
import { roadLine, ROAD } from './busroads.js';
import { cached, get, report } from '../util.js';

report('transitous', { name: 'Transitous', what: 'Trains from timetables + live data', every: 'every 3 min when zoomed in, long distance worldwide every 8 min', link: 'https://transitous.org/sources/' });
report('amtraker', { name: 'Amtraker', what: 'Trains USA / Canada (GPS)', every: 'every minute', link: 'https://amtraker.com' });
report('digitraffic-rail', { name: 'Digitraffic Rail', what: 'Trains Finland (GPS)', every: 'every 20 s', link: 'https://www.digitraffic.fi/en/railway-traffic/' });

async function tracked(id, key, ttl, load) {
  try {
    const e = await cached(key, ttl, load);
    report(id, { ok: !e.error, last: e.time, count: e.value.length, error: e.error?.message ?? null });
    return e.value;
  } catch (err) {
    report(id, { ok: false, error: err.message });
    return null;
  }
}

const COMPASS = { N: 0, NE: 45, E: 90, SE: 135, S: 180, SW: 225, W: 270, NW: 315 };

export async function gps() {
  const [fi, us] = await Promise.all([
    tracked('digitraffic-rail', 'trains-fi', 18e3, async () => {
      const list = await get('https://rata.digitraffic.fi/api/v1/train-locations/latest/', { headers: { 'Digitraffic-User': 'Ophan' } });
      return list.map((t) => ({
        id: `fi-${t.departureDate}-${t.trainNumber}`, name: `Train ${t.trainNumber}`, g: 'long',
        lon: t.location.coordinates[0], lat: t.location.coordinates[1], kmh: t.speed, t: Date.parse(t.timestamp), op: 'Finland', src: 'Digitraffic (GPS)',
      }));
    }),
    tracked('amtraker', 'trains-us', 60e3, async () => {
      const list = Object.values(await get('https://api-v3.amtraker.com/v3/trains')).flat();
      return list.filter((t) => t.lat && t.lon && t.trainState === 'Active').map((t) => ({
        id: `us-${t.trainID}`, name: `${t.routeName} ${t.trainNumRaw ?? t.trainNum}`, g: 'long',
        lat: t.lat, lon: t.lon, kmh: t.velocity * 1.609344, hdg: COMPASS[t.heading], t: Date.parse(t.lastValTS) || Date.now(),
        from: t.origName, to: t.destName, next: t.eventName, op: t.provider, src: 'Amtraker (GPS)',
      }));
    }),
  ]);
  return { time: Date.now(), list: [...(fi ?? []), ...(us ?? [])] };
}

const MODE = {
  HIGHSPEED_RAIL: 'long', LONG_DISTANCE: 'long', NIGHT_RAIL: 'long',
  REGIONAL_RAIL: 'regio', REGIONAL_FAST_RAIL: 'regio', RAIL: 'regio',
  SUBURBAN: 'suburban', METRO: 'subway', SUBWAY: 'subway', TRAM: 'tram',
  BUS: 'bus', COACH: 'coach', FERRY: 'ferry', // Fernbusse heißen bei Transitous COACH
};

// Manche Fahrpläne haben kaputte Streckenlinien (z. B. 22 km Linie zwischen zwei Nachbarhaltestellen der Tram).
// Darauf würde der Zug mit 600 km/h durch die Stadt rasen. Dann lieber gerade von Halt zu Halt.
// Stimmt die Linie und nur die Zeit nicht, bleibt die Linie (sonst fährt der Bus quer durch den Wald) und cruise() richtet die Zeit.
const FASTEST = { long: 360, regio: 230, suburban: 160, subway: 130, tram: 100, bus: 130, coach: 130, ferry: 90, city: 130 }; // km/h, mehr fährt so ein Zug nicht
const RAD = Math.PI / 180;
const meters = (a1, o1, a2, o2) => {
  const x = Math.sin(((a2 - a1) * RAD) / 2) ** 2 + Math.cos(a1 * RAD) * Math.cos(a2 * RAD) * Math.sin(((o2 - o1) * RAD) / 2) ** 2;
  return 2 * 6371008.8 * Math.asin(Math.min(1, Math.sqrt(x)));
};
function decode(str, precision = 5) { // Google-Polyline -> [[lat, lon], ...]
  const out = [], f = 10 ** -precision;
  let i = 0, lat = 0, lon = 0;
  const next = () => { let b, shift = 0, v = 0; do { b = str.charCodeAt(i++) - 63; v += (b & 31) * 2 ** shift; shift += 5; } while (b >= 32); return v % 2 ? -(v + 1) / 2 : v / 2; };
  while (i < str.length) { lat += next(); lon += next(); out.push([lat * f, lon * f]); }
  return out;
}
function lineLength(str) {
  const p = decode(str);
  let len = 0;
  for (let i = 1; i < p.length; i++) len += meters(p[i - 1][0], p[i - 1][1], p[i][0], p[i][1]);
  return len;
}
// Besteht die Linie großenteils aus langen geraden Sprüngen? Dann liegt sie neben Straße oder Gleis.
export function gaps(str) {
  const p = decode(str);
  let len = 0, far = 0;
  for (let i = 1; i < p.length; i++) { const d = meters(p[i - 1][0], p[i - 1][1], p[i][0], p[i][1]); len += d; if (d > 1500) far += d; }
  return far > len * 0.25 || (p.length === 2 && len > 400);
}
function encode(points) {
  let out = '', plat = 0, plon = 0;
  const put = (v) => { v = v < 0 ? ~(v << 1) : v << 1; while (v >= 0x20) { out += String.fromCharCode((0x20 | (v & 0x1f)) + 63); v >>= 5; } out += String.fromCharCode(v + 63); };
  for (const [lat, lon] of points) { const a = Math.round(lat * 1e5), o = Math.round(lon * 1e5); put(a - plat); put(o - plon); plat = a; plon = o; }
  return out;
}
export function saneLine(s, g) {
  if (!Number.isFinite(s.from?.lat) || !Number.isFinite(s.to?.lat)) return s.polyline;
  const len = lineLength(s.polyline), straight = meters(s.from.lat, s.from.lon, s.to.lat, s.to.lon);
  const secs = (Date.parse(s.arrival) - Date.parse(s.departure)) / 1000;
  const tooLong = len > straight * 3 + 2000, tooFast = secs > 0 && (len / secs) * 3.6 > FASTEST[g] && len > straight * 1.8 + 500;
  return tooLong || tooFast ? encode([[s.from.lat, s.from.lon], [s.to.lat, s.to.lon]]) : s.polyline;
}

// Zeiten eines Teilstücks. Oft ist nur eine Seite live: Abfahrt laut Plan, Ankunft live (FlixBus) → der Bus müsste rasen.
// Geht die Fahrt schneller als im Plan und schneller, als so ein Fahrzeug im Schnitt schafft, gilt die geplante Fahrzeit.
const TYPICAL = { long: 270, regio: 140, suburban: 110, subway: 100, tram: 55, bus: 70, coach: 100, ferry: 60 }; // km/h im Schnitt von Halt zu Halt
export function times(s, g, len) {
  const dep = Date.parse(s.departure), arr = Date.parse(s.arrival), plan = Date.parse(s.scheduledArrival) - Date.parse(s.scheduledDeparture);
  return arr > dep && plan > arr - dep && (len / (arr - dep)) * 3600 > TYPICAL[g] ? { dep, arr: dep + plan } : { dep, arr };
}

// Fahrpläne kennen nur ganze Minuten: 1,9 km in „1 min“ wären bei der S-Bahn 230 km/h Spitze.
// Zu knappe Abschnitte bekommen bis zu 50 s von den Nachbarn, die Luft haben. need = kürzeste echte Fahrzeit (Anfahren, Höchsttempo, Bremsen).
const TOP = { long: 300, regio: 160, suburban: 140, subway: 125, tram: 70, bus: 80, coach: 100, ferry: 60 }, PULL = { long: 0.45, regio: 0.7, suburban: 0.9, subway: 0.95, tram: 1.1, bus: 1.1, coach: 0.8, ferry: 0.15 };
export function cruise(segs, g, lens) {
  const v = TOP[g] / 3.6, a = PULL[g], need = lens.map((l) => (l < (v * v) / a ? 2 * Math.sqrt(l / a) : l / v + v / a) * 1000);
  if (!TOP[g]) return segs;
  for (let i = 1; i < segs.length; i++) if (segs[i].dep < segs[i - 1].arr) { const d = segs[i - 1].arr - segs[i].dep; segs[i].dep += d; if (segs[i].arr < segs[i].dep + need[i]) segs[i].arr += d; }
  for (let i = 0; i < segs.length; i++) {
    const s = segs[i], next = segs[i + 1], prev = segs[i - 1];
    let short = Math.min(50e3, need[i] - (s.arr - s.dep));
    if (short <= 0) continue;
    const ahead = Math.min(short, next ? Math.max(0, next.dep - s.arr) + Math.max(0, next.arr - next.dep - need[i + 1]) : short);
    s.arr += ahead; short -= ahead;
    if (next && next.dep < s.arr) next.dep = s.arr;
    if (short > 0) s.dep -= Math.min(short, prev ? Math.max(0, s.dep - prev.arr) : short);
  }
  return segs;
}

// Abschnitte nahtlos machen, sonst springt der Zug an jedem Halt:
// - die Linie des nächsten Abschnitts beginnt genau dort, wo die vorige endet (die Daten liegen da oft Hunderte Meter auseinander)
// - Abschnitte ohne Fahrzeit (Ankunft = Abfahrt) werden mit dem nächsten zusammengelegt, statt im Nu abgefahren zu werden
export function joinSegs(segs, g) {
  const out = [];
  for (const seg of segs) {
    let pts = decode(seg.line);
    const prev = out.at(-1);
    if (prev) {
      const end = prev.pts.at(-1);
      if (pts.length && meters(end[0], end[1], pts[0][0], pts[0][1]) > 20) pts.unshift(end);
      if (prev.arr <= prev.dep && seg.dep - prev.arr <= 60e3) { // voriger Abschnitt hatte keine Fahrzeit: hier anhängen
        out.pop();
        Object.assign(seg, { from: prev.from, dep: prev.dep });
        pts = [...prev.pts, ...pts.slice(1)];
      }
    }
    out.push({ ...seg, pts });
  }
  if (g) cruise(out, g, out.map(({ pts }) => pts.reduce((l, b, i) => (i ? l + meters(pts[i - 1][0], pts[i - 1][1], b[0], b[1]) : 0), 0)));
  return out.map(({ pts, ...seg }) => ({ ...seg, line: pts.length > 1 ? encode(pts) : seg.line }));
}

// Aus Teilstücken (Halt -> Halt) wird je Fahrt ein Zug mit sortierten Abschnitten.
export function mergeTrips(segments) {
  const trips = new Map();
  for (const s of segments) {
    const g = MODE[s.mode], trip = s.trips?.[0];
    if (!g || !trip || !s.polyline) continue;
    if (/_(us-Amtrak|ca-Viarail)_/.test(trip.tripId)) continue; // gibt es schon mit echtem GPS
    let t = trips.get(trip.tripId);
    if (!t) trips.set(trip.tripId, (t = { id: trip.tripId, name: (trip.routeShortName || trip.displayName || 'Train').replace(/ \(\d+\)$/, ''), g, mode: s.mode, live: false, segs: [], hint: { color: !!s.routeColor, desc: new Set(), area: '' } }));
    t.live ||= !!s.realTime;
    for (const st of [s.from, s.to]) { if (st?.description) t.hint.desc.add(st.description); t.hint.area ||= /de:(\d{5})/.exec(st?.stopId ?? '')?.[1] ?? ''; }
    const line = ROAD.has(g) ? roadLine(s, saneLine(s, g)) : saneLine(s, g);
    t.segs.push({ from: s.from.name, to: s.to.name, ...times(s, g, lineLength(line)), sArr: Date.parse(s.scheduledArrival), line, ...(gaps(line) && { rough: true }) });
  }
  for (const t of trips.values()) { t.segs.sort((a, b) => a.dep - b.dep); t.segs = joinSegs(t.segs, t.g); }
  return fixModes([...trips.values()]);
}

// Manche Verbünde melden Busse und U-Bahnen als Straßenbahn (z. B. VGN Nürnberg: Bus 36, 55, U2, U3 als TRAM).
// Erkennen an der Haltestellen-Beschriftung („Bus“, „U-Bahn“) und daran, dass echte Straßenbahnen im
// selben Landkreis eine Linienfarbe haben, die falschen aber nicht. Solche Busse bekommen dann die Art BUS.
export function fixModes(list) {
  const colored = new Set(list.filter((t) => t.mode === 'TRAM' && t.hint.color && t.hint.area).map((t) => t.hint.area));
  const out = [];
  for (const t of list) {
    const { hint, ...rest } = t;
    if (t.mode === 'TRAM') {
      const d = [...hint.desc].join(' | ');
      const tram = /tram|straßenbahn|strassenbahn/i.test(d), bus = /(^|\| )bus\b/i.test(d);
      if (/u-bahn|metro|subway/i.test(d) || /^U\d+$/.test(t.name)) rest.mode = 'SUBWAY';
      else if ((!hint.color && colored.has(hint.area)) || (bus && !tram)) rest.mode = 'BUS'; // einzelne Haltestellen heißen trotzdem mal „Tram“
      rest.g = MODE[rest.mode];
    }
    out.push(rest);
  }
  return out;
}

// Wie nah ist die Kamera? -> Zoomstufe bei Transitous und Rastergröße in Grad
// world: alle Fernzüge der Welt auf einmal, dafür nur alle 8 min.
const WORLD = { ttl: 8 * 60e3, ahead: 17 * 60e3 };
const LEVELS = { far: [6, 5], mid: [8, 2], near: [11, 0.5] };

export async function view({ w, s, e, n, level }) {
  const world = level === 'world';
  const [zoom, grid] = world ? [5, 10] : LEVELS[level] ?? LEVELS.far;
  const lo = (v) => Math.floor(v / grid) * grid, hi = (v) => Math.ceil(v / grid) * grid;
  let b = [lo(s), lo(w), hi(n), hi(e)];
  if (world) b = [-60, -180, 75, 180];
  else if (b[2] - b[0] > grid * 6 || b[3] - b[1] > grid * 9) { // Ausschnitt zu groß: nur die Mitte
    const cy = (n + s) / 2, cx = (w + e) / 2;
    b = [lo(cy - grid * 2.5), lo(cx - grid * 4), hi(cy + grid * 2.5), hi(cx + grid * 4)];
  }
  b = [Math.max(-85, b[0]), Math.max(-180, b[1]), Math.min(85, b[2]), Math.min(180, b[3])];
  const ttl = world ? WORLD.ttl : 3 * 60e3;
  const list = await tracked('transitous', `trains-${zoom}-${b.join('_')}`, ttl, async () => {
    const iso = (ms) => new Date(Date.now() + ms).toISOString().slice(0, 19) + 'Z';
    const q = `min=${b[0]},${b[1]}&max=${b[2]},${b[3]}&zoom=${zoom}&startTime=${iso(-60e3)}&endTime=${iso(world ? WORLD.ahead : ttl + 60e3)}`;
    return mergeTrips(await get(`https://api.transitous.org/api/v1/map/trips?${q}`, { timeout: 45000 }));
  });
  if (!list) throw new Error('Transitous unreachable');
  return { time: Date.now(), list };
}

// Verbindung von A nach B (Transitous-Routenplaner): welche Züge fahren dort, und wo sind sie gerade?
// Jede Zugfahrt kommt gleich als Zug mit Abschnitten (Halt -> Halt), so kann Ophan sie sofort auf die Karte setzen.
export function tripFromLeg(leg) {
  const g = MODE[leg.mode];
  if (!g || !leg.tripId) return null;
  const stops = [leg.from, ...(leg.intermediateStops ?? []), leg.to].filter((x) => Number.isFinite(x?.lat));
  const path = leg.legGeometry?.points ? decode(leg.legGeometry.points, leg.legGeometry.precision ?? 6) : [];
  // Die Linie an den Halten zerschneiden: je Halt der nächste Punkt, immer weiter vorwärts.
  let from = 0;
  const cuts = stops.map((st, k) => {
    if (!path.length) return 0;
    if (k === stops.length - 1) return path.length - 1;
    let best = from, bestD = Infinity;
    for (let i = from; i < path.length; i++) { const d = meters(st.lat, st.lon, path[i][0], path[i][1]); if (d < bestD) { bestD = d; best = i; } }
    return (from = best);
  });
  const segs = [];
  for (let k = 0; k + 1 < stops.length; k++) {
    const a = stops[k], b = stops[k + 1];
    const piece = path.length ? path.slice(cuts[k], cuts[k + 1] + 1) : [];
    const pts = piece.length > 1 ? piece : [[a.lat, a.lon], [b.lat, b.lon]];
    const seg = { from: a.name, to: b.name, departure: a.departure ?? leg.startTime, arrival: b.arrival ?? leg.endTime, polyline: encode(pts) };
    segs.push({
      from: a.name, to: b.name, dep: Date.parse(seg.departure), arr: Date.parse(seg.arrival),
      sArr: Date.parse(b.scheduledArrival ?? leg.scheduledEndTime), line: saneLine({ ...seg, from: a, to: b }, g),
    });
  }
  return { id: leg.tripId, name: (leg.routeShortName || leg.displayName || 'Train').replace(/ \(\d+\)$/, ''), g, mode: leg.mode, live: !!leg.realTime, segs };
}

// Der Planer macht bei Startzeit in der Vergangenheit manchmal Schleifen (erst weg, dann zurück zum Start).
// Deshalb: nur Züge (U-Bahn, Tram, Bus als Zubringer vorne und hinten weg), ab dem letzten Zug, der in Startnähe losfährt.
const FEEDER = new Set(['SUBWAY', 'METRO', 'TRAM', 'BUS', 'COACH', 'FERRY']);
function trim(it, from) {
  let legs = it.legs.filter((l) => MODE[l.mode] && l.tripId);
  while (legs.length > 1 && FEEDER.has(legs[0].mode)) legs = legs.slice(1);
  while (legs.length > 1 && FEEDER.has(legs.at(-1).mode)) legs = legs.slice(0, -1);
  const start = legs.findLastIndex((l) => meters(l.from.lat, l.from.lon, from[0], from[1]) < 6000);
  return start > 0 ? legs.slice(start) : legs;
}

export async function route({ from, to }) {
  const key = `trains-route-${from.map((v) => v.toFixed(3))}-${to.map((v) => v.toFixed(3))}`;
  const e = await cached(key, 2 * 60e3, async () => {
    const ask = (ms) => {
      const time = new Date(Date.now() + ms).toISOString().slice(0, 19) + 'Z';
      const q = `fromPlace=${from.join(',')}&toPlace=${to.join(',')}&time=${time}&numItineraries=6&maxTransfers=3&maxPreTransitTime=1800&maxPostTransitTime=1800`;
      // Nur, was im gefragten Zeitraum losfährt (der Planer springt sonst auch mal auf übermorgen).
      const ok = (it) => Math.abs(Date.parse(it.startTime) - (Date.now() + ms)) < 3 * 3600e3;
      return get(`https://api.transitous.org/api/v5/plan?${q}`, { timeout: 30000 }).then((p) => (p.itineraries ?? []).filter(ok));
    };
    // vor 2,5 h: was schon unterwegs ist; ab jetzt: die nächsten Abfahrten
    const [before, ahead] = await Promise.all([ask(-150 * 60e3), ask(0)]);
    const seen = new Set(), out = [];
    for (const it of [...before, ...ahead]) {
      const legs = trim(it, from);
      const sig = legs.map((l) => l.tripId).join('|');
      if (!legs.length || seen.has(sig) || Date.parse(legs.at(-1).endTime) <= Date.now()) continue;
      seen.add(sig);
      out.push({
        transfers: legs.length - 1,
        legs: legs.map((leg) => ({
          line: (leg.routeShortName || leg.displayName || 'Train').replace(/ \(\d+\)$/, ''), toward: leg.headsign, from: leg.from.name, to: leg.to.name,
          dep: Date.parse(leg.startTime), arr: Date.parse(leg.endTime), delay_min: leg.realTime ? Math.round((Date.parse(leg.endTime) - Date.parse(leg.scheduledEndTime)) / 60e3) : null, trip: tripFromLeg(leg),
        })),
      });
    }
    return out.sort((a, b) => a.legs[0].dep - b.legs[0].dep).slice(0, 5);
  });
  if (e.error && !e.value) throw new Error('Transitous unreachable');
  return { time: Date.now(), list: e.value ?? [] };
}
