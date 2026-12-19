// UNWETTER UND AMTLICHE WARNUNGEN, alles mit Ort (Punkt) und wenn möglich Fläche (Umriss).
// - USA: Warnungen des National Weather Service (Tornado, Gewitter, Flut, Winter, Hitze …). Viele Warnungen
//   haben keine eigene Fläche, nur Landkreise/Zonen. Deren Umriss holen wir nach und merken ihn uns 30 Tage.
// - USA: gemeldete Tornados von heute und gestern (Storm Prediction Center)
// - Wirbelstürme weltweit: NHC (Atlantik/Pazifik) und GDACS (alle Meere, dazu Fluten, Vulkane, Dürren, Waldbrände)
// - Deutschland: amtliche Warnungen des Deutschen Wetterdienstes mit Fläche
// - USA: Luftraumsperren (TFR) der FAA, z. B. Raketenstarts, Sicherheitszonen. Nur das, was die FAA selbst veröffentlicht.
import fs from 'node:fs';
import path from 'node:path';
import { cached, DATA_DIR, get, report } from '../util.js';

report('nws', { name: 'US National Weather Service', what: 'Official weather warnings in the USA', every: 'every 5 min', link: 'https://www.weather.gov/alerts' });
report('spc', { name: 'NOAA Storm Prediction Center', what: 'Reported tornadoes today and yesterday', every: 'every 10 min', link: 'https://www.spc.noaa.gov/climo/reports/' });
report('nhc', { name: 'NOAA National Hurricane Center', what: 'Active hurricanes and tropical storms', every: 'every 15 min', link: 'https://www.nhc.noaa.gov' });
report('gdacs-map', { name: 'GDACS', what: 'Cyclones, floods, volcanoes, droughts, wildfires worldwide', every: 'every 30 min', link: 'https://www.gdacs.org' });
report('dwd', { name: 'Deutscher Wetterdienst', what: 'Official weather warnings in Germany', every: 'every 5 min', link: 'https://www.dwd.de/warnungen' });
report('faa-tfr', { name: 'FAA Temporary Flight Restrictions', what: 'Restricted airspace in the USA (launches, security zones)', every: 'every 15 min', link: 'https://tfr.faa.gov' });

const SEV = { Extreme: 'Extreme', Severe: 'Severe', Moderate: 'Moderate', Minor: 'Minor' };
const sev = (s) => SEV[s] ?? 'Unknown';

// Art der Warnung aus dem Namen. Reihenfolge zählt.
const KINDS = [
  ['tornado', /tornado|windhose/i],
  ['tropical', /hurricane|tropical|typhoon|cyclone|orkan.*tropisch|storm surge/i],
  ['thunder', /thunderstorm|gewitter|hagel|hail|lightning|severe weather statement/i],
  ['flood', /flood|hochwasser|überschwemm|starkregen|dauerregen|tsunami/i],
  ['winter', /winter|snow|blizzard|ice|frost|freez|cold|schnee|glätte|glatteis|tauwetter|kälte|chill|sleet/i],
  ['wind', /wind|gale|storm|sturm|orkan|böen|surf|seas|small craft|rip current|marine/i],
  ['heat', /heat|hitze|fire|red flag|uv|waldbrand|wildfire/i],
  ['fog', /fog|nebel|smoke|dust|air quality|ash/i],
];
export const kindOf = (text) => KINDS.find(([, re]) => re.test(text))?.[0] ?? 'other';

// Umriss verkleinern: höchstens n Punkte je Ring, Koordinaten auf 3 Stellen
function slim(ring, n = 120) {
  const step = Math.max(1, Math.ceil(ring.length / n)), out = [];
  for (let i = 0; i < ring.length; i += step) out.push(+ring[i][0].toFixed(3), +ring[i][1].toFixed(3));
  const last = ring.at(-1);
  if (out.at(-2) !== +last[0].toFixed(3) || out.at(-1) !== +last[1].toFixed(3)) out.push(+last[0].toFixed(3), +last[1].toFixed(3));
  return out;
}
export function rings(geom, n) {
  if (!geom) return [];
  const polys = geom.type === 'Polygon' ? [geom.coordinates] : geom.type === 'MultiPolygon' ? geom.coordinates : [];
  return polys.map((p) => slim(p[0], n)).filter((r) => r.length >= 6);
}
// Mittelpunkt (einfach: Mittel der Eckpunkte des größten Rings)
export function center(list) {
  const big = list.reduce((a, b) => (b.length > (a?.length ?? 0) ? b : a), null);
  if (!big) return null;
  let x = 0, y = 0;
  for (let i = 0; i < big.length; i += 2) { x += big[i]; y += big[i + 1]; }
  return { lon: +(x / (big.length / 2)).toFixed(3), lat: +(y / (big.length / 2)).toFixed(3) };
}

// ---------- USA: National Weather Service ----------
// Umrisse der Zonen merken wir uns in einer Datei (ändern sich praktisch nie)
const ZONE_FILE = path.join(DATA_DIR, 'nws-zones.json');
let zoneStore = null;
const failedZones = new Set();
async function zoneShapes(urls, budget) {
  if (!zoneStore) { try { zoneStore = JSON.parse(fs.readFileSync(ZONE_FILE, 'utf8')); } catch { zoneStore = {}; } }
  const missing = [...new Set(urls)].filter((u) => !(u in zoneStore) && !failedZones.has(u) && /^https:\/\/api\.weather\.gov\/zones\//.test(u)).slice(0, budget);
  for (let i = 0; i < missing.length; i += 4) { // vier gleichzeitig, das hält api.weather.gov gut aus
    await Promise.all(missing.slice(i, i + 4).map(async (u) => {
      try { const z = await get(u, { timeout: 15000, headers: { Accept: 'application/geo+json' } }); zoneStore[u] = rings(z.geometry, 60); } catch { failedZones.add(u); }
    }));
  }
  if (missing.length) fs.writeFileSync(ZONE_FILE, JSON.stringify(zoneStore));
  return zoneStore;
}

export function nwsAlerts(d, shapes = {}) {
  const out = [];
  for (const { id, geometry, properties: p } of d.features ?? []) {
    let area = rings(geometry);
    if (!area.length) area = (p.affectedZones ?? []).flatMap((u) => shapes[u] ?? []);
    const c = center(area);
    if (!c) continue;
    out.push({
      id: `nws-${id.split('/').pop()}`, g: kindOf(p.event), sev: sev(p.severity), title: p.event, area: p.areaDesc, head: p.headline,
      text: (p.description || '').slice(0, 1500), todo: (p.instruction || '').slice(0, 600), from: Date.parse(p.onset || p.effective), to: Date.parse(p.ends || p.expires),
      by: p.senderName, country: 'USA', src: 'NWS', link: `https://alerts.weather.gov/search?id=${encodeURIComponent(p.id)}`, ...c, poly: area,
    });
  }
  return out;
}
async function nws() {
  const e = await cached('severe-nws', 5 * 60e3, async () => {
    const d = await get('https://api.weather.gov/alerts/active?status=actual&message_type=alert,update', { timeout: 45000, headers: { Accept: 'application/geo+json' } });
    // Erst die schweren Warnungen mit Umriss versorgen, dann die übrigen
    const need = (d.features ?? []).filter((f) => !f.geometry).sort((a, b) => (b.properties.severity === 'Extreme') - (a.properties.severity === 'Extreme') || (b.properties.severity === 'Severe') - (a.properties.severity === 'Severe'));
    const shapes = await zoneShapes(need.flatMap((f) => f.properties.affectedZones ?? []), 80);
    return nwsAlerts(d, shapes);
  }, { retry: 2 * 60e3 });
  report('nws', { ok: !e.error, last: e.time, count: e.value.length, error: e.error?.message ?? null });
  return e.value;
}

// ---------- USA: gemeldete Tornados ----------
export function spcTornadoes(csv, day) {
  const out = [];
  for (const line of csv.split(/\r?\n/).slice(1)) {
    const m = /^(\d{4}),([^,]*),(.*?),([^,]*),([A-Z]{2}),(-?[\d.]+),(-?[\d.]+),(.*)$/.exec(line.trim());
    if (!m) continue;
    const [, time, scale, place, county, state, lat, lon, note] = m;
    out.push({
      id: `spc-${day}-${time}-${lat}-${lon}`, g: 'tornado', sev: /EF?[3-5]/i.test(scale) ? 'Extreme' : 'Severe', title: `Tornado reported${scale && scale !== 'UNK' ? ` (${scale})` : ''}`,
      area: `${place}, ${county} County, ${state}`, head: `${day === 'today' ? 'Today' : 'Yesterday'} ${time.slice(0, 2)}:${time.slice(2)} UTC`,
      text: note.replace(/^"|"$/g, '').slice(0, 800), country: 'USA', src: 'SPC storm reports', by: 'NOAA Storm Prediction Center',
      link: `https://www.spc.noaa.gov/climo/reports/${day}.html`, lat: +lat, lon: +lon, poly: [], report: true,
    });
  }
  return out;
}
async function spc() {
  const e = await cached('severe-spc', 10 * 60e3, async () => {
    const [a, b] = await Promise.all(['today', 'yesterday'].map((d) => get(`https://www.spc.noaa.gov/climo/reports/${d}_filtered_torn.csv`, { type: 'text', timeout: 20000 }).then((x) => spcTornadoes(x, d))));
    return [...a, ...b];
  }, { retry: 5 * 60e3 });
  report('spc', { ok: !e.error, last: e.time, count: e.value.length, error: e.error?.message ?? null });
  return e.value;
}

// ---------- Wirbelstürme: NHC ----------
export function nhcStorms(d) {
  const CLASS = { HU: 'Hurricane', TS: 'Tropical storm', TD: 'Tropical depression', STS: 'Subtropical storm', STD: 'Subtropical depression', PTC: 'Potential tropical cyclone', PC: 'Post-tropical cyclone' };
  return (d.activeStorms ?? []).map((s) => ({
    id: `nhc-${s.id}`, g: 'tropical', sev: s.classification === 'HU' ? 'Extreme' : s.classification === 'TS' ? 'Severe' : 'Moderate',
    title: `${CLASS[s.classification] ?? 'Storm'} ${s.name}`, area: s.binNumber || '', head: `${s.intensity ?? '?'} kn, ${s.pressure ?? '?'} mb, moving ${s.movementDir ?? '?'}° at ${s.movementSpeed ?? '?'} kn`,
    from: Date.parse(s.lastUpdate), src: 'NHC', by: 'NOAA National Hurricane Center', link: s.publicAdvisory?.url || 'https://www.nhc.noaa.gov',
    lat: s.latitudeNumeric, lon: s.longitudeNumeric, poly: [], kn: s.intensity,
  })).filter((s) => Number.isFinite(s.lat));
}
async function nhc() {
  const e = await cached('severe-nhc', 15 * 60e3, async () => nhcStorms(await get('https://www.nhc.noaa.gov/CurrentStorms.json', { timeout: 20000 })), { retry: 5 * 60e3 });
  report('nhc', { ok: !e.error, last: e.time, count: e.value.length, error: e.error?.message ?? null });
  return e.value;
}

// ---------- Weltweit: GDACS ----------
const GD = { TC: ['tropical', 'Tropical cyclone'], FL: ['flood', 'Flood'], VO: ['volcano', 'Volcano'], DR: ['drought', 'Drought'], WF: ['heat', 'Wildfire'] };
const GD_SEV = { Red: 'Extreme', Orange: 'Severe', Green: 'Moderate' };
export function gdacsEvents(d, now = Date.now()) {
  const utc = (s) => Date.parse(/Z|[+-]\d\d:?\d\d$/.test(s) ? s : `${s}Z`);
  return (d.features ?? []).filter(({ properties: p }) => GD[p.eventtype] && now - utc(p.todate) < (p.eventtype === 'DR' ? 10 : 2) * 24 * 3600e3).map(({ geometry: g, properties: p }) => ({
    id: `gdacs-${p.eventtype}-${p.eventid}`, g: GD[p.eventtype][0], sev: GD_SEV[p.alertlevel] ?? 'Minor',
    title: (() => { const n = (p.name || '').replace(/\s+/g, ' ').trim(); return n.toLowerCase().includes(GD[p.eventtype][1].toLowerCase()) ? n : `${GD[p.eventtype][1]} ${n}`.trim(); })(), area: (p.country || '').replace(/,\s*$/, ''),
    head: (p.htmldescription || p.description || '').replace(/<[^>]+>/g, '').slice(0, 300), from: utc(p.fromdate), to: utc(p.todate),
    src: 'GDACS', by: 'GDACS (UN, EU)', country: (p.country || '').replace(/,\s*$/, ''), link: p.url?.report || 'https://www.gdacs.org',
    lat: g.coordinates[1], lon: g.coordinates[0], poly: [],
  }));
}
async function gdacs() {
  const e = await cached('severe-gdacs', 30 * 60e3, async () => {
    // GDACS gibt höchstens 100 Treffer: schwere Ereignisse der letzten 10 Tage, grüne (kleine) nur Stürme, Fluten, Vulkane der letzten 3 Tage
    const day = (n) => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10), base = 'https://www.gdacs.org/gdacsapi/api/events/geteventlist/SEARCH';
    const [big, small] = await Promise.all([
      get(`${base}?eventlist=TC;FL;VO;DR;WF&alertlevel=Orange;Red&fromdate=${day(10)}&todate=${day(-1)}`, { timeout: 30000 }),
      get(`${base}?eventlist=TC;FL;VO&alertlevel=Green&fromdate=${day(3)}&todate=${day(-1)}`, { timeout: 30000 }).catch(() => ({ features: [] })),
    ]);
    return gdacsEvents({ features: [...(big.features ?? []), ...(small.features ?? [])] });
  }, { disk: true, retry: 5 * 60e3 });
  report('gdacs-map', { ok: !e.error, last: e.time, count: e.value.length, error: e.error?.message ?? null });
  return e.value;
}

// ---------- Deutschland: DWD ----------
const DWD_KIND = { GEWITTER: 'thunder', WIND: 'wind', SCHNEE: 'winter', GLATTEIS: 'winter', FROST: 'winter', TAUWETTER: 'winter', REGEN: 'flood', NEBEL: 'fog', HITZE: 'heat', UV: 'heat' };
export function dwdWarnings(d) {
  return (d.features ?? []).map(({ id, geometry, properties: p }) => {
    const poly = rings(geometry, 80), c = center(poly);
    return c && {
      id: `dwd-${p.IDENTIFIER?.split('.').slice(-2, -1)[0] ?? id}`, g: DWD_KIND[p.EC_GROUP?.split(';')[0]] ?? kindOf(p.EVENT || ''), sev: sev(p.SEVERITY),
      title: p.HEADLINE?.replace(/^Amtliche (UNWETTER)?WARNUNG vor /i, '') || p.EVENT, area: p.AREADESC || 'Germany', head: p.HEADLINE, text: (p.DESCRIPTION || '').slice(0, 1200), todo: (p.INSTRUCTION || '').slice(0, 600),
      from: Date.parse(p.ONSET), to: Date.parse(p.EXPIRES), src: 'DWD', by: 'Deutscher Wetterdienst', country: 'Germany', link: 'https://www.dwd.de/warnungen', ...c, poly,
    };
  }).filter(Boolean);
}
async function dwd() {
  const e = await cached('severe-dwd', 5 * 60e3, async () => {
    const buf = await get('https://maps.dwd.de/geoserver/dwd/ows?service=WFS&version=2.0.0&request=GetFeature&typeName=dwd:Warnungen_Gemeinden_vereinigt&outputFormat=application/json', { type: 'buffer', timeout: 45000 });
    let text = buf.toString('utf8');
    if (text.includes('\uFFFD')) text = buf.toString('latin1');
    return dwdWarnings(JSON.parse(text));
  }, { retry: 2 * 60e3 });
  report('dwd', { ok: !e.error, last: e.time, count: e.value.length, error: e.error?.message ?? null });
  return e.value;
}

// ---------- USA: Luftraumsperren ----------
export function tfrAreas(list, shapes) {
  const byId = new Map(list.map((x) => [x.notam_id, x]));
  const out = [];
  for (const f of shapes.features ?? []) {
    const nid = (f.properties.NOTAM_KEY || '').split('-')[0], info = byId.get(nid);
    if (!info) continue; // nur die, die gerade gelten
    const poly = rings(f.geometry, 100), c = center(poly);
    if (!c) continue;
    out.push({
      id: `tfr-${f.id ?? nid}`, g: 'airspace', sev: info.type === 'SECURITY' || info.type === 'SPACE OPERATIONS' ? 'Severe' : 'Moderate',
      title: `${info.type.charAt(0)}${info.type.slice(1).toLowerCase()} (TFR ${nid})`, area: info.description, head: f.properties.TITLE, from: Date.parse(info.creation_date),
      src: 'FAA', by: `FAA ${info.facility}`, country: 'USA', link: `https://tfr.faa.gov/tfr3/?page=detail_${nid.replace('/', '_')}`, ...c, poly,
    });
  }
  return out;
}
async function tfr() {
  const e = await cached('severe-tfr', 15 * 60e3, async () => {
    const [list, shapes] = await Promise.all([
      get('https://tfr.faa.gov/tfrapi/exportTfrList', { timeout: 20000 }),
      get('https://tfr.faa.gov/geoserver/TFR/ows?service=WFS&version=1.1.0&request=GetFeature&typeName=TFR:V_TFR_LOC&maxFeatures=500&outputFormat=application/json&srsname=EPSG:4326', { timeout: 30000 }),
    ]);
    return tfrAreas(list, shapes);
  }, { retry: 5 * 60e3 });
  report('faa-tfr', { ok: !e.error, last: e.time, count: e.value.length, error: e.error?.message ?? null });
  return e.value;
}

export async function severe() {
  const parts = await Promise.allSettled([nws(), spc(), nhc(), gdacs(), dwd(), tfr()]);
  const list = parts.flatMap((p) => (p.status === 'fulfilled' ? p.value : []));
  return { time: Date.now(), list };
}
