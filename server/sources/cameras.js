// ÖFFENTLICHE KAMERAS
// Nur Kameras, die Behörden selbst offiziell veröffentlichen (Verkehr, Straßenwetter).
// Neue Quelle: Funktion schreiben, die eine Liste liefert, und unten in SOURCES eintragen.
import { cached, get, report } from '../util.js';

const num = (v) => { const n = parseFloat(v); return Number.isFinite(n) ? n : null; };
const cam = (g, id, name, lat, lon, rest) => ({ id: `${g}-${id}`, g, name, lat: num(lat), lon: num(lon), images: [], ...rest });

async function london() {
  return (await get('https://api.tfl.gov.uk/Place/Type/JamCam')).map((c) => {
    const p = Object.fromEntries(c.additionalProperties.map((x) => [x.key, x.value]));
    if (p.available === 'false') return null;
    return cam('london', c.id, c.commonName, c.lat, c.lon, {
      place: 'London', refresh: 120, by: 'Transport for London', video: p.videoUrl, images: [{ label: p.view || 'Image', url: p.imageUrl }],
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
        place: `${l.nearbyPlace || l.county}, Kalifornien`, refresh: 60, by: 'Caltrans',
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
    place: `${c.region_name}, British Columbia`, refresh: 300, by: 'DriveBC', images: [{ label: 'Bild', url: `https://www.drivebc.ca/images/${c.id}.jpg` }],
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
export async function lookup(id) {
  const c = (await sgLive()).value.find((x) => `singapore-${x.camera_id}` === id);
  return { images: c ? [{ label: 'Bild', url: c.image }] : [] };
}

const SOURCES = [
  ['london', 'London (TfL)', london, 'https://tfl.gov.uk/info-for/open-data-users/'],
  ['finland', 'Finland (Digitraffic)', finland, 'https://www.digitraffic.fi/en/road-traffic/'],
  ['california', 'California (Caltrans)', california, 'https://cwwp2.dot.ca.gov/'],
  ['iceland', 'Iceland (Vegagerðin)', iceland, 'https://www.vegagerdin.is/'],
  ['canada', 'Canada (DriveBC)', canada, 'https://www.drivebc.ca/'],
  ['hongkong', 'Hong Kong (TD)', hongkong, 'https://data.gov.hk/'],
  ['newzealand', 'New Zealand (NZTA)', newzealand, 'https://trafficnz.info/'],
  ['singapore', 'Singapore (LTA)', singapore, 'https://data.gov.sg/'],
];
for (const [id, name, , link] of SOURCES) report(`cam-${id}`, { name, what: 'Cameras', every: 'list daily, images live', link });

export async function cameras() {
  const lists = await Promise.all(SOURCES.map(async ([id, , load]) => {
    try {
      const e = await cached(`cams-${id}`, 24 * 3600e3, async () => {
        const list = (await load()).filter((c) => c && c.lat && c.lon && (c.images.length || c.lookup || c.stream));
        if (!list.length) throw new Error('empty response');
        return list;
      }, { disk: true, retry: 5 * 60e3 });
      report(`cam-${id}`, { ok: !e.error, last: e.time, count: e.value.length, error: e.error?.message ?? null });
      return e.value;
    } catch (err) {
      report(`cam-${id}`, { ok: false, error: err.message });
      return [];
    }
  }));
  return { time: Date.now(), list: lists.flat() };
}
