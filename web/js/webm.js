const enc = new TextEncoder();
const idOf = (id) => { const out = []; while (id > 0) { out.unshift(id % 256); id = Math.floor(id / 256); } return Uint8Array.from(out); };
const fixed = (n, first = 0) => { const b = new Uint8Array(8); for (let i = 7; i >= 0; i--) { b[i] = n % 256; n = Math.floor(n / 256); } if (first) b[0] = first; return b; };
const cat = (list) => { const out = new Uint8Array(list.reduce((s, x) => s + x.length, 0)); let o = 0; for (const x of list) { out.set(x, o); o += x.length; } return out; };
const el = (id, ...kids) => { const body = cat(kids); return cat([idOf(id), fixed(body.length, 1), body]); };
const uint = (id, n) => el(id, fixed(n));
const float = (id, f) => { const b = new Uint8Array(8); new DataView(b.buffer).setFloat64(0, f); return el(id, b); };
const str = (id, s) => el(id, enc.encode(s));

export function webm(frames, { width, height, codec = 'V_VP8' }) {
  const t0 = frames[0].t, clusters = [];
  let cur = null;
  for (const f of frames) {
    const t = Math.max(0, Math.round(f.t - t0));
    if (!cur || f.key || t - cur.t > 30_000) { cur = { t, blocks: [] }; clusters.push(cur); }
    const head = new Uint8Array(4);
    head[0] = 0x81;
    new DataView(head.buffer).setInt16(1, t - cur.t);
    head[3] = f.key ? 0x80 : 0;
    cur.blocks.push(el(0xA3, head, f.data));
  }
  const last = Math.round(frames[frames.length - 1].t - t0), step = frames.length > 1 ? last / (frames.length - 1) : 66;
  const bodies = clusters.map((c) => el(0x1F43B675, uint(0xE7, c.t), ...c.blocks));
  const head = el(0x1A45DFA3, uint(0x4286, 1), uint(0x42F7, 1), uint(0x42F2, 4), uint(0x42F3, 8), str(0x4282, 'webm'), uint(0x4287, 2), uint(0x4285, 2));
  const info = el(0x1549A966, uint(0x2AD7B1, 1_000_000), str(0x4D80, 'Ophan'), str(0x5741, 'Ophan'), float(0x4489, last + step));
  const tracks = el(0x1654AE6B, el(0xAE, uint(0xD7, 1), uint(0x73C5, 1), uint(0x83, 1), str(0x86, codec), uint(0x9C, 0), el(0xE0, uint(0xB0, width), uint(0xBA, height))));
  const cues = (pos) => el(0x1C53BB6B, ...clusters.map((c, i) => el(0xBB, uint(0xB3, c.t), el(0xB7, uint(0xF7, 1), uint(0xF1, pos[i])))));
  let at = info.length + tracks.length + cues(clusters.map(() => 0)).length;
  const pos = bodies.map((b) => { const p = at; at += b.length; return p; });
  const segment = [info, tracks, cues(pos), ...bodies];
  return new Blob([head, idOf(0x18538067), fixed(segment.reduce((s, x) => s + x.length, 0), 1), ...segment], { type: 'video/webm' });
}
