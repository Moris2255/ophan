import { cached, get, report } from '../util.js';

const URL_ = 'https://ll.thespacedevs.com/2.3.0/launches/upcoming/?limit=50&mode=normal';
report('launches', { name: 'Launch Library 2 (The Space Devs)', what: 'Rocket launches worldwide', every: 'every 30 min, more often during a launch', link: 'https://thespacedevs.com/llapi' });

const EXACT = { Second: 'time', Minute: 'time', Hour: 'hour', Day: 'day', Morning: 'day', Afternoon: 'day', Week: 'month', Month: 'month' };
export const precision = (name = '') => EXACT[name] ?? (/^(Quarter|Half) [1-4]$/.test(name) ? name[0] + name.at(-1) : /year/i.test(name) ? 'year' : 'month');
const STATE = { Go: 'Go for launch', TBC: 'Almost certain', TBD: 'Date still open', Hold: 'On hold', 'In Flight': 'In flight', Success: 'Successful', Failure: 'Failed', 'Partial Failure': 'Partly failed', Deployed: 'Payload deployed' };
const OVER = new Set(['Success', 'Failure', 'Partial Failure', 'Deployed']);
const known = (s) => (s && !/^(unknown|tbd|n\/a|details tbd\.?)/i.test(s) ? s : null);

export function slim(l) {
  const at = Date.parse(l.net), pad = l.pad ?? {};
  if (!Number.isFinite(at) || !Number.isFinite(+pad.latitude) || !Number.isFinite(+pad.longitude) || (!+pad.latitude && !+pad.longitude)) return null;
  const [rocket, ...rest] = (l.name ?? '').split(' | ');
  return {
    at, exact: precision(l.net_precision?.name), state: STATE[l.status?.abbrev] ?? 'Date still open', over: OVER.has(l.status?.abbrev), fixed: ['Go', 'In Flight'].includes(l.status?.abbrev) || OVER.has(l.status?.abbrev),
    rocket: l.rocket?.configuration?.full_name || rocket, mission: known(l.mission?.name) ?? known(rest.join(' | ')), text: known(l.mission?.description), use: known(l.mission?.type), orbit: known(l.mission?.orbit?.name),
    by: l.launch_service_provider?.name ?? null, pad: known(pad.name), site: pad.location?.name ?? '', padId: pad.id, lat: +pad.latitude, lon: +pad.longitude, live: !!l.webcast_live,
  };
}

export function byPad(list, now) {
  const pads = new Map();
  for (const l of list.map(slim).filter(Boolean).sort((a, b) => a.at - b.at)) {
    if (l.over ? now - l.at > 24 * 3600e3 : l.exact === 'time' && now - l.at > 24 * 3600e3) continue;
    if (!pads.has(l.padId)) pads.set(l.padId, []);
    pads.get(l.padId).push(l);
  }
  return [...pads].map(([id, all]) => {
    const i = Math.max(0, all.findIndex((l) => !l.over)), first = all[i].over ? all.at(-1) : all[i];
    const { padId, ...it } = first;
    return { id: `pad-${id}`, g: it.over ? 'done' : it.fixed ? 'fixed' : 'open', ...it, before: all.slice(0, i).at(-1) ?? null, more: all.slice(all.indexOf(first) + 1, all.indexOf(first) + 6).map(({ at, exact, rocket, mission }) => ({ at, exact, rocket, mission })) };
  });
}

async function upcoming() {
  const e = await cached('launches', 30 * 60e3, async () => {
    const d = await get(URL_, { timeout: 30000 });
    if (!Array.isArray(d.results) || !d.results.length) throw new Error('empty list');
    return d.results.map((l) => ({
      id: l.id, name: l.name, net: l.net, net_precision: { name: l.net_precision?.name }, status: { abbrev: l.status?.abbrev }, webcast_live: l.webcast_live,
      rocket: { configuration: { full_name: l.rocket?.configuration?.full_name } }, launch_service_provider: { name: l.launch_service_provider?.name },
      mission: { name: l.mission?.name, type: l.mission?.type, description: l.mission?.description, orbit: { name: l.mission?.orbit?.name } },
      pad: { id: l.pad?.id, name: l.pad?.name, latitude: l.pad?.latitude, longitude: l.pad?.longitude, location: { name: l.pad?.location?.name } },
    }));
  }, { disk: true, retry: 15 * 60e3 });
  report('launches', { ok: !e.error, last: e.time, count: e.value?.length ?? 0, error: e.error?.message ?? null });
  return e;
}
export async function launches() {
  const e = await upcoming();
  return { time: e.time, list: byPad(e.value, Date.now()) };
}

const MIN = 60e3, OPENS = 15 * MIN, ASK = 20 * MIN, LONGEST = 120 * MIN;
export function seconds(iso) {
  const m = /^(-?)P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(iso ?? '');
  if (!m) return null;
  const s = (+m[2] || 0) * 86400 + (+m[3] || 0) * 3600 + (+m[4] || 0) * 60 + (+m[5] || 0);
  return m[1] ? -s : s;
}
const STEPS = [
  [/^Liftoff$/, 'Liftoff'], [/^Stage 2 Separation$/, 'Stages separate'], [/^Booster Boostback Burn Startup$/, 'Booster turns back'], [/^Entry Burn Startup$/, 'Braking burn'],
  [/^Stage 1 Landing Burn$/, 'Landing burn'], [/^Stage 1 Landing$/, 'Booster lands'], [/^(Payload Deployment Sequence Start|.* Deployment)$/, 'Satellites released'],
];
export function steps(timeline = []) {
  const seen = new Set();
  return timeline.map((x) => ({ s: seconds(x.relative_time), name: STEPS.find(([re]) => re.test(x.type?.abbrev ?? ''))?.[1] }))
    .filter((x) => x.s != null && x.s >= 0 && x.name).sort((a, b) => a.s - b.s).filter((x) => !seen.has(x.name) && seen.add(x.name));
}
export function videos(list = []) {
  return list.map((v) => {
    const kind = v.type?.name ?? '', official = kind === 'Official Webcast';
    if (!official && kind !== 'Unofficial Webcast') return null;
    const yt = /^https:\/\/(?:www\.)?(?:youtube\.com\/(?:watch\?v=|live\/)|youtu\.be\/)([\w-]{11})(?:[?&].*)?$/.exec(v.url ?? '')?.[1], x = /^https:\/\/(?:x|twitter)\.com\/i\/broadcasts\/(\w+)$/.exec(v.url ?? '')?.[1];
    return yt || x ? { on: yt ? 'youtube' : 'x', id: yt ?? x, by: v.publisher && v.publisher !== 'X' ? v.publisher : null, official } : null;
  }).filter(Boolean).sort((a, b) => b.official - a.official || (b.on === 'youtube') - (a.on === 'youtube')).slice(0, 5);
}
export function cast(l, now) {
  const it = slim(l), clips = videos(l.vid_urls);
  if (!it || !clips.length) return null;
  const plan = steps(l.timeline), touch = plan.find((x) => x.name === 'Booster lands')?.s ?? 0;
  const end = it.at + Math.min(LONGEST, Math.max(15 * MIN, touch * 1000 + 5 * MIN));
  const moved = it.exact !== 'time' || it.at - now > 40 * MIN;
  if (!moved && !it.live && now < it.at - OPENS) return null;
  if (now > (it.live ? Math.max(end, it.at + 90 * MIN) : end)) return null;
  const { padId, text, more, ...rest } = it;
  return {
    ...rest, id: l.id, padKey: `pad-${padId}`, moved, steps: plan, videos: clips.map((v) => ({ ...v, by: v.by ?? (v.official ? it.by : null) })),
    landings: (l.rocket?.launcher_stage ?? []).filter((s) => s.landing?.attempt).map((s) => ({ ok: s.landing.success ?? null, place: known(s.landing.landing_location?.name), ship: /ship/i.test(s.landing.type?.name ?? ''), km: s.landing.downrange_distance ?? null, flight: s.launcher_flight_number ?? null })),
  };
}
export function askAgain(at, last, now, touch = 0) {
  for (const mark of [at + 1.5 * MIN, touch && at + touch * 1000 + 2 * MIN]) if (mark && now >= mark && last < mark) return 0;
  return Math.abs(now - at) < 12 * MIN ? 5 * MIN : 10 * MIN;
}
const lastSeen = new Map();
export async function liveLaunch(now = Date.now()) {
  const { value } = await upcoming();
  const near = value.filter((l) => /^[\w-]{36}$/.test(l.id ?? '')).map((l) => ({ id: l.id, at: Date.parse(l.net), exact: precision(l.net_precision?.name), live: l.webcast_live }))
    .filter((l) => l.exact === 'time' && now - l.at < LONGEST && l.at - now < (l.live ? 90 * MIN : ASK)).sort((a, b) => Math.abs(a.at - now) - Math.abs(b.at - now)).slice(0, 2);
  for (const l of near) {
    const last = lastSeen.get(l.id);
    try {
      const e = await cached(`launch-${l.id}`, last ? askAgain(last.at, last.time, now, last.touch) : 5 * MIN, () => get(`https://ll.thespacedevs.com/2.3.0/launches/${l.id}/`, { timeout: 30000 }), { retry: 5 * MIN });
      lastSeen.set(l.id, { at: Date.parse(e.value.net), time: e.time, touch: steps(e.value.timeline).find((x) => x.name === 'Booster lands')?.s ?? 0 });
      const c = cast(e.value, now);
      if (c) return { launch: c };
    } catch {}
  }
  return { launch: null };
}
