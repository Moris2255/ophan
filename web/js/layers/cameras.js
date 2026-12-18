// EBENE: ÖFFENTLICHE KAMERAS (nur offiziell von Behörden veröffentlichte)
import { CONFIG } from '../config.js';
import { tile } from '../symbols.js';
import { api, coord } from '../util.js';
import { Layer, poll } from './layer.js';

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
      head: [['Operator', it.by], ['Location', coord(it.lat, it.lon)]],
      rows: [],
      media: it.images.length || it.stream || it.video ? { ...it, analyse: true } : null,
      mediaTitle: it.stream ? 'Live video' : 'Camera image',
    };
  }
}

const image = tile('cctv', CONFIG.colors.cameras);
const group = (id, name) => ({ id, name, color: CONFIG.colors.cameras, image });
export default new Cameras({
  id: 'cameras', name: 'Public cameras', icon: 'cctv', moves: false, farScale: 0.22, size: CONFIG.size.cameras, labelDistance: 12_000, focus: 4_000,
  sources: ['cam-london', 'cam-finland', 'cam-california', 'cam-iceland', 'cam-canada', 'cam-hongkong', 'cam-newzealand', 'cam-singapore'],
  groups: [
    group('california', 'California (live video)'), group('london', 'London (video)'), group('finland', 'Finland'), group('iceland', 'Iceland'),
    group('canada', 'Canada'), group('hongkong', 'Hong Kong'), group('newzealand', 'New Zealand'), group('singapore', 'Singapore'),
  ],
});
