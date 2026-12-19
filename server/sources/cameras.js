// ÖFFENTLICHE KAMERAS
// Nur Kameras, die Behörden oder Betreiber selbst offiziell veröffentlichen (Verkehr, Straßenwetter, Aussichts-Webcams).
// Neue Quelle: Funktion schreiben, die eine Liste liefert, und unten in SOURCES eintragen.
// Quellen mit kostenlosem Schlüssel: in SOURCES mit { signup } eintragen, der Schlüssel steht dann in settings.keys[id].
import { createHash } from 'node:crypto';
import { cached, get, report, settings } from '../util.js';

const key = (id) => settings.keys?.[id] || '';
const https = (u) => (typeof u === 'string' && /^https:\/\//.test(u) ? u : undefined);
const m3u8 = (u) => (https(u) && /\.m3u8(\?|$)/.test(u) ? u : undefined);
// Viele Anfragen nacheinander, aber höchstens n gleichzeitig (schont die Server).
async function pool(items, n, fn) {
  const out = []; let i = 0;
  await Promise.all(Array.from({ length: n }, async () => { while (i < items.length) { const k = i++; out[k] = await fn(items[k]); } }));
  return out;
}
async function post(url, body, headers = {}) {
  const res = await fetch(url, { method: 'POST', body, signal: AbortSignal.timeout(60000), headers: { 'User-Agent': 'Ophan/0.9', ...headers } });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

const num = (v) => { const n = parseFloat(v); return Number.isFinite(n) ? n : null; };
// Blickrichtung in Grad, wenn der Betreiber sie selbst nennt: „N“, „SW“, „East Facing“, „Facing North West“, „… - Looking West“
const WINDS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
export function facing(v) {
  const s = String(v ?? '').trim().toUpperCase().replace(/^.*\bLOOKING\b/, 'FACING');
  const short = /FACING/.test(s) ? [['NORTH', 'N'], ['SOUTH', 'S'], ['EAST', 'E'], ['WEST', 'W']].filter(([w]) => s.includes(w)).map((x) => x[1]).join('') : s;
  const i = WINDS.indexOf(short);
  return i < 0 ? undefined : i * 45;
}
const cam = (g, id, name, lat, lon, rest) => ({ id: `${g}-${id}`, g, name, lat: num(lat), lon: num(lon), images: [], ...rest });

async function london() {
  return (await get('https://api.tfl.gov.uk/Place/Type/JamCam')).map((c) => {
    const p = Object.fromEntries(c.additionalProperties.map((x) => [x.key, x.value]));
    if (p.available === 'false') return null;
    return cam('london', c.id, c.commonName, c.lat, c.lon, {
      place: 'London', refresh: 120, by: 'Transport for London', facing: facing(p.view), video: p.videoUrl, images: [{ label: p.view || 'Image', url: p.imageUrl }],
    });
  });
}

async function finland() {
  const d = await get('https://tie.digitraffic.fi/api/weathercam/v1/stations', { headers: { 'Digitraffic-User': 'Ophan' } });
  return d.features.map((f) => cam('finland', f.id, f.properties.name.replace(/^[^_]+_/, '').replaceAll('_', ' '), f.geometry.coordinates[1], f.geometry.coordinates[0], {
    place: 'Finland', refresh: 300, by: 'Fintraffic / digitraffic.fi (CC BY 4.0)',
    images: f.properties.presets.filter((p) => p.inCollection).map((p, i) => ({ label: `Blick ${i + 1}`, url: `https://weathercam.digitraffic.fi/${p.id}.jpg` })),
  }));
}

async function california() {
  const parts = await Promise.allSettled([3, 4, 5, 6, 7, 8, 10, 11, 12].map(async (d) => {
    const r = await get(`https://cwwp2.dot.ca.gov/data/d${d}/cctv/cctvStatusD${String(d).padStart(2, '0')}.json`, { timeout: 60000 });
    return r.data.map(({ cctv: c }) => {
      if (c.inService !== 'true') return null;
      const l = c.location, still = c.imageData.static.currentImageURL, live = c.imageData.streamingVideoURL;
      return cam('california', `${d}-${c.index}`, l.locationName, l.latitude, l.longitude, {
        place: `${l.nearbyPlace || l.county}, Kalifornien`, refresh: 60, by: 'Caltrans', facing: /\blooking (north|south|east|west)/i.test(l.locationName) ? facing(l.locationName) : undefined,
        stream: /^https:.*\.m3u8$/.test(live) ? live : undefined, images: still ? [{ label: l.direction || 'Bild', url: still }] : [],
      });
    });
  }));
  const ok = parts.filter((p) => p.status === 'fulfilled');
  if (!ok.length) throw parts[0].reason;
  return ok.flatMap((p) => p.value);
}

async function iceland() {
  const by = new Map();
  for (const c of await get('https://gagnaveita.vegagerdin.is/api/vefmyndavelar2014_1')) {
    if (!by.has(c.Maelist_nr)) by.set(c.Maelist_nr, cam('iceland', c.Maelist_nr, c.Myndavel, c.Breidd, c.Lengd, { place: 'Iceland', refresh: 300, by: 'Vegagerðin' }));
    const { images } = by.get(c.Maelist_nr);
    images.push({ label: `Blick ${images.length + 1}`, url: c.Slod });
  }
  return [...by.values()];
}

async function canada() {
  return (await get('https://www.drivebc.ca/api/webcams/')).map((c) => cam('canada', c.id, c.name, c.location.coordinates[1], c.location.coordinates[0], {
    place: `${c.region_name}, British Columbia`, refresh: 300, by: 'DriveBC', facing: facing(c.orientation), images: [{ label: 'Bild', url: `https://www.drivebc.ca/images/${c.id}.jpg` }],
  }));
}

async function hongkong() {
  const raw = await get('https://static.data.gov.hk/td/traffic-snapshot-images/code/Traffic_Camera_Locations_En.csv', { type: 'buffer' });
  const rows = raw.toString('utf16le').replace(/^\uFEFF/, '').split(/\r?\n/).map((l) => l.split('\t').map((v) => v.trim().replace(/^"|"$/g, '')));
  const head = rows.shift();
  return rows.filter((r) => r.length >= head.length).map((r) => {
    const c = Object.fromEntries(head.map((k, i) => [k, r[i]]));
    return cam('hongkong', c.key, c.description, c.latitude, c.longitude, {
      place: `${c.district}, Hong Kong`, refresh: 120, by: 'Transport Department HK', images: [{ label: 'Image', url: c.url }],
    });
  });
}

export function parseNz(xml) {
  return (xml.match(/<camera>[\s\S]*?<\/camera>/g) || []).map((block) => {
    const c = block.replace(/<(journey|journeyLeg|region|way)>[\s\S]*?<\/\1>/g, '');
    const v = (k) => c.match(new RegExp(`<${k}>([^<]*)</${k}>`))?.[1]?.replaceAll('&amp;', '&');
    if (v('offline') === 'true' || !v('imageUrl')) return null;
    return cam('newzealand', v('id'), v('name') || v('description'), v('latitude'), v('longitude'), {
      place: 'New Zealand', refresh: 120, by: 'NZ Transport Agency', images: [{ label: v('direction') || 'Image', url: new URL(v('imageUrl'), 'https://trafficnz.info').href }],
    });
  });
}
const newzealand = async () => parseNz(await get('https://trafficnz.info/service/traffic/rest/4/cameras/all', { type: 'text', timeout: 60000 }));

// Singapur vergibt ständig neue Bildadressen, darum holt die App sie erst beim Anklicken.
const sgLive = () => cached('cams-sg-live', 60e3, async () => (await get('https://api.data.gov.sg/v1/transport/traffic-images')).items[0].cameras);
async function singapore() {
  return (await sgLive()).value.map((c) => cam('singapore', c.camera_id, `Camera ${c.camera_id}`, c.location.latitude, c.location.longitude, {
    place: 'Singapore', refresh: 60, by: 'LTA / data.gov.sg', lookup: true,
  }));
}
// Server, deren Bilder beim Anklicken nachgeladen wurden (die Analyse darf sie dann durchreichen)
export const lookupHosts = new Set();
export async function lookup(id = '') {
  let images = [];
  if (id.startsWith('windy-') && key('windy')) {
    const e = await cached(`cams-look-${id}`, 5 * 60e3, () => windyLookup(id));
    images = e.value;
  } else if (id.startsWith('singapore-')) {
    const c = (await sgLive()).value.find((x) => `singapore-${x.camera_id}` === id);
    if (c) images = [{ label: 'Bild', url: c.image }];
  }
  for (const i of images) try { lookupHosts.add(new URL(i.url).host); } catch { /* kaputt */ }
  return { images };
}


// ---------- ohne Schlüssel ----------
async function iowa() {
  const base = 'https://services.arcgis.com/8lRhdTsQyJpO52F1/arcgis/rest/services/Traffic_Cameras_View/FeatureServer/0/query';
  const out = new Map(); // eine Kamera kann mehrere Zeilen haben (mehrere Blickrichtungen)
  for (let off = 0; off < 20000; off += 2000) {
    const d = await get(`${base}?where=1%3D1&outFields=device_id,Desc_,ImageURL,VideoURL,latitude,longitude,Route&returnGeometry=false&f=json&resultOffset=${off}&resultRecordCount=2000`, { timeout: 60000 });
    for (const { attributes: c } of d.features ?? []) {
      const one = out.get(c.device_id) ?? cam('iowa', c.device_id, c.Desc_, c.latitude, c.longitude, {
        place: `${c.Route ? `${c.Route}, ` : ''}Iowa`, refresh: 120, by: 'Iowa DOT', stream: m3u8(c.VideoURL),
      });
      if (https(c.ImageURL) && !one.images.some((i) => i.url === c.ImageURL)) one.images.push({ label: c.ImageName || `View ${one.images.length + 1}`, url: c.ImageURL });
      one.stream ??= m3u8(c.VideoURL);
      out.set(c.device_id, one);
    }
    if (!d.exceededTransferLimit && (d.features?.length ?? 0) < 2000) break;
  }
  return [...out.values()];
}

async function delaware() {
  return (await get('https://tmc.deldot.gov/json/videocamera.json')).videoCameras.map((c) => (c.enabled && c.status === 'Active'
    ? cam('delaware', c.id, c.title, c.lat, c.lon, { place: `${c.county ? `${c.county} County, ` : ''}Delaware`, by: 'DelDOT', stream: m3u8(c.urls?.m3u8s) })
    : null));
}

async function seattle() {
  const d = await get('https://web.seattle.gov/Travelers/api/Map/Data?zoomId=13&type=2');
  return d.Features.map((f, i) => {
    const views = f.Cameras;
    if (!views?.length) return null;
    return cam('seattle', views[0].Id || i, views[0].Description, f.PointCoordinate[0], f.PointCoordinate[1], {
      place: 'Seattle, Washington', refresh: 120, by: 'Seattle DOT / WSDOT',
      images: views.map((c) => ({ label: c.Description, url: c.Type === 'wsdot' ? `https://images.wsdot.wa.gov/nw/${c.ImageUrl}` : `https://www.seattle.gov/trafficcams/images/${c.ImageUrl}` })),
    });
  });
}

// ---------- mit kostenlosem Schlüssel ----------
// Windy Webcams: Zehntausende Webcams weltweit (Städte, Strände, Berge, Straßen). Bildadressen gelten nur 10 Minuten,
// darum holt die App das Bild erst beim Anklicken (lookup). Kostenlose Stufe: nur privat, nicht verkaufen.
const WINDY = 'https://api.windy.com/webcams/api/v3';
// Windy bremst bei vielen Abrufen (429 + Retry-After in Sekunden): dann so lange warten und nochmal, höchstens 8-mal.
async function windyGet(path) {
  for (let i = 0; ; i++) {
    const res = await fetch(`${WINDY}${path}`, { headers: { 'x-windy-api-key': key('windy'), 'User-Agent': 'Ophan/0.9' }, signal: AbortSignal.timeout(60000) });
    if (res.status === 429 && i < 8) { await new Promise((r) => setTimeout(r, (Number(res.headers.get('retry-after')) || 15) * 1000 + 500)); continue; }
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
  }
}
// Gratis-Stufe: höchstens 1000 Treffer je Abfrage (offset ≤ 1000). Große Länder darum nach Regionen (Bundesländer, US-Staaten)
// aufteilen, sehr große Regionen zusätzlich nach Kamera-Art. Doppelte (mehrere Arten) fallen über die Kennung raus.
const WINDY_MAX = 1050;
async function windyPages(query, add) {
  let total = 0;
  for (let off = 0; off <= 1000; off += 50) {
    const d = await windyGet(`/webcams?limit=50&offset=${off}&${query}&include=location,categories`);
    total = d.total ?? 0;
    for (const w of d.webcams ?? []) add(w);
    if (off + 50 >= total) break;
  }
  return total;
}
async function windy() {
  const [countries, regions, categories] = await Promise.all([windyGet('/countries?lang=en'), windyGet('/regions?lang=en'), windyGet('/categories?lang=en').catch(() => [])]);
  const seen = new Map();
  const add = (w) => {
    if (seen.has(w.webcamId) || (w.status && w.status !== 'active')) return;
    const l = w.location ?? {};
    seen.set(w.webcamId, cam('windy', w.webcamId, w.title, l.latitude, l.longitude, {
      place: [l.city, l.country].filter(Boolean).join(', '), refresh: 600, by: 'Webcams provided by windy.com', lookup: true, cats: (w.categories ?? []).map((x) => x.id ?? x).filter(Boolean),
    }));
  };
  // Fehler bei einem Land/einer Region: überspringen; falscher Schlüssel (401/403): ganz abbrechen
  const safe = async (job) => { try { return await job(); } catch (err) { if (/40[13]/.test(err.message)) throw err; return 0; } };
  await pool(countries, 2, (c) => safe(async () => {
    if ((await windyPages(`countries=${c.code}`, add)) <= WINDY_MAX) return;
    const parts = regions.filter((r) => r.code.startsWith(`${c.code}.`));
    for (const r of parts) await safe(async () => {
      if ((await windyPages(`regions=${r.code}`, add)) <= WINDY_MAX) return;
      for (const k of categories) await safe(() => windyPages(`regions=${r.code}&categories=${k.id}`, add));
    });
  }));
  return [...seen.values()];
}
async function windyLookup(id) {
  const w = await windyGet(`/webcams/${id.replace(/^windy-/, '')}?include=images,player`);
  const i = w.images ?? {};
  // „Today“: Windys eigener Zeitraffer-Player des Tages (offizieller Einbett-Link), damit sich das Bild bewegt
  return [i.current?.preview && { label: 'Now', url: i.current.preview }, i.daylight?.preview && { label: 'Daylight', url: i.daylight.preview },
    /^https:\/\/webcams\.windy\.com\//.test(w.player?.day ?? '') && { label: 'Today (time-lapse)', url: w.player.day, kind: 'embed' }].filter(Boolean);
}

// Schweden: Trafikverket (Straßen- und Wetterkameras)
async function sweden() {
  const q = `<REQUEST><LOGIN authenticationkey="${key('sweden').replace(/[^\w-]/g, '')}"/><QUERY objecttype="Camera" schemaversion="1"><FILTER><EQ name="Active" value="true"/></FILTER></QUERY></REQUEST>`;
  const d = await post('https://api.trafikinfo.trafikverket.se/v2/data.json', q, { 'Content-Type': 'text/xml' });
  const r = d.RESPONSE?.RESULT?.[0];
  if (r?.ERROR) throw new Error(r.ERROR.MESSAGE || 'Error');
  return (r?.Camera ?? []).map((c) => {
    const [lon, lat] = (c.Geometry?.WGS84 ?? '').match(/-?[\d.]+/g) ?? [];
    const url = https(c.PhotoUrl);
    return cam('sweden', c.Id, c.Name, lat, lon, {
      place: `${c.Location ? `${c.Location}, ` : ''}Sweden`, refresh: 300, by: 'Trafikverket',
      images: url ? [{ label: 'Image', url: c.HasFullSizePhoto ? `${url}?type=fullsize` : url }] : [],
    });
  });
}

// Australien: New South Wales (Transport for NSW)
async function nsw() {
  const d = await get('https://api.transport.nsw.gov.au/v1/live/cameras', { headers: { Authorization: `apikey ${key('nsw')}` } });
  return d.features.map((f) => cam('nsw', f.id ?? f.properties.title, f.properties.title, f.geometry.coordinates[1], f.geometry.coordinates[0], {
    place: `${f.properties.region ? `${f.properties.region}, ` : ''}New South Wales`, refresh: 60, by: 'Transport for NSW',
    images: https(f.properties.href) ? [{ label: f.properties.direction || f.properties.view || 'Image', url: f.properties.href }] : [],
  }));
}

// USA: Washington State (ganzer Staat)
async function wsdot() {
  const d = await get(`https://wsdot.wa.gov/Traffic/api/HighwayCameras/HighwayCamerasREST.svc/GetCamerasAsJson?AccessCode=${encodeURIComponent(key('wsdot'))}`, { timeout: 60000 });
  return d.map((c) => (c.IsActive === false ? null : cam('wsdot', c.CameraID, c.Title, c.CameraLocation?.Latitude, c.CameraLocation?.Longitude, {
    place: `${c.CameraLocation?.RoadName ? `${c.CameraLocation.RoadName}, ` : ''}Washington`, refresh: 120, by: 'WSDOT',
    images: https(c.ImageURL) ? [{ label: 'Image', url: c.ImageURL }] : [],
  })));
}

// USA: Ohio (OHGO)
async function ohio() {
  const d = await get(`https://publicapi.ohgo.com/api/v1/cameras?page-all=true&api-key=${encodeURIComponent(key('ohio'))}`, { timeout: 60000 });
  return (d.results ?? []).map((c) => cam('ohio', c.id, c.location || c.description, c.latitude, c.longitude, {
    place: 'Ohio', refresh: 120, by: 'Ohio DOT (OHGO)',
    images: (c.cameraViews ?? []).map((v) => ({ label: v.direction || 'Image', url: https(v.largeUrl) || https(v.smallUrl) })).filter((v) => v.url),
  }));
}

// Viele 511-Seiten in Kanada und den USA laufen auf demselben System, jede mit eigenem kostenlosem Schlüssel.
export function parse511(list, g, place, by) {
  return (Array.isArray(list) ? list : []).map((c) => {
    const views = (c.Views ?? [{ Url: c.Url, Description: c.DirectionOfTravel, Status: c.Status }])
      .filter((v) => https(v.Url) && !/disabled|off/i.test(v.Status ?? ''));
    return cam(g, c.Id ?? c.ID, c.Location || c.Name || c.RoadwayName, c.Latitude, c.Longitude, {
      place: `${c.Roadway || c.RoadwayName ? `${c.Roadway || c.RoadwayName}, ` : ''}${place}`, refresh: 120, by,
      stream: m3u8(c.VideoUrl), images: views.map((v) => ({ label: v.Description || 'Image', url: v.Url })),
    });
  });
}
const SITES_511 = [
  ['ontario', 'Ontario 511', '511on.ca', 'Ontario, Canada'],
  ['alberta', 'Alberta 511', '511.alberta.ca', 'Alberta, Canada'],
  ['newbrunswick', 'New Brunswick 511', '511.gnb.ca', 'New Brunswick, Canada'],
  ['novascotia', 'Nova Scotia 511', '511.novascotia.ca', 'Nova Scotia, Canada'],
  ['yukon', 'Yukon 511', '511yukon.ca', 'Yukon, Canada'],
  ['newyork', 'New York 511', '511ny.org', 'New York'],
  ['georgia', 'Georgia 511', '511ga.org', 'Georgia'],
  ['arizona', 'Arizona 511', 'az511.gov', 'Arizona'],
  ['nevada', 'Nevada 511', 'www.nvroads.com', 'Nevada'],
  ['utah', 'Utah 511', 'udottraffic.utah.gov', 'Utah'],
  ['wisconsin', 'Wisconsin 511', '511wi.gov', 'Wisconsin'],
  ['alaska', 'Alaska 511', '511.alaska.gov', 'Alaska'],
  ['idaho', 'Idaho 511', '511.idaho.gov', 'Idaho'],
  ['louisiana', 'Louisiana 511', '511la.org', 'Louisiana'],
  ['connecticut', 'Connecticut (CTroads)', 'ctroads.org', 'Connecticut'],
];
const site511 = ([id, name, host, place]) => async () => {
  const path = id === 'newyork' ? 'api/getcameras' : 'api/v2/get/cameras';
  return parse511(await get(`https://${host}/${path}?key=${encodeURIComponent(key(id))}&format=json`, { timeout: 60000 }), id, place, name);
};

const SOURCES = [
  ['london', 'London (TfL)', london, 'https://tfl.gov.uk/info-for/open-data-users/'],
  ['finland', 'Finland (Digitraffic)', finland, 'https://www.digitraffic.fi/en/road-traffic/'],
  ['california', 'California (Caltrans)', california, 'https://cwwp2.dot.ca.gov/'],
  ['iceland', 'Iceland (Vegagerðin)', iceland, 'https://www.vegagerdin.is/'],
  ['canada', 'Canada (DriveBC)', canada, 'https://www.drivebc.ca/'],
  ['hongkong', 'Hong Kong (TD)', hongkong, 'https://data.gov.hk/'],
  ['newzealand', 'New Zealand (NZTA)', newzealand, 'https://trafficnz.info/'],
  ['singapore', 'Singapore (LTA)', singapore, 'https://data.gov.sg/'],
  ['iowa', 'Iowa (Iowa DOT)', iowa, 'https://511ia.org/'],
  ['delaware', 'Delaware (DelDOT)', delaware, 'https://deldot.gov/'],
  ['seattle', 'Seattle (SDOT)', seattle, 'https://web.seattle.gov/travelers/'],
  // Mit kostenlosem Schlüssel: signup = wo man ihn bekommt (steht im Reiter Quellen)
  ['windy', 'Windy Webcams (worldwide)', windy, 'https://api.windy.com/webcams', { signup: 'https://api.windy.com/keys', site: 'api.windy.com', ttl: 7, v: 2 }],
  ['sweden', 'Sweden (Trafikverket)', sweden, 'https://api.trafikinfo.trafikverket.se/', { signup: 'https://api.trafikinfo.trafikverket.se/Account/Register', site: 'api.trafikinfo.trafikverket.se' }],
  ['nsw', 'New South Wales (Transport for NSW)', nsw, 'https://opendata.transport.nsw.gov.au/', { signup: 'https://opendata.transport.nsw.gov.au/user/register', site: 'opendata.transport.nsw.gov.au' }],
  ['wsdot', 'Washington State (WSDOT)', wsdot, 'https://wsdot.wa.gov/traffic/api/', { signup: 'https://wsdot.wa.gov/traffic/api/', site: 'wsdot.wa.gov/traffic/api' }],
  ['ohio', 'Ohio (OHGO)', ohio, 'https://publicapi.ohgo.com/', { signup: 'https://publicapi.ohgo.com/accounts/registration', site: 'publicapi.ohgo.com' }],
  ...SITES_511.map((x) => [x[0], x[1], site511(x), `https://${x[2]}/`, { signup: `https://${x[2]}/developers/doc`, site: `${x[2]}/developers` }]),
];
for (const [id, name, , link, k] of SOURCES) report(`cam-${id}`, { name, what: 'Cameras', every: 'list daily, images live', link, ...(k && { needsKey: true, keyId: id, signup: k.signup, site: k.site, ok: null }) });
export const SOURCE_IDS = SOURCES.map((x) => x[0]);
export const KEY_SOURCES = SOURCES.filter((x) => x[4]).map((x) => x[0]);

export async function cameras() {
  let loading = false;
  const lists = await Promise.all(SOURCES.map(async ([id, , load, , k]) => {
    if (k && !key(id)) { report(`cam-${id}`, { ok: null, count: 0, last: null, error: null }); return []; }
    // Mit Schlüssel: eigener Speicher je Schlüssel, damit ein neuer Schlüssel sofort neu lädt
    const tag = k ? `-${createHash('sha256').update(key(id)).digest('hex').slice(0, 8)}${k.v ? `-v${k.v}` : ''}` : ''; // v = Lader geändert: neu holen
    try {
      const job = cached(`cams-${id}${tag}`, (k?.ttl ?? 1) * 24 * 3600e3, async () => {
        const list = (await load()).filter((c) => c && c.lat && c.lon && (c.images.length || c.lookup || c.stream));
        if (!list.length) throw new Error('empty response');
        return list;
      }, { disk: true, retry: 5 * 60e3 });
      // Große Listen (Windy: alle Länder) brauchen beim ersten Mal Minuten. Nicht auf sie warten:
      // die übrigen Kameras kommen sofort, die App fragt kurz darauf nochmal nach (loading).
      job.catch(() => {});
      const e = await Promise.race([job, new Promise((r) => setTimeout(r, 15000, null))]);
      if (!e) { loading = true; report(`cam-${id}`, { ok: null, error: 'loading…' }); return []; }
      report(`cam-${id}`, { ok: !e.error, last: e.time, count: e.value.length, error: e.error?.message ?? null });
      return e.value;
    } catch (err) {
      report(`cam-${id}`, { ok: false, error: k && /HTTP 40[013]/.test(err.message) ? 'Key not accepted' : err.message });
      return [];
    }
  }));
  return { time: Date.now(), list: lists.flat(), loading };
}
