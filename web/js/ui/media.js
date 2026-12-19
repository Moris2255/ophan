// Bild oder Live-Video einer Kamera anzeigen, mit Umschalter und Großansicht.
import { icon } from '../icons.js';
import { clock, h } from '../util.js';
import { createVision } from '../vision/vision.js';
import { createRoadMap } from './roadmap.js';
import { t } from '../i18n.js';

// Kamerabilder laufen über den eigenen Server, sonst darf die Analyse die Pixel nicht lesen.
const via = (m, url) => (m.analyse || m.proxy ? `/api/vision/frame?url=${encodeURIComponent(url)}` : url);
const fresh = (url) => `${url}${url.includes('?') ? '&' : '?'}_=${Date.now()}`;

export function createMedia(m) {
  const views = [
    m.stream && { label: 'Live', kind: 'stream', url: m.stream },
    m.video && { label: 'Video', kind: 'video', url: m.video },
    ...(m.images ?? []).map((i) => ({ ...i, kind: i.kind === 'embed' ? 'embed' : 'image' })),
  ].filter((v) => v && /^https:\/\//.test(v.url));
  const stage = h('div', { class: 'stage' }), note = h('span', { class: 'muted' });
  const tabs = h('div', { class: 'views' });
  const big = h('button', { class: 'icon-btn enlarge', type: 'button', title: t('Enlarge'), 'aria-label': t('Enlarge'), onclick: () => enlarge() }, icon('maximize-2'));
  const vision = m.analyse ? createVision(stage, m.where, { mini: !!m.mini }) : null;
  const el = h('div', { class: 'media' }, h('div', { class: 'stage-wrap' }, stage, big), views.length > 1 && tabs, note);
  let timer = null, hls = null, current = 0, watch = null, again = null, tries = 0;
  const put = (node) => { stage.replaceChildren(node); vision?.watch(node.matches('img, video') ? node : null); };

  function halt() {
    clearInterval(timer); clearInterval(watch); clearTimeout(again);
    hls?.destroy();
    hls = null;
    stage.querySelector('video')?.pause();
  }
  // Live-Video weg: erst ein paarmal neu verbinden, dann Standbild zeigen und in 45 s wieder Live probieren.
  // Kurze Netz-Aussetzer machen so nicht dauerhaft ein Standbild aus einer Live-Kamera.
  function fail(v) {
    const i = views.indexOf(v);
    if (v.kind === 'stream' && tries < 3) { tries++; halt(); note.textContent = t('Reconnecting…'); again = setTimeout(() => show(i, true), 2500 * tries); return; }
    put(h('div', { class: 'empty' }, v.kind === 'image' ? t('No image available right now') : t('Video is not playing right now')));
    const next = views.findIndex((x) => x.kind === 'image');
    if (v.kind !== 'image' && next >= 0) show(next); // Standbild geht meistens noch
    if (v.kind === 'stream' && next < 0) note.textContent = t('Trying again shortly');
    if (v.kind === 'stream') { const retry = setTimeout(() => { if (current === next || next < 0) show(i, true); }, 45000); again = retry; }
  }
  async function show(i, auto = false) {
    halt();
    if (!auto) tries = 0;
    current = i;
    const v = views[i];
    [...tabs.children].forEach((b, n) => b.setAttribute('aria-pressed', n === i));
    if (!v) { note.textContent = ''; put(h('div', { class: 'empty' }, t('No image'))); return; }
    if (v.kind === 'embed') { // Zeitraffer-Player des Anbieters (nur feste https-Adressen vom Server)
      put(h('iframe', { class: 'embed', src: v.url, allow: 'autoplay; fullscreen', referrerpolicy: 'no-referrer', loading: 'lazy' }));
      note.textContent = t('Time-lapse of today by windy.com');
      return;
    }
    if (v.kind === 'image') {
      const img = h('img', { alt: v.label, referrerpolicy: 'no-referrer' });
      const load = () => { img.src = via(m, m.refresh ? fresh(v.url) : v.url); };
      img.onload = () => { note.textContent = m.refresh ? t('Loaded at {time}, refreshes every {s} s', { time: clock(Date.now(), true), s: m.refresh }) : m.by ?? ''; };
      img.onerror = () => { note.textContent = ''; if (stage.contains(img)) put(h('div', { class: 'empty' }, t('No image available right now'))); };
      put(img);
      load();
      if (m.refresh) timer = setInterval(() => { if (!document.hidden) { if (!stage.contains(img)) put(img); load(); } }, m.refresh * 1000);
      return;
    }
    const video = h('video', { muted: true, autoplay: true, playsInline: true, loop: v.kind === 'video', controls: true });
    put(video);
    note.textContent = v.kind === 'stream' ? t('Live stream') : t('Short clip, new every few minutes');
    if (v.kind === 'video') { video.src = via(m, v.url); video.onerror = () => fail(v); return; }
    const { default: Hls } = await import('/vendor/hls/hls.light.min.mjs');
    if (current !== i || !stage.contains(video)) return;
    hls = new Hls({ maxBufferLength: 15 });
    hls.on(Hls.Events.ERROR, (_, d) => { if (d.fatal) { console.warn('Live video:', d.details, d.response?.code ?? ''); hls?.destroy(); hls = null; if (d.response?.code === 404) tries = 3; fail(v); } }); // 404 = Betreiber sendet gerade nicht: gleich Standbild
    hls.loadSource(via(m, v.url)); // Caltrans erlaubt das Abspielen nicht von fremden Seiten, darum über den eigenen Server
    hls.attachMedia(video);
    // Wächter: läuft das Bild 20 s nicht weiter (Stream hängt still), neu verbinden
    let last = -1, still = 0;
    watch = setInterval(() => {
      if (document.hidden || video.paused && video.readyState >= 2) return;
      if (video.currentTime !== last) { last = video.currentTime; still = 0; if (last > 0) { tries = 0; if (note.textContent !== t('Live stream')) note.textContent = t('Live stream'); } return; }
      if ((still += 5) >= 20) { console.warn('Live video: stalled'); hls?.destroy(); hls = null; fail(v); }
    }, 5000);
  }
  // Großansicht: dasselbe Element verschieben (Video läuft weiter).
  // Kameras (m.side): groß über der Weltkugel, zwischen den Leisten. Oben die Kamera, darunter links und rechts die zwei nächsten,
  // dazwischen eine kleine Karte von oben: wo stehen sie, wohin schaut jede, und alle anderen zum Anklicken. Die Erkennung läuft auf allen dreien.
  // Alles andere (z. B. Flugzeugfoto): eigenes Fenster.
  let dlg = null, minis = [], map = null, shown = [];
  const entry = (cam, mark, vis, out) => ({ cam, mark, sight: () => vis?.sight() ?? null, live: !!(cam.stream || cam.video), say: (s) => { if (out.textContent !== s) out.textContent = s; } });
  function enlarge() {
    if (dlg) return;
    const byUser = () => { shrink(); m.closed?.(); };
    dlg = h(m.side ? 'div' : 'dialog', { class: m.side ? 'bigcam' : 'lightbox', onclick: (e) => { if (e.target === dlg) byUser(); } });
    const main = h('div', { class: 'lb-main' }, stage, h('button', { class: 'icon-btn close', type: 'button', title: t('Close'), 'aria-label': t('Close'), onclick: byUser }, icon('x')));
    const slots = m.side ? [h('div', { class: 'lb-side' }), h('div', { class: 'lb-side' })] : [];
    dlg.append(m.side ? h('div', { class: 'trio' }, main, ...slots) : main);
    if (m.side) {
      const said = h('span', { class: 'muted' });
      main.append(h('div', { class: 'lb-name' }, h('span', {}, m.name), said));
      shown = [entry(m, 'main', vision, said)];
      map = createRoadMap(() => shown, { others: m.others, pick: m.pick });
      slots[0].after(map.el);
      document.addEventListener('keydown', arrows);
      document.getElementById('map').append(dlg);
      document.body.classList.add('cam-big');
    } else {
      dlg.addEventListener('close', byUser);
      document.body.append(dlg);
      dlg.showModal();
    }
    stage.querySelector('video')?.play().catch(() => {});
    if (m.side) side(slots);
  }
  function shrink() { // zurück in die Leiste
    if (!dlg) return false;
    minis.forEach((x) => x.stop()); minis = []; map?.stop(); map = null; shown = [];
    document.removeEventListener('keydown', arrows);
    if (m.side) document.body.classList.remove('cam-big');
    el.querySelector('.stage-wrap').prepend(stage);
    dlg.remove(); dlg = null;
    stage.querySelector('video')?.play().catch(() => {});
    return true;
  }
  const arrows = (e) => {
    const k = { ArrowLeft: 0, ArrowRight: 1 }[e.key];
    if (k != null && !e.target.closest?.('input, textarea, video, dialog, #settings, [role="slider"]')) dlg?.querySelectorAll('.lb-side')[k]?.querySelector('.lb-pick')?.click();
  };
  async function side(slots) {
    const list = await m.side().catch(() => []);
    if (!dlg) return;
    slots.forEach((slot, i) => {
      const n = list[i];
      if (!n) { slot.append(h('div', { class: 'lb-none muted' }, i ? '' : t('No other camera nearby'))); return; }
      const mini = createMedia({ ...n.cam, analyse: true, mini: true, where: { lat: n.cam.lat, lon: n.cam.lon, name: n.cam.name } });
      minis.push(mini);
      const said = h('span', { class: 'muted' });
      shown.push(entry(n.cam, i ? 'right' : 'left', mini.vision, said));
      const km = n.m < 1000 ? `${n.m} m` : `${(n.m / 1000).toFixed(n.m < 10_000 ? 1 : 0)} km`;
      slot.append(h('button', { type: 'button', class: 'lb-pick', title: t('Switch to this camera'), onclick: () => m.pick(n.cam) },
        mini.el, h('span', { class: 'lb-name two' }, h('span', { title: n.cam.name }, n.cam.name), said, h('span', { class: 'muted' }, km))));
    });
    map?.draw();
  }

  views.forEach((v, i) => tabs.append(h('button', { type: 'button', class: 'chip', onclick: () => show(i) }, t(v.label))));
  if (m.mini) { el.classList.add('mini'); show(Math.max(0, views.findIndex((v) => v.kind !== 'embed'))); } else show(0);
  return { el, enlarge, shrink, vision, stop() { shrink(); halt(); vision?.destroy(); } };
}
