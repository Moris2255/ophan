import { icon } from '../icons.js';
import { api, fmt, h, iconButton, store } from '../util.js';
import { whenText } from '../when.js';
import launches from '../layers/launches.js';
import { focus, select } from '../selection.js';
import { t } from '../i18n.js';

export const castOn = () => store.get('launch.window', true);
const ONLY_VIDEO = `html{scrollbar-gutter:auto!important}html,body{overflow:hidden!important;background:#000!important}::-webkit-scrollbar{display:none!important}body *{visibility:hidden!important}
video{visibility:visible!important;position:fixed!important;inset:0!important;width:100vw!important;height:100vh!important;max-width:none!important;max-height:none!important;object-fit:contain!important;z-index:2147483647!important;background:#000!important;transform:none!important}`;
const LOOK = `(()=>{const v=document.querySelector('video');if(!v)return null;for(let e=v.parentElement;e&&e!==document.body;e=e.parentElement)for(const [k,x] of [['transform','none'],['contain','none'],['overflow','visible'],['filter','none'],['will-change','auto'],['perspective','none'],['clip-path','none']])e.style.setProperty(k,x,'important');if(v.paused&&!v.ended)v.play().catch(()=>{});return {wide:v.videoWidth,at:v.currentTime,ended:v.ended}})()`;
const hasX = () => typeof document.createElement('webview').executeJavaScript === 'function';
const pageOf = (v) => (v.on === 'x' ? `https://x.com/i/broadcasts/${v.id}` : `https://www.youtube.com/watch?v=${v.id}`);
const same = (a, b) => a?.on === b?.on && a?.id === b?.id;

const SETTLED = 30_000;
let root = null, ui = null, launch = null, player = null, scout = null, late = null, small = false, sound = false, picked = false, clips = [];
const failed = new Set();
export const castState = () => ({ open: !!root && !root.hidden, small, launch, video: player?.clip ?? null, playing: !!player?.playing, waitsFor: scout?.clip ?? null, sound });

const two = (n) => String(n).padStart(2, '0');
export function tClock(s) {
  const a = Math.abs(s), hrs = Math.floor(a / 3600), rest = `${two(Math.floor((a % 3600) / 60))}:${two(a % 60)}`;
  return `T${s < 0 ? '−' : '+'}${hrs ? `${hrs}:` : ''}${rest}`;
}
const span = (s) => `${Math.floor(s / 60)}:${two(s % 60)}`;
export function progress(steps, s) {
  if (steps.length < 2) return 0;
  const i = steps.findLastIndex((x) => x.s <= s);
  if (i < 0) return 0;
  if (i === steps.length - 1) return 1;
  return (i + (s - steps[i].s) / (steps[i + 1].s - steps[i].s)) / (steps.length - 1);
}

const look = (s) => (s.ready ? Promise.race([s.el.executeJavaScript(LOOK).catch(() => null), new Promise((done) => setTimeout(done, 900, null))]) : null);
function stopScout() {
  clearInterval(scout?.timer);
  scout?.el.remove();
  scout = null;
}
function startScout(clip) {
  const el = h('webview', { partition: 'launch', src: pageOf(clip), class: 'cast-scout' }), s = { clip, el, ready: false, since: Date.now() };
  scout = s;
  el.addEventListener('dom-ready', () => { s.ready = true; el.setAudioMuted(true); });
  s.timer = setInterval(async () => {
    if (launch.at - Date.now() < SETTLED) return stopScout();
    const v = await look(s);
    if (scout !== s) return;
    if (v?.wide && !v.ended) { late = null; failed.delete(clip.id); play(clip); return; }
    if (Date.now() - s.since > (s.ready ? 60_000 : 20_000)) { stopScout(); startScout(clip); }
  }, 2000);
  ui.screen.append(el);
}
function stopPlayer() {
  stopScout();
  clearInterval(player?.timer);
  if (player?.hear) removeEventListener('message', player.hear);
  player = null;
  ui?.screen.replaceChildren();
}
const note = (text) => { ui.note.textContent = text; ui.note.hidden = !text; };
function applySound() {
  if (player?.clip.on === 'x' && player.ready) player.el.setAudioMuted(!sound);
  if (player?.clip.on === 'youtube') player.tell(sound ? 'unMute' : 'mute');
  ui.sound.replaceChildren(icon(sound ? 'volume-2' : 'volume-x'));
  ui.sound.title = sound ? t('Sound off') : t('Sound on');
  ui.sound.setAttribute('aria-label', ui.sound.title);
  ui.sound.setAttribute('aria-pressed', String(sound));
}
function nextClip() {
  if (picked || !player) return;
  failed.add(player.clip.id);
  const free = clips.find((v) => !failed.has(v.id));
  if (free) play(free);
}
function playX(clip) {
  const el = h('webview', { partition: 'launch', src: pageOf(clip) });
  const p = { clip, el, ready: false, playing: false, since: Date.now() };
  el.addEventListener('dom-ready', () => { p.ready = true; el.insertCSS(ONLY_VIDEO); el.setAudioMuted(!sound); });
  p.timer = setInterval(async () => {
    const v = await look(p);
    if (player !== p) return;
    p.playing = !!v?.wide && !v.ended;
    if (v?.wide) { p.since = Date.now(); return note(''); }
    const waited = Date.now() - p.since;
    if (waited > 12_000) note(t('The stream has not started yet'));
    if (waited > 15_000 && !picked) { late = clip; nextClip(); }
    if (player === p && waited > 45_000) { if (!p.ready) return play(clip); p.since = Date.now() - 12_000; el.reload(); }
  }, 1000);
  return p;
}
function playYoutube(clip) {
  const el = h('iframe', {
    src: `https://www.youtube.com/embed/${clip.id}?autoplay=1&mute=1&rel=0&enablejsapi=1&origin=${encodeURIComponent(location.origin)}`,
    title: launch.rocket, allow: 'autoplay; encrypted-media; picture-in-picture; fullscreen', allowfullscreen: true, referrerpolicy: 'strict-origin-when-cross-origin',
  });
  const send = (d) => el.contentWindow?.postMessage(JSON.stringify(d), 'https://www.youtube.com');
  const p = { clip, el, playing: false, tell: (func) => send({ event: 'command', func, args: [] }) };
  el.addEventListener('load', () => { note(''); send({ event: 'listening', id: 'launch' }); if (sound) p.tell('unMute'); });
  p.hear = (e) => {
    if (e.source !== el.contentWindow || e.origin !== 'https://www.youtube.com') return;
    let d; try { d = JSON.parse(e.data); } catch { return; }
    if (d.event === 'onError') nextClip();
    if (d.info?.playerState != null) p.playing = d.info.playerState === 1;
  };
  addEventListener('message', p.hear);
  return p;
}
function play(clip) {
  stopPlayer();
  note(t('loading …'));
  player = clip.on === 'x' ? playX(clip) : playYoutube(clip);
  ui.screen.append(player.el);
  ui.ext.href = pageOf(clip);
  ui.ext.title = clip.on === 'x' ? t('Open on X') : t('Open on YouTube');
  ui.ext.setAttribute('aria-label', ui.ext.title);
  if (late && !picked && !same(late, clip) && launch.at - Date.now() > SETTLED) startScout(late);
  applySound();
  paintSources();
}
function paintSources() {
  ui.sources.replaceChildren(...(clips.length < 2 ? [] : clips.map((v) => h('button', {
    class: 'chip', type: 'button', 'aria-pressed': String(same(v, player?.clip)), title: v.official ? t('Official stream') : t('Stream by space reporters'),
    onclick: () => { picked = v; play(v); },
  }, v.by ?? (v.on === 'x' ? 'X' : 'YouTube')))));
}

function setSmall(v) {
  small = v;
  root.classList.toggle('small', v);
  ui.fold.title = v ? t('Show the launch') : t('Fold away');
  ui.fold.setAttribute('aria-label', ui.fold.title);
  ui.fold.setAttribute('aria-expanded', String(!v));
  if (v) stopPlayer(); else if (clips.length) play(clips.find((c) => picked && same(c, picked)) ?? clips.find((c) => !failed.has(c.id)) ?? clips[0]);
}
function build() {
  const fold = iconButton('chevron-right', '', (e) => { e.stopPropagation(); setSmall(!small); });
  fold.classList.add('cast-fold');
  ui = {
    fold, badge: h('span', { class: 'news-live' }, 'LIVE'), name: h('span', { class: 'cast-name' }), mini: h('span', { class: 'cast-mini' }),
    sound: iconButton('volume-x', '', () => { sound = !sound; applySound(); }),
    ext: h('a', { class: 'icon-btn', target: '_blank', rel: 'noopener' }, icon('external-link')),
    pin: iconButton('map-pin', t('Show on the map'), async () => { const it = launches.items.get(launch.padKey); if (it) { await select(launches, it); focus(); } }),
    screen: h('div', { class: 'cast-screen' }), note: h('div', { class: 'cast-note' }), sources: h('div', { class: 'cast-sources' }),
    clock: h('strong', { class: 'cast-clock' }), state: h('span', { class: 'muted' }), track: h('div', { class: 'cast-track' }), next: h('div', { class: 'cast-next' }), land: h('div', { class: 'cast-land muted' }),
  };
  root = h('section', { id: 'launchcast', class: 'cast', 'aria-label': t('Live rocket launch'), hidden: true },
    h('div', { class: 'cast-head', onclick: () => { if (small) setSmall(false); } }, fold, ui.badge, ui.name, ui.mini, h('span', { class: 'cast-tools' }, ui.sound, ui.pin, ui.ext)),
    h('div', { class: 'cast-body' },
      h('div', { class: 'cast-player' }, ui.screen, ui.note), ui.sources,
      h('div', { class: 'cast-time' }, ui.clock, ui.state), ui.track, ui.next, ui.land));
  document.getElementById('map').append(root);
}

function landText(l) {
  const where = l.ship ? t('on the ship “{p}”', { p: l.place ?? '?' }) : l.place ? t('at {p}', { p: l.place }) : '';
  const what = l.ok === true ? t('Booster landed') : l.ok === false ? t('Booster was lost while landing') : t('Booster landing planned');
  return [`${what} ${where}`.trim(), l.ship && l.km ? t('{km} km from the launch', { km: fmt(l.km) }) : null, l.flight ? t('flight no. {n}', { n: l.flight }) : null].filter(Boolean).join(' · ');
}
function paintFixed() {
  ui.name.textContent = launch.rocket;
  ui.name.title = [launch.rocket, launch.mission, launch.by].filter(Boolean).join(' · ');
  ui.land.replaceChildren(...launch.landings.slice(0, 3).map((l) => h('div', {}, landText(l))));
  const n = launch.steps.length, landing = launch.steps.findIndex((x) => x.name === 'Booster lands');
  ui.track.hidden = n < 2;
  ui.track.replaceChildren(h('span', { class: 'cast-line' }, h('i', {})),
    ...launch.steps.map((x, i) => h('span', { class: 'cast-dot', style: `left:${(i / (n - 1)) * 100}%`, title: `${tClock(x.s)} ${t(x.name)}` })),
    h('span', { class: 'cast-mark first' }, t('Launch')),
    landing > 0 && h('span', { class: `cast-mark${landing === n - 1 ? ' last' : ''}`, style: `left:${(landing / (n - 1)) * 100}%` }, t('Landing')) || '');
}
function tick() {
  const show = !!launch && castOn() && launches.on;
  if (!show) { if (root && !root.hidden) { root.hidden = true; stopPlayer(); } return; }
  if (root.hidden) { root.hidden = false; setSmall(small); }
  const s = Math.floor((Date.now() - launch.at) / 1000), held = launch.state === 'On hold';
  const clock = launch.moved ? '' : held ? t('On hold') : tClock(s);
  ui.badge.hidden = launch.moved || launch.over || !(launch.live || player?.playing || (s >= 0 && !held));
  ui.clock.textContent = clock;
  ui.mini.textContent = launch.moved ? t('moved') : clock;
  ui.state.textContent = launch.moved ? t('Moved to {d}', { d: whenText(launch.at, launch.exact) }) : launch.over ? t(launch.state) : s < 0 ? t('Launch at {h}', { h: whenText(launch.at, 'time') }) : '';
  const run = !launch.moved && !held, next = run && s >= 0 ? launch.steps.find((x) => x.s > s) : null;
  ui.next.textContent = next ? t('Next by plan: {x} in {m}', { x: t(next.name), m: span(next.s - s) }) : '';
  ui.track.querySelector('i')?.style.setProperty('width', `${(run ? progress(launch.steps, s) : 0) * 100}%`);
  ui.track.querySelectorAll('.cast-dot').forEach((d, i) => d.classList.toggle('done', run && launch.steps[i].s <= s));
}
async function ask() {
  if (!castOn() || !launches.on) return;
  let d; try { d = await api('/api/launches/live'); } catch { return; }
  const fresh = d.launch?.id !== launch?.id;
  launch = d.launch;
  if (launch && !root) build();
  if (fresh) { small = sound = picked = false; late = null; failed.clear(); if (root) { root.hidden = true; stopPlayer(); } }
  clips = (launch?.videos ?? []).filter((v) => v.on !== 'x' || hasX());
  if (launch && !clips.length) launch = null;
  if (picked && !clips.some((v) => same(v, picked))) picked = false;
  if (launch) {
    paintFixed();
    if (player && !clips.some((v) => same(v, player.clip))) play(clips[0]);
    else paintSources();
  }
  tick();
}

export function setCast(v) { store.set('launch.window', v); if (v) ask(); else tick(); }
export function initLaunchcast() {
  ask();
  setInterval(ask, 60_000);
  setInterval(tick, 1000);
}
