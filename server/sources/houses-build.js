const RAD = Math.PI / 180, A = 6378137, E2 = 0.00669437999014;

export function ecef(lon, lat, h, out = []) {
  const sa = Math.sin(lat * RAD), ca = Math.cos(lat * RAD), n = A / Math.sqrt(1 - E2 * sa * sa);
  out[0] = (n + h) * ca * Math.cos(lon * RAD); out[1] = (n + h) * ca * Math.sin(lon * RAD); out[2] = (n * (1 - E2) + h) * sa;
  return out;
}
export function geodetic([x, y, z]) {
  const p = Math.hypot(x, y), b = A * Math.sqrt(1 - E2), e = Math.atan2(z * A, p * b);
  const lat = Math.atan2(z + ((A * A - b * b) / b) * Math.sin(e) ** 3, p - E2 * A * Math.cos(e) ** 3);
  return [Math.atan2(y, x) / RAD, lat / RAD, p / Math.cos(lat) - A / Math.sqrt(1 - E2 * Math.sin(lat) ** 2)];
}

export const reach = (obb) => Math.hypot(...obb.halfSize);
export function corners({ center, halfSize: [a, b, c], quaternion: [x, y, z, w] }) {
  const o = ecef(...center), out = [];
  for (let i = 0; i < 8; i++) {
    const v = [i & 1 ? a : -a, i & 2 ? b : -b, i & 4 ? c : -c], t = [2 * (y * v[2] - z * v[1]), 2 * (z * v[0] - x * v[2]), 2 * (x * v[1] - y * v[0])];
    out.push(geodetic([o[0] + v[0] + w * t[0] + y * t[2] - z * t[1], o[1] + v[1] + w * t[1] + z * t[0] - x * t[2], o[2] + v[2] + w * t[2] + x * t[1] - y * t[0]]));
  }
  return out;
}

export function tileAt(lon, lat, z) {
  const n = 2 ** z, s = Math.sin(Math.max(-85, Math.min(85, lat)) * RAD);
  return { x: (((lon + 180) / 360) % 1) * n, y: Math.max(0, Math.min(n - 1e-6, (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n)) };
}
export const levelFor = (lat, metres) => Math.max(0, Math.min(13, Math.floor(Math.log2((2 * Math.PI * A * Math.cos(lat * RAD)) / Math.max(1, metres)))));
export function sample({ data, size }, fx, fy) {
  const x = Math.max(0, Math.min(1, fx)) * (size - 1), y = Math.max(0, Math.min(1, fy)) * (size - 1);
  const i = Math.min(size - 2, Math.floor(x)), j = Math.min(size - 2, Math.floor(y)), u = x - i, v = y - j, k = j * size + i;
  const h = (data[k] * (1 - u) + data[k + 1] * u) * (1 - v) + (data[k + size] * (1 - u) + data[k + size + 1] * u) * v;
  return h > -500 && h < 9000 ? h : 0;
}

export function settle({ lon, lat, z, feature }, ground) {
  const sum = new Map();
  for (let i = 0; i < z.length; i++) {
    const f = feature ? feature[i] : 0;
    let s = sum.get(f);
    if (!s) sum.set(f, s = { lon: 0, lat: 0, n: 0 });
    s.lon += lon[i]; s.lat += lat[i]; s.n++;
  }
  for (const [f, s] of sum) { s.h = ground(s.lon / s.n, s.lat / s.n); s.tint = (Math.imul(f + 1, 2654435761) >>> 24); }
  const look = new Uint8Array(z.length * 4);
  for (let i = 0; i < z.length; i++) {
    const s = sum.get(feature ? feature[i] : 0);
    look.set([s.tint, Math.max(0, Math.min(255, z[i] * 10)), 0, 255], i * 4);
    z[i] += s.h;
  }
  return look;
}

export function glb({ lon, lat, z, index, look }) {
  const n = z.length, o = ecef(lon[0] ?? 0, lat[0] ?? 0, z[0] ?? 0), pos = new Float32Array(n * 3), lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity], p = [];
  for (let i = 0; i < n; i++) {
    ecef(lon[i], lat[i], z[i], p);
    const v = [p[0] - o[0], p[2] - o[2], o[1] - p[1]];
    for (let k = 0; k < 3; k++) { pos[i * 3 + k] = v[k]; lo[k] = Math.min(lo[k], pos[i * 3 + k]); hi[k] = Math.max(hi[k], pos[i * 3 + k]); }
  }
  const small = n < 65535, tri = small ? Uint16Array.from(index) : index, a = Buffer.concat([Buffer.from(pos.buffer), look]), b = Buffer.from(tri.buffer, tri.byteOffset, tri.byteLength);
  const pad = (len) => (4 - (len % 4)) % 4, bin = Buffer.concat([a, b, Buffer.alloc(pad(b.length))]);
  const json = Buffer.from(JSON.stringify({
    asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0, translation: [o[0], o[2], -o[1]] }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0, COLOR_0: 2 }, indices: 1, material: 0 }] }], materials: [{ doubleSided: true, pbrMetallicRoughness: { baseColorFactor: [1, 1, 1, 1], metallicFactor: 0, roughnessFactor: 1 } }],
    buffers: [{ byteLength: bin.length }],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: n * 12, target: 34962 }, { buffer: 0, byteOffset: a.length, byteLength: b.length, target: 34963 }, { buffer: 0, byteOffset: n * 12, byteLength: n * 4, target: 34962 }],
    accessors: [{ bufferView: 0, componentType: 5126, count: n, type: 'VEC3', min: lo, max: hi }, { bufferView: 1, componentType: small ? 5123 : 5125, count: tri.length, type: 'SCALAR' }, { bufferView: 2, componentType: 5121, normalized: true, count: n, type: 'VEC4' }],
  }));
  const text = Buffer.concat([json, Buffer.alloc(pad(json.length), 32)]), head = Buffer.alloc(20), mid = Buffer.alloc(8);
  head.writeUInt32LE(0x46546c67, 0); head.writeUInt32LE(2, 4); head.writeUInt32LE(28 + text.length + bin.length, 8); head.writeUInt32LE(text.length, 12); head.writeUInt32LE(0x4e4f534a, 16);
  mid.writeUInt32LE(bin.length, 0); mid.writeUInt32LE(0x004e4942, 4);
  return Buffer.concat([head, text, mid, bin]);
}
