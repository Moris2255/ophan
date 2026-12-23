import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR, get } from '../util.js';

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
  Congolese: 'Democratic Republic of the Congo', Rwandan: 'Rwanda', Armenian: 'Armenia', Azerbaijani: 'Azerbaijan', Finnish: 'Finland',
};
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
let turn = Promise.resolve(), lastGap = null;
export const gap = () => lastGap;
export function lookUp(titles) {
  const job = turn.then(async () => {
    const all = memory(), now = Date.now();
    const need = [...new Set(titles)].filter((x) => x && x.length < 200 && !(all[x] && now - all[x].t < (all[x].lat == null ? NOTHING : KEEP)));
    let changed = false;
    lastGap = null;
    for (let i = 0; i < Math.min(need.length, BATCH * MAX_BATCHES); i += BATCH) {
      const part = need.slice(i, i + BATCH);
      const q = new URLSearchParams({ action: 'query', format: 'json', formatversion: '2', redirects: '1', prop: 'coordinates|description|langlinks', coprop: 'type|country', colimit: '500', lllang: 'de', lllimit: '500', titles: part.join('|') });
      let got;
      try { got = readPages(await get(`${API}?${q}`, { timeout: 20000 }), now); } catch (err) { lastGap = err; break; }
      if (i + BATCH < need.length) await new Promise((r) => setTimeout(r, 400));
      for (const x of part) all[x] = got[x] ?? { t: now };
      changed = true;
    }
    if (changed) {
      for (const [k, v] of Object.entries(all)) if (now - v.t > KEEP) delete all[k];
      fs.writeFileSync(FILE, JSON.stringify(all));
    }
    return all;
  });
  turn = job.catch(() => {});
  return job;
}

const WHERE = /(?:\b(?:in|at|near|on|off|outside|around|along|inside|across|over|throughout|into|hits?|strikes?|struck|bomb(?:s|ed)|attack(?:s|ed)|target(?:s|ed)|pound(?:s|ed)|slam(?:s|med)?|shell(?:s|ed)|invade[sd]?|against))\s+(?:[\p{L}\d'’.-]+\s+){0,4}$/iu;
const CHAIN = /^(?:['’]s)?,?\s*(?:and\s+)?(?:(?:in|of|the|central|northern|southern|eastern|western)\s+)*$/i;
const PASSIVE = /^\s+(?:(?:is|was|were|are)\s+)?(?:(?:hit|struck|rocked|attacked|targeted|bombed)\s+(?:\w+\s+){0,2}by\b|under (?:attack|fire)\b)/i;
const WEIGHT = { town: 3, house: 2.4, region: 2, wide: 1.2, country: 1 };
export function pickPlace(text, links, places, min = 0) {
  const list = links.filter((l) => places[l.title]?.lat != null).sort((a, b) => a.at - b.at || a.loose - b.loose);
  let best = null, last = null;
  for (const l of list) {
    const p = places[l.title], before = text.slice(0, l.at), start = before.search(/[^.;!?]*$/), sentence = (before.match(/[.!?]\s+(?=\p{Lu})/gu) ?? []).length;
    const strong = WHERE.test(before.slice(Math.max(start, 0)).slice(-70)) || PASSIVE.test(text.slice(l.end)) || !!(last?.strong && CHAIN.test(text.slice(last.end, l.at)));
    const tail = text.slice(l.end, l.end + 1), adjective = /\p{L}/u.test(tail) || (l.people && !strong);
    if (l.unsure && !strong) continue;
    let score = WEIGHT[p.size] + (strong ? 2 : 0) - sentence * 1.5 - (adjective ? 2.5 : 0) - (p.size === 'house' && !strong ? 2.5 : 0) - (l.loose ? 0.3 : 0) - (l.people ? 0.5 : 0) - (/^\W*(?:the\s+)?$/i.test(before) ? 0.7 : 0);
    if (score > min && score > (best?.score ?? 0) + 1e-9) best = { ...p, score, title: l.title };
    last = { ...l, strong };
  }
  return best;
}
