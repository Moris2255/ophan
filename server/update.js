import fs from 'node:fs';
import path from 'node:path';
import { cached, get, report, ROOT } from './util.js';

const REPO = 'https://github.com/Moris2255/ophan/';
export const CURRENT = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
report('github', { name: 'GitHub', what: 'Checks for a new version of Ophan', every: 'every 6 h', link: `${REPO}releases` });

const parts = (v) => String(v).replace(/^v/, '').split('.').map((x) => parseInt(x, 10) || 0);
export function newer(a, b) {
  const x = parts(a), y = parts(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0);
  return false;
}
export function readRelease(d) {
  const version = String(d?.tag_name ?? '').replace(/^v/, '');
  if (!/^\d+(\.\d+){1,3}$/.test(version)) throw new Error('unexpected response');
  const ours = (u, fallback) => (typeof u === 'string' && u.startsWith(REPO) ? u : fallback);
  const page = ours(d.html_url, `${REPO}releases/latest`);
  const file = (d.assets ?? []).find((a) => /^Ophan-Setup-[\d.]+\.exe$/.test(a.name ?? ''));
  return {
    version, page, file: ours(file?.browser_download_url, page),
    points: [...String(d.body ?? '').matchAll(/^###\s+(.+)$/gm)].map((m) => m[1].trim().slice(0, 140)).slice(0, 6),
  };
}
export async function check() {
  try {
    const e = await cached('update', 6 * 3600e3, async () => readRelease(await get('https://api.github.com/repos/Moris2255/ophan/releases/latest', { timeout: 15000 })), { disk: true, retry: 3600e3 });
    report('github', { ok: !e.error, last: e.time, count: 1, error: e.error?.message ?? null });
    return { current: CURRENT, ...e.value, newer: newer(e.value.version, CURRENT) };
  } catch (err) {
    report('github', { ok: false, error: err.message });
    return { current: CURRENT, version: null, newer: false, points: [] };
  }
}
