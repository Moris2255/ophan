import fs from 'node:fs';
import path from 'node:path';
import { cached, DATA_DIR, get, report } from '../util.js';
import { enrich, ready, whenReady } from './aircraftdb.js';
import { Sky, TILES } from './flights-sky.js';
import * as paths from './trails.js';

const FT = 0.3048, KT = 0.514444;
report('adsb', { name: 'adsb.fi / adsb.lol', what: 'Flights worldwide, area by area', every: 'busy areas every few minutes, the current view every 6 s', link: 'https://adsb.fi' });
report('opensky', { name: 'OpenSky Network', what: 'Flights worldwide', every: 'every 15 min', link: 'https://opensky-network.org' });

const FILE = path.join(DATA_DIR, 'flights-sky.json');
const sky = new Sky(TILES);
const wait = (ms) => new Promise((r) => { setTimeout(r, ms).unref?.(); });

const AREA = [
  { id: 'adsb.fi', url: (la, lo, r) => `https://opendata.adsb.fi/api/v3/lat/${la}/lon/${lo}/dist/${r}` },
  { id: 'adsb.lol', url: (la, lo, r) => `https://api.adsb.lol/v2/lat/${la}/lon/${lo}/dist/${r}` },
];
const rest = new Map();
let free = 0;
export async function turn() {
  const at = Math.max(Date.now(), free);
  free = at + 1250;
  if (at > Date.now()) await wait(at - Date.now());
}
async function area(la, lo, r, from = AREA) {
  let error;
  for (const s of from) {
    if (rest.get(s.id) > Date.now()) { error ??= new Error('Daily limit reached, keeping the last data'); continue; }
    if (s.id === 'adsb.fi') await turn();
    try { return normalize(await get(s.url(la, lo, r), { timeout: 10000 })).map((f) => ({ ...f, src: s.id })); } catch (err) {
      error = err;
      if (/HTTP 4/.test(err.message)) rest.set(s.id, Date.now() + Math.max(20e3, err.retry ?? 0));
    }
  }
  throw error;
}

async function openSky() {
  const e = await cached('flights-world', 15 * 60e3, async () => {
    const d = await get('https://opensky-network.org/api/states/all');
    return d.states.filter((s) => s[5] != null && s[6] != null).map((s) => ({
      id: s[0], cs: (s[1] || '').trim(), country: s[2], t: (s[3] ?? s[4]) * 1000, lon: s[5], lat: s[6], ground: s[8],
      alt: s[8] ? 0 : (s[13] ?? s[7] ?? 0), gs: s[9] ?? 0, trk: s[10] ?? 0, vr: s[11] ?? 0, sq: s[14] || '', src: 'OpenSky',
    }));
  }, { disk: true, retry: 5 * 60e3 }).catch((err) => { report('opensky', { ok: false, error: limit(err) }); throw err; });
  report('opensky', { ok: !e.error, last: e.time, count: e.value.length, error: e.error && limit(e.error) });
  if (e.time !== sky.openSky) { sky.openSky = e.time; const list = enrich(e.value); sky.take(list); trail(list); }
}
const limit = (err) => (err.message === 'HTTP 429' ? 'Daily limit reached, keeping the last data' : err.message);

let wanted = 0, calm = false, running = false;
async function sweep() {
  if (running) return;
  running = true;
  let saved = Date.now();
  while (Date.now() - wanted < 2 * 60e3) {
    const t = sky.next(), from = Date.now();
    if (!t) { await wait(2000); continue; }
    try {
      const list = enrich(await area(t.lat, t.lon, 250, AREA.slice(0, 1)));
      sky.area(t, list); trail(list);
      report('adsb', { ok: true, last: Date.now(), count: sky.planes.size, error: null });
    } catch (err) {
      sky.missed(t);
      report('adsb', { ok: false, error: limit(err) });
      await wait(Math.max(5000, (rest.get('adsb.fi') ?? 0) - Date.now()));
    }
    if (!sky.filling && Date.now() - saved > 60e3) { saved = Date.now(); save(); paths.save(); }
    await wait(Math.max(0, from + (sky.filling ? 1300 : calm ? 4000 : 2000) - Date.now()));
  }
  save(); paths.save(true);
  running = false;
}
const save = () => fs.promises.writeFile(FILE, JSON.stringify(sky.pack())).catch(() => {});

const trail = (list) => { if (ready()) paths.trails.note(list); };
let opened = false;
export async function world(since = 0, shown = true) {
  if (!opened) {
    opened = true;
    try { sky.unpack(JSON.parse(fs.readFileSync(FILE, 'utf8'))); } catch {}
    paths.open();
    whenReady().then((ok) => {
      if (!ok) return;
      const list = enrich([...sky.planes.values()]), now = Date.now();
      for (const f of list) f.at = now;
      trail(list);
    });
  }
  wanted = Date.now();
  calm = !shown;
  sweep();
  openSky().catch(() => {});
  return sky.since(since);
}

export function normalize(d) {
  const now = d.now ? (d.now > 1e12 ? d.now : d.now * 1000) : Date.now();
  return (d.ac || []).filter((a) => a.lat != null && a.lon != null).map((a) => {
    const ground = a.alt_baro === 'ground';
    return {
      id: a.hex.replace('~', ''), cs: (a.flight || '').trim(), reg: a.r || '', type: a.t || '', desc: a.desc || '',
      lat: a.lat, lon: a.lon, t: now - (a.seen_pos || 0) * 1000, ground,
      alt: ground ? 0 : (a.alt_geom ?? a.alt_baro ?? 0) * FT, gs: (a.gs ?? 0) * KT,
      trk: a.track ?? a.true_heading ?? 0, vr: ((a.baro_rate ?? a.geom_rate ?? 0) * FT) / 60, sq: a.squawk || '', cat: a.category || '',
    };
  });
}

export async function near(lat, lon, radiusNm) {
  const la = lat.toFixed(1), lo = lon.toFixed(1), r = Math.min(250, Math.max(10, Math.ceil(radiusNm / 10) * 10));
  const e = await cached(`flights-${la}-${lo}-${r}`, 4500, async () => {
    const list = enrich(await area(la, lo, r));
    sky.take(list); trail(list);
    return list;
  }, { retry: 10000 }).catch((err) => { report('adsb', { ok: false, error: limit(err) }); throw err; });
  report('adsb', { ok: !e.error, last: e.time, count: Math.max(sky.planes.size, e.value.length), error: e.error ? limit(e.error) : null });
  return { time: e.time, lat: +la, lon: +lo, r, list: e.value };
}

export async function info(hex, callsign) {
  const ask = async (kind, id) => {
    if (!id) return null;
    try {
      const e = await cached(`adsbdb-${kind}-${id}`, 6 * 3600e3, async () => {
        try { return (await get(`https://api.adsbdb.com/v0/${kind}/${encodeURIComponent(id)}`, { timeout: 8000 })).response; }
        catch (err) { if (err.message === 'HTTP 404') return null; throw err; }
      });
      return e.value;
    } catch { return null; }
  };
  const [a, r] = await Promise.all([ask('aircraft', hex), ask('callsign', callsign)]);
  return { aircraft: a?.aircraft ?? null, route: r?.flightroute ?? null };
}
