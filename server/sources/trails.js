import fs from 'node:fs';
import path from 'node:path';
import { cached, DATA_DIR, get, report } from '../util.js';
import { isMilitary, ready } from './aircraftdb.js';
import * as routes from './routes.js';

const MIN = 60e3, RAD = Math.PI / 180, W = 5, MOST = 800, FILE = path.join(DATA_DIR, 'flights-trails.bin');
report('flight-paths', { name: 'OpenSky Network (flight paths)', what: 'Flown path of the aircraft you select', every: 'when you select an aircraft', link: 'https://opensky-network.org' });

export function metres(a, b, c, d) {
  const x = Math.sin(((c - a) * RAD) / 2) ** 2 + Math.cos(a * RAD) * Math.cos(c * RAD) * Math.sin(((d - b) * RAD) / 2) ** 2;
  return 12742016 * Math.asin(Math.min(1, Math.sqrt(x)));
}
const turned = (a, b) => Math.abs(((a - b + 540) % 360) - 180);
export function joins(a, b) {
  const s = (b[0] - a[0]) / 1000, v = metres(a[1], a[2], b[1], b[2]) / Math.max(1, s);
  return s < 900 ? true : v > 60 && v < 400;
}
const wild = (a, b) => metres(a[1], a[2], b[1], b[2]) > (500 * (b[0] - a[0])) / 1000 + 3000;
function onLine(a, b, c) {
  const k = (b[0] - a[0]) / (c[0] - a[0]), x = Math.cos(b[1] * RAD) * 111195, dl = (l) => ((l - a[2] + 540) % 360) - 180;
  const px = dl(b[2]) * x, py = (b[1] - a[1]) * 111195, qx = dl(c[2]) * x, qy = (c[1] - a[1]) * 111195, len = Math.hypot(qx, qy);
  if (len < 50 || (px * qx + py * qy) / len > len) return false;
  const bow = ((len / 2) ** 2 / 12742016) * Math.min(3, Math.abs(Math.tan(b[1] * RAD)));
  return Math.abs(px * qy - py * qx) / len < 200 + bow && Math.abs(b[3] - (a[3] + (c[3] - a[3]) * k)) < 60 && Math.abs(b[4] - (a[4] + (c[4] - a[4]) * k)) < 12;
}

export class Trails {
  constructor() { this.all = new Map(); this.swept = 0; }
  points(id) {
    const p = this.all.get(id)?.p ?? [], out = [];
    for (let i = 0; i < p.length; i += W) out.push(p.slice(i, i + W));
    return out;
  }
  start(f) { this.all.set(f.id, { cs: f.cs, p: [f.t, f.lat, f.lon, f.alt, f.gs], trk: f.trk, vr: f.vr, from: null, down: 0, odd: 0 }); }
  note(list, now = Date.now()) {
    for (const f of list) {
      if (f.mil || f.kind === 'Ground vehicle') { this.all.delete(f.id); continue; }
      if (f.t > now + MIN) continue;
      const t = this.all.get(f.id), here = [f.t, f.lat, f.lon, f.alt, f.gs];
      if (!t) { if (!f.ground && f.gs > 15) this.start(f); continue; }
      const n = t.p.length, last = t.p.slice(n - W);
      if (f.t - last[0] < 3000) continue;
      if (f.ground) {
        if (!t.down && last[3] < 3000 && joins(last, here) && !wild(last, here)) { t.p.push(f.t, f.lat, f.lon, 0, f.gs); t.down = f.t; }
        continue;
      }
      if (t.down || !joins(last, here) || (f.t - last[0] > 15 * MIN && t.cs && f.cs && t.cs !== f.cs)) { if (f.gs > 15) this.start(f); continue; }
      if (wild(last, here)) { if (++t.odd > 2) this.start(f); continue; }
      t.odd = 0; t.cs = f.cs || t.cs;
      const a = n > W ? t.p.slice(n - 2 * W, n - W) : null;
      if (a && t.from && f.t - a[0] < 10 * MIN && turned(f.trk, t.from[0]) < 2.5 && Math.abs(f.vr - t.from[1]) < 1.5 && onLine(a, last, here)) t.p.splice(n - W, W, ...here);
      else { t.from = [t.trk, t.vr]; t.p.push(...here); }
      t.trk = f.trk; t.vr = f.vr;
      if (t.p.length > MOST * W) this.thin(t);
    }
    if (now - this.swept > MIN) this.sweep(now);
  }
  thin(t) {
    const n = t.p.length / W, out = [];
    for (let i = 0; i < n; i++) if (i === 0 || i > n / 2 || i % 2 === 0) out.push(...t.p.slice(i * W, i * W + W));
    t.p = out;
  }
  sweep(now) {
    this.swept = now;
    for (const [id, t] of this.all) if (isMilitary(id) || now - t.p[t.p.length - W] > (t.down ? 30 : 300) * MIN) this.all.delete(id);
  }
  merge(id, cs, found) {
    if (!found.length) return;
    const t = this.all.get(id), own = this.points(id), end = found.at(-1);
    const rest = t && own.length && (own.at(-1)[0] <= end[0] || joins(end, own.find((x) => x[0] > end[0]))) ? own : [], all = [...found];
    let k = 0;
    for (const x of rest) {
      while (k < found.length - 1 && found[k + 1][0] <= x[0]) k++;
      if (x[0] >= found[0][0] && Math.min(Math.abs(x[0] - found[k][0]), Math.abs((found[k + 1] ?? found[k])[0] - x[0])) > 150e3) all.push(x);
      else if (x[0] > end[0] + 5000) all.push(x);
    }
    all.sort((a, b) => a[0] - b[0]);
    const p = [];
    if (t) t.known = null;
    for (const x of new Set(all)) { const n = p.length; if (!n || (x[0] > p[n - W] && !wild(p.slice(n - W), x))) p.push(...x); }
    this.all.set(id, { trk: NaN, vr: NaN, odd: 0, down: 0, ...t, cs: cs || t?.cs || '', p, from: null });
  }
  startOf(t, db) {
    if (t.known === t.cs) return t.start;
    const n = t.p.length, first = t.p.slice(1, 3), way = t.p[3] < 1500 ? null : routes.wayOf(db, t.cs);
    t.known = t.cs;
    t.start = way && routes.startOf(way, first, n > W ? routes.course(first, t.p.slice(n - W + 1, n - W + 3)) : t.trk);
    return t.start;
  }
  pack(flying = false, db = null, more = false) {
    const ids = [], n = [], cs = [], down = [], parts = [], from = [];
    for (const [id, t] of this.all) {
      if (flying) {
        if (t.down || isMilitary(id)) continue;
        from.push(...((db && this.startOf(t, db)) || [99, 0]));
      }
      ids.push(id); n.push(t.p.length / W); cs.push(t.cs); down.push(t.down); parts.push(t.p);
    }
    const head = Buffer.from(JSON.stringify(flying ? { ids, n, from, more } : { ids, n, cs, down })), at = 4 + Math.ceil(head.length / 4) * 4, total = n.reduce((a, b) => a + b, 0);
    const out = Buffer.alloc(at + total * W * 4), ints = new Int32Array(out.buffer, out.byteOffset + at, total * W);
    out.writeUInt32LE(head.length, 0); out.fill(32, 4, at); head.copy(out, 4);
    let i = 0;
    for (const p of parts) for (let k = 0; k < p.length; k += W) { ints[i++] = p[k] / 1000; ints[i++] = Math.round(p[k + 1] * 1e5); ints[i++] = Math.round(p[k + 2] * 1e5); ints[i++] = p[k + 3]; ints[i++] = Math.round(p[k + 4]); }
    return out;
  }
  unpack(buf, now = Date.now()) {
    const len = buf.readUInt32LE(0), { ids, n, cs, down } = JSON.parse(buf.toString('utf8', 4, 4 + len)), at = 4 + Math.ceil(len / 4) * 4;
    const ints = new Int32Array(buf.buffer.slice(buf.byteOffset + at, buf.byteOffset + buf.length));
    let i = 0;
    ids.forEach((id, j) => {
      const p = [];
      for (let k = 0; k < n[j]; k++, i += W) p.push(ints[i] * 1000, ints[i + 1] / 1e5, ints[i + 2] / 1e5, ints[i + 3], ints[i + 4]);
      if (!this.all.has(id) && p.length) this.all.set(id, { cs: cs[j], p, trk: NaN, vr: NaN, from: null, down: down[j], odd: 0 });
    });
    this.sweep(now);
  }
}

export function flown(raw) {
  const all = (raw?.path ?? []).filter((x) => x[1] != null && x[2] != null).map((x) => [x[0] * 1000, x[1], x[2], x[5] ? 0 : Math.max(0, x[3] ?? 0), 0]);
  let from = 0;
  for (let i = 1; i < all.length; i++) {
    const a = all[i - 1], b = all[i];
    if (!joins(a, b) || (b[0] - a[0] > 10 * MIN && a[3] < 1000 && b[3] < 1000)) from = i;
  }
  const list = [];
  for (const x of all.slice(from)) if (!list.length || (x[0] > list.at(-1)[0] && !wild(list.at(-1), x))) list.push(x);
  list.forEach((x, i) => {
    let a = i, b = i;
    while (a > 0 && x[0] - list[a][0] < 25e3) a--;
    while (b < list.length - 1 && list[b][0] - x[0] < 25e3) b++;
    let way = 0;
    for (let k = a; k < b; k++) way += metres(list[k][1], list[k][2], list[k + 1][1], list[k + 1][2]);
    x[4] = b > a ? Math.min(380, way / ((list[b][0] - list[a][0]) / 1000)) : 0;
  });
  return list;
}

export const trails = new Trails();
export function flightNet() {
  const db = routes.ready(), known = ready();
  return (known ? trails : new Trails()).pack(true, db, !known || (!db && routes.waiting()));
}
let opened = false, saved = Date.now(), saving = null;
export function open() {
  if (opened) return;
  opened = true;
  try { trails.unpack(fs.readFileSync(FILE)); } catch {}
}
export function save(force = false) {
  if (saving || (!force && Date.now() - saved < 5 * MIN)) return saving;
  saved = Date.now();
  saving = fs.promises.writeFile(`${FILE}.neu`, trails.pack()).then(() => fs.promises.rename(`${FILE}.neu`, FILE)).catch(() => {}).finally(() => { saving = null; });
  return saving;
}

const limit = (err) => (err.message === 'HTTP 429' ? 'Daily limit reached, keeping the last data' : err.message);
const asked = new Map();
let pause = 0;
const complete = (list) => list.length > 1 && list[0][3] < 1500 && !list.some((x, i) => i && x[0] - list[i - 1][0] > 20 * MIN);
export async function flightPath(hex, cs) {
  if (!/^[0-9a-f]{6}$/.test(hex)) return { list: [] };
  const known = ready();
  if (!known) return { list: [], wait: true };
  if (isMilitary(hex)) return { list: [], military: true };
  const now = Date.now();
  if (now > pause && !complete(trails.points(hex)) && now - (asked.get(hex) ?? 0) > 30 * MIN) {
    asked.set(hex, now);
    for (const [k, at] of asked) if (now - at > 60 * MIN) asked.delete(k);
    try {
      const e = await cached(`track-${hex}`, 10 * MIN, () => get(`https://opensky-network.org/api/tracks/all?icao24=${hex}&time=0`, { timeout: 12000 }), { retry: 5 * MIN });
      trails.merge(hex, cs, flown(e.value));
      report('flight-paths', { ok: true, last: Date.now(), error: null });
    } catch (err) {
      if (err.message === 'HTTP 429') { pause = now + Math.max(10 * MIN, err.retry ?? 0); asked.delete(hex); }
      if (err.message !== 'HTTP 404') report('flight-paths', { ok: false, error: limit(err) });
    }
  }
  const list = trails.points(hex);
  return { list, whole: list.length > 1 && list[0][3] < 1500 };
}
