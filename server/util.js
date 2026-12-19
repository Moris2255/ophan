// Kleine Helfer für alle Datenquellen: Abruf, Zwischenspeicher, Status.
import fs from 'node:fs';
import path from 'node:path';

export const ROOT = path.resolve(import.meta.dirname, '..');
// Hier liegen zwischengespeicherte Daten (Satellitenbahnen, Kameralisten ...).
export const DATA_DIR = process.env.OPHAN_DATA || path.join(ROOT, 'daten');
fs.mkdirSync(DATA_DIR, { recursive: true });

// ---------- Einstellungen (Schlüssel usw., kommt nie ins Git) ----------
const SETTINGS_FILE = process.env.OPHAN_SETTINGS || path.join(ROOT, 'einstellungen.json');
export const settings = {
  aisstreamKey: '', contact: '',
  // KI-Analyst (server/ai.js)
  aiProvider: 'builtin', aiModel: '', aiLocalUrl: '', nvidiaKey: '', aiEngine: '', aiEngineModel: '', aiBriefing: '',
  // Kostenlose Schlüssel für weitere Kamera-Quellen, je Quelle (server/sources/cameras.js)
  keys: {},
};
try { Object.assign(settings, JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8'))); } catch { /* noch keine da */ }

// Schlüssel verschlüsselt speichern: In der EXE gibt electron.js nach dem Start Windows' eigene Verschlüsselung (DPAPI) her.
// In der Datei steht dann „dpapi:…“, nur dieses Windows-Konto auf diesem PC kann es lesen. Ohne (Tests, node) bleibt alles wie es ist.
const SECRETS = ['aisstreamKey', 'nvidiaKey'];
const SEALED = 'dpapi:';
let vault = null, writing = Promise.resolve();
const lost = new Map(); // nicht lesbare Schlüssel (anderes Profil): verschlüsselt behalten statt überschreiben, Pfad → Wert
const secretPairs = (o) => [...SECRETS.map((k) => [o, k]), ...Object.keys(o.keys ?? {}).map((k) => [o.keys, k])];
export async function useVault(v) {
  vault = v;
  let plain = false;
  for (const [o, k] of secretPairs(settings)) {
    const x = o[k];
    if (typeof x !== 'string' || !x) continue;
    if (!x.startsWith(SEALED)) { plain = true; continue; }
    try { o[k] = (await vault.decryptStringAsync(Buffer.from(x.slice(SEALED.length), 'base64'))).result; } catch { o[k] = ''; lost.set(o === settings ? k : `keys.${k}`, x); }
  }
  if (plain) await write(); // alte Klartext-Schlüssel einmalig verschlüsseln
}
async function write() {
  const out = { ...settings, keys: { ...(settings.keys ?? {}) } };
  if (vault) for (const [o, k] of secretPairs(out)) if (typeof o[k] === 'string' && o[k]) o[k] = SEALED + (await vault.encryptStringAsync(o[k])).toString('base64');
  for (const [p, v] of lost) { const [o, k] = p.startsWith('keys.') ? [out.keys, p.slice(5)] : [out, p]; if (!o[k]) o[k] = v; }
  fs.writeFileSync(SETTINGS_FILE, JSON.stringify(out, null, 2));
}
export const settingsSaved = () => writing; // für Tests
export function saveSettings(patch) {
  for (const k of Object.keys(settings)) if (typeof patch[k] === 'string') { settings[k] = patch[k].trim().slice(0, 400); lost.delete(k); }
  if (patch.keys && typeof patch.keys === 'object') {
    settings.keys = { ...(typeof settings.keys === 'object' && settings.keys ? settings.keys : {}) };
    for (const [k, v] of Object.entries(patch.keys)) {
      if (!/^[\w-]{1,40}$/.test(k) || typeof v !== 'string') continue;
      lost.delete(`keys.${k}`);
      if (v.trim()) settings.keys[k] = v.trim().slice(0, 400); else delete settings.keys[k];
    }
  }
  writing = writing.then(write).catch((err) => console.error('[error] settings', err.message));
}

// ---------- Status je Datenquelle (Reiter „Datenquellen“) ----------
export const status = {};
export function report(id, patch) {
  status[id] = { ...status[id], ...patch };
}

// ---------- Abruf ----------
export async function get(url, { type = 'json', timeout = 30000, headers = {} } = {}) {
  const contact = settings.contact ? ` (${settings.contact})` : '';
  const res = await fetch(url, {
    signal: AbortSignal.timeout(timeout),
    headers: { 'User-Agent': `Ophan/0.9${contact}`, ...headers },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  if (type === 'json') return res.json();
  if (type === 'buffer') return Buffer.from(await res.arrayBuffer());
  return res.text();
}

// ---------- Zwischenspeicher ----------
// Holt Daten höchstens alle `ttl` ms. Fällt die Quelle aus, gibt es den letzten
// guten Stand weiter und macht erst nach `retry` ms einen neuen Versuch.
const mem = new Map();
const MAX_ENTRIES = 300;

export async function cached(key, ttl, load, { disk = false, retry = 60000 } = {}) {
  const file = path.join(DATA_DIR, key.replace(/[^\w.-]/g, '_') + '.json');
  let e = mem.get(key);
  if (!e) {
    e = { time: 0, value: undefined, pending: null, failed: 0, error: null, disk };
    if (disk) try { Object.assign(e, JSON.parse(fs.readFileSync(file, 'utf8'))); } catch { /* leer */ }
    mem.set(key, e);
    if (mem.size > MAX_ENTRIES) {
      for (const [k, v] of mem) if (!v.disk && !v.pending && k !== key) { mem.delete(k); break; }
    }
  }
  const now = Date.now();
  if (e.value !== undefined && now - e.time < ttl) return e;
  if (now - e.failed < retry) {
    if (e.value !== undefined) return e;
    throw e.error;
  }
  e.pending ??= (async () => {
    try {
      e.value = await load();
      e.time = Date.now(); e.failed = 0; e.error = null;
      if (disk) fs.writeFileSync(file, JSON.stringify({ time: e.time, value: e.value }));
    } catch (err) {
      e.failed = Date.now(); e.error = err;
      if (e.value === undefined) throw err;
    } finally { e.pending = null; }
    return e;
  })();
  return e.pending;
}
