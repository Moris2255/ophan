import WebSocket from 'ws';
import { cached, get, report, settings } from '../util.js';

report('digitraffic-ais', { name: 'Digitraffic AIS', what: 'Ships, Baltic Sea', every: 'every minute', link: 'https://www.digitraffic.fi/en/marine-traffic/' });
report('aisstream', { name: 'aisstream.io', what: 'Ships worldwide', every: 'live', link: 'https://aisstream.io', needsKey: true, ok: null });

const URL_WS = process.env.AISSTREAM_URL || 'wss://stream.aisstream.io/v0/stream';
const MAX_AGE = 3600e3;
const FI = { headers: { 'Digitraffic-User': 'Ophan' } };
const world = new Map();
const QUIET = Number(process.env.AISSTREAM_QUIET) || 60e3;
let ws = null, heardAt = 0, quiet = null, retryMs = 5000, retryTimer = null, keyError = null;

const heading = (h, cog) => (h != null && h < 360 ? h : cog != null && cog < 360 ? cog : 0);

export function onMessage(m, now = Date.now()) {
  if (m.error) { keyError = String(m.error); report('aisstream', { ok: false, error: keyError }); return; }
  const meta = m.MetaData, body = m.Message?.[m.MessageType];
  if (!meta?.MMSI || !body) return;
  const s = world.get(meta.MMSI) ?? { id: meta.MMSI };
  if (meta.ShipName?.trim()) s.name = meta.ShipName.trim();
  if (m.MessageType === 'ShipStaticData') {
    const d = body.Dimension || {};
    Object.assign(s, {
      type: body.Type, dest: (body.Destination || '').trim(), imo: body.ImoNumber, call: (body.CallSign || '').trim(),
      len: (d.A || 0) + (d.B || 0), wid: (d.C || 0) + (d.D || 0),
    });
  } else if (Math.abs(body.Latitude) <= 90 && Math.abs(body.Longitude) <= 180) {
    Object.assign(s, {
      lat: body.Latitude, lon: body.Longitude, sog: body.Sog > 102 ? 0 : body.Sog ?? 0, cog: body.Cog < 360 ? body.Cog : 0,
      hdg: heading(body.TrueHeading, body.Cog), nav: body.NavigationalStatus, t: now,
    });
  }
  world.set(meta.MMSI, s);
  report('aisstream', { ok: true, last: now, error: null });
}

export function connect() {
  clearTimeout(retryTimer);
  if (ws) { ws.removeAllListeners(); ws.on('error', () => {}); ws.terminate(); ws = null; }
  clearInterval(quiet);
  keyError = null;
  if (!settings.aisstreamKey) {
    world.clear();
    report('aisstream', { ok: null, last: null, count: 0, error: null });
    return;
  }
  report('aisstream', { ok: null, error: 'connecting …' });
  ws = new WebSocket(URL_WS);
  heardAt = Date.now();
  const line = ws;
  quiet = setInterval(() => { if (Date.now() - heardAt > QUIET) line.terminate(); }, QUIET / 4);
  quiet.unref();
  ws.on('open', () => ws.send(JSON.stringify({
    APIKey: settings.aisstreamKey,
    BoundingBoxes: [[[-90, -180], [90, 180]]],
    FilterMessageTypes: ['PositionReport', 'StandardClassBPositionReport', 'ShipStaticData'],
  })));
  ws.on('message', (raw) => {
    heardAt = Date.now();
    let m;
    try { m = JSON.parse(raw); } catch { return; }
    if (!m.error) retryMs = 5000;
    onMessage(m);
  });
  ws.on('error', (err) => { keyError ??= err.message; });
  ws.on('close', () => {
    clearInterval(quiet);
    report('aisstream', { ok: false, error: keyError ?? 'Disconnected, retrying' });
    retryTimer = setTimeout(connect, retryMs);
    retryTimer.unref();
    retryMs = Math.min(retryMs * 2, 5 * 60e3);
  });
}

async function baltic() {
  const pos = await cached('ships-fi', 55e3, async () => (await get('https://meri.digitraffic.fi/api/ais/v1/locations', FI)).features);
  const meta = await cached('ships-fi-meta', 15 * 60e3, async () =>
    Object.fromEntries((await get('https://meri.digitraffic.fi/api/ais/v1/vessels', FI)).map((v) => [v.mmsi, v]))).catch(() => ({ value: {} }));
  report('digitraffic-ais', { ok: !pos.error, last: pos.time, count: pos.value.length, error: pos.error?.message ?? null });
  return pos.value.map((f) => {
    const p = f.properties, v = meta.value[f.mmsi] || {};
    return {
      id: f.mmsi, lat: f.geometry.coordinates[1], lon: f.geometry.coordinates[0], sog: p.sog > 102 ? 0 : p.sog,
      cog: p.cog < 360 ? p.cog : 0, hdg: heading(p.heading, p.cog), nav: p.navStat, t: p.timestampExternal,
      name: v.name || '', type: v.shipType, dest: v.destination || '', imo: v.imo, call: v.callSign || '',
      len: (v.referencePointA || 0) + (v.referencePointB || 0), wid: (v.referencePointC || 0) + (v.referencePointD || 0),
    };
  });
}

export async function ships() {
  const now = Date.now(), out = new Map();
  try {
    for (const s of await baltic()) if (now - s.t < MAX_AGE) out.set(s.id, s);
  } catch (err) {
    report('digitraffic-ais', { ok: false, error: err.message });
    if (!world.size) throw err;
  }
  let count = 0;
  for (const [id, s] of world) {
    if (!s.t) continue;
    if (now - s.t > MAX_AGE) { world.delete(id); continue; }
    count++;
    const old = out.get(id);
    if (!old || old.t < s.t) out.set(id, { ...old, ...s });
  }
  if (settings.aisstreamKey) report('aisstream', { count });
  return { time: now, list: [...out.values()] };
}
