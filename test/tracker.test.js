import assert from 'node:assert/strict';
import test from 'node:test';
import { Delay, Tracker } from '../web/js/vision/tracker.js';

const car = (t) => { const k = t / 1500, w = 0.03 + 0.12 * k * k; return { type: 'car', score: 0.9, x: 0.2 + 0.5 * k * k, y: 0.2 + 0.6 * k * k, w, h: w * 0.8 }; };

function drive(cost) {
  const tr = new Tracker(), delay = new Delay(), off = [];
  let shot = 0, done = cost(0), first = null, i = 0;
  for (let t = 1; t < 25000; t++) {
    if (t >= done) { const s = shot % 3000; tr.update(s < 1500 ? [car(s)] : [], shot); delay.result(shot, t); shot = t; done = t + cost(++i); }
    const T = t - delay.step(t), s = T % 3000;
    if (t < 9000 || s < 0 || s >= 1400) continue;
    const real = car(s), box = tr.at(T)[0];
    if (!box) { off.push(null); continue; }
    off.push(Math.hypot(box.x + box.w / 2 - real.x - real.w / 2, box.y + box.h / 2 - real.y - real.h / 2) / real.w);
  }
  const hit = off.filter((v) => v != null);
  return { shown: hit.length / off.length, mean: hit.reduce((a, b) => a + b, 0) / hit.length, delay: delay.value };
}

test('Rahmen sitzen auf dem Auto, schnelle und stark belastete Grafikkarte', () => {
  for (const cost of [() => 40, (i) => 90 + (i % 5) * 25, (i) => 160 + (i % 3) * 40]) {
    const r = drive(cost);
    assert.ok(r.mean < 0.06, `im Schnitt ${r.mean.toFixed(3)} Autobreiten daneben`);
    assert.ok(r.shown > 0.85, `nur ${(r.shown * 100).toFixed(0)} % der Zeit mit Rahmen`);
    assert.ok(r.delay < 700, `Verzögerung ${r.delay.toFixed(0)} ms`);
  }
});

test('Nach einer Pause beim Umschalten bleibt es dasselbe Auto', () => {
  const tr = new Tracker();
  for (let t = 0; t <= 1000; t += 100) tr.update([car(t)], t);
  const id = tr.tracks[0].id;
  tr.shift(1900);
  tr.update([car(1100)], 3000);
  assert.equal(tr.tracks.length, 1);
  assert.equal(tr.tracks[0].id, id);
  const b = tr.at(2950)[0], real = car(1050);
  assert.ok(Math.abs(b.x - real.x) < 0.02);
});

test('Verschwundenes Auto hinterlässt keinen Geister-Rahmen', () => {
  const tr = new Tracker();
  for (let t = 0; t <= 500; t += 100) tr.update([car(t)], t);
  for (let t = 600; t <= 900; t += 100) tr.update([], t);
  assert.equal(tr.at(450).length, 1);
  assert.equal(tr.at(800).length, 0);
});

test('Dichter Verkehr: 60 Autos behalten ihre Nummern', () => {
  const tr = new Tracker(), step = 1000 / 15, lanes = 6, seen = new Map();
  let switched = 0;
  const box = (l, p) => { const w = 0.018 + 0.05 * p; return { type: 'car', score: 0.8, x: 0.5 + (l - lanes / 2) * (0.03 + 0.075 * p), y: 0.05 + p * 0.85, w, h: w * 0.9 }; };
  for (let k = 0; k < 150; k++) {
    const found = [], who = [];
    for (let i = 0; i < 60; i++) {
      const l = i % lanes, dir = l < lanes / 2 ? 1 : -1, way = Math.floor(i / lanes) / 10 + dir * k * step * 0.00016, lap = Math.floor(way), p = way - lap;
      if ((i * 7 + k * 3) % 11 === 0) continue;
      found.push(box(l, p)); who.push(`${i}/${lap}`);
    }
    tr.update(found, k * step);
    for (const t of tr.tracks) {
      if (t.miss || t.hits < 3) continue;
      const j = found.reduce((a, d, i) => (Math.hypot(d.x - t.x, d.y - t.y) < Math.hypot(found[a].x - t.x, found[a].y - t.y) ? i : a), 0);
      if (seen.has(who[j]) && seen.get(who[j]) !== t.id) switched++;
      seen.set(who[j], t.id);
    }
  }
  assert.equal(tr.version, 150);
  assert.ok(switched <= 6, `${switched} Verwechslungen`);
});
