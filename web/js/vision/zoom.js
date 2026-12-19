// ZOOM IM GROSSEN KAMERABILD: reine Rechnerei (wo liegt das Bild, welcher Ausschnitt ist zu sehen?).
// view = { z, x, y }: Zoomstufe und welcher Punkt des Bildes (0…1) in der Mitte der Bühne steht.
// base = Bild ohne Zoom in der Bühne { x, y, w, h }, stage = { w, h }
export const MAX_ZOOM = 12;
const fit = (size, room, at) => (size <= room ? (room - size) / 2 : Math.min(0, Math.max(room - size, room / 2 - at * size))); // nie über den Bildrand hinaus

export function place(base, stage, view) {
  if (view.z <= 1) return base;
  const w = base.w * view.z, h = base.h * view.z;
  return { x: fit(w, stage.w, view.x), y: fit(h, stage.h, view.y), w, h };
}
const settle = (a, stage, z) => ({ z, x: (stage.w / 2 - a.x) / a.w, y: (stage.h / 2 - a.y) / a.h });
// Der Punkt unter der Maus bleibt unter der Maus
export function zoomAt(base, stage, view, mx, my, factor) {
  const z = Math.max(1, Math.min(MAX_ZOOM, view.z * factor));
  if (z < 1.02) return { z: 1, x: 0.5, y: 0.5 };
  const a = place(base, stage, view), u = (mx - a.x) / a.w, v = (my - a.y) / a.h, w = base.w * z, h = base.h * z;
  return settle(place(base, stage, settle({ x: mx - u * w, y: my - v * h, w, h }, stage, z)), stage, z);
}
export function panBy(base, stage, view, dx, dy) {
  const a = place(base, stage, view);
  return settle(place(base, stage, settle({ ...a, x: a.x + dx, y: a.y + dy }, stage, view.z)), stage, view.z);
}
// Einem Fahrzeug folgen: Die Ansicht gleitet zu seiner Mitte (at = Bildpunkt 0…1), statt bei jedem Zittern des Rahmens zu springen.
// Sein Tempo (at.vx, at.vy je ms) gleicht aus, dass das Gleiten sonst hinterherhinkt, bei 12-fach wäre ein schnelles Auto sonst weg.
const GLIDE = 160;
export function chase(base, stage, view, at, ms) {
  const k = 1 - Math.exp(-Math.max(0, ms) / GLIDE), to = (p, v = 0) => p + v * GLIDE, v = { z: view.z, x: view.x + (to(at.x, at.vx) - view.x) * k, y: view.y + (to(at.y, at.vy) - view.y) * k };
  return settle(place(base, stage, v), stage, v.z);
}
// Wie weit darf man ran, damit ein Rahmen (Anteile 0…1) höchstens „fill“ der Bühne füllt? So bleibt das ganze Auto im Bild.
export const fitZoom = (base, stage, b, fill) => Math.max(1, Math.min(MAX_ZOOM, (stage.w * fill) / (base.w * b.w), (stage.h * fill) / (base.h * b.h)));
// Zoomstufe gleitet zum Ziel, gleichmäßig in Verhältnissen (1 → 2 dauert so lange wie 4 → 8)
export const glide = (z, to, ms, slow = 350) => z * (to / z) ** (1 - Math.exp(-Math.max(0, ms) / slow));
// Sichtbarer Ausschnitt in Bildpunkten der Kamera, mit etwas Rand (an der Kante rät das Modell schlechter).
// Breite und Höhe in 16er-Schritten, damit die Grafikkarte nicht bei jedem Mausrad-Klick neu anfängt.
export function cropOf(a, stage, W, H, rim = 6) {
  const side = (off, size, room, n) => {
    const from = (Math.max(0, -off) / size) * n, to = (Math.min(size, room - off) / size) * n;
    const len = Math.min(n, Math.ceil((to - from + 2 * rim) / 16) * 16);
    return [Math.round(Math.max(0, Math.min(n - len, (from + to - len) / 2))), len];
  };
  const [x, w] = side(a.x, a.w, stage.w, W), [y, h] = side(a.y, a.h, stage.h, H);
  return { x, y, w, h };
}
