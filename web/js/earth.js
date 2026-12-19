// Erd-Daten von NASA (server/sources/earth.js) als Bildschicht auf der Kugel: eine Ebene zur Zeit, mit Datum
// und Vorher-nachher-Vergleich (links älterer Tag, rechts neuerer, Trennlinie verschiebbar).
import { addOverlay, render, scene, viewer } from './globe.js';
import { api, store } from './util.js';
import { t } from './i18n.js';

const C = window.Cesium;
const DAY = 86400e3;
export const iso = (ms) => new Date(ms).toISOString().slice(0, 10);
const back = (date, days) => iso(Date.parse(date) - days * DAY);

// layer: gewählte Ebene aus dem Katalog, date: Tag (null = neuester), compare: Tag links (null = kein Vergleich)
export const earth = { list: [], layer: null, date: null, compare: null, opacity: store.get('earth.opacity', 1), split: 0.5 };
let shown = [];
const listeners = new Set();
export const onEarth = (fn) => listeners.add(fn);
const changed = () => { for (const fn of listeners) fn(); };

export async function loadCatalog() {
  const d = await api('/api/earth/layers');
  earth.list = d.list;
  if (earth.layer) earth.layer = d.list.find((l) => l.id === earth.layer.id) ?? null;
  return d.list;
}

// Welche Quelle gilt an diesem Tag? (neueste zuerst; ältere Tage fallen auf ältere Satelliten zurück)
export const partFor = (layer, date) => layer.parts.find((p) => date >= p.from) ?? layer.parts.at(-1);
export const newest = (layer) => layer.parts[0].latest.slice(0, 10);
export const oldest = (layer) => layer.parts.reduce((a, p) => (p.from < a ? p.from : a), layer.parts[0].from);
export const dayOf = (layer) => earth.date ?? newest(layer);

// Die Tage einer Seite, unten der älteste (der Server legt sie zu einer Kachel zusammen). Jeder Eintrag: { part, time }.
export function stackFor(layer, date) {
  if (layer.live) return layer.parts.map((p) => ({ part: p, time: p.latest }));
  const out = [];
  for (let i = (layer.stack ?? 1) - 1; i >= 0; i--) {
    const d = back(date, i);
    const part = partFor(layer, d);
    if (d >= part.from) out.push({ part, time: d });
  }
  return out;
}

const timeOf = (layer, date) => (layer.live ? layer.parts[0].latest : date);
function imagery(layer, date, side) {
  const part = partFor(layer, date);
  const l = new C.ImageryLayer(new C.UrlTemplateImageryProvider({
    url: `/api/earth/tile/${layer.id}/${timeOf(layer, date)}/{z}/{x}/{y}`,
    maximumLevel: part.max, credit: new C.Credit(t(part.credit === 'EUMETSAT' ? 'Earth data: EUMETSAT' : 'Earth data: NASA GIBS'), false),
  }));
  l.alpha = earth.opacity;
  l.splitDirection = side;
  return Object.assign(l, { earth: { date, side: side === C.SplitDirection.LEFT ? 'left' : 'right' } });
}

export function paint() {
  const old = shown;
  shown = [];
  const l = earth.layer;
  if (l) {
    const cmp = earth.compare && !l.live;
    shown.push(imagery(l, dayOf(l), cmp ? C.SplitDirection.RIGHT : C.SplitDirection.NONE));
    if (cmp) shown.push(imagery(l, earth.compare, C.SplitDirection.LEFT));
  }
  for (const x of shown) addOverlay(x);
  for (const x of old) viewer.imageryLayers.remove(x);
  scene.splitPosition = earth.split;
  render();
  changed();
}

export function setEarthLayer(id) {
  earth.layer = earth.list.find((l) => l.id === id) ?? null;
  earth.date = null;
  if (earth.layer && earth.compare) earth.compare = clampDay(earth.layer, earth.compare);
  store.set('earth.layer', earth.layer?.id ?? null);
  paint();
}
export const clampDay = (layer, d) => (d > newest(layer) ? newest(layer) : d < oldest(layer) ? oldest(layer) : d);
export function setEarthDate(d) { if (earth.layer) { earth.date = d && d < newest(earth.layer) ? clampDay(earth.layer, d) : null; paint(); } }
export function setCompare(d) { earth.compare = d && earth.layer ? clampDay(earth.layer, d) : null; paint(); }
export function setOpacity(v) {
  earth.opacity = v;
  store.set('earth.opacity', v);
  for (const x of shown) x.alpha = v;
  render();
}
export function setSplit(x) { earth.split = Math.min(0.98, Math.max(0.02, x)); scene.splitPosition = earth.split; render(); }

// Messwert unter der Maus: oberster Tag zuerst, ohne Wert am Punkt der Tag darunter (wie auf dem Bild).
export async function valueAt(lat, lon, xFrac) {
  const l = earth.layer;
  if (!l) return null;
  const side = earth.compare && !l.live && xFrac < earth.split ? 'left' : 'right';
  const date = shown.find((x) => x.earth.side === side)?.earth.date ?? dayOf(l);
  const stack = stackFor(l, date).filter((s) => s.part.cm).reverse();
  for (const s of stack) {
    const v = await api(`/api/earth/value?l=${encodeURIComponent(s.part.id)}&t=${s.time}&lat=${lat.toFixed(4)}&lon=${lon.toFixed(4)}`).catch(() => null);
    if (v?.value) return v;
  }
  return null;
}

// Beim Start die zuletzt gewählte Ebene wieder zeigen; neue Bilder (Wolken alle 10 min, neuer Tag) von selbst nachladen.
export async function initEarth() {
  const id = store.get('earth.layer', null);
  if (id) await loadCatalog().then(() => setEarthLayer(id)).catch(() => {});
  setInterval(async () => {
    if (!earth.layer || earth.date || document.hidden) return;
    const before = JSON.stringify(earth.layer.parts.map((p) => p.latest));
    await loadCatalog().catch(() => {});
    if (earth.layer && JSON.stringify(earth.layer.parts.map((p) => p.latest)) !== before) paint();
  }, 5 * 60e3);
}
