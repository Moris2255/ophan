// Seitenleisten breiter oder schmaler ziehen. Doppelklick auf den Rand = Standardbreite.
import { store } from '../util.js';
import { t } from '../i18n.js';

const LIMITS = { left: [220, 560], right: [240, 640] };

export function initResize() {
  for (const [side, id] of [['left', 'sidebar'], ['right', 'details']]) {
    const panel = document.getElementById(id);
    const grip = document.createElement('div');
    grip.className = `grip grip-${side}`;
    grip.title = t('Drag to resize, double-click to reset');
    panel.append(grip);
    const set = (w) => {
      if (w == null) { document.body.style.removeProperty(`--${side}`); store.set(`width.${side}`, null); return; }
      const [min, max] = LIMITS[side];
      const v = Math.round(Math.min(max, Math.max(min, w)));
      document.body.style.setProperty(`--${side}`, `${v}px`);
      store.set(`width.${side}`, v);
    };
    const saved = store.get(`width.${side}`, null);
    if (saved) set(saved);
    grip.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      grip.setPointerCapture(e.pointerId);
      const x0 = e.clientX, w0 = panel.getBoundingClientRect().width;
      document.body.classList.add('resizing');
      // Seitenleiste ('left') liegt normal rechts, die Auswahl ('right') gegenüber. In Einstellungen tauschbar.
      // Ein Panel am rechten Rand wird breiter, wenn man nach links zieht.
      const atRight = (side === 'left') !== document.body.classList.contains('side-left');
      const move = (m) => set(atRight ? w0 - (m.clientX - x0) : w0 + m.clientX - x0);
      const up = () => { grip.removeEventListener('pointermove', move); document.body.classList.remove('resizing'); };
      grip.addEventListener('pointermove', move);
      grip.addEventListener('pointerup', up, { once: true });
      grip.addEventListener('pointercancel', up, { once: true });
    });
    grip.addEventListener('dblclick', () => set(null));
  }
}
