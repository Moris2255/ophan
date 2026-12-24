import { CONFIG } from '../config.js';
import { relief, render, scene } from '../globe.js';
import { raise } from '../relief.js';
import { store } from '../util.js';

const C = window.Cesium;
const NORTH = C.Cartesian3.UNIT_Z;
const tmp = new C.Cartesian3();

export const names = { mode: store.get('names', 'near') };
export function setNames(mode) { names.mode = mode; store.set('names', mode); }

export const namesOf = (f, x) => [x, f.show?.(x), ...(f.also?.(x) ?? [])].filter(Boolean).map(String);
export function fuzzy(l, f, v) {
  const all = l.facetValues(f.id).map(([x]) => x), low = String(v).toLowerCase(), said = (x) => namesOf(f, x).map((n) => n.toLowerCase());
  return all.find((x) => x === v) ?? all.find((x) => said(x).includes(low)) ?? all.filter((x) => said(x).some((n) => (n.length > 3 || !f.also) && n.includes(low)));
}

export class Layer {
  constructor({ id, name, short = name, icon, groups, sources, size = 20, labelDistance = 0, focus = 30_000, moves = true, farScale = 0.34, farAt = 14_000_000, facets = [], filter = {}, quick = null }) {
    Object.assign(this, { id, name, short, icon, sources, size, labelDistance, focus, moves, farScale, farAt, facets, quick });
    const saved = store.get(`layer.${id}`, {});
    this.filter = Object.fromEntries(Object.entries(saved.filter ?? filter).filter(([k]) => facets.some((f) => f.id === k)).map(([k, v]) => [k, new Set(facets.find((f) => f.id === k).old?.(v) ?? v)]));
    this.on = saved.on ?? CONFIG.layersOn[id] ?? true;
    this.groups = new Map(groups.map((g) => [g.id, { on: true, ...g, ...(g.id in (saved.groups ?? {}) && { on: saved.groups[g.id] }), count: 0 }]));
    this.items = new Map();
    this.symbols = scene.primitives.add(new C.BillboardCollection({ scene }));
    this.labels = labelDistance ? scene.primitives.add(new C.LabelCollection({ scene })) : null;
    this.lastTick = 0; this.dirty = true; this.named = [];
    this.error = null; this.loaded = false;
  }

  get count() { return this.items.size; }
  get grounded() { return true; }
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

  setOn(on) { this.on = on; this.refresh(); }
  showAll(on) {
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
  reveal(it) {
    if (this.visible(it)) return;
    this.on = true;
    this.groups.get(it.g).on = true;
    if (!this.passes(it)) this.filter = {};
    this.refresh();
  }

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
    if (before && this.moves && it.glide !== 0) {
      const now = Date.now(), p = this.whereIs(it, now);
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

  dispose() {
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
      scaleByDistance: new C.NearFarScalar(200_000, 1, this.farAt, this.farScale), disableDepthTestDistance: CONFIG.inFront,
    });
  }
  paint(it) { it.mark.image = this.imageOf(it) ?? this.groups.get(it.g).image; }
  imageOf() { return null; }

  whereIs(it, now) {
    const p = this.positionAt(it, now), above = p && relief.on && it.up ? it.up - (it.alt > 0 ? it.alt : 0) : 0;
    return above > 0 ? raise(p, above) : p;
  }
  place(it, now) {
    const p = this.whereIs(it, now);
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
    it.mark.show = this.visible(it) && !it.behind;
    return true;
  }

  interval(view) { return !this.moves ? Infinity : Math.max(50, Math.min(view.dist / 900, view.dist < 3_000_000 ? 1000 : 3000)); }

  tick(now, view) {
    if (!this.on) return false;
    let drawn = false;
    if (this.dirty || now - this.lastTick >= this.interval(view)) {
      this.lastTick = now;
      const all = this.dirty;
      this.dirty = false;
      for (const it of this.items.values()) {
        if (!this.groups.get(it.g).on) continue;
        if (!all && it.seen && view.dist < 3_000_000 && now - it.seen < 5000 && !view.has(it.lat2 ?? it.lat, it.lon2 ?? it.lon)) continue;
        this.place(it, now);
      }
      drawn = true;
    }
    return drawn;
  }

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
          pixelOffset: new C.Cartesian2(0, this.size / 2 + 2), disableDepthTestDistance: CONFIG.inFront,
        });
        l.text = text; l.position = it.pos; l.show = true;
        l.id = it.mark.id;
        n++;
        return true;
      };
      const kept = new Set(this.named.filter(put));
      const next = [...kept];
      for (const it of this.items.values()) if (!kept.has(it) && put(it)) next.push(it);
      this.named = next;
    } else this.named = [];
    for (let i = n; i < pool.length; i++) pool.get(i).show = false;
    this.labeled = n;
  }
  moveLabels() {
    for (let i = 0; i < (this.labeled ?? 0); i++) { const l = this.labels.get(i); l.position = l.id.it.pos; }
  }

  label(it) { return it.name; }
  searchText(it) { return it.name; }
  positionAt(it) { return C.Cartesian3.fromDegrees(it.lon, it.lat, 0); }
  details(it) { return { title: this.label(it), head: [], rows: [] }; }
  async load() { }
  lines() { return []; }
}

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

export function poll(layer, ms, fn, { always = false } = {}) {
  let busy = false, last = 0, first = true, missed = false;
  const able = () => !busy && !document.hidden && (layer.on || first || always);
  const run = async () => {
    if (!able()) { missed = true; return; }
    missed = false; busy = true; last = Date.now(); first = false;
    try { await fn(); layer.error = null; } catch (err) { layer.error = err.message; }
    layer.loaded = true;
    busy = false;
    render();
  };
  run();
  const timer = setInterval(() => { if (able() && (missed || Date.now() - last >= ms)) run(); }, Math.min(ms, 1000));
  run.stop = () => clearInterval(timer);
  return run;
}
