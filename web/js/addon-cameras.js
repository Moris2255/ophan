import cameras, { nearCameras, usable } from './layers/cameras.js';
import { select } from './selection.js';
import { detectImage, engine, menuExtras } from './vision/vision.js';
import { Mjpeg } from './ui/mjpeg.js';
import { h } from './util.js';

const via = (url) => `/api/vision/frame?url=${encodeURIComponent(url)}`;
const given = (cam) => {
  const it = cameras.items.get(typeof cam === 'object' ? cam?.id : cam);
  if (!it) throw new Error('camera not found');
  return it;
};
const show = (it) => ({ ...it, live: !!it.stream });
const later = (ms, text) => new Promise((_, no) => setTimeout(() => no(new Error(text)), ms));

async function video(cam) {
  const it = given(cam), url = it.stream || it.video;
  if (!url) throw new Error('this camera has no video');
  const el = h('video', { muted: true, autoplay: true, playsInline: true, loop: !it.stream });
  let hls = null;
  const stop = () => { hls?.destroy(); hls = null; el.pause(); el.removeAttribute('src'); el.remove(); };
  const ready = new Promise((ok, no) => {
    el.addEventListener('loadeddata', () => ok(), { once: true });
    el.addEventListener('error', () => no(new Error('camera video does not play')), { once: true });
    if (!it.stream) { el.src = via(url); return; }
    (it.feed === 'mjpeg' ? Promise.resolve({ default: Mjpeg }) : import('/vendor/hls/hls.light.min.mjs')).then(({ default: Hls }) => {
      hls = new Hls({ maxBufferLength: 15 });
      hls.on('hlsError', (_, d) => { if (d.fatal) no(new Error(`camera video: ${d.details}`)); });
      hls.loadSource(via(url));
      hls.attachMedia(el);
    }).catch(no);
  });
  try { await Promise.race([ready, later(25_000, 'camera video: no answer')]); } catch (err) { stop(); throw err; }
  el.play().catch(() => {});
  return { el, stop };
}

async function frame(cam) {
  const it = given(cam);
  if (it.lookup && !it.images.length) await cameras.load(it);
  const pic = it.images.find((i) => i.kind !== 'embed' && /^https:/.test(i.url));
  const canvas = document.createElement('canvas');
  const paint = (src, w, hh) => { canvas.width = w; canvas.height = hh; canvas.getContext('2d').drawImage(src, 0, 0, w, hh); return canvas; };
  if (pic) {
    const r = await fetch(via(pic.url));
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error ?? `camera: HTTP ${r.status}`);
    const b = await createImageBitmap(await r.blob());
    return paint(b, b.width, b.height);
  }
  const v = await video(it);
  try { return paint(v.el, v.el.videoWidth, v.el.videoHeight); } finally { v.stop(); }
}

const isCam = (x) => typeof x === 'string' || typeof x === 'number' || (x?.id != null && !(x instanceof Element));
export const cameraTools = (undo) => ({
  all: () => [...cameras.items.values()].filter(usable).map(show),
  near: (lat, lon, { count = 10, km = 60 } = {}) => nearCameras(lat, lon, count, null, km, true).map(({ cam, m }) => ({ ...show(cam), distance: m })),
  get: (id) => show(given(id)),
  open: (cam) => select(cameras, given(cam)),
  frame,
  async video(cam) { const v = await video(cam); undo.push(v.stop); return v; },
  screens: () => [...(engine.all ?? [])].map((x) => x.screen),
  addMenu(o) {
    if (!o?.title || typeof o.onclick !== 'function') throw new Error('addMenu needs title and onclick');
    const item = { ...o, onclick: ({ camera, vehicle }) => o.onclick({ camera: cameras.items.has(camera) ? show(cameras.items.get(camera)) : null, vehicle }) }, remove = () => menuExtras.delete(item);
    menuExtras.add(item);
    undo.push(remove);
    return { remove };
  },
  detect: async (x) => detectImage(isCam(x) ? await frame(x) : x),
});
