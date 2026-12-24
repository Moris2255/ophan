import { CONFIG } from './config.js';
import { flyTo } from './control.js';
import { relief, render, viewer } from './globe.js';
import { distance, middle, span, store } from './util.js';

const C = window.Cesium;
const source = new C.CustomDataSource('ai-notes');
viewer.dataSources.add(source);
const css = (name) => C.Color.fromCssColorString(getComputedStyle(document.documentElement).getPropertyValue(name).trim() || '#ec9a3c');
let groups = store.get('ai.drawings', []);
const listeners = new Set();
export const onDrawings = (fn) => listeners.add(fn);
export const drawings = () => groups;

function paint() {
  source.entities.removeAll();
  const drape = relief.on ? { clampToGround: true } : {}, flat = relief.on ? {} : { height: 0 };
  const foot = relief.on ? { heightReference: C.HeightReference.CLAMP_TO_GROUND } : {};
  const hot = css('--warn'), route = css('--accent'), text = css('--text');
  for (const g of groups) {
    for (const it of g.items) {
      const ll = it.coords.flatMap(([lat, lon]) => [lon, lat]), label = [it.name, it.date].filter(Boolean).join(' · ');
      const lab = (pos) => ({ position: pos, label: { text: label, font: '12px Inter, sans-serif', fillColor: text, outlineColor: C.Color.BLACK, outlineWidth: 3, style: C.LabelStyle.FILL_AND_OUTLINE,
        pixelOffset: new C.Cartesian2(0, -14), distanceDisplayCondition: new C.DistanceDisplayCondition(0, 3_000_000), disableDepthTestDistance: CONFIG.inFront, ...foot } });
      if (it.kind === 'line' && it.coords.length > 1) {
        source.entities.add({ polyline: { positions: C.Cartesian3.fromDegreesArray(ll), width: 3, arcType: C.ArcType.GEODESIC, ...drape, material: new C.PolylineDashMaterialProperty({ color: route, dashLength: 14 }) } });
        it.coords.forEach(([lat, lon], i) => source.entities.add({ ...lab(C.Cartesian3.fromDegrees(lon, lat)), point: { pixelSize: 6, color: route, disableDepthTestDistance: CONFIG.inFront, ...foot }, label: i === it.coords.length - 1 || it.coords.length < 6 ? lab().label : undefined }));
      } else if (it.kind === 'area' && it.coords.length > 2) {
        source.entities.add({ ...lab(C.Cartesian3.fromDegrees(...middle(it.coords))), polygon: { hierarchy: C.Cartesian3.fromDegreesArray(ll), ...flat, material: hot.withAlpha(0.25), outline: false } });
        source.entities.add({ polyline: { positions: C.Cartesian3.fromDegreesArray([...ll, ll[0], ll[1]]), width: 2, arcType: C.ArcType.GEODESIC, ...drape, material: hot } });
      } else {
        const [lat, lon] = it.coords[0], pos = C.Cartesian3.fromDegrees(lon, lat);
        if (it.radius_km) source.entities.add({ position: pos, ellipse: { semiMajorAxis: it.radius_km * 1000, semiMinorAxis: it.radius_km * 1000, ...flat, material: hot.withAlpha(0.22), outline: false } });
        source.entities.add({ ...lab(pos), point: { pixelSize: 9, color: hot, outlineColor: C.Color.BLACK, outlineWidth: 1, disableDepthTestDistance: CONFIG.inFront, ...foot } });
      }
    }
  }
  render();
  for (const fn of listeners) fn(groups);
}

export function addDrawing(g) {
  groups = [...groups.filter((x) => x.title !== g.title), g].slice(-20);
  store.set('ai.drawings', groups);
  paint();
  const all = g.items.flatMap((it) => it.coords);
  if (all.length) {
    const pad = 0.4 + Math.max(...g.items.map((it) => (it.radius_km ?? 0) / 111)), { s, n, w, e } = span(all);
    const size = e - w > 170 ? Infinity : distance(s, w, n, e) + pad * 2 * 111_000;
    flyTo((s + n) / 2, ((w + e) / 2 + 540) % 360 - 180, Math.min(size * 1.2, CONFIG.start.height), 2);
  }
}
export function removeDrawing(title) {
  groups = title ? groups.filter((g) => g.title !== title) : [];
  store.set('ai.drawings', groups);
  paint();
}
paint();
addEventListener('ophan:relief', () => { if (groups.length) paint(); });
