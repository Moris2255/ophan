// Erkennung im Hintergrund: bekommt ein Bild, gibt Rahmen zurück.
// Läuft auf der Grafikkarte (WebGPU), sonst langsamer auf dem Prozessor.
import * as ort from '/vendor/ort/ort.webgpu.bundle.min.mjs';

ort.env.wasm.wasmPaths = '/vendor/ort/';
ort.env.wasm.numThreads = 1; // mehrere Threads gehen nur mit besonderen Server-Kopfzeilen
ort.env.logLevel = 'error'; // keine Hinweise wie „nicht alle Knoten auf der GPU“

const SIZE = 512; // das Modell rechnet mit 512 × 512
// Nur Verkehr und Menschen. Nummern = COCO-Klassen des Modells.
const KEEP = { 1: ['person', 0.45], 2: ['bicycle', 0.4], 3: ['car', 0.4], 4: ['motorcycle', 0.4], 6: ['bus', 0.4], 8: ['truck', 0.4] };
const canvas = new OffscreenCanvas(SIZE, SIZE), ctx = canvas.getContext('2d', { willReadFrequently: true });
const pixels = new Float32Array(3 * SIZE * SIZE);
let session = null, backend = '';

async function load() {
  const res = await fetch('/api/vision/model');
  if (!res.ok) throw new Error('Model missing');
  const model = new Uint8Array(await res.arrayBuffer());
  for (const ep of navigator.gpu ? ['webgpu', 'wasm'] : ['wasm']) {
    try { session = await ort.InferenceSession.create(model, { executionProviders: [ep], graphOptimizationLevel: 'all' }); backend = ep; break; } catch (err) { if (ep === 'wasm') throw err; }
  }
  await run(new ImageData(SIZE, SIZE)); // erster Lauf baut die Shader, danach geht es schnell
}

async function run(source) {
  ctx.drawImage(source instanceof ImageData ? await createImageBitmap(source) : source, 0, 0, SIZE, SIZE);
  const d = ctx.getImageData(0, 0, SIZE, SIZE).data, n = SIZE * SIZE;
  for (let i = 0; i < n; i++) { pixels[i] = d[i * 4] / 255; pixels[n + i] = d[i * 4 + 1] / 255; pixels[2 * n + i] = d[i * 4 + 2] / 255; }
  const out = await session.run({ pixel_values: new ort.Tensor('float32', pixels, [1, 3, SIZE, SIZE]) });
  const boxes = out.pred_boxes.data, logits = out.logits.data, classes = out.logits.dims[2], found = [];
  for (let q = 0; q < out.logits.dims[1]; q++) {
    let best = -Infinity, cls = 0;
    for (const k in KEEP) { const v = logits[q * classes + +k]; if (v > best) { best = v; cls = +k; } }
    const score = 1 / (1 + Math.exp(-best));
    if (score < KEEP[cls][1]) continue;
    const [cx, cy, w, h] = boxes.subarray(q * 4, q * 4 + 4);
    found.push({ type: KEEP[cls][0], score, x: cx - w / 2, y: cy - h / 2, w, h });
  }
  return dedupe(found);
}

// Dasselbe Ding zweimal erkannt (z. B. als Auto und als LKW)? Das sicherere bleibt.
const iou = (a, b) => {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x), h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return w <= 0 || h <= 0 ? 0 : (w * h) / (a.w * a.h + b.w * b.h - w * h);
};
function dedupe(list) {
  list.sort((a, b) => b.score - a.score);
  return list.filter((a, i) => !list.slice(0, i).some((b) => iou(a, b) > 0.7));
}

onmessage = async ({ data }) => {
  try {
    if (data.type === 'load') { await load(); postMessage({ type: 'ready', backend }); return; }
    const t = performance.now(), found = await run(data.image);
    data.image.close?.();
    postMessage({ type: 'result', id: data.id, found, ms: performance.now() - t });
  } catch (err) {
    postMessage({ type: 'error', id: data.id, message: err.message });
  }
};
