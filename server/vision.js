// KAMERA-ANALYSE: Erkennungsmodell bereitstellen und Kamerabilder durchreichen.
// Das Modell (RF-DETR medium, Apache 2.0) wird beim ersten Einschalten einmal geladen
// und liegt dann bei den Daten. Die Erkennung selbst läuft in der Oberfläche auf der Grafikkarte.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { DATA_DIR } from './util.js';
import { cameras, lookup, lookupHosts } from './sources/cameras.js';

export const MODEL = {
  // medium statt small (19.12.): auf echten Highway-Bildern genauer, kaum langsamer. large brachte kaum mehr, war 2,5× langsamer.
  file: path.join(DATA_DIR, 'modelle', 'rfdetr-medium.onnx'),
  url: 'https://huggingface.co/onnx-community/rfdetr_medium-ONNX/resolve/main/onnx/model.onnx',
  size: 121_015_411,
  sha256: '768928acf337ac86d069c9d55a929e11e563c1e1d272a3ffc9366248d66b2654',
};
const state = { have: 0, error: null, pending: null };
const ready = () => { try { return fs.statSync(MODEL.file).size === MODEL.size; } catch { return false; } };

async function download() {
  const part = `${MODEL.file}.part`;
  fs.mkdirSync(path.dirname(part), { recursive: true });
  const res = await fetch(MODEL.url, { signal: AbortSignal.timeout(15 * 60e3) });
  if (!res.ok) throw new Error(`Model: HTTP ${res.status}`);
  const hash = crypto.createHash('sha256');
  state.have = 0;
  const count = new TransformStream({ transform(chunk, c) { state.have += chunk.length; hash.update(chunk); c.enqueue(chunk); } });
  await pipeline(Readable.fromWeb(res.body.pipeThrough(count)), fs.createWriteStream(part));
  if (hash.digest('hex') !== MODEL.sha256) { fs.rmSync(part, { force: true }); throw new Error('Model arrived damaged'); }
  fs.renameSync(part, MODEL.file);
}

// Stand des Modells. Mit start=1 beginnt der Download, falls es noch fehlt.
export function modelState(start) {
  if (!ready() && start && !state.pending) {
    state.error = null;
    state.pending = download().catch((err) => { state.error = err.message; }).finally(() => { state.pending = null; });
  }
  return { ready: ready(), loading: !!state.pending, have: state.have, total: MODEL.size, error: state.error };
}

// ---------- Kamerabilder und Live-Streams durchreichen ----------
// Fremde Bilder darf die Oberfläche nur anzeigen, nicht auslesen. Darum holt der Server sie ab.
// Erlaubt sind nur Server, die in den Kameralisten vorkommen – kein offener Durchreicher.
let hosts = null, hostsTime = 0;
async function allowed(url) {
  if (!hosts || Date.now() - hostsTime > 3600e3) {
    const { list } = await cameras();
    hosts = new Set();
    for (const c of list) for (const u of [c.video, c.stream, ...c.images.map((i) => i.url)]) if (u) try { hosts.add(new URL(u).host); } catch { /* kaputt */ }
    hostsTime = Date.now();
  }
  return hosts.has(url.host) || lookupHosts.has(url.host);
}

// Jede Adresse in einer Playlist (Zeilen und URI="…") wird absolut und zeigt auf diesen Server.
export function rewritePlaylist(text, base) {
  const own = (u) => `/api/vision/frame?url=${encodeURIComponent(new URL(u, base).href)}`;
  return text.split(/\r?\n/).map((l) => (!l.trim() ? l : l.startsWith('#') ? l.replace(/URI="([^"]+)"/g, (_, u) => `URI="${own(u)}"`) : own(l.trim()))).join('\n');
}

export async function frame(req, res, raw) {
  let url;
  try { url = new URL(raw); } catch { throw Object.assign(new Error('Address missing'), { code: 400 }); }
  if (url.protocol !== 'https:' || !(await allowed(url))) throw Object.assign(new Error('not allowed'), { code: 403 });
  const range = req.headers.range;
  // Eigener Abbruch statt AbortSignal.timeout: 30 s bis zur Antwort, danach darf der Inhalt laufen, solange Daten kommen.
  // Bricht der Betrachter ab (Fenster zu), wird auch der Abruf beendet. So landet nie ein Abbruch ungefangen im Hauptprozess.
  const ac = new AbortController(), stop = () => ac.abort();
  let timer = setTimeout(stop, 30000);
  res.once('close', stop);
  let up;
  try {
    up = await fetch(url, { signal: ac.signal, headers: { 'User-Agent': 'Ophan/0.9', 'Accept-Encoding': 'identity', ...(range ? { Range: range } : {}) } });
  } catch (err) { clearTimeout(timer); throw Object.assign(new Error(ac.signal.aborted ? 'Camera: no answer' : `Camera: ${err.message}`), { code: 504 }); }
  const type = up.headers.get('content-type') || '';
  if (!up.ok || !/^(image|video)\/|octet-stream|mpegurl/i.test(type)) throw Object.assign(new Error(`Camera: HTTP ${up.status}`), { code: 502 });
  const head = { 'Content-Type': type, 'Cache-Control': 'no-store' };
  if (/mpegurl/i.test(type)) { // Playlist: alle Adressen darin zeigen ebenfalls auf diesen Server
    const text = rewritePlaylist(await up.text().finally(() => clearTimeout(timer)), url);
    res.writeHead(200, { ...head, 'Content-Length': Buffer.byteLength(text) });
    return res.end(text);
  }
  // ungepackt anfordern, sonst passt die weitergereichte Länge nicht zum entpackten Inhalt
  for (const k of ['content-length', 'content-range', 'accept-ranges']) if (up.headers.get(k) && !up.headers.get('content-encoding')) head[k] = up.headers.get(k);
  res.writeHead(up.status, head);
  const idle = () => { clearTimeout(timer); timer = setTimeout(stop, 30000); }; // 30 s ohne neue Daten = hängt
  const body = Readable.fromWeb(up.body);
  body.on('data', idle);
  idle();
  await pipeline(body, res).catch(() => { /* Betrachter weg oder Kamera hängt: nichts mehr zu tun */ }).finally(() => clearTimeout(timer));
}
