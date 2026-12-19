import { t } from './i18n.js';
// ╔══════════════════════════════════════════════════════════════╗
// ║  FEINTUNING: Verhalten, Farben der Symbole, Karten            ║
// ║  Farben der Oberfläche stehen in css/theme.css                ║
// ╚══════════════════════════════════════════════════════════════╝

export const CONFIG = {
  // Wo die Kamera beim Start steht (Höhe in Metern)
  start: { lon: 10, lat: 42, height: 14_000_000 },

  // Steuerung der Kamera
  control: {
    zoomSpeed: 0.3, // Zoom pro Raste am Mausrad (0.2 = langsam, 0.5 = schnell)
    zoomGlide: 90, // wie lange der Zoom nachgleitet (Millisekunden)
    panGlide: 220, // wie lange die Kugel nach dem Ziehen nachläuft
    minDistance: 120, maxDistance: 45_000_000, // so nah und so weit geht es (Meter)
    centerFrom: 6_000_000, // ab hier zoomt man auf die Mitte statt auf den Mauszeiger
    maxTilt: 12, // flachster Blick nach dem Kippen (Grad über dem Boden)
    tiltFull: 500_000, tiltNone: 5_000_000, // bis hier frei kippen, ab hier immer senkrecht
  },

  // Was beim allerersten Start an ist. Danach merkt sich die App deine Auswahl.
  layersOn: { flights: true, ships: true, satellites: true, trains: true, cameras: true, severe: true },

  // Farben der Symbole auf der Karte
  colors: {
    space: '#0B0E13', // hinter der Erde
    flights: '#FBD065', flightsGround: '#B8A67A',
    ships: '#72CA9B', tanker: '#FA999C', passenger: '#8ABBFF', shipOther: '#C5CBD3',
    trains: '#EC9A3C', trainsRegio: '#C87619', trainsSuburban: '#3FA34D', trainsSubway: '#3A7BD5', trainsTram: '#D6453D', bus: '#9B6BC6', coach: '#7A86A8', ferry: '#2BA5B8',
    // Unwetter (layers/severe.js), Farbe der Kachel je Art. Umrisse haben die Farbe der Stufe (SEVERITY dort).
    tornado: '#B33DD1', tropical: '#8F3FD9', thunder: '#E0A21B', flood: '#2F7FD6', wind: '#3AA3A0', winter: '#6FA8DC', heat: '#E2562D', volcano: '#A8452E', drought: '#B58A3A', fog: '#8A929E', airspace: '#D94C7A', otherWarn: '#7D8794', radar: '#3E9BE0',
    station: '#FFFFFF', nav: '#8ABBFF', earth: '#72CA9B', starlink: '#9881F3', satOther: '#8F99A8',
    cameras: '#2D72D2',
    selection: '#4C90F0', route: '#8ABBFF', tool: '#FF6B6B',
  },

  // Größe der Symbole in Pixeln
  size: { flights: 24, ships: 18, trains: 20, cameras: 20 },

  // Kartenbilder. tone: Helligkeit/Kontrast/Sättigung (1 = unverändert).
  // labels: welche Beschriftung darüber liegt (Standard: 'standard', null = keine)
  basemaps: {
    satellite: {
      name: t('Satellite'), maxZoom: 19, tone: { brightness: 0.75, contrast: 1.05, saturation: 0.85 },
      url: 'https://services.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
      credit: t('Imagery: Esri, Maxar, Earthstar Geographics'),
      poles: ['#0f4f60', '#f5f8fe'], // Farbe am Rand des Bildes (Nord, Süd), füllt die Polkappen
    },
    dark: {
      name: t('Dark'), maxZoom: 16, tone: { brightness: 0.75, contrast: 1.1, saturation: 1 }, labels: 'dark',
      url: 'https://services.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}',
      credit: t('Map: Esri, HERE, Garmin, © OpenStreetMap'),
      poles: ['#232227', '#3d3d3f'],
    },
    streets: {
      name: t('Streets'), maxZoom: 19, tone: { brightness: 0.85, contrast: 1, saturation: 0.8 }, labels: null, // Namen sind schon im Bild
      url: 'https://services.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}',
      credit: t('Map: Esri, HERE, Garmin, © OpenStreetMap'),
      poles: ['#a8dff4', '#fdfefe'],
    },
  },
  // Beschriftung (Orte, Grenzen) als eigene Schicht darüber
  labels: {
    standard: {
      maxZoom: 19, credit: t('Places: Esri'),
      url: 'https://services.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}',
    },
    dark: {
      maxZoom: 16, credit: t('Places: Esri'),
      url: 'https://services.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}',
    },
    // Nur Ortsnamen, ohne Grenzen (für „nur Staatsgrenzen“ oder „keine Grenzen“)
    standardPlain: { maxZoom: 18, credit: t('Places: © CARTO, © OpenStreetMap'), url: 'https://basemaps.cartocdn.com/rastertiles/light_only_labels/{z}/{x}/{y}.png' },
    darkPlain: { maxZoom: 18, credit: t('Places: © CARTO, © OpenStreetMap'), url: 'https://basemaps.cartocdn.com/rastertiles/dark_only_labels/{z}/{x}/{y}.png' },
  },

  // Ab welcher Entfernung (Meter) mehr Details kommen
  distance: {
    flightsLive: 3_500_000, // Flüge alle paar Sekunden statt alle 15 min
    trains: 2_500_000, // Züge nach Fahrplan laden
    trainsRegio: 600_000, // ... auch Regionalzüge
    trainsCity: 150_000, // ... auch S-Bahn, U-Bahn, Tram, Busse, Fähren
  },

  // Wie oft neue Daten geholt werden (Millisekunden).
  // Bitte nicht viel kleiner machen, sonst sperren uns die kostenlosen Dienste.
  poll: { flightsWorld: 60_000, flightsNear: 6_000, ships: 20_000, trainsGps: 20_000, trainsView: 60_000 },

  maxLabels: 150, // Namen neben Symbolen, pro Ebene
};
