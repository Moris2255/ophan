import dns from 'node:dns/promises';
import net from 'node:net';
import { cached, get, report } from './util.js';

report('bing-rss', { name: 'Bing RSS', what: 'News and web search for the AI', every: 'only when the AI searches', link: 'https://www.bing.com/news' });
report('wikipedia', { name: 'Wikipedia', what: 'Background articles for the AI', every: 'only when the AI searches', link: 'https://www.wikipedia.org' });

const fail = (message, code = 400) => Object.assign(new Error(message), { code });
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const sign = (n) => (n >= 0 && n <= 0x10ffff ? String.fromCodePoint(n) : null);
export const unescape = (s) => s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
  .replace(/&(#x?[0-9a-f]+|\w+);/gi, (m, e) => (e[0] === '#' ? sign(e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : +e.slice(1)) ?? m : ENT[e.toLowerCase()] ?? m));
const tag = (xml, name) => unescape(xml.match(new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`, 'i'))?.[1] ?? '').replace(/<[^>]+>/g, '').trim();

export function parseRss(xml) {
  return [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].map(([, it]) => {
    let url = tag(it, 'link');
    try { url = new URL(url).searchParams.get('url') || url; } catch {}
    const date = Date.parse(tag(it, 'pubDate'));
    return { title: tag(it, 'title'), url, source: tag(it, 'News:Source') || undefined, date: date ? new Date(date).toISOString().slice(0, 10) : undefined, text: tag(it, 'description').slice(0, 300) };
  }).filter((r) => /^https?:\/\//.test(r.url));
}

export async function search({ query, kind = 'news', lang = 'en' }) {
  const q = String(query ?? '').trim().slice(0, 200);
  if (!q) throw fail('query missing');
  const l = lang === 'de' ? 'de' : 'en';
  if (kind === 'wikipedia') {
    return cached(`wiki-${l}-${q}`, 3600e3, async () => {
      const d = await get(`https://${l}.wikipedia.org/w/api.php?action=query&list=search&format=json&srlimit=5&srsearch=${encodeURIComponent(q)}`);
      return d.query.search.map((s) => ({ title: s.title, url: `https://${l}.wikipedia.org/wiki/${encodeURIComponent(s.title.replace(/ /g, '_'))}`, text: unescape(s.snippet.replace(/<[^>]+>/g, '')) }));
    }).then((e) => e.value);
  }
  const path = kind === 'web' ? 'search' : 'news/search';
  const sort = kind === 'web' ? '' : '&qft=sortbydate%3d%221%22';
  const e = await cached(`bing-${kind}-${l}-${q}`, 10 * 60e3, async () => parseRss(await get(
    `https://www.bing.com/${path}?format=rss&setlang=${l}&cc=${l === 'de' ? 'DE' : 'US'}${sort}&q=${encodeURIComponent(q)}`, { type: 'text', headers: { 'User-Agent': 'Mozilla/5.0 (Ophan)' } })).slice(0, 10));
  if (!e.value.length && kind === 'web') return search({ query: q, kind: 'news', lang: l });
  return e.value;
}

const privateIp = (ip) => (net.isIPv4(ip)
  ? /^(10\.|127\.|0\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)/.test(ip)
  : /^(::1?$|f[cd]|fe80|::ffff:(10|127|192\.168|169\.254)\.)/i.test(ip));

export function htmlText(html) {
  const title = unescape(html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? '').trim();
  const body = (html.match(/<article[\s\S]*<\/article>/i)?.[0] ?? html)
    .replace(/<(script|style|noscript|svg|nav|header|footer|aside|title)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<\/(p|div|h\d|li|tr|br)>/gi, '\n').replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, ' ');
  const text = unescape(body).split('\n').map((l) => l.replace(/\s+/g, ' ').trim()).filter((l) => l.length > 30).join('\n');
  return { title, text };
}

export function decode(raw, type) {
  const name = /charset=["']?([\w-]+)/i.exec(`${type} ${raw.toString('latin1', 0, 2000)}`)?.[1];
  try { return new TextDecoder(name).decode(raw); } catch { return new TextDecoder().decode(raw); }
}

export async function read({ url }) {
  let u;
  try { u = new URL(String(url)); } catch { throw fail('invalid address'); }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') throw fail('only web pages');
  const wiki = u.hostname.match(/^(\w+)\.wikipedia\.org$/);
  if (wiki && u.pathname.startsWith('/wiki/')) {
    const title = decodeURIComponent(u.pathname.slice(6));
    const d = await get(`https://${wiki[1]}.wikipedia.org/w/api.php?action=query&prop=extracts&explaintext=1&format=json&redirects=1&titles=${encodeURIComponent(title)}`);
    const p = Object.values(d.query.pages)[0];
    return { title: p.title, url: u.href, text: (p.extract ?? '').slice(0, 7000) };
  }
  const signal = AbortSignal.timeout(20000);
  let res;
  for (let hop = 0; ; hop++) {
    if (u.protocol !== 'https:' && u.protocol !== 'http:') throw fail('only web pages');
    const ips = await dns.lookup(u.hostname, { all: true }).catch(() => []);
    if (!ips.length || ips.some((a) => privateIp(a.address))) throw fail('this address is not allowed');
    res = await fetch(u.href, { signal, redirect: 'manual', headers: { 'User-Agent': 'Mozilla/5.0 (Ophan)', 'Accept-Language': 'de,en' } });
    const next = res.status >= 300 && res.status < 400 && res.headers.get('location');
    if (!next) break;
    if (hop === 5) throw fail('too many redirects');
    u = new URL(next, u);
  }
  if (!res.ok) throw fail(`page answered HTTP ${res.status}${res.status === 401 || res.status === 403 ? ', it blocks programs: use another source' : ''}`);
  if (!/html|text/.test(res.headers.get('content-type') ?? '')) throw fail('not a text page');
  const html = decode(Buffer.from(await res.arrayBuffer()), res.headers.get('content-type')).slice(0, 2_000_000);
  const { title, text } = htmlText(html);
  return { title, url: u.href, text: text.slice(0, 7000) || '(no readable text, maybe the page needs JavaScript)' };
}
