import { parentPort } from 'node:worker_threads';
import { build, namesOf } from './stories.js';

parentPort.on('message', ({ list, places, ids }) => {
  try {
    if (!places) return parentPort.postMessage({ names: namesOf(list) });
    const known = new Map(ids), out = build(list, places, known);
    parentPort.postMessage({ out, ids: [...known] });
  } catch (err) { parentPort.postMessage({ error: err.message }); }
});
