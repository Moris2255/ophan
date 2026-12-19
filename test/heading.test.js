import test from 'node:test';
import assert from 'node:assert/strict';
import { headingOf, roadAt, turn, vanish } from '../web/js/vision/heading.js';
import { facing } from '../server/sources/cameras.js';

// Kamera nachbauen: steht neben einer Straße (zwei Fahrbahnen), schaut in eine bekannte Richtung. Autos fahren durchs Bild.
const RAD = Math.PI / 180, LAT = 34, LON = -117, M = 111320, K = M * Math.cos(LAT * RAD);
function scene({ axis, offset, look, height = 10, pitch = 8 }) { // offset: Mitte der Straße rechts (+) oder links (−) der Kamera, entlang der Achse gesehen
  const a = axis * RAD, along = [Math.sin(a), Math.cos(a)], right = [Math.cos(a), -Math.sin(a)]; // [Ost, Nord]
  const edges = [[-9, 180], [9, 0]].map(([o, flip]) => {
    const q = offset + o;
    return { names: ['I 10'], cls: 'motorway', link: false, heading: (axis + flip) % 360, dist: Math.abs(q), lon: LON + (right[0] * q) / K, lat: LAT + (right[1] * q) / M, line: '' };
  });
  const l = look * RAD, p = pitch * RAD, f = [Math.sin(l), Math.cos(l)], r = [Math.cos(l), -Math.sin(l)];
  const shot = (s, q) => {
    const e = along[0] * s + right[0] * q, n = along[1] * s + right[1] * q, fwd = e * f[0] + n * f[1], side = e * r[0] + n * r[1];
    const depth = fwd * Math.cos(p) + height * Math.sin(p), down = height * Math.cos(p) - fwd * Math.sin(p);
    return depth > 3 ? { x: 0.5 + side / depth, y: 0.28 + down / depth } : null;
  };
  const lines = [], seen = (c) => c && c.x > 0 && c.x < 1 && c.y > 0 && c.y < 0.56;
  for (let i = 0; i < 400; i++) {
    const s = -150 + ((i * 37) % 300), q = offset + [-13, -9, -5, 5, 9, 13][i % 6], A = shot(s, q), B = shot(s + 14, q);
    if (!seen(A) || !seen(B) || Math.hypot(A.x - B.x, A.y - B.y) < 0.03) continue;
    const jit = (((i * 7919) % 100) / 100 - 0.5) * 0.002; // Rahmen zittern ein wenig
    lines.push({ a: { x: A.x + jit, y: A.y }, b: { x: B.x, y: B.y - jit } });
  }
  return { edges, lines: lines.slice(0, 40), cam: { name: 'I-10 : Test', lat: LAT, lon: LON } };
}

test('Blickrichtung: aus Autospuren und Straßenseite auf 15° genau, in beide Richtungen', () => {
  let checked = 0;
  for (const axis of [95, 10, 300]) for (const offset of [25, -25]) for (const add of [5, -20, 185, 165, 200]) {
    const look = axis + add, s = scene({ axis, offset, look });
    if (s.lines.length < 6) continue;
    const v = vanish(s.lines), g = headingOf(roadAt(s.edges, s.cam), v), info = JSON.stringify({ axis, offset, look, v, g, n: s.lines.length });
    assert.ok(g?.deg != null, `keine Richtung: ${info}`);
    assert.ok(Math.abs(turn(g.deg, look)) < 15, `falsch: ${info}`);
    checked++;
  }
  assert.ok(checked >= 20, `nur ${checked} geprüft`);
});
test('Blickrichtung: steht die Kamera mitten über der Straße, werden beide Richtungen genannt statt geraten', () => {
  const s = scene({ axis: 90, offset: 0, look: 95 }), g = headingOf(roadAt(s.edges, s.cam), vanish(s.lines));
  assert.ok(g.deg == null && g.both.some((d) => Math.abs(turn(d, 95)) < 15));
});
test('Blickrichtung: fast parallele schräge Spuren (Stau, gezoomt) ergeben trotzdem eine Seite', () => {
  const lines = Array.from({ length: 20 }, (_, i) => { const x = 0.2 + (i % 5) * 0.12, y = 0.3 + (i % 4) * 0.05, a = (26 + ((i * 7) % 9) - 4) * RAD; return { a: { x, y }, b: { x: x + 0.1 * Math.cos(a), y: y + 0.1 * Math.sin(a) } }; });
  const v = vanish(lines);
  assert.ok(v.side === 'right' && v.x < 0.1, JSON.stringify(v));
});
test('Blickrichtung: „West“ bei Caltrans ist die Fahrbahn, nicht der Blick; Angaben wie „East Facing“ gelten direkt', () => {
  const s = scene({ axis: 95, offset: 0, look: 95 }); // Koordinate liegt ungenau mitten auf der Straße
  assert.ok(Math.abs(turn(roadAt(s.edges, s.cam, 'West').toRoad, 185)) < 1); // Mast nördlich, Straße im Süden
  assert.equal(facing('East Facing (Home)'), 90);
  assert.equal(facing('NW'), 315);
  assert.equal(facing('North East facing'), 45);
  assert.equal(facing('Southbound'), undefined);
  assert.equal(facing('T252W -- SR-123 : Ashby Avenue - Looking West'), 270);
});
