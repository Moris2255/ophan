// Auswahl: Ring um das Objekt, Linien (Route, Umlaufbahn), Verfolgen, Hinfliegen.
import { CONFIG } from './config.js';
import { flyTo, render, scene, viewer } from './globe.js';
import { ring } from './symbols.js';

const C = window.Cesium;
export const selection = { layer: null, it: null };
const listeners = new Set();
export const onSelection = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
const changed = () => { for (const fn of listeners) fn(selection); };

const marker = viewer.entities.add({
  show: false,
  position: new C.CallbackPositionProperty((_, out) => (selection.it ? C.Cartesian3.clone(selection.it.pos, out) : undefined), false),
  billboard: { image: ring(CONFIG.colors.selection), width: 46, height: 46, disableDepthTestDistance: 0 },
});
const lines = scene.primitives.add(new C.PolylineCollection());

function drawLines() {
  lines.removeAll();
  const { layer, it } = selection;
  for (const l of it ? layer.lines(it) : []) {
    if (l.points.length < 2) continue;
    const color = C.Color.fromCssColorString(l.color);
    lines.add({
      positions: l.points, width: 2.5,
      material: l.dashed ? C.Material.fromType('PolylineDash', { color, dashLength: 14 }) : C.Material.fromType('Color', { color }),
    });
  }
  render();
}

export async function select(layer, it) {
  if (selection.it === it) return;
  viewer.trackedEntity = undefined;
  Object.assign(selection, { layer, it });
  layer.reveal(it);
  if (!it.seen) layer.place(it, Date.now());
  marker.show = true;
  drawLines();
  changed();
  try { await layer.load(it); } catch { /* Zusatzdaten sind nur ein Extra */ }
  if (selection.it === it) { drawLines(); changed(); }
}

export function clear() {
  if (!selection.it) return;
  viewer.trackedEntity = undefined;
  if (selection.layer.selected != null) selection.layer.selected = -1;
  Object.assign(selection, { layer: null, it: null });
  marker.show = false;
  drawLines();
  changed();
}

export function focus() {
  const { layer, it } = selection;
  if (!it) return;
  if (layer.position && it.seen) { const p = layer.position(it); flyTo(p.lat, p.lon, p.height); } else {
    flyTo(it.lat2 ?? it.lat, it.lon2 ?? it.lon, (it.alt ?? 0) + layer.focus);
  }
  changed();
}

export const following = () => viewer.trackedEntity === marker;
export function follow(on) {
  const { layer, it } = selection;
  if (on && it) {
    const h = layer.focus || 4_000_000;
    marker.viewFrom = new C.Cartesian3(0, -h * 0.6, h);
    viewer.trackedEntity = marker;
  } else viewer.trackedEntity = undefined;
  render();
  changed();
}

let lastLines = 0;
export function tickSelection(now, view) {
  const { layer, it } = selection;
  if (!it) return false;
  if (it.gone || !layer.visible(it)) { clear(); return true; }
  if (layer.moves && view.dist < 3_000_000) layer.place(it, now);
  // Route und Strecke laufen mit dem Objekt mit
  if (layer.id === 'flights' && it.route && now - lastLines > 3000) { lastLines = now; drawLines(); }
  return true;
}
