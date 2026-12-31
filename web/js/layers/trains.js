import { CONFIG } from '../config.js';
import { camera, getView } from '../globe.js';
import { tile } from '../symbols.js';
import { ago, api, bearing, clock, decodeLine, distance, fmt } from '../util.js';
import { Layer, poll } from './layer.js';
import { t } from '../i18n.js';

const C = window.Cesium;
const scratch = new C.Cartesian3();

function prepare(seg) {
  if (seg.pts) return seg;
  const p = (seg.pts = decodeLine(seg.line)), sum = (seg.sum = [0]);
  for (let i = 2; i < p.length; i += 2) sum.push(sum.at(-1) + distance(p[i - 2], p[i - 1], p[i], p[i + 1]));
  seg.len = sum.at(-1);
  return seg;
}

const PULL = { long: 0.45, regio: 0.7, suburban: 0.9, subway: 1, tram: 1.1, bus: 1.1, coach: 0.8, ferry: 0.15 };
export function ride(t, T, L, a = 0.8) {
  if (!(T > 0) || t >= T) return { d: L, v: 0 };
  if (t <= 0) return { d: 0, v: 0 };
  const need = (4 * L) / (T * T);
  if (a < need) a = need;
  const v = (a * T - Math.sqrt(Math.max(0, a * a * T * T - 4 * a * L))) / 2, ta = v / a;
  if (t < ta) return { d: (a * t * t) / 2, v: a * t };
  if (t > T - ta) { const r = T - t; return { d: L - (a * r * r) / 2, v: a * r }; }
  return { d: (v * ta) / 2 + v * (t - ta), v };
}

export function locate(segs, now) {
  let cur = null;
  for (const s of segs) if (s.dep <= now) cur = s;
  cur ??= segs[0];
  if (now > cur.arr + 3 * 60e3 && cur === segs.at(-1)) return null;
  const f = cur.arr > cur.dep ? Math.min(1, Math.max(0, (now - cur.dep) / (cur.arr - cur.dep))) : 1;
  return { seg: prepare(cur), f };
}

class Trains extends Layer {
  worldAt = 0;

  start() {
    poll(this, CONFIG.poll.trainsGps, async () => {
      const d = await api('/api/trains/gps'), ids = new Set();
      for (const t of d.list) { ids.add(t.id); this.put(t.id, { ...t, gps: true, glide: 15_000 }); }
      for (const it of [...this.items.values()]) if (it.gps && !ids.has(it.id)) this.remove(it.id);
    });

    const reload = poll(this, CONFIG.poll.trainsView, async () => {
      const v = getView(), { distance: lim } = CONFIG;
      const level = v.dist > lim.trains ? 'world' : v.dist < lim.trainsCity ? 'near' : v.dist < lim.trainsRegio ? 'mid' : 'far';
      if (level === 'world' && Date.now() - this.worldAt < 8 * 60e3) return;
      const q = ['w', 's', 'e', 'n'].map((k) => `${k}=${v[k].toFixed(2)}`).join('&');
      const d = await api(`/api/trains/view?${q}&level=${level}`), ids = new Set();
      this.worldAt = level === 'world' ? Date.now() : 0;
      let from = performance.now();
      for (const t of d.list) {
        if (!document.hidden && performance.now() - from > 6) { await new Promise((r) => setTimeout(r)); from = performance.now(); }
        ids.add(t.id);
        const at = locate(t.segs, Date.now());
        if (at) this.put(t.id, { ...t, lat: at.seg.pts[0], lon: at.seg.pts[1], glide: 0 });
      }
      for (const it of [...this.items.values()]) if (!it.gps && !ids.has(it.id) && !locate(it.segs, Date.now())) this.remove(it.id);
    });
    let timer;
    camera.moveEnd.addEventListener(() => { clearTimeout(timer); timer = setTimeout(reload, 700); });
  }

  positionAt(it, now) {
    if (it.gps) { it.lat2 = it.lat; it.lon2 = it.lon; } else {
      const at = locate(it.segs, now);
      if (!at) return null;
      const { seg, f } = at, { sum, pts } = seg, { d, v } = ride((now - seg.dep) / 1000, (seg.arr - seg.dep) / 1000, seg.len, PULL[it.g]);
      let lo = 0, hi = sum.length - 1;
      while (hi - lo > 1) { const m = (lo + hi) >> 1; if (sum[m] <= d) lo = m; else hi = m; }
      const k = sum[hi] > sum[lo] ? (d - sum[lo]) / (sum[hi] - sum[lo]) : 0;
      it.lat2 = pts[lo * 2] + (pts[hi * 2] - pts[lo * 2]) * k;
      it.lon2 = pts[lo * 2 + 1] + (pts[hi * 2 + 1] - pts[lo * 2 + 1]) * k;
      it.cur = seg; it.f = f; it.v = v;
      it.dir = bearing(pts[lo * 2], pts[lo * 2 + 1], pts[hi * 2], pts[hi * 2 + 1]);
    }
    return C.Cartesian3.fromDegrees(it.lon2, it.lat2, 0, undefined, scratch);
  }

  lines(it) {
    if (it.gps) return [];
    return it.segs.map((s) => {
      const p = prepare(s).pts, flat = [];
      for (let i = 0; i < p.length; i += 2) flat.push(p[i + 1], p[i]);
      return { points: flat.length > 2 ? C.Cartesian3.fromDegreesArray(flat) : [], color: this.groups.get(it.g).color, dashed: s !== it.cur };
    });
  }

  details(it) {
    if (it.gps) {
      return {
        title: it.name, subtitle: it.op,
        head: [[t('Speed'), `${fmt(it.kmh)} km/h`], [t('From'), it.from], [t('To'), it.to], [t('Next stop'), it.next], [t('Last update'), ago(it.t)], [t('Source'), it.src]],
        rows: [],
      };
    }
    const s = it.cur, late = s ? Math.round((s.arr - s.sArr) / 60e3) : 0;
    const moving = s && it.f > 0 && it.f < 1;
    return {
      title: it.name, subtitle: this.groups.get(it.g).name,
      head: [[t('Last stop'), s?.from], [t('Next stop'), s?.to], [t('Arrival'), s && clock(s.arr)], [t('Delay'), it.live ? (late > 0 ? `+${late} min` : t('on time')) : t('no live data')], [t('Source'), 'Transitous']],
      rows: [
        [t('Speed (estimated)'), moving ? t('about {n} km/h', { n: fmt(Math.round((it.v * 3.6) / 5) * 5) }) : s ? t('standing in the station') : null],
        [t('Average to the next stop'), moving && s.len > 20_000 ? `${fmt((s.len / (s.arr - s.dep)) * 3600)} km/h` : null],
        [t('Departure'), s && clock(s.dep)],
        ['Position', s?.rough ? t('only rough, the timetable has no exact route here') : it.live ? t('estimated from live timetable') : t('estimated from timetable')],
      ],
    };
  }
}

const { colors } = CONFIG;
const group = (id, name, color, sym = 'train-front') => ({ id, name, color, image: tile(sym, color) });
export default new Trains({
  id: 'trains', name: t('Trains & public transport'), short: t('Trains'), icon: 'train-front', facets: [
    { id: 'line', name: t('Line'), get: (it) => it.name },
    { id: 'operator', name: t('Operator'), get: (it) => it.op },
  ], sources: ['transitous', 'amtraker', 'digitraffic-rail'], size: CONFIG.size.trains, farAt: 3_000_000, labelDistance: 250_000, focus: 20_000,
  groups: [
    group('long', t('Long distance'), colors.trains),
    group('regio', t('Regional'), colors.trainsRegio),
    group('suburban', t('Suburban (S-Bahn)'), colors.trainsSuburban),
    group('subway', t('Subway / metro'), colors.trainsSubway, 'train-front-tunnel'),
    group('tram', t('Tram'), colors.trainsTram, 'tram-front'),
    group('bus', t('Bus'), colors.bus, 'bus'),
    group('coach', t('Long-distance bus'), colors.coach, 'bus'),
    group('ferry', t('Ferry'), colors.ferry, 'ship'),
  ],
});
