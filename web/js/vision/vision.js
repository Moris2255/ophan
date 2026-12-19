// KAMERA-ANALYSE: Rahmen um Autos, LKW, Busse, Räder und Personen, direkt über dem Kamerabild.
// Bei Live-Video bekommt jedes Fahrzeug eine Nummer, die mitwandert. Anklicken hebt es hervor.
// Bewusst nicht dabei: Gesichter erkennen, Kennzeichen lesen, Leute über Kameras hinweg verfolgen.
import { h, store } from '../util.js';
import { locale, t } from '../i18n.js';
import { Speedometer, regionOf } from './speed.js';
import { Delay, Tracker, kind } from './tracker.js';
import { Sight } from './heading.js';
import { chase, cropOf, fitZoom, glide, panBy, place, zoomAt } from './zoom.js';
import { upscale, upscaler } from './upscale.js';
import { icon } from '../icons.js';

const NAME = { person: [t('Person'), t('People')], bicycle: [t('Bicycle'), t('Bicycles')], car: [t('Car'), t('Cars')], motorcycle: [t('Motorbike'), t('Motorbikes')], bus: [t('Bus'), t('Buses')], truck: [t('Truck'), t('Trucks')] };
const COLOR = { person: '#f2c14e', bicycle: '#5dcaa5', motorcycle: '#5dcaa5', car: '#4fd1e8', bus: '#a99cf5', truck: '#a99cf5' };
const ORDER = ['car', 'truck', 'bus', 'motorcycle', 'bicycle', 'person'];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- Ein Rechenwerk für alle Kameras ----------
let worker = null, ready = null, backend = '', seq = 0;
const waiting = new Map(), watchers = new Set();
export const engine = { state: 'aus', progress: 0, error: '' };
const tell = (patch) => { Object.assign(engine, patch); for (const fn of watchers) fn(); };

function boot() {
  ready ??= (async () => {
    tell({ state: 'laden', progress: 0, error: '' });
    let s = await (await fetch('/api/vision/state?start=1')).json();
    while (!s.ready) {
      if (s.error) throw new Error(s.error);
      tell({ progress: s.have / s.total });
      await sleep(400);
      s = await (await fetch('/api/vision/state')).json();
    }
    tell({ state: 'start', progress: 1 });
    worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
    await new Promise((resolve, reject) => {
      worker.onmessage = ({ data }) => {
        if (data.type === 'ready') { backend = data.backend; resolve(); return; }
        const w = waiting.get(data.id);
        if (!w) { if (data.type === 'error') reject(new Error(data.message)); return; }
        waiting.delete(data.id);
        if (data.type === 'error') w.reject(new Error(data.message)); else w.resolve(data);
      };
      worker.onerror = (e) => reject(new Error(e.message || t('Detection crashed')));
      worker.postMessage({ type: 'load' });
    });
    tell({ state: 'bereit' });
  })().catch((err) => {
    worker?.terminate(); worker = null; ready = null;
    tell({ state: 'fehler', error: err.message });
    throw err;
  });
  return ready;
}
function detect(image, tiles) {
  return new Promise((resolve, reject) => {
    const id = ++seq;
    waiting.set(id, { resolve, reject });
    worker.postMessage({ type: 'detect', id, image, tiles }, [image]);
  });
}

// ---------- Die letzten Videobilder ----------
// Kurzer Vorrat auf der Grafikkarte. Nie mehr als 40 Bilder, bei langem Abstand werden Bilder ausgelassen.
class Reel {
  constructor(maxWidth) { this.maxWidth = maxWidth; this.list = []; this.free = []; }
  get newest() { return this.list[this.list.length - 1]; }
  get size() { return this.list.length; }
  add(video, t, want) {
    if (!video.videoWidth || (this.newest && t - this.newest.t < want / 24)) return;
    const k = Math.min(1, this.maxWidth / video.videoWidth), w = Math.round(video.videoWidth * k), hh = Math.round(video.videoHeight * k);
    const f = this.free.pop() ?? (() => { const c = new OffscreenCanvas(w, hh); return { c, g: c.getContext('2d', { alpha: false }) }; })();
    if (f.c.width !== w || f.c.height !== hh) { f.c.width = w; f.c.height = hh; }
    try { f.g.drawImage(video, 0, 0, w, hh); } catch { return; }
    f.t = t;
    this.list.push(f);
    if (this.list.length > 40) this.free.push(this.list.shift());
  }
  // neuestes Bild, das nicht jünger als T ist; ältere werden wieder frei
  pick(T) {
    while (this.list.length > 1 && this.list[1].t <= T) this.free.push(this.list.shift());
    return this.list[0] ?? null;
  }
  clear() { this.list = []; this.free = []; }
}

// ---------- Anzeige über einem Kamerabild (immer an, kein Schalter) ----------
// where = { lat, lon, name } der Kamera: für Fahrzeugmaße je Land und das Tempolimit der Straße
// mini = kleine Nachbarkamera in der Großansicht: gleiche Erkennung, aber seltener und nur mit kurzer Zeile
export function createVision(stage, where = null, { mini = false } = {}) {
  const canvas = h('canvas', { class: 'vision', hidden: true });
  const ctx = canvas.getContext('2d');
  stage.append(canvas);
  let on = false, lastTime = 0, el = null, shown = [], tracker = null, picked = null, busy = false, again = false, raf = 0, ms = 0, frameAt = 0, failed = '', askedAt = 0, lastShot = 0, showing = null, drawn = [];
  const reel = new Reel(mini ? 640 : 1280), delay = new Delay();
  const sight = new Sight(); // sammelt Autospuren: wohin schaut die Kamera?
  const meter = new Speedometer(regionOf(where?.lat, where?.lon));
  // Einstellung „Tempo an Kameras“: aus, km/h oder mph (Einstellungen → Allgemein)
  let unit = store.get('speedUnit', 'kmh');
  const onUnit = () => { unit = store.get('speedUnit', 'kmh'); };
  addEventListener('ophan:speed-unit', onUnit);
  // Tempolimit der Straße (OpenStreetMap), nur zum Vergleichen: fließt / zäh / Stau
  let limit = null;
  if (where?.lat != null && !mini) fetch(`/api/vision/limit?lat=${where.lat}&lon=${where.lon}&name=${encodeURIComponent(where.name ?? '')}`).then((r) => r.json()).then((d) => { if (d.found) limit = d; }).catch(() => {});
  // Hat jemand die Kamera geschwenkt oder gezoomt? Dann stimmt das Einmessen nicht mehr.
  // Alle 2 s ein winziges Graubild (32 × 18) mit dem ruhigen Hintergrund vergleichen: Autos ändern nur wenig, ein Schwenk fast alles.
  const thumb = new OffscreenCanvas(32, 18), tctx = thumb.getContext('2d', { willReadFrequently: true });
  let bg = null, moving = 0, checkedAt = 0, movedAt = -1e9, moves = 0;
  function panCheck(src, now) {
    if (now - checkedAt < 2000) return;
    checkedAt = now;
    let d;
    try { tctx.drawImage(src, 0, 0, 32, 18); d = tctx.getImageData(0, 0, 32, 18).data; } catch { return; }
    const g = new Float32Array(576);
    for (let i = 0; i < 576; i++) g[i] = (d[i * 4] + d[i * 4 + 1] + d[i * 4 + 2]) / 3;
    if (!bg) { bg = g; return; }
    let changed = 0;
    for (let i = 0; i < 576; i++) if (Math.abs(g[i] - bg[i]) > 28) changed++;
    if (changed / 576 > 0.45) {
      if (++moving >= 2) { meter.reset(); sight.reset(); tracker = new Tracker(); bg = g; moving = 0; movedAt = now; moves++; }
    } else {
      moving = 0;
      for (let i = 0; i < 576; i++) bg[i] = bg[i] * 0.9 + g[i] * 0.1; // langsam mitgehen (Licht, Wolken)
    }
  }
  const km = (v) => (unit === 'mph' ? `~${Math.round(v / 1.609344 / 5) * 5} MPH` : `~${Math.round(v / 5) * 5} KM/H`);
  // Verkehrslage im Verhältnis zum Limit, nur auf schnellen Straßen (in der Stadt stehen Autos an jeder Ampel)
  const flow = (v) => (!limit?.kmh || limit.kmh < 70 ? '' : v >= limit.kmh * 0.75 ? t('FLOWING') : v >= limit.kmh * 0.4 ? t('SLOW') : t('CONGESTED'));

  const isVideo = () => el?.tagName === 'VIDEO';
  // Wo liegt das eigentliche Bild in der Bühne? (Großansicht zeigt es mit Rand)
  function area() { const b = plain(); return b && place(b, room(), view); }
  function plain() { // ohne Zoom
    const s = stage.getBoundingClientRect(), r = el.getBoundingClientRect();
    const nw = el.naturalWidth || el.videoWidth, nh = el.naturalHeight || el.videoHeight;
    if (!nw || !nh) return null;
    const k = Math.min(r.width / nw, r.height / nh), w = nw * k, hh = nh * k;
    return { x: r.left - s.left + (r.width - w) / 2, y: r.top - s.top + (r.height - hh) / 2, w, h: hh };
  }

  // ---------- Zoom im großen Bild ----------
  const START = { z: 1, x: 0.5, y: 0.5 };
  let view = START, sharpOn = store.get('zoom.sharp', true), sharp = null, asking = false, drag = null, dragged = false;
  const room = () => ({ w: stage.clientWidth, h: stage.clientHeight });
  const large = () => !mini && !!stage.closest('.lb-main'); // nur in der Großansicht, sonst würde das Mausrad die Leiste nicht mehr rollen
  const small = (name, label, onclick) => h('button', { type: 'button', class: 'icon-btn', title: label, 'aria-label': label, onclick }, icon(name, 16));
  // Ist ein Fahrzeug angeklickt, zoomt man darauf und das Bild folgt ihm, nur in dieser Kamera und nur solange es zu sehen ist.
  // Selbst verschieben beendet das Folgen, nochmal anklicken setzt es fort.
  // Auto-Zoom (Schalter): zoomt selbst so weit ran, dass das ganze Fahrzeug im Bild bleibt, und wieder ganz raus, sobald es weg ist.
  const FILL = 0.42, WHOLE = 0.9; // so viel der Bühne füllt das Auto beim Auto-Zoom, und so viel höchstens beim Zoomen von Hand
  let chasing = false, chasedAt = 0, auto = !mini && store.get('zoom.auto', false), fill = FILL, goal = 0, leaving = false;
  const aim = () => {
    const v = chasing && picked != null && isVideo() ? tracker.tracks.find((x) => x.id === picked) : null;
    const d = chasing && picked != null ? drawn.find((x) => x.id === picked) ?? (v?.hits > 1 ? tracker.where(v, showing?.t ?? v.t) : null) : null; // kurz verdeckt: mit dem Tempo weiterrechnen
    if (d) return { x: d.x + d.w / 2, y: d.y + d.h / 2, w: d.w, h: d.h, vx: v?.vx, vy: v?.vy };
    return chasing && picked != null && seen ? ahead() : null;
  };
  // Verliert die Erkennung das Fahrzeug mitten im Bild (Brücke, Laster davor), läuft die Ansicht bis zu 1,2 s mit seinem Tempo weiter.
  // Taucht genau dort ein neues, ähnlich großes Fahrzeug auf, ist es dasselbe. Nur in diesem Bild, nie über Kameras hinweg.
  let seen = null;
  const ahead = () => { const dt = Math.max(0, Math.min(1200, (showing?.t ?? seen.t) - seen.t)); return { ...seen, x: seen.x + (seen.vx ?? 0) * dt, y: seen.y + (seen.vy ?? 0) * dt }; };
  function keep(T) {
    const v = tracker.tracks.find((x) => x.id === picked);
    if (v) { if (v.hits > 1) { const b = tracker.where(v, T); seen = { id: v.id, type: v.type, t: T, x: b.x + b.w / 2, y: b.y + b.h / 2, w: b.w, h: b.h, vx: v.vx, vy: v.vy }; } return true; }
    if (!chasing || seen?.id !== picked) return false;
    const p = ahead();
    if (T - seen.t > 1200 || p.x < 0.01 || p.x > 0.99 || p.y < 0.01 || p.y > 0.99) return false; // zu lange weg oder aus dem Bild gefahren
    const off = (x) => Math.hypot(x.x + x.w / 2 - p.x, x.y + x.h / 2 - p.y) / Math.max(p.w, x.w), size = (x) => (x.w * x.h) / (p.w * p.h);
    const same = tracker.tracks.filter((x) => kind(x.type) === kind(p.type) && x.first > seen.t - 900 && off(x) < 1 && size(x) > 0.4 && size(x) < 2.5).sort((x, y) => off(x) - off(y))[0];
    if (same) { picked = same.id; seen = { ...p, id: same.id, t: T }; }
    return true;
  }
  const choose = (id) => { if (id == null && auto && chasing) leaving = view.z > 1; else if (id != null) { leaving = false; fill = FILL; goal = 0; } picked = id; chasing = id != null; };
  function follow(b, ms) {
    const to = !drag && aim();
    if (leaving) {
      const z = glide(view.z, 1, ms);
      view = z < 1.02 ? START : chase(b, room(), { ...view, z }, { x: view.x, y: view.y }, ms);
      if (view.z <= 1) leaving = false;
      return;
    }
    if (!to || (!auto && view.z <= 1)) return;
    const most = fitZoom(b, room(), to, WHOLE);
    let z = Math.min(view.z, most);
    if (auto) { // Ziel erst ändern, wenn das Auto deutlich größer oder kleiner geworden ist, sonst pumpt das Bild
      const want = fitZoom(b, room(), to, fill);
      if (!goal || want / goal > 1.15 || want / goal < 0.87) goal = want;
      z = Math.min(goal, most);
    }
    view = chase(b, room(), { ...view, z: glide(view.z, z, ms) }, to, ms);
  }
  const zoom = (b, mx, my, f) => {
    leaving = false;
    if (auto && aim()) { fill = Math.max(0.08, Math.min(WHOLE, fill * f)); goal = 0; return; } // von Hand nachstellen: Auto größer oder kleiner zeigen
    const p = aim(), a = p && place(b, room(), view);
    view = zoomAt(b, room(), view, p ? a.x + p.x * a.w : mx, p ? a.y + p.y * a.h : my, f);
  };
  const by = (f) => { const b = el && plain(), r = room(); if (b) zoom(b, r.w / 2, r.h / 2, f); };
  const full = h('button', { type: 'button', class: 'chip', title: t('Show the whole picture'), onclick: () => whole() }, t('Whole picture'));
  const whole = () => { view = START; leaving = false; if (auto) chasing = false; }; // sonst zoomt es gleich wieder ran
  const sharpen = h('button', { type: 'button', class: 'chip', onclick: () => { sharpOn = !sharpOn; store.set('zoom.sharp', sharpOn); } }, t('Upscaler'));
  const autoBtn = h('button', { type: 'button', class: 'chip', title: t('Click a vehicle and the picture zooms in so that all of it stays in view. When it is gone, it zooms out again.'), onclick: () => { auto = !auto; store.set('zoom.auto', auto); goal = 0; fill = FILL; if (auto && picked != null) chasing = true; } }, t('Auto zoom'));
  const bar = mini ? null : h('div', { class: 'zoom-bar' }, autoBtn, sharpen, full, small('minus', t('Zoom out'), () => by(1 / 1.5)), small('plus', t('Zoom in'), () => by(1.5)));
  if (bar) stage.append(bar);
  canvas.addEventListener('wheel', (e) => {
    const b = el && large() && plain();
    if (!b) return;
    e.preventDefault();
    zoom(b, e.offsetX, e.offsetY, Math.exp(-e.deltaY / 500));
  }, { passive: false });
  canvas.addEventListener('pointerdown', (e) => { dragged = false; if (e.button === 0 && view.z > 1) { drag = { x: e.clientX, y: e.clientY, view }; canvas.setPointerCapture(e.pointerId); } });
  canvas.addEventListener('pointermove', (e) => {
    const b = drag && el && plain(), dx = drag && e.clientX - drag.x, dy = drag && e.clientY - drag.y;
    if (!b || (!dragged && Math.hypot(dx, dy) < 4)) return;
    dragged = true; chasing = false; leaving = false;
    view = panBy(b, room(), drag.view, dx, dy);
  });
  for (const ev of ['pointerup', 'pointercancel']) canvas.addEventListener(ev, () => { drag = null; });
  canvas.addEventListener('dblclick', () => { if (large()) whole(); });

  // Ausschnitt schärfer rechnen. Gezeigt wird immer das letzte fertige Bild, die Rahmen richten sich nach dessen Moment.
  const blur = () => { sharp?.img.close(); sharp = null; };
  const late = (T) => isVideo() && showing && showing.t - T > 500; // zu alt (z. B. das allererste), sonst springt das Bild zurück
  let reason = ''; // warum gerade nicht geschärft wird
  function better(a, pic, T, now) {
    reason = '';
    if (view.z <= 1 || !sharpOn) { blur(); return null; }
    if (upscaler.failed) { reason = 'failed'; blur(); return null; }
    const W = pic.videoWidth || pic.naturalWidth || pic.width, H = pic.videoHeight || pic.naturalHeight || pic.height, c = cropOf(a, room(), W, H, chasing && picked != null ? 16 : 6); // beim Folgen mehr Rand, das Bild wandert ja weiter
    if (c.w * c.h > upscaler.maxPixels) { reason = 'closer'; blur(); return null; }
    const same = sharp && sharp.T === T && ['x', 'y', 'w', 'h'].every((k) => sharp.c[k] === c[k]);
    if (!same && !asking && !upscaler.busy) {
      const from = el, cars = (isVideo() ? tracker.at(T) : shown).map((d) => ({ x: d.x * W - c.x, y: d.y * H - c.y, w: d.w * W, h: d.h * H }));
      asking = true;
      createImageBitmap(pic, c.x, c.y, c.w, c.h).then((image) => upscale(image, cars)).then((img) => {
        if (!img) return;
        if (!on || from !== el || view.z <= 1 || late(T)) { img.close(); return; }
        blur();
        sharp = { img, c, W, H, T, at: performance.now() };
      }).catch((err) => { upscaler.failed = err.message; }).finally(() => { asking = false; });
    }
    return sharp && (!isVideo() || (now - sharp.at < 1000 && !late(sharp.T))) ? sharp : null;
  }
  const shows = []; // wann kam ein neues Bild auf den Schirm? (für FPS)
  let lastShown = null;
  function fps(T, now) {
    if (T !== lastShown) { lastShown = T; shows.push(now); }
    while (shows.length && shows[0] < now - 2000) shows.shift();
    return shows.length < 2 ? 0 : Math.round(((shows.length - 1) * 1000) / (shows[shows.length - 1] - shows[0]));
  }
  // Grundinformationen unten in der Mitte: Bilder pro Sekunde, Uhrzeit, Zoom
  function info(T, now) {
    const list = [isVideo() && `FPS ${fps(T, now)}`, new Date().toLocaleTimeString(locale), `ZOOM ${view.z.toFixed(1)}×`].filter(Boolean), gap = 18, { w, h: hh } = room();
    ctx.font = '600 13px "Noto Sans Variable", sans-serif';
    const sizes = list.map((s) => ctx.measureText(s).width), tw = sizes.reduce((s, v) => s + v, 0) + gap * (list.length - 1) + 24;
    const free = w - (bar?.offsetWidth ?? 0) - 16, y = tw + 8 > free ? hh - 42 : hh; // kleines Fenster: nach links, zur Not über die Knöpfe
    let x = Math.max(8, Math.min((w - tw) / 2, y < hh ? w : free - tw));
    ctx.fillStyle = 'rgb(8 10 14 / .72)'; ctx.fillRect(x, y - 34, tw, 24);
    ctx.fillStyle = '#e8eef5'; x += 12;
    list.forEach((s, i) => { ctx.fillText(s, x, y - 17.5); x += sizes[i] + gap; });
  }
  function controls() {
    canvas.classList.toggle('zoomed', view.z > 1);
    full.hidden = view.z <= 1;
    if (view.z <= 1) reason = '';
    autoBtn.setAttribute('aria-pressed', String(auto));
    sharpen.setAttribute('aria-pressed', String(sharpOn && !reason));
    const label = reason === 'failed' ? t('Upscaler not available') : reason === 'closer' ? t('Upscaler: zoom in further') : t('Upscaler');
    if (sharpen.textContent !== label) sharpen.textContent = label;
    sharpen.title = reason === 'failed' ? upscaler.failed : t('Sharpens the zoomed picture with AI. It guesses edges, it cannot show details the camera did not see.');
  }

  async function analyse() {
    if (busy) { again = true; return; } // läuft noch fürs alte Bild: danach gleich das neue
    if (!on || !el || !ready || engine.state !== 'bereit') return;
    if (isVideo() ? el.readyState < 2 || !el.videoWidth : !el.complete || !el.naturalWidth) return;
    const src = el, video = isVideo(), now0 = performance.now(), pic = video ? reel.newest : null;
    if (video && (!pic || pic.t === lastShot || (mini && now0 - askedAt < 120))) return; // dieses Bild ist schon geprüft
    busy = true;
    askedAt = now0;
    try {
      // Video: nur das ganze Bild (schnell). Standbild: zusätzlich alle Kacheln (Zeit spielt keine Rolle).
      const shot = pic?.t ?? now0;
      lastShot = shot;
      const r = await detect(await createImageBitmap(pic?.c ?? src), video ? 'none' : 'all');
      if (src !== el || !on) return;
      ms = ms ? ms * 0.8 + r.ms * 0.2 : r.ms;
      failed = '';
      if (video) {
        if (src.currentTime < lastTime) tracker = new Tracker(); // Clip fängt von vorn an: neu zählen
        lastTime = src.currentTime;
        // Die Rahmen gehören zum Moment des geprüften Bildes, nicht zu jetzt.
        tracker.update(r.found, shot);
        delay.result(shot, performance.now());
        // Tempo: die Kamera misst sich über die Autos selbst ein, dann bekommt jedes Fahrzeug eine Schätzung.
        const W = src.videoWidth, H = src.videoHeight;
        for (const t of tracker.tracks) {
          if (t.miss) continue;
          sight.add(t, H / W, shot);
          meter.learn(t, W, H, shot);
          const v = t.hits >= 4 ? meter.kmh(t, W, H) : null;
          if (v == null || v > 250) continue; // über 250 km/h: ein Rahmen ist kurz zum falschen Auto gesprungen
          // Median der letzten Messungen: einzelne Sprünge zählen nicht. Angezeigt erst nach 3 Messungen.
          (t.raw ??= []).push(v);
          if (t.raw.length > 9) t.raw.shift();
          if (t.raw.length < 3) continue;
          t.kmh = [...t.raw].sort((p, q) => p - q)[t.raw.length >> 1];
          meter.note(t, t.kmh, shot);
        }
        panCheck(src, shot);
      } else {
        shown = r.found.sort((a, b) => a.x - b.x).map((d, i) => ({ ...d, id: i + 1 }));
        frameAt = Date.now();
      }
    } catch (err) {
      failed = /tainted|cross-origin|insecure/i.test(err.message) ? t('This image cannot be read') : err.message;
    } finally {
      busy = false;
      if (again) { again = false; if (!isVideo()) analyse(); }
    }
  }

  function draw() {
    raf = 0;
    if (!on) return;
    const dpr = devicePixelRatio || 1, W = stage.clientWidth, H = stage.clientHeight;
    if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr)) { canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr); }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    // Video: Gezeigt wird nicht das neueste Bild, sondern eins von kurz davor, für das die Erkennung schon fertig ist.
    // So sitzt jeder Rahmen genau auf seinem Auto, egal wie schnell es fährt oder wie beschäftigt die Grafikkarte ist.
    const big = large(), now = performance.now();
    if (!big && view.z > 1) { view = START; leaving = false; }
    const b = big && (leaving || chasing) && el && plain();
    if (b) follow(b, Math.min(100, now - chasedAt));
    chasedAt = now;
    const a = el && area();
    if (isVideo()) { analyse(); showing = reel.pick(now - delay.step(now)); }
    const pic = showing?.c ?? (view.z > 1 ? el : null);
    let T = isVideo() ? showing?.t ?? now : frameAt;
    if (a && view.z > 1) { ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H); ctx.imageSmoothingQuality = 'high'; }
    if (a && pic) {
      try { ctx.drawImage(pic, a.x, a.y, a.w, a.h); } catch { /* Bild noch nicht da */ }
      const s = better(a, pic, T, now);
      if (s) { ctx.drawImage(s.img, a.x + (s.c.x / s.W) * a.w, a.y + (s.c.y / s.H) * a.h, (s.c.w / s.W) * a.w, (s.c.h / s.H) * a.h); T = s.T; }
    }
    const list = drawn = a ? (isVideo() ? tracker.at(T) : shown) : [];
    if (picked != null && !(isVideo() ? keep(T) : list.some((d) => d.id === picked))) choose(null);
    if (a) for (const d of list) box(a, d, d.id === picked);
    hud(a, list);
    if (big && a) info(T, now);
    if (bar) controls();
    if (on) raf = requestAnimationFrame(draw);
  }

  function box(a, d, sel) {
    const x = a.x + d.x * a.w, y = a.y + d.y * a.h, w = d.w * a.w, hh = d.h * a.h, c = sel ? '#ffffff' : COLOR[d.type];
    const k = Math.max(4, Math.min(12, Math.min(w, hh) * 0.3));
    ctx.lineWidth = sel ? 2 : 1.25;
    ctx.strokeStyle = c;
    ctx.globalAlpha = sel ? 0.5 : 0.28;
    ctx.strokeRect(x, y, w, hh);
    ctx.globalAlpha = 1;
    ctx.beginPath(); // Ecken wie ein Sucher
    for (const [px, py, dx, dy] of [[x, y, 1, 1], [x + w, y, -1, 1], [x, y + hh, 1, -1], [x + w, y + hh, -1, -1]]) {
      ctx.moveTo(px + dx * k, py); ctx.lineTo(px, py); ctx.lineTo(px, py + dy * k);
    }
    ctx.stroke();
    if (sel) { // Fadenkreuz-Linien bis zum Rand
      ctx.globalAlpha = 0.35; ctx.lineWidth = 1; ctx.setLineDash([3, 4]); ctx.beginPath();
      ctx.moveTo(a.x, y + hh / 2); ctx.lineTo(x, y + hh / 2); ctx.moveTo(x + w, y + hh / 2); ctx.lineTo(a.x + a.w, y + hh / 2);
      ctx.moveTo(x + w / 2, a.y); ctx.lineTo(x + w / 2, y); ctx.moveTo(x + w / 2, y + hh); ctx.lineTo(x + w / 2, a.y + a.h);
      ctx.stroke(); ctx.setLineDash([]); ctx.globalAlpha = 1;
    }
    if (w < 14 && !sel) return; // winzige Rahmen ohne Schild
    const speed = !mini && unit !== 'off' && d.kmh >= 8 ? ` · ${km(d.kmh)}` : '';
    const label = `${NAME[d.type][0].toUpperCase()} ${String(d.id).padStart(2, '0')}${speed}${sel ? ` · ${Math.round(d.score * 100)} %` : ''}`;
    ctx.font = '500 10px "Noto Sans Variable", sans-serif';
    const tw = ctx.measureText(label).width + 8, ty = y - 15 < Math.max(0, a.y) ? y + hh + 1 : y - 15;
    ctx.fillStyle = 'rgb(8 10 14 / .78)'; ctx.fillRect(x, ty, tw, 14);
    ctx.fillStyle = c; ctx.fillRect(x, ty, 2, 14);
    ctx.fillStyle = '#f6f7f9'; ctx.fillText(label, x + 5, ty + 10.5);
  }

  function hud(a, list) {
    const lines = [];
    if (engine.state === 'laden') lines.push(t('LOADING DETECTION · {p} % OF 115 MB (ONE TIME)', { p: Math.round(engine.progress * 100) }));
    else if (engine.state === 'start') lines.push('STARTING DETECTION …');
    else if (engine.state === 'fehler') lines.push(t('DETECTION UNAVAILABLE: {e}', { e: engine.error.toUpperCase() }));
    else if (failed) lines.push(failed.toUpperCase());
    else if (engine.state === 'bereit' && !isVideo() && !frameAt) lines.push('ANALYSING …');
    else if (engine.state === 'bereit') {
      const count = {};
      for (const d of list) count[d.type] = (count[d.type] || 0) + 1;
      const now = ORDER.filter((t) => count[t]).map((t) => `${count[t]} ${NAME[t][count[t] === 1 ? 0 : 1]}`.toUpperCase());
      lines.push(now.length ? now.join('   ') : t('NOTHING DETECTED'));
      if (isVideo()) {
        const all = ORDER.filter((t) => tracker.total[t] && t !== 'person').reduce((s, t) => s + tracker.total[t], 0);
        lines.push(`${t('{n} VEHICLES COUNTED', { n: all })} · ${backend === 'webgpu' ? 'GPU' : 'CPU'} ${Math.round(ms)} MS`);
        const now2 = performance.now(), avg = meter.ready ? meter.average(now2) : [];
        const DIR = { towards: t('TOWARDS CAMERA'), away: t('AWAY FROM CAMERA'), left: t('TO THE LEFT'), right: t('TO THE RIGHT') };
        if (unit === 'off') { /* Tempo in den Einstellungen ausgeschaltet */ }
        else if (now2 - movedAt < 6000) lines.push(t('CAMERA MOVED · MEASURING AGAIN'));
        else if (avg.length) lines.push(`${t('SPEED (ESTIMATE, LAST MINUTE)')} · ${avg.map((g) => `${km(g.v)} ${DIR[g.dir]}${flow(g.v) ? ` (${flow(g.v)})` : ''}`).join(' · ')}`);
        else if (!meter.ready && tracker.tracks.some((x) => x.type === 'car')) lines.push(t('MEASURING SPEED FROM THE CARS … {p} %', { p: Math.round(meter.progress * 100) }));
        if (unit !== 'off' && limit) lines.push(limit.kmh ? t('SPEED LIMIT {v}{road}', { v: limit.text.toUpperCase(), road: limit.road ? ` · ${limit.road}` : '' }) : t('NO SPEED LIMIT{road}', { road: limit.road ? ` · ${limit.road}` : '' }));
      } else lines.push(`${t('STILL {time}', { time: new Date(frameAt).toLocaleTimeString(locale) })} · ${backend === 'webgpu' ? 'GPU' : 'CPU'} ${Math.round(ms)} MS`);
      const p = picked != null && (isVideo() ? tracker.tracks.find((t) => t.id === picked) : shown.find((d) => d.id === picked));
      if (p) lines.push(t('SELECTED: {name}', { name: `${NAME[p.type][0].toUpperCase()} ${String(p.id).padStart(2, '0')}` }) + (isVideo() ? t(' · IN VIEW FOR {s} S', { s: Math.round((performance.now() - p.first) / 1000) }) : '') + (unit !== 'off' && p.kmh >= 8 ? ` · ${km(p.kmh)}` : ''));
    }
    if (mini) lines.length = Math.min(lines.length, 1);
    ctx.font = '500 10px "Noto Sans Variable", sans-serif';
    const x0 = Math.max(0, a?.x ?? 0) + 6;
    let y0 = Math.max(0, a?.y ?? 0) + 6;
    for (const l of lines) {
      const tw = ctx.measureText(l).width + 10;
      ctx.fillStyle = 'rgb(8 10 14 / .72)'; ctx.fillRect(x0, y0, tw, 15);
      ctx.fillStyle = '#e8eef5'; ctx.fillText(l, x0 + 5, y0 + 11);
      y0 += 17;
    }
  }

  // Anklicken: kleinster Rahmen unter der Maus
  canvas.addEventListener('click', (e) => {
    if (dragged) { dragged = false; return; } // war Verschieben, kein Klick
    const a = el && area();
    if (!a) return;
    const r = stage.getBoundingClientRect(), mx = (e.clientX - r.left - a.x) / a.w, my = (e.clientY - r.top - a.y) / a.h;
    const hit = drawn.filter((d) => mx >= d.x && mx <= d.x + d.w && my >= d.y && my <= d.y + d.h).sort((p, q) => p.w * p.h - q.w * q.h)[0];
    if (hit && hit.id === picked && !chasing && (auto || view.z > 1)) { chasing = true; goal = 0; return; }
    choose(hit && hit.id !== picked ? hit.id : null);
  });

  const onLoad = () => analyse();
  function toggle(v) {
    on = v;
    canvas.hidden = !v;
    if (isVideo()) el.controls = !v; // sonst liegen die Rahmen über den Video-Knöpfen
    if (!v) { cancelAnimationFrame(raf); raf = 0; picked = null; return; }
    boot().then(() => analyse()).catch(() => {});
    watch(el);
    raf ||= requestAnimationFrame(draw);
  }
  const redraw = () => { if (on && !raf) raf = requestAnimationFrame(draw); };
  watchers.add(redraw);

  // Jedes Videobild mit seiner Uhrzeit merken (der Browser meldet jedes einzelne).
  function frames(v) {
    if (!v.requestVideoFrameCallback) return;
    const next = (now, meta) => {
      if (v !== el || !on) return;
      if (engine.state === 'bereit') reel.add(v, meta.expectedDisplayTime ?? now, delay.want);
      v.requestVideoFrameCallback(next);
    };
    v.requestVideoFrameCallback(next);
  }

  function watch(next) {
    if (el && el !== next) el.removeEventListener('load', onLoad);
    el = next;
    if (!stage.contains(canvas)) stage.append(canvas); // die Bühne wird bei jedem Bildwechsel neu befüllt
    if (bar && !stage.contains(bar)) stage.append(bar);
    blur();
    choose(null);
    shown = []; tracker = new Tracker(); failed = ''; lastTime = 0; frameAt = 0; lastShot = 0; showing = null; drawn = [];
    reel.clear(); delay.reset();
    meter.reset(); sight.reset(); bg = null; moving = 0; movedAt = -1e9;
    if (!el) return;
    if (isVideo()) { el.controls = !on; frames(el); } else el.addEventListener('load', onLoad);
    if (on) analyse();
  }

  if (!mini) Object.assign(engine, { // für Tests, immer die große Kamera
    speed: () => ({ unit, limit, region: regionOf(where?.lat, where?.lon), ready: meter.ready, progress: meter.progress, avg: meter.average(performance.now()), moves, kmh: tracker?.tracks.filter((x) => x.kmh != null).map((x) => [x.type, Math.round(x.kmh)]) }),
    lag: () => tracker?.lag ?? 0, // wie weit daneben die reine Vorhersage läge (in Rahmenbreiten)
    look: () => { const a = el && area(), d = a && [...drawn].sort((p, q) => q.w * q.h - p.w * p.h)[0]; return { box: d ? { x: a.x + (d.x + d.w / 2) * a.w, y: a.y + (d.y + d.h / 2) * a.h, id: d.id } : null, on, el: el?.tagName, shown: shown.length, tracks: isVideo() ? drawn.length : 0, total: tracker?.total, picked, ms: Math.round(ms), failed, backend, delay: Math.round(delay.value), frames: reel.size }; },
    pick: choose,
    auto: () => ({ auto, goal, leaving, fill, box: aim() }),
    target: () => ({ picked, chasing, at: aim(), path: tracker?.tracks.map((x) => [x.id, x.hits, x.vx, x.vy, x.x, x.y]) }),
    zoom: () => ({ ...view, fps: fps(lastShown, performance.now()), sharp: sharp && { ...sharp.c, age: Math.round(performance.now() - sharp.at), behind: Math.round((showing?.t ?? 0) - sharp.T) }, reason, ms: Math.round(upscaler.ms), max: Math.round(upscaler.maxPixels), failed: upscaler.failed }),
  });
  const test = { mini, stage, lines: () => [...sight.lines.values()], look: () => ({ el: el?.tagName, at: frameAt, boxes: drawn.length, failed }), snap: () => showing && { pic: showing.c, t: showing.t, boxes: drawn, video: isVideo(), ms: Math.round(ms), delay: Math.round(delay.value) } };
  (engine.all ??= new Set()).add(test);
  engine.detect = detect;
  queueMicrotask(() => toggle(true)); // Erkennung läuft immer, sobald ein Kamerabild offen ist
  return {
    watch,
    sight: () => sight.solve(performance.now()), // Fluchtpunkt der Straße, für die kleine Karte
    destroy() { on = false; blur(); engine.all.delete(test); reel.clear(); cancelAnimationFrame(raf); watchers.delete(redraw); removeEventListener('ophan:speed-unit', onUnit); el?.removeEventListener('load', onLoad); },
  };
}
