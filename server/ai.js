// KI-ANALYST: reicht Chat-Anfragen an ein Sprachmodell weiter. Drei Wege, alle mit derselben (OpenAI-)Schnittstelle:
//   builtin  Ophans eigene Engine (llama.cpp). Läuft in der App mit, kein LM Studio oder Ollama nötig.
//            Die Engine lädt Ophan beim ersten Mal selbst (Vulkan 29 MB oder CUDA 630 MB), das Modell ist eine GGUF-Datei
//            von der Platte (aus LM Studio, Ollama oder daten/ki/modelle).
//   local    ein schon laufender Server: LM Studio (Port 1234) oder Ollama (Port 11434)
//   nvidia   NVIDIA-Cloud (build.nvidia.com), braucht einen kostenlosen Schlüssel „nvapi-…“
// Der Schlüssel bleibt hier im Server und geht nie zurück an die Oberfläche.
import { spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { DATA_DIR, settings, saveSettings } from './util.js';

const KI = path.join(DATA_DIR, 'ki'), MEMO = path.join(KI, 'gelesen');
export const NVIDIA_URL = 'https://integrate.api.nvidia.com/v1';

// ---------- Engine (llama.cpp, offizielle Builds von GitHub, mit Prüfsumme) ----------
const TAG = 'b13467', BASE = `https://github.com/ggml-org/llama.cpp/releases/download/${TAG}/`;
export const ENGINES = {
  vulkan: { size: 29, files: [[`llama-${TAG}-bin-win-vulkan-x64.zip`, 'be5eb82592b1a8c1829507ba806744fe24a13463ef2d8930b7f4280431a7b22d']] },
  cuda: { size: 628, files: [
    [`llama-${TAG}-bin-win-cuda-13.5-x64.zip`, '44408564a99713f089fbd9640e658c32abe52fe4b71f692773aab3a42a1af7d5'],
    ['cudart-llama-bin-win-cuda-13.5-x64.zip', 'c2bf4cc202bfbaaa7a0b75f5082457c3811326947bb216059b72839d844e9cba'],
  ] },
};
// NVIDIA-Karte da? Dann CUDA (bei Qwen4 rund fünfmal so schnell wie Vulkan), sonst Vulkan für AMD/Intel.
let nvidia;
export const hasNvidia = () => (nvidia ??= spawnSync('nvidia-smi', ['-L'], { windowsHide: true, timeout: 5000 }).status === 0);
const engineKind = () => (['cuda', 'vulkan'].includes(settings.aiEngine) ? settings.aiEngine : hasNvidia() ? 'cuda' : 'vulkan');
const engineDir = (kind) => path.join(KI, `engine-${kind}-${TAG}`);
const engineExe = (kind) => path.join(engineDir(kind), 'llama-server.exe');
const installed = (kind) => fs.existsSync(engineExe(kind));

const job = { kind: null, done: 0, total: 0, error: null }; // laufender Download
export async function install(kind) {
  if (!ENGINES[kind]) throw Object.assign(new Error('unknown engine'), { code: 400 });
  if (installed(kind) || job.kind) return state();
  Object.assign(job, { kind, done: 0, total: ENGINES[kind].size * 1048576, error: null });
  (async () => {
    const dir = engineDir(kind), tmp = `${dir}.tmp`;
    fs.rmSync(tmp, { recursive: true, force: true });
    fs.mkdirSync(tmp, { recursive: true });
    for (const [name, sha] of ENGINES[kind].files) {
      const zip = path.join(tmp, name), res = await fetch(BASE + name, { signal: AbortSignal.timeout(20 * 60e3) });
      if (!res.ok) throw new Error('download failed');
      const hash = crypto.createHash('sha256');
      const count = new TransformStream({ transform(chunk, c) { job.done += chunk.length; hash.update(chunk); c.enqueue(chunk); } });
      await pipeline(Readable.fromWeb(res.body.pipeThrough(count)), fs.createWriteStream(zip));
      if (hash.digest('hex') !== sha) throw new Error('download damaged (checksum)');
      await run(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe'), ['-xf', zip, '-C', tmp]); // Windows-eigenes tar entpackt auch .zip
      fs.rmSync(zip);
    }
    if (!fs.existsSync(path.join(tmp, 'llama-server.exe'))) throw new Error('llama-server.exe missing in the download');
    fs.renameSync(tmp, dir);
  })().catch((err) => { job.error = err.message; }).finally(() => { job.kind = null; });
  return state();
}
// ---------- Modelle in der App laden (Hugging Face) ----------
// Groß (über 30 GB), darum: abgebrochene Downloads laufen weiter (.part), Prüfsumme am Ende.
const HF = 'https://huggingface.co/';
export const CATALOG = [
  { id: 'qwen4', name: 'Qwen 4', by: 'Qwen (official)', repo: 'lmstudio-community/Qwen4-35B-A3B-GGUF',
    files: [['Qwen4-35B-A3B-Q4_K_M.gguf', 36078191840, 'f471cd0986419792f35f7f8459f710490375c91eec7960a3a72bbde8fd50b88b']] },
  { id: 'qwen4-uncensored', name: 'Qwen 4 uncensored', by: 'AtomicChat', repo: 'AtomicChat/Qwen4-35B-A3B-Uncensored-GGUF',
    files: [['Qwen4-35B-A3B-Uncensored-AD-Q4_K_M-00001-of-00002.gguf', 24496398624, '0348b2cef11d8364a3c24da4ff85bcedda56e1d2bf32a8c6920f3045b107eb82'],
      ['Qwen4-35B-A3B-Uncensored-AD-Q4_K_M-00002-of-00002.gguf', 14080315584, '4efe6316660dd33f098820555c7f94b5c4d8c895421185b228314be08c8fd651']] },
];
const baseName = (f) => f.replace(/\.gguf$/i, '').replace(/-\d{5}-of-\d{5}$/, '').toLowerCase();
const onDisk = (m) => models().find((x) => baseName(path.basename(x.path)) === baseName(m.files[0][0]));
// Zur Auswahl stehen nur die beiden Qwen-4-Modelle, egal was sonst noch auf dem PC liegt (LM Studio, Ollama …).
const choices = () => CATALOG.map((m) => ({ m, file: onDisk(m) })).filter((x) => x.file);
function engineModel() {
  const list = choices();
  return (list.find((x) => x.file.path === settings.aiEngineModel) ?? list[0])?.file;
}
const mjob = { id: null, done: 0, total: 0, error: null };
async function hashFile(file, hash) {
  for await (const chunk of fs.createReadStream(file, { highWaterMark: 8 << 20 })) { hash.update(chunk); mjob.done += chunk.length; }
}
export function getModel(id) {
  const m = CATALOG.find((x) => x.id === id);
  if (!m) throw Object.assign(new Error('unknown model'), { code: 400 });
  if (onDisk(m) || mjob.id) return state();
  const dir = path.join(KI, 'modelle', m.id), total = m.files.reduce((a, f) => a + f[1], 0);
  fs.mkdirSync(dir, { recursive: true });
  const have = m.files.reduce((a, [name]) => { try { return a + fs.statSync(path.join(dir, `${name}.part`)).size; } catch { return a; } }, 0);
  const free = fs.statfsSync(dir), room = free.bavail * free.bsize;
  if (room < total - have + 1e9) throw Object.assign(new Error('Not enough free disk space for this model'), { code: 400 });
  Object.assign(mjob, { id: m.id, done: 0, total, error: null });
  (async () => {
    for (const [name, size, sha] of m.files) {
      const part = path.join(dir, `${name}.part`), hash = crypto.createHash('sha256');
      let from = 0;
      try { from = fs.statSync(part).size; } catch { /* neu */ }
      if (from > size) { fs.rmSync(part); from = 0; }
      if (from) await hashFile(part, hash); // weiter, wo es aufgehört hat
      if (from < size) {
        const res = await fetch(`${HF}${m.repo}/resolve/main/${name}`, { headers: { Range: `bytes=${from}-` } });
        if (res.status !== 206 && res.status !== 200) throw new Error('download failed');
        if (res.status === 200 && from) { fs.rmSync(part); throw new Error('download failed, please try again'); } // Server kann nicht fortsetzen
        const count = new TransformStream({ transform(chunk, c) { mjob.done += chunk.length; hash.update(chunk); c.enqueue(chunk); } });
        await pipeline(Readable.fromWeb(res.body.pipeThrough(count)), fs.createWriteStream(part, { flags: 'a' }));
      }
      if (hash.digest('hex') !== sha) { fs.rmSync(part, { force: true }); throw new Error('download damaged (checksum)'); }
      fs.renameSync(part, path.join(dir, name));
    }
    found = null;
    if (!settings.aiEngineModel) saveSettings({ aiEngineModel: path.join(dir, m.files[0][0]) });
  })().catch((err) => { mjob.error = err.message; }).finally(() => { mjob.id = null; });
  return state();
}

const run = (cmd, args) => new Promise((ok, bad) => {
  const p = spawn(cmd, args, { windowsHide: true, stdio: 'ignore' });
  p.on('error', bad);
  p.on('exit', (code) => (code === 0 ? ok() : bad(new Error(`${cmd} failed (${code})`))));
});

// ---------- Modelle auf der Platte finden ----------
function ggufs(dir, depth = 0, out = []) {
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory() && depth < 4) ggufs(p, depth + 1, out);
    else if (e.isFile() && /\.gguf$/i.test(e.name) && !/^mmproj/i.test(e.name) && !/-0000[2-9]-of-\d{5}\.gguf$/i.test(e.name)) {
      let size = fs.statSync(p).size;
      const parts = e.name.match(/-00001-of-(\d{5})\.gguf$/i); // geteiltes Modell: llama.cpp lädt die anderen Teile selbst
      if (parts) for (let i = 2; i <= +parts[1]; i++) try { size += fs.statSync(p.replace(/-00001-of-/, `-${String(i).padStart(5, '0')}-of-`)).size; } catch { size = 0; }
      if (size > 300e6) out.push({ name: e.name.replace(/\.gguf$/i, '').replace(/-00001-of-\d{5}$/i, ''), path: p, size, from: depth ? 'LM Studio' : 'Ophan' });
    }
  }
  return out;
}
function ollamaModels() {
  const root = path.join(os.homedir(), '.ollama', 'models'), lib = path.join(root, 'manifests', 'registry.ollama.ai', 'library'), out = [];
  let names = [];
  try { names = fs.readdirSync(lib); } catch { return out; }
  for (const name of names) {
    let tags = [];
    try { tags = fs.readdirSync(path.join(lib, name)); } catch { continue; }
    for (const tag of tags) {
      try {
        const m = JSON.parse(fs.readFileSync(path.join(lib, name, tag), 'utf8'));
        const layer = m.layers.find((l) => l.mediaType === 'application/vnd.ollama.image.model');
        const p = path.join(root, 'blobs', layer.digest.replace(':', '-'));
        if (fs.existsSync(p)) out.push({ name: `${name}:${tag}`, path: p, size: layer.size, from: 'Ollama' });
      } catch { /* kaputtes Manifest überspringen */ }
    }
  }
  return out;
}
let found = null, foundAt = 0;
export function models(fresh = false) {
  if (found && !fresh && Date.now() - foundAt < 60e3) return found;
  fs.mkdirSync(path.join(KI, 'modelle'), { recursive: true });
  found = [...ggufs(path.join(KI, 'modelle')), ...ggufs(path.join(os.homedir(), '.lmstudio', 'models'), 1), ...ollamaModels()]
    .sort((a, b) => a.name.localeCompare(b.name));
  foundAt = Date.now();
  return found;
}

// ---------- Engine starten und stoppen ----------
const IDLE = 10 * 60e3; // nach 10 min ohne Frage wird der Grafikspeicher wieder frei
let proc = null, guard = null, port = 0, loaded = '', starting = null, lastUse = 0, engineError = null;
const freePort = () => new Promise((ok) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });
// Die Engine verteilt das Modell selbst auf Grafikkarte und Arbeitsspeicher (--fit, Standard), auch wenn schon
// anderes auf der Karte liegt. Bei Qwen4-35B-A3B auf 8 GB wandern so die Experten in den Arbeitsspeicher.
// Ohne Nachdenk-Phase antwortet das Modell viel schneller, für Karten-Fragen reicht das.
// Große Stapel (-b/-ub 2048) lesen lange Fragen samt Werkzeugliste gut 1,5-mal so schnell (gemessen mit Qwen4 auf 8 GB).
// MEMO: hier merkt sich die Engine die fertig gelesene Anleitung, siehe prime()
export const engineArgs = (model, p) => ['-m', model.path, '--host', '127.0.0.1', '--port', String(p), '-c', '32768', '-b', '2048', '-ub', '2048', '--jinja', '--no-webui', '--reasoning-budget', '0',
  '-np', '1', '--cache-ram', '1024', '--slot-save-path', MEMO]; // ein Platz statt vier, wenig Arbeitsspeicher für alte Chats
export function stopEngine() {
  if (proc) { proc.kill(); proc = null; }
  if (guard) { guard.kill(); guard = null; }
  loaded = ''; starting = null; primed = '';
}
// Wächter: endet Ophan (auch durch Absturz), beendet er die Engine. Sonst bliebe sie mit vielen GB im Speicher liegen.
function watchdog(childPid) {
  if (process.platform !== 'win32') return null;
  const cmd = `Wait-Process -Id ${process.pid} -ErrorAction SilentlyContinue; Stop-Process -Id ${childPid} -Force -ErrorAction SilentlyContinue`;
  const g = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', cmd], { windowsHide: true, detached: true, stdio: 'ignore' });
  g.unref();
  return g;
}
process.on('exit', stopEngine);
setInterval(() => { if (proc && !starting && Date.now() - lastUse > IDLE) stopEngine(); }, 60e3).unref();

async function ensureEngine() {
  lastUse = Date.now();
  const kind = engineKind();
  if (!installed(kind)) throw Object.assign(new Error('The built-in engine is not installed yet'), { code: 400 });
  const model = engineModel();
  if (!model) throw Object.assign(new Error('Pick a model first'), { code: 400 });
  const want = `${kind}|${model.path}`;
  if (proc && loaded === want) return starting ?? `http://127.0.0.1:${port}/v1`;
  stopEngine();
  engineError = null;
  loaded = want;
  starting = (async () => {
    port = await freePort();
    fs.mkdirSync(MEMO, { recursive: true });
    let log = '';
    const p = spawn(engineExe(kind), engineArgs(model, port), { cwd: engineDir(kind), windowsHide: true });
    proc = p;
    guard = watchdog(p.pid);
    p.stderr.on('data', (d) => { log = (log + d).slice(-4000); });
    p.on('exit', (code) => { if (proc === p) { proc = null; loaded = ''; primed = ''; engineError = code ? lastLine(log) || `engine stopped (${code})` : null; } });
    for (let i = 0; i < 600; i++) { // ein großes Modell braucht ein, zwei Minuten
      if (proc !== p) throw new Error(engineError || 'engine stopped');
      try { if ((await fetch(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(1000) })).ok) return `http://127.0.0.1:${port}/v1`; } catch { /* lädt noch */ }
      await new Promise((r) => setTimeout(r, 500));
    }
    throw new Error('engine did not start in time');
  })();
  try { return await starting; } catch (err) { stopEngine(); engineError = err.message; throw err; } finally { starting = null; }
}
const lastLine = (log) => log.split('\n').map((l) => l.trim()).filter((l) => /error|fail/i.test(l)).at(-1)?.slice(0, 200) ?? '';

// ---------- Anfragen ----------
function target() {
  const p = settings.aiProvider || 'builtin';
  if (p === 'nvidia') {
    if (!settings.nvidiaKey) throw Object.assign(new Error('NVIDIA key missing'), { code: 400 });
    return { url: NVIDIA_URL, key: settings.nvidiaKey, model: settings.aiModel };
  }
  if (p === 'local') {
    const url = (settings.aiLocalUrl || 'http://127.0.0.1:1234/v1').replace(/\/+$/, '');
    if (!/^https?:\/\//.test(url)) throw Object.assign(new Error('invalid address'), { code: 400 });
    return { url, model: settings.aiModel };
  }
  return null; // builtin
}

const listCache = new Map();
async function remoteModels(t) {
  const key = `${t.url}|${!!t.key}`, hit = listCache.get(key);
  if (hit && Date.now() - hit.at < 10 * 60e3) return hit.list;
  const res = await fetch(`${t.url}/models`, { headers: t.key ? { Authorization: `Bearer ${t.key}` } : {}, signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const list = ((await res.json()).data ?? []).map((m) => m.id).filter((id) => !/embed|rerank|guard|safety|clip|parse|vision-only/i.test(id)).sort();
  listCache.set(key, { at: Date.now(), list });
  return list;
}

export async function state() {
  const provider = settings.aiProvider || 'builtin';
  const out = {
    provider, model: settings.aiModel || '', localUrl: settings.aiLocalUrl || 'http://127.0.0.1:1234/v1', hasNvidiaKey: !!settings.nvidiaKey,
    briefing: settings.aiBriefing === '1',
    engine: {
      kind: engineKind(), nvidia: hasNvidia(), installed: { vulkan: installed('vulkan'), cuda: installed('cuda') }, sizes: { vulkan: ENGINES.vulkan.size, cuda: ENGINES.cuda.size },
      download: job.kind ? { kind: job.kind, done: job.done, total: job.total } : null, downloadError: job.error,
      running: !!proc && !starting, starting: !!starting, error: engineError, model: engineModel()?.path || '',
    },
    models: [], error: null,
    catalog: CATALOG.map((m) => ({ id: m.id, name: m.name, by: m.by, gb: Math.round(m.files.reduce((a, f) => a + f[1], 0) / 1e8) / 10, have: !!onDisk(m) })),
    modelDownload: mjob.id ? { id: mjob.id, done: mjob.done, total: mjob.total } : null, modelError: mjob.error,
  };
  try {
    if (provider === 'builtin') out.models = choices().map(({ m, file }) => ({ id: file.path, name: m.name, catalog: m.id, gb: Math.round(file.size / 1e8) / 10 }));
    else out.models = (await remoteModels(target())).map((id) => ({ id, name: id }));
  } catch (err) { out.error = provider === 'local' ? 'Nothing answers at this address. Start LM Studio or Ollama.' : err.message; }
  return out;
}

export function change(patch) {
  const allowed = {};
  for (const k of ['aiProvider', 'aiModel', 'aiLocalUrl', 'nvidiaKey', 'aiEngine', 'aiEngineModel', 'aiBriefing']) if (typeof patch[k] === 'string') allowed[k] = patch[k];
  if (allowed.aiProvider && !['builtin', 'local', 'nvidia'].includes(allowed.aiProvider)) throw Object.assign(new Error('unknown provider'), { code: 400 });
  if (allowed.aiProvider && allowed.aiProvider !== settings.aiProvider && !('aiModel' in allowed)) allowed.aiModel = '';
  if ('aiEngineModel' in allowed && !choices().some((x) => x.file.path === allowed.aiEngineModel)) throw Object.assign(new Error('model not found'), { code: 400 });
  saveSettings(allowed);
  if (('aiEngine' in allowed || 'aiEngineModel' in allowed) && proc) stopEngine();
  return { ok: true };
}

// Was die KI gerade tut, für die Anzeige im Chat: load (Modell laden), learn (Anleitung einmalig lesen), read, write
let live = null;
export const progress = () => live ?? {};
const SILENT = 4 * 60e3; // so lange darf gar nichts kommen, danach Abbruch mit klarer Meldung

// Anfrage mit laufender Rückmeldung (nur eigene Engine). Setzt Text und Werkzeug-Aufrufe aus den Häppchen wieder zusammen.
export function collector() {
  const msg = { role: 'assistant', content: '' }, calls = [];
  let usage = null;
  return {
    add(d) {
      if (d.error) throw new Error(d.error.message || String(d.error));
      if (d.usage) usage = d.usage;
      const x = d.choices?.[0]?.delta;
      if (x?.content) msg.content += x.content;
      for (const c of x?.tool_calls ?? []) {
        const k = calls[c.index ?? 0] ??= { id: '', type: 'function', function: { name: '', arguments: '' } };
        if (c.id) k.id = c.id;
        if (c.function?.name) k.function.name += c.function.name;
        if (c.function?.arguments) k.function.arguments += c.function.arguments;
      }
    },
    get size() { return msg.content.length + calls.reduce((n, c) => n + (c?.function.arguments.length ?? 0), 0); },
    get text() { return msg.content; },
    result() { const list = calls.filter(Boolean); return { choices: [{ message: { ...msg, ...(list.length && { tool_calls: list }) } }], usage }; },
  };
}
async function stream(url, body, signal, phase) {
  const quiet = new AbortController(), got = collector(), stop = signal ? AbortSignal.any([signal, quiet.signal]) : quiet.signal;
  let timer;
  const alive = () => { clearTimeout(timer); timer = setTimeout(() => quiet.abort(), SILENT); };
  try {
    alive();
    const res = await fetch(url, { method: 'POST', signal: stop, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...body, stream: true, return_progress: true, stream_options: { include_usage: true } }) });
    if (!res.ok) { const d = await res.json().catch(() => ({})); throw new Error(d.error?.message || `HTTP ${res.status}`); }
    let rest = '';
    const read = new TextDecoder();
    for await (const chunk of res.body) {
      alive(); lastUse = Date.now();
      const lines = (rest + read.decode(chunk, { stream: true })).split('\n');
      rest = lines.pop();
      for (const line of lines) {
        if (!/^(data|error): *\{/.test(line)) continue;
        const d = JSON.parse(line.slice(line.indexOf('{')));
        got.add(line.startsWith('error') && !d.error ? { error: d } : d);
        const p = d.prompt_progress, todo = p && p.total - (p.cache ?? 0);
        if (got.size) live = { phase: 'write', text: got.text, size: got.size };
        else if (todo > 0) live = { phase, part: Math.min(1, Math.max(0, (p.processed - (p.cache ?? 0)) / todo)) };
      }
    }
    return got.result();
  } catch (err) {
    if (quiet.signal.aborted && !signal?.aborted) throw new Error('The AI has not responded for 4 minutes. Please try again.');
    throw err;
  } finally { clearTimeout(timer); }
}

// Anleitung + Werkzeugliste sind rund 5500 Wortstücke und bei jeder Frage gleich. Die Engine liest sie einmal (gut 30 s),
// danach liegt der gelesene Stand als Datei da (rund 340 MB) und ist in unter einer Sekunde zurück.
// Dafür darf im System-Text NICHTS stehen, was sich ändert (keine Uhrzeit!), sonst liest sie bei jedem Schritt alles neu.
const KEEP_MEMO = 3;
let primed = '', head; // welche Anleitung gerade in der Engine steht, und mit welcher ersten Frage es weiterging
async function prime(base, body, signal) {
  const system = body.messages[0];
  if (system?.role !== 'system') return;
  const key = crypto.createHash('sha256').update(JSON.stringify([loaded, TAG, system.content, body.tools ?? []])).digest('hex').slice(0, 24);
  const first = body.messages[1]?.content, same = primed === key && (head === undefined || head === first);
  head = first;
  if (same) return;
  // Neuer Chat: auf den gemerkten Stand zurück (dieses Modell kann im gelesenen Text nicht beliebig zurückspringen)
  const root = base.replace(/\/v1$/, ''), filename = `${key}.bin`, file = path.join(MEMO, filename);
  const ask = async (where, data) => {
    const r = await fetch(root + where, { method: 'POST', signal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return r.json();
  };
  if (primed === key && !fs.existsSync(file)) return;
  primed = '';
  if (fs.existsSync(file)) {
    try { await ask('/slots/0?action=restore', { filename }); fs.utimesSync(file, new Date(), new Date()); primed = key; return; } catch (err) { if (signal?.aborted) throw err; fs.rmSync(file, { force: true }); }
  }
  try {
    live = { phase: 'learn', part: 0 };
    const mark = '@@FRAGE@@', { prompt } = await ask('/apply-template', { messages: [system, { role: 'user', content: mark }], tools: body.tools?.length ? body.tools : undefined });
    const cut = prompt.lastIndexOf(mark);
    if (cut < 1) return;
    await stream(`${root}/completion`, { prompt: prompt.slice(0, cut), n_predict: 0, cache_prompt: true, id_slot: 0 }, signal, 'learn');
    primed = key;
    if (fs.statfsSync(KI).bavail * fs.statfsSync(KI).bsize > 5e9) await ask('/slots/0?action=save', { filename });
    const old = fs.readdirSync(MEMO).filter((f) => f.endsWith('.bin')).map((f) => [f, fs.statSync(path.join(MEMO, f)).mtimeMs]).sort((a, b) => b[1] - a[1]).slice(KEEP_MEMO);
    for (const [f] of old) fs.rmSync(path.join(MEMO, f), { force: true });
  } catch (err) { if (signal?.aborted) throw err; console.warn('KI-Anleitung merken:', err.message); } // geht auch ohne, nur langsamer
}

// Die Engine macht eins nach dem anderen (ein Platz, spart Speicher und der gelesene Stand bleibt erhalten).
let line = Promise.resolve();
const inLine = (fn) => { const p = line.then(fn); line = p.catch(() => {}); return p; };
// Schon beim Tippen laden, dann ist sie beim Abschicken bereit.
export async function warm(body) {
  if (target() || !Array.isArray(body.messages)) return { ok: false };
  await inLine(async () => { if (proc && primed) return; live = { phase: 'load' }; try { await prime(await ensureEngine(), body); } finally { live = null; } });
  return { ok: true };
}

export async function chat(body, signal) {
  const all = Array.isArray(body.messages) ? body.messages : [];
  if (!all.length) throw Object.assign(new Error('no messages'), { code: 400 });
  const t = target(), started = Date.now();
  if (t && !t.model) {
    const list = await remoteModels(t).catch(() => []);
    t.model = list.find((id) => /qwen/i.test(id)) ?? list[0];
    if (!t.model) throw Object.assign(new Error('Pick a model first'), { code: 400 });
  }
  const tools = body.tools?.length ? body.tools : undefined, rest = { tools, temperature: 0.3, max_tokens: 4000 };
  const remote = async (messages) => {
    const res = await fetch(`${t.url}/chat/completions`, {
      method: 'POST', signal: AbortSignal.any([AbortSignal.timeout(5 * 60e3), ...(signal ? [signal] : [])]),
      headers: { 'Content-Type': 'application/json', ...(t.key && { Authorization: `Bearer ${t.key}` }) },
      body: JSON.stringify({ model: t.model, messages, ...rest }),
    });
    const text = await res.text();
    let d;
    try { d = JSON.parse(text); } catch { throw new Error(`the model answered with something unreadable (HTTP ${res.status})`); }
    if (!res.ok) throw new Error(d.error?.message || d.error || d.detail || `HTTP ${res.status}`);
    return d;
  };
  const own = (messages) => inLine(async () => {
    signal?.throwIfAborted();
    try {
      if (!proc || starting) live = { phase: 'load' };
      const base = await ensureEngine();
      await prime(base, { messages, tools }, signal);
      live = { phase: 'read', part: 0 };
      return await stream(`${base}/chat/completions`, { model: 'ophan', messages, ...rest, id_slot: 0 }, signal, 'read');
    } finally { live = null; }
  });
  const send = t ? remote : own;
  let d;
  try { d = await send(all); } catch (err) {
    // Werkzeug-Aufruf abgeschnitten oder kaputt (z. B. zu viele Koordinaten): einmal mit Hinweis neu fragen statt Fehler zeigen
    if (signal?.aborted || !/tool call|parse|unexpected end|json/i.test(err.message)) throw err;
    d = await send([...all, { role: 'user', content: 'Your last tool call was cut off or was not valid JSON. Call it again, shorter: at most 25 points per line, round coordinates to 2 decimals, short names.' }]);
  }
  lastUse = Date.now();
  const msg = d.choices?.[0]?.message ?? { role: 'assistant', content: '' };
  return { message: { role: 'assistant', content: msg.content ?? '', tool_calls: msg.tool_calls }, model: t?.model ?? 'ophan', ms: Date.now() - started, tokens: d.usage?.completion_tokens };
}
