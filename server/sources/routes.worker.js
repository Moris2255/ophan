import { parentPort } from 'node:worker_threads';
import { build } from './routes-build.js';

parentPort.once('message', (gz) => {
  try { const out = Buffer.from(build(Buffer.from(gz)), 'latin1'); parentPort.postMessage({ out }); } catch (err) { parentPort.postMessage({ error: err.message }); }
});
