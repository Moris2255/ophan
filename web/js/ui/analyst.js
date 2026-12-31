import { flyTo } from '../control.js';
import { borders, getView, setBorders } from '../globe.js';
import { icon } from '../icons.js';
import { layers } from '../layers/index.js';
import { focus, select, selection } from '../selection.js';
import { api, clock, distance, fmt, h, post, store } from '../util.js';
import { countdown, whenText } from '../when.js';
import { isBuildWish } from '../wish.js';
import { errorOf, isOn, loadPrograms, programs, setOn } from '../programs.js';
import { paint as paintPrograms } from './programs.js';
import { addDrawing, drawings, onDrawings, removeDrawing } from '../drawings.js';
import { lang, t } from '../i18n.js';
import { findObjects } from './search.js';
import { alertsPath, describe, refreshAlerts } from './alerts.js';
import { openSettings, paintLayers } from './sidebar.js';
import { kindsOf, nearestCamera } from '../layers/cameras.js';
import { fuzzy, namesOf } from '../layers/layer.js';
import { trim } from './chatlog.js';
import { setFold } from './bars.js';
import { whereText } from '../layers/events.js';
import { net, setNet } from '../flightpaths.js';
import { openNews, play as playNews, searchNews } from './news.js';

const $ = (id) => document.getElementById(id);
const MAX_STEPS = 20, MAX_BUILD_STEPS = 20, MAX_SEARCH = 4 * 60e3;
let state = null, history = [], busy = null, poll = null;
let mode = store.get('ai.mode', 'both');
export const lastRun = () => history;

const pos = (it) => [it.lat2 ?? it.lat, it.lon2 ?? it.lon];
const layerById = (id) => layers.find((l) => l.id === id);
const brief = (layer, it) => {
  const [lat, lon] = pos(it), out = { layer: layer.id, id: it.id, name: layer.resultName?.(it) ?? layer.label(it) ?? String(it.id) };
  if (lat != null) Object.assign(out, { lat: +lat.toFixed(3), lon: +lon.toFixed(3) });
  if (layer.id === 'flights') Object.assign(out, { type: it.model || it.desc || it.type || undefined, maker: it.maker || undefined, airline: it.airline || undefined, alt_m: it.ground ? 0 : Math.round(it.alt), speed_kmh: Math.round(it.gs * 3.6), squawk: it.sq || undefined });
  if (layer.id === 'satellites') Object.assign(out, { owner: it.owner || undefined, operator: it.operator || undefined, purpose: it.purpose || undefined, maker: it.maker || undefined, orbit: it.orbit || undefined });
  if (layer.id === 'severe') Object.assign(out, { kind: it.g, severity: it.sev, area: it.area?.slice(0, 120), from: it.from ? new Date(it.from).toISOString().slice(0, 16) : undefined, until: it.to ? new Date(it.to).toISOString().slice(0, 16) : undefined, source: it.src });
  if (layer.id === 'lightning') Object.assign(out, { flashes: it.n, in_minutes: it.min, strength: it.g, measured: new Date(it.t).toISOString().slice(0, 16), source: it.src });
  if (layer.id === 'events') Object.assign(out, { kind: it.g, place: whereText(it), topic: it.title || undefined, when: it.kind === 'plan' ? `${it.from} to ${it.to}` : it.day, planned: it.kind === 'plan' || undefined, text: it.news[0]?.text.slice(0, 400), sources: (it.rooms ?? it.news[0]?.by ?? []).slice(0, 3).join(', '), newsrooms: it.n });
  if (layer.id === 'launches') Object.assign(out, { launch_utc: it.exact === 'time' || it.exact === 'hour' ? new Date(it.at).toISOString().slice(0, 16) : undefined, launch_date: whenText(it.at, it.exact), countdown: it.over ? undefined : countdown(it.at, it.exact) ?? undefined, status: it.state, company: it.by || undefined, site: it.site, orbit: it.orbit || undefined, mission: it.text?.slice(0, 200) || undefined });
  if (layer.id === 'ships') Object.assign(out, { speed_kn: it.sog, type_code: it.type });
  if (layer.id === 'cameras') Object.assign(out, { place: it.place, kind: kindsOf(it).join(', ') || undefined });
  if (layer.id === 'trains' && !it.gps) {
    const s = it.segs?.findLast((x) => x.dep <= Date.now()) ?? it.segs?.[0];
    Object.assign(out, { kind: it.mode?.toLowerCase(), next_stop: s?.to, delay_min: it.live && s ? Math.round((s.arr - s.sArr) / 60e3) : 'no live data' });
  }
  return out;
};

const FACET_TEXT = () => layers.filter((l) => l.facets.length).map((l) => `${l.id}: ${l.facets.map((f) => f.id).join(', ')}`).join('; ');
const RANK = { Extreme: 0, Severe: 1, Moderate: 2, Minor: 3, Unknown: 4 };
const facetOf = (l, id) => l?.facets.find((f) => f.id === id || f.name.toLowerCase() === String(id).toLowerCase());
const labelOf = (f, x) => { const n = f.show?.(x); return n && n !== x ? `${x} (${n})` : x; };

const TOOLS = [
  ['view_summary', 'What is on screen right now: map center, visible radius, and per layer how many objects are visible with a few examples.', {}],
  ['find_place', 'Look up a place (city, airport, region, country) and get its coordinates.', { query: { type: 'string' } }, ['query']],
  ['fly_to', 'Move the map camera. Give either a place name or lat/lon. height_km is the camera height (city ~30, country ~1500).', { place: { type: 'string' }, lat: { type: 'number' }, lon: { type: 'number' }, height_km: { type: 'number' } }],
  ['find_trains', 'Trains between two places from the live timetable (also regional trains): which lines, when, delay, and where the train running right now is. Puts these trains on the map; the one running now is selected right away.', { from: { type: 'string', description: 'place or station, e.g. Nürnberg' }, to: { type: 'string', description: 'e.g. Sonneberg' } }, ['from', 'to']],
  ['sea_route', 'Route of a ship over water only (never over land) between ports or sea areas, drawn on the map. For any ship or fleet movement, past or planned. Give draft_m (how deep the ship reaches below the waterline) so canals and water too shallow for it are avoided. Returns distance, canals on the way, the shallowest water on the route and the travel time at speed_kn.', {
    from: { type: 'string', description: 'port or sea area, e.g. Norfolk, Virginia' }, to: { type: 'string', description: 'e.g. Gulf of Oman' },
    via: { type: 'array', items: { type: 'string' }, description: 'only stops that the sources name (ports, exercise areas). Leave empty otherwise: the usual shortest sea way is found by itself, canals the ship does not fit through are avoided.' },
    draft_m: { type: 'number', description: 'draft of the ship in meters, e.g. Nimitz-class carrier about 12' }, beam_m: { type: 'number', description: 'widest part of the ship in meters incl. flight deck, e.g. Nimitz-class 77 (does not fit the Panama Canal)' }, speed_kn: { type: 'number', description: 'cruising speed in knots, default 18' },
    title: { type: 'string', description: 'short title for the map, e.g. "USS Abraham Lincoln, Jan 2026"' }, date: { type: 'string', description: 'date or period of the voyage' },
  }, ['from', 'to']],
  ['elevation', 'Height above sea level (+) or sea depth (−) in meters at places or coordinates (GEBCO grid, cells about 450 m). Use it for "how deep is the sea there", "is it deep enough for this ship" or terrain height.', {
    places: { type: 'array', items: { type: 'string' } }, coords: { type: 'array', items: { type: 'array', items: { type: 'number' } }, description: '[[lat, lon], ...]' },
  }],
  ['search_objects', 'Search loaded objects (flights by callsign/registration, ships by name, trains, satellites, cameras).', { query: { type: 'string' } }, ['query']],
  ['select_object', 'Open the info panel of one object and move the camera to it.', { layer: { type: 'string', enum: layers.map((l) => l.id) }, id: { type: 'string' } }, ['layer', 'id']],
  ['get_selection', 'Details of the object the user has selected right now.', {}],
  ['set_layer', 'Show or hide a whole layer.', { layer: { type: 'string', enum: layers.map((l) => l.id) }, on: { type: 'boolean' } }, ['layer', 'on']],
  ['find_severe', 'Live severe weather and official warnings (layer "severe"): tornadoes and tornado warnings, hurricanes, thunderstorms, floods, storms, snow, heat, volcanoes, droughts, and restricted airspace areas (FAA TFR, e.g. military exercises, VIP visits, rocket launches). Sources NWS/SPC/NHC (USA), DWD (Germany), GDACS (world), FAA. Returns the strongest first; select_object shows one on the map.', {
    kind: { type: 'string', enum: ['tornado', 'tropical', 'thunder', 'flood', 'wind', 'winter', 'heat', 'volcano', 'drought', 'fog', 'airspace', 'other'] },
    min_severity: { type: 'string', enum: ['Extreme', 'Severe', 'Moderate', 'Minor'], description: 'default Minor (all)' }, query: { type: 'string', description: 'words in title, area or country, e.g. Oklahoma or Bayern' } }],
  ['list_launches', 'Upcoming rocket launches worldwide (layer "launches"), next one first, with date, company, launch site and mission. Dates can still move.', { query: { type: 'string', description: 'one word in rocket, mission, company or place, e.g. SpaceX, Starlink, China. US states are short: FL, CA, TX' } }],
  ['list_events', 'World events (layer "events"): news of the last 3 days with place and sources (strikes, military, accidents, politics, crime, culture, sports, science, business), biggest first, and planned events of the next 7 days (award shows, tournaments, elections). Use it first for "what is going on" questions.', { kind: { type: 'string', enum: ['conflict', 'military', 'accident', 'politics', 'crime', 'culture', 'sport', 'science', 'business'] }, query: { type: 'string', description: 'one English word in text, topic or place, e.g. Iran' }, planned: { type: 'boolean', description: 'true = only planned events' } }],
  ['flight_paths', 'Show or hide the flown paths of all aircraft as a net on the map, colored by altitude. The path of a selected aircraft always shows by itself, use select_object for that. Military aircraft have no path.', { show: { type: 'boolean' } }, ['show']],
  ['set_interest', 'How much of one news topic the user wants to see among the world events: off, less (only the biggest stories), normal, more (small stories too). Use it for wishes like "more culture" or "no sports".', { topic: { type: 'string', enum: ['conflict', 'military', 'accident', 'politics', 'crime', 'culture', 'sport', 'science', 'business'] }, amount: { type: 'string', enum: ['off', 'less', 'normal', 'more'] } }, ['topic', 'amount']],
  ['find_lightning', 'Lightning measured in the last minutes (layer "lightning") around a place or coordinates, or the strongest storms worldwide when nothing is given. No data for India and Central Asia.', { place: { type: 'string' }, lat: { type: 'number' }, lon: { type: 'number' }, max_km: { type: 'number', description: 'default 200' } }],
  ['filter_layer', 'Filter a layer by its properties so only matching objects stay on the map, e.g. flights by kind (passenger, cargo, helicopter …)/airline/maker/model, satellites by owner/purpose (kinds like trains vs. buses: use set_group). Several values of one property = any of them. Empty values removes that property filter. Call list_filter_values first if unsure about the exact spelling.', {
    layer: { type: 'string', enum: layers.filter((l) => l.facets.length).map((l) => l.id) }, property: { type: 'string', description: FACET_TEXT() }, values: { type: 'array', items: { type: 'string' } } }, ['layer', 'property']],
  ['list_filter_values', 'Most common values of a layer property among the loaded objects, with counts (also answers "how many Lufthansa planes are in the air").', { layer: { type: 'string' }, property: { type: 'string' }, contains: { type: 'string', description: 'only values containing this text' } }, ['layer', 'property']],
  ['clear_filters', 'Remove all property filters of a layer.', { layer: { type: 'string' } }, ['layer']],
  ['set_group', 'Show or hide one group of a layer, e.g. trains: long, regio, suburban, subway, tram, bus, coach, ferry; severe: tornado, airspace, radar (rain radar) …', { layer: { type: 'string' }, group: { type: 'string' }, on: { type: 'boolean' } }, ['layer', 'group', 'on']],
  ['set_borders', 'Which borders the map shows: all (countries, states, regions), countries (only borders between countries, disputed ones dashed), none.', { mode: { type: 'string', enum: ['all', 'countries', 'none'] } }, ['mode']],
  ['nearest_camera', 'Closest public webcam to a place, coordinates or the selected object (within max_km, default 5). Opens it when found.', { place: { type: 'string' }, lat: { type: 'number' }, lon: { type: 'number' }, max_km: { type: 'number' } }],
  ['find_live_news', 'Live news channels and the latest reports of official news broadcasters on YouTube (DW, BBC, Al Jazeera, France 24, tagesschau, NHK …, many languages). With a topic it finds matching recent reports and, if the user has a YouTube key, live streams on that topic. Opens the news window.', { topic: { type: 'string' }, lang: { type: 'string', enum: ['', 'en', 'de', 'fr', 'es', 'ar', 'ja'] } }],
  ['play_news', 'Play one result of find_live_news in the news window: give video (id) for a report or live stream, or channel_id for the channel\'s current live stream.', { video: { type: 'string' }, channel_id: { type: 'string' }, title: { type: 'string' } }],
  ['list_alerts', 'Current alerts under the bell: emergency squawks, strong earthquakes, disasters, strikes reported by newsrooms, and hits of the user\'s watches.', {}],
  ['add_watch', 'Create a watch that is checked every minute; hits appear under the bell. aircraft needs lat/lon (use find_place first). quake/disaster can be worldwide or limited by lat/lon/radius_km.', {
    type: { type: 'string', enum: ['aircraft', 'quake', 'disaster'] }, title: { type: 'string', description: 'short name shown to the user' }, place: { type: 'string', description: 'name of the place, always set it when lat/lon are given' },
    lat: { type: 'number' }, lon: { type: 'number' }, radius_km: { type: 'number' },
    callsign_prefix: { type: 'string', description: 'e.g. DLH for Lufthansa' }, aircraft_type: { type: 'string', description: 'type code or text, e.g. A388 or helicopter' },
    min_altitude_m: { type: 'number' }, max_altitude_m: { type: 'number' }, squawk: { type: 'string' }, circling: { type: 'boolean', description: 'only aircraft flying circles' },
    min_magnitude: { type: 'number' }, disaster_kinds: { type: 'array', items: { type: 'string', enum: ['storm', 'flood', 'volcano', 'wildfire'] } }, min_level: { type: 'string', enum: ['orange', 'red'] },
  }, ['type', 'title']],
  ['list_watches', 'List the user\'s watches.', {}],
  ['web_search', 'Search the internet for current news or background that Ophan\'s own data does not have. kind news = latest news with dates (default), web = general web, wikipedia = background articles.', {
    query: { type: 'string', description: 'short search words, best in the language of the region or English' }, kind: { type: 'string', enum: ['news', 'web', 'wikipedia'] }, lang: { type: 'string', enum: ['de', 'en'] } }, ['query']],
  ['read_page', 'Read the text of a web page from the search results.', { url: { type: 'string' } }, ['url']],
  ['draw_on_map', 'Draw research results on the map (layer "AI notes") and move the camera there. Give each item either place names (Ophan looks up the coordinates, preferred) or coords. point = one place, optional radius_km for a zone; line = route through several places in order; area = polygon through 3+ places.', {
    title: { type: 'string', description: 'short title, e.g. "Heavy fighting, 16 Dec"' },
    items: { type: 'array', items: { type: 'object', properties: {
      kind: { type: 'string', enum: ['point', 'line', 'area'] }, name: { type: 'string' }, places: { type: 'array', items: { type: 'string' }, description: 'place names, one for point, several for line/area' },
      coords: { type: 'array', items: { type: 'array', items: { type: 'number' } }, description: '[[lat, lon], ...] only if no place name exists' },
      radius_km: { type: 'number' }, date: { type: 'string', description: 'date of the report, e.g. 2026-12-16' } }, required: ['kind', 'name'] } },
    sources: { type: 'array', items: { type: 'string' }, description: 'URLs the drawing is based on' },
  }, ['title', 'items']],
  ['remove_drawing', 'Remove one drawing by title, or all drawings without title.', { title: { type: 'string' } }],
  ['remove_watch', 'Delete a watch by id.', { id: { type: 'string' } }, ['id']],
];
const BUILD_TOOLS = [
  ['build_mod', 'Create or replace a mod (a map script, see MOD API). Ophan saves it, runs it right away and returns a test report. Use the same name again to fix or improve it.', {
    name: { type: 'string', description: 'short name, 2-4 words' }, description: { type: 'string', description: 'one sentence for the user' },
    icon: { type: 'string', description: 'one of: star, flag, map-pin, plane, ship, train-front, satellite, zap, flame, bell, rocket, activity, waves, mountain, cloud, sparkles' },
    hosts: { type: 'array', items: { type: 'string' }, description: 'not needed, ophan.fetch may use every public address' },
    code: { type: 'string', description: 'full main.js, starts with export default function (ophan) {' },
  }, ['name', 'code']],
  ['too_big', 'Call this at once and alone when the user wants something BUILT that needs a new data source, forecasts, analysis or research. Ophan then tells the user how to get it built. You need no text and no other tool.', {}],
  ['read_mod', 'Read the code of an existing mod or program.', { name: { type: 'string' } }, ['name']],
];
const fn = ([name, description, properties, required = []]) => ({ type: 'function', function: { name, description, parameters: { type: 'object', properties, required } } });
const toolsFor = (m) => [...(m === 'ideas' ? TOOLS.filter(([n]) => ['view_summary', 'find_place', 'fly_to', 'search_objects'].includes(n)) : TOOLS), ...(m === 'analyst' ? [] : BUILD_TOOLS)].map(fn);

async function findPlace(query) {
  const list = await api(`/api/places?lang=${lang}&q=${encodeURIComponent(query)}`);
  return list.slice(0, 3).map((p) => ({ name: p.name, info: p.info, lat: +p.lat.toFixed(4), lon: +p.lon.toFixed(4) }));
}

const RUN = {
  view_summary() {
    const v = getView(), out = { center: { lat: +v.lat.toFixed(3), lon: +v.lon.toFixed(3) }, visible_radius_km: Number.isFinite(v.radius) ? Math.round(v.radius / 1000) : 'whole globe', layers: {} };
    for (const l of layers) {
      if (!l.on) { out.layers[l.id] = 'hidden'; continue; }
      const seen = [];
      for (const it of l.items.values()) { const [lat, lon] = pos(it); if (lat != null && v.has(lat, lon)) seen.push(it); }
      out.layers[l.id] = { visible: seen.length, loaded: l.count, examples: seen.slice(0, 3).map((it) => brief(l, it)) };
    }
    return out;
  },
  find_place: ({ query }) => findPlace(query),
  async fly_to({ place, lat, lon, height_km }) {
    if (place && (lat == null || lon == null)) {
      const [p] = await findPlace(place);
      if (!p) return { error: 'place not found' };
      ({ lat, lon } = p);
    }
    if (lat == null || lon == null) return { error: 'give place or lat/lon' };
    flyTo(lat, lon, Math.min(20_000, Math.max(0.5, height_km ?? 40)) * 1000);
    return { ok: true, lat, lon };
  },
  find_trains: findTrains,
  sea_route: seaRoute,
  elevation: elevationAt,
  search_objects: ({ query }) => findObjects(String(query), 10).map(([l, it]) => brief(l, it)),
  async select_object({ layer, id }) {
    const l = layerById(layer), it = l?.items.get(id) ?? l?.items.get(Number(id));
    if (!it) return { error: 'object not loaded (maybe out of view)' };
    if (!l.on) { l.setOn(true); paintLayers(); }
    await select(l, it); focus();
    return { ok: true };
  },
  get_selection() {
    const { layer, it } = selection;
    if (!layer) return { selected: null };
    const d = layer.details(it), rows = Object.fromEntries([...(d.head ?? []), ...(d.rows ?? [])].filter((r) => r && r[1] != null && r[1] !== '').map(([k, v]) => [k, String(v)]));
    return { ...brief(layer, it), title: d.title, subtitle: d.subtitle, details: rows };
  },
  set_layer({ layer, on }) {
    const l = layerById(layer);
    if (!l) return { error: 'unknown layer' };
    l.setOn(!!on); paintLayers();
    return { ok: true };
  },
  find_severe({ kind, min_severity = 'Minor', query }) {
    const l = layerById('severe'), max = RANK[min_severity] ?? 3, q = query?.toLowerCase();
    if (!l.on) { l.setOn(true); paintLayers(); }
    const list = [...l.items.values()].filter((it) => (!kind || it.g === kind) && (RANK[it.sev] ?? 4) <= max
      && (!q || `${it.title} ${it.area} ${it.country} ${it.head ?? ''}`.toLowerCase().includes(q)))
      .sort((a, b) => (RANK[a.sev] ?? 4) - (RANK[b.sev] ?? 4) || (b.from ?? 0) - (a.from ?? 0));
    if (kind) { l.groups.get(kind).on = true; }
    const want = l.filter.severity;
    if (want && list.some((it) => !want.has(it.sev))) l.setFilter('severity', Object.keys(RANK).filter((k) => RANK[k] <= max));
    else l.refresh();
    paintLayers();
    if (!l.count) return { error: 'warnings not loaded yet, try again in a few seconds' };
    return { found: list.length, list: list.slice(0, 15).map((it) => brief(l, it)), note: list.length ? undefined : 'nothing like that is active right now' };
  },
  list_launches({ query }) {
    const l = layerById('launches'), q = query?.toLowerCase();
    if (!l.on) { l.setOn(true); paintLayers(); }
    if (!l.count) return { error: 'launches not loaded yet, try again in a few seconds' };
    const list = [...l.items.values()].filter((it) => !q || l.searchText(it).toLowerCase().includes(q)).sort((a, b) => a.over - b.over || a.at - b.at);
    return { found: list.length, list: list.slice(0, 12).map((it) => brief(l, it)), note: list.length ? 'one entry per launch pad: its next launch' : 'nothing matches, call it without query to see all' };
  },
  list_events({ kind, query, planned }) {
    const l = layerById('events'), q = query?.toLowerCase();
    if (!l.on) { l.setOn(true); paintLayers(); }
    if (!l.count) return { error: 'events not loaded yet, try again in a few seconds' };
    const rank = { today: 0, yesterday: 1, older: 2, soon: 3 };
    const list = [...l.items.values()].filter((it) => (!kind || it.g === kind) && (!planned || it.kind === 'plan') && (!q || `${l.searchText(it)} ${it.place}`.toLowerCase().includes(q))).sort((a, b) => rank[a.when] - rank[b.when] || b.weight - a.weight || (b.n ?? 0) - (a.n ?? 0));
    return { found: list.length, list: list.slice(0, 12).map((it) => brief(l, it)), note: list.length ? 'name the sources in the answer' : 'nothing matches, call it without query to see all, or use web_search' };
  },
  async find_lightning({ place, lat, lon, max_km = 200 }) {
    if (place && (lat == null || lon == null)) { const [p] = await findPlace(place); if (!p) return { error: 'place not found' }; ({ lat, lon } = p); }
    const l = layerById('lightning');
    if (!l.on) { l.setOn(true); paintLayers(); }
    if (!l.count) return { error: 'lightning not loaded yet, try again in a few seconds' };
    const here = lat != null && lon != null, all = [...l.items.values()].map((it) => ({ it, km: here ? distance(lat, lon, it.lat, it.lon) / 1000 : 0 })).filter((x) => x.km <= (here ? max_km : Infinity));
    all.sort((a, b) => (here ? a.km - b.km : b.it.n / b.it.min - a.it.n / a.it.min));
    return { found: all.length, list: all.slice(0, 10).map(({ it, km }) => ({ ...brief(l, it), distance_km: here ? Math.round(km) : undefined })), note: here && lon > 70 && lon < 110 && lat > -10 ? 'there is no lightning data for this region' : undefined };
  },
  filter_layer({ layer, property, values = [] }) {
    const l = layerById(layer), f = facetOf(l, property);
    if (!f) return { error: `unknown property, use one of: ${l?.facets.map((x) => x.id).join(', ') || FACET_TEXT()}` };
    const exact = [], unknown = [];
    for (const v of [values].flat()) { const m = fuzzy(l, f, v); if (Array.isArray(m)) (m.length ? exact.push(...m.slice(0, 20)) : unknown.push(v)); else exact.push(m); }
    if (values.length && !exact.length) return { error: 'no loaded object has these values', unknown, examples: l.facetValues(f.id).slice(0, 15).map(([v]) => labelOf(f, v)) };
    if (!l.on) l.setOn(true);
    l.setFilter(f.id, exact); paintLayers();
    return { ok: true, filter: exact.map((x) => labelOf(f, x)), unknown: unknown.length ? unknown : undefined, shown: l.shown(), loaded: l.count };
  },
  list_filter_values({ layer, property, contains }) {
    const l = layerById(layer), f = facetOf(l, property);
    if (!f) return { error: `unknown property, use one of: ${l?.facets.map((x) => x.id).join(', ') || FACET_TEXT()}` };
    const c = contains?.toLowerCase();
    return l.facetValues(f.id).filter(([v]) => !c || namesOf(f, v).some((n) => n.toLowerCase().includes(c))).slice(0, 30).map(([value, count]) => ({ value, name: f.show ? f.show(value) ?? undefined : undefined, count }));
  },
  clear_filters({ layer }) { const l = layerById(layer); if (!l) return { error: 'unknown layer' }; l.clearFilter(); paintLayers(); return { ok: true, shown: l.shown() }; },
  flight_paths({ show }) {
    setNet(show !== false);
    paintLayers();
    return { ok: true, shown: net.on, note: net.on ? 'Appears within a few seconds and grows while Ophan is running.' : undefined };
  },
  set_interest({ topic, amount }) {
    const l = layerById('events');
    if (!l.groups.has(topic) || !['off', 'less', 'normal', 'more'].includes(amount)) return { error: `topic: ${[...l.groups.keys()].join(', ')}; amount: off, less, normal, more` };
    l.setAmount(topic, amount);
    if (amount !== 'off' && !l.on) l.setOn(true);
    paintLayers();
    return { ok: true, shown_now: amount === 'off' ? 0 : l.groups.get(topic).count };
  },
  set_group({ layer, group, on }) {
    const l = layerById(layer), g = l?.groups.get(group);
    if (!g) return { error: `unknown group, use one of: ${l ? [...l.groups.keys()].join(', ') : 'layer not found'}` };
    g.on = !!on; if (on && !l.on) l.on = true;
    l.refresh(); paintLayers();
    return { ok: true };
  },
  set_borders({ mode }) { setBorders(mode); paintLayers(); return { ok: true, borders }; },
  async nearest_camera({ place, lat, lon, max_km = 5 }) {
    if (place && (lat == null || lon == null)) { const [p] = await findPlace(place); if (!p) return { error: 'place not found' }; ({ lat, lon } = p); }
    if (lat == null || lon == null) { const { layer, it } = selection; if (!it) return { error: 'give place, lat/lon or select something' }; [lat, lon] = pos(it); void layer; }
    const cams = layerById('cameras');
    if (!cams.on) { cams.setOn(true); paintLayers(); }
    const c = nearestCamera(lat, lon, max_km);
    if (!c) return { found: false, note: `no public camera within ${max_km} km (cameras are loaded for the part of the world on screen)` };
    await select(cams, c.cam); focus();
    return { found: true, ...brief(cams, c.cam), distance_m: Math.round(c.m) };
  },
  async find_live_news({ topic = '', lang: l = '' }) {
    const d = await searchNews(topic, l);
    openNews({ q: topic, lang: l });
    return {
      live: d.live?.slice(0, 8).map((v) => ({ video: v.video, title: v.title, channel: v.channel })),
      reports: d.videos.slice(0, 10).map((v) => ({ video: v.video, title: v.title, channel: v.channel, date: new Date(v.t).toISOString().slice(0, 10) })),
      channels: topic ? undefined : d.channels.map((c) => ({ channel_id: c.id, name: c.name, lang: c.lang })),
      live_search: d.hasKey ? 'on' : 'off (needs a free YouTube key in Settings → Sources; reports and channel live streams work without)',
    };
  },
  play_news({ video, channel_id, title }) {
    if (!video && !channel_id) return { error: 'give video or channel_id' };
    return { ok: true, playing: playNews({ video, channelId: channel_id, title }) };
  },
  async list_alerts() {
    const { list } = await api(alertsPath());
    return list.slice(0, 25).map((a) => ({ kind: a.kind, level: a.level, ...describe(a), lat: +a.lat.toFixed(2), lon: +a.lon.toFixed(2), minutes_ago: Math.round((Date.now() - a.t) / 60e3) }));
  },
  add_watch: async (args) => { const r = await post('/api/watches', args); paintWatches(); refreshAlerts(); return r; },
  list_watches: async () => (await api('/api/watches')).list,
  remove_watch: async ({ id }) => { const r = await post('/api/watches/remove', { id }); paintWatches(); refreshAlerts(); return r; },
  build_mod: buildMod,
  web_search: (args) => post('/api/research/search', { lang, ...args }),
  read_page: ({ url }) => post('/api/research/read', { url }),
  draw_on_map: drawOnMap,
  remove_drawing: ({ title }) => { removeDrawing(title); return { ok: true }; },
  read_mod: ({ name }) => post('/api/mods/read', { name }),
};

const seaTrips = new Map();
async function seaRoute({ from, to, via = [], draft_m, beam_m, speed_kn, title, date }) {
  const LIMITS = [[/panama/i, 'Panama Canal', 15.2, 51.25], [/suez/i, 'Suez Canal', 20.1, 0], [/wolga|volga|(?<!\p{L})don(?!\p{L})/iu, 'Volga-Don Canal', 3.5, 16.6]];
  const skipped = [];
  via = list(via).filter((v) => {
    const l = LIMITS.find(([re]) => re.test(String(v)));
    if (l && ((+draft_m || 0) > l[2] || (l[3] && (+beam_m || 0) > l[3]))) { skipped.push(`${v}: ship does not fit (max draft ${l[2]} m${l[3] ? `, max beam ${l[3]} m` : ''})`); return false; }
    return true;
  });
  const names = [from, ...via, to].map(String).filter(Boolean).slice(0, 8);
  const stops = [], missing = [];
  for (const n of names) { const [p] = await findPlace(n).catch(() => []); if (p) stops.push({ n, p }); else missing.push(n); }
  if (stops.length < 2) return { ok: false, error: 'places not found', places_not_found: missing };
  const draft = Math.max(0, +draft_m || 0), beam = Math.max(0, +beam_m || 0), speed = Math.min(40, Math.max(3, +speed_kn || 18));
  let km = 0, points = [];
  const passages = new Set(), avoided = [], shallow = [];
  let shallowest = null;
  for (let i = 1; i < stops.length; i++) {
    const a = stops[i - 1].p, b = stops[i].p;
    const r = await api(`/api/sea/route?flat=${a.lat}&flon=${a.lon}&tlat=${b.lat}&tlon=${b.lon}&draft=${draft}&beam=${beam}`);
    if (!r.ok) return { ok: false, error: `${r.error}: ${stops[i - 1].n} -> ${stops[i].n}` };
    km += r.km; points = points.concat(i > 1 ? r.points.slice(1) : r.points);
    r.passages.forEach((x) => passages.add(x)); avoided.push(...r.avoided);
    if (r.depth?.shallowest_m != null && (shallowest == null || r.depth.shallowest_m < shallowest.depth_m)) shallowest = { depth_m: r.depth.shallowest_m, ...r.depth.at };
    if (r.depth?.too_shallow_for_draft) shallow.push(...r.depth.too_shallow_for_draft);
  }
  let detour;
  if (stops.length > 2) {
    const a = stops[0].p, b = stops.at(-1).p;
    const d = await api(`/api/sea/route?flat=${a.lat}&flon=${a.lon}&tlat=${b.lat}&tlon=${b.lon}&draft=${draft}&beam=${beam}&probe=0`).catch(() => null);
    if (d?.ok && km > d.km * 1.3) detour = `The via stops make the trip ${Math.round(km - d.km)} km longer than the usual sea way (${d.km} km${d.passages.length ? ` through ${d.passages.join(', ')}` : ''}). Keep them only if a source names them; otherwise call sea_route once more without via.`;
  }
  const name = String(title || `${stops[0].n} → ${stops.at(-1).n}`).slice(0, 80);
  const trip = `${stops[0].n}|${stops.at(-1).n}`;
  if (seaTrips.has(trip) && seaTrips.get(trip) !== name) removeDrawing(seaTrips.get(trip));
  seaTrips.set(trip, name);
  addDrawing({ title: name, items: [{ kind: 'line', name, coords: points, date: date ? String(date).slice(0, 20) : undefined }], sources: [], t: Date.now() });
  const hours = km / 1.852 / speed;
  return {
    ok: true, drawn: true, km: Math.round(km), nautical_miles: Math.round(km / 1.852), travel_time: `${Math.round(hours)} h (${(hours / 24).toFixed(1)} days) at ${speed} kn`,
    route: stops.map((s) => s.n), passes_through: [...passages], shortcuts_avoided: avoided.length ? avoided : undefined, via_left_out: skipped.length ? skipped : undefined,
    shallowest_water_on_route: shallowest, maybe_too_shallow_for_draft: shallow.length ? shallow.slice(0, 5) : undefined,
    places_not_found: missing.length ? missing : undefined, detour_warning: detour,
    note: 'Route follows common shipping lanes (Eurostat network), depth from a ~450 m grid: ports and dredged channels are deeper than shown.',
    next: 'Done drawing. Do not call sea_route again for the same trip; answer now: route, distance, time, which straits/canals it passes and which it had to avoid and why, and if the water is deep enough for the draft.',
  };
}
async function elevationAt({ places = [], coords = [] }) {
  const pts = [], names = [], missing = [];
  for (const n of list(places).slice(0, 20)) { const [p] = await findPlace(String(n)).catch(() => []); if (p) { pts.push([p.lat, p.lon]); names.push(String(n)); } else missing.push(n); }
  for (const c of list(coords).slice(0, 50)) if (Array.isArray(c) && c.length >= 2) { pts.push([+c[0], +c[1]]); names.push(null); }
  if (!pts.length) return { ok: false, error: 'no places or coords', places_not_found: missing };
  const r = await api(`/api/elevation?pts=${pts.map(([a, b]) => `${a.toFixed(4)},${b.toFixed(4)}`).join(';')}`);
  return {
    ok: true, points: r.points.map((p, i) => ({ place: names[i] ?? undefined, lat: p.lat, lon: p.lon, ...(p.m == null ? { m: null } : p.m < 0 ? { sea_depth_m: -p.m } : { height_m: p.m }) })),
    places_not_found: missing.length ? missing : undefined, source: r.by,
  };
}

async function findTrains({ from, to }) {
  const [[a], [b]] = await Promise.all([findPlace(String(from)), findPlace(String(to))]);
  if (!a || !b) return { error: `place not found: ${!a ? from : to}` };
  const { list } = await api(`/api/trains/route?flat=${a.lat}&flon=${a.lon}&tlat=${b.lat}&tlon=${b.lon}`);
  if (!list.length) return { connections: [], hint: 'No train connection found in the timetable for the next hours.' };
  const layer = layerById('trains'), now = Date.now();
  let shown = null;
  const connections = list.map((c) => ({
    changes: c.transfers,
    legs: c.legs.map((l) => {
      const running = l.dep <= now && now < l.arr;
      if (running || (l.dep > now && l.dep - now < 30 * 60e3)) {
        if (!layer.items.has(l.trip.id)) layer.put(l.trip.id, { ...l.trip, lat: a.lat, lon: a.lon });
        if (running) shown ??= layer.items.get(l.trip.id);
      }
      return {
        line: l.line, toward: l.toward, from: l.from, departs: clock(l.dep), to: l.to, arrives: clock(l.arr),
        delay_min: l.delay_min ?? 'no live data', status: running ? 'running now' : l.dep > now ? `departs in ${Math.round((l.dep - now) / 60e3)} min` : 'arrived',
        ...(layer.items.has(l.trip.id) && { on_map: { layer: 'trains', id: l.trip.id } }),
      };
    }),
  }));
  if (shown) { if (!layer.on) { layer.setOn(true); paintLayers(); } await select(layer, shown); focus(); }
  return {
    connections, selected_on_map: shown ? { layer: 'trains', id: shown.id, name: shown.name } : null,
    next: shown ? 'The running train is selected and shown. Now answer briefly.' : 'No train is running right now on this route; tell the user the next departures. select_object can show one that is on_map.',
  };
}

const list = (v) => { if (typeof v === 'string') { try { v = JSON.parse(v); } catch { v = v.split(/\s*[,;]\s*/); } } return Array.isArray(v) ? v : v ? [v] : []; };
async function drawOnMap({ title, items = [], sources = [] }) {
  const out = [], missing = [];
  sources = list(sources).map(String);
  for (let it of list(items).slice(0, 40)) {
    if (typeof it !== 'object' || !it) continue;
    it = { ...it, places: list(it.places ?? it.place), coords: list(it.coords) };
    if (!it.places.length && !it.coords.length && it.name) it.places = [String(it.name).replace(/^[^:]{0,30}:\s*/, '').split(/\s*[/(–]\s*/)[0].trim()];
    let coords = (it.coords ?? []).filter((c) => Array.isArray(c) && Math.abs(c[0]) <= 90 && Math.abs(c[1]) <= 180).map(([a, b]) => [+a, +b]);
    if (it.places?.length) {
      coords = [];
      for (const name of it.places.slice(0, 30)) {
        const [p] = await findPlace(name).catch(() => []);
        if (p) coords.push([p.lat, p.lon]); else missing.push(name);
      }
    }
    if (coords.length) out.push({ kind: it.kind, name: String(it.name ?? '').slice(0, 80), coords, radius_km: Math.min(300, +it.radius_km || 0) || undefined, date: it.date ? String(it.date).slice(0, 20) : undefined });
  }
  if (!out.length) return { ok: false, error: 'nothing to draw', places_not_found: missing };
  addDrawing({ title: String(title).slice(0, 80), items: out, sources: sources.filter((u) => /^https?:\/\//.test(u)).slice(0, 8), t: Date.now() });
  return { ok: true, drawn: out.length, places_not_found: missing.length ? missing : undefined, next: missing.length ? 'Places not found are left out. Do not draw again unless something important is missing (then use coords).' : 'Done drawing, now answer.' };
}

async function buildMod(args) {
  const { id } = await post('/api/mods', args);
  const errors = [], catchErr = (e) => {
    const from = `${e.filename ?? ''} ${e.error?.stack ?? e.reason?.stack ?? ''}`.match(/\/programme\/([^/]+)\//)?.[1];
    if (!from || from === id) errors.push(String(e.reason?.message ?? e.message ?? e.reason ?? e).slice(0, 300));
  };
  addEventListener('error', catchErr); addEventListener('unhandledrejection', catchErr);
  try {
    await loadPrograms();
    paintPrograms();
    const p = programs.find((x) => x.id === id);
    if (!p) return { ok: false, error: 'mod not found after saving' };
    if (!isOn(p)) { await setOn(p, true); paintPrograms(); }
    const own = () => layers.filter((l) => l.id.startsWith(`p-${id}-`));
    for (let i = 0; i < 30 && own().some((l) => !l.loaded && !l.error) && !errorOf(p); i++) await new Promise((ok) => setTimeout(ok, 300));
    await new Promise((ok) => setTimeout(ok, 800));
    const error = errorOf(p), list = own().map((l) => ({ layer: l.name, points: l.count, error: l.error || undefined }));
    const buttons = document.querySelectorAll('#tools-own button').length;
    const ok = !error && !errors.length && list.every((l) => !l.error);
    return { ok, error: error || undefined, runtime_errors: errors.length ? errors.slice(0, 5) : undefined, layers: list, toolbar_buttons: buttons,
      check: ok ? 'It runs. Does it really do what the user wanted (e.g. points > 0 where data is expected)? If not, improve it with build_mod.' : 'Fix the problem and call build_mod again with the same name.' };
  } finally {
    removeEventListener('error', catchErr); removeEventListener('unhandledrejection', catchErr);
  }
}

const MOD_API = `MOD API (main.js is an ES module, browser JavaScript, no imports, no Node):
export default function (ophan) {
  ophan.addLayer({ name, icon, color: '#hex', every: seconds, load: async () => [{ id, lat, lon, name, alt, size, group, info: {key: value}, link }] , groups: [{ id, name, color }] }) // own points on the map, user can switch the layer on/off
  ophan.addButton({ icon, title, onclick }) // a button in the map toolbar for things done on demand
  ophan.every(seconds, async () => {}) // runs now and then every N seconds , for checks
  ophan.notify(title, text, { key, lat, lon }) // notification under the bell + Windows notification. Same key only once per 30 min, so use a key per event
  ophan.items('flights' | 'ships' | 'trains' | 'satellites' | 'cameras') // objects Ophan has loaded now. trains only near the current view! flights: cs (callsign), reg, type, desc, alt (m), gs (m/s), sq; ships: name, sog; trains: name, mode, live, segs[{from,to,dep,arr,sArr}] (delay = arr - sArr in ms)
  await ophan.api(path) // Ophan data anywhere, independent of the view:
    '/api/flights/near?lat=..&lon=..&r=nautical_miles' -> {list:[flight]} live, '/api/flights/world' -> {list} all flights (a few minutes old),
    '/api/trains/view?w=..&s=..&e=..&n=..&level=near' -> {list:[{name:'U2', mode:'SUBWAY', live, segs:[{from, to, dep, arr, sArr}]}]} (times in ms, small box around a city),
    '/api/ships' -> {list}, '/api/alerts' -> {list}, '/api/weather?lat=..&lon=..', '/api/places?q=name' -> [{name, lat, lon}]
  await ophan.fetch(url) // JSON from any public internet address
  ophan.cameras.near(lat, lon, { count, km }) -> [camera]; ophan.cameras.open(camera); await ophan.cameras.frame(camera) -> canvas; await ophan.cameras.detect(camera) -> [{ type, score, x, y, w, h }]; ophan.cameras.screens() -> open camera pictures with vehicles(), mark(id, color), track(id); ophan.cameras.addMenu({ icon, title, onclick({ camera, vehicle }) }) -> own entry in the right-click menu of a vehicle
  ophan.flyTo(lat, lon, heightMeters); ophan.onSelect((obj) => {}); ophan.store.get(k) / ophan.store.set(k, v); ophan.onStop(fn) // clean up
  ophan.viewer, ophan.Cesium // full CesiumJS access for drawing
  ophan.style(css) // change how Ophan looks. Colours are variables on :root: --bg --panel --panel-2 --panel-3 --line --text --muted --accent --accent-bg. Parts: #topbar #sidebar #details #map #tools #zoom #statusbar
  ophan.place('#topbar', element, 'start' | 'end' | 'before' | 'after' | 'instead'); ophan.on(target, event, fn) // own elements and listeners on the page, removed when the mod is turned off
  ophan.replace(object, 'method', (original) => (...args) => original(...args)) // change how a part of Ophan works, e.g. a layer from ophan.layers
}
Things that should always be visible are layers. Things the user starts by click are buttons.
"Tell me / notify me when X happens" for anything the watch tool cannot do: a mod with ophan.every (60-120 s) that checks the data and calls ophan.notify once X is true. Keep mods short and simple.`;

const TOO_BIG = 'A wish for a real new function (a new data source, forecasts, analysis, anything you would have to research first): call too_big at once, alone, and nothing else. Never search the web for a build wish.';
const SMALL = 'A wish about looks or a small comfort (colours, sizes, spacing, moving or hiding parts, a simple button, a simple notification on data Ophan already has): build it as a mod.';
const ROLE = {
  analyst: '',
  both: `First decide what the message is, before you call any tool:
1. A question or request for information: use the map tools and answer.
2. ${SMALL}
3. ${TOO_BIG}`,
  ideas: `Every message is an idea. First decide what it is, before you call any tool. Use the map tools only to look at data you need for the mod.
1. ${SMALL}
2. ${TOO_BIG}`,
};
const BUILD_RULES = `Building a mod: write the code, call build_mod, read the test report. Keep at it: if there is an error, no data, or it does not do what the user wanted, fix it and call build_mod again with the same name, up to 5 times. Do not ask the user in between.
When it works, answer with one short sentence that starts with "${lang === 'de' ? 'Fertig' : 'Done'}:" and says where to find it (map layer or toolbar button). If it still fails after 5 tries, say in one sentence what is missing.
${MOD_API}`;

const system = (as = mode) => `You are the analyst inside Ophan, a live 3D globe that shows flights, ships, trains and buses, satellites, severe weather warnings, public webcams, live news and alerts (emergency squawks, earthquakes, disasters).
Use the tools to look at real data before answering, never invent objects or numbers. Move the map when it helps the user see what you talk about.
Be brief and plain: a few short sentences or a short list, no tables, no markdown headings. Answer in ${lang === 'de' ? 'German' : 'English'}.
For "tell me when / watch / alert me" requests create a watch (find_place first for coordinates) and say in one sentence what it checks.${as === 'analyst' ? '' : ' If add_watch cannot express it (trains, a flight by callsign, ships, weather, news …), build a notifier mod instead. A notifier needs no web research: find_place for the spot, then build it on Ophan live data (ophan.api). For a train at a station check its segment (from/to = station name, dep/arr times) or the distance to the station.'}
Live layers: flights (with airline, maker, model), ships, trains and public transport (long, regio, suburban, subway, tram, bus, coach, ferry), satellites (owner, operator, purpose, maker, orbit), severe weather and official warnings incl. restricted airspace, lightning of the last minutes, rocket launches, world events (news and planned events), webcams (kind: highway, city …), live news channels.
For weather, tornadoes, storms or "where is the military training / restricted airspace" use find_severe (restricted airspace = official FAA notices, say that it covers announced areas only). To show only some objects ("only Lufthansa", "only Starlink", "only Airbus") use filter_layer, for counts use list_filter_values. For rocket launches use list_launches, for lightning find_lightning, for news and events list_events, for wishes like "more culture" or "no sports" set_interest. For "what happened today" list_events alone is enough: answer right after it with the 5 or 6 most important ones and do not draw them, they are on the map already. Reported strikes also show up under the bell by themselves. For live TV news on a topic use find_live_news, then play_news.
For a train or connection between two places ("the train from A to B") use find_trains, not web search.
Ships move only over water. For any ship or fleet route (past, current or planned) use sea_route, never a draw_on_map line between ports. First get the ship's facts from sources (web_search kind wikipedia: displacement, draft, length, speed) and pass draft_m and speed_kn. In the answer name displacement and draft and say whether the water on the way is deep enough. For sea depth or terrain height use elevation.
For current events, history or background that Ophan's live data does not show, research: web_search (news first), read_page for 2-3 good sources, then draw_on_map with place names and the report date. Say briefly what the sources say, how recent they are and that positions are approximate. Name the sources (site and date) in the answer.
Public reporting about wars and conflicts is fine to summarize and draw. Do not invent places or dates that the sources do not give.
You help with situational awareness of public events. Do not help to follow or identify private individuals, also not with mods.
${as === 'analyst' ? '' : `${ROLE[as]}\n${BUILD_RULES}\n`}The current time stands at the end of each question. Always answer in ${lang === 'de' ? 'German, also when the sources are English' : 'English'}.`;

const clean = (s) => (s || '').replace(/<think>[\s\S]*?<\/think>/g, '').replace(/^[\s\S]*<\/think>/, '').trim();

const value = (v) => { v = v.replace(/^\n|\n$/g, ''); try { const j = JSON.parse(v); return typeof j === 'object' || typeof j === 'number' || typeof j === 'boolean' ? j : v; } catch { return v; } };
export const noCalls = (s) => clean((s || '').replace(/<tool_call>[\s\S]*?(<\/tool_call>|$)/g, ''));
const NO_TOOLS = 'You cannot use tools any more. Answer my question now in plain text with what you already found. If you did not find it, say so briefly.';
export function rawCalls(content) {
  const calls = [];
  for (const [, body] of (content || '').matchAll(/<tool_call>([\s\S]*?)(?:<\/tool_call>|$)/g)) {
    const fn = body.match(/<function=([\w-]+)>([\s\S]*?)(?:<\/function>|$)/);
    let name, args;
    if (fn) {
      name = fn[1]; args = {};
      for (const [, k, v] of fn[2].matchAll(/<parameter=([\w-]+)>([\s\S]*?)<\/parameter>/g)) args[k] = value(v);
      if (!fn[0].endsWith('</function>') && !Object.keys(args).length) continue;
    } else {
      try { const j = JSON.parse(body.trim()); name = j.name; args = j.arguments ?? j.parameters ?? {}; } catch { continue; }
    }
    if (name) calls.push({ id: `raw${Date.now().toString(36)}${calls.length}`, type: 'function', function: { name, arguments: JSON.stringify(args) } });
  }
  return calls;
}

const LOOKS = new Set(['view_summary', 'get_selection', 'read_mod']);
async function ask(text, facts = '', as = mode) {
  if (busy || !text.trim()) return;
  history.push({ role: 'user', content: `${text.trim()}${facts}\n\n(Now: ${new Date().toISOString().slice(0, 16)} UTC)` });
  addBubble('user', text.trim());
  const ctl = new AbortController(), status = addBubble('status', '');
  const halted = new Promise((_, no) => ctl.signal.addEventListener('abort', () => no(ctl.signal.reason)));
  halted.catch(() => {});
  busy = ctl; paintInput();
  let now = '', since = Date.now(), asking = false;
  const show = (s) => { if (status.textContent === s) return; const low = log.scrollHeight - log.scrollTop - log.clientHeight < 40; status.textContent = s; if (low) scroll(); };
  const step = (s) => { now = s; since = Date.now(); show(s); };
  const secs = (s) => { const n = Math.round((Date.now() - since) / 1000); return n < 5 ? s : `${s} · ${n} s`; };
  const ticker = setInterval(async () => {
    const d = asking ? await api('/api/ai/live').catch(() => ({})) : {}, pct = d.part == null ? '' : ` ${Math.round(d.part * 100)} %`;
    if (busy !== ctl) return;
    if (!asking || !d.phase) show(secs(now));
    else if (d.phase === 'load') show(secs(t('Loading the AI model…')));
    else if (d.phase === 'learn') show(secs(t('Reading its instructions, only this once…') + pct));
    else if (d.phase === 'read') show(secs(t('Reading…') + pct));
    else show(noCalls(d.text) || secs(t('Writing…')));
  }, 1000);
  const talk = async (messages) => { asking = true; since = Date.now(); try { return await post('/api/ai/chat', { messages: [{ role: 'system', content: system(as) }, ...messages], tools }, ctl.signal); } finally { asking = false; } };
  const building = as !== 'analyst' && !facts && isBuildWish(text), tools = toolsFor(as), begun = Date.now();
  try {
    step(t('Thinking…'));
    const max = as === 'analyst' ? MAX_STEPS : MAX_BUILD_STEPS;
    let builds = 0, repeats = 0;
    const done = new Set();
    for (let i = 0; i < max; i++) {
      const last = !!facts || repeats >= 3 || i === max - 1 || (!builds && Date.now() - begun > MAX_SEARCH);
      history = trim(history);
      let { message } = await talk(last ? [...history, { role: 'user', content: NO_TOOLS }] : history);
      if (last) message = { ...message, tool_calls: undefined };
      if (!message.tool_calls?.length && /<tool_call>/.test(message.content || '')) {
        const calls = last ? [] : rawCalls(message.content), rest = noCalls(message.content);
        if (calls.length) message = { ...message, tool_calls: calls, content: rest };
        else if (!rest) {
          const again = await talk([...history, { role: 'user', content: NO_TOOLS }]);
          message = { role: 'assistant', content: noCalls(again.message?.content) || t('I could not finish this. Please ask again in other words.') };
        } else message = { ...message, content: rest };
      }
      if (last && !noCalls(message.content)) message = { role: 'assistant', content: t('I could not finish this. Please ask again in other words.') };
      if (message.tool_calls?.some((c) => c.function?.name === 'too_big')) {
        const text = t('That is too big for the built-in AI. It is only for cosmetics: colours, sizes, layout. Under Add-ons there is a guide a bigger AI can use to build it.');
        history.push({ role: 'assistant', content: text });
        status.remove();
        addBubble('ai', text).append(h('button', { class: 'chip', type: 'button', onclick: () => openSettings('programs') }, icon('puzzle', 12), t('Open Add-ons')));
        break;
      }
      history.push(message);
      if (!message.tool_calls?.length) { status.remove(); addBubble('ai', noCalls(message.content) || t('(no answer)')); break; }
      for (const call of message.tool_calls) {
        const name = call.function?.name;
        let args = {}, result;
        try { args = JSON.parse(call.function.arguments || '{}'); } catch {}
        if (name === 'build_mod') builds++;
        step(name === 'build_mod' ? (builds > 1 ? t('Improving… (try {n})', { n: builds }) : t('Building…')) : t(TOOL_TEXT[name] ?? 'Working…'));
        const sig = `${name} ${JSON.stringify(args)}`;
        if (done.has(sig) && name !== 'build_mod') { repeats++; result = { error: 'You already made exactly this call, the result is above. Do not repeat it: use what you have, try different words, or answer now.' }; } else {
          try { result = building && ['web_search', 'read_page'].includes(name) ? { error: 'Build wishes need no web research. Needs a new data source or analysis: call too_big now. Small thing: call build_mod now.' } : RUN[name] ? await Promise.race([RUN[name](args), halted]) : { error: 'unknown tool' }; } catch (err) { result = { error: err.message }; }
          if (!result?.error) {
            if (!LOOKS.has(name)) for (const s of done) if (LOOKS.has(s.split(' ')[0])) done.delete(s);
            done.add(sig);
          }
        }
        history.push({ role: 'tool', tool_call_id: call.id, content: JSON.stringify(result).slice(0, 6000) });
        ctl.signal.throwIfAborted();
      }
      step(t('Thinking…'));
      if (i === max - 1) { status.remove(); addBubble('ai', t('I stopped after too many steps.')); }
    }
  } catch (err) {
    status.remove();
    if (err.name !== 'AbortError') addBubble('error', t(err.message));
    history = history.filter((m) => m.role !== 'tool' || history.some((x) => x.tool_calls?.some((c) => c.id === m.tool_call_id)));
    for (const c of history.flatMap((m) => m.tool_calls ?? [])) if (!history.some((m) => m.tool_call_id === c.id)) history.push({ role: 'tool', tool_call_id: c.id, content: '{"error":"stopped by the user"}' });
  } finally {
    clearInterval(ticker); busy = null; paintInput(); refresh();
  }
}
const TOOL_TEXT = {
  web_search: 'Searching the web…', read_page: 'Reading a source…', draw_on_map: 'Drawing on the map…', remove_drawing: 'Removing a drawing…',
  find_trains: 'Looking up trains…', sea_route: 'Planning the sea route…', elevation: 'Checking depth and height…', view_summary: 'Looking at the map…', find_place: 'Looking up the place…', fly_to: 'Moving the map…', search_objects: 'Searching…', select_object: 'Opening…',
  get_selection: 'Reading the selection…', set_layer: 'Switching layers…', find_severe: 'Checking warnings…', list_launches: 'Checking launches…', list_events: 'Checking world events…', find_lightning: 'Checking lightning…', filter_layer: 'Filtering…', list_filter_values: 'Counting…', clear_filters: 'Filtering…', set_group: 'Switching layers…', set_interest: 'Setting interests…', flight_paths: 'Drawing flight paths…', set_borders: 'Changing borders…', nearest_camera: 'Looking for a camera…', find_live_news: 'Looking for news…', play_news: 'Starting the stream…', list_alerts: 'Checking alerts…', add_watch: 'Creating the watch…', list_watches: 'Checking watches…', remove_watch: 'Removing the watch…', read_mod: 'Reading the mod…',
};

let note, starts, log, input, sendBtn, watchBox, setBox, noteBox;
const scroll = () => { log.scrollTop = log.scrollHeight; };
const rich = (text) => text.replace(/^#{1,6}\s+/gm, '').split(/\*\*(.+?)\*\*/g).map((part, i) => (i % 2 ? h('strong', {}, part) : part));
function addBubble(kind, text) {
  const el = h('div', { class: `msg msg-${kind}` }, ...(kind === 'ai' ? rich(text) : [text]));
  log.append(el); scroll(); paintClear();
  return el;
}
const MODES = [['analyst', 'Analyst'], ['both', 'Analyst + ideas'], ['ideas', 'Ideas']];
function modeSelect() {
  const sel = h('select', { class: 'ai-mode', title: t('What the AI does with your message'), 'aria-label': t('Mode'),
    onchange: () => { mode = sel.value; store.set('ai.mode', mode); input.placeholder = placeholder(); note.hidden = mode === 'analyst'; } },
  ...MODES.map(([id, name]) => h('option', { value: id, selected: id === mode }, t(name))));
  return sel;
}
const placeholder = () => t(mode === 'ideas' ? 'Describe your idea…' : mode === 'both' ? 'Ask or describe an idea…' : 'Ask the map…');
function paintInput() {
  sendBtn.replaceChildren(icon(busy ? 'square' : 'send-horizontal', 16));
  sendBtn.title = busy ? t('Stop') : t('Send');
  input.disabled = !!busy;
  $('btn-explain').disabled = !!busy;
  paintClear();
}

async function paintWatches() {
  let list = [];
  try { ({ list } = await api('/api/watches')); } catch {}
  watchBox.hidden = !list.length;
  watchBox.replaceChildren(h('div', { class: 'ai-sub' }, icon('eye', 14), t('Watches')),
    ...list.map((w) => h('div', { class: 'watch' },
      h('div', { class: 'watch-text' }, h('strong', {}, w.title), h('div', { class: 'muted' }, watchLine(w))),
      h('button', { class: 'icon-btn', type: 'button', title: t('Delete watch'), 'aria-label': t('Delete watch'), onclick: async () => { await post('/api/watches/remove', { id: w.id }); paintWatches(); refreshAlerts(); } }, icon('trash-2', 14)))));
}
function paintNotes(list) {
  noteBox.hidden = !list.length;
  noteBox.replaceChildren(h('div', { class: 'ai-sub' }, icon('map-pin', 14), t('AI notes on the map')),
    ...list.map((g) => h('div', { class: 'watch' },
      h('div', { class: 'watch-text' }, h('strong', {}, g.title), h('div', { class: 'muted' }, [t('{n} marks', { n: g.items.length }), ...g.sources.map((u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return null; } })].filter(Boolean).join(' · '))),
      h('button', { class: 'icon-btn', type: 'button', title: t('Delete'), 'aria-label': t('Delete'), onclick: () => removeDrawing(g.title) }, icon('trash-2', 14)))));
}
function watchLine(w) {
  const where = w.area ? t('{km} km around {place}', { km: fmt(w.area.km), place: w.place || `${fmt(w.area.lat, 2)}, ${fmt(w.area.lon, 2)}` }) : t('worldwide');
  if (w.type === 'aircraft') return [t('Aircraft'), w.callsign, w.aircraftType, w.circling && t('circling'), w.maxAlt != null && t('below {m} m', { m: fmt(w.maxAlt) }), where].filter(Boolean).join(' · ');
  if (w.type === 'quake') return [t('Earthquakes from M {mag}', { mag: fmt(w.minMag, 1) }), where].join(' · ');
  return [t(w.minLevel === 'red' ? 'Red disasters' : 'Disasters'), where].join(' · ');
}

function paintSettings() {
  if (!state || !setBox) return;
  const s = state, e = s.engine, rows = [];
  const save = async (patch) => { try { await post('/api/ai/settings', patch); } catch (err) { alertLine(t(err.message)); } await refresh(); };
  if (s.provider !== 'builtin' && !switched) { switched = true; save({ aiProvider: 'builtin' }); return; }
  const kind = e.kind, md = s.modelDownload;
  rows.push(h('div', { class: 'set-label' }, t('Model')));
  for (const m of s.catalog) {
    const file = s.models.find((x) => x.catalog === m.id), on = !!file && file.id === e.model;
    const pc = md?.id === m.id ? Math.min(99, Math.floor((md.done / md.total) * 100)) : null;
    rows.push(h('div', { class: `model-row${on ? ' on' : ''}` },
      h('div', { class: 'model-text' }, h('strong', {}, m.name), h('span', { class: 'muted' }, t('{gb} GB', { gb: fmt(m.gb, 0) }))),
      pc != null ? h('div', { class: 'ai-progress small' }, h('div', { style: `width:${pc}%` }), h('span', {}, `${pc} %`))
        : file ? h('button', { class: 'chip', type: 'button', 'aria-pressed': String(on), onclick: () => !on && save({ aiEngineModel: file.id }) }, on ? t('In use') : t('Use'))
          : h('button', { class: 'chip', type: 'button', disabled: !!md, onclick: () => post('/api/ai/model', { id: m.id }).then(refresh, (err) => alertLine(err.message)) }, icon('download', 12), t('Download'))));
  }
  if (s.modelError) rows.push(h('div', { class: 'error' }, t(s.modelError)));
  rows.push(h('div', { class: 'set-label' }, t('Engine')));
  if (!e.installed[kind]) {
    const dl = e.download;
    rows.push(dl ? h('div', { class: 'ai-progress' }, h('div', { style: `width:${Math.round((dl.done / dl.total) * 100)}%` }), h('span', {}, t('Downloading engine… {p} %', { p: Math.min(99, Math.round((dl.done / dl.total) * 100)) })))
      : h('button', { class: 'btn primary', type: 'button', onclick: () => post('/api/ai/install', { kind }).then(refresh) }, icon('download', 14), t('Download engine ({mb} MB)', { mb: e.sizes[kind] })));
    if (e.downloadError) rows.push(h('div', { class: 'error' }, t(e.downloadError)));
  } else {
    rows.push(h('div', { class: 'set-row' }, h('span', { class: 'name' }, e.running ? t('Running ({kind})', { kind: kind.toUpperCase() }) : e.starting ? t('Starting…') : t('Starts with your first question')),
      h('div', { class: 'set-ctl' }, e.running && h('button', { class: 'chip', type: 'button', onclick: () => post('/api/ai/stop').then(refresh) }, t('Stop')))));
  }
  if (e.error) rows.push(h('div', { class: 'error' }, e.error));
  rows.push(h('div', { class: 'set-label' }, t('On start')),
    h('label', { class: 'ai-toggle' }, h('input', { type: 'checkbox', checked: s.briefing, onchange: (ev) => save({ aiBriefing: ev.target.checked ? '1' : '' }) }),
      h('span', {}, t('Short briefing when Ophan starts'))));
  setBox.replaceChildren(...rows);
}
let switched = false;
const alertLine = (msg) => { setBox.prepend(h('div', { class: 'error' }, t(msg))); };

async function refresh() {
  try { state = await api('/api/ai'); } catch { return; }
  if (!$('settings').hidden && store.get('settings.sec') === 'ai') paintSettings();
  const e = state.engine, waiting = e.download || e.starting || state.modelDownload;
  if (waiting && !poll) poll = setInterval(refresh, 1000);
  if (!waiting && poll) { clearInterval(poll); poll = null; }
  const ready = e.installed[e.kind] && e.model;
  $('ai-setup-hint').hidden = !!ready;
  document.body.classList.toggle('ai-ready', !!ready);
}

let clearBtn;
const paintClear = () => { if (clearBtn) clearBtn.hidden = !log.children.length || !!busy; if (starts) starts.hidden = !!log.children.length; };
const askMode = () => (mode === 'ideas' ? 'both' : mode);
const STARTS = ['What happened in the world today?', 'What do I see here right now?', 'Where is the worst weather?'];
function explain() {
  const { layer, it } = selection;
  if (!layer || busy) return;
  setFold('sidebar', false);
  ask(t('Explain simply: {name}', { name: layer.resultName?.(it) ?? layer.label(it) }), `\n\nExplain it in 2 to 4 short sentences for someone without background knowledge. Begin with what it is or what happened, and use everyday words instead of difficult ones. Say only what these data say: no guesses about causes, consequences or how things go on, no conclusion at the end. Do not call tools and do not build anything: ${JSON.stringify(RUN.get_selection()).slice(0, 4000)}`, askMode());
}
function clearChat() {
  if (busy) return;
  history = [];
  log.replaceChildren();
  paintClear();
  input.focus();
}

let warmed = 0;
function warm() {
  const e = state?.engine;
  if (state?.provider !== 'builtin' || !e?.model || !e.installed[e.kind] || Date.now() - warmed < 5 * 60e3) return;
  warmed = Date.now();
  post('/api/ai/warm', { messages: [{ role: 'system', content: system() }], tools: toolsFor(mode) }).catch(() => {});
}

export function initAnalyst() {
  const panel = $('panel-analyst');
  log = h('div', { class: 'ai-log', 'aria-live': 'polite' });
  input = h('textarea', { class: 'field ai-input', rows: 2, placeholder: placeholder(), 'aria-label': t('Question'), oninput: warm,
    onkeydown: (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); const v = input.value; input.value = ''; ask(v); } } });
  sendBtn = h('button', { class: 'icon-btn ai-send', type: 'button', onclick: () => { if (busy) busy.abort(); else { const v = input.value; input.value = ''; ask(v); } } });
  clearBtn = h('button', { class: 'icon-btn ai-clear', type: 'button', title: t('Clear chat'), 'aria-label': t('Clear chat'), hidden: true, onclick: clearChat }, icon('trash-2', 14));
  watchBox = h('div', { class: 'ai-watches', hidden: true });
  setBox = $('ai-settings-slot');
  const hint = h('button', { id: 'ai-setup-hint', class: 'btn wide', type: 'button', hidden: true, onclick: () => openSettings('ai') }, icon('sparkles', 14), t('Set up the AI first'));
  note = h('div', { class: 'ai-note', hidden: mode === 'analyst' }, t('Ideas are only for cosmetics: colours, sizes, layout'));
  starts = h('div', { class: 'ai-starts' }, ...STARTS.map((s) => h('button', { class: 'chip', type: 'button', onclick: () => ask(t(s), '', askMode()) }, t(s))));
  addEventListener('ophan:explain', explain);
  panel.append(h('div', { class: 'ai-head' }, icon('sparkles', 14), h('span', {}, t('Analyst'))), hint, log,
    noteBox = h('div', { class: 'ai-watches', hidden: true }), watchBox,
    starts, h('div', { class: 'ai-ask' }, h('div', { class: 'ai-box' }, input, h('div', { class: 'ai-bar' }, modeSelect(), h('span', { class: 'gap' }), clearBtn, sendBtn)), note));
  document.addEventListener('ophan:settings', (e) => { if (e.detail === 'ai') { paintSettings(); refresh(); } });
  paintInput();
  paintWatches();
  onDrawings(paintNotes); paintNotes(drawings());
  refresh().then(() => {
    if (state?.briefing) setTimeout(() => ask(t('Give me a short briefing: the most important alerts right now, in three sentences.'), '', askMode()), 15_000);
  });
  setInterval(() => { if (!document.hidden) paintWatches(); }, 60_000);
}
