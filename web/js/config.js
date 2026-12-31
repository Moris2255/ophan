import { t } from './i18n.js';

export const CONFIG = {
  start: { lon: 10, lat: 42, height: 14_000_000 },

  control: {
    zoomSpeed: 0.3,
    zoomGlide: 90,
    panGlide: 220,
    minDistance: 120, maxDistance: 45_000_000,
    centerFrom: 6_000_000,
    maxTilt: 12,
    tiltFull: 500_000, tiltNone: 5_000_000,
    overGround: 25, groundGlide: 160,
  },

  relief: {
    terrain: 'https://elevation3d.arcgis.com/arcgis/rest/services/WorldElevation3D/Terrain3D/ImageServer',
    credit: t('Houses: © OpenStreetMap contributors, Microsoft, Google, Esri'),
    near: 20_000, lift: 400_000, hint: 300_000, tilt: 40, idle: 60_000,
  },

  layersOn: { flights: true, ships: true, satellites: true, trains: true, cameras: true, severe: true, lightning: true, launches: true, events: false },

  colors: {
    space: '#0B0E13',
    flights: '#FBD065', flightsGround: '#B8A67A',
    ships: '#72CA9B', tanker: '#FA999C', passenger: '#8ABBFF', shipOther: '#C5CBD3',
    trains: '#EC9A3C', trainsRegio: '#C87619', trainsSuburban: '#3FA34D', trainsSubway: '#3A7BD5', trainsTram: '#D6453D', bus: '#9B6BC6', coach: '#7A86A8', ferry: '#2BA5B8',
    tornado: '#B33DD1', tropical: '#8F3FD9', thunder: '#E0A21B', flood: '#2F7FD6', wind: '#3AA3A0', winter: '#6FA8DC', heat: '#E2562D', volcano: '#A8452E', drought: '#B58A3A', fog: '#8A929E', airspace: '#D94C7A', otherWarn: '#7D8794', radar: '#3E9BE0',
    boltFew: '#C9A227', boltMany: '#E5812B', boltHeavy: '#D93A3A', launchFixed: '#2E9E6B', launchOpen: '#6F7B8C', launchDone: '#7A5AC8',
    eventConflict: '#C23B3B', eventMilitary: '#7E8B3D', eventAccident: '#D9772B', eventPolitics: '#4A6FB5', eventCrime: '#7B6A58', eventCulture: '#B2489A', eventSport: '#3C9A5F', eventScience: '#2E9AA8', eventBusiness: '#A08A2E',
    station: '#FFFFFF', nav: '#8ABBFF', earth: '#72CA9B', starlink: '#9881F3', satOther: '#8F99A8',
    cameras: '#2D72D2',
    selection: '#4C90F0', route: '#8ABBFF', tool: '#FF6B6B',
  },

  altitude: [[0, '#9A4FD6'], [3000, '#6A7DF5'], [6000, '#38A9E4'], [9000, '#3FCDBB'], [12000, '#B8F2A2']], altitudeGuess: '#C9D1DC',

  size: { flights: 24, ships: 18, trains: 20, cameras: 20, lightning: 16, events: 25 },

  basemaps: {
    satellite: {
      name: t('Satellite'), maxZoom: 19, tone: { brightness: 0.75, contrast: 1.05, saturation: 0.85 },
      url: 'https://{s}.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
      credit: t('Imagery: Esri, Maxar, Earthstar Geographics'),
      poles: ['#0f4f60', '#f5f8fe'], houses: '#98A0A8',
    },
    dark: {
      name: t('Dark'), maxZoom: 16, tone: { brightness: 0.75, contrast: 1.1, saturation: 1 }, labels: 'dark',
      url: 'https://{s}.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}',
      credit: t('Map: Esri, HERE, Garmin, © OpenStreetMap'),
      poles: ['#232227', '#3d3d3f'], houses: '#4C535C',
    },
    streets: {
      name: t('Streets'), maxZoom: 19, tone: { brightness: 0.85, contrast: 1, saturation: 0.8 }, labels: null,
      url: 'https://{s}.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}',
      credit: t('Map: Esri, HERE, Garmin, © OpenStreetMap'),
      poles: ['#a8dff4', '#fdfefe'], houses: '#B4AFA6',
    },
  },
  labels: {
    standard: {
      maxZoom: 19, credit: t('Places: Esri'),
      url: 'https://{s}.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}',
    },
    dark: {
      maxZoom: 16, credit: t('Places: Esri'),
      url: 'https://{s}.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}',
    },
    standardPlain: { maxZoom: 18, credit: t('Places: © CARTO, © OpenStreetMap'), url: 'https://basemaps.cartocdn.com/rastertiles/light_only_labels/{z}/{x}/{y}.png' },
    darkPlain: { maxZoom: 18, credit: t('Places: © CARTO, © OpenStreetMap'), url: 'https://basemaps.cartocdn.com/rastertiles/dark_only_labels/{z}/{x}/{y}.png' },
  },

  distance: {
    flightsLive: 3_500_000,
    trains: 2_500_000,
    trainsRegio: 600_000,
    trainsCity: 150_000,
  },

  poll: { flightsWorld: 4_000, flightsNear: 6_000, ships: 20_000, trainsGps: 20_000, trainsView: 60_000 },

  maxLabels: 150,
  inFront: 40_000,
};
