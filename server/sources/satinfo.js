// SATELLITEN-STECKBRIEF: wem gehört er, wer hat ihn gebaut, wofür ist er da. Damit kann man Satelliten filtern.
// - Eigentümer (Land oder Organisation) für alle: CelesTrak SATCAT, einmal pro Woche.
// - Betreiber, Zweck, Nutzer, Hersteller, Bahn: UCS Satellite Database (Stand Mai 2023), liegt in server/data/ucs.json.
// - Neuere Satelliten der großen Netze (Starlink, OneWeb …) kennt UCS noch nicht, die erkennen wir am Namen.
import fs from 'node:fs';
import path from 'node:path';
import { cached, get, report, ROOT } from '../util.js';

report('satcat', { name: 'CelesTrak SATCAT + UCS', what: 'Owner, operator, purpose and maker of satellites', every: 'once a week', link: 'https://celestrak.org/satcat/' });

const ucs = JSON.parse(fs.readFileSync(path.join(ROOT, 'server', 'data', 'ucs.json'), 'utf8'));

// SATCAT-Kürzel → Name. Was fehlt, bleibt als Kürzel stehen.
const OWNER = {
  US: 'USA', PRC: 'China', CIS: 'Russia', UK: 'United Kingdom', JPN: 'Japan', FR: 'France', IND: 'India', ESA: 'ESA', GER: 'Germany', IT: 'Italy',
  ITSO: 'Intelsat', SKOR: 'South Korea', GLOB: 'Globalstar', CA: 'Canada', SPN: 'Spain', SES: 'SES', EUTE: 'Eutelsat', ORB: 'Orbcomm', TURK: 'Turkey',
  AUS: 'Australia', ROC: 'Taiwan', ARGN: 'Argentina', O3B: 'O3b (SES)', FIN: 'Finland', NOR: 'Norway', GREC: 'Greece', UAE: 'United Arab Emirates',
  ISRA: 'Israel', BRAZ: 'Brazil', SING: 'Singapore', INDO: 'Indonesia', IM: 'Inmarsat', SAUD: 'Saudi Arabia', AB: 'Arabsat', POL: 'Poland', POR: 'Portugal',
  EGYP: 'Egypt', SWED: 'Sweden', NETH: 'Netherlands', IRAN: 'Iran', EUME: 'EUMETSAT', MALA: 'Malaysia', PAKI: 'Pakistan', LUXE: 'Luxembourg', THAI: 'Thailand',
  DEN: 'Denmark', BEL: 'Belgium', MEX: 'Mexico', NATO: 'NATO', AC: 'AsiaSat', ABS: 'ABS', ALG: 'Algeria', SWTZ: 'Switzerland', CZCH: 'Czechia', UKR: 'Ukraine',
  KAZ: 'Kazakhstan', RWA: 'Rwanda', BUL: 'Bulgaria', ISS: 'ISS partners', NIG: 'Nigeria', CHLE: 'Chile', VTNM: 'Vietnam', AZER: 'Azerbaijan', BELA: 'Belarus',
  HUN: 'Hungary', SAFR: 'South Africa', VENZ: 'Venezuela', ECU: 'Ecuador', PERU: 'Peru', LTU: 'Lithuania', KWT: 'Kuwait', SVK: 'Slovakia', COL: 'Colombia',
  EST: 'Estonia', BOL: 'Bolivia', URY: 'Uruguay', TBD: 'Unknown', AUT: 'Austria', IRL: 'Ireland', NZ: 'New Zealand', PHIL: 'Philippines', QAT: 'Qatar',
};

export function parseSatcat(text) {
  const lines = text.split(/\r?\n/), head = lines[0].split(',');
  const at = (n) => head.indexOf(n), id = at('NORAD_CAT_ID'), type = at('OBJECT_TYPE'), owner = at('OWNER'), decay = at('DECAY_DATE');
  const out = {};
  for (const line of lines.slice(1)) {
    const c = line.includes('"') ? [...line.matchAll(/(?:^|,)("[^"]*"|[^,]*)/g)].map((m) => m[1].replace(/^"|"$/g, '')) : line.split(',');
    if (c[type] !== 'PAY' || c[decay]) continue; // nur Nutzlasten, die noch oben sind
    out[c[id]] = c[owner];
  }
  return out;
}

let owners = {};
async function loadSatcat() {
  const e = await cached('satcat', 7 * 24 * 3600e3, async () => {
    const d = parseSatcat(await get('https://celestrak.org/pub/satcat.csv', { type: 'text', timeout: 120000 }));
    if (Object.keys(d).length < 1000) throw new Error('unexpected response');
    return d;
  }, { disk: true, retry: 6 * 3600e3 });
  owners = e.value ?? {};
  report('satcat', { ok: !e.error, last: e.time, count: Object.keys(owners).length, error: e.error?.message ?? null });
}
let started = false;

// Große Netze am Namen erkennen: [Muster, Betreiber, Hersteller, Zweck, Nutzer]
const FLEETS = [
  [/^STARLINK/, 'SpaceX', 'SpaceX', 'Communications', 'Commercial'],
  [/^ONEWEB/, 'OneWeb (Eutelsat)', 'OneWeb Satellites', 'Communications', 'Commercial'],
  [/^(KUIPER|PROJECT KUIPER)/, 'Amazon', 'Amazon', 'Communications', 'Commercial'],
  [/^(QIANFAN|SPACESAIL)/, 'Shanghai Spacecom', 'SECM', 'Communications', 'Commercial'],
  [/^GUOWANG|^SATNET/, 'China SatNet', 'CAST', 'Communications', 'Government'],
  [/^FLOCK|^SKYSAT|^PELICAN|^TANAGER/, 'Planet Labs', 'Planet Labs', 'Earth Observation', 'Commercial'],
  [/^LEMUR/, 'Spire Global', 'Spire Global', 'Earth Observation', 'Commercial'],
  [/^IRIDIUM/, 'Iridium', 'Thales Alenia Space', 'Communications', 'Commercial'],
  [/^GLOBALSTAR/, 'Globalstar', 'Thales Alenia Space', 'Communications', 'Commercial'],
  [/^ORBCOMM/, 'Orbcomm', 'Sierra Nevada', 'Communications', 'Commercial'],
  [/^ICEYE/, 'ICEYE', 'ICEYE', 'Earth Observation', 'Commercial'],
  [/^(GPS |NAVSTAR)/, 'US Space Force', 'Lockheed Martin', 'Navigation/Global Positioning', 'Military'],
  [/^GALILEO|^GSAT0/, 'European Union (EUSPA)', 'OHB', 'Navigation/Global Positioning', 'Civil'],
  [/^BEIDOU/, 'China Satellite Navigation Office', 'CAST', 'Navigation/Global Positioning', 'Military/Civil'],
  [/^(SENTINEL)/, 'ESA / Copernicus', 'Thales Alenia Space / Airbus', 'Earth Observation', 'Government'],
  [/^(ISS|CSS|TIANGONG)/, 'Space station', '', 'Space station', 'Civil'],
  [/^(CREW DRAGON|DRAGON)/, 'SpaceX', 'SpaceX', 'Space station supply', 'Commercial'],
  [/^(SOYUZ|PROGRESS)/, 'Roscosmos', 'RKK Energia', 'Space station supply', 'Government'],
  [/^(SHENZHOU|TIANZHOU)/, 'CMSA', 'CAST', 'Space station supply', 'Government'],
];

// Orbit-Klasse aus der Höhe, wenn UCS sie nicht kennt (Höhe aus der Umlaufzeit: Mean Motion in TLE-Zeile 2)
export function orbitClass(l2) {
  const n = Number(l2?.slice(52, 63)), ecc = Number(`0.${l2?.slice(26, 33)}`);
  if (!n) return '';
  const a = (398600.4418 / (2 * Math.PI * n / 86400) ** 2) ** (1 / 3) - 6378;
  if (ecc > 0.25) return 'Elliptical';
  return a < 2000 ? 'LEO' : a < 35000 ? 'MEO' : a < 36500 ? 'GEO' : 'High';
}

// Liste aus satellites.js ergänzen: owner, operator, purpose, users, maker, orbit, rocket, detail
export function enrich(list) {
  if (!started) { started = true; loadSatcat().catch(() => {}); }
  const cols = ucs.cols;
  for (const s of list) {
    const u = ucs.list[s.id], code = owners[s.id];
    const info = u ? Object.fromEntries(cols.map((c, i) => [c, u[i]])) : {};
    const fleet = !u && FLEETS.find(([re]) => re.test(s.name));
    if (fleet) Object.assign(info, { operator: fleet[1], maker: fleet[2], purpose: fleet[3], users: fleet[4] });
    if (code) info.owner = OWNER[code] ?? code;
    else if (info.country) info.owner = info.country;
    info.orbit ||= orbitClass(s.l2);
    for (const [k, v] of Object.entries(info)) if (v) s[k] = v;
  }
  return list;
}
export const UCS_SOURCE = ucs.src;
