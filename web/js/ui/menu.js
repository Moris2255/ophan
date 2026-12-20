import { icon } from '../icons.js';
import { h } from '../util.js';

let open = null;
export function closeContext() {
  if (!open) return;
  const { el, off, closed } = open;
  open = null;
  el.remove();
  off();
  closed?.();
}

export const entry = (name, text, onclick, extra = {}) => h('button', { type: 'button', class: 'cx-item', role: 'menuitem', onclick: () => { closeContext(); onclick(); }, ...extra }, icon(name, 15), h('span', {}, text));

export function contextMenu(x, y, parts, { home = document.body, closed } = {}) {
  closeContext();
  const el = h('div', { class: 'cx', role: 'menu', oncontextmenu: (e) => e.preventDefault() }, ...parts.filter(Boolean));
  home.append(el);
  el.style.left = `${Math.max(6, Math.min(x, innerWidth - el.offsetWidth - 6))}px`;
  el.style.top = `${Math.max(6, y + el.offsetHeight + 6 > innerHeight ? y - el.offsetHeight : y)}px`;
  const outside = (e) => { if (!el.contains(e.target)) closeContext(); };
  const esc = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeContext(); } };
  document.addEventListener('pointerdown', outside, true);
  document.addEventListener('keydown', esc, true);
  addEventListener('blur', closeContext);
  open = { el, closed, off() { document.removeEventListener('pointerdown', outside, true); document.removeEventListener('keydown', esc, true); removeEventListener('blur', closeContext); } };
  return el;
}
