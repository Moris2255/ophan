// Upscaler im Hintergrund: bekommt einen Bildausschnitt, gibt ihn viermal so groß und schärfer zurück.
// Modell: Real-ESRGAN „general x4v3“ (BSD-3), auf halbe Genauigkeit verkleinert. Es rät passende Kanten, echte neue Details kann es nicht wissen.
import * as ort from '/vendor/ort/ort.webgpu.bundle.min.mjs';

ort.env.wasm.wasmPaths = '/vendor/ort/';
ort.env.wasm.numThreads = 1;
ort.env.logLevel = 'error';
const X = 4, inC = new OffscreenCanvas(16, 16), inG = inC.getContext('2d', { willReadFrequently: true });
let session = null, outC = null, outG = null;

async function run(image) {
  const w = image.width, h = image.height, n = w * h;
  if (inC.width !== w || inC.height !== h) { inC.width = w; inC.height = h; }
  inG.drawImage(image, 0, 0);
  image.close();
  const d = inG.getImageData(0, 0, w, h).data, x = new Float32Array(3 * n);
  for (let i = 0, j = 0; i < n; i++, j += 4) { x[i] = d[j] / 255; x[n + i] = d[j + 1] / 255; x[2 * n + i] = d[j + 2] / 255; }
  const { y } = await session.run({ x: new ort.Tensor('float32', x, [1, 3, h, w]) });
  const p = y.data, W = w * X, H = h * X, N = W * H, pic = new ImageData(W, H), o = pic.data;
  for (let i = 0, j = 0; i < N; i++, j += 4) { o[j] = p[i] * 255; o[j + 1] = p[N + i] * 255; o[j + 2] = p[2 * N + i] * 255; o[j + 3] = 255; } // begrenzt sich selbst auf 0…255
  if (outC?.width !== W || outC.height !== H) { outC = new OffscreenCanvas(W, H); outG = outC.getContext('2d'); }
  outG.putImageData(pic, 0, 0);
  return outC.transferToImageBitmap();
}

onmessage = async ({ data }) => {
  try {
    if (data.type === 'load') {
      if (!(await navigator.gpu?.requestAdapter())?.features.has('shader-f16')) throw new Error('No suitable graphics card');
      const res = await fetch('/models/upscale.onnx');
      if (!res.ok) throw new Error('Model missing');
      session = await ort.InferenceSession.create(new Uint8Array(await res.arrayBuffer()), { executionProviders: ['webgpu'], graphOptimizationLevel: 'all' });
      postMessage({ type: 'ready' });
      return;
    }
    const t = performance.now(), image = await run(data.image);
    postMessage({ type: 'result', image, ms: performance.now() - t }, [image]);
  } catch (err) { postMessage({ type: 'error', message: err.message }); }
};
