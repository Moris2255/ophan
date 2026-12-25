import { get } from '../util.js';

const bbc = (x) => `https://feeds.bbci.co.uk/${x}/rss.xml`, nyt = (x) => `https://rss.nytimes.com/services/xml/rss/nyt/${x}.xml`, npr = (n) => `https://feeds.npr.org/${n}/rss.xml`, paper = (x) => `https://www.theguardian.com/${x}/rss`;
export const WORLD = [
  ['BBC News', bbc('news/world')], ['Al Jazeera', 'https://www.aljazeera.com/xml/rss/all.xml'], ['DW', 'https://rss.dw.com/rdf/rss-en-world'], ['France 24', 'https://www.france24.com/en/rss'],
  ['The Guardian', paper('world')], ['NPR', npr(1004)], ['Sky News', 'https://feeds.skynews.com/feeds/rss/world.xml'], ['CBS News', 'https://www.cbsnews.com/latest/rss/world'],
  ['ABC News (Australia)', 'https://www.abc.net.au/news/feed/51120/rss.xml'], ['UN News', 'https://news.un.org/feed/subscribe/en/news/all/rss.xml'],
  ['New York Times', nyt('World')], ['CBC', 'https://www.cbc.ca/webfeed/rss/rss-world'], ['PBS', 'https://www.pbs.org/newshour/feeds/rss/world'], ['Radio Free Europe', 'https://www.rferl.org/api/'],
  ['Euronews', 'https://www.euronews.com/rss?level=theme&name=news'], ['CNA', 'https://www.channelnewsasia.com/api/v1/rss-outbound-feed?_format=xml&category=6311'], ['Washington Post', 'https://feeds.washingtonpost.com/rss/world'],
  ['ABC News (US)', 'https://abcnews.go.com/abcnews/internationalheadlines'], ['NBC News', 'https://feeds.nbcnews.com/nbcnews/public/world'], ['The Independent', 'https://www.independent.co.uk/news/world/rss'], ['Kyiv Independent', 'https://kyivindependent.com/news-archive/rss/'],
  ['The Hindu', 'https://www.thehindu.com/news/international/feeder/default.rss'], ['South China Morning Post', 'https://www.scmp.com/rss/91/feed'], ['AllAfrica', 'https://allafrica.com/tools/headlines/rdf/latest/headlines.rdf'], ['MercoPress', 'https://en.mercopress.com/rss/'],
  ['BBC News', bbc('news/world/europe')], ['BBC News', bbc('news/world/middle_east')], ['BBC News', bbc('news/world/africa')], ['BBC News', bbc('news/world/asia')], ['BBC News', bbc('news/world/latin_america')], ['The Guardian', paper('world/ukraine')],
].map(([by, url]) => ({ by, url, g: null }));

const topic = (g, list) => list.map(([by, url]) => ({ by, url, g }));
export const TOPICS = [
  ...topic('military', [['Defense News', 'https://www.defensenews.com/arc/outboundfeeds/rss/?outputType=xml'], ['Breaking Defense', 'https://breakingdefense.com/feed/'], ['Naval News', 'https://www.navalnews.com/feed/'], ['UK Defence Journal', 'https://ukdefencejournal.org.uk/feed/'], ['The War Zone', 'https://www.twz.com/feed']]),
  ...topic('culture', [['BBC News', bbc('news/entertainment_and_arts')], ['The Guardian', paper('culture')], ['New York Times', nyt('Arts')], ['NPR', npr(1008)], ['DW', 'https://rss.dw.com/rdf/rss-en-cul'], ['France 24', 'https://www.france24.com/en/culture/rss'], ['ARTnews', 'https://www.artnews.com/feed/'],
    ['The Art Newspaper', 'https://www.theartnewspaper.com/rss.xml'], ['Variety', 'https://variety.com/feed/'], ['Euronews', 'https://www.euronews.com/rss?level=vertical&name=culture'], ['Billboard', 'https://www.billboard.com/feed/'], ['Smithsonian', 'https://www.smithsonianmag.com/rss/latest_articles/']]),
  ...topic('sport', [['BBC News', bbc('sport')], ['The Guardian', paper('uk/sport')], ['France 24', 'https://www.france24.com/en/sport/rss'], ['ESPN', 'https://www.espn.com/espn/rss/news'], ['CBS News', 'https://www.cbssports.com/rss/headlines/'], ['Sky News', 'https://www.skysports.com/rss/12040'], ['DW', 'https://rss.dw.com/rdf/rss-en-sports']]),
  ...topic('science', [['BBC News', bbc('news/science_and_environment')], ['BBC News', bbc('news/health')], ['BBC News', bbc('news/technology')], ['The Guardian', paper('science')], ['New York Times', nyt('Science')], ['NPR', npr(1007)], ['Phys.org', 'https://phys.org/rss-feed/breaking/'], ['Ars Technica', 'https://feeds.arstechnica.com/arstechnica/science'], ['ScienceDaily', 'https://www.sciencedaily.com/rss/top/science.xml']]),
  ...topic('business', [['BBC News', bbc('news/business')], ['The Guardian', paper('business')], ['New York Times', nyt('Business')], ['CNBC', 'https://search.cnbc.com/rs/search/combinedcms/view.xml?partnerId=wrss01&id=100727362'], ['NPR', npr(1006)], ['DW', 'https://rss.dw.com/rdf/rss-en-bus']]),
  ...topic('politics', [['BBC News', bbc('news/politics')], ['The Guardian', paper('politics')], ['NPR', npr(1014)]]),
  ...topic('crime', [['OCCRP', 'https://www.occrp.org/en/feed'], ['The Guardian', paper('law')]]),
];

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', ndash: '–', mdash: '—', hellip: '…' };
const plain = (s = '') => {
  const open = (x) => x.replace(/&(?:#(\d+)|#x([\da-f]+)|(\w+));/gi, (m, d, h, n) => (d ? String.fromCodePoint(+d) : h ? String.fromCodePoint(parseInt(h, 16)) : ENT[n] ?? m));
  return open(open(s.replace(/<!\[CDATA\[|\]\]>/g, ''))).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
};
export function readFeed(xml, by) {
  return xml.split(/<item[\s>]/).slice(1).map((x) => {
    const tag = (n) => new RegExp(`<${n}(?:\\s[^>]*)?>([\\s\\S]*?)</${n}>`, 'i').exec(x)?.[1];
    const tags = [...x.matchAll(/<category([^>]*)>([\s\S]*?)<\/category>/gi)].slice(0, 12), geo = tags.filter((m) => /nyt_geo/.test(m[1])).map((m) => plain(m[2]));
    return { by, title: plain(tag('title')), text: plain(tag('description')).slice(0, 500), link: plain(tag('link')), t: Date.parse(plain(tag('pubDate') ?? tag('dc:date'))), ...(tags.length && { tags: tags.filter((m) => !/nyt_(?:geo|per|org)/.test(m[1])).map((m) => plain(m[2])).filter(Boolean) }), ...(geo.length && { geo }) };
  }).filter((r) => r.title && /^https:\/\//.test(r.link) && Number.isFinite(r.t));
}

const seen = new Map();
async function read({ by, url, g }) {
  const old = seen.get(url);
  if (old && Date.now() - old.at < (g ? 19 : 4) * 60e3) return old.list;
  const got = await get(url, { type: 'text', timeout: 15000, since: old?.since ?? {} });
  if (got.same) { old.at = Date.now(); return old.list; }
  const list = readFeed(got.body, by).map((r) => (g ? { ...r, g } : r));
  seen.set(url, { since: got.since, list, at: Date.now() });
  return list;
}
export async function readAll(feeds) {
  const got = await Promise.allSettled(feeds.map(read)), fine = got.filter((x) => x.status === 'fulfilled' && x.value.length);
  if (!fine.length) throw new Error('no feed answered');
  return { feeds: fine.length, list: fine.flatMap((x) => x.value) };
}
