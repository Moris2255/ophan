// Nummern über mehrere Videobilder: welcher Rahmen gehört zu welchem Fahrzeug, und wo war es zu einem bestimmten Moment?
export const kind = (t) => (t === 'person' ? 'p' : t === 'bicycle' || t === 'motorcycle' ? 'r' : 'v'); // was ineinander übergehen darf
const iou = (a, b) => {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x), hh = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return w <= 0 || hh <= 0 ? 0 : (w * hh) / (a.w * a.h + b.w * b.h - w * hh);
};
const point = (t) => ({ t: t.t, x: t.x, y: t.y, w: t.w, h: t.h });
const between = (a, b, T) => {
  const k = (T - a.t) / Math.max(1, b.t - a.t), m = (p, q) => p + (q - p) * k;
  return { x: m(a.x, b.x), y: m(a.y, b.y), w: Math.max(1e-4, m(a.w, b.w)), h: Math.max(1e-4, m(a.h, b.h)) };
};

export class Tracker {
  constructor() { this.tracks = []; this.next = 1; this.total = {}; this.lag = 0; }
  // Vorhersage über die letzte Messung hinaus: Mitte wandert mit dem Tempo, Größe wächst mit.
  where(t, now) {
    const dt = Math.min(now - t.t, 600), w = Math.max(t.w * 0.5, t.w + (t.vw ?? 0) * dt), h = Math.max(t.h * 0.5, t.h + (t.vh ?? 0) * dt);
    const cx = t.x + t.w / 2 + t.vx * dt, cy = t.y + t.h / 2 + t.vy * dt;
    return { x: cx - w / 2, y: cy - h / 2, w, h };
  }
  update(found, now) { // now = Zeitpunkt des geprüften Bildes
    const pairs = [];
    this.tracks.forEach((t, i) => {
      const p = this.where(t, now);
      found.forEach((d, j) => { if (kind(d.type) === kind(t.type)) { const v = iou(p, d); if (v > 0.15) pairs.push([v, i, j]); } });
    });
    pairs.sort((a, b) => b[0] - a[0]);
    // Zweite Stufe für schnelle Autos: Rahmen überlappen nicht mehr, liegen aber nah beieinander und sind ähnlich groß.
    const near = [];
    this.tracks.forEach((t, i) => {
      const p = this.where(t, now);
      found.forEach((d, j) => {
        if (kind(d.type) !== kind(t.type)) return;
        const big = Math.max(p.w, d.w), ratio = (p.w * p.h) / (d.w * d.h);
        const off = Math.hypot(p.x + p.w / 2 - d.x - d.w / 2, p.y + p.h / 2 - d.y - d.h / 2) / big;
        if (off < (t.hits < 2 ? 2.2 : 1.6) && ratio > 0.3 && ratio < 3) near.push([off, i, j]);
      });
    });
    near.sort((a, b) => a[0] - b[0]);
    const usedT = new Set(), usedD = new Set();
    for (const [, i, j] of [...pairs, ...near]) {
      if (usedT.has(i) || usedD.has(j)) continue;
      usedT.add(i); usedD.add(j);
      const t = this.tracks[i], d = found[j], dt = Math.max(16, now - t.t), p = this.where(t, now);
      const off = Math.hypot(p.x + p.w / 2 - d.x - d.w / 2, p.y + p.h / 2 - d.y - d.h / 2) / Math.max(d.w, 1e-3);
      if (t.hits >= 2) this.lag = this.lag * 0.95 + off * 0.05;
      const vx = (d.x + d.w / 2 - (t.x + t.w / 2)) / dt, vy = (d.y + d.h / 2 - (t.y + t.h / 2)) / dt;
      const vw = (d.w - t.w) / dt, vh = (d.h - t.h) / dt;
      // Beim zweiten Treffer gleich das volle Tempo nehmen, sonst findet der nächste Durchlauf schnelle Autos nicht wieder.
      const a = t.hits < 2 ? 1 : 0.5;
      t.vx = t.vx * (1 - a) + vx * a; t.vy = t.vy * (1 - a) + vy * a;
      t.vw = (t.vw ?? 0) * (1 - a * 0.2) + vw * a * 0.2; t.vh = (t.vh ?? 0) * (1 - a * 0.2) + vh * a * 0.2;
      // Kleines Zittern glätten (80 % Messung, 20 % Vorhersage). Lag die Vorhersage klar daneben, zählt nur die Messung.
      const k = t.hits >= 2 && off < 0.1 ? 0.8 : 1, mix = (q, r) => r * k + q * (1 - k);
      Object.assign(t, { x: mix(p.x, d.x), y: mix(p.y, d.y), w: mix(p.w, d.w), h: mix(p.h, d.h), score: d.score, t: now, miss: 0 });
      t.path.push(point(t));
      while (t.path.length > 2 && t.path[1].t < now - 3000) t.path.shift();
      t.hits++;
      t.votes[d.type] = (t.votes[d.type] || 0) + 1;
      t.type = Object.entries(t.votes).sort((q, r) => r[1] - q[1])[0][0];
      if (t.hits === 3) this.total[t.type] = (this.total[t.type] || 0) + 1; // erst nach 3 Treffern gezählt
    }
    this.tracks.forEach((t, i) => { if (!usedT.has(i)) t.miss++; });
    this.tracks = this.tracks.filter((t) => t.miss <= 6);
    found.forEach((d, j) => {
      if (usedD.has(j)) return;
      const t = { ...d, id: this.next++, vx: 0, vy: 0, t: now, first: now, hits: 1, miss: 0, votes: { [d.type]: 1 } };
      t.path = [point(t)];
      this.tracks.push(t);
    });
  }
  // Alle Fahrzeuge zum Zeitpunkt T. Liegt T zwischen zwei Messungen, wird genau dazwischen gerechnet (kein Raten).
  // Nur davor und danach wird kurz mit dem Tempo weitergerechnet.
  at(T) {
    const out = [];
    for (const t of this.tracks) {
      if (t.hits < 2) continue;
      const p = t.path, n = p.length, last = p[n - 1];
      let b;
      if (T >= last.t) { if (T - last.t > (t.miss ? 250 : 600)) continue; b = this.where(t, T); }
      else if (T < p[0].t) { if (p[0].t - T > 200) continue; b = between(p[0], p[1], T); }
      else { let i = n - 1; while (p[i - 1].t > T) i--; b = between(p[i - 1], p[i], T); }
      out.push({ ...t, ...b });
    }
    return out;
  }
}

// Wie weit muss das gezeigte Video hinter „jetzt“ liegen, damit jede Messung rechtzeitig da ist?
// Kurz bevor ein Ergebnis kommt, ist die letzte bekannte Messung die vorige: genau dieser Abstand wird gebraucht.
export class Delay {
  constructor(max = 1500) { this.max = max; this.reset(); }
  reset() { this.want = 0; this.value = 0; this.prev = null; this.stepAt = null; }
  result(shot, now) {
    if (this.prev != null && shot > this.prev && shot - this.prev < 3000) {
      const need = Math.min(this.max, now - this.prev + 20);
      this.want = need > this.want ? need : this.want * 0.97 + need * 0.03;
    }
    this.prev = shot;
  }
  // langsam nachziehen, damit das Video nicht springt (läuft kurz etwas langsamer oder schneller)
  step(now) {
    const dt = this.stepAt == null ? 0 : Math.min(100, now - this.stepAt);
    this.stepAt = now;
    this.value += Math.max(-0.1 * dt, Math.min(0.3 * dt, this.want - this.value));
    return this.value;
  }
}
