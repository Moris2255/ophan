# Eigene Programme in Orbis

Links gibt es den Reiter **Programme**. Jedes Programm ist ein Unterordner von `C:\Users\<dein Name>\Orbis\Programme`.

## Drei Arten

| Art | Was passiert | So geht es |
|---|---|---|
| **Fertiges Programm** (EXE, BAT, Python, Verknüpfung) | startet als eigenes Fenster | „Hinzufügen“ klicken und Datei auswählen |
| **Webseite oder Spiel** (HTML) | öffnet sich als Fenster über der Karte | „Hinzufügen“ klicken und HTML-Datei auswählen |
| **Karten-Skript** (JavaScript) | zeigt eigene Daten auf der Weltkugel, mit eigener Ebene | „Neu“ klicken, Name eingeben, `main.js` bearbeiten |

Beim Hinzufügen bleibt dein Programm, wo es ist. Orbis merkt sich nur den Weg dorthin.
Nach Änderungen auf „Neu laden“ klicken (runder Pfeil). Zum Entfernen den Unterordner löschen.

**Achtung:** Karten-Skripte und gestartete Programme dürfen alles, was du auch darfst. Nur eigene oder vertrauenswürdige benutzen.

## programm.json

Alles ist freiwillig. Ohne Datei nimmt Orbis `index.html` als Fenster oder `main.js` als Skript.

```json
{
  "name": "Mein Programm",
  "description": "Kurzer Satz dazu",
  "icon": "rocket",
  "view": "index.html",
  "script": "main.js",
  "start": "tool.exe",
  "root": "C:\\Pfad\\zum\\Programm",
  "hosts": ["api.beispiel.de"],
  "width": 600,
  "height": 400
}
```

- `view`: Seite fürs Fenster, Datei oder Adresse (`http://127.0.0.1:3000` geht auch)
- `start`: Programm oder Adresse für den Knopf „Starten“
- `root`: wo die Dateien liegen, falls nicht im selben Ordner
- `hosts`: Server, von denen das Skript mit `orbis.fetch` Daten holen darf
- `icon`: Namen stehen in `web/js/icons.js`, zum Beispiel `rocket`, `star`, `flag`, `bell`, `car`, `cloud`

## Karten-Skript

```js
export default function (orbis) {
  orbis.addLayer({
    name: 'Meine Orte',
    icon: 'star',
    color: '#238551',
    every: 60, // Sekunden bis zum nächsten Laden
    load: async () => [
      { id: 1, lat: 52.52, lon: 13.40, name: 'Berlin', info: { Einwohner: '3,9 Mio.' }, link: 'https://www.berlin.de' },
    ],
  });
}
```

Ein Punkt braucht `id`, `lat` und `lon`. Dazu gehen `name`, `alt` (Höhe in Metern), `size`, `group`, `info`, `image` und `link` (beide mit https).
Die Ebene ist automatisch in der Liste, in der Suche und rechts in der Auswahl.

| Befehl | Macht |
|---|---|
| `orbis.addLayer({...})` | neue Ebene, mit `groups: [{ id, name, color }]` auch mit Untergruppen |
| `orbis.addButton({ icon, title, onclick })` | Knopf bei den Werkzeugen |
| `orbis.flyTo(lat, lon, höhe)` | Kamera fliegt hin |
| `orbis.fetch(url)` | Daten holen (JSON), mit `{ type: 'text' }` als Text |
| `orbis.onSelect(fn)` | wird bei jedem Klick auf ein Objekt gerufen, `null` heißt nichts ausgewählt |
| `orbis.store.get(name)` / `.set(name, wert)` | etwas merken |
| `orbis.openWindow()` | das Fenster aus `view` öffnen |
| `orbis.onStop(fn)` | aufräumen, wenn das Programm ausgeschaltet wird |
| `orbis.viewer`, `orbis.Cesium` | voller Zugriff auf die Karte ([Cesium-Anleitung](https://cesium.com/learn/cesiumjs/ref-doc/)) |

Ein fertiges Beispiel ist das Programm „Erdbeben“, das beim ersten Start angelegt wird.
