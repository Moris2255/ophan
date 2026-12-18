// Linke Leiste: Ebenen, Datenquellen, Kartenbild.
import { CONFIG } from '../config.js';
import { basemap, setBasemap } from '../globe.js';
import { icon } from '../icons.js';
import { layers } from '../layers/index.js';
import { names, setNames } from '../layers/layer.js';
import { ago, api, fmt, h, iconButton, post, store } from '../util.js';
import { LANGS, lang, setLang, t } from '../i18n.js';

const $ = (id) => document.getElementById(id);
let status = { sources: {}, settings: {} };

// ---------- Reiter ----------
function showTab(name) {
  for (const t of ['layers', 'sources', 'programs', 'analyst']) {
    $(`tab-${t}`).setAttribute('aria-selected', t === name);
    $(`panel-${t}`).hidden = t !== name;
  }
}

// ---------- Ebenen ----------
const rows = [];
const eye = (on) => icon(on ? 'eye' : 'eye-off');

function eyeButton(isOn, toggle, name) {
  const b = h('button', { class: 'icon-btn eye', type: 'button', onclick: () => { toggle(!isOn()); paintLayers(); } });
  let shown;
  return [b, () => {
    const on = isOn();
    if (on === shown) return;
    shown = on;
    b.replaceChildren(eye(on));
    b.classList.toggle('off', !on);
    b.title = `${name} ${on ? 'ausblenden' : 'einblenden'}`;
    b.setAttribute('aria-label', b.title);
    b.setAttribute('aria-pressed', on);
  }];
}

// Zeile für eine Ebene, gibt eine Funktion zum Entfernen zurück
export function addLayerRow(l) {
  const open = store.get('open', {});
  const [btn, paintEye] = eyeButton(() => l.on, (v) => l.setOn(v), l.name);
  const count = h('span', { class: 'count' }), live = h('span', { class: 'live' });
  const kids = h('div', { class: 'kids', hidden: !open[l.id] });
  const caret = h('button', { class: 'row-main', type: 'button', 'aria-expanded': String(!!open[l.id]), onclick: () => {
    kids.hidden = !kids.hidden;
    caret.setAttribute('aria-expanded', !kids.hidden);
    store.set('open', { ...store.get('open', {}), [l.id]: !kids.hidden });
  } }, h('span', { class: 'caret' }, icon('chevron-right', 14)), icon(l.icon), h('span', { class: 'name' }, l.name), count, live);
  const row = h('div', { class: 'row' }, caret, btn);
  const groupPaint = [...l.groups.values()].map((g) => {
    const [b, p] = eyeButton(() => g.on, (v) => l.setGroup(g.id, v), g.name);
    const c = h('span', { class: 'count' }), swatch = h('span', { class: 'swatch' });
    swatch.style.background = g.color;
    const r = h('div', { class: 'row kid' }, h('div', { class: 'row-main' }, swatch, h('span', { class: 'name' }, g.name), c), b);
    kids.append(r);
    return () => { p(); c.textContent = fmt(g.count); r.classList.toggle('off', !g.on); };
  });
  $('layer-list').append(row, kids);
  // Dieselbe Ebene als Zähler in der oberen Leiste
  const sum = h('span'), tally = h('button', { class: 'tally', type: 'button', onclick: () => { l.setOn(!l.on); paintLayers(); } }, icon(l.icon, 15), sum);
  tally.style.setProperty('--tone', [...l.groups.values()][0].color);
  $('counts').append(tally);
  const paintRow = () => {
    paintEye();
    count.textContent = l.loaded ? fmt(l.count) : l.on ? t('loading …') : '';
    row.classList.toggle('off', !l.on);
    kids.classList.toggle('off', !l.on);
    const src = l.sources.map((s) => status.sources[s]).filter(Boolean);
    const bad = src.filter((s) => s.ok === false), good = l.sources.length ? src.some((s) => s.ok) : l.loaded && !l.error;
    live.className = `live ${l.on && good ? (bad.length ? 'warn' : 'ok') : l.on && (bad.length || l.error) ? (l.count ? 'warn' : 'bad') : ''}`;
    live.title = bad.length ? t('Problem with: {list}', { list: bad.map((s) => s.name).join(', ') }) : l.error ?? (good ? t('Receiving data') : '');
    sum.textContent = l.loaded ? fmt(l.count) : '–';
    tally.title = `${l.name} ${l.on ? 'ausblenden' : 'einblenden'}`;
    tally.setAttribute('aria-label', `${tally.title} (${sum.textContent})`);
    tally.setAttribute('aria-pressed', l.on);
    tally.classList.toggle('trouble', l.on && !!(bad.length || l.error));
    for (const p of groupPaint) p();
  };
  rows.push(paintRow);
  paintRow();
  return () => { rows.splice(rows.indexOf(paintRow), 1); row.remove(); kids.remove(); tally.remove(); };
}

function buildLayers() {
  const all = (on) => { for (const l of layers) l.showAll(on); paintLayers(); };
  const modes = [['off', t('Off'), t('Never show names')], ['near', t('Near'), t('Names only when zoomed in')], ['always', t('Always'), t('Names at any distance, where there is room')]];
  const chips = modes.map(([id, name, title]) => h('button', { class: 'chip', type: 'button', title, onclick: () => { setNames(id); paintNames(); } }, name));
  const paintNames = () => chips.forEach((c, i) => c.setAttribute('aria-pressed', modes[i][0] === names.mode));
  $('layer-all').append(
    h('div', { class: 'all-row' }, h('span', { class: 'name' }, t('All layers')),
      h('button', { class: 'chip', type: 'button', onclick: () => all(true) }, t('Show')), h('button', { class: 'chip', type: 'button', onclick: () => all(false) }, t('Hide'))),
    h('div', { class: 'all-row' }, h('span', { class: 'name' }, t('Names')), ...chips),
    h('div', { class: 'all-row' }, h('span', { class: 'name' }, t('Language')),
      ...LANGS.map(([id, name]) => h('button', { class: 'chip', type: 'button', lang: id, 'aria-pressed': String(id === lang), onclick: () => id !== lang && setLang(id) }, name))),
    lockRow());
  paintNames();
  for (const l of layers) addLayerRow(l);
}
export const paintLayers = () => { for (const p of rows) p(); };

// Sperre (server/lock.js): einrichten auf der eigenen Sperr-Seite, sperren sofort oder mit Strg+L.
function lockRow() {
  const row = h('div', { class: 'all-row' }, h('span', { class: 'name' }, t('Lock')));
  const setup = async () => { const { code } = await post('/api/lock/setup-code'); location.href = `http://localhost:${location.port}/sperre.html?setup=${encodeURIComponent(code)}&lang=${lang}`; };
  const now = () => post('/api/lock/now').then((d) => { location.href = `${d.lockPage}?lang=${lang}`; }).catch(() => {}); // schon gesperrt: post() leitet selbst um
  api('/api/lock/state').then((s) => {
    row.append(...[h('button', { class: 'chip', type: 'button', title: t('Password, security key, Windows Hello, log'), onclick: setup }, t(s.enabled ? 'Settings' : 'Set up')),
      s.enabled && h('button', { class: 'chip', type: 'button', title: `${t('Lock now')} (Ctrl+L)`, onclick: now }, icon('lock', 12), t('Lock now'))].filter(Boolean));
    if (s.enabled) addEventListener('keydown', (e) => { if (e.ctrlKey && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'l') { e.preventDefault(); now(); } });
  }).catch(() => {});
  return row;
}

// ---------- Datenquellen ----------
function keyForm() {
  const has = status.settings.aisstreamKey;
  const input = h('input', { type: 'password', class: 'field', placeholder: has ? t('Key is saved') : t('Paste key'), autocomplete: 'off', 'aria-label': t('aisstream key') });
  const save = async (value) => {
    await fetch('/api/settings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ aisstreamKey: value }) });
    input.value = '';
    await refreshStatus();
    paintSources(true);
  };
  return h('form', { class: 'key-form', onsubmit: (e) => { e.preventDefault(); if (input.value.trim()) save(input.value); } },
    input, h('button', { class: 'btn primary', type: 'submit' }, t('Save')), has && h('button', { class: 'btn', type: 'button', onclick: () => save('') }, t('Remove')));
}

const cards = new Map();
function paintSources(rebuild = false) {
  if ($('panel-sources').hidden && !rebuild) return;
  if (rebuild || !cards.size) { cards.clear(); $('source-list').replaceChildren(); }
  for (const [id, s] of Object.entries(status.sources)) {
    let c = cards.get(id);
    if (!c) {
      c = { dot: h('span', { class: 'live' }), state: h('span', { class: 'muted' }) };
      cards.set(id, c);
      $('source-list').append(h('div', { class: 'source' },
        h('div', { class: 'source-head' }, c.dot, h('strong', {}, t(s.name)), h('a', { class: 'icon-btn', href: s.link, target: '_blank', rel: 'noopener', title: t('Open website'), 'aria-label': t('Open {name}', { name: s.name }) }, icon('external-link', 14))),
        h('div', { class: 'muted' }, `${t(s.what)}, ${t(s.every)}`), c.state,
        s.needsKey && h('div', {}, h('p', { class: 'muted' }, t('For ships worldwide: sign up for free at aisstream.io, create a key and paste it here.')), keyForm())));
    }
    c.dot.className = `live ${s.ok ? 'ok' : s.ok === false ? 'bad' : ''}`;
    c.state.textContent = s.error ? t(s.error) : s.ok ? t('{count} entries, {ago}', { count: fmt(s.count ?? 0), ago: ago(s.last) }) : s.needsKey ? t('Key missing') : t('not queried yet');
    c.state.className = s.ok === false ? 'error' : 'muted';
  }
}

async function refreshStatus() {
  try { status = await api('/api/status'); } catch { /* Server startet noch */ }
}

// ---------- Kartenbild ----------
function buildBasemaps() {
  const menu = $('basemap-menu'), btn = $('basemap-btn');
  const thumb = (id) => `/img/${id}.jpg`;
  const close = () => { menu.hidden = true; btn.setAttribute('aria-expanded', 'false'); };
  const paint = () => {
    $('basemap-name').textContent = CONFIG.basemaps[basemap].name;
    $('basemap-thumb').src = thumb(basemap);
    for (const b of menu.children) b.setAttribute('aria-checked', b.dataset.id === basemap);
  };
  for (const [id, m] of Object.entries(CONFIG.basemaps)) {
    menu.append(h('button', { class: 'menu-item', type: 'button', role: 'menuitemradio', 'data-id': id, onclick: () => { setBasemap(id); paint(); close(); } },
      h('img', { src: thumb(id), alt: '' }), m.name));
  }
  btn.addEventListener('click', (e) => { e.stopPropagation(); menu.hidden = !menu.hidden; btn.setAttribute('aria-expanded', String(!menu.hidden)); });
  document.addEventListener('click', (e) => { if (!menu.contains(e.target)) close(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
  paint();
}

export function initSidebar() {
  $('tab-layers').addEventListener('click', () => showTab('layers'));
  $('tab-programs').addEventListener('click', () => showTab('programs'));
  $('tab-analyst').addEventListener('click', () => showTab('analyst'));
  document.addEventListener('keydown', (e) => { // Strg+I wie der Chat in VS Code
    if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 'i') return;
    e.preventDefault(); setFold(false); showTab('analyst'); document.querySelector('.ai-input')?.focus();
  });
  $('tab-sources').addEventListener('click', () => { showTab('sources'); paintSources(true); });
  const fold = iconButton('chevron-left', t('Show or hide the sidebar'), () => setFold(!document.body.classList.contains('folded')));
  fold.id = 'fold';
  const setFold = (v) => { document.body.classList.toggle('folded', v); store.set('folded', v); };
  $('map').append(fold);
  setFold(store.get('folded', false));
  buildLayers();
  buildBasemaps();
  const loop = async () => { await refreshStatus(); paintLayers(); paintSources(); };
  loop();
  setInterval(() => { if (!document.hidden) loop(); }, 2000);
}
