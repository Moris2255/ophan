// Suche oben rechts: geladene Objekte und Orte auf der Welt.
import { flyTo } from '../control.js';
import { icon } from '../icons.js';
import { layers } from '../layers/index.js';
import { focus, select } from '../selection.js';
import { api, distance, h } from '../util.js';
import { lang, t } from '../i18n.js';

const input = document.getElementById('search'), box = document.getElementById('results');
let results = [], active = 0, run = 0, timer;

export function findObjects(term, max = 7) {
  const t = term.toLowerCase(), first = [], rest = [];
  for (const layer of layers) {
    for (const it of layer.items.values()) {
      const s = layer.searchText(it).toLowerCase();
      const at = s.indexOf(t);
      if (at === 0) first.push([layer, it]); else if (at > 0) rest.push([layer, it]);
      if (first.length >= max * 4) break;
    }
  }
  return [...first, ...rest].slice(0, max);
}

function openPlace(p) {
  if (p.extent) {
    const [w, n, e, s] = p.extent;
    const size = distance(s, w, n, e);
    if (size > 500 && size < 8_000_000) { flyTo((s + n) / 2, (w + (e < w ? e + 360 : e)) / 2, Math.max(1500, size * 1.1)); return; }
  }
  flyTo(p.lat, p.lon, 8000);
}

function paint() {
  box.hidden = !input.value.trim();
  box.replaceChildren(...(results.length ? results.map((r, i) => h('button', {
    type: 'button', role: 'option', class: 'result', 'aria-selected': String(i === active), onclick: () => pick(i),
  }, icon(r.icon), h('span', { class: 'name' }, r.name), h('span', { class: 'muted' }, r.info))) : [h('div', { class: 'empty' }, t('Nothing found'))]));
}

function pick(i) {
  const r = results[i];
  if (!r) return;
  input.value = '';
  box.hidden = true;
  input.blur();
  r.open();
}

async function search() {
  const term = input.value.trim(), id = ++run;
  if (!term) { results = []; paint(); return; }
  const objects = term.length < 2 ? [] : findObjects(term).map(([layer, it]) => ({
    icon: layer.icon, name: layer.resultName?.(it) ?? layer.label(it), info: layer.groups.get(it.g).name, open: async () => { select(layer, it); focus(); },
  }));
  results = objects; active = 0;
  if (objects.length) paint();
  let places = [];
  try { places = await api(`/api/places?lang=${lang}&q=${encodeURIComponent(term)}`); } catch { /* ohne Orte weiter */ }
  if (id !== run) return;
  results = [...objects, ...places.map((p) => ({ icon: 'map-pin', name: p.name, info: p.info, open: () => openPlace(p) }))];
  paint();
}

export function initSearch() {
  input.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(search, 250); });
  input.addEventListener('focus', () => { if (input.value.trim()) paint(); });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); active = (active + (e.key === 'ArrowDown' ? 1 : -1) + results.length) % (results.length || 1); paint(); }
    if (e.key === 'Enter') pick(active);
    if (e.key === 'Escape') { input.value = ''; results = []; box.hidden = true; input.blur(); }
  });
  document.addEventListener('click', (e) => { if (!document.getElementById('search-wrap').contains(e.target)) box.hidden = true; });
  document.addEventListener('keydown', (e) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); input.focus(); } });
}
