import { flyTo } from './control.js';
import { render, viewer } from './globe.js';
import { layers } from './layers/index.js';
import { Layer, poll } from './layers/layer.js';
import { clear, onSelection, select, selection } from './selection.js';
import { tile } from './symbols.js';
import { addLayerRow } from './ui/sidebar.js';
import { pushAlert } from './ui/alerts.js';
import { api, h, iconButton, post, store } from './util.js';
import { cameraTools } from './addon-cameras.js';
import { changeTools } from './addon-change.js';
import { t } from './i18n.js';

const C = window.Cesium;
const $ = (id) => document.getElementById(id);

class ProgramLayer extends Layer {
  constructor(id, o) {
    const groups = o.groups?.length ? o.groups : [{ id: 'all', name: o.name, color: o.color }];
    super({
      id, name: o.name, icon: o.icon ?? 'map-pin', sources: [], moves: false, size: o.size ?? 20, farScale: 0.5,
      labelDistance: o.labelDistance ?? 2_000_000, focus: o.focus ?? 400_000,
      groups: groups.map((g) => ({ id: String(g.id), name: g.name, color: g.color ?? '#4C90F0', image: tile(g.icon ?? o.icon ?? 'map-pin', g.color ?? '#4C90F0') })),
    });
    this.options = o;
  }
  start() {
    this.reload = poll(this, (this.options.every ?? 3600) * 1000, async () => {
      const ids = new Set(), [first] = this.groups.keys();
      for (const { pos, mark, err, seen, gone, behind, up, ...p } of (await this.options.load()) ?? []) {
        const lat = Number(p.lat), lon = Number(p.lon);
        if (p.id == null || p.lat == null || p.lon == null || !(Math.abs(lat) <= 90) || !(Math.abs(lon) <= 180)) continue;
        ids.add(p.id);
        const g = this.groups.has(String(p.group)) ? String(p.group) : first;
        const it = this.put(p.id, { image: null, link: null, info: {}, ...p, name: String(p.name ?? p.id), lat, lon, g });
        if (p.size) it.mark.width = it.mark.height = p.size;
      }
      for (const id of [...this.items.keys()]) if (!ids.has(id)) this.remove(id);
      this.dirty = true;
    });
  }
  positionAt(it) { return C.Cartesian3.fromDegrees(it.lon, it.lat, Number(it.alt) || 0); }
  details(it) {
    return {
      title: it.name, subtitle: this.name, link: it.link, rows: [],
      head: Object.entries(it.info ?? {}).map(([k, v]) => [k, v == null ? '' : String(v)]),
      media: it.image ? { images: [{ label: t('Image'), url: it.image }] } : null,
    };
  }
}

function toolkit(p, undo) {
  let n = 0;
  const removeLayer = (layer, row) => {
    const i = layers.indexOf(layer);
    if (i < 0) return;
    if (selection.layer === layer) clear();
    layer.reload?.stop();
    layers.splice(i, 1);
    layer.dispose();
    row();
  };
  const add = (layer) => {
    layers.push(layer);
    const row = addLayerRow(layer, $('own-list')), remove = () => removeLayer(layer, row);
    undo.push(remove);
    if (!layers.includes(layer)) return { layer, reload() {}, remove };
    layer.refresh();
    layer.start();
    return { layer, reload: () => layer.reload?.(), remove };
  };
  return {
    id: p.id, name: p.name, viewer, Cesium: C, h, render, layers, cameras: cameraTools(undo), ...changeTools(undo),
    use: (file) => import(`/js/${String(file).replace(/^\/?(js\/)?/, '')}`),
    flyTo: (lat, lon, height = 50_000) => flyTo(lat, lon, height),
    addLayer: (o) => add(new ProgramLayer(`p-${p.id}-${++n}`, o)),
    addButton({ icon, title, onclick }) {
      const b = iconButton(icon ?? p.icon, title ?? p.name, onclick);
      $('tools-own').append(b);
      const remove = () => { b.remove(); $('tools-own').hidden = !$('tools-own').children.length; };
      $('tools-own').hidden = false;
      undo.push(remove);
      return { button: b, remove };
    },
    onSelect(fn) {
      const off = onSelection(({ layer, it }) => fn(it ? { layer: layer.name, name: layer.resultName?.(it) ?? layer.label(it), lat: it.lat2 ?? it.lat, lon: it.lon2 ?? it.lon, data: it } : null));
      undo.push(off);
      return off;
    },
    select: (entry, id) => { const layer = typeof entry === 'string' ? layers.find((l) => l.id === entry) : entry.layer ?? entry, it = layer?.items.get(id); if (it) select(layer, it); },
    async fetch(url, { type = 'json', method, headers, body } = {}) {
      const r = await act('fetch', { id: p.id, url, method, headers, body: body == null || typeof body === 'string' ? body : JSON.stringify(body) });
      const blob = await (await fetch(`data:${r.type.split(';')[0] || 'application/octet-stream'};base64,${r.data}`)).blob();
      return type === 'blob' ? blob : type === 'json' ? JSON.parse(await blob.text()) : blob.text();
    },
    files: {
      list: async () => (await act('files', { id: p.id })).list,
      read: async (file) => (await act('read', { id: p.id, file })).text,
      write: (file, text) => act('write', { id: p.id, file, text: typeof text === 'string' ? text : JSON.stringify(text, null, 2) }),
    },
    store: { get: (k, d) => store.get(`p.${p.id}.${k}`, d), set: (k, v) => store.set(`p.${p.id}.${k}`, v) },
    openWindow: () => openWindow(p),
    onMessage(fn) {
      const hear = (e) => { const w = windows.get(p.id); if (w && e.source === w.frame.contentWindow) fn(e.data); };
      addEventListener('message', hear);
      undo.push(() => removeEventListener('message', hear));
    },
    notify: (title, text, o = {}) => pushAlert({ ...o, title, text, by: p.name }),
    every(seconds, fn) {
      const tick = async () => { try { await fn(); } catch (err) { console.error(`Program ${p.name}:`, err); setTimeout(() => { throw err; }); } };
      tick();
      const id = setInterval(tick, Math.max(0.05, Number(seconds) || 60) * 1000);
      undo.push(() => clearInterval(id));
      return () => clearInterval(id);
    },
    items: (layerId) => [...(layers.find((l) => l.id === layerId)?.items.values() ?? [])].map((it) => ({ ...it, lat: it.lat2 ?? it.lat, lon: it.lon2 ?? it.lon })),
    api: (path, body) => { if (!/^\/api\//.test(path)) throw new Error('only /api/… addresses'); return body === undefined ? api(path) : post(path, body); },
    onStop: (fn) => undo.push(fn),
  };
}

export const paused = () => sessionStorage.getItem('ophan.addons-paused') === '1';
export function setPaused(on) {
  if (on) sessionStorage.setItem('ophan.addons-paused', '1'); else sessionStorage.removeItem('ophan.addons-paused');
  location.reload();
}
addEventListener('keydown', (e) => {
  if (!e.ctrlKey || !e.shiftKey || e.altKey || e.code !== 'KeyA') return;
  e.preventDefault();
  e.stopImmediatePropagation();
  setPaused(!paused());
}, true);

const running = new Map();
export const isOn = (p) => store.get(`program.${p.id}`, true);
export const errorOf = (p) => p.error ?? running.get(p.id)?.error ?? null;

function stop(id) {
  const r = running.get(id);
  if (!r) return;
  running.delete(id);
  const back = (fn) => { try { fn(); } catch (err) { console.error(`Program ${id}:`, err); } };
  r.undo.reverse().forEach(back);
  r.undo.push = back;
}

async function run(p) {
  const r = { script: p.script, undo: [], error: null };
  running.set(p.id, r);
  try {
    const main = (await import(p.script)).default;
    if (typeof main !== 'function') throw new Error('main.js needs "export default function (ophan) { … }"');
    if (running.get(p.id) === r) await main(toolkit(p, r.undo));
  } catch (err) {
    r.error = err.message;
    console.error(`Program ${p.name}:`, err);
  }
}

export async function setOn(p, on) {
  store.set(`program.${p.id}`, on);
  stop(p.id);
  if (on && p.script && !paused()) await run(p);
}

export let programs = [];
export let inApp = false;
export async function loadPrograms() {
  const d = await api('/api/programs');
  programs = d.list; inApp = d.app;
  for (const [id, r] of [...running]) {
    const p = programs.find((x) => x.id === id);
    if (!p?.script || p.script !== r.script || r.error) stop(id);
  }
  if (!paused()) await Promise.all(programs.filter((p) => p.script && isOn(p) && !running.has(p.id)).map(run));
}

export async function act(name, body = {}) {
  const r = await fetch(`/api/programs/${name}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const d = await r.json();
  if (!r.ok) throw new Error(d.error);
  return d;
}

const windows = new Map();
let top = 1;
export function openWindow(p) {
  const front = (el) => { el.style.zIndex = ++top; };
  if (!p.view) throw new Error('no window: "view" is missing in programm.json');
  if (windows.has(p.id)) { front(windows.get(p.id).box); return windows.get(p.id); }
  const frame = h('iframe', { src: p.view, title: p.name, allow: 'fullscreen; clipboard-write' });
  const close = () => { windows.delete(p.id); box.remove(); };
  const head = h('div', { class: 'window-head' }, h('strong', { class: 'name' }, p.name),
    iconButton('refresh-cw', t('Reload'), () => { frame.src = p.view; }), iconButton('x', t('Close'), close));
  const box = h('div', { class: 'window', role: 'dialog', 'aria-label': p.name }, head, frame);
  const map = $('map').getBoundingClientRect(), at = 24 + (windows.size % 6) * 28;
  box.style.width = `${Math.min(p.width ?? 460, map.width - 80)}px`;
  box.style.height = `${Math.min(p.height ?? 420, map.height - 80)}px`;
  box.style.left = `${at + 40}px`; box.style.top = `${at}px`;
  box.addEventListener('pointerdown', () => front(box));
  head.addEventListener('pointerdown', (e) => {
    if (e.target.closest('button')) return;
    const x = e.clientX - box.offsetLeft, y = e.clientY - box.offsetTop;
    head.setPointerCapture(e.pointerId);
    const move = (m) => {
      const area = $('map');
      box.style.left = `${Math.max(60 - box.offsetWidth, Math.min(area.clientWidth - 60, m.clientX - x))}px`;
      box.style.top = `${Math.max(0, Math.min(area.clientHeight - 40, m.clientY - y))}px`;
    };
    head.addEventListener('pointermove', move);
    head.addEventListener('lostpointercapture', () => head.removeEventListener('pointermove', move), { once: true });
  });
  const win = { box, frame, close, send: (data) => frame.contentWindow?.postMessage(data, '*') };
  windows.set(p.id, win);
  $('windows').append(box);
  front(box);
  return win;
}
