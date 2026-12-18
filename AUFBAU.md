# So ist Ophan aufgebaut und so baust du etwas ein

Diese Datei ist die feste Bauanleitung. Wer etwas einbaut (du selbst, Claude oder ein anderes Modell), hält sich an sie.
Eigene kleine Programme ohne Eingriff in den Code: siehe [PROGRAMME.md](PROGRAMME.md).

## Das Prinzip in einem Satz

Ein kleiner **Server** (`server/`) holt alle Daten aus dem Internet und reicht sie an die **Oberfläche** (`web/`) weiter. Die Oberfläche zeichnet sie als **Ebenen** auf die Weltkugel. `electron.js` macht daraus ein Fenster und die EXE.

```
Internet ──> server/sources/*.js ──> server/server.js (/api/...) ──> web/js/layers/*.js ──> Weltkugel
                                                                    web/js/ui/*.js     ──> Leisten links, oben, rechts
```

## Wo was liegt

| Ordner / Datei | Aufgabe |
|---|---|
| `electron.js` | Fenster, Start des Servers, Umzug alter Daten |
| `server/server.js` | alle Adressen (`/api/...`), liefert die Oberfläche aus, hört nur auf 127.0.0.1 |
| `server/util.js` | `get()` zum Abrufen, `cached()` zum Zwischenspeichern, `report()` für den Status je Quelle |
| `server/sources/` | eine Datei je Datenquelle (Flüge, Schiffe, Züge, Satelliten, Kameras, Wetter, Meldungen) |
| `server/vision.js` | Erkennungsmodell bereitstellen, Kamerabilder und Live-Streams durchreichen |
| `server/programs.js` | eigene Programme (Plug-ins) finden, starten, prüfen |
| `server/ai.js` | KI-Analyst: eingebaute Engine (llama.cpp laden, starten, stoppen), Modelle auf der Platte finden, Anfragen an Engine, LM Studio/Ollama oder NVIDIA weiterreichen |
| `server/watch.js` | Wachen: eigene Regeln, jede Minute geprüft, Treffer gehen über `alerts.js` in die Glocke |
| `web/index.html` | Gerüst der Oberfläche |
| `web/css/theme.css` | **alle** Farben, Größen, Abstände. Nur hier ändern, nicht im restlichen CSS |
| `web/css/app.css` | Aufbau der Leisten |
| `web/js/config.js` | Symbolfarben, Startposition, Kamerasteuerung, Ladeabstände |
| `web/js/globe.js` | die Weltkugel (Cesium) |
| `web/js/control.js` | Maus, Zoom, Kameraflüge, Verfolgen |
| `web/js/selection.js` | Anklicken, Hinfliegen, Verfolgen |
| `web/js/layers/` | eine Datei je Ebene, `layer.js` ist die gemeinsame Grundlage, `index.js` die Liste |
| `web/js/ui/` | linke Leiste, Suche, Werkzeuge, rechte Leiste, Kamerabild, Wetter, Meldungen (Glocke), KI-Analyst (`analyst.js`: Chat, Werkzeuge der KI, Wachen, Einstellungen) |
| `web/js/i18n.js` | Sprache: `t('…')` und die deutschen Texte |
| `web/js/vision/` | Kamera-Analyse: `worker.js` rechnet auf der Grafikkarte, `vision.js` zeichnet Rahmen und Nummern |
| `web/js/icons.js` | Symbole (Lucide). Neues Symbol: dort eintragen |
| `test/ophan.test.js`, `test/ki.test.js` | Tests, laufen mit `npm test` |
| `vorlagen/` | Vorlagen für eigene Programme |

## Was willst du einbauen?

### 1. Etwas Eigenes ausprobieren (Ebene, Knopf, Fenster) → eigenes Programm

Der schnellste Weg, ohne den Code von Ophan anzufassen. Ordner in `~/Ophan/Programme` anlegen, `main.js` hinein, in der App auf „Reload“. Alles Weitere steht in [PROGRAMME.md](PROGRAMME.md).
Wenn es sich bewährt hat, kann man es später fest einbauen (Punkt 2).

### 2. Neue fest eingebaute Datenquelle mit Ebene

1. **Quelle** `server/sources/<name>.js` anlegen. Vorlage: `ships.js`. Die Datei
   - holt mit `get(url)` und speichert mit `cached(schlüssel, gültigkeit, laden)`, damit die Quelle nicht überlastet wird,
   - meldet sich mit `report(id, { name, what, every, link })` im Reiter „Sources“,
   - gibt nur einfache Objekte zurück: `{ id, g, name, lat, lon, ... }`. `g` ist die Gruppe (für Ein/Aus).
2. **Adresse** in `server/server.js` bei `API` eintragen, z. B. `'/api/wetter': () => wetter.list()`.
3. **Ebene** `web/js/layers/<name>.js` anlegen. Vorlage: `cameras.js` für Dinge, die stillstehen, `ships.js` für Dinge, die sich bewegen. Pflicht sind
   - `start()`: Daten holen (`poll(this, abstand, async () => …)`) und je Objekt `this.put(id, daten)`,
   - `details(it)`: was rechts unter „Selection“ steht (`title`, `subtitle`, `head`, `rows`, optional `media`).
4. In `web/js/layers/index.js` eintragen. Liste links, Zähler oben, Suche, Anklicken und Verfolgen gehen dann von selbst.
5. Farbe der Gruppe in `web/js/config.js` bei `colors` festlegen.
6. Einen Test in `test/ophan.test.js` ergänzen, wenn die Quelle etwas umrechnet (wie `parseNz` bei den Kameras).

### 3. Neue Kamera-Quelle

In `server/sources/cameras.js` eine Funktion schreiben, die eine Liste von `cam(gruppe, id, name, lat, lon, { place, refresh, by, images, video, stream })` liefert, und sie unten in `SOURCES` eintragen. Gruppe in `web/js/layers/cameras.js` ergänzen.
- `images`: Standbilder (`[{ label, url }]`), `refresh` = alle wie viele Sekunden neu
- `video`: kurzer MP4-Clip, `stream`: Live-Stream (`.m3u8`)
- Nur Kameras, die eine Behörde oder der Betreiber **selbst offiziell veröffentlicht**. Keine gefundenen oder ungeschützten privaten Kameras.
- Die Analyse funktioniert dann automatisch, weil der Server die Bilder durchreicht (erlaubt sind nur Server, die in den Kameralisten vorkommen).

### 4. Kamera-Analyse erweitern

- Welche Dinge erkannt werden und ab welcher Sicherheit: `KEEP` in `web/js/vision/worker.js` (Nummern = COCO-Klassen des Modells).
- Namen und Farben der Rahmen: `NAME` und `COLOR` in `web/js/vision/vision.js`.
- Anderes Modell: `MODEL` in `server/vision.js` (Adresse, Größe, Prüfsumme). Es muss eine **freie Lizenz** haben (Apache 2.0 oder MIT). Nicht Ultralytics-YOLO (AGPL), das macht beim Verkaufen Ärger.
- **Grenzen, die bleiben:** keine Gesichtserkennung, keine Kennzeichen lesen, keine Personen oder bestimmte Fahrzeuge über mehrere Kameras hinweg verfolgen. Zählen und Rahmen innerhalb einer Kamera ja.

### 5. KI-Analyst erweitern

- **Neues Werkzeug für die KI:** in `web/js/ui/analyst.js` bei `TOOLS` beschreiben (Name, kurzer englischer Satz, Parameter) und bei `RUN` umsetzen. Antwort klein halten (wenige Felder, wenige Beispiele), sonst wird das Modell langsam. Text für die Statuszeile in `TOOL_TEXT`.
- **Neue Art von Wache:** in `server/watch.js` bei `cleanRule()` die Felder übernehmen und in `check()` prüfen, im Werkzeug `add_watch` die Parameter ergänzen, in `watchLine()` die Zeile für die Liste.
- **Ideenbauer:** `BUILD_TOOLS`, `buildMod()` (Testbericht) und `MOD_API` (was die KI über Mods weiß) in `analyst.js`; gespeichert wird über `writeMod()` in `server/programs.js` (nur eigene Mods mit `"madeBy": "Ophan AI"` werden überschrieben). Neue Möglichkeit für Mods: in `toolkit()` (`web/js/programs.js`) und in `MOD_API` eintragen.
- **Modell zum Herunterladen:** Eintrag in `CATALOG` (`server/ai.js`) mit Hugging-Face-Repo, Dateien, Größe und sha256.
- **Andere Engine-Version:** `TAG` und die Prüfsummen in `ENGINES` (`server/ai.js`), aus den Releases von ggml-org/llama.cpp.
- **Grenze:** Überblick über öffentliche Ereignisse ja, einzelne Menschen verfolgen oder erkennen nein. Das steht auch in der Anweisung an das Modell (`system()`).

### 6. Aussehen ändern

- Farben, Größen, Abstände: nur `web/css/theme.css`. Ein Design für alles, keine Sonderfarben in einzelnen Dateien.
- Symbole der Ebenen: `web/js/symbols.js` und `web/js/icons.js`.
- Der Look ist dunkel und ruhig („Surveillance“): keine Sterne, kein Weltall, keine bunten Verläufe.

## Regeln, damit es gut funktioniert

1. **Texte in der App auf Englisch geschrieben und in `t('…')` gepackt**, kurz und einfach. Die deutsche Fassung kommt in die Liste `DE` in `web/js/i18n.js` (Platzhalter wie `{name}` in beiden gleich, `npm test` prüft das). Feste Texte in `index.html` bekommen `data-t`. Doku und Kommentare bleiben deutsch.
2. **Keine Schlüssel oder Passwörter im Code oder in Git.** Sie gehören in `einstellungen.json` (wird von Git ignoriert) und werden in der App unter „Sources“ eingetragen.
3. **Nur offene, öffentliche Daten.** Nichts Militärisches, keine Daten über einzelne Privatpersonen.
4. **Quellen schonen:** immer über `cached()`, Abstände in `config.js` nicht verkleinern. Wer zu oft fragt, wird gesperrt.
5. **Die Oberfläche fragt nie direkt fremde Server**, sondern immer den eigenen Server (`/api/...`). Ausnahme: Kartenbilder.
6. **Kommentare erklären das Warum**, kurz und auf Deutsch.
7. **Nach jeder Änderung `npm test`.** Größere Änderungen zusätzlich in der App ansehen. Tests mit Fenster laufen unsichtbar außerhalb des Bildschirms, nie per Maus am echten Bildschirm.
8. **Neue EXE:** `version` in `package.json` erhöhen, `npm run exe`, alte EXE aus `dist/` nach `dist/alt` schieben.
9. **Git:** Das Repository bleibt privat, bis Moritz es anders sagt.
