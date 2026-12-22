const CODE = /(?<![\w.])(I|US|SR|SH|CA|OR|WA|IL|IA|DE|KY|ND|MD|M|A|B|E|KS|Hwy|Highway|Route|Rte|County road|Tie|[NSEW]B)[-\s]?(\d{1,4}[A-Z]?)(?![\w.]*\d)/gi;
const LOOSE = new Set(['HWY', 'HIGHWAY', 'ROUTE', 'RTE', 'SR', 'NB', 'SB', 'EB', 'WB']);
const MARK = /\b(MM|MP|Mile ?post|km)\s?(\d+(?:\.\d+)?)/i;
const SAME_MAST = 60;

export function roadsOf(cam) {
  const out = [];
  for (const text of [cam.name, cam.place]) for (const [, kind, no] of String(text ?? '').matchAll(CODE)) out.push({ kind: kind.toUpperCase(), no: no.toUpperCase() });
  return out;
}
const same = (a, b) => a.no === b.no && (a.kind === b.kind || LOOSE.has(a.kind) || LOOSE.has(b.kind));
function markOf(cam) {
  const m = String(cam.name ?? '').match(MARK);
  return m ? Number(m[2]) * (m[1].toLowerCase() === 'km' ? 1000 : 1609) : null;
}

function step(from, to) {
  const x = (((to.lon - from.lon + 540) % 360) - 180) * Math.cos((from.lat * Math.PI) / 180), y = to.lat - from.lat, len = Math.hypot(x, y) || 1;
  return { x: x / len, y: y / len };
}
const dot = (a, b) => a.x * b.x + a.y * b.y;

function byMarks(cam, road, on) {
  const mine = markOf(cam);
  if (mine == null) return null;
  for (const s of on) {
    const its = markOf(s.n.cam), gap = its == null ? 0 : Math.abs(its - mine);
    if (gap > 50 && same(roadsOf(s.n.cam)[0], road) && s.n.m < gap * 1.15 + 300 && gap < s.n.m * 3 + 2000) s.side = Math.sign(its - mine);
  }
  const low = on.find((s) => s.side < 0), high = on.find((s) => s.side > 0);
  if (!low || !high) return null;
  for (const s of on) s.side ??= dot(s, low) > dot(s, high) ? -1 : 1;
  return [on.find((s) => s.side < 0), on.find((s) => s.side > 0)];
}

export function besides(cam, list) {
  const road = roadsOf(cam)[0], far = list.filter((n) => n.m > SAME_MAST);
  const all = (far.length ? far : list).map((n) => ({ n, ...step(cam, n.cam) })).sort((a, b) => a.n.m - b.n.m);
  const on = road ? all.filter((s) => roadsOf(s.n.cam).some((r) => same(r, road))) : [];
  let pair = road && byMarks(cam, road, on);
  if (!pair) {
    const first = on[0] ?? all[0];
    if (!first) return [null, null];
    const across = (s) => dot(s, first) < 0;
    pair = [first, on.find(across) ?? all.find((s) => across(s) && (!on.length || s.n.m < Math.max(15_000, 3 * first.n.m)))].filter(Boolean);
  }
  const steep = pair.every((s) => Math.abs(s.x) < 0.35), rank = (s) => (steep ? s.y : s.x);
  if (pair.length < 2) return rank(pair[0]) < 0 ? [pair[0].n, null] : [null, pair[0].n];
  return pair.sort((a, b) => rank(a) - rank(b)).map((s) => s.n);
}
