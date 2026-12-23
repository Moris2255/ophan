import { cached, get, report } from '../util.js';

const URL_ = 'https://ll.thespacedevs.com/2.3.0/launches/upcoming/?limit=50&mode=normal';
report('launches', { name: 'Launch Library 2 (The Space Devs)', what: 'Rocket launches worldwide', every: 'every 30 min', link: 'https://thespacedevs.com/llapi' });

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

export async function launches() {
  const e = await cached('launches', 30 * 60e3, async () => {
    const d = await get(URL_, { timeout: 30000 });
    if (!Array.isArray(d.results) || !d.results.length) throw new Error('empty list');
    return d.results.map((l) => ({
      name: l.name, net: l.net, net_precision: { name: l.net_precision?.name }, status: { abbrev: l.status?.abbrev }, webcast_live: l.webcast_live,
      rocket: { configuration: { full_name: l.rocket?.configuration?.full_name } }, launch_service_provider: { name: l.launch_service_provider?.name },
      mission: { name: l.mission?.name, type: l.mission?.type, description: l.mission?.description, orbit: { name: l.mission?.orbit?.name } },
      pad: { id: l.pad?.id, name: l.pad?.name, latitude: l.pad?.latitude, longitude: l.pad?.longitude, location: { name: l.pad?.location?.name } },
    }));
  }, { disk: true, retry: 15 * 60e3 });
  report('launches', { ok: !e.error, last: e.time, count: e.value?.length ?? 0, error: e.error?.message ?? null });
  return { time: e.time, list: byPad(e.value, Date.now()) };
}
