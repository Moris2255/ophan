import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ophan-robust-'));
process.env.OPHAN_DATA = path.join(tmp, 'daten');
process.env.OPHAN_SETTINGS = path.join(tmp, 'einstellungen.json');
process.env.OPHAN_PROGRAMS = path.join(tmp, 'Programme');

const { start } = await import('../server/server.js');
const lock = await import('../server/lock.js');
const programs = await import('../server/programs.js');
const research = await import('../server/research.js');
const watch = await import('../server/watch.js');
const real = globalThis.fetch;
const faked = (t, fn) => { globalThis.fetch = fn; t.after(() => { globalThis.fetch = real; }); };
const { server, port } = await start(0);
after(() => { server.close(); server.closeAllConnections(); fs.rmSync(tmp, { recursive: true, force: true }); });
const ask = (pathname, host = `127.0.0.1:${port}`) => new Promise((ok, bad) => http.get({ host: '127.0.0.1', port, path: pathname, headers: { host } }, (res) => {
  let body = '';
  res.on('data', (d) => { body += d; }).on('end', () => ok({ code: res.statusCode, type: res.headers['content-type'], body }));
}).on('error', bad));

test('Ortssuche: geht nach einem Internet-Ausfall sofort wieder', async (t) => {
  let offline = true;
  faked(t, async () => {
    if (offline) throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } });
    return new Response(JSON.stringify({ features: [{ properties: { name: 'Berlin' }, geometry: { coordinates: [13.4, 52.5] } }] }));
  });
  assert.equal((await ask('/api/places?q=hamburg')).code, 502);
  offline = false;
  const { code, body } = await ask('/api/places?q=berlin');
  assert.equal(code, 200);
  assert.equal(JSON.parse(body)[0].name, 'Berlin');
});

test('Eigene HTML-Dateien öffnen auch mit .htm, # und % im Namen', async () => {
  for (const name of ['Seite.htm', 'C# Notiz.html', '50% mehr.html']) {
    fs.writeFileSync(path.join(tmp, name), '<h1>da</h1>');
    programs.register(path.join(tmp, name));
  }
  for (const p of programs.list(port)) {
    const u = new URL(p.view), r = await ask(u.pathname, u.host);
    assert.equal(r.code, 200, p.name);
    assert.match(r.type, /text\/html/);
  }
});

test('Recherche: alte Zeichensätze, kaputte Zeichen und Seiten in einem Formular', () => {
  assert.match(research.decode(Buffer.from('<meta charset="iso-8859-1">Straße über', 'latin1'), 'text/html'), /Straße über/);
  assert.equal(research.decode(Buffer.from('Straße'), null), 'Straße');
  assert.equal(research.decode(Buffer.from('Straße'), 'text/html; charset=gibtsnicht'), 'Straße');
  assert.equal(research.unescape('a&#99999999;b &#228;'), 'a&#99999999;b ä');
  assert.equal(research.htmlText('<form><p>Ein ganz langer Absatz mit genug Zeichen drin.</p></form>').text, 'Ein ganz langer Absatz mit genug Zeichen drin.');
});

test('Eigenes Netz bleibt auch mit Punkt am Ende gesperrt', () => {
  assert.ok(programs.isLocal('localhost.'));
  assert.ok(programs.isLocal('fritz.box.'));
  assert.ok(!programs.isLocal('example.org.'));
});

test('Wache: fragt weit genug, auch wenn die Mitte gerundet wird', async (t) => {
  let asked = 0;
  faked(t, async (url) => {
    const m = String(url).match(/lat\/([\d.-]+)\/lon\/([\d.-]+)\/dist\/(\d+)/);
    if (m) asked = Number(m[3]);
    return new Response(JSON.stringify({ aircraft: [], ac: [] }));
  });
  watch.add({ type: 'aircraft', title: 'Test', lat: 50.049, lon: 8.5, radius_km: 15 });
  await watch.check({});
  assert.ok(asked * 1.852 >= 15 + 5.4, `${asked} nm`);
});

test('Sperre: richtiges Passwort geht auch, wenn die Platte voll ist', () => {
  lock.setPassword({ headers: {} }, { password: 'geheim1' });
  fs.mkdirSync(path.join(process.env.OPHAN_DATA, 'sperre.json.neu'));
  assert.ok(lock.unlock({ method: 'password', password: 'geheim1' }, port).code);
  assert.equal(lock.lockNow('locked'), true);
  assert.throws(() => lock.unlock({ method: 'password', password: 'falsch!' }, port), /wrong password/);
});

test('Daten: lange Ladezeit liefert den alten Stand, sehr alte Einträge verschwinden', async () => {
  const { cached } = await import('../server/util.js');
  let n = 0;
  const load = () => new Promise((r) => setTimeout(r, n ? 200 : 0, ++n));
  assert.equal((await cached('soon-test', 1, load, { soon: 20 })).value, 1);
  await new Promise((r) => setTimeout(r, 5));
  const e = await cached('soon-test', 1, load, { soon: 20 });
  assert.equal(e.value, 1);
  assert.ok(e.pending);
  await e.pending;
  assert.equal(e.value, 2);
  const real = Date.now;
  try {
    Date.now = () => real() + 3600e3;
    await cached('other-test', 1000, async () => 1);
    n = 0;
    assert.equal((await cached('soon-test', 1e9, load)).value, 1);
  } finally { Date.now = real; }
});

test('Züge: zu große Gebiete werden geteilt, nichts kommt doppelt', async () => {
  const { pieces, mergeSoon, mergeTrips } = await import('../server/sources/trains.js');
  const asked = [], seg = (id, lon) => ({ trips: [{ tripId: id, displayName: id }], mode: 'HIGHSPEED_RAIL', polyline: '_p~iF~ps|U_ulLnnqC', departure: '2026-12-24T10:00:00Z', arrival: '2026-12-24T11:00:00Z', scheduledDeparture: '2026-12-24T10:00:00Z', scheduledArrival: '2026-12-24T11:00:00Z', from: { name: 'A', lat: 38.5, lon }, to: { name: 'B', lat: 40.7, lon: -120.95 } });
  const load = async (b) => { asked.push(b); if (b[3] - b[1] > 200) throw new Error('HTTP 422'); return [seg('both', 10), seg(`own${b[1]}`, b[1])]; };
  const list = await pieces([-60, -180, 75, 180], load);
  assert.deepEqual(asked.map((b) => [b[1], b[3]]), [[-180, 180], [-180, 10], [10, 180]]);
  assert.deepEqual(list.map((s) => s.trips[0].tripId), ['both', 'own-180', 'own10']);
  assert.deepEqual(await mergeSoon(list), mergeTrips(list));
  await assert.rejects(pieces([0, 0, 1, 1], async () => { throw new Error('HTTP 500'); }), /500/);
});

test('Warnungen: jedes Gebiet einer Warnung bleibt erhalten', async () => {
  const { dwdWarnings } = await import('../server/sources/severe.js');
  const area = (x) => ({ id: 'w', geometry: { type: 'Polygon', coordinates: [[[x, 49], [x + 1, 49], [x + 1, 50], [x, 49]]] }, properties: { IDENTIFIER: 'x.123.0', EC_GROUP: 'WIND', SEVERITY: 'Severe', HEADLINE: 'Amtliche WARNUNG vor WINDBÖEN' } });
  assert.equal(new Set(dwdWarnings({ features: [area(8), area(11)] }).map((x) => x.id)).size, 2);
});

test('Add-ons: zwei ersetzen dasselbe Teil, danach ist das Original wieder da', async () => {
  globalThis.document ??= {};
  const { changeTools } = await import('../web/js/addon-change.js');
  const part = { style: { display: 'flex' }, before() {} }, el = () => ({ remove() {} }), undo = [];
  const a = changeTools(undo).place(part, el(), 'instead'), b = changeTools(undo).place(part, el(), 'instead');
  a();
  assert.equal(part.style.display, 'none');
  b();
  b();
  assert.equal(part.style.display, 'flex');
});
