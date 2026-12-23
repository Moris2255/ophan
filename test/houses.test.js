import assert from 'node:assert/strict';
import test from 'node:test';
import { corners, ecef, geodetic, glb, levelFor, sample, settle, tileAt } from '../server/sources/houses-build.js';

const near = (a, b, e) => assert.ok(Math.abs(a - b) < e, `${a} statt ${b}`);

test('3D houses: positions survive the way to space and back', () => {
  for (const [lon, lat, h] of [[11.5755, 48.1374, 516], [-157.8, 21.26, 0], [178.4, -18.1, 1200], [-21.9, 64.1, 25]]) {
    const back = geodetic(ecef(lon, lat, h));
    near(back[0], lon, 1e-7); near(back[1], lat, 1e-7); near(back[2], h, 0.01);
  }
  const box = corners({ center: [11.57, 48.14, 40], halfSize: [100, 100, 100], quaternion: [0, 0, 0, 1] });
  assert.equal(box.length, 8);
  for (const p of box) { near(p[0], 11.57, 0.01); near(p[1], 48.14, 0.01); near(p[2], 40, 200); }
});
test('3D houses: finds the right piece of terrain and reads heights between the points', () => {
  const t = tileAt(11.5755, 48.1374, 13);
  assert.deepEqual([Math.floor(t.x), Math.floor(t.y)], [4359, 2842]);
  assert.equal(levelFor(48, 2000), 13);
  assert.ok(levelFor(0, 5e6) < 5);
  const tile = { size: 3, data: Float32Array.from([0, 10, 20, 0, 10, 20, 100, 110, 120]) };
  near(sample(tile, 0.25, 0), 5, 1e-6); near(sample(tile, 0.5, 0.75), 60, 1e-6); near(sample(tile, 2, 2), 120, 1e-6);
  assert.equal(sample({ size: 2, data: Float32Array.from([-3e38, -3e38, -3e38, -3e38]) }, 0.5, 0.5), 0);
});
test('3D houses: every house stands on its own ground and stays upright', () => {
  const lon = Float64Array.from([10, 10.001, 10, 10.1, 10.101, 10.1]), lat = new Float64Array(6).fill(47), z = Float64Array.from([0, 0, 12, 0, 0, 30]), feature = Uint32Array.from([4, 4, 4, 9, 9, 9]);
  const look = settle({ lon, lat, z, feature }, (x) => (x < 10.05 ? 500 : 900));
  assert.deepEqual([...z], [500, 500, 512, 900, 900, 930]);
  assert.deepEqual([look[1], look[9], look[21]], [0, 120, 255]);
  assert.equal(look[0], look[4]);
  const file = glb({ lon, lat, z, index: Uint32Array.from([0, 1, 2, 3, 4, 5]), look });
  assert.equal(file.toString('ascii', 0, 4), 'glTF');
  assert.equal(file.readUInt32LE(8), file.length);
  const size = file.readUInt32LE(12), json = JSON.parse(file.toString('utf8', 20, 20 + size)), bin = file.subarray(28 + size);
  assert.equal(json.buffers[0].byteLength, bin.length);
  const [ox, oy, oz] = json.nodes[0].translation, at = json.bufferViews[0].byteOffset + 5 * 12;
  const top = geodetic([ox + bin.readFloatLE(at), -(oz + bin.readFloatLE(at + 8)), oy + bin.readFloatLE(at + 4)]);
  near(top[0], 10.1, 1e-5); near(top[1], 47, 1e-5); near(top[2], 930, 0.05);
});
