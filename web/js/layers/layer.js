// Basis für alle Ebenen. Eine Ebene hat Gruppen (zum Ein-/Ausschalten) und Objekte.
//
// Eine neue Ebene braucht nur:
//   start()             Daten holen und für jedes Objekt this.put(id, {...}) aufrufen
//   positionAt(it, now) sagt, wo das Objekt jetzt ist
//   details(it)         was rechts im Feld „Auswahl“ steht
import { CONFIG } from '../config.js';
import { render, scene } from '../globe.js';
import { store } from '../util.js';

const C = window.Cesium;
const NORTH = C.Cartesian3.UNIT_Z;
const tmp = new C.Cartesian3();

// Namen neben den Symbolen: 'off' nie, 'near' nur nah dran, 'always' immer
export const names = { mode: store.get('names', 'near') };
export function setNames(mode) { names.mode = mode; store.set('names', mode); }

export class Layer {
  // groups: [{ id, name, color, image?, on? }]
  // facets: Filter nach Eigenschaften [{ id, name, get(it) → Wert oder Liste }]. Innerhalb einer Eigenschaft ODER, zwischen ihnen UND.
  constructor({ id, name, icon, groups, sources, size = 20, labelDistance = 0, focus = 30_000, moves = true, farScale = 0.34, farAt = 14_000_000, facets = [], filter = {}, quick = null }) {
    Object.assign(this, { id, name, icon, sources, size, labelDistance, focus, moves, farScale, farAt, facets, quick }); // quick = Eigenschaft mit Schnellwahl im Klappmenü oben
    const saved = store.get(`layer.${id}`, {});
    this.filter = Object.fromEntries(Object.entries(saved.filter ?? filter).filter(([k]) => facets.some((f) => f.id === k)).map(([k, v]) => [k, new Set(v)]));
    this.on = saved.on ?? CONFIG.layersOn[id] ?? true;
    this.groups = new Map(groups.map((g) => [g.id, { on: true, ...g, ...(g.id in (saved.groups ?? {}) && { on: saved.groups[g.id] }), count: 0 }]));
    this.items = new Map();
    this.symbols = scene.primitives.add(new C.BillboardCollection({ scene }));
    this.labels = labelDistance ? scene.primitives.add(new C.LabelCollection({ scene })) : null;
    this.lastTick = 0; this.dirty = true; this.named = [];
    this.error = null; this.loaded = false;
  }

  get count() { return this.items.size; }
  visible(it) { return this.on && this.groups.get(it.g).on && this.passes(it); }
  passes(it, except) {
    for (const f of this.facets) {
      if (f.id === except) continue;
      const want = this.filter[f.id];
      if (!want?.size) continue;
      const v = f.get(it), list = Array.isArray(v) ? v : [v];
      if (!list.some((x) => x != null && x !== '' && want.has(String(x)))) return false;
    }
    return true;
  }
  get filtered() { return Object.values(this.filter).some((s) => s.size); }
  shown() { let n = 0; for (const it of this.items.values()) if (this.groups.get(it.g).on && this.passes(it)) n++; return n; }
  setFilter(id, values) {
    const list = (values ?? []).map(String).filter(Boolean);
    if (list.length) this.filter[id] = new Set(list); else delete this.filter[id];
    this.refresh();
  }
  clearFilter() { this.filter = {}; this.refresh(); }
  // Alle Werte einer Eigenschaft mit Anzahl, häufigste zuerst. rest = nur Objekte zählen, die zu den übrigen Filtern passen.
  facetValues(id, rest = false) {
    const f = this.facets.find((x) => x.id === id), count = new Map();
    if (!f) return [];
    for (const it of this.items.values()) {
      if (rest && !(this.groups.get(it.g).on && this.passes(it, id))) continue;
      const v = f.get(it);
      for (const x of Array.isArray(v) ? v : [v]) if (x != null && x !== '') count.set(String(x), (count.get(String(x)) ?? 0) + 1);
    }
    return [...count].sort((a, b) => (f.order ? f.order(a[0], b[0]) : 0) || b[1] - a[1] || a[0].localeCompare(b[0]));
  }

  // ---------- Ein- und Ausschalten ----------
  setOn(on) { this.on = on; this.refresh(); }
  showAll(on) { // an: mit allen Gruppen. Aus: die Auswahl der Gruppen bleibt gemerkt.
    if (on) for (const g of this.groups.values()) g.on = true;
    this.setOn(on);
  }
  setGroup(id, on) { this.groups.get(id).on = on; this.refresh(); }
  refresh() {
    store.set(`layer.${this.id}`, { on: this.on, groups: Object.fromEntries([...this.groups.values()].map((g) => [g.id, g.on])), filter: Object.fromEntries(Object.entries(this.filter).map(([k, v]) => [k, [...v]])) });
    this.symbols.show = this.on;
    if (this.labels) this.labels.show = this.on;
    for (const it of this.items.values()) if (it.mark) it.mark.show = this.visible(it);
    this.dirty = true;
    this.lastTick = 0;
    this.toggled?.();
    render();
  }
  reveal(it) { // sichtbar machen, z. B. wenn man es über die Suche auswählt
    if (this.visible(it)) return;
    this.on = true;
    this.groups.get(it.g).on = true;
    if (!this.passes(it)) this.filter = {}; // ein Filter darf das Gesuchte nicht verstecken
    this.refresh();
  }

  // ---------- Objekte ----------
  put(id, data) {
    let it = this.items.get(id);
    if (!it) {
      it = { id, ...data, pos: new C.Cartesian3(), err: null, seen: 0 };
      this.items.set(id, it);
      this.groups.get(it.g).count++;
      it.mark = this.makeMark(it);
      it.mark.show = false;
      this.dirty = true;
      return it;
    }
    const before = it.seen ? C.Cartesian3.clone(it.pos) : null;
    if (data.g && data.g !== it.g) {
      this.groups.get(it.g).count--;
      this.groups.get(data.g).count++;
      it.g = data.g;
      this.paint(it);
    }
    Object.assign(it, data);
    // Neue Messung liegt etwas daneben: weich hinübergleiten statt springen (glide: 0 = gleich an den neuen Platz).
    if (before && this.moves && it.glide !== 0) {
      const now = Date.now(), p = this.positionAt(it, now);
      const gap = p ? C.Cartesian3.distance(p, before) : 0;
      it.err = gap > 1 && gap < 60_000 ? C.Cartesian3.subtract(before, p, it.err ?? new C.Cartesian3()) : null;
      it.errStart = now;
    } else it.err = null;
    return it;
  }
  remove(id) {
    const it = this.items.get(id);
    if (!it) return;
    this.items.delete(id);
    this.groups.get(it.g).count--;
    this.symbols.remove(it.mark);
    it.gone = true;
    this.dirty = true;
  }

  dispose() { // Ebene ganz entfernen (eigene Programme)
    for (const id of [...this.items.keys()]) this.remove(id);
    scene.primitives.remove(this.symbols);
    if (this.labels) scene.primitives.remove(this.labels);
    render();
  }

  makeMark(it) {
    const g = this.groups.get(it.g);
    return this.symbols.add({
      id: { layer: this, it }, image: this.imageOf(it) ?? g.image, width: this.size, height: this.size,
      alignedAxis: this.moves ? NORTH : C.Cartesian3.ZERO,
      scaleByDistance: new C.NearFarScalar(200_000, 1, this.farAt, this.farScale),
    });
  }
  paint(it) { it.mark.image = this.imageOf(it) ?? this.groups.get(it.g).image; }
  imageOf() { return null; } // eigenes Symbol für einzelne Objekte, z. B. Hubschrauber

  // ---------- Bewegung ----------
  place(it, now) {
    const p = this.positionAt(it, now);
    if (!p) { it.mark.show = false; return false; }
    if (it.err) {
      const k = 1 - (now - it.errStart) / (it.glide ?? 2000);
      if (k <= 0) it.err = null;
      else C.Cartesian3.add(p, C.Cartesian3.multiplyByScalar(it.err, k, tmp), p);
    }
    C.Cartesian3.clone(p, it.pos);
    it.seen = now;
    it.mark.position = it.pos;
    if (it.hdg != null && this.rotates) it.mark.rotation = -C.Math.toRadians(it.hdg);
    it.mark.show = this.visible(it);
    return true;
  }

  // Wie oft neu gerechnet wird: nah dran flüssig, weit weg reicht einmal pro Sekunde.
  interval(view) { return !this.moves ? Infinity : view.dist < 400_000 ? 50 : view.dist < 3_000_000 ? 250 : 1000; }

  tick(now, view) {
    if (!this.on) return false;
    let drawn = false;
    if (this.dirty || now - this.lastTick >= this.interval(view)) {
      this.lastTick = now;
      const all = this.dirty;
      this.dirty = false;
      for (const it of this.items.values()) {
        if (!this.groups.get(it.g).on) continue;
        // Was außerhalb des Ausschnitts liegt, nur alle paar Sekunden anfassen.
        if (!all && it.seen && view.dist < 3_000_000 && now - it.seen < 5000 && !view.has(it.lat2 ?? it.lat, it.lon2 ?? it.lon)) continue;
        this.place(it, now);
      }
      drawn = true;
    }
    return drawn;
  }

  // Namen neben die Symbole setzen. `free` sagt, ob an der Stelle noch Platz ist.
  updateLabels(view, free) {
    const pool = this.labels;
    let n = 0;
    if (this.on && (names.mode === 'always' || (names.mode === 'near' && view.dist < this.labelDistance))) {
      const put = (it) => {
        if (n >= CONFIG.maxLabels || it.gone || !it.mark.show || !view.has(it.lat2 ?? it.lat, it.lon2 ?? it.lon)) return false;
        const text = this.label(it);
        if (!text || !free(it.pos, text, this.size / 2 + 2)) return false;
        const l = n < pool.length ? pool.get(n) : pool.add({
          font: '600 12px "Noto Sans Variable", sans-serif', style: C.LabelStyle.FILL_AND_OUTLINE, outlineWidth: 4,
          outlineColor: C.Color.fromCssColorString('#111418'), horizontalOrigin: C.HorizontalOrigin.CENTER, verticalOrigin: C.VerticalOrigin.TOP,
          pixelOffset: new C.Cartesian2(0, this.size / 2 + 2),
        });
        l.text = text; l.position = it.pos; l.show = true;
        l.id = it.mark.id;
        n++;
        return true;
      };
      // Wer schon einen Namen hat, behält ihn zuerst, sonst flackert es.
      const kept = new Set(this.named.filter(put));
      const next = [...kept];
      for (const it of this.items.values()) if (!kept.has(it) && put(it)) next.push(it);
      this.named = next;
    } else this.named = [];
    for (let i = n; i < pool.length; i++) pool.get(i).show = false;
    this.labeled = n;
  }
  moveLabels() { // Beschriftung zwischen zwei Durchläufen mitziehen
    for (let i = 0; i < (this.labeled ?? 0); i++) { const l = this.labels.get(i); l.position = l.id.it.pos; }
  }

  // ---------- Von jeder Ebene selbst gefüllt ----------
  label(it) { return it.name; }
  searchText(it) { return it.name; }
  positionAt(it) { return C.Cartesian3.fromDegrees(it.lon, it.lat, 0); }
  details(it) { return { title: this.label(it), head: [], rows: [] }; }
  async load() { /* Zusatzdaten nach dem Anklicken */ }
  lines() { return []; } // Linien zur Auswahl: [{ points, color, dashed }]
}

// Alle Ebenen teilen sich den Platz auf dem Bildschirm, damit Namen nicht übereinander liegen.
const spot = new C.Cartesian2();
export function placeLabels(layers, view) {
  const rows = new Map();
  const free = (pos, text, dy) => {
    const p = scene.cartesianToCanvasCoordinates(pos, spot);
    if (!p) return false;
    const half = text.length * 3.6 + 6, y = Math.round((p.y + dy) / 16);
    for (const r of [y - 1, y, y + 1]) for (const [a, b] of rows.get(r) ?? []) if (p.x - half < b && p.x + half > a) return false;
    if (!rows.has(y)) rows.set(y, []);
    rows.get(y).push([p.x - half, p.x + half]);
    return true;
  };
  for (const l of layers) if (l.labels) l.updateLabels(view, free);
}

// Ruft fn sofort und dann regelmäßig auf, aber nur solange die Ebene an ist.
export function poll(layer, ms, fn) {
  let busy = false, last = 0;
  const run = async () => {
    if (busy || !layer.on || document.hidden) return;
    busy = true; last = Date.now();
    try { await fn(); layer.error = null; } catch (err) { layer.error = err.message; }
    layer.loaded = true;
    busy = false;
    render();
  };
  run();
  const timer = setInterval(() => { if (Date.now() - last >= ms) run(); }, Math.min(ms, 1000));
  run.stop = () => clearInterval(timer);
  return run;
}
