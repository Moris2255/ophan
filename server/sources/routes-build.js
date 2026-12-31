import zlib from 'node:zlib';

export function* files(tar) {
  for (let i = 0; i + 512 <= tar.length;) {
    const name = tar.toString('latin1', i, i + 100).replace(/\0[\s\S]*$/, ''), size = parseInt(tar.toString('latin1', i + 124, i + 136), 8) || 0;
    if (name && size && (tar[i + 156] === 48 || tar[i + 156] === 0)) yield [name, tar.subarray(i + 512, i + 512 + size)];
    i += name ? 512 + Math.ceil(size / 512) * 512 : 512;
  }
}
export function cells(line) {
  const out = [];
  for (const m of line.matchAll(/(?:^|,)(?:"((?:[^"]|"")*)"|([^,]*))/g)) out.push(m[1] != null ? m[1].replaceAll('""', '"') : m[2]);
  return out;
}
export const plain = (cs) => { const m = /^([A-Z]{3})0*(\d{1,4}[A-Z]{0,2})$/.exec((cs ?? '').trim()); return m ? m[1] + m[2] : ''; };
export function build(gz) {
  const spots = new Map(), routes = new Map(), used = new Set();
  for (const [name, body] of files(zlib.gunzipSync(gz))) {
    const kind = /\/(airports|routes)\/schema-01\/.+\.csv$/.exec(name)?.[1];
    if (!kind) continue;
    for (const line of body.toString('utf8').split(/\r?\n/).slice(1)) {
      const c = cells(line);
      if (kind === 'airports') { const lat = Number(c[6]), lon = Number(c[7]); if (c[0] && c[6] && Number.isFinite(lat) && Number.isFinite(lon)) spots.set(c[0], [+lat.toFixed(3), +lon.toFixed(3)]); } else {
        const cs = plain(c[0]), way = (c[4] ?? '').split('-').filter(Boolean);
        if (cs && way.length > 1) routes.set(cs, way);
      }
    }
  }
  const lines = [];
  for (const [cs, way] of routes) if (way.every((x) => spots.has(x))) { for (const x of way) used.add(x); lines.push(`${cs} ${way.join('-')}`); }
  if (lines.length < 10_000) throw new Error('route list incomplete');
  return `${JSON.stringify(Object.fromEntries([...used].sort().map((x) => [x, spots.get(x)])))}\n${lines.sort().join('\n')}\n`;
}
