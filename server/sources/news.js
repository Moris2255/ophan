// LIVE-NACHRICHTEN: offizielle YouTube-Kanäle großer Sender. Abgespielt wird nur über den offiziellen YouTube-Player (Einbettung).
// - Ohne Schlüssel: feste Senderliste. Die neuesten Videos je Sender kommen aus dem öffentlichen RSS-Feed von YouTube,
//   damit findet die KI auch Berichte zu einem Thema (Titel durchsuchen).
// - Mit kostenlosem YouTube-Schlüssel (Google Cloud, YouTube Data API v3): Suche nach laufenden Live-Streams zu einem Thema, alle Sprachen.
// Keine Streams aus fremden Listen, keine Mitschnitte, nur was die Sender selbst veröffentlichen.
import { cached, get, report, settings } from '../util.js';

report('news-rss', { name: 'YouTube news channels (RSS)', what: 'Latest videos of official news channels', every: 'every 15 min when asked', link: 'https://www.youtube.com' });
report('youtube', { name: 'YouTube Data API', what: 'Search live news streams on any topic', every: 'when asked', link: 'https://developers.google.com/youtube/v3', needsKey: true, keyId: 'youtube', signup: 'https://console.cloud.google.com/apis/library/youtube.googleapis.com', site: 'console.cloud.google.com', ok: null });

// [Kanal-ID, Name, Sprache, Land/Region] – IDs per RSS-Feed geprüft (Dez. 2026)
export const CHANNELS = [
  ['UCknLrEdhRCp1aegoMqRaCZg', 'DW News', 'en', 'Germany'],
  ['UCNye-wNBqNL5ZzHSJj3l8Bg', 'Al Jazeera English', 'en', 'Qatar'],
  ['UCQfwfsi5VrQ8yKZ-UWmAEFg', 'FRANCE 24 English', 'en', 'France'],
  ['UCoMdktPbSTixAyNGwb-UYkQ', 'Sky News', 'en', 'United Kingdom'],
  ['UC16niRr50-MSBwiO3YDb3RA', 'BBC News', 'en', 'United Kingdom'],
  ['UCBi2mrWuNuyYy4gbM6fU18Q', 'ABC News', 'en', 'USA'],
  ['UCeY0bbntWzzVIaj2z3QigXg', 'NBC News', 'en', 'USA'],
  ['UC8p1vwvWtl6T73JiExfWs1g', 'CBS News', 'en', 'USA'],
  ['UCJg9wBPyKMNA5sRDnvzmkdg', 'LiveNOW from FOX', 'en', 'USA'],
  ['UC52X5wxOL_s5yw0dQk7NtgA', 'Associated Press', 'en', 'USA'],
  ['UChqUTb7kYRX8-EiaN3XFrSQ', 'Reuters', 'en', 'United Kingdom'],
  ['UCIALMKvObZNtJ6AmdCLP7Lg', 'Bloomberg Television', 'en', 'USA'],
  ['UCSrZ3UV4jOidv8ppoVuvW9Q', 'euronews', 'en', 'Europe'],
  ['UC7fWeaHhqgM4Ry-RMpM2YYw', 'TRT World', 'en', 'Turkey'],
  ['UCSPEjw8F2nQDtmUKPFNF7_A', 'NHK WORLD-JAPAN', 'en', 'Japan'],
  ['UC83jt4dlz1Gjl58fzQrrKZg', 'CNA', 'en', 'Singapore'],
  ['UC_gUM8rL-Lrg6O3adPW9K1g', 'WION', 'en', 'India'],
  ['UCZFMm1mMw0F81Z37aaEzTUA', 'NDTV', 'en', 'India'],
  ['UCVgO39Bk5sMo66-6o6Spn6Q', 'ABC News (Australia)', 'en', 'Australia'],
  ['UCuFFtHWoLl5fauMMD5Ww2jA', 'CBC News', 'en', 'Canada'],
  ['UChLtXXpo4Ge1ReTEboVvTDg', 'Global News', 'en', 'Canada'],
  ['UC5NOEUbkLheQcaaRldYW5GA', 'tagesschau', 'de', 'Germany'],
  ['UCeqKIgPQfNInOswGRWt48kQ', 'ZDFheute Nachrichten', 'de', 'Germany'],
  ['UCwyiPnNlT8UABRmGmU0T9jg', 'phoenix', 'de', 'Germany'],
  ['UCZMsvbAhhRblVGXmEXW8TSA', 'WELT Nachrichtensender', 'de', 'Germany'],
  ['UCSeil5V81-mEGB1-VNR7YEA', 'ntv Nachrichten', 'de', 'Germany'],
  ['UCCCPCZNChQdGa9EkATeye4g', 'FRANCE 24', 'fr', 'France'],
  ['UCUdOoVWuWmgo1wByzcsyKDQ', 'FRANCE 24 Español', 'es', 'France'],
  ['UCT4Jg8h03dD0iN3Pb5L0PMA', 'DW Español', 'es', 'Germany'],
  ['UCfiwzLy-8yKzIbsmZTzxDgw', 'Al Jazeera Arabic', 'ar', 'Qatar'],
  ['UCdTyuXgmJkG_O8_75eqej-w', 'FRANCE 24 Arabic', 'ar', 'France'],
  ['UCGCZAYq5Xxojl_tSXcVJhiQ', 'ANNnewsCH', 'ja', 'Japan'],
].map(([id, name, lang, region]) => ({ id, name, lang, region }));

const decode = (s) => s.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>');
export function parseFeed(xml) {
  return [...xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)].map(([, e]) => ({
    video: /<yt:videoId>([^<]+)/.exec(e)?.[1], title: decode(/<title>([^<]*)/.exec(e)?.[1] ?? ''), t: Date.parse(/<published>([^<]+)/.exec(e)?.[1] ?? ''),
  })).filter((v) => v.video);
}
async function feed(ch) {
  const e = await cached(`news-rss-${ch.id}`, 15 * 60e3, async () => parseFeed(await get(`https://www.youtube.com/feeds/videos.xml?channel_id=${ch.id}`, { type: 'text', timeout: 15000 })), { retry: 5 * 60e3 });
  return e.value.map((v) => ({ ...v, channel: ch.name, channelId: ch.id, lang: ch.lang }));
}

// Wörter der Suche in Titeln finden (ab 3 Buchstaben, jedes Wort zählt)
export function match(videos, q) {
  const words = q.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 3);
  if (!words.length) return [];
  return videos.map((v) => ({ v, n: words.filter((w) => v.title.toLowerCase().includes(w)).length }))
    .filter((x) => x.n >= Math.ceil(words.length / 2)).sort((a, b) => b.n - a.n || b.v.t - a.v.t).map((x) => x.v);
}

async function liveSearch(q, lang) {
  const key = settings.keys?.youtube;
  if (!key) return null;
  const e = await cached(`news-live-${lang}-${q}`, 10 * 60e3, async () => {
    const p = new URLSearchParams({ part: 'snippet', type: 'video', eventType: 'live', maxResults: '15', q: q || 'news live', key, safeSearch: 'strict', ...(lang && { relevanceLanguage: lang }) });
    const d = await get(`https://www.googleapis.com/youtube/v3/search?${p}`, { timeout: 15000 });
    return (d.items ?? []).map((i) => ({ video: i.id.videoId, title: decode(i.snippet.title), channel: i.snippet.channelTitle, channelId: i.snippet.channelId, t: Date.parse(i.snippet.publishedAt), live: true }));
  }, { retry: 60e3 }).catch((err) => { report('youtube', { ok: false, error: err.message }); throw err; });
  report('youtube', { ok: true, last: e.time, count: e.value.length, error: null });
  return e.value;
}

// q: Thema (leer = nur Senderliste), lang: Sprache (leer = alle)
export async function news({ q = '', lang = '' } = {}) {
  const chans = CHANNELS.filter((c) => !lang || c.lang === lang);
  let videos = [];
  if (q) {
    const got = await Promise.allSettled(chans.map(feed));
    const all = got.flatMap((g) => (g.status === 'fulfilled' ? g.value : []));
    report('news-rss', { ok: got.some((g) => g.status === 'fulfilled'), last: Date.now(), count: all.length, error: got.every((g) => g.status === 'rejected') ? 'unreachable' : null });
    videos = match(all, q).slice(0, 15);
  }
  let live = null, liveError = null;
  try { live = await liveSearch(q, lang); } catch (err) { liveError = err.message; }
  const known = new Set(CHANNELS.map((c) => c.id));
  if (live) live.sort((a, b) => known.has(b.channelId) - known.has(a.channelId)); // bekannte Sender zuerst
  return { channels: chans, videos, live, liveError, hasKey: !!settings.keys?.youtube };
}
