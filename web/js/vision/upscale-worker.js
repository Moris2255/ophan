// Upscaler im Hintergrund: bekommt einen Bildausschnitt, gibt ihn viermal so groß und schärfer zurück.
// Modell: Real-ESRGAN „general x4v3“ (BSD-3), auf halbe Genauigkeit verkleinert. Es rät passende Kanten, echte neue Details kann es nicht wissen.
// Kleine Autos (wenige Bildpunkte) hält es für Flecken und malt schwarze Punkte. Deshalb kommt an jedem erkannten Fahrzeug das echte Kamerabild
// wieder darüber, weich auslaufend: je kleiner das Auto, desto mehr davon.
import * as ort from '/vendor/ort/ort.webgpu.bundle.min.mjs';

ort.env.wasm.wasmPaths = '/vendor/ort/';
ort.env.wasm.numThreads = 1;
ort.env.logLevel = 'error';
const X = 4, inC = new OffscreenCanvas(16, 16), inG = inC.getContext('2d', { willReadFrequently: true });
let session = null, outC = null, outG = null;

const maskC = new OffscreenCanvas(16, 16), maskG = maskC.getContext('2d');
const real = (px) => Math.max(0.15, Math.min(0.85, 0.85 - ((px - 24) / 66) * 0.7)); // Höhe in Kamera-Bildpunkten → Anteil des echten Bildes
function keepCars(image, cars, W, H) {
  if (!cars.length) return;
  if (maskC.width !== W || maskC.height !== H) { maskC.width = W; maskC.height = H; } else maskG.clearRect(0, 0, W, H);
  maskG.globalCompositeOperation = 'source-over';
  for (const b of cars) {
    const size = Math.min(b.w, b.h), rim = Math.max(2, size * 0.12);
    maskG.filter = `blur(${rim * X * 0.6}px)`;
    maskG.fillStyle = `rgb(0 0 0 / ${real(size)})`;
    maskG.fillRect((b.x - rim) * X, (b.y - rim) * X, (b.w + 2 * rim) * X, (b.h + 2 * rim) * X);
  }
  maskG.globalCompositeOperation = 'source-in';
  maskG.filter = 'contrast(1.08)';
  maskG.imageSmoothingQuality = 'high';
  maskG.drawImage(image, 0, 0, W, H);
  maskG.filter = 'none';
  outG.drawImage(maskC, 0, 0);
}

async function run(image, cars) {
  const w = image.width, h = image.height, n = w * h;
  if (inC.width !== w || inC.height !== h) { inC.width = w; inC.height = h; }
  inG.drawImage(image, 0, 0);
  const d = inG.getImageData(0, 0, w, h).data, x = new Float32Array(3 * n);
  for (let i = 0, j = 0; i < n; i++, j += 4) { x[i] = d[j] / 255; x[n + i] = d[j + 1] / 255; x[2 * n + i] = d[j + 2] / 255; }
  const { y } = await session.run({ x: new ort.Tensor('float32', x, [1, 3, h, w]) });
  const p = y.data, W = w * X, H = h * X, N = W * H, pic = new ImageData(W, H), o = pic.data;
  for (let i = 0, j = 0; i < N; i++, j += 4) { o[j] = p[i] * 255; o[j + 1] = p[N + i] * 255; o[j + 2] = p[2 * N + i] * 255; o[j + 3] = 255; } // begrenzt sich selbst auf 0…255
  if (outC?.width !== W || outC.height !== H) { outC = new OffscreenCanvas(W, H); outG = outC.getContext('2d'); }
  outG.putImageData(pic, 0, 0);
  keepCars(image, cars, W, H);
  image.close();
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
    const t = performance.now(), image = await run(data.image, data.cars ?? []);
    postMessage({ type: 'result', image, ms: performance.now() - t }, [image]);
  } catch (err) { postMessage({ type: 'error', message: err.message }); }
};
