import { CONFIG } from './config.js';
import { basemap, borderLines, camera, relief, render, scene, viewer } from './globe.js';
import { store } from './util.js';

const C = window.Cesium;
const { terrain, near: NEAR, lift: LIFT, idle: IDLE } = CONFIG.relief;
const spot = new C.Cartographic(), up = new C.Cartesian3();

export function heightAt(lat, lon) {
  if (!relief.on) return 0;
  C.Cartographic.fromDegrees(lon, lat, 0, spot);
  return heightOf(spot);
}
function heightOf(at) {
  let tile = scene.globe._surface?._levelZeroTiles?.find((x) => C.Rectangle.contains(x.rectangle, at)), best = null;
  while (tile) {
    if (tile.data?.terrainData && tile.data.mesh) best = tile;
    tile = [tile._southwestChild, tile._southeastChild, tile._northwestChild, tile._northeastChild].find((x) => x && C.Rectangle.contains(x.rectangle, at));
  }
  return best?.data.terrainData.interpolateHeight(best.rectangle, at.longitude, at.latitude) ?? null;
}
export function raise(pos, metres) {
  C.Ellipsoid.WGS84.geodeticSurfaceNormal(pos, up);
  return C.Cartesian3.add(pos, C.Cartesian3.multiplyByScalar(up, metres, up), pos);
}

const quiet = () => {};
let mountains = null, asked = 0;
export async function setRelief(on) {
  const mine = ++asked;
  if (on) {
    mountains ??= C.ArcGISTiledElevationTerrainProvider.fromUrl(terrain).catch((err) => { mountains = null; throw err; });
    const from = await mountains;
    from.errorEvent.addEventListener(quiet);
    if (mine !== asked) return;
    viewer.terrainProvider = from;
  } else viewer.terrainProvider = new C.EllipsoidTerrainProvider();
  relief.on = on;
  scene.globe.maximumScreenSpaceError = on ? 3 : 2;
  store.set('relief', on);
  if (!on) { close(false); walk = null; }
  moved = true;
  dispatchEvent(new Event('ophan:relief'));
  render();
}

let near = false;
function close(on) {
  near = on;
  scene.globe.depthTestAgainstTerrain = on;
  layAll();
}

const pools = new Set();
export function overGround(lines) {
  pools.add(lines);
  return () => lay(lines);
}
const layAll = () => { for (const p of pools) lay(p); if (borderLines) lay(borderLines); };
function lay(lines) {
  if (!lines.show) return;
  const eye = camera.positionWC, reach = Math.max(3000, lastDist * 8), step = Math.max(10, lastDist / 25), clear = Math.max(3, lastDist / 400);
  for (let i = 0; i < lines.length; i++) {
    const line = lines.get(i);
    if (!near) { if (line.flat) { line.positions = line.flat.points; line.flat = null; } continue; }
    const points = line.flat?.points ?? line.positions.slice(), ball = line.flat?.ball ?? C.BoundingSphere.fromPoints(points);
    if (C.Cartesian3.distance(ball.center, eye) - ball.radius > reach) { if (line.flat) { line.positions = points; line.flat = null; } continue; }
    line.flat = { points, ball };
    line.positions = drape(points, eye, reach, step, clear);
  }
}
const c = new C.Cartographic(), mid = new C.Cartesian3();
function onTop(p, clear) {
  C.Cartographic.fromCartesian(p, undefined, c);
  const h = heightOf(c);
  return h != null && c.height < h + clear ? C.Cartesian3.fromRadians(c.longitude, c.latitude, h + clear) : C.Cartesian3.clone(p);
}
export function drape(points, eye, reach, step, clear) {
  const out = [];
  for (let i = 0; i < points.length; i++) {
    const a = points[i], b = points[i + 1];
    out.push(C.Cartesian3.distance(a, eye) < reach ? onTop(a, clear) : a);
    if (!b) break;
    const n = Math.min(400, Math.ceil(C.Cartesian3.distance(a, b) / step));
    for (let k = 1; k < n; k++) {
      C.Cartesian3.lerp(a, b, k / n, mid);
      if (C.Cartesian3.distance(mid, eye) < reach) out.push(onTop(mid, clear));
    }
  }
  return out;
}

let walk = null, moved = true, lastWalk = 0, lastDist = Infinity;
camera.changed.addEventListener(() => { moved = true; });
camera.moveEnd.addEventListener(() => { moved = true; });
scene.globe.tileLoadProgressEvent.addEventListener(() => { moved = true; });
const line = new C.Cartesian3();
function hidden(pos) {
  if (C.Cartesian3.distance(pos, camera.positionWC) > CONFIG.inFront) return false;
  for (let i = 1; i < 28; i++) {
    C.Cartesian3.lerp(pos, camera.positionWC, 0.5 - 0.5 * Math.cos((i / 28) * Math.PI), line);
    C.Cartographic.fromCartesian(line, undefined, c);
    if (c.height > 9000) return false;
    if (heightOf(c) > c.height + 20) return true;
  }
  return false;
}
function* lifting(layers, view) {
  for (const l of layers) {
    if (!l.on || !l.grounded) continue;
    let n = 0;
    for (const it of l.items.values()) {
      if (++n % 400 === 0) yield false;
      const lat = it.lat2 ?? it.lat, lon = it.lon2 ?? it.lon;
      if (!it.mark || !it.seen || !view.has(lat, lon) || !l.visible(it)) continue;
      const h = heightAt(lat, lon);
      yield false;
      if (h == null || it.gone) continue;
      const behind = near && it !== relief.keep && !(it.alt > 0) && hidden(it.pos);
      if (behind === !!it.behind && Math.abs(h - (it.up ?? 0)) < Math.max(0.5, view.dist / 4000)) continue;
      it.behind = behind;
      it.up = h;
      l.place(it, Date.now());
      yield true;
    }
  }
}

export function tickRelief(layers, view, now) {
  lastDist = view.dist;
  houses(relief.on && view.dist < NEAR * (near ? 1.2 : 1), now);
  if (!relief.on) return false;
  const close_ = view.dist < NEAR * (near ? 1.2 : 1);
  if (close_ !== near) { close(close_); if (!near) reset(layers, 'behind'); }
  if (!walk && moved && now - lastWalk > 500) {
    moved = false; lastWalk = now;
    if (near) layAll();
    if (view.dist < LIFT) walk = lifting(layers, view);
  }
  let drawn = false;
  for (const t0 = performance.now(); walk && performance.now() - t0 < 5;) {
    const step = walk.next();
    if (step.done) walk = null; else drawn ||= step.value;
  }
  return drawn;
}
function reset(layers, key) {
  for (const l of layers) {
    let any = false;
    for (const it of l.items.values()) if (it[key]) { it[key] = 0; any = true; }
    if (any) l.dirty = true;
  }
}
export function flatten(layers) { reset(layers, 'up'); reset(layers, 'behind'); }

const paint = new C.CustomShader({
  lightingModel: C.LightingModel.UNLIT,
  uniforms: { u_color: { type: C.UniformType.VEC3, value: new C.Cartesian3(1, 1, 1) }, u_night: { type: C.UniformType.FLOAT, value: 0 } },
  fragmentShaderText: `void fragmentMain(FragmentInput fsInput, inout czm_modelMaterial material) {
    vec3 up = normalize(fsInput.attributes.positionWC), east = normalize(cross(vec3(0.0, 0.0, 1.0), up)), north = cross(up, east);
    vec3 side = normalize(cross(dFdx(fsInput.attributes.positionEC), dFdy(fsInput.attributes.positionEC)));
    vec3 face = normalize((czm_inverseView * vec4(side, 0.0)).xyz);
    vec4 look = fsInput.attributes.color_0;
    float light = 0.42 + 0.5 * max(dot(face, normalize(-0.6 * east - 0.3 * north + 0.75 * up)), 0.0) + 0.14 * max(dot(face, up), 0.0);
    light *= (0.88 + 0.24 * look.r) * mix(0.62, 1.0, look.g);
    float day = mix(1.0, clamp(dot(up, czm_sunDirectionWC) * 5.0 + 0.3, 0.3, 1.0), u_night);
    material.diffuse = pow(u_color * light * day, vec3(2.2));
  }`,
});
let blocks = null, wanted = 0, credit = null, colored = '';
function houses(on, now) {
  if (on) {
    wanted = now;
    if (blocks === null) build();
    if (colored !== basemap) {
      colored = basemap;
      const { red, green, blue } = C.Color.fromCssColorString(CONFIG.basemaps[basemap].houses);
      paint.setUniform('u_color', new C.Cartesian3(red, green, blue));
    }
    paint.setUniform('u_night', scene.globe.enableLighting ? 1 : 0);
  }
  if (!blocks?.root) return;
  if (blocks.show !== on) { blocks.show = on; render(); }
  if (!on && now - wanted > IDLE) {
    scene.primitives.remove(blocks);
    viewer.creditDisplay.removeStaticCredit(credit);
    blocks = null;
  }
}
async function build() {
  blocks = false;
  try {
    const next = await C.Cesium3DTileset.fromUrl('/api/houses/0.json', { maximumScreenSpaceError: 16, cacheBytes: 192 * 1048576, maximumCacheOverflowBytes: 128 * 1048576, customShader: paint, show: false });
    next.tileFailed.addEventListener(quiet);
    credit ??= new C.Credit(CONFIG.relief.credit, true);
    viewer.creditDisplay.addStaticCredit(credit);
    blocks = scene.primitives.add(next);
    render();
  } catch { setTimeout(() => { blocks = null; }, 30_000); }
}
export function pickMark(pos) {
  const was = blocks?.show;
  if (was) blocks.show = false;
  try { return scene.pick(pos, 9, 9)?.id; } finally { if (was) blocks.show = true; }
}
export const reliefState = () => ({ near, houses: blocks || null });
