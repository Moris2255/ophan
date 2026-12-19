import assert from 'node:assert/strict';
import test from 'node:test';
import { MAX_ZOOM, chase, cropOf, panBy, place, zoomAt } from '../web/js/vision/zoom.js';

const stage = { w: 1200, h: 600 }, base = { x: 225, y: 0, w: 750, h: 600 }, start = { z: 1, x: 0.5, y: 0.5 };
const near = (a, b, e = 1e-6) => assert.ok(Math.abs(a - b) < e, `${a} statt ${b}`);

test('Zoom: der Punkt unter der Maus bleibt stehen, das Bild geht nie über den Rand', () => {
  let v = start;
  for (let i = 0; i < 4; i++) {
    const a = place(base, stage, v), u = (700 - a.x) / a.w, w = (330 - a.y) / a.h;
    v = zoomAt(base, stage, v, 700, 330, 1.5);
    const b = place(base, stage, v);
    if (b.w > stage.w && i > 1) { near((700 - b.x) / b.w, u); near((330 - b.y) / b.h, w); }
  }
  for (const [dx, dy] of [[9999, 9999], [-9999, -9999]]) {
    const a = place(base, stage, panBy(base, stage, v, dx, dy));
    assert.ok(a.x <= 1e-6 && a.y <= 1e-6 && a.x + a.w >= stage.w - 1e-6 && a.y + a.h >= stage.h - 1e-6);
  }
  assert.equal(zoomAt(base, stage, v, 5, 5, 1e6).z, MAX_ZOOM);
  assert.deepEqual(zoomAt(base, stage, v, 5, 5, 1e-6), start);
});
test('Zoom: der Ausschnitt deckt alles Sichtbare ab und bleibt im Bild', () => {
  for (const [W, H] of [[352, 288], [1280, 720], [320, 240]]) for (const f of [1.3, 2, 5, 12]) for (const [mx, my] of [[600, 300], [230, 5], [970, 590]]) {
    const b = { x: 0, y: 0, w: (600 * W) / H, h: 600 }; b.x = (1200 - b.w) / 2;
    const a = place(b, stage, zoomAt(b, stage, start, mx, my, f)), c = cropOf(a, stage, W, H);
    assert.ok(c.x >= 0 && c.y >= 0 && c.x + c.w <= W && c.y + c.h <= H, JSON.stringify(c));
    assert.ok(c.x <= (Math.max(0, -a.x) / a.w) * W + 1 && c.x + c.w >= (Math.min(a.w, stage.w - a.x) / a.w) * W - 1);
    assert.ok(c.y <= (Math.max(0, -a.y) / a.h) * H + 1 && c.y + c.h >= (Math.min(a.h, stage.h - a.y) / a.h) * H - 1);
  }
});
test('Zoom: folgt einem Fahrzeug gleitend und bleibt dabei im Bild', () => {
  let v = zoomAt(base, stage, start, 600, 300, 4);
  const first = chase(base, stage, v, { x: 0.7, y: 0.6 }, 16);
  assert.ok(first.x > v.x && first.x < 0.55 && first.z === v.z); // kein Sprung
  for (let i = 0; i < 120; i++) v = chase(base, stage, v, { x: 0.7, y: 0.6 }, 16);
  near(v.x, 0.7, 1e-3); near(v.y, 0.6, 1e-3);
  let x = 0.3, w = { z: 12, x, y: 0.5 }; // schnelles Auto bei 12-fach bleibt fast in der Mitte
  for (let i = 0; i < 100; i++) { x += 0.0002 * 16; w = chase(base, stage, w, { x, y: 0.5, vx: 0.0002, vy: 0 }, 16); }
  assert.ok(Math.abs(w.x - x) * 12 < 0.05, `${(w.x - x) * 12}`);
  for (let i = 0; i < 120; i++) v = chase(base, stage, v, { x: 1, y: 1 }, 16); // fährt aus dem Bild
  const a = place(base, stage, v);
  assert.ok(a.x + a.w >= stage.w - 1e-6 && a.y + a.h >= stage.h - 1e-6);
});
