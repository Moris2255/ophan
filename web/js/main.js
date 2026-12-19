// Start: setzt alles zusammen und hält die Karte in Bewegung.
import { camera, getView, render, scene } from './globe.js';
import { layers } from './layers/index.js';
import { placeLabels } from './layers/layer.js';
import { clear, select, selection, tickSelection } from './selection.js';
import { setTool, tool, toolClick, toolMove } from './tools.js';
import { closeBig, initDetails } from './ui/details.js';
import { initFinder } from './ui/finder.js';
import { initPrograms } from './ui/programs.js';
import { initSearch } from './ui/search.js';
import { initSidebar } from './ui/sidebar.js';
import { initToolbar, showCoord } from './ui/toolbar.js';
import { initBars } from './ui/bars.js';
import { initWeather } from './ui/weather.js';
import { initAlerts } from './ui/alerts.js';
import { initAnalyst } from './ui/analyst.js';
import { hoverEarth, initEarthUI } from './ui/earth.js';
import { initEarth } from './earth.js';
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
initAlerts();
initAnalyst();
initSearch();
for (const l of layers) { l.refresh(); l.start(); }
initPrograms();
initEarth();

// ---------- Maus ----------
const hits = (pos) => { const id = scene.pick(pos, 9, 9)?.id; return id?.layer ? id : null; };
const input = new C.ScreenSpaceEventHandler(scene.canvas);
input.setInputAction(({ position }) => {
  if (tool.active) return toolClick(position);
  const hit = hits(position);
  if (hit) select(hit.layer, hit.it); else clear();
}, C.ScreenSpaceEventType.LEFT_CLICK);

const tip = document.getElementById('tip');
let mouse = null, pressed = false;
input.setInputAction(({ endPosition }) => { mouse = C.Cartesian2.clone(endPosition); if (tool.active) toolMove(endPosition); }, C.ScreenSpaceEventType.MOUSE_MOVE);
scene.canvas.addEventListener('pointerdown', () => { pressed = true; tip.hidden = true; });
window.addEventListener('pointerup', () => { pressed = false; });
scene.canvas.addEventListener('pointerleave', () => { mouse = null; tip.hidden = true; showCoord(null); hoverEarth(null); });

setInterval(() => { // Name unter dem Mauszeiger
  if (!mouse || pressed || document.hidden) return;
  const pos = mouse;
  mouse = null;
  const ground = camera.pickEllipsoid(pos), c = ground && C.Cartographic.fromCartesian(ground);
  showCoord(c && C.Math.toDegrees(c.latitude), c && C.Math.toDegrees(c.longitude));
  hoverEarth(c && C.Math.toDegrees(c.latitude), c && C.Math.toDegrees(c.longitude), pos.x / scene.canvas.clientWidth);
  if (tool.active) return;
  const hit = hits(pos);
  scene.canvas.style.cursor = hit ? 'pointer' : '';
  tip.hidden = !hit || hit.it === selection.it;
  if (!tip.hidden) {
    tip.textContent = hit.layer.resultName?.(hit.it) ?? hit.layer.label(hit.it);
    tip.style.transform = `translate(${Math.round(pos.x + 14)}px, ${Math.round(pos.y + 14)}px)`;
  }
}, 80);

document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || e.target.closest?.('input, dialog')) return;
  if (tool.active) setTool(tool.active); else if (!closeBig()) clear(); // erst die große Kamera zu, dann die Auswahl
});

// ---------- Bewegung ----------
let lastLabels = 0;
setInterval(() => {
  if (document.hidden) return;
  const now = Date.now(), view = getView();
  let draw = false;
  for (const l of layers) draw = l.tick(now, view) || draw;
  draw = tickSelection(now, view) || draw;
  if (now - lastLabels > 600) { lastLabels = now; placeLabels(layers, view); draw = true; }
  if (!draw) return;
  for (const l of layers) if (l.on && l.labels && l.moves) l.moveLabels();
  render();
}, 50);

document.body.classList.add('ready');
