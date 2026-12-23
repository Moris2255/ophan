import { icon } from './icons.js';
import { lang, locale, t } from './i18n.js';

const C = window.Cesium;

export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k in el && k !== 'list' && typeof v !== 'string') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...children.flat().filter((c) => c != null && c !== false));
  return el;
}

export function iconButton(name, title, onclick, extra = {}) {
  return h('button', { class: 'icon-btn', type: 'button', title, 'aria-label': title, onclick, ...extra }, icon(name));
}

const locked = (r, d) => { if (r.status === 401 && d.lockPage) location.href = `${d.lockPage}?lang=${encodeURIComponent(JSON.parse(localStorage.getItem('ophan.lang') ?? '"en"'))}`; };
export async function api(path) {
  const r = await fetch(path);
  const d = await r.json();
  locked(r, d);
  if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`);
  return d;
}

export async function post(path, body = {}, signal) {
  const r = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal });
  const d = await r.json();
  locked(r, d);
  if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`);
  return d;
}

export const firstRun = (() => { try { return !Object.keys(localStorage).some((k) => k.startsWith('ophan.')); } catch { return false; } })();
export const store = {
  get(k, fallback) { try { return JSON.parse(localStorage.getItem(`ophan.${k}`)) ?? fallback; } catch { return fallback; } },
  set(k, v) { localStorage.setItem(`ophan.${k}`, JSON.stringify(v)); },
};

const numbers = [];
export const fmt = (n, digits = 0) => (numbers[digits] ??= new Intl.NumberFormat(locale, { minimumFractionDigits: digits, maximumFractionDigits: digits, signDisplay: 'negative' })).format(Number(n));
export const clock = (ms, sec = false) => new Date(ms).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit', ...(sec && { second: '2-digit' }) });
export function ago(ms) {
  if (!ms) return '–';
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (s < 60) return t('{n} s ago', { n: s });
  if (s < 3600) return t('{n} min ago', { n: Math.round(s / 60) });
  if (s < 172_800) return t('{n} h ago', { n: fmt(s / 3600, 1) });
  return t('{n} days ago', { n: fmt(s / 86_400) });
}
export const coord = (lat, lon) => `${fmt(Math.abs(lat), 4)}° ${lat >= 0 ? 'N' : 'S'}, ${fmt(Math.abs(lon), 4)}° ${lon >= 0 ? (lang === 'de' ? 'O' : 'E') : 'W'}`;
export const distText = (m) => (m < 1000 ? `${fmt(m)} m` : m < 100000 ? `${fmt(m / 1000, 1)} km` : `${fmt(m / 1000)} km`);

const RAD = Math.PI / 180, R = 6371008;

export function advance(lat, lon, trk, dist) {
  const a = dist / R, f = lat * RAD, t = trk * RAD;
  const sf = Math.sin(f) * Math.cos(a) + Math.cos(f) * Math.sin(a) * Math.cos(t);
  const l = lon * RAD + Math.atan2(Math.sin(t) * Math.sin(a) * Math.cos(f), Math.cos(a) - Math.sin(f) * sf);
  return [Math.asin(sf) / RAD, ((l / RAD + 540) % 360) - 180];
}

export function distance(lat1, lon1, lat2, lon2) {
  const a = Math.sin(((lat2 - lat1) * RAD) / 2) ** 2 + Math.cos(lat1 * RAD) * Math.cos(lat2 * RAD) * Math.sin(((lon2 - lon1) * RAD) / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}

export function span(coords) {
  const lats = coords.map((c) => c[0]), lons = [...new Set(coords.map((c) => ((c[1] % 360) + 360) % 360))].sort((a, b) => a - b);
  let gap = 360 - lons.at(-1) + lons[0], w = lons[0], e = lons.at(-1);
  for (let i = 1; i < lons.length; i++) if (lons[i] - lons[i - 1] > gap) { gap = lons[i] - lons[i - 1]; w = lons[i]; e = lons[i - 1] + 360; }
  const back = w >= 180 ? 360 : 0;
  return { s: Math.min(...lats), n: Math.max(...lats), w: w - back, e: e - back };
}
export function middle(coords) {
  const n = coords.length, from = coords[0][1], lon = from + coords.reduce((a, c) => a + ((c[1] - from + 540) % 360) - 180, 0) / n;
  return [((lon + 540) % 360) - 180, coords.reduce((a, c) => a + c[0], 0) / n];
}

export function bearing(lat1, lon1, lat2, lon2) {
  const d = (lon2 - lon1) * RAD, a = lat1 * RAD, b = lat2 * RAD;
  return (Math.atan2(Math.sin(d) * Math.cos(b), Math.cos(a) * Math.sin(b) - Math.sin(a) * Math.cos(b) * Math.cos(d)) / RAD + 360) % 360;
}

export function arc(a, b) {
  const len = distance(a[0], a[1], b[0], b[1]), dir = bearing(a[0], a[1], b[0], b[1]);
  const n = Math.max(2, Math.ceil(len / 50000)), out = [];
  for (let i = 0; i <= n; i++) {
    const [lat, lon] = advance(a[0], a[1], dir, (len * i) / n);
    out.push(C.Cartesian3.fromDegrees(lon, lat, a[2] + ((b[2] - a[2]) * i) / n));
  }
  return out;
}

export function decodeLine(str, precision = 5) {
  const out = [], f = 10 ** -precision;
  let i = 0, lat = 0, lon = 0;
  const next = () => {
    let b, shift = 0, v = 0;
    do { b = str.charCodeAt(i++) - 63; v += (b & 31) * 2 ** shift; shift += 5; } while (b >= 32);
    return v % 2 ? -(v + 1) / 2 : v / 2;
  };
  while (i < str.length) { lat += next(); lon += next(); out.push(lat * f, lon * f); }
  return out;
}
