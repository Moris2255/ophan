// Steuerung der Kamera: ziehen = drehen, Rad = Zoom, rechte Maustaste = kippen.
// Die Kamera schaut immer auf einen Punkt der Erde (oder auf das verfolgte Objekt).
// Dadurch bleibt die Kugel von weit weg immer mittig und man landet nie irgendwo im All.
import { CONFIG } from './config.js';
import { camera, getView, render, scene } from './globe.js';
import { advance, bearing, distance } from './util.js';

const C = window.Cesium, RAD = Math.PI / 180, DOWN = -Math.PI / 2, EARTH = 6371008;
const { control: set, start } = CONFIG;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const still = matchMedia('(prefers-reduced-motion: reduce)');

// Wohin die Kamera schaut: Punkt (lat, lon, alt), Abstand davon, Himmelsrichtung, Neigung (-90° = senkrecht)
// base = die Himmelsrichtung, die man selbst eingestellt hat (rechte Maustaste, Flug, Norden-Knopf)
let s = { lat: start.lat, lon: start.lon, alt: 0, range: start.height, heading: 0, pitch: DOWN, base: 0 };
let target = null; // () => {lat, lon, alt} des verfolgten Objekts
let flight = null, wheel = 0, drift = null, cursor = null, drag = null, running = false, last = 0;

// ---------- Zustand <-> Kamera ----------
const frame = new C.Matrix4(), offset = new C.Cartesian3(), world = new C.Cartesian3();
const point = (p) => C.Cartesian3.fromDegrees(p.lon, p.lat, p.alt ?? 0);

function apply() {
  const sh = Math.sin(s.heading), ch = Math.cos(s.heading), sp = Math.sin(s.pitch), cp = Math.cos(s.pitch);
  C.Transforms.eastNorthUpToFixedFrame(point(s), undefined, frame);
  const turn = (x, y, z) => C.Cartesian3.normalize(C.Matrix4.multiplyByPointAsVector(frame, new C.Cartesian3(x, y, z), new C.Cartesian3()), new C.Cartesian3());
  const direction = turn(sh * cp, ch * cp, sp), up = turn(-sh * sp, -ch * sp, cp);
  C.Cartesian3.multiplyByScalar(direction, -s.range, offset);
  const destination = C.Cartesian3.add(point(s), offset, world);
  camera.setView({ destination, orientation: { direction, up } });
  render();
}

// Je weiter weg, desto weniger Neigung: ganz draußen schaut man senkrecht auf die Kugel.
const steepest = (range) => {
  const t = smooth(Math.log(set.tiltFull), Math.log(set.tiltNone), Math.log(range));
  return -set.maxTilt * RAD * (1 - t) + DOWN * t;
};
function limit(p) {
  p.range = clamp(p.range, target ? 40 : set.minDistance, set.maxDistance); // beim Verfolgen darf man näher ran (3D-Flugzeug)
  p.lat = clamp(p.lat, -89.9, 89.9);
  p.lon = ((p.lon + 540) % 360) - 180;
  p.pitch = clamp(p.pitch, DOWN, target ? -8 * RAD : steepest(p.range));
  return p;
}

const ground = (pos) => {
  const hit = pos && camera.pickEllipsoid(pos);
  if (!hit) return null;
  const c = C.Cartographic.fromCartesian(hit);
  // Wie steil schaut man dort auf den Boden? Am Rand der Kugel geht das gegen 0.
  const view = C.Cartesian3.normalize(C.Cartesian3.subtract(camera.positionWC, hit, world), world);
  return { lat: c.latitude / RAD, lon: c.longitude / RAD, steep: C.Cartesian3.dot(view, C.Ellipsoid.WGS84.geodeticSurfaceNormal(hit, offset)) };
};

// ---------- Ein Bild weiter ----------
function zoomBy(amount) { // amount > 0 = weiter weg
  const before = !target && cursor && s.range < set.centerFrom * 2 ? ground(cursor) : null;
  s.range *= Math.exp(amount);
  limit(s);
  apply();
  if (!before) return;
  // Der Punkt unter dem Mauszeiger bleibt liegen. Am Rand der Kugel und weit draußen zählt die Mitte.
  const after = ground(cursor);
  if (!after) return;
  const k = smooth(0.3, 0.7, Math.min(before.steep, after.steep)) * (1 - smooth(set.centerFrom, set.centerFrom * 2, s.range));
  const way = distance(after.lat, after.lon, before.lat, before.lon) * k;
  if (way < 0.01) return;
  [s.lat, s.lon] = advance(s.lat, s.lon, bearing(after.lat, after.lon, before.lat, before.lon), way);
  limit(s);
  apply();
}

// Ziehen bewegt den Blickpunkt auf dem kürzesten Weg über die Kugel, auch über die Pole hinweg.
// In Polnähe dreht sich die Blickrichtung mit (wie bei einem Ball), sonst bliebe man am Pol hängen
// oder die Karte würde dort wild herumwirbeln. Weiter weg vom Pol dreht sie sich beim Ziehen sanft
// zurück auf die eigene Richtung (meist Norden oben), sonst stünde nach schnellem Schwung die Welt kopf.
function pan(dx, dy) { // Pixel -> Meter am Boden, in der Bildmitte genau 1:1
  const m = (2 * s.range * Math.tan(camera.frustum.fovy / 2)) / scene.canvas.clientHeight;
  const right = -dx * m, ahead = (dy * m) / Math.max(0.35, Math.sin(-s.pitch));
  const way = Math.min(Math.hypot(right, ahead), EARTH * 0.35);
  if (way < 0.01) return;
  const go = s.heading / RAD + Math.atan2(right, ahead) / RAD;
  const [lat, lon] = advance(s.lat, s.lon, go, way);
  const arrive = bearing(lat, lon, s.lat, s.lon) + 180; // Richtung am Ziel
  const polar = smooth(65, 82, Math.max(Math.abs(s.lat), Math.abs(lat)));
  s.heading += C.Math.negativePiToPi((arrive - go) * RAD) * polar;
  const back = 1 - smooth(60, 80, Math.max(Math.abs(s.lat), Math.abs(lat))); // 1 = weit weg vom Pol
  if (back > 0) s.heading = s.base + C.Math.negativePiToPi(s.heading - s.base) * Math.exp((-way * back) / 1.2e6);
  s.lat = lat; s.lon = lon;
  limit(s);
  apply();
}

function turn(dx, dy) {
  s.heading += dx * 0.005;
  s.base = s.heading;
  s.pitch -= dy * 0.004;
  limit(s);
  apply();
}

function step(now) {
  // Beim Verfolgen reichen 60 Bilder pro Sekunde, das schont die Grafikkarte.
  if (target && !flight && !wheel && now - last < 15) { requestAnimationFrame(step); return; }
  const dt = Math.min(now - last, 100);
  last = now;
  if (target && !flight) { Object.assign(s, target()); apply(); }
  if (flight) {
    const t = Math.min(1, (now - flight.t0) / flight.ms), e = t * t * t * (t * (6 * t - 15) + 10);
    const a = flight.from, b = flight.to();
    const way = distance(a.lat, a.lon, b.lat, b.lon);
    [s.lat, s.lon] = way > 1 ? advance(a.lat, a.lon, bearing(a.lat, a.lon, b.lat, b.lon), way * e) : [b.lat, b.lon];
    const top = Math.max(0, Math.log(Math.min(way * 0.8, 1e7) / Math.max(a.range, b.range))); // bei langen Wegen kurz aufsteigen
    s.range = Math.exp(Math.log(a.range) * (1 - e) + Math.log(b.range) * e + top * 4 * e * (1 - e));
    s.alt = a.alt * (1 - e) + b.alt * e;
    s.pitch = a.pitch * (1 - e) + b.pitch * e;
    s.heading = a.heading + C.Math.negativePiToPi(b.heading - a.heading) * e;
    if (t === 1) { flight = null; s.base = s.heading; limit(s); }
    apply();
  } else if (wheel) {
    const part = wheel * (1 - Math.exp(-dt / set.zoomGlide));
    wheel -= part;
    zoomBy(part);
  } else if (drift) {
    const k = Math.exp(-dt / set.panGlide);
    drift.x *= k; drift.y *= k;
    if (Math.hypot(drift.x, drift.y) < 0.02) drift = null; else pan(drift.x * dt, drift.y * dt);
  }
  if (Math.abs(wheel) <= 0.0005) wheel = 0;
  if (flight || target || drift || wheel) requestAnimationFrame(step); else running = false;
}
function go() {
  if (running) return;
  running = true;
  last = performance.now();
  requestAnimationFrame(step);
}
const halt = () => { flight = null; wheel = 0; drift = null; };

// ---------- Kameraflüge ----------
// to: Ziel als Objekt oder Funktion (für Ziele, die sich bewegen)
function fly(to, seconds) {
  halt();
  const get = typeof to === 'function' ? to : () => to;
  flight = { from: { ...s }, to: get, t0: performance.now(), ms: still.matches ? 1 : seconds * 1000 };
  go();
}
export function flyTo(lat, lon, height, seconds = 1.6) {
  if (![lat, lon, height].every(Number.isFinite)) return; // ohne gültiges Ziel bleibt die Kamera, wo sie ist
  drop();
  fly(limit({ lat, lon, alt: 0, range: height, heading: 0, pitch: DOWN }), seconds);
}
export const home = (seconds = 1.6) => flyTo(start.lat, start.lon, start.height, seconds);
export function north() { fly({ ...s, heading: 0, pitch: target ? s.pitch : DOWN }, 0.8); }
export function zoom(factor) { // Knöpfe + und −
  if (flight) halt();
  cursor = null;
  wheel = clamp(wheel + Math.log(factor), -3, 3);
  go();
}
export const viewpoint = () => ({ ...s, alt: 0 });

// Einem Objekt folgen. where() liefert laufend {lat, lon, alt}.
export function track(where, range, { heading = 0, pitch = -60 } = {}) {
  drop();
  target = where;
  fly(() => ({ ...where(), range, heading: heading * RAD, pitch: pitch * RAD }), 1.6);
}
// Nicht mehr folgen. Die Ansicht bleibt stehen, der Blickpunkt rutscht aber zurück auf den Boden.
function drop() {
  if (!target) return;
  target = null;
  halt();
  const canvas = scene.canvas, g = ground(new C.Cartesian2(canvas.clientWidth / 2, canvas.clientHeight / 2));
  if (!g) return; // schaut gerade an der Erde vorbei: der nächste Flug holt die Kamera zurück
  Object.assign(s, { lat: g.lat, lon: g.lon, alt: 0, range: getView().dist });
  // gleiche Blickrichtung, aber vom neuen Punkt aus gemessen
  C.Matrix4.inverseTransformation(C.Transforms.eastNorthUpToFixedFrame(point(s), undefined, frame), frame);
  const d = C.Matrix4.multiplyByPointAsVector(frame, camera.directionWC, offset), u = C.Matrix4.multiplyByPointAsVector(frame, camera.upWC, world);
  s.pitch = Math.asin(clamp(d.z, -1, 1));
  s.heading = s.pitch < -1 ? Math.atan2(u.x, u.y) : Math.atan2(d.x, d.y);
  s.base = s.heading;
}
// Zurück zur Erde: zu `back`, sonst bleibt man dort, wo man gerade ist.
export function release(back) {
  drop();
  fly(limit({ ...s, ...back, alt: 0 }), back ? 1.4 : 0.5);
}

// ---------- Maus und Finger ----------
scene.screenSpaceCameraController.enableInputs = false;
const canvas = scene.canvas;
canvas.style.touchAction = 'none';
canvas.addEventListener('contextmenu', (e) => e.preventDefault());
canvas.addEventListener('mousedown', (e) => { if (e.button === 1) e.preventDefault(); });

canvas.addEventListener('wheel', (e) => {
  e.preventDefault();
  if (flight && !target) halt();
  drift = null;
  const px = e.deltaY * [1, 33, 400][e.deltaMode] * (e.ctrlKey ? 4 : 1); // ctrlKey = Zoom-Geste am Touchpad
  cursor = new C.Cartesian2(e.offsetX, e.offsetY);
  if (px * wheel < 0) wheel = 0; // Richtung gewechselt: sofort umdrehen
  wheel = clamp(wheel + (clamp(px, -300, 300) / 100) * set.zoomSpeed, -1.6, 1.6);
  go();
}, { passive: false });

const fingers = new Map();
const spread = () => { const [a, b] = [...fingers.values()]; return Math.hypot(a.x - b.x, a.y - b.y); };
canvas.addEventListener('pointerdown', (e) => {
  if (!target || !flight) halt();
  fingers.set(e.pointerId, { x: e.offsetX, y: e.offsetY });
  canvas.setPointerCapture(e.pointerId);
  drag = { x: e.offsetX, y: e.offsetY, t: e.timeStamp, vx: 0, vy: 0, moved: false, tilt: e.button > 0 || e.ctrlKey };
});
canvas.addEventListener('pointermove', (e) => {
  if (!drag || !fingers.has(e.pointerId)) return;
  const old = fingers.size > 1 ? spread() : 0;
  fingers.set(e.pointerId, { x: e.offsetX, y: e.offsetY });
  if (flight) return;
  if (old) { cursor = null; zoomBy(Math.log(old / Math.max(1, spread()))); drag.moved = true; return; }
  const dx = e.offsetX - drag.x, dy = e.offsetY - drag.y;
  if (!drag.moved && Math.hypot(dx, dy) < 4) return; // ein Klick wackelt immer ein bisschen
  const dt = Math.max(1, e.timeStamp - drag.t);
  if (drag.moved) { drag.vx += (dx / dt - drag.vx) * 0.4; drag.vy += (dy / dt - drag.vy) * 0.4; }
  Object.assign(drag, { x: e.offsetX, y: e.offsetY, t: e.timeStamp, moved: true });
  if (drag.tilt || target) turn(dx, dy); else pan(dx, dy);
});
const up = (e) => {
  if (!fingers.delete(e.pointerId) || fingers.size) return;
  const d = drag;
  drag = null;
  if (d?.moved && !d.tilt && !target && e.timeStamp - d.t < 60 && Math.hypot(d.vx, d.vy) > 0.15) { drift = { x: d.vx, y: d.vy }; go(); }
};
canvas.addEventListener('pointerup', up);
canvas.addEventListener('pointercancel', up);

apply();
