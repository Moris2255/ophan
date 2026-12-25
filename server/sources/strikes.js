import fs from 'node:fs';
import path from 'node:path';
import { cached, DATA_DIR, report } from '../util.js';
import { articleOf, landsIn, LANDS, lookUp, PEOPLES, pickPlace, shortName } from './wikiplaces.js';
import { readAll, WORLD } from './newsrooms.js';

const HOUR = 3600e3, KEEP = 72 * HOUR, FILE = path.join(DATA_DIR, 'strikes.json');
report('strike-news', { name: 'News feeds (BBC, Al Jazeera, DW, New York Times and others)', what: 'Reports of strikes, shown when at least two newsrooms report it', every: 'every 5 min', link: 'https://www.bbc.co.uk/news/world' });

const oneOf = (list) => `(?:${[...list].sort((a, b) => b.length - a.length).map((x) => x.replace(/[.()]/g, '\\$&')).join('|')})`;
const SIDE = `${oneOf([...PEOPLES, 'US', 'U.S.', 'American', 'British', 'French', 'NATO', 'Houthi', 'Houthis', 'Hezbollah', 'Hamas', 'Taliban', 'RSF', 'IDF'])}(?:-led|['’]s)?`, FORCE = '(?:\\s+(?:military|army|air force|navy|naval|forces?|troops|jets?|warplanes?|coalition|air|ground|night|overnight|deadly|new|fresh|massive|major|double-tap)){0,3}';
const WHO = `(?<![\\w-])(?:${oneOf(LANDS.keys())}(?:['’]s)?|${SIDE})${FORCE}`;
const ARMED = new RegExp(`(?<![\\w-])${SIDE}${FORCE}\\s+(?:attacks?|strikes?)\\b`);
const WEAPON = /\b(?:air ?strikes?|air raids?|air attacks?|missiles?|rockets?|drones?|shelling|artillery|bombardment|barrage|warplanes?|fighter jets?)\b/i;
const HARM = /\b(?:kill(?:s|ed|ing)?|dead|dies?|died|hits?|hitting|struck|slam(?:s|med)?|pound(?:s|ed|ing)?|destroy(?:s|ed|ing)?|damag(?:es|ed|ing)|wound(?:s|ed|ing)?|injur(?:es|ed|ing)|bomb(?:s|ed)|rock(?:s|ed)|ablaze|on fire|cut (?:power|electricity)|strikes? (?:on|in|across|near|against|target\w*)|(?:strikes?|attacks?|missiles?|drones?|rockets?) target(?:s|ed)?|(?:drones?|missiles?|rockets?|forces|troops|jets|warplanes|houthis) (?:attack|strike)|target(?:s|ed)? (?:by|in|with))\b/i;
const RAID = /\b(?:(?:attack(?:s|ed)?|strikes|raids?) (?:on|in|near|against|across|a|the|\p{Lu}[\p{L}-]+)|(?:launch(?:es|ed)?|fire[sd]?|carr(?:y|ies|ied) out|unleash\w*)\s+(?:[\w-]+\s+){0,5}(?:strikes?|air ?strikes?|raids?|attacks?|barrage|(?:missiles?|drones?|rockets?) (?:at|on|into|against|across)))(?![\p{L}\d])/u;
const HURT = /\b(?:kill\w*|dead|wound\w*|injur\w*)\s+(?:[\w-]+\s+){0,4}(?:in|after|by)\s+(?:[\w.-]+\s+){0,3}strikes?\s+(?:on|in|near|against|across)\b/i;
const THING = '(?:\\p{Lu}|(?:[\\w-]+\\s+){0,3}(?:targets?|sites?|bases?|positions?|buildings?|cit(?:y|ies)|capital|ports?|airports?|hospitals?|schools?|camps?|hotels?|stations?|(?:train|bus|railway) station|trains?|bus(?:es)?|boats?|ships?|vessels?|tankers?|refiner\\w+|depots?|plants?|facilit\\w+|bridges?|markets?|suburbs?|houses?|homes?|convoys?|militants|rebels)(?![\\p{L}\\d]))';
const DIRECT = new RegExp(`${WHO}\\s+(?:(?:strikes|struck|bombs|bombed|shells|shelled|pounds|pounded)\\s+(?:(?:the|a|an|southern|northern|eastern|western|central)\\s+)*${THING}|(?:launch(?:es|ed)?|conduct(?:s|ed)?|carr(?:ies|ied) out)\\s+(?:[\\w-]+\\s+){0,3}(?:strikes?|raids?)\\s+(?:on|in|against|across)\\b)`, 'u');
const JOINT = new RegExp(`(?:${WHO}\\s+and\\s+${WHO}|(?<![\\w-])${SIDE}\\s+(?:forces|troops|jets|warplanes))\\s+(?:strike|bomb|shell|pound)\\s+(?:\\p{Lu}|(?:[\\w-]+\\s+){0,3}(?:targets|sites|positions)\\b)`, 'u');
const HITS = new RegExp(`(?<![\\p{L}])(?:[Mm]issile|[Dd]rone|[Rr]ocket)\\s+(?:strikes|hits|slams into)\\s+(?:(?:the|a|an)\\s+)?${THING}`, 'u');
const HOMEMADE = /\b(?:(?:crude|petrol|car|truck|suicide|roadside|pipe|letter|parcel|home-?made|fire) ?bomb\w*|bomb (?:scare|hoax|squad)|(?:sea|naval|land) ?mines?|landmines?|knife|stabb\w*|shootings?|gunm[ae]n|arson\w*|ramming)\b/i;
const ONLY_WORDS = /\b(?:plan(?:s|ned|ning)?|cancel\w*|call(?:s|ed)? (?:off|for)|warn(?:s|ed|ing|ings)?|threat\w*|could|would|may|might|should|if|whether|possible|potential|no immediate|fears?|consider\w*|prepar\w*|vow\w*|den(?:y|ies|ied)|avert\w*|ready|poised|set to|about to|to (?:strike|hit|attack|bomb|launch|target)|on the brink|loom\w*|imminent|approv\w*|review\w*|urg(?:es|ed)|options?|debate\w*|anniversar\w*|commemorat\w*|remember\w*|memorial|funerals?|decades?|survivors?|inquiry|investigat\w*|probe|trial|court|verdict|convict\w*|charged|war crimes?|lawsuit|sentenced|years? (?:ago|after|on|since)|(?:days?|weeks?|months?) after|cyber\w*|hack\w*|heart attacks?|verbal|explain\w*|analysis|opinion|podcast|in brief|newsletter|in pictures|in maps|timeline|watch live|how|why|what|who|when will|movie|film|novel|halt\w*|paus\w*|stop\w*|oppos(?:e|es|ed|ing)|condemn\w*|demand\w*|oil price\w*|stocks?|(?:stock|financial|global) markets?|markets|deal|agreement|accord|balance|chord|sightings?|spotted|accident\w*|rocket debris|(?:family|mother|father|parents|widow|relatives|sister|brother|friends?) of|speaks? out|seeks?|sanctions?|tariffs?|trade|drills?|exercises?|rehears\w*|simulat\w*|war ?games?|intercept\w*|sho(?:o)?ts? down|shooting down|downs|downed|thwart\w*|foil\w*|attempted|sell(?:s|ing)?|sales?|buys?|purchas\w*|deliver(?:s|y|ies)|unveil\w*|develop(?:s|ed|ing|ment)|tests?|tested|test-fires?|into (?:the )?sea|towards? (?:the )?sea|spacex|starship|nasa|spacecraft|satellites?|orbit|moon|ceasefire holds?|files reveal)\b|\bin (?:19|20)\d\d\b|\?\s*$/i;
const NATURE = /\b(?:earthquakes?|quake|storms?|hurricane|typhoon|cyclone|tornado\w*|lightning|asteroid|meteor\w*|birds?|iceberg|tsunami|flood\w*|avalanche|landslides?|mudslides?|heatwave|sharks?|bears?|whales?)\b/i;
const WORK = /\b(?:unions?|workers?|walkouts?|pay|wages?|teachers?|doctors?|nurses?|rail|trains?|pilots?|crew|airlines?|bus|drivers?|students?|general strike|hunger|strike action|picket\w*|pensions?)\b/i;
const SPORT = /\b(?:injury|baseball|football\w*|soccer|cricket\w*|rugby|striker|penalty|strike out|wickets?|innings|goals?|league|cup|playoffs?|nba|nfl|coach|midfielder|batters?|bowlers?)\b/i;
const CRASH = /\b(?:trains?|bus(?:es)?|trucks?|lorry|lorries|cars?|plane|ferry|(?:boat|ship)(?= (?:carrying|with|struck))|wildfires?|tragedy|disaster|ebola|cholera|virus|disease)\b.{0,30}?\b(?:strikes?|struck)\b/i;
const FIRED = /\b(?:minister|chief|general|commander|official|director)\s+(?:is |was )?fired\b|\battacks? on (?:press|democracy|freedom|rights)\b/i;
const ARMS = /\b(?:air ?strikes?|missiles?|rockets?|drones?|shelling|bombings?)\b/i;
const CALM = /(?:(?:just |hours? |days? |right )?(?:before|ahead of|until|on (?:the )?eve of|despite|as|amid|during|threatening|with)\s+)?(?:the\s+|a\s+)?(?:(?:planned|fragile|short|temporary|holiday|christmas|easter|new year|[\d-]+[- ](?:day|hour))\s+)*(?:cease-?fire|truce)\b(?:\s+(?:approaches|begins|starts|looms|nears|with \p{Lu}[\p{L}-]+))?/giu;
const ARMY = oneOf([...PEOPLES, 'US', 'U.S.', 'American', 'NATO', 'Houthi', 'Hezbollah', 'Hamas', 'Taliban', 'RSF']), MEANS = '(?:(?:air|drone|missile|rocket|overnight|military|artillery|army)\\s+)?';
const HEAVY = new RegExp(`\\b(?:(?:[Dd]eadly|[Ff]atal)\\s+${MEANS}(?:[Ss]trikes?|[Bb]arrages?|[Bb]ombardments?)|(?:[Dd]eadly|[Ff]atal|[Mm]assive|[Hh]eavy|[Hh]ourslong|[Ll]arge-scale)\\s+${ARMY}\\s+${MEANS}(?:[Ss]trikes?|[Aa]ttacks?|[Bb]arrages?|[Bb]ombings?|[Bb]ombardments?))\\s+(?:on|in|across|against|[Hh]its?|[Kk]ills?)\\b`, 'u');
const NATION = new RegExp(`(?<![\\w-])${oneOf(LANDS.keys())}\\s+(?:[Aa]ttacks|[Bb]ombs|[Ss]hells)\\s+${oneOf(LANDS.keys())}(?![\\w-])(?!\\s+(?:over|for|on|with|in row|at the)\\b)`);
const TOLL = new RegExp(`\\b(?:[Kk]ill\\w*|[Dd]ead|[Ww]ound\\w*|[Ii]njur\\w*)\\b.{0,40}\\b(?:[Ii]n|[Bb]y|[Aa]fter)\\s+(?:${ARMY}|${oneOf(LANDS.keys())}['’]s)\\s+${MEANS}(?:[Ss]trikes?|[Aa]ttacks?|[Bb]arrages?)\\b`, 'u');
export function isStrike(raw) {
  const calm = raw.replace(CALM, ' ').replace(/\s+/g, ' ').trim();
  return reported(raw) || (calm !== raw && reported(calm));
}
function reported(title) {
  if ([ONLY_WORDS, NATURE, HOMEMADE, SPORT].some((re) => re.test(title))) return false;
  if (FIRED.test(title) || (CRASH.test(title) && !ARMS.test(title))) return false;
  const weapon = WEAPON.test(title);
  if (!weapon && WORK.test(title) && !/\bkill/i.test(title)) return false;
  return (weapon && (HARM.test(title) || RAID.test(title))) || (ARMED.test(title) && HARM.test(title)) || [HURT, DIRECT, JOINT, HITS, HEAVY, NATION, TOLL].some((re) => re.test(title));
}

const TOKEN = /(?<=\b(?:in|at|near|on|outside|hits?|strikes?|struck|slams?|targets?|pounds?|into|across|of|and)\s+(?:the\s+)?)\p{Lu}[\p{L}'’-]+(?:\s+\p{Lu}[\p{L}'’-]+){0,2}/gu;
const FIRST = /^\p{Lu}[\p{L}'’-]+(?=\s+(?:hit|struck|rocked|attacked|bombed|under)\b)/u;
export function namesIn(text) {
  const lands = landsIn(text), free = (a, b) => !lands.some((l) => l.at < b && l.end > a);
  return [...lands, ...[...text.matchAll(TOKEN), ...text.matchAll(new RegExp(FIRST, 'gu'))].filter((m) => free(m.index, m.index + m[0].length)).map((m) => ({ title: m[0].replace(/['’]s$/, ''), at: m.index, end: m.index + m[0].length, loose: true, token: true }))];
}
const LAND_NAME = new Map([...LANDS].map(([name, cc]) => [cc, name]).reverse());
export const landArticle = (cc) => (cc ? articleOf(LAND_NAME.get(cc) ?? '') : null);
export const realNames = (text, places) => namesIn(text).filter((l) => !l.token || (places[l.title]?.lat != null && places[l.title].size !== 'house' && !/^\p{Lu}{3,}$/u.test(l.title)));
export function placeIn(r, places) {
  const found = (text) => realNames(text, places);
  const of = (text, min) => pickPlace(text, found(text), places, min);
  const a = of(r.title, 1.5);
  if (a && a.size !== 'country') return a;
  const b = of(r.text, a ? 3 : 1.5), towns = new Set(found(r.text).map((l) => places[l.title]).filter((p) => p.size === 'town' && p.cc === b?.cc).map((p) => p.name));
  if (!a) return b;
  return b && b.cc === a.cc && towns.size < 2 ? b : a;
}

export function gather(state, reports, now) {
  const all = state.map((c) => ({ ...c, seen: { ...c.seen } }));
  for (const r of [...reports].sort((a, b) => a.t - b.t)) {
    if (now - r.t > KEEP || r.t > now + HOUR || all.some((c) => Object.values(c.seen).some((x) => x.link === r.link))) continue;
    const key = r.spot.cc ?? r.spot.name;
    let c = all.find((x) => x.key === key && r.t - x.first < 24 * HOUR && r.t > x.first - 6 * HOUR && r.t - x.last < 10 * HOUR);
    if (!c) all.push(c = { id: `strike-${key.replace(/\W+/g, '-')}-${new Date(r.t).toISOString().slice(0, 13)}`, key, first: r.t, last: r.t, t: null, seen: {} });
    c.first = Math.min(c.first, r.t); c.last = Math.max(c.last, r.t);
    if (!c.seen[r.by] || c.seen[r.by].t < r.t) c.seen[r.by] = { title: r.title, link: r.link, t: r.t, spot: r.spot };
    if (c.t == null && Object.keys(c.seen).length > 1) c.t = r.t;
  }
  return all.filter((c) => now - c.last < KEEP + 6 * HOUR);
}
export function show(c, places) {
  const seen = Object.entries(c.seen).sort((a, b) => b[1].t - a[1].t);
  if (seen.length < 2 || c.t == null) return null;
  const votes = new Map(), land = places[landArticle(seen[0][1].spot.cc)];
  for (const [, x] of seen) if (x.spot.size !== 'country') { const v = votes.get(x.spot.name) ?? { n: 0, head: 0, spot: x.spot }; v.n++; if (x.title.includes(shortName(x.spot.name))) v.head++; votes.set(x.spot.name, v); }
  const top = [...votes.values()].sort((a, b) => b.n - a.n)[0], sure = top && top.n > 1 && top.n > seen.length / 2 && top.head >= top.n / 2;
  const spot = sure || (top && land?.lat == null) ? top.spot : land?.lat != null ? land : seen[0][1].spot;
  const there = seen.filter(([, x]) => x.spot.name === spot.name), [, best] = there.find(([, x]) => x.title.includes(shortName(spot.name))) ?? there[0] ?? seen[0];
  return { id: c.id, kind: 'strike', links: seen.map(([, x]) => x.link), level: seen.length >= 4 ? 'red' : 'orange', t: c.t, head: best.title, link: best.link, by: seen.map(([by]) => by), place: shortName(spot.name), placeDe: shortName(spot.de), cc: spot.cc ?? null, size: spot.size, lat: spot.lat, lon: spot.lon };
}

let state = null;
export async function strikes(now = Date.now(), back = 24 * HOUR) {
  const e = await cached('strike-news', 5 * 60e3, async () => {
    if (!state) { try { state = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { state = []; } }
    const got = await readAll(WORLD), reports = got.list.filter((r) => now - r.t < KEEP && isStrike(r.title));
    const places = await lookUp(reports.flatMap((r) => [...namesIn(r.title), ...namesIn(r.text)].map((l) => l.title)));
    const placed = reports.map((r) => ({ ...r, spot: placeIn(r, places) })).filter((r) => r.spot).map((r) => ({ ...r, spot: { name: r.spot.name, de: r.spot.de, cc: r.spot.cc, size: r.spot.size, lat: r.spot.lat, lon: r.spot.lon } }));
    state = gather(state, placed, Date.now());
    fs.writeFileSync(FILE, JSON.stringify(state));
    const more = await lookUp(state.map((c) => landArticle(Object.values(c.seen)[0].spot.cc)).filter(Boolean));
    return { feeds: got.feeds, list: state.map((c) => show(c, more)).filter(Boolean) };
  }, { retry: 3 * 60e3 }).catch((err) => { report('strike-news', { ok: false, error: err.message }); throw err; });
  report('strike-news', { ok: !e.error, last: e.time, count: e.value.list.length, error: e.error?.message ?? null });
  return e.value.list.filter((s) => Date.now() - s.t < back);
}
