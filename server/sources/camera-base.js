export const https = (u) => (typeof u === 'string' && /^https:\/\//.test(u) ? u : undefined);
export const m3u8 = (u) => (https(u) && /\.m3u8(\?|$)/.test(u) ? u : undefined);
export async function pool(items, n, fn) {
  const out = []; let i = 0;
  await Promise.all(Array.from({ length: n }, async () => { while (i < items.length) { const k = i++; out[k] = await fn(items[k]); } }));
  return out;
}
export const num = (v) => { const n = parseFloat(v); return Number.isFinite(n) ? n : null; };
const WINDS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
export function facing(v) {
  const s = String(v ?? '').trim().toUpperCase().replace(/^.*\bLOOKING\b/, 'FACING');
  const short = /FACING/.test(s) ? [['NORTH', 'N'], ['SOUTH', 'S'], ['EAST', 'E'], ['WEST', 'W']].filter(([w]) => s.includes(w)).map((x) => x[1]).join('') : s;
  const i = WINDS.indexOf(short);
  return i < 0 ? undefined : i * 45;
}
export const cam = (g, id, name, lat, lon, rest) => ({ id: `${g}-${id}`, g, name, lat: num(lat), lon: num(lon), images: [], ...rest });
