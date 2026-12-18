// Die Weltkugel: Cesium einrichten, Kartenbilder, Kamera.
import { CONFIG } from './config.js';
import { distance, store } from './util.js';

const C = window.Cesium;

export const viewer = new C.Viewer('globe', {
  baseLayer: false, baseLayerPicker: false, geocoder: false, homeButton: false, sceneModePicker: false, navigationHelpButton: false,
  animation: false, timeline: false, fullscreenButton: false, infoBox: false, selectionIndicator: false,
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
scene.backgroundColor = C.Color.fromCssColorString('#0B0E13');
viewer.cesiumWidget.screenSpaceEventHandler.removeInputAction(C.ScreenSpaceEventType.LEFT_DOUBLE_CLICK);

// Steuerung wie bei Google Maps: ziehen = drehen, Rad = Zoom, rechte Maustaste = kippen.
const ctl = scene.screenSpaceCameraController;
ctl.minimumZoomDistance = 120;
ctl.maximumZoomDistance = 60_000_000;
ctl.tiltEventTypes = [C.CameraEventType.RIGHT_DRAG, C.CameraEventType.MIDDLE_DRAG, C.CameraEventType.PINCH,
  { eventType: C.CameraEventType.LEFT_DRAG, modifier: C.KeyboardEventModifier.CTRL }];
ctl.zoomEventTypes = [C.CameraEventType.WHEEL, C.CameraEventType.PINCH];

// ---------- Kartenbilder ----------
const imagery = ({ url, maxZoom, credit }) => new C.ImageryLayer(new C.UrlTemplateImageryProvider({ url, maximumLevel: maxZoom, credit: new C.Credit(credit, true) }));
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
  basemap = id;
  store.set('basemap', id);
  paintLabels();
  render();
}

function paintLabels() { // passende Beschriftung zum Kartenbild
  if (labels) { viewer.imageryLayers.remove(labels); labels = null; }
  const { labels: kind = 'standard' } = CONFIG.basemaps[basemap];
  if (!labelsOn || !kind) return;
  labels = imagery(CONFIG.labels[kind]);
  labels.alpha = 0.9;
  viewer.imageryLayers.add(labels);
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

// ---------- Kameraflüge ----------
export function flyTo(lat, lon, height, duration = 1.6) {
  viewer.trackedEntity = undefined;
  camera.flyTo({ destination: C.Cartesian3.fromDegrees(lon, lat, height), duration });
}
export function home(duration = 1.6) {
  const { lat, lon, height } = CONFIG.start;
  flyTo(lat, lon, height, duration);
}
export function zoom(factor) {
  const v = getView();
  if (factor < 1) camera.zoomIn(v.dist * (1 - factor));
  else camera.zoomOut(v.dist * (factor - 1));
  render();
}
export function north() {
  viewer.trackedEntity = undefined;
  const v = getView();
  camera.flyTo({ destination: C.Cartesian3.fromDegrees(v.lon, v.lat, v.dist), duration: 0.8 });
}

setBasemap(basemap);
setDaylight(store.get('daylight', false));
camera.setView({ destination: C.Cartesian3.fromDegrees(CONFIG.start.lon, CONFIG.start.lat, CONFIG.start.height) });
