import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { WebSocketServer } from 'ws';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ophan-'));
process.env.OPHAN_DATA = tmp;
process.env.OPHAN_SETTINGS = path.join(tmp, 'einstellungen.json');
process.env.OPHAN_PROGRAMS = path.join(tmp, 'Programme');
process.env.OPHAN_CAPTURES = path.join(tmp, 'Aufnahmen');
const wss = new WebSocketServer({ port: 0, host: '127.0.0.1' });
await new Promise((ok) => wss.once('listening', ok));
process.env.AISSTREAM_URL = `ws://127.0.0.1:${wss.address().port}`;
globalThis.window = {};
globalThis.document = {};

const util = await import('../server/util.js');
const { normalize } = await import('../server/sources/flights.js');
const { Sky, TILES } = await import('../server/sources/flights-sky.js');
const { parse } = await import('../server/sources/satellites.js');
const { mergeTrips, saneLine, tripFromLeg, joinSegs } = await import('../server/sources/trains.js');
const { parseNz, parse511, withoutDoubles } = await import('../server/sources/cameras.js');
const { atPlaces, parseRivers, parseVolcanoes } = await import('../server/sources/cameras-usa.js');
const { parseKeelung, parseTaiwan, roadName } = await import('../server/sources/cameras-taiwan.js');
const { Frames } = await import('../web/js/ui/mjpeg.js');
const programs = await import('../server/programs.js');
const { start } = await import('../server/server.js');
const ships = await import('../server/sources/ships.js');
const web = await import('../web/js/util.js');
const alerts = await import('../server/sources/alerts.js');
const i18n = await import('../web/js/i18n.js');
after(() => { util.settings.aisstreamKey = ''; ships.connect(); wss.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test('Flüge: Fuß und Knoten werden zu Metern', () => {
  const [a, b] = normalize({ now: 1000, ac: [{ hex: '~abc123', lat: 1, lon: 2, alt_baro: 10000, gs: 100, seen_pos: 5 }, { hex: 'def456', lat: 1, lon: 2, alt_baro: 'ground' }, { hex: 'ohne' }] });
  assert.equal(a.id, 'abc123');
  assert.equal(Math.round(a.alt), 3048);
  assert.equal(Math.round(a.gs), 51);
  assert.equal(a.t, 995_000);
  assert.equal(b.ground, true);
});

test('Satelliten: Gruppen, schöne Namen, keine doppelten ISS-Module', () => {
  const sat = (name, id) => `${name}\n1 ${id}U 98067A   26352.18960524\n2 ${id}  51.6\n`;
  const list = parse(sat('ISS (ZARYA)', '25544') + sat('ISS (UNITY)', '25575') + sat('ISS OBJECT YM', '60001') + sat('STARLINK-1', '44713') + sat('GPS BIIR-2', '24876') + sat('NOAA 19', '33591'));
  assert.deepEqual(list.map((s) => [s.name, s.g]), [['ISS', 'station'], ['ISS OBJECT YM', 'other'], ['STARLINK-1', 'starlink'], ['GPS BIIR-2', 'nav'], ['NOAA 19', 'earth']]);
});

test('Züge: Abschnitte einer Fahrt werden sortiert, Busse bleiben als Bus, GPS-Doppelte und Fußwege fliegen raus', () => {
  const seg = (id, mode, dep, name) => ({ trips: [{ tripId: id, routeShortName: name }], mode, polyline: '_p~iF~ps|U_ulL', from: { name: 'A' }, to: { name: 'B' }, departure: dep, arrival: dep, scheduledArrival: dep });
  const list = mergeTrips([seg('x_de-DELFI_1', 'REGIONAL_RAIL', '2026-01-01T11:00Z', 'RB45 (29427)'), seg('x_de-DELFI_1', 'REGIONAL_RAIL', '2026-01-01T10:00Z', 'RB45 (29427)'), seg('b', 'BUS', '2026-01-01T10:00Z', '7'), seg('x_us-Amtrak_2', 'LONG_DISTANCE', '2026-01-01T10:00Z', '2'), seg('w', 'WALK', '2026-01-01T10:00Z', '')]);
  assert.deepEqual(list.map((x) => `${x.name}:${x.g}`), ['RB45:regio', '7:bus']);
  assert.ok(list[0].segs[0].dep < list[0].segs[1].dep);
});

test('Züge: kaputte Streckenlinie (viel zu lang) wird zur geraden Linie Halt -> Halt', () => {
  const seg = (polyline, secs) => ({ polyline, from: { lat: 49.45, lon: 11.08 }, to: { lat: 49.454, lon: 11.08 }, departure: '2026-01-01T10:00:00Z', arrival: new Date(Date.parse('2026-01-01T10:00:00Z') + secs * 1000).toISOString() });
  const ok = '_ofmH_gkcAo@?';
  assert.equal(saneLine(seg(ok, 120), 'city'), ok);
  const loop = '_ofmH_gkcA_|D?~{D?_|D?';
  const fixed = saneLine(seg(loop, 120), 'city');
  assert.notEqual(fixed, loop);
  assert.equal(saneLine(seg(fixed, 120), 'city'), fixed);
});

test('Züge: Fahrt aus dem Routenplaner wird zu Abschnitten Halt -> Halt', () => {
  const st = (name, lat, arr, dep) => ({ name, lat, lon: 11, arrival: arr, departure: dep, scheduledArrival: arr });
  const trip = tripFromLeg({
    mode: 'REGIONAL_RAIL', tripId: 't1', routeShortName: 'RE19', realTime: true, startTime: '2026-01-01T10:00:00Z', endTime: '2026-01-01T10:20:00Z', scheduledEndTime: '2026-01-01T10:20:00Z',
    from: st('A', 49.4, null, '2026-01-01T10:00:00Z'), to: st('C', 49.6, '2026-01-01T10:20:00Z', null), intermediateStops: [st('B', 49.5, '2026-01-01T10:09:00Z', '2026-01-01T10:10:00Z')],
    legGeometry: { points: '_c|q}A_ihbT_ia@?_ia@?_ia@?_ia@?', precision: 6 },
  });
  assert.equal(trip.name, 'RE19');
  assert.deepEqual(trip.segs.map((x) => [x.from, x.to]), [['A', 'B'], ['B', 'C']]);
  assert.equal(trip.segs[1].dep, Date.parse('2026-01-01T10:10:00Z'));
  assert.equal(tripFromLeg({ mode: 'WALK', tripId: 'x' }), null);
  assert.equal(tripFromLeg({ mode: 'BUS', tripId: 'b', from: st('A', 49.4, null, '2026-01-01T10:00:00Z'), to: st('B', 49.5, '2026-01-01T10:09:00Z', null) }).g, 'bus');
});

test('Züge: Abschnitte werden nahtlos, Abschnitte ohne Fahrzeit angehängt', () => {
  const t0 = Date.parse('2026-01-01T10:00:00Z');
  const segs = joinSegs([
    { from: 'A', to: 'B', dep: t0, arr: t0 + 60e3, line: '_ofmH_gkcA_I?' },
    { from: 'B', to: 'C', dep: t0 + 90e3, arr: t0 + 90e3, line: 'w{fmH_gkcA_I?' },
    { from: 'C', to: 'D', dep: t0 + 90e3, arr: t0 + 150e3, line: 'ohgmH_gkcA_I?' },
  ]);
  assert.deepEqual(segs.map((x) => [x.from, x.to]), [['A', 'B'], ['B', 'D']]);
  assert.equal(segs[1].dep, t0 + 90e3);
  const dec = (str) => { const o = []; let i = 0, a = 0, b = 0; const n = () => { let c, sh = 0, v = 0; do { c = str.charCodeAt(i++) - 63; v += (c & 31) * 2 ** sh; sh += 5; } while (c >= 32); return v % 2 ? -(v + 1) / 2 : v / 2; }; while (i < str.length) { a += n(); b += n(); o.push([a / 1e5, b / 1e5]); } return o; };
  assert.deepEqual(dec(segs[1].line)[0], dec(segs[0].line).at(-1));
});

test('Seeweg: Träger nicht durch Panama, über die Datumsgrenze, nie über Land in Europa', async () => {
  const { route } = await import('../server/sources/sea.js');
  const big = await route({ from: [32.7157, -117.1611], to: [24.5, 58.5], draft: 12, beam: 77, probe: false });
  assert.ok(big.ok && big.km < 23000, `San Diego -> Oman ${big.km} km`);
  assert.ok(!big.passages.includes('Panama Canal'));
  const small = await route({ from: [40.6, -74.0], to: [32.7, -117.2], draft: 10, beam: 30, probe: false });
  assert.ok(small.passages.includes('Panama Canal'), JSON.stringify(small.passages));
  const deep = await route({ from: [36.95, -76.33], to: [26.2, 51.5], draft: 22, probe: false });
  assert.ok(!deep.passages.includes('Suez Canal') && deep.passages.includes('Cape of Good Hope'), JSON.stringify(deep.passages));
});

test('Bahnen: als Straßenbahn gemeldete Busse und U-Bahnen werden richtig gekennzeichnet', async () => {
  const { fixModes } = await import('../server/sources/trains.js');
  const t = (name, color, desc, area = '09564') => ({ name, mode: 'TRAM', hint: { color, desc: new Set(desc), area } });
  const out = fixModes([t('4', true, ['Straßenbahn']), t('36', false, []), t('55', false, ['Bus']), t('U2', true, ['U-Bahn']), t('M10', false, [], '11000'), t('7', false, ['Bus', 'Tram'], '05315')]);
  assert.deepEqual(out.map((x) => `${x.name}:${x.mode}:${x.g}`), ['4:TRAM:tram', '36:BUS:bus', '55:BUS:bus', 'U2:SUBWAY:subway', 'M10:TRAM:tram', '7:TRAM:tram']);
  assert.ok(out.every((x) => !('hint' in x)));
});

test('Kameras 511: neues und altes Format, ohne Bild fällt raus', () => {
  const v2 = parse511([{ Id: 7, Location: 'Hwy 401 at Yonge', Roadway: '401', Latitude: 43.7, Longitude: -79.4, Views: [{ Url: 'https://511on.ca/map/Cctv/7', Description: 'East', Status: 'Enabled' }, { Url: 'https://511on.ca/x', Status: 'Disabled' }] }], 'ontario', 'Ontario, Canada', 'Ontario 511');
  assert.equal(v2[0].id, 'ontario-7');
  assert.equal(v2[0].images.length, 1);
  assert.equal(v2[0].place, '401, Ontario, Canada');
  const v1 = parse511([{ ID: 'a', Name: 'I-87', Latitude: '42.1', Longitude: '-73.9', Url: 'https://511ny.org/map/Cctv/a', VideoUrl: 'https://s.511ny.org/a/playlist.m3u8' }], 'newyork', 'New York', 'New York 511');
  assert.equal(v1[0].lat, 42.1);
  assert.equal(v1[0].stream, 'https://s.511ny.org/a/playlist.m3u8');
  assert.equal(parse511({ error: 'x' }, 'g', '', '').length, 0);
});

test('Kameras Neuseeland: Position der Kamera, nicht die der Strecke', () => {
  const [c] = parseNz('<camera><id>7</id><journey><latitude>-1</latitude></journey><imageUrl>/camera/7.jpg</imageUrl><latitude>-43.5</latitude><longitude>172.6</longitude><name>A &amp; B</name><offline>false</offline></camera>');
  assert.deepEqual([c.lat, c.lon, c.name, c.images[0].url], [-43.5, 172.6, 'A & B', 'https://trafficnz.info/camera/7.jpg']);
});

test('Kameras USA: Blickrichtungen an einem Ort, nichts doppelt, nichts Veraltetes', () => {
  const rows = [['a', 'N', 'n.jpg'], ['a', 'E', 'e.jpg'], ['a', 'E', 'e.jpg'], ['b', 'W', 'w.jpg', 42], ['b', 'W', 'x.jpg', 43]];
  const list = atPlaces('illinois', rows, ([id, d, f, lat = 41]) => ({ id, name: `I-90 ${id}`, lat, lon: -87, url: `https://x.test/${f}`, label: d === 'N' ? 'North' : d === 'E' ? 'East' : 'West', rest: { place: 'Illinois' } }));
  assert.deepEqual(list.map((c) => [c.id, c.images.map((i) => i.label), c.facing]), [['illinois-a', ['North', 'East'], undefined], ['illinois-b', ['West'], 270]]);
  const now = Date.parse('2026-12-20T12:00:00Z'), river = { camId: 'IL_X', camName: 'X', lat: '39.7', lng: '-89.7', stateAbrv: 'IL', newestImageDT: '2026-12-20T11:00:00Z', smallDir: 'https://usgs.test/720/IL_X/' };
  const r = parseRivers([river, { ...river, hideCam: true }, { ...river, newestImageDT: '2026-11-01T00:00:00Z' }], now);
  assert.deepEqual([r[0].place, r[0].images[0].url, r[1], r[2]], ['Illinois, USA', 'https://usgs.test/720/IL_X/IL_X_newest.jpg', null, null]);
  const v = { webcamCode: 'k', webcamName: 'K', latitude: 19.4, longitude: -155.3, vName: 'Kilauea', lastImageTimestamp: now / 1000 - 60, currentImageUrl: 'https://usgs.test/k.jpg' };
  assert.deepEqual(parseVolcanoes([v, { ...v, lastImageTimestamp: 1 }], now).map((c) => c?.place ?? null), ['Kilauea, USA', null]);
  const at = (g, url) => ({ g, images: [{ url }] });
  assert.equal(withoutDoubles([at('seattle', 'u1'), at('wsdot', 'u1'), at('wsdot', 'u2')]).length, 2);
});

test('Kameras Taiwan: Liste, Namen und Streams', () => {
  assert.deepEqual(['台62線', '台9丁線', '國道1號', '172', '中山路'].map((n) => roadName(n, '9K+020')), ['Highway 62, km 9.0', 'Highway 9D, km 9.0', 'Freeway 1, km 9.0', 'County road 172, km 9.0', '中山路, km 9.0']);
  const one = (id, url) => `<CCTV><CCTVID>${id}</CCTVID><VideoStreamURL>${url}</VideoStreamURL><PositionLon>121.7</PositionLon><PositionLat>25.1</PositionLat><RoadName>台62線</RoadName><LocationMile>+0</LocationMile></CCTV>`;
  const l = parseTaiwan(`<CCTVs>${one('a', 'https://x.test/a')}${one('a', 'https://x.test/a')}${one('b', 'http://x.test/b')}</CCTVs>`);
  assert.deepEqual(l.map((c) => c && [c.id, c.name, c.lat, c.feed]), [['taiwan-a', 'Highway 62', 25.1, 'mjpeg'], null, null]);
  assert.equal(parseKeelung('\uFEFFCCTVID,VideoStreamURL,PositionLon,PositionLat,SurveillanceDescription,RoadName\r\nT1,https://x.test/1,121.7,25.1,Hafen,Weg')[0].name, 'Hafen');
});

test('Flüge weltweit: volle Gebiete zuerst, Änderungen und gelandete Flugzeuge', () => {
  const now = 1e12, s = new Sky([[50, 10, 5], [40, -74, 900], [0, 0, 0]]), f = (id, lat, lon, t = now, src = 'adsb.fi') => ({ id, lat, lon, t, src });
  assert.equal(s.next(now).lon, -74);
  s.area(s.tiles[1], [f('a', 40, -74), f('b', 41, -75)], now);
  assert.equal(s.next(now).lat, 50);
  s.missed(s.tiles[0], now); s.area(s.tiles[2], [], now);
  assert.equal(s.filling, false);
  assert.equal(s.next(now), null);
  s.take([f('os', 40, -73, now, 'OpenSky'), f('alt', 1, 1, now - 21 * 60e3)], now + 1);
  assert.deepEqual(s.since(0, now + 2).list.map((x) => x.id), ['a', 'b', 'os']);
  const later = now + 120e3;
  assert.equal(s.next(later).lat, 50);
  s.area(s.tiles[1], [f('a', 40.1, -74, later)], later);
  const d = s.since(now + 2, later);
  assert.deepEqual([d.list.map((x) => x.id), d.gone], [['a'], ['b']]);
  const copy = new Sky([[50, 10, 5], [40, -74, 900], [0, 0, 0]]);
  copy.unpack(JSON.parse(JSON.stringify(s.pack())), later);
  assert.equal(copy.planes.size, 2);
  assert.equal(s.since(0, later + 30 * 60e3).list.length, 0);
  assert.ok(TILES.length > 100 && TILES.every(([a, b, n]) => Math.abs(a) < 80 && Math.abs(b) <= 180 && n >= 0));
});

test('Bilderstrom: zerteilte Bilder werden wieder ganz, Rest bleibt liegen', () => {
  const jpg = (n) => [0xff, 0xd8, 0xff, n, 0xff, 0x00, n, 0xff, 0xd9], text = [...Buffer.from('--x\r\nContent-Type: image/jpeg\r\n\r\n')];
  const all = Uint8Array.from([1, 2, 3].flatMap((n) => [...text, ...jpg(n)]).concat(text, 0xff, 0xd8, 0xff));
  for (const size of [1, 2, 3, 7, 50, 1000]) {
    const f = new Frames(), out = [];
    for (let i = 0; i < all.length; i += size) out.push(...f.push(all.slice(i, i + size)));
    assert.deepEqual(out.map((x) => [...x]), [1, 2, 3].map(jpg), `Stücke zu ${size}`);
  }
});

test('Geometrie: Strecke, Richtung und gepackte Linien', () => {
  const [lat, lon] = web.advance(50, 8, 90, 100_000);
  assert.ok(Math.abs(web.distance(50, 8, lat, lon) - 100_000) < 1);
  assert.ok(Math.abs(web.bearing(0, 0, 10, 0)) < 1e-9);
  assert.deepEqual(web.decodeLine('_p~iF~ps|U_ulLnnqC_mqNvxq`@').map((v) => +v.toFixed(5)), [38.5, -120.2, 40.7, -120.95, 43.252, -126.453]);
});

test('Zwischenspeicher: letzter guter Stand bleibt, wenn die Quelle ausfällt', async () => {
  let n = 0;
  const load = async () => { if (n++) throw new Error('kaputt'); return 'gut'; };
  assert.equal((await util.cached('t', 0, load)).value, 'gut');
  const e = await util.cached('t', 0, load);
  assert.equal(e.value, 'gut');
  assert.equal(e.error.message, 'kaputt');
  await util.cached('t', 0, load);
  assert.equal(n, 2);
  await assert.rejects(util.cached('t2', 0, async () => { throw new Error('nie da'); }), /nie da/);
});

test('Schiffe weltweit: Anmeldung, Position und Stammdaten über aisstream', async () => {
  const hello = new Promise((ok) => wss.once('connection', (s) => s.once('message', (raw) => {
    const MetaData = { MMSI: 211000001, ShipName: 'TESTSCHIFF   ' };
    s.send(JSON.stringify({ MessageType: 'PositionReport', MetaData, Message: { PositionReport: { Latitude: 54, Longitude: 8, Sog: 12.5, Cog: 90, TrueHeading: 511, NavigationalStatus: 0 } } }));
    s.send(JSON.stringify({ MessageType: 'ShipStaticData', MetaData, Message: { ShipStaticData: { Type: 70, Destination: 'HAMBURG ', Dimension: { A: 100, B: 50, C: 10, D: 12 } } } }));
    ok(JSON.parse(raw));
  })));
  globalThis.fetch = async () => { throw new Error('offline'); };
  util.saveSettings({ aisstreamKey: 'test' });
  ships.connect();
  const sub = await hello;
  assert.equal(sub.APIKey, 'test');
  assert.deepEqual(sub.BoundingBoxes, [[[-90, -180], [90, 180]]]);
  let s;
  for (let i = 0; i < 100 && !s?.type; i++) { await new Promise((r) => setTimeout(r, 20)); s = (await ships.ships().catch(() => null))?.list[0]; }
  assert.equal(s.name, 'TESTSCHIFF');
  assert.equal(s.hdg, 90);
  assert.equal(s.len, 150);
  assert.equal(s.dest, 'HAMBURG');
});

test('Programme: anlegen, erkennen, starten, eigene Adresse, Schutz', async (t) => {
  const opened = [], outside = path.join(tmp, 'Mein Tool.exe');
  fs.writeFileSync(outside, '');
  let file = outside;
  const { server, port } = await start(0, { open: async (x) => { opened.push(x); return ''; }, pick: async () => file });
  t.after(() => server.close());
  const base = `http://127.0.0.1:${port}`;
  const call = (p, { host = `127.0.0.1:${port}`, origin = base, body } = {}) => new Promise((ok, no) => {
    const r = http.request({ port, host: '127.0.0.1', path: p, method: body ? 'POST' : 'GET', headers: { host, ...(body && { origin }) } }, (res) => {
      let s = ''; res.on('data', (d) => { s += d; }); res.on('end', () => ok({ code: res.statusCode, text: s, json: () => JSON.parse(s) }));
    });
    r.on('error', no); r.end(body && JSON.stringify(body));
  });
  const list = async () => (await call('/api/programs')).json().list;

  assert.deepEqual(await list(), []);
  assert.equal((await call('/api/programs/new', { body: { name: 'Über "mich"' } })).code, 200);
  const neu = (await list()).find((p) => p.name === 'Über "mich"');
  assert.equal(neu.id, 'ueber-mich');
  assert.match((await call(neu.script)).text, /name: "Über \\"mich\\""/);

  await call('/api/programs/add', { body: {} });
  await call('/api/programs/start', { body: { id: 'mein-tool' } });
  assert.deepEqual(opened, [outside]);

  const site = path.join(tmp, 'seite'); fs.mkdirSync(site); fs.writeFileSync(path.join(site, 'spiel.html'), 'HALLO');
  file = path.join(site, 'spiel.html');
  await call('/api/programs/add', { body: {} });
  const view = (await list()).find((p) => p.id === 'spiel').view;
  assert.equal(view, `http://spiel.localhost:${port}/spiel.html`);
  const host = `spiel.localhost:${port}`;
  assert.equal((await call('/spiel.html', { host })).text, 'HALLO');
  assert.equal((await call('/%2e%2e%2feinstellungen.json', { host })).code, 403);
  assert.equal((await call('/api/status', { host })).code, 404);

  assert.equal((await call('/api/programs/start', { origin: `http://${host}`, body: { id: 'mein-tool' } })).code, 403);
  assert.equal((await call('/api/programs/start', { host: 'boese.de', body: { id: 'mein-tool' } })).code, 403);
  assert.equal(opened.length, 1);
  for (const url of ['http://127.0.0.1/geheim', 'http://[::1]/', 'http://192.168.2.1/', 'http://speedport.ip.box/', 'http://router/', 'file:///C:/x']) {
    assert.equal((await call('/api/programs/fetch', { body: { id: 'ueber-mich', url } })).code, 400, url);
  }
  assert.equal(programs.isLocal('example.com'), false);
  assert.equal((await call('/api/programs/write', { body: { id: 'ueber-mich', file: 'daten/a.txt', text: 'hallo' } })).code, 200);
  assert.equal((await call('/api/programs/read', { body: { id: 'ueber-mich', file: 'daten/a.txt' } })).json().text, 'hallo');
  assert.ok((await call('/api/programs/files', { body: { id: 'ueber-mich' } })).json().list.includes('daten/a.txt'));
  for (const file of ['../x.txt', 'C:/x.txt', '', '.']) assert.equal((await call('/api/programs/write', { body: { id: 'ueber-mich', file, text: 'x' } })).code, 400, file);
  assert.match(fs.readFileSync(path.join(programs.DIR, 'ADD-ON-GUIDE.md'), 'utf8'), /ophan\.cameras/);
  assert.match(fs.readFileSync(path.join(programs.DIR, 'CLAUDE.md'), 'utf8'), /ADD-ON-GUIDE/);

  const neuDir = path.join(programs.DIR, 'Kaputt'); fs.mkdirSync(neuDir);
  fs.writeFileSync(path.join(neuDir, 'programm.json'), '{ kaputt');
  assert.match((await list()).find((p) => p.id === 'kaputt').error, /broken/);
});

test('Live-Stream-Playlist zeigt danach auf den eigenen Server', async () => {
  const { rewritePlaylist } = await import('../server/vision.js');
  const out = rewritePlaylist('#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI="key.bin"\nchunklist_w1.m3u8\n\nhttps://cdn.example/seg1.ts', new URL('https://wzmedia.dot.ca.gov/D7/cam.stream/playlist.m3u8'));
  const lines = out.split('\n');
  assert.equal(lines[0], '#EXTM3U');
  assert.match(lines[1], /URI="\/api\/vision\/frame\?url=https%3A%2F%2Fwzmedia\.dot\.ca\.gov%2FD7%2Fcam\.stream%2Fkey\.bin"/);
  assert.equal(lines[2], `/api/vision/frame?url=${encodeURIComponent('https://wzmedia.dot.ca.gov/D7/cam.stream/chunklist_w1.m3u8')}`);
  assert.equal(lines[3], '');
  assert.equal(lines[4], `/api/vision/frame?url=${encodeURIComponent('https://cdn.example/seg1.ts')}`);
});

test('Meldungen: Notfall-Codes, Erdbeben ab 5 und Katastrophen werden einheitlich', () => {
  const sq = alerts.squawkAlerts([
    { hex: '~3c6444', flight: 'DLH4AB  ', r: 'D-AIBC', desc: 'AIRBUS A-320', squawk: '7700', alt_baro: 10000, lat: 50, lon: 8 },
    { hex: 'abc123', squawk: '7600', alt_baro: 'ground', lat: 1, lon: 2 },
    { hex: 'ffffff', squawk: '1000', lat: 1, lon: 2 },
    { hex: 'eeeeee', squawk: '7500' },
  ], 1000);
  assert.equal(sq.length, 2);
  assert.deepEqual([sq[0].title, sq[0].level, sq[0].alt, sq[0].ref], ['DLH4AB', 'red', 3048, { layer: 'flights', id: '3c6444' }]);
  assert.deepEqual([sq[1].title, sq[1].level, sq[1].alt], ['ABC123', 'orange', 0]);
  assert.equal(alerts.squawkAlerts([{ hex: '~3c6444', squawk: '7700', lat: 50, lon: 8 }], 9999)[0].t, 1000, 'Zeit bleibt die vom ersten Sehen');

  const eq = alerts.quakeAlerts({ features: [
    { id: 'us1', properties: { mag: 7.1, place: 'East of Hokkaido', time: 5, tsunami: 1, url: 'u' }, geometry: { coordinates: [145, 42, 80.4] } },
    { id: 'us2', properties: { mag: 4.8, place: 'x', time: 6 }, geometry: { coordinates: [0, 0, 10] } },
    { id: 'us3', properties: { mag: 6.1, place: 'y', time: 7 }, geometry: { coordinates: [0, 0, 10] } },
  ] });
  assert.deepEqual(eq.map((a) => [a.id, a.level, a.depth, a.tsunami]), [['eq-us1', 'red', 80, true], ['eq-us3', 'orange', 10, false]]);

  const now = Date.parse('2026-12-18T12:00:00Z');
  const gd = alerts.disasterAlerts({ features: [
    { geometry: { coordinates: [120, 15] }, properties: { eventtype: 'TC', eventid: 1, name: 'Tropical Cyclone  NOKAEN-25', alertlevel: 'Red', fromdate: '2026-12-15T00:00:00', todate: '2026-12-18T06:00:00', country: 'Philippines', url: { report: 'r' } } },
    { geometry: { coordinates: [0, 0] }, properties: { eventtype: 'FL', eventid: 2, alertlevel: 'Orange', fromdate: '2026-11-01T00:00:00', todate: '2026-11-10T00:00:00' } },
    { geometry: { coordinates: [0, 0] }, properties: { eventtype: 'DR', eventid: 3, alertlevel: 'Red', fromdate: '2026-12-01T00:00:00', todate: '2026-12-18T00:00:00' } },
  ] }, now);
  assert.equal(gd.length, 1);
  assert.deepEqual([gd[0].kind, gd[0].level, gd[0].name, gd[0].t, gd[0].lat], ['storm', 'red', 'Tropical Cyclone NOKAEN-25', Date.parse('2026-12-15T00:00:00Z'), 15]);
});

test('Sprache: Englisch ist Standard, Platzhalter werden eingesetzt', () => {
  assert.equal(i18n.lang, 'en');
  assert.equal(i18n.t('Flights'), 'Flights');
  assert.equal(i18n.t('Open {name}', { name: 'OpenSky' }), 'Open OpenSky');
});

test('Sprache: jeder Text mit Platzhalter hat sie auch auf Deutsch', () => {
  const src = fs.readFileSync(new URL('../web/js/i18n.js', import.meta.url), 'utf8');
  const pairs = [...src.matchAll(/^ {2}("(?:[^"\\]|\\.)*"): ("(?:[^"\\]|\\.)*"),?$/gm)].map((m) => [JSON.parse(m[1]), JSON.parse(m[2])]);
  assert.ok(pairs.length > 200);
  const vars = (s) => (s.match(/\{\w+\}/g) ?? []).sort().join();
  for (const [en, de] of pairs) assert.equal(vars(de), vars(en), en);
  assert.equal(new Set(pairs.map(([en]) => en)).size, pairs.length, 'kein Text doppelt');
});

test('Oberfläche: alle Skripte sind gültiges JavaScript', async () => {
  const { execFileSync } = await import('node:child_process');
  const fs = await import('node:fs'), path = await import('node:path');
  const files = fs.readdirSync('web/js', { recursive: true }).filter((f) => f.endsWith('.js')).map((f) => path.join('web/js', f));
  assert.ok(files.length > 20);
  for (const f of files) execFileSync(process.execPath, ['--check', f], { stdio: 'pipe' });
});

test('Flugzeug-Datenbank: Hersteller und Modell aus der Beschreibung, Suche nach Transponder', async () => {
  const { splitDesc, parseDb, lookup, parseAirlines } = await import('../server/sources/aircraftdb.js');
  assert.deepEqual(splitDesc('BOEING 737-800'), { maker: 'Boeing', model: 'Boeing 737-800' });
  assert.equal(splitDesc('PILATUS PC-12').maker, 'Pilatus');
  assert.equal(splitDesc('A320').maker, '');
  const d = parseDb(['3C60D6;D-ABCD;B738;00;BOEING 737-800', '4B1805;HB-FXA;PC12;00;PILATUS PC-12', '3C0001;D-EFGH;B738;00;BOEING 737-8K5', 'kaputt'].join('\n'));
  assert.equal(lookup(d, '3c60d6').model, 'Boeing 737-800');
  assert.equal(lookup(d, '3C0001').model, 'Boeing 737-8K5');
  assert.equal(lookup(d, '4B1805').code, 'PC12');
  assert.equal(lookup(d, 'ABCDEF'), null);
  const m = parseDb(['3E8001;;EUFI;10;EUROFIGHTER 2000', '3E8002;;;10;', '3C60D6;D-ABCD;B738;00;BOEING 737-800', '3C60D7;D-ABCE;B738;0010;'].join('\n')).mil;
  assert.deepEqual([...m], [0x3E8001, 0x3E8002]);
  const al = parseAirlines('3,"Lufthansa",\\N,"LH","DLH","LUFTHANSA","Germany","Y"\n4,"Alt",\\N,"","DLH","","Germany","N"\n5,"Ohne Code",\\N,"","\\N","","X","Y"');
  assert.deepEqual(al.DLH, ['Lufthansa', 'Germany']);
  assert.equal(Object.keys(al).length, 1);
});

test('Satelliten: SATCAT nur aktive Nutzlasten, Bahn aus der Umlaufzeit', async () => {
  const { parseSatcat, orbitClass } = await import('../server/sources/satinfo.js');
  const csv = 'OBJECT_NAME,OBJECT_ID,NORAD_CAT_ID,OBJECT_TYPE,OPS_STATUS_CODE,OWNER,LAUNCH_DATE,DECAY_DATE\n'
    + 'ISS (ZARYA),1998-067A,25544,PAY,+,ISS,1998-11-20,\n"SAT, MIT KOMMA",2000-001A,26000,PAY,+,US,2000-01-01,\nALT,1990-001A,20000,PAY,D,CIS,1990-01-01,1995-01-01\nROCKET,2000-001B,26001,R/B,,US,2000-01-01,';
  assert.deepEqual(parseSatcat(csv), { 25544: 'ISS', 26000: 'US' });
  assert.equal(orbitClass('2 25544  51.6416 247.4627 0006703 130.5360 325.0288 15.72125391563537'), 'LEO');
  assert.equal(orbitClass('2 41866   0.0170 268.2620 0000873 304.3990  60.2550  1.00271072 29581'), 'GEO');
});

test('Unwetter: Arten, Stärken und Umrisse aus NWS, SPC, GDACS, DWD und FAA', async () => {
  const s = await import('../server/sources/severe.js');
  assert.equal(s.kindOf('Tornado Warning'), 'tornado');
  assert.equal(s.kindOf('Winter Storm Warning'), 'winter');
  assert.equal(s.kindOf('Amtliche UNWETTERWARNUNG vor ORKANBÖEN'), 'wind');
  assert.equal(s.kindOf('Special Statement'), 'other');
  const ring = [[-97, 35], [-96, 35], [-96, 36], [-97, 35]];
  const nws = s.nwsAlerts({ features: [
    { id: 'https://api.weather.gov/alerts/urn1', geometry: { type: 'Polygon', coordinates: [ring] }, properties: { id: 'urn1', event: 'Tornado Warning', severity: 'Extreme', areaDesc: 'Oklahoma County', onset: '2026-12-19T10:00:00Z', ends: '2026-12-19T11:00:00Z' } },
    { id: 'https://api.weather.gov/alerts/urn2', geometry: null, properties: { id: 'urn2', event: 'Flood Watch', severity: 'Moderate', affectedZones: ['z1'] } },
    { id: 'https://api.weather.gov/alerts/urn3', geometry: null, properties: { id: 'urn3', event: 'Wind Advisory', severity: 'Minor', affectedZones: ['unbekannt'] } },
  ] }, { z1: [[-90, 30, -89, 30, -89, 31, -90, 30]] });
  assert.deepEqual(nws.map((x) => `${x.g}:${x.sev}`), ['tornado:Extreme', 'flood:Moderate']);
  assert.ok(nws[0].lat > 35 && nws[0].lat < 36 && nws[0].poly[0].length === 8);
  const spc = s.spcTornadoes('Time,F_Scale,Location,County,State,Lat,Lon,Comments\n2115,EF3,5 N Moore,Cleveland,OK,35.40,-97.49,"Large tornado"\n2200,UNK,Elk City,Beckham,OK,35.41,-99.40,Brief\n', 'today');
  assert.deepEqual(spc.map((x) => x.sev), ['Extreme', 'Severe']);
  assert.equal(spc[1].title, 'Tornado reported');
  const reports = 'Time,F_Scale,Location,County,State,Lat,Lon,Comments\n2115,UNK,A,B,OK,35,-97,x\n0300,UNK,A,B,OK,35,-97,x\n';
  const when = (day, at) => s.spcTornadoes(reports, day, Date.parse(at)).map((x) => new Date(x.from).toISOString().slice(0, 16));
  assert.deepEqual(when('today', '2026-12-25T04:00:00Z'), ['2026-12-24T21:15', '2026-12-25T03:00']);
  assert.deepEqual(when('yesterday', '2026-12-25T13:00:00Z'), ['2026-12-24T21:15', '2026-12-25T03:00']);
  const now = Date.parse('2026-12-19T12:00:00Z');
  const gd = s.gdacsEvents({ features: [
    { geometry: { coordinates: [120, 15] }, properties: { eventtype: 'TC', eventid: 1, alertlevel: 'Red', name: 'Tropical Cyclone ABC-26', country: 'Philippines', fromdate: '2026-12-17T00:00:00', todate: '2026-12-19T06:00:00' } },
    { geometry: { coordinates: [10, 10] }, properties: { eventtype: 'FL', eventid: 2, alertlevel: 'Orange', name: 'Nigeria', fromdate: '2026-12-01T00:00:00', todate: '2026-12-10T00:00:00' } },
    { geometry: { coordinates: [30, 0] }, properties: { eventtype: 'DR', eventid: 3, alertlevel: 'Orange', name: 'Kenya', fromdate: '2026-10-01T00:00:00', todate: '2026-12-12T00:00:00' } },
    { geometry: { coordinates: [0, 0] }, properties: { eventtype: 'EQ', eventid: 4, alertlevel: 'Red', name: 'Beben', fromdate: '2026-12-19T00:00:00', todate: '2026-12-19T00:00:00' } },
  ] }, now);
  assert.deepEqual(gd.map((x) => `${x.g}:${x.sev}:${x.title}`), ['tropical:Extreme:Tropical Cyclone ABC-26', 'drought:Severe:Drought Kenya']);
  const dwd = s.dwdWarnings({ features: [{ id: 'w1', geometry: { type: 'MultiPolygon', coordinates: [[[[11, 49], [12, 49], [12, 50], [11, 49]]]] }, properties: { IDENTIFIER: 'x.123.0', EC_GROUP: 'WIND;GUST', SEVERITY: 'Severe', HEADLINE: 'Amtliche UNWETTERWARNUNG vor ORKANBÖEN', ONSET: '2026-12-19T10:00:00Z', EXPIRES: '2026-12-19T20:00:00Z' } }] });
  assert.equal(dwd[0].g, 'wind');
  assert.equal(dwd[0].title, 'ORKANBÖEN');
  const tfr = s.tfrAreas([{ notam_id: '6/1234', type: 'SPACE OPERATIONS', description: 'Cape Canaveral', facility: 'ZJX', creation_date: '2026-12-18' }],
    { features: [{ id: 'a', properties: { NOTAM_KEY: '6/1234-1-FDC-F', TITLE: 'Launch' }, geometry: { type: 'Polygon', coordinates: [[[-81, 28], [-80, 28], [-80, 29], [-81, 28]]] } },
      { id: 'b', properties: { NOTAM_KEY: '6/9999-1-FDC-F' }, geometry: { type: 'Polygon', coordinates: [[[-81, 28], [-80, 28], [-80, 29], [-81, 28]]] } }] });
  assert.equal(tfr.length, 1);
  assert.equal(tfr[0].g, 'airspace');
  assert.equal(tfr[0].sev, 'Severe');
});

test('Nachrichten: YouTube-Feed lesen und Berichte nach Thema finden', async () => {
  const { parseFeed, match, CHANNELS } = await import('../server/sources/news.js');
  assert.ok(CHANNELS.length >= 30 && CHANNELS.every((c) => /^UC[\w-]{22}$/.test(c.id)));
  const v = parseFeed('<feed><entry><yt:videoId>abc</yt:videoId><title>Tornado hits Oklahoma &amp; Kansas</title><published>2026-12-19T10:00:00+00:00</published></entry><entry><yt:videoId>def</yt:videoId><title>Markets today</title><published>2026-12-18T10:00:00+00:00</published></entry></feed>');
  assert.equal(v.length, 2);
  assert.equal(v[0].title, 'Tornado hits Oklahoma & Kansas');
  assert.deepEqual(match(v, 'tornado oklahoma').map((x) => x.video), ['abc']);
  assert.deepEqual(match(v, 'Tornado in Texas').map((x) => x.video), ['abc']);
  assert.deepEqual(match(v, 'Wahl'), []);
});

test('Einstellungen: Schlüssel landen verschlüsselt in der Datei (Windows-Verschlüsselung, hier nachgebaut)', async () => {
  const util = await import('../server/util.js');
  const fake = {
    encryptStringAsync: async (x) => Buffer.from([...x].reverse().join('')),
    decryptStringAsync: async (b) => ({ result: [...b.toString()].reverse().join('') }),
  };
  util.saveSettings({ nvidiaKey: 'nv-geheim', keys: { windy: 'windy-geheim' } });
  await util.settingsSaved();
  await util.useVault(fake);
  await util.settingsSaved();
  const file = fs.readFileSync(process.env.OPHAN_SETTINGS, 'utf8');
  assert.ok(!file.includes('nv-geheim') && !file.includes('windy-geheim'));
  assert.match(JSON.parse(file).keys.windy, /^dpapi:/);
  assert.equal(util.settings.keys.windy, 'windy-geheim');
  util.saveSettings({ keys: { windy: 'neu-geheim' } });
  await util.settingsSaved();
  assert.ok(!fs.readFileSync(process.env.OPHAN_SETTINGS, 'utf8').includes('neu-geheim'));
  util.settings.keys = { ...JSON.parse(fs.readFileSync(process.env.OPHAN_SETTINGS, 'utf8')).keys };
  assert.match(util.settings.keys.windy, /^dpapi:/);
  await util.useVault(fake);
  assert.equal(util.settings.keys.windy, 'neu-geheim');
});

test('Add-ons: changes are undone, also when two replace the same function', async () => {
  const { changeTools } = await import('../web/js/addon-change.js');
  const a = [], b = [];
  class Thing { constructor() { this.n = 2; } get(x) { return x * this.n; } }
  const thing = new Thing();
  changeTools(a).replace(thing, 'get', (old) => (x) => old(x) + 1);
  assert.equal(thing.get(3), 7);
  changeTools(b).replace(thing, 'get', (old) => (x) => old(x) * 10);
  assert.equal(thing.get(3), 70);
  a.forEach((f) => f());
  assert.equal(thing.get(3), 60);
  b.forEach((f) => f());
  assert.equal(thing.get(3), 6);
  const c = [], o = { color: 'red' };
  const off = changeTools(c).replace(o, 'color', 'blue');
  assert.equal(o.color, 'blue');
  off(); o.color = 'green'; c.forEach((f) => f());
  assert.equal(o.color, 'green');
});

test('Add-on guide: every named part, colour and module exists', () => {
  const read = (f) => fs.readFileSync(path.join(import.meta.dirname, '..', f), 'utf8');
  const guide = read('vorlagen/add-on-guide.txt'), part = guide.slice(guide.indexOf('## Changing Ophan itself'), guide.indexOf('## Cameras:'));
  const html = read('web/index.html'), theme = read('web/css/theme.css');
  for (const [, id] of part.matchAll(/`#([a-z-]+)`/g)) assert.ok(html.includes(`id="${id}"`), id);
  for (const [, v] of part.matchAll(/`(--[a-z0-9-]+)`/g)) assert.ok(theme.includes(`${v}:`), v);
  let n = 0;
  for (const [, file, names] of part.matchAll(/`((?:ui\/)?[a-z]+\.js)` \(([^)]*(?:\([^)]*\)[^)]*)*)\)/g)) {
    const code = read(`web/js/${file}`);
    for (const [, name] of names.matchAll(/`([A-Za-z]+)[^`]*`/g)) { n++; assert.match(code, new RegExp(`export (async )?(function|const|let) ${name}\\b`), `${file}: ${name}`); }
  }
  assert.ok(n > 20);
});

test('Camera clips: the WebM file has head, cues that point at clusters, and the right length', async () => {
  const { webm } = await import('../web/js/webm.js');
  const frames = Array.from({ length: 45 }, (_, i) => ({ t: 5000 + i * 66.7, key: i % 15 === 0, data: Uint8Array.from([i, 1, 2, 3]) }));
  const b = new Uint8Array(await webm(frames, { width: 640, height: 360 }).arrayBuffer());
  const vint = (o) => { let n = 1; while (!(b[o] & (0x80 >> (n - 1)))) n++; let v = b[o] & (0xff >> n); for (let i = 1; i < n; i++) v = v * 256 + b[o + i]; return [v, n]; };
  const id = (o) => { let n = 1; while (!(b[o] & (0x80 >> (n - 1)))) n++; let v = 0; for (let i = 0; i < n; i++) v = v * 256 + b[o + i]; return [v, n]; };
  const kids = (from, to) => { const out = []; for (let o = from; o < to;) { const [i, a] = id(o), [s, c] = vint(o + a); out.push({ id: i, at: o, body: o + a + c, end: o + a + c + s }); o += a + c + s; } return out; };
  const top = kids(0, b.length);
  assert.deepEqual(top.map((x) => x.id), [0x1A45DFA3, 0x18538067]);
  assert.equal(top[1].end, b.length);
  const seg = kids(top[1].body, top[1].end);
  assert.deepEqual(seg.slice(0, 3).map((x) => x.id), [0x1549A966, 0x1654AE6B, 0x1C53BB6B]);
  const clusters = seg.filter((x) => x.id === 0x1F43B675);
  assert.equal(clusters.length, 3);
  const pos = kids(seg[2].body, seg[2].end).map((cue) => { const tp = kids(cue.body, cue.end).find((x) => x.id === 0xB7); const p = kids(tp.body, tp.end).find((x) => x.id === 0xF1); return kids(p.at, p.end)[0]; });
  const value = (x) => { let v = 0; for (let o = x.body; o < x.end; o++) v = v * 256 + b[o]; return v; };
  assert.deepEqual(pos.map((p) => top[1].body + value(p)), clusters.map((c) => c.at));
  const dur = kids(seg[0].body, seg[0].end).find((x) => x.id === 0x4489);
  assert.ok(Math.abs(new DataView(b.buffer, dur.body, 8).getFloat64(0) - 45 * 66.7) < 2);
  const blocks = kids(clusters[1].body, clusters[1].end).filter((x) => x.id === 0xA3);
  assert.equal(blocks.length, 15);
  assert.equal(b[blocks[0].body + 3], 0x80);
  assert.equal(b[blocks[1].body + 3], 0);
});

test('Camera captures: safe file names, saved next to each other, only from Ophan itself', async (t) => {
  const captures = await import('../server/captures.js');
  assert.equal(captures.cleanName('I-35 @ MM 134: "Nord"/Süd'), 'I-35 @ MM 134 Nord Süd');
  assert.equal(captures.cleanName('..\\..\\Windows'), 'Windows');
  assert.equal(captures.cleanName('...'), 'Camera');
  assert.equal(captures.cleanName('CON'), 'Camera');
  const opened = [];
  const { server, port } = await start(0, { open: async (x) => { opened.push(x); return ''; } });
  t.after(() => server.close());
  const base = `http://127.0.0.1:${port}`;
  const post = (p, body, origin = base) => new Promise((ok, no) => {
    const r = http.request(`${base}${p}`, { method: 'POST', headers: { origin } }, (res) => { let d = ''; res.on('data', (c) => { d += c; }); res.on('end', () => ok({ status: res.statusCode, json: async () => JSON.parse(d) })); });
    r.on('error', no); r.end(Buffer.from(body));
  });
  const put = (q, body, origin) => post(`/api/captures?${q}`, body, origin);
  const a = await put('name=Cam%201&ext=png', new Uint8Array([1, 2, 3]));
  assert.equal(a.status, 200);
  assert.equal((await a.json()).file, 'Cam 1.png');
  assert.equal((await (await put('name=Cam%201&ext=png', new Uint8Array([4]))).json()).file, 'Cam 1 (2).png');
  assert.deepEqual([...fs.readFileSync(path.join(process.env.OPHAN_CAPTURES, 'Cam 1.png'))], [1, 2, 3]);
  assert.equal((await put('name=x&ext=exe', new Uint8Array([1]))).status, 400);
  assert.equal((await put('name=x&ext=png', new Uint8Array([1]), 'http://evil.example')).status, 403);
  assert.equal((await put('name=leer&ext=webm', new Uint8Array(0))).status, 400);
  assert.ok(!fs.existsSync(path.join(process.env.OPHAN_CAPTURES, 'leer.webm')));
  assert.equal((await post('/api/captures/folder', '{}')).status, 200);
  assert.deepEqual(opened, [process.env.OPHAN_CAPTURES]);
});

test('Search: the city comes before stops and stations that only start with its name', async () => {
  const { onlyOnce, plain, rankObject, rankPlace, sorted } = await import('../web/js/rank.js');
  const q = plain('Frankfurt');
  const list = sorted([
    { n: 'bike', rank: rankObject(q, 'Frankfurter Allee/Stasi') }, { n: 'bus', rank: rankObject(q, 'Prishtina to Frankfurt') },
    { n: 'city', rank: rankPlace(q, 'Frankfurt am Main') }, { n: 'chile', rank: rankPlace(q, 'Frankfurt') }, { n: 'oder', rank: rankPlace(q, 'Frankfurt (Oder)') },
  ]);
  assert.deepEqual(list.map((x) => x.n), ['city', 'chile', 'oder', 'bike', 'bus']);
  assert.equal(rankObject('dlh123', 'DLH123', 'DLH123 D-AIMA 3c6444'), 0);
  assert.equal(rankObject('d-aim1', 'DLH123', 'DLH123 D-AIM1 3c6444'), 0);
  assert.equal(rankObject('dlh', 'DLH123'), 2);
  assert.ok(rankObject('ever', 'EVER GIVEN') < rankPlace('ever', 'Everett'));
  assert.equal(rankPlace(plain('munchen'), 'München'), 1);
  assert.equal(rankObject('xyz', 'DLH123'), -1);
  assert.equal(onlyOnce([{ name: 'Frankfurt', info: 'Chile' }, { name: 'Frankfurt', info: 'Chile' }, { name: 'Frankfurt', info: 'Hesse' }]).length, 2);
});

test('Numbers: no minus zero, old data in days', () => {
  assert.equal(web.fmt(-0.3), '0');
  assert.equal(web.fmt(-3.4), '-3');
  assert.equal(web.ago(Date.now() - 72 * 3600e3), '3 days ago');
  assert.match(web.ago(Date.now() - 5 * 3600e3), /^5\.0 h ago$/);
});

test('Satellites: SatNOGS only replaces older, complete orbits', async () => {
  const { epochOf, refresh } = await import('../server/sources/satellites.js');
  const line = (n, body) => { const l = body.padEnd(68).slice(0, 68); let s = 0; for (const c of l) s += c === '-' ? 1 : /\d/.test(c) ? Number(c) : 0; return l + (s % 10); };
  const one = (id, day) => line(1, `1 ${id}U 98067A   ${day}  .00012  00000-0  21906-3 0  999`), two = (id) => line(2, `2 ${id}  51.6321 118.3644 0006873 145.6901 214.4780 15.4989572954824`);
  const now = Date.UTC(2026, 11, 21);
  assert.equal(epochOf(one('25544', '26001.50000000')), Date.UTC(2026, 0, 1, 12));
  const list = [{ id: '25544', name: 'ISS', l1: one('25544', '26350.00000000'), l2: two('25544') }, { id: '48274', name: 'Tiangong', l1: one('48274', '26350.00000000'), l2: two('48274') }];
  const good = { tle1: one('25544', '26354.00000000'), tle2: two('25544') };
  const r = refresh(list, [good, { tle1: one('48274', '26340.00000000'), tle2: two('48274') }, { tle1: one('48274', '26999.00000000'), tle2: two('48274') }, { tle1: `${one('48274', '26354.00000000').slice(0, 68)}x`, tle2: two('48274') }, {}], now);
  assert.equal(r.n, 1);
  assert.equal(r.list[0].l1, good.tle1);
  assert.equal(r.list[0].src, 'SatNOGS DB');
  assert.equal(r.list[1], list[1]);
});

test('Sources that refuse are left alone for longer, also after a restart, but not when the PC was offline', async () => {
  let n = 0;
  const load = (code) => async () => { n++; throw Object.assign(new Error('fetch failed'), { cause: { code } }); };
  const pause = path.join(process.env.OPHAN_DATA, 'geduld.pause.json');
  await assert.rejects(util.cached('geduld', 1000, load('UND_ERR_CONNECT_TIMEOUT'), { disk: true, retry: 3600e3, patient: true }));
  await assert.rejects(util.cached('geduld', 1000, load('UND_ERR_CONNECT_TIMEOUT'), { disk: true, retry: 3600e3, patient: true }));
  assert.equal(n, 1);
  assert.equal(JSON.parse(fs.readFileSync(pause, 'utf8')).fails, 1);
  fs.writeFileSync(path.join(process.env.OPHAN_DATA, 'geduld2.pause.json'), JSON.stringify({ failed: Date.now() - 2 * 3600e3, fails: 2, message: 'x' }));
  await assert.rejects(util.cached('geduld2', 1000, load('X'), { disk: true, retry: 3600e3, patient: true }));
  assert.equal(n, 1);
  await assert.rejects(util.cached('geduld3', 1000, load('ENOTFOUND'), { disk: true, retry: 3600e3, patient: true }));
  assert.ok(!fs.existsSync(path.join(process.env.OPHAN_DATA, 'geduld3.pause.json')));
});

test('Updates: compares versions and only links to our own releases', async () => {
  const { CURRENT, newer, readRelease } = await import('../server/update.js');
  assert.equal(CURRENT, JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '../package.json'), 'utf8')).version);
  assert.ok(newer('0.9.35', '0.9.34') && newer('0.10.0', '0.9.99') && newer('1.0', '0.9.9'));
  assert.ok(!newer('0.9.34', '0.9.34') && !newer('0.9.4', '0.9.34'));
  const page = 'https://github.com/Moris2255/ophan/releases/tag/v9.1.0', file = 'https://github.com/Moris2255/ophan/releases/download/v9.1.0/Ophan-Setup-9.1.0.exe';
  assert.deepEqual(readRelease({ tag_name: 'v9.1.0', html_url: page, body: '### One\r\ntext\r\n### Two\n', assets: [{ name: 'Ophan-Setup-9.1.0.exe', browser_download_url: file }] }), { version: '9.1.0', page, file, points: ['One', 'Two'] });
  const bad = readRelease({ tag_name: 'v9.1.0', html_url: 'https://evil.example/x', assets: [{ name: 'Ophan-Setup-9.1.0.exe', browser_download_url: 'https://evil.example/x.exe' }] });
  assert.equal(bad.file, 'https://github.com/Moris2255/ophan/releases/latest');
  assert.throws(() => readRelease({ message: 'rate limit' }));
});

test('Memory: settings and favourites survive when Ophan starts on another port', async () => {
  const { readMemory, writeMemory } = await import('../server/memory.js');
  const file = path.join(tmp, 'speicher.json');
  assert.equal(readMemory(file), null);
  assert.ok(writeMemory(file, { origin: 'http://127.0.0.1:4173', data: { 'ophan.lang': '"de"', x: 5 } }));
  assert.deepEqual(readMemory(file), { origin: 'http://127.0.0.1:4173', unsure: false, data: { 'ophan.lang': '"de"' } });
  assert.ok(writeMemory(file, { origin: 'http://127.0.0.1:5000', unsure: true, data: {} }));
  assert.equal(readMemory(file).unsure, true);
  assert.ok(!writeMemory(file, null) && !writeMemory(file, { origin: 'x', data: [] }));
  fs.writeFileSync(file, 'kaputt');
  assert.equal(readMemory(file), null);
});

test('Camera neighbours: one per direction along the same road', async () => {
  const { besides, roadsOf } = await import('../web/js/along.js');
  const m = (a, b) => Math.round(Math.hypot(a.lat - b.lat, (a.lon - b.lon) * Math.cos((a.lat * Math.PI) / 180)) * 111320);
  const cam = (name, lat, lon, place = 'I-80, Iowa') => ({ name, lat, lon, place });
  const i80 = [cam('I-80 @ MM 64.4', 41.49667, -94.86833), cam('I-80 @ MM 66.1', 41.496747, -94.83509), cam('I-80 @ MM 69.1', 41.496159, -94.777263), cam('I-80 @ MM 70.1', 41.497242, -94.758107), cam('I-80 @ MM 71.7', 41.496319, -94.728167)];
  const sides = (c, all) => besides(c, all.filter((x) => x !== c).map((x) => ({ cam: x, m: m(c, x) }))).map((x) => x?.cam.name ?? null);
  assert.deepEqual(sides(i80[2], i80), ['I-80 @ MM 66.1', 'I-80 @ MM 70.1']);
  assert.deepEqual(sides(i80[3], i80), ['I-80 @ MM 69.1', 'I-80 @ MM 71.7']);
  assert.deepEqual(sides(i80[4], i80), ['I-80 @ MM 70.1', null]);
  const cross = cam('US 71 @ MM 60', 41.4975, -94.78, 'US 71, Iowa');
  assert.deepEqual(sides(i80[2], [...i80, cross]), ['I-80 @ MM 66.1', 'I-80 @ MM 70.1']);
  const curve = [cam('Highway 65, km 10.1', 25, 121.500, 'Taiwan'), cam('Highway 65, km 10.4', 25.002, 121.501, 'Taiwan'), cam('Highway 65, km 10.8', 25.0025, 121.4975, 'Taiwan'), cam('Highway 65, km 11.0', 25.001, 121.4965, 'Taiwan')];
  assert.deepEqual(sides(curve[1], curve).sort(), ['Highway 65, km 10.1', 'Highway 65, km 10.8']);
  const north = [cam('I-5 at MP 1', 45, -122, 'Washington'), cam('I-5 at MP 2', 45.0145, -122.001, 'Washington'), cam('I-5 at MP 3', 45.029, -122.002, 'Washington')];
  assert.deepEqual(sides(north[1], north), ['I-5 at MP 1', 'I-5 at MP 3']);
  assert.deepEqual(besides(i80[0], []), [null, null]);
  assert.deepEqual(roadsOf({ name: '(C015) I-8 : Just West Of Taylor Street', place: 'San Diego' }), [{ kind: 'I', no: '8' }]);
});
