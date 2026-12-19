// KLEINE KARTE IN DER GROSSANSICHT: die Straße von oben, die gezeigten Kameras und wohin jede schaut.
// Alle anderen Kameras sind kleine Punkte, ein Klick öffnet sie groß.
import { CONFIG } from '../config.js';
import { api, decodeLine, h, store } from '../util.js';
import { headingOf, norm, roadAt } from '../vision/heading.js';
import { t } from '../i18n.js';

const TILE = 256, RAD = Math.PI / 180;
const project = (lat, lon) => { const s = Math.sin(lat * RAD); return { x: (lon + 180) / 360, y: 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI) }; };
const FAR = 9.5; // weiter lässt sie sich nicht herauszoomen (gut 100 km breit)
let carry = null; // Ausschnitt behalten, wenn man auf der Karte zur nächsten Kamera springt
const DIRS = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];
export const dirName = (deg) => t(DIRS[Math.round(norm(deg) / 45) % 8]);

// ---------- Blickrichtung einer Kamera ----------
const auto = new Map(); // geschätzte Richtungen, nur für diese Sitzung
const own = () => store.get('cam.heading', {}); // von Hand eingestellt
const roadsOf = new Map();
async function roads(cam) {
  if (roadsOf.has(cam.id)) return roadsOf.get(cam.id);
  const d = await api(`/api/cameras/roads?lat=${cam.lat}&lon=${cam.lon}`).catch(() => ({ list: [], later: true }));
  if (!d.later) roadsOf.set(cam.id, d.list);
  return d.list;
}
// Woher: von Hand > vom Betreiber (facing) > aus den Autospuren geschätzt
function look(entry) {
  const { cam } = entry, set = own()[cam.id];
  if (set != null) return { deg: set, how: 'set' };
  if (cam.facing != null) return { deg: cam.facing, how: 'given' };
  const label = cam.g === 'california' ? cam.images?.[0]?.label : null;
  const found = entry.edges?.length ? headingOf(roadAt(entry.edges, cam, label), entry.sight()) : null;
  if (found) auto.set(cam.id, { ...found, how: 'auto' });
  return auto.get(cam.id) ?? null;
}
function words(k, live) {
  if (!k) return live ? t('Finding out where it looks …') : t('Direction unknown');
  if (k.both) return t('Looks {a} or {b}', { a: dirName(k.both[0]), b: dirName(k.both[1]) });
  return t(k.how === 'auto' ? 'Looks about {a}' : 'Looks {a}', { a: dirName(k.deg) });
}

// list() liefert die gezeigten Kameras, die große zuerst: [{ cam, sight(), live, mark: 'main' | 'left' | 'right', say(text) }]
export function createRoadMap(list, { others, pick } = {}) {
  const tiles = new Map();
  let mode = null, view = carry, dots = [], over = null, setting = false, stopped = false, drag = null, raf = 0;
  carry = null;
  const main = () => list()[0];
  const canvas = h('canvas', {}), ctx = canvas.getContext('2d');
  const chip = (text, onclick) => h('button', { type: 'button', class: 'chip', onclick: () => { onclick(); draw(); } }, text);
  const go = (m) => { mode = m; view = null; };
  const fit = chip(t('Shown cameras'), () => go('all')), one = chip(t('This camera'), () => go('one'));
  const set = chip(t('Set direction'), () => { setting = !setting; if (setting) go('one'); });
  const clear = chip(t('Automatic'), () => { const o = own(); delete o[main().cam.id]; store.set('cam.heading', o); });
  const hint = h('span', { class: 'lb-hint' }, t('Click on the map where the camera looks'));
  const el = h('div', { class: 'lb-map' }, canvas, h('div', { class: 'lb-map-bar' }, fit, one, set, clear), hint, h('span', { class: 'lb-credit' }, `${CONFIG.basemaps.satellite.credit} · © OpenStreetMap`));
  const css = (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();

  // Passender Ausschnitt: alle Kameras oder nur die große. Anfangs nur dann alle, wenn man die Straße dabei noch erkennt.
  function home(w, hh, want = mode) {
    if (!want) { const v = home(w, hh, 'all'); return v.z >= 13.5 ? v : home(w, hh, 'one'); }
    const all = want === 'one' ? [main()] : list(), pts = all.map((e) => project(e.cam.lat, e.cam.lon));
    const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y), x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    const room = (px, d) => Math.log2(Math.max(50, px) / TILE / Math.max(d, 1e-9));
    return { x: (x0 + x1) / 2, y: (y0 + y1) / 2, z: Math.min(17.3, room(w - 170, x1 - x0), room(hh - 120, y1 - y0)) };
  }
  function tile(z, x, y) {
    const k = `${z}/${x}/${y}`;
    let im = tiles.get(k);
    if (!im) {
      im = new Image();
      im.onload = () => draw();
      im.src = CONFIG.basemaps.satellite.url.replace('{z}', z).replace('{x}', x).replace('{y}', y);
      tiles.set(k, im);
      if (tiles.size > 300) tiles.delete(tiles.keys().next().value);
    }
    return im.complete && im.naturalWidth ? im : null;
  }
  function draw() { if (!raf && !stopped) raf = requestAnimationFrame(() => { raf = 0; paint(); }); }

  function cone(x, y, deg, r, col, sure) {
    const a = (deg - 90) * RAD, g = ctx.createRadialGradient(x, y, 4, x, y, r);
    g.addColorStop(0, col); g.addColorStop(1, 'transparent');
    ctx.beginPath(); ctx.moveTo(x, y); ctx.arc(x, y, r, a - 26 * RAD, a + 26 * RAD); ctx.closePath();
    ctx.globalAlpha = sure ? 0.85 : 0.4; ctx.fillStyle = g; ctx.fill();
    ctx.globalAlpha = sure ? 0.9 : 0.6; ctx.strokeStyle = col; ctx.lineWidth = 1.5; ctx.setLineDash(sure ? [] : [4, 4]); ctx.stroke();
    ctx.setLineDash([]); ctx.globalAlpha = 1;
  }
  function paint() {
    const w = el.clientWidth, hh = el.clientHeight, dpr = devicePixelRatio || 1, all = list();
    if (!w || !hh || !all.length) return;
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(hh * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(hh * dpr); }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = css('--bg'); ctx.fillRect(0, 0, w, hh);
    const v = view ?? home(w, hh), size = TILE * 2 ** v.z, ox = v.x * size - w / 2, oy = v.y * size - hh / 2;
    const at = (lat, lon) => { const p = project(lat, lon); return [p.x * size - ox, p.y * size - oy]; };
    const z = Math.max(2, Math.min(18, Math.round(v.z + Math.log2(dpr)))), n = 2 ** z, s = size / n;
    for (let x = Math.floor(ox / s); x * s < ox + w; x++) for (let y = Math.max(0, Math.floor(oy / s)); y * s < oy + hh && y < n; y++) {
      const im = tile(z, ((x % n) + n) % n, y);
      if (im) ctx.drawImage(im, x * s - ox, y * s - oy, s + 0.5, s + 0.5);
    }
    ctx.fillStyle = css('--bg'); ctx.globalAlpha = 0.3; ctx.fillRect(0, 0, w, hh); // etwas abdunkeln, damit Kegel und Punkte auffallen
    ctx.lineCap = ctx.lineJoin = 'round'; ctx.lineWidth = 2.5; ctx.strokeStyle = css('--note'); ctx.globalAlpha = 0.7;
    for (const e of all) for (const l of e.lines ?? []) { ctx.beginPath(); l.forEach((p, i) => ctx[i ? 'lineTo' : 'moveTo'](...at(p[0], p[1]))); ctx.stroke(); }
    ctx.globalAlpha = 1; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    const looks = all.map(look);
    // Alle anderen Kameras im Ausschnitt
    const here = new Set(all.map((e) => e.cam.id)), r = v.z < 11 ? 2.5 : v.z < 13 ? 3.5 : 4.5;
    dots = [];
    for (const c of others?.() ?? []) {
      const [x, y] = at(c.lat, c.lon);
      if (x < -5 || y < -5 || x > w + 5 || y > hh + 5) continue;
      dots.push({ cam: c, x, y });
      if (here.has(c.id)) continue;
      const d = own()[c.id] ?? c.facing ?? auto.get(c.id)?.deg;
      if (d != null && v.z >= 13.5) cone(x, y, d, 34, css('--text'), false);
      ctx.beginPath(); ctx.arc(x, y, over?.id === c.id ? r + 2 : r, 0, 7); ctx.fillStyle = CONFIG.colors.cameras; ctx.fill(); ctx.lineWidth = 1.2; ctx.strokeStyle = css('--text'); ctx.stroke();
    }
    const cr = Math.min(1, hh / 260) * (v.z < 12 ? 0.5 : 1); // flache Karte oder weit draußen: kleinere Kegel
    const [mx, my] = at(all[0].cam.lat, all[0].cam.lon);
    for (let i = all.length - 1; i >= 0; i--) { // die große Kamera zuletzt, damit sie oben liegt
      const e = all[i], k = looks[i], [x, y] = at(e.cam.lat, e.cam.lon), big = i === 0, col = css(big ? '--accent' : '--text');
      e.say(words(k, e.live));
      for (const d of k ? k.both ?? [k.deg] : []) cone(x, y, d, (big ? 84 : 62) * cr, col, !k.both);
      ctx.beginPath(); ctx.arc(x, y, big ? 7 : 5.5, 0, 7); ctx.fillStyle = col; ctx.fill(); ctx.lineWidth = 2; ctx.strokeStyle = css('--bg'); ctx.stroke();
      if (!big && Math.abs(x - mx) < 90 && Math.abs(y - my) < 44) continue; // zu dicht: nur das Schild der großen Kamera
      // Schild auf die Seite, auf der kein Kegel ist
      const name = { main: t('This camera'), left: t('Left picture'), right: t('Right picture') }[e.mark];
      const north = k?.deg != null && Math.cos(k.deg * RAD) > 0.3, ly = north || y < 46 ? y + 14 : y - 34;
      ctx.font = `${big ? 600 : 400} 12px ${css('--font')}`;
      const tw = ctx.measureText(name).width + 12;
      ctx.fillStyle = css('--bg'); ctx.globalAlpha = 0.82; ctx.beginPath(); ctx.roundRect(x - tw / 2, ly, tw, 20, 3); ctx.fill(); ctx.globalAlpha = 1;
      ctx.fillStyle = css('--text'); ctx.fillText(name, x, ly + 10.5);
    }
    const tipOf = over && dots.find((d) => d.cam.id === over.id);
    if (tipOf) { // Name unter der Maus
      const more = dots.filter((d) => Math.hypot(d.x - tipOf.x, d.y - tipOf.y) < 3).length - 1, name = over.name + (more > 0 ? ` +${more}` : '');
      ctx.font = `400 12px ${css('--font')}`;
      const tw = ctx.measureText(name).width + 12, x = Math.max(tw / 2 + 4, Math.min(w - tw / 2 - 4, tipOf.x)), y = tipOf.y > 40 ? tipOf.y - 32 : tipOf.y + 12;
      ctx.fillStyle = css('--panel'); ctx.beginPath(); ctx.roundRect(x - tw / 2, y, tw, 20, 3); ctx.fill(); ctx.lineWidth = 1; ctx.strokeStyle = css('--line'); ctx.stroke();
      ctx.fillStyle = css('--text'); ctx.fillText(name, x, y + 10.5);
    }
    ctx.fillStyle = css('--text'); ctx.font = `600 12px ${css('--font')}`; ctx.fillText('N', w - 20, 30); // Norden ist oben
    ctx.beginPath(); ctx.moveTo(w - 20, 9); ctx.lineTo(w - 25, 21); ctx.lineTo(w - 15, 21); ctx.closePath(); ctx.fill();
    fit.hidden = one.hidden = all.length < 2;
    const now = mode ?? (home(w, hh, 'all').z >= 13.5 ? 'all' : 'one');
    fit.setAttribute('aria-pressed', now === 'all' && !view); one.setAttribute('aria-pressed', now === 'one' && !view);
    set.setAttribute('aria-pressed', setting); clear.hidden = own()[all[0].cam.id] == null;
    el.classList.toggle('setting', setting); hint.hidden = !setting;
    el.shown = { v, dots, cams: all.map((e, i) => ({ mark: e.mark, id: e.cam.id, at: at(e.cam.lat, e.cam.lon).map(Math.round), look: looks[i], sight: e.sight() })) }; // für Klicks und Tests
  }
  const keep = () => (view ??= home(el.clientWidth, el.clientHeight));
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    const v = keep(), px = e.offsetX - el.clientWidth / 2, py = e.offsetY - el.clientHeight / 2, z = Math.max(Math.min(FAR, v.z), Math.min(19.5, v.z - e.deltaY / 300));
    const a = TILE * 2 ** v.z, b = TILE * 2 ** z;
    view = { x: v.x + px / a - px / b, y: v.y + py / a - py / b, z };
    draw();
  }, { passive: false });
  canvas.addEventListener('pointerdown', (e) => {
    if (setting) { // Klickpunkt gegen die Kamera, Norden ist oben
      const [x, y] = el.shown.cams[0].at, dx = e.offsetX - x, dy = e.offsetY - y;
      if (Math.hypot(dx, dy) < 8) return; // auf den Punkt selbst geklickt: keine Richtung
      store.set('cam.heading', { ...own(), [main().cam.id]: Math.round(norm(Math.atan2(dx, -dy) / RAD)) });
      setting = false; draw(); return;
    }
    canvas.setPointerCapture(e.pointerId);
    drag = { x: e.clientX, y: e.clientY, v: { ...(view ?? home(el.clientWidth, el.clientHeight)) } };
  });
  // Kamera unter der Maus. Stehen mehrere am selben Mast, kommt bei jedem Klick die nächste dran.
  function under(x, y) {
    const near = dots.map((d) => ({ d, m: Math.hypot(d.x - x, d.y - y) })).filter((n) => n.m < 12).sort((a, b) => a.m - b.m)[0]?.d;
    if (!near) return null;
    const mast = dots.filter((d) => Math.hypot(d.x - near.x, d.y - near.y) < 3), i = mast.findIndex((d) => d.cam.id === main().cam.id);
    const cam = mast[(i + 1) % mast.length].cam;
    return cam.id === main().cam.id ? null : cam;
  }
  canvas.addEventListener('pointerleave', () => { over = null; draw(); });
  canvas.addEventListener('pointermove', (e) => {
    if (!drag) {
      const c = setting ? null : under(e.offsetX, e.offsetY);
      if (c !== over) { over = c; canvas.style.cursor = c ? 'pointer' : ''; draw(); }
      return;
    }
    if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 4 && !drag.moved) return;
    drag.moved = true;
    const s = TILE * 2 ** drag.v.z;
    view = { ...drag.v, x: drag.v.x - (e.clientX - drag.x) / s, y: drag.v.y - (e.clientY - drag.y) / s };
    draw();
  });
  canvas.addEventListener('pointercancel', () => { drag = null; });
  canvas.addEventListener('pointerup', (e) => {
    const c = drag && !drag.moved ? under(e.offsetX, e.offsetY) : null;
    drag = null;
    if (c && pick) { carry = { ...keep() }; pick(c); }
  });

  function load() { // Straßen zu allen gezeigten Kameras holen
    for (const e of list()) if (!e.edges && !e.asking) {
      e.asking = true;
      roads(e.cam).then((edges) => {
        if (!edges.length) { setTimeout(() => { e.asking = false; }, 65000); return; }
        e.edges = edges;
        const near = roadAt(edges, e.cam)?.name;
        e.lines = near ? edges.filter((x) => x.names[0] === near && !x.link).map((x) => { const f = decodeLine(x.line, 6); return f.flatMap((v, i) => (i % 2 ? [] : [[v, f[i + 1]]])); }) : [];
        draw();
      });
    }
  }
  const refresh = () => { load(); draw(); };
  const tick = setInterval(refresh, 1000), size = new ResizeObserver(draw);
  size.observe(el);
  refresh();
  return { el, draw: refresh, stop() { stopped = true; clearInterval(tick); size.disconnect(); cancelAnimationFrame(raf); } };
}
