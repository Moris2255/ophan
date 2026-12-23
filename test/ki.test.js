import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ophan-ki-'));
process.env.OPHAN_DATA = tmp;
process.env.OPHAN_SETTINGS = path.join(tmp, 'einstellungen.json');
process.env.OPHAN_PROGRAMS = path.join(tmp, 'Programme');

const util = await import('../server/util.js');
const watch = await import('../server/watch.js');
const ai = await import('../server/ai.js');
const programs = await import('../server/programs.js');
after(() => { ai.stopEngine(); fs.rmSync(tmp, { recursive: true, force: true }); });

test('Wachen: Regeln werden gesäubert, Flugzeug-Wache braucht einen Ort', () => {
  assert.throws(() => watch.cleanRule({ type: 'aircraft', title: 'x' }), /needs a place/);
  assert.throws(() => watch.cleanRule({ type: 'boat' }), /type must be/);
  const r = watch.cleanRule({ type: 'aircraft', title: 'Hubschrauber FRA', lat: 50.03, lon: 8.57, radius_km: 9999, aircraft_type: 'heli', circling: true, junk: 1 });
  assert.deepEqual(r, { type: 'aircraft', title: 'Hubschrauber FRA', area: { lat: 50.03, lon: 8.57, km: 450 }, aircraftType: 'HELI', circling: true });
  assert.deepEqual(watch.cleanRule({ type: 'quake', title: 'Beben', min_magnitude: 2 }), { type: 'quake', title: 'Beben', minMag: 4.5 });
  assert.deepEqual(watch.cleanRule({ type: 'disaster', title: 'V', disaster_kinds: ['volcano', 'meteor'], min_level: 'red' }), { type: 'disaster', title: 'V', kinds: ['volcano'], minLevel: 'red' });
});

test('Wachen: Flugzeug passt, Kreisen wird erkannt, Ereignisse werden gefiltert', () => {
  const rule = watch.cleanRule({ type: 'aircraft', title: 'DLH tief', lat: 50, lon: 8.5, radius_km: 30, callsign_prefix: 'dlh', max_altitude_m: 1000 });
  const plane = { id: 'abc', cs: 'DLH4AB', lat: 50.1, lon: 8.6, alt: 800, ground: false, type: 'A320', desc: '' };
  assert.ok(watch.matchAircraft(rule, plane));
  assert.ok(!watch.matchAircraft(rule, { ...plane, alt: 3000 }));
  assert.ok(!watch.matchAircraft(rule, { ...plane, cs: 'RYR1' }));
  assert.ok(!watch.matchAircraft(rule, { ...plane, lat: 51 }));
  const now = Date.now(), loop = Array.from({ length: 10 }, (_, i) => ({ t: now - (10 - i) * 30e3, trk: (i * 45) % 360, lat: 50, lon: 8.5 }));
  assert.ok(watch.circles(loop, now));
  assert.ok(!watch.circles(loop.map((s) => ({ ...s, trk: 90 })), now));
  const quakes = [{ id: 'q1', mag: 6.1, lat: 38, lon: 142 }, { id: 'q2', mag: 4.8, lat: 38, lon: 142 }];
  assert.deepEqual(watch.checkEvents({ id: 'j', ...watch.cleanRule({ type: 'quake', title: 'J', min_magnitude: 5.5, lat: 36, lon: 140, radius_km: 500 }) }, { quakes }).map((q) => q.id), ['w-j-q1']);
  const disasters = [{ id: 'd1', kind: 'storm', level: 'orange', lat: 20, lon: -80 }, { id: 'd2', kind: 'volcano', level: 'red', lat: 0, lon: 0 }];
  assert.equal(watch.checkEvents({ id: 'z', ...watch.cleanRule({ type: 'disaster', title: 'rot', min_level: 'red' }) }, { disasters })[0].event, 'volcano');
});

test('Wachen: anlegen, speichern, löschen', () => {
  const w = watch.add({ type: 'quake', title: 'Alles ab 7', min_magnitude: 7 });
  assert.equal(watch.list().length, 1);
  assert.equal(JSON.parse(fs.readFileSync(path.join(tmp, 'wachen.json'), 'utf8'))[0].id, w.id);
  assert.deepEqual(watch.remove(w.id), { removed: 1 });
  assert.equal(watch.list().length, 0);
});

test('KI: Anfrage geht an LM Studio/Ollama, Modell wird gewählt, Werkzeuge reisen mit', async () => {
  let got = null;
  const fake = http.createServer(async (req, res) => {
    let body = '';
    for await (const c of req) body += c;
    res.setHeader('Content-Type', 'application/json');
    if (req.url === '/v1/models') return res.end(JSON.stringify({ data: [{ id: 'text-embedding-x' }, { id: 'gemma-4' }, { id: 'qwen4-35b-a3b' }] }));
    got = { url: req.url, auth: req.headers.authorization, body: JSON.parse(body) };
    res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: '', tool_calls: [{ id: 'c1', type: 'function', function: { name: 'view_summary', arguments: '{}' } }] } }], usage: { completion_tokens: 7 } }));
  });
  await new Promise((ok) => fake.listen(0, '127.0.0.1', ok));
  after(() => fake.close());
  ai.change({ aiProvider: 'local', aiLocalUrl: `http://127.0.0.1:${fake.address().port}/v1/` });
  const s = await ai.state();
  assert.deepEqual(s.models.map((m) => m.id), ['gemma-4', 'qwen4-35b-a3b']);
  const tools = [{ type: 'function', function: { name: 'view_summary', parameters: { type: 'object', properties: {} } } }];
  const r = await ai.chat({ messages: [{ role: 'user', content: 'Was fliegt über Berlin?' }], tools });
  assert.equal(got.url, '/v1/chat/completions');
  assert.equal(got.body.model, 'qwen4-35b-a3b');
  assert.equal(got.auth, undefined);
  assert.deepEqual(got.body.tools, tools);
  assert.equal(r.message.tool_calls[0].function.name, 'view_summary');
  await assert.rejects(ai.chat({ messages: [] }), /no messages/);
});

test('KI: NVIDIA-Schlüssel bleibt im Server, eingebaute Engine meldet fehlende Teile', async () => {
  ai.change({ aiProvider: 'nvidia' });
  await assert.rejects(ai.chat({ messages: [{ role: 'user', content: 'hi' }] }), /NVIDIA key missing/);
  ai.change({ nvidiaKey: 'nvapi-geheim123' });
  assert.equal(util.settings.nvidiaKey, 'nvapi-geheim123');
  ai.change({ aiProvider: 'builtin' });
  const s = await ai.state();
  assert.ok(!JSON.stringify(s).includes('geheim'));
  assert.equal(s.hasNvidiaKey, true);
  assert.throws(() => ai.change({ aiProvider: 'evil' }), /unknown provider/);
  await assert.rejects(ai.chat({ messages: [{ role: 'user', content: 'hi' }] }), /not installed yet/);
  const args = ai.engineArgs({ path: 'C:/m.gguf' }, 1234);
  assert.ok(args.includes('--jinja') && !args.includes('-ngl'));
});

test('Ideenbauer: Mod schreiben, nachbessern, fremde Programme bleiben heil', () => {
  const dir = programs.DIR;
  fs.mkdirSync(path.join(dir, 'Bahnhof'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'Bahnhof', 'main.js'), 'export default function () {} // von Hand');
  const a = programs.writeMod({ name: 'Bahnhof', code: 'export default function (o) { o.addLayer({}); }', hosts: ['https://api.example.org/x', 'bad host'] });
  assert.notEqual(a.folder, path.join(dir, 'Bahnhof'));
  assert.match(fs.readFileSync(path.join(dir, 'Bahnhof', 'main.js'), 'utf8'), /von Hand/);
  const b = programs.writeMod({ name: 'bahnhof', code: 'export default function (o) { /* v2 */ }' });
  assert.equal(b.folder, a.folder);
  const j = JSON.parse(fs.readFileSync(path.join(a.folder, 'programm.json'), 'utf8'));
  assert.equal(j.madeBy, 'Ophan AI');
  assert.deepEqual(j.hosts, ['api.example.org']);
  assert.match(programs.readMod(b.id).code, /v2/);
  assert.equal(programs.list(1).find((p) => p.id === b.id).ai, true);
  assert.throws(() => programs.writeMod({ name: 'x', code: '' }), /needed/);
});

test('Modelle: Katalog, geteilte GGUF-Dateien zählen als ein Modell', () => {
  const dir = path.join(tmp, 'ki', 'modelle', 'split');
  fs.mkdirSync(dir, { recursive: true });
  for (const n of ['M-Q4-00001-of-00002.gguf', 'M-Q4-00002-of-00002.gguf']) { const f = fs.openSync(path.join(dir, n), 'w'); fs.ftruncateSync(f, 200e6); fs.closeSync(f); }
  const m = ai.models(true).filter((x) => x.name === 'M-Q4');
  assert.equal(m.length, 1);
  assert.equal(m[0].size, 400e6);
  assert.deepEqual(ai.CATALOG.map((x) => x.id), ['qwen4', 'qwen4-uncensored']);
  assert.throws(() => ai.getModel('nope'), /unknown model/);
});

test('Recherche: RSS lesen, Seitentext, eigenes Netz gesperrt', async () => {
  const research = await import('../server/research.js');
  const xml = '<rss><item><title>K&#228;mpfe bei A</title><link>http://www.bing.com/news/apiclick.aspx?ref=FexRss&amp;url=https%3a%2f%2fwww.example.org%2fa.html&amp;c=1</link><description>Text</description><pubDate>Fri, 18 Dec 2026 10:00:00 GMT</pubDate><News:Source>Beispiel</News:Source></item></rss>';
  assert.deepEqual(research.parseRss(xml), [{ title: 'Kämpfe bei A', url: 'https://www.example.org/a.html', source: 'Beispiel', date: '2026-12-18', text: 'Text' }]);
  const page = research.htmlText('<title>T</title><nav>Menü Menü Menü Menü Menü Menü Menü</nav><script>x()</script><p>Das ist ein langer Absatz mit echtem Inhalt über die Lage.</p>');
  assert.equal(page.title, 'T');
  assert.equal(page.text, 'Das ist ein langer Absatz mit echtem Inhalt über die Lage.');
  await assert.rejects(research.read({ url: 'http://127.0.0.1:4173/api/ai' }), /not allowed/);
  await assert.rejects(research.read({ url: 'file:///C:/x' }), /only web pages/);
});

test('KI: Antwort in Häppchen wird richtig zusammengesetzt', () => {
  const c = ai.collector();
  for (const delta of [{ content: 'Hal' }, { content: 'lo' }, { tool_calls: [{ index: 0, id: 'a', function: { name: 'fly_to', arguments: '{"pla' } }] }, { tool_calls: [{ index: 0, function: { arguments: 'ce":"Rom"}' } }] }, { tool_calls: [{ index: 1, id: 'b', function: { name: 'view_summary', arguments: '{}' } }] }]) c.add({ choices: [{ delta }] });
  c.add({ choices: [], usage: { completion_tokens: 7 } });
  const { choices: [{ message }], usage } = c.result();
  assert.equal(message.content, 'Hallo');
  assert.deepEqual(message.tool_calls.map((x) => [x.id, x.function.name, JSON.parse(x.function.arguments)]), [['a', 'fly_to', { place: 'Rom' }], ['b', 'view_summary', {}]]);
  assert.equal(usage.completion_tokens, 7);
  assert.throws(() => c.add({ error: { message: 'kaputt' } }), /kaputt/);
  assert.equal(ai.collector().result().choices[0].message.tool_calls, undefined);
});

test('KI: langer Chat wird gekürzt, die aktuelle Frage bleibt', async () => {
  const { trim } = await import('../web/js/ui/chatlog.js');
  const turn = (n, len) => [{ role: 'user', content: `Frage ${n}` }, { role: 'assistant', content: '', tool_calls: [{ id: `${n}` }] }, { role: 'tool', tool_call_id: `${n}`, content: 'x'.repeat(len) }, { role: 'assistant', content: `Antwort ${n}` }];
  const short = [...turn(1, 100), ...turn(2, 100)];
  assert.equal(trim(short), short);
  const long = trim([...Array(12)].flatMap((_, i) => turn(i, 6000)));
  assert.equal(long[0].role, 'user');
  assert.equal(long.at(-1).content, 'Antwort 11');
  assert.ok(JSON.stringify(long).length < 32_000);
  const one = trim([{ role: 'user', content: 'lang' }, ...[...Array(15)].flatMap((_, i) => turn(i, 6000).slice(1, 3))]);
  assert.equal(one[0].content, 'lang');
  assert.equal(one.length, 31);
  assert.equal(one.at(-1).content.length, 6000);
  assert.ok(JSON.stringify(one).length < 40_000);
});

test('KI: in der Anleitung steht nichts, was sich ändert (sonst liest die Engine jedes Mal alles neu)', () => {
  const code = fs.readFileSync(new URL('../web/js/ui/analyst.js', import.meta.url), 'utf8');
  const text = code.slice(code.indexOf('const system = (as = mode) =>'), code.indexOf('const clean = (s) =>'));
  assert.ok(text.length > 500 && !/Date|toISOString|\.size|\.count/.test(text));
});

test('KI: Bau-Wünsche werden erkannt, Fragen nicht', () => {
  const code = fs.readFileSync(new URL('../web/js/ui/analyst.js', import.meta.url), 'utf8');
  const [, source, flags] = code.match(/BUILD_WISH = \/(.*)\/(\w+);/), wish = new RegExp(source, flags);
  for (const s of ['Bau mir eine Funktion, die Staus holt', 'Kannst du eine Ebene bauen, die Flüsse zeigt?', 'Erstelle ein Add-on für Radios', 'Build me a button', 'Bitte\nprogrammiere ein Tool']) assert.ok(wish.test(s), s);
  for (const s of ['Was ist beim Bau der Brücke passiert?', 'Welches Programm hat Boeing entwickelt?', 'Welche Airline baut ihre Flotte aus?', 'Zeig mir Bautzen und die Ebene', 'Mach die Schrift größer', 'What program did NASA develop?']) assert.ok(!wish.test(s), s);
});
