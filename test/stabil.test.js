import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { WebSocketServer } from 'ws';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ophan-stabil-'));
process.env.OPHAN_DATA = tmp;
process.env.OPHAN_SETTINGS = path.join(tmp, 'einstellungen.json');
process.env.OPHAN_PROGRAMS = path.join(tmp, 'Programme');
process.env.AISSTREAM_QUIET = '200';
const wss = new WebSocketServer({ port: 0, host: '127.0.0.1' });
await new Promise((ok) => wss.once('listening', ok));
process.env.AISSTREAM_URL = `ws://127.0.0.1:${wss.address().port}`;
globalThis.window = {};
globalThis.document = {};

const util = await import('../server/util.js');
const ai = await import('../server/ai.js');
const earth = await import('../server/sources/earth.js');
const sea = await import('../server/sources/sea.js');
const ships = await import('../server/sources/ships.js');
const research = await import('../server/research.js');
const { visit } = await import('../server/seen.js');
const { start } = await import('../server/server.js');
const { middle, span } = await import('../web/js/util.js');
const { isBuildWish } = await import('../web/js/wish.js');
after(async () => { await util.settingsSaved(); util.settings.aisstreamKey = ''; ships.connect(); wss.close(); fs.rmSync(tmp, { recursive: true, force: true }); });
const real = globalThis.fetch;
const faked = (t, fn) => { globalThis.fetch = fn; t.after(() => { globalThis.fetch = real; }); };
const until = async (ok) => { for (let i = 0; i < 200 && !ok(); i++) await new Promise((r) => setTimeout(r, 20)); assert.ok(ok()); };

test('KI: Bau-Wünsche werden erkannt, Fragen nicht', () => {
  for (const s of ['Bau mir eine Funktion, die Staus holt', 'Kannst du eine Ebene bauen, die Flüsse zeigt?', 'Erstelle ein Add-on für Radios', 'Build me a button', 'Bitte\nprogrammiere ein Tool', 'Bau mir eine eigene Wettervorhersage',
    'Please create a new layer for rivers', 'Kannst du mir bitte ein Fenster programmieren', 'Ich möchte einen Knopf erstellen']) assert.ok(isBuildWish(s), s);
  for (const s of ['Was ist beim Bau der Brücke passiert?', 'Welches Programm hat Boeing entwickelt?', 'Welche Airline baut ihre Flotte aus?', 'Zeig mir Bautzen und die Ebene', 'Mach die Schrift größer', 'What program did NASA develop?',
    'Tell me about the Artemis program and the weather forecast', 'Erzähl mir vom Artemis-Programm und den neuen Raketen', 'Is there a new building program in Dubai? Check the forecast', 'Zeig mir, wo Boeing Flugzeuge baut']) assert.ok(!isBuildWish(s), s);
});

test('KI-Modell: ein schon fertiger Teil wird nicht noch einmal geladen', async (t) => {
  const one = Buffer.from('erster Teil'), two = Buffer.from('zweiter Teil'), sha = (b) => crypto.createHash('sha256').update(b).digest('hex'), asked = [];
  ai.CATALOG.push({ id: 'probe', name: 'Probe', by: 'Test', repo: 'x/y', files: [['probe-00001-of-00002.gguf', one.length, sha(one)], ['probe-00002-of-00002.gguf', two.length, sha(two)]] });
  t.after(() => ai.CATALOG.pop());
  let broken = true;
  faked(t, async (url) => {
    asked.push(path.basename(String(url)));
    if (String(url).includes('00002-of') && broken) throw new Error('offline');
    return new Response(String(url).includes('00001-of') ? one : two, { status: 206 });
  });
  const file = (n) => fs.readdirSync(tmp, { recursive: true }).find((f) => String(f).endsWith(n));
  ai.getModel('probe');
  await until(() => file('00001-of-00002.gguf') && asked.length === 2);
  await new Promise((r) => setTimeout(r, 50));
  broken = false;
  ai.getModel('probe');
  await until(() => file('00002-of-00002.gguf'));
  assert.deepEqual(asked, ['probe-00001-of-00002.gguf', 'probe-00002-of-00002.gguf', 'probe-00002-of-00002.gguf']);
});

test('Datumsgrenze: Ausschnitt, Mitte und Zwischenpunkte bleiben im Pazifik', () => {
  assert.deepEqual(span([[10, 170], [20, -170]]), { s: 10, n: 20, w: 170, e: 190 });
  assert.deepEqual(span([[10, -10], [20, 10]]), { s: 10, n: 20, w: -10, e: 10 });
  assert.deepEqual(span([[5, 7]]), { s: 5, n: 5, w: 7, e: 7 });
  assert.deepEqual(middle([[0, 170], [10, -170]]).map(Math.abs), [180, 5]);
  assert.deepEqual(middle([[0, 8], [10, 12]]), [10, 5]);
  for (const [, lon] of sea.along([[35, 140], [40, -130]], 20)) assert.ok(lon >= 139.9 || lon <= -129.9, String(lon));
});

test('Erd-Daten: nach einem Ausfall wird die Kachel neu geholt, eine leere bleibt leer', async (t) => {
  let code = 503, calls = 0;
  const png = earth.encodePng({ w: 1, h: 1, px: Buffer.from([255, 0, 0, 255]) });
  faked(t, async (url) => {
    if (!/\/(wmts|wms)\//.test(String(url)) || /Capabilities/.test(String(url))) throw new Error('offline');
    calls++;
    return code === 200 ? new Response(png, { headers: { 'content-type': 'image/png' } }) : new Response('', { status: code });
  });
  const l = earth.LAYERS.find((x) => !x.live && !x.fix && (x.stack ?? 1) === 1 && x.parts.every((p) => !p.own && !p.eum));
  const get = async (x) => { const res = { writeHead(c, h) { res.head = h; }, end(b) { res.body = b; } }; await earth.tile(res, `/api/earth/tile/${l.id}/2026-12-01/1/${x}/0`); return res; };
  assert.equal((await get(0)).head['Cache-Control'], 'no-store');
  code = 200;
  const ok = await get(0);
  assert.notEqual(ok.head['Cache-Control'], 'no-store');
  assert.ok(ok.body.equals(png));
  code = 404;
  assert.equal((await get(1)).head['Cache-Control'], 'max-age=600');
  const before = calls;
  await get(1);
  assert.equal(calls, before);
});

test('Schiffe: eine stumme Verbindung wird neu aufgebaut', async () => {
  let joined = 0;
  wss.on('connection', () => { joined++; });
  util.settings.aisstreamKey = 'test';
  ships.connect();
  await until(() => util.status.aisstream.error?.includes('retrying'));
  assert.equal(joined, 1);
  util.settings.aisstreamKey = '';
  ships.connect();
});

test('Glocke: dasselbe Flugzeug meldet sich nach einer Pause wieder, sonst nicht', () => {
  const now = Date.now(), a = visit('w-x-abc', now), b = visit('w-x-abc', now + 60e3), c = visit('w-x-abc', now + 26 * 3600e3);
  assert.equal(a.id, b.id);
  assert.equal(b.t, now);
  assert.notEqual(c.id, a.id);
  assert.equal(c.t, now + 26 * 3600e3);
});

test('Seite lesen: Weiterleitung ins eigene Netz wird abgelehnt', async (t) => {
  const asked = [];
  faked(t, async (url) => { asked.push(String(url)); return new Response(null, { status: 302, headers: { location: 'http://192.168.0.1/' } }); });
  await assert.rejects(research.read({ url: 'http://1.1.1.1/' }), /not allowed/);
  assert.deepEqual(asked, ['http://1.1.1.1/']);
});

test('Ortssuche und große Anfragen: Ausfall wird nicht gemerkt, Umlaute bleiben heil', async (t) => {
  const { server, port } = await start(0);
  t.after(() => server.close());
  const base = `http://127.0.0.1:${port}`;
  let offline = true;
  faked(t, async (url, o) => {
    if (String(url).startsWith(base)) return real(url, o);
    if (/photon/.test(url)) { if (offline) throw new Error('offline'); return Response.json({ features: [] }); }
    return Response.json(/open-meteo/.test(url) ? {} : []);
  });
  assert.deepEqual(await (await fetch(`${base}/api/places?q=Teststadt`)).json(), []);
  const kept = await util.cached('places-en-teststadt', (v) => { assert.equal(v.sure, false); return 1e9; }, () => null);
  assert.deepEqual(kept.value.list, []);
  offline = false;
  const raw = Buffer.from(JSON.stringify({ aiBriefing: 'Grüße aus Köln' })), cut = raw.indexOf(Buffer.from('ü')) + 1;
  const code = await new Promise((ok, no) => {
    const r = http.request({ port, host: '127.0.0.1', path: '/api/ai/settings', method: 'POST', headers: { host: `127.0.0.1:${port}`, origin: base } }, (res) => { res.resume(); res.on('end', () => ok(res.statusCode)); });
    r.on('error', no);
    r.write(raw.subarray(0, cut));
    setTimeout(() => r.end(raw.subarray(cut)), 60);
  });
  assert.equal(code, 200);
  assert.equal(util.settings.aiBriefing, 'Grüße aus Köln');
});

test('Dateien: sicher schreiben ersetzt die alte und lässt nichts liegen', () => {
  const file = path.join(tmp, 'probe.json');
  util.writeSafe(file, 'alt');
  util.writeSafe(file, 'neu');
  assert.equal(fs.readFileSync(file, 'utf8'), 'neu');
  assert.ok(!fs.existsSync(`${file}.neu`));
});
