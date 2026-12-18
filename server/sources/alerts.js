// MELDUNGEN: was gerade auf der Welt passiert.
// - Flugzeuge mit Notfall-Code (Squawk 7500/7600/7700) über adsb.fi, ersatzweise adsb.lol
// - Erdbeben ab Stärke 5 der letzten 24 h (USGS)
// - Wirbelstürme, Fluten, Vulkane und Waldbrände mit Warnstufe Orange/Rot (GDACS, EU/UN)
import { cached, get, report } from '../util.js';
import * as watch from '../watch.js';

report('squawk', { name: 'adsb.fi (emergency codes)', what: 'Aircraft squawking 7500, 7600 or 7700', every: 'every minute', link: 'https://adsb.fi' });
report('usgs', { name: 'USGS Earthquakes', what: 'Earthquakes from magnitude 5', every: 'every 5 min', link: 'https://earthquake.usgs.gov' });
report('gdacs', { name: 'GDACS', what: 'Storms, floods, volcanoes and wildfires', every: 'every 30 min', link: 'https://www.gdacs.org' });

export const SQUAWKS = { 7500: ['red', 'Unlawful interference'], 7600: ['orange', 'Radio failure'], 7700: ['red', 'General emergency'] };
const FT = 0.3048, sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const firstSeen = new Map(); // damit die Zeit einer Meldung beim nächsten Abruf nicht springt

export function squawkAlerts(list, now = Date.now()) {
  return list.filter((a) => SQUAWKS[a.squawk] && a.lat != null && a.lon != null).map((a) => {
    const id = `sq-${a.hex.replace('~', '')}-${a.squawk}`;
    if (!firstSeen.has(id)) firstSeen.set(id, now);
    const [level, meaning] = SQUAWKS[a.squawk];
    return {
      id, kind: 'squawk', level, code: a.squawk, meaning, t: firstSeen.get(id),
      title: (a.flight || '').trim() || a.r || a.hex.toUpperCase(), type: a.desc || a.t || '',
      alt: a.alt_baro === 'ground' ? 0 : Math.round((a.alt_geom ?? a.alt_baro ?? 0) * FT),
      lat: a.lat, lon: a.lon, ref: { layer: 'flights', id: a.hex.replace('~', '') },
    };
  });
}

async function squawks() {
  const e = await cached('alerts-squawk', 60e3, async () => {
    const all = [];
    for (const code of Object.keys(SQUAWKS)) {
      let d = null;
      for (const url of [`https://opendata.adsb.fi/api/v2/sqk/${code}`, `https://api.adsb.lol/v2/sqk/${code}`]) {
        try { d = await get(url, { timeout: 10000 }); if (d?.ac) break; } catch { /* nächste Quelle */ }
      }
      if (!d?.ac) throw new Error('no response');
      all.push(...d.ac);
      await sleep(1100); // adsb.fi: höchstens eine Abfrage pro Sekunde
    }
    return squawkAlerts(all);
  }, { retry: 60e3 });
  report('squawk', { ok: !e.error, last: e.time, count: e.value.length, error: e.error?.message ?? null });
  return e.value;
}

export function quakeAlerts(d, min = 5) {
  return d.features.filter((f) => f.properties.mag >= min).map(({ id, properties: p, geometry: g }) => ({
    id: `eq-${id}`, kind: 'quake', level: p.mag >= 6.5 || p.alert === 'red' || p.alert === 'orange' ? 'red' : p.mag >= 6 ? 'orange' : 'yellow',
    mag: Math.round(p.mag * 10) / 10, place: p.place || '', depth: Math.round(g.coordinates[2]), tsunami: !!p.tsunami, t: p.time,
    lat: g.coordinates[1], lon: g.coordinates[0], link: p.url,
  }));
}

async function quakes() {
  const e = await cached('alerts-quakes', 5 * 60e3, async () => quakeAlerts(await get('https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/4.5_day.geojson'), 4.5), { retry: 60e3 });
  report('usgs', { ok: !e.error, last: e.time, count: e.value.filter((q) => q.mag >= 5).length, error: e.error?.message ?? null });
  return e.value ?? []; // ab 4,5: eigene Wachen dürfen tiefer gehen als die Glocke
}

const KINDS = { TC: 'storm', FL: 'flood', VO: 'volcano', WF: 'wildfire' };
export function disasterAlerts(d, now = Date.now()) {
  const utc = (s) => Date.parse(/Z|[+-]\d\d:?\d\d$/.test(s) ? s : `${s}Z`);
  return d.features.map(({ geometry: g, properties: p }) => ({ g, p, kind: KINDS[p.eventtype], to: utc(p.todate) }))
    .filter(({ kind, to }) => kind && now - to < 3 * 24 * 3600e3) // nur was noch läuft oder gerade vorbei ist
    .map(({ g, p, kind, to }) => ({
      id: `gd-${p.eventtype}-${p.eventid}`, kind, level: p.alertlevel === 'Red' ? 'red' : 'orange',
      name: (p.name || p.eventname || '').replace(/\s+/g, ' ').trim(), country: (p.country || '').replace(/,\s*$/, ''),
      t: utc(p.datemodified || p.fromdate) || to, from: utc(p.fromdate), lat: g.coordinates[1], lon: g.coordinates[0],
      link: p.url?.report || `https://www.gdacs.org/report.aspx?eventtype=${p.eventtype}&eventid=${p.eventid}`,
    }));
}

async function disasters() {
  const e = await cached('alerts-gdacs', 30 * 60e3, async () => disasterAlerts(
    await get('https://www.gdacs.org/gdacsapi/api/events/geteventlist/SEARCH?eventlist=TC;FL;VO;WF&alertlevel=Orange;Red', { timeout: 30000 })), { disk: true, retry: 5 * 60e3 });
  report('gdacs', { ok: !e.error, last: e.time, count: e.value.length, error: e.error?.message ?? null });
  return e.value;
}

export async function alerts() {
  const [sq, eq, gd] = (await Promise.allSettled([squawks(), quakes(), disasters()])).map((p) => (p.status === 'fulfilled' ? p.value : []));
  const own = await watch.check({ quakes: eq, disasters: gd }).catch(() => []);
  const list = [...own, ...sq, ...eq.filter((q) => q.mag >= 5), ...gd];
  return { time: Date.now(), list: list.sort((a, b) => b.t - a.t) };
}
