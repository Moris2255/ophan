// FLÜGE
// Weltweit: OpenSky (ohne Konto ca. 100 Abrufe am Tag, darum nur alle 15 Minuten).
// Rund um die Kamera: adsb.lol, Ersatz adsb.fi (alle paar Sekunden).
import { cached, get, report } from '../util.js';
import { enrich } from './aircraftdb.js';

const FT = 0.3048, KT = 0.514444;
report('opensky', { name: 'OpenSky Network', what: 'Flights worldwide', every: 'every 15 min', link: 'https://opensky-network.org' });
report('adsb', { name: 'adsb.lol / adsb.fi', what: 'Flights in view', every: 'every 6 s when zoomed in', link: 'https://adsb.lol' });

export async function world() {
  const e = await cached('flights-world', 15 * 60e3, async () => {
    const d = await get('https://opensky-network.org/api/states/all');
    return d.states.filter((s) => s[5] != null && s[6] != null).map((s) => ({
      id: s[0], cs: (s[1] || '').trim(), country: s[2], t: (s[3] ?? s[4]) * 1000, lon: s[5], lat: s[6], ground: s[8],
      alt: s[8] ? 0 : (s[13] ?? s[7] ?? 0), gs: s[9] ?? 0, trk: s[10] ?? 0, vr: s[11] ?? 0, sq: s[14] || '',
    }));
  }, { disk: true, retry: 5 * 60e3 }).catch((err) => { report('opensky', { ok: false, error: err.message }); throw err; });
  const error = e.error && (e.error.message === 'HTTP 429' ? 'Daily limit reached, keeping the last data' : e.error.message);
  report('opensky', { ok: !error, last: e.time, count: e.value.length, error });
  return { time: e.time, list: enrich(e.value) };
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
  // Grob runden, damit kleine Kamerabewegungen keinen neuen Abruf auslösen.
  const la = lat.toFixed(1), lo = lon.toFixed(1), r = Math.min(250, Math.max(10, Math.ceil(radiusNm / 10) * 10));
  const e = await cached(`flights-${la}-${lo}-${r}`, 4500, async () => {
    const urls = [`https://api.adsb.lol/v2/lat/${la}/lon/${lo}/dist/${r}`, `https://opendata.adsb.fi/api/v3/lat/${la}/lon/${lo}/dist/${r}`];
    let error;
    for (const url of urls) {
      try { return normalize(await get(url, { timeout: 8000 })); } catch (err) { error = err; }
    }
    throw error;
  }, { retry: 10000 }).catch((err) => { report('adsb', { ok: false, error: err.message }); throw err; });
  report('adsb', { ok: !e.error, last: e.time, count: e.value.length, error: e.error?.message ?? null });
  return { time: e.time, lat: +la, lon: +lo, r, list: enrich(e.value) };
}

// Zusatzinfos zum angeklickten Flugzeug: Strecke, Airline, Foto.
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
