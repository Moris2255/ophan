import { get } from '../util.js';
import { cam, facing, https, pool } from './camera-base.js';

const HEADERS = { 'User-Agent': 'Ophan/0.9' };
const DAY = 24 * 3600e3;
const secure = (u) => https(typeof u === 'string' ? u.trim().replace(/^http:/, 'https:').replaceAll(' ', '%20') : u);
const LOOK = { N: 'North', NE: 'Northeast', E: 'East', SE: 'Southeast', S: 'South', SW: 'Southwest', W: 'West', NW: 'Northwest' };
const label = (dir) => LOOK[String(dir ?? '').trim().toUpperCase()] || 'Image';

export async function arcgis(layer, order = 'OBJECTID') {
  const out = [];
  for (let off = 0; off < 20000;) {
    const d = await get(`${layer}/query?where=1%3D1&outFields=*&outSR=4326&orderByFields=${order}&f=json&resultOffset=${off}&resultRecordCount=2000`, { timeout: 60000 });
    if (d.error) throw new Error(d.error.message || 'Error');
    const n = d.features?.length ?? 0;
    out.push(...(d.features ?? []).map((f) => ({ ...f.attributes, lon: f.geometry?.x, lat: f.geometry?.y })));
    off += n;
    if (!n || !d.exceededTransferLimit) break;
  }
  return out;
}

export function atPlaces(g, rows, read) {
  const out = new Map(), ids = new Set();
  for (const row of rows) {
    const r = read(row);
    if (!r?.url || !r.lat || !r.lon) continue;
    const at = `${Number(r.lat).toFixed(4)},${Number(r.lon).toFixed(4)},${r.name}`;
    if (!out.has(at)) {
      if (ids.has(r.id)) continue;
      ids.add(r.id);
      out.set(at, cam(g, r.id, r.name, r.lat, r.lon, r.rest));
    }
    const { images } = out.get(at);
    if (images.some((i) => i.url === r.url)) continue;
    const same = images.filter((i) => i.label.replace(/ \d+$/, '') === r.label).length;
    images.push({ label: same ? `${r.label} ${same + 1}` : r.label, url: r.url });
  }
  return [...out.values()].map((c) => (c.images.length === 1 ? { ...c, facing: c.facing ?? facing(Object.keys(LOOK).find((k) => LOOK[k] === c.images[0].label)) } : c));
}

async function head(url) {
  try {
    const r = await fetch(url, { method: 'HEAD', headers: HEADERS, signal: AbortSignal.timeout(15000) });
    return { ok: r.ok, size: Number(r.headers.get('content-length')) };
  } catch { return { ok: false, gone: true }; }
}

async function withPicture(list, empty) {
  const good = await pool(list, 8, async (c) => { const h = await head(c.images[0].url); return h.gone || (h.ok && h.size !== empty); });
  return list.filter((_, i) => good[i]);
}

async function answering(list) {
  const hosts = new Map();
  for (const c of list) { const h = new URL(c.images[0].url).host; hosts.set(h, [...(hosts.get(h) ?? []), c.images[0].url]); }
  const up = new Set();
  await Promise.all([...hosts].map(async ([h, urls]) => { if ((await Promise.all(urls.slice(0, 2).map(head))).some((r) => !r.gone)) up.add(h); }));
  return list.filter((c) => up.has(new URL(c.images[0].url).host));
}

export async function illinois() {
  const rows = await arcgis('https://services2.arcgis.com/aIrBD8yn1TDTEXoz/arcgis/rest/services/TrafficCamerasTM_Public/FeatureServer/0');
  return answering(atPlaces('illinois', rows, (c) => (c.TooOld === 'true' ? null : {
    id: c.ImgPath?.match(/[?&]id=([^&]+)/)?.[1] ?? c.OBJECTID, name: c.CameraLocation, lat: c.y, lon: c.x, url: secure(c.SnapShot), label: label(c.CameraDirection),
    rest: { place: 'Illinois', refresh: 120, by: 'Travel Midwest / Illinois DOT (CC BY-SA 2.0)' },
  })));
}

export async function oregon() {
  const rows = await arcgis('https://services.arcgis.com/uUvqNMGPm7axC2dD/arcgis/rest/services/TripCheck_Cameras/FeatureServer/0', 'ObjectId');
  return atPlaces('oregon', rows, (c) => ({
    id: c.attributes_cameraId, name: c.attributes_title, lat: c.attributes_latitude, lon: c.attributes_longitude, url: secure(c.attributes_filename), label: 'Image',
    rest: { place: `${c.attributes_route?.trim() ? `${c.attributes_route.trim()}, ` : ''}Oregon`, refresh: 120, by: 'Oregon DOT (TripCheck)' },
  }));
}

export async function michigan() {
  const rows = await arcgis('https://services2.arcgis.com/67lKNkQ2TO1I3lhR/arcgis/rest/services/MiDrive%20Cameras/FeatureServer/0');
  return withPicture(atPlaces('michigan', rows, (c) => (/^https:/.test(c.Image) ? {
    id: c.Image.match(/([^/]+?)\.flv/)?.[1] ?? c.OBJECTID, name: `${c.Route ?? ''}${c.Location ?? ''}`.replace(/\s+/g, ' ').trim(), lat: c.Lat, lon: c.Lon, url: secure(c.Image), label: 'Image',
    rest: { place: `${c.County ? `${c.County}, ` : ''}Michigan`, refresh: 60, by: 'Michigan DOT (MiDrive)' },
  } : null)), 55468);
}

export async function kentucky() {
  const rows = await arcgis('https://services2.arcgis.com/CcI36Pduqd0OR4W9/arcgis/rest/services/trafficCamerasCur_Prd/FeatureServer/0');
  return withPicture(atPlaces('kentucky', rows, (c) => (c.status === 'Offline' || !/trimarc\.org/.test(c.snapshot) ? null : {
    id: c.name ?? c.snapshot.match(/([^/]+)\.jpg/i)?.[1], name: c.description, lat: c.latitude, lon: c.longitude, url: secure(c.snapshot), label: 'Image',
    rest: { place: `${c.county ? `${c.county} County, ` : ''}${c.state || 'Indiana'}`, refresh: 60, by: 'Kentucky Transportation Cabinet' },
  })));
}

export async function wsdot() {
  const rows = await arcgis('https://data.wsdot.wa.gov/arcgis/rest/services/TravelInformation/TravelInfoCamerasWeather/FeatureServer/0');
  return atPlaces('wsdot', rows, (c) => (!/^https:\/\/(images\.wsdot\.wa\.gov|w28webcam\.)/.test(c.ImageURL) ? null : {
    id: new URL(c.ImageURL).pathname.replace(/\.\w+$/, '').replace(/[^\w-]+/g, '-').replace(/^-/, ''), name: c.CameraTitle, lat: c.lat, lon: c.lon, url: secure(c.ImageURL), label: 'Image',
    rest: { place: 'Washington', refresh: 120, by: 'WSDOT', facing: /\blooking (north|south|east|west)/i.test(c.CameraTitle) ? facing(c.CameraTitle) : undefined },
  }));
}

async function austin() {
  const rows = await get('https://data.austintexas.gov/resource/b4k4-adkb.json?$limit=5000&camera_status=TURNED_ON', { timeout: 60000 });
  return withPicture(atPlaces('texas', rows, (c) => ({
    id: `austin-${c.camera_id}`, name: c.location_name?.trim().replace(/\s+/g, ' '), lat: c.location?.coordinates?.[1], lon: c.location?.coordinates?.[0], url: secure(c.screenshot_address), label: 'Image',
    rest: { place: 'Austin, Texas', refresh: 300, by: 'City of Austin' },
  })), 12805);
}
async function arlington() {
  const rows = await arcgis('https://services.arcgis.com/jXi5GuMZwfCYtZP9/arcgis/rest/services/Traffic_Camera_Updates/FeatureServer/0', 'ObjectId');
  return withPicture(atPlaces('texas', rows, (c) => (c.Status === 'Online' ? {
    id: `arlington-${c.ObjectId}`, name: c.Camera_Location, lat: c.Lat, lon: c.Long, url: secure(c.Pic_URL), label: 'Image',
    rest: { place: 'Arlington, Texas', refresh: 300, by: 'City of Arlington' },
  } : null)));
}
export async function texas() {
  const parts = await Promise.allSettled([austin(), arlington()]);
  const ok = parts.filter((p) => p.status === 'fulfilled');
  if (!ok.length) throw parts[0].reason;
  return ok.flatMap((p) => p.value);
}

export async function northdakota() {
  const d = await get('https://travelfiles.dot.nd.gov/geojson_nc/cameras.json', { timeout: 60000 });
  return d.features.map((f) => {
    const views = (f.properties.Cameras ?? []).map((c) => ({ ...c, url: secure(c.FullPath) })).filter((c) => c.url);
    if (!views.length) return null;
    const text = views[0].Description ?? '', road = text.match(/\(([^)]+)\)/)?.[1];
    return cam('northdakota', f.properties.ObjectID, `${text.split(' - ')[0].trim()}${road ? ` (${road})` : ''}`, f.geometry.coordinates[1], f.geometry.coordinates[0], {
      place: 'North Dakota', refresh: 600, by: 'North Dakota DOT', images: views.map((c, i) => ({ label: c.Direction || `View ${i + 1}`, url: c.url })),
    });
  });
}

const STATES = Object.fromEntries('AL Alabama|AK Alaska|AZ Arizona|AR Arkansas|CA California|CO Colorado|CT Connecticut|DE Delaware|DC Washington, D.C.|FL Florida|GA Georgia|HI Hawaii|ID Idaho|IL Illinois|IN Indiana|IA Iowa|KS Kansas|KY Kentucky|LA Louisiana|ME Maine|MD Maryland|MA Massachusetts|MI Michigan|MN Minnesota|MS Mississippi|MO Missouri|MT Montana|NE Nebraska|NV Nevada|NH New Hampshire|NJ New Jersey|NM New Mexico|NY New York|NC North Carolina|ND North Dakota|OH Ohio|OK Oklahoma|OR Oregon|PA Pennsylvania|PR Puerto Rico|RI Rhode Island|SC South Carolina|SD South Dakota|TN Tennessee|TX Texas|UT Utah|VT Vermont|VA Virginia|WA Washington|WV West Virginia|WI Wisconsin|WY Wyoming'.split('|').map((x) => [x.slice(0, 2), x.slice(3)]));
export function parseRivers(list, now = Date.now()) {
  return list.map((c) => (c.hideCam === true || !https(c.smallDir) || !(now - Date.parse(c.newestImageDT) < 3 * DAY) ? null
    : cam('rivers', c.camId, c.camName, c.lat, c.lng, {
      place: `${STATES[c.stateAbrv] ? `${STATES[c.stateAbrv]}, ` : ''}USA`, refresh: 900, by: 'U.S. Geological Survey', cats: ['river'],
      images: [{ label: 'Image', url: `${c.smallDir}${encodeURIComponent(c.camId)}_newest.jpg` }],
    })));
}
export const rivers = async () => parseRivers(await get('https://api.waterdata.usgs.gov/nims/v0/cameras?enabled=true', { timeout: 60000 }));

export function parseVolcanoes(list, now = Date.now()) {
  return list.map((c) => (now - c.lastImageTimestamp * 1000 < 3 * DAY && https(c.currentImageUrl)
    ? cam('volcanoes', c.webcamCode, c.webcamName, c.latitude, c.longitude, {
      place: [c.vName, 'USA'].filter(Boolean).join(', '), refresh: 600, by: c.faaInd === 'Y' ? 'FAA / U.S. Geological Survey' : 'U.S. Geological Survey', cats: ['volcano'],
      images: [{ label: 'Image', url: c.currentImageUrl }], facing: Number.isFinite(c.bearingDeg) ? c.bearingDeg : undefined,
    }) : null));
}
export const volcanoes = async () => parseVolcanoes((await get('https://volcview.wr.usgs.gov/ashcam-api/webcamApi/webcams', { timeout: 60000 })).webcams);

export async function buoys() {
  return (await get('https://www.ndbc.noaa.gov/buoycams.php', { timeout: 60000 })).map((c) => (c.img ? cam('buoys', c.id, c.name, c.lat, c.lng, {
    place: 'Ocean', refresh: 1800, by: 'NOAA National Data Buoy Center', cats: ['sea'],
    images: [{ label: 'Panorama', url: `https://www.ndbc.noaa.gov/buoycam.php?station=${encodeURIComponent(c.id)}` }],
  }) : null));
}
