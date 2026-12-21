import { icon } from '../icons.js';
import { api, h, store } from '../util.js';
import { t } from '../i18n.js';

const $ = (id) => document.getElementById(id);
export const updatesOn = () => store.get('update.check', true);
let info = null, btn = null, pop = null;
const listeners = new Set();

const close = () => { if (!pop || pop.hidden) return; pop.hidden = true; btn.setAttribute('aria-expanded', 'false'); };
function paint() {
  const fresh = !!info?.newer && updatesOn() && store.get('update.skip') !== info.version;
  btn.hidden = !fresh;
  if (!fresh) close();
  else btn.lastChild.textContent = t('Update {v}', { v: info.version });
  for (const fn of listeners) fn();
}
function open() {
  pop.replaceChildren(
    h('strong', {}, t('Ophan {v} is out', { v: info.version })),
    h('div', { class: 'muted' }, t('You have {v}.', { v: info.current })),
    info.points.length > 0 && h('ul', {}, ...info.points.map((p) => h('li', {}, p))) || '',
    h('div', { class: 'up-buttons' },
      h('a', { class: 'btn primary', href: info.file, target: '_blank', rel: 'noopener', onclick: close }, icon('download', 15), t('Download')),
      h('a', { class: 'btn', href: info.page, target: '_blank', rel: 'noopener' }, t('Read more')),
      h('button', { class: 'btn', type: 'button', onclick: () => { store.set('update.skip', info.version); paint(); } }, t('Skip'))),
    h('div', { class: 'muted' }, t('Your browser downloads the installer. Close Ophan and open the file. Your settings stay.')));
  const r = btn.getBoundingClientRect();
  pop.style.top = `${r.bottom + 6}px`;
  pop.style.right = `${Math.max(8, innerWidth - r.right - 60)}px`;
  pop.hidden = false;
  btn.setAttribute('aria-expanded', 'true');
}
export async function checkUpdate() {
  if (!updatesOn()) { paint(); return null; }
  try { info = await api('/api/update'); } catch {}
  paint();
  return info;
}
export function updateText() {
  if (!info) return updatesOn() ? '' : t('Ophan does not look for new versions');
  if (!info.version) return t('Version {v}, GitHub does not answer right now', { v: info.current });
  return info.newer ? t('Version {v}, {n} is available', { v: info.current, n: info.version }) : t('Version {v}, up to date', { v: info.current });
}
export const onUpdate = (fn) => listeners.add(fn);

export function initUpdate() {
  btn = h('button', { id: 'update-btn', class: 'btn', type: 'button', hidden: true, 'aria-haspopup': 'dialog', 'aria-expanded': 'false', onclick: (e) => { e.stopPropagation(); if (pop.hidden) open(); else close(); } }, icon('download', 15), h('span'));
  pop = h('div', { id: 'update-pop', role: 'dialog', 'aria-label': t('New version'), hidden: true });
  $('alerts').before(btn);
  document.body.append(pop);
  document.addEventListener('click', (e) => { if (!pop.contains(e.target)) close(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
  setTimeout(checkUpdate, 5000);
  setInterval(checkUpdate, 6 * 3600e3);
}
