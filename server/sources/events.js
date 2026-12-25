import { createHash } from 'node:crypto';
import { cached, get, report } from '../util.js';
import { calledNow, gap, landsIn, LANDS, lookUp, pickPlace, shortName } from './wikiplaces.js';
import { strikes } from './strikes.js';
import { alike, stories as reported, vectors } from './stories.js';
import { whatIsReady } from './severe.js';

report('wiki-events', { name: 'Wikipedia: Current events', what: 'News of the last days, each with a link to the newspaper', every: 'every 15 min', link: 'https://en.wikipedia.org/wiki/Portal:Current_events' });
report('wikidata-events', { name: 'Wikidata', what: 'Planned events: award shows, tournaments, elections, festivals', every: 'every 6 h', link: 'https://www.wikidata.org' });

const DAY = 24 * 3600e3, DAYS = 3, MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const dayOf = (ms) => new Date(ms).toISOString().slice(0, 10);
const localDay = (ms) => { const d = new Date(ms); return dayOf(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())); };
export const pageOf = (day) => `Portal:Current events/${+day.slice(0, 4)} ${MONTHS[+day.slice(5, 7) - 1]} ${+day.slice(8)}`;

const GROUPS = [
  [/armed conflict|attack/i, 'conflict'], [/disaster|accident/i, 'accident'], [/politic|election|international relation/i, 'politics'], [/law|crime/i, 'crime'],
  [/art|culture/i, 'culture'], [/sport/i, 'sport'], [/science|technolog|health|environment/i, 'science'], [/business|econom/i, 'business'],
];
export const groupOf = (heading) => GROUPS.find(([re]) => re.test(heading))?.[1] ?? null;

const ENT = { nbsp: ' ', ndash: '–', mdash: '—', amp: '&', quot: '"', lt: '<', gt: '>', thinsp: ' ', minus: '−' };
export const entities = (s) => s.replace(/&(?:#(\d+)|#x([\da-f]+)|(\w+));/gi, (m, d, x, n) => (d ? String.fromCodePoint(+d) : x ? String.fromCodePoint(parseInt(x, 16)) : ENT[n.toLowerCase()] ?? m));
function templates(s) {
  for (let i = 0; i < 6 && s.includes('{{'); i++) s = s.replace(/\{\{([^{}]*)\}\}/g, (_, body) => {
    const [name, ...args] = body.split('|').map((x) => x.trim()), plain = args.filter((a) => !/^\w+\s*=/.test(a));
    if (/^(small|nowrap|nobr|ill|interlanguage link|abbr|tooltip|not a typo|sic|resize)$/i.test(name)) return plain[0] ?? '';
    if (/^(lang|transl|transliteration)$/i.test(name)) return plain.at(-1) ?? '';
    if (/^(convert|cvt)$/i.test(name)) return `${plain[0] ?? ''} ${plain[1] ?? ''}`;
    if (/^(us\$|usd|euro?|gbp|£|€)$/i.test(name)) return `${/^us/i.test(name) ? 'US$' : /^e/i.test(name) || name === '€' ? '€' : '£'}${plain[0] ?? ''}`;
    return '';
  });
  return s;
}
export function clean(raw) {
  const sources = [];
  let s = entities(templates(raw.replace(/<ref[^>]*\/>|<ref[\s\S]*?<\/ref>/gi, ''))).replace(/<[^>]+>/g, '').replace(/'{2,}/g, '');
  s = s.replace(/\[(https?:\/\/[^\s\]]+)\s*([^\]]*)\]/g, (_, url, name) => { sources.push({ url: url.replace(/^http:/, 'https:'), name: name.replace(/^\(+|\)+$/g, '').replace(/\[\[|\]\]/g, '').trim() || new URL(url).hostname.replace(/^www\./, '') }); return ''; });
  let text = '', at = 0;
  const links = [];
  for (const m of s.matchAll(/\[\[([^\]|]+)(?:\|([^\]]*))?\]\]/g)) {
    text += s.slice(at, m.index);
    const title = m[1].split('#')[0].replace(/_/g, ' ').trim(), name = (m[2] ?? m[1]).trim();
    if (!/^(file|image|category|:)/i.test(title)) { if (title) links.push({ title: calledNow(title[0].toUpperCase() + title.slice(1)), at: text.length, end: text.length + name.length }); text += name; }
    at = m.index + m[0].length;
  }
  text = (text + s.slice(at)).replace(/\s+$/, '');
  const lead = text.length - text.trimStart().length;
  return { text: text.trim(), links: links.map((l) => ({ ...l, at: l.at - lead, end: l.end - lead })), sources };
}

export function readDay(wiki, day) {
  const out = [];
  let g = null, path = [];
  for (const line of wiki.replace(/<!--[\s\S]*?-->/g, '').split('\n')) {
    const head = /^\s*(?:'''(.+?)(?:'{2,5})?|;\s*(.+?))\s*:?\s*$/.exec(line);
    if (head) { g = groupOf(head[1] ?? head[2]); path = []; continue; }
    const m = /^(\*+)\s*(.+)$/.exec(line);
    if (!m || !g) continue;
    const deep = m[1].length, c = clean(m[2]);
    path = path.filter((p) => p.deep < deep);
    if (!c.text) continue;
    if (c.sources.length) out.push({ day, g, topics: path.map(({ text, links }) => ({ text, links })), ...c });
    else path.push({ deep, ...c });
  }
  return out;
}

const fingerprint = (s) => createHash('sha1').update(s).digest('hex').slice(0, 12);
const topicOf = (item) => { const t = item.topics.at(-1), l = t?.links[0]; return t ? { title: l?.title ?? t.text, name: l ? t.text.slice(l.at, l.end) : t.text } : null; };
export const wanted = (items) => items.flatMap((i) => [...i.links, ...landsIn(i.text), ...i.topics.flatMap((t) => [...t.links, ...landsIn(t.text)])].map((l) => l.title));

export function placeOf(item, places) {
  const inside = (l) => item.links.some((x) => l.at < x.end && l.end > x.at && (places[x.title]?.lat != null || (l.end < x.end && !l.people)));
  const text = pickPlace(item.text, [...item.links, ...landsIn(item.text).filter((l) => !inside(l))], places);
  if (text?.score >= 2) return text;
  let best = text;
  for (const t of [...item.topics].reverse()) {
    const own = t.links.map((l) => places[l.title]).find((p) => p?.lat != null && p.size === 'house');
    if (own) return { ...own, score: 2 };
    const land = landsIn(t.text).map((l) => places[l.title]).find((p) => p?.lat != null);
    if (land && !best) best = { ...land, score: 1 };
  }
  return best;
}

const landIn = (text) => landsIn(text).map((l) => LANDS.get(l.title)).find(Boolean) ?? null;
export function stories(items, places) {
  const by = new Map();
  for (const item of items) {
    const p = placeOf(item, places);
    if (!p) continue;
    const topic = topicOf(item), id = `ev-${fingerprint(`${item.g}|${topic?.title ?? item.sources[0].url}|${p.name}`)}`;
    const news = { day: item.day, text: item.text, by: item.sources.map((s) => s.name), link: item.sources.find((s) => /^https:/.test(s.url))?.url ?? null };
    const old = by.get(id);
    if (old) { old.news.push(news); for (const l of item.links) old.about.add(l.title); continue; }
    by.set(id, {
      id, g: item.g, kind: 'news', title: topic?.name ?? null, titleDe: (topic && places[topic.title]?.de) ?? null, lat: p.lat, lon: p.lon, place: shortName(p.name), placeDe: shortName(p.de), cc: p.cc ?? (p.size === 'house' ? landIn(item.text) : null), size: p.size,
      news: [news], about: new Set([...item.links, ...item.topics.flatMap((t) => t.links)].map((l) => l.title)),
    });
  }
  return [...by.values()].map(({ news, ...s }) => {
    news.sort((a, b) => b.day.localeCompare(a.day));
    return { ...s, about: [...s.about], news: news.slice(0, 8), day: news[0].day };
  });
}
export function dated(list, today) {
  const ago = (x) => Math.round((Date.parse(today) - Date.parse(x.day)) / DAY);
  return list.filter((x) => ago(x) <= DAYS).map((x) => ({ ...x, when: ago(x) <= 0 ? 'today' : ago(x) === 1 ? 'yesterday' : 'older' }));
}
export function blend(list) {
  const wiki = list.filter((x) => x.kind === 'news').map((x) => ({ ...x, weight: 2 })), told = list.filter((x) => x.kind === 'story'), hits = new Set(list.filter((x) => x.kind === 'strike').flatMap((x) => x.links ?? []));
  const docs = vectors([...wiki.map((x) => [x.title ?? '', x.news.slice(0, 2).map((n) => n.text).join(' ')]), ...told.map((x) => [x.news.map((n) => n.text).join(' '), x.text ?? ''])]), left = [];
  told.forEach((s, i) => {
    if (s.links.filter((l) => hits.has(l)).length > s.links.length / 3) return;
    let best = null, top = s.n > 1 ? 0.18 : 0.3;
    wiki.forEach((w, j) => { const v = w.cc === s.cc ? alike(docs[j], docs[wiki.length + i]) : 0; if (v > top) { top = v; best = w; } });
    if (!best) { left.push(s); return; }
    best.weight = Math.max(best.weight, s.weight);
    best.n = (best.n ?? 0) + s.n;
    best.news = [best.news[0], ...s.news.slice(0, 3), ...best.news.slice(1)].slice(0, 8);
  });
  return [...wiki, ...left.map(({ links, text, ...x }) => x), ...list.filter((x) => x.kind !== 'news' && x.kind !== 'story').map(({ links, ...x }) => ({ ...x, weight: x.kind === 'strike' || links > 25 ? 3 : 2, ...(x.kind === 'plan' && { links }) }))];
}

async function news() {
  const e = await cached('events-news', 15 * 60e3, async () => {
    const now = Date.now(), days = Array.from({ length: DAYS + 2 }, (_, i) => dayOf(now + (1 - i) * DAY));
    const titles = new Map(days.map((d) => [pageOf(d), d]));
    const q = new URLSearchParams({ action: 'query', format: 'json', formatversion: '2', prop: 'revisions', rvprop: 'content', rvslots: 'main', titles: [...titles.keys()].join('|') });
    const d = await get(`https://en.wikipedia.org/w/api.php?${q}`, { timeout: 20000 });
    const items = (d.query?.pages ?? []).flatMap((p) => (p.revisions ? readDay(p.revisions[0].slots.main.content, titles.get(p.title)) : []));
    if (!items.length) throw new Error('empty list');
    const places = await lookUp(wanted(items)), missing = gap(), list = stories(items, places);
    if (missing && list.length < items.length / 2) throw missing;
    return list;
  }, { disk: true, retry: 60e3 }).catch((err) => { report('wiki-events', { ok: false, error: err.message }); throw err; });
  report('wiki-events', { ok: !e.error, last: e.time, count: e.value.length, error: e.error?.message ?? null });
  return dated(e.value, localDay(Date.now()));
}

const NEVER = /season|television|series|film|album|calendar|month|week|\bday of|legislative term|knockout|qualif|stage|wikimedia|wikiproject|\blist\b|video game|tour\b|discipline event|olympic sporting event|event edition \(by gender\)|census|holiday/i;
const PLANS = [
  ['politics', /election|referendum|summit|inauguration|plebiscite|conference|congress/i],
  ['culture', /award|ceremony|festival|contest|concert|exhibition|\bfair\b|expo|convention|carnival|parade|pageant|fashion|biennale/i],
  ['sport', /champion|tournament|\bcup\b|grand prix|sport|match|\bgame\b|games|\bfinal\b|bowl|olympic|\brace\b|rally|marathon|wrestling|martial arts|boxing|chess|regatta/i],
  ['science', /eclipse|transit of/i],
];
export function planKind(classes) {
  const all = classes.join(' / ');
  if (NEVER.test(all)) return null;
  return PLANS.find(([, re]) => re.test(all))?.[0] ?? null;
}
const id = (x) => x.value.split('/').pop();
const point = (s) => { const m = /^Point\((-?[\d.]+) (-?[\d.]+)\)$/i.exec(s ?? ''); return m ? { lon: +(+m[1]).toFixed(4), lat: +(+m[2]).toFixed(4) } : null; };
export const placeDay = (lon, now) => dayOf(now + (lon / 15) * 3600e3);
export function plans({ dates, facts, more }, now) {
  const table = (rows) => { const m = new Map(); for (const { e, k, v } of rows) { const o = m.get(id(e)) ?? {}; (o[k.value] ??= []).push(v.value); m.set(id(e), o); } return m; };
  const ev = table(facts), aux = table(more), out = new Map();
  for (const x of dates) {
    const key = id(x.e), f = ev.get(key), from = x.from.value.slice(0, 10), to = (x.to ?? x.from).value.slice(0, 10), links = +x.links.value;
    if (!f || out.has(key) || (!f.en && !f.de) || Date.parse(to) - Date.parse(from) > 190 * DAY) continue;
    const first = (k) => (f[k] ?? []).map((v) => aux.get(v.split('/').pop())).filter(Boolean);
    const g = planKind((f.cls ?? []).flatMap((v) => aux.get(v.split('/').pop())?.en ?? []));
    if (!g) continue;
    const spot = [...first('loc'), ...first('adm')].find((a) => a.at), land = first('land')[0], own = point(f.at?.[0]), exact = own ?? point(spot?.at[0]), at = exact ?? point(land?.at?.[0]);
    if (!at || (!exact && links < 4)) continue;
    const today = placeDay(at.lon, now), when = to < today ? 'over' : from <= today ? 'today' : 'soon';
    if (when === 'over' || Date.parse(from) - Date.parse(today) > 7 * DAY) continue;
    out.set(key, {
      id: `plan-${key}`, g, kind: 'plan', title: f.en?.[0] ?? f.de[0], titleDe: f.de?.[0] ?? null, ...at, place: (exact ? spot : land)?.en?.[0] ?? land?.en?.[0] ?? null, placeDe: (exact ? spot : land)?.de?.[0] ?? land?.de?.[0] ?? null,
      cc: land?.iso?.[0] ?? spot?.in?.[0] ?? null, size: exact ? 'town' : 'country', from, to, day: from, when, links, wiki: f.wen?.[0] ?? null, wikiDe: f.wde?.[0] ?? null, news: [],
    });
  }
  return [...out.values()];
}
const ask = async (query) => (await get(`https://query.wikidata.org/sparql?query=${encodeURIComponent(query)}`, { timeout: 45000, headers: { Accept: 'application/sparql-results+json' } })).results.bindings;
const stamp = (ms) => `"${dayOf(ms)}T00:00:00Z"^^xsd:dateTime`;
const between = (p, a, b) => `?e wdt:${p} ?from . hint:Prior hint:rangeSafe true . FILTER(?from >= ${stamp(a)} && ?from < ${stamp(b)}) ?e p:${p}/psv:${p} [ wikibase:timeValue ?from ; wikibase:timePrecision 11 ] .`;
const known = 'wikibase:sitelinks ?links . FILTER(?links >= 2)';
const values = (list) => `VALUES ?e { ${list.map((q) => `wd:${q}`).join(' ')} }`;
const branch = (prop, k) => `{ ?e ${prop} ?v . BIND("${k}" AS ?k) }`;
const labels = '{ ?e rdfs:label ?v . FILTER(LANG(?v) IN ("en","de")) BIND(LANG(?v) AS ?k) }';
const article = (l) => `{ ?v schema:about ?e ; schema:isPartOf <https://${l}.wikipedia.org/> . BIND("w${l}" AS ?k) }`;
async function planned() {
  const e = await cached('events-plans-2', 6 * 3600e3, async () => {
    const now = Date.now();
    const a = await ask(`SELECT DISTINCT ?e ?from ?links WHERE { ${between('P585', now - 2 * DAY, now + 9 * DAY)} ?e ${known} } LIMIT 600`);
    const b = await ask(`SELECT DISTINCT ?e ?from ?to ?links WHERE { ${between('P580', now - 60 * DAY, now + 9 * DAY)} ?e wdt:P582 ?to . FILTER(?to >= ${stamp(now - DAY)}) ?e ${known} } LIMIT 600`);
    const dates = [...b, ...a], ids = [...new Set(dates.map((x) => id(x.e)))].filter((x) => /^Q\d+$/.test(x)).slice(0, 400);
    if (!ids.length) throw new Error('empty list');
    const facts = [], more = [];
    for (let i = 0; i < ids.length; i += 100) facts.push(...await ask(`SELECT ?e ?k ?v WHERE { ${values(ids.slice(i, i + 100))} ${[branch('wdt:P31', 'cls'), branch('wdt:P276', 'loc'), branch('wdt:P131', 'adm'), branch('wdt:P17', 'land'), branch('wdt:P625', 'at'), labels, article('en'), article('de')].join(' UNION ')} }`));
    const extra = [...new Set(facts.filter((x) => ['cls', 'loc', 'adm', 'land'].includes(x.k.value)).map((x) => id(x.v)))].filter((x) => /^Q\d+$/.test(x));
    for (let i = 0; i < extra.length; i += 100) more.push(...await ask(`SELECT ?e ?k ?v WHERE { ${values(extra.slice(i, i + 100))} ${[branch('wdt:P625', 'at'), branch('wdt:P297', 'iso'), branch('wdt:P17/wdt:P297', 'in'), labels].join(' UNION ')} }`));
    return { dates, facts, more };
  }, { disk: true, retry: 30 * 60e3 }).catch((err) => { report('wikidata-events', { ok: false, error: err.message }); throw err; });
  const list = plans(e.value, Date.now());
  report('wikidata-events', { ok: !e.error, last: e.time, count: list.length, error: e.error?.message ?? null });
  return list;
}

const APART = { country: 0.8, region: 0.15, wide: 0.8, town: 0.02, house: 0.004 };
export function spread(list) {
  const spots = new Map();
  return list.map((x) => {
    const key = `${x.lat.toFixed(2)},${x.lon.toFixed(2)}`, n = spots.get(key) ?? 0;
    spots.set(key, n + 1);
    if (!n) return x;
    const a = n * 1.05, r = APART[x.size] * (1 + Math.floor((n - 1) / 6));
    return { ...x, lat: +Math.max(-89, Math.min(89, x.lat + r * Math.cos(a))).toFixed(4), lon: +(x.lon + r * Math.sin(a)).toFixed(4) };
  });
}
export function together(list) {
  const news = list.filter((x) => x.kind === 'news'), told = new Set(news.flatMap((x) => x.about)), fighting = new Set(news.filter((x) => x.g === 'conflict' && x.when === 'today').map((x) => x.cc));
  const name = (url) => (url ? decodeURIComponent(url.split('/wiki/')[1] ?? '').replace(/_/g, ' ') : null);
  return list.filter((x) => (x.kind === 'plan' ? x.when === 'soon' || !told.has(name(x.wiki)) : x.kind !== 'strike' || !fighting.has(x.cc))).map(({ about, links, ...x }) => x);
}
export async function events() {
  const today = localDay(Date.now()), d = await whatIsReady([news(), planned(), strikes(Date.now(), DAYS * DAY).then((l) => dated(l.map(asEvent), today)), reported().then((l) => dated(l.map(asStory), today))], 3000);
  const list = spread(together(blend(d.list)).sort((a, b) => b.weight - a.weight || (b.n ?? 0) - (a.n ?? 0)));
  return { time: Date.now(), list, more: d.more, thin: !list.some((x) => x.kind === 'news') };
}
const asEvent = (s) => ({ id: s.id, g: 'conflict', kind: 'strike', title: null, titleDe: null, lat: s.lat, lon: s.lon, place: s.place, placeDe: s.placeDe, cc: s.cc, size: s.size, day: localDay(s.t), t: s.t, links: s.links, news: [{ day: localDay(s.t), text: s.head, by: s.by, link: s.link }] });
const asStory = ({ last, news, by, ...s }) => ({ ...s, titleDe: null, day: localDay(last), last, rooms: by, news: news.map((n) => ({ day: localDay(n.t), text: n.text, by: [n.by], link: n.link, room: true })) });
