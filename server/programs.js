import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { ROOT } from './util.js';

export const DIR = process.env.OPHAN_PROGRAMS || path.join(os.homedir(), 'Ophan', 'Programme');
const fail = (message, code = 400) => Object.assign(new Error(message), { code });
const isUrl = (s) => /^https?:\/\//.test(s);
const text = (v, max = 200) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

function copy(template, to, name) {
  const from = path.join(ROOT, 'vorlagen', template);
  fs.mkdirSync(to, { recursive: true });
  for (const f of fs.readdirSync(from)) {
    const body = fs.readFileSync(path.join(from, f), 'utf8');
    fs.writeFileSync(path.join(to, f), name ? body.replaceAll('"NAME"', JSON.stringify(name)) : body);
  }
}

export function prepare() {
  fs.mkdirSync(DIR, { recursive: true });
  const guide = path.join(DIR, 'ADD-ON-GUIDE.md'), text = fs.readFileSync(path.join(ROOT, 'vorlagen', 'add-on-guide.txt'), 'utf8');
  try { if (!fs.existsSync(guide) || fs.readFileSync(guide, 'utf8') !== text) fs.writeFileSync(guide, text); } catch {}
  for (const f of ['CLAUDE.md', 'AGENTS.md']) {
    const file = path.join(DIR, f);
    try { if (!fs.existsSync(file)) fs.writeFileSync(file, 'This folder holds the add-ons of Ophan. Read ADD-ON-GUIDE.md completely before you build or change one, and follow it.\n\n@ADD-ON-GUIDE.md\n'); } catch {}
  }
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
      p.ai = j.madeBy === 'Ophan AI';
      if (text(j.root, 500)) p.root = path.resolve(folder, text(j.root, 500));
      if (Array.isArray(j.hosts)) p.hosts = j.hosts.filter((x) => typeof x === 'string').map((x) => x.toLowerCase());
      p.width = Number(j.width) || undefined; p.height = Number(j.height) || undefined;
    } catch (err) { p.error = `programm.json is broken: ${err.message}`; return p; }
  }
  if (!p.view && !p.script && !p.start) {
    if (fs.existsSync(path.join(p.root, 'index.html'))) p.view = 'index.html';
    if (fs.existsSync(path.join(p.root, 'main.js')) && !p.view) p.script = 'main.js';
    if (!p.view && !p.script) p.error = 'Missing an index.html, main.js or programm.json here';
  }
  if (p.script) {
    try { p.version = Math.round(fs.statSync(path.join(p.root, p.script)).mtimeMs); } catch { p.error = `${p.script} not found`; }
  }
  return p;
}

export function scan() {
  let names = [];
  try { names = fs.readdirSync(DIR, { withFileTypes: true }).filter((d) => d.isDirectory() && !d.name.startsWith('.')).map((d) => d.name); } catch {}
  const used = new Set();
  return names.sort((a, b) => a.localeCompare(b, 'en')).map((n) => {
    const base = slug(n);
    let id = base;
    for (let i = 2; used.has(id); i++) id = `${base}-${i}`;
    used.add(id);
    return read(path.join(DIR, n), id);
  });
}
export const find = (id) => scan().find((p) => p.id === id);
const need = (id) => find(id) ?? (() => { throw fail('Program not found', 404); })();

export const list = (port) => scan().map((p) => ({
  id: p.id, name: p.name, description: p.description, icon: p.icon, error: p.error, width: p.width, height: p.height, ai: !!p.ai,
  script: p.script && !p.error ? `/programme/${p.id}/${p.script}?v=${p.version}` : null,
  view: !p.view || p.error ? null : isUrl(p.view) ? p.view : `http://${p.id}.localhost:${port}/${p.view}`,
  start: !!p.start && !p.error,
}));

function freeFolder(name) {
  const clean = name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ').replace(/[. ]+$/, '').trim().slice(0, 60) || 'Program';
  let dir = path.join(DIR, clean);
  for (let i = 2; fs.existsSync(dir); i++) dir = path.join(DIR, `${clean} ${i}`);
  return dir;
}

export function register(file) {
  const name = path.basename(file, path.extname(file)), dir = freeFolder(name);
  const web = /\.html?$/i.test(file);
  const info = web ? { name, icon: 'app-window', view: encodeURIComponent(path.basename(file)), root: path.dirname(file) } : { name, icon: 'play', start: file };
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'programm.json'), JSON.stringify(info, null, 2));
  return dir;
}

export async function action(name, body, hooks) {
  const open = async (target) => {
    if (!hooks.open) throw fail('This only works in the app, not in the browser');
    const problem = await hooks.open(target);
    if (problem) throw fail(problem);
  };
  if (name === 'start') {
    const p = need(body.id);
    if (!p.start) throw fail('Nothing to start here');
    const target = isUrl(p.start) ? p.start : path.resolve(p.root, p.start);
    if (!isUrl(target) && !fs.existsSync(target)) throw fail(`Not found: ${target}`);
    await open(target);
  } else if (name === 'folder') {
    fs.mkdirSync(DIR, { recursive: true });
    await open(body.id ? need(body.id).folder : DIR);
  } else if (name === 'add') {
    if (!hooks.pick) throw fail('This only works in the app, not in the browser');
    const file = await hooks.pick();
    if (file) register(file);
    return { ok: !!file };
  } else if (name === 'new') {
    const label = text(body.name, 60);
    if (!label) throw fail('Name missing');
    copy('neu', freeFolder(label), label);
  } else if (name === 'fetch') {
    return fetchFor(body.id, body.url, body);
  } else if (name === 'files') {
    const { folder } = need(body.id);
    return { list: fs.readdirSync(folder, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).slice(0, 1000).map((f) => path.relative(folder, path.join(f.parentPath, f.name)).replaceAll(path.sep, '/')) };
  } else if (name === 'read') {
    try { return { text: fs.readFileSync(inside(body.id, body.file), 'utf8') }; } catch (err) { if (err.code === 'ENOENT') throw fail('file not found', 404); throw err; }
  } else if (name === 'write') {
    const file = inside(body.id, body.file);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, String(body.text ?? ''));
  } else throw fail('unknown', 404);
  return { ok: true };
}

const LOCAL = new net.BlockList();
for (const [ip, bits] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.168.0.0', 16]]) LOCAL.addSubnet(ip, bits, 'ipv4');
for (const [ip, bits] of [['::', 127], ['fc00::', 7], ['fe80::', 10]]) LOCAL.addSubnet(ip, bits, 'ipv6');
export function isLocal(hostname) {
  const name = hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase(), v = net.isIP(name);
  if (v) return LOCAL.check(name, v === 6 ? 'ipv6' : 'ipv4');
  return !name.includes('.') || /\.(localhost|local|lan|home|internal|box)\.?$/.test(name);
}

const MAX_FETCH = 30_000_000;
export async function fetchFor(id, address, { method = 'GET', headers = {}, body } = {}) {
  const p = need(id), verb = String(method).toUpperCase();
  let url;
  try { url = new URL(address); } catch { throw fail('Invalid address'); }
  let send = { method: verb, headers: { 'User-Agent': 'Ophan/0.9', ...headers }, body: ['GET', 'HEAD'].includes(verb) ? undefined : body ?? undefined };
  for (let hop = 0; hop < 6; hop++) {
    if (!/^https?:$/.test(url.protocol)) throw fail('Invalid address');
    if (isLocal(url.hostname) && !p.hosts.includes(url.hostname)) throw fail(`${url.hostname} is in your own network, list it under "hosts" in programm.json first`);
    const res = await fetch(url, { ...send, redirect: 'manual', signal: AbortSignal.timeout(60_000) });
    const next = res.status >= 300 && res.status < 400 && res.headers.get('location');
    if (next) {
      const to = new URL(next, url);
      const keep = to.origin === url.origin ? send.headers : { 'User-Agent': 'Ophan/0.9' };
      send = [307, 308].includes(res.status) && to.origin === url.origin ? { ...send, headers: keep } : { method: verb === 'HEAD' ? 'HEAD' : 'GET', headers: keep };
      url = to;
      continue;
    }
    if (!res.ok) throw fail(`${url.hostname}: HTTP ${res.status}`, 502);
    if (Number(res.headers.get('content-length')) > MAX_FETCH) throw fail('Answer is too large', 413);
    const data = Buffer.from(await res.arrayBuffer());
    if (data.length > MAX_FETCH) throw fail('Answer is too large', 413);
    return { type: res.headers.get('content-type') ?? '', data: data.toString('base64') };
  }
  throw fail('Too many redirects', 502);
}

function inside(id, file) {
  const { folder } = need(id), full = path.resolve(folder, text(file, 200));
  if (!text(file) || !full.startsWith(folder + path.sep)) throw fail('file must be inside the add-on folder');
  return full;
}

const HOST = /^[a-z0-9.-]+\.[a-z]{2,}$/;
export function writeMod(body) {
  const name = text(body.name, 60), code = typeof body.code === 'string' ? body.code : '';
  if (!name || !code.trim()) throw fail('name and code are needed');
  if (code.length > 60_000) throw fail('code is too long');
  const mine = scan().find((p) => p.ai && p.name.toLowerCase() === name.toLowerCase());
  const dir = mine?.folder ?? freeFolder(name);
  const hosts = (Array.isArray(body.hosts) ? body.hosts : mine?.hosts ?? []).map((x) => String(x).toLowerCase().replace(/^https?:\/\//, '').split('/')[0]).filter((x) => HOST.test(x)).slice(0, 10);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'programm.json'), JSON.stringify({ name, description: text(body.description, 200), icon: text(body.icon, 40) || 'sparkles', script: 'main.js', hosts, madeBy: 'Ophan AI' }, null, 2));
  fs.writeFileSync(path.join(dir, 'main.js'), code);
  return { id: scan().find((p) => p.folder === dir)?.id, folder: dir };
}
export function readMod(name) {
  const p = scan().find((x) => x.name.toLowerCase() === text(name, 60).toLowerCase() || x.id === name);
  if (!p) throw fail('mod not found', 404);
  let code = '';
  try { code = fs.readFileSync(path.join(p.root, p.script || 'main.js'), 'utf8').slice(0, 30_000); } catch {}
  return { name: p.name, description: p.description, made_by_ai: !!p.ai, hosts: p.hosts, code };
}
