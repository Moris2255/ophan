// EBENE: SCHIFFE
import { CONFIG } from '../config.js';
import { arrow } from '../symbols.js';
import { advance, ago, api, fmt } from '../util.js';
import { Layer, poll } from './layer.js';
import { t } from '../i18n.js';

const C = window.Cesium;
const scratch = new C.Cartesian3();
const KT = 0.514444;

const NAV = [t('Under way using engine'), t('At anchor'), t('Not under command'), t('Restricted manoeuvrability'), t('Constrained by draught'), t('Moored'), t('Aground'), t('Engaged in fishing'), t('Sailing')];
const TYPES = [[30, t('Fishing')], [31, t('Tug')], [35, t('Military')], [36, t('Sailing boat')], [37, t('Pleasure craft')], [50, t('Pilot')], [51, t('Search and rescue')], [52, t('Tug')], [55, t('Law enforcement')]];

function kind(code) {
  if (code >= 60 && code < 70) return ['passenger', t('Passenger ship')];
  if (code >= 70 && code < 80) return ['cargo', t('Cargo ship')];
  if (code >= 80 && code < 90) return ['tanker', 'Tanker'];
  if (code >= 40 && code < 50) return ['passenger', t('High-speed ferry')];
  return ['other', TYPES.find(([n]) => n === code)?.[1] ?? t('Vessel')];
}

class Ships extends Layer {
  rotates = true;

  start() {
    this.reload = poll(this, CONFIG.poll.ships, async () => {
      const d = await api('/api/ships');
      const ids = new Set();
      for (const s of d.list) {
        ids.add(s.id);
        const old = this.items.get(s.id), g = kind(s.type)[0];
        if (!old || old.t < s.t || old.g !== g) this.put(s.id, { ...s, g, glide: 4000 });
      }
      for (const id of [...this.items.keys()]) if (!ids.has(id)) this.remove(id);
    });
  }

  positionAt(it, now) {
    // Höchstens 10 Minuten weiterrechnen, sonst fahren Schiffe über Land.
    const dt = it.sog > 0.5 ? Math.min(600, Math.max(0, now - it.t) / 1000) : 0;
    [it.lat2, it.lon2] = dt ? advance(it.lat, it.lon, it.cog, it.sog * KT * dt) : [it.lat, it.lon];
    return C.Cartesian3.fromDegrees(it.lon2, it.lat2, 0, undefined, scratch);
  }

  label(it) { return it.name || String(it.id); }
  searchText(it) { return `${it.name ?? ''} ${it.id} ${it.call ?? ''}`; }

  details(it) {
    return {
      title: this.label(it), subtitle: kind(it.type)[1],
      head: [[t('Last update'), ago(it.t)], [t('Destination'), it.dest], ['Status', NAV[it.nav]]],
      rows: [
        [t('Speed'), `${fmt(it.sog, 1)} kn (${fmt(it.sog * 1.852)} km/h)`],
        [t('Course'), `${fmt(it.cog)}°`],
        [t('Length × beam'), it.len ? `${it.len} × ${it.wid} m` : null],
        ['MMSI', String(it.id)],
        ['IMO', it.imo ? String(it.imo) : null],
        [t('Call sign'), it.call],
      ],
    };
  }
}

const group = (id, name, color) => ({ id, name, color, image: arrow('ship', color) });
export default new Ships({
  id: 'ships', name: t('Ships'), icon: 'ship', sources: ['digitraffic-ais', 'aisstream'], size: CONFIG.size.ships, labelDistance: 120_000, focus: 15_000,
  groups: [
    group('cargo', t('Cargo'), CONFIG.colors.ships),
    group('tanker', 'Tanker', CONFIG.colors.tanker),
    group('passenger', t('Passenger and ferries'), CONFIG.colors.passenger),
    group('other', t('Other'), CONFIG.colors.shipOther),
  ],
});
