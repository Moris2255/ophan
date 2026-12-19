// EBENE: ÖFFENTLICHE KAMERAS (nur offiziell von Behörden veröffentlichte)
import { CONFIG } from '../config.js';
import { tile } from '../symbols.js';
import { api, coord, distance } from '../util.js';
import { Layer, poll } from './layer.js';
import { t } from '../i18n.js';

class Cameras extends Layer {
  start() {
    // reload() = sofort neu holen (z. B. nach neuem Schlüssel). Lädt der Server noch eine große Liste, in 30 s nochmal.
    this.reload = poll(this, 6 * 3600e3, async () => {
      const d = await api('/api/cameras'), ids = new Set();
      for (const c of d.list) { ids.add(c.id); this.put(c.id, c); }
      for (const id of [...this.items.keys()]) if (!ids.has(id)) this.remove(id);
      clearTimeout(this.again);
      if (d.loading) this.again = setTimeout(() => this.reload(), 30000);
    });
  }
  async load(it) { if (it.lookup) it.images = (await api(`/api/cameras/lookup?id=${it.id}`)).images; }
  searchText(it) { return `${it.name} ${it.place}`; }
  details(it) {
    return {
      title: it.name, subtitle: it.place,
      head: [[t('Operator'), it.by], [t('Kind'), kindsOf(it).join(', ')], [t('Location'), coord(it.lat, it.lon)]],
      rows: [],
      media: it.images.length || it.stream || it.video ? { ...it, analyse: true } : null,
      mediaTitle: it.stream ? t('Live video') : t('Camera image'),
    };
  }
}

// Art der Kamera: bei Windy aus den Kategorien, sonst aus Quelle und Namen. Alle Behörden-Quellen sind Verkehrskameras.
const WINDY_KIND = { traffic: 'Road / traffic', city: 'City', square: 'City', building: 'City', beach: 'Beach', coast: 'Beach', mountain: 'Mountain', forest: 'Landscape', landscape: 'Landscape', meteo: 'Weather', airport: 'Airport', harbor: 'Harbor / port', marina: 'Harbor / port', lake: 'Lake / river', river: 'Lake / river', sportArea: 'Sports', resort: 'Resort', camping: 'Resort', island: 'Beach', golf: 'Sports', village: 'City', park: 'Landscape', water: 'Lake / river', indoor: 'Indoor', underwater: 'Underwater', animals: 'Animals', bridge: 'Bridge', observatory: 'Weather', pool: 'Sports' };
export function kindsOf(it) {
  if (it.cats?.length) return [...new Set(it.cats.map((c) => WINDY_KIND[c]).filter(Boolean))].map((k) => t(k));
  const n = `${it.name} ${it.place}`;
  const out = [];
  if (/bridge|brücke|bro\b/i.test(n)) out.push(t('Bridge'));
  if (/tunnel/i.test(n)) out.push(t('Tunnel'));
  if (/border|grenz|port of entry|crossing/i.test(n)) out.push(t('Border crossing'));
  if (/pass\b|summit|mountain|mt\.?\s/i.test(n)) out.push(t('Mountain'));
  if (/ferry|harbou?r|port\b/i.test(n)) out.push(t('Harbor / port'));
  out.push(it.g === 'london' || it.g === 'seattle' ? t('City') : /\b(I-|US-?\d|SR-?\d|Hwy|Highway|Route|A\d|M\d|E\d|Autobahn|motorway|freeway|interstate)/i.test(n) ? t('Highway') : t('Road / traffic'));
  return out;
}
export const CAMERA_FACETS = [
  { id: 'kind', name: t('Kind'), get: kindsOf },
  { id: 'video', name: t('Picture'), get: (it) => (it.stream ? t('Live video') : it.video ? t('Short clips') : t('Still images')) },
  { id: 'place', name: t('Place'), get: (it) => it.place?.split(', ').filter(Boolean) },
];

const image = tile('cctv', CONFIG.colors.cameras);
// Eine Gruppe je Quelle (gleiche ids wie in server/sources/cameras.js). Quellen mit Schlüssel bleiben leer, bis einer da ist.
const GROUPS = [
  ['windy', t('Webcams worldwide (Windy)')],
  ['california', t('California (live video)')], ['london', t('London (video)')], ['finland', t('Finland')], ['iceland', t('Iceland')],
  ['canada', t('British Columbia')], ['hongkong', t('Hong Kong')], ['newzealand', t('New Zealand')], ['singapore', t('Singapore')],
  ['iowa', t('Iowa (live video)')], ['delaware', t('Delaware (live video)')], ['seattle', t('Seattle')],
  ['sweden', t('Sweden')], ['nsw', t('New South Wales')], ['wsdot', t('Washington State')], ['ohio', t('Ohio')],
  ['ontario', 'Ontario'], ['alberta', 'Alberta'], ['newbrunswick', 'New Brunswick'], ['novascotia', 'Nova Scotia'], ['yukon', 'Yukon'],
  ['newyork', 'New York'], ['georgia', 'Georgia'], ['arizona', 'Arizona'], ['nevada', 'Nevada'], ['utah', 'Utah'], ['wisconsin', 'Wisconsin'],
  ['alaska', 'Alaska'], ['idaho', 'Idaho'], ['louisiana', 'Louisiana'], ['connecticut', 'Connecticut'],
];
const group = (id, name) => ({ id, name, color: CONFIG.colors.cameras, image });
export const usable = (c) => !!(c.images.length || c.stream || c.video || c.lookup); // hat (oder holt) ein Bild
// Nächste Kamera zu einem Ort (für „Kamera in der Nähe“ bei Zügen, Bussen, Schiffen, tief fliegenden Flugzeugen).
// Es wird nur der Ort verglichen, niemand wird erkannt oder über Kameras hinweg verfolgt.
export function nearestCamera(lat, lon, maxKm = 3) {
  const layer = cameras;
  let best = null, bestD = maxKm * 1000;
  const dLat = maxKm / 111, dLon = maxKm / (111 * Math.max(0.1, Math.cos((lat * Math.PI) / 180)));
  for (const c of layer.items.values()) {
    if (Math.abs(c.lat - lat) > dLat || Math.abs(c.lon - lon) > dLon) continue;
    if (!layer.groups.get(c.g).on || !usable(c)) continue;
    const d = distance(lat, lon, c.lat, c.lon);
    if (d < bestD) { bestD = d; best = c; }
  }
  return best && { cam: best, m: Math.round(bestD) };
}

// Die n nächsten anderen Kameras (für die Seiten der Großansicht), nur Ort, niemand wird verfolgt.
export function nearCameras(lat, lon, n = 2, not = null, maxKm = 60) {
  const dLat = maxKm / 111, dLon = maxKm / (111 * Math.max(0.1, Math.cos((lat * Math.PI) / 180))), out = [];
  for (const c of cameras.items.values()) {
    if (c === not || Math.abs(c.lat - lat) > dLat || Math.abs(c.lon - lon) > dLon) continue;
    if (!cameras.groups.get(c.g).on || !usable(c)) continue;
    const m = distance(lat, lon, c.lat, c.lon);
    if (m > 1 && m <= maxKm * 1000) out.push({ cam: c, m: Math.round(m) });
  }
  out.sort((a, b) => a.m - b.m);
  // Ist die Kamera selbst live, zuerst Live-Kameras nehmen (Standbilder nur, wenn es nicht genug gibt)
  const live = out.filter(({ cam: c }) => c.stream || c.video);
  return (not?.stream || not?.video) && live.length ? [...live, ...out.filter((x) => !live.includes(x))].slice(0, n) : out.slice(0, n);
}

const cameras = new Cameras({
  id: 'cameras', name: t('Public cameras'), icon: 'cctv', facets: CAMERA_FACETS, quick: 'video', moves: false, farScale: 0.22, size: CONFIG.size.cameras, labelDistance: 12_000, focus: 4_000,
  sources: GROUPS.map(([id]) => `cam-${id}`),
  groups: GROUPS.map(([id, name]) => group(id, name)),
});
export default cameras;
