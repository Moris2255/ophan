// LIVE-UPSCALER: eigener Hintergrund-Rechner, startet erst beim ersten Ranzoomen und hört eine Minute nach dem letzten Bild wieder auf.
// Immer nur ein Bild gleichzeitig. Wie groß der Ausschnitt sein darf, richtet sich nach der gemessenen Geschwindigkeit.
const LIMIT = 140_000, SLOWEST = 150; // höchstens so viele Bildpunkte, höchstens so viele ms pro Bild (rund 7 Bilder pro Sekunde)
export const upscaler = { failed: '', busy: false, ms: 0, perPixel: 0, get maxPixels() { return this.perPixel ? Math.max(20_000, Math.min(LIMIT, SLOWEST / this.perPixel)) : LIMIT; } };
let worker = null, ready = null, wait = null, idle = null, runs = 0;

function off() { worker?.terminate(); worker = null; ready = null; wait?.reject(new Error('Upscaler stopped')); wait = null; runs = 0; }
const reply = () => new Promise((resolve, reject) => { wait = { resolve, reject }; });
function boot() {
  return ready ??= (async () => {
    worker = new Worker(new URL('./upscale-worker.js', import.meta.url), { type: 'module' });
    worker.onmessage = ({ data }) => { const w = wait; wait = null; if (data.type === 'error') w?.reject(new Error(data.message)); else w?.resolve(data); };
    worker.onerror = (e) => { const w = wait; wait = null; w?.reject(new Error(e.message || 'Upscaler crashed')); };
    const up = reply();
    worker.postMessage({ type: 'load' });
    await up;
  })();
}
// image gehört danach dem Upscaler. cars = Rahmen der Fahrzeuge im Ausschnitt, dort bleibt das echte Bild sichtbar. Liefert ein ImageBitmap (4 × so groß) oder null, wenn gerade noch eins läuft.
export async function upscale(image, cars = []) {
  if (upscaler.busy || upscaler.failed) { image.close(); return null; }
  upscaler.busy = true;
  clearTimeout(idle);
  const n = image.width * image.height;
  try {
    await boot();
    const done = reply();
    worker.postMessage({ type: 'run', image, cars }, [image]);
    const r = await done;
    if (++runs > 3) { // die ersten Läufe bauen noch die Shader, die zählen nicht
      upscaler.ms = upscaler.ms ? upscaler.ms * 0.8 + r.ms * 0.2 : r.ms;
      upscaler.perPixel = upscaler.perPixel ? upscaler.perPixel * 0.9 + (r.ms / n) * 0.1 : r.ms / n;
    }
    return r.image;
  } catch (err) {
    console.warn('Upscaler:', err.message);
    upscaler.failed = err.message;
    off();
    return null;
  } finally {
    upscaler.busy = false;
    idle = setTimeout(off, 60_000);
  }
}
