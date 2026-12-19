// LIVE-NACHRICHTEN: kleines Fenster über der Karte mit dem offiziellen YouTube-Player (server/sources/news.js).
// Oben der Player, darunter Suche (Thema, Sprache) und die Treffer: laufende Live-Streams (mit YouTube-Schlüssel),
// passende neue Berichte der Sender und die Senderliste (spielt deren Live-Stream, wenn gerade einer läuft).
import { icon } from '../icons.js';
import { ago, api, h, iconButton, store } from '../util.js';
import { t } from '../i18n.js';

const LANGS = [['', t('All languages')], ['en', 'English'], ['de', 'Deutsch'], ['fr', 'Français'], ['es', 'Español'], ['ar', 'العربية'], ['ja', '日本語']];
let panel = null, ui = null, now = null;
export const newsState = () => ({ open: !!panel && !panel.hidden, playing: now }); // für Tests und die KI

export const embedUrl = (item) => (item.video
  ? `https://www.youtube.com/embed/${encodeURIComponent(item.video)}?autoplay=1&mute=1&rel=0`
  : `https://www.youtube.com/embed/live_stream?channel=${encodeURIComponent(item.channelId ?? item.id)}&autoplay=1&mute=1`);

export async function searchNews(q = '', lang = '') {
  return api(`/api/news?q=${encodeURIComponent(q)}&lang=${encodeURIComponent(lang)}`);
}

function build() {
  const frame = h('div', { class: 'news-player' }, h('div', { class: 'empty' }, t('Pick a channel or search a topic')));
  const title = h('span', { class: 'news-title' }, t('Live news'));
  const q = h('input', { class: 'f-input', type: 'search', placeholder: t('Topic, e.g. tornado Oklahoma'), 'aria-label': t('Topic') });
  const lang = h('select', { class: 'f-pick', 'aria-label': t('Language') }, ...LANGS.map(([v, n]) => h('option', { value: v }, n)));
  lang.value = store.get('news.lang', '');
  const list = h('div', { class: 'news-list' });
  const run = async () => {
    store.set('news.lang', lang.value);
    list.replaceChildren(h('div', { class: 'muted' }, t('loading …')));
    try { show(await searchNews(q.value.trim(), lang.value), list, !!q.value.trim()); } catch (err) { list.replaceChildren(h('div', { class: 'error' }, err.message)); }
  };
  q.addEventListener('keydown', (e) => { if (e.key === 'Enter') run(); });
  lang.addEventListener('change', run);
  const close = iconButton('x', t('Close'), () => { panel.hidden = true; frame.replaceChildren(); now = null; });
  // Manche Sender erlauben das Abspielen nur auf YouTube selbst: dann hilft dieser Knopf
  const ext = h('a', { class: 'icon-btn', target: '_blank', rel: 'noopener', title: t('Open on YouTube'), 'aria-label': t('Open on YouTube'), hidden: true }, icon('external-link', 14));
  panel = h('section', { id: 'news', class: 'news', hidden: true },
    h('div', { class: 'news-head' }, icon('video', 16), title, ext, close),
    frame, h('div', { class: 'f-line news-search' }, q, lang, iconButton('search', t('Search'), run)), list);
  ui = { frame, title, q, lang, list, run, ext };
  (document.getElementById('tools')?.parentElement ?? document.body).append(panel); // gleicher Rahmen wie die Kartenknöpfe
}

function row(item, sub) {
  return h('button', { class: 'news-item', type: 'button', onclick: () => play(item) },
    h('span', { class: 'news-what' }, item.live ? h('span', { class: 'news-live' }, 'LIVE') : null, item.title ?? item.name),
    h('span', { class: 'muted' }, sub));
}
function show(d, list, searched) {
  const parts = [];
  if (d.live?.length) parts.push(h('div', { class: 'set-label' }, t('Live now')), ...d.live.map((v) => row(v, v.channel)));
  else if (searched && !d.hasKey) parts.push(h('div', { class: 'muted news-hint' }, t('Live search on any topic needs a free YouTube key (Settings → Sources).')));
  if (d.liveError) parts.push(h('div', { class: 'error' }, d.liveError));
  if (d.videos.length) parts.push(h('div', { class: 'set-label' }, t('Latest reports')), ...d.videos.map((v) => row(v, `${v.channel} · ${ago(v.t)}`)));
  else if (searched) parts.push(h('div', { class: 'muted' }, t('No recent report with these words.')));
  parts.push(h('div', { class: 'set-label' }, t('Channels (live stream if one is running)')), ...d.channels.map((c) => row({ ...c, channelId: c.id }, `${c.region} · ${c.lang}`)));
  list.replaceChildren(...parts);
}

export function play(item) {
  if (!panel) build();
  panel.hidden = false;
  now = { title: item.title ?? item.name, channel: item.channel ?? item.name, url: embedUrl(item) };
  ui.title.textContent = now.title;
  ui.ext.href = item.video ? `https://www.youtube.com/watch?v=${encodeURIComponent(item.video)}` : `https://www.youtube.com/channel/${encodeURIComponent(item.channelId ?? item.id)}/live`;
  ui.ext.hidden = false;
  ui.frame.replaceChildren(h('iframe', {
    src: now.url, title: now.title, allow: 'autoplay; encrypted-media; picture-in-picture; fullscreen', allowfullscreen: true,
    referrerpolicy: 'strict-origin-when-cross-origin',
  }));
  return now;
}

export function openNews({ q = '', lang } = {}) {
  if (!panel) build();
  panel.hidden = false;
  ui.q.value = q;
  if (lang != null) ui.lang.value = lang;
  ui.run();
}
export const toggleNews = () => { if (panel && !panel.hidden) { panel.hidden = true; ui.frame.replaceChildren(); now = null; } else openNews(); };
