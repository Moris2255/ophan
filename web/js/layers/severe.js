// EBENE: UNWETTER UND WARNUNGEN (server/sources/severe.js). Symbol in der Mitte, Umriss der Fläche in der Farbe der Art
// (Schnee hellblau, Flut blau, Sturm türkis, Tornado lila, Luftraumsperre pink gestrichelt). Umrisse zart, die angeklickte Warnung kräftig.
// Standard: nur schwere und extreme Warnungen. Kleinere lassen sich über den Filter „Severity“ dazunehmen.
// Gruppe „Rain radar“: Regenradar von RainViewer als Bild über der Karte (kein Objekt).
import { CONFIG } from '../config.js';
import { render, scene, viewer } from '../globe.js';
import { tile } from '../symbols.js';
import { ago, api, clock, coord } from '../util.js';
import { Layer, poll } from './layer.js';
import { onSelection, selection } from '../selection.js';
import { t } from '../i18n.js';

const C = window.Cesium;
export const SEVERITY = { Extreme: '#C03BE8', Severe: '#E5484D', Moderate: '#F59E2B', Minor: '#E8D44D', Unknown: '#9AA4B2' };

class Severe extends Layer {
  start() {
    this.areas = scene.primitives.add(new C.PolylineCollection());
    poll(this, 5 * 60e3, async () => {
      const d = await api('/api/severe'), ids = new Set();
      for (const a of d.list) { ids.add(a.id); this.put(a.id, a); }
      for (const id of [...this.items.keys()]) if (!ids.has(id)) this.remove(id);
      this.drawAreas();
    });
    poll(this, 10 * 60e3, () => this.radar());
    onSelection(() => this.drawAreas());
  }
  positionAt(it) { return C.Cartesian3.fromDegrees(it.lon, it.lat, 0); }
  toggled() { this.drawAreas(); this.radar(); }

  // Umrisse aller sichtbaren Warnungen neu zeichnen (nur bei neuen Daten oder geändertem Filter)
  drawAreas() {
    if (!this.areas) return;
    this.areas.removeAll();
    if (!this.on) return;
    const picked = selection.layer === this ? selection.it : null;
    for (const it of this.items.values()) {
      if (!it.poly?.length || !this.visible(it)) continue;
      const on = it === picked, color = C.Color.fromCssColorString(this.groups.get(it.g)?.color ?? SEVERITY[it.sev] ?? SEVERITY.Unknown);
      const material = it.g === 'airspace'
        ? C.Material.fromType('PolylineDash', { color: color.withAlpha(on ? 1 : 0.75), dashLength: 12 })
        : C.Material.fromType('Color', { color: color.withAlpha(on ? 1 : it.sev === 'Extreme' ? 0.85 : 0.5) });
      for (const ring of it.poly) {
        const ll = [];
        for (let i = 0; i < ring.length; i += 2) ll.push(ring[i], ring[i + 1], 200);
        this.areas.add({ positions: C.Cartesian3.fromDegreesArrayHeights(ll), width: on ? 3.2 : it.sev === 'Extreme' ? 2.2 : 1.3, material });
      }
    }
    render();
  }

  // Regenradar: neuestes Bild von RainViewer, höchstens Zoom 7
  async radar() {
    const want = this.on && this.groups.get('radar').on;
    if (!want) { if (this.radarLayer) { viewer.imageryLayers.remove(this.radarLayer); this.radarLayer = null; render(); } return; }
    const d = await fetch('https://api.rainviewer.com/public/weather-maps.json').then((r) => r.json()).catch(() => null);
    const last = d?.radar?.past?.at(-1);
    if (!last || last.path === this.radarPath) return;
    if (!(this.on && this.groups.get('radar').on)) return;
    this.radarPath = last.path;
    this.radarTime = last.time * 1000;
    const next = new C.ImageryLayer(new C.UrlTemplateImageryProvider({ url: `${d.host}${last.path}/256/{z}/{x}/{y}/2/1_1.png`, maximumLevel: 7, credit: new C.Credit('Radar: RainViewer', true) }));
    next.alpha = 0.65;
    viewer.imageryLayers.add(next);
    if (this.radarLayer) viewer.imageryLayers.remove(this.radarLayer);
    this.radarLayer = next;
    render();
  }

  label(it) { return it.title; }
  searchText(it) { return `${it.title} ${it.area} ${it.country ?? ''}`; }
  details(it) {
    return {
      title: it.title, subtitle: [t(it.sev), it.area].filter(Boolean).join(' · '),
      head: [
        [t('Severity'), t(it.sev)],
        [t('From'), it.from ? `${clock(it.from)} (${ago(it.from)})` : null],
        [t('Until'), it.to ? clock(it.to) : null],
        [t('Issued by'), it.by],
        [t('Location'), coord(it.lat, it.lon)],
      ],
      rows: [
        [t('Headline'), it.head],
        [t('Details'), it.text],
        [t('What to do'), it.todo],
        [t('Source'), it.src],
      ],
      link: it.link,
    };
  }
}

const c = CONFIG.colors;
const group = (id, name, color, sym) => ({ id, name, color, image: tile(sym, color) });
const RANK = { Extreme: 0, Severe: 1, Moderate: 2, Minor: 3, Unknown: 4 };
export const SEVERE_FACETS = [
  { id: 'severity', name: t('Severity'), get: (it) => it.sev, show: (v) => t(v), order: (a, b) => RANK[a] - RANK[b] },
  { id: 'event', name: t('Warning'), get: (it) => it.title?.replace(/\s*\(TFR .*\)$/, '') },
  { id: 'country', name: t('Country'), get: (it) => it.country },
  { id: 'source', name: t('Source'), get: (it) => it.src },
];
export default new Severe({
  id: 'severe', name: t('Severe weather & warnings'), icon: 'triangle-alert', moves: false, size: CONFIG.size.cameras, farScale: 0.4, labelDistance: 900_000, focus: 400_000,
  sources: ['nws', 'spc', 'nhc', 'gdacs-map', 'dwd', 'faa-tfr'], facets: SEVERE_FACETS, filter: { severity: ['Extreme', 'Severe'] },
  groups: [
    group('tornado', t('Tornado'), c.tornado, 'tornado'),
    group('tropical', t('Hurricane / cyclone'), c.tropical, 'tornado'),
    group('thunder', t('Thunderstorm, hail'), c.thunder, 'cloud-lightning'),
    group('flood', t('Flood, heavy rain'), c.flood, 'waves'),
    group('wind', t('Storm, wind, high seas'), c.wind, 'wind'),
    group('winter', t('Snow, ice, frost'), c.winter, 'cloud-snow'),
    group('heat', t('Heat, wildfire'), c.heat, 'flame'),
    group('volcano', t('Volcano'), c.volcano, 'mountain'),
    group('drought', t('Drought'), c.drought, 'sun'),
    group('fog', t('Fog, smoke, dust'), c.fog, 'cloud-fog'),
    group('airspace', t('Restricted airspace (FAA)'), c.airspace, 'plane'),
    group('other', t('Other warnings'), c.otherWarn, 'triangle-alert'),
    { ...group('radar', t('Rain radar'), c.radar, 'cloud-rain'), on: false },
  ],
});
