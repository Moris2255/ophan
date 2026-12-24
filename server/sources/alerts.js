import { cached, failed, get, report } from '../util.js';
import { visit } from '../seen.js';
import * as watch from '../watch.js';
import { turn } from './flights.js';
import { strikes } from './strikes.js';

report('squawk', { name: 'adsb.fi (emergency codes)', what: 'Aircraft squawking 7500, 7600 or 7700', every: 'every minute', link: 'https://adsb.fi' });
report('usgs', { name: 'USGS Earthquakes', what: 'Earthquakes from magnitude 5', every: 'every 5 min', link: 'https://earthquake.usgs.gov' });
report('gdacs', { name: 'GDACS', what: 'Storms, floods, volcanoes and wildfires', every: 'every 30 min', link: 'https://www.gdacs.org' });

export const SQUAWKS = { 7500: ['red', 'Unlawful interference'], 7600: ['orange', 'Radio failure'], 7700: ['red', 'General emergency'] };
const FT = 0.3048, sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function squawkAlerts(list, now = Date.now()) {
  return list.filter((a) => SQUAWKS[a.squawk] && a.lat != null && a.lon != null).map((a) => {
    const [level, meaning] = SQUAWKS[a.squawk];
    return {
      ...visit(`sq-${a.hex.replace('~', '')}-${a.squawk}`, now), kind: 'squawk', level, code: a.squawk, meaning,
      title: (a.flight || '').trim() || a.r || a.hex.toUpperCase(), type: a.desc || a.t || '',
      alt: a.alt_baro === 'ground' ? 0 : Math.round((a.alt_geom ?? a.alt_baro ?? 0) * FT),
      lat: a.lat, lon: a.lon, ref: { layer: 'flights', id: a.hex.replace('~', '') },
    };
  });
}

let spareAt = 0;
async function squawks() {
  const e = await cached('alerts-squawk', 60e3, async () => {
    const all = [], spare = Date.now() - spareAt > 10 * 60e3;
    for (const code of Object.keys(SQUAWKS)) {
      let d = null;
      for (const url of [`https://opendata.adsb.fi/api/v2/sqk/${code}`, `https://api.adsb.lol/v2/sqk/${code}`]) {
        if (url.includes('adsb.fi')) await turn(); else if (spare) spareAt = Date.now(); else continue;
        try { d = await get(url, { timeout: 10000 }); if (d?.ac) break; } catch {}
      }
      if (!d?.ac) throw new Error('no response');
      all.push(...d.ac);
      await sleep(1100);
    }
    return squawkAlerts(all);
  }, { retry: 60e3 }).catch(failed('squawk'));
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
  const e = await cached('alerts-quakes', 5 * 60e3, async () => quakeAlerts(await get('https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/4.5_day.geojson'), 4.5), { retry: 60e3 }).catch(failed('usgs'));
  report('usgs', { ok: !e.error, last: e.time, count: e.value.filter((q) => q.mag >= 5).length, error: e.error?.message ?? null });
  return e.value ?? [];
}

const KINDS = { TC: 'storm', FL: 'flood', VO: 'volcano', WF: 'wildfire' };
export function disasterAlerts(d, now = Date.now()) {
  const utc = (s) => Date.parse(/Z|[+-]\d\d:?\d\d$/.test(s) ? s : `${s}Z`);
  return d.features.map(({ geometry: g, properties: p }) => ({ g, p, kind: KINDS[p.eventtype], to: utc(p.todate) }))
    .filter(({ kind, to }) => kind && now - to < 3 * 24 * 3600e3)
    .map(({ g, p, kind, to }) => ({
      id: `gd-${p.eventtype}-${p.eventid}`, kind, level: p.alertlevel === 'Red' ? 'red' : 'orange',
      name: (p.name || p.eventname || '').replace(/\s+/g, ' ').trim(), country: (p.country || '').replace(/,\s*$/, ''),
      t: utc(p.datemodified || p.fromdate) || to, from: utc(p.fromdate), lat: g.coordinates[1], lon: g.coordinates[0],
      link: p.url?.report || `https://www.gdacs.org/report.aspx?eventtype=${p.eventtype}&eventid=${p.eventid}`,
    }));
}

async function disasters() {
  const e = await cached('alerts-gdacs', 30 * 60e3, async () => disasterAlerts(
    await get('https://www.gdacs.org/gdacsapi/api/events/geteventlist/SEARCH?eventlist=TC;FL;VO;WF&alertlevel=Orange;Red', { timeout: 30000 })), { disk: true, retry: 5 * 60e3 }).catch(failed('gdacs'));
  report('gdacs', { ok: !e.error, last: e.time, count: e.value.length, error: e.error?.message ?? null });
  return e.value;
}

let known = [];
const strikesSoon = () => Promise.race([strikes().then((l) => (known = l)), new Promise((r) => setTimeout(r, 2500)).then(() => known)]);
export async function alerts(withStrikes = true) {
  const [sq, eq, gd, st] = (await Promise.allSettled([squawks(), quakes(), disasters(), withStrikes ? strikesSoon() : []])).map((p) => (p.status === 'fulfilled' ? p.value : []));
  const own = await watch.check({ quakes: eq, disasters: gd }).catch(() => []);
  const list = [...own, ...sq, ...eq.filter((q) => q.mag >= 5), ...gd, ...st];
  return { time: Date.now(), list: list.sort((a, b) => b.t - a.t) };
}
