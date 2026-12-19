// EBENE: FLÜGE
import { CONFIG } from '../config.js';
import { getView } from '../globe.js';
import { arrow } from '../symbols.js';
import { advance, ago, api, arc, distance, fmt } from '../util.js';
import { Layer, poll } from './layer.js';
import { t } from '../i18n.js';

const C = window.Cesium;
const MAX_AGE = 20 * 60e3; // ohne neue Meldung nach 20 min ausblenden
const scratch = new C.Cartesian3();
const KMH = 3.6, FT = 1 / 0.3048;

const heli = { air: arrow('heli', CONFIG.colors.flights), ground: arrow('heli', CONFIG.colors.flightsGround) };

class Flights extends Layer {
  rotates = true;

  imageOf(it) { return it.kind === 'Helicopter' ? heli[it.g] : null; }
  put(id, data) { // Art kommt manchmal erst mit der zweiten Meldung: dann das Symbol tauschen
    const old = this.items.get(id)?.kind, it = super.put(id, data);
    if (old !== undefined && old !== it.kind) this.paint(it);
    return it;
  }

  start() {
    let worldTime = 0;
    poll(this, CONFIG.poll.flightsWorld, async () => {
      const d = await api('/api/flights/world');
      if (d.time === worldTime) return this.expire();
      worldTime = d.time;
      const now = Date.now();
      for (const f of d.list) {
        const old = this.items.get(f.id);
        if (now - f.t < MAX_AGE && (!old || old.t < f.t)) this.put(f.id, { ...f, g: f.ground ? 'ground' : 'air', src: 'OpenSky' });
      }
      this.expire();
    });

    poll(this, CONFIG.poll.flightsNear, async () => {
      const v = getView();
      if (v.dist > CONFIG.distance.flightsLive) return;
      const d = await api(`/api/flights/near?lat=${v.lat.toFixed(2)}&lon=${v.lon.toFixed(2)}&r=${Math.round(Math.min(250, v.radius / 1852))}`);
      const ids = new Set();
      for (const f of d.list) {
        ids.add(f.id);
        const old = this.items.get(f.id);
        if (!old || old.t < f.t) this.put(f.id, { ...f, g: f.ground ? 'ground' : 'air', src: 'adsb.lol' });
      }
      // Wer im abgefragten Kreis sein müsste, aber nicht mehr gemeldet wird, ist gelandet oder weg.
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

  // Zwischen zwei Meldungen fliegt das Flugzeug mit Kurs und Tempo weiter.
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
    it.info = await api(`/api/flights/info?hex=${it.id}&cs=${encodeURIComponent(it.cs)}`);
    const r = it.info.route;
    if (!r?.origin || !r?.destination) return;
    // Strecken werden über das Rufzeichen geraten. Passt sie nicht zur Position, lieber weglassen.
    const o = r.origin, d = r.destination, lat = it.lat2 ?? it.lat, lon = it.lon2 ?? it.lon;
    const direct = distance(o.latitude, o.longitude, d.latitude, d.longitude);
    const via = distance(o.latitude, o.longitude, lat, lon) + distance(lat, lon, d.latitude, d.longitude);
    if (via < direct * 1.4 + 200_000) it.route = r;
  }

  lines(it) {
    if (!it.route) return [];
    const { origin: o, destination: d } = it.route, here = [it.lat2, it.lon2, it.alt];
    return [
      { points: arc([o.latitude, o.longitude, 0], here), color: CONFIG.colors.route },
      { points: arc(here, [d.latitude, d.longitude, 0]), color: CONFIG.colors.route, dashed: true },
    ];
  }

  details(it) {
    const a = it.info?.aircraft, r = it.route;
    const airport = (p) => `${p.municipality} (${p.iata_code || p.icao_code})`;
    return {
      title: this.label(it),
      subtitle: r?.airline?.name || a?.registered_owner || (it.ground ? t('On the ground') : t('Aircraft')),
      head: [
        [t('Last update'), ago(it.t)],
        r && [t('From'), airport(r.origin)],
        r && [t('To'), airport(r.destination)],
        [t('Source'), it.src],
      ],
      rows: [
        [t('Kind'), it.kind && [kinds(it)].flat().map((k) => t(k)).join(' · ')],
        [t('Altitude'), it.ground ? t('on the ground') : `${fmt(it.alt)} m (${fmt(it.alt * FT)} ft)`],
        [t('Speed'), `${fmt(it.gs * KMH)} km/h`],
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

const kinds = (it) => (it.mil && it.kind !== 'Military' ? ['Military', it.kind] : it.kind); // Militär-Hubschrauber zählen zu beidem
const band = (it) => (it.ground ? t('On the ground') : it.alt < 3000 ? t('below 3,000 m') : it.alt < 9000 ? '3,000–9,000 m' : t('above 9,000 m'));
export const FLIGHT_FACETS = [
  { id: 'kind', name: t('Kind'), get: kinds, show: t },
  { id: 'airline', name: t('Airline'), get: (it) => it.airline },
  { id: 'maker', name: t('Manufacturer'), get: (it) => it.maker },
  { id: 'model', name: t('Model'), get: (it) => it.model || it.desc },
  { id: 'type', name: t('Type code'), get: (it) => it.type },
  { id: 'country', name: t('Country of registration'), get: (it) => it.country },
  { id: 'category', name: t('Size class'), get: (it) => it.size, show: t },
  { id: 'altitude', name: t('Altitude'), get: band },
  { id: 'callsign', name: t('Callsign starts with'), get: (it) => (it.cs ? [it.cs.slice(0, 3), it.cs.slice(0, 2)] : []) },
];

export default new Flights({
  id: 'flights', name: t('Flights'), icon: 'plane', sources: ['opensky', 'adsb', 'aircraft-db'], facets: FLIGHT_FACETS, quick: 'kind', size: CONFIG.size.flights, labelDistance: 350_000, focus: 60_000,
  groups: [
    { id: 'air', name: t('Airborne'), color: CONFIG.colors.flights, image: arrow('plane', CONFIG.colors.flights) },
    { id: 'ground', name: t('On the ground'), color: CONFIG.colors.flightsGround, image: arrow('plane', CONFIG.colors.flightsGround) },
  ],
});
