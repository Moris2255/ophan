import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream';
import { pathToFileURL } from 'node:url';
import { get, cached, ROOT, saveSettings, settings, status } from './util.js';
import * as flights from './sources/flights.js';
import * as ships from './sources/ships.js';
import { satellites } from './sources/satellites.js';
import * as trains from './sources/trains.js';
import { weather } from './sources/weather.js';
import { severe } from './sources/severe.js';
import { lightning } from './sources/lightning.js';
import { launches, liveLaunch } from './sources/launches.js';
import { events } from './sources/events.js';
import { news } from './sources/news.js';
import { alerts } from './sources/alerts.js';
import * as cameras from './sources/cameras.js';
import { roads } from './roads.js';
import * as sea from './sources/sea.js';
import * as earth from './sources/earth.js';
import * as houses from './sources/houses.js';
import { flightNet, flightPath } from './sources/trails.js';
import * as programs from './programs.js';
import * as research from './research.js';
import * as lock from './lock.js';
import * as vision from './vision.js';
import * as ai from './ai.js';
import * as watch from './watch.js';
import * as captures from './captures.js';
import * as update from './update.js';

const MIME = {
  '.html': 'text/html; charset=utf-8', '.htm': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.wasm': 'application/wasm', '.onnx': 'application/octet-stream', '.xml': 'text/xml', '.glb': 'model/gltf-binary',
};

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

const down = new Map();
let nominatimNext = 0;
const GEOCODERS = [
  ['photon', (q, lang) => get(`https://photon.komoot.io/api/?lang=${lang}&limit=6&q=${q}`, { timeout: 5000 }).then((d) => d.features.filter((f) => f.properties.name).map(({ properties: p, geometry: g }) => ({
    name: p.name, info: [p.state, p.country].filter(Boolean).join(', '), lon: g.coordinates[0], lat: g.coordinates[1], extent: p.extent,
  })))],
  ['nominatim', async (q, lang) => {
    const wait = nominatimNext - Date.now();
    nominatimNext = Math.max(Date.now(), nominatimNext) + 1100;
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    const d = await get(`https://nominatim.openstreetmap.org/search?format=jsonv2&addressdetails=1&limit=6&accept-language=${lang}&q=${q}`, { timeout: 6000 });
    return d.map((p) => ({
      name: p.name || p.display_name.split(',')[0], info: [p.address?.state, p.address?.country].filter(Boolean).join(', '), lat: +p.lat, lon: +p.lon,
      extent: p.boundingbox && [+p.boundingbox[2], +p.boundingbox[1], +p.boundingbox[3], +p.boundingbox[0]],
    }));
  }],
  ['openmeteo', (q, lang) => get(`https://geocoding-api.open-meteo.com/v1/search?count=6&language=${lang}&name=${q}`, { timeout: 5000 }).then((d) => (d.results ?? []).map((p) => ({
    name: p.name, info: [p.admin1, p.country].filter(Boolean).join(', '), lat: p.latitude, lon: p.longitude,
  })))],
];
async function geocode(term, lang) {
  const open = GEOCODERS.filter(([id]) => !(down.get(id) > Date.now()));
  let error, sure = open.length === GEOCODERS.length, asked = 0;
  for (const [id, find] of open.length ? open : GEOCODERS) {
    try {
      const list = await find(encodeURIComponent(term), lang);
      asked++;
      down.delete(id);
      if (list.length) return { list, sure: true };
    } catch (err) { error = err; sure = false; down.set(id, Date.now() + 120e3); }
  }
  if (error && !asked) throw error;
  return { list: [], sure };
}
const SHORT = { usa: 'United States', uk: 'United Kingdom', gb: 'United Kingdom', uae: 'United Arab Emirates', vae: 'United Arab Emirates' };
async function places(url) {
  const said = (url.searchParams.get('q') || '').trim().slice(0, 100), term = SHORT[said.toLowerCase()] ?? said;
  if (!term) return [];
  const lang = url.searchParams.get('lang') === 'de' ? 'de' : 'en';
  const e = await cached(`places-${lang}-${term.toLowerCase()}`, (v) => (v.sure ? 24 * 3600e3 : 30e3), () => geocode(term, lang), { retry: 5000 });
  return e.value.list;
}

const API = {
  '/api/flights/world': (u) => flights.world(Number(u.searchParams.get('since')) || 0, u.searchParams.get('on') !== '0'),
  '/api/flights/near': (u) => flights.near(num(u, 'lat'), num(u, 'lon'), num(u, 'r')),
  '/api/flights/path': (u) => flightPath(word(u, 'hex'), word(u, 'cs')),
  '/api/flights/info': (u) => flights.info(word(u, 'hex'), word(u, 'cs')),
  '/api/ships': () => ships.ships(),
  '/api/satellites': () => satellites(),
  '/api/trains/gps': () => trains.gps(),
  '/api/trains/route': (u) => trains.route({ from: [num(u, 'flat'), num(u, 'flon')], to: [num(u, 'tlat'), num(u, 'tlon')] }),
  '/api/trains/view': (u) => trains.view({ w: num(u, 'w'), s: num(u, 's'), e: num(u, 'e'), n: num(u, 'n'), level: u.searchParams.get('level') }),
  '/api/cameras': () => cameras.cameras(),
  '/api/sea/route': (u) => sea.route({ from: [num(u, 'flat'), num(u, 'flon')], to: [num(u, 'tlat'), num(u, 'tlon')], draft: num(u, 'draft') || 0, beam: num(u, 'beam') || 0, probe: u.searchParams.get('probe') !== '0' }),
  '/api/elevation': (u) => sea.elevation((u.searchParams.get('pts') || '').split(';').map((p) => p.split(',').map(Number))),
  '/api/weather': (u) => weather(num(u, 'lat'), num(u, 'lon')),
  '/api/severe': () => severe(),
  '/api/lightning': () => lightning(),
  '/api/launches': () => launches(),
  '/api/launches/live': () => liveLaunch(),
  '/api/events': () => events(),
  '/api/news': (u) => news({ q: (u.searchParams.get('q') || '').slice(0, 100), lang: /^[a-z]{2}$/.test(u.searchParams.get('lang') || '') ? u.searchParams.get('lang') : '' }),
  '/api/alerts': (u) => alerts(u.searchParams.get('strikes') !== '0'),
  '/api/ai': () => ai.state(),
  '/api/watches': () => ({ list: watch.list() }),
  '/api/cameras/roads': (u) => roads(Number(u.searchParams.get('lat')), Number(u.searchParams.get('lon'))),
  '/api/cameras/lookup': (u) => cameras.lookup(u.searchParams.get('id')),
  '/api/update': () => update.check(),
  '/api/status': () => ({ sources: status, settings: { aisstreamKey: !!settings.aisstreamKey, contact: settings.contact, keys: Object.fromEntries(Object.keys(settings.keys ?? {}).map((k) => [k, true])) } }),
  '/api/places': places,
  '/api/ai/live': () => ai.progress(),
  '/api/programs': (u, req) => ({ list: programs.list(req.socket.localPort), app: !!hooks.open }),
  '/api/vision/state': (u) => vision.modelState(u.searchParams.get('start') === '1'),
  '/api/vision/limit': (u) => vision.speedLimit(Number(u.searchParams.get('lat')), Number(u.searchParams.get('lon')), String(u.searchParams.get('name') ?? '').slice(0, 120)),
  '/api/earth/layers': () => earth.layers(),
  '/api/earth/legend': (u) => earth.legend(u.searchParams.get('cm')),
  '/api/earth/value': (u) => earth.value(u.searchParams.get('l'), u.searchParams.get('t'), num(u, 'lat'), num(u, 'lon')),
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
    pipeline(fs.createReadStream(file), res, () => {});
  });
}

function servePage(res, pathname) {
  const own = pathname.match(/^\/programme\/([a-z0-9-]+)\/(.+)$/);
  if (own) {
    const p = programs.find(own[1]);
    return p ? serveFile(res, p.root, own[2]) : send(res, 404, { error: 'not found' });
  }
  const [prefix, dir] = MOUNTS.find(([p]) => pathname.startsWith(p));
  const file = pathname.slice(prefix.length) || 'index.html';
  serveFile(res, path.join(ROOT, dir), file, file === 'index.html' ? 'no-store' : prefix === '/' ? 'no-cache' : 'max-age=86400');
}

async function readBody(req, max = 5000) {
  if (req.headers.origin !== `http://${req.headers.host}`) throw Object.assign(new Error('not allowed'), { code: 403 });
  const parts = [];
  let size = 0;
  for await (const part of req) {
    parts.push(part);
    size += part.length;
    if (size > max) throw Object.assign(new Error('too large'), { code: 413 });
  }
  try { return JSON.parse(Buffer.concat(parts).toString('utf8') || '{}'); } catch { throw Object.assign(new Error('invalid JSON'), { code: 400 }); }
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
    if (sub) {
      const p = programs.find(sub[1]);
      return p ? serveFile(res, p.root, decodeURIComponent(url.pathname).slice(1) || 'index.html') : send(res, 404, { error: 'not found' });
    }
    if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host)) return send(res, 403, { error: 'not allowed' });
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
    if (req.method === 'POST' && url.pathname === '/api/captures') return send(res, 200, await captures.save(req, url));
    if (req.method === 'POST') {
      const body = await readBody(req, ['/api/ai/chat', '/api/ai/warm'].includes(url.pathname) ? 400_000 : url.pathname === '/api/mods' ? 80_000 : /^\/api\/programs\/(fetch|write)$/.test(url.pathname) ? 10_000_000 : 5000), name = url.pathname.match(/^\/api\/programs\/(\w+)$/)?.[1];
      const gone = new AbortController();
      res.on('close', () => { if (!res.writableEnded) gone.abort(); });
      if (url.pathname === '/api/settings') return send(res, 200, changeSettings(body));
      const post = {
        '/api/ai/settings': () => ai.change(body), '/api/ai/chat': () => ai.chat(body, gone.signal), '/api/ai/warm': () => ai.warm(body), '/api/ai/install': () => ai.install(body.kind),
        '/api/ai/stop': () => { ai.stopEngine(); return { ok: true }; },
        '/api/ai/model': () => ai.getModel(String(body.id ?? '')),
        '/api/research/search': () => research.search(body), '/api/research/read': () => research.read(body),
        '/api/mods': () => programs.writeMod(body), '/api/mods/read': () => programs.readMod(String(body.name ?? '')),
        '/api/captures/folder': () => captures.folder(hooks),
        '/api/watches': () => watch.add(body), '/api/watches/remove': () => watch.remove(String(body.id ?? '')),
      }[url.pathname];
      if (post) return send(res, 200, await post());
      if (name) return send(res, 200, await programs.action(name, body, hooks));
      return send(res, 404, { error: 'not found' });
    }
    if (url.pathname === '/api/vision/model') return serveFile(res, path.dirname(vision.MODEL.file), path.basename(vision.MODEL.file), 'max-age=86400');
    if (url.pathname.startsWith('/api/earth/tile/')) return await earth.tile(res, url.pathname);
    if (url.pathname === '/api/flights/net') { const body = flightNet(); res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': body.length, 'Cache-Control': 'no-store' }); return res.end(body); }
    if (url.pathname.startsWith('/api/houses/')) return await houses.tile(res, url.pathname);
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
  try { programs.prepare(); } catch (err) { console.error('[error] add-ons', err.message); }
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
