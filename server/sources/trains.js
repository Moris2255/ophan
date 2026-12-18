// ZÜGE
// GPS live: Finnland (Digitraffic) und USA/Kanada (Amtraker), immer geladen.
// Rest der Welt: Transitous, aus Fahrplan + Verspätung berechnet, nur im Ausschnitt.
// Transitous ist ein Freiwilligen-Dienst: nur nicht-kommerziell und sparsam abfragen.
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
  METRO: 'city', SUBURBAN: 'city', SUBWAY: 'city', TRAM: 'city',
};

// Aus Teilstücken (Halt -> Halt) wird je Fahrt ein Zug mit sortierten Abschnitten.
export function mergeTrips(segments) {
  const trips = new Map();
  for (const s of segments) {
    const g = MODE[s.mode], trip = s.trips?.[0];
    if (!g || !trip || !s.polyline) continue;
    if (/_(us-Amtrak|ca-Viarail)_/.test(trip.tripId)) continue; // gibt es schon mit echtem GPS
    let t = trips.get(trip.tripId);
    if (!t) trips.set(trip.tripId, (t = { id: trip.tripId, name: (trip.routeShortName || trip.displayName || 'Train').replace(/ \(\d+\)$/, ''), g, mode: s.mode, live: false, segs: [] }));
    t.live ||= !!s.realTime;
    t.segs.push({
      from: s.from.name, to: s.to.name, dep: Date.parse(s.departure), arr: Date.parse(s.arrival),
      sArr: Date.parse(s.scheduledArrival), line: s.polyline,
    });
  }
  for (const t of trips.values()) t.segs.sort((a, b) => a.dep - b.dep);
  return [...trips.values()];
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
