import { flyTo } from './control.js';
import { layers } from './layers/index.js';
import { focus, select } from './selection.js';
import { store } from './util.js';

const KEY = 'favorites';
export const favorites = () => store.get(KEY, []);
const keep = (list) => { store.set(KEY, list); dispatchEvent(new Event('ophan:favorites')); };
const same = (f, layer, it) => f.layer === layer.id && f.id === String(it.id);
export const isFavorite = (layer, it) => !!layer && !!it && favorites().some((f) => same(f, layer, it));

function entry(layer, it) {
  let name = String(it.name ?? it.id);
  try { name = layer.resultName?.(it) ?? layer.label(it) ?? name; } catch {}
  const lat = it.lat2 ?? it.lat, lon = it.lon2 ?? it.lon;
  return { layer: layer.id, id: String(it.id), name: String(name).slice(0, 120), icon: layer.icon, lat: Number.isFinite(lat) ? lat : null, lon: Number.isFinite(lon) ? lon : null };
}
export function setFavorite(layer, it, on) {
  const list = favorites().filter((f) => !same(f, layer, it));
  keep(on ? [entry(layer, it), ...list] : list);
}
export const toggleFavorite = (layer, it) => setFavorite(layer, it, !isFavorite(layer, it));
export const removeFavorite = (f) => keep(favorites().filter((x) => !(x.layer === f.layer && x.id === f.id)));

export function findFavorite(f) {
  const layer = layers.find((l) => l.id === f.layer);
  return { layer, it: layer?.items.get(f.id) ?? [...(layer?.items.values() ?? [])].find((x) => String(x.id) === f.id) ?? null };
}
export function openFavorite(f) {
  const { layer, it } = findFavorite(f);
  if (layer && it) { select(layer, it); focus(); return true; }
  if (f.lat != null) flyTo(f.lat, f.lon, layer?.focus ?? 200_000);
  return false;
}
