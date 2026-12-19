// KAMERA-ANALYSE: Rahmen um Autos, LKW, Busse, Räder und Personen, direkt über dem Kamerabild.
// Bei Live-Video bekommt jedes Fahrzeug eine Nummer, die mitwandert. Anklicken hebt es hervor.
// Bewusst nicht dabei: Gesichter erkennen, Kennzeichen lesen, Leute über Kameras hinweg verfolgen.
import { h } from '../util.js';
import { locale, t } from '../i18n.js';

const NAME = { person: [t('Person'), t('People')], bicycle: [t('Bicycle'), t('Bicycles')], car: [t('Car'), t('Cars')], motorcycle: [t('Motorbike'), t('Motorbikes')], bus: [t('Bus'), t('Buses')], truck: [t('Truck'), t('Trucks')] };
const COLOR = { person: '#f2c14e', bicycle: '#5dcaa5', motorcycle: '#5dcaa5', car: '#4fd1e8', bus: '#a99cf5', truck: '#a99cf5' };
const ORDER = ['car', 'truck', 'bus', 'motorcycle', 'bicycle', 'person'];
const kind = (t) => (t === 'person' ? 'p' : t === 'bicycle' || t === 'motorcycle' ? 'r' : 'v'); // was ineinander übergehen darf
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
function detect(image) {
  return new Promise((resolve, reject) => {
    const id = ++seq;
    waiting.set(id, { resolve, reject });
    worker.postMessage({ type: 'detect', id, image }, [image]);
  });
}

// ---------- Nummern über mehrere Bilder (nur bei Video) ----------
const iou = (a, b) => {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x), hh = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return w <= 0 || hh <= 0 ? 0 : (w * hh) / (a.w * a.h + b.w * b.h - w * hh);
};
export class Tracker {
  constructor() { this.tracks = []; this.next = 1; this.total = {}; }
  where(t, now) { const dt = Math.min(now - t.t, 600); return { x: t.x + t.vx * dt, y: t.y + t.vy * dt, w: t.w, h: t.h }; }
  update(found, now) {
    const pairs = [];
    this.tracks.forEach((t, i) => {
      const p = this.where(t, now);
      found.forEach((d, j) => { if (kind(d.type) === kind(t.type)) { const v = iou(p, d); if (v > 0.15) pairs.push([v, i, j]); } });
    });
    pairs.sort((a, b) => b[0] - a[0]);
    const usedT = new Set(), usedD = new Set();
    for (const [, i, j] of pairs) {
      if (usedT.has(i) || usedD.has(j)) continue;
      usedT.add(i); usedD.add(j);
      const t = this.tracks[i], d = found[j], dt = Math.max(16, now - t.t);
      const vx = (d.x + d.w / 2 - (t.x + t.w / 2)) / dt, vy = (d.y + d.h / 2 - (t.y + t.h / 2)) / dt;
      t.vx = t.vx * 0.5 + vx * 0.5; t.vy = t.vy * 0.5 + vy * 0.5;
      Object.assign(t, { x: d.x, y: d.y, w: d.w, h: d.h, score: d.score, t: now, miss: 0 });
      t.hits++;
      t.votes[d.type] = (t.votes[d.type] || 0) + 1;
      t.type = Object.entries(t.votes).sort((a, b) => b[1] - a[1])[0][0];
      if (t.hits === 3) this.total[t.type] = (this.total[t.type] || 0) + 1; // erst nach 3 Treffern gezählt
    }
    this.tracks.forEach((t, i) => { if (!usedT.has(i)) t.miss++; });
    this.tracks = this.tracks.filter((t) => t.miss <= 6);
    found.forEach((d, j) => {
      if (!usedD.has(j)) this.tracks.push({ ...d, id: this.next++, vx: 0, vy: 0, t: now, first: now, hits: 1, miss: 0, votes: { [d.type]: 1 } });
    });
  }
  visible(now) { return this.tracks.filter((t) => t.hits >= 2 && t.miss <= 2).map((t) => ({ ...t, ...this.where(t, now) })); }
}

// ---------- Bewegung (nur bei Video, nur innerhalb dieser einen Kamera) ----------
// Bewegte Flecken: Unterschied zum vorigen Bild, in 4-px-Zellen zusammengefasst. Damit sieht man auch,
// was die Erkennung nicht als Fahrzeug kennt. Anklicken verfolgt den Fleck per Bildvergleich (Ausschnitt suchen).
export class Motion {
  constructor() {
    this.c = document.createElement('canvas');
    this.g = this.c.getContext('2d', { willReadFrequently: true });
    this.prev = null; this.blobs = []; this.track = null; this.at = 0;
  }
  frame(src) {
    const W = 320, H = Math.max(2, Math.round((W * src.videoHeight) / src.videoWidth) || 180);
    if (this.c.width !== W || this.c.height !== H) { this.c.width = W; this.c.height = H; this.prev = null; }
    this.g.drawImage(src, 0, 0, W, H);
    const d = this.g.getImageData(0, 0, W, H).data, gray = new Uint8Array(W * H);
    for (let i = 0; i < gray.length; i++) gray[i] = (d[i * 4] * 77 + d[i * 4 + 1] * 150 + d[i * 4 + 2] * 29) >> 8;
    return { gray, W, H };
  }
  step(src, now) {
    if (now - this.at < 80) return false;
    this.at = now;
    let f;
    try { f = this.frame(src); } catch { return false; } // fremdes Bild ohne Leserecht
    if (this.prev) this.blobs = blobsOf(this.prev, f);
    if (this.track) follow(this.track, f, now);
    this.prev = f;
    return true;
  }
  start(nx, ny, nw = 0.06, nh = 0.06) { // Mitte und Größe in 0…1 des Bildes
    const f = this.prev;
    if (!f) return false;
    const w = Math.max(10, Math.min(48, Math.round(nw * f.W))), h = Math.max(10, Math.min(48, Math.round(nh * f.H)));
    const x = Math.round(nx * f.W - w / 2), y = Math.round(ny * f.H - h / 2);
    this.track = { x, y, w, h, vx: 0, vy: 0, tpl: patch(f, x, y, w, h), miss: 0, first: performance.now(), lost: false };
    return true;
  }
  box() { const t = this.track, f = this.prev; return t && f && { x: t.x / f.W, y: t.y / f.H, w: t.w / f.W, h: t.h / f.H, lost: t.lost, first: t.first }; }
}
function patch(f, x, y, w, h) {
  const out = new Float32Array(w * h);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) out[j * w + i] = f.gray[Math.min(f.H - 1, Math.max(0, y + j)) * f.W + Math.min(f.W - 1, Math.max(0, x + i))];
  return out;
}
export function blobsOf(a, b, cell = 4, thr = 28) {
  const gw = Math.floor(b.W / cell), gh = Math.floor(b.H / cell), grid = new Uint8Array(gw * gh);
  for (let gy = 0; gy < gh; gy++) for (let gx = 0; gx < gw; gx++) {
    let n = 0;
    for (let j = 0; j < cell; j++) for (let i = 0; i < cell; i++) {
      const k = (gy * cell + j) * b.W + gx * cell + i;
      if (Math.abs(a.gray[k] - b.gray[k]) > thr) n++;
    }
    if (n >= 4) grid[gy * gw + gx] = 1;
  }
  const out = [], seen = new Uint8Array(gw * gh);
  for (let s = 0; s < grid.length; s++) {
    if (!grid[s] || seen[s]) continue;
    let x0 = gw, y0 = gh, x1 = 0, y1 = 0, n = 0;
    const stack = [s];
    seen[s] = 1;
    while (stack.length) {
      const k = stack.pop(), x = k % gw, y = (k - x) / gw;
      n++; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]]) {
        const nx = x + dx, ny = y + dy, q = ny * gw + nx;
        if (nx >= 0 && ny >= 0 && nx < gw && ny < gh && grid[q] && !seen[q]) { seen[q] = 1; stack.push(q); }
      }
    }
    if (n >= 3 && n < gw * gh * 0.25) out.push({ x: x0 / gw, y: y0 / gh, w: (x1 - x0 + 1) / gw, h: (y1 - y0 + 1) / gh, n });
  }
  return out.sort((p, q) => q.n - p.n).slice(0, 25);
}
// Ausschnitt im neuen Bild suchen: um die erwartete Stelle herum, kleinste mittlere Abweichung gewinnt
export function follow(t, f, now) {
  if (t.lost) return;
  const R = 14, cx = Math.round(t.x + t.vx), cy = Math.round(t.y + t.vy);
  let best = Infinity, bx = cx, by = cy;
  for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) {
    const x = cx + dx, y = cy + dy;
    if (x < 0 || y < 0 || x + t.w > f.W || y + t.h > f.H) continue;
    let sum = 0;
    for (let j = 0; j < t.h && sum < best; j++) for (let i = 0; i < t.w; i++) sum += Math.abs(f.gray[(y + j) * f.W + x + i] - t.tpl[j * t.w + i]);
    if (sum < best) { best = sum; bx = x; by = y; }
  }
  const mean = best / t.h / t.w;
  if (!Number.isFinite(mean) || mean > 38) { if (++t.miss > 12) t.lost = true; return; }
  t.miss = 0;
  t.vx = t.vx * 0.6 + (bx - t.x) * 0.4; t.vy = t.vy * 0.6 + (by - t.y) * 0.4;
  t.x = bx; t.y = by;
  const fresh = patch(f, bx, by, t.w, t.h);
  for (let i = 0; i < fresh.length; i++) t.tpl[i] = t.tpl[i] * 0.8 + fresh[i] * 0.2; // langsam anpassen (Licht, Drehung)
  t.at = now;
}

// ---------- Anzeige über einem Kamerabild (immer an, kein Schalter) ----------
export function createVision(stage) {
  const canvas = h('canvas', { class: 'vision', hidden: true });
  const ctx = canvas.getContext('2d');
  stage.append(canvas);
  let on = false, lastTime = 0, el = null, shown = [], tracker = null, picked = null, busy = false, again = false, raf = 0, ms = 0, frameAt = 0, failed = '';
  let motion = new Motion();

  const isVideo = () => el?.tagName === 'VIDEO';
  // Wo liegt das eigentliche Bild in der Bühne? (Großansicht zeigt es mit Rand)
  function area() {
    const s = stage.getBoundingClientRect(), r = el.getBoundingClientRect();
    const nw = el.naturalWidth || el.videoWidth, nh = el.naturalHeight || el.videoHeight;
    if (!nw || !nh) return null;
    const k = Math.min(r.width / nw, r.height / nh), w = nw * k, hh = nh * k;
    return { x: r.left - s.left + (r.width - w) / 2, y: r.top - s.top + (r.height - hh) / 2, w, h: hh };
  }

  async function analyse() {
    if (busy) { again = true; return; } // läuft noch fürs alte Bild: danach gleich das neue
    if (!on || !el || !ready || engine.state !== 'bereit') return;
    if (isVideo() ? el.readyState < 2 || !el.videoWidth : !el.complete || !el.naturalWidth) return;
    busy = true;
    try {
      const src = el, r = await detect(await createImageBitmap(src));
      if (src !== el || !on) return;
      ms = ms ? ms * 0.8 + r.ms * 0.2 : r.ms;
      failed = '';
      const now = performance.now();
      if (isVideo()) {
        if (src.currentTime < lastTime) tracker = new Tracker(); // Clip fängt von vorn an: neu zählen
        lastTime = src.currentTime;
        tracker.update(r.found, now);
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
    const now = performance.now();
    if (isVideo()) analyse();
    const a = el && area(), list = a ? (isVideo() ? tracker.visible(now) : shown) : [];
    if (picked != null && !list.some((d) => d.id === picked) && !(isVideo() && tracker.tracks.some((t) => t.id === picked))) picked = null;
    if (isVideo() && el.readyState >= 2 && el.videoWidth) motion.step(el, now);
    if (a && isVideo()) moving(a, list);
    if (a) for (const d of list) box(a, d, d.id === picked);
    const m = a && motion.box();
    if (m) follower(a, m);
    hud(a, list);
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
    const label = `${NAME[d.type][0].toUpperCase()} ${String(d.id).padStart(2, '0')}${sel ? ` · ${Math.round(d.score * 100)} %` : ''}`;
    ctx.font = '500 10px "Noto Sans Variable", sans-serif';
    const tw = ctx.measureText(label).width + 8, ty = y - 15 < a.y ? y + hh + 1 : y - 15;
    ctx.fillStyle = 'rgb(8 10 14 / .78)'; ctx.fillRect(x, ty, tw, 14);
    ctx.fillStyle = c; ctx.fillRect(x, ty, 2, 14);
    ctx.fillStyle = '#f6f7f9'; ctx.fillText(label, x + 5, ty + 10.5);
  }

  // Bewegte Flecken, die keine erkannte Box haben: dünn gestrichelt
  function moving(a, list) {
    ctx.setLineDash([2, 3]); ctx.lineWidth = 1; ctx.strokeStyle = '#ffffff'; ctx.globalAlpha = 0.35;
    for (const b of motion.blobs) {
      if (list.some((d) => iou(d, b) > 0.1)) continue;
      ctx.strokeRect(a.x + b.x * a.w, a.y + b.y * a.h, b.w * a.w, b.h * a.h);
    }
    ctx.setLineDash([]); ctx.globalAlpha = 1;
  }
  function follower(a, m) {
    const x = a.x + m.x * a.w, y = a.y + m.y * a.h, w = m.w * a.w, hh = m.h * a.h, c = m.lost ? '#f59e2b' : '#ffffff';
    ctx.strokeStyle = c; ctx.lineWidth = 2; ctx.strokeRect(x, y, w, hh);
    ctx.globalAlpha = 0.35; ctx.lineWidth = 1; ctx.setLineDash([3, 4]); ctx.beginPath();
    ctx.moveTo(a.x, y + hh / 2); ctx.lineTo(x, y + hh / 2); ctx.moveTo(x + w, y + hh / 2); ctx.lineTo(a.x + a.w, y + hh / 2);
    ctx.moveTo(x + w / 2, a.y); ctx.lineTo(x + w / 2, y); ctx.moveTo(x + w / 2, y + hh); ctx.lineTo(x + w / 2, a.y + a.h);
    ctx.stroke(); ctx.setLineDash([]); ctx.globalAlpha = 1;
    const label = m.lost ? t('LOST') : t('FOLLOWING MOVEMENT');
    ctx.font = '500 10px "Noto Sans Variable", sans-serif';
    const tw = ctx.measureText(label).width + 8, ty = y - 15 < a.y ? y + hh + 1 : y - 15;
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
      } else lines.push(`${t('STILL {time}', { time: new Date(frameAt).toLocaleTimeString(locale) })} · ${backend === 'webgpu' ? 'GPU' : 'CPU'} ${Math.round(ms)} MS`);
      const p = picked != null && (isVideo() ? tracker.tracks.find((t) => t.id === picked) : shown.find((d) => d.id === picked));
      if (p) lines.push(t('SELECTED: {name}', { name: `${NAME[p.type][0].toUpperCase()} ${String(p.id).padStart(2, '0')}` }) + (isVideo() ? t(' · IN VIEW FOR {s} S', { s: Math.round((performance.now() - p.first) / 1000) }) : ''));
      const m = motion.box();
      if (m && !m.lost) lines.push(t('FOLLOWING MOVEMENT FOR {s} S · CLICK AGAIN TO STOP', { s: Math.round((performance.now() - m.first) / 1000) }));
      else if (isVideo() && motion.blobs.length && !p) lines.push(t('CLICK ANYTHING MOVING TO FOLLOW IT'));
    }
    ctx.font = '500 10px "Noto Sans Variable", sans-serif';
    const x0 = (a?.x ?? 0) + 6;
    let y0 = (a?.y ?? 0) + 6;
    for (const l of lines) {
      const tw = ctx.measureText(l).width + 10;
      ctx.fillStyle = 'rgb(8 10 14 / .72)'; ctx.fillRect(x0, y0, tw, 15);
      ctx.fillStyle = '#e8eef5'; ctx.fillText(l, x0 + 5, y0 + 11);
      y0 += 17;
    }
  }

  // Anklicken: kleinster Rahmen unter der Maus
  canvas.addEventListener('click', (e) => {
    const a = el && area();
    if (!a) return;
    const r = stage.getBoundingClientRect(), mx = (e.clientX - r.left - a.x) / a.w, my = (e.clientY - r.top - a.y) / a.h;
    const list = isVideo() ? tracker.visible(performance.now()) : shown;
    const hit = list.filter((d) => mx >= d.x && mx <= d.x + d.w && my >= d.y && my <= d.y + d.h).sort((p, q) => p.w * p.h - q.w * q.h)[0];
    if (motion.track && !motion.track.lost) { motion.track = null; if (!hit) return; } // nochmal klicken: Verfolgen aus
    picked = hit && hit.id !== picked ? hit.id : null;
    if (hit || !isVideo()) { motion.track = null; return; }
    // Nichts erkannt an der Stelle: bewegten Fleck dort (oder die Stelle selbst) per Bildvergleich verfolgen
    const blob = motion.blobs.find((b) => mx >= b.x - 0.02 && mx <= b.x + b.w + 0.02 && my >= b.y - 0.02 && my <= b.y + b.h + 0.02);
    if (blob) motion.start(blob.x + blob.w / 2, blob.y + blob.h / 2, blob.w, blob.h); else motion.start(mx, my);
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

  function watch(next) {
    if (el && el !== next) el.removeEventListener('load', onLoad);
    el = next;
    if (!stage.contains(canvas)) stage.append(canvas); // die Bühne wird bei jedem Bildwechsel neu befüllt
    shown = []; picked = null; tracker = new Tracker(); failed = ''; lastTime = 0; frameAt = 0; motion = new Motion();
    if (!el) return;
    if (isVideo()) el.controls = !on;
    else el.addEventListener('load', onLoad);
    if (on) analyse();
  }

  engine.look = () => ({ box: (() => { const a = el && area(), d = a && (isVideo() ? tracker.visible(performance.now()) : shown).sort((p, q) => q.w * q.h - p.w * p.h)[0]; return d ? { x: a.x + (d.x + d.w / 2) * a.w, y: a.y + (d.y + d.h / 2) * a.h, id: d.id } : null; })(), on, el: el?.tagName, shown: shown.length, tracks: tracker?.visible(performance.now()).length, total: tracker?.total, picked, ms: Math.round(ms), failed, backend }); // für Tests
  engine.pick = (id) => { picked = id; };
  engine.motion = () => ({ blobs: motion.blobs.length, track: motion.box() }); // für Tests
  engine.follow = (nx, ny) => motion.start(nx, ny);
  queueMicrotask(() => toggle(true)); // Erkennung läuft immer, sobald ein Kamerabild offen ist
  return {
    watch,
    destroy() { on = false; cancelAnimationFrame(raf); watchers.delete(redraw); el?.removeEventListener('load', onLoad); },
  };
}
