// KI-NOTIZEN: was die KI aus Recherchen auf die Karte zeichnet (Punkte, Gebiete, Routen).
// Bewusst nichts „auf den Boden geklebt“ (clampToGround/CLAMP_TO_GROUND): das rechnet Cesium bei jeder
// Bewegung neu und flackert beim Rauszoomen. Ohne Gelände liegt Höhe 0 ohnehin auf der Erde.
// Jede Zeichnung hat Titel, Datum und Quellen. Bleibt nach dem Neustart, bis man sie löscht.
import { render, viewer } from './globe.js';
import { store } from './util.js';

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
  const hot = css('--warn'), route = css('--accent'), text = css('--text');
  for (const g of groups) {
    for (const it of g.items) {
      const ll = it.coords.flatMap(([lat, lon]) => [lon, lat]), label = [it.name, it.date].filter(Boolean).join(' · ');
      const lab = (pos) => ({ position: pos, label: { text: label, font: '12px Inter, sans-serif', fillColor: text, outlineColor: C.Color.BLACK, outlineWidth: 3, style: C.LabelStyle.FILL_AND_OUTLINE,
        pixelOffset: new C.Cartesian2(0, -14), distanceDisplayCondition: new C.DistanceDisplayCondition(0, 3_000_000), disableDepthTestDistance: Infinity } });
      if (it.kind === 'line' && it.coords.length > 1) {
        source.entities.add({ polyline: { positions: C.Cartesian3.fromDegreesArray(ll), width: 3, arcType: C.ArcType.GEODESIC, material: new C.PolylineDashMaterialProperty({ color: route, dashLength: 14 }) } });
        it.coords.forEach(([lat, lon], i) => source.entities.add({ ...lab(C.Cartesian3.fromDegrees(lon, lat)), point: { pixelSize: 6, color: route, disableDepthTestDistance: Infinity }, label: i === it.coords.length - 1 || it.coords.length < 6 ? lab().label : undefined }));
      } else if (it.kind === 'area' && it.coords.length > 2) {
        source.entities.add({ ...lab(C.Cartesian3.fromDegrees(...centroid(it.coords))), polygon: { hierarchy: C.Cartesian3.fromDegreesArray(ll), height: 0, material: hot.withAlpha(0.25), outline: false } });
        source.entities.add({ polyline: { positions: C.Cartesian3.fromDegreesArray([...ll, ll[0], ll[1]]), width: 2, arcType: C.ArcType.GEODESIC, material: hot } });
      } else {
        const [lat, lon] = it.coords[0], pos = C.Cartesian3.fromDegrees(lon, lat);
        if (it.radius_km) source.entities.add({ position: pos, ellipse: { semiMajorAxis: it.radius_km * 1000, semiMinorAxis: it.radius_km * 1000, height: 0, material: hot.withAlpha(0.22), outline: false } });
        source.entities.add({ ...lab(pos), point: { pixelSize: 9, color: hot, outlineColor: C.Color.BLACK, outlineWidth: 1, disableDepthTestDistance: Infinity } });
      }
    }
  }
  render();
  for (const fn of listeners) fn(groups);
}
const centroid = (coords) => { const n = coords.length; return [coords.reduce((a, c) => a + c[1], 0) / n, coords.reduce((a, c) => a + c[0], 0) / n]; };

export function addDrawing(g) {
  groups = [...groups.filter((x) => x.title !== g.title), g].slice(-20);
  store.set('ai.drawings', groups);
  paint();
  const all = g.items.flatMap((it) => it.coords);
  if (all.length) {
    const lats = all.map((c) => c[0]), lons = all.map((c) => c[1]), pad = 0.4 + Math.max(...g.items.map((it) => (it.radius_km ?? 0) / 111));
    viewer.camera.flyTo({ destination: C.Rectangle.fromDegrees(Math.min(...lons) - pad, Math.min(...lats) - pad, Math.max(...lons) + pad, Math.max(...lats) + pad), duration: 2 });
  }
}
export function removeDrawing(title) {
  groups = title ? groups.filter((g) => g.title !== title) : [];
  store.set('ai.drawings', groups);
  paint();
}
paint();
