const PLAIN = /^[\x20-\x7e]*$/;
export const plain = (s) => { s = String(s ?? ''); return (PLAIN.test(s) ? s : s.normalize('NFD').replace(/[\u0300-\u036f]/g, '')).toLowerCase().trim(); };

export function rankObject(term, name, text = name) {
  const n = plain(name), all = plain(text);
  if (n === term || (/\d/.test(term) && all.split(/\s+/).includes(term))) return 0;
  const at = all.indexOf(term);
  if (at < 0) return -1;
  if (at > 0) return 6;
  return /^[a-z]/.test(all.slice(term.length)) ? 5 : 2;
}
export function rankPlace(term, name) {
  const n = plain(name);
  if (!n.startsWith(term)) return 4;
  return /^[a-z0-9]/.test(n.slice(term.length)) ? 3 : 1;
}
export const sorted = (list) => list.map((r, i) => [r, i]).sort((a, b) => a[0].rank - b[0].rank || a[1] - b[1]).map(([r]) => r);
export function onlyOnce(places) {
  const seen = new Set();
  return places.filter((p) => { const k = `${plain(p.name)}|${plain(p.info)}`; return !seen.has(k) && seen.add(k); });
}
