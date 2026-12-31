import { between, colorAt, ecef, steps } from './heights.js';

const RAD = Math.PI / 180, SPLIT = 45 * 60, W = 5, HOURS = 5 * 3600;
const far = (a, b, c, d) => 12742016 * Math.asin(Math.min(1, Math.sqrt(Math.sin(((c - a) * RAD) / 2) ** 2 + Math.cos(a * RAD) * Math.cos(c * RAD) * Math.sin(((d - b) * RAD) / 2) ** 2)));
let raw = null, at = 0;

async function load() {
  const r = await fetch('/api/flights/net');
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const buf = await r.arrayBuffer(), len = new DataView(buf).getUint32(0, true), head = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, len)));
  raw = { ...head, ints: new Int32Array(buf, 4 + Math.ceil(len / 4) * 4) };
  at = Date.now();
}

function build({ show, stops, parts, alpha, pale }) {
  const { ids, n, ints, from: starts } = raw, want = new Set(show), table = new Uint8Array(200 * 3), now = Date.now() / 1000;
  for (let i = 0; i < 200; i++) table.set(colorAt(stops, i * 100), i * 3);
  const out = Array.from({ length: parts }, () => ({ pos: [], col: [], idx: [] })), ends = { ids: [], pos: [], col: [] };
  let i = 0, planes = 0;
  ids.forEach((id, j) => {
    const from = i, to = i + n[j] * W;
    i = to;
    if (!want.has(id)) return;
    const o = out[planes++ % parts], p = [];
    const put = (t, lat, lon, alt) => {
      ecef(lat, lon, Math.max(30, alt), p, 0);
      const c = Math.min(199, Math.max(0, Math.round(alt / 100))) * 3;
      o.pos.push(p[0], p[1], p[2]);
      o.col.push(table[c], table[c + 1], table[c + 2], Math.round(255 * alpha * (1 - 0.6 * Math.min(1, (now - t) / HOURS))));
      return o.pos.length / 3 - 1;
    };
    const guess = (a, b, climb) => {
      const way = far(a[1], a[2], b[1], b[2]), m = Math.max(1, Math.ceil(way / 120_000));
      for (let s = 0; s <= m; s++) {
        const x = s === m ? b : between(a, b, s / m);
        ecef(x[1], x[2], Math.max(30, climb ? Math.min(b[3], (way * s * 0.06) / m) : x[3]), p, 0);
        o.pos.push(p[0], p[1], p[2]); o.col.push(...pale);
        if (s) o.idx.push(o.pos.length / 3 - 2, o.pos.length / 3 - 1);
      }
    };
    if (starts[j * 2] < 91) guess([0, starts[j * 2], starts[j * 2 + 1], 0, 0], [0, ints[from + 1] / 1e5, ints[from + 2] / 1e5, ints[from + 3], 0], true);
    let last = put(ints[from], ints[from + 1] / 1e5, ints[from + 2] / 1e5, ints[from + 3]);
    for (let k = from + W; k < to; k += W) {
      const t = ints[k], lat = ints[k + 1] / 1e5, lon = ints[k + 2] / 1e5, alt = ints[k + 3], q = k - W, t0 = ints[q], la = ints[q + 1] / 1e5, lo = ints[q + 2] / 1e5;
      if (t - t0 > SPLIT) { guess([t0, la, lo, ints[q + 3], 0], [t, lat, lon, alt, 0], false); last = put(t, lat, lon, alt); continue; }
      const m = steps(null, null, far(la, lo, lat, lon));
      for (let s = 1; s < m; s++) { const x = between([t0, la, lo, ints[q + 3], 0], [t, lat, lon, alt, 0], s / m), v = put(x[0], x[1], x[2], x[3]); o.idx.push(last, v); last = v; }
      const v = put(t, lat, lon, alt);
      o.idx.push(last, v); last = v;
    }
    const c = o.col.length - 4;
    ends.ids.push(id); ends.pos.push(...o.pos.slice(-3)); ends.col.push(o.col[c], o.col[c + 1], o.col[c + 2], o.col[c + 3]);
  });
  const done = out.map((o) => ({ pos: new Float64Array(o.pos), col: new Uint8Array(o.col), idx: new Uint32Array(o.idx) }));
  const tail = { ids: ends.ids, pos: new Float64Array(ends.pos), col: new Uint8Array(ends.col) };
  postMessage({ parts: done, tail, planes, more: raw.more }, [...done.flatMap((o) => [o.pos.buffer, o.col.buffer, o.idx.buffer]), tail.pos.buffer, tail.col.buffer]);
}

onmessage = async ({ data }) => {
  try {
    if (!raw || Date.now() - at > data.fresh) await load();
    build(data);
  } catch (err) { postMessage({ error: err.message }); }
};
