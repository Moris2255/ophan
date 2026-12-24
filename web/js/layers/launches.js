import { CONFIG } from '../config.js';
import { tile } from '../symbols.js';
import { api, coord } from '../util.js';
import { Layer, poll } from './layer.js';
import { countdown, whenText } from '../when.js';
import { t } from '../i18n.js';

class Launches extends Layer {
  start() {
    poll(this, 5 * 60e3, async () => {
      const d = await api('/api/launches'), ids = new Set();
      for (const l of d.list) { ids.add(l.id); this.put(l.id, l); }
      for (const id of [...this.items.keys()]) if (!ids.has(id)) this.remove(id);
      this.dirty = true;
    });
  }
  next(n) {
    const now = Date.now();
    return [...this.items.values()].filter((it) => !it.over && (it.exact === 'time' || it.exact === 'hour') && it.at > now - 30 * 60e3 && this.visible(it)).sort((a, b) => a.at - b.at).slice(0, n);
  }
  label(it) { return it.rocket; }
  resultName(it) { return it.mission ? `${it.rocket} · ${it.mission}` : it.rocket; }
  searchText(it) { return `${it.rocket} ${it.mission ?? ''} ${it.by ?? ''} ${it.site} ${it.pad ?? ''} ${it.more.map((m) => `${m.rocket} ${m.mission ?? ''}`).join(' ')}`; }
  details(it) {
    return {
      title: it.rocket, subtitle: [it.mission, it.site].filter(Boolean).join(' · '),
      head: [
        [t('Launch'), whenText(it.at, it.exact)],
        [t('Countdown'), it.over ? null : countdown(it.at, it.exact)],
        [t('Status'), t(it.state)],
        [t('Company'), it.by],
        [t('Launch pad'), it.pad],
        [t('Location'), coord(it.lat, it.lon)],
      ],
      rows: [
        [t('Mission'), it.mission],
        [t('Purpose'), it.use && t(it.use)],
        [t('Goes to'), it.orbit && t(it.orbit)],
        [t('Description'), it.text],
        ...it.more.map((m, i) => [t('Launch after that {n}', { n: i + 1 }), `${whenText(m.at, m.exact)} · ${[m.rocket, m.mission].filter(Boolean).join(' · ')}`]),
        [t('Source'), 'Launch Library 2 (The Space Devs)'],
      ],
    };
  }
}

const c = CONFIG.colors;
const group = (id, name, color) => ({ id, name, color, image: tile('rocket', color) });
export default new Launches({
  id: 'launches', name: t('Rocket launches'), short: t('Rockets'), icon: 'rocket', moves: false, size: CONFIG.size.cameras, farScale: 0.7, labelDistance: 6_000_000, focus: 60_000,
  sources: ['launches'],
  groups: [
    group('fixed', t('Date is fixed'), c.launchFixed),
    group('open', t('Date can still change'), c.launchOpen),
    group('done', t('Launched in the last 24 hours'), c.launchDone),
  ],
});
