import { CONFIG } from './config.js';
import { render, scene } from './globe.js';
import { between, colorAt, ecef, GAP, steps } from './heights.js';
import { t } from './i18n.js';
import flights from './layers/flights.js';
import { onSelection, redrawLines, selection } from './selection.js';
import { api, clock, distance, fmt, store } from './util.js';

const C = window.Cesium, STOPS = CONFIG.altitude, EARTH = new C.BoundingSphere(C.Cartesian3.ZERO, 6_400_000);
const at = (p) => C.Cartesian3.fromDegrees(p[2], p[1], Math.max(30, p[3]));
const css = (alt, alpha = 1) => { const [r, g, b] = colorAt(STOPS, alt); return C.Color.fromBytes(r, g, b, Math.round(alpha * 255)); };

function mesh(pos, col, idx, type) {
  const geometry = new C.Geometry({
    attributes: {
      position: new C.GeometryAttribute({ componentDatatype: C.ComponentDatatype.DOUBLE, componentsPerAttribute: 3, values: pos }),
      color: new C.GeometryAttribute({ componentDatatype: C.ComponentDatatype.UNSIGNED_BYTE, componentsPerAttribute: 4, normalize: true, values: col }),
    }, indices: idx, primitiveType: type, boundingSphere: EARTH,
  });
  return new C.Primitive({ geometryInstances: new C.GeometryInstance({ geometry }), appearance: new C.PerInstanceColorAppearance({ flat: true, translucent: true }), asynchronous: false, allowPicking: false });
}
const drop = (p) => { if (p) scene.primitives.remove(p); return null; };

export function pieces(list) {
  const out = [];
  for (const p of list) {
    const now = out.at(-1), last = now?.at(-1);
    if (!last || p[0] - last[0] > GAP) { out.push([p]); continue; }
    const n = steps(last, p, distance(last[1], last[2], p[1], p[2]));
    for (let i = 1; i < n; i++) now.push(between(last, p, i / n));
    now.push(p);
  }
  return out;
}

let line = null, wall = null, shown = null, drawn = 0, askedAt = 0, spots = [];
const tail = scene.primitives.add(new C.PolylineCollection());
const dots = scene.primitives.add(new C.PointPrimitiveCollection());
const tags = scene.primitives.add(new C.LabelCollection({ scene }));
const dot = dots.add({ show: false, pixelSize: 10, color: C.Color.WHITE, outlineColor: C.Color.fromCssColorString('#111418'), outlineWidth: 2, disableDepthTestDistance: CONFIG.inFront });

function wipe() {
  line = drop(line); wall = drop(wall);
  tail.removeAll(); spots = [];
  for (let i = 0; i < tags.length; i++) tags.get(i).show = false;
  showSpot(null);
}
function draw(it) {
  const list = it.path?.list ?? [], runs = pieces(list).filter((r) => r.length > 1);
  line = drop(line); wall = drop(wall);
  spots = runs.flat().map((p) => ({ p, pos: at(p) }));
  drawn = list.length;
  if (!runs.length) return;
  const thick = (width, color) => runs.map((r) => new C.GeometryInstance({ geometry: new C.PolylineGeometry({
    positions: r.map(at), width, colors: r.map(color), colorsPerVertex: true, arcType: C.ArcType.NONE, vertexFormat: C.PolylineColorAppearance.VERTEX_FORMAT }) }));
  const under = C.Color.fromCssColorString('#0B0E13').withAlpha(0.55);
  line = scene.primitives.add(new C.Primitive({ geometryInstances: [...thick(7, () => under), ...thick(4, (p) => css(p[3]))], appearance: new C.PolylineColorAppearance({ translucent: true }), asynchronous: false, allowPicking: false }));
  const pos = [], col = [], idx = [];
  for (const r of runs) r.forEach((p, i) => {
    const n = pos.length / 3, [a, b, c] = colorAt(STOPS, p[3]);
    pos.push(...ecef(p[1], p[2], Math.max(30, p[3])), ...ecef(p[1], p[2], 0));
    col.push(a, b, c, 90, a, b, c, 12);
    if (i) idx.push(n - 2, n - 1, n, n, n - 1, n + 1);
  });
  wall = scene.primitives.add(mesh(new Float64Array(pos), new Uint8Array(col), new Uint32Array(idx), C.PrimitiveType.TRIANGLES));
}
function follow(it) {
  const list = it.path?.list, last = list?.at(-1);
  if (!last || !it.seen) return;
  if (it.t - last[0] > 3000 && it.t - last[0] < GAP && !it.ground) { list.push([it.t, it.lat, it.lon, it.alt, it.gs]); draw(it); return follow(it); }
  if (Date.now() - last[0] > GAP) { tail.removeAll(); return; }
  const l = tail.length ? tail.get(0) : tail.add({ width: 4 });
  l.positions = [at(last), C.Cartesian3.clone(it.pos)];
  l.material = C.Material.fromType('Color', { color: css(it.alt) });
}
async function ask(it) {
  askedAt = Date.now();
  const d = await api(`/api/flights/path?hex=${it.id}&cs=${encodeURIComponent(it.cs ?? '')}`).catch(() => null);
  if (!d || selection.it !== it) return;
  if (d.wait) askedAt = Date.now() - 57_000;
  it.path = d;
  const o = it.route?.origin, [first] = d.list;
  if (d.whole && o && distance(o.latitude, o.longitude, first[1], first[2]) > 80_000) it.route = null;
  wipe(); draw(it); follow(it); redrawLines();
  dispatchEvent(new Event('ophan:path'));
  render();
}

const spot = new C.Cartesian2();
const eye = () => new C.EllipsoidalOccluder(C.Ellipsoid.WGS84, scene.camera.positionWC);
function label(it) {
  let n = 0;
  const seen = eye(), put = [], here = scene.cartesianToCanvasCoordinates(it.pos, spot), w = scene.canvas.clientWidth, h = scene.canvas.clientHeight;
  if (here) put.push([here.x, here.y]);
  for (const { p, pos } of spots) {
    if (n >= 9) break;
    if (!seen.isPointVisible(pos)) continue;
    const c = scene.cartesianToCanvasCoordinates(pos, spot);
    if (!c || c.x < 10 || c.y < 10 || c.x > w - 10 || c.y > h - 10 || put.some(([x, y]) => Math.hypot(x - c.x, y - c.y) < 140)) continue;
    put.push([c.x, c.y]);
    const l = n < tags.length ? tags.get(n) : tags.add({
      font: '600 11px "Noto Sans Variable", sans-serif', fillColor: C.Color.fromCssColorString('#f6f7f9'), showBackground: true, backgroundColor: C.Color.fromCssColorString('#1c2127').withAlpha(0.85),
      backgroundPadding: new C.Cartesian2(5, 3), pixelOffset: new C.Cartesian2(10, 0), horizontalOrigin: C.HorizontalOrigin.LEFT, verticalOrigin: C.VerticalOrigin.CENTER, disableDepthTestDistance: CONFIG.inFront,
    });
    l.text = `${fmt(p[3])} m`; l.position = pos; l.show = true;
    n++;
  }
  for (let i = n; i < tags.length; i++) tags.get(i).show = false;
}
export const describe = (p) => [`${fmt(p[3])} m`, p[4] > 0 && `${fmt(p[4] * 3.6)} km/h`, clock(p[0])].filter(Boolean).join(' · ');
export function showSpot(p) {
  if (!p && !dot.show) return;
  dot.show = !!p;
  if (p) { dot.position = at(p); dot.color = css(p[3]); }
  render();
}
export function pathUnder(mouse) {
  if (spots.length < 2) return null;
  const seen = eye();
  let best = null, near = 9, last = null;
  for (const { p, pos } of spots) {
    const c = seen.isPointVisible(pos) && scene.cartesianToCanvasCoordinates(pos, spot), now = c ? { p, x: c.x, y: c.y } : null;
    if (now && last && p[0] - last.p[0] <= GAP) {
      const dx = now.x - last.x, dy = now.y - last.y, k = Math.min(1, Math.max(0, ((mouse.x - last.x) * dx + (mouse.y - last.y) * dy) / (dx * dx + dy * dy || 1))), d = Math.hypot(last.x + dx * k - mouse.x, last.y + dy * k - mouse.y);
      if (d < near) { near = d; best = [last.p, p, k]; }
    }
    last = now;
  }
  return best && between(...best);
}

const PARTS = 6, PALE = [...C.Color.fromCssColorString(CONFIG.altitudeGuess).withAlpha(0.2).toBytes()];
let worker = null, parts = [], ends = null, endLines = null, netAt = 0, endAt = 0, busy = false, wish = 0, swaps = [], asked = 0;
export const net = { on: store.get('flights.net', false), planes: 0, error: null };
export function setNet(on) {
  net.on = on;
  store.set('flights.net', on);
  if (on && !flights.on) flights.setOn(true);
  if (!on) clearNet(); else netAt = 0;
  render();
}
function clearNet() {
  swaps = []; parts = parts.map(drop); endLines = drop(endLines); ends = null; net.planes = 0;
  busy = false; asked = 0; worker?.terminate(); worker = null;
}
function askNet() {
  busy = true; netAt = Date.now(); wish = 0; asked = flights.items.size;
  if (!worker) {
    worker = new Worker('/js/flightnet.worker.js', { type: 'module' });
    worker.onmessage = ({ data }) => {
      busy = false;
      net.error = data.error ?? null;
      if (data.error) { netAt = Date.now() - 30_000; return; }
      if (data.more) netAt = Date.now() - 41_000;
      net.planes = data.planes;
      swaps = data.parts.map((g, i) => [i, g]);
      ends = data.tail; endAt = 0;
    };
    worker.onerror = () => { busy = false; netAt = Date.now() - 30_000; };
  }
  const show = [];
  for (const it of flights.items.values()) if (!it.ground && !it.mil && flights.visible(it)) show.push(it.id);
  worker.postMessage({ show, stops: STOPS, parts: PARTS, alpha: 0.85, pale: PALE, fresh: 3000 });
}
function drawEnds() {
  const pos = [], col = [], idx = [];
  ends.ids.forEach((id, i) => {
    const it = flights.items.get(id);
    if (!it?.seen || it === selection.it || !it.mark.show || Date.now() - it.t > GAP) return;
    const n = pos.length / 3, a = ends.pos.subarray(i * 3, i * 3 + 3);
    if (Math.hypot(a[0] - it.pos.x, a[1] - it.pos.y, a[2] - it.pos.z) > 400_000) return;
    pos.push(a[0], a[1], a[2], it.pos.x, it.pos.y, it.pos.z);
    for (let k = 0; k < 2; k++) col.push(...ends.col.subarray(i * 4, i * 4 + 4));
    idx.push(n, n + 1);
  });
  endLines = drop(endLines);
  if (idx.length) endLines = scene.primitives.add(mesh(new Float64Array(pos), new Uint8Array(col), new Uint32Array(idx), C.PrimitiveType.LINES));
}

let labelAt = 0;
export function tickPaths(now, view) {
  let moved = false;
  const it = selection.layer === flights ? selection.it : null;
  if (it !== shown) { shown = it; wipe(); if (it) { if (it.path?.list) draw(it); ask(it); } moved = true; }
  if (it) {
    if (now - askedAt > 60_000) ask(it);
    follow(it);
    if (now - labelAt > 500) { labelAt = now; label(it); moved = true; }
  }
  if (!net.on) return moved;
  const on = flights.on;
  for (const p of [...parts, endLines]) if (p && p.show !== on) { p.show = on; moved = true; }
  if (!on) return moved;
  if (swaps.length) {
    const [i, g] = swaps.shift(), old = parts[i];
    parts[i] = g.idx.length ? scene.primitives.add(mesh(g.pos, g.col, g.idx, C.PrimitiveType.LINES)) : null;
    drop(old);
    moved = true;
  } else if (!busy && flights.items.size && (now - netAt > 45_000 || (wish && now > wish) || (flights.items.size > asked * 1.2 + 20 && now - netAt > 1500))) askNet();
  if (ends && now - endAt > Math.min(10_000, Math.max(1000, view.dist / 700))) { endAt = now; drawEnds(); moved = true; }
  return moved;
}

export function initFlightPaths() {
  flights.toggled = () => { if (net.on) wish = Date.now() + 250; };
  onSelection(() => { if (!selection.it && shown) { shown = null; wipe(); } });
}
export const pathState = () => ({ line: !!line, wall: !!wall, points: drawn, tags: tags.length, parts: parts.filter(Boolean).length, planes: net.planes, ends: !!endLines, waiting: swaps.length });
export const flownText = (path) => {
  const { list } = path; let way = 0, gaps = 0;
  for (let i = 1; i < list.length; i++) { way += distance(list[i - 1][1], list[i - 1][2], list[i][1], list[i][2]); if (list[i][0] - list[i - 1][0] > GAP) gaps++; }
  const min = Math.round((list.at(-1)[0] - list[0][0]) / 60e3), time = min < 60 ? t('{m} min', { m: min }) : t('{h} h {m} min', { h: Math.floor(min / 60), m: min % 60 });
  return { way, time, gaps, from: list[0][0] };
};
