import test from 'node:test';
import assert from 'node:assert/strict';
const { build, cluster, placeStory, topicOf, weigh } = await import('../server/sources/stories.js');
const { blend } = await import('../server/sources/events.js');
const { readFeed, TOPICS, WORLD } = await import('../server/sources/newsrooms.js');
const { gather, isStrike, show } = await import('../server/sources/strikes.js');

const land = (name, cc, lat, lon) => ({ name, cc, lat, lon, size: 'country' }), town = (name, cc, lat, lon) => ({ name, cc, lat, lon, size: 'town' });
const P = {
  Ukraine: land('Ukraine', 'UA', 49, 32), Kyiv: town('Kyiv', 'UA', 50.4, 30.5), Russia: land('Russia', 'RU', 66, 94), Spain: land('Spain', 'ES', 40, -3), Israel: land('Israel', 'IL', 31, 35), 'United States': land('United States', 'US', 40, -100), Netherlands: land('Netherlands', 'NL', 52, 5.5),
  'Vatican City': land('Vatican City', 'VA', 41.9, 12.4), Kenya: land('Kenya', 'KE', 0, 38), Iran: land('Iran', 'IR', 32, 53), Japan: land('Japan', 'JP', 36, 138),
};
const T = Date.parse('2026-12-24T12:00:00Z');
const r = (by, title, more = {}) => ({ by, title, text: '', link: `https://x.org/${encodeURIComponent(by + title)}`, t: T, ...more });
const NEWS = [
  r('BBC News', 'Spain boycotts 2027 Eurovision contest over Israel participation'), r('DW', 'Spain to boycott Eurovision for second year in a row', { t: T + 1e6 }), r('CBC', 'Spain confirms Eurovision 2027 boycott over Israel', { t: T + 2e6 }),
  r('NPR', 'Kenya declares end of Ebola outbreak after 42 days'), r('PBS', 'Kenya declared Ebola-free after 42 days with no new infections', { t: T + 1e6 }),
  ...['Harbour bridge closes for repairs', 'Farmers celebrate record olive harvest', 'Chess prodigy beats grandmaster', 'Airline adds new route to Lima', 'Bakery wins bread prize', 'Penguins return to rocky shore', 'Library reopens after renovation', 'Ferry timetable changes in January', 'Volcano trail attracts hikers', 'Orchestra plays in subway', 'Rare orchid blooms at night', 'Village builds wooden tower'].map((x) => r('Phys.org', x)),
  r('Variety', 'New museum of film music opens in Kyiv', { g: 'culture' }), r('The Guardian', 'Hope House review: a debut novel set in Japan', { g: 'culture' }), r('CBS News', 'Small town council in Japan argues about a road'),
];

test('Nachrichten: gleiche Geschichte aus mehreren Redaktionen wird ein Eintrag', () => {
  const groups = cluster(NEWS).map((c) => c.map((x) => x.by).sort());
  assert.ok(groups.some((g) => g.join() === 'BBC News,CBC,DW'));
  assert.ok(groups.some((g) => g.join() === 'NPR,PBS'));
});

test('Nachrichten: Thema, Ort, Größe und feste Kennung', () => {
  const ids = new Map(), out = build(NEWS, P, ids), song = out.find((x) => x.cc === 'ES'), again = build([...NEWS, r('Euronews', 'Spain boycotts Eurovision 2027 contest over Israel', { t: T - 5e6 })], P, ids).find((x) => x.cc === 'ES');
  assert.deepEqual([song.g, song.n, song.weight], ['culture', 3, 2]);
  assert.equal(again.id, song.id);
  assert.equal(again.n, 4);
  assert.deepEqual([out.find((x) => x.cc === 'KE').g, out.find((x) => x.cc === 'KE').weight], ['science', 2]);
  const small = out.find((x) => x.place === 'Kyiv');
  assert.deepEqual([small.g, small.n, small.weight], ['culture', 1, 1]);
  assert.ok(!out.some((x) => x.cc === 'JP'));
});

test('Nachrichten: Themen erkennen', () => {
  const of = (title, g) => topicOf([r('X', title, g && { g })]);
  assert.equal(of('Japan approves record defence budget for new destroyers'), 'military');
  assert.equal(of('Six killed as earthquake hits northern Japan'), 'accident');
  assert.equal(of('Dutch court jails man for fraud'), 'crime');
  assert.equal(of('Central bank raises interest rates as inflation climbs'), 'business');
  assert.equal(of('Trade war hits shares and exports'), 'business');
  assert.equal(of('Russian drone strike kills two in Kyiv'), 'conflict');
  assert.equal(of('Parliament votes on new prime minister'), 'politics');
});

test('Nachrichten: der Ort ist, wo es passiert, nicht jedes genannte Land', () => {
  const at = (title, g = 'politics', text = '') => placeStory(r('X', title, { text }), P, g)?.name;
  assert.equal(at("Spain boycotts Eurovision over Israel's participation", 'culture'), 'Spain');
  assert.equal(at('Pope Leo calls for peace on Christmas Eve', 'culture'), 'Vatican City');
  assert.equal(at('Pentagon approves more flights', 'military'), 'United States');
  assert.equal(at('Dutch court bans smart glasses', 'crime'), 'Netherlands');
  assert.equal(at('Russian drones hit homes in Ukraine', 'conflict'), 'Ukraine');
  assert.equal(at('Cloud company buys rival', 'business'), undefined);
});

test('Nachrichten: ab wann etwas groß ist', () => {
  assert.deepEqual([weigh('culture', 1), weigh('culture', 2), weigh('culture', 5)], [1, 2, 3]);
  assert.deepEqual([weigh('politics', 2), weigh('politics', 3), weigh('politics', 6)], [1, 2, 3]);
});

test('Nachrichten: Wikipedia und Redaktionen zeigen dasselbe nicht doppelt', () => {
  const wiki = { id: 'w', kind: 'news', g: 'science', cc: 'KE', title: null, about: [], news: [{ day: '2026-12-24', text: 'Kenya declares the end of its Ebola outbreak after 42 days without new infections.', by: ['Reuters'], link: null }] };
  const other = { id: 'o', kind: 'news', g: 'politics', cc: 'KE', title: null, about: [], news: [{ day: '2026-12-24', text: 'Parliament passes a new road tax.', by: ['Reuters'], link: null }] };
  const story = { id: 's', kind: 'story', g: 'science', cc: 'KE', n: 6, weight: 3, title: 'Kenya Ebola-free', links: ['https://x.org/1'], text: '', news: [{ day: '2026-12-24', text: 'Kenya declared Ebola-free after 42 days with no new infections', by: ['PBS'], link: 'https://x.org/1', room: true }] };
  const strike = { id: 'k', kind: 'strike', g: 'conflict', cc: 'UA', links: ['https://x.org/2'], news: [] }, same = { ...story, id: 's2', g: 'conflict', cc: 'UA', links: ['https://x.org/2'], title: 'Kyiv hit' };
  const out = blend([wiki, other, story, strike, same]);
  assert.deepEqual(out.map((x) => x.id).sort(), ['k', 'o', 'w']);
  const w = out.find((x) => x.id === 'w');
  assert.deepEqual([w.weight, w.n, w.news.length], [3, 6, 2]);
  assert.equal(out.find((x) => x.id === 'o').weight, 2);
  assert.ok(out.every((x) => !('links' in x)));
});

test('Nachrichten: der Angriff auf Kiew kurz vor der Waffenruhe wird erkannt', () => {
  for (const s of ['Deadly strike on Kyiv damages homes and school ahead of ceasefire', 'Deadly Russian Strikes Hit Kyiv Hours Before Planned Christmas Cease-Fire', "On The Eve Of Christmas Cease-Fire At Least 19 Killed In Russia's Strikes Across Ukraine", 'Russia Attacks Ukraine Ahead of Christmas Truce',
    'Christmas ceasefire begins after hourslong Russian barrage on Ukraine', 'Russian attack kills two, threatening fragile truce with Ukraine']) assert.ok(isStrike(s), s);
  for (const s of ['Deadly attack on Christmas market in Germany kills six', 'Six killed in Germany market attack', 'Massive strikes across Belgium', 'Massive strikes hit France', 'France attacks Germany over budget', 'Russia and Ukraine accuse each other of violating Christmas ceasefire', 'Lightning strike kills six in South Africa',
    'Israel warns of deadly strikes on Iran', 'Christmas truce takes hold in Ukraine a day after Russian strikes kill 20']) assert.ok(!isStrike(s), s);
  const at = (by, title, min) => ({ by, title, link: `https://x.org/${min}`, t: T + min * 60e3, spot: P.Kyiv });
  const s = show(gather([], [at('New York Times', 'Russia Attacks Ukraine Ahead of Christmas Truce', 0), at('BBC News', 'Deadly strike on Kyiv damages homes and school ahead of ceasefire', 9)], T + 60 * 3600e3)[0], P);
  assert.deepEqual([s.place, s.head], ['Kyiv', 'Deadly strike on Kyiv damages homes and school ahead of ceasefire']);
});

test('Nachrichten: Quellen sind verschlüsselt, eindeutig und mit Orts-Stichwort lesbar', () => {
  const all = [...WORLD, ...TOPICS];
  assert.equal(new Set(all.map((f) => f.url)).size, all.length);
  assert.ok(all.every((f) => f.url.startsWith('https://') && f.by));
  const [x] = readFeed('<item><title>A</title><link>https://x.org/1</link><pubDate>Wed, 23 Dec 2026 10:00:00 GMT</pubDate><category domain="http://www.nytimes.com/namespaces/keywords/nyt_geo">Finland</category><category>Film</category></item>', 'X');
  assert.deepEqual([x.geo, x.tags], [['Finland'], ['Film']]);
});
