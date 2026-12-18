// Lokaler Server: liefert die Oberfläche aus und holt die Daten ab.
// Hört nur auf 127.0.0.1, ist also von außen nicht erreichbar.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { get, cached, ROOT, saveSettings, settings, status } from './util.js';
import * as flights from './sources/flights.js';
import * as ships from './sources/ships.js';
import { satellites } from './sources/satellites.js';
import * as trains from './sources/trains.js';
import { weather } from './sources/weather.js';
import { alerts } from './sources/alerts.js';
import * as cameras from './sources/cameras.js';
import * as programs from './programs.js';
import * as research from './research.js';
import * as lock from './lock.js';
import * as vision from './vision.js';
import * as ai from './ai.js';
import * as watch from './watch.js';

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.wasm': 'application/wasm', '.onnx': 'application/octet-stream', '.xml': 'text/xml',
};

// Adresse -> Ordner. Alles andere ist nicht erreichbar.
const MOUNTS = [
  ['/vendor/cesium/', 'node_modules/cesium/Build/Cesium'],
  ['/vendor/satellite/', 'node_modules/satellite.js/dist'],
  ['/vendor/hls/', 'node_modules/hls.js/dist'],
  ['/vendor/ort/', 'node_modules/onnxruntime-web/dist'],
  ['/vendor/font/', 'node_modules/@fontsource-variable/noto-sans/files'],
  ['/', 'web'],
];

function num(url, k) {
  const raw = url.searchParams.get(k), v = Number(raw);
  if (!raw || !Number.isFinite(v)) throw Object.assign(new Error(`${k} missing`), { code: 400 });
  return v;
}
const word = (url, k) => (url.searchParams.get(k) || '').replace(/[^\w-]/g, '');

async function places(url) {
  const term = (url.searchParams.get('q') || '').trim().slice(0, 100);
  if (!term) return [];
  const lang = url.searchParams.get('lang') === 'de' ? 'de' : 'en';
  const e = await cached(`place-${lang}-${term.toLowerCase()}`, 24 * 3600e3, () => get(`https://photon.komoot.io/api/?lang=${lang}&limit=6&q=${encodeURIComponent(term)}`, { timeout: 8000 }));
  return e.value.features.filter((f) => f.properties.name).map(({ properties: p, geometry: g }) => ({
    name: p.name, info: [p.state, p.country].filter(Boolean).join(', '), lon: g.coordinates[0], lat: g.coordinates[1], extent: p.extent,
  }));
}

const API = {
  '/api/flights/world': () => flights.world(),
  '/api/flights/near': (u) => flights.near(num(u, 'lat'), num(u, 'lon'), num(u, 'r')),
  '/api/flights/info': (u) => flights.info(word(u, 'hex'), word(u, 'cs')),
  '/api/ships': () => ships.ships(),
  '/api/satellites': () => satellites(),
  '/api/trains/gps': () => trains.gps(),
  '/api/trains/view': (u) => trains.view({ w: num(u, 'w'), s: num(u, 's'), e: num(u, 'e'), n: num(u, 'n'), level: u.searchParams.get('level') }),
  '/api/cameras': () => cameras.cameras(),
  '/api/weather': (u) => weather(num(u, 'lat'), num(u, 'lon')),
  '/api/alerts': () => alerts(),
  '/api/ai': () => ai.state(),
  '/api/watches': () => ({ list: watch.list() }),
  '/api/cameras/lookup': (u) => cameras.lookup(u.searchParams.get('id')),
  // Der Schlüssel selbst geht nie zurück an die Oberfläche, nur ob einer da ist.
  '/api/status': () => ({ sources: status, settings: { aisstreamKey: !!settings.aisstreamKey, contact: settings.contact } }),
  '/api/places': places,
  '/api/programs': (u, req) => ({ list: programs.list(req.socket.localPort), app: !!hooks.open }),
  '/api/vision/state': (u) => vision.modelState(u.searchParams.get('start') === '1'),
  '/api/programs/fetch': (u) => programs.fetchFor(word(u, 'id'), u.searchParams.get('url')),
};

function send(res, code, body) {
  const b = Buffer.from(JSON.stringify(body));
  res.writeHead(code, { 'Content-Type': 'application/json', 'Content-Length': b.length, 'Cache-Control': 'no-store' });
  res.end(b);
}

function serveFile(res, base, rel, cache = 'no-cache') {
  const file = path.join(base, rel);
  if (!file.startsWith(path.resolve(base) + path.sep)) return send(res, 403, { error: 'not allowed' });
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) return send(res, 404, { error: 'not found' });
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream', 'Content-Length': st.size, 'Cache-Control': cache });
    fs.createReadStream(file).pipe(res);
  });
}

function servePage(res, pathname) {
  const own = pathname.match(/^\/programme\/([a-z0-9-]+)\/(.+)$/);
  if (own) { // Skripte der eigenen Programme
    const p = programs.find(own[1]);
    return p ? serveFile(res, p.root, own[2]) : send(res, 404, { error: 'not found' });
  }
  const [prefix, dir] = MOUNTS.find(([p]) => pathname.startsWith(p));
  serveFile(res, path.join(ROOT, dir), pathname.slice(prefix.length) || 'index.html', prefix === '/' ? 'no-cache' : 'max-age=86400');
}

// Nur die eigene Oberfläche darf etwas auslösen, keine fremde Webseite und kein Programm-Fenster.
async function readBody(req, max = 5000) {
  if (req.headers.origin !== `http://${req.headers.host}`) throw Object.assign(new Error('not allowed'), { code: 403 });
  let body = '';
  for await (const part of req) {
    body += part;
    if (body.length > max) throw Object.assign(new Error('too large'), { code: 413 });
  }
  try { return JSON.parse(body || '{}'); } catch { throw Object.assign(new Error('invalid JSON'), { code: 400 }); }
}

function changeSettings(patch) {
  const before = settings.aisstreamKey;
  saveSettings(patch);
  if (settings.aisstreamKey !== before) ships.connect();
  return { ok: true };
}

let hooks = {};

async function lockApi(url, req, port) {
  const name = url.pathname.slice('/api/lock/'.length);
  if (req.method !== 'POST') return name === 'state' ? lock.state(req) : (() => { throw Object.assign(new Error('not found'), { code: 404 }); })();
  const body = await readBody(req, 20_000);
  const fn = {
    challenge: () => lock.challenge(), unlock: () => lock.unlock(body, port), 'setup-code': () => lock.setupCode(req),
    'register-options': () => lock.registerOptions(req, body), register: () => lock.register(req, body, port),
    password: () => lock.setPassword(req, body), remove: () => lock.removeKey(req, body), options: () => lock.options(req, body),
    off: () => lock.off(req), now: () => { if (!lock.allowed(req)) throw Object.assign(new Error('locked'), { code: 401 }); lock.lockNow(body.why === 'idle' ? 'auto-locked' : 'locked'); return { lockPage: `http://localhost:${port}/sperre.html` }; },
    back: () => { if (!lock.allowed(req) && !req.headers['x-setup']) throw Object.assign(new Error('locked'), { code: 401 }); return lock.state(req).setup ? { code: lock.enterCode() } : (() => { throw Object.assign(new Error('locked'), { code: 401 }); })(); },
  }[name];
  if (!fn) throw Object.assign(new Error('not found'), { code: 404 });
  return fn();
}

async function handle(req, res) {
  const host = req.headers.host || '';
  try {
    const url = new URL(req.url, 'http://127.0.0.1');
    const sub = host.match(/^([a-z0-9-]+)\.localhost(:\d+)?$/);
    if (sub) { // Fenster eines eigenen Programms
      const p = programs.find(sub[1]);
      return p ? serveFile(res, p.root, decodeURIComponent(url.pathname).slice(1) || 'index.html') : send(res, 404, { error: 'not found' });
    }
    if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host)) return send(res, 403, { error: 'not allowed' });
    // Sperre (server/lock.js): gesperrt gibt es nur den Sperrbildschirm und /api/lock/…
    const port = Number(host.split(':')[1]) || 80, lockPage = `http://localhost:${port}/sperre.html`;
    if (url.pathname.startsWith('/api/lock/')) return send(res, 200, await lockApi(url, req, port));
    if (url.pathname === '/api/lock-enter') {
      const s = lock.enter(url.searchParams.get('c') ?? '');
      if (!s || !host.startsWith('127.0.0.1')) return send(res, 403, { error: 'code not valid' });
      res.writeHead(302, { Location: '/', 'Set-Cookie': `${lock.COOKIE}=${s}; HttpOnly; SameSite=Lax; Path=/`, 'Cache-Control': 'no-store' });
      return res.end();
    }
    if (!lock.allowed(req)) {
      if (url.pathname.startsWith('/api/')) return send(res, 401, { error: 'locked', lockPage });
      if (url.pathname === '/' || url.pathname === '/index.html') { res.writeHead(302, { Location: lockPage, 'Cache-Control': 'no-store' }); return res.end(); }
    }
    if (!url.pathname.startsWith('/api/')) return servePage(res, decodeURIComponent(url.pathname));
    if (req.method === 'POST') {
      const body = await readBody(req, url.pathname === '/api/ai/chat' ? 400_000 : url.pathname === '/api/mods' ? 80_000 : 5000), name = url.pathname.match(/^\/api\/programs\/(\w+)$/)?.[1];
      if (url.pathname === '/api/settings') return send(res, 200, changeSettings(body));
      const post = {
        '/api/ai/settings': () => ai.change(body), '/api/ai/chat': () => ai.chat(body), '/api/ai/install': () => ai.install(body.kind),
        '/api/ai/stop': () => { ai.stopEngine(); return { ok: true }; },
        '/api/ai/model': () => ai.getModel(String(body.id ?? '')),
        '/api/research/search': () => research.search(body), '/api/research/read': () => research.read(body),
        '/api/mods': () => programs.writeMod(body), '/api/mods/read': () => programs.readMod(String(body.name ?? '')),
        '/api/watches': () => watch.add(body), '/api/watches/remove': () => watch.remove(String(body.id ?? '')),
      }[url.pathname];
      if (post) return send(res, 200, await post());
      if (name) return send(res, 200, await programs.action(name, body, hooks));
      return send(res, 404, { error: 'not found' });
    }
    if (url.pathname === '/api/vision/model') return serveFile(res, path.dirname(vision.MODEL.file), path.basename(vision.MODEL.file), 'max-age=86400');
    if (url.pathname === '/api/vision/frame') return await vision.frame(req, res, url.searchParams.get('url'));
    const fn = API[url.pathname];
    if (!fn) return send(res, 404, { error: 'not found' });
    send(res, 200, await fn(url, req));
  } catch (err) {
    if (res.headersSent) return res.destroy();
    send(res, [400, 401, 403, 404, 413, 429].includes(err.code) ? err.code : 502, { error: err.message });
  }
}

export function start(port = 4173, appHooks = {}) {
  hooks = appHooks;
  programs.prepare();
  return new Promise((resolve, reject) => {
    const server = http.createServer(handle);
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => { ships.connect(); resolve({ server, port: server.address().port }); });
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { port } = await start(Number(process.env.PORT) || 4173);
  console.log(`Ophan running: http://127.0.0.1:${port}`);
}
