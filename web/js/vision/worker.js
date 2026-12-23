import * as ort from '/vendor/ort/ort.webgpu.bundle.min.mjs';

ort.env.wasm.wasmPaths = '/vendor/ort/';
ort.env.wasm.numThreads = 1;
ort.env.logLevel = 'error';

const SIZE = 512;
const KEEP = { 1: ['person', 0.45], 2: ['bicycle', 0.4], 3: ['car', 0.4], 4: ['motorcycle', 0.4], 6: ['bus', 0.4], 8: ['truck', 0.4] };
const WANTED = Object.keys(KEEP).map(Number);
const canvas = new OffscreenCanvas(SIZE, SIZE), ctx = canvas.getContext('2d', { willReadFrequently: true });
const pixels = new Float32Array(3 * SIZE * SIZE);
const FIXED = { batch_size: 1, height: SIZE, width: SIZE };
let session = null, backend = '', card = null;

async function onCard() {
  const device = await ort.env.webgpu.device, use = GPUBufferUsage;
  const input = device.createBuffer({ size: pixels.byteLength, usage: use.STORAGE | use.COPY_DST | use.COPY_SRC });
  const texture = device.createTexture({ size: [SIZE, SIZE], format: 'rgba8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT });
  const module = device.createShaderModule({ code: `
    @group(0) @binding(0) var picture: texture_2d<f32>;
    @group(0) @binding(1) var<storage, read_write> values: array<f32>;
    @compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) p: vec3u) {
      let c = textureLoad(picture, vec2i(p.xy), 0);
      let i = p.y * ${SIZE}u + p.x;
      values[i] = c.r; values[i + ${SIZE * SIZE}u] = c.g; values[i + ${2 * SIZE * SIZE}u] = c.b;
    }` });
  const pipeline = await device.createComputePipelineAsync({ layout: 'auto', compute: { module, entryPoint: 'main' } });
  const group = device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: [{ binding: 0, resource: texture.createView() }, { binding: 1, resource: { buffer: input } }] });
  const small = new OffscreenCanvas(SIZE, SIZE), draw = small.getContext('2d', { alpha: false });
  const feed = { pixel_values: ort.Tensor.fromGpuBuffer(input, { dataType: 'float32', dims: [1, 3, SIZE, SIZE] }) };
  let back = null;
  device.lost.then((info) => { if (info.reason !== 'destroyed') postMessage({ type: 'lost' }); });
  return async (img, sx, sy, sw, sh) => {
    draw.drawImage(img, sx, sy, sw, sh, 0, 0, SIZE, SIZE);
    device.queue.copyExternalImageToTexture({ source: small }, { texture }, [SIZE, SIZE]);
    const first = device.createCommandEncoder(), step = first.beginComputePass();
    step.setPipeline(pipeline);
    step.setBindGroup(0, group);
    step.dispatchWorkgroups(SIZE / 8, SIZE / 8);
    step.end();
    device.queue.submit([first.finish()]);
    const out = await session.run(feed), list = [out.pred_boxes, out.logits], sizes = list.map((x) => x.dims.reduce((a, b) => a * b, 4));
    back ??= device.createBuffer({ size: sizes[0] + sizes[1], usage: use.MAP_READ | use.COPY_DST });
    const last = device.createCommandEncoder();
    last.copyBufferToBuffer(list[0].gpuBuffer, 0, back, 0, sizes[0]);
    last.copyBufferToBuffer(list[1].gpuBuffer, 0, back, sizes[0], sizes[1]);
    device.queue.submit([last.finish()]);
    await back.mapAsync(GPUMapMode.READ);
    const all = new Float32Array(back.getMappedRange().slice(0));
    back.unmap();
    const dims = list[1].dims;
    for (const x of list) x.dispose();
    return { boxes: all.subarray(0, sizes[0] / 4), logits: all.subarray(sizes[0] / 4), queries: dims[1], classes: dims[2] };
  };
}
async function onProcessor(img, sx, sy, sw, sh) {
  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, SIZE, SIZE);
  const d = ctx.getImageData(0, 0, SIZE, SIZE).data, n = SIZE * SIZE;
  for (let i = 0; i < n; i++) { pixels[i] = d[i * 4] / 255; pixels[n + i] = d[i * 4 + 1] / 255; pixels[2 * n + i] = d[i * 4 + 2] / 255; }
  const { pred_boxes: boxes, logits } = await session.run({ pixel_values: new ort.Tensor('float32', pixels, [1, 3, SIZE, SIZE]) });
  return { boxes: boxes.data, logits: logits.data, queries: logits.dims[1], classes: logits.dims[2] };
}

async function load() {
  const res = await fetch('/api/vision/model');
  if (!res.ok) throw new Error('Model missing');
  const model = new Uint8Array(await res.arrayBuffer());
  const blank = await createImageBitmap(new ImageData(SIZE, SIZE));
  for (const [ep, direct] of navigator.gpu ? [['webgpu', true], ['webgpu', false], ['wasm', false]] : [['wasm', false]]) {
    try {
      session = await ort.InferenceSession.create(model, { executionProviders: [ep], graphOptimizationLevel: 'all', freeDimensionOverrides: FIXED, ...(direct && { preferredOutputLocation: 'gpu-buffer' }) });
      backend = ep;
      card = direct ? await onCard() : null;
      await pass(blank, 0, 0, SIZE, SIZE);
      return;
    } catch (err) {
      if (ep === 'wasm') throw err;
      await session?.release().catch(() => {});
      session = card = null;
    }
  }
}

const TILE = 0.6;
function parts(W, H, tiles) {
  const tw = W * TILE, th = H * TILE, spots = [[0, 0, W, H]];
  if (tiles === 'all' && W >= 160 && H >= 120) spots.push([0, 0, tw, th], [W - tw, 0, tw, th], [0, H - th, tw, th], [W - tw, H - th, tw, th]);
  return spots;
}

const jobs = [];
let running = false;
async function work() {
  if (running) return;
  running = true;
  while (jobs.length) {
    const job = jobs.reduce((a, b) => (b.rank < a.rank ? b : a));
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
async function pass(img, sx, sy, sw, sh) {
  const { boxes, logits, queries, classes } = await (card ?? onProcessor)(img, sx, sy, sw, sh), found = [];
  for (let q = 0; q < queries; q++) {
    let best = -Infinity, cls = 0;
    for (const k of WANTED) { const v = logits[q * classes + k]; if (v > best) { best = v; cls = k; } }
    const score = 1 / (1 + Math.exp(-best));
    if (score < KEEP[cls][1]) continue;
    const [cx, cy, w, h] = boxes.subarray(q * 4, q * 4 + 4);
    found.push({ type: KEEP[cls][0], score, x: (sx + (cx - w / 2) * sw) / img.width, y: (sy + (cy - h / 2) * sh) / img.height, w: (w * sw) / img.width, h: (h * sh) / img.height });
  }
  return found;
}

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
    const { id, image, tiles, rank } = data;
    jobs.push({ id, image, tiles, rank, spots: parts(image.width, image.height, tiles), found: [], ms: 0 });
    work();
    return;
  }
  try { await load(); postMessage({ type: 'ready', backend }); } catch (err) { postMessage({ type: 'error', message: err.message }); }
};
