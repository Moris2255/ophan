// Dein Programm. Ändern, speichern, in Orbis auf „Neu laden“ klicken.
export default function (orbis) {
  // Punkte auf der Karte, mit eigener Zeile unter „Ebenen“
  orbis.addLayer({
    name: "NAME",
    icon: 'map-pin',
    color: '#238551',
    load: async () => [
      { id: 1, lat: 52.5163, lon: 13.3777, name: 'Brandenburger Tor', info: { Stadt: 'Berlin' } },
      { id: 2, lat: 48.8584, lon: 2.2945, name: 'Eiffelturm', info: { Stadt: 'Paris' } },
    ],
  });

  // Knopf in der Werkzeugleiste
  orbis.addButton({ icon: 'map-pin', title: 'Nach Berlin fliegen', onclick: () => orbis.flyTo(52.5163, 13.3777, 5000) });
}
