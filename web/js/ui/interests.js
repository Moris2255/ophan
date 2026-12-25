import { icon } from '../icons.js';
import { t } from '../i18n.js';
import { layers } from '../layers/index.js';
import { fmt, h } from '../util.js';

const STEPS = [['off', 'Off', 'Nothing about this topic'], ['less', 'Less', 'Only the biggest stories'], ['normal', 'Normal', 'What several newsrooms report'], ['more', 'More', 'Smaller stories too']];
let panel = null;
export function closeInterests() {
  if (!panel) return;
  document.removeEventListener('pointerdown', panel.outside, true);
  document.removeEventListener('keydown', panel.esc, true);
  removeEventListener('ophan:layers', panel.paint);
  clearInterval(panel.timer);
  panel.el.remove();
  panel = null;
}
export function openInterests(anchor, changed = () => {}) {
  if (panel) return closeInterests();
  const l = layers.find((x) => x.id === 'events'), groups = [...l.groups.values()], done = () => { changed(); paint(); };
  const sw = h('button', { class: 'tm-switch', type: 'button', role: 'switch', 'aria-label': l.name, onclick: () => { l.setOn(!l.on); done(); } }, h('span'));
  const undo = h('button', { type: 'button', class: 'link', onclick: () => { for (const g of groups) l.setAmount(g.id, 'normal'); done(); } }, t('Reset'));
  const rows = groups.map((g) => {
    const dot = h('span', { class: 'swatch' }), n = h('span', { class: 'count' });
    dot.style.background = g.color;
    const chips = STEPS.map(([id, name, title]) => h('button', { class: 'chip', type: 'button', title: t(title), onclick: () => { l.setAmount(g.id, id); if (id !== 'off' && !l.on) l.setOn(true); done(); } }, t(name)));
    const el = h('div', { class: 'in-row', 'data-topic': g.id }, dot, h('span', { class: 'name', title: g.name }, g.name), n, h('div', { class: 'in-steps', role: 'group', 'aria-label': g.name }, ...chips));
    return [el, () => { const now = l.amountOf(g.id); chips.forEach((c, i) => c.setAttribute('aria-pressed', String(STEPS[i][0] === now))); n.textContent = now === 'off' || !l.loaded ? '' : fmt(g.count); el.classList.toggle('off', now === 'off'); }];
  });
  const el = h('div', { class: 'tmenu interests', role: 'dialog', 'aria-label': t('My interests') },
    h('div', { class: 'tm-head' }, icon('newspaper', 16), h('b', {}, t('My interests')), undo, sw),
    h('p', { class: 'muted' }, t('How much do you want to see of each topic?')),
    h('div', { class: 'tm-list' }, ...rows.map((r) => r[0])),
    h('p', { class: 'muted in-note' }, t('Less shows only the biggest stories, More also small ones that a single newsroom reports.')));
  function paint() {
    for (const r of rows) r[1]();
    undo.hidden = groups.every((g) => l.amountOf(g.id) === 'normal');
    sw.classList.toggle('on', l.on);
    sw.setAttribute('aria-checked', String(l.on));
  }
  paint();
  document.body.append(el);
  const r = anchor?.isConnected ? anchor.getBoundingClientRect() : null, seen = r && r.width > 0;
  el.style.left = `${Math.max(8, Math.min(seen ? r.left : (innerWidth - el.offsetWidth) / 2, innerWidth - el.offsetWidth - 8))}px`;
  el.style.top = `${Math.max(8, Math.min(seen ? r.bottom + 6 : (innerHeight - el.offsetHeight) / 2, innerHeight - el.offsetHeight - 8))}px`;
  const outside = (e) => { if (!el.contains(e.target) && !anchor?.contains(e.target)) closeInterests(); };
  const esc = (e) => { if (e.key === 'Escape') closeInterests(); };
  document.addEventListener('pointerdown', outside, true);
  document.addEventListener('keydown', esc, true);
  addEventListener('ophan:layers', paint);
  panel = { el, paint, outside, esc, timer: setInterval(paint, 1500) };
}
