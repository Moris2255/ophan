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
  const rows = [], types = [], typeIdx = new Map(), descOf = new Map();
  for (const line of text.split('\n')) {
    const [hex, , type, , desc] = line.split(';');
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
  return { hexes, kind, info, special };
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

// Rufzeichen „DLH4AB“ → Lufthansa. Nur das Muster Airline-Code + Ziffer, sonst ist es eine Kennung wie DEABC.
export function airlineOf(cs) {
  const m = /^([A-Z]{3})\d/.exec(cs || '');
  return m ? airlines[m[1]]?.[0] ?? '' : '';
}

// Flugliste ergänzen: type (Code), maker, model, airline.
export function enrich(list) {
  const d = ready();
  for (const f of list) {
    const a = d && f.id ? lookup(d, f.id) : null;
    if (a) { f.type ||= a.code; f.maker = a.maker; f.model = a.model; } else if (f.desc) Object.assign(f, splitDesc(f.desc));
    const al = airlineOf(f.cs);
    if (al) f.airline = al;
  }
  return list;
}

// Gleich nach dem Start laden, damit schon die ersten Flüge Typen haben (nicht in npm test).
if (!process.env.NODE_TEST_CONTEXT) setTimeout(ready, 1500).unref();
