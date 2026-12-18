// EBENE: SCHIFFE
import { CONFIG } from '../config.js';
import { arrow } from '../symbols.js';
import { advance, ago, api, fmt } from '../util.js';
import { Layer, poll } from './layer.js';

const C = window.Cesium;
const scratch = new C.Cartesian3();
const KT = 0.514444;

const NAV = ['Under way using engine', 'At anchor', 'Not under command', 'Restricted manoeuvrability', 'Constrained by draught', 'Moored', 'Aground', 'Fishing', 'Sailing'];
const TYPES = [[30, 'Fishing'], [31, 'Tug'], [35, 'Military'], [36, 'Sailing boat'], [37, 'Pleasure craft'], [50, 'Pilot'], [51, 'Search and rescue'], [52, 'Tug'], [55, 'Law enforcement']];

function kind(t) {
  if (t >= 60 && t < 70) return ['passenger', 'Passenger ship'];
  if (t >= 70 && t < 80) return ['cargo', 'Cargo ship'];
  if (t >= 80 && t < 90) return ['tanker', 'Tanker'];
  if (t >= 40 && t < 50) return ['passenger', 'High-speed ferry'];
  return ['other', TYPES.find(([n]) => n === t)?.[1] ?? 'Vessel'];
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
      head: [['Last update', ago(it.t)], ['Destination', it.dest], ['Status', NAV[it.nav]]],
      rows: [
        ['Speed', `${fmt(it.sog, 1)} kn (${fmt(it.sog * 1.852)} km/h)`],
        ['Course', `${fmt(it.cog)}°`],
        ['Length × beam', it.len ? `${it.len} × ${it.wid} m` : null],
        ['MMSI', String(it.id)],
        ['IMO', it.imo ? String(it.imo) : null],
        ['Call sign', it.call],
      ],
    };
  }
}

const group = (id, name, color) => ({ id, name, color, image: arrow('ship', color) });
export default new Ships({
  id: 'ships', name: 'Ships', icon: 'ship', sources: ['digitraffic-ais', 'aisstream'], size: CONFIG.size.ships, labelDistance: 120_000, focus: 15_000,
  groups: [
    group('cargo', 'Cargo', CONFIG.colors.ships),
    group('tanker', 'Tanker', CONFIG.colors.tanker),
    group('passenger', 'Passenger and ferries', CONFIG.colors.passenger),
    group('other', 'Other', CONFIG.colors.shipOther),
  ],
});
