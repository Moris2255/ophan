import { createRequire } from 'node:module';
import { parentPort } from 'node:worker_threads';
import { corners, ecef, glb, levelFor, reach, sample, settle, tileAt } from './houses-build.js';

const need = createRequire(import.meta.url), Lerc = need('lerc'), draco = need('draco3d/draco_decoder_nodejs.js')();
const HOUSES = 'https://basemaps3d.arcgis.com/arcgis/rest/services/OpenStreetMap3D_Buildings_v1/SceneServer/layers/0';
const GROUND = 'https://elevation3d.arcgis.com/arcgis/rest/services/WorldElevation3D/Terrain3D/ImageServer/tile';
const PAGE = 84, DEPTH = 3, WIDE = 20_000;

function memo(max, load) {
  const kept = new Map();
  return (key) => {
    let v = kept.get(key);
    if (v) kept.delete(key); else { v = load(key); v.catch(() => kept.delete(key)); }
    kept.set(key, v);
    if (kept.size > max) kept.delete(kept.keys().next().value);
    return v;
  };
}
async function load(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(20000), headers: { 'User-Agent': 'Ophan/0.9' } });
  if (!res.ok) { await res.body?.cancel(); throw Object.assign(new Error(`HTTP ${res.status}`), { status: res.status }); }
  return res;
}
const page = memo(600, async (n) => {
  const { nodes } = await (await load(`${HOUSES}/nodepages/${n}`)).json();
  if (!nodes) throw Object.assign(new Error('no such page'), { status: 404 });
  return nodes;
});
async function node(i) {
  const n = (await page(Math.floor(i / PAGE)))[i % PAGE];
  if (!n?.obb) throw Object.assign(new Error('no such part'), { status: 404 });
  return n;
}
const relief = memo(80, async (key) => {
  const d = Lerc.decode(await (await load(`${GROUND}/${key}`)).arrayBuffer());
  return { data: d.pixels[0], size: d.width };
});
async function groundAt(z, x, y) {
  for (let k = 0; k <= Math.min(z, 6); k++) {
    try {
      const n = 2 ** k, tile = await relief(`${z - k}/${Math.floor(y / n)}/${Math.floor(x / n)}`);
      return { tile, n, dx: x % n, dy: y % n };
    } catch (err) { if (err.status !== 404) throw err; }
  }
  return null;
}
async function grounds(points, z) {
  const tiles = new Map();
  for (const [lon, lat] of points) { const t = tileAt(lon, lat, z), x = Math.floor(t.x), y = Math.floor(t.y); if (!tiles.has(`${x}/${y}`)) tiles.set(`${x}/${y}`, groundAt(z, x, y)); }
  const ready = new Map(await Promise.all([...tiles].map(async ([k, v]) => [k, await v])));
  return (lon, lat) => {
    const t = tileAt(lon, lat, z), x = Math.floor(t.x), y = Math.floor(t.y), g = ready.get(`${x}/${y}`) ?? ready.values().next().value;
    return g ? sample(g.tile, (g.dx + t.x - x) / g.n, (g.dy + t.y - y) / g.n) : 0;
  };
}

async function volume(obb) {
  if (reach(obb) > WIDE) return { sphere: [...ecef(...obb.center), reach(obb)] };
  const c = corners(obb), lon = c.map((p) => p[0]), lat = c.map((p) => p[1]), h = c.map((p) => p[2]), RAD = Math.PI / 180;
  const w = Math.min(...lon), e = Math.max(...lon), s = Math.min(...lat), n = Math.max(...lat);
  if (e - w > 180) return { sphere: [...ecef(...obb.center), reach(obb)] };
  const spots = [0, 0.25, 0.5, 0.75, 1].flatMap((a) => [0, 0.25, 0.5, 0.75, 1].map((b) => [w + (e - w) * a, s + (n - s) * b]));
  const at = await grounds(spots, Math.max(0, levelFor(obb.center[1], 2 * reach(obb)) - 1)), g = spots.map((p) => at(...p));
  return { region: [w * RAD, s * RAD, e * RAD, n * RAD, Math.min(...g) + Math.min(...h) - 30, Math.max(...g) + Math.max(...h) + 30] };
}
async function part(i, depth) {
  const n = await node(i), kids = n.children ?? [], span = 2 * Math.max(...n.obb.halfSize);
  const [boundingVolume, children] = await Promise.all([volume(n.obb), Promise.all(kids.map(async (k) => {
    if (depth > 1) return part(k, depth - 1);
    const c = await node(k);
    return { boundingVolume: await volume(c.obb), geometricError: error(c), refine: 'REPLACE', content: { uri: `${k}.json` } };
  }))]);
  const out = { boundingVolume, geometricError: kids.length || n.mesh ? (span / (n.lodThreshold || 800)) * 16 : 0, refine: 'REPLACE' };
  if (n.mesh?.geometry) out.content = { uri: `${n.mesh.geometry.resource}-${i}.glb` };
  if (!kids.length) out.geometricError = 0;
  if (children.length) out.children = children;
  return out;
}
const error = (n) => ((2 * Math.max(...n.obb.halfSize)) / (n.lodThreshold || 800)) * 16;

async function shapes(resource, i) {
  const [{ obb }, raw, D] = await Promise.all([node(i), load(`${HOUSES}/nodes/${resource}/geometries/0`).then((r) => r.arrayBuffer()), draco]);
  const own = [], keep = (x) => { own.push(x); return x; };
  try {
    const bytes = new Int8Array(raw), buffer = keep(new D.DecoderBuffer()), decoder = keep(new D.Decoder()), mesh = keep(new D.Mesh()), info = keep(new D.MetadataQuerier());
    buffer.Init(bytes, bytes.length);
    if (!decoder.DecodeBufferToMesh(buffer, mesh).ok()) throw new Error('unreadable part');
    const n = mesh.num_points(), faces = mesh.num_faces(), [lon0, lat0, z0] = obb.center;
    const read = (attribute, type, View, width) => {
      const size = n * width * View.BYTES_PER_ELEMENT, at = D._malloc(size);
      try { decoder.GetAttributeDataArrayForAllPoints(mesh, attribute, type, size, at); return new View(D.HEAPF32.buffer.slice(at, at + size)); } finally { D._free(at); }
    };
    const size = faces * 12, at = D._malloc(size);
    let index;
    try { decoder.GetTrianglesUInt32Array(mesh, size, at); index = new Uint32Array(D.HEAPF32.buffer.slice(at, at + size)); } finally { D._free(at); }
    const place = decoder.GetAttribute(mesh, decoder.GetAttributeId(mesh, D.POSITION)), scale = decoder.GetAttributeMetadata(mesh, decoder.GetAttributeId(mesh, D.POSITION));
    const sx = info.GetDoubleEntry(scale, 'i3s-scale_x') || 1, sy = info.GetDoubleEntry(scale, 'i3s-scale_y') || 1, xyz = read(place, D.DT_FLOAT32, Float32Array, 3);
    const generic = decoder.GetAttributeId(mesh, D.GENERIC), feature = generic >= 0 ? read(decoder.GetAttribute(mesh, generic), D.DT_UINT32, Uint32Array, 1) : null;
    const lon = new Float64Array(n), lat = new Float64Array(n), z = new Float64Array(n);
    for (let k = 0; k < n; k++) { lon[k] = lon0 + xyz[k * 3] * sx; lat[k] = lat0 + xyz[k * 3 + 1] * sy; z[k] = z0 + xyz[k * 3 + 2]; }
    const spots = [];
    for (let k = 0; k < n; k += 8) spots.push([lon[k], lat[k]]);
    const look = settle({ lon, lat, z, feature }, await grounds(spots, levelFor(lat0, reach(obb))));
    return glb({ lon, lat, z, index, look });
  } finally { for (const x of own) D.destroy(x); }
}

parentPort.on('message', async ({ id, kind, resource, i }) => {
  try {
    const out = kind === 'glb' ? await shapes(resource, i) : Buffer.from(JSON.stringify({ asset: { version: '1.0' }, geometricError: 1e7, root: await part(i, DEPTH) }));
    const own = out.buffer.slice(out.byteOffset, out.byteOffset + out.length);
    parentPort.postMessage({ id, data: own }, [own]);
  } catch (err) { parentPort.postMessage({ id, error: err.message, status: err.status ?? 502 }); }
});
