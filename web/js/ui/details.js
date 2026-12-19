// Auswahl-Leiste: alles über das ausgewählte Objekt. Ist nichts ausgewählt, stehen dort die Flugzeug-Filter (#idle, gefüllt von finder.js).
import { icon } from '../icons.js';
import { clear, focus, follow, following, onSelection, select, selection } from '../selection.js';
import { h, iconButton, store } from '../util.js';
import { blueprint, facts } from './blueprint.js';
import { createMedia } from './media.js';
import cameras, { nearCameras, nearestCamera, usable } from '../layers/cameras.js';
import { t } from '../i18n.js';

const $ = (id) => document.getElementById(id);
let media = null, mediaKey = null;
let last = null, reopen = null, small = false; // reopen = Kamera, die groß aufgehen soll; small = diese Auswahl hat man selbst verkleinert
export const bigCams = () => store.get('cam.big', true); // Einstellungen → „Kameras groß öffnen“
export function closeBig() { if (!document.body.classList.contains('cam-big')) return false; small = true; return !!media?.shrink(); }

// Zeichnung des Flugzeugmodells, nur neu wenn der Typ wechselt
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

// Zeilen nur anfassen, wenn sich der Text ändert (sonst flackert das Markieren).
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

function paint() {
  const { layer, it } = selection;
  if (it !== last) { last = it; small = false; }
  $('idle').hidden = !!it;
  $('d-scroll').hidden = $('d-tools').hidden = !it;
  $('d-what').textContent = t(it ? 'Selection' : 'Find flights');
  document.body.classList.toggle('has-details', !!it);
  if (!it) { media?.stop(); media = null; mediaKey = null; $('media-slot').replaceChildren(); return; }
  const d = layer.details(it);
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
  const key = d.media ? `${layer.id}/${it.id}/${d.media.id ?? ''}/${d.media.images?.[0]?.url ?? ''}` : null;
  if (key !== mediaKey) {
    media?.stop();
    mediaKey = key;
    media = d.media ? createMedia(withSides(d.media, layer.id === 'cameras' ? it : near.hit?.cam)) : null;
    $('media-slot').replaceChildren(...(media ? [media.el] : []));
    if (media && !small && (reopen === it || (layer.id === 'cameras' && bigCams()))) media.enlarge();
    if (media || reopen !== it) reopen = null; // Windy & Co. holen ihr Bild erst beim Anklicken: so lange merken
  }
}

// Kamera in der Nähe (bis 3 km) für alles, was sich am Boden oder tief bewegt. Nur alle 5 s neu suchen.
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
// Großansicht mit den zwei nächsten Kameras an den Seiten; Klick wählt die Kamera aus und bleibt groß.
function withSides(m, cam) {
  if (!cam || cam.lat == null) return m;
  return { ...m, where: { lat: cam.lat, lon: cam.lon, name: cam.name }, side: async () => {
    const list = nearCameras(cam.lat, cam.lon, 2, cam);
    await Promise.all(list.map(({ cam: c }) => (c.lookup && !c.images.length ? cameras.load(c).catch(() => {}) : null)));
    return list.filter(({ cam: c }) => c.images.length || c.stream || c.video);
  },
  others: () => { const out = []; for (const c of cameras.items.values()) if (cameras.visible(c) && usable(c)) out.push(c); return out; },
  pick: (c) => { reopen = c; select(cameras, c); },
  closed: () => { small = true; } };
}
export const nearestShown = () => near.hit; // für Tests und die KI

function section(id) { // auf- und zuklappbar, merkt sich den Zustand
  const sec = $(id), btn = sec.querySelector('.sec-head'), body = sec.querySelector('.sec-body');
  const set = (open) => { body.hidden = !open; btn.setAttribute('aria-expanded', open); store.set(`sec.${id}`, open); };
  btn.prepend(icon(btn.dataset.icon));
  btn.append(h('span', { class: 'caret' }, icon('chevron-right', 14)));
  btn.addEventListener('click', () => set(body.hidden));
  set(store.get(`sec.${id}`, true));
}

export function initDetails() {
  $('d-tools').append(iconButton('crosshair', t('Fly there'), () => { closeBig(); focus(); }), iconButton('x', t('Close selection'), clear));
  $('d-link').prepend(icon('external-link'));
  $('btn-follow').prepend(icon('locate-fixed'));
  $('btn-follow').addEventListener('click', () => follow(!following()));
  section('sec-media');
  section('sec-plan');
  section('sec-props');
  section('sec-weather');
  onSelection(paint);
  paint();
  addEventListener('ophan:again', () => { small = false; if (selection.layer?.id === 'cameras' && bigCams()) media?.enlarge(); }); // dieselbe Kamera nochmal angeklickt
  setInterval(() => { if (selection.it && !document.hidden) paint(); }, 1000);
}
