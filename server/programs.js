// EIGENE PROGRAMME: jeder Unterordner von Programme ist ein Programm.
// Was in programm.json stehen darf, erklärt PROGRAMME.md.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { get, ROOT } from './util.js';

export const DIR = process.env.OPHAN_PROGRAMS || path.join(os.homedir(), 'Ophan', 'Programme');
// Früher hieß die App Orbis: alte Programme einmalig mitnehmen
if (!process.env.OPHAN_PROGRAMS) {
  const old = path.join(os.homedir(), 'Orbis', 'Programme');
  try { if (fs.existsSync(old) && !fs.existsSync(DIR)) { fs.mkdirSync(path.dirname(DIR), { recursive: true }); fs.renameSync(old, DIR); } } catch { /* dann eben leer starten */ }
}
const fail = (message, code = 400) => Object.assign(new Error(message), { code });
const isUrl = (s) => /^https?:\/\//.test(s);
const text = (v, max = 200) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

// Von Hand kopiert, weil die Vorlagen in der fertigen EXE in einem Archiv liegen.
function copy(template, to, name) {
  const from = path.join(ROOT, 'vorlagen', template);
  fs.mkdirSync(to, { recursive: true });
  for (const f of fs.readdirSync(from)) {
    const body = fs.readFileSync(path.join(from, f), 'utf8');
    fs.writeFileSync(path.join(to, f), name ? body.replaceAll('"NAME"', JSON.stringify(name)) : body);
  }
}

export function prepare() { // erster Start: Ordner mit einem Beispiel anlegen
  if (!fs.existsSync(DIR)) copy('erdbeben', path.join(DIR, 'Erdbeben'));
}

const slug = (s) => s.toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
  .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'programm';

function read(folder, id) {
  const p = { id, folder, name: path.basename(folder), description: '', icon: 'puzzle', view: '', script: '', start: '', hosts: [], root: folder, error: null };
  const file = path.join(folder, 'programm.json');
  if (fs.existsSync(file)) {
    try {
      const j = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
      for (const k of ['name', 'description', 'icon', 'view', 'script', 'start']) p[k] = text(j[k], 500) || p[k];
      if (text(j.root, 500)) p.root = path.resolve(folder, text(j.root, 500));
      if (Array.isArray(j.hosts)) p.hosts = j.hosts.filter((x) => typeof x === 'string').map((x) => x.toLowerCase());
      p.width = Number(j.width) || undefined; p.height = Number(j.height) || undefined;
    } catch (err) { p.error = `programm.json ist kaputt: ${err.message}`; return p; }
  }
  // Ohne Angaben: was da ist, wird erkannt.
  if (!p.view && !p.script && !p.start) {
    if (fs.existsSync(path.join(p.root, 'index.html'))) p.view = 'index.html';
    if (fs.existsSync(path.join(p.root, 'main.js')) && !p.view) p.script = 'main.js';
    if (!p.view && !p.script) p.error = 'Hier fehlt eine index.html, main.js oder programm.json';
  }
  if (p.script) {
    try { p.version = Math.round(fs.statSync(path.join(p.root, p.script)).mtimeMs); } catch { p.error = `${p.script} nicht gefunden`; }
  }
  return p;
}

export function scan() {
  let names = [];
  try { names = fs.readdirSync(DIR, { withFileTypes: true }).filter((d) => d.isDirectory() && !d.name.startsWith('.')).map((d) => d.name); } catch { /* Ordner gibt es nicht */ }
  const used = new Set();
  return names.sort((a, b) => a.localeCompare(b, 'de')).map((n) => {
    const base = slug(n);
    let id = base;
    for (let i = 2; used.has(id); i++) id = `${base}-${i}`;
    used.add(id);
    return read(path.join(DIR, n), id);
  });
}
export const find = (id) => scan().find((p) => p.id === id);
const need = (id) => find(id) ?? (() => { throw fail('Programm nicht gefunden', 404); })();

export const list = (port) => scan().map((p) => ({
  id: p.id, name: p.name, description: p.description, icon: p.icon, error: p.error, width: p.width, height: p.height,
  script: p.script && !p.error ? `/programme/${p.id}/${p.script}?v=${p.version}` : null,
  // Jedes Programm bekommt eine eigene Adresse und damit auch einen eigenen Speicher.
  view: !p.view || p.error ? null : isUrl(p.view) ? p.view : `http://${p.id}.localhost:${port}/${p.view}`,
  start: !!p.start && !p.error,
}));

function freeFolder(name) {
  const clean = name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ').replace(/[. ]+$/, '').trim().slice(0, 60) || 'Programm';
  let dir = path.join(DIR, clean);
  for (let i = 2; fs.existsSync(dir); i++) dir = path.join(DIR, `${clean} ${i}`);
  return dir;
}

// Vorhandenes Programm eintragen. Es bleibt, wo es ist, gemerkt wird nur der Weg dorthin.
export function register(file) {
  const name = path.basename(file, path.extname(file)), dir = freeFolder(name);
  const web = /\.html?$/i.test(file);
  const info = web ? { name, icon: 'app-window', view: path.basename(file), root: path.dirname(file) } : { name, icon: 'play', start: file };
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'programm.json'), JSON.stringify(info, null, 2));
  return dir;
}

// hooks kommen aus electron.js: open(ziel) öffnet Ordner, Programme und Webseiten, pick() fragt nach einer Datei.
export async function action(name, body, hooks) {
  const open = async (target) => {
    if (!hooks.open) throw fail('Das geht nur in der App, nicht im Browser');
    const problem = await hooks.open(target);
    if (problem) throw fail(problem);
  };
  if (name === 'start') {
    const p = need(body.id);
    if (!p.start) throw fail('Hier gibt es nichts zu starten');
    const target = isUrl(p.start) ? p.start : path.resolve(p.root, p.start);
    if (!isUrl(target) && !fs.existsSync(target)) throw fail(`Nicht gefunden: ${target}`);
    await open(target);
  } else if (name === 'folder') {
    fs.mkdirSync(DIR, { recursive: true });
    await open(body.id ? need(body.id).folder : DIR);
  } else if (name === 'add') {
    if (!hooks.pick) throw fail('Das geht nur in der App, nicht im Browser');
    const file = await hooks.pick();
    if (file) register(file);
    return { ok: !!file };
  } else if (name === 'new') {
    const label = text(body.name, 60);
    if (!label) throw fail('Name fehlt');
    copy('neu', freeFolder(label), label);
  } else throw fail('unbekannt', 404);
  return { ok: true };
}

// Internet-Abruf für Skripte. Erlaubt sind nur Adressen, die in programm.json unter hosts stehen.
export async function fetchFor(id, address) {
  const p = need(id);
  let url;
  try { url = new URL(address); } catch { throw fail('Adresse ist ungültig'); }
  if (!/^https?:$/.test(url.protocol) || !p.hosts.includes(url.hostname)) throw fail(`${url.hostname || address} steht nicht unter "hosts" in programm.json`);
  return { text: await get(url.href, { type: 'text' }) };
}
