// Beispiel-Programm: holt Daten aus dem Internet und zeigt sie als eigene Ebene.
const URL = 'https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/2.5_day.geojson';

export default function (ophan) {
  ophan.addLayer({
    name: 'Erdbeben',
    icon: 'activity',
    every: 300, // Sekunden bis zum nächsten Laden
    groups: [
      { id: 'small', name: 'Unter Stärke 5', color: '#c87619' },
      { id: 'big', name: 'Ab Stärke 5', color: '#cd4246' },
    ],
    async load() {
      const data = await ophan.fetch(URL);
      return data.features.map(({ id, properties: p, geometry: g }) => ({
        id,
        lon: g.coordinates[0],
        lat: g.coordinates[1],
        name: `${p.mag.toFixed(1)} ${p.place}`,
        group: p.mag >= 5 ? 'big' : 'small',
        size: 12 + p.mag * 2.5,
        info: {
          Stärke: p.mag.toFixed(1),
          Tiefe: `${Math.round(g.coordinates[2])} km`,
          Zeit: new Date(p.time).toLocaleString('de-DE'),
          Quelle: 'USGS',
        },
        link: p.url,
      }));
    },
  });
}
