// Dein Programm. Ändern, speichern, in Ophan auf „Reload“ klicken.
export default function (ophan) {
  // Punkte auf der Karte, mit eigener Zeile unter „Layers“
  ophan.addLayer({
    name: "NAME",
    icon: 'map-pin',
    color: '#238551',
    load: async () => [
      { id: 1, lat: 52.5163, lon: 13.3777, name: 'Brandenburg Gate', info: { City: 'Berlin' } },
      { id: 2, lat: 48.8584, lon: 2.2945, name: 'Eiffel Tower', info: { City: 'Paris' } },
    ],
  });

  // Knopf in der Werkzeugleiste
  ophan.addButton({ icon: 'map-pin', title: 'Fly to Berlin', onclick: () => ophan.flyTo(52.5163, 13.3777, 5000) });
}
