import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR, get } from '../util.js';
import { MIDDLES } from './middles.js';

const FILE = path.join(DATA_DIR, 'wiki-orte.json');
const API = 'https://en.wikipedia.org/w/api.php';
const DAY = 24 * 3600e3, KEEP = 45 * DAY, NOTHING = 7 * DAY, BATCH = 50, MAX_BATCHES = 12;

const ALIASES = {
  Turkey: 'TR', Myanmar: 'MM', Burma: 'MM', 'Democratic Republic of the Congo': 'CD', 'DR Congo': 'CD', 'Republic of the Congo': 'CG', 'Ivory Coast': 'CI', Palestine: 'PS', 'West Bank': 'PS', Gaza: 'PS', 'Gaza Strip': 'PS',
  US: 'US', 'U.S.': 'US', USA: 'US', UK: 'GB', England: 'GB', Scotland: 'GB', Wales: 'GB', 'Northern Ireland': 'GB', Kosovo: 'XK', 'Hong Kong': 'HK', Macau: 'MO', 'Czech Republic': 'CZ', 'East Timor': 'TL', 'Cape Verde': 'CV', 'Bosnia and Herzegovina': 'BA', UAE: 'AE',
};
const PEOPLE = {
  Iranian: 'Iran', Iraqi: 'Iraq', Syrian: 'Syria', Yemeni: 'Yemen', Lebanese: 'Lebanon', Israeli: 'Israel', Palestinian: 'Palestine', Russian: 'Russia', Ukrainian: 'Ukraine', Pakistani: 'Pakistan', Indian: 'India', Afghan: 'Afghanistan', Sudanese: 'Sudan',
  Somali: 'Somalia', Libyan: 'Libya', Nigerian: 'Nigeria', Malian: 'Mali', Ethiopian: 'Ethiopia', Eritrean: 'Eritrea', Saudi: 'Saudi Arabia', Emirati: 'United Arab Emirates', Qatari: 'Qatar', Kuwaiti: 'Kuwait', Bahraini: 'Bahrain', Egyptian: 'Egypt', Turkish: 'Turkey',
  Polish: 'Poland', Romanian: 'Romania', Moldovan: 'Moldova', Estonian: 'Estonia', Latvian: 'Latvia', Lithuanian: 'Lithuania', Venezuelan: 'Venezuela', Colombian: 'Colombia', Mexican: 'Mexico', Cuban: 'Cuba', Taiwanese: 'Taiwan', Thai: 'Thailand', Cambodian: 'Cambodia',
  Congolese: 'Democratic Republic of the Congo', Rwandan: 'Rwanda', Armenian: 'Armenia', Azerbaijani: 'Azerbaijan', Finnish: 'Finland', British: 'United Kingdom', French: 'France', German: 'Germany', Spanish: 'Spain', Italian: 'Italy', Portuguese: 'Portugal', Greek: 'Greece', Belgian: 'Belgium', Austrian: 'Austria', Swedish: 'Sweden', Norwegian: 'Norway', Danish: 'Denmark',
  Serbian: 'Serbia', Bulgarian: 'Bulgaria', Hungarian: 'Hungary', Croatian: 'Croatia', Albanian: 'Albania', Slovak: 'Slovakia', Georgian: 'Georgia', Kazakh: 'Kazakhstan', Canadian: 'Canada', Brazilian: 'Brazil', Argentine: 'Argentina', Chilean: 'Chile', Peruvian: 'Peru', Bolivian: 'Bolivia', Ecuadorian: 'Ecuador', Haitian: 'Haiti',
  Australian: 'Australia', Chinese: 'China', Japanese: 'Japan', 'South Korean': 'South Korea', 'North Korean': 'North Korea', Indonesian: 'Indonesia', Malaysian: 'Malaysia', Philippine: 'Philippines', Vietnamese: 'Vietnam', Bangladeshi: 'Bangladesh', 'Sri Lankan': 'Sri Lanka', Nepalese: 'Nepal', Kenyan: 'Kenya', Ugandan: 'Uganda', Tanzanian: 'Tanzania', Ghanaian: 'Ghana', Senegalese: 'Senegal', 'South African': 'South Africa', Moroccan: 'Morocco', Algerian: 'Algeria', Tunisian: 'Tunisia', Jordanian: 'Jordan',
  Dutch: 'Netherlands', Swiss: 'Switzerland', Irish: 'Ireland', Scottish: 'United Kingdom', Welsh: 'United Kingdom', Czech: 'Czech Republic', Slovenian: 'Slovenia', Bosnian: 'Bosnia and Herzegovina', Belarusian: 'Belarus', Cypriot: 'Cyprus', Icelandic: 'Iceland', Maltese: 'Malta', Ivorian: 'Ivory Coast', Zimbabwean: 'Zimbabwe', Zambian: 'Zambia', Angolan: 'Angola', Mozambican: 'Mozambique', Namibian: 'Namibia', Cameroonian: 'Cameroon', Jamaican: 'Jamaica', Guatemalan: 'Guatemala', Honduran: 'Honduras', Salvadoran: 'El Salvador', Nicaraguan: 'Nicaragua', Panamanian: 'Panama', Paraguayan: 'Paraguay', Uruguayan: 'Uruguay', Burmese: 'Myanmar', Singaporean: 'Singapore', Mongolian: 'Mongolia', Uzbek: 'Uzbekistan', Kyrgyz: 'Kyrgyzstan', Tajik: 'Tajikistan', Omani: 'Oman', Malawian: 'Malawi', Liberian: 'Liberia', Greenlandic: 'Greenland',
};
export const PEOPLES = Object.keys(PEOPLE);
const ARTICLE = { US: 'United States', 'U.S.': 'United States', USA: 'United States', UK: 'United Kingdom', UAE: 'United Arab Emirates', Gaza: 'Gaza Strip', 'DR Congo': 'Democratic Republic of the Congo', Burma: 'Myanmar', Georgia: 'Georgia (country)', Ireland: 'Republic of Ireland', Micronesia: 'Federated States of Micronesia' };
const RENAMED = { "Donetsk People's Republic": 'Donetsk Oblast', "Luhansk People's Republic": 'Luhansk Oblast', 'Republic of Crimea (Russia)': 'Crimea', 'Republic of Crimea': 'Crimea' };
export const calledNow = (title) => RENAMED[title] ?? title;
export const shortName = (name) => name?.replace(/\s*\([^)]*\)$/, '').split(', ')[0] ?? null;
const PERSONS_TOO = new Set(['Jordan', 'Chad', 'Georgia', 'US', 'Guinea', 'Israel']);
const NAMES = new Intl.DisplayNames('en', { type: 'region' });
export const LANDS = new Map();
for (let i = 0; i < 26 * 26; i++) {
  const code = String.fromCharCode(65 + Math.floor(i / 26), 65 + (i % 26)), name = NAMES.of(code), real = new Intl.Locale(`und-${code}`).region;
  if (name !== code && real === code && !/^(EU|EZ|UN|QO|ZZ|XA|XB|AC|CP|DG|EA|IC|TA|CQ)$/.test(code)) LANDS.set(name, code);
}
for (const [name, code] of Object.entries(ALIASES)) LANDS.set(name, code);
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const byLength = (a, b) => b.length - a.length;
const LAND_WORDS = new RegExp(`(?<![\\w-])(${[...LANDS.keys(), ...Object.keys(PEOPLE)].sort(byLength).map(esc).join('|')})(?![\\w-])`, 'g');
const LAND_AT_END = new RegExp(`(?<![\\w-])(${[...LANDS.keys()].sort(byLength).map(esc).join('|')})(?![\\w-])`, 'g');

export const articleOf = (land) => ARTICLE[land] ?? land;
export function landsIn(text) {
  return [...text.matchAll(LAND_WORDS)].map((m) => ({ title: articleOf(PEOPLE[m[1]] ?? m[1]), at: m.index, end: m.index + m[1].length, loose: true, people: m[1] in PEOPLE, unsure: PERSONS_TOO.has(m[1]) }));
}
export function landOf(desc, code) {
  const found = [...(desc ?? '').matchAll(LAND_AT_END)].at(-1)?.[1];
  return (found && LANDS.get(found)) ?? (/^[A-Z]{2}$/.test(code ?? '') ? code : null);
}

const TOWN = /\b(city|cities|town|village|municipality|district|neighbou?rhood|camp|suburb|commune|capital|borough|settlement|locality|upazila|tehsil|regency|quarter|ward|hamlet|parish)\b/i;
const REGION = /\b(province|state|region|governorate|department|oblast|county|territory|prefecture|islands?|peninsula|republic|canton|voivodeship|emirate|krai|valley|division|atoll|plateau|heights)\b/i;
const WIDE = /\b(sea|ocean|strait|gulf|bay|channel|continent|subcontinent|desert|river|lake|waterway|sound)\b/i;
export function sizeOf(title, desc = '', type = '') {
  const head = desc.split(/\s(?:in|of|on|near|between|at|from|within|surrounded)\s/)[0];
  if (type === 'country' || /\bcountry\b/i.test(head)) return 'country';
  if (TOWN.test(head)) return 'town';
  if (REGION.test(head)) return 'region';
  if (WIDE.test(head)) return 'wide';
  if (type === 'city') return 'town';
  if (/^adm/.test(type)) return 'region';
  if (type === 'waterbody') return 'wide';
  return LANDS.has(title) ? 'country' : 'house';
}

let known = null;
const memory = () => { if (!known) { try { known = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { known = {}; } } return known; };
export function readPages(d, now = Date.now()) {
  const out = {}, names = new Map();
  for (const p of d.query?.pages ?? []) {
    const c = p.coordinates?.[0], desc = p.description ?? '';
    out[p.title] = { t: now, ...(p.langlinks?.[0]?.title && { de: p.langlinks[0].title }), ...(desc && { desc }), ...(c && Number.isFinite(c.lat) && { lat: +c.lat.toFixed(4), lon: +c.lon.toFixed(4), size: sizeOf(p.title, desc, c.type), cc: LANDS.get(p.title) ?? landOf(desc, c.country), name: p.title }) };
  }
  for (const x of [...(d.query?.normalized ?? []), ...(d.query?.redirects ?? [])]) names.set(x.from, x.to);
  for (const from of names.keys()) {
    let to = from;
    for (let i = 0; i < 4 && names.has(to); i++) to = names.get(to);
    if (out[to]) out[from] = out[to];
  }
  return out;
}
const point = (x) => { const m = /^Point\((-?[\d.]+) (-?[\d.]+)\)$/i.exec(x?.value ?? ''); return m ? { lat: +(+m[2]).toFixed(4), lon: +(+m[1]).toFixed(4) } : null; };
export function inTheMiddle(places) {
  for (const [title, p] of Object.entries(places)) {
    const cc = LANDS.get(p.name ?? title), at = MIDDLES[cc];
    if (at && (p.size === 'country' || (p.lat == null && title !== 'Georgia'))) Object.assign(p, { lat: at[0], lon: at[1], size: 'country', cc, name: p.name ?? title });
  }
  return places;
}
const wikidata = async (query) => (await get(`https://query.wikidata.org/sparql?query=${encodeURIComponent(query)}`, { timeout: 7000, headers: { Accept: 'application/sparql-results+json' } })).results.bindings;
export function fillIn(got, rows) {
  for (const r of rows) {
    const x = got[r.name.value], p = point(r.at);
    if (x && x.lat == null && p) Object.assign(x, p, { size: sizeOf(r.name.value, x.desc), cc: LANDS.get(r.name.value) ?? landOf(x.desc, r.iso?.value), name: r.name.value });
  }
  return got;
}
async function without(got) {
  const names = Object.keys(got).filter((k) => got[k].lat == null && got[k].desc && !/^continent/i.test(got[k].desc) && sizeOf(k, got[k].desc) !== 'house').slice(0, 200);
  if (!names.length) return true;
  try { fillIn(got, await wikidata(`SELECT ?name ?at ?iso WHERE { VALUES ?name { ${names.map((n) => `${JSON.stringify(n)}@en`).join(' ')} } ?a schema:name ?name ; schema:isPartOf <https://en.wikipedia.org/> ; schema:about ?e . ?e wdt:P625 ?at . OPTIONAL { ?e wdt:P17/wdt:P297 ?iso } }`)); return true; } catch { return false; }
}
let turn = Promise.resolve(), lastGap = null;
export const gap = () => lastGap;
export function lookUp(titles) {
  const job = turn.then(async () => {
    const all = memory(), now = Date.now();
    const need = [...new Set(titles)].filter((x) => x && x.length < 200 && !(all[x] && now - all[x].t < (all[x].lat != null ? KEEP : all[x].asked ? NOTHING : 0)));
    const fresh = {};
    let changed = false;
    lastGap = null;
    for (let i = 0; i < Math.min(need.length, BATCH * MAX_BATCHES); i += BATCH) {
      const part = need.slice(i, i + BATCH);
      const q = new URLSearchParams({ action: 'query', format: 'json', formatversion: '2', redirects: '1', prop: 'coordinates|description|langlinks', coprop: 'type|country', colimit: '500', lllang: 'de', lllimit: '500', titles: part.join('|') });
      let got;
      try {
        const d = await get(`${API}?${q}`, { timeout: 20000 });
        if (!d.query) throw new Error(d.error?.code ?? 'no answer');
        got = readPages(d, now);
      } catch (err) { lastGap = err; break; }
      if (i + BATCH < need.length) await new Promise((r) => setTimeout(r, 400));
      Object.assign(fresh, got);
      for (const x of part) all[x] = got[x] ?? { t: now };
      changed = true;
    }
    inTheMiddle(all);
    if (await without(fresh)) for (const x of Object.values(all)) if (x.t === now && x.lat == null) x.asked = 1;
    if (changed) {
      for (const [k, v] of Object.entries(all)) if (now - v.t > KEEP) delete all[k];
      fs.writeFileSync(FILE, JSON.stringify(all));
    }
    return all;
  });
  turn = job.catch(() => {});
  return job;
}

const WHERE = /(?:\b(?:in|at|near|on|off|outside|around|along|inside|across|over|through|throughout|into|hits?|strikes?|struck|bomb(?:s|ed)|attack(?:s|ed)|target(?:s|ed)|pound(?:s|ed)|slam(?:s|med)?|shell(?:s|ed)|invade[sd]?|against))\s+(?:[\p{L}\d'’.-]+\s+){0,4}$/iu;
const CHAIN = /^(?:['’]s)?,?\s*(?:and\s+)?(?:(?:in|of|the|central|northern|southern|eastern|western|provinces?|states?|regions?|districts?|cit(?:y|ies)|towns?)\s+)*$/i;
const PASSIVE = /^\s+(?:(?:is|was|were|are)\s+)?(?:(?:hit|struck|rocked|attacked|targeted|bombed)\s+(?:\w+\s+){0,2}by\b|under (?:attack|fire)\b)/i;
const NEAR = /(?:\b(?:in|at|near|on|off|outside|inside|hits?|strikes?|struck|bomb(?:s|ed)|attack(?:s|ed)|target(?:s|ed)|damag(?:es|ed|ing)))\s+(?:[\p{L}\d'’.-]+\s+){0,2}$/iu;
const OFFICE = /^\s+(?:[\p{L}-]+\s+){0,2}(?:president|prime|minister|ministry|premier|government|parliament|senate|congress|cabinet|court|police|military|army|navy|authorities|officials|banks?|prosecutors?|lawmakers|voters|electoral)\b/iu;
const COURT = /\b(?:court|tribunal)\b/i;
const WEIGHT = { town: 3, house: 2.4, region: 2, wide: 1.2, country: 1 };
export function pickPlace(text, links, places, min = 0) {
  const list = links.filter((l) => places[l.title]?.lat != null).sort((a, b) => a.at - b.at || a.loose - b.loose);
  let best = null, last = null;
  for (const l of list) {
    const p = places[l.title], word = text.slice(l.at, l.end), half = /^\p{L}+/u.exec(text.slice(l.end))?.[0] ?? '', people = l.people || (!l.loose && p.size === 'country' && (!!half || (/^\p{Lu}.*(?:ans?|ese|ish|ch|ss|is?|ak|eek)$/u.test(word) && !LANDS.has(word)))), before = text.slice(0, l.at), start = before.search(/[^.;!?]*$/), sentence = (before.match(/(?<![\s.]\p{Lu})[.!?]\s+(?=\p{Lu})/gu) ?? []).length;
    const strong = ((p.size === 'house' ? NEAR : WHERE).test(before.slice(Math.max(start, 0)).slice(-70)) && !(p.size === 'country' && /\b(?:by|from)\s+(?:the\s+)?$/i.test(before))) || PASSIVE.test(text.slice(l.end)) || !!(last?.strong && CHAIN.test(text.slice(last.end, l.at)));
    const tail = text.slice(l.end, l.end + 1), office = people && OFFICE.test(text.slice(l.end + half.length)), first = /^\W*(?:the\s+)?$/i.test(before), adjective = tail === '-' || (half && !people) || (people && !strong && !office), court = p.size === 'house' && COURT.test(l.title) && first;
    if ((l.unsure && !strong) || (p.size === 'house' && LANDS.has(word))) continue;
    let score = WEIGHT[p.size] + (strong ? 2 : 0) - sentence * 1.5 - (adjective ? 2.5 : 0) - (p.size === 'house' && !strong ? 2.5 : 0) - (l.loose ? 0.3 : 0) - (people && !office ? 0.5 : 0) - (first && !people ? 0.7 : 0) + (court ? 7 : 0);
    if (adjective && people && first) score = 0.3;
    if (score > min && score > (best?.score ?? 0) + 1e-9) best = { ...p, score, title: l.title };
    last = { ...l, strong };
  }
  return best;
}
