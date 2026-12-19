// Erkennung im Hintergrund: bekommt ein Bild, gibt Rahmen zurück.
// Läuft auf der Grafikkarte (WebGPU), sonst langsamer auf dem Prozessor.
import * as ort from '/vendor/ort/ort.webgpu.bundle.min.mjs';

ort.env.wasm.wasmPaths = '/vendor/ort/';
ort.env.wasm.numThreads = 1; // mehrere Threads gehen nur mit besonderen Server-Kopfzeilen
ort.env.logLevel = 'error'; // keine Hinweise wie „nicht alle Knoten auf der GPU“

const SIZE = 512; // das Modell (RF-DETR small) rechnet mit 512 × 512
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
  const blank = await createImageBitmap(new ImageData(SIZE, SIZE));
  await pass(blank, 0, 0, SIZE, SIZE); // erster Lauf baut die Shader, danach geht es schnell
}

// Ganzes Bild und zusätzlich 4 überlappende Kacheln (je 60 % breit und hoch): kleine, weit entfernte Autos
// werden so viel öfter gefunden (Test auf Highway-Bildern: 21 statt 9 Autos im selben Bild).
const TILE = 0.6;
// tiles: 'all' = zusätzlich alle 4 Kacheln (Standbilder), 'none' = nur das ganze Bild (Video, damit es schnell bleibt).
function parts(W, H, tiles) {
  const tw = W * TILE, th = H * TILE, spots = [[0, 0, W, H]];
  if (tiles === 'all' && W >= 160 && H >= 120) spots.push([0, 0, tw, th], [W - tw, 0, tw, th], [0, H - th, tw, th], [W - tw, H - th, tw, th]);
  return spots;
}

// Mehrere Kameras teilen sich die Grafikkarte: immer ein Durchlauf nach dem anderen, Videos vor Standbildern.
const jobs = [];
let running = false;
async function work() {
  if (running) return;
  running = true;
  while (jobs.length) {
    const job = jobs.find((j) => j.tiles === 'none') ?? jobs[0];
    try {
      const t = performance.now();
      job.found.push(...await pass(job.image, ...job.spots.shift()));
      job.ms += performance.now() - t;
      if (job.spots.length) continue;
      postMessage({ type: 'result', id: job.id, found: dedupe(job.found), ms: job.ms });
    } catch (err) {
      postMessage({ type: 'error', id: job.id, message: err.message });
    }
    jobs.splice(jobs.indexOf(job), 1);
    job.image.close?.();
  }
  running = false;
}
// Ein Durchlauf für den Ausschnitt (sx, sy, sw, sh); Rahmen kommen als Anteil vom ganzen Bild zurück.
async function pass(img, sx, sy, sw, sh) {
  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, SIZE, SIZE);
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
    found.push({ type: KEEP[cls][0], score, x: (sx + (cx - w / 2) * sw) / img.width, y: (sy + (cy - h / 2) * sh) / img.height, w: (w * sw) / img.width, h: (h * sh) / img.height });
  }
  return found;
}

// Dasselbe Ding zweimal erkannt (als Auto und als LKW, oder im ganzen Bild und in einer Kachel)? Das sicherere bleibt.
// Zählt auch, wenn ein Rahmen fast ganz im anderen liegt (an Kachelrändern wird ein Auto oft nur halb gesehen).
const overlap = (a, b) => {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x), h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  if (w <= 0 || h <= 0) return 0;
  const i = w * h;
  return Math.max(i / (a.w * a.h + b.w * b.h - i), (0.75 * i) / Math.min(a.w * a.h, b.w * b.h));
};
function dedupe(list) {
  list.sort((a, b) => b.score - a.score);
  return list.filter((a, i) => !list.slice(0, i).some((b) => overlap(a, b) > 0.55));
}

onmessage = async ({ data }) => {
  if (data.type === 'detect') {
    const { id, image, tiles } = data;
    jobs.push({ id, image, tiles, spots: parts(image.width, image.height, tiles), found: [], ms: 0 });
    work();
    return;
  }
  try { await load(); postMessage({ type: 'ready', backend }); } catch (err) { postMessage({ type: 'error', message: err.message }); }
};
