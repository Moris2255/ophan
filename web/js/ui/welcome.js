import { icon } from '../icons.js';
import { firstRun, h, store } from '../util.js';
import { LANGS, lang, setLang, t } from '../i18n.js';
import { openSettings } from './sidebar.js';

let box = null;
function close() { store.set('welcome', 'done'); box?.remove(); box = null; removeEventListener('keydown', esc, true); }
const esc = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
const point = (name, title, text, ...more) => h('li', {}, icon(name, 20), h('div', {}, h('strong', {}, title), h('div', { class: 'muted' }, text), ...more));

export function showWelcome() {
  if (box) return;
  store.set('welcome', 'open');
  const go = h('button', { class: 'btn primary', type: 'button', onclick: close }, t("Let's go"));
  box = h('div', { id: 'welcome', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'welcome-title' }, h('div', { class: 'welcome-card' },
    h('header', {}, h('img', { src: '/img/logo.svg', alt: '', width: '34', height: '34' }), h('h2', { id: 'welcome-title' }, t('Welcome to Ophan')),
      h('div', { class: 'welcome-lang' }, ...LANGS.map(([id, name]) => h('button', { class: 'chip', type: 'button', lang: id, 'aria-pressed': String(id === lang), onclick: () => id !== lang && setLang(id) }, name)))),
    h('ul', {},
      point('globe', t('Look around'), t('Drag to turn the Earth, scroll to zoom. Click anything to see what it is.')),
      point('search', t('Find something'), t('Search for a city, a flight or a ship at the top (Ctrl + K).')),
      point('cctv', t('Watch cameras'), t('Click a camera to see it live. Vehicles are detected on your own PC.')),
      point('layers', t('Choose what you see'), t('In the sidebar you can show, hide and filter everything.')),
      point('ship', t('Ships worldwide'), t('Without a key you mostly see ships in the Baltic Sea. A key for the whole world is free.'),
        h('button', { class: 'linklike', type: 'button', onclick: () => { close(); openSettings('sources'); } }, t('Add key')))),
    h('footer', {}, h('span', { class: 'muted' }, t('You find this again under Settings → General.')), go)));
  document.body.append(box);
  addEventListener('keydown', esc, true);
  go.focus();
}
export function initWelcome() {
  if (firstRun || store.get('welcome') === 'open') showWelcome();
}
