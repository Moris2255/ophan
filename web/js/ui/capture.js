import { icon } from '../icons.js';
import { h, store } from '../util.js';
import { t } from '../i18n.js';
import { webm } from '../webm.js';

const KEEP = 20_000, FPS = 15, LONGEST = 10 * 60_000, PAUSE = 5000;
export const replayOn = () => store.get('cam.replay', true);
const two = (n) => String(n).padStart(2, '0');
const stamp = (d = new Date()) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}-${two(d.getMinutes())}-${two(d.getSeconds())}`;
const fail = async (r) => { const d = await r.json().catch(() => ({})); if (!r.ok || d.error) throw new Error(d.error || r.statusText); return d; };
export const openCaptures = () => fetch('/api/captures/folder', { method: 'POST' }).then(fail);
const upload = (blob, name, ext) => fetch(`/api/captures?name=${encodeURIComponent(name)}&ext=${ext}`, { method: 'POST', body: blob }).then(fail);

const recording = new Set();
const mark = (stop, on) => {
  if (on) recording.add(stop); else recording.delete(stop);
  dispatchEvent(new Event(recording.size ? 'ophan:recording' : 'ophan:recorded'));
};
window.ophanSaveAll = () => Promise.race([Promise.allSettled([...recording].map((stop) => stop())), new Promise((r) => setTimeout(r, 4000))]).then(() => null);

export function createCapture(m, stage) {
  const name = String(m.name ?? 'Camera');
  let enc = null, w = 0, hh = 0, canvas = null, g = null, ring = [], rec = null, lastTime = -1, wantKey = true, lastKey = -1e12, ticks = 0, hideAt = 0;
  const live = () => { const v = stage.querySelector('video'); return v && v.readyState >= 2 && v.videoWidth ? v : null; };
  const picture = () => { const p = stage.querySelector('video, img'); return p && (p.videoWidth || p.naturalWidth) ? p : null; };
  const btn = (name, label, fn) => h('button', { class: 'icon-btn', type: 'button', title: label, 'aria-label': label, hidden: true, onclick: (e) => { e.stopPropagation(); fn(); } }, icon(name, 16));
  const photoBtn = btn('camera', t('Take photo'), photo);
  const recBtn = btn('circle', t('Record video'), () => (rec ? stopRec() : startRec()));
  const backBtn = btn('history', t('Save the last 20 seconds'), saveBack);
  const time = h('span', { class: 'cap-time', hidden: true });
  const say = h('button', { class: 'cap-note', type: 'button', hidden: true, onclick: (e) => { e.stopPropagation(); openCaptures().catch((err) => note(t('Could not open the folder ({e})', { e: err.message }))); } });
  const el = h('div', { class: 'cap-tools' }, photoBtn, recBtn, time, backBtn, say);

  const show = (node, on) => { if (node.hidden === on) node.hidden = !on; };
  function paint() {
    const v = live();
    show(photoBtn, !!picture());
    show(recBtn, !!(v || rec));
    show(backBtn, !!v && replayOn());
    recBtn.classList.toggle('on', !!rec);
    const label = rec ? t('Stop recording') : t('Record video');
    if (recBtn.title !== label) { recBtn.title = label; recBtn.setAttribute('aria-label', label); }
    show(time, !!rec);
    if (rec) { const s = Math.floor((Date.now() - rec.at - rec.skip) / 1000), txt = `${Math.floor(s / 60)}:${two(s % 60)}`; if (time.textContent !== txt) time.textContent = txt; }
    if (hideAt && Date.now() > hideAt) { hideAt = 0; say.hidden = true; }
    el.classList.toggle('busy', !!rec || !say.hidden);
  }
  function note(text, link = false) {
    say.textContent = text;
    say.classList.toggle('link', link);
    say.hidden = false;
    hideAt = Date.now() + 8000;
    paint();
  }
  function save(blob, ext) {
    if (!blob?.size) { note(t('Nothing recorded yet')); return Promise.resolve(); }
    return upload(blob, `${name} ${stamp()}`, ext).then(() => note(t('Saved · open folder'), true), (err) => note(t('Could not save ({e})', { e: err.message })));
  }
  async function photo() {
    const p = picture();
    if (!p) return;
    const c = document.createElement('canvas');
    c.width = p.videoWidth || p.naturalWidth; c.height = p.videoHeight || p.naturalHeight;
    try {
      c.getContext('2d').drawImage(p, 0, 0, c.width, c.height);
      await save(await new Promise((r) => c.toBlob(r, 'image/png')), 'png');
    } catch (err) { note(t('Could not save ({e})', { e: err.message })); }
  }
  const clip = (frames) => (frames.length > 1 ? webm(frames, { width: w, height: hh }) : null);
  function saveBack() { save(clip(ring.slice()), 'webm'); }
  const begin = () => { rec = { at: Date.now(), frames: [], skip: 0, last: null }; mark(stopRec, true); };
  function startRec() { if (!live()) return; begin(); wantKey = true; paint(); }
  function stopRec() { const r = rec; rec = null; mark(stopRec, false); paint(); return r && save(clip(r.frames), 'webm'); }
  function close() { try { if (enc && enc.state !== 'closed') enc.close(); } catch {} enc = null; ring = []; }
  function open(W, H) {
    if (rec?.frames.length) { stopRec(); begin(); }
    close();
    w = W; hh = H;
    canvas = new OffscreenCanvas(W, H); g = canvas.getContext('2d', { alpha: false });
    enc = new VideoEncoder({ output: got, error: (err) => { console.warn('Recording:', err.message); close(); } });
    enc.configure({ codec: 'vp8', width: W, height: H, bitrate: 2_500_000, framerate: FPS, latencyMode: 'realtime' });
    wantKey = true;
  }
  function got(chunk) {
    const f = { t: chunk.timestamp / 1000, key: chunk.type === 'key', data: new Uint8Array(chunk.byteLength) };
    chunk.copyTo(f.data);
    if (replayOn()) {
      if (ring.length && f.t - ring.at(-1).t > PAUSE) ring = [];
      if (ring.length || f.key) ring.push(f);
      const edge = f.t - KEEP;
      let cut = 0;
      for (let i = 1; i < ring.length && ring[i].t <= edge; i++) if (ring[i].key) cut = i;
      if (cut) ring.splice(0, cut);
    } else if (ring.length) ring = [];
    if (rec && (rec.frames.length || f.key)) {
      const gap = rec.last == null ? 0 : f.t - rec.last;
      rec.last = f.t;
      if (gap > PAUSE) rec.skip += gap - 1000 / FPS;
      rec.frames.push(rec.skip ? { ...f, t: f.t - rec.skip } : f);
      if (rec.frames.at(-1).t - rec.frames[0].t >= LONGEST) stopRec();
    }
  }
  function grab() {
    if (++ticks % 4 === 0) paint();
    const v = live();
    if (!v || !(rec || replayOn())) { if (enc && !rec && !replayOn()) close(); return; }
    if (v.currentTime === lastTime) return;
    lastTime = v.currentTime;
    const k = Math.min(1, 1280 / v.videoWidth), W = Math.round((v.videoWidth * k) / 2) * 2, H = Math.round((v.videoHeight * k) / 2) * 2;
    if (!enc || W !== w || H !== hh) open(W, H);
    if (enc?.state !== 'configured' || enc.encodeQueueSize > 4) return;
    try { g.drawImage(v, 0, 0, W, H); } catch { return; }
    const ts = Math.round(performance.now() * 1000), key = wantKey || ts - lastKey >= 1_000_000;
    if (key) { wantKey = false; lastKey = ts; }
    const frame = new VideoFrame(canvas, { timestamp: ts });
    try { enc.encode(frame, { keyFrame: key }); } catch (err) { console.warn('Recording:', err.message); } finally { frame.close(); }
  }
  const timer = typeof VideoEncoder === 'function' ? setInterval(grab, 1000 / FPS) : setInterval(paint, 500);
  return {
    el,
    stop() { clearInterval(timer); if (rec) stopRec(); close(); el.remove(); },
  };
}
