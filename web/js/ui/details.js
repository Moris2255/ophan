import { setFold } from './bars.js';
import { icon } from '../icons.js';
import { clear, focus, follow, following, onSelection, select, selection } from '../selection.js';
import { h, iconButton, store } from '../util.js';
import { blueprint, facts } from './blueprint.js';
import { createMedia } from './media.js';
import cameras, { nearestCamera, sideCameras, usable } from '../layers/cameras.js';
import { t } from '../i18n.js';
import { isFavorite, toggleFavorite } from '../favorites.js';

const $ = (id) => document.getElementById(id);
let media = null, mediaKey = null;
let finding = false;
let last = null, reopen = null, small = false;
export const bigCams = () => store.get('cam.big', true);
export function closeBig() { if (!document.body.classList.contains('cam-big')) return false; small = true; return !!media?.shrink(); }

let plan = '';
async function drawPlan(type) {
  if (type === plan) return;
  plan = type;
  $('sec-plan').hidden = true;
  const el = type && await blueprint(type).catch(() => null);
  if (type !== plan || !el) return;
  $('plan-slot').replaceChildren(el);
  $('sec-plan').hidden = false;
}

function fill(box, rows) {
  const list = rows.filter((r) => r && r[1]);
  const key = list.map((r) => r[0]).join('|');
  if (box.dataset.key !== key) {
    box.dataset.key = key;
    box.replaceChildren(...list.flatMap(([k]) => [h('dt', {}, k), h('dd', {})]));
  }
  const dd = box.querySelectorAll('dd');
  list.forEach(([, v], i) => { if (dd[i].textContent !== v) dd[i].textContent = v; });
  return list.length;
}

let broken = null;
function detailsOf(layer, it) {
  try { return layer.details(it); } catch (err) {
    if (broken !== it) console.error(`Details ${layer.id}:`, err);
    broken = it;
    let title = String(it.name ?? it.id);
    try { title = layer.label(it) || title; } catch {}
    return { title, subtitle: layer.name, head: [], rows: [] };
  }
}

function paint() {
  const { layer, it } = selection;
  const fresh = it !== last;
  if (fresh) { last = it; small = false; }
  $('idle').hidden = !!it;
  $('finder').hidden = !finding;
  $('d-empty').hidden = finding;
  $('overview').hidden = finding;
  $('d-scroll').hidden = !it;
  if (fresh) $('d-scroll').scrollTop = 0;
  $('d-tools').hidden = !it && !finding;
  $('d-fly').hidden = !it;
  $('d-star').hidden = !it;
  const fav = isFavorite(layer, it), favLabel = t(fav ? 'Remove from favorites' : 'Add to favorites');
  $('d-star').setAttribute('aria-pressed', String(fav));
  if ($('d-star').title !== favLabel) { $('d-star').title = favLabel; $('d-star').setAttribute('aria-label', favLabel); }
  $('d-what').textContent = t(!it && finding ? 'Find flights' : 'Selection');
  document.body.classList.toggle('has-details', !!it);
  if (!it) { media?.stop(); media = null; mediaKey = null; $('media-slot').replaceChildren(); return; }
  const d = detailsOf(layer, it);
  if (!d.media) nearby(layer, it, d);
  $('d-title').textContent = d.title;
  $('d-sub').textContent = d.subtitle ?? '';
  if ($('d-icon').dataset.icon !== layer.icon) { $('d-icon').dataset.icon = layer.icon; $('d-icon').replaceChildren(icon(layer.icon, 28)); }
  fill($('d-head'), d.head);
  $('sec-props').hidden = !fill($('d-rows'), d.plan ? [...d.rows, ...facts(d.plan)] : d.rows);
  drawPlan(d.plan ?? '');
  $('btn-follow').setAttribute('aria-pressed', following());
  $('btn-follow').hidden = !layer.moves;
  $('d-link').hidden = !/^https:\/\//.test(d.link ?? '');
  if (!$('d-link').hidden) $('d-link').href = d.link;
  $('sec-media').hidden = !d.media;
  $('media-title').textContent = d.mediaTitle ?? t('Image');
  const key = d.media ? `${layer.id}/${it.id}/${d.media.id ?? ''}/${d.media.lookup ? !!d.media.images?.length : d.media.images?.[0]?.url ?? ''}` : null;
  if (key !== mediaKey) {
    media?.stop();
    mediaKey = key;
    media = d.media ? createMedia(withSides(d.media, layer.id === 'cameras' ? it : d.media.analyse ? near.hit?.cam : null)) : null;
    $('media-slot').replaceChildren(...(media ? [media.el] : []));
    if (media && !small && (reopen === it || (layer.id === 'cameras' && bigCams()))) media.enlarge();
    if (media || reopen !== it) reopen = null;
  }
}

let near = { key: '', at: 0, hit: null };
function nearby(layer, it, d) {
  const low = layer.id === 'flights' ? it.ground || it.alt < 1500 : ['trains', 'ships'].includes(layer.id);
  if (!low || !cameras.on) return;
  const key = `${layer.id}/${it.id}`, now = Date.now();
  if (near.key !== key || now - near.at > 5000) {
    const lat = it.lat2 ?? it.lat, lon = it.lon2 ?? it.lon;
    near = { key, at: now, hit: lat != null ? nearestCamera(lat, lon, 3) : null };
    const c = near.hit?.cam;
    if (c?.lookup && !c.images.length && !c.looking) { c.looking = true; cameras.load(c).catch(() => {}).finally(() => { c.looking = false; }); }
  }
  const h = near.hit;
  if (!h || !(h.cam.images.length || h.cam.stream || h.cam.video)) return;
  d.media = { ...h.cam, analyse: true };
  d.mediaTitle = t('Nearest camera: {name} ({m} m)', { name: h.cam.name, m: h.m });
}
function withSides(m, cam) {
  if (!cam || cam.lat == null) return m;
  return { ...m, where: { lat: cam.lat, lon: cam.lon, name: cam.name }, side: async () => {
    const list = sideCameras(cam);
    await Promise.all(list.filter(Boolean).map(({ cam: c }) => (c.lookup && !c.images.length ? cameras.load(c).catch(() => {}) : null)));
    return list.map((x) => (x && (x.cam.images.length || x.cam.stream || x.cam.video) ? x : null));
  },
  others: () => { const out = []; for (const c of cameras.items.values()) if (cameras.visible(c) && usable(c)) out.push(c); return out; },
  pick: (c) => { reopen = c; select(cameras, c); },
  closed: () => { small = true; } };
}
export const nearestShown = () => near.hit;

function section(id) {
  const sec = $(id), btn = sec.querySelector('.sec-head'), body = sec.querySelector('.sec-body');
  const set = (open) => { body.hidden = !open; btn.setAttribute('aria-expanded', open); store.set(`sec.${id}`, open); };
  btn.prepend(icon(btn.dataset.icon));
  btn.append(h('span', { class: 'caret' }, icon('chevron-right', 14)));
  btn.addEventListener('click', () => set(body.hidden));
  set(store.get(`sec.${id}`, true));
}

export function initDetails() {
  const fly = iconButton('crosshair', t('Fly there'), () => { closeBig(); focus(); });
  fly.id = 'd-fly';
  const star = iconButton('star', t('Add to favorites'), () => { if (selection.it) { toggleFavorite(selection.layer, selection.it); paint(); } });
  star.id = 'd-star';
  $('d-tools').append(star, fly, iconButton('x', t('Close'), () => { if (selection.it) clear(); else { finding = false; paint(); } }));
  addEventListener('ophan:find', () => { finding = true; clear(); setFold('details', false); paint(); });
  $('d-link').prepend(icon('external-link'));
  $('btn-follow').prepend(icon('locate-fixed'));
  $('btn-explain').prepend(icon('sparkles'));
  $('btn-explain').addEventListener('click', () => dispatchEvent(new Event('ophan:explain')));
  $('btn-follow').addEventListener('click', () => follow(!following()));
  section('sec-path');
  section('sec-media');
  section('sec-plan');
  section('sec-props');
  section('sec-weather');
  onSelection(paint);
  paint();
  addEventListener('ophan:again', () => { small = false; if (selection.layer?.id === 'cameras' && bigCams()) media?.enlarge(); });
  setInterval(() => { if (selection.it && !document.hidden) paint(); }, 1000);
}
