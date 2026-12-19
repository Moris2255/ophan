export const MAX_ZOOM = 12;
const fit = (size, room, at) => (size <= room ? (room - size) / 2 : Math.min(0, Math.max(room - size, room / 2 - at * size)));

export function place(base, stage, view) {
  if (view.z <= 1) return base;
  const w = base.w * view.z, h = base.h * view.z;
  return { x: fit(w, stage.w, view.x), y: fit(h, stage.h, view.y), w, h };
}
const settle = (a, stage, z) => ({ z, x: (stage.w / 2 - a.x) / a.w, y: (stage.h / 2 - a.y) / a.h });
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
const GLIDE = 160;
export function chase(base, stage, view, at, ms) {
  const k = 1 - Math.exp(-Math.max(0, ms) / GLIDE), to = (p, v = 0) => p + v * GLIDE, v = { z: view.z, x: view.x + (to(at.x, at.vx) - view.x) * k, y: view.y + (to(at.y, at.vy) - view.y) * k };
  return settle(place(base, stage, v), stage, v.z);
}
export const fitZoom = (base, stage, b, fill) => Math.max(1, Math.min(MAX_ZOOM, (stage.w * fill) / (base.w * b.w), (stage.h * fill) / (base.h * b.h)));
export const glide = (z, to, ms, slow = 350) => z * (to / z) ** (1 - Math.exp(-Math.max(0, ms) / slow));
export function cropOf(a, stage, W, H, rim = 6) {
  const side = (off, size, room, n) => {
    const from = (Math.max(0, -off) / size) * n, to = (Math.min(size, room - off) / size) * n;
    const len = Math.min(n, Math.ceil((to - from + 2 * rim) / 16) * 16);
    return [Math.round(Math.max(0, Math.min(n - len, (from + to - len) / 2))), len];
  };
  const [x, w] = side(a.x, a.w, stage.w, W), [y, h] = side(a.y, a.h, stage.h, H);
  return { x, y, w, h };
}
