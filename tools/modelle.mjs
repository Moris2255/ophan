// Baut die 3D-Modelle für verfolgte Flugzeuge (web/models/*.glb): Verkehrsflugzeug, Businessjet, Kleinflugzeug, Hubschrauber.
// Selbst gebaut aus einfachen Formen, darum ohne fremde Lizenz. Licht ist in die Farben eingebacken (unbeleuchtetes Material),
// so sehen die Modelle bei Tag und Nacht gleich aus. Nase zeigt nach +X, oben ist +Y (glTF), Maße in Metern.
// Neu bauen: node tools/modelle.mjs
import fs from 'node:fs';

const COL = { body: [0.93, 0.94, 0.96], wing: [0.66, 0.69, 0.74], dark: [0.16, 0.18, 0.21], tail: [0.30, 0.56, 0.94], grey: [0.78, 0.8, 0.83] };
const LIGHT = norm([0.35, 0.85, 0.4]);

function norm(v) { const l = Math.hypot(...v) || 1; return v.map((x) => x / l); }
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

// Ein Teil des Modells (Knoten): Dreiecke mit Flächen-Normalen und eingebackener Helligkeit
class Mesh {
  pos = []; nor = []; col = [];
  tri(a, b, c, color, center) {
    let n = cross(sub(b, a), sub(c, a));
    if (Math.hypot(...n) < 1e-9) return;
    n = norm(n);
    const m = [(a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3, (a[2] + b[2] + c[2]) / 3];
    if (center && dot(n, sub(m, center)) < 0) { [b, c] = [c, b]; n = n.map((x) => -x); }
    const k = 0.5 + 0.5 * Math.max(0, dot(n, LIGHT)) + 0.08 * n[1];
    const rgb = color.map((x) => Math.min(1, x * k));
    for (const p of [a, b, c]) { this.pos.push(...p); this.nor.push(...n); this.col.push(...rgb); }
  }
  quad(a, b, c, d, color, center) { this.tri(a, b, c, color, center); this.tri(a, c, d, color, center); }

  // Rumpf: Querschnitte (Ellipsen) entlang X. s = { x, y, z?, ry, rz? }
  loft(sections, color, { n = 18, capFront = null, capBack = null } = {}) {
    const ring = (s) => Array.from({ length: n }, (_, i) => { const a = (i / n) * 2 * Math.PI; return [s.x, s.y + s.ry * Math.sin(a), (s.z ?? 0) + (s.rz ?? s.ry) * Math.cos(a)]; });
    const rings = sections.map(ring);
    for (let k = 0; k < rings.length - 1; k++) {
      const s0 = sections[k], s1 = sections[k + 1];
      const center = [(s0.x + s1.x) / 2, (s0.y + s1.y) / 2, ((s0.z ?? 0) + (s1.z ?? 0)) / 2];
      for (let i = 0; i < n; i++) { const j = (i + 1) % n; this.quad(rings[k][i], rings[k][j], rings[k + 1][j], rings[k + 1][i], color, center); }
    }
    const cap = (s, r, c) => { const mid = [s.x, s.y, s.z ?? 0], inner = [s.x + (s === sections[0] ? -1 : 1), s.y, s.z ?? 0]; for (let i = 0; i < n; i++) this.tri(mid, r[i], r[(i + 1) % n], c, inner); };
    if (capFront) cap(sections.at(-1), rings.at(-1), capFront);
    if (capBack) cap(sections[0], rings[0], capBack);
  }

  // Flügel, Leitwerk: dünner Block aus 4 Eckpunkten (oben) und Dicke je Ecke. Normale der Dicke: dir (0,1,0) oder (0,0,1).
  slab(corners, thick, color, dir = [0, 1, 0]) {
    const up = corners.map((p, i) => p.map((v, k) => v + dir[k] * thick[i] / 2));
    const dn = corners.map((p, i) => p.map((v, k) => v - dir[k] * thick[i] / 2));
    const all = [...up, ...dn], center = [0, 1, 2].map((k) => all.reduce((s, p) => s + p[k], 0) / 8);
    this.quad(up[0], up[1], up[2], up[3], color, center);
    this.quad(dn[0], dn[1], dn[2], dn[3], color, center);
    for (let i = 0; i < 4; i++) { const j = (i + 1) % 4; this.quad(up[i], up[j], dn[j], dn[i], color, center); }
  }
  // Fläche zweimal: rechts und gespiegelt links (z → −z)
  pair(corners, thick, color, dir) { this.slab(corners, thick, color, dir); this.slab(corners.map(([x, y, z]) => [x, y, -z]), thick, color, dir); }
}

// Flügel aus Wurzel und Spitze: [xVorne, xHinten, y, z]
const wing = (root, tip) => [[root[0], root[2], root[3]], [tip[0], tip[2], tip[3]], [tip[1], tip[2], tip[3]], [root[1], root[2], root[3]]];
// Seitenleitwerk in der XY-Ebene: unten [xVorne, xHinten, y], oben [xVorne, xHinten, y]
const fin = (lo, hi) => [[lo[0], lo[2], 0], [hi[0], hi[2], 0], [hi[1], hi[2], 0], [lo[1], lo[2], 0]];
const engine = (m, x, y, z, r, len) => {
  m.loft([{ x: x - len, y, z, ry: r * 0.55 }, { x: x - len * 0.75, y, z, ry: r * 0.95 }, { x: x - 0.15 * len, y, z, ry: r * 1.05 }, { x, y, z, ry: r }], COL.grey, { n: 14, capFront: COL.dark, capBack: COL.dark });
};

function airliner() {
  const m = new Mesh();
  m.loft([[-19, 1.3, 0.12], [-17.5, 1.05, 0.6], [-15, 0.6, 1.35], [-11, 0.15, 1.9], [10, 0, 2.0], [13.5, -0.1, 1.9], [16, -0.25, 1.5], [17.8, -0.45, 0.95], [18.9, -0.6, 0.35], [19.2, -0.65, 0.05]].map(([x, y, r]) => ({ x, y, ry: r })), COL.body, { n: 22 });
  m.slab([[17.2, 0.55, 0.85], [17.9, 0.2, 0.75], [17.9, 0.2, -0.75], [17.2, 0.55, -0.85]], [0.12, 0.12, 0.12, 0.12], COL.dark); // Cockpitscheiben
  m.pair(wing([3.8, -3.6, -1.0, 1.8], [-5.6, -7.2, 0.3, 17.2]), [0.55, 0.55, 0.15, 0.15], COL.wing);
  m.pair(wing([-14.2, -17.6, 0.95, 0.8], [-17.2, -18.7, 1.35, 6.6]), [0.25, 0.25, 0.08, 0.08], COL.wing);
  m.slab(fin([-12.3, -18.3, 1.5], [-17.3, -19.4, 8.2]), [0.4, 0.4, 0.12, 0.12], COL.tail, [0, 0, 1]);
  for (const z of [6.3, -6.3]) {
    engine(m, 3.9, -2.05, z, 0.95, 4.4);
    m.slab([[2.4, -1.25, z], [-1.2, -1.05, z], [-1.2, -0.75, z], [1.6, -0.85, z]], [0.25, 0.25, 0.25, 0.25], COL.grey, [0, 0, 1]);
  }
  return { body: m };
}

function bizjet() {
  const m = new Mesh();
  m.loft([[-9, 1.15, 0.1], [-7.8, 0.85, 0.5], [-5.5, 0.35, 0.92], [4, 0, 1.0], [6.4, -0.1, 0.85], [8.1, -0.3, 0.45], [9.0, -0.38, 0.05]].map(([x, y, r]) => ({ x, y, ry: r })), COL.body, { n: 20 });
  m.slab([[6.9, 0.45, 0.48], [7.5, 0.15, 0.42], [7.5, 0.15, -0.42], [6.9, 0.45, -0.48]], [0.08, 0.08, 0.08, 0.08], COL.dark);
  m.pair(wing([1.9, -1.7, -0.55, 0.9], [-1.5, -2.6, 0.3, 8.2]), [0.3, 0.3, 0.1, 0.1], COL.wing);
  for (const z of [1.55, -1.55]) {
    engine(m, -3.0, 0.65, z, 0.55, 3.0);
    m.slab([[-4.0, 0.65, z * 0.45], [-5.2, 0.65, z * 0.45], [-5.2, 0.65, z * 0.8], [-4.0, 0.65, z * 0.8]], [0.18, 0.18, 0.18, 0.18], COL.grey);
  }
  m.slab(fin([-6.2, -8.7, 0.7], [-8.5, -9.8, 3.6]), [0.3, 0.3, 0.12, 0.12], COL.tail, [0, 0, 1]);
  m.pair(wing([-8.4, -9.8, 3.65, 0.1], [-9.5, -10.2, 3.8, 3.2]), [0.15, 0.15, 0.06, 0.06], COL.wing);
  return { body: m };
}

function prop() {
  const m = new Mesh();
  m.loft([[-4.3, 0.5, 0.1], [-3.2, 0.32, 0.32], [-1.2, 0.08, 0.55], [0.9, 0.05, 0.62], [2.3, 0, 0.55], [3.1, -0.05, 0.4], [3.45, -0.05, 0.16]].map(([x, y, r]) => ({ x, y, ry: r, rz: r * 0.85 })), COL.body, { n: 16 });
  m.slab([[1.6, 0.62, 0.42], [0.9, 0.72, 0.42], [0.9, 0.72, -0.42], [1.6, 0.62, -0.42]], [0.06, 0.06, 0.06, 0.06], COL.dark);
  m.pair(wing([1.2, -0.35, 0.78, 0.4], [1.1, -0.2, 0.92, 5.6]), [0.16, 0.16, 0.1, 0.1], COL.wing);
  m.pair(wing([-3.2, -4.1, 0.45, 0.2], [-3.6, -4.1, 0.45, 1.7]), [0.1, 0.1, 0.06, 0.06], COL.wing);
  m.slab(fin([-2.9, -4.3, 0.5], [-3.9, -4.4, 1.75]), [0.12, 0.12, 0.06, 0.06], COL.tail, [0, 0, 1]);
  const p = new Mesh();
  p.slab([[0, 0, -0.05], [0, 0.95, -0.03], [0, 0.95, 0.03], [0, 0, 0.05]], [0.12, 0.06, 0.06, 0.12], COL.dark, [1, 0, 0]);
  p.slab([[0, 0, -0.05], [0, -0.95, -0.03], [0, -0.95, 0.03], [0, 0, 0.05]], [0.12, 0.06, 0.06, 0.12], COL.dark, [1, 0, 0]);
  return { body: m, spin: [{ mesh: p, at: [3.5, -0.05, 0], axis: [1, 0, 0], period: 0.25 }] };
}

function heli() {
  const m = new Mesh();
  m.loft([[-2.5, 0.45, 0.3], [-1.7, 0.25, 0.85], [-0.2, 0.05, 1.12], [1.3, -0.1, 1.05], [2.3, -0.3, 0.65], [2.75, -0.42, 0.12]].map(([x, y, r]) => ({ x, y, ry: r, rz: r * 0.72 })), COL.body, { n: 18 });
  m.slab([[2.05, 0.05, 0.55], [1.2, 0.75, 0.5], [1.2, 0.75, -0.5], [2.05, 0.05, -0.55]], [0.08, 0.08, 0.08, 0.08], COL.dark);
  m.loft([{ x: -7.6, y: 0.7, ry: 0.1 }, { x: -2.2, y: 0.45, ry: 0.28 }], COL.body, { n: 12, capBack: COL.body });
  m.slab(fin([-6.9, -7.7, 0.5], [-7.5, -8.0, 1.9]), [0.12, 0.12, 0.06, 0.06], COL.tail, [0, 0, 1]);
  m.pair(wing([-6.0, -6.6, 0.6, 0.1], [-6.2, -6.6, 0.6, 1.0]), [0.08, 0.08, 0.05, 0.05], COL.wing);
  m.loft([{ x: 0, y: 1.05, ry: 0.18, rz: 0.18 }, { x: 0.01, y: 1.06, ry: 0.18 }], COL.grey, { n: 10 }); // Ansatz
  m.slab([[0.25, 1.0, 0.25], [0.25, 1.0, -0.25], [-0.25, 1.0, -0.25], [-0.25, 1.0, 0.25]], [0.6, 0.6, 0.6, 0.6], COL.grey); // Mast
  for (const z of [0.95, -0.95]) {
    m.slab([[2.0, -1.25, z], [-1.8, -1.25, z], [-1.8, -1.2, z], [2.0, -1.2, z]], [0.1, 0.1, 0.1, 0.1], COL.dark, [0, 0, 1]); // Kufe
    for (const x of [0.9, -0.9]) m.slab([[x + 0.06, -1.2, z], [x - 0.06, -1.2, z], [x - 0.06, -0.55, z * 0.6], [x + 0.06, -0.55, z * 0.6]], [0.08, 0.08, 0.08, 0.08], COL.dark, [0, 0, 1]);
  }
  const rotor = new Mesh();
  for (let k = 0; k < 4; k++) {
    const a = (k * Math.PI) / 2, d = [Math.cos(a), 0, Math.sin(a)], q = [-Math.sin(a), 0, Math.cos(a)], w = 0.16, L = 5.3;
    const at = (l, side) => [d[0] * l + q[0] * w * side, 0, d[2] * l + q[2] * w * side];
    rotor.slab([at(0.2, 1), at(L, 1), at(L, -1), at(0.2, -1)], [0.06, 0.04, 0.04, 0.06], COL.dark);
  }
  const tail = new Mesh();
  tail.slab([[-0.06, 0, 0], [-0.04, 0.85, 0], [0.04, 0.85, 0], [0.06, 0, 0]], [0.05, 0.03, 0.03, 0.05], COL.dark, [0, 0, 1]);
  tail.slab([[-0.06, 0, 0], [-0.04, -0.85, 0], [0.04, -0.85, 0], [0.06, 0, 0]], [0.05, 0.03, 0.03, 0.05], COL.dark, [0, 0, 1]);
  return { body: m, spin: [{ mesh: rotor, at: [0, 1.4, 0], axis: [0, 1, 0], period: 0.55 }, { mesh: tail, at: [-7.75, 1.0, 0.18], axis: [0, 0, 1], period: 0.2 }] };
}

// ---------- GLB schreiben ----------
function glb({ body, spin = [] }) {
  const bin = [], views = [], accessors = [], meshes = [], nodes = [], animations = [];
  let offset = 0;
  const add = (arr, type, comps, target, minmax) => {
    const buf = Buffer.from(new Float32Array(arr).buffer);
    views.push({ buffer: 0, byteOffset: offset, byteLength: buf.length, ...(target ? { target } : {}) });
    bin.push(buf); offset += buf.length;
    const acc = { bufferView: views.length - 1, componentType: 5126, count: arr.length / comps, type };
    if (minmax) { acc.min = [0, 1, 2].map((k) => Math.min(...arr.filter((_, i) => i % 3 === k))); acc.max = [0, 1, 2].map((k) => Math.max(...arr.filter((_, i) => i % 3 === k))); }
    accessors.push(acc);
    return accessors.length - 1;
  };
  const mesh = (m) => {
    const P = add(m.pos, 'VEC3', 3, 34962, true), N = add(m.nor, 'VEC3', 3, 34962), Cc = add(m.col, 'VEC3', 3, 34962);
    meshes.push({ primitives: [{ attributes: { POSITION: P, NORMAL: N, COLOR_0: Cc }, material: 0 }] });
    return meshes.length - 1;
  };
  nodes.push({ name: 'body', mesh: mesh(body), children: [] });
  for (const s of spin) {
    nodes.push({ name: 'spin', mesh: mesh(s.mesh), translation: s.at });
    nodes[0].children.push(nodes.length - 1);
    const steps = 8, times = [], rots = [];
    for (let i = 0; i <= steps; i++) {
      const a = (i / steps) * Math.PI * 2, h = Math.sin(a / 2);
      times.push((i / steps) * s.period);
      rots.push(s.axis[0] * h, s.axis[1] * h, s.axis[2] * h, Math.cos(a / 2));
    }
    const input = add(times, 'SCALAR', 1);
    accessors[input].min = [0]; accessors[input].max = [s.period];
    const output = add(rots, 'VEC4', 4);
    animations.push({ name: 'spin', samplers: [{ input, output, interpolation: 'LINEAR' }], channels: [{ sampler: 0, target: { node: nodes.length - 1, path: 'rotation' } }] });
  }
  if (!nodes[0].children.length) delete nodes[0].children;
  const binBuf = Buffer.concat(bin);
  const json = {
    asset: { version: '2.0', generator: 'Ophan tools/modelle.mjs' },
    extensionsUsed: ['KHR_materials_unlit'],
    scene: 0, scenes: [{ nodes: [0] }], nodes, meshes, accessors, bufferViews: views,
    buffers: [{ byteLength: binBuf.length }],
    materials: [{ pbrMetallicRoughness: { baseColorFactor: [1, 1, 1, 1], metallicFactor: 0, roughnessFactor: 1 }, extensions: { KHR_materials_unlit: {} } }],
    ...(animations.length ? { animations } : {}),
  };
  const pad = (b, fill) => Buffer.concat([b, Buffer.alloc((4 - (b.length % 4)) % 4, fill)]);
  const J = pad(Buffer.from(JSON.stringify(json)), 0x20), B = pad(binBuf, 0);
  const head = Buffer.alloc(12); head.writeUInt32LE(0x46546c67, 0); head.writeUInt32LE(2, 4); head.writeUInt32LE(12 + 8 + J.length + 8 + B.length, 8);
  const ch = (len, type) => { const b = Buffer.alloc(8); b.writeUInt32LE(len, 0); b.writeUInt32LE(type, 4); return b; };
  return Buffer.concat([head, ch(J.length, 0x4e4f534a), J, ch(B.length, 0x004e4942), B]);
}

fs.mkdirSync(new URL('../web/models/', import.meta.url), { recursive: true });
for (const [name, make] of Object.entries({ airliner, jet: bizjet, prop, heli })) {
  const file = new URL(`../web/models/${name}.glb`, import.meta.url);
  const data = glb(make());
  fs.writeFileSync(file, data);
  console.log(name, Math.round(data.length / 1024), 'KB');
}
