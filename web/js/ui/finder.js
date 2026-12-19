// FLÜGE FINDEN: steht in der Auswahl-Leiste, solange nichts angeklickt ist.
// Oben die Art (Passagier, Fracht, Hubschrauber …), darunter Airline, Modell, Land usw. zum Ankreuzen mit Anzahl,
// unten die passenden Flugzeuge, sortiert nach Entfernung, Höhe, Tempo … Filtert dieselbe Ebene wie die Filter links.
import { icon } from '../icons.js';
import { getView } from '../globe.js';
import flights from '../layers/flights.js';
import { onSelection, select, selection } from '../selection.js';
import { distance, fmt, h, store } from '../util.js';
import { paintLayers } from './sidebar.js';
import { t } from '../i18n.js';

const KINDS = ['Passenger', 'Cargo', 'Business jet', 'Light aircraft', 'Helicopter', 'Military', 'Glider, balloon, drone', 'Ground vehicle', 'Other'];
const LISTS = ['airline', 'maker', 'model', 'category', 'altitude', 'country'];
const SORT = {
  near: ['Closest to the middle of the map', (it, v) => distance(v.lat, v.lon, it.lat2 ?? it.lat, it.lon2 ?? it.lon), (x) => `${fmt(x / 1000)} km`],
  high: ['Highest', (it) => -it.alt, (x) => `${fmt(-x)} m`],
  low: ['Lowest', (it) => (it.ground ? Infinity : it.alt), (x) => (Number.isFinite(x) ? `${fmt(x)} m` : t('On the ground'))],
  fast: ['Fastest', (it) => -it.gs, (x) => `${fmt(-x * 3.6)} km/h`],
  slow: ['Slowest', (it) => (it.ground ? Infinity : it.gs), (x) => (Number.isFinite(x) ? `${fmt(x * 3.6)} km/h` : t('On the ground'))],
  name: ['Callsign A–Z', (it) => flights.label(it), null],
};
const MAX = 40;
const $ = (id) => document.getElementById(id);

const row = (f, v, n, on) => h('div', { class: `tm-row${on ? '' : ' off'}` }, h('button', { type: 'button', class: 'tm-pick', role: 'checkbox', 'aria-checked': String(on), title: f.show?.(v) ?? v, onclick: () => toggle(f.id, v) },
  h('span', { class: 'tm-check' }, on ? icon('check', 12) : ''), h('span', { class: 'name' }, f.show?.(v) ?? v), h('span', { class: 'count' }, fmt(n))));
function toggle(id, v) {
  const now = new Set(flights.filter[id] ?? []);
  if (!now.delete(v)) now.add(v);
  if (!flights.on) flights.setOn(true);
  flights.setFilter(id, [...now]);
  paintLayers(); paint();
}

let parts = null;
function build() {
  const facet = (id) => flights.facets.find((f) => f.id === id);
  const head = h('span', { class: 'count' }), clear = h('button', { type: 'button', class: 'link', onclick: () => { flights.clearFilter(); for (const l of lists) l.input.value = ''; paintLayers(); paint(); } }, t('Clear filters'));
  const kinds = h('div', { class: 'fd-list' });
  const open = new Set(store.get('finder.open', ['airline']));
  const lists = LISTS.map((id) => {
    const f = facet(id), box = h('div', { class: 'fd-list' }), picked = h('span', { class: 'count' });
    const input = h('input', { class: 'field', type: 'search', placeholder: t('Search …'), 'aria-label': f.name, oninput: () => paintList(entry) });
    const body = h('div', { class: 'fd-body', hidden: !open.has(id) }, input, box);
    const btn = h('button', { type: 'button', class: 'fd-head', 'aria-expanded': String(open.has(id)), onclick: () => {
      if (open.has(id)) open.delete(id); else open.add(id);
      body.hidden = !open.has(id); btn.setAttribute('aria-expanded', String(!body.hidden)); store.set('finder.open', [...open]); paintList(entry);
    } }, h('span', { class: 'caret' }, icon('chevron-right', 14)), h('span', { class: 'name' }, f.name), picked);
    const entry = { f, box, input, body, picked, el: h('div', { class: 'fd-sec' }, btn, body) };
    return entry;
  });
  const sort = h('select', { class: 'f-pick', 'aria-label': t('Sort by'), onchange: () => { store.set('finder.sort', sort.value); paint(); } }, ...Object.entries(SORT).map(([k, [name]]) => h('option', { value: k }, t(name))));
  sort.value = SORT[store.get('finder.sort', 'near')] ? store.get('finder.sort', 'near') : 'near';
  const hits = h('div', { class: 'fd-hits' }), off = h('p', { class: 'muted' });
  $('finder').replaceChildren(h('div', { class: 'fd-top' }, head, clear), off, kinds, ...lists.map((l) => l.el), h('div', { class: 'fd-sort' }, h('span', { class: 'muted' }, t('Sort by')), sort), hits);
  return { head, clear, kinds, lists, sort, hits, off, kind: facet('kind') };
}
// Angekreuzte Werte stehen immer oben, auch wenn gerade keiner davon fliegt
function values(f, search = '') {
  const want = flights.filter[f.id] ?? new Set(), count = new Map(flights.facetValues(f.id, true)), s = search.trim().toLowerCase();
  const list = [...count].filter(([v]) => !want.has(v) && (!s || String(f.show?.(v) ?? v).toLowerCase().includes(s)));
  return { on: [...want].map((v) => [v, count.get(v) ?? 0]), list };
}
function paintList({ f, box, input, body, picked }) {
  const n = flights.filter[f.id]?.size ?? 0;
  picked.textContent = n ? fmt(n) : '';
  if (body.hidden) return;
  const { on, list } = values(f, input.value), rest = list.length - MAX;
  input.hidden = !input.value && on.length + list.length < 9;
  box.replaceChildren(...on.map(([v, c]) => row(f, v, c, true)), ...list.slice(0, MAX).map(([v, c]) => row(f, v, c, false)),
    rest > 0 ? h('div', { class: 'muted fd-more' }, t('{n} more, use the search', { n: fmt(rest) })) : !on.length && !list.length ? h('div', { class: 'muted fd-more' }, t('Nothing found')) : '');
}
export function matches(key = 'near', max = MAX) {
  const [, rank] = SORT[key], v = getView(), out = [];
  for (const it of flights.items.values()) if (flights.groups.get(it.g).on && flights.passes(it)) out.push([rank(it, v), it]);
  out.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return out.slice(0, max);
}
function paint() {
  if (selection.it || $('details').offsetWidth === 0) return;
  parts ??= build();
  const { head, clear, kinds, kind, lists, sort, hits, off } = parts;
  head.textContent = flights.loaded ? t('{n} flights', { n: fmt(flights.shown()) }) : t('loading …');
  clear.hidden = !flights.filtered;
  off.hidden = flights.on; off.textContent = flights.on ? '' : t('Flights are switched off. Pick something to switch them on.');
  const { on, list } = values(kind), all = new Map([...on, ...list]), want = flights.filter.kind ?? new Set();
  kinds.replaceChildren(...KINDS.filter((k) => all.has(k)).map((k) => row(kind, k, all.get(k), want.has(k))));
  for (const l of lists) paintList(l);
  const show = SORT[sort.value][2];
  hits.replaceChildren(...matches(sort.value).map(([x, it]) => h('button', { type: 'button', class: 'fd-hit', onclick: () => select(flights, it) },
    h('span', { class: 'name' }, flights.label(it)), h('span', { class: 'count' }, show ? show(x) : `${fmt(it.alt)} m`), h('span', { class: 'sub' }, [it.model || it.type, it.airline].filter(Boolean).join(' · ') || t('Aircraft')))));
}

export function initFinder() {
  onSelection(paint);
  paint();
  addEventListener('ophan:layers', paint);
  let width = 0; // Leiste gerade aufgeklappt: gleich füllen
  new ResizeObserver(([e]) => { const w = e.contentRect.width; if (w && !width) paint(); width = w; }).observe($('details'));
  // Nicht neu zeichnen, während man tippt oder die Maus gerade auf der Liste liegt, sonst springt sie unter dem Finger weg
  setInterval(() => { if (!document.hidden && !$('finder').matches(':hover') && !$('finder').contains(document.activeElement)) paint(); }, 3000);
  setInterval(() => { if (!document.hidden && parts && !flights.loaded) paint(); }, 500);
}
