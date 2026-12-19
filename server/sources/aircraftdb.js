// FLUGZEUG-DATENBANK: Typ und Hersteller je Transponder, Airline je Rufzeichen. Damit kann man Flüge filtern.
// - Typen: tar1090-db von wiedehopf (aus öffentlichen Luftfahrzeug-Registern), einmal im Monat geladen.
//   Halter stehen auch drin, die lassen wir bewusst weg: oft Privatpersonen.
// - Airlines: OpenFlights (ODbL), einmal im Monat.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { cached, DATA_DIR, get, report } from '../util.js';

report('aircraft-db', { name: 'tar1090-db + OpenFlights', what: 'Aircraft type, maker and airline for the flight filters', every: 'once a month', link: 'https://github.com/wiedehopf/tar1090-db' });

const FILE = path.join(DATA_DIR, 'aircraft.csv.gz');
const MONTH = 30 * 24 * 3600e3;
let db = null, loading = null;

// Hersteller = die Wörter in GROSSBUCHSTABEN am Anfang („AIRBUS A-320“ → Airbus, „NORTH AMERICAN ROCKWELL Commander“).
const ALIAS = { 'AIRBUS INDUSTRIE': 'Airbus', 'AIRBUS HELICOPTERS': 'Airbus Helicopters', 'BOEING COMPANY': 'Boeing', 'DE HAVILLAND CANADA': 'De Havilland Canada', ATR: 'ATR', BAE: 'BAE', 'BRITISH AEROSPACE': 'BAE' };
const nice = (w) => w.replace(/[A-Z]+/g, (x) => (x.length <= 3 && !/[AEIOU]/.test(x.slice(1)) ? x : x[0] + x.slice(1).toLowerCase()));
export function splitDesc(desc) {
  const words = desc.replace(/\s+/g, ' ').trim().split(' ');
  let n = 0;
  while (n < words.length - 1 && /^[A-Z&.'-]+$/.test(words[n]) && !/\d/.test(words[n])) n++;
  if (!n) return { maker: '', model: desc.trim() };
  const raw = words.slice(0, n).join(' ');
  const maker = ALIAS[raw] ?? nice(raw);
  return { maker, model: `${maker} ${words.slice(n).join(' ')}`.trim() };
}

// Ganze Datei in kompakte Felder: sortierte Transponder-Nummern + Index auf Typ. Etwa 3 MB statt 100 MB als Objekte.
export function parseDb(text) {
  const rows = [], types = [], typeIdx = new Map(), descOf = new Map(), mil = new Set();
  for (const line of text.split('\n')) {
    const [hex, , type, flags, desc] = line.split(';');
    if (flags?.[0] === '1' && hex.length === 6) mil.add(parseInt(hex, 16)); // Militär laut Liste, auch ohne bekannten Typ
    if (!type || !hex || hex.length !== 6) continue;
    if (desc && !descOf.has(type)) descOf.set(type, desc);
    let i = typeIdx.get(type);
    if (i === undefined) { i = types.length; typeIdx.set(type, i); types.push(type); }
    rows.push([parseInt(hex, 16), i, desc || '']);
  }
  rows.sort((a, b) => a[0] - b[0]);
  const hexes = new Uint32Array(rows.length), kind = new Uint16Array(rows.length);
  // Beschreibung je Typ einmal; weicht ein Flugzeug ab (Untervariante), merken wir uns das extra.
  const special = new Map();
  rows.forEach(([h, i, d], n) => { hexes[n] = h; kind[n] = i; if (d && d !== descOf.get(types[i])) special.set(h, d); });
  const info = types.map((code) => ({ code, ...splitDesc(descOf.get(code) ?? '') }));
  return { hexes, kind, info, special, mil };
}

export function lookup(d, hex) {
  const h = parseInt(hex, 16), a = d.hexes;
  let lo = 0, hi = a.length - 1;
  while (lo <= hi) {
    const m = (lo + hi) >> 1;
    if (a[m] === h) {
      const base = d.info[d.kind[m]], s = d.special.get(h);
      return s ? { code: base.code, ...splitDesc(s) } : base;
    }
    if (a[m] < h) lo = m + 1; else hi = m - 1;
  }
  return null;
}

async function loadDb() {
  let stat = null;
  try { stat = fs.statSync(FILE); } catch { /* noch nicht da */ }
  if (!stat || Date.now() - stat.mtimeMs > MONTH) {
    try {
      const buf = await get('https://raw.githubusercontent.com/wiedehopf/tar1090-db/csv/aircraft.csv.gz', { type: 'buffer', timeout: 120000 });
      if (buf.length > 1e6) fs.writeFileSync(FILE, buf);
    } catch (err) { if (!stat) throw err; } // alte Datei tut es auch
  }
  const d = parseDb(zlib.gunzipSync(fs.readFileSync(FILE)).toString('utf8'));
  report('aircraft-db', { ok: true, last: fs.statSync(FILE).mtimeMs, count: d.hexes.length, error: null });
  return d;
}

// Startet das Laden beim ersten Bedarf; bis es fertig ist, gibt es eben noch keine Typen.
export function ready() {
  if (db || loading) return db;
  loading = loadDb().then((d) => { db = d; }).catch((err) => { report('aircraft-db', { ok: false, error: err.message }); }).finally(() => { loading = null; });
  return null;
}

export function parseAirlines(text) {
  const out = {};
  for (const line of text.split('\n')) {
    const cols = [];
    for (const m of line.matchAll(/(?:^|,)("(?:[^"]*)"|[^,]*)/g)) cols.push(m[1].replace(/^"|"$/g, ''));
    const [, name, , , icao, , country, active] = cols;
    if (!/^[A-Z]{3}$/.test(icao ?? '') || !name || name === '\\N') continue;
    if (out[icao] && active !== 'Y') continue;
    out[icao] = [name, country === '\\N' ? '' : country];
  }
  return out;
}
let airlines = {};
async function loadAirlines() {
  const e = await cached('airlines', MONTH, async () => parseAirlines(await get('https://raw.githubusercontent.com/jpatokal/openflights/master/data/airlines.dat', { type: 'text', timeout: 60000 })), { disk: true, retry: 3600e3 });
  airlines = e.value ?? {};
}
loadAirlines().catch(() => {});

// Bauart je Typ nach ICAO, z. B. A320 → L2J (Landflugzeug, 2 Triebwerke, Jet), EC35 → H2T (Hubschrauber), dazu die Gewichtsklasse L/M/H/J.
let classes = {};
async function loadClasses() {
  const e = await cached('aircraft-classes', MONTH, async () => {
    const buf = await get('https://raw.githubusercontent.com/wiedehopf/tar1090-db/master/db/icao_aircraft_types.js', { type: 'buffer', timeout: 60000 });
    const all = JSON.parse((buf[0] === 0x1f ? zlib.gunzipSync(buf) : buf).toString('utf8'));
    return Object.fromEntries(Object.entries(all).filter(([, v]) => v?.desc).map(([k, v]) => [k, [v.desc, v.wtc ?? '']]));
  }, { disk: true, retry: 3600e3 });
  classes = e.value ?? {};
}
if (!process.env.NODE_TEST_CONTEXT) loadClasses().catch(() => {});

// ---------- Art des Flugs ----------
// Reine Frachtflieger nach ihrem Airline-Code. Gemischte Airlines (Lufthansa, Emirates …) erkennt man nur am Frachter-Typ.
const CARGO = new Set(('FDX UPS GTI CLX CLU GEC BCS DHK DHX DAE ABX ATN PAC CKS NCA CKK CAO AZG ABW ICV LCO MPH TAY ABR BOX SQC SWN NPT MTN WGN AJT MNB CVK CSS CYZ YZR HYT GSS SRR ICL SOO KYE NCR VDA ADB LYC NAC AMF AIP CPT SNC USC CFS').split(' '));
const FREIGHTER = /freighter|cargo|\((bcf|bdsf|sf|p2f|pcf)\)|\d{3}(er|lr)?f\b|-\d00f\b/i;
const FREIGHT_TYPES = new Set(['MD11', 'A3ST', 'A337', 'BLCF', 'A124', 'A30B', 'AN12', 'B74S']);
const BIZ = /^(ASTR|BE40|C25[ABCM]|C50\d|C510|C52\d|C55\w|C56\w|C6[58]\w|C68A|C7[05]0|CL[36]\d|E35L|E5[05]P|E54\d|E550|EA50|F2TH|F900|FA\d\w|G1[05]0|G2[08]0|GA[5-8]C|GALX|GL[5-8]T|GLEX|GLF\d|H25\w|HA4T|HDJT|LJ\d\d|MU30|PC24|PRM1|SBR\d|SF50|WW24)$/;
const AIRLINER = /^(A3[0-4]\d|A[12]\dN|A35\w|A38\w|B7\w\w|B3[789]M|BCS\d|E1[379]\w|E29\d|E75\w|CRJ\w|AT[47]\w|DH8\w|SU95|MD[89]\d|F70|F100|RJ\w\w)$/;
export function kindOf({ cs, type, cat, airline, model, desc }, cls = '', weight = '') {
  const body = cls[0], engine = cls[2], text = `${model ?? ''} ${desc ?? ''}`;
  if (type === 'GND' || type === 'SERV' || type === 'TWR' || body === 'V' || (cat?.[0] === 'C' && !type)) return 'Ground vehicle';
  if (cat === 'A7' || body === 'H' || body === 'G') return 'Helicopter';
  if (['B1', 'B2', 'B3', 'B6'].includes(cat) || ['GLID', 'BALL', 'SHIP'].includes(type) || cls === 'L0-') return 'Glider, balloon, drone';
  if (BIZ.test(type ?? '')) return 'Business jet';
  if (/^[A-Z]{3}\d/.test(cs ?? '') && CARGO.has(cs.slice(0, 3))) return 'Cargo';
  if (FREIGHT_TYPES.has(type) || FREIGHTER.test(text)) return 'Cargo';
  if (engine === 'P' || engine === 'E' || cat === 'B4' || ((cls[1] === '1' || weight === 'L') && engine !== 'J' && !airline)) return 'Light aircraft';
  if (airline || (/^[A-Z]{3}\d/.test(cs ?? '') && AIRLINER.test(type ?? ''))) return 'Passenger';
  return type || cat ? 'Other' : '';
}
const WEIGHT = { L: 'Light', M: 'Medium', H: 'Heavy', J: 'Super heavy' };

// OpenFlights kennt neuere Airlines nicht oder unter altem Namen.
const NEWER = { EJU: 'easyJet Europe', EZS: 'easyJet Switzerland', WMT: 'Wizz Air Malta', WUK: 'Wizz Air UK', NSZ: 'Norwegian Air Sweden', NOZ: 'Norwegian Air Shuttle', EDV: 'Endeavor Air', JSX: 'JSX', LVL: 'LEVEL', TKJ: 'AJet',
  BOX: 'AeroLogic', RUK: 'Ryanair UK', MAY: 'Malta Air', LDA: 'Lauda Europe', OCN: 'Discover Airlines', ITY: 'ITA Airways', MXY: 'Breeze Airways', VXP: 'Avelo Airlines', AKJ: 'Akasa Air', FBU: 'French bee', NBT: 'Norse Atlantic Airways', UBT: 'Norse Atlantic UK', FAD: 'flyadeal', KNE: 'flynas', PBD: 'Pobeda' };
// Rufzeichen „DLH4AB“ → Lufthansa. Nur das Muster Airline-Code + Ziffer, sonst ist es eine Kennung wie DEABC.
export function airlineOf(cs) {
  const m = /^([A-Z]{3})\d/.exec(cs || '');
  return m ? NEWER[m[1]] ?? airlines[m[1]]?.[0] ?? '' : '';
}

// Flugliste ergänzen: type (Code), maker, model, airline, kind (Art), mil (Militär), size (Gewichtsklasse).
export function enrich(list) {
  const d = ready();
  for (const f of list) {
    const a = d && f.id ? lookup(d, f.id) : null;
    if (a) { f.type ||= a.code; f.maker = a.maker; f.model = a.model; } else if (f.desc) Object.assign(f, splitDesc(f.desc));
    const al = airlineOf(f.cs);
    if (al) f.airline = al;
    const c = classes[f.type];
    f.kind = kindOf(f, c?.[0], c?.[1]);
    if (d?.mil.has(parseInt(f.id, 16))) { f.mil = true; if (f.kind !== 'Helicopter') f.kind = 'Military'; } // Militär-Hubschrauber bleiben beides
    if (c && WEIGHT[c[1]]) f.size = WEIGHT[c[1]];
  }
  return list;
}

// Gleich nach dem Start laden, damit schon die ersten Flüge Typen haben (nicht in npm test).
if (!process.env.NODE_TEST_CONTEXT) setTimeout(ready, 1500).unref();
