// KAMERA-ANALYSE: Rahmen um Autos, LKW, Busse, Räder und Personen, direkt über dem Kamerabild.
// Bei Live-Video bekommt jedes Fahrzeug eine Nummer, die mitwandert. Anklicken hebt es hervor.
// Bewusst nicht dabei: Gesichter erkennen, Kennzeichen lesen, Leute über Kameras hinweg verfolgen.
import { h, store } from '../util.js';
import { locale, t } from '../i18n.js';
import { Speedometer, regionOf } from './speed.js';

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
function detect(image, tiles) {
  return new Promise((resolve, reject) => {
    const id = ++seq;
    waiting.set(id, { resolve, reject });
    worker.postMessage({ type: 'detect', id, image, tiles }, [image]);
  });
}

// ---------- Nummern über mehrere Bilder (nur bei Video) ----------
const iou = (a, b) => {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x), hh = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return w <= 0 || hh <= 0 ? 0 : (w * hh) / (a.w * a.h + b.w * b.h - w * hh);
};
export class Tracker {
  constructor() { this.tracks = []; this.next = 1; this.total = {}; this.lag = 0; }
  // Vorhersage bis jetzt: Mitte wandert mit dem Tempo, Größe wächst mit (Autos auf die Kamera zu werden größer und schneller).
  where(t, now) {
    const dt = Math.min(now - t.t, 600), w = Math.max(t.w * 0.5, t.w + (t.vw ?? 0) * dt), h = Math.max(t.h * 0.5, t.h + (t.vh ?? 0) * dt);
    const cx = t.x + t.w / 2 + t.vx * dt, cy = t.y + t.h / 2 + t.vy * dt;
    return { x: cx - w / 2, y: cy - h / 2, w, h };
  }
  update(found, now, seen = now) { // seen = Moment, in dem das Bild auf dem Schirm war (nur fürs Messen)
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
      if (t.hits >= 2) { const p = this.where(t, seen), off = Math.hypot(p.x + p.w / 2 - d.x - d.w / 2, p.y + p.h / 2 - d.y - d.h / 2) / Math.max(d.w, 1e-3); this.lag = this.lag * 0.95 + off * 0.05; }
      const vx = (d.x + d.w / 2 - (t.x + t.w / 2)) / dt, vy = (d.y + d.h / 2 - (t.y + t.h / 2)) / dt;
      const vw = (d.w - t.w) / dt, vh = (d.h - t.h) / dt;
      // Beim zweiten Treffer gleich das volle Tempo nehmen (vorher 0): sonst hängt jeder neue Rahmen eine Sekunde hinterher.
      const a = t.hits < 2 ? 1 : 0.5;
      t.vx = t.vx * (1 - a) + vx * a; t.vy = t.vy * (1 - a) + vy * a;
      t.vw = (t.vw ?? 0) * (1 - a * 0.2) + vw * a * 0.2; t.vh = (t.vh ?? 0) * (1 - a * 0.2) + vh * a * 0.2;
      // Rahmen leicht glätten: die neue Messung zählt 80 %, die Vorhersage 20 % (mehr Glätten = Rahmen hängt hinterher).
      const p = this.where(t, now), k = t.hits >= 2 ? 0.8 : 1;
      const mix = (a, b) => b * k + a * (1 - k);
      Object.assign(t, { x: mix(p.x, d.x), y: mix(p.y, d.y), w: mix(p.w, d.w), h: mix(p.h, d.h), score: d.score, t: now, miss: 0 });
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

// ---------- Anzeige über einem Kamerabild (immer an, kein Schalter) ----------
// where = { lat, lon, name } der Kamera: für Fahrzeugmaße je Land und das Tempolimit der Straße
export function createVision(stage, where = null) {
  const canvas = h('canvas', { class: 'vision', hidden: true });
  const ctx = canvas.getContext('2d');
  stage.append(canvas);
  let on = false, lastTime = 0, el = null, shown = [], tracker = null, picked = null, busy = false, again = false, raf = 0, ms = 0, frameAt = 0, failed = '', round = 0, shownAt = 0;
  const meter = new Speedometer(regionOf(where?.lat, where?.lon));
  // Einstellung „Tempo an Kameras“: aus, km/h oder mph (Einstellungen → Allgemein)
  let unit = store.get('speedUnit', 'kmh');
  const onUnit = () => { unit = store.get('speedUnit', 'kmh'); };
  addEventListener('ophan:speed-unit', onUnit);
  // Tempolimit der Straße (OpenStreetMap), nur zum Vergleichen: fließt / zäh / Stau
  let limit = null;
  if (where?.lat != null) fetch(`/api/vision/limit?lat=${where.lat}&lon=${where.lon}&name=${encodeURIComponent(where.name ?? '')}`).then((r) => r.json()).then((d) => { if (d.found) limit = d; }).catch(() => {});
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
      if (++moving >= 2) { meter.reset(); tracker = new Tracker(); bg = g; moving = 0; movedAt = now; moves++; }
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
      // Video: ganzes Bild + nur eine Kachel reihum (schnell). Standbild: alle Kacheln (Zeit spielt keine Rolle).
      const src = el, video = isVideo(), mode = engine.test ?? {}, tiles = video && !mode.allTiles ? round++ % 4 : 'all';
      const now0 = performance.now(), shot = video && shownAt && now0 - shownAt < 250 ? Math.min(now0, shownAt) : now0, r = await detect(await createImageBitmap(src), tiles);
      if (src !== el || !on) return;
      ms = ms ? ms * 0.8 + r.ms * 0.2 : r.ms;
      failed = '';
      if (video) {
        if (src.currentTime < lastTime) tracker = new Tracker(); // Clip fängt von vorn an: neu zählen
        lastTime = src.currentTime;
        // Wichtig: Die Rahmen gehören zum Moment, als das Bild aufgenommen wurde, nicht zu jetzt.
        // Ab da rechnet der Tracker sie mit der Fahrtrichtung bis zur Gegenwart weiter, so hängen sie nicht hinterher.
        tracker.update(r.found, mode.stale ? performance.now() : shot, shot);
        // Tempo: die Kamera misst sich über die Autos selbst ein, dann bekommt jedes Fahrzeug eine Schätzung.
        const W = src.videoWidth, H = src.videoHeight;
        for (const t of tracker.tracks) {
          if (t.miss) continue;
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
    // Video: Rahmen für das Bild, das gerade wirklich zu sehen ist (es ist selbst schon ein Stück alt), nicht für „jetzt“.
    // Nachgestellt (Auto kommt auf die Kamera zu, 15 Bilder/s): halb so weit neben dem Auto wie vorher.
    const wall = performance.now(), now = isVideo() && shownAt && wall - shownAt < 250 ? Math.min(wall, shownAt) : wall;
    if (isVideo()) analyse();
    const a = el && area(), list = a ? (isVideo() ? tracker.visible(now) : shown) : [];
    if (picked != null && !list.some((d) => d.id === picked) && !(isVideo() && tracker.tracks.some((t) => t.id === picked))) picked = null;
    if (a) for (const d of list) box(a, d, d.id === picked);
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
    const speed = unit !== 'off' && d.kmh >= 8 ? ` · ${km(d.kmh)}` : '';
    const label = `${NAME[d.type][0].toUpperCase()} ${String(d.id).padStart(2, '0')}${speed}${sel ? ` · ${Math.round(d.score * 100)} %` : ''}`;
    ctx.font = '500 10px "Noto Sans Variable", sans-serif';
    const tw = ctx.measureText(label).width + 8, ty = y - 15 < a.y ? y + hh + 1 : y - 15;
    ctx.fillStyle = 'rgb(8 10 14 / .78)'; ctx.fillRect(x, ty, tw, 14);
    ctx.fillStyle = c; ctx.fillRect(x, ty, 2, 14);
    ctx.fillStyle = '#f6f7f9'; ctx.fillText(label, x + 5, ty + 10.5);
  }

  function hud(a, list) {
    const lines = [];
    if (engine.state === 'laden') lines.push(t('LOADING DETECTION · {p} % OF 121 MB (ONE TIME)', { p: Math.round(engine.progress * 100) }));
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
    picked = hit && hit.id !== picked ? hit.id : null;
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

  // Wann das gerade sichtbare Videobild wirklich auf den Schirm kam (der Browser meldet jedes Bild).
  // Diese Zeit bekommt die Erkennung, nicht „jetzt“: das Bild ist beim Abgreifen schon bis zu ein Bild alt, sonst hinkt der Rahmen nach.
  function frames(v) {
    if (!v.requestVideoFrameCallback) return;
    const next = (now, meta) => { if (v !== el) return; shownAt = meta.expectedDisplayTime ?? now; v.requestVideoFrameCallback(next); };
    v.requestVideoFrameCallback(next);
  }

  function watch(next) {
    if (el && el !== next) el.removeEventListener('load', onLoad);
    el = next;
    if (!stage.contains(canvas)) stage.append(canvas); // die Bühne wird bei jedem Bildwechsel neu befüllt
    shown = []; picked = null; tracker = new Tracker(); failed = ''; lastTime = 0; frameAt = 0; shownAt = 0;
    meter.reset(); bg = null; moving = 0; movedAt = -1e9;
    if (!el) return;
    if (isVideo()) { el.controls = !on; frames(el); } else el.addEventListener('load', onLoad);
    if (on) analyse();
  }

  engine.speed = () => ({ unit, limit, region: regionOf(where?.lat, where?.lon), ready: meter.ready, progress: meter.progress, avg: meter.average(performance.now()), moves, kmh: tracker?.tracks.filter((x) => x.kmh != null).map((x) => [x.type, Math.round(x.kmh)]) }); // für Tests
  engine.lag = () => tracker?.lag ?? 0; // für Tests: wie weit der Rahmen im Schnitt neben dem Fahrzeug lag (in Rahmenbreiten)
  engine.look = () => ({ box: (() => { const a = el && area(), d = a && (isVideo() ? tracker.visible(performance.now()) : shown).sort((p, q) => q.w * q.h - p.w * p.h)[0]; return d ? { x: a.x + (d.x + d.w / 2) * a.w, y: a.y + (d.y + d.h / 2) * a.h, id: d.id } : null; })(), on, el: el?.tagName, shown: shown.length, tracks: tracker?.visible(performance.now()).length, total: tracker?.total, picked, ms: Math.round(ms), failed, backend }); // für Tests
  engine.pick = (id) => { picked = id; };
  queueMicrotask(() => toggle(true)); // Erkennung läuft immer, sobald ein Kamerabild offen ist
  return {
    watch,
    destroy() { on = false; cancelAnimationFrame(raf); watchers.delete(redraw); removeEventListener('ophan:speed-unit', onUnit); el?.removeEventListener('load', onLoad); },
  };
}
