// Weather: a chip in the top bar for the map centre, and a section in the right panel for the selection.
// Data: Open-Meteo via /api/weather (cached on the server per ~10 km and 10 minutes).
import { getView } from '../globe.js';
import { icon } from '../icons.js';
import { onSelection, selection } from '../selection.js';
import { api, distance, fmt, h, store } from '../util.js';
import { lang, t } from '../i18n.js';

const C = window.Cesium;
const $ = (id) => document.getElementById(id);

// WMO weather codes → text and icon
const CODES = [
  [[0], 'Clear', 'sun', 'moon'], [[1], 'Mostly clear', 'cloud-sun', 'cloud-moon'], [[2], 'Partly cloudy', 'cloud-sun', 'cloud-moon'],
  [[3], 'Overcast', 'cloud'], [[45, 48], 'Fog', 'cloud-fog'], [[51, 53, 55, 56, 57], 'Drizzle', 'cloud-drizzle'],
  [[61, 63, 65, 66, 67, 80, 81, 82], 'Rain', 'cloud-rain'], [[71, 73, 75, 77, 85, 86], 'Snow', 'cloud-snow'], [[95, 96, 99], 'Thunderstorm', 'cloud-lightning'],
];
export function describe(w) {
  const c = CODES.find(([list]) => list.includes(w.code)) ?? [[], 'Unknown', 'cloud'];
  return { text: t(c[1]), icon: !w.day && c[3] ? c[3] : c[2] };
}
const DIRS = lang === 'de' ? ['N', 'NO', 'O', 'SO', 'S', 'SW', 'W', 'NW'] : ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
export const compass = (deg) => DIRS[Math.round(((deg % 360) + 360) % 360 / 45) % 8];
const clock = (iso) => (iso ? iso.slice(11, 16) : '');
const local = (offset) => new Date(Date.now() + offset * 1000).toISOString().slice(11, 16);

export function rows(w) {
  const d = describe(w);
  return [
    [t('Conditions'), d.text],
    [t('Temperature'), t('{t} °C · feels like {f} °C', { t: fmt(w.temp, 1), f: fmt(w.feels, 1) })],
    [t('Today'), w.min != null ? t('{min} to {max} °C', { min: fmt(w.min, 0), max: fmt(w.max, 0) }) : null],
    [t('Wind'), t('{v} km/h from {dir} · gusts {g} km/h', { v: fmt(w.wind), dir: compass(w.windDir), g: fmt(w.gusts) })],
    [t('Humidity'), `${fmt(w.humidity)} %`],
    [t('Clouds'), `${fmt(w.clouds)} %`],
    [t('Precipitation'), `${fmt(w.rain, 1)} mm`],
    [t('Pressure'), `${fmt(w.pressure)} hPa`],
    [t('Visibility'), w.visibility != null ? `${fmt(w.visibility / 1000, 1)} km` : null],
    [t('Sunrise / sunset'), w.sunrise ? `${clock(w.sunrise)} / ${clock(w.sunset)}` : null],
    [t('Local time'), `${local(w.offset)} ${w.zone ?? ''}`.trim()],
    [t('Elevation'), w.elevation != null ? `${fmt(w.elevation)} m` : null],
  ];
}

function list(box, w) {
  box.replaceChildren(...rows(w).filter((r) => r[1]).flatMap(([k, v]) => [h('dt', {}, k), h('dd', {}, v)]));
}

// ---------- Top bar: weather at the map centre ----------
const NEAR = 2_500_000; // farther out the "centre" is half a continent, so the chip hides
function initChip() {
  const chip = h('button', { id: 'weather', class: 'weather-chip', type: 'button', hidden: true, 'aria-haspopup': 'dialog', title: t('Weather at the map centre') });
  const pop = h('div', { id: 'weather-pop', role: 'dialog', hidden: true });
  $('clock').before(chip);
  document.body.append(pop);
  let last = null, current = null, busy = false, still = 0, prev = '';
  const show = (w) => {
    current = w;
    const d = describe(w);
    chip.replaceChildren(icon(d.icon, 16), h('b', {}, `${fmt(w.temp)}°`), h('span', {}, `${fmt(w.wind)} km/h ${compass(w.windDir)}`));
    chip.title = t('{w} at the map centre', { w: d.text });
    chip.hidden = false;
    if (!pop.hidden) fillPop();
  };
  const fillPop = () => {
    const d = describe(current), v = getView();
    pop.replaceChildren(
      h('div', { class: 'wp-head' }, icon(d.icon, 28), h('div', {}, h('strong', {}, `${fmt(current.temp, 1)} °C`), h('div', { class: 'muted' }, `${d.text} · ${t('map centre')} ${fmt(v.lat, 2)}°, ${fmt(v.lon, 2)}°`))),
      h('dl', { class: 'head-list' }),
      h('div', { class: 'muted wp-src' }, t('Open-Meteo, updated every 10 minutes')),
    );
    list(pop.querySelector('dl'), current);
  };
  chip.addEventListener('click', (e) => {
    e.stopPropagation();
    if (!current) return;
    pop.hidden = !pop.hidden;
    chip.setAttribute('aria-expanded', String(!pop.hidden));
    if (!pop.hidden) { fillPop(); const r = chip.getBoundingClientRect(); pop.style.top = `${r.bottom + 6}px`; pop.style.right = `${Math.max(8, innerWidth - r.right)}px`; }
  });
  document.addEventListener('click', (e) => { if (!pop.hidden && !pop.contains(e.target)) { pop.hidden = true; chip.setAttribute('aria-expanded', 'false'); } });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') pop.hidden = true; });

  const check = async () => {
    if (document.hidden || busy || !store.get('weather.chip', true)) return;
    const v = getView();
    if (!Number.isFinite(v.lat) || v.dist > NEAR) { chip.hidden = true; pop.hidden = true; last = null; return; }
    const key = `${v.lat.toFixed(2)},${v.lon.toFixed(2)}`; // only ask once the view has stopped moving
    still = key === prev ? still + 1 : 0; prev = key;
    if (still < 1) return;
    if (last && distance(last.lat, last.lon, v.lat, v.lon) < Math.max(8000, v.dist * 0.05) && Date.now() - last.t < 10 * 60e3) return;
    busy = true;
    try { show(await api(`/api/weather?lat=${v.lat.toFixed(3)}&lon=${v.lon.toFixed(3)}`)); last = { lat: v.lat, lon: v.lon, t: Date.now() }; } catch { /* try again on the next check */ }
    busy = false;
  };
  setInterval(check, 700);
}

// ---------- Right panel: weather where the selection is ----------
function where(layer, it) {
  if (it.seen && it.pos && C.Cartesian3.magnitude(it.pos) > 1) {
    const c = C.Cartographic.fromCartesian(it.pos);
    if (c) return { lat: C.Math.toDegrees(c.latitude), lon: C.Math.toDegrees(c.longitude) };
  }
  const lat = it.lat2 ?? it.lat, lon = it.lon2 ?? it.lon;
  return Number.isFinite(lat) && Number.isFinite(lon) ? { lat, lon } : null;
}
function initSection() {
  const sec = $('sec-weather'), box = $('d-weather'), note = $('weather-note');
  let last = null, busy = false;
  const update = async (force) => {
    const { layer, it } = selection;
    if (!it || busy) return;
    const p = where(layer, it);
    if (!p) { sec.hidden = true; return; }
    const sameItem = last && last.it === it;
    if (!force && sameItem && distance(last.lat, last.lon, p.lat, p.lon) < 20_000 && Date.now() - last.t < 10 * 60e3) return;
    if (!sameItem) { box.replaceChildren(); note.textContent = t('Loading weather …'); }
    sec.hidden = false;
    busy = true;
    try {
      const w = await api(`/api/weather?lat=${p.lat.toFixed(3)}&lon=${p.lon.toFixed(3)}`);
      if (selection.it !== it) return;
      list(box, w);
      note.textContent = layer.id === 'satellites' || (layer.id === 'flights' && !it.ground) ? t('On the ground below') : '';
      last = { it, lat: p.lat, lon: p.lon, t: Date.now() };
    } catch (e) {
      if (selection.it === it) { note.textContent = t('No weather right now ({e})', { e: e.message }); last = { it, lat: p.lat, lon: p.lon, t: Date.now() - 9 * 60e3 }; }
    } finally { busy = false; }
  };
  onSelection(() => { last = null; update(true); });
  setInterval(() => { if (!document.hidden) update(false); }, 5000);
}

export function initWeather() {
  initChip();
  initSection();
}
