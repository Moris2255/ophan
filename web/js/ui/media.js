// Bild oder Live-Video einer Kamera anzeigen, mit Umschalter und Großansicht.
import { icon } from '../icons.js';
import { clock, h } from '../util.js';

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
  const el = h('div', { class: 'media' }, h('div', { class: 'stage-wrap' }, stage, big), views.length > 1 && tabs, note);
  let timer = null, hls = null, current = 0;

  function stop() {
    clearInterval(timer);
    hls?.destroy();
    hls = null;
    stage.querySelector('video')?.pause();
  }
  function fail(v) {
    stage.replaceChildren(h('div', { class: 'empty' }, v.kind === 'image' ? 'Gerade kein Bild verfügbar' : 'Video läuft gerade nicht'));
    const next = views.findIndex((x) => x.kind === 'image');
    if (v.kind !== 'image' && next >= 0) show(next); // Standbild geht meistens noch
  }
  async function show(i) {
    stop();
    current = i;
    const v = views[i];
    [...tabs.children].forEach((b, n) => b.setAttribute('aria-pressed', n === i));
    if (!v) { note.textContent = ''; stage.replaceChildren(h('div', { class: 'empty' }, 'Kein Bild')); return; }
    if (v.kind === 'image') {
      const img = h('img', { alt: v.label, referrerpolicy: 'no-referrer' });
      const load = () => { img.src = m.refresh ? fresh(v.url) : v.url; };
      img.onload = () => { note.textContent = m.refresh ? `Geladen um ${clock(Date.now(), true)}, alle ${m.refresh} s neu` : m.by ?? ''; };
      img.onerror = () => { note.textContent = ''; if (stage.contains(img)) stage.replaceChildren(h('div', { class: 'empty' }, 'Gerade kein Bild verfügbar')); };
      stage.replaceChildren(img);
      load();
      if (m.refresh) timer = setInterval(() => { if (!document.hidden) { if (!stage.contains(img)) stage.replaceChildren(img); load(); } }, m.refresh * 1000);
      return;
    }
    const video = h('video', { muted: true, autoplay: true, playsInline: true, loop: v.kind === 'video', controls: true });
    stage.replaceChildren(video);
    note.textContent = v.kind === 'stream' ? 'Live-Übertragung' : 'Kurzer Clip, alle paar Minuten neu';
    if (v.kind === 'video') { video.src = v.url; video.onerror = () => fail(v); return; }
    const { default: Hls } = await import('/vendor/hls/hls.light.min.mjs');
    if (current !== i || !stage.contains(video)) return;
    hls = new Hls({ maxBufferLength: 15 });
    hls.on(Hls.Events.ERROR, (_, d) => { if (d.fatal) { hls?.destroy(); hls = null; fail(v); } });
    hls.loadSource(v.url);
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
  return { el, stop };
}
