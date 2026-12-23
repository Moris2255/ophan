import test from 'node:test';
import assert from 'node:assert/strict';
const { clean, dated, groupOf, pageOf, placeDay, planKind, plans, readDay, spread, stories, together } = await import('../server/sources/events.js');
const { gather, isStrike, namesIn, placeIn, readFeed, show } = await import('../server/sources/strikes.js');
const { landOf, pickPlace, shortName, sizeOf } = await import('../server/sources/wikiplaces.js');

const P = {
  Sanaa: { lat: 15.3, lon: 44.2, size: 'town', cc: 'YE', name: 'Sanaa' }, Yemen: { lat: 15.5, lon: 48, size: 'country', cc: 'YE', name: 'Yemen' }, Iran: { lat: 32, lon: 53, size: 'country', cc: 'IR', name: 'Iran', de: 'Iran' }, Isfahan: { lat: 32.6, lon: 51.7, size: 'town', cc: 'IR', name: 'Isfahan' },
  Israel: { lat: 31, lon: 35, size: 'country', cc: 'IL', name: 'Israel' }, Ukraine: { lat: 49, lon: 32, size: 'country', cc: 'UA', name: 'Ukraine', de: 'Ukraine' }, Russia: { lat: 66, lon: 94, size: 'country', cc: 'RU', name: 'Russia' }, Kyiv: { lat: 50.4, lon: 30.5, size: 'town', cc: 'UA', name: 'Kyiv' },
  Senegal: { lat: 14, lon: -14, size: 'country', cc: 'SN', name: 'Senegal' }, 'International Monetary Fund': { lat: 38.9, lon: -77, size: 'house', cc: 'US', name: 'International Monetary Fund' }, 'United States': { lat: 40, lon: -100, size: 'country', cc: 'US', name: 'United States' },
};
const WIKI = `{{Current events|year=2026}}
<!-- All news items below this line -->
'''Armed conflicts and attacks'''
*[[Yemeni civil war (2014–present)|Yemeni civil war]]
**At least 17 people are killed by an attack in [[Sanaa]], [[Yemen]]. [https://example.org/a (Reuters)] [https://example.org/b (''Al Jazeera'')]
'''Business and economy'''
*The [[International Monetary Fund]] approves a [[US$]]2&nbsp;billion loan for [[Senegal]]. [https://example.org/c (AFP)]
*Only a heading without a source`;

test('Ereignisse: eine Wikipedia-Seite wird zu Meldungen mit Thema und Quelle', () => {
  const l = readDay(WIKI, '2026-12-22');
  assert.equal(l.length, 2);
  assert.equal(l[0].g, 'conflict');
  assert.equal(l[0].text, 'At least 17 people are killed by an attack in Sanaa, Yemen.');
  assert.deepEqual(l[0].sources.map((s) => s.name), ['Reuters', 'Al Jazeera']);
  assert.equal(l[0].topics[0].text, 'Yemeni civil war');
  assert.equal(l[1].text, 'The International Monetary Fund approves a US$2 billion loan for Senegal.');
  assert.equal(clean('{{convert|5|km|mi}} near [[A (b)|A]]n').text, '5 km near An');
  assert.equal(groupOf('Law and crime'), 'crime');
  assert.equal(pageOf('2026-12-03'), 'Portal:Current events/2026 December 3');
});

test('Ereignisse: der Ort ist da, wo es passiert, nicht wo die Behörde sitzt', () => {
  const s = stories(readDay(WIKI, '2026-12-22'), P);
  assert.deepEqual(s.map((x) => x.place), ['Sanaa', 'Senegal']);
  assert.equal(s[0].title, 'Yemeni civil war');
  assert.equal(sizeOf('Sanaa', 'Capital and largest city of Yemen'), 'town');
  assert.equal(sizeOf('Darfur', 'Region of western Sudan'), 'region');
  assert.equal(sizeOf('IMF', 'Financial institution and UN specialized agency', 'landmark'), 'house');
  assert.equal(landOf('Country in West Africa', 'NG'), 'NG');
  assert.equal(landOf('Capital and largest city of Serbia', 'XX'), 'RS');
  assert.equal(shortName('Buffalo, New York'), 'Buffalo');
  assert.equal(pickPlace('Nothing here', [], P), null);
});

test('Ereignisse: Tage, gleiche Orte und Doppeltes', () => {
  const s = [{ id: 'a', day: '2026-12-23' }, { id: 'b', day: '2026-12-22' }, { id: 'c', day: '2026-12-20' }, { id: 'd', day: '2026-12-10' }];
  assert.deepEqual(dated(s, '2026-12-23').map((x) => x.when), ['today', 'yesterday', 'older']);
  const two = spread([{ lat: 1, lon: 2, size: 'town' }, { lat: 1, lon: 2, size: 'town' }]);
  assert.notDeepEqual([two[0].lat, two[0].lon], [two[1].lat, two[1].lon]);
  const news = { kind: 'news', g: 'conflict', when: 'today', cc: 'UA', about: ['Grammy Awards'] };
  const left = together([news, { kind: 'strike', cc: 'UA' }, { kind: 'strike', cc: 'IR' }, { kind: 'plan', when: 'today', wiki: 'https://en.wikipedia.org/wiki/Grammy_Awards' }, { kind: 'plan', when: 'soon', wiki: 'https://en.wikipedia.org/wiki/Grammy_Awards' }]);
  assert.deepEqual(left.map((x) => x.kind), ['news', 'strike', 'plan']);
});

test('Ereignisse: geplante Termine nach Ort und Ortszeit, Serien und Saisons fallen weg', () => {
  assert.equal(planKind(['award ceremony']), 'culture');
  assert.equal(planKind(['snooker tournament']), 'sport');
  assert.equal(planKind(['Serbian presidential election']), 'politics');
  assert.equal(planKind(['television series']), null);
  assert.equal(planKind(['sports season']), null);
  const e = (id) => ({ value: `http://www.wikidata.org/entity/${id}` }), row = (id, k, v) => ({ e: e(id), k: { value: k }, v: { value: v } });
  const dates = [{ e: e('Q1'), from: { value: '2027-02-07T00:00:00Z' }, links: { value: '9' } }];
  const facts = [row('Q1', 'en', '69th Annual Grammy Awards'), row('Q1', 'cls', 'http://www.wikidata.org/entity/Q2'), row('Q1', 'loc', 'http://www.wikidata.org/entity/Q3')];
  const more = [row('Q2', 'en', 'award ceremony'), row('Q3', 'at', 'Point(-118.267 34.043)'), row('Q3', 'en', 'Crypto.com Arena'), row('Q3', 'in', 'US')];
  const at = (iso) => plans({ dates, facts, more }, Date.parse(iso))[0];
  assert.equal(at('2027-02-08T03:00:00Z').when, 'today');
  assert.equal(at('2027-02-03T12:00:00Z').when, 'soon');
  assert.equal(at('2027-02-09T12:00:00Z'), undefined);
  assert.equal(at('2027-01-20T12:00:00Z'), undefined);
  assert.equal(at('2027-02-08T03:00:00Z').place, 'Crypto.com Arena');
  assert.equal(placeDay(-118, Date.parse('2027-02-08T03:00:00Z')), '2027-02-07');
});

test('Angriffe: echte Meldungen ja, Pläne, Streiks und Wetter nein', () => {
  for (const s of ['US strikes Iranian nuclear site at Isfahan', 'Russian missiles slam Ukraine hours before Christmas ceasefire', 'Israeli airstrike kills 12 in Beirut', 'Russian attacks on Ukraine kill at least 19 people before Christmas truce', 'Tehran hit by missiles', 'Israeli strike kills aid workers in Gaza']) assert.ok(isStrike(s), s);
  for (const s of ['Oil price falls after Trump says no immediate plans for strikes on Iran', 'Netanyahu says decision to cancel Iran strike was wrong', 'Trump strikes deal with Iran', 'Rail workers strike in France over pay', 'Strikes in France over pensions', 'Earthquake strikes Japan', 'Lightning strikes tower', 'North Korea fires ballistic missile into sea', 'SpaceX launches rocket from Florida',
    'Blair and Bush caught short by strikes on Iraq in 2001, files reveal', 'Iran warns of painful revenge after missile attacks', 'Australia hit by cyber attack', 'What we know about the missile attack']) assert.ok(!isStrike(s), s);
});

test('Angriffe: gemeint ist das getroffene Land, nicht der Angreifer', () => {
  const at = (title, text = '') => placeIn({ title, text }, P)?.name;
  assert.equal(at('Russia strikes Ukraine ahead of truce'), 'Ukraine');
  assert.equal(at('Israel strikes Iran'), 'Iran');
  assert.equal(at('US strikes Iranian nuclear site at Isfahan'), 'Isfahan');
  assert.equal(at('Kyiv hit by Russian missiles'), 'Kyiv');
  assert.equal(at('Russian strikes kill 14 in Ukraine', 'A sustained attack on Kyiv cut power.'), 'Kyiv');
  assert.ok(namesIn('Attack in Isfahan').some((l) => l.title === 'Isfahan'));
});

test('Angriffe: erst ab zwei Redaktionen, danach immer dieselbe Kennung', () => {
  const t = Date.parse('2026-12-23T10:00:00Z'), r = (by, min, spot = P.Iran) => ({ by, title: `${by} title`, link: `https://x.org/${by}${min}`, t: t + min * 60e3, spot });
  const one = gather([], [r('BBC News', 0)], t + 600e3);
  assert.equal(show(one[0], P), null);
  const two = gather(one, [r('BBC News', 0), r('DW', 20)], t + 1800e3), a = show(two[0], P);
  assert.equal(two.length, 1);
  assert.equal(a.t, t + 20 * 60e3);
  assert.equal(a.level, 'orange');
  assert.equal(a.place, 'Iran');
  const more = gather(two, [r('DW', 20), r('NPR', 60), r('Sky News', 70), r('CBS News', 5, P.Ukraine)], t + 7200e3);
  assert.equal(more.length, 2);
  assert.equal(more[0].id, two[0].id);
  assert.equal(show(more[0], P).level, 'red');
  assert.equal(show(more[0], P).t, a.t);
  assert.equal(gather(more, [], t + 40 * 3600e3).length, 0);
});

test('Angriffe: RSS und RDF lesen, kaputte Einträge fallen weg', () => {
  const x = readFeed('<rss><item><title><![CDATA[A &amp; B]]></title><description>&lt;p&gt;Hi&lt;/p&gt;</description><link>https://x.org/1</link><pubDate>Wed, 23 Dec 2026 10:00:00 GMT</pubDate></item><item rdf:about="x"><title>C</title><link>https://x.org/2</link><dc:date>2026-12-23T11:00:00Z</dc:date></item><item><title>D</title><link>javascript:1</link><pubDate>Wed, 23 Dec 2026 10:00:00 GMT</pubDate></item></rss>', 'X');
  assert.deepEqual(x.map((i) => [i.title, i.text]), [['A & B', 'Hi'], ['C', '']]);
});
