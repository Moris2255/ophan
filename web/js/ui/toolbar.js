// Knöpfe auf der Karte, Kompass und Statuszeile.
import { home, north, zoom } from '../control.js';
import { camera, getView, setDaylight, setLabels } from '../globe.js';
import { clearDrawings, gridOn, hasDrawings, onTool, setGrid, setTool, tool } from '../tools.js';
import { coord, distText, h, iconButton, store } from '../util.js';

const $ = (id) => document.getElementById(id);

export function initToolbar() {
  const toggle = (name, title, isOn, set) => {
    const b = iconButton(name, title, () => { set(!isOn()); b.setAttribute('aria-pressed', isOn()); });
    b.setAttribute('aria-pressed', isOn());
    return b;
  };
  const measure = iconButton('ruler', 'Measure distance', () => setTool('measure'));
  const circle = iconButton('circle-dashed', 'Draw radius', () => setTool('circle'));
  const trash = iconButton('trash-2', 'Clear drawings', clearDrawings);
  const paintTools = () => {
    measure.setAttribute('aria-pressed', tool.active === 'measure');
    circle.setAttribute('aria-pressed', tool.active === 'circle');
    trash.hidden = !hasDrawings();
    $('hint').hidden = !tool.active;
    $('hint').textContent = tool.active === 'measure' ? 'Click points, Esc to finish' : 'Click the centre, then the edge, Esc to finish';
  };
  onTool(paintTools);

  setGrid(store.get('grid', false));
  $('tools').append(
    h('div', { class: 'tool-group' },
      toggle('tag', 'Places and borders', () => store.get('labels', true), setLabels),
      toggle('grid-3x3', 'Grid', gridOn, setGrid),
      toggle('sun-moon', 'Day and night', () => store.get('daylight', false), setDaylight)),
    h('div', { class: 'tool-group' }, measure, circle, trash),
    h('div', { class: 'tool-group', id: 'tools-own', hidden: true }));
  paintTools();

  const compass = iconButton('navigation', 'Face north', north);
  compass.classList.add('compass');
  $('zoom').append(h('div', { class: 'tool-group' }, compass, iconButton('house', 'Whole Earth', () => home())),
    h('div', { class: 'tool-group' }, iconButton('plus', 'Zoom in', () => zoom(0.5)), iconButton('minus', 'Zoom out', () => zoom(2))));
  const needle = compass.querySelector('svg');
  const follow = () => { needle.style.transform = `rotate(${-camera.heading - Math.PI / 4}rad)`; };
  camera.percentageChanged = 0.01;
  camera.changed.addEventListener(follow);
  camera.moveEnd.addEventListener(follow);
  follow();

  const time = () => {
    const d = new Date();
    $('time').textContent = d.toLocaleTimeString('en-GB');
    $('utc').textContent = `${d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}, ${d.toISOString().slice(11, 16)} UTC`;
    $('height').textContent = `Distance ${distText(getView().dist)}`;
  };
  time();
  setInterval(() => { if (!document.hidden) time(); }, 1000);
}

export function showCoord(lat, lon) { $('coord').textContent = lat == null ? '' : coord(lat, lon); }
