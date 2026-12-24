import { icon } from '../icons.js';
import { api, clock, h } from '../util.js';
import { createVision } from '../vision/vision.js';
import { createRoadMap } from './roadmap.js';
import { entry as entryOf } from './menu.js';
import { Mjpeg } from './mjpeg.js';
import { createCapture } from './capture.js';
import { t } from '../i18n.js';

const via = (m, url) => (m.analyse || m.proxy ? `/api/vision/frame?url=${encodeURIComponent(url)}` : url);
const parked = new Map();
function park(id, x) {
  take(id)?.drop();
  x.drop = () => { x.hls?.destroy(); x.video.pause(); x.video.removeAttribute('src'); };
  x.timer = setTimeout(() => { if (parked.get(id) === x) parked.delete(id); x.drop(); }, x.hls instanceof Mjpeg ? 1500 : 5000);
  parked.set(id, x);
}
function take(id, url) {
  const x = parked.get(id);
  if (!x || (url && x.url !== url)) return null;
  clearTimeout(x.timer);
  parked.delete(id);
  return x;
}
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
  const vision = m.analyse ? createVision(stage, { ...m.where, id: m.id }, { mini: !!m.mini }) : null;
  const el = h('div', { class: 'media' }, h('div', { class: 'stage-wrap' }, stage, big), views.length > 1 && tabs, note);
  const cap = m.analyse && !m.mini ? createCapture(m, stage) : null;
  if (cap) el.querySelector('.stage-wrap').append(cap.el);
  let timer = null, hls = null, hear = null, current = 0, watch = null, again = null, back = null, tries = 0, gone = false;
  const put = (node, given) => { stage.replaceChildren(node); vision?.watch(node.matches('img, video') ? node : null, given); };

  function halt() {
    clearInterval(timer); clearInterval(watch); clearTimeout(again); clearTimeout(back);
    hls?.destroy();
    hls = null;
    stage.querySelector('video')?.pause();
  }
  function handOver() {
    const v = views[current], video = stage.querySelector('video');
    if (!vision || m.id == null || !video || video.readyState < 2 || (v?.kind === 'stream' ? !hls : v?.kind !== 'video')) return;
    if (hls) hls.off(hear.event, hear);
    video.onerror = null;
    park(m.id, { url: v.url, video, hls, state: vision.state() });
    hls = null;
  }
  function fail(v) {
    if (gone) return;
    const i = views.indexOf(v);
    if (v.kind === 'stream' && tries < 3) { tries++; halt(); note.textContent = t('Reconnecting…'); again = setTimeout(() => show(i, true), 2500 * tries); return; }
    halt();
    put(h('div', { class: 'empty' }, v.kind === 'image' ? t('No image available right now') : t('Video is not playing right now')));
    const next = views.findIndex((x) => x.kind === 'image');
    if (v.kind !== 'image' && next >= 0) show(next);
    if (v.kind === 'stream' && next < 0) note.textContent = t('Trying again shortly');
    if (v.kind === 'stream') back = setTimeout(() => { if (current === next || next < 0) show(i, true); }, 45000);
  }
  async function show(i, auto = false) {
    if (gone) return;
    halt();
    if (!auto) tries = 0;
    current = i;
    const v = views[i];
    [...tabs.children].forEach((b, n) => b.setAttribute('aria-pressed', n === i));
    if (!v) { note.textContent = ''; put(h('div', { class: 'empty' }, t('No image'))); return; }
    if (v.kind === 'embed') {
      put(h('iframe', { class: 'embed', src: v.url, allow: 'autoplay; fullscreen', referrerpolicy: 'no-referrer', loading: 'lazy' }));
      note.textContent = t('Time-lapse of today by windy.com');
      return;
    }
    if (v.kind === 'image') {
      const img = h('img', { alt: v.label, referrerpolicy: 'no-referrer' });
      const load = async () => {
        if (m.lookup) {
          const now = await api(`/api/cameras/lookup?id=${m.id}`).catch(() => null);
          v.url = now?.images.find((x) => x.label === v.label && x.kind !== 'embed')?.url ?? v.url;
          if (gone || current !== i) return;
        }
        img.src = via(m, m.refresh ? fresh(v.url) : v.url);
      };
      let misses = 0;
      img.onload = () => { misses = 0; note.textContent = m.refresh ? t('Loaded at {time}, refreshes every {s} s', { time: clock(Date.now(), true), s: m.refresh }) : m.by ?? ''; };
      img.onerror = () => { note.textContent = ''; if (stage.contains(img)) put(h('div', { class: 'empty' }, t('No image available right now'))); if (misses++ < 2) { clearTimeout(again); again = setTimeout(() => { if (current !== i) return; put(img); load(); }, 6000 * misses); } };
      put(img);
      load();
      if (m.refresh) timer = setInterval(() => { if (!document.hidden) { if (!stage.contains(img)) put(img); load(); } }, m.refresh * 1000);
      return;
    }
    const had = vision && m.id != null ? take(m.id, v.url) : null;
    const video = had?.video ?? h('video', { muted: true, autoplay: true, playsInline: true, loop: v.kind === 'video', controls: true });
    put(video, had?.state);
    note.textContent = v.kind === 'stream' ? t('Live stream') : t('Short clip, new every few minutes');
    if (v.kind === 'video') { if (!had) video.src = via(m, v.url); video.onerror = () => fail(v); if (had) resume(video); return; }
    if (had) hls = had.hls;
    else {
      const { default: Hls } = m.feed === 'mjpeg' ? { default: Mjpeg } : await import('/vendor/hls/hls.light.min.mjs');
      if (gone || current !== i || !stage.contains(video)) return;
      hls = new Hls({ maxBufferLength: 15 });
    }
    hear = (_, d) => { if (d.fatal) { console.warn('Live video:', d.details, d.response?.code ?? ''); hls?.destroy(); hls = null; if (d.response?.code === 404) tries = 3; fail(v); } };
    hear.event = 'hlsError';
    hls.on(hear.event, hear);
    if (had) resume(video);
    else {
      hls.loadSource(via(m, v.url));
      hls.attachMedia(video);
    }
    let last = -1, still = 0;
    watch = setInterval(() => {
      if (document.hidden || video.paused && video.readyState >= 2) return;
      if (video.currentTime !== last) { last = video.currentTime; still = 0; if (last > 0) { tries = 0; if (note.textContent !== t('Live stream')) note.textContent = t('Live stream'); } return; }
      if ((still += 5) >= 20) { console.warn('Live video: stalled'); hls?.destroy(); hls = null; fail(v); }
    }, 5000);
  }
  const resume = (video) => queueMicrotask(() => { if (stage.contains(video)) video.play().catch(() => {}); });
  let dlg = null, minis = [], map = null, shown = [];
  const entry = (cam, mark, vis, out) => ({ cam, mark, sight: () => vis?.sight() ?? null, live: !!(cam.stream || cam.video), say: (s) => { if (out.textContent !== s) out.textContent = s; } });
  function enlarge() {
    if (dlg) return;
    const byUser = () => { shrink(); m.closed?.(); };
    dlg = h(m.side ? 'div' : 'dialog', { class: m.side ? 'bigcam' : 'lightbox', onclick: (e) => { if (e.target === dlg) byUser(); } });
    const main = h('div', { class: 'lb-main' }, stage, h('button', { class: 'icon-btn close', type: 'button', title: t('Close'), 'aria-label': t('Close'), onclick: byUser }, icon('x')));
    const slots = m.side ? [h('div', { class: 'lb-side' }), h('div', { class: 'lb-side' })] : [];
    dlg.append(m.side ? h('div', { class: 'trio' }, main, ...slots) : main);
    if (cap) main.append(cap.el);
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
  function shrink() {
    if (!dlg) return false;
    minis.forEach((x) => x.stop()); minis = []; map?.stop(); map = null; shown = [];
    document.removeEventListener('keydown', arrows);
    if (m.side) document.body.classList.remove('cam-big');
    el.querySelector('.stage-wrap').prepend(stage);
    if (cap) el.querySelector('.stage-wrap').append(cap.el);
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
    if (!dlg?.contains(slots[0])) return;
    slots.forEach((slot, i) => {
      const n = list[i];
      if (!n) { slot.append(h('div', { class: 'lb-none muted' }, list.some(Boolean) ? t('No other camera on this side') : i ? '' : t('No other camera nearby'))); return; }
      const mini = createMedia({ ...n.cam, analyse: true, mini: true, where: { lat: n.cam.lat, lon: n.cam.lon, name: n.cam.name } });
      minis.push(mini);
      const said = h('span', { class: 'muted' });
      shown.push(entry(n.cam, i ? 'right' : 'left', mini.vision, said));
      const km = n.m < 1000 ? `${n.m} m` : `${(n.m / 1000).toFixed(n.m < 10_000 ? 1 : 0)} km`;
      slot.append(h('button', { type: 'button', class: 'lb-pick', title: t('Switch to this camera'), onclick: () => m.pick(n.cam), oncontextmenu: (e) => { e.preventDefault(); mini.vision.menu(e.clientX, e.clientY, [entryOf('maximize-2', t('Switch to this camera'), () => m.pick(n.cam))]); } },
        mini.el, h('span', { class: 'lb-name two' }, h('span', { title: n.cam.name }, n.cam.name), said, h('span', { class: 'muted' }, km))));
    });
    map?.draw();
  }

  views.forEach((v, i) => tabs.append(h('button', { type: 'button', class: 'chip', onclick: () => show(i) }, t(v.label))));
  if (m.mini) { el.classList.add('mini'); show(Math.max(0, views.findIndex((v) => v.kind !== 'embed'))); } else show(0);
  return { el, enlarge, shrink, vision, stop() { cap?.stop(); handOver(); shrink(); halt(); gone = true; vision?.destroy(); } };
}
