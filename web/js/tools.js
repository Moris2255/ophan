import { CONFIG } from './config.js';
import { pick, relief, render, scene } from './globe.js';
import { heightAt, overGround } from './relief.js';
import { advance, arc, distance, distText, store } from './util.js';

const C = window.Cesium;
const color = C.Color.fromCssColorString(CONFIG.colors.tool);
const lines = scene.primitives.add(new C.PolylineCollection());
const lay = overGround(lines);
const texts = scene.primitives.add(new C.LabelCollection({ scene }));
let drawn = [], points = [], preview = null;
export const tool = { active: null };
const listeners = new Set();
export const onTool = (fn) => listeners.add(fn);
const changed = () => { for (const fn of listeners) fn(); };

function erase(d) { if (d) { lines.remove(d.line); texts.remove(d.text); } }

export function setTool(name) {
  tool.active = tool.active === name ? null : name;
  points = [];
  erase(preview); preview = null;
  scene.canvas.style.cursor = tool.active ? 'crosshair' : '';
  changed();
  render();
}

function where(pos) {
  const hit = pick(pos);
  if (!hit) return null;
  const c = C.Cartographic.fromCartesian(hit);
  return [C.Math.toDegrees(c.latitude), C.Math.toDegrees(c.longitude), 0];
}

function draw(a, b) {
  const d = distance(a[0], a[1], b[0], b[1]), measure = tool.active === 'measure';
  let positions;
  if (measure) positions = arc(a, b); else {
    positions = [];
    for (let i = 0; i <= 128; i++) { const [lat, lon] = advance(a[0], a[1], (i * 360) / 128, d); positions.push(C.Cartesian3.fromDegrees(lon, lat)); }
  }
  const at = measure ? b : a, line = lines.add({ positions, width: 3, material: C.Material.fromType('Color', { color }) });
  lay();
  return {
    line,
    text: texts.add({
      position: C.Cartesian3.fromDegrees(at[1], at[0], relief.on ? heightAt(at[0], at[1]) ?? 0 : 0), text: measure ? distText(d) : `Radius ${distText(d)}`, font: '600 13px "Noto Sans Variable", sans-serif',
      showBackground: true, backgroundColor: C.Color.fromCssColorString('#111418').withAlpha(0.85), backgroundPadding: new C.Cartesian2(7, 5),
      horizontalOrigin: C.HorizontalOrigin.CENTER, verticalOrigin: C.VerticalOrigin.BOTTOM, pixelOffset: new C.Cartesian2(0, -8), disableDepthTestDistance: 8_000_000,
    }),
  };
}

export function toolClick(pos) {
  const p = where(pos);
  if (!p) return;
  if (!points.length) { points = [p]; return; }
  erase(preview); preview = null;
  drawn.push(draw(points[0], p));
  points = tool.active === 'measure' ? [p] : [];
  changed();
  render();
}

export function toolMove(pos) {
  const p = points.length && where(pos);
  if (!p) return;
  erase(preview);
  preview = draw(points[0], p);
  render();
}

export const hasDrawings = () => drawn.length > 0;
export function clearDrawings() {
  drawn.forEach(erase);
  erase(preview); preview = null;
  drawn = []; points = [];
  changed();
  render();
}

let grid = null;
export const gridOn = () => !!grid?.show;
export function setGrid(on) {
  if (!grid && on) {
    grid = scene.primitives.add(new C.PolylineCollection());
    overGround(grid);
    const line = (flat, strong) => grid.add({
      positions: C.Cartesian3.fromDegreesArray(flat), width: 1,
      material: C.Material.fromType('Color', { color: C.Color.WHITE.withAlpha(strong ? 0.4 : 0.16) }),
    });
    for (let lon = -180; lon < 180; lon += 10) { const f = []; for (let lat = -80; lat <= 80; lat += 2) f.push(lon, lat); line(f, lon === 0); }
    for (let lat = -80; lat <= 80; lat += 10) { const f = []; for (let lon = -180; lon <= 180; lon += 2) f.push(lon, lat); line(f, lat === 0); }
  }
  if (grid) grid.show = on;
  store.set('grid', on);
  render();
}
