import { CONFIG } from '../config.js';
import { getView } from '../globe.js';
import { GAP } from '../heights.js';
import { reload, selection } from '../selection.js';
import { arrow } from '../symbols.js';
import { advance, ago, api, arc, distance, fmt } from '../util.js';
import { Layer, poll } from './layer.js';
import { t } from '../i18n.js';

const C = window.Cesium;
const MAX_AGE = 20 * 60e3;
const scratch = new C.Cartesian3();
const KMH = 3.6, FT = 1 / 0.3048;

const heli = { air: arrow('heli', CONFIG.colors.flights), ground: arrow('heli', CONFIG.colors.flightsGround) };

class Flights extends Layer {
  rotates = true;

  imageOf(it) { return it.kind === 'Helicopter' ? heli[it.g] : null; }
  put(id, data) {
    const old = this.items.get(id), kind = old?.kind, cs = old?.cs, it = super.put(id, data);
    if (kind !== undefined && kind !== it.kind) this.paint(it);
    if (old && it.cs && cs !== it.cs) { it.info = it.route = it.path = null; if (selection.it === it) reload(); }
    return it;
  }

  start() {
    let since = 0;
    poll(this, CONFIG.poll.flightsWorld, async () => {
      const d = await api(`/api/flights/world?since=${since}&on=${+this.on}`);
      since = d.time;
      const now = Date.now();
      for (const id of d.gone) if (now - (this.items.get(id)?.t ?? now) > 60e3) this.remove(id);
      for (const f of d.list) {
        const old = this.items.get(f.id);
        if (now - f.t < MAX_AGE && (!old || old.t < f.t || (old.t === f.t && (old.kind !== f.kind || old.model !== f.model)))) this.put(f.id, { ...f, g: f.ground ? 'ground' : 'air' });
      }
      this.expire();
    }, { always: true });

    poll(this, CONFIG.poll.flightsNear, async () => {
      const v = getView();
      if (v.dist > CONFIG.distance.flightsLive) return;
      const d = await api(`/api/flights/near?lat=${v.lat.toFixed(2)}&lon=${v.lon.toFixed(2)}&r=${Math.round(Math.min(250, v.radius / 1852))}`);
      const ids = new Set();
      for (const f of d.list) {
        ids.add(f.id);
        const old = this.items.get(f.id);
        if (!old || old.t < f.t) this.put(f.id, { ...f, g: f.ground ? 'ground' : 'air' });
      }
      const now = Date.now();
      for (const it of this.items.values()) {
        if (!ids.has(it.id) && now - it.t > 90e3 && distance(d.lat, d.lon, it.lat2 ?? it.lat, it.lon2 ?? it.lon) < (d.r - 10) * 1852) this.remove(it.id);
      }
    });
  }

  expire() {
    const now = Date.now();
    for (const it of this.items.values()) {
      const landing = !it.ground && it.alt < 1500 && it.vr < -1;
      if (now - it.t > (landing ? 4 * 60e3 : MAX_AGE)) this.remove(it.id);
    }
  }

  positionAt(it, now) {
    const dt = Math.max(0, now - it.t) / 1000;
    let alt = it.alt;
    if (it.ground || it.gs < 5) { it.lat2 = it.lat; it.lon2 = it.lon; } else {
      [it.lat2, it.lon2] = advance(it.lat, it.lon, it.trk, it.gs * dt);
      alt = Math.max(50, it.alt + it.vr * Math.min(dt, 60));
    }
    it.hdg = it.trk;
    return C.Cartesian3.fromDegrees(it.lon2, it.lat2, alt, undefined, scratch);
  }

  label(it) { return it.cs || it.reg || it.id.toUpperCase(); }
  searchText(it) { return `${it.cs} ${it.reg ?? ''} ${it.id}`; }

  async load(it) {
    const cs = it.cs, info = await api(`/api/flights/info?hex=${it.id}&cs=${encodeURIComponent(cs)}`);
    if (it.cs !== cs) return;
    it.info = info; it.route = null;
    const r = info.route;
    if (!r?.origin || !r?.destination) return;
    const o = r.origin, d = r.destination, lat = it.lat2 ?? it.lat, lon = it.lon2 ?? it.lon;
    const direct = distance(o.latitude, o.longitude, d.latitude, d.longitude);
    const via = distance(o.latitude, o.longitude, lat, lon) + distance(lat, lon, d.latitude, d.longitude);
    const [first] = it.path?.whole ? it.path.list : [];
    if (via < direct * 1.4 + 200_000 && !(first && distance(o.latitude, o.longitude, first[1], first[2]) > 80_000)) it.route = r;
  }

  lines(it) {
    const list = it.path?.list ?? [], here = [it.lat2, it.lon2, it.alt], known = list.length > 1, { origin: o, destination: d } = it.route ?? {}, out = [];
    const guess = (a, b) => out.push({ points: arc(a, b), color: CONFIG.colors.route, dashed: true });
    for (let i = 1; i < list.length; i++) if (list[i][0] - list[i - 1][0] > GAP) guess(list[i - 1].slice(1, 4), list[i].slice(1, 4));
    if (!o || !d) return out;
    const first = known ? list[0].slice(1, 4) : here;
    if (!known || (!it.path.whole && distance(o.latitude, o.longitude, first[0], first[1]) > 20_000)) guess([o.latitude, o.longitude, 0], first);
    guess(here, [d.latitude, d.longitude, 0]);
    return out;
  }

  details(it) {
    const a = it.info?.aircraft, r = it.route;
    const airport = (p) => `${p.municipality} (${p.iata_code || p.icao_code})`;
    return {
      title: this.label(it),
      subtitle: r?.airline?.name || a?.registered_owner || (it.ground ? t('On the ground') : t('Aircraft')),
      head: [
        [t('Altitude'), it.ground ? t('on the ground') : `${fmt(it.alt)} m (${fmt(it.alt * FT)} ft)`],
        [t('Speed'), `${fmt(it.gs * KMH)} km/h`],
        r && [t('From'), r.origin && airport(r.origin)],
        r && [t('To'), r.destination && airport(r.destination)],
        [t('Last update'), ago(it.t)],
        [t('Source'), it.src],
        [t('Flight path'), it.path?.military && t('Not shown for military aircraft')],
      ],
      rows: [
        [t('Kind'), it.kind && [kinds(it)].flat().map((k) => t(k)).join(' · ')],
        [t('Climb / descent'), `${fmt(it.vr, 1)} m/s`],
        [t('Track'), `${fmt(it.trk)}°`],
        [t('Airline'), it.airline],
        [t('Type'), a ? `${a.manufacturer} ${a.type}` : it.model || it.desc || it.type],
        [t('Type code'), it.type],
        [t('Registration'), it.reg || a?.registration],
        [t('Owner'), a?.registered_owner],
        [t('Country'), a?.registered_owner_country_name || it.country],
        ['Transponder', it.id.toUpperCase()],
        ['Squawk', it.sq],
      ],
      media: a?.url_photo_thumbnail ? { images: [{ label: t('Photo'), url: a.url_photo_thumbnail }], by: 'airport-data.com' } : null,
      mediaTitle: t('Photo'),
      plan: it.type || a?.icao_type,
    };
  }
}

const kinds = (it) => (it.mil && it.kind !== 'Military' ? ['Military', it.kind] : it.kind);
const BANDS = ['On the ground', 'below 3,000 m', '3,000–9,000 m', 'above 9,000 m'], OLD = ['Am Boden', 'unter 3.000 m', '3.000–9.000 m', 'über 9.000 m'];
const band = (it) => BANDS[it.ground ? 0 : it.alt < 3000 ? 1 : it.alt < 9000 ? 2 : 3];
export const FLIGHT_FACETS = [
  { id: 'kind', name: t('Kind'), get: kinds, show: t },
  { id: 'airline', name: t('Airline'), get: (it) => it.airline },
  { id: 'maker', name: t('Manufacturer'), get: (it) => it.maker },
  { id: 'model', name: t('Model'), get: (it) => it.model || it.desc },
  { id: 'type', name: t('Type code'), get: (it) => it.type },
  { id: 'country', name: t('Country of registration'), get: (it) => it.country },
  { id: 'category', name: t('Size class'), get: (it) => it.size, show: t },
  { id: 'altitude', name: t('Altitude'), get: band, show: t, old: (list) => list.map((v) => BANDS[OLD.indexOf(v)] ?? v) },
  { id: 'callsign', name: t('Callsign starts with'), get: (it) => (it.cs ? [it.cs.slice(0, 3), it.cs.slice(0, 2)] : []) },
];

export default new Flights({
  id: 'flights', name: t('Flights'), icon: 'plane', sources: ['adsb', 'opensky', 'aircraft-db'], facets: FLIGHT_FACETS, quick: 'kind', size: CONFIG.size.flights, labelDistance: 350_000, focus: 60_000,
  groups: [
    { id: 'air', name: t('Airborne'), color: CONFIG.colors.flights, image: arrow('plane', CONFIG.colors.flights) },
    { id: 'ground', name: t('On the ground'), color: CONFIG.colors.flightsGround, image: arrow('plane', CONFIG.colors.flightsGround) },
  ],
});
