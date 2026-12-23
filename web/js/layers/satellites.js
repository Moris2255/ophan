import { CONFIG } from '../config.js';
import { scene } from '../globe.js';
import { ago, api, fmt } from '../util.js';
import { Layer, names, poll } from './layer.js';
import { t } from '../i18n.js';

const C = window.Cesium;
const scratch = new C.Cartesian3();
const OMEGA = 7.292115e-5;
const split = (v) => (v ? v.split('/').map((x) => x.trim()).filter(Boolean) : []);
const said = (v) => split(v).map((x) => t(x)).join(', ');
const epochOf = (l1) => { const y = Number(l1.slice(18, 20)); return Date.UTC(y < 57 ? 2000 + y : 1900 + y, 0, 1) + (Number(l1.slice(20, 32)) - 1) * 864e5; };

class Satellites extends Layer {
  constructor(o) {
    super(o);
    scene.primitives.remove(this.symbols);
    this.symbols = scene.primitives.add(new C.PointPrimitiveCollection());
    this.list = [];
    this.selected = -1;
  }

  makeMark(it) {
    const g = this.groups.get(it.g), big = it.g === 'station';
    return this.symbols.add({
      id: { layer: this, it }, pixelSize: big ? 8 : it.g === 'starlink' || it.g === 'other' ? 2.5 : 4.5, color: C.Color.fromCssColorString(g.color),
      outlineColor: C.Color.fromCssColorString('#111418'), outlineWidth: big ? 2 : 0,
    });
  }

  start() {
    const worker = (this.worker = new Worker('/js/layers/satellites.worker.js', { type: 'module' }));
    worker.onmessage = ({ data: m }) => {
      this.waiting = false;
      if (m.type === 'orbit') { this.orbitDone?.(m); return; }
      this.frame = m;
      this.dirty = true;
    };
    let time = 0;
    poll(this, 30 * 60e3, async () => {
      const d = await api('/api/satellites');
      if (d.time === time) return;
      time = d.time;
      const ids = new Set(d.list.map((s) => s.id));
      for (const id of [...this.items.keys()]) if (!ids.has(id)) this.remove(id);
      this.frame = null;
      d.list.forEach((s, index) => { const { l1, l2, ...rest } = s; this.put(s.id, { ...rest, src: s.src, index, year: l1.slice(9, 11), epoch: epochOf(l1) }); });
      if (this.selected >= 0) this.selected = this.chosen?.index ?? -1;
      worker.postMessage({ type: 'load', list: d.list });
      this.ask();
    });
    setInterval(() => { if (this.on && !document.hidden) this.ask(); }, 2000);
  }
  toggled() { if (this.worker) this.ask(); }
  ask() {
    const groups = [...this.groups.values()].filter((g) => g.on).map((g) => g.id);
    this.worker.postMessage({ type: 'tick', t: Date.now(), groups, selected: this.selected });
  }

  interval(view) { return view.dist < 3_000_000 ? 200 : 400; }

  get grounded() { return false; }
  positionAt(it, now) {
    const f = this.frame, i = it.index * 6;
    if (!f || Number.isNaN(f.out[i])) return null;
    const o = f.out, dt = (now - f.t) / 1000;
    scratch.x = o[i] + o[i + 3] * dt; scratch.y = o[i + 1] + o[i + 4] * dt; scratch.z = o[i + 2] + o[i + 5] * dt;
    return scratch;
  }
  tick(now, view) { return super.tick(now, { ...view, has: () => true }); }
  updateLabels(_, free) { super.updateLabels({ dist: 0, has: () => true }, free); }
  label(it) { return names.mode === 'always' || it.id === '25544' || it.id === '48274' ? it.name : ''; }

  load(it) {
    this.selected = it.index;
    this.chosen = it;
    return new Promise((done) => {
      this.orbitDone = (m) => { if (m.index !== it.index) return; it.path = C.Cartesian3.unpackArray(m.out); it.minutes = m.minutes; it.incl = m.incl; done(); };
      this.worker.postMessage({ type: 'orbit', index: it.index, t: Date.now() });
    });
  }
  lines(it) { return it.path ? [{ points: it.path, color: this.groups.get(it.g).color }] : []; }

  details(it) {
    const c = it.seen ? C.Cartographic.fromCartesian(it.pos) : null;
    let speed = 0;
    if (this.frame && it.seen) {
      const o = this.frame.out, i = it.index * 6;
      speed = Math.hypot(o[i + 3] - OMEGA * it.pos.y, o[i + 4] + OMEGA * it.pos.x, o[i + 5]);
    }
    const year = Number(it.year);
    return {
      title: it.name, subtitle: this.groups.get(it.g).name,
      head: [[t('Altitude'), c && `${fmt(c.height / 1000)} km`], [t('Speed'), speed ? `${fmt(speed * 3.6)} km/h` : null], [t('Orbit data'), ago(it.epoch)], [t('Source'), it.src ?? 'CelesTrak']],
      rows: [
        [t('Orbital period'), it.minutes && (it.minutes > 120 ? `${fmt(it.minutes / 60, 1)} h` : `${fmt(it.minutes)} min`)],
        [t('Inclination'), it.incl != null ? `${fmt(it.incl, 1)}°` : null],
        [t('Launched'), String(year < 57 ? 2000 + year : 1900 + year)],
        [t('Owner'), it.owner],
        [t('Operator'), it.operator],
        [t('Purpose'), [said(it.purpose), said(it.detail)].filter(Boolean).join(' · ')],
        [t('Users'), said(it.users)],
        [t('Manufacturer'), [it.maker, it.makerCountry && `(${it.makerCountry})`].filter(Boolean).join(' ')],
        [t('Orbit'), it.orbit && t(it.orbit)],
        [t('Launch vehicle'), it.rocket],
        [t('NORAD ID'), it.id],
      ],
    };
  }
  position(it) {
    const c = C.Cartographic.fromCartesian(it.pos);
    return { lat: C.Math.toDegrees(c.latitude), lon: C.Math.toDegrees(c.longitude), height: c.height * 1.5 + 5_000_000 };
  }
  searchText(it) { return `${it.name} ${it.id}`; }
  resultName(it) { return it.name; }
}

const { colors } = CONFIG;
export const SAT_FACETS = [
  { id: 'owner', name: t('Owner (country)'), get: (it) => it.owner },
  { id: 'operator', name: t('Operator'), get: (it) => it.operator },
  { id: 'purpose', name: t('Purpose'), show: t, get: (it) => split(it.purpose) },
  { id: 'users', name: t('Users'), show: t, get: (it) => split(it.users) },
  { id: 'maker', name: t('Manufacturer'), get: (it) => it.maker },
  { id: 'orbit', name: t('Orbit'), show: t, get: (it) => it.orbit },
  { id: 'rocket', name: t('Launch vehicle'), get: (it) => it.rocket },
  { id: 'year', name: t('Launch year'), get: (it) => { const y = Number(it.year); return String(y < 57 ? 2000 + y : 1900 + y); } },
];
const layer = new Satellites({
  id: 'satellites', name: t('Satellites'), icon: 'satellite', sources: ['celestrak', 'satcat', 'satnogs'], facets: SAT_FACETS, size: 8, labelDistance: 1, focus: 0,
  groups: [
    { id: 'station', name: t('Space stations and capsules'), color: colors.station },
    { id: 'nav', name: 'Navigation (GPS, Galileo …)', color: colors.nav },
    { id: 'earth', name: t('Weather and Earth observation'), color: colors.earth },
    { id: 'starlink', name: 'Starlink', color: colors.starlink, on: false },
    { id: 'other', name: t('All others'), color: colors.satOther, on: false },
  ],
});
export default layer;
