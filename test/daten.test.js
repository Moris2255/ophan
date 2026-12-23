import test from 'node:test';
import assert from 'node:assert/strict';
const { flashes, strikes, spots, storms, follow, strength } = await import('../server/sources/lightning.js');
const { slim, byPad, precision, seconds, steps, videos, cast, askAgain } = await import('../server/sources/launches.js');
const { parse, chanceAt, shade, draw, legend } = await import('../server/sources/aurora.js');
const { cleanAir } = await import('../server/sources/weather.js');
const { decodePng, encodePng, fixUp } = await import('../server/sources/earth.js');
const { whatIsReady } = await import('../server/sources/severe.js');

const paint = (w, h, dots) => { const px = Buffer.alloc(w * h * 4); for (const [x, y, c] of dots) px.set(c, (y * w + x) * 4); return decodePng(encodePng({ w, h, px })); };

test('Blitze: aus der Farbe wird eine Zahl, blasse Ränder zählen nicht', () => {
  assert.equal(flashes([255, 255, 204, 255]), 1);
  assert.equal(Math.round(flashes([128, 0, 38, 255])), 20);
  const mid = flashes([253, 141, 60, 255]);
  assert.ok(mid > 9 && mid < 12, mid);
  assert.equal(flashes([255, 255, 204, 40]), 0);
  assert.equal(flashes([0, 0, 255, 255]), 0);
  assert.ok(strikes([255, 0, 0, 255]) > strikes([255, 255, 0, 255]));
  assert.equal(strikes([12, 34, 56, 255]), 0);
  assert.equal(strikes([255, 0, 0, 0]), 0);
});

test('Blitze: Bildpunkte landen am richtigen Ort und werden zu Gewittern', () => {
  const red = [255, 0, 0, 255], yellow = [255, 255, 0, 255];
  const img = paint(100, 100, [[10, 10, red], [11, 10, yellow], [80, 90, yellow]]);
  const p = spots(img, [0, 0, 10, 10], (c) => (c[3] ? (c[1] ? 1 : 3) : 0));
  assert.equal(p.length, 3);
  assert.ok(Math.abs(p[0].lon - 1.05) < 1e-9 && Math.abs(p[0].lat - 8.95) < 1e-9);
  const s = storms(p);
  assert.equal(s.length, 2);
  assert.equal(s[0].sum, 4);
  assert.equal(s[0].peak, 3);
  assert.ok(s[0].lon > 1.05 && s[0].lon < 1.1);
  assert.equal(storms([{ lat: 65, lon: 10, v: 1 }, { lat: 65, lon: 10.7, v: 1 }]).length, 1);
  assert.equal(storms([{ lat: 0, lon: 10, v: 1 }, { lat: 0, lon: 10.7, v: 1 }]).length, 2);
  assert.equal(storms([]).length, 0);
});

test('Blitze: dasselbe Gewitter behält seine Kennung, neue bekommen eine eigene', () => {
  const a = follow([], [{ lat: 48, lon: 11, n: 5 }, { lat: 40, lon: 11, n: 2 }], 1000);
  assert.notEqual(a[0].id, a[1].id);
  const b = follow(a, [{ lat: 48.1, lon: 11.1, n: 9 }, { lat: 10, lon: 10, n: 1 }], 2000);
  assert.equal(b[0].id, a[0].id);
  assert.equal(b[0].since, 1000);
  assert.equal(b[0].was, 5);
  assert.equal(b[1].since, 2000);
  assert.ok(!a.some((x) => x.id === b[1].id));
  assert.deepEqual([1, 5, 14, 15].map(strength), ['few', 'many', 'many', 'heavy']);
});

const start = (o = {}) => ({
  name: 'Falcon 9 Block 5 | Starlink 1', net: '2026-12-24T10:00:00Z', net_precision: { name: 'Minute' }, status: { abbrev: 'Go' }, rocket: { configuration: { full_name: 'Falcon 9 Block 5' } },
  mission: { name: 'Starlink 1', type: 'Communications', description: 'Satellites.', orbit: { name: 'Low Earth Orbit' } }, launch_service_provider: { name: 'SpaceX' },
  pad: { id: 1, name: 'Pad 1', latitude: 28.5, longitude: -80.5, location: { name: 'Florida' } }, ...o,
});

test('Raketen: Genauigkeit des Termins, unbekannte Angaben fallen weg', () => {
  assert.deepEqual(['Second', 'Minute', 'Hour', 'Day', 'Month', 'Quarter 1', 'Half 2', 'Year', undefined].map(precision), ['time', 'time', 'hour', 'day', 'month', 'Q1', 'H2', 'year', 'month']);
  const l = slim(start({ mission: { name: 'Unknown Payload', type: 'Unknown', description: 'Details TBD.' } }));
  assert.equal(l.mission, 'Starlink 1');
  assert.equal(l.text, null);
  assert.equal(l.use, null);
  assert.equal(slim(start({ pad: { id: 1, latitude: null, longitude: null } })), null);
  assert.equal(slim(start({ net: null })), null);
});

test('Raketen: je Startrampe der nächste Start, alte verschwinden', () => {
  const now = Date.parse('2026-12-24T08:00:00Z');
  const done = start({ name: 'A | alt', net: '2026-12-24T01:00:00Z', status: { abbrev: 'Success' } });
  const later = start({ net: '2026-12-29T10:00:00Z', mission: { name: 'Starlink 2' } });
  const other = start({ net: '2026-12-24T02:00:00Z', status: { abbrev: 'Success' }, pad: { id: 2, name: 'B', latitude: 1, longitude: 2, location: { name: 'X' } } });
  const old = start({ net: '2026-12-20T02:00:00Z', status: { abbrev: 'Success' }, pad: { id: 3, name: 'C', latitude: 1, longitude: 2, location: { name: 'X' } } });
  const p = byPad([later, start(), done, other, old], now);
  assert.equal(p.length, 2);
  const one = p.find((x) => x.id === 'pad-1');
  assert.equal(one.mission, 'Starlink 1');
  assert.equal(one.g, 'fixed');
  assert.deepEqual(one.more.map((m) => m.mission), ['Starlink 2']);
  assert.equal(p.find((x) => x.id === 'pad-2').g, 'done');
});

test('Polarlicht: Gitter lesen, Wert dazwischen, Kachel nur wo etwas ist', () => {
  const coordinates = [];
  for (let lon = 0; lon < 360; lon++) for (let lat = -90; lat <= 90; lat++) coordinates.push([lon, lat, lat === 70 ? 50 : 0]);
  const g = parse({ 'Observation Time': '2026-12-23T15:22:00Z', coordinates });
  assert.equal(g.time, '2026-12-23T15:22:00Z');
  assert.equal(chanceAt(g, 70, -20), 50);
  assert.equal(chanceAt(g, 69.5, 359.5), 25);
  assert.equal(chanceAt(g, 0, 0), 0);
  assert.equal(shade(1)[3], 0);
  assert.ok(shade(50)[3] > shade(10)[3]);
  assert.equal(shade(100)[3], 235);
  assert.ok(draw(g, 1, 0, 0, 32));
  assert.equal(draw(g, 1, 0, 1, 32), null);
  assert.equal(legend().colors.length, 24);
  assert.throws(() => parse({ 'Observation Time': '2026-12-23T15:22:00Z', coordinates: [] }));
});

test('Luftqualität: fehlende Werte stören nicht', () => {
  assert.deepEqual(cleanAir({ european_aqi: 31, pm2_5: 7, pm10: 9, uv_index: 0 }), { aqi: 31, pm25: 7, pm10: 9, uv: 0 });
  assert.equal(cleanAir({}), null);
  assert.equal(cleanAir(undefined), null);
  assert.deepEqual(cleanAir({ uv_index: 3 }), { aqi: null, pm25: null, pm10: null, uv: 3 });
});

test('Überschwemmungen: nur rot und gelb bleiben stehen', () => {
  const img = { w: 4, h: 1, px: Buffer.from([250, 30, 36, 255, 255, 255, 0, 255, 50, 210, 245, 255, 175, 175, 175, 255]) };
  const out = fixUp(img, 'flood').px;
  assert.deepEqual([out[3], out[7], out[11], out[15]], [255, 255, 0, 0]);
});

test('Warnungen: langsame Quelle hält die anderen nicht auf', async () => {
  const slow = new Promise((r) => setTimeout(r, 200, ['spaet']));
  assert.deepEqual(await whatIsReady([Promise.resolve(['a']), slow, Promise.reject(new Error('kaputt'))], 30), { list: ['a'], more: true });
  assert.deepEqual(await whatIsReady([Promise.resolve(['a']), slow, Promise.reject(new Error('kaputt'))], 2000), { list: ['a', 'spaet'], more: false });
});

test('live launch: times, steps and videos are read correctly', () => {
  assert.deepEqual(['-PT38M', 'P0D', 'PT2M29S', 'PT1H1M55S', 'P1DT2H', 'x', null].map(seconds), [-2280, 0, 149, 3715, 93600, null, null]);
  const line = [['PT8M21S', 'Stage 1 Landing'], ['-PT3S', 'Ignition'], ['P0D', 'Liftoff'], ['PT2M29S', 'Stage 2 Separation'], ['PT1H1M55S', 'Starlink Deployment'], ['PT1H2M', 'Payload Deployment Sequence Start']].map(([relative_time, abbrev]) => ({ relative_time, type: { abbrev } }));
  assert.deepEqual(steps(line), [{ s: 0, name: 'Liftoff' }, { s: 149, name: 'Stages separate' }, { s: 501, name: 'Booster lands' }, { s: 3715, name: 'Satellites released' }]);
  const v = (url, name, publisher) => ({ url, publisher, type: { name } });
  assert.deepEqual(videos([
    v('https://www.youtube.com/watch?v=aaaaaaaaaaa', 'Unofficial Re-stream', 'Copy'), v('https://www.youtube.com/watch?v=bbbbbbbbbbb', 'Unofficial Webcast', 'Reporter'),
    v('https://x.com/i/broadcasts/2dKrPqEaKJeVlP', 'Official Webcast', 'X'), v('https://example.com/watch?v=ccccccccccc', 'Official Webcast', 'Other'), v('https://x.com/i/broadcasts/a"onload', 'Official Webcast', 'X'),
  ]), [{ on: 'x', id: '2dKrPqEaKJeVlP', by: null, official: true }, { on: 'youtube', id: 'bbbbbbbbbbb', by: 'Reporter', official: false }]);
});

test('live launch: the window opens 15 minutes before and closes after the landing', () => {
  const at = Date.parse('2026-12-23T20:02:00Z'), min = 60e3;
  const l = (o = {}) => ({
    id: 'one', name: 'Falcon 9 | Starlink', net: new Date(at).toISOString(), net_precision: { name: 'Minute' }, status: { abbrev: 'Go' }, webcast_live: false, launch_service_provider: { name: 'SpaceX' },
    pad: { id: 16, name: 'SLC-4E', latitude: 34.6, longitude: -120.6, location: { name: 'Vandenberg' } }, vid_urls: [{ url: 'https://x.com/i/broadcasts/abc', type: { name: 'Official Webcast' }, publisher: 'X' }],
    timeline: [{ relative_time: 'P0D', type: { abbrev: 'Liftoff' } }, { relative_time: 'PT20M', type: { abbrev: 'Stage 1 Landing' } }],
    rocket: { launcher_stage: [{ launcher_flight_number: 10, landing: { attempt: true, success: null, landing_location: { name: 'Of Course I Still Love You' }, type: { name: 'Autonomous Spaceport Drone Ship' }, downrange_distance: 574 } }] }, ...o,
  });
  assert.equal(cast(l(), at - 16 * min), null);
  const c = cast(l(), at - 14 * min);
  assert.equal(c.moved, false);
  assert.equal(c.padKey, 'pad-16');
  assert.equal(c.videos[0].by, 'SpaceX');
  assert.deepEqual(c.landings, [{ ok: null, place: 'Of Course I Still Love You', ship: true, km: 574, flight: 10 }]);
  assert.ok(cast(l(), at + 24 * min));
  assert.equal(cast(l(), at + 26 * min), null);
  assert.ok(cast(l({ webcast_live: true }), at + 60 * min));
  assert.equal(cast(l({ vid_urls: [] }), at), null);
  assert.equal(cast(l({ net: new Date(at + 24 * 60 * min).toISOString() }), at).moved, true);
});

test('live launch: a whole launch needs fewer than 13 questions an hour', () => {
  const at = Date.parse('2026-12-23T20:02:00Z'), asked = [];
  let last = 0;
  for (let now = at - 20 * 60e3; now < at + 40 * 60e3; now += 60e3) if (!last || now - last >= askAgain(at, last, now, 501)) { last = now; asked.push((now - at) / 60e3); }
  assert.ok(asked.length <= 11, String(asked));
  assert.ok(asked.some((m) => m >= 1.5 && m <= 3) && asked.some((m) => m >= 10 && m <= 12), String(asked));
});
