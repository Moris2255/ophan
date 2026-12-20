import { get } from '../util.js';
import { cam, https } from './camera-base.js';

const ROADS = 'https://cctv-maintain.thb.gov.tw/opendataCCTVs.xml';
const KEELUNG = 'https://www.klcg.gov.tw/wSite/public/Attachment/016/f1728008895657.csv';
const SIDE = { 甲: 'A', 乙: 'B', 丙: 'C', 丁: 'D', 戊: 'E', 己: 'F', 庚: 'G' };

export function roadName(name, mile) {
  const m = /^(台|國道)(\d+)([甲乙丙丁戊己庚])?/.exec(name), k = /^(\d+)k\+(\d{1,3})/i.exec(mile ?? '');
  const road = m ? `${m[1] === '台' ? 'Highway' : 'Freeway'} ${m[2]}${SIDE[m[3]] ?? ''}` : /^\d+$/.test(name) ? `County road ${name}` : name;
  return k ? `${road}, km ${(+k[1] + +k[2].padEnd(3, '0') / 1000).toFixed(1)}` : road;
}

export function parseTaiwan(xml) {
  const ids = new Set();
  return xml.split('<CCTV>').slice(1).map((part) => {
    const v = (k) => part.match(new RegExp(`<${k}>([^<]*)`))?.[1].replaceAll('&amp;', '&').trim();
    const id = v('CCTVID'), stream = https(v('VideoStreamURL')), still = https(v('VideoImageURL'));
    if (!id || !stream || ids.has(id)) return null;
    ids.add(id);
    return cam('taiwan', id, roadName(v('RoadName') || 'Road', v('LocationMile')), v('PositionLat'), v('PositionLon'), {
      place: 'Taiwan', refresh: 60, by: 'Highway Bureau, MOTC (Taiwan)', stream, feed: 'mjpeg',
      images: still ? [{ label: 'Image', url: still }] : [],
    });
  });
}

export function parseKeelung(csv) {
  const [head, ...rows] = csv.replace(/^\uFEFF/, '').trim().split(/\r?\n/).map((r) => r.split(','));
  const at = (k) => head.indexOf(k);
  return rows.map((r) => (https(r[at('VideoStreamURL')])
    ? cam('taiwan', r[at('CCTVID')], r[at('SurveillanceDescription')] || r[at('RoadName')], r[at('PositionLat')], r[at('PositionLon')], { place: 'Keelung, Taiwan', by: 'Keelung City', stream: r[at('VideoStreamURL')], feed: 'mjpeg' })
    : null));
}

export async function taiwan() {
  const [roads, city] = await Promise.all([get(ROADS, { type: 'text', timeout: 90000 }).then(parseTaiwan), get(KEELUNG, { type: 'text' }).then(parseKeelung).catch(() => [])]);
  return [...roads, ...city];
}
