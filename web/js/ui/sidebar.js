import { setFold } from './bars.js';
import { CONFIG } from '../config.js';
import { basemap, borders, relief, setBasemap, setBorders } from '../globe.js';
import { icon } from '../icons.js';
import { layers } from '../layers/index.js';
import { fuzzy, names, setNames } from '../layers/layer.js';
import { ago, api, fmt, h, iconButton, post, store } from '../util.js';
import { LANGS, lang, setLang, t } from '../i18n.js';
import { earthRow } from './earth.js';
import { checkUpdate, onUpdate, updatesOn, updateText } from './update.js';
import { showWelcome } from './welcome.js';
import { castOn, setCast } from './launchcast.js';
import { setStrikes, strikesOn } from './alerts.js';
import { addItem, initBar, openBar } from './quickbar.js';
import { openInterests } from './interests.js';
import { netSwitch } from './flightchart.js';

const $ = (id) => document.getElementById(id);
let status = { sources: {}, settings: {} };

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
    b.title = t(on ? 'Hide {name}' : 'Show {name}', { name });
    b.setAttribute('aria-label', b.title);
    b.setAttribute('aria-pressed', on);
  }];
}

export function addLayerRow(l, list = $('layer-list')) {
  const open = store.get('open', {});
  const [btn, paintEye] = eyeButton(() => l.on, (v) => l.setOn(v), l.name);
  const count = h('span', { class: 'count' }), live = h('span', { class: 'live' });
  const kids = h('div', { class: 'kids', hidden: !open[l.id] });
  const caret = h('button', { class: 'row-main', type: 'button', 'aria-expanded': String(!!open[l.id]), onclick: () => {
    kids.hidden = !kids.hidden;
    caret.setAttribute('aria-expanded', !kids.hidden);
    store.set('open', { ...store.get('open', {}), [l.id]: !kids.hidden });
  } }, h('span', { class: 'caret' }, icon('chevron-right', 14)), icon(l.icon), h('span', { class: 'name', title: l.name }, l.short ?? l.name), count, live);
  const row = h('div', { class: 'row' }, caret, btn);
  const groupPaint = [...l.groups.values()].map((g) => {
    const [b, p] = eyeButton(() => g.on, (v) => l.setGroup(g.id, v), g.name);
    const c = h('span', { class: 'count' }), swatch = h('span', { class: 'swatch' });
    swatch.style.background = g.color;
    const r = h('div', { class: 'row kid' }, h('div', { class: 'row-main' }, swatch, h('span', { class: 'name', title: g.name }, g.name), c), b);
    kids.append(r);
    return () => { p(); c.textContent = fmt(g.count); r.classList.toggle('off', !g.on); };
  });
  if (l.setAmount) kids.append(h('div', { class: 'in-open' }, h('button', { class: 'chip', type: 'button', 'aria-haspopup': 'dialog', onclick: (e) => openInterests(e.currentTarget, paintLayers) }, icon('sliders-horizontal', 13), t('My interests'))));
  const [netRow, paintNet] = l.id === 'flights' ? netSwitch(paintLayers) : [];
  if (netRow) kids.append(netRow);
  const paintFilter = l.facets.length ? filterBox(l, kids) : () => {};
  list.append(row, kids);
  const sum = h('span'), tally = h('button', { class: 'tally', type: 'button', onclick: () => { l.setOn(!l.on); paintLayers(); } }, icon(l.icon, 15), sum);
  const more = h('button', { class: 'tally-more', type: 'button', title: t('Choose what to show'), 'aria-label': t('Choose what to show'), 'aria-haspopup': 'true', onclick: () => tallyMenu(l, wrap) }, icon('chevron-down', 13));
  const wrap = h('div', { class: 'tally-wrap' }, tally, more);
  const tone = [...l.groups.values()][0].color;
  wrap.style.setProperty('--tone', tone);
  if (list.id === 'layer-list') wrap.dataset.id = l.id;
  const leaveBar = addItem({ id: l.id, el: wrap, name: l.name, icon: l.icon, tone, usual: true, own: !wrap.dataset.id });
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
    tally.title = t(l.on ? 'Hide {name}' : 'Show {name}', { name: l.name });
    tally.setAttribute('aria-label', `${tally.title} (${sum.textContent})`);
    tally.setAttribute('aria-pressed', l.on);
    tally.classList.toggle('trouble', l.on && !!(bad.length || l.error));
    for (const p of groupPaint) p();
    paintNet?.();
    paintFilter();
    if (menu?.layer === l) menu.paint();
    wrap.classList.toggle('off', !l.on);
  };
  rows.push(paintRow);
  paintRow();
  return () => { rows.splice(rows.indexOf(paintRow), 1); row.remove(); kids.remove(); leaveBar(); };
}

let menu = null;
function closeMenu() { menu?.el.remove(); menu?.anchor.classList.remove('open'); document.removeEventListener('pointerdown', menu?.outside, true); document.removeEventListener('keydown', menu?.esc, true); menu = null; }
function tallyMenu(l, anchor) {
  if (menu?.layer === l) return closeMenu();
  closeMenu();
  const el = h('div', { class: 'tmenu', role: 'dialog', 'aria-label': l.name });
  const groups = [...l.groups.values()];
  const done = () => { paintLayers(); };
  const only = (id) => { for (const g of groups) g.on = g.id === id; l.on = true; l.refresh(); done(); };
  const paint = () => {
    const head = h('div', { class: 'tm-head' }, icon(l.icon, 16), h('b', {}, l.name), h('span', { class: 'count' }, l.loaded ? fmt(l.count) : ''),
      h('button', { class: `tm-switch${l.on ? ' on' : ''}`, type: 'button', role: 'switch', 'aria-checked': String(l.on), 'aria-label': l.name, onclick: () => { l.setOn(!l.on); done(); } }, h('span')));
    const parts = [head];
    if (l.quick) {
      const f = l.facets.find((x) => x.id === l.quick), cur = [...(l.filter[l.quick] ?? [])];
      const vals = l.facetValues(l.quick);
      const seg = (label, v) => h('button', { type: 'button', class: 'chip', 'aria-pressed': String(v ? cur.length === 1 && cur[0] === v : !cur.length),
        onclick: () => { l.setFilter(l.quick, v ? [v] : []); done(); } }, label);
      parts.push(h('div', { class: 'tm-quick' }, h('span', { class: 'muted' }, f.name), seg(t('All'), null), ...vals.map(([v, n]) => seg(`${f.show?.(v) ?? v} · ${fmt(n)}`, v))));
    }
    if (groups.length > 1) {
      const allOn = groups.every((g) => g.on);
      parts.push(h('div', { class: 'tm-sub' }, h('span', { class: 'muted' }, t('Kinds')),
        h('button', { type: 'button', class: 'link', onclick: () => { for (const g of groups) g.on = !allOn; l.refresh(); done(); } }, allOn ? t('None') : t('All'))));
      const full = groups.filter((g) => g.count > 0), empty = groups.filter((g) => !g.count);
      const listed = menu?.layer === l && menu.empty ? groups : full.length ? full : groups;
      parts.push(h('div', { class: 'tm-list' }, ...listed.map((g) => {
        const sw = h('span', { class: 'swatch' }); sw.style.background = g.color;
        return h('div', { class: `tm-row${g.on ? '' : ' off'}` },
          h('button', { type: 'button', class: 'tm-pick', role: 'checkbox', 'aria-checked': String(g.on), onclick: () => { l.setGroup(g.id, !g.on); done(); } },
            h('span', { class: 'tm-check' }, g.on ? icon('check', 12) : ''), sw, h('span', { class: 'name' }, g.name), h('span', { class: 'count' }, fmt(g.count))),
          h('button', { type: 'button', class: 'tm-only', title: t('Show only this'), onclick: () => only(g.id) }, t('Only')));
      }), full.length && empty.length ? h('button', { type: 'button', class: 'link tm-more', onclick: () => { menu.empty = !menu.empty; paint(); } },
        menu?.empty ? t('Hide empty') : t('{n} more without entries', { n: empty.length })) : ''));
    }
    if (l.setAmount) parts.push(h('button', { type: 'button', class: 'link tm-more', onclick: () => { closeMenu(); openInterests(anchor, paintLayers); } }, t('My interests')));
    if (l.id === 'flights') parts.push(netSwitch(done)[0]);
    if (l.id === 'flights') parts.push(h('button', { type: 'button', class: 'link tm-more', onclick: () => { closeMenu(); dispatchEvent(new Event('ophan:find')); } }, t('Find flights')));
    if (l.filtered) parts.push(h('div', { class: 'tm-sub' }, h('span', { class: 'muted' }, t('{n} shown', { n: fmt(l.shown()) })),
      h('button', { type: 'button', class: 'link', onclick: () => { l.clearFilter(); done(); } }, t('Clear filters'))));
    const scroll = el.querySelector('.tm-list')?.scrollTop ?? 0;
    el.replaceChildren(...parts);
    if (el.querySelector('.tm-list')) el.querySelector('.tm-list').scrollTop = scroll;
  };
  paint();
  document.body.append(el);
  const r = anchor.getBoundingClientRect();
  el.style.top = `${r.bottom + 6}px`;
  el.style.left = `${Math.max(8, Math.min(r.left, innerWidth - el.offsetWidth - 8))}px`;
  anchor.classList.add('open');
  const outside = (e) => { if (!el.contains(e.target) && !anchor.contains(e.target)) closeMenu(); };
  const esc = (e) => { if (e.key === 'Escape') closeMenu(); };
  document.addEventListener('pointerdown', outside, true);
  document.addEventListener('keydown', esc, true);
  menu = { layer: l, el, anchor, paint, outside, esc };
}

function filterBox(l, kids) {
  const pick = h('select', { class: 'f-pick', 'aria-label': t('Filter by') }, ...l.facets.map((f) => h('option', { value: f.id }, f.name)));
  pick.value = store.get(`filter.pick.${l.id}`, l.facets[0].id);
  if (!l.facets.some((f) => f.id === pick.value)) pick.value = l.facets[0].id;
  const list = h('datalist', { id: `fl-${l.id}` });
  const input = h('input', { class: 'f-input', type: 'search', list: list.id, placeholder: t('Type to filter …'), 'aria-label': t('Filter value') });
  const chips = h('div', { class: 'f-chips' }), note = h('span', { class: 'count' });
  const add = () => {
    const v = input.value.trim();
    if (!v) return;
    const hit = [fuzzy(l, l.facets.find((f) => f.id === pick.value), v)].flat()[0] ?? v;
    l.setFilter(pick.value, [...(l.filter[pick.value] ?? []), hit]);
    input.value = '';
    paintLayers();
  };
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') add(); });
  input.addEventListener('change', add);
  input.addEventListener('focus', () => {
    const f = l.facets.find((x) => x.id === pick.value);
    list.replaceChildren(...l.facetValues(f.id).slice(0, 300).map(([v, n]) => h('option', { value: f.show?.(v) ?? v, label: `${fmt(n)}` })));
  });
  pick.addEventListener('change', () => { store.set(`filter.pick.${l.id}`, pick.value); input.value = ''; });
  kids.append(h('div', { class: 'f-box' }, h('div', { class: 'f-line' }, icon('list', 14), pick, input, list), h('div', { class: 'f-line' }, chips, note)));
  let key = '';
  return () => {
    const active = l.facets.flatMap((f) => [...(l.filter[f.id] ?? [])].map((v) => [f, v]));
    note.textContent = l.filtered && l.loaded ? t('{n} shown', { n: fmt(l.shown()) }) : '';
    const k = active.map(([f, v]) => `${f.id}=${v}`).join('|');
    if (k === key) return;
    key = k;
    chips.replaceChildren(...active.map(([f, v]) => h('button', { class: 'chip f-chip', type: 'button', title: t('Remove filter'), onclick: () => {
      l.setFilter(f.id, [...l.filter[f.id]].filter((x) => x !== v)); paintLayers();
    } }, `${f.name}: ${f.show?.(v) ?? v}`, icon('x', 12))), ...(active.length > 1 ? [h('button', { class: 'chip f-chip', type: 'button', onclick: () => { l.clearFilter(); paintLayers(); } }, t('Clear all'))] : []));
  };
}

function buildOwn() {
  const list = $('own-list'), grip = $('own-grip');
  const size = (px) => { list.style.height = px ? `${px}px` : ''; };
  const setOpen = (v) => { list.hidden = grip.hidden = !v; head.setAttribute('aria-expanded', String(v)); store.set('own.open', v); };
  const head = h('button', { class: 'box-head', type: 'button', onclick: () => setOpen(list.hidden) },
    h('span', { class: 'caret' }, icon('chevron-right', 14)), h('span', {}, t('Add-ons')));
  const hint = h('p', { class: 'empty' }, t('What the AI builds for you shows up here.'));
  $('own-all').append(h('div', { class: 'list-head' }, head));
  list.append(hint);
  new MutationObserver(() => { hint.hidden = list.children.length > 1; }).observe(list, { childList: true });
  grip.title = t('Drag to resize, double-click to fit');
  grip.addEventListener('pointerdown', (e) => {
    const from = e.clientY, start = list.offsetHeight;
    grip.setPointerCapture(e.pointerId);
    let moved = false;
    const move = (m) => { if (!moved && Math.abs(m.clientY - from) < 3) return; moved = true; size(Math.max(40, start + m.clientY - from)); };
    const end = () => { grip.removeEventListener('pointermove', move); if (moved) { size(list.offsetHeight); store.set('own.height', list.offsetHeight); } };
    grip.addEventListener('pointermove', move);
    grip.addEventListener('lostpointercapture', end, { once: true });
  });
  grip.addEventListener('dblclick', () => { size(0); store.set('own.height', 0); });
  size(store.get('own.height', 0));
  setOpen(store.get('own.open', true));
}

function buildLayers() {
  buildOwn();
  const all = (on) => { for (const l of layers) l.showAll(on); paintLayers(); };
  const setOpen = (v) => { $('layer-list').hidden = !v; head.setAttribute('aria-expanded', String(v)); store.set('layers.open', v); };
  const head = h('button', { class: 'box-head', type: 'button', onclick: () => setOpen($('layer-list').hidden) },
    h('span', { class: 'caret' }, icon('chevron-right', 14)), h('span', {}, t('Layers')));
  $('layer-all').append(h('div', { class: 'list-head' }, head,
    iconButton('eye', t('Show all'), () => all(true)), iconButton('eye-off', t('Hide all'), () => all(false))));
  for (const l of layers) addLayerRow(l);
  initBar();
  $('layer-list').append(...earthRow());
  setOpen(store.get('layers.open', true));
}

const SECTIONS = { general: 'General', ai: 'AI', programs: 'Add-ons', sources: 'Sources', lock: 'Lock' };
export function openSettings(sec = store.get('settings.sec', 'general')) {
  if (!SECTIONS[sec]) sec = 'general';
  store.set('settings.sec', sec);
  $('settings').hidden = false;
  for (const b of document.querySelectorAll('.set-nav [data-sec]')) b.setAttribute('aria-selected', String(b.dataset.sec === sec));
  for (const el of document.querySelectorAll('.set-scroll > [data-sec]')) el.hidden = el.dataset.sec !== sec;
  $('set-heading').textContent = t(SECTIONS[sec]);
  if (sec === 'sources') { paintSources(true); paintCredits(); }
  document.dispatchEvent(new CustomEvent('ophan:settings', { detail: sec }));
}
const closeSettings = () => { $('settings').hidden = true; };
const settingsBtn = iconButton('settings', t('Settings'), () => ($('settings').hidden ? openSettings() : closeSettings()));
settingsBtn.id = 'settings-btn';

const row = (name, ...rest) => h('div', { class: 'set-row' }, h('span', { class: 'name' }, name), h('div', { class: 'set-ctl' }, ...rest));
function segmented(options, get, set) {
  const chips = options.map(([id, name, title]) => h('button', { class: 'chip', type: 'button', title: title ?? '', onclick: () => { set(id); paint(); } }, name));
  const paint = () => chips.forEach((c, i) => c.setAttribute('aria-pressed', String(options[i][0] === get())));
  paint();
  return chips;
}
export const side = () => store.get('side', 'right');
const applySide = () => document.body.classList.toggle('side-left', side() === 'left');
function updateRow() {
  const state = h('span', { class: 'muted set-note' });
  const paint = () => { state.textContent = updateText(); };
  onUpdate(paint);
  paint();
  return row(t('Look for updates'), state, ...segmented([[true, t('On'), t('Asks GitHub every 6 hours whether there is a new version')], [false, t('Off')]], updatesOn, (v) => { store.set('update.check', v); checkUpdate(); }));
}
function buildSettings() {
  const modes = [['off', t('Off'), t('Never show names')], ['near', t('Near'), t('Names only when zoomed in')], ['always', t('Always'), t('Names at any distance, where there is room')]];
  $('settings-list').append(
    row(t('Names on the map'), ...segmented(modes, () => names.mode, setNames)),
    row(t('Language'), ...LANGS.map(([id, name]) => h('button', { class: 'chip', type: 'button', lang: id, 'aria-pressed': String(id === lang), onclick: () => id !== lang && setLang(id) }, name))),
    row(t('Borders'), ...segmented([['all', t('All'), t('Countries, states and regions')], ['countries', t('Countries only'), t('Only borders between countries, disputed ones dashed')], ['none', t('None')]], () => borders, setBorders)),
    row(t('Sidebar'), ...segmented([['left', t('Left')], ['right', t('Right')]], side, (v) => { store.set('side', v); applySide(); dispatchEvent(new Event('resize')); })),
    row(t('Quick access at the top'), h('button', { class: 'chip', type: 'button', onclick: () => { closeSettings(); openBar(); } }, t('Adjust'))),
    row(t('Speed on cameras'), ...segmented([['off', t('Off'), t('No speed estimates on live cameras')], ['kmh', 'km/h'], ['mph', 'mph']], () => store.get('speedUnit', 'kmh'), (v) => { store.set('speedUnit', v); dispatchEvent(new Event('ophan:speed-unit')); })),
    row(t('Open cameras large'), ...segmented([[true, t('On'), t('Clicking a camera shows it large between the side panels')], [false, t('Off'), t('Cameras open small in the side panel')]], () => store.get('cam.big', true), (v) => store.set('cam.big', v))),
    row(t('Replay on cameras'), ...segmented([[true, t('On'), t('Live cameras keep the last 20 seconds, so you can save what just happened')], [false, t('Off'), t('Nothing is kept')]], () => store.get('cam.replay', true), (v) => store.set('cam.replay', v))),
    row(t('Live rocket launches'), ...segmented([[true, t('On'), t('During a launch a small window with the live video opens in the corner')], [false, t('Off'), t('No window opens')]], castOn, setCast)),
    row(t('News topics on the map'), h('button', { class: 'chip', type: 'button', onclick: () => { closeSettings(); openInterests(null, paintLayers); } }, t('My interests'))),
    row(t('Strike reports'), ...segmented([[true, t('On'), t('Strikes in the news show up under the bell, like earthquakes')], [false, t('Off'), t('No strikes under the bell')]], strikesOn, setStrikes)),
    updateRow(),
    row(t('Introduction'), h('button', { class: 'chip', type: 'button', onclick: () => { closeSettings(); showWelcome(); } }, t('Show again'))),
    h('div', { class: 'set-label' }, t('Base map')));
  buildBasemaps();
  $('lock-slot').append(lockRow());
  $('settings-close').append(icon('x', 16));
  $('settings-close').addEventListener('click', closeSettings);
  for (const b of document.querySelectorAll('.set-nav [data-sec]')) b.addEventListener('click', () => openSettings(b.dataset.sec));
  $('settings').addEventListener('mousedown', (e) => { if (e.target === $('settings')) closeSettings(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('settings').hidden) closeSettings(); });
  $('clock').before(settingsBtn);
  $('credits').after(h('button', { id: 'credit-short', type: 'button', title: t('Map credits'), onclick: () => openSettings('sources') }, '© Esri'));
  addEventListener('ophan:relief', () => { $('credit-short').textContent = relief.on ? '© Esri, OpenStreetMap' : '© Esri'; });
}

function paintCredits() {
  const lines = [...document.querySelectorAll('#credits .cesium-credit-textContainer > *, #credits .cesium-credit-expand-link ~ *')]
    .map((el) => el.textContent.trim()).filter(Boolean);
  const text = [...new Set(lines.length ? lines : [$('credits')?.textContent.trim()].filter(Boolean))];
  $('credit-list').replaceChildren(h('div', { class: 'set-label' }, t('Map credits')), ...text.map((x) => h('div', { class: 'muted' }, x)),
    h('div', { class: 'muted' }, 'CesiumJS · Cesium ion'));
}
export const paintLayers = () => { for (const p of rows) p(); dispatchEvent(new Event('ophan:layers')); };

const lockSetup = async () => { const { code } = await post('/api/lock/setup-code'); location.href = `http://localhost:${location.port}/sperre.html?setup=${encodeURIComponent(code)}&lang=${lang}`; };
const lockNow = () => Promise.resolve(window.ophanSaveAll?.()).then(() => post('/api/lock/now')).then((d) => { location.href = `${d.lockPage}?lang=${lang}`; }).catch(() => {});
let lockOn = false;
function lockRow() {
  const state = h('span', { class: 'muted' });
  const btn = h('button', { class: 'chip', type: 'button', title: t('Password, security key, Windows Hello, log'), onclick: lockSetup }, t('Set up'));
  api('/api/lock/state').then((s) => { lockOn = s.enabled; state.textContent = t(s.enabled ? 'On' : 'Off'); btn.textContent = t(s.enabled ? 'Change' : 'Set up'); paintLockButton(); }).catch(() => {});
  return row(t('Lock'), state, btn);
}
const lockBtn = iconButton('lock', '', () => (lockOn ? lockNow() : lockSetup()));
lockBtn.id = 'lock-btn';
function paintLockButton() {
  const title = lockOn ? `${t('Lock Ophan')} (Ctrl+L)` : t('Set up the lock');
  lockBtn.title = title; lockBtn.setAttribute('aria-label', title);
  lockBtn.classList.toggle('off', !lockOn);
}

function keyForm(s) {
  const has = s.keyId ? status.settings.keys?.[s.keyId] : status.settings.aisstreamKey;
  const input = h('input', { type: 'password', class: 'field', placeholder: has ? t('Key is saved') : t('Paste key'), autocomplete: 'off', 'aria-label': t('Key for {name}', { name: s.name }) });
  const save = async (value) => {
    const body = s.keyId ? { keys: { [s.keyId]: value } } : { aisstreamKey: value };
    await fetch('/api/settings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    if (s.keyId) layers.find((l) => l.id === 'cameras')?.reload?.();
    input.value = '';
    await refreshStatus();
    paintSources(true);
  };
  return h('form', { class: 'key-form', onsubmit: (e) => { e.preventDefault(); if (input.value.trim()) save(input.value); } },
    input, h('button', { class: 'btn primary', type: 'submit' }, t('Save')), has && h('button', { class: 'btn', type: 'button', onclick: () => save('') }, t('Remove')));
}

const cards = new Map();
function paintSources(rebuild = false) {
  if (($('settings').hidden || !store.get('settings.sec', '').startsWith('sources')) && !rebuild) return;
  if (rebuild || !cards.size) { cards.clear(); $('source-list').replaceChildren(); }
  for (const [id, s] of Object.entries(status.sources)) {
    let c = cards.get(id);
    if (!c) {
      c = { dot: h('span', { class: 'live' }), state: h('span', { class: 'muted' }) };
      cards.set(id, c);
      $('source-list').append(h('div', { class: 'source' },
        h('div', { class: 'source-head' }, c.dot, h('strong', {}, t(s.name)), h('a', { class: 'icon-btn', href: s.link, target: '_blank', rel: 'noopener', title: t('Open website'), 'aria-label': t('Open {name}', { name: s.name }) }, icon('external-link', 14))),
        h('div', { class: 'muted' }, `${t(s.what)}, ${t(s.every)}`), c.state,
        s.needsKey && h('div', {}, h('p', { class: 'muted' }, s.signup
          ? [t('Free key: sign up at'), ' ', h('a', { href: s.signup, target: '_blank', rel: 'noopener' }, s.site || s.signup), ', ', t('create a key and paste it here.')]
          : t('For ships worldwide: sign up for free at aisstream.io, create a key and paste it here.')), keyForm(s))));
    }
    c.dot.className = `live ${s.ok ? 'ok' : s.ok === false ? 'bad' : ''}`;
    c.state.textContent = s.error ? t(s.error) : s.ok ? t('{count} entries, {ago}', { count: fmt(s.count ?? 0), ago: ago(s.last) }) : s.needsKey ? t('Key missing') : t('not queried yet');
    c.state.className = s.ok === false ? 'error' : 'muted';
  }
}

async function refreshStatus() {
  try { status = await api('/api/status'); } catch {}
}

function buildBasemaps() {
  const list = $('basemap-list');
  const paint = () => { for (const b of list.children) b.setAttribute('aria-pressed', String(b.dataset.id === basemap)); };
  for (const [id, m] of Object.entries(CONFIG.basemaps)) {
    list.append(h('button', { class: 'basemap', type: 'button', 'data-id': id, onclick: () => { setBasemap(id); paint(); } },
      h('img', { src: `/img/${id}.jpg`, alt: '' }), h('span', {}, m.name)));
  }
  paint();
}

export function initSidebar() {
  applySide();
  buildLayers();
  buildSettings();
  $('clock').before(lockBtn);
  paintLockButton();
  addEventListener('keydown', (e) => { if (lockOn && e.ctrlKey && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'l') { e.preventDefault(); lockNow(); } });
  document.addEventListener('keydown', (e) => {
    if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 'i') return;
    e.preventDefault(); setFold('sidebar', false); document.querySelector('.ai-input')?.focus();
  });
  const loop = async () => { await refreshStatus(); if (!menu?.el.matches(':active, :focus-within')) paintLayers(); paintSources(); };
  loop();
  setInterval(() => { if (!document.hidden) loop(); }, 2000);
}
