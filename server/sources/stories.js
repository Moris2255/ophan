import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { cached, DATA_DIR, report } from '../util.js';
import { landsIn, LANDS, lookUp, pickPlace, shortName } from './wikiplaces.js';
import { readAll, TOPICS, WORLD } from './newsrooms.js';
import { isStrike, landArticle, namesIn, realNames } from './strikes.js';

const HOUR = 3600e3, KEEP = 72 * HOUR, FILE = path.join(DATA_DIR, 'stories.json');
report('news-stories', { name: 'News feeds by topic (New York Times, ESPN, Defense News, Variety and others)', what: 'What newsrooms around the world report, sorted by topic', every: 'every 10 min', link: 'https://www.bbc.co.uk/news/world' });

const STOP = new Set(('a an and are as at be been but by for from has have he her his how in into is it its of on or she that the their they this to was were what when where which who why will with after over amid says said say new more than up out not no about could would may first one two three four five year day week people us world live news latest update video '
  + 'watch before during while against under between near just off all some can you your we our my me him them there here also only still now back get got make made take took set being had do does did if so then these those such through each other both most many much very top best next last know need want least because').split(' '));
const stem = (w) => w.replace(/['’]s$/, '').replace(/(?:ing|ed|es|s)$/, (m, i, s) => (s.length - m.length >= 4 ? '' : m));
const words = (s) => [...s.toLowerCase().matchAll(/[\p{L}\d][\p{L}\d'’-]*/gu)].map((m) => stem(m[0])).filter((w) => w.length > 1 && !STOP.has(w));
export function vectors(texts) {
  const docs = texts.map(([title, text]) => { const m = new Map(); for (const w of words(title)) m.set(w, 2); for (const w of words(text.slice(0, 240))) m.set(w, Math.min(2.7, (m.get(w) ?? 0) + 0.7)); return m; });
  const df = new Map();
  for (const m of docs) for (const w of m.keys()) df.set(w, (df.get(w) ?? 0) + 1);
  for (const m of docs) {
    let n = 0;
    for (const [w, v] of m) { const y = v * Math.log((docs.length + 1) / df.get(w)); m.set(w, y); n += y * y; }
    n = Math.sqrt(n) || 1;
    for (const [w, v] of m) m.set(w, v / n);
  }
  return docs;
}
export const alike = (a, b) => { let s = 0; const [p, q] = a.size < b.size ? [a, b] : [b, a]; for (const [w, v] of p) s += v * (q.get(w) ?? 0); return s; };
const mean = (list) => list.reduce((a, b) => a + b, 0) / list.length;
const SAME = 0.28, JOIN = 0.24;
export function cluster(reports) {
  const list = [...reports].sort((a, b) => a.t - b.t), docs = vectors(list.map((r) => [r.title, r.text])), post = new Map(), group = new Array(list.length).fill(null), all = [];
  const common = Math.max(20, list.length / 12);
  docs.forEach((m, i) => {
    const near = new Map();
    for (const [w, v] of m) for (const [j, x] of post.get(w) ?? []) near.set(j, (near.get(j) ?? 0) + v * x);
    const by = new Map();
    for (const [j, s] of near) if (s > 0.1 && list[i].t - group[j].last < 40 * HOUR) by.set(group[j], [...(by.get(group[j]) ?? []), s]);
    let best = null, score = SAME;
    for (const [c, s] of by) { const top = s.sort((a, b) => b - a).slice(0, 3), v = mean(top.length < Math.min(3, c.at.length) ? [...top, 0.1] : top); if (v > score) { score = v; best = c; } }
    if (!best) all.push(best = { at: [], last: 0 });
    best.at.push(i); best.last = list[i].t; group[i] = best;
    for (const [w, v] of m) { const p = post.get(w) ?? []; if (p.length < common) p.push([i, v]); post.set(w, p); }
  });
  const big = all.filter((c) => c.at.length > 1);
  for (const c of big) { const m = new Map(); for (const i of c.at) for (const [w, v] of docs[i]) m.set(w, (m.get(w) ?? 0) + v); const n = Math.sqrt([...m.values()].reduce((a, v) => a + v * v, 0)); c.mid = new Map([...m].sort((a, b) => b[1] - a[1]).slice(0, 40).map(([w, v]) => [w, v / n])); }
  for (let i = 0; i < big.length; i++) for (let j = i + 1; j < big.length; j++) {
    const a = big[i], b = big[j];
    if (a.gone || b.gone || alike(a.mid, b.mid) < JOIN * 1.9) continue;
    a.at.push(...b.at); b.gone = true;
  }
  return all.filter((c) => !c.gone).map((c) => c.at.sort((a, b) => a - b).map((i) => list[i]));
}

const KINDS = [
  ['conflict', /\b(?:wars?|warfare|cease-?fires?|truce|fighting|offensive|front ?lines?|rebels?|militants?|insurgen\w+|air ?strikes?|missiles? (?:attacks?|strikes?|hits?)|drones? (?:attacks?|strikes?|hits?)|invasion|invad\w+|hostages?|clash(?:es)?|coup|militias?|terror\w*|suicide (?:bomb\w*|blast)|bombings?|shelling|car bomb\w*|hezbollah|hamas|houthis?|taliban|islamic state|al-qaeda|jihadi\w*|rsf|paramilitar\w+|occupied|occupation|peacekeepers?|violations?)\b/gi],
  ['military', /\b(?:navy|naval|air force|army|armed forces|soldiers?|troops|fighter jets?|f-?\d{2}s?|warships?|frigates?|submarines?|destroyers?|aircraft carriers?|missiles?|air defen[cs]e|defen[cs]e (?:ministry|minister|secretary|spending|budget|contract|pact|industry|company)|pentagon|nato|military|arms (?:deal|sales?|exports?|race)|hypersonic|nuclear (?:weapons?|arsenal|warheads?|submarines?)|conscript\w*|war ?games?|marines|artillery|ammunition|tanks?|drones?|airspace)\b/gi],
  ['accident', /\b(?:earthquakes?|quake|flood(?:s|ing|ed)?|storms?|hurricane|typhoon|cyclone|tornado\w*|crash\w*|derail\w*|fires?|wildfires?|blaze|explosions?|blasts?|landslides?|mudslides?|avalanche|collaps\w+|capsiz\w+|sank|sinks?|sinking|drown\w*|erupt\w*|blackouts?|outage|heat ?wave|drought|tsunami|power cuts?|rescue\w*|missing|survivors?|shipwreck|stranded|evacuat\w+|blizzard|snowstorm|accidents?|disasters?|lightning|weather|miners)\b/gi],
  ['crime', /\b(?:courts?|trial|murder\w*|shootings?|shot dead|gunm[ae]n|stabb\w+|arrest\w*|sentenc\w+|jail\w*|charged|charges|convict\w*|police|verdict|guilty|lawsuits?|sues?|sued|judges?|smuggl\w+|fraud|heist|theft|stolen|kidnap\w*|abduct\w*|prosecut\w+|prison\w*|traffick\w+|cartels?|corruption|brib\w+|scam|suspects?|manslaughter|extradit\w+|detain\w*)\b/gi],
  ['politics', /\b(?:elections?|votes?|voters?|voting|parliament|presidents?|presidential|prime minister|pm|ministers?|governments?|summit|talks|treaty|protest\w*|coalition|senate|congress|laws?|bill|diploma\w+|sanctions?|ambassadors?|referendum|leaders?|eu|un|white house|kremlin|opposition|party|chancellor|mayor|governor|cabinet|resign\w*|immigration|migrants?|deport\w*|refugees?|exile|asylum|visas?|border|trump|putin|xi jinping|constitution\w*|policy|reforms?|secretary[- ]general)\b/gi],
  ['business', /\b(?:econom\w+|inflation|shares|stocks?|markets?|tariffs?|trade|banks?|jobs?|layoffs?|merger|takeover|acqui\w+|oil prices?|ipo|profits?|sales?|interest rates?|central bank|investors?|retail\w*|bankrupt\w*|exports?|imports?|chips?|factory|factories|automaker|airlines?|bitcoin|crypto\w*|ceo|startups?|recession|gdp|antitrust)\b/gi],
  ['culture', /\b(?:films?|movies?|cinema|actors?|actress|directors?|singers?|albums?|songs?|music\w*|bands?|concerts?|festivals?|museums?|galler(?:y|ies)|artists?|artworks?|paintings?|exhibitions?|theat(?:re|er)|novel\w*|authors?|poet\w*|books?|oscars?|grammys?|emmys?|eurovision|box office|hollywood|broadway|ballet|opera|heritage|unesco|archaeolog\w+|christmas|pope|church|cathedral|fashion|dance\w*|tv series|celebrat\w+|tradition\w*|santa|carnival)\b/gi],
  ['sport', /\b(?:football\w*|soccer|cricket|tennis|rugby|golf|basketball|baseball|nba|nfl|nhl|mlb|formula (?:one|1)|f1|grand prix|world cup|premier league|champions league|olympi\w+|championships?|tournament|coach|striker|midfielder|goalkeeper|quarterback|boxing|boxer|ufc|marathon|cyclist|tour de france|wimbledon|australian open|super bowl|playoffs?|touchdowns?|medal\w*|athletes?|fifa|uefa|ashes|wickets?|league|knicks|lakers|arsenal|liverpool|chelsea|real madrid|barcelona|bayern)\b/gi],
  ['science', /\b(?:scientists?|researchers?|stud(?:y|ies)|research|nasa|spacex|space|rockets?|satellites?|asteroid|comet|moon|supermoon|mars|telescope|astronom\w+|planets?|vaccin\w*|virus|ebola|measles|mers|covid|flu|outbreak|disease|cancer|health|medical|drug trial|fossils?|dinosaurs?|species|climate|emissions?|quantum|ai|artificial intelligence|genetic|gene|dna|physic\w+|antarctic\w*|arctic|biodiversity|starship|starlink)\b/gi],
];
export const TOPIC_IDS = KINDS.map(([id]) => id);
const NOT_WAR = /\b(?:culture wars?|trade (?:war|truce)s?|price wars?|star wars|bidding wars?|world war|civil war (?:drama|film|epic))\b/gi;
const DEADLY = /\b(?:kill(?:s|ed|ing)?|dead|deadly|death toll|injur(?:es|ed|ing)|wounded)\b/i;
export function topicOf(list) {
  const score = new Map();
  const add = (g, v) => score.set(g, (score.get(g) ?? 0) + v);
  for (const r of list) {
    const title = r.title.replace(NOT_WAR, ' '), tags = (r.tags ?? []).join(' | ');
    for (const [g, re] of KINDS) {
      const n = new Set([...title.matchAll(re)].map((m) => m[0].toLowerCase())).size, m = new Set([...r.text.slice(0, 200).replace(NOT_WAR, ' ').matchAll(re)].map((x) => x[0].toLowerCase())).size, k = [...tags.matchAll(re)].length;
      add(g, Math.min(n, 2) + Math.min(m, 2) * 0.3 + Math.min(k, 2) * 0.3);
    }
    if (isStrike(r.title)) add('conflict', 2);
    if (DEADLY.test(title)) for (const g of ['conflict', 'accident', 'crime']) if (score.get(g)) add(g, 1);
    if (r.g) add(r.g, r.g === 'politics' || r.g === 'crime' ? 0.8 : 1.6);
  }
  const [best] = [...score].sort((a, b) => b[1] - a[1]);
  return best && best[1] / list.length >= 0.3 ? best[0] : null;
}

const cityIn = (tag) => tag.replace(/\s*\(([^)]*)\)$/, '').trim();
const SEATS = [
  [/\b(?:Pentagon|White House|Capitol Hill|US Congress|Senate|Supreme Court|Trump|FBI|CIA|NASA|Wall Street|Nasdaq|Federal Reserve|FEMA|NFL|NBA|MLB|NHL|Hollywood|Broadway|Hegseth)\b/, 'US'], [/\b(?:Kremlin|Putin)\b/, 'RU'], [/\b(?:Downing Street|Westminster|NHS|Scotland Yard|Bank of England|Buckingham Palace|Premier League|MPs)\b/, 'GB'],
  [/\b(?:Bundestag|Bundeswehr|Bundesliga)\b/, 'DE'], [/\b(?:Élysée|Elysee|Louvre)\b/, 'FR'], [/\b(?:Vatican|Pope)\b/, 'VA'], [/\b(?:Knesset|IDF)\b/, 'IL'], [/\bLa Liga\b/, 'ES'], [/\bSerie A\b/, 'IT'], [/\b(?:European Commission|European Parliament)\b/, 'BE'], [/\b(?:UN General Assembly|UN Security Council|UN chief|UN [Ss]ecretary|UN interim)\b/, 'New York City'],
];
const seatOf = (x) => (x.length > 2 ? x : landArticle(x));
export const SEAT_NAMES = SEATS.map(([, x]) => seatOf(x));
const LEAD = /^\W*(?:the\s+)?$/i, AROUND = /\b(?:over|against|through|into|with|from|by|to|between)\s+(?:[\p{L}\d'’.-]+\s+){0,2}$/iu;
export function placeStory(r, places, g) {
  const names = realNames(r.title, places), lands = names.filter((l) => !l.token && places[l.title]?.lat != null), calm = g !== 'conflict', first = lands[0];
  let best = pickPlace(r.title, names, places, 0.5);
  if (best && best.size === 'country') { const l = lands.find((x) => x.title === best.title); if (l && AROUND.test(r.title.slice(0, l.at))) best = { ...best, score: Math.min(best.score, 1.5) }; }
  const own = (l, score) => { if (l && !(best?.score >= score)) best = { ...places[l.title], title: l.title, score }; };
  if (first && LEAD.test(r.title.slice(0, first.at)) && calm) own(first, first.people ? 2.2 : 2.8);
  const seat = SEATS.find(([re]) => re.test(r.title)), leads = seat && r.title.search(seat[0]) <= 4, home = seat && places[seatOf(seat[1])];
  if (home?.lat != null && (leads ? !(best?.score >= 2) : !best)) best = { ...home, score: leads ? 2 : 1.1 };
  if (!best && lands.length) own(calm ? first : lands.at(-1), 1.2);
  if (best && best.size !== 'country') return best;
  const more = pickPlace(r.text, realNames(r.text, places), places, 1.5);
  if (!more) return best;
  if (best && more.cc === best.cc) return { ...more, score: best.score };
  return best?.score >= 1 ? best : { ...more, score: more.score * 0.4, weak: true };
}
export function spotOf(list, places, g) {
  const lands = new Map();
  for (const r of list) {
    const p = placeStory(r, places, g);
    if (!p) continue;
    const vote = (p) => {
      const key = p.cc ?? p.name, v = lands.get(key) ?? { rooms: new Map(), all: [] };
      v.rooms.set(r.by, Math.max(v.rooms.get(r.by) ?? 0, p.score)); v.all.push([r, p]); lands.set(key, v);
    };
    if (g !== 'conflict') { vote(p); continue; }
    const named = landsIn(r.title).filter((l) => !l.people && places[l.title]?.lat != null), lead = named[0] && LEAD.test(r.title.slice(0, named[0].at)) ? places[named[0].title].cc : null;
    vote(p.cc === lead && p.size === 'country' ? { ...p, score: Math.min(p.score, 0.6) } : p);
    for (const l of named) if (places[l.title].cc !== p.cc) vote({ ...places[l.title], score: places[l.title].cc === lead ? 0.6 : 1.2 });
  }
  const sum = (v) => [...v.rooms.values()].reduce((a, b) => a + b, 0), [top] = [...lands.values()].sort((a, b) => sum(b) - sum(a)), rooms = new Set(list.map((r) => r.by)).size;
  if (!top || (rooms > 2 && sum(top) < 1.2)) {
    const names = new Set(list.flatMap((r) => [...(r.geo ?? []).map(cityIn), ...(r.tags ?? [])]).map((x) => LANDS.get(x)).filter(Boolean)), land = names.size === 1 ? places[landArticle([...names][0])] : null;
    return land?.lat != null ? { ...land, weak: true } : null;
  }
  const spots = new Map();
  for (const [r, p] of top.all) if (p.size !== 'country') { const s = spots.get(p.name) ?? { by: new Set(), p }; s.by.add(r.by); spots.set(p.name, s); }
  const [town] = [...spots.values()].sort((a, b) => b.by.size - a.by.size), land = places[landArticle(top.all[0][1].cc)], weak = top.all.every(([, p]) => p.weak);
  return { ...(town && (town.by.size >= top.rooms.size / 2 || land?.lat == null) ? town.p : land?.lat != null ? land : top.all[0][1]), weak };
}

const USUAL = { politics: [3, 6], crime: [3, 6] }, OTHER = [2, 5];
export const weigh = (g, n) => { const [some, many] = USUAL[g] ?? OTHER; return n >= many ? 3 : n >= some ? 2 : 1; };
const LOOK_BACK = /\b(?:in pictures|in photos|photos of|best (?:photos|pictures|of 20\d\d)|as it happened|live updates?|quiz|podcast|newsletter|crossword|horoscope|recipes?|opinion|review:|fleet (?:and marine )?tracker|how to watch|tv guide|obituary|the papers|morning mail|briefing|week in|year in|year-end|gift guide|deals?:|coupon|promo codes?|betting|odds|picks|fantasy)\b|^(?:watch|video|photos?|in photos)\b/i;
const FEATURE = /\breview\b|\breview(?:s|ed)?$| \| |^comment\b|\bguide to\b|\?$|^(?:how|why|what|who|when|the best|i|my|i[’']m|we|meet|inside|from|is|are|can|did|do|this|these|going)\b|^[‘'“"]|\b(?:analysis|editorial|explained|explainer|interview|essay|20\d\d in review|of 20\d\d|of the year|year ahead|to know)\b/i;
const idOf = (link) => `news-${createHash('sha1').update(link).digest('hex').slice(0, 12)}`;
const roomsOf = (list) => new Set(list.map((r) => r.by)).size;
function joined(groups, places, lost) {
  const all = [];
  for (const list of groups) {
    const good = list.filter((r) => !LOOK_BACK.test(r.title)), n = roomsOf(list);
    if (!good.length || (n < 2 && !good.some((r) => r.g && !FEATURE.test(r.title)))) continue;
    const g = topicOf(good) ?? 'politics', p = spotOf(good, places, g);
    if (!p) { lost?.push([n, g, good[0].title]); continue; }
    if (n > 1 || !p.weak) all.push({ list, good, g, p, n });
  }
  const about = vectors(all.map((x) => [x.good.map((r) => r.title).join(' '), '']));
  all.forEach((x, i) => { x.about = about[i]; });
  const kept = [];
  for (const x of all.sort((a, b) => b.n - a.n)) {
    const into = kept.find((y) => y.g === x.g && y.p.cc === x.p.cc && y.n > 1 && alike(x.about, y.about) > (x.g === 'conflict' ? 0.15 : 0.22));
    if (into) { into.list.push(...x.list); into.good.push(...x.good); into.n = roomsOf(into.list); } else kept.push(x);
  }
  for (const x of kept) { x.list.sort((a, b) => a.t - b.t); x.good.sort((a, b) => a.t - b.t); }
  return kept;
}
export function build(reports, places, ids = new Map(), lost = null) {
  const used = new Set(), out = [];
  for (const { list, good, g, p } of joined(cluster(reports), places, lost)) {
    const rooms = new Map();
    for (const r of list) { const old = rooms.get(r.by); if (!old || (LOOK_BACK.test(old.title) && !LOOK_BACK.test(r.title)) || (r.t > old.t && !LOOK_BACK.test(r.title))) rooms.set(r.by, r); }
    const old = list.map((r) => ids.get(r.link)).find((x) => x && !used.has(x)), id = old ?? idOf(list[0].link);
    used.add(id);
    for (const r of list) ids.set(r.link, id);
    const fresh = good.filter((r) => rooms.get(r.by) === r), solid = fresh.filter((r) => !FEATURE.test(r.title)), main = solid.length ? solid : fresh, named = main.filter((r) => r.title.includes(shortName(p.name))), first = (named.length ? named : main.length ? main : good).sort((a, b) => b.t - a.t)[0];
    const news = [first, ...[...rooms.values()].filter((r) => r !== first).sort((a, b) => b.t - a.t)].slice(0, 8);
    out.push({ id, g, kind: 'story', t: good[0].t, last: Math.max(...list.map((r) => r.t)), n: rooms.size, weight: weigh(g, rooms.size), title: first.title, text: first.text, by: [...rooms.keys()], links: list.map((r) => r.link), news: news.map((r) => ({ t: r.t, text: r.title, by: r.by, link: r.link })), place: shortName(p.name), placeDe: shortName(p.de), cc: p.cc ?? null, size: p.size, lat: p.lat, lon: p.lon });
  }
  return out;
}

let state = null;
const wantedOf = (r) => [...namesIn(r.title), ...namesIn(r.text)].map((l) => l.title);
export function namesOf(list) {
  const several = cluster(list).filter((c) => roomsOf(c) > 1).flat(), alone = list.filter((r) => r.g && !FEATURE.test(r.title) && !LOOK_BACK.test(r.title));
  const lands = new Set([...several, ...alone].flatMap((r) => [...landsIn(`${r.title} ${r.text}`).map((l) => l.title), ...(r.geo ?? []).map(cityIn), ...(r.tags ?? [])].map((x) => LANDS.get(x))).filter(Boolean));
  return [...new Set([...[...lands].map(landArticle), ...SEAT_NAMES, ...several.flatMap(wantedOf), ...alone.flatMap(wantedOf)])];
}
function helper() {
  const w = new Worker(new URL('./stories.worker.js', import.meta.url));
  const ask = (job) => new Promise((ok, no) => {
    const end = (f) => (x) => { w.off('message', got); w.off('error', bad); f(x); };
    const got = end((d) => (d.error ? no(new Error(d.error)) : ok(d))), bad = end(no);
    w.on('message', got); w.on('error', bad);
    w.postMessage(job);
  });
  return { ask, end: () => w.terminate() };
}
export async function stories() {
  const e = await cached('news-stories', 10 * 60e3, async () => {
    if (!state) { try { state = JSON.parse(await fs.promises.readFile(FILE, 'utf8')); } catch {} if (!Array.isArray(state?.list) || !Array.isArray(state.ids)) state = { list: [], ids: [] }; }
    const now = Date.now(), got = await readAll([...WORLD, ...TOPICS]), by = new Map(state.list.map((r) => [r.link, r]));
    for (const r of got.list) if (now - r.t < KEEP && r.t < now + HOUR) { const g = r.g ?? by.get(r.link)?.g; by.set(r.link, { ...r, text: r.text.slice(0, 300), ...(g && { g }) }); }
    const list = [...by.values()].filter((r) => now - r.t < KEEP), left = new Set(list.map((r) => r.link)), w = helper();
    try {
      const { names } = await w.ask({ list }), all = await lookUp(names), places = {};
      for (const n of names) if (all[n]?.lat != null) places[n] = all[n];
      const { out, ids } = await w.ask({ list, places, ids: state.ids });
      state = { list, ids: ids.filter(([l]) => left.has(l)) };
      await fs.promises.writeFile(FILE, JSON.stringify(state));
      return { feeds: got.feeds, list: out };
    } finally { w.end(); }
  }, { retry: 3 * 60e3 }).catch((err) => { report('news-stories', { ok: false, error: err.message }); throw err; });
  report('news-stories', { ok: !e.error, last: e.time, count: e.value.list.length, error: e.error?.message ?? null });
  return e.value.list.filter((s) => Date.now() - s.last < KEEP);
}
