import { earth, loadCatalog, newest, oldest, dayOf, onEarth, partFor, setCompare, setEarthDate, setEarthLayer, setOpacity, setSplit, stackFor, valueAt } from '../earth.js';
import { icon } from '../icons.js';
import { api, fmt, h, iconButton, store } from '../util.js';
import { locale, t } from '../i18n.js';

const $ = (id) => document.getElementById(id);
const DAY = 86400e3;
const shift = (d, n) => new Date(Date.parse(d) + n * DAY).toISOString().slice(0, 10);
const nice = (d) => new Date(`${d}T12:00:00Z`).toLocaleDateString(locale, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const niceTime = (s) => new Date(s).toLocaleString(locale, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const legends = new Map();

let pop, btn, near = null;

export function earthButton() {
  btn = iconButton('globe', t('Earth data from NASA satellites'), (e) => { e.stopPropagation(); near = btn; toggle(); });
  btn.setAttribute('aria-pressed', String(!!earth.layer));
  return btn;
}

let rowPaint = () => {};
export function earthRow() {
  const LAST = 'earth.last';
  const kids = h('div', { class: 'kids', hidden: !store.get('open', {}).earth });
  const status = h('span', { class: 'count' });
  const caret = h('button', { class: 'row-main', type: 'button', 'aria-expanded': String(!kids.hidden), onclick: () => {
    kids.hidden = !kids.hidden;
    caret.setAttribute('aria-expanded', String(!kids.hidden));
    store.set('open', { ...store.get('open', {}), earth: !kids.hidden });
    if (!kids.hidden) fillKids();
  } }, h('span', { class: 'caret' }, icon('chevron-right', 14)), icon('globe'), h('span', { class: 'name' }, t('Earth data')), status);
  const eyeBtn = h('button', { class: 'icon-btn eye', type: 'button', onclick: async () => {
    if (earth.layer) return setEarthLayer(null);
    if (!earth.list.length) await loadCatalog().catch(() => {});
    setEarthLayer(store.get(LAST, 'photo'));
  } });
  const row = h('div', { class: 'row', id: 'earth-row' }, caret, eyeBtn);
  async function fillKids() {
    if (kids.hidden) return;
    if (!earth.list.length) {
      kids.replaceChildren(h('div', { class: 'row kid' }, h('div', { class: 'row-main muted' }, t('Loading the list from NASA …'))));
      try { await loadCatalog(); } catch { kids.replaceChildren(h('div', { class: 'row kid' }, h('div', { class: 'row-main muted' }, t('NASA is not answering right now ({e})', { e: '' })))); return; }
    }
    kids.replaceChildren(...earth.list.map((x) => {
      const on = earth.layer?.id === x.id;
      return h('div', { class: `row kid${on ? '' : ' off'}` },
        h('button', { type: 'button', class: 'row-main', title: t(x.what), 'aria-pressed': String(on), onclick: () => setEarthLayer(on ? null : x.id) },
          icon(x.icon, 14), h('span', { class: 'name' }, t(x.name))),
        on ? iconButton('settings', t('Day, compare and strength'), (e) => { e.stopPropagation(); near = btn; toggle(); }, { 'data-earth-open': '1' }) : h('span', { class: 'kid-pad' }));
    }));
  }
  rowPaint = () => {
    const l = earth.layer;
    if (l) store.set(LAST, l.id);
    status.textContent = l ? t(l.name) : '';
    row.classList.toggle('off', !l);
    eyeBtn.replaceChildren(icon(l ? 'eye' : 'eye-off'));
    eyeBtn.classList.toggle('off', !l);
    eyeBtn.title = l ? t('Turn off') : t('Turn on');
    eyeBtn.setAttribute('aria-label', eyeBtn.title);
    fillKids();
  };
  rowPaint();
  return [row, kids];
}

let chip;
function paintChip() {
  const l = earth.layer;
  chip ??= (() => { const c = h('div', { id: 'earth-chip', hidden: true }); document.body.append(c); return c; })();
  chip.hidden = !l || !btn?.isConnected || !!(pop && !pop.hidden);
  if (chip.hidden) return;
  const when = l.live ? niceTime(l.parts[0].latest) : nice(dayOf(l));
  const key = `${l.id}|${when}`;
  if (chip.dataset.key !== key) chip.replaceChildren(
    h('button', { type: 'button', class: 'ec-open', title: t('Earth data'), onclick: (e) => { e.stopPropagation(); toggle(); } }, icon(l.icon, 14), h('span', {}, t(l.name)), h('span', { class: 'muted' }, when)),
    iconButton('x', t('Turn off'), (e) => { e?.stopPropagation?.(); setEarthLayer(null); }));
  chip.dataset.key = key;
  const r = btn.getBoundingClientRect();
  chip.style.left = `${r.right + 8}px`;
  chip.style.top = `${r.top + r.height / 2}px`;
}

const close = () => { if (pop && !pop.hidden) { pop.hidden = true; paintChip(); } };
export function openEarthAt(el) { el.dataset.earthOpen = '1'; near = el; toggle(); }
async function toggle() {
  if (pop && !pop.hidden) { close(); return; }
  pop ??= h('div', { id: 'earth-pop', role: 'dialog', hidden: true, onclick: (e) => e.stopPropagation() });
  if (!pop.isConnected) document.body.append(pop);
  pop.hidden = false;
  paintChip();
  place();
  if (!earth.list.length) {
    pop.replaceChildren(head(), h('div', { class: 'muted ep-note' }, t('Loading the list from NASA …')));
    try { await loadCatalog(); } catch (e) { pop.replaceChildren(head(), h('div', { class: 'muted ep-note' }, t('NASA is not answering right now ({e})', { e: e.message }))); return; }
  }
  fill();
}
function place() {
  const r = (near ?? btn).getBoundingClientRect(), under = near && near !== btn;
  pop.classList.toggle('under', !!under);
  pop.style.top = under ? `${r.bottom + 6}px` : '';
  if (under) { pop.style.bottom = 'auto'; pop.style.left = `${Math.max(8, Math.min(r.left, innerWidth - pop.offsetWidth - 8))}px`; return; }
  pop.style.left = `${r.right + 8}px`;
  pop.style.bottom = `${Math.max(8, innerHeight - r.bottom)}px`;
}
const head = () => h('div', { class: 'ep-head' },
  h('div', {}, h('strong', {}, t('Earth data')), h('div', { class: 'muted' }, t('Real images and measurements from weather and Earth satellites'))),
  iconButton('x', t('Close'), close));

function fill() {
  if (!pop || pop.hidden) return;
  const l = earth.layer;
  const grid = h('div', { class: 'ep-grid' }, ...earth.list.map((x) => h('button', {
    type: 'button', class: 'ep-item', 'aria-pressed': String(l?.id === x.id), title: t(x.what),
    onclick: () => setEarthLayer(l?.id === x.id ? null : x.id),
  }, icon(x.icon, 16), h('span', {}, t(x.name)))));
  const parts = [head(), grid];
  if (l) parts.push(details(l));
  pop.replaceChildren(...parts);
  place();
}

function details(l) {
  const date = dayOf(l), part = partFor(l, date);
  const box = h('div', { class: 'ep-detail' });
  const when = l.live
    ? t('Newest image {time}, a new one {every}', { time: niceTime(l.parts[0].latest), every: t(l.every) })
    : (l.stack ?? 1) > 1
      ? (l.stack === 2 ? t('{date}, gaps filled from the day before', { date: nice(date) }) : t('{date}, gaps filled from the {n} days before', { date: nice(date), n: l.stack - 1 }))
      : t('Image from {date}', { date: nice(date) });
  box.append(
    h('div', { class: 'ep-what' }, t(l.what)),
    h('div', { class: 'ep-when' }, icon('info', 14), h('span', {}, when)),
    h('div', { class: 'muted ep-src' }, `${l.live ? l.parts.map((p) => p.by).join(', ') : part.by} · ${t('about {res} per pixel', { res: l.res })} · ${t(l.every)} · ${part.credit ?? 'NASA GIBS'}`),
  );
  const leg = h('div', { class: 'ep-legend' });
  box.append(leg);
  if (part.cm) legend(part.cm).then((g) => { if (g) leg.replaceChildren(h('div', { class: 'ep-bar', style: `background: linear-gradient(90deg, ${g.colors.join(',')})` }), h('div', { class: 'ep-scale' }, h('span', {}, g.min), h('span', { class: 'muted' }, t(g.title) + (g.units ? ` (${g.units})` : '')), h('span', {}, g.max))); });
  if (!l.live) {
    const min = oldest(l), max = newest(l);
    const picker = (value, set) => {
      let typed = false, soon = 0;
      const field = h('input', { type: 'date', min, max, value, onpointerdown: () => { typed = false; }, onkeydown: (e) => { if (e.key === 'Enter') go(); else typed = true; },
        onchange: () => { clearTimeout(soon); if (typed) soon = setTimeout(go, 1200); else go(); } });
      const go = () => { clearTimeout(soon); if (field.isConnected && field.value !== value && field.validity.valid) set(field.value || null); };
      return field;
    };
    box.append(
      h('div', { class: 'ep-row' },
        h('span', { class: 'ep-label' }, earth.compare ? t('Right') : t('Day')),
        iconButton('chevron-left', t('Day before'), () => setEarthDate(shift(date, -1)), { disabled: date <= min }),
        picker(date, setEarthDate),
        iconButton('chevron-right', t('Next day'), () => setEarthDate(shift(date, 1)), { disabled: date >= max }),
        h('button', { type: 'button', class: 'chip', 'aria-pressed': String(!earth.date), onclick: () => setEarthDate(null) }, t('Newest'))),
      earth.compare
        ? h('div', { class: 'ep-row' },
          h('span', { class: 'ep-label' }, t('Left')),
          iconButton('chevron-left', t('Day before'), () => setCompare(shift(earth.compare, -1)), { disabled: earth.compare <= min }),
          picker(earth.compare, setCompare),
          iconButton('chevron-right', t('Next day'), () => setCompare(shift(earth.compare, 1)), { disabled: earth.compare >= max }),
          h('button', { type: 'button', class: 'chip', onclick: () => setCompare(null) }, t('End')))
        : h('div', { class: 'ep-row' }, h('button', { type: 'button', class: 'chip ep-compare', title: t('Left side an older day, right side this one. Drag the line on the globe.'), onclick: () => setCompare(shift(date, -365)) }, icon('maximize-2', 14), t('Compare with a year ago'))),
    );
  }
  box.append(h('label', { class: 'ep-row ep-opacity' }, h('span', { class: 'ep-label' }, t('Strength')),
    h('input', { type: 'range', min: 0.2, max: 1, step: 0.05, value: earth.opacity, oninput: (e) => setOpacity(Number(e.target.value)) })));
  if (part.cm || l.live) box.append(h('div', { class: 'muted ep-tip' }, t('Move the mouse over the globe to read the value (bottom bar).')));
  return box;
}

async function legend(cm) {
  if (!legends.has(cm)) legends.set(cm, api(`/api/earth/legend?cm=${encodeURIComponent(cm)}`).catch(() => { legends.delete(cm); return null; }));
  return legends.get(cm);
}

let line;
function paintLine() {
  const on = !!(earth.layer && earth.compare && !earth.layer.live);
  if (!line && on) {
    line = h('div', { id: 'earth-split', title: t('Drag to compare') }, h('span', {}, icon('chevron-left', 14), icon('chevron-right', 14)));
    $('globe').after(line);
    line.addEventListener('pointerdown', (e) => {
      line.setPointerCapture(e.pointerId);
      const move = (ev) => { const r = $('globe').getBoundingClientRect(); setSplit((ev.clientX - r.left) / r.width); place2(); };
      line.addEventListener('pointermove', move);
      line.addEventListener('pointerup', () => line.removeEventListener('pointermove', move), { once: true });
    });
  }
  if (line) { line.hidden = !on; place2(); }
  if (on) labels();
}
function place2() { const r = $('globe').getBoundingClientRect(); line.style.left = `${r.left + r.width * earth.split}px`; line.style.top = `${r.top}px`; line.style.height = `${r.height}px`; }
function labels() {
  line.dataset.left = nice(earth.compare);
  line.dataset.right = nice(dayOf(earth.layer));
}

const local = (s) => s.replace(/(-?\d+(?:\.\d+)?)(e[+-]?\d+)?/gi, (m, n, exp) => (exp ? m : fmt(Number(n), (n.split('.')[1] ?? '').length)));
let out, timer = 0, ask = 0;
export function hoverEarth(lat, lon, xFrac) {
  out ??= (() => { const s = h('span', { id: 'earth-value' }); $('credits').before(s); return s; })();
  clearTimeout(timer); ask++;
  const l = earth.layer;
  if (lat == null || !l || !stackFor(l, dayOf(l)).some((s) => s.part.cm)) { out.textContent = ''; return; }
  timer = setTimeout(async () => {
    const n = ++ask;
    const v = await valueAt(lat, lon, xFrac);
    if (n !== ask) return;
    out.textContent = v ? `${t(v.title)}: ${local(v.value)}${v.units ? ` ${v.units}` : ''} · ${v.time.length > 10 ? niceTime(v.time) : nice(v.time)}` : t('{name}: no value here', { name: t(l.name) });
  }, 300);
}

export function initEarthUI() {
  onEarth(() => {
    btn?.setAttribute('aria-pressed', String(!!earth.layer));
    fill();
    paintLine();
    paintChip();
    rowPaint();
    clearTimeout(timer); ask++;
    if (out && !earth.layer) out.textContent = '';
  });
  addEventListener('resize', () => { if (line && !line.hidden) place2(); if (pop && !pop.hidden) place(); paintChip(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
  const outside = (e) => { if (pop && !pop.hidden && !e.composedPath().some((x) => x === pop || x === btn || x.dataset?.earthOpen)) close(); };
  document.addEventListener('pointerdown', outside, true);
  document.addEventListener('wheel', outside, { capture: true, passive: true });
  new ResizeObserver(() => paintChip()).observe(document.body);
  setInterval(() => { if (chip && !chip.hidden) paintChip(); }, 1500);
}
