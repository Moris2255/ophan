import { CONFIG } from '../config.js';
import { tile, tileSoon } from '../symbols.js';
import { ago, api, clock, coord } from '../util.js';
import { Layer, poll } from './layer.js';
import { lang, locale, t } from '../i18n.js';

const NAMES = ['en', 'de'].map((l) => new Intl.DisplayNames(l, { type: 'region' }));
const NICK = { US: ['USA', 'America', 'Amerika'], GB: ['UK', 'England', 'Great Britain', 'Großbritannien'], TR: ['Turkey'], CZ: ['Czech Republic', 'Tschechische Republik'] };
const lands = new Intl.DisplayNames(locale, { type: 'region' });
export const landName = (cc) => { try { return cc ? lands.of(cc) : null; } catch { return null; } };
export function whereText(x) {
  const place = (lang === 'de' && x.placeDe) || x.place, land = landName(x.cc);
  return x.size === 'country' || !land || place === land ? (x.size === 'country' && land) || place : `${place}, ${land}`;
}
const KIND = { conflict: 'Conflict', accident: 'Accident', politics: 'Politics', crime: 'Crime', culture: 'Culture', sport: 'Sport', science: 'Science', business: 'Business' };
const WHEN = { today: 'Today', yesterday: 'Yesterday', older: 'Earlier', soon: 'Next 7 days' }, ORDER = Object.keys(WHEN);
const date = (day) => new Date(`${day}T00:00:00Z`).toLocaleDateString(locale, { weekday: 'short', day: 'numeric', month: 'long', timeZone: 'UTC' });
const short = (s, n) => (s.length <= n ? s : `${s.slice(0, n).replace(/\s+\S*$/, '')}…`);

class Events extends Layer {
  start() {
    const load = this.reload = poll(this, 5 * 60e3, async () => {
      const d = await api('/api/events'), ids = new Set();
      for (const e of d.list) { const old = this.items.get(e.id), changed = old && old.when !== e.when; ids.add(e.id); const it = this.put(e.id, e); if (changed) this.paint(it); }
      if (!d.more) for (const id of [...this.items.keys()]) if (!ids.has(id)) this.remove(id);
      this.dirty = true;
      this.unfinished = !!(d.more || d.thin);
      clearTimeout(this.again);
      if (d.more || d.thin) this.again = setTimeout(load, d.more ? 4000 : 60e3);
    });
  }
  toggled() { if (this.on && this.unfinished) this.reload?.(); }
  imageOf(it) { return it.when === 'soon' ? tileSoon(this.groups.get(it.g).icon, this.groups.get(it.g).color) : null; }
  resultName(it) {
    if (it.kind === 'strike') return t('Strike reported: {place}', { place: whereText(it) });
    const own = lang === 'de' ? it.titleDe ?? (it.kind === 'plan' ? it.title : null) : it.title;
    return own ?? `${t(KIND[it.g])}: ${(lang === 'de' && it.placeDe) || it.place}`;
  }
  label(it) { return short(this.resultName(it), 38); }
  searchText(it) { return `${this.resultName(it)} ${it.title ?? ''} ${whereText(it)} ${it.news.map((n) => n.text).join(' ')}`; }
  whenLine(it) {
    if (it.kind === 'strike') return `${clock(it.t)} (${ago(it.t)})`;
    if (it.kind !== 'plan') return it.when === 'older' ? date(it.day) : t(WHEN[it.when]);
    if (it.from === it.to) return it.when === 'today' ? t('Today') : date(it.from);
    return it.when === 'today' ? t('Now, until {day}', { day: date(it.to) }) : t('{a} to {b}', { a: date(it.from), b: date(it.to) });
  }
  details(it) {
    const [now, ...before] = it.news;
    return {
      title: this.resultName(it), subtitle: `${this.groups.get(it.g).name} · ${whereText(it)}`,
      head: [
        [t('When'), this.whenLine(it)],
        [t('What happened'), now?.text],
        [t('Reported by'), now?.by.slice(0, 5).join(', ')],
      ],
      rows: [
        [t('Topic'), it.kind !== 'plan' && it.title && it.title !== this.resultName(it) ? it.title : null],
        ...before.map((n, i) => [n.day === it.day ? t('Also reported ({n})', { n: i + 1 }) : `${date(n.day)}${i && before[i - 1].day === n.day ? ` (${i + 1})` : ''}`, n.text]),
        [t('Location'), coord(it.lat, it.lon)],
        [t('Good to know'), it.size === 'country' ? t('Only the country is known. The symbol is in its middle.') : it.size === 'region' || it.size === 'wide' ? t('Only the region is known. The symbol is in its middle.') : null],
        [t('Source'), it.kind === 'plan' ? 'Wikidata' : it.kind === 'strike' ? t('News feeds, at least two newsrooms report it') : t('Wikipedia, current events (CC BY-SA 4.0)')],
      ],
      link: it.kind === 'plan' ? (lang === 'de' && it.wikiDe) || it.wiki || it.wikiDe : now?.link,
    };
  }
}

const c = CONFIG.colors;
const group = (id, name, color, icon) => ({ id, name, color, icon, image: tile(icon, color) });
export default new Events({
  id: 'events', name: t('World events'), short: t('Events'), icon: 'newspaper', moves: false, size: CONFIG.size.events, farScale: 0.75, labelDistance: 5_000_000, focus: 500_000,
  sources: ['wiki-events', 'wikidata-events', 'strike-news'], quick: 'when',
  facets: [
    { id: 'when', name: t('When'), get: (it) => it.when, show: (v) => t(WHEN[v]), order: (a, b) => ORDER.indexOf(a) - ORDER.indexOf(b) },
    { id: 'land', name: t('Country'), get: (it) => it.cc, show: landName, also: (cc) => [...NAMES.map((n) => { try { return n.of(cc); } catch { return ''; } }), ...(NICK[cc] ?? [])] },
  ],
  groups: [
    group('conflict', t('Conflicts, strikes'), c.eventConflict, 'shield-alert'),
    group('accident', t('Disasters, accidents'), c.eventAccident, 'siren'),
    group('politics', t('Politics, elections'), c.eventPolitics, 'landmark'),
    group('crime', t('Crime, courts'), c.eventCrime, 'gavel'),
    group('culture', t('Music, film, awards'), c.eventCulture, 'music'),
    group('sport', t('Sports'), c.eventSport, 'trophy'),
    group('science', t('Science, health'), c.eventScience, 'flask-conical'),
    group('business', t('Business'), c.eventBusiness, 'trending-up'),
  ],
});
