import { CONFIG } from '../config.js';
import { describe, flownText, net, setNet, showSpot } from '../flightpaths.js';
import { colorAt, GAP } from '../heights.js';
import { icon } from '../icons.js';
import { t } from '../i18n.js';
import { selection } from '../selection.js';
import { clock, fmt, h } from '../util.js';

const W = 192, H = 58, TOP = 6, NS = 'http://www.w3.org/2000/svg';
const s = (tag, props = {}, ...kids) => { const el = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(props)) el.setAttribute(k, v); el.append(...kids); return el; };
const nice = (v) => { const p = 10 ** Math.floor(Math.log10(Math.max(1, v))); return [1, 1.5, 2, 3, 4, 5, 6, 8, 10].map((x) => x * p).find((x) => x >= v); };
const css = (alt) => `rgb(${colorAt(CONFIG.altitude, alt).join(' ')})`;

function graph(list, i, name, unit, rate, tint) {
  const from = list[0][0], span = Math.max(1, list.at(-1)[0] - from), val = (p) => p[i] * rate, known = list.filter((p) => i === 3 || p[i] > 0), top = nice(Math.max(1, ...known.map(val)) * 1.02);
  const x = (p) => ((p[0] - from) / span) * W, y = (p) => H - (val(p) / top) * (H - TOP), runs = [];
  for (const p of known) { const r = runs.at(-1); if (!r || p[0] - r.at(-1)[0] > GAP) runs.push([p]); else r.push(p); }
  const way = (r) => r.map((p, k) => `${k ? 'L' : 'M'}${x(p).toFixed(1)} ${y(p).toFixed(1)}`).join('');
  const id = `fp-${i}`, paint = tint ? `url(#${id})` : 'var(--accent)';
  const cross = s('line', { y1: 0, y2: H, class: 'fp-cross', visibility: 'hidden' }), knob = s('circle', { r: 4, class: 'fp-knob', visibility: 'hidden' });
  const svg = s('svg', { viewBox: `0 0 ${W} ${H + 1}`, role: 'img', 'aria-label': `${name}: ${fmt(val(list.at(-1)))} ${unit}, ${t('highest {n}', { n: `${fmt(Math.max(...known.map(val), 0))} ${unit}` })}` },
    ...(tint ? [s('defs', {}, s('linearGradient', { id, gradientUnits: 'userSpaceOnUse', x1: 0, x2: 0, y1: H, y2: TOP }, ...Array.from({ length: 9 }, (_, k) => s('stop', { offset: k / 8, 'stop-color': css((top * k) / 8) }))))] : []),
    ...[0, 0.5, 1].map((k) => s('line', { x1: 0, x2: W, y1: H - k * (H - TOP), y2: H - k * (H - TOP), class: 'fp-grid' })),
    ...runs.map((r) => s('path', { d: `${way(r)}L${x(r.at(-1)).toFixed(1)} ${H}L${x(r[0]).toFixed(1)} ${H}Z`, fill: paint, 'fill-opacity': 0.16 })),
    ...runs.map((r) => s('path', { d: way(r), stroke: paint, class: 'fp-line' })), cross, knob);
  const now = h('b', {});
  const el = h('div', { class: 'fp-graph' }, h('div', { class: 'fp-top' }, h('span', { class: 'muted' }, name), now), h('div', { class: 'fp-plot' }, svg, h('span', { class: 'fp-max muted' }, fmt(top))));
  const mark = (p) => {
    const q = p ?? list.at(-1), has = i === 3 || q[i] > 0;
    now.textContent = has ? `${fmt(val(q))} ${unit}` : '–';
    for (const m of [cross, knob]) m.setAttribute('visibility', p && has ? 'visible' : 'hidden');
    if (!p || !has) return;
    cross.setAttribute('x1', x(p)); cross.setAttribute('x2', x(p));
    knob.setAttribute('cx', x(p)); knob.setAttribute('cy', y(p)); knob.setAttribute('fill', tint ? css(p[3]) : 'var(--accent)');
  };
  mark(null);
  return { el, svg, mark };
}

let key = '';
function paint(force = false) {
  const sec = document.getElementById('sec-path'), it = selection.layer?.id === 'flights' ? selection.it : null, list = it?.path?.list ?? [];
  sec.hidden = list.length < 3;
  if (sec.hidden) { key = ''; return; }
  const next = `${it.id}/${list.length}/${list.at(-1)[0]}`, slot = document.getElementById('path-slot');
  if (!force && (next === key || slot.matches(':hover'))) return;
  key = next;
  const { way, time, gaps, from } = flownText(it.path), both = [graph(list, 3, t('Altitude'), 'm', 1, true), graph(list, 4, t('Speed'), 'km/h', 3.6, false)], when = h('span', {}, clock(list.at(-1)[0]));
  const box = h('div', { class: 'fp-graphs' }, ...both.map((g) => g.el), h('div', { class: 'fp-axis muted' }, h('span', {}, clock(list[0][0])), when));
  const move = (e) => {
    const r = both[0].svg.getBoundingClientRect(), want = list[0][0] + Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)) * (list.at(-1)[0] - list[0][0]);
    const p = list.reduce((a, b) => (Math.abs(b[0] - want) < Math.abs(a[0] - want) ? b : a));
    for (const g of both) g.mark(p);
    when.textContent = clock(p[0]);
    box.title = describe(p);
    showSpot(p);
  };
  box.addEventListener('pointermove', move);
  box.addEventListener('pointerleave', () => { for (const g of both) g.mark(null); when.textContent = clock(list.at(-1)[0]); showSpot(null); });
  slot.replaceChildren(box, h('p', { class: 'muted fp-note' }, t(it.path.whole ? 'Flown {km} km in {time} so far.' : 'Known since {at}: {km} km in {time}.', { km: fmt(way / 1000), time, at: clock(from) }), gaps ? ` ${t('Dashed: no signal there.')}` : ''));
}

export function initFlightChart() {
  addEventListener('ophan:path', () => paint());
  setInterval(() => { if (!document.hidden) paint(); }, 1000);
}

export function netSwitch(changed) {
  const sw = h('button', { class: 'tm-switch', type: 'button', role: 'switch', 'aria-label': t('Flight paths of all aircraft'), onclick: () => { setNet(!net.on); changed(); } }, h('span'));
  const stops = CONFIG.altitude, top = stops.at(-1)[0], bar = h('span', { class: 'fp-bar' });
  bar.style.background = `linear-gradient(90deg, ${stops.map(([a, c]) => `${c} ${(a / top) * 100}%`).join(', ')})`;
  const scale = h('div', { class: 'fp-scale' }, bar, h('div', { class: 'muted' }, h('span', {}, '0'), h('span', {}, fmt(top / 2)), h('span', {}, `${fmt(top)} m`)));
  const note = h('p', { class: 'muted' }, t('Colored: measured, grows while Ophan is running. Pale: estimated from the departure airport.'));
  const el = h('div', { class: 'fp-net' }, h('div', { class: 'fp-switch' }, icon('route', 15), h('span', { class: 'name', title: t('Flight paths of all aircraft') }, t('All flight paths')), sw), scale, note);
  const show = () => { sw.classList.toggle('on', net.on); sw.setAttribute('aria-checked', String(net.on)); scale.hidden = note.hidden = !net.on; };
  show();
  return [el, show];
}
