// 3D-Modell für das verfolgte Flugzeug oder den Hubschrauber (Modelle aus tools/modelle.mjs, selbst gebaut).
// Lage aus den Meldungen: Kurs, Steigen/Sinken ergibt die Nase hoch/runter, Kurven die Schräglage.
import { scene } from './globe.js';

const C = window.Cesium;
const RAD = Math.PI / 180;
const HELI = /^(EC\d\d|H1[2-7]\d|H160|AS3\d|AS5\d|AS6\d|B06|B[2-5]\d\d|R22|R44|R66|S76|S92|A1\d\d|AW\d\d\d|BK17|MD\d\d|H500|NH90|UH\d+|H53|H64|TIGR|MI\d|H60|CH47|H47|EH10|ALO3|GAZL|LYNX|PUMA)/;
const JET = /^(C25|C5\d|C6\d|C68|C7\d|CL30|CL35|CL60|GLF|GLEX|GL5|GL6|GL7|F2TH|F900|FA\d|LJ\d|E50P|E55P|PC24|HDJT|PRM1|H25|BE40|G150|G280|ASTR|SF50|F1[568]|F22|F35|F5$|EUFI|RFAL|TOR$|SB39|MIR2|T38|HAWK|M346|L39)/;
const PROP = /^(C1\d\d|C2\d\d|C30|PA\d|P28|P32|SR2|DA\d|BE\d|PC12|PC6|M20|TBM|AA5|DR40|AT\d|C42|DV20|TOBA|EV97|ULAC|GLID)/;

export function kind(it) {
  const ty = it.type || it.info?.aircraft?.icao_type || '';
  if (it.kind === 'Helicopter' || it.cat === 'A7' || HELI.test(ty)) return 'heli';
  if (JET.test(ty)) return 'jet';
  if (PROP.test(ty) || ['A1', 'B1', 'B4'].includes(it.cat)) return 'prop';
  if (it.cat === 'A2') return 'jet';
  return 'airliner';
}

let model = null, of = null, roll = 0, last = null;
const hpr = new C.HeadingPitchRoll(), m4 = new C.Matrix4();

export async function showModel(it) {
  hideModel();
  of = it; roll = 0; last = { trk: it.trk, t: it.t };
  // Die Weltliste kennt den Typ oft nicht: kurz auf die Infos zum Flugzeug warten
  for (let i = 0; i < 20 && !it.type && !it.cat && !it.info; i++) await new Promise((r) => setTimeout(r, 200));
  if (of !== it) return;
  const k = kind(it);
  const m = await C.Model.fromGltfAsync({
    show: false, url: `/models/${k}.glb`, forwardAxis: C.Axis.X, upAxis: C.Axis.Y, minimumPixelSize: k === 'airliner' ? 56 : 44, maximumScale: 4000, modelMatrix: C.Matrix4.IDENTITY.clone(),
  });
  if (of !== it) { m.destroy(); return; }
  m.readyEvent.addEventListener(() => m.activeAnimations.addAll({ loop: C.ModelAnimationLoop.REPEAT, animationTime: (d) => (Date.now() / 1000) / d }));
  model = scene.primitives.add(m);
  model.kind = k;
}

export function hideModel() {
  of = null;
  if (model) { scene.primitives.remove(model); model = null; }
}

// Jeden Schritt: ans Flugzeug setzen und drehen. Gibt true zurück, wenn das Modell zu sehen ist (dann kein Symbol).
export function moveModel(it, now) {
  if (!model || of !== it || !it.pos) return false;
  // Kurve: Kursänderung zwischen zwei Meldungen → Schräglage (wie echt: tan(roll) = Tempo · Drehrate / g)
  if (it.t !== last.t && Number.isFinite(it.trk) && Number.isFinite(last.trk)) {
    const dt = (it.t - last.t) / 1000, d = ((((it.trk - last.trk) % 360) + 540) % 360) - 180;
    const rate = dt > 0 && dt < 60 ? (d / dt) * RAD : 0;
    last = { trk: it.trk, t: it.t, target: Math.max(-35, Math.min(35, Math.atan((it.gs * rate) / 9.81) / RAD)) };
  }
  const air = !it.ground && it.gs > 20;
  roll += ((air && Number.isFinite(last.target) ? last.target : 0) - roll) * 0.05;
  hpr.heading = ((it.hdg ?? it.trk ?? 0) - 90) * RAD;
  hpr.pitch = air ? Math.max(-12, Math.min(15, Math.atan2(it.vr ?? 0, it.gs || 1) / RAD)) * RAD : 0;
  hpr.roll = roll * RAD;
  // Nur mit gültiger Position und Lage: ein einziger NaN-Wert hält in Cesium das ganze Zeichnen an.
  if (!(C.Cartesian3.magnitude(it.pos) > 6e6) || ![hpr.heading, hpr.pitch, hpr.roll].every(Number.isFinite)) { model.show = false; return false; }
  C.Transforms.headingPitchRollToFixedFrame(it.pos, hpr, C.Ellipsoid.WGS84, undefined, m4);
  if (!C.Matrix4.toArray(m4).every(Number.isFinite)) { model.show = false; return false; }
  model.modelMatrix = m4;
  model.show = true;
  return model.ready;
}
