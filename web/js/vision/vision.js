import { h, store } from '../util.js';
import { locale, t } from '../i18n.js';
import { Speedometer, regionOf } from './speed.js';
import { Delay, Tracker, kind } from './tracker.js';
import { Sight } from './heading.js';
import { chase, cropOf, fitZoom, glide, panBy, place, zoomAt } from './zoom.js';
import { upscale, upscaler } from './upscale.js';
import { icon } from '../icons.js';
import { contextMenu, entry } from '../ui/menu.js';

const NAME = { person: [t('Person'), t('People')], bicycle: [t('Bicycle'), t('Bicycles')], car: [t('Car'), t('Cars')], motorcycle: [t('Motorbike'), t('Motorbikes')], bus: [t('Bus'), t('Buses')], truck: [t('Truck'), t('Trucks')] };
const COLOR = { person: '#f2c14e', bicycle: '#5dcaa5', motorcycle: '#5dcaa5', car: '#4fd1e8', bus: '#a99cf5', truck: '#a99cf5' };
const MARKS = [['#ff4d4f', t('Red')], ['#ffd23f', t('Yellow')], ['#52c41a', t('Green')], ['#4c90f0', t('Blue')]];
export const menuExtras = new Set();
const ORDER = ['car', 'truck', 'bus', 'motorcycle', 'bicycle', 'person'];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let worker = null, ready = null, backend = '', seq = 0;
const waiting = new Map(), watchers = new Set(), revived = new Set();
let lostAt = -1e9, bigAt = -1e9;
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
      let up = false;
      worker.onmessage = ({ data }) => {
        if (data.type === 'ready') { backend = data.backend; up = true; resolve(); return; }
        if (data.type === 'lost') { if (up) restart(); else reject(new Error(t('Detection crashed'))); return; }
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
function restart() {
  worker?.terminate(); worker = null; ready = null;
  const err = new Error(t('Detection crashed')), again = performance.now() - lostAt > 60e3;
  lostAt = performance.now();
  for (const w of waiting.values()) w.reject(err);
  waiting.clear();
  if (again) boot().then(() => { for (const fn of revived) fn(); }).catch(() => {});
  else tell({ state: 'fehler', error: err.message });
}
function detect(image, tiles, rank = 2) {
  return new Promise((resolve, reject) => {
    if (!worker) { image.close(); reject(new Error(t('Detection crashed'))); return; }
    const id = ++seq;
    waiting.set(id, { resolve, reject });
    worker.postMessage({ type: 'detect', id, image, tiles, rank }, [image]);
  });
}

export async function detectImage(source, tiles = 'all') {
  await boot();
  const { found } = await detect(await createImageBitmap(source), tiles);
  return found.map(({ type, score, x, y, w, h: hh }) => ({ type, score, x, y, w, h: hh }));
}

class Reel {
  constructor(maxWidth) { this.maxWidth = maxWidth; this.list = []; this.free = []; }
  get newest() { return this.list[this.list.length - 1]; }
  get size() { return this.list.length; }
  add(video, t, want, media = 0) {
    if (!video.videoWidth || (this.newest && t - this.newest.t < want / 24)) return;
    const k = Math.min(1, this.maxWidth / video.videoWidth), w = Math.round(video.videoWidth * k), hh = Math.round(video.videoHeight * k);
    const f = this.free.pop() ?? (() => { const c = new OffscreenCanvas(w, hh); return { c, g: c.getContext('2d', { alpha: false }) }; })();
    if (f.c.width !== w || f.c.height !== hh) { f.c.width = w; f.c.height = hh; }
    try { f.g.drawImage(video, 0, 0, w, hh); } catch { return; }
    f.t = t; f.media = media;
    this.list.push(f);
    if (this.list.length > 40) this.free.push(this.list.shift());
  }
  pick(T) {
    while (this.list.length > 1 && this.list[1].t <= T) this.free.push(this.list.shift());
    return this.list[0] ?? null;
  }
  clear() { this.list = []; this.free = []; }
}

export function createVision(stage, where = null, { mini = false } = {}) {
  const canvas = h('canvas', { class: 'vision', hidden: true });
  const ctx = canvas.getContext('2d');
  stage.append(canvas);
  let on = false, lastTime = 0, el = null, shown = [], tracker = null, picked = null, busy = false, again = false, raf = 0, ms = 0, frameAt = 0, failed = '', askedAt = 0, lastShot = 0, showing = null, drawn = [];
  const reel = new Reel(mini ? 640 : 1280), delay = new Delay();
  let sight = new Sight();
  let meter = new Speedometer(regionOf(where?.lat, where?.lon));
  let marks = new Map(), aimed = null, shotMedia = 0, joined = false, pending = null;
  let unit = store.get('speedUnit', 'kmh');
  const onUnit = () => { unit = store.get('speedUnit', 'kmh'); redraw(); };
  addEventListener('ophan:speed-unit', onUnit);
  let limit = null;
  if (where?.lat != null && !mini) fetch(`/api/vision/limit?lat=${where.lat}&lon=${where.lon}&name=${encodeURIComponent(where.name ?? '')}`).then((r) => r.json()).then((d) => { if (d.found) { limit = d; redraw(); } }).catch(() => {});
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
      if (++moving >= 2) { meter.reset(); sight.reset(); startOver(); bg = g; moving = 0; movedAt = now; moves++; }
    } else {
      moving = 0;
      for (let i = 0; i < 576; i++) bg[i] = bg[i] * 0.9 + g[i] * 0.1;
    }
  }
  const km = (v) => (unit === 'mph' ? `~${Math.round(v / 1.609344 / 5) * 5} MPH` : `~${Math.round(v / 5) * 5} KM/H`);
  const flow = (v) => (!limit?.kmh || limit.kmh < 70 ? '' : v >= limit.kmh * 0.75 ? t('FLOWING') : v >= limit.kmh * 0.4 ? t('SLOW') : t('CONGESTED'));

  const isVideo = () => el?.tagName === 'VIDEO';
  function area() { const b = plain(); return b && place(b, room(), view); }
  function plain() {
    const s = stage.getBoundingClientRect(), r = el.getBoundingClientRect();
    const nw = el.naturalWidth || el.videoWidth, nh = el.naturalHeight || el.videoHeight;
    if (!nw || !nh) return null;
    const k = Math.min(r.width / nw, r.height / nh), w = nw * k, hh = nh * k;
    return { x: r.left - s.left + (r.width - w) / 2, y: r.top - s.top + (r.height - hh) / 2, w, h: hh };
  }

  const START = { z: 1, x: 0.5, y: 0.5 };
  let view = START, sharpOn = store.get('zoom.sharp', true), sharp = null, asking = false, drag = null, dragged = false;
  const room = () => ({ w: stage.clientWidth, h: stage.clientHeight });
  const large = () => !mini && !!stage.closest('.lb-main');
  const small = (name, label, onclick) => h('button', { type: 'button', class: 'icon-btn', title: label, 'aria-label': label, onclick }, icon(name, 16));
  const FILL = 0.42, WHOLE = 0.9;
  let chasing = false, chasedAt = 0, auto = !mini && store.get('zoom.auto', false), fill = FILL, goal = 0, leaving = false;
  const aim = () => {
    const v = chasing && picked != null && isVideo() ? tracker.tracks.find((x) => x.id === picked) : null;
    const d = chasing && picked != null ? drawn.find((x) => x.id === picked) ?? (v?.hits > 1 ? tracker.where(v, showing?.t ?? v.t) : null) : null;
    if (d) return { x: d.x + d.w / 2, y: d.y + d.h / 2, w: d.w, h: d.h, vx: v?.vx, vy: v?.vy };
    return chasing && picked != null && seen ? ahead() : null;
  };
  let seen = null;
  const ahead = (was = seen) => { const dt = Math.max(0, Math.min(1200, (showing?.t ?? was.t) - was.t)); return { ...was, x: was.x + (was.vx ?? 0) * dt, y: was.y + (was.vy ?? 0) * dt }; };
  function hold(id, was, T) {
    const v = tracker.tracks.find((x) => x.id === id);
    if (v) { if (v.hits < 2) return { id, was }; const b = tracker.where(v, T); return { id, was: { id, type: v.type, t: T, x: b.x + b.w / 2, y: b.y + b.h / 2, w: b.w, h: b.h, vx: v.vx, vy: v.vy } }; }
    if (was?.id !== id) return null;
    const p = ahead(was);
    if (T - was.t > 1200 || p.x < 0.01 || p.x > 0.99 || p.y < 0.01 || p.y > 0.99) return null;
    const off = (x) => Math.hypot(x.x + x.w / 2 - p.x, x.y + x.h / 2 - p.y) / Math.max(p.w, x.w), size = (x) => (x.w * x.h) / (p.w * p.h);
    const same = tracker.tracks.filter((x) => kind(x.type) === kind(p.type) && x.first > was.t - 900 && off(x) < 1 && size(x) > 0.4 && size(x) < 2.5).sort((x, y) => off(x) - off(y))[0];
    return same ? { id: same.id, was: { ...p, id: same.id, t: T } } : { id, was };
  }
  function keep(T) {
    if (!chasing && !tracker.tracks.some((x) => x.id === picked)) return false;
    const r = hold(picked, seen, T);
    if (!r) return false;
    picked = r.id; seen = r.was;
    return true;
  }
  function keepMarks(T) {
    const next = new Map();
    for (const [id, m] of marks) { const r = hold(id, m.was, T); if (r && !next.has(r.id)) next.set(r.id, { color: m.color, was: r.was }); }
    marks = next;
  }
  const startOver = () => { tracker = new Tracker(); marks.clear(); seen = null; if (picked != null) choose(null); };
  const choose = (id) => { if (id == null && auto && chasing) leaving = view.z > 1; else if (id != null) { leaving = false; fill = FILL; goal = 0; } picked = id; chasing = id != null; redraw(); };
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
    if (auto) {
      const want = fitZoom(b, room(), to, fill);
      if (!goal || want / goal > 1.15 || want / goal < 0.87) goal = want;
      z = Math.min(goal, most);
    }
    view = chase(b, room(), { ...view, z: glide(view.z, z, ms) }, to, ms);
  }
  const zoom = (b, mx, my, f) => {
    leaving = false;
    redraw();
    if (auto && aim()) { fill = Math.max(0.08, Math.min(WHOLE, fill * f)); goal = 0; return; }
    const p = aim(), a = p && place(b, room(), view);
    view = zoomAt(b, room(), view, p ? a.x + p.x * a.w : mx, p ? a.y + p.y * a.h : my, f);
  };
  const by = (f) => { const b = el && plain(), r = room(); if (b) zoom(b, r.w / 2, r.h / 2, f); };
  const full = h('button', { type: 'button', class: 'chip', title: t('Show the whole picture'), onclick: () => whole() }, t('Whole picture'));
  const whole = () => { view = START; leaving = false; if (auto) chasing = false; redraw(); };
  const sharpen = h('button', { type: 'button', class: 'chip', onclick: () => { if (upscaler.failed && sharpOn) upscaler.failed = ''; else sharpOn = !sharpOn; store.set('zoom.sharp', sharpOn); redraw(); } }, t('Upscaler'));
  const autoBtn = h('button', { type: 'button', class: 'chip', title: t('Right-click a vehicle and choose Track: the picture zooms in so that all of it stays in view. When it is gone, it zooms out again.'), onclick: () => { auto = !auto; store.set('zoom.auto', auto); goal = 0; fill = FILL; if (auto && picked != null) chasing = true; redraw(); } }, t('Auto zoom'));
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
    redraw();
  });
  for (const ev of ['pointerup', 'pointercancel']) canvas.addEventListener(ev, () => { drag = null; });
  canvas.addEventListener('dblclick', () => { if (large()) whole(); });

  const blur = () => { sharp?.img.close(); sharp = null; };
  const late = (T) => isVideo() && showing && showing.t - T > 500;
  let reason = '';
  function better(a, pic, T, now) {
    reason = '';
    if (view.z <= 1 || !sharpOn) { blur(); return null; }
    if (upscaler.failed) { reason = 'failed'; blur(); return null; }
    const W = pic.videoWidth || pic.naturalWidth || pic.width, H = pic.videoHeight || pic.naturalHeight || pic.height, c = cropOf(a, room(), W, H, chasing && picked != null ? 16 : 6);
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
  const shows = [];
  let lastShown = null;
  function fps(T, now) {
    if (T !== lastShown) { lastShown = T; shows.push(now); }
    while (shows.length && shows[0] < now - 2000) shows.shift();
    return shows.length < 2 ? 0 : Math.round(((shows.length - 1) * 1000) / (shows[shows.length - 1] - shows[0]));
  }
  function info(T, now) {
    const list = [isVideo() && `FPS ${fps(T, now)}`, new Date().toLocaleTimeString(locale), `ZOOM ${view.z.toFixed(1)}×`].filter(Boolean), gap = 18, { w, h: hh } = room();
    ctx.font = '600 13px "Noto Sans Variable", sans-serif';
    const sizes = list.map((s) => ctx.measureText(s).width), tw = sizes.reduce((s, v) => s + v, 0) + gap * (list.length - 1) + 24;
    const free = w - (bar?.offsetWidth ?? 0) - 16, y = tw + 8 > free ? hh - 42 : hh;
    let x = Math.max(8, Math.min((w - tw) / 2, y < hh ? w : free - tw));
    ctx.fillStyle = 'rgb(8 10 14 / .72)'; ctx.fillRect(x, y - 34, tw, 24);
    ctx.fillStyle = '#e8eef5'; x += 12;
    list.forEach((s, i) => { ctx.fillText(s, x, y - 17.5); x += sizes[i] + gap; });
  }
  let shownControls = '';
  function controls() {
    if (view.z <= 1) reason = '';
    const now = [view.z > 1, auto, sharpOn, reason, upscaler.failed].join('|');
    if (now === shownControls) return;
    shownControls = now;
    canvas.classList.toggle('zoomed', view.z > 1);
    full.hidden = view.z <= 1;
    autoBtn.setAttribute('aria-pressed', String(auto));
    sharpen.setAttribute('aria-pressed', String(sharpOn && !reason));
    const label = reason === 'failed' ? t('Upscaler not available') : reason === 'closer' ? t('Upscaler: zoom in further') : t('Upscaler');
    if (sharpen.textContent !== label) sharpen.textContent = label;
    sharpen.title = reason === 'failed' ? upscaler.failed : t('Sharpens the zoomed picture with AI. It guesses edges, it cannot show details the camera did not see.');
  }

  async function analyse() {
    if (busy) { again = true; return; }
    if (!on || !el || !ready || engine.state !== 'bereit') return;
    if (isVideo() ? el.readyState < 2 || !el.videoWidth : !el.complete || !el.naturalWidth) return;
    const src = el, video = isVideo(), now0 = performance.now(), pic = video ? reel.newest : null;
    if (video) {
      const pause = !mini ? 45 : now0 - bigAt < 1000 ? Math.max(200, ms * 6) : 120;
      if (!pic || pic.t === lastShot || now0 - askedAt < pause) return;
      if (!mini) bigAt = now0;
    }
    busy = true;
    askedAt = now0;
    try {
      const shot = pic?.t ?? now0;
      lastShot = shot;
      const r = await detect(await createImageBitmap(pic?.c ?? src), video ? 'none' : 'all', video ? (mini ? 1 : 0) : 2);
      if (src !== el || !on) return;
      ms = ms ? ms * 0.8 + r.ms * 0.2 : r.ms;
      failed = '';
      if (video) {
        if (src.currentTime < lastTime) startOver();
        else if (joined) { const gap = shot - joined.shot - (pic.media - joined.media) * 1000; if (gap > 0) { tracker.shift(gap); if (seen) seen.t += gap; for (const m of marks.values()) if (m.was) m.was.t += gap; } }
        joined = false; shotMedia = pic.media;
        lastTime = src.currentTime;
        tracker.update(r.found, shot);
        delay.result(shot, performance.now());
        const W = src.videoWidth, H = src.videoHeight;
        for (const t of tracker.tracks) {
          if (t.miss) continue;
          sight.add(t, H / W, shot);
          meter.learn(t, W, H, shot);
          const v = t.hits >= 4 ? meter.kmh(t, W, H) : null;
          if (v == null || v > 250) continue;
          (t.raw ??= []).push(v);
          if (t.raw.length > 9) t.raw.shift();
          if (t.raw.length < 3) continue;
          t.kmh = [...t.raw].sort((p, q) => p - q)[t.raw.length >> 1];
          meter.note(t, t.kmh, shot);
        }
        panCheck(src, shot);
      } else {
        marks.clear(); picked = null;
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

  let painted = [], paintedAt = 0, stale = true, nap = 0;
  const STILL = 200, QUICK = 5;
  function next() {
    if (!on || raf || nap) return;
    if (isVideo() || leaving || chasing || drag) raf = requestAnimationFrame(draw);
    else nap = setTimeout(() => { nap = 0; if (on && !raf) raf = requestAnimationFrame(draw); }, STILL);
  }
  function draw() {
    raf = 0;
    if (!on) return;
    const now = performance.now(), live = isVideo();
    if (live) { analyse(); showing = reel.pick(now - delay.step(now)); }
    const state = [showing, tracker?.version, frameAt, failed, view, sharp, asking, engine.state, engine.progress, Math.floor(Date.now() / 1000), stage.clientWidth, stage.clientHeight, devicePixelRatio];
    const moved = leaving || (chasing && (auto || view.z > 1));
    if (stale || state.some((v, i) => v !== painted[i]) || (moved && now - paintedAt >= QUICK)) {
      stale = false; paintedAt = now;
      paint(now);
      state[4] = view; state[5] = sharp; state[6] = asking;
      painted = state;
    }
    next();
  }
  function paint(now) {
    const dpr = devicePixelRatio || 1, W = stage.clientWidth, H = stage.clientHeight;
    if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr)) { canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr); }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    const big = large();
    if (!big && view.z > 1) { view = START; leaving = false; }
    const b = big && (leaving || chasing) && el && plain();
    if (b) follow(b, chasedAt ? Math.min(100, now - chasedAt) : 8);
    chasedAt = b ? now : 0;
    const a = el && area();
    const pic = showing?.c ?? (view.z > 1 ? el : null);
    let T = isVideo() ? showing?.t ?? now : frameAt;
    if (a && view.z > 1) { ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H); ctx.imageSmoothingQuality = 'high'; }
    if (a && pic) {
      try { ctx.drawImage(pic, a.x, a.y, a.w, a.h); } catch {}
      const s = better(a, pic, T, now);
      if (s) { ctx.drawImage(s.img, a.x + (s.c.x / s.W) * a.w, a.y + (s.c.y / s.H) * a.h, (s.c.w / s.W) * a.w, (s.c.h / s.H) * a.h); T = s.T; }
    }
    const list = drawn = a ? (isVideo() ? tracker.at(T) : shown) : [];
    if (joined && T - joined.shot > 8000) joined = false;
    if (isVideo() && marks.size && !joined) keepMarks(T);
    if (picked != null && !joined && !(isVideo() ? keep(T) : list.some((d) => d.id === picked))) choose(null);
    if (a) for (const d of list) box(a, d, d.id === picked, marks.get(d.id)?.color, d.id === aimed);
    hud(a, list);
    if (big && a) info(T, now);
    if (bar) controls();
  }

  function box(a, d, sel, mark, aim) {
    const x = a.x + d.x * a.w, y = a.y + d.y * a.h, w = d.w * a.w, hh = d.h * a.h, c = mark ?? (sel || aim ? '#ffffff' : COLOR[d.type]);
    const k = Math.max(4, Math.min(12, Math.min(w, hh) * 0.3));
    ctx.lineWidth = sel || mark || aim ? 2 : 1.25;
    ctx.strokeStyle = c;
    if (mark) { ctx.fillStyle = mark; ctx.globalAlpha = 0.16; ctx.fillRect(x, y, w, hh); }
    ctx.globalAlpha = mark ? 1 : sel || aim ? 0.5 : 0.28;
    ctx.strokeRect(x, y, w, hh);
    ctx.globalAlpha = 1;
    ctx.beginPath();
    for (const [px, py, dx, dy] of [[x, y, 1, 1], [x + w, y, -1, 1], [x, y + hh, 1, -1], [x + w, y + hh, -1, -1]]) {
      ctx.moveTo(px + dx * k, py); ctx.lineTo(px, py); ctx.lineTo(px, py + dy * k);
    }
    ctx.stroke();
    if (sel) {
      ctx.globalAlpha = 0.35; ctx.lineWidth = 1; ctx.setLineDash([3, 4]); ctx.beginPath();
      ctx.moveTo(a.x, y + hh / 2); ctx.lineTo(x, y + hh / 2); ctx.moveTo(x + w, y + hh / 2); ctx.lineTo(a.x + a.w, y + hh / 2);
      ctx.moveTo(x + w / 2, a.y); ctx.lineTo(x + w / 2, y); ctx.moveTo(x + w / 2, y + hh); ctx.lineTo(x + w / 2, a.y + a.h);
      ctx.stroke(); ctx.setLineDash([]); ctx.globalAlpha = 1;
    }
    if (w < 14 && !sel && !mark) return;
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
    else if (engine.state === 'start') lines.push(t('STARTING DETECTION …'));
    else if (engine.state === 'fehler') lines.push(t('DETECTION UNAVAILABLE: {e}', { e: engine.error.toUpperCase() }));
    else if (failed) lines.push(failed.toUpperCase());
    else if (engine.state === 'bereit' && !isVideo() && !frameAt) lines.push(t('ANALYSING …'));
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
        if (unit === 'off') { }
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

  canvas.addEventListener('click', (e) => {
    if (dragged) { dragged = false; return; }
    const hit = under(e.clientX, e.clientY);
    if (hit && hit.id === picked && !chasing && (auto || view.z > 1)) { chasing = true; goal = 0; }
  });
  canvas.addEventListener('contextmenu', (e) => { e.preventDefault(); menu(e.clientX, e.clientY); });

  function under(cx, cy) {
    const a = el && area();
    if (!a) return null;
    const r = stage.getBoundingClientRect(), px = cx - r.left - a.x, py = cy - r.top - a.y;
    const off = (d) => Math.hypot(Math.max(d.x * a.w - px, 0, px - (d.x + d.w) * a.w), Math.max(d.y * a.h - py, 0, py - (d.y + d.h) * a.h));
    return drawn.filter((d) => kind(d.type) !== 'p' && off(d) <= 12).sort((p, q) => off(p) - off(q) || p.w * p.h - q.w * q.h)[0] ?? null;
  }
  const paintCar = (id, color) => { if (color) marks.set(id, { color, was: null }); else marks.delete(id); redraw(); };
  const plainCar = (d) => ({ id: d.id, type: d.type, score: d.score, x: d.x, y: d.y, w: d.w, h: d.h, kmh: !mini && d.kmh >= 8 ? Math.round(d.kmh) : null, mark: marks.get(d.id)?.color ?? null, tracked: d.id === picked });
  function menu(cx, cy, more = []) {
    if (!on) return;
    const d = under(cx, cy), home = stage.closest('dialog') ?? document.body, parts = [];
    if (d) {
      const own = marks.get(d.id)?.color, mine = d.id === picked;
      parts.push(h('div', { class: 'cx-head' }, icon({ bus: 'bus', truck: 'truck', car: 'car' }[d.type] ?? 'bike', 15), h('b', {}, `${NAME[d.type][0]} ${String(d.id).padStart(2, '0')}`), !mini && unit !== 'off' && d.kmh >= 8 && h('span', { class: 'muted' }, km(d.kmh).toLowerCase())));
      parts.push(isVideo() ? entry('locate-fixed', mine ? t('Stop tracking') : t('Track vehicle'), () => choose(mine ? null : d.id)) : h('div', { class: 'cx-note muted' }, t('Tracking needs live video, this is a still image')));
      const dots = MARKS.map(([c, name]) => { const b = entry('check', '', () => paintCar(d.id, own === c ? null : c), { class: 'cx-dot', title: name, 'aria-label': name, 'aria-pressed': String(own === c) }); b.style.background = c; return b; });
      parts.push(h('div', { class: 'cx-marks' }, h('span', {}, t('Mark')), ...dots));
      if (own) parts.push(entry('x', t('Remove mark'), () => paintCar(d.id, null)));
      for (const x of menuExtras) try {
        if (!x.show || x.show(plainCar(d))) parts.push(entry(x.icon ?? 'puzzle', x.title, () => x.onclick({ camera: where?.id, vehicle: plainCar(d) })));
      } catch (err) { console.error('Add-on menu:', err); }
    } else parts.push(h('div', { class: 'cx-note muted' }, t('Right-click a car or truck to mark or track it')));
    if (picked != null && d?.id !== picked) parts.push(entry('x', t('Stop tracking'), () => choose(null)));
    if (marks.size > 1 || (marks.size && !marks.has(d?.id))) parts.push(entry('trash-2', t('Remove all marks'), () => { marks.clear(); redraw(); }));
    parts.push(...more);
    aimed = d?.id ?? null;
    redraw();
    contextMenu(cx, cy, parts, { home, closed: () => { aimed = null; redraw(); } });
  }

  const onLoad = () => analyse();
  function toggle(v) {
    on = v;
    canvas.hidden = !v;
    if (isVideo()) el.controls = !v;
    if (!v) { cancelAnimationFrame(raf); clearTimeout(nap); raf = nap = 0; picked = null; marks.clear(); return; }
    boot().then(() => analyse()).catch(() => {});
    watch(el, pending);
    redraw();
  }
  function redraw() { stale = true; if (on && !raf) { clearTimeout(nap); nap = 0; raf = requestAnimationFrame(draw); } }
  const revive = () => { lastShot = 0; analyse(); };
  watchers.add(redraw);
  revived.add(revive);

  function frames(v) {
    if (!v.requestVideoFrameCallback) return;
    const next = (now, meta) => {
      if (v !== el || !on) return;
      if (engine.state === 'bereit') reel.add(v, meta.expectedDisplayTime ?? now, delay.want, meta.mediaTime);
      v.requestVideoFrameCallback(next);
    };
    v.requestVideoFrameCallback(next);
  }

  function watch(next, given = null) {
    if (el && el !== next) el.removeEventListener('load', onLoad);
    el = next;
    if (!stage.contains(canvas)) stage.append(canvas);
    if (bar && !stage.contains(bar)) stage.append(bar);
    blur();
    choose(null);
    shown = []; tracker = new Tracker(); failed = ''; lastTime = 0; frameAt = 0; lastShot = 0; showing = null; drawn = []; marks = new Map(); aimed = null; joined = false;
    reel.clear(); delay.reset();
    meter.reset(); sight.reset(); bg = null; moving = 0; movedAt = -1e9;
    if (!el) return;
    pending = on ? null : given;
    if (on && given?.el === el) {
      ({ tracker, meter, sight, marks, seen } = given);
      joined = given.joined; lastTime = given.lastTime;
      if (given.picked != null) choose(given.picked);
    }
    redraw();
    if (isVideo()) { el.controls = !on; frames(el); } else el.addEventListener('load', onLoad);
    if (on) analyse();
  }

  if (!mini) Object.assign(engine, {
    speed: () => ({ unit, limit, region: regionOf(where?.lat, where?.lon), ready: meter.ready, progress: meter.progress, avg: meter.average(performance.now()), moves, kmh: tracker?.tracks.filter((x) => x.kmh != null).map((x) => [x.type, Math.round(x.kmh)]) }),
    lag: () => tracker?.lag ?? 0,
    look: () => { const a = el && area(), d = a && [...drawn].sort((p, q) => q.w * q.h - p.w * p.h)[0]; return { box: d ? { x: a.x + (d.x + d.w / 2) * a.w, y: a.y + (d.y + d.h / 2) * a.h, id: d.id } : null, on, el: el?.tagName, shown: shown.length, tracks: isVideo() ? drawn.length : 0, total: tracker?.total, picked, ms: Math.round(ms), failed, backend, delay: Math.round(delay.value), frames: reel.size }; },
    pick: choose,
    marks: () => [...marks].map(([id, m]) => [id, m.color]),
    auto: () => ({ auto, goal, leaving, fill, box: aim() }),
    target: () => ({ picked, chasing, at: aim(), path: tracker?.tracks.map((x) => [x.id, x.hits, x.vx, x.vy, x.x, x.y]) }),
    zoom: () => ({ ...view, fps: fps(lastShown, performance.now()), sharp: sharp && { ...sharp.c, age: Math.round(performance.now() - sharp.at), behind: Math.round((showing?.t ?? 0) - sharp.T) }, reason, ms: Math.round(upscaler.ms), max: Math.round(upscaler.maxPixels), failed: upscaler.failed }),
  });
  const screen = {
    get camera() { return where?.id ?? null; }, large: !mini, get live() { return isVideo(); },
    vehicles: () => drawn.filter((d) => kind(d.type) !== 'p').map(plainCar),
    mark: (id, color = MARKS[0][0]) => paintCar(id, color),
    track: (id) => { if (isVideo() || id == null) choose(id ?? null); },
    picture: () => { const src = showing?.c ?? el; if (!src) return null; const c = document.createElement('canvas'); c.width = src.width || src.naturalWidth; c.height = src.height || src.naturalHeight; c.getContext('2d').drawImage(src, 0, 0, c.width, c.height); return c; },
  };
  const test = { mini, stage, screen, tracked: () => picked, marked: () => [...marks.keys()], lines: () => [...sight.lines.values()], look: () => ({ el: el?.tagName, at: frameAt, boxes: drawn.length, failed }), snap: () => showing && { pic: showing.c, t: showing.t, boxes: drawn, video: isVideo(), ms: Math.round(ms), delay: Math.round(delay.value) } };
  (engine.all ??= new Set()).add(test);
  engine.detect = detect;
  queueMicrotask(() => toggle(true));
  return {
    watch,
    menu,
    state: () => (on && isVideo() && lastShot ? { el, tracker, meter, sight, marks, seen, picked, lastTime, joined: joined || { shot: lastShot, media: shotMedia } } : null),
    sight: () => sight.solve(performance.now()),
    destroy() { on = false; blur(); engine.all.delete(test); reel.clear(); cancelAnimationFrame(raf); clearTimeout(nap); watchers.delete(redraw); revived.delete(revive); removeEventListener('ophan:speed-unit', onUnit); el?.removeEventListener('load', onLoad); },
  };
}
