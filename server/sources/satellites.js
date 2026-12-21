import fs from 'node:fs';
import path from 'node:path';
import { cached, DATA_DIR, get, report, ROOT } from '../util.js';
import { enrich } from './satinfo.js';

report('celestrak', { name: 'CelesTrak', what: 'Satellite orbits', every: 'every 12 h', link: 'https://celestrak.org' });
report('satnogs', { name: 'SatNOGS DB', what: 'Newer satellite orbits when CelesTrak does not answer (CC BY-SA 4.0)', every: 'every 6 h', link: 'https://db.satnogs.org', ok: null });

const GROUPS = [
  ['station', /^(ISS \(|CSS \(|SOYUZ-?MS|PROGRESS-?MS|CYGNUS|CREW DRAGON|DRAGON|SHENZHOU|TIANZHOU|HTV)/],
  ['starlink', /^STARLINK/],
  ['nav', /^(GPS |NAVSTAR|GSAT0|COSMOS.*\([78]\d\dK?\)|BEIDOU|QZS|GALILEO)/],
  ['earth', /^(NOAA|METEOSAT|METOP|GOES|HIMAWARI|SENTINEL|LANDSAT|TERRA\b|AQUA\b|SUOMI|FENGYUN|METEOR-M|EWS|MTG|DMSP|WORLDVIEW|PLEIADES|FLOCK|SKYSAT|ICEYE|ENMAP)/],
];
export const groupOf = (name) => GROUPS.find(([, re]) => re.test(name))?.[0] ?? 'other';

const TITLE = { '25544': 'ISS', '48274': 'Tiangong' };

export function parse(tle) {
  const l = tle.split(/\r?\n/), out = [];
  for (let i = 0; i + 2 < l.length; i += 3) {
    if (l[i + 1][0] !== '1' || l[i + 2][0] !== '2') continue;
    if (/^(ISS|CSS) \((?!ZARYA|TIANHE)/.test(l[i])) continue;
    const name = l[i].trim(), id = l[i + 1].slice(2, 7).trim();
    out.push({ id, name: TITLE[id] ?? name, g: groupOf(name), l1: l[i + 1], l2: l[i + 2] });
  }
  return out;
}

export const epochOf = (l1) => { const y = Number(l1.slice(18, 20)), d = Number(l1.slice(20, 32)); return Date.UTC(y < 57 ? 2000 + y : 1900 + y, 0, 1) + (d - 1) * 864e5; };
const sum = (l) => { let n = 0; for (const c of l.slice(0, 68)) n += c === '-' ? 1 : c >= '0' && c <= '9' ? Number(c) : 0; return n % 10 === Number(l[68]); };
const whole = (l, n) => typeof l === 'string' && l.length === 69 && l[0] === n && sum(l);

export function refresh(list, extra, now = Date.now()) {
  const best = new Map();
  for (const x of extra ?? []) {
    if (!whole(x?.tle1, '1') || !whole(x.tle2, '2')) continue;
    const id = x.tle1.slice(2, 7).trim(), t = epochOf(x.tle1);
    if (!(t < now + 864e5) || t <= (best.get(id)?.t ?? 0)) continue;
    best.set(id, { t, l1: x.tle1, l2: x.tle2 });
  }
  let n = 0;
  const out = list.map((s) => {
    const b = best.get(s.id);
    if (!b || b.t <= epochOf(s.l1)) return s;
    n++;
    return { ...s, l1: b.l1, l2: b.l2, src: 'SatNOGS DB' };
  });
  return { list: out, n };
}

const file = path.join(DATA_DIR, 'satellites.json'), stock = path.join(ROOT, 'vorrat', 'satellites.json');
if (!fs.existsSync(file) && fs.existsSync(stock)) fs.writeFileSync(file, fs.readFileSync(stock));

const OLD = 24 * 3600e3;
export async function satellites() {
  const e = await cached('satellites', 12 * 3600e3, async () => {
    const list = parse(await get('https://celestrak.org/NORAD/elements/gp.php?GROUP=active&FORMAT=tle', { type: 'text', timeout: 60000 }));
    if (list.length < 100) throw new Error('unexpected response');
    return list;
  }, { disk: true, retry: 2 * 3600e3, patient: true }).catch((err) => { report('celestrak', { ok: false, error: err.message }); throw err; });
  report('celestrak', { ok: !e.error, last: e.time, count: e.value.length, error: e.error?.message ?? null });
  if (Date.now() - e.time < OLD) return { time: e.time, list: enrich(e.value) };
  try {
    const s = await cached('satnogs', 6 * 3600e3, async () => {
      const list = await get('https://db.satnogs.org/api/tle/?format=json', { timeout: 60000 });
      if (!Array.isArray(list) || list.length < 100) throw new Error('unexpected response');
      return list.map(({ tle1, tle2 }) => ({ tle1, tle2 }));
    }, { disk: true, retry: 2 * 3600e3, patient: true });
    const { list, n } = refresh(e.value, s.value);
    report('satnogs', { ok: !s.error, last: s.time, count: n, error: s.error?.message ?? null });
    return { time: Math.max(e.time, s.time), list: enrich(list) };
  } catch (err) {
    report('satnogs', { ok: false, error: err.message });
    return { time: e.time, list: enrich(e.value) };
  }
}
