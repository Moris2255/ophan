// Geschätzte Geschwindigkeit: Eine nachgebaute Kamera (echte Perspektive) filmt Autos mit bekanntem Tempo.
// Die Kamera muss sich nur über die Autos selbst einmessen und dann das Tempo ungefähr treffen.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Speedometer, regionOf } from '../web/js/vision/speed.js';
import { parseLimit, pickRoad } from '../server/vision.js';

function camera({ height, tilt, focal, W = 1280, H = 720 }) {
  const t = (tilt * Math.PI) / 180, f = [0, -Math.sin(t), Math.cos(t)], d = [0, -Math.cos(t), -Math.sin(t)];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  return { W, H, project([X, Y, Z]) { const q = [X, Y - height, Z], z = dot(q, f); return [W / 2 + (focal * q[0]) / z, H / 2 + (focal * dot(q, d)) / z]; } };
}
// Rahmen um ein Auto (Quader) an Stelle (X, Z), Fahrtrichtung beta (Grad, 0 = von der Kamera weg)
function box(cam, X, Z, beta, size, D = { L: 4.7, W: 1.85, H: 1.6 }) {
  const b = (beta * Math.PI) / 180, L = D.L * size, Wd = D.W * size, Hg = D.H * size, xs = [], ys = [];
  for (const l of [-L / 2, L / 2]) for (const w of [-Wd / 2, Wd / 2]) for (const y of [0, Hg]) {
    const [px, py] = cam.project([X + l * Math.sin(b) + w * Math.cos(b), y, Z + l * Math.cos(b) - w * Math.sin(b)]);
    xs.push(px); ys.push(py);
  }
  const x0 = Math.min(...xs), y0 = Math.min(...ys);
  return { x: x0 / cam.W, y: y0 / cam.H, w: (Math.max(...xs) - x0) / cam.W, h: (Math.max(...ys) - y0) / cam.H };
}
function drive(cam, meter, kmh, cars, rand, D, type = () => 'car') {
  const now = { t: 0 }, out = [];
  cars.forEach(([X, Z, beta], id) => {
    const v = kmh / 3.6, b = (beta * Math.PI) / 180, size = 0.92 + rand() * 0.16;
    let prev = null;
    for (let k = 0; k < 8; k++) {
      now.t += 250;
      const s = k * 0.25, cur = box(cam, X + v * s * Math.sin(b), Z + v * s * Math.cos(b), beta, size, typeof D === 'function' ? D(id) : D);
      if (prev) {
        const t = { id, type: type(id), hits: k + 1, ...cur, vx: (cur.x + cur.w / 2 - prev.x - prev.w / 2) / 250, vy: (cur.y + cur.h / 2 - prev.y - prev.h / 2) / 250 };
        meter.learn(t, cam.W, cam.H, now.t);
        if (k === 7) out.push(t);
      }
      prev = cur;
    }
  });
  return out;
}

for (const [name, setup, beta, [near, far], kmh] of [
  // Name, Kamera, Fahrtrichtungen, Abstand von–bis, Tempo
  ['Highway von schräg oben, Autos fahren auf die Kamera zu und weg', { height: 12, tilt: 18, focal: 1000 }, [0, 180, 5, 185], [30, 80], 100],
  ['Brücke steil von oben', { height: 20, tilt: 45, focal: 600 }, [0, 180, 10], [16, 22], 60],
  ['Kreuzung flach, Autos fahren quer durchs Bild', { height: 7, tilt: 10, focal: 900 }, [90, 270, 80, 100], [25, 60], 50],
]) {
  test(`Tempo schätzen: ${name}`, () => {
    let seed = 7;
    const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const cam = camera(setup), meter = new Speedometer(), cars = [];
    for (let i = 0; i < 14; i++) {
      const dir = beta[i % beta.length], side = dir > 45 && dir < 135 ? -1 : dir > 225 && dir < 315 ? 1 : 0; // Querverkehr startet am Rand
      cars.push([side ? side * (4 + rand() * 4) : -3 + rand() * 6, near + rand() * (far - near), dir]);
    }
    const seen = drive(cam, meter, kmh, cars, rand, { L: 4.7, W: 1.85, H: 1.6 }).filter((t) => t.x > 0 && t.x + t.w < 1 && t.y > 0 && t.y + t.h < 1);
    assert.ok(meter.ready, `Kamera hat sich nicht eingemessen (${meter.samples.length} Messungen)`);
    const v = seen.map((t) => meter.kmh(t, cam.W, cam.H)).sort((a, b) => a - b);
    const mid = v[Math.floor(v.length / 2)];
    assert.ok(mid > kmh * 0.85 && mid < kmh * 1.15, `Median ${mid.toFixed(0)} km/h statt ~${kmh} (${v.map((x) => x.toFixed(0)).join(' ')})`);
    assert.ok(v.filter((x) => x > kmh * 0.7 && x < kmh * 1.3).length >= v.length * 0.8, `zu viele Ausreißer: ${v.map((x) => x.toFixed(0)).join(' ')}`);
  });
}

test('Tempo: ohne genug Autos gibt es noch keine Zahl', () => {
  const m = new Speedometer();
  assert.equal(m.kmh({ x: 0.4, y: 0.4, w: 0.05, h: 0.04, vx: 0.0001, vy: 0 }, 1280, 720), null);
  assert.equal(m.progress, 0);
});

test('Tempo: Kamera in den USA rechnet mit größeren Autos, Busse helfen beim Einmessen', () => {
  assert.equal(regionOf(34, -118), 'na');
  assert.equal(regionOf(48.1, 11.6), 'eu');
  let seed = 11;
  const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const cam = camera({ height: 12, tilt: 18, focal: 1000 }), meter = new Speedometer('na'), cars = [];
  for (let i = 0; i < 14; i++) cars.push([-3 + rand() * 6, 30 + rand() * 50, i % 2 ? 0 : 180]);
  const bus = (id) => id % 5 === 0; // jedes 5. Fahrzeug ein Bus
  const seen = drive(cam, meter, 100, cars, rand, (id) => (bus(id) ? { L: 12.2, W: 2.6, H: 3.2 } : { L: 4.9, W: 1.9, H: 1.7 }), (id) => (bus(id) ? 'bus' : 'car'))
    .filter((t) => t.x > 0 && t.x + t.w < 1 && t.y > 0 && t.y + t.h < 1);
  assert.ok(meter.ready);
  const v = seen.map((t) => meter.kmh(t, cam.W, cam.H)).sort((a, b) => a - b), mid = v[v.length >> 1];
  assert.ok(mid > 85 && mid < 115, `Median ${mid.toFixed(0)} km/h statt ~100`);
});

test('Tempolimit: Angaben aus OpenStreetMap lesen und die richtige Straße wählen', () => {
  assert.equal(parseLimit('65 mph').text, '65 mph');
  assert.ok(Math.abs(parseLimit('65 mph').kmh - 104.6) < 0.1);
  assert.equal(parseLimit('DE:urban').kmh, 50);
  assert.equal(parseLimit('none').kmh, null);
  assert.equal(parseLimit('signals'), null);
  const ways = [
    { tags: { highway: 'primary', name: 'Century Blvd', maxspeed: '40 mph' } },
    { tags: { highway: 'motorway_link', maxspeed: '35 mph' } },
    { tags: { highway: 'motorway', ref: 'I 105', maxspeed: '65 mph' } },
    { tags: { highway: 'motorway', ref: 'I 405', maxspeed: '65 mph' } },
  ];
  assert.equal(pickRoad(ways, 'I-405 : (865) S/O CENTURY BLVD').tags.ref, 'I 405'); // Nummer aus dem Kameranamen
  assert.equal(pickRoad(ways.slice(0, 2), 'Somewhere').tags.name, 'Century Blvd'); // sonst die wichtigste Straße
});
