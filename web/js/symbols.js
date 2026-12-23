import { iconPaths } from './icons.js';

const uri = (svg) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
const svg = (body, box = 24, px = 36) => uri(`<svg xmlns="http://www.w3.org/2000/svg" width="${px}" height="${px}" viewBox="0 0 ${box} ${box}">${body}</svg>`);

const SHAPES = {
  plane: 'M20.5 16v-2l-7-4.7V4c0-.9-.7-2-1.5-2s-1.5 1.1-1.5 2v5.3l-7 4.7v2l7-2.2V19l-2 1.4V22l3.5-1 3.5 1v-1.6L13.5 19v-5.2z',
  heli: 'M11 2.2h2l.5 6.1 5.4-5.4 1.3 1.3-5.4 5.4c.2.8.2 1.7 0 2.6l5.4 5.4-1.3 1.3-5-5-.9 1v4.6h2v1.7H9v-1.7h2v-4.6l-.9-1-5 5-1.3-1.3 5.4-5.4c-.2-.9-.2-1.8 0-2.6L3.8 4.2l1.3-1.3 5.4 5.4z',
  ship: 'M12 1.5c2.8 2.8 4.2 6 4.2 9.2V21a1.3 1.3 0 0 1-1.3 1.3H9.1a1.3 1.3 0 0 1-1.3-1.3V10.7C7.8 7.5 9.2 4.3 12 1.5z',
};
export const arrow = (shape, color) => svg(`<path d="${SHAPES[shape]}" fill="${color}" stroke="#111418" stroke-width="1.3" stroke-linejoin="round"/>`);

export const tile = (iconName, color) => svg(
  `<rect x="1" y="1" width="30" height="30" rx="5" fill="${color}" stroke="#111418" stroke-width="2"/>` +
  `<g transform="translate(6.5 6.5) scale(.79)" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">${iconPaths(iconName)}</g>`, 32, 36);

export const tileSoon = (iconName, color) => svg(
  `<rect x="2" y="2" width="28" height="28" rx="5" fill="#1C2127" stroke="${color}" stroke-width="2.5" stroke-dasharray="5 3"/>` +
  `<g transform="translate(6.5 6.5) scale(.79)" fill="none" stroke="${color}" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">${iconPaths(iconName)}</g>`, 32, 36);

export const ring = (color) => svg(
  `<circle cx="32" cy="32" r="27" fill="${color}" fill-opacity=".14" stroke="${color}" stroke-width="3"/>` +
  `<path d="M32 1v9M32 54v9M1 32h9M54 32h9" stroke="${color}" stroke-width="3"/>`, 64, 96);
