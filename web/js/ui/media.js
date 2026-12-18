// Bild oder Live-Video einer Kamera anzeigen, mit Umschalter und Großansicht.
import { icon } from '../icons.js';
import { clock, h } from '../util.js';
import { createVision } from '../vision/vision.js';

// Kamerabilder laufen über den eigenen Server, sonst darf die Analyse die Pixel nicht lesen.
const via = (m, url) => (m.analyse ? `/api/vision/frame?url=${encodeURIComponent(url)}` : url);
const fresh = (url) => `${url}${url.includes('?') ? '&' : '?'}_=${Date.now()}`;

export function createMedia(m) {
  const views = [
    m.stream && { label: 'Live', kind: 'stream', url: m.stream },
    m.video && { label: 'Video', kind: 'video', url: m.video },
    ...(m.images ?? []).map((i) => ({ ...i, kind: 'image' })),
  ].filter((v) => v && /^https:\/\//.test(v.url));
  const stage = h('div', { class: 'stage' }), note = h('span', { class: 'muted' });
  const tabs = h('div', { class: 'views' });
  const big = h('button', { class: 'icon-btn enlarge', type: 'button', title: 'Groß anzeigen', 'aria-label': 'Groß anzeigen', onclick: () => enlarge() }, icon('maximize-2'));
  const vision = m.analyse ? createVision(stage) : null;
  const el = h('div', { class: 'media' }, h('div', { class: 'stage-wrap' }, stage, vision?.button, big), views.length > 1 && tabs, note);
  let timer = null, hls = null, current = 0;
  const put = (node) => { stage.replaceChildren(node); vision?.watch(node.matches('img, video') ? node : null); };

  function halt() {
    clearInterval(timer);
    hls?.destroy();
    hls = null;
    stage.querySelector('video')?.pause();
  }
  function fail(v) {
    put(h('div', { class: 'empty' }, v.kind === 'image' ? 'Gerade kein Bild verfügbar' : 'Video läuft gerade nicht'));
    const next = views.findIndex((x) => x.kind === 'image');
    if (v.kind !== 'image' && next >= 0) show(next); // Standbild geht meistens noch
  }
  async function show(i) {
    halt();
    current = i;
    const v = views[i];
    [...tabs.children].forEach((b, n) => b.setAttribute('aria-pressed', n === i));
    if (!v) { note.textContent = ''; put(h('div', { class: 'empty' }, 'Kein Bild')); return; }
    if (v.kind === 'image') {
      const img = h('img', { alt: v.label, referrerpolicy: 'no-referrer' });
      const load = () => { img.src = via(m, m.refresh ? fresh(v.url) : v.url); };
      img.onload = () => { note.textContent = m.refresh ? `Geladen um ${clock(Date.now(), true)}, alle ${m.refresh} s neu` : m.by ?? ''; };
      img.onerror = () => { note.textContent = ''; if (stage.contains(img)) put(h('div', { class: 'empty' }, 'Gerade kein Bild verfügbar')); };
      put(img);
      load();
      if (m.refresh) timer = setInterval(() => { if (!document.hidden) { if (!stage.contains(img)) put(img); load(); } }, m.refresh * 1000);
      return;
    }
    const video = h('video', { muted: true, autoplay: true, playsInline: true, loop: v.kind === 'video', controls: true });
    put(video);
    note.textContent = v.kind === 'stream' ? 'Live-Übertragung' : 'Kurzer Clip, alle paar Minuten neu';
    if (v.kind === 'video') { video.src = via(m, v.url); video.onerror = () => fail(v); return; }
    const { default: Hls } = await import('/vendor/hls/hls.light.min.mjs');
    if (current !== i || !stage.contains(video)) return;
    hls = new Hls({ maxBufferLength: 15 });
    hls.on(Hls.Events.ERROR, (_, d) => { if (d.fatal) { console.warn('Live-Video:', d.details, d.response?.code ?? ''); hls?.destroy(); hls = null; fail(v); } });
    hls.loadSource(via(m, v.url)); // Caltrans erlaubt das Abspielen nicht von fremden Seiten, darum über den eigenen Server
    hls.attachMedia(video);
  }
  function enlarge() { // dasselbe Element in ein Fenster verschieben, Video läuft weiter
    const dlg = h('dialog', { class: 'lightbox', onclick: (e) => { if (e.target === dlg) dlg.close(); } });
    const wrap = stage.parentElement;
    dlg.append(stage, h('button', { class: 'icon-btn close', type: 'button', title: 'Schließen', 'aria-label': 'Schließen', onclick: () => dlg.close() }, icon('x')));
    dlg.addEventListener('close', () => { wrap.prepend(stage); dlg.remove(); stage.querySelector('video')?.play().catch(() => {}); });
    document.body.append(dlg);
    dlg.showModal();
    stage.querySelector('video')?.play().catch(() => {});
  }

  views.forEach((v, i) => tabs.append(h('button', { type: 'button', class: 'chip', onclick: () => show(i) }, v.label)));
  show(0);
  return { el, stop() { halt(); vision?.destroy(); } };
}
