import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR, writeSafe } from './util.js';

const FILE = path.join(DATA_DIR, 'gesehen.json');
const AWAY = 2 * 3600e3, SAVE = 5 * 60e3;
let all = null, savedAt = 0;

export function visit(id, now = Date.now()) {
  if (!all) try { all = new Map(Object.entries(JSON.parse(fs.readFileSync(FILE, 'utf8')))); } catch { all = new Map(); }
  const old = all.get(id), back = !old || now - old.last > AWAY, v = { t: back ? now : old.t, last: now };
  all.set(id, v);
  if (back || now - savedAt > SAVE) {
    for (const [k, x] of all) if (now - x.last > AWAY) all.delete(k);
    savedAt = now;
    try { fs.mkdirSync(DATA_DIR, { recursive: true }); writeSafe(FILE, JSON.stringify(Object.fromEntries(all))); } catch {}
  }
  return { t: v.t, id: `${id}-${Math.round(v.t / 60e3).toString(36)}` };
}
