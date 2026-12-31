import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import zlib from 'node:zlib';

process.env.OPHAN_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'ophan-weg-'));
process.env.OPHAN_SETTINGS = path.join(process.env.OPHAN_DATA, 'einstellungen.json');
const { flown, joins, metres, Trails } = await import('../server/sources/trails.js');
const { build } = await import('../server/sources/routes-build.js'), { open, startOf, wayOf } = await import('../server/sources/routes.js');
const { between, colorAt, ecef, light } = await import('../web/js/heights.js');
const { CONFIG } = await import('../web/js/config.js');

const T = 1_798_700_000_000, S = 1000;
const plane = (s, lat, lon, more = {}) => ({ id: '3c6444', cs: 'DLH4AB', t: T + s * S, lat, lon, alt: 11000, gs: 230, trk: 90, vr: 0, ...more });
const east = (s) => plane(s, 0, (s * 230) / 111195);

test('Flugweg: gerade Strecke bleibt klein, Kurven und Höhe bleiben erhalten', () => {
  const t = new Trails();
  for (let s = 0; s <= 540; s += 6) t.note([east(s)], T + s * S);
  assert.equal(t.points('3c6444').length, 2);
  assert.equal(t.points('3c6444').at(-1)[0], T + 540 * S);
  const r = new Trails(), R = 0.05;
  for (let s = 0; s <= 240; s += 6) { const a = (s / 240) * 2 * Math.PI; r.note([plane(s, R * Math.sin(a), R * Math.cos(a), { trk: (360 - (a * 180) / Math.PI) % 360, gs: 145 })], T + s * S); }
  assert.ok(r.points('3c6444').length > 30);
  const c = new Trails();
  for (let s = 0; s <= 600; s += 10) c.note([plane(s, 0, (s * 230) / 111195, { alt: s < 300 ? 3000 : 3000 + (s - 300) * 10, vr: s < 300 ? 0 : 10 })], T + s * S);
  const p = c.points('3c6444');
  assert.ok(p.length >= 3 && p.some((x) => x[3] <= 3100 && x[0] >= T + 280 * S), 'Knick beim Steigen');
});

test('Flugweg: Militär wird nie mitgeschrieben', () => {
  const t = new Trails();
  t.note([plane(0, 50, 8), plane(0, 51, 8, { id: 'ae1234', mil: true })], T);
  assert.deepEqual([...t.all.keys()], ['3c6444']);
  t.note([plane(60, 50, 8.2, { mil: true })], T + 60 * S);
  assert.equal(t.all.size, 0);
});

test('Flugweg: Landung beendet ihn, danach beginnt ein neuer', () => {
  const t = new Trails();
  t.note([plane(0, 50, 8, { alt: 600, gs: 80 })], T);
  t.note([plane(60, 50, 8.06, { ground: true, alt: 0, gs: 40 })], T + 60 * S);
  assert.equal(t.points('3c6444').length, 2);
  assert.equal(t.pack(true).readUInt32LE(0) > 0 && JSON.parse(t.pack(true).toString('utf8', 4, 4 + t.pack(true).readUInt32LE(0))).ids.length, 0);
  t.note([plane(3000, 50, 8.1, { alt: 500, gs: 90, cs: 'DLH5CD' })], T + 3000 * S);
  assert.deepEqual([t.points('3c6444').length, t.all.get('3c6444').cs], [1, 'DLH5CD']);
});

test('Flugweg: Ausreißer fliegen raus, Lücken über dem Meer bleiben derselbe Flug', () => {
  const t = new Trails();
  t.note([plane(0, 50, 8)], T);
  t.note([plane(30, 10, 60)], T + 30 * S);
  t.note([plane(60, 50, 8.19)], T + 60 * S);
  assert.equal(t.points('3c6444').length, 2);
  assert.ok(joins([T, 51, -10], [T + 4 * 3600 * S, 45, -55]));
  assert.ok(!joins([T, 51, -10], [T + 10 * 3600 * S, 51, -20]));
});

test('Flugweg: Packen und Auspacken ergibt dasselbe', () => {
  const t = new Trails(), u = new Trails();
  t.note([plane(0, 50.12345, -8.5), plane(0, -33.9, 151.2, { id: '7c0001', cs: 'QFA1' })], T);
  t.note([plane(300, 50.5, -7.7, { alt: 9000 }), plane(300, -34.4, 151.2, { id: '7c0001', cs: 'QFA1', trk: 180 })], T + 300 * S);
  u.unpack(t.pack(), T + 300 * S);
  assert.deepEqual(u.points('3c6444'), t.points('3c6444'));
  assert.deepEqual(u.points('7c0001'), t.points('7c0001'));
  assert.equal(u.all.get('7c0001').cs, 'QFA1');
});

test('Flugweg: OpenSky-Weg ohne den Flug davor, mit Tempo, eigene Punkte füllen Lücken', () => {
  const at = (s, lat, lon, alt, ground = false) => [T / 1000 + s, lat, lon, alt, 90, ground];
  const raw = { path: [at(0, 51.4, -0.4, 0, true), at(600, 51.4, -1.5, 9000), at(1200, 51.4, -3.5, 11000), at(40000, 51.4, -2.5, 9000), at(40060, 51.4, -2.3, 8700), at(40120, 51.4, -2.1, 8400), at(41000, 51.4, 0.7, 3000)] };
  const list = flown(raw);
  assert.equal(list[0][0], T + 40000 * S);
  assert.ok(list[1][4] > 200 && list[1][4] < 260);
  const t = new Trails();
  t.note([plane(40500, 51.4, -0.9)], T + 40500 * S);
  t.note([plane(41060, 51.4, 0.88, { alt: 2800 })], T + 41060 * S);
  t.merge('3c6444', 'BAW1', list);
  assert.deepEqual(t.points('3c6444').map((x) => (x[0] - T) / S), [40000, 40060, 40120, 40500, 41000, 41060]);
  assert.deepEqual(flown({ path: null }), []);
});

test('Flugweg: Strecken aus der offenen Liste lesen und den Startflughafen passend wählen', () => {
  const file = (name, text) => { const body = Buffer.from(text), head = Buffer.alloc(512); head.write(name, 0); head.write(body.length.toString(8).padStart(11, '0'), 124); head.write('0', 156); return Buffer.concat([head, body, Buffer.alloc((512 - (body.length % 512)) % 512)]); };
  const many = Array.from({ length: 10_050 }, (_, i) => `ZZZ${i},ZZZ,${i},ZZZ,EDDF-KJFK`).join('\n').replaceAll(/ZZZ(\d{5}),/g, 'YYY$1,').replaceAll('YYY1', 'YYY');
  const tar = Buffer.concat([
    file('x/airports/schema-01/E/ED.csv', '\ufeffCode,Name,ICAO,IATA,Location,CountryISO2,Latitude,Longitude,AltitudeFeet\r\nEDDF,"Frankfurt, Main",EDDF,FRA,Frankfurt,DE,50.026,8.543,364\r\nKJFK,Kennedy,KJFK,JFK,New York,US,40.64,-73.78,13\r\nEGLL,Heathrow,EGLL,LHR,London,GB,51.471,-0.462,83\r\n'),
    file('x/routes/schema-01/D/DLH-all.csv', `Callsign,Code,Number,AirlineCode,AirportCodes\nDLH1,DLH,1,DLH,EGLL-EDDF\nDLH10,DLH,10,DLH,EGLL-EDDF-KJFK\nDLH9,DLH,9,DLH,EDDF-XXXX\n${many}`), Buffer.alloc(1024)]);
  const db = open(Buffer.from(build(zlib.gzipSync(tar)), 'latin1'));
  assert.deepEqual(wayOf(db, 'DLH001'), [[51.471, -0.462], [50.026, 8.543]]);
  assert.equal(wayOf(db, 'DLH10').length, 3);
  assert.equal(wayOf(db, 'DLH9'), null);
  assert.equal(wayOf(db, 'DEWOF'), null);
  assert.deepEqual(startOf(wayOf(db, 'DLH10'), [54, -20], 280), [50.026, 8.543]);
  assert.deepEqual(startOf(wayOf(db, 'DLH10'), [50.9, 4], 110), [51.471, -0.462]);
  assert.equal(startOf(wayOf(db, 'DLH10'), [0, 100], 90), null);
  const t = new Trails();
  t.note([plane(0, 54, -20, { cs: 'DLH10', trk: 280 }), plane(0, 10, 10, { id: '3c0001', cs: 'DLH777X' })], T);
  const buf = t.pack(true, db), head = JSON.parse(buf.toString('utf8', 4, 4 + buf.readUInt32LE(0)));
  assert.deepEqual(head.from, [50.026, 8.543, 99, 0]);
});

test('Flugweg: Höhenfarben werden nach oben gleichmäßig heller, Punkte liegen auf der Kugel', () => {
  const stops = CONFIG.altitude, l = stops.map(([, c]) => light(c));
  for (let i = 1; i < l.length; i++) assert.ok(l[i] > l[i - 1] + 0.03, `Stufe ${i}: ${l.map((x) => x.toFixed(2))}`);
  assert.deepEqual(colorAt(stops, -50), colorAt(stops, 0));
  assert.deepEqual(colorAt(stops, 90000), colorAt(stops, stops.at(-1)[0]));
  const p = ecef(0, 0, 0), q = ecef(90, 0, 1000);
  assert.ok(Math.abs(p[0] - 6378137) < 1 && Math.abs(q[2] - 6356752.3 - 1000) < 1);
  const m = between([T, 50, 170, 10000, 200], [T + 3600 * S, 50, -170, 10000, 200], 0.5);
  assert.ok(Math.abs(Math.abs(m[2]) - 180) < 0.01 && m[1] > 50 && m[1] < 51);
  assert.ok(metres(50, 170, 50, -170) < 1.5e6);
});
