import fs from 'node:fs';

const plain = (o) => !!o && typeof o === 'object' && !Array.isArray(o);

export function readMemory(file) {
  try {
    const d = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (typeof d.origin !== 'string' || !plain(d.data)) return null;
    return { origin: d.origin, unsure: !!d.unsure, data: Object.fromEntries(Object.entries(d.data).filter(([, v]) => typeof v === 'string')) };
  } catch { return null; }
}

export function writeMemory(file, d) {
  if (typeof d?.origin !== 'string' || !plain(d.data)) return false;
  const tmp = `${file}.neu`;
  fs.writeFileSync(tmp, JSON.stringify({ origin: d.origin, unsure: !!d.unsure, data: d.data }));
  fs.renameSync(tmp, file);
  return true;
}
