import { getView } from '../globe.js';
import { icon } from '../icons.js';
import cameras, { nearCameras } from '../layers/cameras.js';
import { layers } from '../layers/index.js';
import launches from '../layers/launches.js';
import severe from '../layers/severe.js';
import { onSelection, select, selection } from '../selection.js';
import { fmt, h } from '../util.js';
import { soon } from '../when.js';
import { t } from '../i18n.js';
import { favorites, findFavorite, openFavorite, removeFavorite } from '../favorites.js';
import { centreWeather, describe, compass } from './weather.js';

const C = window.Cesium;
const FAR = 7_000_000, CLOSE = 400_000;
const RANK = ['Extreme', 'Severe', 'Moderate', 'Minor'];
const $ = (id) => document.getElementById(id);

function place(it) {
  if (it.lat != null) return [it.lat2 ?? it.lat, it.lon2 ?? it.lon];
  const c = it.seen && it.pos && C.Cartesian3.magnitude(it.pos) > 1 ? C.Cartographic.fromCartesian(it.pos) : null;
  return c ? [C.Math.toDegrees(c.latitude), C.Math.toDegrees(c.longitude)] : null;
}
export function inView(layer, v) {
  if (!v) return layer.shown();
  let n = 0;
  for (const it of layer.items.values()) {
    if (!layer.visible(it)) continue;
    const p = place(it);
    if (p && v.has(p[0], p[1])) n++;
  }
  return n;
}
function warnings(v) {
  if (!severe.on) return [];
  const out = [];
  for (const it of severe.items.values()) if (severe.visible(it) && (!v || v.has(it.lat, it.lon))) out.push(it);
  const rank = (it) => { const i = RANK.indexOf(it.sev); return i < 0 ? RANK.length : i; };
  return out.sort((a, b) => rank(a) - rank(b)).slice(0, 4);
}

const line = (name, text, extra) => h('div', { class: 'ov-row' }, icon(name, 16), h('span', { class: 'name' }, text), h('span', { class: 'count' }, extra ?? ''));
const pick = (name, text, extra, onclick, sub) => h('button', { type: 'button', class: 'ov-row', title: [text, sub].filter(Boolean).join(' · '), onclick }, icon(name, 16), h('span', { class: 'name' }, text, sub ? h('span', { class: 'sub' }, sub) : ''), h('span', { class: 'count' }, extra ?? ''));
const part = (title, rows) => rows.length ? h('section', { class: 'ov-part' }, h('h3', {}, title), ...rows) : '';
function favRow(f) {
  const { layer, it } = findFavorite(f), here = !!(layer && it);
  const status = here && layer.id === 'cameras' ? t(it.stream || it.video ? 'Live' : 'Image') : '';
  return h('div', { class: 'ov-fav' + (here ? '' : ' gone') },
    pick(f.icon || layer?.icon || 'star', f.name, status, () => openFavorite(f), here ? layer.name : t('Not on the map right now')),
    h('button', { type: 'button', class: 'icon-btn ov-unfav', title: t('Remove from favorites'), 'aria-label': t('Remove from favorites'), onclick: () => { removeFavorite(f); key = ''; paint(); } }, icon('x', 14)));
}
const metres = (m) => (m < 1000 ? `${fmt(m)} m` : `${fmt(m / 1000, m < 10_000 ? 1 : 0)} km`);

let key = '';
function paint() {
  const box = $('overview');
  if (document.hidden || selection.it || box.hidden || $('idle').hidden) return;
  const view = getView(), world = view.dist > FAR || !Number.isFinite(view.radius), v = world ? null : view;
  const counts = layers.map((l) => [l, l.on ? inView(l, v) : null]);
  const alerts = warnings(v), near = !world && cameras.on && view.dist < CLOSE ? nearCameras(view.lat, view.lon, 4) : [];
  const w = world ? null : centreWeather(view);
  const favs = favorites(), rockets = world && launches.on ? launches.next(2).map((it) => [it, soon(it.at, it.exact)]) : [];
  const now = JSON.stringify([favs.map((f) => [f.layer, f.id, f.name, !!findFavorite(f).it]), world, counts.map(([, n]) => n), alerts.map((a) => a.id), near.map((c) => [c.cam.id, metres(c.m)]), rockets.map(([it, when]) => [it.id, it.at, when]), w && [w.temp, w.code, w.wind, w.day]]);
  if (now === key) return;
  const focused = box.contains(document.activeElement);
  if (focused && box.matches(':active')) return;
  key = now;
  box.replaceChildren(
    part(t('Favorites'), favs.map(favRow)),
    part(t(world ? 'Whole Earth' : 'This view'), counts.map(([l, n]) => line(l.icon, l.name, n == null ? t('Off') : (l.id === 'trains' && world) || !l.count ? '–' : fmt(n)))),
    part(t('Weather at the map centre'), w ? [line(describe(w).icon, `${fmt(w.temp)} °C · ${describe(w).text}`, `${fmt(w.wind)} km/h ${compass(w.windDir)}`)] : []),
    part(t(world ? 'Strongest alerts worldwide' : 'Alerts here'), alerts.map((a) => pick(severe.icon, a.title, t(a.sev), () => select(severe, a), a.area))),
    part(t('Next rocket launches'), rockets.map(([it, when]) => pick(launches.icon, it.rocket, when, () => select(launches, it), it.mission ?? it.site))),
    part(t('Cameras nearby'), near.map(({ cam, m }) => pick(cameras.icon, cam.name, metres(m), () => select(cameras, cam)))),
  );
}

export function initOverview() {
  paint();
  setInterval(paint, 1000);
  onSelection(() => setTimeout(paint));
  addEventListener('ophan:favorites', () => { key = ''; paint(); });
}
