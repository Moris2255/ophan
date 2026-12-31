import { CONFIG } from './config.js';
import { flyTo, release, track, tracking, viewpoint } from './control.js';
import { relief, render, scene, viewer } from './globe.js';
import { overGround } from './relief.js';
import { ring } from './symbols.js';
import { hideModel, moveModel, showModel } from './model3d.js';

const C = window.Cesium;
export const selection = { layer: null, it: null };
const listeners = new Set();
export const onSelection = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
const changed = () => { for (const fn of listeners) try { fn(selection); } catch (err) { console.error('Selection:', err); } };

const marker = viewer.entities.add({
  show: false,
  position: new C.CallbackPositionProperty((_, out) => (selection.it ? C.Cartesian3.clone(selection.it.pos, out) : undefined), false),
  billboard: { image: ring(CONFIG.colors.selection), width: 46, height: 46, disableDepthTestDistance: CONFIG.inFront },
});
const lines = scene.primitives.add(new C.PolylineCollection());
const lay = overGround(lines);

export const redrawLines = () => drawLines();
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
  lay();
  render();
}

export async function select(layer, it) {
  if (selection.it === it) { dispatchEvent(new Event('ophan:again')); return; }
  if (followed) { hideModel(); release(); followed = null; }
  if (!inSpace(layer)) back = null;
  Object.assign(selection, { layer, it });
  relief.keep = it; it.behind = false;
  layer.reveal(it);
  if (!it.seen) layer.place(it, Date.now());
  marker.show = true;
  await reload();
}

export async function reload() {
  const { layer, it } = selection;
  if (!it) return;
  drawLines();
  changed();
  try { await layer.load(it); } catch {}
  if (selection.it === it) { lastLines = Date.now(); drawLines(); changed(); }
}

export function clear() {
  if (!selection.it) return;
  if (selection.layer.selected != null) selection.layer.selected = -1;
  if (followed || (back && viewpoint().range > back.range * 1.15)) stopFollowing();
  back = null;
  Object.assign(selection, { layer: null, it: null });
  relief.keep = null;
  marker.show = false;
  drawLines();
  changed();
}

let followed = null;
let back = null;

const inSpace = (layer) => layer.id === 'satellites';
function remember(layer) {
  if (!inSpace(layer)) back = null;
  else if (!back) { const v = viewpoint(); back = { ...v, range: Math.min(v.range, CONFIG.start.height) }; }
}
function stopFollowing() {
  hideModel();
  release(back);
  followed = back = null;
}

export function focus() {
  const { layer, it } = selection;
  if (!it) return;
  remember(layer);
  hideModel();
  followed = null;
  if (layer.position) {
    const t0 = Date.now();
    const go = () => {
      if (selection.it !== it) return;
      if (!it.seen) layer.place(it, Date.now());
      if (it.seen) { const p = layer.position(it); flyTo(p.lat, p.lon, p.height); } else if (Date.now() - t0 < 5000) setTimeout(go, 200);
    };
    go();
  } else flyTo(it.lat2 ?? it.lat, it.lon2 ?? it.lon, (it.alt ?? 0) + layer.focus);
  changed();
}

export const following = () => followed != null;
export function follow(on) {
  const { layer, it } = selection;
  if (on && it) {
    remember(layer);
    followed = it;
    const plane = layer.id === 'flights';
    if (plane) showModel(it);
    const c = new C.Cartographic();
    track(() => {
      layer.place(it, Date.now());
      C.Cartographic.fromCartesian(it.pos, undefined, c);
      return { lat: C.Math.toDegrees(c.latitude), lon: C.Math.toDegrees(c.longitude), alt: c.height };
    }, plane ? 150 : layer.focus || 4_000_000, plane ? { heading: it.trk ?? 0, pitch: -18 } : undefined);
  } else if (followed) stopFollowing();
  changed();
}

let lastLines = 0, lastDraw = 0;
export function tickSelection(now, view) {
  const { layer, it } = selection;
  if (!it) return false;
  if (followed && !tracking()) { hideModel(); followed = back = null; changed(); }
  if (it.gone || !layer.visible(it)) { clear(); return true; }
  if (layer.moves && view.dist < 3_000_000) layer.place(it, now);
  const model = followed === it && it.mark && moveModel(it, now);
  if (model) it.mark.show = false;
  if (marker.show === !!model) marker.show = !model;
  if (layer.id === 'flights' && it.route && now - lastLines > 3000) { lastLines = now; drawLines(); }
  if (inSpace(layer) && it.path && now - lastLines > 15_000) { lastLines = now; layer.load(it).then(() => { if (selection.it === it) drawLines(); }); }
  if (!layer.moves) return false;
  if (followed !== it && !model && !inSpace(layer) && now - lastDraw < layer.interval(view)) return false;
  lastDraw = now;
  return true;
}
