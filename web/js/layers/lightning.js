import { CONFIG } from '../config.js';
import { tile } from '../symbols.js';
import { ago, api, clock, coord, fmt } from '../util.js';
import { Layer, poll } from './layer.js';
import { t } from '../i18n.js';

const SOURCE = { EUMETSAT: 'EUMETSAT, seen from space', NOAA: 'NOAA, sensors on the ground' };

export function trend(now, was) {
  if (was == null) return null;
  if (now >= was * 1.3 && now - was >= 2) return 'getting stronger';
  if (now <= was / 1.3 && was - now >= 2) return 'getting weaker';
  return 'about the same';
}

class Lightning extends Layer {
  start() {
    poll(this, 2 * 60e3, async () => {
      const d = await api('/api/lightning'), ids = new Set();
      for (const s of d.list) { ids.add(s.id); this.put(s.id, s); }
      for (const id of [...this.items.keys()]) if (!ids.has(id)) this.remove(id);
      this.dirty = true;
    });
  }
  label() { return t('Lightning'); }
  searchText() { return ''; }
  details(it) {
    const change = trend(it.n, it.was);
    return {
      title: t('Lightning'), subtitle: this.groups.get(it.g).name,
      head: [
        [t('Flashes'), t('about {n} in {m} minutes', { n: fmt(it.n), m: it.min })],
        [t('Trend'), change && t(change)],
        [t('Seen since'), it.since < it.t ? clock(it.since) : null],
        [t('Measured'), `${clock(it.t)} (${ago(it.t)})`],
        [t('Location'), coord(it.lat, it.lon)],
      ],
      rows: [
        [t('Source'), t(SOURCE[it.src])],
        [t('Good to know'), t('The symbol is the middle of the flashes within about 40 km. It is not the exact spot of one strike.')],
      ],
    };
  }
}

const c = CONFIG.colors;
export default new Lightning({
  id: 'lightning', name: t('Lightning'), icon: 'zap', moves: false, size: CONFIG.size.lightning, farScale: 0.45, focus: 400_000,
  sources: ['lightning-eum', 'lightning-noaa'],
  groups: [
    { id: 'heavy', name: t('Very many flashes'), color: c.boltHeavy, image: tile('zap', c.boltHeavy) },
    { id: 'many', name: t('Many flashes'), color: c.boltMany, image: tile('zap', c.boltMany) },
    { id: 'few', name: t('Few flashes'), color: c.boltFew, image: tile('zap', c.boltFew) },
  ],
});
