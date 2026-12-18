// Rechte Leiste: alles über das ausgewählte Objekt.
import { icon } from '../icons.js';
import { clear, focus, follow, following, onSelection, selection } from '../selection.js';
import { h, iconButton, store } from '../util.js';
import { createMedia } from './media.js';
import { t } from '../i18n.js';

const $ = (id) => document.getElementById(id);
let media = null, mediaKey = null;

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
  $('details').hidden = !it;
  document.body.classList.toggle('has-details', !!it);
  if (!it) { media?.stop(); media = null; mediaKey = null; $('media-slot').replaceChildren(); return; }
  const d = layer.details(it);
  $('d-title').textContent = d.title;
  $('d-sub').textContent = d.subtitle ?? '';
  if ($('d-icon').dataset.icon !== layer.icon) { $('d-icon').dataset.icon = layer.icon; $('d-icon').replaceChildren(icon(layer.icon, 28)); }
  fill($('d-head'), d.head);
  $('sec-props').hidden = !fill($('d-rows'), d.rows);
  $('btn-follow').setAttribute('aria-pressed', following());
  $('btn-follow').hidden = !layer.moves;
  $('d-link').hidden = !/^https:\/\//.test(d.link ?? '');
  if (!$('d-link').hidden) $('d-link').href = d.link;
  $('sec-media').hidden = !d.media;
  $('media-title').textContent = d.mediaTitle ?? t('Image');
  const key = d.media ? `${layer.id}/${it.id}/${d.media.images?.[0]?.url ?? ''}` : null;
  if (key !== mediaKey) {
    media?.stop();
    mediaKey = key;
    media = d.media ? createMedia(d.media) : null;
    $('media-slot').replaceChildren(...(media ? [media.el] : []));
  }
}

function section(id) { // auf- und zuklappbar, merkt sich den Zustand
  const sec = $(id), btn = sec.querySelector('.sec-head'), body = sec.querySelector('.sec-body');
  const set = (open) => { body.hidden = !open; btn.setAttribute('aria-expanded', open); store.set(`sec.${id}`, open); };
  btn.prepend(icon(btn.dataset.icon));
  btn.append(h('span', { class: 'caret' }, icon('chevron-right', 14)));
  btn.addEventListener('click', () => set(body.hidden));
  set(store.get(`sec.${id}`, true));
}

export function initDetails() {
  $('d-tools').append(iconButton('crosshair', t('Fly there'), focus), iconButton('x', t('Close selection'), clear));
  $('d-link').prepend(icon('external-link'));
  $('btn-follow').prepend(icon('locate-fixed'));
  $('btn-follow').addEventListener('click', () => follow(!following()));
  section('sec-media');
  section('sec-props');
  section('sec-weather');
  onSelection(paint);
  setInterval(() => { if (selection.it && !document.hidden) paint(); }, 1000);
}
