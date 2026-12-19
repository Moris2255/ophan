// Züge und Busse: Zeiten und Tempo. Flugzeuge: Art und Maße. Kamera: Auto-Zoom.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ophan-fahrt-'));
process.env.OPHAN_DATA = tmp;
process.env.OPHAN_SETTINGS = path.join(tmp, 'einstellungen.json');
after(() => fs.rmSync(tmp, { recursive: true, force: true }));
const { cruise, gaps, saneLine, times } = await import('../server/sources/trains.js');
const { to5 } = await import('../server/sources/busroads.js');
const { kindOf } = await import('../server/sources/aircraftdb.js');
const zoom = await import('../web/js/vision/zoom.js');

const iso = (s) => new Date(Date.UTC(2026, 0, 1) + s * 1000).toISOString();
test('Busse: live angekommen, aber nach Plan abgefahren → geplante Fahrzeit statt Raserei', () => {
  const s = { departure: iso(0), arrival: iso(1800), scheduledDeparture: iso(0), scheduledArrival: iso(3840) };
  const r = times(s, 'coach', 90_000);
  assert.equal(r.arr - r.dep, 3840e3);
  assert.equal(times(s, 'coach', 30_000).arr - r.dep, 1800e3); // plausibel: bleibt live
});
test('Züge: ganze Minuten werden ausgeglichen, nichts überlappt, Halte bleiben in der Reihenfolge', () => {
  const T = (a, b) => ({ dep: a * 1000, arr: b * 1000 });
  const segs = cruise([T(0, 180), T(180, 240), T(240, 480)], 'suburban', [1500, 1900, 3000]);
  assert.ok(segs[1].arr - segs[1].dep > 80e3, `${segs[1].arr - segs[1].dep}`); // 1,9 km in 60 s schafft keine S-Bahn
  for (let i = 1; i < segs.length; i++) assert.ok(segs[i].dep >= segs[i - 1].arr && segs[i].arr > segs[i].dep);
  const fine = cruise([T(0, 180), T(200, 400)], 'suburban', [1500, 2500]);
  assert.deepEqual(fine, [T(0, 180), T(200, 400)]);
});
test('Busse: eine gute Straßenlinie wird nicht mehr durch eine Gerade quer durchs Land ersetzt', () => {
  const enc = (pts) => { let out = '', a = 0, o = 0; const put = (v) => { v = v < 0 ? ~(v << 1) : v << 1; while (v >= 32) { out += String.fromCharCode((32 | (v & 31)) + 63); v >>= 5; } out += String.fromCharCode(v + 63); }; for (const [x, y] of pts) { const p = Math.round(x * 1e5), q = Math.round(y * 1e5); put(p - a); put(q - o); a = p; o = q; } return out; };
  const road = Array.from({ length: 200 }, (_, i) => [49.4 + i * 0.0035, 8.69 + Math.sin(i / 20) * 0.03]), line = enc(road);
  const s = { polyline: line, from: { lat: 49.4, lon: 8.69 }, to: { lat: road.at(-1)[0], lon: road.at(-1)[1] }, departure: iso(0), arrival: iso(1200) };
  assert.equal(saneLine(s, 'coach'), line);
  assert.equal(gaps(line), false);
  assert.equal(gaps(enc([road[0], road.at(-1)])), true);
});
test('Busse: Straßenweg vom Routenplaner wird auf unsere Genauigkeit gebracht', () => {
  // _izlhA~rlgdF_{geC~ywl@_kwzCn`{nI ist das bekannte Beispiel mit 6 Stellen, _p~iF~ps|U_ulLnnqC_mqNvxq`@ dieselbe Linie mit 5
  assert.equal(to5('_izlhA~rlgdF_{geC~ywl@_kwzCn`{nI'), '_p~iF~ps|U_ulLnnqC_mqNvxq`@');
});
test('Fahrt: anfahren, rollen, bremsen, pünktlich da', async () => {
  const src = fs.readFileSync(new URL('../web/js/layers/trains.js', import.meta.url), 'utf8');
  const ride = new Function(`${src.match(/export function ride[\s\S]*?\n\}/)[0].replace('export ', '')}; return ride;`)();
  assert.deepEqual(ride(0, 100, 1000, 1), { d: 0, v: 0 });
  assert.deepEqual(ride(100, 100, 1000, 1), { d: 1000, v: 0 });
  let last = 0;
  for (let t = 1; t < 100; t++) { const r = ride(t, 100, 1000, 1); assert.ok(r.d >= last && r.v >= 0 && r.v < 15); last = r.d; }
  assert.ok(Math.abs(ride(50, 100, 1000, 1).d - 500) < 1e-6);
  assert.ok(Math.abs(ride(5, 10, 1000, 1).d - 500) < 1e-6); // zu knapp: beschleunigt stärker, kommt trotzdem an
});
test('Flugzeuge: Passagier, Fracht, Hubschrauber, Geschäftsflieger', () => {
  const k = (it, cls = '', w = '') => kindOf({ cs: '', type: '', cat: '', airline: '', model: '', desc: '', ...it }, cls, w);
  assert.equal(k({ cs: 'DLH4AB', type: 'A320', airline: 'Lufthansa' }, 'L2J', 'M'), 'Passenger');
  assert.equal(k({ cs: 'FDX12', type: 'B77L', airline: 'FedEx' }, 'L2J', 'H'), 'Cargo');
  assert.equal(k({ cs: 'CHX5', type: 'EC35' }, 'H2T', 'L'), 'Helicopter');
  assert.equal(k({ type: 'GLF6' }, 'L2J', 'M'), 'Business jet');
  assert.equal(k({ type: 'C172' }, 'L1P', 'L'), 'Light aircraft');
});
test('Flugzeugmaße: alle Zeilen vollständig und plausibel', () => {
  const all = JSON.parse(fs.readFileSync(new URL('../web/data/flugzeugmasse.json', import.meta.url)));
  for (const [type, [l, s, h, p, n]] of Object.entries(all)) assert.ok(l > 3 && l < 90 && s > 3 && s < 100 && h > 1 && h < 26 && 'JTPH'.includes(p) && n > 0, type);
  assert.ok(Object.keys(all).length > 350);
});
test('Auto-Zoom: das ganze Auto bleibt im Bild, danach gleitet es wieder ganz raus', () => {
  const base = { x: 66, y: 0, w: 1068, h: 600 }, stage = { w: 1200, h: 600 }, small = { w: 0.03, h: 0.03 }, big = { w: 0.5, h: 0.6 };
  const z = zoom.fitZoom(base, stage, small, 0.42);
  assert.ok(z > 8 && z <= zoom.MAX_ZOOM);
  for (const b of [small, big, { w: 0.05, h: 0.3 }]) { const f = zoom.fitZoom(base, stage, b, 0.9); assert.ok(f === 1 || (base.w * b.w * f <= stage.w * 0.9 + 1e-6 && base.h * b.h * f <= stage.h * 0.9 + 1e-6)); }
  let v = 9;
  for (let i = 0; i < 120; i++) { const n = zoom.glide(v, 1, 16); assert.ok(n < v && n >= 1); v = n; }
  assert.ok(v < 1.02, `${v}`);
});
