import { Worker } from 'node:worker_threads';
import { report } from '../util.js';

report('houses', { name: 'OpenStreetMap 3D Buildings (Esri)', what: '3D view: houses', every: 'while 3D is on', link: 'https://www.arcgis.com/home/item.html?id=ca0470dbbddb4db28bad74ed39949e25' });

const waiting = new Map();
let crew = [], next = 0, ids = 0, rest = null;
function hire() {
  const w = new Worker(new URL('./houses.worker.js', import.meta.url));
  w.on('message', ({ id, data, error, status }) => {
    const job = waiting.get(id);
    waiting.delete(id);
    if (error) job?.no(Object.assign(new Error(error), { status })); else job?.ok(Buffer.from(data));
    if (!waiting.size) for (const x of crew) x.unref();
  });
  w.on('error', (err) => {
    crew = crew.filter((x) => x !== w);
    for (const [id, job] of waiting) if (job.w === w) { waiting.delete(id); job.no(err); }
  });
  crew.push(w);
  return w;
}
const ask = (job) => new Promise((ok, no) => {
  const id = ++ids, w = crew.length < 2 ? hire() : crew[next++ % crew.length];
  waiting.set(id, { ok, no, w });
  w.ref();
  w.postMessage({ id, ...job });
  clearTimeout(rest);
  rest = setTimeout(() => { if (waiting.size) return; for (const x of crew) x.terminate(); crew = []; }, 120_000);
  rest.unref();
});

export async function tile(res, pathname) {
  const m = pathname.match(/^\/api\/houses\/(?:(\d{1,9})-)?(\d{1,9})\.(json|glb)$/);
  if (!m || (m[3] === 'glb') !== (m[1] != null)) { res.writeHead(404); return res.end(); }
  try {
    const body = await ask({ kind: m[3], resource: Number(m[1]), i: Number(m[2]) });
    report('houses', { ok: true, last: Date.now(), error: null });
    res.writeHead(200, { 'Content-Type': m[3] === 'glb' ? 'model/gltf-binary' : 'application/json', 'Content-Length': body.length, 'Cache-Control': 'private, max-age=604800' });
    res.end(body);
  } catch (err) {
    if (err.status !== 404) report('houses', { ok: false, error: err.message });
    res.writeHead(err.status === 404 ? 404 : 502, { 'Cache-Control': 'no-store' });
    res.end();
  }
}
