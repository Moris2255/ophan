import { clock, fmt } from './util.js';
import { locale, t } from './i18n.js';

const date = (ms, how) => new Date(ms).toLocaleDateString(locale, how);
export function whenText(at, exact) {
  if (exact === 'time') return `${date(at, { weekday: 'short', day: 'numeric', month: 'long' })}, ${clock(at)}`;
  if (exact === 'hour') return t('{d}, about {h}', { d: date(at, { weekday: 'short', day: 'numeric', month: 'long' }), h: clock(at) });
  if (exact === 'day') return date(at, { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
  if (exact === 'month') return date(at, { month: 'long', year: 'numeric', timeZone: 'UTC' });
  const y = new Date(at).getUTCFullYear(), n = +exact.slice(1);
  if (exact[0] === 'Q') return t('Quarter {n} of {y}', { n, y });
  if (exact[0] === 'H') return t(n === 1 ? 'First half of {y}' : 'Second half of {y}', { y });
  return String(y);
}

export function countdown(at, exact, now = Date.now()) {
  if (exact !== 'time' && exact !== 'hour') return null;
  const s = Math.round((at - now) / 1000);
  if (s <= 0) return t('Time reached, waiting for news');
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
  if (d) return t('in {d} d {h} h', { d: fmt(d), h });
  if (h) return t('in {h} h {m} min', { h, m });
  return exact === 'time' ? t('in {m} min {s} s', { m, s: s % 60 }) : t('in {m} min', { m });
}
export function soon(at, exact, now = Date.now()) {
  const s = (at - now) / 1000;
  return s <= 0 ? t('now') : s < 3600 && exact === 'time' ? t('in {m} min', { m: Math.max(1, Math.round(s / 60)) }) : countdown(at, exact, now);
}
