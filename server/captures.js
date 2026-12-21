import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';

export const DIR = process.env.OPHAN_CAPTURES || path.join(os.homedir(), 'Ophan', 'Aufnahmen');
const MAX = 600 * 1024 * 1024, TYPES = ['png', 'webm'];
const fail = (message, code = 400) => Object.assign(new Error(message), { code });

export function cleanName(s) {
  const n = String(s ?? '').replace(/[\u0000-\u001f<>:"/\\|?*]+/g, ' ').replace(/\s+/g, ' ').replace(/^[\s.]+|[\s.]+$/g, '').slice(0, 90).trim();
  return !n || /^(con|prn|aux|nul|com\d|lpt\d)$/i.test(n) ? 'Camera' : n;
}

export async function save(req, url) {
  if (req.headers.origin !== `http://${req.headers.host}`) throw fail('not allowed', 403);
  const ext = url.searchParams.get('ext');
  if (!TYPES.includes(ext)) throw fail('unknown type');
  fs.mkdirSync(DIR, { recursive: true });
  const base = cleanName(url.searchParams.get('name'));
  let file = path.join(DIR, `${base}.${ext}`);
  for (let i = 2; fs.existsSync(file); i++) file = path.join(DIR, `${base} (${i}).${ext}`);
  let n = 0;
  const count = new Transform({ transform(c, _, done) { n += c.length; done(n > MAX ? fail('too large', 413) : null, c); } });
  try { await pipeline(req, count, fs.createWriteStream(file, { flags: 'wx' })); } catch (err) { fs.rmSync(file, { force: true }); throw err; }
  if (!n) { fs.rmSync(file, { force: true }); throw fail('empty'); }
  return { file: path.basename(file) };
}

export async function folder(hooks) {
  if (!hooks.open) throw fail('This only works in the app, not in the browser');
  fs.mkdirSync(DIR, { recursive: true });
  const problem = await hooks.open(DIR);
  if (problem) throw fail(problem);
  return { ok: true };
}
