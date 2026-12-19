// Meldungen: Flugzeuge mit Notfall-Code, starke Erdbeben, Wirbelstürme, Fluten, Vulkane, Waldbrände.
// Glocke oben rechts mit Zahl, Klick zeigt die Liste. Neue Meldungen erscheinen kurz unten rechts.
// Daten: /api/alerts (server/sources/alerts.js), jede Minute neu.
import { viewer } from '../globe.js';
import { flyTo } from '../control.js';
import { icon } from '../icons.js';
import { layers } from '../layers/index.js';
import { onSelection, select, selection } from '../selection.js';
import { ago, api, fmt, h, store } from '../util.js';
import { t } from '../i18n.js';

const C = window.Cesium;
const $ = (id) => document.getElementById(id);
const levelColor = (level) => getComputedStyle(document.documentElement).getPropertyValue({ red: '--bad', orange: '--warn', yellow: '--note', watch: '--accent' }[level]).trim();
const ICON = { mod: 'sparkles', watch: 'eye', squawk: 'plane', quake: 'activity', storm: 'tornado', flood: 'waves', volcano: 'mountain', wildfire: 'flame' };
const KIND = { storm: 'Tropical storm', flood: 'Flood', volcano: 'Volcano', wildfire: 'Wildfire' };
const RECENT = 3 * 3600e3; // nur so frische Meldungen ploppen auf
let recheck = () => {};
export const refreshAlerts = () => recheck(); // z. B. nach einer neuen Wache

// Benachrichtigungen aus Mods (ophan.notify): in die Glocke, als Meldung unten rechts und als Windows-Benachrichtigung.
// Gleicher key höchstens alle 30 Minuten, damit eine Wache nicht jede Minute klingelt.
let local = store.get('alerts.local', []).filter((a) => Date.now() - a.t < 6 * 3600e3);
const lastKey = new Map();
export function pushAlert({ key, title, text = '', lat, lon, link, by = '' }) {
  key = String(key ?? `${title}|${text}`);
  if (Date.now() - (lastKey.get(key) ?? 0) < 30 * 60e3) return false;
  lastKey.set(key, Date.now());
  const a = { id: `m-${key}-${Date.now()}`, kind: 'mod', level: 'watch', t: Date.now(), title: String(title).slice(0, 120), text: String(text).slice(0, 300), by: String(by).slice(0, 60),
    lat: Number.isFinite(+lat) && lat !== null ? +lat : undefined, lon: Number.isFinite(+lon) && lon !== null ? +lon : undefined, link: /^https:\/\//.test(link ?? '') ? link : undefined };
  local = [a, ...local].slice(0, 50);
  store.set('alerts.local', local);
  try { // Windows-Benachrichtigung, Klick holt Ophan nach vorn
    const n = new Notification(a.title, { body: [a.text, a.by].filter(Boolean).join('\n') });
    n.onclick = () => { window.focus(); open(a); };
  } catch { /* geht nicht überall */ }
  recheck();
  return true;
}

export function describe(a) {
  if (a.kind === 'mod') return { title: a.title, line: a.text, more: a.by };
  if (a.kind === 'watch') { // Treffer einer eigenen Wache (server/watch.js)
    const inner = a.event ? describe({ ...a, kind: a.event }) : { title: a.title, more: [a.type, a.circling && t('circling'), a.alt ? `${fmt(a.alt)} m` : t('On the ground')].filter(Boolean).join(' · ') };
    return { title: t('Watch: {name}', { name: a.watch }), line: inner.title + (inner.line ? ` · ${inner.line}` : ''), more: inner.more };
  }
  if (a.kind === 'squawk') return {
    title: a.title,
    line: t('Squawk {code}: {meaning}', { code: a.code, meaning: t(a.meaning) }),
    more: [a.type, a.alt ? `${fmt(a.alt)} m` : t('On the ground')].filter(Boolean).join(' · '),
  };
  if (a.kind === 'quake') return {
    title: t('Earthquake M {mag}', { mag: fmt(a.mag, 1) }),
    line: a.place,
    more: [t('Depth {d} km', { d: fmt(a.depth) }), a.tsunami && t('Tsunami possible')].filter(Boolean).join(' · '),
  };
  return { title: a.name || t(KIND[a.kind]), line: [t(KIND[a.kind]), a.country].filter(Boolean).join(' · '), more: t(a.level === 'red' ? 'Red alert (GDACS)' : 'Orange alert (GDACS)') };
}

// ---------- Punkt auf der Karte ----------
let pin = null;
function showPin(a) {
  const color = C.Color.fromCssColorString(levelColor(a.level));
  pin ??= viewer.entities.add({
    point: { pixelSize: new C.CallbackProperty(() => 10 + 6 * Math.abs(Math.sin(performance.now() / 300)), false), outlineWidth: 2, outlineColor: C.Color.WHITE, disableDepthTestDistance: Number.POSITIVE_INFINITY },
    label: { font: '600 13px "Noto Sans Variable", sans-serif', style: C.LabelStyle.FILL_AND_OUTLINE, outlineWidth: 4, outlineColor: C.Color.BLACK, pixelOffset: new C.Cartesian2(0, -24), disableDepthTestDistance: Number.POSITIVE_INFINITY },
  });
  pin.position = C.Cartesian3.fromDegrees(a.lon, a.lat);
  pin.point.color = color;
  pin.label.text = describe(a).title;
  pin.show = true;
}

export async function open(a) {
  if (a.lat == null || a.lon == null) return;
  if (a.kind === 'squawk' || a.ref?.layer === 'flights') {
    pin && (pin.show = false);
    flyTo(a.lat, a.lon, 250_000);
    const flights = layers.find((l) => l.id === 'flights');
    for (let i = 0; i < 40; i++) { // das Flugzeug kommt erst mit dem nächsten Nah-Abruf
      const it = flights?.on && flights.items.get(a.ref.id);
      if (it) return select(flights, it);
      await new Promise((r) => setTimeout(r, 300));
    }
    showPin(a);
    return;
  }
  showPin(a);
  flyTo(a.lat, a.lon, a.kind === 'quake' || a.event === 'quake' ? 600_000 : 1_500_000);
}

function row(a, onclick) {
  const d = describe(a);
  return h('div', { class: `alert-row lvl-${a.level}`, role: 'button', tabindex: 0, onclick, onkeydown: (e) => e.key === 'Enter' && onclick() },
    h('span', { class: 'alert-icon' }, icon(ICON[a.kind], 16)),
    h('div', { class: 'alert-text' },
      h('div', { class: 'alert-title' }, h('strong', {}, d.title), h('span', { class: 'muted' }, ago(a.t))),
      h('div', {}, d.line), d.more && h('div', { class: 'muted' }, d.more)),
    a.link && h('a', { class: 'icon-btn', href: a.link, target: '_blank', rel: 'noopener', title: t('More information'), onclick: (e) => e.stopPropagation() }, icon('external-link', 14)));
}

export function initAlerts() {
  const badge = h('span', { class: 'alert-badge', hidden: true });
  const bell = h('button', { id: 'alerts', class: 'icon-btn alerts-btn', type: 'button', title: t('Alerts'), 'aria-label': t('Alerts'), 'aria-haspopup': 'dialog' }, icon('bell', 18), badge);
  const pop = h('div', { id: 'alerts-pop', role: 'dialog', hidden: true });
  const toasts = h('div', { id: 'toasts', 'aria-live': 'polite' });
  ($('weather') ?? $('clock')).before(bell);
  document.body.append(pop, toasts);
  let list = [], error = '';
  const seen = new Set(store.get('alerts.seen', []));
  const popups = () => store.get('alerts.popups', true);
  // „Alle löschen“ merkt sich die IDs, gelöschte Meldungen kommen nicht wieder (auch nicht nach Neustart)
  const cleared = new Set(store.get('alerts.cleared', []));
  const clearAll = () => {
    for (const a of list) cleared.add(a.id);
    store.set('alerts.cleared', [...cleared].slice(-600));
    list = []; toasts.replaceChildren(); paintBadge(); paint(); paintIdle();
  };

  // Dieselbe Liste in der Auswahl-Leiste, solange nichts angeklickt ist (details.js)
  const paintIdle = () => {
    if (selection.it) return;
    $('idle-list').replaceChildren(...(list.length ? list.slice(0, 30).map((a) => row(a, () => open(a)))
      : [h('div', { class: 'empty' }, error ? t('No alerts right now ({e})', { e: error }) : t('Nothing happening right now'))]));
  };
  onSelection(paintIdle);
  const paint = () => {
    const mute = h('button', { class: 'chip', type: 'button', 'aria-pressed': String(popups()), title: t('Show new alerts as pop-ups'), onclick: (e) => { e.stopPropagation(); store.set('alerts.popups', !popups()); paint(); } },
      icon(popups() ? 'bell' : 'bell-off', 14), t('Pop-ups'));
    pop.replaceChildren(
      h('div', { class: 'ap-head' }, h('strong', {}, t('Alerts')), h('div', { class: 'ap-tools' },
        list.length > 0 && h('button', { class: 'chip', type: 'button', onclick: (e) => { e.stopPropagation(); clearAll(); } }, icon('trash-2', 14), t('Clear all')), mute)),
      ...(list.length ? list.map((a) => row(a, () => { pop.hidden = true; open(a); }))
        : [h('div', { class: 'empty' }, error ? t('No alerts right now ({e})', { e: error }) : t('Nothing happening right now'))]),
    );
  };
  bell.addEventListener('click', (e) => {
    e.stopPropagation();
    pop.hidden = !pop.hidden;
    bell.setAttribute('aria-expanded', String(!pop.hidden));
    if (!pop.hidden) { paint(); check(); const r = bell.getBoundingClientRect(); pop.style.top = `${r.bottom + 6}px`; pop.style.right = `${Math.max(8, innerWidth - r.right - 120)}px`; }
  });
  document.addEventListener('click', (e) => { if (!pop.hidden && !pop.contains(e.target)) pop.hidden = true; });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') pop.hidden = true; });

  const toast = (a, more = 0) => {
    const el = row(a, () => { el.remove(); open(a); });
    el.classList.add('toast');
    el.append(h('button', { class: 'icon-btn', type: 'button', title: t('Close'), onclick: (e) => { e.stopPropagation(); el.remove(); } }, icon('x', 14)));
    if (more) el.querySelector('.alert-text').append(h('div', { class: 'muted' }, t('+{n} more under the bell', { n: more })));
    toasts.append(el);
    setTimeout(() => el.remove(), 12_000);
  };

  const paintBadge = () => {
    const top = list.some((a) => a.level === 'red') ? 'red' : list.some((a) => a.level === 'orange') ? 'orange' : 'yellow';
    badge.textContent = list.length > 99 ? '99+' : String(list.length);
    badge.hidden = !list.length;
    badge.className = `alert-badge lvl-${top}`;
    bell.title = list.length ? t('{n} alerts', { n: list.length }) : t('Alerts');
  };
  const check = async () => {
    try { ({ list } = await api('/api/alerts')); error = ''; } catch (e) { error = e.message; paintIdle(); return; }
    list = [...local.filter((a) => Date.now() - a.t < 6 * 3600e3), ...list].filter((a) => !cleared.has(a.id)).sort((x, y) => y.t - x.t);
    const fresh = list.filter((a) => !seen.has(a.id));
    for (const a of fresh) seen.add(a.id);
    store.set('alerts.seen', [...seen].slice(-400));
    const show = fresh.filter((a) => Date.now() - a.t < RECENT);
    if (popups() && show.length) { show.slice(0, 3).forEach((a, i) => toast(a, i === 2 ? show.length - 3 : 0)); }
    paintBadge(); paintIdle();
    if (!pop.hidden) paint();
  };
  recheck = check;
  check();
  setInterval(() => { if (!document.hidden) check(); }, 60_000);
}
