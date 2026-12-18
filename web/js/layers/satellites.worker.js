// Rechnet Satellitenbahnen im Hintergrund, damit die Karte flüssig bleibt.
import { twoline2satrec } from '/vendor/satellite/io.js';
import { gstime, propagate } from '/vendor/satellite/propagation.js';

const OMEGA = 7.292115e-5; // Erddrehung, rad/s
let sats = [];

function ecef(p, gmst) {
  const c = Math.cos(gmst), s = Math.sin(gmst);
  return [(p.x * c + p.y * s) * 1000, (-p.x * s + p.y * c) * 1000, p.z * 1000];
}

onmessage = ({ data: m }) => {
  if (m.type === 'load') {
    sats = m.list.map((s) => ({ g: s.g, rec: twoline2satrec(s.l1, s.l2) }));
    return;
  }
  if (m.type === 'tick') { // Ort und Geschwindigkeit aller sichtbaren Satelliten
    const date = new Date(m.t), gmst = gstime(date), out = new Float64Array(sats.length * 6).fill(NaN);
    for (let i = 0; i < sats.length; i++) {
      if (!m.groups.includes(sats[i].g) && i !== m.selected) continue;
      const r = propagate(sats[i].rec, date);
      if (!r?.position) continue;
      const [x, y, z] = ecef(r.position, gmst), [vx, vy, vz] = ecef(r.velocity, gmst);
      out.set([x, y, z, vx + OMEGA * y, vy - OMEGA * x, vz], i * 6);
    }
    postMessage({ type: 'tick', t: m.t, out }, [out.buffer]);
    return;
  }
  if (m.type === 'orbit') { // eine ganze Runde als geschlossene Linie
    const { rec } = sats[m.index], gmst = gstime(new Date(m.t)), minutes = (2 * Math.PI) / rec.no, N = 180, out = [];
    for (let i = 0; i <= N; i++) {
      const r = propagate(rec, new Date(m.t + (i / N) * minutes * 60e3));
      if (r?.position) out.push(...ecef(r.position, gmst));
    }
    postMessage({ type: 'orbit', index: m.index, out, minutes, incl: (rec.inclo * 180) / Math.PI });
  }
};
