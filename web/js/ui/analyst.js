// KI-ANALYST: vierter Reiter links. Man fragt die Karte in normaler Sprache („Was fliegt gerade über Berlin?“),
// die KI benutzt dafür Werkzeuge (Karte bewegen, Objekte suchen, Ebenen schalten, Wachen anlegen …).
// Das Modell läuft über den Server (server/ai.js): eingebaute Engine, LM Studio/Ollama oder NVIDIA-Cloud.
// Wachen (server/watch.js) werden jede Minute geprüft, Treffer kommen in die Glocke.
import { flyTo } from '../control.js';
import { getView } from '../globe.js';
import { icon } from '../icons.js';
import { layers } from '../layers/index.js';
import { focus, select, selection } from '../selection.js';
import { api, fmt, h, post } from '../util.js';
import { lang, t } from '../i18n.js';
import { findObjects } from './search.js';
import { describe, refreshAlerts } from './alerts.js';
import { paintLayers } from './sidebar.js';

const $ = (id) => document.getElementById(id);
const MAX_STEPS = 8;
let state = null, history = [], busy = null, poll = null;

// ---------- Werkzeuge für das Modell ----------
const pos = (it) => [it.lat2 ?? it.lat, it.lon2 ?? it.lon];
const layerById = (id) => layers.find((l) => l.id === id);
const brief = (layer, it) => {
  const [lat, lon] = pos(it), out = { layer: layer.id, id: it.id, name: layer.resultName?.(it) ?? layer.label(it) ?? String(it.id) };
  if (lat != null) Object.assign(out, { lat: +lat.toFixed(3), lon: +lon.toFixed(3) });
  if (layer.id === 'flights') Object.assign(out, { type: it.desc || it.type || undefined, alt_m: it.ground ? 0 : Math.round(it.alt), speed_kmh: Math.round(it.gs * 3.6), squawk: it.sq || undefined });
  if (layer.id === 'ships') Object.assign(out, { speed_kn: it.sog, type_code: it.type });
  if (layer.id === 'cameras') Object.assign(out, { place: it.place });
  return out;
};

const TOOLS = [
  ['view_summary', 'What is on screen right now: map center, visible radius, and per layer how many objects are visible with a few examples.', {}],
  ['find_place', 'Look up a place (city, airport, region, country) and get its coordinates.', { query: { type: 'string' } }, ['query']],
  ['fly_to', 'Move the map camera. Give either a place name or lat/lon. height_km is the camera height (city ~30, country ~1500).', { place: { type: 'string' }, lat: { type: 'number' }, lon: { type: 'number' }, height_km: { type: 'number' } }],
  ['search_objects', 'Search loaded objects (flights by callsign/registration, ships by name, trains, satellites, cameras).', { query: { type: 'string' } }, ['query']],
  ['select_object', 'Open the info panel of one object and move the camera to it.', { layer: { type: 'string', enum: layers.map((l) => l.id) }, id: { type: 'string' } }, ['layer', 'id']],
  ['get_selection', 'Details of the object the user has selected right now.', {}],
  ['set_layer', 'Show or hide a whole layer.', { layer: { type: 'string', enum: layers.map((l) => l.id) }, on: { type: 'boolean' } }, ['layer', 'on']],
  ['list_alerts', 'Current alerts under the bell: emergency squawks, strong earthquakes, disasters, and hits of the user\'s watches.', {}],
  ['add_watch', 'Create a watch that is checked every minute; hits appear under the bell. aircraft needs lat/lon (use find_place first). quake/disaster can be worldwide or limited by lat/lon/radius_km.', {
    type: { type: 'string', enum: ['aircraft', 'quake', 'disaster'] }, title: { type: 'string', description: 'short name shown to the user' }, place: { type: 'string', description: 'name of the place, always set it when lat/lon are given' },
    lat: { type: 'number' }, lon: { type: 'number' }, radius_km: { type: 'number' },
    callsign_prefix: { type: 'string', description: 'e.g. DLH for Lufthansa' }, aircraft_type: { type: 'string', description: 'type code or text, e.g. A388 or helicopter' },
    min_altitude_m: { type: 'number' }, max_altitude_m: { type: 'number' }, squawk: { type: 'string' }, circling: { type: 'boolean', description: 'only aircraft flying circles' },
    min_magnitude: { type: 'number' }, disaster_kinds: { type: 'array', items: { type: 'string', enum: ['storm', 'flood', 'volcano', 'wildfire'] } }, min_level: { type: 'string', enum: ['orange', 'red'] },
  }, ['type', 'title']],
  ['list_watches', 'List the user\'s watches.', {}],
  ['remove_watch', 'Delete a watch by id.', { id: { type: 'string' } }, ['id']],
].map(([name, description, properties, required = []]) => ({ type: 'function', function: { name, description, parameters: { type: 'object', properties, required } } }));

async function findPlace(query) {
  const list = await api(`/api/places?lang=${lang}&q=${encodeURIComponent(query)}`);
  return list.slice(0, 3).map((p) => ({ name: p.name, info: p.info, lat: +p.lat.toFixed(4), lon: +p.lon.toFixed(4) }));
}

const RUN = {
  view_summary() {
    const v = getView(), out = { center: { lat: +v.lat.toFixed(3), lon: +v.lon.toFixed(3) }, visible_radius_km: Number.isFinite(v.radius) ? Math.round(v.radius / 1000) : 'whole globe', layers: {} };
    for (const l of layers) {
      if (!l.on) { out.layers[l.id] = 'hidden'; continue; }
      const seen = [];
      for (const it of l.items.values()) { const [lat, lon] = pos(it); if (lat != null && v.has(lat, lon)) seen.push(it); }
      out.layers[l.id] = { visible: seen.length, loaded: l.count, examples: seen.slice(0, 8).map((it) => brief(l, it)) };
    }
    return out;
  },
  find_place: ({ query }) => findPlace(query),
  async fly_to({ place, lat, lon, height_km }) {
    if (place && (lat == null || lon == null)) {
      const [p] = await findPlace(place);
      if (!p) return { error: 'place not found' };
      ({ lat, lon } = p);
    }
    if (lat == null || lon == null) return { error: 'give place or lat/lon' };
    flyTo(lat, lon, Math.min(20_000, Math.max(0.5, height_km ?? 40)) * 1000);
    return { ok: true, lat, lon };
  },
  search_objects: ({ query }) => findObjects(String(query), 10).map(([l, it]) => brief(l, it)),
  async select_object({ layer, id }) {
    const l = layerById(layer), it = l?.items.get(id) ?? l?.items.get(Number(id));
    if (!it) return { error: 'object not loaded (maybe out of view)' };
    if (!l.on) { l.setOn(true); paintLayers(); }
    await select(l, it); focus();
    return { ok: true };
  },
  get_selection() {
    const { layer, it } = selection;
    if (!layer) return { selected: null };
    const d = layer.details(it), rows = Object.fromEntries([...(d.head ?? []), ...(d.rows ?? [])].filter((r) => r && r[1] != null && r[1] !== '').map(([k, v]) => [k, String(v)]));
    return { ...brief(layer, it), title: d.title, subtitle: d.subtitle, details: rows };
  },
  set_layer({ layer, on }) {
    const l = layerById(layer);
    if (!l) return { error: 'unknown layer' };
    l.setOn(!!on); paintLayers();
    return { ok: true };
  },
  async list_alerts() {
    const { list } = await api('/api/alerts');
    return list.slice(0, 25).map((a) => ({ kind: a.kind, level: a.level, ...describe(a), lat: +a.lat.toFixed(2), lon: +a.lon.toFixed(2), minutes_ago: Math.round((Date.now() - a.t) / 60e3) }));
  },
  add_watch: async (args) => { const r = await post('/api/watches', args); paintWatches(); refreshAlerts(); return r; },
  list_watches: async () => (await api('/api/watches')).list,
  remove_watch: async ({ id }) => { const r = await post('/api/watches/remove', { id }); paintWatches(); refreshAlerts(); return r; },
};

const system = () => `You are the analyst inside Ophan, a live 3D globe that shows flights, ships, trains, satellites, public webcams and alerts (emergency squawks, earthquakes, disasters).
Use the tools to look at real data before answering, never invent objects or numbers. Move the map when it helps the user see what you talk about.
Be brief and plain: a few short sentences or a short list, no tables, no markdown headings. Answer in ${lang === 'de' ? 'German' : 'English'}.
For "tell me when / watch / alert me" requests create a watch (find_place first for coordinates) and say in one sentence what it checks.
You help with situational awareness of public events. Do not help to follow or identify private individuals.
Now: ${new Date().toISOString().slice(0, 16)} UTC.`;

// ---------- Ablauf einer Frage ----------
const clean = (s) => (s || '').replace(/<think>[\s\S]*?<\/think>/g, '').replace(/^[\s\S]*<\/think>/, '').trim();

async function ask(text) {
  if (busy || !text.trim()) return;
  history.push({ role: 'user', content: text.trim() });
  addBubble('user', text.trim());
  const ctl = new AbortController(), status = addBubble('status', '');
  busy = ctl; paintInput();
  const step = (s) => { status.textContent = s; scroll(); };
  try {
    if (state?.provider === 'builtin' && !state.engine.running) step(t('Starting the built-in engine…'));
    else step(t('Thinking…'));
    for (let i = 0; i < MAX_STEPS; i++) {
      const { message } = await post('/api/ai/chat', { messages: [{ role: 'system', content: system() }, ...history], tools: TOOLS }, ctl.signal);
      history.push(message);
      if (!message.tool_calls?.length) { status.remove(); addBubble('ai', clean(message.content) || t('(no answer)')); break; }
      for (const call of message.tool_calls) {
        const name = call.function?.name;
        let args = {}, result;
        try { args = JSON.parse(call.function.arguments || '{}'); } catch { /* leer lassen */ }
        step(t(TOOL_TEXT[name] ?? 'Working…'));
        try { result = RUN[name] ? await RUN[name](args) : { error: 'unknown tool' }; } catch (err) { result = { error: err.message }; }
        history.push({ role: 'tool', tool_call_id: call.id, content: JSON.stringify(result).slice(0, 6000) });
      }
      if (i === MAX_STEPS - 1) { status.remove(); addBubble('ai', t('I stopped after too many steps.')); }
    }
  } catch (err) {
    status.remove();
    if (err.name !== 'AbortError') addBubble('error', t(err.message));
    history = history.filter((m) => m.role !== 'tool' || history.some((x) => x.tool_calls?.some((c) => c.id === m.tool_call_id)));
  } finally {
    busy = null; paintInput(); refresh();
  }
}
const TOOL_TEXT = {
  view_summary: 'Looking at the map…', find_place: 'Looking up the place…', fly_to: 'Moving the map…', search_objects: 'Searching…', select_object: 'Opening…',
  get_selection: 'Reading the selection…', set_layer: 'Switching layers…', list_alerts: 'Checking alerts…', add_watch: 'Creating the watch…', list_watches: 'Checking watches…', remove_watch: 'Removing the watch…',
};

// ---------- Oberfläche ----------
let log, input, sendBtn, watchBox, setBox;
const scroll = () => { log.scrollTop = log.scrollHeight; };
// **fett** wird fett, Überschriften-Rauten fallen weg. Kein HTML aus der Antwort, nur Text.
const rich = (text) => text.replace(/^#{1,6}\s+/gm, '').split(/\*\*(.+?)\*\*/g).map((part, i) => (i % 2 ? h('strong', {}, part) : part));
function addBubble(kind, text) {
  const el = h('div', { class: `msg msg-${kind}` }, ...(kind === 'ai' ? rich(text) : [text]));
  log.querySelector('.ai-hello')?.remove();
  log.append(el); scroll();
  return el;
}
function paintInput() {
  sendBtn.replaceChildren(icon(busy ? 'square' : 'send-horizontal', 16));
  sendBtn.title = busy ? t('Stop') : t('Send');
  input.disabled = !!busy;
}

async function paintWatches() {
  let list = [];
  try { ({ list } = await api('/api/watches')); } catch { /* Server startet noch */ }
  watchBox.replaceChildren(h('div', { class: 'ai-sub' }, icon('eye', 14), t('Watches')),
    ...(list.length ? list.map((w) => h('div', { class: 'watch' },
      h('div', { class: 'watch-text' }, h('strong', {}, w.title), h('div', { class: 'muted' }, watchLine(w))),
      h('button', { class: 'icon-btn', type: 'button', title: t('Delete watch'), 'aria-label': t('Delete watch'), onclick: async () => { await post('/api/watches/remove', { id: w.id }); paintWatches(); refreshAlerts(); } }, icon('trash-2', 14))))
      : [h('div', { class: 'muted watch-empty' }, t('None yet. Ask for one, e.g. "Tell me when a helicopter circles over Frankfurt."'))]));
}
function watchLine(w) {
  const where = w.area ? t('{km} km around {place}', { km: fmt(w.area.km), place: w.place || `${fmt(w.area.lat, 2)}, ${fmt(w.area.lon, 2)}` }) : t('worldwide');
  if (w.type === 'aircraft') return [t('Aircraft'), w.callsign, w.aircraftType, w.circling && t('circling'), w.maxAlt != null && t('below {m} m', { m: fmt(w.maxAlt) }), where].filter(Boolean).join(' · ');
  if (w.type === 'quake') return [t('Earthquakes from M {mag}', { mag: fmt(w.minMag, 1) }), where].join(' · ');
  return [t(w.minLevel === 'red' ? 'Red disasters' : 'Disasters'), where].join(' · ');
}

const PROVIDERS = [['builtin', 'Built-in'], ['local', 'LM Studio / Ollama'], ['nvidia', 'NVIDIA cloud']];
function paintSettings() {
  if (!state) return;
  const s = state, e = s.engine, rows = [];
  const save = async (patch) => { try { await post('/api/ai/settings', patch); } catch (err) { alertLine(err.message); } await refresh(); };
  rows.push(h('div', { class: 'chips' }, ...PROVIDERS.map(([id, name]) => h('button', { class: 'chip', type: 'button', 'aria-pressed': String(s.provider === id), onclick: () => s.provider !== id && save({ aiProvider: id }) }, t(name)))));
  if (s.provider === 'builtin') {
    const kind = e.kind;
    rows.push(h('p', { class: 'muted' }, t('Runs inside Ophan with llama.cpp, the engine Ollama and LM Studio are built on. Nothing leaves your PC.')));
    if (!e.installed[kind]) {
      const dl = e.download;
      rows.push(dl ? h('div', { class: 'ai-progress' }, h('div', { style: `width:${Math.round((dl.done / dl.total) * 100)}%` }), h('span', {}, t('Downloading engine… {p} %', { p: Math.min(99, Math.round((dl.done / dl.total) * 100)) })))
        : h('button', { class: 'btn primary wide', type: 'button', onclick: () => post('/api/ai/install', { kind }).then(refresh) }, icon('download', 14),
          t('Download engine ({mb} MB)', { mb: e.sizes[kind] })));
      if (e.downloadError) rows.push(h('div', { class: 'error' }, t(e.downloadError)));
    }
    rows.push(h('label', { class: 'ai-label' }, t('Model')), modelSelect(s.models.map((m) => [m.id, `${m.name} · ${fmt(m.gb, 1)} GB`]), e.model, (v) => save({ aiEngineModel: v }),
      s.models.length ? null : t('No model found. Put a .gguf file into the folder ki/modelle or download one in LM Studio.')));
    rows.push(h('div', { class: 'ai-engine muted' }, icon('cpu', 14), e.running ? t('Engine running ({kind})', { kind: kind.toUpperCase() }) : e.starting ? t('Engine starting…') : t('Engine starts with your first question ({kind})', { kind: kind.toUpperCase() }),
      e.running && h('button', { class: 'chip', type: 'button', onclick: () => post('/api/ai/stop').then(refresh) }, t('Stop'))));
    if (e.error) rows.push(h('div', { class: 'error' }, e.error));
  }
  if (s.provider === 'local') {
    const url = h('input', { class: 'field', value: s.localUrl, 'aria-label': t('Server address'), onchange: () => save({ aiLocalUrl: url.value }) });
    rows.push(h('label', { class: 'ai-label' }, t('Server address')), h('div', { class: 'key-form' }, url),
      h('div', { class: 'chips' }, h('button', { class: 'chip', type: 'button', onclick: () => save({ aiLocalUrl: 'http://127.0.0.1:1234/v1' }) }, 'LM Studio'),
        h('button', { class: 'chip', type: 'button', onclick: () => save({ aiLocalUrl: 'http://127.0.0.1:11434/v1' }) }, 'Ollama')));
  }
  if (s.provider === 'nvidia') {
    const key = h('input', { type: 'password', class: 'field', placeholder: s.hasNvidiaKey ? t('Key is saved') : 'nvapi-…', autocomplete: 'off', 'aria-label': t('NVIDIA key') });
    rows.push(h('p', { class: 'muted' }, t('Free key: sign in at build.nvidia.com, open a model and click "Get API Key". Your questions and the map data the AI looks at are sent to NVIDIA.')),
      h('form', { class: 'key-form', onsubmit: (ev) => { ev.preventDefault(); if (key.value.trim()) save({ nvidiaKey: key.value }); } }, key,
        h('button', { class: 'btn primary', type: 'submit' }, t('Save')), s.hasNvidiaKey && h('button', { class: 'btn', type: 'button', onclick: () => save({ nvidiaKey: '' }) }, t('Remove'))));
  }
  if (s.provider !== 'builtin' && (s.provider === 'local' || s.hasNvidiaKey)) {
    const opts = s.models.map((m) => [m.id, m.name]);
    rows.push(h('label', { class: 'ai-label' }, t('Model')), modelSelect(opts, s.model, (v) => save({ aiModel: v }), s.error && t(s.error)));
  }
  rows.push(h('label', { class: 'ai-toggle' }, h('input', { type: 'checkbox', checked: s.briefing, onchange: (ev) => save({ aiBriefing: ev.target.checked ? '1' : '' }) }),
    h('span', {}, t('Short briefing when Ophan starts'))));
  setBox.replaceChildren(...rows);
}
function modelSelect(options, value, onchange, hint) {
  if (!options.length) return h('div', { class: hint ? 'error' : 'muted' }, hint || t('No models'));
  const sel = h('select', { class: 'field', 'aria-label': t('Model'), onchange: () => onchange(sel.value) },
    ...(options.some(([id]) => id === value) ? [] : [h('option', { value: '' }, t('Pick a model'))]),
    ...options.map(([id, name]) => h('option', { value: id, selected: id === value }, name)));
  return sel;
}
const alertLine = (msg) => { setBox.prepend(h('div', { class: 'error' }, t(msg))); };

async function refresh() {
  try { state = await api('/api/ai'); } catch { return; }
  if (!setBox.hidden) paintSettings();
  const e = state.engine, waiting = e.download || e.starting;
  if (waiting && !poll) poll = setInterval(refresh, 1000);
  if (!waiting && poll) { clearInterval(poll); poll = null; }
  const ready = state.provider === 'builtin' ? e.installed[e.kind] && e.model : state.provider === 'nvidia' ? state.hasNvidiaKey : true;
  $('ai-setup-hint').hidden = !!ready;
}

export function initAnalyst() {
  const panel = $('panel-analyst');
  log = h('div', { class: 'ai-log', 'aria-live': 'polite' },
    h('div', { class: 'ai-hello muted' }, h('p', {}, t('Ask the map, for example:')),
      ...['What is flying over Berlin right now?', 'Show me the strongest earthquake today.', 'Tell me when a helicopter circles over Frankfurt.'].map((q) =>
        h('button', { class: 'chip ai-example', type: 'button', onclick: () => ask(t(q)) }, t(q)))));
  input = h('textarea', { class: 'field ai-input', rows: 2, placeholder: t('Ask the map…'), 'aria-label': t('Question'),
    onkeydown: (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); const v = input.value; input.value = ''; ask(v); } } });
  sendBtn = h('button', { class: 'icon-btn ai-send', type: 'button', onclick: () => { if (busy) busy.abort(); else { const v = input.value; input.value = ''; ask(v); } } });
  watchBox = h('div', { class: 'ai-watches' });
  setBox = h('div', { class: 'ai-settings', hidden: true });
  const gear = h('button', { class: 'icon-btn', type: 'button', title: t('AI settings'), 'aria-label': t('AI settings'), 'aria-expanded': 'false',
    onclick: () => { setBox.hidden = !setBox.hidden; gear.setAttribute('aria-expanded', String(!setBox.hidden)); paintSettings(); } }, icon('settings', 16));
  const hint = h('button', { id: 'ai-setup-hint', class: 'btn wide', type: 'button', hidden: true, onclick: () => { setBox.hidden = false; paintSettings(); } }, icon('sparkles', 14), t('Set up the AI first'));
  panel.append(h('div', { class: 'ai-head' }, icon('sparkles', 16), h('strong', {}, t('Analyst')), gear), setBox, hint, log,
    h('div', { class: 'ai-ask' }, input, sendBtn), watchBox);
  paintInput();
  paintWatches();
  refresh().then(() => { // Lagebild nur, wenn eingeschaltet (Standard: aus)
    if (state?.briefing) setTimeout(() => ask(t('Give me a short briefing: the most important alerts right now, in three sentences.')), 15_000);
  });
  setInterval(() => { if (!panel.hidden) paintWatches(); }, 60_000);
}
