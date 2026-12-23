import fs from 'node:fs';
import path from 'node:path';
import { cached, DATA_DIR, get, report } from '../util.js';
import { articleOf, landsIn, LANDS, lookUp, pickPlace, shortName } from './wikiplaces.js';

const HOUR = 3600e3, FILE = path.join(DATA_DIR, 'strikes.json');
export const FEEDS = [
  ['BBC News', 'https://feeds.bbci.co.uk/news/world/rss.xml'], ['Al Jazeera', 'https://www.aljazeera.com/xml/rss/all.xml'], ['DW', 'https://rss.dw.com/rdf/rss-en-world'], ['France 24', 'https://www.france24.com/en/rss'],
  ['The Guardian', 'https://www.theguardian.com/world/rss'], ['NPR', 'https://feeds.npr.org/1004/rss.xml'], ['Sky News', 'https://feeds.skynews.com/feeds/rss/world.xml'], ['CBS News', 'https://www.cbsnews.com/latest/rss/world'],
  ['ABC News (Australia)', 'https://www.abc.net.au/news/feed/51120/rss.xml'], ['UN News', 'https://news.un.org/feed/subscribe/en/news/all/rss.xml'],
];
report('strike-news', { name: 'News feeds (BBC, Al Jazeera, DW, France 24 and others)', what: 'Reports of strikes, shown when at least two newsrooms report it', every: 'every 5 min', link: 'https://www.bbc.co.uk/news/world' });

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const plain = (s = '') => {
  const open = (x) => x.replace(/&(?:#(\d+)|#x([\da-f]+)|(\w+));/gi, (m, d, h, n) => (d ? String.fromCodePoint(+d) : h ? String.fromCodePoint(parseInt(h, 16)) : ENT[n] ?? m));
  return open(open(s.replace(/<!\[CDATA\[|\]\]>/g, ''))).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
};
export function readFeed(xml, by) {
  return xml.split(/<item[\s>]/).slice(1).map((x) => {
    const tag = (n) => new RegExp(`<${n}(?:\\s[^>]*)?>([\\s\\S]*?)</${n}>`, 'i').exec(x)?.[1];
    return { by, title: plain(tag('title')), text: plain(tag('description')).slice(0, 500), link: plain(tag('link')), t: Date.parse(plain(tag('pubDate') ?? tag('dc:date'))) };
  }).filter((r) => r.title && /^https:\/\//.test(r.link) && Number.isFinite(r.t));
}

const WEAPON = /\b(?:air ?strikes?|air raids?|missiles?|rockets?|drones?|shelling|bombardment|bombings?|barrage|(?:russian|ukrainian|israeli|iranian|american|us|u\.s\.|saudi|turkish|pakistani|indian) attacks?)\b/i;
const ACTION = /\b(?:kill(?:s|ed|ing)?|dead|hits?|struck|slam(?:s|med)?|pound(?:s|ed)?|launch(?:es|ed)?|target(?:s|ed)?|destroy(?:s|ed)?|damag(?:es|ed)|wound(?:s|ed)?|injur(?:es|ed)|attack(?:s|ed)?|fire[sd]|bomb(?:s|ed)|strikes?)\b/i;
const DIRECT = /\b(?:strikes|struck|bombs|bombed|shells|shelled|strikes? (?:on|in|across|near|hits?|kill\w*|target\w*))\b/i;
const ONLY_WORDS = /\b(?:plan(?:s|ned|ning)?|cancel\w*|call(?:s|ed)? off|warn(?:s|ed|ing)?|threat\w*|could|would|may|might|should|if|whether|possible|potential|no immediate|fears?|consider\w*|prepar\w*|vow\w*|den(?:y|ies|ied)|avert\w*|anniversar\w*|inquiry|trial|court|lawsuit|sentenced|years? (?:ago|after|on|since)|cyber\w*|explain\w*|analysis|opinion|podcast|how|why|what|who|movie|film|halt\w*|paus\w*|stop\w*|oppos\w*|condemn\w*|demand\w*|oil price\w*|stocks?|markets?|deal|agreement|accord|balance|chord|tests?|tested|test-fires?|into (?:the )?sea|toward (?:the )?sea|spacex|nasa|satellites?|orbit|ceasefire holds?|files reveal)\b|\bin (?:19|20)\d\d\b/i;
const NATURE = /\b(?:earthquakes?|quake|storms?|hurricane|typhoon|cyclone|tornado|lightning|asteroid|meteor\w*|birds?|iceberg|tsunami|flood\w*|avalanche|landslide)\b/i;
const WORK = /\b(?:unions?|workers?|walkouts?|pay|wages?|teachers?|doctors?|nurses?|rail|trains?|pilots?|crew|airlines?|bus|drivers?|students?|general strike|hunger|strike action|picket\w*|pensions?|baseball|football|striker|penalty|strike out)\b/i;
export function isStrike(title) {
  if (ONLY_WORDS.test(title) || NATURE.test(title)) return false;
  const weapon = WEAPON.test(title);
  if (!weapon && WORK.test(title) && !/\bkill/i.test(title)) return false;
  return (weapon && ACTION.test(title)) || DIRECT.test(title);
}

const TOKEN = /(?<=\b(?:in|at|near|on|outside|hits?|strikes?|struck|slams?|targets?|pounds?|into|across|of|and)\s+(?:the\s+)?)\p{Lu}[\p{L}'’-]+(?:\s+\p{Lu}[\p{L}'’-]+){0,2}/gu;
const FIRST = /^\p{Lu}[\p{L}'’-]+(?=\s+(?:hit|struck|rocked|attacked|bombed|under)\b)/u;
export function namesIn(text) {
  const lands = landsIn(text), free = (a, b) => !lands.some((l) => l.at < b && l.end > a);
  return [...lands, ...[...text.matchAll(TOKEN), ...text.matchAll(new RegExp(FIRST, 'gu'))].filter((m) => free(m.index, m.index + m[0].length)).map((m) => ({ title: m[0].replace(/['’]s$/, ''), at: m.index, end: m.index + m[0].length, loose: true, token: true }))];
}
const LAND_NAME = new Map([...LANDS].map(([name, cc]) => [cc, name]).reverse());
export const landArticle = (cc) => (cc ? articleOf(LAND_NAME.get(cc) ?? '') : null);
export function placeIn(r, places) {
  const of = (text) => pickPlace(text, namesIn(text).filter((l) => !l.token || (places[l.title]?.lat != null && places[l.title].size !== 'house')), places, 1.5);
  const a = of(r.title), b = of(r.text);
  if (a && a.size === 'country' && b && b.cc === a.cc && b.size !== 'country') return b;
  return a ?? b;
}

export function gather(state, reports, now) {
  const all = state.map((c) => ({ ...c, seen: { ...c.seen } }));
  for (const r of [...reports].sort((a, b) => a.t - b.t)) {
    if (now - r.t > 24 * HOUR || r.t > now + HOUR || all.some((c) => Object.values(c.seen).some((x) => x.link === r.link))) continue;
    const key = r.spot.cc ?? r.spot.name;
    let c = all.find((x) => x.key === key && r.t - x.first < 24 * HOUR && r.t > x.first - 6 * HOUR && r.t - x.last < 10 * HOUR);
    if (!c) all.push(c = { id: `strike-${key.replace(/\W+/g, '-')}-${new Date(r.t).toISOString().slice(0, 13)}`, key, first: r.t, last: r.t, t: null, seen: {} });
    c.first = Math.min(c.first, r.t); c.last = Math.max(c.last, r.t);
    if (!c.seen[r.by] || c.seen[r.by].t < r.t) c.seen[r.by] = { title: r.title, link: r.link, t: r.t, spot: r.spot };
    if (c.t == null && Object.keys(c.seen).length > 1) c.t = r.t;
  }
  return all.filter((c) => now - c.last < 30 * HOUR);
}
export function show(c, places) {
  const seen = Object.entries(c.seen).sort((a, b) => b[1].t - a[1].t);
  if (seen.length < 2 || c.t == null) return null;
  const votes = new Map();
  for (const [, x] of seen) if (x.spot.size !== 'country') votes.set(x.spot.name, (votes.get(x.spot.name) ?? 0) + 1);
  const [top, n] = [...votes].sort((a, b) => b[1] - a[1])[0] ?? [], land = places[landArticle(seen[0][1].spot.cc)];
  const spot = top && ((n > 1 && n > seen.length / 2) || land?.lat == null) ? seen.find(([, x]) => x.spot.name === top)[1].spot : land?.lat != null ? { ...land, name: land.name } : seen[0][1].spot;
  const [, best] = seen.find(([, x]) => x.spot.name === spot.name) ?? seen[0];
  return { id: c.id, kind: 'strike', level: seen.length >= 4 ? 'red' : 'orange', t: c.t, head: best.title, link: best.link, by: seen.map(([by]) => by), place: shortName(spot.name), placeDe: shortName(spot.de), cc: spot.cc ?? null, size: spot.size, lat: spot.lat, lon: spot.lon };
}

let state = null;
export async function strikes(now = Date.now()) {
  const e = await cached('strike-news', 5 * 60e3, async () => {
    if (!state) { try { state = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { state = []; } }
    const got = await Promise.allSettled(FEEDS.map(([by, url]) => get(url, { type: 'text', timeout: 15000 }).then((xml) => readFeed(xml, by))));
    const fine = got.filter((g) => g.status === 'fulfilled' && g.value.length);
    if (!fine.length) throw new Error('no feed answered');
    const reports = fine.flatMap((g) => g.value).filter((r) => now - r.t < 24 * HOUR && isStrike(r.title));
    const places = await lookUp(reports.flatMap((r) => [...namesIn(r.title), ...namesIn(r.text)].map((l) => l.title)));
    const placed = reports.map((r) => ({ ...r, spot: placeIn(r, places) })).filter((r) => r.spot).map((r) => ({ ...r, spot: { name: r.spot.name, de: r.spot.de, cc: r.spot.cc, size: r.spot.size, lat: r.spot.lat, lon: r.spot.lon } }));
    state = gather(state, placed, Date.now());
    fs.writeFileSync(FILE, JSON.stringify(state));
    const more = await lookUp(state.map((c) => landArticle(Object.values(c.seen)[0].spot.cc)).filter(Boolean));
    return { feeds: fine.length, list: state.map((c) => show(c, more)).filter(Boolean) };
  }, { retry: 3 * 60e3 });
  report('strike-news', { ok: !e.error, last: e.time, count: e.value.list.length, error: e.error?.message ?? null });
  return e.value.list.filter((s) => Date.now() - s.t < 24 * HOUR);
}
