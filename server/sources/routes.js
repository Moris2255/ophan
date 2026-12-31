import fs from 'node:fs';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { DATA_DIR, get, report } from '../util.js';
import { plain } from './routes-build.js';

const FILE = path.join(DATA_DIR, 'flight-routes.txt'), WEEK = 7 * 24 * 3600e3, RAD = Math.PI / 180;
report('flight-routes', { name: 'Virtual Radar Server (routes)', what: 'Departure and destination by flight number, for the net of flight paths', every: 'once a week', link: 'https://github.com/vradarserver/standing-data' });

let list = null, loading = null, failedAt = 0, checked = 0;
export function open(buf) { const at = buf.indexOf(10); return { spots: JSON.parse(buf.toString('latin1', 0, at)), rows: buf.subarray(at + 1) }; }
const cut = (gz) => new Promise((ok, no) => {
  const w = new Worker(new URL('./routes.worker.js', import.meta.url));
  w.once('message', (d) => { w.terminate(); if (d.error) no(new Error(d.error)); else ok(Buffer.from(d.out)); });
  w.once('error', no);
  w.postMessage(gz);
});
async function load() {
  const stat = await fs.promises.stat(FILE).catch(() => null);
  if (stat && !list) try { list = open(await fs.promises.readFile(FILE)); } catch {}
  if (!list || Date.now() - stat.mtimeMs > WEEK) {
    try {
      const out = await cut(await get('https://codeload.github.com/vradarserver/standing-data/tar.gz/refs/heads/main', { type: 'buffer', timeout: 120000 }));
      list = open(out);
      await fs.promises.writeFile(`${FILE}.neu`, out);
      await fs.promises.rename(`${FILE}.neu`, FILE);
    } catch (err) { failedAt = Date.now(); report('flight-routes', { ok: false, error: err.message }); if (!list) throw err; return; }
  }
  checked = Date.now();
  report('flight-routes', { ok: true, last: (await fs.promises.stat(FILE)).mtimeMs, count: list.rows.length, error: null });
}
export function ready() {
  if (!loading && Date.now() - checked > 24 * 3600e3 && Date.now() - failedAt > 10 * 60e3) loading = load().catch(() => {}).finally(() => { loading = null; });
  return list;
}
export const waiting = () => !list && !!loading;

export function wayOf(db, cs) {
  const want = plain(cs), { rows, spots } = db;
  if (!want) return null;
  let lo = 0, hi = rows.length;
  while (lo < hi) {
    let from = (lo + hi) >> 1;
    while (from > lo && rows[from - 1] !== 10) from--;
    const end = rows.indexOf(10, from), [key, way] = rows.toString('latin1', from, end).split(' ');
    if (key === want) return way.split('-').map((x) => spots[x]);
    if (key < want) lo = end + 1; else hi = from;
  }
  return null;
}
const metres = (a, b) => 12742016 * Math.asin(Math.min(1, Math.sqrt(Math.sin(((b[0] - a[0]) * RAD) / 2) ** 2 + Math.cos(a[0] * RAD) * Math.cos(b[0] * RAD) * Math.sin(((b[1] - a[1]) * RAD) / 2) ** 2)));
export const course = (a, b) => { const d = (b[1] - a[1]) * RAD, f = a[0] * RAD, g = b[0] * RAD; return (Math.atan2(Math.sin(d) * Math.cos(g), Math.cos(f) * Math.sin(g) - Math.sin(f) * Math.cos(g) * Math.cos(d)) / RAD + 360) % 360; };
export function startOf(way, here, trk) {
  let best = null, least = 1.25;
  for (let i = 1; i < way.length; i++) {
    const [a, b] = [way[i - 1], way[i]], direct = metres(a, b), done = metres(a, here), left = metres(here, b), over = (done + left - 80_000) / Math.max(direct, 50_000);
    if (left > 100_000 && done > 60_000 && Math.abs(((course(here, b) - trk + 540) % 360) - 180) > 75) continue;
    if (over < least) { least = over; best = a; }
  }
  return best;
}
