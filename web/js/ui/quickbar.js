import { icon } from '../icons.js';
import { t } from '../i18n.js';
import { h, store } from '../util.js';
import { contextMenu, entry } from './menu.js';

const $ = (id) => document.getElementById(id);
const FIRST_OUT = ['events', 'launches', 'lightning', 'severe', 'ships'];
const items = new Map();
let { order = null, shown = {}, numbers = true } = store.get('bar', {});
let sorting = false, panel = null, fitting = 0;

const elements = () => [...$('counts').children];
const isShown = (it) => shown[it.id] ?? it.usual;
const changed = () => !!order || !numbers || Object.keys(shown).length > 0;
const ids = () => { const all = elements(); return [...all.filter((x) => !x.hidden), ...all.filter((x) => x.hidden)].map((x) => x.dataset.bar); };

export function fitCounts() {
  const bar = $('topbar'), all = elements();
  if (!bar.clientWidth) return;
  for (const el of all) el.hidden = false;
  const own = all.filter((el) => items.get(el.dataset.bar)?.own).reverse();
  const early = FIRST_OUT.map((id) => all.find((el) => el.dataset.bar === id)).filter(Boolean);
  const out = order ? [...all].reverse() : [...own, ...early, ...all.filter((x) => !own.includes(x) && !early.includes(x)).reverse()];
  for (const el of out) {
    if (bar.scrollWidth <= bar.clientWidth) break;
    el.hidden = true;
  }
  if (!sorting) panel?.paint();
}
const fitSoon = () => { fitting ||= requestAnimationFrame(() => { fitting = 0; fitCounts(); }); };
const watchBar = new ResizeObserver(fitSoon), watched = new WeakSet();

function arrange() {
  const place = (it) => { const i = order ? order.indexOf(it.id) : -1; return i < 0 ? Infinity : i; };
  const want = [...items.values()].filter(isShown).map((it) => [place(it), it.el]).sort((a, b) => (a[0] === b[0] ? 0 : a[0] - b[0])).map((x) => x[1]);
  const have = elements();
  if (want.length !== have.length || want.some((el, i) => el !== have[i])) $('counts').replaceChildren(...want);
  $('counts').classList.toggle('bare', !numbers);
  $('counts').classList.toggle('empty', !want.length);
  fitSoon();
}
const keep = () => { store.set('bar', { order, shown, numbers }); arrange(); };
const setOrder = (list) => { order = [...list, ...(order ?? []).filter((id) => !list.includes(id))]; keep(); };

function add(id) {
  const list = ids(), el = items.get(id).el;
  let at = elements().filter((x) => !x.hidden).length;
  shown[id] = true;
  do { setOrder([...list.slice(0, at), id, ...list.slice(at)]); fitCounts(); } while (el.hidden && at-- > 0);
}
function remove(id) {
  if (items.get(id).usual) shown[id] = false; else delete shown[id];
  keep();
  fitCounts();
}
function reset() { order = null; shown = {}; numbers = true; keep(); fitCounts(); }

export function addItem(it) {
  it.el.dataset.bar = it.id;
  items.set(it.id, it);
  watchBar.observe(it.el);
  arrange();
  return () => { if (items.get(it.id) === it) items.delete(it.id); watchBar.unobserve(it.el); it.el.remove(); fitSoon(); };
}

export function quickTool(id, name, btn, open) {
  const el = h('button', { class: 'icon-btn quick-tool', type: 'button', title: btn.title, 'aria-label': btn.title, onclick: (e) => { if (open) { e.stopPropagation(); open(el); } else btn.click(); } }, icon(name));
  const same = () => { const on = btn.getAttribute('aria-pressed'); if (on != null) el.setAttribute('aria-pressed', on); el.disabled = btn.disabled; };
  new MutationObserver(same).observe(btn, { attributes: true, attributeFilter: ['aria-pressed', 'disabled'] });
  same();
  addItem({ id: `tool-${id}`, el, name: btn.title, icon: name, usual: false });
  return el;
}

function sortable(box, axis, done) {
  const pos = (e) => (axis === 'x' ? e.clientX : e.clientY);
  const mid = (el) => { const r = el.getBoundingClientRect(); return axis === 'x' ? r.x + r.width / 2 : r.y + r.height / 2; };
  box.addEventListener('pointerdown', (e) => {
    const el = [...box.children].find((x) => x.contains(e.target));
    if (e.button || !el || e.target.closest('[data-still]')) return;
    const from = pos(e);
    let moving = false;
    const end = () => {
      removeEventListener('pointermove', move, true);
      removeEventListener('pointerup', end, true);
      removeEventListener('pointercancel', end, true);
      if (!moving) return;
      sorting = false;
      el.classList.remove('dragged');
      document.body.classList.remove('sorting');
      const quiet = (c) => { c.stopPropagation(); c.preventDefault(); };
      addEventListener('click', quiet, { capture: true, once: true });
      setTimeout(() => removeEventListener('click', quiet, true), 0);
      done([...box.children].map((x) => x.dataset.bar));
      fitCounts();
    };
    const move = (m) => {
      if (!m.buttons) return end();
      const p = pos(m);
      if (!moving) {
        if (Math.abs(p - from) < 6) return;
        moving = sorting = true;
        el.classList.add('dragged');
        document.body.classList.add('sorting');
      }
      if (axis === 'y') {
        const r = box.getBoundingClientRect();
        if (p < r.top + 18) box.scrollTop -= 8; else if (p > r.bottom - 18) box.scrollTop += 8;
      }
      for (let n = box.children.length; n > 0; n--) {
        const all = [...box.children].filter((x) => !x.hidden), i = all.indexOf(el), before = all[i - 1], after = all[i + 1];
        if (after && p > mid(after)) after.after(el); else if (before && p < mid(before)) before.before(el); else break;
      }
    };
    addEventListener('pointermove', move, true);
    addEventListener('pointerup', end, true);
    addEventListener('pointercancel', end, true);
  });
}

function closeBar() {
  if (!panel) return;
  document.removeEventListener('pointerdown', panel.outside, true);
  document.removeEventListener('keydown', panel.esc, true);
  panel.el.remove();
  panel = null;
  edit.setAttribute('aria-expanded', 'false');
}
export function openBar() {
  if (panel) return closeBar();
  const list = h('div', { class: 'tm-list bar-list' }), rest = h('div', { class: 'tm-list bar-rest' });
  const head = h('div', { class: 'tm-head' }, icon('sliders-horizontal', 16), h('b', {}, t('Quick access')));
  const undo = h('button', { type: 'button', class: 'link', onclick: reset }, t('Reset'));
  head.append(undo);
  const sw = h('button', { class: 'tm-switch', type: 'button', role: 'switch', 'aria-label': t('Show numbers'), onclick: () => { numbers = !numbers; keep(); fitCounts(); } }, h('span'));
  const none = h('p', { class: 'muted bar-none' }, t('Nothing in the bar yet.')), sub = h('div', { class: 'tm-sub' }, h('span', { class: 'muted' }, t('You can add')));
  const el = h('div', { class: 'tmenu bar-menu', role: 'dialog', 'aria-label': t('Quick access') }, head,
    h('p', { class: 'muted bar-note' }, t('Drag to sort. If space gets tight, the last ones go first.')), list, none, sub, rest,
    h('div', { class: 'bar-foot' }, h('span', {}, t('Show numbers')), sw));
  const face = (it, ...more) => { const i = icon(it.icon, 15); if (it.tone) i.style.color = it.tone; return [i, h('span', { class: 'name' }, it.name), ...more]; };
  const step = (e, id) => {
    const by = { ArrowUp: -1, ArrowDown: 1 }[e.key];
    if (!by) return;
    e.preventDefault();
    const all = ids(), i = all.indexOf(id), to = i + by;
    if (to < 0 || to >= all.length) return;
    all.splice(i, 1);
    all.splice(to, 0, id);
    setOrder(all);
    fitCounts();
    list.querySelector(`[data-bar="${CSS.escape(id)}"] .tm-pick`)?.focus();
  };
  let key = '';
  const paint = () => {
    const used = ids().map((id) => items.get(id)).filter(Boolean), free = [...items.values()].filter((it) => !isShown(it));
    const now = [numbers, changed(), ...used.map((it) => `${it.id}${it.el.hidden}`), '|', ...free.map((it) => it.id)].join();
    if (now === key) return;
    key = now;
    const top = list.scrollTop, low = rest.scrollTop;
    list.replaceChildren(...used.map((it) => h('div', { class: `tm-row bar-row${it.el.hidden ? ' tight' : ''}`, 'data-bar': it.id },
      h('button', { type: 'button', class: 'tm-pick', title: t('Drag or use the arrow keys'), onkeydown: (e) => step(e, it.id) }, icon('grip-vertical', 14), ...face(it, it.el.hidden ? h('span', { class: 'count' }, t('no room')) : '')),
      h('button', { type: 'button', class: 'icon-btn', 'data-still': '', title: t('Remove from the bar'), 'aria-label': `${t('Remove from the bar')}: ${it.name}`, onclick: () => remove(it.id) }, icon('x', 14)))));
    rest.replaceChildren(...free.map((it) => h('div', { class: 'tm-row' }, h('button', { type: 'button', class: 'tm-pick', title: t('Add to the bar'), onclick: () => add(it.id) }, icon('plus', 14), ...face(it)))));
    list.scrollTop = top;
    rest.scrollTop = low;
    none.hidden = used.length > 0;
    sub.hidden = rest.hidden = !free.length;
    undo.hidden = !changed();
    sw.classList.toggle('on', numbers);
    sw.setAttribute('aria-checked', String(numbers));
  };
  sortable(list, 'y', setOrder);
  document.body.append(el);
  const outside = (e) => { if (!el.contains(e.target) && !edit.contains(e.target)) closeBar(); };
  const esc = (e) => { if (e.key === 'Escape') closeBar(); };
  document.addEventListener('pointerdown', outside, true);
  document.addEventListener('keydown', esc, true);
  panel = { el, paint, outside, esc };
  paint();
  const r = edit.getBoundingClientRect();
  el.style.top = `${(r.bottom || 40) + 6}px`;
  el.style.left = `${Math.max(8, Math.min(r.left, innerWidth - el.offsetWidth - 8))}px`;
  edit.setAttribute('aria-expanded', 'true');
}
const edit = h('button', { id: 'bar-edit', class: 'icon-btn', type: 'button', title: t('Adjust quick access'), 'aria-label': t('Adjust quick access'), 'aria-haspopup': 'true', 'aria-expanded': 'false', onclick: openBar }, icon('sliders-horizontal', 14));

export function initBar() {
  const bar = $('topbar');
  $('counts').after(edit);
  watchBar.observe(bar);
  const watchNew = () => { for (const el of bar.children) if (!watched.has(el) && el.id !== 'clock') { watched.add(el); watchBar.observe(el); } };
  new MutationObserver(() => { watchNew(); fitSoon(); }).observe(bar, { childList: true });
  watchNew();
  sortable($('counts'), 'x', (list) => setOrder([...list.filter((id) => !items.get(id)?.el.hidden), ...list.filter((id) => items.get(id)?.el.hidden)]));
  $('counts').addEventListener('contextmenu', (e) => {
    e.preventDefault();
    const it = items.get(e.target.closest('[data-bar]')?.dataset.bar);
    contextMenu(e.clientX, e.clientY, [it && entry('x', t('Remove from the bar'), () => remove(it.id)), entry('sliders-horizontal', t('Adjust quick access'), () => { closeBar(); openBar(); })]);
  });
}
