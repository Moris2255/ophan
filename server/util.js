import fs from 'node:fs';
import path from 'node:path';

export const ROOT = path.resolve(import.meta.dirname, '..');
export const DATA_DIR = process.env.OPHAN_DATA || path.join(ROOT, 'daten');
fs.mkdirSync(DATA_DIR, { recursive: true });

const SETTINGS_FILE = process.env.OPHAN_SETTINGS || path.join(ROOT, 'einstellungen.json');
export const settings = {
  aisstreamKey: '', contact: '',
  aiProvider: 'builtin', aiModel: '', aiLocalUrl: '', nvidiaKey: '', aiEngine: '', aiEngineModel: '', aiBriefing: '',
  keys: {},
};
try { Object.assign(settings, JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8'))); } catch {}

const SECRETS = ['aisstreamKey', 'nvidiaKey'];
const SEALED = 'dpapi:';
let vault = null, writing = Promise.resolve();
const lost = new Map();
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
  if (plain) await write();
}
export function writeSafe(file, text) {
  const next = `${file}.neu`, fd = fs.openSync(next, 'w');
  try { fs.writeSync(fd, text); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  for (let i = 0; ; i++) {
    try { return fs.renameSync(next, file); } catch (err) {
      if (i === 4) throw err;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
    }
  }
}
export async function moveSoon(from, to) {
  for (let i = 0; ; i++) {
    try { return fs.renameSync(from, to); } catch (err) {
      if (i === 20) throw err;
      await new Promise((r) => setTimeout(r, 500));
    }
  }
}
async function write() {
  const out = { ...settings, keys: { ...(settings.keys ?? {}) } };
  if (vault) for (const [o, k] of secretPairs(out)) if (typeof o[k] === 'string' && o[k]) o[k] = SEALED + (await vault.encryptStringAsync(o[k])).toString('base64');
  for (const [p, v] of lost) { const [o, k] = p.startsWith('keys.') ? [out.keys, p.slice(5)] : [out, p]; if (!o[k]) o[k] = v; }
  writeSafe(SETTINGS_FILE, JSON.stringify(out, null, 2));
}
export const settingsSaved = () => writing;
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

export const status = {};
export function report(id, patch) {
  status[id] = { ...status[id], ...patch };
}

export async function get(url, { type = 'json', timeout = 30000, headers = {}, since = null } = {}) {
  const contact = settings.contact ? ` (${settings.contact})` : '';
  const res = await fetch(url, {
    signal: AbortSignal.timeout(timeout),
    headers: { 'User-Agent': `Ophan/0.9${contact}`, ...(since?.tag && { 'If-None-Match': since.tag }), ...(since?.date && { 'If-Modified-Since': since.date }), ...headers },
  });
  if (since && res.status === 304) return { same: true };
  if (!res.ok) {
    const s = Number(res.headers.get('x-rate-limit-retry-after-seconds') ?? res.headers.get('retry-after'));
    throw Object.assign(new Error(`HTTP ${res.status}`), s > 0 && { retry: Math.min(s, 86400) * 1000 });
  }
  if (since) return { body: await res.text(), since: { tag: res.headers.get('etag'), date: res.headers.get('last-modified') } };
  if (type === 'json') return res.json();
  if (type === 'buffer') return Buffer.from(await res.arrayBuffer());
  return res.text();
}

const mem = new Map();
const MAX_ENTRIES = 300;

const OFFLINE = /^(ENOTFOUND|EAI_AGAIN|ENETUNREACH|ENETDOWN)$/;
export async function cached(key, ttl, load, { disk = false, retry = 60000, patient = false, soon = 0 } = {}) {
  const file = path.join(DATA_DIR, key.replace(/[^\w.-]/g, '_') + '.json');
  const pause = file.replace(/\.json$/, '.pause.json');
  let e = mem.get(key);
  if (!e) {
    e = { time: 0, value: undefined, pending: null, failed: 0, error: null, disk };
    if (disk) try { Object.assign(e, JSON.parse(fs.readFileSync(file, 'utf8'))); } catch {}
    if (patient) try { const p = JSON.parse(fs.readFileSync(pause, 'utf8')); Object.assign(e, { failed: p.failed, fails: p.fails, error: new Error(p.message) }); } catch {}
    mem.set(key, e);
    for (const [k, v] of mem) if (!v.disk && !v.pending && v.keep && Date.now() - Math.max(v.time, v.failed) > v.keep + (v.error?.retry ?? 0)) mem.delete(k);
    if (mem.size > MAX_ENTRIES) {
      for (const [k, v] of mem) if (!v.disk && !v.pending && k !== key) { mem.delete(k); break; }
    }
  }
  e.keep = typeof ttl === 'number' ? ttl + Math.max(retry, 10 * 60e3) : 0;
  const now = Date.now();
  if (e.value !== undefined && now - e.time < (typeof ttl === 'function' ? ttl(e.value) : ttl)) return e;
  const wait = !patient ? retry : e.fails ? Math.min(Math.max(retry, 24 * 3600e3), retry * 3 ** (e.fails - 1)) : 60000;
  if (now - e.failed < Math.max(wait, e.error?.retry ?? 0)) {
    if (e.value !== undefined) return e;
    throw e.error;
  }
  e.pending ??= (async () => {
    try {
      e.value = await load();
      e.time = Date.now(); e.failed = 0; e.fails = 0; e.error = null;
      if (patient) fs.rmSync(pause, { force: true });
      if (disk) fs.writeFileSync(file, JSON.stringify({ time: e.time, value: e.value }));
    } catch (err) {
      e.failed = Date.now(); e.error = err;
      if (patient && !OFFLINE.test(err.cause?.code ?? '')) {
        e.fails = (e.fails ?? 0) + 1;
        try { fs.writeFileSync(pause, JSON.stringify({ failed: e.failed, fails: e.fails, message: err.message })); } catch {}
      }
      if (e.value === undefined) throw err;
    } finally { e.pending = null; }
    return e;
  })();
  if (soon && e.value !== undefined) return Promise.race([e.pending, new Promise((r) => setTimeout(r, soon, e))]);
  return e.pending;
}
export const failed = (id) => (err) => { report(id, { ok: false, error: err.message }); throw err; };
