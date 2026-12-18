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
const group = (id, name) => ({ id, name, color: CONFIG.colors.cameras, image });
export default new Cameras({
  id: 'cameras', name: t('Public cameras'), icon: 'cctv', moves: false, farScale: 0.22, size: CONFIG.size.cameras, labelDistance: 12_000, focus: 4_000,
  sources: ['cam-london', 'cam-finland', 'cam-california', 'cam-iceland', 'cam-canada', 'cam-hongkong', 'cam-newzealand', 'cam-singapore'],
  groups: [
    group('california', t('California (live video)')), group('london', t('London (video)')), group('finland', t('Finland')), group('iceland', t('Iceland')),
    group('canada', t('Canada')), group('hongkong', t('Hong Kong')), group('newzealand', t('New Zealand')), group('singapore', t('Singapore')),
  ],
});
