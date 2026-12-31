import { keepGround } from './control.js';
import { getView, pick, render, scene } from './globe.js';
import { layers } from './layers/index.js';
import { placeLabels } from './layers/layer.js';
import { pickMark, tickRelief } from './relief.js';
import { clear, select, selection, tickSelection } from './selection.js';
import { setTool, tool, toolClick, toolMove } from './tools.js';
import { closeBig, initDetails } from './ui/details.js';
import { initFinder } from './ui/finder.js';
import { initPrograms } from './ui/programs.js';
import { initSearch } from './ui/search.js';
import { initSidebar } from './ui/sidebar.js';
import { initToolbar, showCoord } from './ui/toolbar.js';
import { initBars } from './ui/bars.js';
import { initOverview } from './ui/overview.js';
import { initWeather } from './ui/weather.js';
import { hidePin, initAlerts } from './ui/alerts.js';
import { initAnalyst } from './ui/analyst.js';
import { hoverEarth, initEarthUI } from './ui/earth.js';
import { initEarth } from './earth.js';
import { initUpdate } from './ui/update.js';
import { initWelcome } from './ui/welcome.js';
import { initLaunchcast } from './ui/launchcast.js';
import { describe, initFlightPaths, pathUnder, showSpot, tickPaths } from './flightpaths.js';
import { initFlightChart } from './ui/flightchart.js';
import { translatePage } from './i18n.js';

const C = window.Cesium;

translatePage();
initBars();
initSidebar();
initEarthUI();
initToolbar();
initDetails();
initFinder();
initWeather();
initOverview();
initAlerts();
initAnalyst();
initSearch();
for (const l of layers) { l.refresh(); l.start(); }
initPrograms();
initEarth();
initUpdate();
initLaunchcast();
initFlightPaths();
initFlightChart();
initWelcome();

const hits = (pos) => { const id = pickMark(pos); return id?.layer ? id : null; };
const input = new C.ScreenSpaceEventHandler(scene.canvas);
input.setInputAction(({ position }) => {
  if (tool.active) return toolClick(position);
  hidePin();
  const hit = hits(position);
  if (hit) select(hit.layer, hit.it); else clear();
}, C.ScreenSpaceEventType.LEFT_CLICK);

const tip = document.getElementById('tip');
let mouse = null, pressed = false;
input.setInputAction(({ endPosition }) => { mouse = C.Cartesian2.clone(endPosition); if (tool.active) toolMove(endPosition); }, C.ScreenSpaceEventType.MOUSE_MOVE);
scene.canvas.addEventListener('pointerdown', () => { pressed = true; tip.hidden = true; });
window.addEventListener('pointerup', () => { pressed = false; });
scene.canvas.addEventListener('pointerleave', () => { mouse = null; tip.hidden = true; showCoord(null); hoverEarth(null); showSpot(null); });

setInterval(() => {
  if (!mouse || pressed || document.hidden) return;
  const pos = mouse;
  mouse = null;
  const ground = pick(pos), c = ground && C.Cartographic.fromCartesian(ground);
  showCoord(c && C.Math.toDegrees(c.latitude), c && C.Math.toDegrees(c.longitude));
  hoverEarth(c && C.Math.toDegrees(c.latitude), c && C.Math.toDegrees(c.longitude), pos.x / scene.canvas.clientWidth);
  if (tool.active) return;
  const hit = hits(pos), on = hit ? null : pathUnder(pos);
  showSpot(on);
  scene.canvas.style.cursor = hit ? 'pointer' : '';
  tip.hidden = !on && (!hit || hit.it === selection.it);
  if (!tip.hidden) {
    tip.textContent = on ? describe(on) : hit.layer.resultName?.(hit.it) ?? hit.layer.label(hit.it);
    tip.style.transform = `translate(${Math.round(pos.x + 14)}px, ${Math.round(pos.y + 14)}px)`;
  }
}, 80);

const OVERLAYS = '#settings, #welcome, #alerts-pop, #weather-pop, #update-pop, #earth-pop, .tmenu, .cx';
let overlay = false;
window.addEventListener('keydown', () => { overlay = [...document.querySelectorAll(OVERLAYS)].some((el) => el.getClientRects().length); }, true);
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || overlay) return;
  const field = e.target.closest?.('input, textarea, select, dialog, [contenteditable]');
  if (field) { if (field.matches('textarea')) field.blur(); return; }
  if (tool.active) setTool(tool.active); else if (!closeBig() && !hidePin()) clear();
});

let lastLabels = 0;
setInterval(() => {
  if (document.hidden) return;
  const now = Date.now(), view = getView();
  let draw = false;
  for (const l of layers) draw = l.tick(now, view) || draw;
  draw = tickRelief(layers, view, now) || draw;
  keepGround();
  draw = tickSelection(now, view) || draw;
  draw = tickPaths(now, view) || draw;
  if (now - lastLabels > 600) { lastLabels = now; placeLabels(layers, view); draw = true; }
  if (!draw) return;
  for (const l of layers) if (l.on && l.labels && l.moves) l.moveLabels();
  render();
}, 50);

document.body.classList.add('ready');
