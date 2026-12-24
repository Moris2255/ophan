import zlib from 'node:zlib';
import { cached, get, report } from '../util.js';
import * as aurora from './aurora.js';

const GIBS = 'https://gibs.earthdata.nasa.gov';
const EUM = 'https://view.eumetsat.int/geoserver';
report('eumetsat', { name: 'EUMETSAT', what: 'Earth data: clouds of the whole world', every: 'when shown', link: 'https://view.eumetsat.int' });
report('gibs', { name: 'NASA GIBS', what: 'Earth data: satellite photos, fires, temperatures, snow, air', every: 'when shown', link: 'https://www.earthdata.nasa.gov/engage/open-data-services-software/earthdata-developer-portal/gibs-api' });

export const LAYERS = [
  { id: 'photo', name: 'Satellite photo', icon: 'camera', what: 'Real colour photo: clouds, snow, smoke, sand', res: '375 m', every: 'daily', stack: 3, fix: 'black', parts: [
    { id: 'VIIRS_NOAA20_CorrectedReflectance_TrueColor', by: 'VIIRS, NOAA-20', wms: true, max: 9 },
    { id: 'MODIS_Terra_CorrectedReflectance_TrueColor', by: 'MODIS, Terra', wms: true, max: 9 }] },
  { id: 'clouds', name: 'Clouds', icon: 'cloud', what: 'All clouds on Earth from five weather satellites. Bright = high and thick', res: '4 km', every: 'every 3 hours', live: true, fix: 'clouds', parts: [
    { id: 'mumi:worldcloudmap_ir108', by: 'Meteosat, GOES, Himawari', eum: true, max: 6 }] },
  { id: 'night', name: 'Earth at night', icon: 'moon', what: 'City lights and light pollution. Clouds and moonlight are already removed', res: '500 m', every: 'daily', fix: 'glow', parts: [
    { id: 'VIIRS_NOAA20_GapFilled_BRDF_Corrected_DayNightBand_Radiance', by: 'VIIRS Black Marble, NOAA-20', ext: 'png', max: 8 }] },
  { id: 'fires', name: 'Fires and heat spots', icon: 'flame', what: 'Places the satellite saw burning', res: '375 m', every: 'daily', stack: 2, parts: [
    { id: 'VIIRS_NOAA20_Thermal_Anomalies_375m_All', by: 'VIIRS, NOAA-20', wms: true, max: 9 },
    { id: 'MODIS_Combined_Thermal_Anomalies_All', by: 'MODIS, Aqua + Terra', wms: true, max: 9 }] },
  { id: 'heat', name: 'Ground temperature', icon: 'thermometer', what: 'How hot the ground is in the daytime (not the air)', res: '1 km', every: 'daily', stack: 2, parts: [
    { id: 'VIIRS_NOAA20_Land_Surface_Temp_Day', by: 'VIIRS, NOAA-20', ext: 'png', max: 7, cm: 'MODIS_Land_Surface_Temp' },
    { id: 'MODIS_Aqua_Land_Surface_Temp_Day', by: 'MODIS, Aqua', ext: 'png', max: 7, cm: 'MODIS_Land_Surface_Temp' }] },
  { id: 'snow', name: 'Snow', icon: 'cloud-snow', what: 'Where snow lies, only where it is light and clear', res: '375 m', every: 'daily', stack: 4, parts: [
    { id: 'VIIRS_NOAA20_NDSI_Snow_Cover', by: 'VIIRS, NOAA-20', ext: 'png', max: 8, cm: 'MODIS_NDSI_Snow_Cover' },
    { id: 'MODIS_Terra_NDSI_Snow_Cover', by: 'MODIS, Terra', ext: 'png', max: 8, cm: 'MODIS_NDSI_Snow_Cover' }] },
  { id: 'aurora', name: 'Aurora', icon: 'sparkles', what: 'Chance of seeing the northern or southern lights within the next hour. Only visible where it is dark and clear', res: '100 km', every: 'every 5 minutes', live: true, parts: [
    { id: 'aurora', by: 'OVATION model', own: true, max: 4, cm: 'aurora' }] },
  { id: 'rain', name: 'Rain and snowfall', icon: 'cloud-rain', what: 'How hard it rains or snows, from radar and microwave satellites', res: '10 km', every: 'daily', stack: 1, parts: [
    { id: 'IMERG_Precipitation_Rate', by: 'GPM IMERG', ext: 'png', max: 6, cm: 'GPM_Precipitation_Rate' }] },
  { id: 'sea', name: 'Sea temperature', icon: 'waves', what: 'Water temperature at the surface, gaps filled by the model', res: '1 km', every: 'daily', stack: 1, parts: [
    { id: 'GHRSST_L4_MUR_Sea_Surface_Temperature', by: 'GHRSST MUR', ext: 'png', max: 7, cm: 'GHRSST_Sea_Surface_Temperature' }] },
  { id: 'warmsea', name: 'Sea vs. normal', icon: 'thermometer', what: 'How much warmer (red) or colder (blue) the sea is than normal for this day. Also shows El Niño', res: '1 km', every: 'daily', stack: 1, parts: [
    { id: 'GHRSST_L4_MUR_Sea_Surface_Temperature_Anomalies', by: 'GHRSST MUR', ext: 'png', max: 7, cm: 'GHRSST_Sea_Surface_Temperature_Anomalies' }] },
  { id: 'ice', name: 'Sea ice', icon: 'snowflake', what: 'How much of the sea is covered with ice. White = completely. The map ends just before the poles', res: '1 km', every: 'daily', stack: 1, parts: [
    { id: 'GHRSST_L4_MUR_Sea_Ice_Concentration', by: 'GHRSST MUR', ext: 'png', max: 7, cm: 'GHRSST_Sea_Ice_Concentration' }] },
  { id: 'floods', name: 'Flooded land', icon: 'waves', what: 'Red = land under water, yellow = it is often flooded there. Small dots from far away, so zoom in', res: '250 m', every: 'daily', stack: 1, fix: 'flood', parts: [
    { id: 'VIIRS_Combined_Flood_3-Day', by: 'VIIRS, NOAA-20 + NOAA-21', ext: 'png', max: 9 }] },
  { id: 'soil', name: 'Soil moisture', icon: 'droplet', what: 'How wet the ground is down to 1 metre. Yellow and orange = dry, blue = wet', res: '9 km', every: 'daily, about 3 days late', stack: 1, parts: [
    { id: 'SMAP_L4_Analyzed_Root_Zone_Soil_Moisture', by: 'SMAP', ext: 'png', max: 6, cm: 'SMAP_Analyzed_Soil_Moisture' }] },
  { id: 'algae', name: 'Algae in the sea', icon: 'waves', what: 'Chlorophyll: lots of algae shows red, clear water blue', res: '750 m', every: 'daily', stack: 2, parts: [
    { id: 'VIIRS_NOAA20_Chlorophyll_a', by: 'VIIRS, NOAA-20', ext: 'png', max: 7, cm: 'VIIRS_Chlorophyll' }] },
  { id: 'plants', name: 'Plants', icon: 'mountain', what: 'How green the land is, over 16 days', res: '1 km', every: 'every 8 to 16 days', stack: 1, parts: [
    { id: 'VIIRS_NOAA20_L3_NDVI_16Day', by: 'VIIRS, NOAA-20', ext: 'png', max: 8, cm: 'MODIS_L3_NDVI' },
    { id: 'MODIS_Terra_L3_NDVI_16Day', by: 'MODIS, Terra', ext: 'png', max: 9, cm: 'MODIS_L3_NDVI' }] },
  { id: 'haze', name: 'Dust, smoke and haze', icon: 'wind', what: 'How much dust, smoke and haze is in the air', res: '10 km', every: 'daily', stack: 1, parts: [
    { id: 'MODIS_Combined_Value_Added_AOD', by: 'MODIS, Aqua + Terra', ext: 'png', max: 6, cm: 'MODIS_Combined_Value_Added_AOD' }] },
  { id: 'no2', name: 'Exhaust gas (NO₂)', icon: 'activity', what: 'Nitrogen dioxide from traffic, industry and fires', res: '5 km', every: 'daily', stack: 1, parts: [
    { id: 'TROPOMI_L2_Nitrogen_Dioxide_Tropospheric_Column', by: 'TROPOMI, Sentinel-5P', ext: 'png', max: 6, cm: 'OMI_Nitrogen_Dioxide_Tropo_Column' }] },
  { id: 'co', name: 'Carbon monoxide', icon: 'flame', what: 'Smoke gas from big fires and industry, about 5 km up', res: '45 km', every: 'daily', stack: 3, parts: [
    { id: 'AIRS_L2_Carbon_Monoxide_500hPa_Volume_Mixing_Ratio_Day', by: 'AIRS, Aqua', ext: 'png', max: 6, cm: 'AIRS_Carbon_Monoxide_Volume_Mixing_Ratio' }] },
];
const PARTS = new Map(LAYERS.flatMap((l) => l.parts.map((p) => [p.id, p])));
const BY_ID = new Map(LAYERS.map((l) => [l.id, l]));
const credit = (p) => (p.own ? 'NOAA' : p.eum ? 'EUMETSAT' : 'NASA GIBS');

const day = (s) => s.slice(0, 10);
export function parseDates(xml, ids) {
  const out = {};
  for (const block of xml.split('<Layer>').slice(1)) {
    const id = block.match(/<ows:Identifier>([^<]+)<\/ows:Identifier>/)?.[1];
    if (!ids.has(id)) continue;
    const values = [...block.matchAll(/<Value>([^<]+)<\/Value>/g)].map((m) => m[1].split('/'));
    const latest = block.match(/<Default>([^<]+)<\/Default>/)?.[1];
    if (!values.length || !latest) continue;
    out[id] = { from: day(values[0][0]), latest };
  }
  return out;
}
async function dates() {
  const e = await cached('gibs-dates', 3 * 3600e3, async () => {
    const xml = await get(`${GIBS}/wmts/epsg3857/best/1.0.0/WMTSCapabilities.xml`, { type: 'text', timeout: 90000 });
    const d = parseDates(xml, new Set(PARTS.keys()));
    if (!Object.keys(d).length) throw new Error('GIBS: empty list');
    return d;
  }, { disk: true, retry: 10 * 60e3 });
  report('gibs', { ok: !e.error, last: e.time, error: e.error?.message ?? null });
  return e.value;
}

export function eumTime(xml, id) {
  const i = xml.indexOf(`<Name>${id}</Name>`);
  if (i < 0) return null;
  const dim = xml.slice(i, i + 6000).match(/<Dimension[^>]*name="time"[^>]*>([^<]+)</)?.[1] ?? xml.slice(i, i + 6000).match(/<Extent[^>]*name="time"[^>]*>([^<]+)</)?.[1];
  const range = dim?.split(',').at(-1).split('/');
  if (!range) return null;
  return { from: day(range[0]), latest: range[1 % range.length].replace(/\.\d+Z$/, 'Z') };
}
async function eumDates(id) {
  const e = await cached('eum-times', 20 * 60e3, async () => {
    const xml = await get(`${EUM}/ows?service=WMS&request=GetCapabilities&version=1.3.0`, { type: 'text', timeout: 60000 });
    const out = {};
    for (const p of PARTS.values()) if (p.eum) out[p.id] = eumTime(xml, p.id);
    return out;
  }, { retry: 5 * 60e3 });
  report('eumetsat', { ok: !e.error, last: e.time, error: e.error?.message ?? null });
  return e.value?.[id] ?? null;
}

async function liveTime(id) {
  const e = await cached(`gibs-live-${id}`, 5 * 60e3, async () => {
    const res = await fetch(`${GIBS}/wmts/epsg3857/best/${id}/default/default/GoogleMapsCompatible_Level6/0/0/0.png`, { signal: AbortSignal.timeout(20000), headers: { 'User-Agent': 'Ophan/0.9' } });
    await res.arrayBuffer();
    const t = res.headers.get('layer-time-actual');
    if (!res.ok || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(t ?? '')) throw new Error(`GIBS live: HTTP ${res.status}`);
    return t;
  }, { retry: 2 * 60e3 });
  return e.value;
}

export async function layers() {
  const d = (await dates().catch(() => null)) ?? {};
  const list = [];
  for (const l of LAYERS) {
    const parts = [];
    for (const p of l.parts) {
      const x = p.own ? await aurora.times().catch(() => null) : p.eum ? await eumDates(p.id).catch(() => null) : d[p.id];
      const latest = l.live && !p.eum && !p.own ? await liveTime(p.id).catch(() => x?.latest) : x?.latest;
      if (!latest) continue;
      parts.push({ id: p.id, by: p.by, max: p.max, cm: p.cm ?? null, from: x?.from ?? day(latest), latest, credit: credit(p) });
    }
    if (parts.length) list.push({ ...l, parts });
  }
  return { list, credit: 'NASA GIBS (ESDIS), EUMETSAT, NOAA' };
}

const crc = (() => {
  const t = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  return (buf) => { let c = 0xffffffff; for (const b of buf) c = t[(c ^ b) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
})();
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const c = Buffer.alloc(4); c.writeUInt32BE(crc(td));
  return Buffer.concat([len, td, c]);
}
const EMPTY = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
  chunk('IHDR', Buffer.from([0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0])), chunk('IDAT', zlib.deflateSync(Buffer.alloc(5))), chunk('IEND', Buffer.alloc(0))]);

const TIME = /^(\d{4}-\d\d-\d\d)(T\d\d:\d\d:\d\dZ)?$/;
const WORLD = 20037508.342789244;
function source(p, time, z, x, y) {
  if (p.eum) {
    const size = (2 * WORLD) / 2 ** z, w = -WORLD + x * size, n = WORLD - y * size;
    return `${EUM}/wms?SERVICE=WMS&VERSION=1.1.1&REQUEST=GetMap&LAYERS=${p.id}&STYLES=&SRS=EPSG:3857&FORMAT=image/png&TRANSPARENT=true&WIDTH=256&HEIGHT=256`
      + `&TIME=${time}&BBOX=${w},${n - size},${w + size},${n}`;
  }
  if (!p.wms) return `${GIBS}/wmts/epsg3857/best/${p.id}/default/${time}/GoogleMapsCompatible_Level${p.max}/${z}/${y}/${x}.${p.ext}`;
  const size = (2 * WORLD) / 2 ** z, w = -WORLD + x * size, n = WORLD - y * size;
  return `${GIBS}/wms/epsg3857/best/wms.cgi?SERVICE=WMS&REQUEST=GetMap&VERSION=1.1.1&SRS=EPSG:3857&FORMAT=image/png&TRANSPARENT=true&WIDTH=256&HEIGHT=256`
    + `&LAYERS=${p.id}&TIME=${day(time)}&BBOX=${w},${n - size},${w + size},${n}`;
}

const slot = (time) => (Date.now() - Date.parse(day(time)) < 3 * 86400e3 ? Math.floor(Date.now() / 900e3) : '');
const tiles = new Map();
async function fetchTile(p, time, z, x, y) {
  const key = `${p.id}/${time}/${z}/${x}/${y}/${slot(time)}`;
  if (tiles.has(key)) return tiles.get(key);
  const job = (async () => {
    if (p.own) { const img = await aurora.picture(z, x, y); return img ? { type: 'image/png', body: encodePng(img) } : { type: 'image/png', body: EMPTY, empty: true }; }
    const res = await fetch(source(p, time, z, x, y), { signal: AbortSignal.timeout(30000), headers: { 'User-Agent': 'Ophan/0.9' } });
    if (res.status >= 500 || [408, 425, 429].includes(res.status)) throw new Error(`HTTP ${res.status}`);
    const type = res.headers.get('content-type') ?? '';
    const body = Buffer.from(await res.arrayBuffer());
    if (!res.ok || !type.startsWith('image/')) return { type: 'image/png', body: EMPTY, empty: true };
    return { type, body };
  })();
  tiles.set(key, job);
  if (tiles.size > 300) tiles.delete(tiles.keys().next().value);
  job.catch(() => tiles.delete(key));
  return job;
}

function check(id, time, z, x, y) {
  const l = BY_ID.get(id);
  const n = 2 ** z;
  if (!l || !TIME.test(time) || !(z >= 0 && z <= Math.max(...l.parts.map((p) => p.max))) || !(x >= 0 && x < n) || !(y >= 0 && y < n)) throw Object.assign(new Error('not allowed'), { code: 400 });
  return l;
}

const back = (d, n) => new Date(Date.parse(d) - n * 86400e3).toISOString().slice(0, 10);
function partAt(l, d, known) { return l.parts.find((p) => d >= (known[p.id]?.from ?? '0000')) ?? l.parts.at(-1); }

const done = new Map();
async function layerTile(l, time, z, x, y) {
  const key = `${l.id}/${time}/${z}/${x}/${y}/${slot(time)}`;
  if (done.has(key)) return done.get(key);
  const job = (async () => {
    const known = l.live ? {} : (await dates().catch(() => null)) ?? {};
    const list = [];
    if (l.live) for (const p of l.parts) list.push({ p, time });
    else for (let i = (l.stack ?? 1) - 1; i >= 0; i--) { const d = back(day(time), i), p = partAt(l, d, known); if (z <= p.max) list.push({ p, time: d }); }
    const all = await Promise.all(list.map((s) => fetchTile(s.p, s.time, z, x, y).catch(() => null))), got = all.filter((t) => t && !t.empty), gap = all.includes(null);
    if (gap) done.delete(key);
    if (!got.length) return { type: 'image/png', body: EMPTY, empty: true, gap };
    if (got.length === 1 && !l.fix) return { ...got[0], gap };
    return { type: 'image/png', body: encodePng(compose(got.map((t) => fixUp(decodePng(t.body).rgba(), l.fix)))), gap };
  })();
  done.set(key, job);
  if (done.size > 400) done.delete(done.keys().next().value);
  job.catch(() => done.delete(key));
  return job;
}

export async function tile(res, pathname) {
  const [id, time, z, x, y] = pathname.split('/').slice(4).map(decodeURIComponent);
  const l = check(id, time, +z, +x, +y);
  const t = await layerTile(l, time, +z, +x, +y);
  const old = Date.now() - Date.parse(day(time)) > 3 * 86400e3;
  res.writeHead(200, { 'Content-Type': t.type, 'Content-Length': t.body.length, 'Cache-Control': t.gap ? 'no-store' : t.empty ? 'max-age=600' : old ? 'max-age=31536000, immutable' : 'max-age=900' });
  res.end(t.body);
}

const num = (s) => (s === '+INF' || s === 'INF' ? Infinity : s === '-INF' ? -Infinity : Number(s));
export function parseColormap(xml) {
  const maps = [];
  for (const m of xml.matchAll(/<ColorMap\b([^>]*)>([\s\S]*?)<\/ColorMap>/g)) {
    const title = m[1].match(/title="([^"]*)"/)?.[1] ?? '';
    const units = m[1].match(/units="([^"]*)"/)?.[1] ?? '';
    const entries = [...m[2].matchAll(/<ColorMapEntry\b([^>]*)\/?>/g)].map(([, a]) => {
      const v = a.match(/\svalue="([^"]*)"/)?.[1] ?? null;
      const r = v?.match(/^[[(]([^,\])]+)(?:,([^\])]+))?[\])]$/);
      return {
        rgb: a.match(/rgb="([^"]*)"/)[1].split(',').map(Number),
        hidden: /transparent="true"/.test(a) || /nodata="true"/.test(a),
        label: a.match(/label="([^"]*)"/)?.[1] ?? null,
        lo: r ? num(r[1]) : null, hi: r ? num(r[2] ?? r[1]) : null,
      };
    });
    const legend = m[2].match(/<Legend\b([^>]*)>/)?.[1] ?? '';
    maps.push({
      title, units, entries,
      type: legend.match(/type="([^"]*)"/)?.[1] ?? '',
      min: legend.match(/minLabel="([^"]*)"/)?.[1] ?? null, max: legend.match(/maxLabel="([^"]*)"/)?.[1] ?? null,
    });
  }
  return maps;
}
const unescape = (s) => s?.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#8805;/g, '≥').replace(/&#8804;/g, '≤').replace(/&amp;/g, '&') ?? null;

async function colormap(name) {
  if (!/^[A-Za-z0-9_]+$/.test(name ?? '')) throw Object.assign(new Error('not allowed'), { code: 400 });
  const e = await cached(`gibs-cm-${name}`, 7 * 86400e3, async () => parseColormap(await get(`${GIBS}/colormaps/v1.3/${name}.xml`, { type: 'text' })), { disk: true });
  return e.value;
}

export function legendOf(maps) {
  const main = maps.filter((m) => m.entries.some((e) => !e.hidden)).sort((a, b) => b.entries.length - a.entries.length)[0];
  if (!main) return null;
  const vis = main.entries.filter((e) => !e.hidden);
  const step = Math.max(1, vis.length / 48);
  const colors = [];
  for (let i = 0; i < vis.length; i += step) colors.push(`rgb(${vis[Math.floor(i)].rgb.join(',')})`);
  const kelvin = main.units === 'K';
  const conv = (v) => (kelvin && Number.isFinite(v) ? v - 273.15 : v);
  const edge = (label, e, lo) => {
    if (label) {
      const s = unescape(label).replace('>=', '≥').replace('<=', '≤');
      return kelvin ? s.replace(/-?\d+(\.\d+)?/, (v) => round(Math.round(Number(v) - 273.15))) : s;
    }
    const n = lo ? conv(e.lo) : conv(e.hi);
    return Number.isFinite(n) ? `${lo ? '' : '≥ '}${round(n)}` : null;
  };
  return {
    title: main.title, units: kelvin ? '°C' : main.units, colors,
    min: edge(main.min, vis[0], true) ?? (Number.isFinite(conv(vis[0].hi)) ? `< ${round(conv(vis[0].hi))}` : ''),
    max: edge(main.max, vis.at(-1), false) ?? '',
  };
}
function round(v) {
  const a = Math.abs(v);
  if (a >= 1e5 || (a > 0 && a < 1e-3)) return v.toExponential(1);
  return String(Number(v.toFixed(a >= 100 ? 0 : a >= 1 ? 1 : 3)));
}

export async function legend(name) { return name === 'aurora' ? aurora.legend() : legendOf(await colormap(name)); }

export function decodePng(buf) {
  let i = 8, w, h, type, depth, pal = null, trns = null;
  const idat = [];
  while (i < buf.length) {
    const len = buf.readUInt32BE(i), t = buf.toString('latin1', i + 4, i + 8), d = buf.subarray(i + 8, i + 8 + len);
    if (t === 'IHDR') { w = d.readUInt32BE(0); h = d.readUInt32BE(4); depth = d[8]; type = d[9]; }
    else if (t === 'PLTE') pal = d;
    else if (t === 'tRNS') trns = d;
    else if (t === 'IDAT') idat.push(d);
    i += 12 + len;
  }
  if (depth !== 8 || ![0, 2, 3, 4, 6].includes(type)) throw new Error('PNG kind');
  const ch = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[type], stride = w * ch;
  const raw = zlib.inflateSync(Buffer.concat(idat)), px = Buffer.alloc(h * stride);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)], src = y * (stride + 1) + 1, o = y * stride;
    for (let x = 0; x < stride; x++) {
      const a = x >= ch ? px[o + x - ch] : 0, b = y ? px[o - stride + x] : 0, c = x >= ch && y ? px[o - stride + x - ch] : 0;
      let v = raw[src + x];
      if (f === 1) v += a; else if (f === 2) v += b; else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      px[o + x] = v & 255;
    }
  }
  return {
    w, h,
    key(x, y) { const o = y * stride + x * ch; return ch === 1 ? px[o] : ch === 4 ? px.readUInt32LE(o) : ch === 3 ? px.readUIntLE(o, 3) : px.readUInt16LE(o); },
    at(x, y) {
      const o = y * stride + x * ch;
      if (type === 6) return [px[o], px[o + 1], px[o + 2], px[o + 3]];
      if (type === 2) return [px[o], px[o + 1], px[o + 2], 255];
      if (type === 0) return [px[o], px[o], px[o], 255];
      if (type === 4) return [px[o], px[o], px[o], px[o + 1]];
      const k = px[o];
      return [pal[k * 3], pal[k * 3 + 1], pal[k * 3 + 2], trns && k < trns.length ? trns[k] : 255];
    },
    rgba() {
      const out = { w, h, px: Buffer.alloc(w * h * 4) };
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) out.px.set(this.at(x, y), (y * w + x) * 4);
      return out;
    },
  };
}

export function encodePng({ w, h, px }) {
  const raw = Buffer.alloc(h * (w * 4 + 1));
  for (let y = 0; y < h; y++) px.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 4 })), chunk('IEND', Buffer.alloc(0))]);
}

export function feather(img, r = 10) {
  const { w, h, px } = img, d = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) d[i] = px[i * 4 + 3] ? r : 0;
  const relax = (i, j, c) => { if (d[j] + c < d[i]) d[i] = d[j] + c; };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * w + x; if (x) relax(i, i - 1, 1); if (y) { relax(i, i - w, 1); if (x) relax(i, i - w - 1, 1.4); if (x < w - 1) relax(i, i - w + 1, 1.4); } }
  for (let y = h - 1; y >= 0; y--) for (let x = w - 1; x >= 0; x--) { const i = y * w + x; if (x < w - 1) relax(i, i + 1, 1); if (y < h - 1) { relax(i, i + w, 1); if (x < w - 1) relax(i, i + w + 1, 1.4); if (x) relax(i, i + w - 1, 1.4); } }
  for (let i = 0; i < w * h; i++) if (d[i] < r) px[i * 4 + 3] = Math.round(px[i * 4 + 3] * (d[i] / r));
  return img;
}

const LO = 95, HI = 190;
const GLOW = Uint8Array.from({ length: 256 }, (_, v) => Math.round(255 * (v / 255) ** 0.6));
export function fixUp(img, fix) {
  const { px } = img;
  if (fix === 'black') {
    for (let i = 0; i < px.length; i += 4) if (px[i] + px[i + 1] + px[i + 2] === 0) px[i + 3] = 0;
    return feather(img);
  }
  if (fix === 'flood') {
    for (let i = 0; i < px.length; i += 4) if (px[i] < 200) px[i + 3] = 0;
    return img;
  }
  if (fix === 'glow') {
    for (let i = 0; i < px.length; i += 4) for (let k = 0; k < 3; k++) px[i + k] = GLOW[px[i + k]];
    return img;
  }
  if (fix === 'clouds') {
    for (let i = 0; i < px.length; i += 4) {
      const t = Math.min(1, Math.max(0, (px[i] - LO) / (HI - LO)));
      const v = Math.round(215 + 40 * t);
      px[i] = v; px[i + 1] = v; px[i + 2] = Math.min(255, v + 6);
      px[i + 3] = Math.round(px[i + 3] * t ** 0.8);
    }
  }
  return img;
}

export function compose(list) {
  const out = list[0];
  for (const top of list.slice(1)) {
    if (top.w !== out.w || top.h !== out.h) continue;
    const a = out.px, b = top.px;
    for (let i = 0; i < a.length; i += 4) {
      const ta = b[i + 3] / 255;
      if (!ta) continue;
      const ba = (a[i + 3] / 255) * (1 - ta), oa = ta + ba;
      for (let k = 0; k < 3; k++) a[i + k] = Math.round((b[i + k] * ta + a[i + k] * ba) / oa);
      a[i + 3] = Math.round(oa * 255);
    }
  }
  return out;
}

export function lookup(maps, [r, g, b, a]) {
  if (a < 128) return null;
  let best = null, dist = 13;
  for (const m of maps) for (const e of m.entries) {
    const d = Math.abs(e.rgb[0] - r) + Math.abs(e.rgb[1] - g) + Math.abs(e.rgb[2] - b);
    if (d < dist) { dist = d; best = { m, e }; }
    if (!d) break;
  }
  if (!best || best.e.hidden) return null;
  const { m, e } = best, kelvin = m.units === 'K', conv = (v) => (kelvin ? v - 273.15 : v);
  let text;
  if (e.label) text = unescape(e.label);
  else if (e.lo == null) return null;
  else if (!Number.isFinite(e.lo)) text = `< ${round(conv(e.hi))}`;
  else if (!Number.isFinite(e.hi) || e.hi > 1e5 * Math.max(1, Math.abs(e.lo))) text = `≥ ${round(conv(e.lo))}`;
  else if (e.lo === e.hi) text = round(conv(e.lo));
  else text = `${round(conv(e.lo))} – ${round(conv(e.hi))}`;
  return { title: m.title, value: text, units: kelvin ? '°C' : m.units };
}

export async function value(id, time, lat, lon) {
  const p = PARTS.get(id);
  if (!p?.cm || !TIME.test(time ?? '') || !(Math.abs(lat) <= 85) || !(Math.abs(lon) <= 180)) throw Object.assign(new Error('not allowed'), { code: 400 });
  if (p.own) return aurora.value(lat, lon);
  const z = p.max, n = 2 ** z;
  const fx = ((lon + 180) / 360) * n, s = Math.sin((lat * Math.PI) / 180);
  const fy = (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n;
  const x = Math.min(n - 1, Math.floor(fx)), y = Math.min(n - 1, Math.floor(fy));
  const [t, maps] = await Promise.all([fetchTile(p, time, z, x, y), colormap(p.cm)]);
  if (t.empty || !t.type.includes('png')) return { value: null };
  const img = decodePng(t.body);
  const hit = lookup(maps, img.at(Math.min(img.w - 1, Math.floor((fx - x) * img.w)), Math.min(img.h - 1, Math.floor((fy - y) * img.h))));
  return hit ? { ...hit, time } : { value: null };
}
