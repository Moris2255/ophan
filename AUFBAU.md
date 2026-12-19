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
| `server/sources/` | eine Datei je Datenquelle (Flüge, Schiffe, Züge, Satelliten, Kameras, Wetter, Meldungen, Seewege + Tiefe in `sea.js`) |
| `server/data/` | feste Daten, die mit der App kommen (Seewege-Netz `marnet.json`) |
| `server/vision.js` | Erkennungsmodell bereitstellen, Kamerabilder und Live-Streams durchreichen |
| `server/roads.js` | Straßen an einer Kamera (OpenStreetMap über Valhalla), für die Blickrichtung |
| `server/programs.js` | eigene Programme (Plug-ins) finden, starten, prüfen |
| `server/ai.js` | KI-Analyst: eingebaute Engine (llama.cpp laden, starten, stoppen), Modelle auf der Platte finden, Anfragen an Engine, LM Studio/Ollama oder NVIDIA weiterreichen |
| `server/watch.js` | Wachen: eigene Regeln, jede Minute geprüft, Treffer gehen über `alerts.js` in die Glocke |
| `server/research.js` | Recherche der KI: Suche (Bing-RSS, Wikipedia) und Seiten lesen, ohne Zugriff aufs eigene Netz |
| `web/js/drawings.js` | KI-Notizen: was die KI aus Recherchen einzeichnet (Punkte, Zonen, Gebiete, Routen) |
| `server/lock.js` | Sperre: Passwort, Sicherheitsschlüssel und Windows Hello (WebAuthn), Sitzungen, Protokoll |
| `web/sperre.html`, `web/js/sperre.js` | Sperrbildschirm und Einrichten der Sperre (läuft unter `localhost`, nicht `127.0.0.1`) |
| `web/index.html` | Gerüst der Oberfläche |
| `web/css/theme.css` | **alle** Farben, Größen, Abstände. Nur hier ändern, nicht im restlichen CSS |
| `web/css/app.css` | Aufbau der Leisten |
| `web/js/config.js` | Symbolfarben, Startposition, Kamerasteuerung, Ladeabstände |
| `web/js/globe.js` | die Weltkugel (Cesium), `addOverlay()` legt Erd-Daten zwischen Karte und Namen |
| `web/js/earth.js`, `web/js/ui/earth.js`, `server/sources/earth.js` | Erd-Daten (NASA-Satellitenbilder): Zustand und Bildebenen, Fenster am Weltkugel-Knopf (geht bei jedem Klick daneben, beim Drehen und Zoomen zu; Knöpfe, die es öffnen, brauchen `data-earth-open`) mit Wert unter der Maus, Katalog + Kachel-Durchreiche + Legenden |
| `web/js/control.js` | Maus, Zoom, Kameraflüge, Verfolgen |
| `web/js/selection.js` | Anklicken, Hinfliegen, Verfolgen |
| `web/js/model3d.js`, `web/models/*.glb`, `tools/modelle.mjs` | 3D-Flugzeug beim Verfolgen (Verkehrsflugzeug, Businessjet, Kleinflugzeug, Hubschrauber); Modelle selbst gebaut aus einfachen Formen, neu bauen mit `node tools/modelle.mjs` |
| `web/js/layers/` | eine Datei je Ebene, `layer.js` ist die gemeinsame Grundlage, `index.js` die Liste |
| `web/js/ui/` | Seitenleiste (`sidebar.js`: Ebenen oben, Einstellungs-Fenster hinter dem Zahnrad, Schloss), Suche, Werkzeuge, Auswahl-Leiste, Kamerabild, Wetter, Meldungen (Glocke), KI-Analyst (`analyst.js`: Chat unter den Ebenen, Werkzeuge der KI, Wachen, KI-Einstellungen) |
| `web/js/ui/finder.js` | Flüge finden: Filter nach Art, Airline, Modell, Land … und sortierte Trefferliste. Steht in der Auswahl-Leiste, solange nichts angeklickt ist |
| `web/js/ui/blueprint.js`, `web/data/flugzeugmasse.json` | Zeichnung je Flugzeugmodell (oben + Seite) aus echten Maßen. Neues Modell: eine Zeile in der JSON-Datei, Aufbau steht oben in `blueprint.js` |
| `server/sources/trains.js`, `server/sources/busroads.js` | Bahnen und Busse: Strecken, Zeiten glätten (`times`, `cruise`), fehlende Buslinien über den Routenplaner auf die Straße legen |
| `web/js/i18n.js` | Sprache: `t('…')` und die deutschen Texte |
| `web/js/vision/` | Kamera-Analyse: `worker.js` rechnet auf der Grafikkarte, `vision.js` zeichnet Video, Rahmen und Nummern, `tracker.js` verfolgt sie über die Bilder, `speed.js` schätzt das Tempo, `heading.js` die Blickrichtung, `zoom.js` rechnet den Bildausschnitt, `upscale.js` + `upscale-worker.js` schärfen ihn |
| `web/js/icons.js` | Symbole (Lucide). Neues Symbol: dort eintragen |
| `test/*.test.js` | Tests, laufen mit `npm test` |
| `vorlagen/` | Vorlagen für eigene Programme |

## Was willst du einbauen?

### 1. Etwas Eigenes ausprobieren (Ebene, Knopf, Fenster) → eigenes Programm

Der schnellste Weg, ohne den Code von Ophan anzufassen. Ordner in `~/Ophan/Programme` anlegen, `main.js` hinein, in der App auf „Reload“. Alles Weitere steht in [PROGRAMME.md](PROGRAMME.md).
Wenn es sich bewährt hat, kann man es später fest einbauen (Punkt 2).

### 2. Neue fest eingebaute Datenquelle mit Ebene

1. **Quelle** `server/sources/<name>.js` anlegen. Vorlage: `ships.js`. Die Datei
   - holt mit `get(url)` und speichert mit `cached(schlüssel, gültigkeit, laden)`, damit die Quelle nicht überlastet wird,
   - meldet sich mit `report(id, { name, what, every, link })` unter Einstellungen → Quellen,
   - gibt nur einfache Objekte zurück: `{ id, g, name, lat, lon, ... }`. `g` ist die Gruppe (für Ein/Aus).
2. **Adresse** in `server/server.js` bei `API` eintragen, z. B. `'/api/wetter': () => wetter.list()`.
3. **Ebene** `web/js/layers/<name>.js` anlegen. Vorlage: `cameras.js` für Dinge, die stillstehen, `ships.js` für Dinge, die sich bewegen. Pflicht sind
   - `start()`: Daten holen (`poll(this, abstand, async () => …)`) und je Objekt `this.put(id, daten)`,
   - `details(it)`: was rechts unter „Selection“ steht (`title`, `subtitle`, `head`, `rows`, optional `media`).
4. In `web/js/layers/index.js` eintragen. Liste links, Zähler oben, Suche, Anklicken und Verfolgen gehen dann von selbst.
5. Farbe der Gruppe in `web/js/config.js` bei `colors` festlegen.
6. Einen Test in `test/ophan.test.js` ergänzen, wenn die Quelle etwas umrechnet (wie `parseNz` bei den Kameras).

### Filter an einer Ebene

Im Konstruktor `facets: [{ id, name: t('…'), get: (it) => Wert oder Liste, order?, show? }]` angeben, optional `filter: { id: ['Wert'] }` als Standard. Den Rest (Filterkasten, Chips, Speichern, KI-Werkzeug `filter_layer`) macht `Layer` (`passes()`, `setFilter()`, `facetValues()`) und `filterBox()` in `ui/sidebar.js`. Neue Eigenschaften kommen am besten schon vom Server (z. B. `enrich()` in `server/sources/aircraftdb.js` und `satinfo.js`). Die Art eines Flugzeugs (Passagier, Frachter, Hubschrauber …) bestimmt `kindOf()` in `aircraftdb.js`, Militär (`mil`) kommt aus der Markierung in der tar1090-db, Militär-Hubschrauber zählen zu beiden Arten. Eigenes Symbol je Objekt: `imageOf(it)` in der Ebene.

### 3. Neue Kamera-Quelle

In `server/sources/cameras.js` eine Funktion schreiben, die eine Liste von `cam(gruppe, id, name, lat, lon, { place, refresh, by, images, video, stream })` liefert, und sie unten in `SOURCES` eintragen. Gruppe in `web/js/layers/cameras.js` ergänzen.
- `images`: Standbilder (`[{ label, url }]`), `refresh` = alle wie viele Sekunden neu
- `video`: kurzer MP4-Clip, `stream`: Live-Stream (`.m3u8`)
- Nur Kameras, die eine Behörde oder der Betreiber **selbst offiziell veröffentlicht**. Keine gefundenen oder ungeschützten privaten Kameras.
- Die Analyse funktioniert dann automatisch, weil der Server die Bilder durchreicht (erlaubt sind nur Server, die in den Kameralisten vorkommen).
- Quelle braucht einen kostenlosen Schlüssel: in `SOURCES` als 5. Eintrag `{ signup, site }` angeben. Der Reiter Quellen zeigt dann Feld und Anmelde-Link, der Schlüssel liegt in `settings.keys[id]` (nie im Git, nie zurück an die Oberfläche), in der Funktion mit `key(id)` holen.
- Bildadressen, die schnell ablaufen (Singapur, Windy): `lookup: true` setzen und in `lookup()` nachladen.

### 4. Kamera-Analyse erweitern

- Welche Dinge erkannt werden und ab welcher Sicherheit: `KEEP` in `web/js/vision/worker.js` (Nummern = COCO-Klassen des Modells).
- Geschätztes Tempo (nur Live-Video, `speed.js`): Die Kamera misst sich selbst ein, die Autos sind der Zollstock (Größe, Form und Fahrtrichtung vieler Autos → Pixel pro Meter und Blickwinkel je Bildzeile). Pro Fahrzeug Median der letzten Messungen, oben der Median je Richtung der letzten Minute. Schwenkt oder zoomt die Kamera (Graubild-Vergleich alle 2 s in `vision.js`), wird neu gemessen. Maße je Land und Art in `DIMS` (Nordamerika größere Autos; Busse als zweiter Zollstock, LKW nicht, weil das Modell auch Pickups „truck“ nennt). Das Tempolimit (OpenStreetMap über Overpass, `speedLimit` in `server/vision.js`, gemerkt in `daten/tempolimits.json`) dient nur zum Vergleich (fließt/zäh/Stau auf Straßen ab 70 km/h), nie zum Einmessen, sonst käme immer das Limit heraus. Ein- und ausschalten: Einstellungen → „Tempo an Kameras“ (Aus/km/h/mph, `speedUnit`). Bleibt anonym und nur innerhalb einer Kamera. Test: `test/speed.test.js` mit nachgebauter Kamera.
- **Rahmen ohne Nachhinken:** Live-Video wird absichtlich leicht verzögert gezeigt (0,1 bis höchstens 1,5 s, `Delay` in `tracker.js`, stellt sich selbst nach der Rechenzeit ein). `Reel` in `vision.js` merkt sich die letzten Bilder, gezeichnet wird ein Bild, für das die Erkennung schon fertig ist, samt Rahmen genau für diesen Moment (`Tracker.at`). Nie wieder Rahmen über das neueste Bild legen, sonst hängen sie hinterher. Test: `test/tracker.test.js`.
- Video prüft nur das ganze Bild, Standbilder zusätzlich 4 überlappende Kacheln (`TILE`), doppelte Rahmen fallen in `dedupe` weg. `SIZE` muss zur Eingabegröße des Modells passen (RF-DETR small: 512).
- In der Großansicht läuft die Erkennung auf allen drei Kameras (`mini: true` für die Nachbarn: seltener, nur Anzahl, kein Tempo). Der Worker rechnet immer einen Durchlauf nach dem anderen, Videos vor Standbildern.
- **Die zwei Leisten** (`ui/bars.js`): immer da, feste Breite (`--left`, `--right` in `theme.css`), nur ganz wegklappbar. Nicht wieder ziehbar machen. Ist nichts ausgewählt, zeigt die Auswahl-Leiste die Meldungen der Glocke (`paintIdle` in `ui/alerts.js`).
- **Großansicht der Kameras** (`enlarge` in `ui/media.js`, `.bigcam` in `app.css`): liegt in `#map` zwischen den Leisten, kein eigenes Fenster. Geht beim Anklicken von selbst auf (Einstellungen → „Kameras groß öffnen“, `cam.big`), wann genau, steht in `ui/details.js`. Esc, X oder ein Klick daneben macht sie klein, erst das zweite Esc hebt die Auswahl auf. Auf der kleinen Karte sind alle eingeblendeten Kameras anklickbar (`others`, `pick`), weiteste Ansicht = `FAR` in `ui/roadmap.js`. Bilder anderer Ebenen (z. B. Flugzeugfotos) nutzen weiter das Fenster `.lightbox`.
- **Zoom und Upscaler** (nur großes Bild): `view` in `vision.js` hält Zoom und Mitte, `area()` liefert das Bildrechteck schon mit Zoom, deshalb passen Rahmen und Anklicken von selbst. Der Upscaler bekommt nur den sichtbaren Ausschnitt, immer ein Bild gleichzeitig, und rechnet in einem eigenen Worker (startet beim ersten Ranzoomen, hört eine Minute nach dem letzten Bild auf). Ist der Ausschnitt zu groß für flüssiges Rechnen (`maxPixels`, stellt sich nach der gemessenen Zeit ein), bleibt das normale Bild und der Knopf sagt „weiter ranzoomen“. Rahmen immer für den Moment des geschärften Bildes zeichnen (`sharp.T`). Die Erkennung bekommt weiter das Originalbild, nie das geschärfte. Modell: 25 % `realesr-general-x4v3` + 75 % `realesr-general-wdn-x4v3` gemischt (wirkt weniger gemalt), als ONNX mit halber Genauigkeit, Eingang `x` 0–1 RGB, Ausgang `y` viermal so groß. Ist ein Fahrzeug angeklickt, zielt jeder Zoom darauf und `chase` (`zoom.js`) führt das Bild weich mit; Verschieben beendet das, nochmal anklicken setzt es fort. **Auto-Zoom** (Schalter, `zoom.auto`): `follow()` hält das ganze Fahrzeug im Bild (`fitZoom`), `keep()` überbrückt bis zu 1,2 s ohne Erkennung, danach zoomt es ganz raus. **Autos beim Schärfen:** an jedem erkannten Fahrzeug mischt `keepCars()` (`upscale-worker.js`) das echte Kamerabild wieder darüber, je kleiner das Auto, desto mehr, sonst malt das Modell schwarze Punkte. Geschärfte Bilder, die mehr als eine halbe Sekunde zurückliegen, werden weggeworfen (`late`), sonst springt das Bild. Test: `test/zoom.test.js`.
- **Blickrichtung** (kleine Karte unter der Großansicht, `ui/roadmap.js`): Reihenfolge von Hand eingestellt → `facing` vom Betreiber (Grad, bei neuen Kamera-Quellen mitgeben, wenn die Quelle es nennt) → geschätzt aus Autospuren + Straßenseite (`vision/heading.js`). Angaben wie „Northbound“ oder Kaliforniens „West“ sind die Fahrbahn, **nicht** der Blick. Ist die Seite unklar, beide Richtungen zeigen statt raten. Test: `test/heading.test.js`.
- Namen und Farben der Rahmen: `NAME` und `COLOR` in `web/js/vision/vision.js`.
- Anderes Modell: `MODEL` in `server/vision.js` (Adresse, Größe, Prüfsumme). Es muss eine **freie Lizenz** haben (Apache 2.0, MIT oder BSD). Nicht Ultralytics-YOLO (AGPL), das macht beim Verkaufen Ärger.
- **Grenzen, die bleiben:** keine Gesichtserkennung, keine Kennzeichen lesen, keine Personen oder bestimmte Fahrzeuge über mehrere Kameras hinweg verfolgen. Zählen und Rahmen innerhalb einer Kamera ja.

### 5. KI-Analyst erweitern

- **Tempo:** Anleitung und Werkzeugliste sind rund 5500 Wortstücke. Die Engine liest sie einmal (gut 15–30 s) und hebt den gelesenen Stand in `ki/gelesen` auf (`prime` in `server/ai.js`, je rund 340 MB, höchstens 3). Deshalb darf in `system()` und der Werkzeugliste **nichts stehen, was sich ändert**: Uhrzeit und Ähnliches gehören in die Frage. Die Werkzeugliste bleibt auch beim letzten Schritt stehen. Langer Chat wird in `ui/chatlog.js` gekürzt.
- **Anzeige und Abbruch:** `/api/ai/live` sagt, was die Engine gerade macht (laden, lesen mit Prozent, schreiben samt Text). Kommt 4 Minuten nichts, bricht sie mit Meldung ab; nach 4 Minuten Suchen muss sie antworten (`MAX_SEARCH`, gilt nicht beim Bauen). „Stopp“ hält auch die Engine an.
- **Neues Werkzeug für die KI:** in `web/js/ui/analyst.js` bei `TOOLS` beschreiben (Name, kurzer englischer Satz, Parameter) und bei `RUN` umsetzen. Antwort klein halten (wenige Felder, wenige Beispiele), sonst wird das Modell langsam. Text für die Statuszeile in `TOOL_TEXT`.
- **Neue Art von Wache:** in `server/watch.js` bei `cleanRule()` die Felder übernehmen und in `check()` prüfen, im Werkzeug `add_watch` die Parameter ergänzen, in `watchLine()` die Zeile für die Liste.
- **Ideenbauer:** `BUILD_TOOLS`, `buildMod()` (Testbericht) und `MOD_API` (was die KI über Mods weiß) in `analyst.js`; gespeichert wird über `writeMod()` in `server/programs.js` (nur eigene Mods mit `"madeBy": "Ophan AI"` werden überschrieben). Neue Möglichkeit für Mods: in `toolkit()` (`web/js/programs.js`) und in `MOD_API` eintragen.
- **Züge von A nach B:** Werkzeug `find_trains` in `analyst.js`, Server `trains.route()` (Transitous-Routenplaner, zwei Abfragen: vor 2,5 h und ab jetzt; U-Bahn/Tram als Zubringer werden abgeschnitten). Jede Fahrt kommt als fertiger Zug (`tripFromLeg`), fahrende Züge setzt Ophan sofort auf die Karte.
- **Recherche:** `server/research.js` (`search()`, `read()`), Werkzeuge `web_search`, `read_page`, `draw_on_map` in `analyst.js`. Gezeichnet wird in `web/js/drawings.js` (eigene Cesium-Datenquelle, Farben aus `theme.css`, gespeichert im Browser-Speicher).
- **Benachrichtigungen:** Mods melden sich mit `ophan.notify(titel, text, { key, lat, lon })` (landet über `pushAlert()` in `web/js/ui/alerts.js` in der Glocke und als Windows-Benachrichtigung, je `key` höchstens alle 30 Minuten). Regelmäßig prüfen mit `ophan.every(sekunden, fn)`.
- **Modell zum Herunterladen:** Eintrag in `CATALOG` (`server/ai.js`) mit Hugging-Face-Repo, Dateien, Größe und sha256.
- **Andere Engine-Version:** `TAG` und die Prüfsummen in `ENGINES` (`server/ai.js`), aus den Releases von ggml-org/llama.cpp.
- **Live-Ebenen für die KI:** `find_severe` (Unwetter + Luftraum), `filter_layer` / `list_filter_values` / `clear_filters` (alle Ebenen mit `facets`), `set_group`, `set_borders`, `nearest_camera`, `find_live_news` + `play_news` (`web/js/ui/news.js`, Server `server/sources/news.js`).
- **Grenze:** Überblick über öffentliche Ereignisse ja, einzelne Menschen verfolgen oder erkennen nein. Das steht auch in der Anweisung an das Modell (`system()`).

### Sperre

Alles in `server/lock.js`. Gesperrt lässt `server.js` nur `/api/lock/…`, die Sperr-Seite und Dateien wie Skripte und Bilder durch, jede andere `/api/`-Anfrage bekommt 401 und die Oberfläche springt zum Sperrbildschirm (`util.js`). Schlüssel und Windows Hello laufen über WebAuthn, das nur unter einem Namen wie `localhost` geht, darum hat die Sperr-Seite ihre eigene Adresse. Nach dem Entsperren gibt es einen Einmal-Code, `/api/lock-enter` tauscht ihn gegen ein Sitzungs-Cookie für `127.0.0.1`. Auto-Sperre (Leerlauf, Windows gesperrt) steuert `electron.js` über `powerMonitor`. Neue Einträge im Protokoll: `log(was, womit)` und den Text in `WHAT` (`sperre.js`). Gespeichert wird in `daten/sperre.json` (nur öffentliche Schlüssel und ein scrypt-Hash, nie das Passwort). Falsche Versuche: nach je 5 Fehlern wächst die Wartezeit (`WAITS`: 30 s, 2 min, 10 min, 30 min, 1 h) und steht in `sperre.json`, ein Neustart setzt sie also nicht zurück. In der fertigen EXE sind Test-Schalter (`OPHAN_TEST`, eigene Datenpfade) und Debug-Wege (`--inspect`, `ELECTRON_RUN_AS_NODE`, `NODE_OPTIONS`) abgeschaltet (`electronFuses` in `package.json`, Anfang von `electron.js`). Test: `test/sperre.test.js` mit nachgebautem Schlüssel.

### Erd-Daten (NASA GIBS, EUMETSAT)

Alle Ebenen stehen in `LAYERS` in `server/sources/earth.js`. Neue Ebene: Eintrag mit `id`, `name`, `icon`, `what`, `res`, `every` und `parts` (neuester Satellit zuerst, je `{ id: GIBS-Name, by, ext oder wms, max: höchste Zoomstufe, cm: Farbskala }`). Namen und Zoomstufen stehen in der GIBS-Liste `WMTSCapabilities.xml` (epsg3857/best). `stack: n` legt die n letzten Tage übereinander (füllt Lücken), `live: true` holt immer das neueste Bild. Nur-Vektor-Ebenen (Brände) und das Foto laufen über `wms: true` (verlustfreies PNG). `eum: true` holt den Teil von EUMETSAT statt NASA (Wolken: Ring aus fünf Wettersatelliten, alle 3 Stunden, nahtlos weltweit). `fix` bearbeitet die Kachel auf dem Server: `black` = reines Schwarz (keine Daten) durchsichtig mit weichem Rand, `clouds` = Infrarot-Grau → weiße Wolken über durchsichtig, `glow` = Nachtlichter heller. Der Server legt alle Tage und Satelliten in `layerTile()` zu **einer** Kachel zusammen (der Browser lädt höchstens 6 Kacheln gleichzeitig, darum viel schneller als eine Ebene je Tag). Die Oberfläche fragt GIBS nie selbst, alles geht über `/api/earth/tile/<Ebene>/<Tag>/z/x/y` (Zwischenspeicher, alte Tage ein Jahr lang). Den Wert unter der Maus liest der Server aus der Farbe der Kachel (`value()`, Farbskala aus `colormaps/v1.3`). Neue Texte in `i18n.js` eintragen. Test: `test/earth.test.js`.

### 6. Aussehen ändern

- Farben, Größen, Abstände: nur `web/css/theme.css`. Ein Design für alles, keine Sonderfarben in einzelnen Dateien.
- Symbole der Ebenen: `web/js/symbols.js` und `web/js/icons.js`.
- Der Look ist dunkel und ruhig („Surveillance“): keine Sterne, kein Weltall, keine bunten Verläufe.

## Regeln, damit es gut funktioniert

1. **Texte in der App auf Englisch geschrieben und in `t('…')` gepackt**, kurz und einfach. Die deutsche Fassung kommt in die Liste `DE` in `web/js/i18n.js` (Platzhalter wie `{name}` in beiden gleich, `npm test` prüft das). Feste Texte in `index.html` bekommen `data-t`. Doku und Kommentare bleiben deutsch.
2. **Keine Schlüssel oder Passwörter im Code oder in Git.** Sie gehören in `einstellungen.json` (wird von Git ignoriert) und werden in der App unter Einstellungen → Quellen eingetragen. Dort liegen sie mit Windows verschlüsselt (`dpapi:…`, `useVault` in `server/util.js`); neue Schlüsselfelder in `SECRETS` eintragen.
3. **Nur offene, öffentliche Daten.** Militärflugzeuge, die ihre Position offen senden, dürfen als eigene Art gezeigt und gefiltert werden, aber keine eigenen Militär-Meldungen oder Bewegungsprofile (öffentliche Nachrichten und Berichte über Konflikte darf die KI zusammenfassen und einzeichnen), keine Daten über einzelne Privatpersonen.
4. **Quellen schonen:** immer über `cached()`, Abstände in `config.js` nicht verkleinern. Wer zu oft fragt, wird gesperrt.
5. **Die Oberfläche fragt nie direkt fremde Server**, sondern immer den eigenen Server (`/api/...`). Ausnahme: Kartenbilder.
6. **Kommentare erklären das Warum**, kurz und auf Deutsch.
7. **Nach jeder Änderung `npm test`.** Größere Änderungen zusätzlich in der App ansehen. Tests mit Fenster laufen unsichtbar außerhalb des Bildschirms, nie per Maus am echten Bildschirm.
8. **Neue EXE:** `version` in `package.json` erhöhen, `npm run exe`, alte EXE aus `dist/` nach `dist/alt` schieben.
9. **Git:** Das Repository ist öffentlich (seit 19.12.2026). Vor jedem Push prüfen: keine Schlüssel, keine echten Namen, Adressen oder Pfade vom eigenen PC. `README.md` ist die englische Vorstellung, `ANLEITUNG.md` die ausführliche deutsche Anleitung mit allen Quellen.
