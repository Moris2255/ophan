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
  const measure = iconButton('ruler', 'Entfernung messen', () => setTool('measure'));
  const circle = iconButton('circle-dashed', 'Umkreis zeichnen', () => setTool('circle'));
  const trash = iconButton('trash-2', 'Zeichnungen löschen', clearDrawings);
  const paintTools = () => {
    measure.setAttribute('aria-pressed', tool.active === 'measure');
    circle.setAttribute('aria-pressed', tool.active === 'circle');
    trash.hidden = !hasDrawings();
    $('hint').hidden = !tool.active;
    $('hint').textContent = tool.active === 'measure' ? 'Punkte anklicken, Esc zum Beenden' : 'Erst Mitte, dann Rand anklicken, Esc zum Beenden';
  };
  onTool(paintTools);

  setGrid(store.get('grid', false));
  $('tools').append(
    h('div', { class: 'tool-group' },
      toggle('tag', 'Orte und Grenzen', () => store.get('labels', true), setLabels),
      toggle('grid-3x3', 'Gradnetz', gridOn, setGrid),
      toggle('sun-moon', 'Tag und Nacht', () => store.get('daylight', false), setDaylight)),
    h('div', { class: 'tool-group' }, measure, circle, trash),
    h('div', { class: 'tool-group', id: 'tools-own', hidden: true }));
  paintTools();

  const compass = iconButton('navigation', 'Nach Norden ausrichten', north);
  compass.classList.add('compass');
  $('zoom').append(h('div', { class: 'tool-group' }, compass, iconButton('house', 'Ganze Erde', () => home())),
    h('div', { class: 'tool-group' }, iconButton('plus', 'Näher ran', () => zoom(0.5)), iconButton('minus', 'Weiter weg', () => zoom(2))));
  const needle = compass.querySelector('svg');
  const follow = () => { needle.style.transform = `rotate(${-camera.heading - Math.PI / 4}rad)`; };
  camera.percentageChanged = 0.01;
  camera.changed.addEventListener(follow);
  camera.moveEnd.addEventListener(follow);
  follow();

  const time = () => {
    const d = new Date();
    $('time').textContent = d.toLocaleTimeString('de-DE');
    $('utc').textContent = `${d.toLocaleDateString('de-DE', { day: 'numeric', month: 'short' })}, ${d.toISOString().slice(11, 16)} UTC`;
    $('height').textContent = `Entfernung ${distText(getView().dist)}`;
  };
  time();
  setInterval(() => { if (!document.hidden) time(); }, 1000);
}

export function showCoord(lat, lon) { $('coord').textContent = lat == null ? '' : coord(lat, lon); }
