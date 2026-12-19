// SATELLITEN: Bahndaten von CelesTrak. Die Positionen rechnet die App selbst aus.
// CelesTrak sperrt, wer zu oft lädt, darum reicht ein Abruf alle 6 Stunden.
import fs from 'node:fs';
import path from 'node:path';
import { cached, DATA_DIR, get, report, ROOT } from '../util.js';
import { enrich } from './satinfo.js';

report('celestrak', { name: 'CelesTrak', what: 'Satellite orbits', every: 'every 6 h', link: 'https://celestrak.org' });

// Gruppen nach Namen. Reihenfolge zählt: der erste Treffer gewinnt.
const GROUPS = [
  ['station', /^(ISS \(|CSS \(|SOYUZ-?MS|PROGRESS-?MS|CYGNUS|CREW DRAGON|DRAGON|SHENZHOU|TIANZHOU|HTV)/], // ohne „ISS OBJECT“ (Schrott)
  ['starlink', /^STARLINK/],
  ['nav', /^(GPS |NAVSTAR|GSAT0|COSMOS.*\([78]\d\dK?\)|BEIDOU|QZS|GALILEO)/],
  ['earth', /^(NOAA|METEOSAT|METOP|GOES|HIMAWARI|SENTINEL|LANDSAT|TERRA\b|AQUA\b|SUOMI|FENGYUN|METEOR-M|EWS|MTG|DMSP|WORLDVIEW|PLEIADES|FLOCK|SKYSAT|ICEYE|ENMAP)/],
];
export const groupOf = (name) => GROUPS.find(([, re]) => re.test(name))?.[0] ?? 'other';

const TITLE = { '25544': 'ISS', '48274': 'Tiangong' }; // schönere Namen für die Raumstationen

export function parse(tle) {
  const l = tle.split(/\r?\n/), out = [];
  for (let i = 0; i + 2 < l.length; i += 3) {
    if (l[i + 1][0] !== '1' || l[i + 2][0] !== '2') continue;
    if (/^(ISS|CSS) \((?!ZARYA|TIANHE)/.test(l[i])) continue; // angedockte Module, fliegen genau am selben Ort
    const name = l[i].trim(), id = l[i + 1].slice(2, 7).trim();
    out.push({ id, name: TITLE[id] ?? name, g: groupOf(name), l1: l[i + 1], l2: l[i + 2] });
  }
  return out;
}

// Die EXE bringt einen Vorrat vom Tag des Bauens mit, damit auch der erste Start ohne CelesTrak klappt.
const file = path.join(DATA_DIR, 'satellites.json'), stock = path.join(ROOT, 'vorrat', 'satellites.json');
if (!fs.existsSync(file) && fs.existsSync(stock)) fs.writeFileSync(file, fs.readFileSync(stock));

export async function satellites() {
  const e = await cached('satellites', 6 * 3600e3, async () => {
    const list = parse(await get('https://celestrak.org/NORAD/elements/gp.php?GROUP=active&FORMAT=tle', { type: 'text', timeout: 60000 }));
    if (list.length < 100) throw new Error('unexpected response');
    return list;
  }, { disk: true, retry: 2 * 3600e3 }).catch((err) => { report('celestrak', { ok: false, error: err.message }); throw err; });
  report('celestrak', { ok: !e.error, last: e.time, count: e.value.length, error: e.error?.message ?? null });
  return { time: e.time, list: enrich(e.value) };
}
