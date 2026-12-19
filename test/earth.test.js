// Erd-Daten (server/sources/earth.js): Tage aus der GIBS-Liste, Farbtabelle → Legende und Messwert, PNG lesen. Ohne Netz.
import test from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
const { parseDates, parseColormap, legendOf, lookup, decodePng, encodePng, feather, fixUp, compose, eumTime, LAYERS } = await import('../server/sources/earth.js');

test('Erd-Daten: erster und neuester Tag je Ebene aus der GIBS-Liste', () => {
  const xml = `<Contents><Layer><ows:Identifier>A</ows:Identifier><Dimension><Default>2026-12-18</Default>
    <Value>2002-06-01/2021-02-19/P1D</Value><Value>2021-03-01/2026-12-18/P1D</Value></Dimension></Layer>
    <Layer><ows:Identifier>B</ows:Identifier><Default>2026-12-19T16:00:00Z</Default><Value>2026-09-30T11:20:00Z/2026-12-19T16:00:00Z/PT10M</Value></Layer>
    <Layer><ows:Identifier>C</ows:Identifier><Default>2026-01-01</Default><Value>2000-01-01/2026-01-01/P1D</Value></Layer></Contents>`;
  assert.deepEqual(parseDates(xml, new Set(['A', 'B'])), { A: { from: '2002-06-01', latest: '2026-12-18' }, B: { from: '2026-09-30', latest: '2026-12-19T16:00:00Z' } });
});

const CM = `<ColorMaps><ColorMap title="No Data"><Entries><ColorMapEntry rgb="0,0,0" transparent="true" nodata="true" ref="0"/></Entries></ColorMap>
  <ColorMap title="Land Surface Temperature" units="K"><Entries>
    <ColorMapEntry rgb="201,0,255" transparent="false" value="[0.02,200.00)" ref="1"/>
    <ColorMapEntry rgb="89,0,255" transparent="false" value="[283.15,284.15)" ref="2"/>
    <ColorMapEntry rgb="255,1,0" transparent="false" value="[350.02,652.00)" ref="3"/>
  </Entries><Legend type="continuous" minLabel="&lt; 200.0" maxLabel="&#8805; 350.0"><LegendEntry rgb="201,0,255" id="1"/></Legend></ColorMap></ColorMaps>`;

test('Erd-Daten: Legende in °C statt Kelvin, Messwert aus der Farbe', () => {
  const maps = parseColormap(CM);
  const g = legendOf(maps);
  assert.equal(g.units, '°C');
  assert.equal(g.min, '< -73');
  assert.equal(g.max, '≥ 77');
  assert.equal(g.colors.length, 3);
  assert.deepEqual(lookup(maps, [89, 0, 255, 255]), { title: 'Land Surface Temperature', value: '10 – 11', units: '°C' });
  assert.equal(lookup(maps, [90, 1, 254, 255]).value, '10 – 11'); // fast gleiche Farbe zählt
  assert.equal(lookup(maps, [89, 0, 255, 0]), null); // durchsichtig = kein Wert
  assert.equal(lookup(maps, [0, 0, 0, 255]), null); // „keine Daten“
  assert.equal(lookup(maps, [20, 200, 20, 255]), null); // fremde Farbe
});

test('Erd-Daten: PNG lesen (RGBA mit Filtern)', () => {
  const crc = (b) => { let c = ~0; for (const x of b) { c ^= x; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; } return ~c >>> 0; };
  const chunk = (t, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
  // 2×2: Zeile 1 ohne Filter, Zeile 2 mit „Sub“ (Differenz zum linken Nachbarn)
  const raw = Buffer.from([0, 10, 20, 30, 255, 40, 50, 60, 255, 1, 5, 5, 5, 255, 2, 3, 4, 0]);
  const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', Buffer.from([0, 0, 0, 2, 0, 0, 0, 2, 8, 6, 0, 0, 0])), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
  const img = decodePng(png);
  assert.deepEqual([img.w, img.h], [2, 2]);
  assert.deepEqual(img.at(1, 0), [40, 50, 60, 255]);
  assert.deepEqual(img.at(1, 1), [7, 8, 9, 255]);
});

test('Erd-Daten: jede Ebene hat Name, Text, Quelle und gültige Teile', () => {
  const ids = new Set();
  for (const l of LAYERS) {
    assert.ok(l.name && l.what && l.res && l.every && l.icon, l.id);
    assert.ok(!ids.has(l.id)); ids.add(l.id);
    for (const p of l.parts) assert.ok(/^[\w:-]+$/.test(p.id) && p.by && p.max >= 6 && p.max <= 9 && (p.wms || p.ext || p.eum), p.id);
  }
});

test('Erd-Daten: Bilder bearbeiten (PNG schreiben, weiche Ränder, Wolken, übereinanderlegen)', () => {
  const img = (w, h, f) => { const px = Buffer.alloc(w * h * 4); for (let i = 0; i < w * h; i++) px.set(f(i % w, Math.floor(i / w)), i * 4); return { w, h, px }; };
  // PNG hin und zurück
  const a = img(3, 2, (x, y) => [x * 10, y * 20, 5, 200]);
  const back = decodePng(encodePng(a));
  assert.deepEqual(back.at(2, 1), [20, 20, 5, 200]);
  assert.deepEqual(back.rgba().px, a.px);
  // Schwarz = kein Bild, daneben weich, weit weg voll
  const b = fixUp(img(30, 1, (x) => (x < 5 ? [0, 0, 0, 255] : [100, 120, 90, 255])), 'black');
  assert.equal(b.px[3], 0);
  assert.ok(b.px[5 * 4 + 3] > 0 && b.px[5 * 4 + 3] < 60);
  assert.equal(b.px[29 * 4 + 3], 255);
  // Kachelrand ohne Lücke bleibt voll
  assert.equal(feather(img(4, 4, () => [9, 9, 9, 255])).px[3], 255);
  // Wolken: klarer Himmel (dunkel) weg, hohe Wolke (hell) weiß und deckend
  const c = fixUp(img(2, 1, (x) => (x ? [250, 250, 250, 255] : [70, 70, 70, 255])), 'clouds');
  assert.equal(c.px[3], 0);
  assert.equal(c.px[7], 255);
  assert.ok(c.px[4] > 240);
  // oben deckt unten, durchsichtig oben lässt unten durch
  const m = compose([img(2, 1, () => [10, 10, 10, 255]), img(2, 1, (x) => (x ? [200, 0, 0, 255] : [0, 0, 0, 0]))]);
  assert.deepEqual([...m.px], [10, 10, 10, 255, 200, 0, 0, 255]);
  // Zeit der Wolken-Weltkarte aus der Liste von EUMETSAT
  const xml = '<Layer><Name>mumi:x</Name><Dimension name="time" units="ISO8601">2021-06-06T15:00:00.000Z/2026-12-19T15:00:00.000Z/PT3H</Dimension></Layer>';
  assert.deepEqual(eumTime(xml, 'mumi:x'), { from: '2021-06-06', latest: '2026-12-19T15:00:00Z' });
});
