// EBENE: ÖFFENTLICHE KAMERAS (nur offiziell von Behörden veröffentlichte)
import { CONFIG } from '../config.js';
import { tile } from '../symbols.js';
import { api, coord } from '../util.js';
import { Layer, poll } from './layer.js';
import { t } from '../i18n.js';

class Cameras extends Layer {
  start() {
    poll(this, 6 * 3600e3, async () => {
      const d = await api('/api/cameras'), ids = new Set();
      for (const c of d.list) { ids.add(c.id); this.put(c.id, c); }
      for (const id of [...this.items.keys()]) if (!ids.has(id)) this.remove(id);
    });
  }
  async load(it) { if (it.lookup) it.images = (await api(`/api/cameras/lookup?id=${it.id}`)).images; }
  searchText(it) { return `${it.name} ${it.place}`; }
  details(it) {
    return {
      title: it.name, subtitle: it.place,
      head: [[t('Operator'), it.by], [t('Location'), coord(it.lat, it.lon)]],
      rows: [],
      media: it.images.length || it.stream || it.video ? { ...it, analyse: true } : null,
      mediaTitle: it.stream ? t('Live video') : t('Camera image'),
    };
  }
}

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
export default new Cameras({
  id: 'cameras', name: t('Public cameras'), icon: 'cctv', moves: false, farScale: 0.22, size: CONFIG.size.cameras, labelDistance: 12_000, focus: 4_000,
  sources: GROUPS.map(([id]) => `cam-${id}`),
  groups: GROUPS.map(([id, name]) => group(id, name)),
});
