import { CONFIG } from '../config.js';
import { home, leanBack, north, zoom } from '../control.js';
import { camera, getView, relief, setDaylight, setLabels } from '../globe.js';
import { layers } from '../layers/index.js';
import { flatten, setRelief } from '../relief.js';
import { clearDrawings, gridOn, hasDrawings, onTool, setGrid, setTool, tool } from '../tools.js';
import { coord, distText, h, iconButton, store } from '../util.js';
import { locale, t } from '../i18n.js';
import { newsState, toggleNews } from './news.js';
import { earthButton } from './earth.js';

const $ = (id) => document.getElementById(id);

export function initToolbar() {
  const toggle = (name, title, isOn, set) => {
    const b = iconButton(name, title, () => { set(!isOn()); b.setAttribute('aria-pressed', isOn()); });
    b.setAttribute('aria-pressed', isOn());
    return b;
  };
  const measure = iconButton('ruler', t('Measure distance'), () => setTool('measure'));
  const circle = iconButton('circle-dashed', t('Draw radius'), () => setTool('circle'));
  const trash = iconButton('trash-2', t('Clear drawings'), clearDrawings);
  const paintTools = () => {
    measure.setAttribute('aria-pressed', tool.active === 'measure');
    circle.setAttribute('aria-pressed', tool.active === 'circle');
    trash.hidden = !hasDrawings();
    $('hint').hidden = !tool.active;
    $('hint').textContent = tool.active === 'measure' ? t('Click points, Esc to finish') : t('Click the centre, then the edge, Esc to finish');
  };
  onTool(paintTools);

  let hintUntil = 0;
  const say = (text) => {
    if (tool.active) return;
    $('hint').textContent = text; $('hint').hidden = false;
    hintUntil = Date.now() + 5000;
    setTimeout(() => { if (Date.now() >= hintUntil - 50 && !tool.active) $('hint').hidden = true; }, 5000);
  };
  const real = iconButton('box', t('3D mountains and houses'), () => show3d(!relief.on));
  const show3d = async (on, quiet) => {
    real.disabled = true;
    try {
      await setRelief(on);
      if (!on) flatten(layers);
      if (!quiet) leanBack();
      if (on && !quiet && getView().dist > CONFIG.relief.hint) say(t('Zoom in to see mountains and houses in 3D'));
    } catch { if (!quiet) say(t('3D is not available right now')); }
    real.disabled = false;
    real.setAttribute('aria-pressed', String(relief.on));
  };
  real.setAttribute('aria-pressed', 'false');
  if (store.get('relief', false)) show3d(true, true);

  setGrid(store.get('grid', false));
  $('tools').append(
    h('div', { class: 'tool-group' },
      toggle('tag', t('Places and borders'), () => store.get('labels', true), setLabels),
      toggle('grid-3x3', t('Grid'), gridOn, setGrid),
      real,
      toggle('sun-moon', t('Day and night'), () => store.get('daylight', false), setDaylight),
      earthButton()),
    h('div', { class: 'tool-group' }, measure, circle, trash),
    h('div', { class: 'tool-group' }, toggle('video', t('Live news'), () => newsState().open, () => toggleNews())),
    h('div', { class: 'tool-group', id: 'tools-own', hidden: true }));
  paintTools();

  const compass = iconButton('navigation', t('Face north'), north);
  compass.classList.add('compass');
  $('zoom').append(h('div', { class: 'tool-group' }, compass, iconButton('house', t('Whole Earth'), () => home())),
    h('div', { class: 'tool-group' }, iconButton('plus', t('Zoom in'), () => zoom(0.5)), iconButton('minus', t('Zoom out'), () => zoom(2))));
  const needle = compass.querySelector('svg');
  const follow = () => { needle.style.transform = `rotate(${-camera.heading - Math.PI / 4}rad)`; };
  camera.percentageChanged = 0.01;
  camera.changed.addEventListener(follow);
  camera.moveEnd.addEventListener(follow);
  follow();

  const time = () => {
    const d = new Date();
    $('time').textContent = d.toLocaleTimeString(locale);
    $('utc').textContent = `${d.toLocaleDateString(locale, { day: 'numeric', month: 'short' })}, ${d.toISOString().slice(11, 16)} UTC`;
    $('height').textContent = t('Distance {d}', { d: distText(getView().dist) });
  };
  time();
  setInterval(() => { if (!document.hidden) time(); }, 1000);
}

export function showCoord(lat, lon) { $('coord').textContent = lat == null ? '' : coord(lat, lon); }
