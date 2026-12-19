// Die Weltkugel: Cesium einrichten, Kartenbilder, was gerade zu sehen ist. Die Steuerung steht in control.js.
import { CONFIG } from './config.js';
import { distance, store } from './util.js';

const C = window.Cesium;

export const viewer = new C.Viewer('globe', {
  baseLayer: false, baseLayerPicker: false, geocoder: false, homeButton: false, sceneModePicker: false, navigationHelpButton: false,
  animation: false, timeline: false, fullscreenButton: false, infoBox: false, selectionIndicator: false,
  skyBox: false, skyAtmosphere: false, // keine Sterne, kein Leuchten: nur die Erde
  // Nur neu zeichnen, wenn sich etwas bewegt: spart viel Grafikleistung.
  requestRenderMode: true, maximumRenderTimeChange: Infinity,
  creditContainer: 'credits', msaaSamples: 4,
});
viewer.useBrowserRecommendedResolution = false;
viewer.resolutionScale = Math.min(window.devicePixelRatio || 1, 2) / (window.devicePixelRatio || 1);

export const scene = viewer.scene;
export const camera = viewer.camera;
export const render = () => scene.requestRender();

scene.globe.baseColor = C.Color.fromCssColorString('#0B1A2B');
scene.globe.showGroundAtmosphere = false; // true = heller Dunst über der Erde
scene.backgroundColor = C.Color.fromCssColorString(CONFIG.colors.space);
if (scene.sun) scene.sun.show = false;
if (scene.moon) scene.moon.show = false;
viewer.cesiumWidget.screenSpaceEventHandler.removeInputAction(C.ScreenSpaceEventType.LEFT_DOUBLE_CLICK);

// ---------- Kartenbilder ----------
// Die Kartenbilder reichen nur bis 85° Breite. Darüber zieht Cesium den letzten Bildrand bis zum Pol,
// das gibt einen Fächer aus Streifen. Deshalb liegt auf beiden Polkappen eine glatte Fläche
// in der Farbe des Bildrands (poles in config.js).
const CAP = 85.05;
const imagery = ({ url, maxZoom, credit }) => new C.ImageryLayer(new C.UrlTemplateImageryProvider({ url, maximumLevel: maxZoom, credit: new C.Credit(credit, true) }));
// Zum Bildrand hin läuft die Fläche weich aus, damit kein harter Kreis entsteht.
function flat(color, north) {
  const c = document.createElement('canvas'); c.width = 4; c.height = 64;
  const g = c.getContext('2d'), fade = g.createLinearGradient(0, north ? 64 : 0, 0, north ? 0 : 64), solid = C.Color.fromCssColorString(color);
  fade.addColorStop(0, solid.withAlpha(0).toCssColorString()); fade.addColorStop(0.35, color); fade.addColorStop(1, color);
  g.fillStyle = fade; g.fillRect(0, 0, 4, 64);
  return c.toDataURL();
}
const cap = (color, south, north) => new C.ImageryLayer(new C.SingleTileImageryProvider({ url: flat(color, south > 0), tileWidth: 4, tileHeight: 64, rectangle: C.Rectangle.fromDegrees(-180, south, 180, north) }));
let caps = [];
let base = null;
let labels = null, labelsOn = store.get('labels', true);
export let basemap = store.get('basemap', 'satellite');

export function setBasemap(id) {
  if (!CONFIG.basemaps[id]) id = 'satellite';
  const def = CONFIG.basemaps[id];
  const next = imagery(def);
  Object.assign(next, def.tone);
  viewer.imageryLayers.add(next, 0);
  if (base) viewer.imageryLayers.remove(base);
  base = next;
  for (const c of caps) viewer.imageryLayers.remove(c);
  const [n = '#0B1A2B', s = n] = def.poles ?? [];
  caps = [cap(n, CAP, 90), cap(s, -90, -CAP)];
  caps.forEach((c, i) => { Object.assign(c, def.tone); viewer.imageryLayers.add(c, 1 + i); });
  basemap = id;
  store.set('basemap', id);
  paintLabels();
  render();
}

// Grenzen: 'all' = alle Verwaltungsgrenzen aus dem Esri-Bild, 'countries' = nur Staatsgrenzen (eigene Linien, Natural Earth),
// 'none' = gar keine. Ohne Esri-Grenzen kommen die Ortsnamen von CARTO (nur Schrift).
export let borders = store.get('borders', 'all');
let borderLines = null, borderData = null;
async function paintBorders() {
  const want = labelsOn && borders === 'countries' && CONFIG.basemaps[basemap].labels !== null;
  if (!want) { if (borderLines) borderLines.show = false; render(); return; }
  borderData ??= await fetch('/data/borders.json').then((r) => r.json()).catch(() => null);
  if (!borderData) return;
  if (!borderLines) {
    borderLines = scene.primitives.add(new C.PolylineCollection());
    const line = C.Material.fromType('Color', { color: C.Color.WHITE.withAlpha(0.75) });
    const disputed = C.Material.fromType('PolylineDash', { color: C.Color.fromCssColorString('#F2C14E').withAlpha(0.85), dashLength: 10 });
    for (const [kind, , flat] of borderData.lines) {
      const ll = [];
      for (let i = 0; i < flat.length; i += 2) ll.push(flat[i], flat[i + 1], 300); // etwas über dem Boden, sonst schneidet die Kugel lange Stücke ab
      borderLines.add({ positions: C.Cartesian3.fromDegreesArrayHeights(ll), width: kind === 'disputed' ? 1.6 : 1.4, material: kind === 'disputed' ? disputed : line });
    }
  }
  borderLines.show = true;
  render();
}
export function setBorders(mode) {
  borders = ['all', 'countries', 'none'].includes(mode) ? mode : 'all';
  store.set('borders', borders);
  paintLabels();
  render();
}

function paintLabels() { // passende Beschriftung zum Kartenbild
  if (labels) { viewer.imageryLayers.remove(labels); labels = null; }
  const { labels: kind = 'standard' } = CONFIG.basemaps[basemap];
  paintBorders();
  if (!labelsOn || !kind) return;
  labels = imagery(CONFIG.labels[borders === 'all' ? kind : `${kind}Plain`]);
  labels.alpha = 0.9;
  viewer.imageryLayers.add(labels);
}
// Erd-Daten (earth.js) liegen über dem Kartenbild, aber unter Namen und Grenzen.
export function addOverlay(layer) {
  viewer.imageryLayers.add(layer, labels ? viewer.imageryLayers.indexOf(labels) : viewer.imageryLayers.length);
}
export function setLabels(on) {
  labelsOn = on;
  store.set('labels', on);
  paintLabels();
  render();
}

export function setDaylight(on) {
  viewer.clock.currentTime = C.JulianDate.now();
  scene.globe.enableLighting = on;
  store.set('daylight', on);
  render();
}
setInterval(() => { viewer.clock.currentTime = C.JulianDate.now(); if (scene.globe.enableLighting) render(); }, 60_000);

// ---------- Was sieht die Kamera gerade? ----------
const DEG = 180 / Math.PI;
const mid = new C.Cartesian2();

export function getView() {
  const canvas = scene.canvas;
  mid.x = canvas.clientWidth / 2; mid.y = canvas.clientHeight / 2;
  const hit = camera.pickEllipsoid(mid);
  const pos = camera.positionCartographic;
  const c = hit ? C.Cartographic.fromCartesian(hit) : pos;
  const rect = camera.computeViewRectangle();
  const v = { height: pos.height, lat: c.latitude * DEG, lon: c.longitude * DEG, dist: hit ? C.Cartesian3.distance(hit, camera.positionWC) : pos.height };
  if (rect) {
    Object.assign(v, { w: rect.west * DEG, s: rect.south * DEG, e: rect.east * DEG, n: rect.north * DEG });
    v.radius = Math.max(distance(v.lat, v.lon, v.n, v.e), distance(v.lat, v.lon, v.s, v.w));
  } else Object.assign(v, { w: -180, s: -90, e: 180, n: 90, radius: Infinity });
  // Liegt ein Punkt im Ausschnitt? (auch über die Datumsgrenze hinweg)
  v.has = (lat, lon) => lat >= v.s && lat <= v.n && (v.w <= v.e ? lon >= v.w && lon <= v.e : lon >= v.w || lon <= v.e);
  return v;
}

setBasemap(basemap);
setDaylight(store.get('daylight', false));
