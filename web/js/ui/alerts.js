import { CONFIG } from '../config.js';
import { relief, render, viewer } from '../globe.js';
import { flyTo } from '../control.js';
import { icon } from '../icons.js';
import { layers } from '../layers/index.js';
import { clear, onSelection, select, selection } from '../selection.js';
import { ago, api, fmt, h, store } from '../util.js';
import { t } from '../i18n.js';
import { whereText } from '../layers/events.js';

const C = window.Cesium;
const $ = (id) => document.getElementById(id);
const levelColor = (level) => getComputedStyle(document.documentElement).getPropertyValue({ red: '--bad', orange: '--warn', yellow: '--note', watch: '--accent' }[level]).trim();
const ICON = { mod: 'sparkles', watch: 'eye', squawk: 'plane', quake: 'activity', storm: 'tornado', flood: 'waves', volcano: 'mountain', wildfire: 'flame', strike: 'shield-alert' };
const KIND = { storm: 'Tropical storm', flood: 'Flood', volcano: 'Volcano', wildfire: 'Wildfire' };
const RECENT = 3 * 3600e3;
let recheck = () => {};
export const refreshAlerts = () => recheck();
export const strikesOn = () => store.get('alerts.strikes', true);
export const alertsPath = () => `/api/alerts${strikesOn() ? '' : '?strikes=0'}`;
export function setStrikes(v) { store.set('alerts.strikes', v); recheck(); }

let local = store.get('alerts.local', []).filter((a) => Date.now() - a.t < 6 * 3600e3);
const lastKey = new Map();
export function pushAlert({ key, again = 30, title, text = '', lat, lon, link, by = '' }) {
  const now = Date.now();
  key = String(key ?? `${title}|${text}`);
  if (now - (lastKey.get(key) ?? 0) < again * 60e3) return false;
  lastKey.set(key, Date.now());
  const a = { id: `m-${key}-${Date.now()}`, kind: 'mod', level: 'watch', t: Date.now(), title: String(title).slice(0, 120), text: String(text).slice(0, 300), by: String(by).slice(0, 60),
    lat: Number.isFinite(+lat) && lat !== null ? +lat : undefined, lon: Number.isFinite(+lon) && lon !== null ? +lon : undefined, link: /^https:\/\//.test(link ?? '') ? link : undefined };
  local = [a, ...local].slice(0, 50);
  store.set('alerts.local', local);
  try {
    const n = new Notification(a.title, { body: [a.text, a.by].filter(Boolean).join('\n') });
    n.onclick = () => { window.focus(); open(a); };
  } catch {}
  recheck();
  return true;
}

export function describe(a) {
  if (a.kind === 'mod') return { title: a.title, line: a.text, more: a.by };
  if (a.kind === 'watch') {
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
  if (a.kind === 'strike') return { title: t('Strike reported: {place}', { place: whereText(a) }), line: a.head, more: t('Reported by {names}', { names: a.by.slice(0, 3).join(', ') + (a.by.length > 3 ? ` +${a.by.length - 3}` : '') }) };
  return { title: a.name || t(KIND[a.kind]), line: [t(KIND[a.kind]), a.country].filter(Boolean).join(' · '), more: t(a.level === 'red' ? 'Red alert (GDACS)' : 'Orange alert (GDACS)') };
}

let pin = null;
function showPin(a) {
  const color = C.Color.fromCssColorString(levelColor(a.level));
  pin ??= viewer.entities.add({
    point: { pixelSize: new C.CallbackProperty(() => 10 + 6 * Math.abs(Math.sin(performance.now() / 300)), false), outlineWidth: 2, outlineColor: C.Color.WHITE, disableDepthTestDistance: CONFIG.inFront },
    label: { font: '600 13px "Noto Sans Variable", sans-serif', style: C.LabelStyle.FILL_AND_OUTLINE, outlineWidth: 4, outlineColor: C.Color.BLACK, pixelOffset: new C.Cartesian2(0, -24), disableDepthTestDistance: CONFIG.inFront },
  });
  pin.position = C.Cartesian3.fromDegrees(a.lon, a.lat);
  pin.point.heightReference = pin.label.heightReference = relief.on ? C.HeightReference.CLAMP_TO_GROUND : C.HeightReference.NONE;
  pin.point.color = color;
  pin.label.text = describe(a).title;
  pin.show = true;
}
export function hidePin() {
  if (!pin?.show) return false;
  pin.show = false;
  render();
  return true;
}
onSelection(({ it }) => { if (it) hidePin(); });

let latest = null;
export async function open(a) {
  if (a.lat == null || a.lon == null) return;
  latest = a;
  clear();
  if (a.kind === 'squawk' || a.ref?.layer === 'flights') {
    hidePin();
    flyTo(a.lat, a.lon, 250_000);
    const flights = layers.find((l) => l.id === 'flights');
    for (let i = 0; i < 40; i++) {
      if (latest !== a || selection.it) return;
      const it = flights?.items.get(a.ref.id);
      if (it) return select(flights, it);
      await new Promise((r) => setTimeout(r, 300));
    }
    if (latest === a && !selection.it) showPin(a);
    return;
  }
  showPin(a);
  flyTo(a.lat, a.lon, a.kind === 'quake' || a.event === 'quake' ? 600_000 : 1_500_000);
}

function row(a, onclick) {
  const d = describe(a);
  return h('div', { class: `alert-row lvl-${a.level}`, role: 'button', tabindex: 0, onclick, onkeydown: (e) => e.key === 'Enter' && e.target === e.currentTarget && onclick() },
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
  const cleared = new Set(store.get('alerts.cleared', []));
  const clearAll = () => {
    for (const a of list) cleared.add(a.id);
    store.set('alerts.cleared', [...cleared].slice(-600));
    list = []; hidePin(); toasts.replaceChildren(); paintBadge(); paint();
  };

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
    try { ({ list } = await api(alertsPath())); error = ''; } catch (e) { error = e.message; return; }
    list = [...local.filter((a) => Date.now() - a.t < 6 * 3600e3), ...list].filter((a) => !cleared.has(a.id) && (a.kind !== 'strike' || strikesOn())).sort((x, y) => y.t - x.t);
    if (latest && !list.some((a) => a.id === latest.id)) hidePin();
    const fresh = list.filter((a) => !seen.has(a.id));
    for (const a of fresh) seen.add(a.id);
    store.set('alerts.seen', [...seen].slice(-400));
    const show = fresh.filter((a) => Date.now() - a.t < RECENT);
    if (popups() && show.length) { show.slice(0, 3).forEach((a, i) => toast(a, i === 2 ? show.length - 3 : 0)); }
    paintBadge();
    if (!pop.hidden) paint();
  };
  recheck = check;
  check();
  setInterval(() => { if (!document.hidden) check(); }, 60_000);
}
