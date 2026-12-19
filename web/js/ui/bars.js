// Die zwei Leisten an den Seiten: feste Breite (theme.css: --left, --right), nur ganz weg- und wieder aufklappbar.
// „Seitenleiste“ = Ebenen und KI, „Auswahl“ = angeklicktes Objekt, sonst was gerade los ist. Beide Pfeile sitzen am Kartenrand.
import { iconButton, store } from '../util.js';
import { t } from '../i18n.js';

const BARS = { sidebar: { cls: 'folded', btn: 'fold' }, details: { cls: 'folded-details', btn: 'fold-details' } };
export const folded = (bar) => document.body.classList.contains(BARS[bar].cls);
export function setFold(bar, v) {
  document.body.classList.toggle(BARS[bar].cls, v);
  store.set(BARS[bar].cls, v);
  document.getElementById(BARS[bar].btn)?.setAttribute('aria-expanded', String(!v));
  dispatchEvent(new Event('resize'));
}

export function initBars() {
  for (const bar of Object.keys(BARS)) {
    const btn = iconButton('chevron-right', t('Show or hide this bar'), () => setFold(bar, !folded(bar)));
    btn.id = BARS[bar].btn;
    btn.classList.add('fold');
    btn.setAttribute('aria-controls', bar);
    document.getElementById('map').append(btn);
    setFold(bar, store.get(BARS[bar].cls, false));
  }
}
