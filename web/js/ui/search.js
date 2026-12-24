import { flyTo } from '../control.js';
import { icon } from '../icons.js';
import { layers } from '../layers/index.js';
import { clear, focus, select } from '../selection.js';
import { api, distance, h } from '../util.js';
import { lang, t } from '../i18n.js';
import { onlyOnce, plain, rankObject, rankPlace, sorted } from '../rank.js';

const input = document.getElementById('search'), box = document.getElementById('results');
let results = [], active = 0, run = 0, timer, asked = '', moved = false, loading = null;

function matches(term, max = 7) {
  const q = plain(term), first = [], rest = [];
  if (!q) return [];
  for (const layer of layers) {
    const own = [];
    for (const it of layer.items.values()) {
      const text = layer.searchText(it);
      if (!plain(text).includes(q)) continue;
      own.push({ layer, it, rank: rankObject(q, layer.resultName?.(it) ?? layer.label(it), text) });
    }
    const best = sorted(own);
    first.push(...best.slice(0, 4));
    rest.push(...best.slice(4, max));
  }
  const top = sorted(first).slice(0, max);
  return sorted([...top, ...sorted(rest).slice(0, max - top.length)]);
}
export const findObjects = (term, max) => matches(term, max).map(({ layer, it }) => [layer, it]);

function openPlace(p) {
  clear();
  if (p.extent) {
    const [w, n, e, s] = p.extent;
    const size = distance(s, w, n, e);
    if (size > 500) { flyTo((s + n) / 2, e - w > 180 ? p.lon : (w + (e < w ? e + 360 : e)) / 2, Math.max(1500, Math.min(size, 8_000_000) * 1.1)); return; }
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

const placeRow = (term) => (p) => ({ rank: rankPlace(term, p.name), icon: 'map-pin', name: p.name, info: p.info, open: () => openPlace(p) });
function show(list) {
  const kept = moved ? results[active]?.key : null;
  results = sorted(list).map((r) => ({ ...r, key: `${r.icon}|${r.name}|${r.info}` }));
  active = Math.max(0, kept == null ? 0 : results.findIndex((r) => r.key === kept));
  paint();
}
async function search() {
  const term = input.value.trim(), id = ++run, q = plain(term);
  clearTimeout(timer);
  asked = term; moved = false;
  if (!term) { results = []; paint(); return; }
  const objects = term.length < 2 ? [] : matches(term).map(({ layer, it, rank }) => ({
    rank, icon: layer.icon, name: layer.resultName?.(it) ?? layer.label(it), info: layer.groups.get(it.g).name, open: async () => { select(layer, it); focus(); },
  }));
  results = []; active = 0;
  if (objects.length) show(objects);
  let places = [];
  try { places = await api(`/api/places?lang=${lang}&q=${encodeURIComponent(term)}`); } catch {}
  if (id !== run || box.hidden && results.length) return;
  show([...objects, ...onlyOnce(places).map(placeRow(q))]);
}
async function enter() {
  const term = input.value.trim();
  if (!term) return;
  if (term !== asked) loading = search();
  if (!moved && !(results[0]?.rank < 3)) await loading;
  if (input.value.trim() === term) pick(active);
}

export function initSearch() {
  input.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(() => { loading = search(); }, 250); });
  input.addEventListener('focus', () => { if (input.value.trim()) paint(); });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); moved = true; active = (active + (e.key === 'ArrowDown' ? 1 : -1) + results.length) % (results.length || 1); paint(); }
    if (e.key === 'Enter') enter();
    if (e.key === 'Escape') { input.value = ''; results = []; box.hidden = true; input.blur(); }
  });
  document.addEventListener('click', (e) => { if (!document.getElementById('search-wrap').contains(e.target)) box.hidden = true; });
  document.addEventListener('keydown', (e) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); input.focus(); } });
}
