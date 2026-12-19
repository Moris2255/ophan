// WOHIN SCHAUT DIE KAMERA? Die Betreiber sagen es meistens nicht (Kaliforniens „West“ ist nur die Fahrbahn, an der der Mast steht).
// Zwei Dinge zusammen verraten es:
//  1. Im Bild laufen die Spuren aller Autos auf einen Punkt zu (Fluchtpunkt): dort geht die Straße hin.
//     Liegt die Straße rechts oder links von diesem Punkt, steht die Kamera links oder rechts neben ihr.
//  2. Die Karte (OpenStreetMap) sagt, auf welcher Seite der Straße die Kamera wirklich steht.
// Nur Autospuren innerhalb einer Kamera, nichts davon wird gespeichert.
const RAD = Math.PI / 180;
export const norm = (d) => ((d % 360) + 360) % 360;
export const turn = (a, b) => ((((b - a) % 360) + 540) % 360) - 180; // kürzeste Drehung von a nach b
const median = (xs) => [...xs].sort((a, b) => a - b)[xs.length >> 1];
const COMPASS = { North: 0, East: 90, South: 180, West: 270 };
const CLASS = ['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'unclassified', 'residential'];

// Straße an der Kamera: Achse (Grad) und Richtung von der Kamera zur Straße. label = Fahrbahn laut Betreiber (nur Rechtsverkehr).
export function roadAt(edges, cam, label = null) {
  const nums = [...(cam.name ?? '').matchAll(/\b(?:I|US|SR|CA|SH|A|M|E|Hwy|Route)[- ]?(\d{1,4})\b/gi)].map((m) => m[1]);
  const list = edges.filter((e) => !e.link && CLASS.includes(e.cls));
  const byNr = list.filter((e) => nums.some((n) => e.names.some((x) => x.replace(/\D/g, '') === n)));
  const pool = byNr.length ? byNr : list;
  const best = [...pool].sort((a, b) => CLASS.indexOf(a.cls) - CLASS.indexOf(b.cls) || a.dist - b.dist)[0];
  if (!best) return null;
  const axis = best.heading, a = axis * RAD, k = Math.cos(cam.lat * RAD) * 111320;
  // Abstand jeder Fahrbahn quer zur Achse: plus = rechts davon (von der Kamera aus gesehen)
  const off = pool.filter((e) => { const d = Math.abs(turn(axis, e.heading)); return d < 25 || d > 155; })
    .map((e) => (e.lon - cam.lon) * k * Math.cos(a) - (e.lat - cam.lat) * 111320 * Math.sin(a)).filter((v) => Math.abs(v) < 130);
  const lo = Math.min(...off), hi = Math.max(...off), mid = (lo + hi) / 2;
  // Steht die Kamera klar neben allen Fahrbahnen? Sonst (Brücke, Mittelstreifen) ist die Seite offen.
  let toRoad = lo > 4 ? norm(axis + 90) : hi < -4 ? norm(axis - 90) : null;
  if (label in COMPASS && Math.abs(mid) < 20) { // Koordinate zu ungenau: die Fahrbahn vom Betreiber nehmen (Mast steht rechts von ihr)
    const flow = Math.abs(turn(axis, COMPASS[label])) < 90 ? axis : norm(axis + 180);
    if (toRoad == null || Math.abs(mid) < 12) toRoad = norm(flow - 90);
  }
  return { axis, toRoad, offset: Math.round(Math.abs(mid)), name: best.names[0] ?? '' };
}

// Sammelt die Spuren der Autos und findet daraus den Fluchtpunkt.
export class Sight {
  constructor() { this.reset(); }
  reset() { this.lines = new Map(); this.value = null; this.solvedAt = -1e9; }
  // Ein Fahrzeug aus dem Tracker. Alles in Bildbreiten, ratio = Höhe / Breite des Bildes.
  add(t, ratio, now) {
    if (t.hits < 4 || t.miss || t.type === 'person' || t.path.length < 3) return;
    const ok = t.path.filter((p) => p.x > 0.01 && p.x + p.w < 0.99 && p.y > 0.01 && p.y + p.h < 0.99); // abgeschnittene Rahmen verziehen die Spur
    if (ok.length < 3) return;
    const foot = (p) => ({ x: p.x + p.w / 2, y: (p.y + p.h) * ratio }), b = foot(ok.at(-1));
    // Der Tracker merkt sich nur 3 s. Im Stau ist das zu kurz, darum hier den Anfang der Spur bis 15 s festhalten.
    if (!t.from || now - t.from.at > 15e3) t.from = { ...foot(ok[0]), at: now };
    const a = t.from;
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (len < 0.03 || len < ok.at(-1).w * 0.6) return;
    const old = this.lines.get(t.id);
    if (!old || len >= old.len) this.lines.set(t.id, { a, b, len, at: now });
    else old.at = now;
  }
  solve(now) {
    if (now - this.solvedAt < 1000) return this.value;
    this.solvedAt = now;
    for (const [id, l] of this.lines) if (now - l.at > 180e3) this.lines.delete(id);
    const v = vanish([...this.lines.values()].slice(-60));
    if (v) this.value = v; // ein einmal gefundener Wert bleibt, bis die Kamera geschwenkt wird
    return this.value;
  }
}

// Fluchtpunkt aus Spuren { a, b }: { x, side: 'left' | 'right' | null } oder { across: true } (Straße läuft quer durchs Bild)
export function vanish(lines) {
  if (lines.length < 6) return null;
  const ls = lines.map((l) => {
    const dx = l.b.x - l.a.x, dy = l.b.y - l.a.y, n = Math.hypot(dx, dy);
    return { px: (l.a.x + l.b.x) / 2, py: (l.a.y + l.b.y) / 2, low: l.a.y > l.b.y ? l.a : l.b, dx: dx / n, dy: dy / n };
  });
  const sideOf = (list, x) => { const r = list.filter((l) => l.low.x > x).length / list.length; return r >= 0.85 ? 'right' : r <= 0.15 ? 'left' : null; };
  const tilt = ls.map((l) => Math.atan(l.dy / (Math.abs(l.dx) < 1e-6 ? 1e-6 : l.dx)) / RAD), mid = median(tilt);
  const spread = median(tilt.map((v) => Math.abs(v - mid)));
  if (Math.abs(mid) < 12 && spread < 4) return { across: true, n: lines.length };
  // Schräg und fast parallel (stark gezoomt): kein Schnittpunkt messbar. Die Straße geht dann nach oben hin weg,
  // also dort, wo die mittlere Spur ungefähr den Horizont trifft (knapp unter der Bildoberkante).
  const slanted = () => {
    if (ls.length < 12 || spread > 5) return null;
    const x = median(ls.map((l) => l.px - (l.py - 0.1) / Math.tan(mid * RAD)));
    return { x, side: sideOf(ls, x), n: ls.length };
  };
  const miss = (l, x, y) => { const vx = x - l.px, vy = y - l.py, d = Math.hypot(vx, vy); return Math.asin(Math.min(1, Math.abs(vx * l.dy - vy * l.dx) / Math.max(d, 1e-6))) / RAD; };
  let best = null;
  for (let i = 0; i < ls.length; i++) for (let j = i + 1; j < ls.length; j++) {
    const p = ls[i], q = ls[j], det = p.dx * q.dy - p.dy * q.dx;
    if (Math.abs(det) < 0.035) continue; // fast parallel
    const s = ((q.px - p.px) * q.dy - (q.py - p.py) * q.dx) / det, x = p.px + p.dx * s, y = p.py + p.dy * s;
    const good = ls.filter((l) => y < l.low.y && miss(l, x, y) < 3);
    if (!best || good.length > best.length) best = good;
  }
  if (!best || best.length < Math.max(5, ls.length * 0.6)) return slanted();
  // genauer: kleinste Quadrate über alle passenden Spuren
  let A = 0, B = 0, C = 0, P = 0, Q = 0;
  for (const l of best) { const nx = -l.dy, ny = l.dx, c = nx * l.px + ny * l.py; A += nx * nx; B += nx * ny; C += ny * ny; P += nx * c; Q += ny * c; }
  const det = A * C - B * B;
  if (Math.abs(det) < 1e-5) return slanted();
  const x = (P * C - Q * B) / det;
  return { x, side: sideOf(best, x), n: best.length };
}

// Blickrichtung in Grad. Ist nur die Achse sicher, nicht das Ende: both = [a, b].
export function headingOf(road, sight) {
  if (!road || !sight) return null;
  if (sight.across) return road.toRoad == null ? { both: [norm(road.axis + 90), norm(road.axis - 90)] } : { deg: road.toRoad };
  const yaw = Math.atan(0.5 - sight.x) / RAD; // Bildmitte gegen Fluchtpunkt; Brennweite ≈ eine Bildbreite (rund 53° Blickfeld)
  if (road.toRoad == null || !sight.side) return { both: [norm(road.axis + yaw), norm(road.axis + 180 + yaw)] };
  return { deg: norm((sight.side === 'right' ? road.toRoad - 90 : road.toRoad + 90) + yaw) };
}
