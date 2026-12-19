# Ophan: Anleitung auf Deutsch

Weltkugel mit Live-Daten: Flüge, Schiffe, Züge, Satelliten und öffentliche Kameras.

**Installieren:** den neuesten `Ophan-Setup-….exe` aus `dist/` doppelklicken (entsteht mit `npm run exe`).
**Eigene Programme einbauen:** siehe [PROGRAMME.md](PROGRAMME.md).
**Wie alles aufgebaut ist und wie man etwas fest einbaut:** siehe [AUFBAU.md](AUFBAU.md).

## Entwickeln

**Starten:** Doppelklick auf `Ophan starten.bat` (oder `npm start`). Nach einem frischen Download vorher einmal `npm install`.
**Im Browser:** `npm run web`, dann http://127.0.0.1:4173 öffnen. Praktisch beim Feintuning: ändern, speichern, F5.

## Feintuning

| Was du ändern willst | Datei |
|---|---|
| Farben, Abstände, Schriftgrößen der Oberfläche | `web/css/theme.css` |
| Farben und Größe der Symbole, Kartenbilder, Startposition, ab wann was geladen wird | `web/js/config.js` |
| Aufbau der Leisten | `web/index.html`, `web/css/app.css` |
| Was rechts bei einem Flug, Schiff usw. steht | `details()` in `web/js/layers/…` |
| Name der App | `<title>` und `<h1>` in `web/index.html` |
| Logo | `web/img/logo.svg` (Oberfläche), `web/img/logo.png` (Fenster) |

**Neue EXE bauen:** `npm run exe`. Vorher in `package.json` die `version` erhöhen. Das Ergebnis liegt in `dist/`.

Änderungen unter `web/` sieht man nach F5. Nach Änderungen unter `server/` oder an `electron.js` die App neu starten.

### Neue fest eingebaute Ebene

Für eigene Punkte auf der Karte reicht ein Karten-Skript (PROGRAMME.md). Fest eingebaut geht es so:

1. `server/sources/` bekommt eine Datei, die die Daten holt, und `server/server.js` eine Adresse dafür.
2. In `web/js/layers/` eine Ebene anlegen. `ships.js` ist eine gute Vorlage, oben in `layer.js` steht, was sie können muss.
3. In `web/js/layers/index.js` eintragen. Liste links, Suche, Anklicken und Verfolgen gehen dann von selbst.

## Bedienung

Ziehen dreht, Mausrad zoomt, rechte Maustaste kippt. Strg + K öffnet die Suche, Esc schließt Auswahl und Werkzeuge.
Bei einer Kamera läuft die Analyse automatisch: Rahmen um Autos, LKW, Busse, Räder und Personen, bei Videos mit Nummer und Zähler. Anklicken hebt ein Fahrzeug hervor. Beim ersten Mal lädt die App dafür einmalig ein Erkennungsmodell (115 MB, RF-DETR small, Apache 2.0), Standbilder werden dazu in 4 Kacheln geprüft, damit auch kleine Autos weit hinten gefunden werden. Live-Video läuft einen Moment verzögert, damit jeder Rahmen genau auf seinem Auto sitzt. In der Großansicht läuft die Erkennung auch auf den zwei Nachbarkameras. Sie öffnet sich beim Anklicken direkt zwischen den Leisten. Eine kleine Karte von oben zeigt, wo die Kameras stehen und wohin sie schauen (geschätzt aus den Autospuren, von Hand korrigierbar), und jede andere Kamera in der Umgebung zum Anklicken. Im großen Bild zoomt das Mausrad bis 12-fach hinein, Ziehen verschiebt, Doppelklick zeigt wieder alles. Ist ein Fahrzeug angeklickt, zoomt man darauf und das Bild folgt ihm, solange es in dieser Kamera zu sehen ist. Ein KI-Upscaler schärft den Ausschnitt dabei live (abschaltbar); er rät Kanten, echte neue Details kann er nicht zeigen. Unten stehen Bilder pro Sekunde, Uhrzeit und Zoom. Bei Live-Video steht an jedem Fahrzeug ein geschätztes Tempo (~95 km/h) und oben das typische Tempo je Fahrtrichtung der letzten Minute; die Kamera misst sich dafür nach einigen Sekunden selbst über die Autos ein. Dazu das Tempolimit der Straße aus OpenStreetMap und ob der Verkehr fließt. Abschalten oder auf mph umstellen: Einstellungen → Tempo an Kameras.
Das Auge blendet eine Ebene oder Gruppe ein und aus, oben in der Liste geht es für alle auf einmal. „Names“ stellt ein, wann Namen neben den Symbolen stehen. Ist es eng, bekommen nicht alle einen.
Rechts steht die Seitenleiste: oben die Ebenen (Klick auf „Layers“ klappt sie zu), darunter der KI-Chat. Die Auswahl (angeklicktes Objekt) erscheint auf der anderen Seite. Welche Seite links und welche rechts ist, stellt man in den Einstellungen um. Beide Leisten haben eine feste Breite und lassen sich mit dem Pfeil am Kartenrand ganz wegklappen. Ist nichts ausgewählt, steht in der Auswahl-Leiste, was gerade los ist (Erdbeben, Stürme, Notfälle).
Das **Zahnrad oben** öffnet die Einstellungen: Allgemein (Namen auf der Karte, Sprache, Seite der Leiste, Kartenbild), KI, Programme, Quellen (Datenquellen und die Quellenangaben der Karte) und Sperre. Unten rechts auf der Karte steht nur noch ein kurzer Quellen-Hinweis, Klick darauf zeigt alle.
Die Polkappen (über 85° Breite) haben in den Kartenbildern keine Fotos, dort liegt eine glatte Fläche in der Randfarbe. Über den Pol kann man ganz normal hinwegziehen; zieht man danach weiter, dreht sich die Karte von selbst wieder mit Norden nach oben (eine selbst eingestellte Drehung bleibt).
Oben rechts steht das Wetter in der Kartenmitte (ab etwa Landesgröße, Klick zeigt alles). Rechts in der Auswahl steht das Wetter dort, wo das Objekt gerade ist.
Die Glocke oben rechts sammelt, was gerade passiert: Flugzeuge mit Notfall-Code (7500 Entführung, 7600 Funkausfall, 7700 Notfall), Erdbeben ab Stärke 5 und Wirbelstürme, Fluten, Vulkane und Waldbrände mit Warnstufe Orange oder Rot. Neue Meldungen erscheinen kurz unten rechts (in der Liste mit „Pop-ups“ abschaltbar). Klick auf eine Meldung fliegt hin, beim Flugzeug wird es gleich ausgewählt. *Alle löschen* räumt die Liste leer.
Die Oberfläche gibt es auf Englisch und Deutsch, umstellen in den Einstellungen → Allgemein.

**Filter:** Ebene aufklappen, unter den Gruppen steht ein Filter. Links die Eigenschaft wählen, rechts tippen (Vorschläge mit Anzahl), Enter. Aktive Werte stehen als Chips darunter, Klick entfernt sie. Innerhalb einer Eigenschaft gilt „oder“ (Lufthansa oder Condor), zwischen Eigenschaften „und“ (Lufthansa und Airbus).
- Flüge: Fluggesellschaft, Hersteller, Modell, Typcode, Land der Zulassung, Größenklasse, Höhe, Rufzeichen-Anfang.
- Satelliten: Besitzer (Land), Betreiber, Zweck, Nutzer (zivil, militärisch …), Hersteller, Umlaufbahn, Trägerrakete, Startjahr.
- Bahnen & Nahverkehr: Linie, Betreiber. Die Arten (Fernzug, Regio, S-Bahn, U-Bahn, Straßenbahn, Bus, Fernbus, Fähre) sind Gruppen, jede mit eigenem Symbol und eigener Farbe.
- Unwetter: Stärke (Standard: nur Extrem und Schwer, kleine Warnungen sind aus), Warnung, Land, Quelle.
- Kameras: Art (Autobahn, Stadt, Straße, Brücke, Tunnel, Hafen, Berg, Grenzübergang), Video oder Standbild, Ort.

**Grenzen:** Einstellungen → Allgemein → Grenzen: *Alle* (Länder, Bundesländer, Regionen), *Nur Staaten* (nur Grenzen zwischen Ländern, umstrittene gestrichelt, z. B. Krim) oder *Keine*.

**Unwetter & Warnungen:** amtliche Warnungen mit Umriss in der Farbe der Stärke (Lila extrem, Rot schwer, Orange mittel, Gelb gering). Tornados, Hurrikane, Gewitter, Hochwasser, Sturm, Schnee, Hitze, Vulkane, Dürren, dazu gesperrter Luftraum in den USA (FAA: Raketenstarts, Sicherheitszonen, Übungen, wenn sie angekündigt sind). Regenradar als eigene Gruppe, standardmäßig aus.

**Kameras:** In der Großansicht stehen links und rechts die zwei nächsten Kameras (bis 60 km), ein Klick oder die Pfeiltasten wechseln dorthin; bei Live-Kameras werden Live-Nachbarn bevorzugt. Reißt ein Live-Video ab oder bleibt stehen, verbindet Ophan von selbst neu. Keine Gesichter, keine Kennzeichen, nichts über mehrere Kameras hinweg verfolgen. Wählt man ein Flugzeug am Boden oder tief, einen Zug, einen Bus oder ein Schiff aus und ist eine öffentliche Kamera höchstens 3 km entfernt, zeigt die Auswahl diese Kamera gleich mit.

**3D-Flugzeug:** Wer ein Flugzeug oder einen Hubschrauber verfolgt, sieht es als 3D-Modell von schräg hinten, mit Schräglage in Kurven und Nase hoch beim Steigen. Vier Formen: Verkehrsflugzeug, Businessjet, Kleinflugzeug, Hubschrauber (mit drehendem Rotor).

**Erd-Daten:** Knopf mit der Weltkugel unten links, neben Hell/Dunkel, oder oben in der Ebenen-Liste (aufklappen wie bei Flügen). Solange eine Ebene an ist, steht neben dem Knopf ein Schild mit Name und Tag (× schaltet aus). Echte Satellitenbilder der NASA über der Karte: Satellitenfoto (von heute, Lücken vom Vortag), Wolken der ganzen Welt alle 3 Stunden, Erde bei Nacht (Lichtverschmutzung, ohne Wolken und Mondlicht), Brände, Bodentemperatur, Schnee, Regen, Meerestemperatur, Algen, Pflanzen, Staub und Rauch, Abgase (NO₂). Mit der Maus über die Kugel zeigt unten den Wert an der Stelle. Tag wählen, und „Mit vor einem Jahr vergleichen“ teilt die Kugel mit einer verschiebbaren Linie. Kameras, Flüge und alles andere bleiben obendrauf.

**Live-Nachrichten:** Knopf mit der Kamera unten links. Senderliste (DW, BBC, Al Jazeera, France 24, tagesschau, ZDF, phoenix, NHK, CNA, WION, NDTV, ABC, CBC …, sechs Sprachen), Klick spielt den aktuellen Live-Stream des Senders (offizieller YouTube-Player, stumm gestartet). Mit Thema findet Ophan passende neue Berichte der Sender. Mit kostenlosem YouTube-Schlüssel (Einstellungen → Quellen) sucht Ophan laufende Live-Streams zu jedem Thema. Manche Sender erlauben das Abspielen nur auf YouTube, dafür der Knopf „Auf YouTube öffnen“.

### Sperre (freiwillig)

Standard ist aus. Das Schloss oben in der Leiste (oder Einstellungen → Sperre → *Einrichten*) legt man ein Passwort fest, damit ist die Sperre an. Dazu kommen beliebig viele **Sicherheitsschlüssel** (einstecken, antippen, fertig, ohne PIN) und **Windows Hello** (Fingerabdruck, Gesicht oder Windows-PIN). Ophan startet dann gesperrt und fragt beim Öffnen gleich nach dem Schlüssel, das Passwort ist der Ersatz, falls der Schlüssel fehlt. Ist sie an, sperrt ein Klick aufs Schloss oder **Strg+L** sofort, automatisch sperrt Ophan nach einer wählbaren Zeit ohne Eingabe am PC (Standard 15 Minuten) und wenn Windows gesperrt wird. Das **Protokoll** zeigt, wann gesperrt, entsperrt (womit) und was falsch versucht wurde. Nach 5 Fehlversuchen wartet die Sperre 30 Sekunden.
Gesperrt beantwortet Ophans Server keine Anfrage der Oberfläche, die Sperre ist also mehr als ein Vorhang. Wer am PC an die Dateien kommt, kommt aber weiter an die Daten (Zwischenspeicher, Einstellungen): die Sperre schützt die App, nicht die Festplatte. Abschalten: Einstellungen → Sperre → *Ändern* → *Sperre ausschalten*.

### KI-Analyst (Chat in der Seitenleiste)

Man fragt die Karte in normaler Sprache: „Was fliegt gerade über Berlin?“, „Zeig mir das stärkste Erdbeben heute“, „Zeig mir einen Tornado“, „Nur noch Lufthansa anzeigen“, „Wie viele Starlink-Satelliten gibt es?“, „Wo ist gerade Luftraum gesperrt?“, „Spiel Live-Nachrichten zur Ukraine“, „Nächste Kamera am Frankfurter Flughafen“. Die KI schaut sich die echten Daten an, bewegt die Karte und antwortet kurz. **Strg+I** springt von überall ins Eingabefeld. Das Papierkorb-Symbol im Eingabefeld (nur da, wenn etwas im Chat steht) leert den Chat.
**Ideenbauer:** Unten am Eingabefeld wählt man den Modus: *Analyst* (nur Fragen), *Analyst + Ideen* (Standard, die KI entscheidet selbst, ob es eine Frage oder eine Idee ist) oder *Ideen*. Eine Idee („eine Ebene mit allen Flugzeugen unter 1000 m in Rot“) baut die KI als **Mod**: ein normales Karten-Skript im Programme-Ordner, mit Funken-Zeichen unter Einstellungen → Programme. Sie bleibt dran: speichern, starten, Testbericht lesen (Fehler? Punkte da?), nachbessern, bis es läuft, dann kommt nur „Fertig: …“. Dauerhaftes (Daten auf der Karte) wird eine Ebene zum Ein- und Ausschalten, Dinge auf Abruf ein Knopf bei den Werkzeugen. Die KI überschreibt nur ihre eigenen Mods, nie Programme von Hand. Mods dürfen so viel wie Plug-ins, siehe [PROGRAMME.md](PROGRAMME.md).
**Wachen:** „Sag Bescheid, wenn ein Hubschrauber über Frankfurt kreist“ legt eine Regel an, die jede Minute geprüft wird. Treffer landen in der Glocke. Wachen gibt es für Flugzeuge in einem Umkreis (mit Rufzeichen, Typ, Höhe, Squawk oder „kreist“), Erdbeben und Katastrophen. Sie stehen unter dem Chat (nur wenn es welche gibt) und lassen sich dort löschen.
**Benachrichtigung für alles andere:** Passt es nicht in eine Wache („Sag Bescheid, wenn die U1 am Weißen Turm ist“, „wenn Flug LH400 landet“), baut die KI einen kleinen Melder-Mod, der alle ein, zwei Minuten nachsieht und dann eine Meldung in die Glocke und als Windows-Benachrichtigung schickt (Klick darauf fliegt hin). Jede Meldung kommt höchstens alle 30 Minuten einmal. Abschalten wie jeden Mod unter Einstellungen → Programme.
**Recherche:** Was Ophans Live-Daten nicht zeigen, sucht die KI im Netz: aktuelle Nachrichten mit Datum, Websuche (beides über die öffentlichen RSS-Feeds von Bing) und Wikipedia. Sie liest zwei, drei Quellen und zeichnet das Ergebnis auf die Karte, als Ebene „KI-Notizen“: Punkte, Zonen, Gebiete und gestrichelte Routen, jeweils mit Datum. Orte gibt sie per Name an, Ophan schlägt die Koordinaten nach. Beispiel: „Zeichne ein, wo in der Ukraine gerade stark gekämpft wird“. Das ist so genau wie die Berichte, also ungefähr. Die Notizen bleiben, bis man sie unter dem Chat löscht. Routen und Gebiete liegen direkt auf der Kugel (nicht „aufs Gelände geklebt“), so bleiben sie beim Rauszoomen ruhig. Seiten aus dem eigenen Netz (Router, Programme auf dem PC) darf die KI nicht öffnen.
**Lagebild:** auf Wunsch ein kurzer Überblick beim Start, Standard ist aus (Einstellungen → KI → Beim Start).
Die KI läuft in Ophans eigener Engine, Einstellungen → KI. Zur Wahl stehen genau zwei Modelle: **Qwen 4** und **Qwen 4 uncensored**.
- **Engine**: Ophans eigene Engine, llama.cpp, dieselbe Technik, auf der Ollama und LM Studio aufbauen. Läuft in der App mit, nichts verlässt den PC. Beim ersten Mal lädt Ophan die Engine von GitHub (NVIDIA-Karte: CUDA, 628 MB, sonst Vulkan, 29 MB, mit Prüfsumme). Liegt eins der beiden Modelle schon auf dem PC (zum Beispiel aus LM Studio), nimmt Ophan diese Datei. Sonst lädt Ophan in den Einstellungen Qwen 4 (Qwen4-35B-A3B, offiziell, 36 GB) oder Qwen 4 uncensored (AtomicChat, 39 GB) direkt von Hugging Face nach `daten/ki/modelle`, mit Prüfsumme, und macht nach einem Abbruch dort weiter. Gedacht für einen kräftigen PC (Grafikkarte mit 8 GB oder mehr, 32 GB Arbeitsspeicher). Die Engine startet mit der ersten Frage und gibt den Grafikspeicher nach 10 Minuten Pause wieder frei.
Die KI hilft beim Überblick über öffentliche Ereignisse, nicht beim Verfolgen einzelner Menschen.

## Woher die Daten kommen

| Daten | Quelle | Gut zu wissen |
|---|---|---|
| Recherche der KI | Bing-RSS (Nachrichten, Web), Wikipedia | nur wenn die KI sucht, Bing-Feeds nur für privaten Gebrauch |
| Flüge weltweit | OpenSky | alle 15 min, dazwischen weitergerechnet |
| Flüge nah dran | adsb.lol, adsb.fi | alle 6 s |
| Flugzeugtyp, Hersteller, Militär | tar1090-db (wiedehopf, aus öffentlichen Registern) | einmal im Monat, ~9 MB. Halter stehen auch drin, werden bewusst nicht benutzt |
| Flugzeugmaße für die Zeichnung | FAA Aircraft Characteristics Database (gemeinfrei), Hubschrauber, Militär und ein paar kleine Muster von Hand | liegt bei (`web/data/flugzeugmasse.json`), die Zeichnung ist vereinfacht, die Maße stimmen |
| Buslinien ohne Strecke im Fahrplan | Valhalla der FOSSGIS (OpenStreetMap) | höchstens eine Anfrage pro Sekunde, Ergebnis bleibt in `daten/buswege.json` |
| Fluggesellschaften | OpenFlights airlines.dat (ODbL) | einmal im Monat, aus dem Rufzeichen (DLH… → Lufthansa) |
| Route und Foto | adsbdb | fehlt bei manchen Flügen |
| Schiffe Ostsee | Digitraffic (Finnland) | ohne Schlüssel |
| Schiffe weltweit | aisstream.io | kostenloser Schlüssel, in der App unter Einstellungen → Quellen einfügen |
| Satelliten-Daten (Besitzer, Betreiber, Zweck, Hersteller) | UCS Satellite Database (Mai 2023, in `server/data/ucs.json`) + CelesTrak SATCAT (wöchentlich) | große Netze (Starlink, OneWeb, Kuiper, Qianfan, GPS, Galileo …) am Namen erkannt |
| Satelliten | CelesTrak | Position wird live aus der Bahn berechnet. Wer zu oft lädt, wird eine Weile gesperrt, dann gilt der letzte Stand |
| Züge Finnland, USA, Kanada | Digitraffic, Amtraker | echtes GPS |
| Andere Züge | Transitous | Position aus Fahrplan und Verspätung berechnet. Fernzüge weltweit, Nahverkehr ab mittlerer Nähe. Kaputte Streckenlinien (viel länger als die Luftlinie) werden zur geraden Linie Halt → Halt, die Abschnitte werden nahtlos verbunden. Fahrpläne kennen nur ganze Minuten, deshalb werden zu knappe Zeiten mit den Nachbarn ausgeglichen, und das Fahrzeug fährt an und bremst. Kommen neue Daten (z. B. andere Verspätung), springt der Zug gleich an seinen Platz statt hinzugleiten. Die KI findet Züge von A nach B über den Routenplaner von Transitous (`find_trains`). Manche Verbünde melden Busse und U-Bahnen als Straßenbahn (z. B. Nürnberg): `fixModes` erkennt das an Haltestellen-Beschriftung und fehlender Linienfarbe, sie werden als Bus/U-Bahn gekennzeichnet statt als Straßenbahn |
| Kameras | London, Finnland, Kalifornien, Island, British Columbia, Hongkong, Neuseeland, Singapur, Iowa, Delaware, Seattle | nur von Behörden oder Betreibern selbst veröffentlichte |
| Kameras mit kostenlosem Schlüssel | Windy Webcams (weltweit, auch Deutschland), Schweden, New South Wales, Washington State, Ohio, 15 × 511 (Ontario, Alberta, New Brunswick, Nova Scotia, Yukon, New York, Georgia, Arizona, Nevada, Utah, Wisconsin, Alaska, Idaho, Louisiana, Connecticut) | Schlüssel im Zahnrad → Quellen eintragen, dort steht auch, wo man ihn bekommt. Windy-Bilder werden erst beim Anklicken geholt (gelten nur 10 Minuten) |
| Seewege und Tiefe | Seewege-Netz (Eurostat marnet aus dem Paket searoute, Apache-2.0) in `server/data/marnet.json`, Tiefe/Höhe GEBCO über OpenTopoData | Die KI zeichnet Schiffsrouten nur übers Wasser (`sea_route`), sperrt Kanäle, durch die das Schiff nicht passt (Tiefgang/Breite), und prüft die Tiefe unterwegs; `elevation` gibt Meerestiefe oder Höhe an Land |
| Erd-Daten | NASA GIBS (EOSDIS) und EUMETSAT (Wolken), ohne Schlüssel | Satellitenbilder meist vom Vortag oder heute, Wolken alle 3 h (Meteosat, GOES, Himawari) |
| Fahrzeug-Erkennung | RF-DETR small (Roboflow, Apache 2.0) über Hugging Face | läuft lokal auf der Grafikkarte, keine Bilder verlassen den PC |
| Upscaler im Kamerabild | Real-ESRGAN „general x4v3“ (Xintao Wang, BSD-3), liegt als `web/models/upscale.onnx` bei | läuft lokal auf der Grafikkarte |
| Wetter | Open-Meteo | ohne Schlüssel, nur nicht-kommerziell, pro Ort alle 10 min |
| Kartenbilder | Esri | |
| Ortssuche | Photon (OpenStreetMap) | |
| Notfall-Codes | adsb.fi, ersatzweise adsb.lol | jede Minute, höchstens eine Abfrage pro Sekunde |
| Unwetter USA | NWS (api.weather.gov), SPC (gemeldete Tornados), NHC (Hurrikane) | alle 5–15 min, Umrisse fehlender Warnungen aus den NWS-Zonen (gespeichert in `daten/nws-zones.json`) |
| Unwetter Deutschland | DWD (WFS) | alle 5 min |
| Unwetter weltweit | GDACS (EU/UN) | Zyklone, Fluten, Vulkane, Dürren, Waldbrände, alle 30 min |
| Gesperrter Luftraum | FAA TFR | nur USA, nur angekündigte Sperren, alle 15 min |
| Regenradar | RainViewer | nur wenn die Gruppe an ist |
| Staatsgrenzen | Natural Earth 1:50 m (gemeinfrei), `web/data/borders.json` | Orte ohne Grenzen: CARTO-Beschriftung (© CARTO, © OpenStreetMap) |
| Live-Nachrichten | YouTube (offizieller Player), RSS der Sender, YouTube Data API mit eigenem Schlüssel | nur offizielle Sender-Kanäle |
| Erdbeben | USGS | ab Stärke 5, letzte 24 h, alle 5 min |
| Katastrophen | GDACS (EU/UN) | Warnstufe Orange/Rot, alle 30 min |
| KI-Engine | llama.cpp (ggml-org, MIT) über GitHub | nur wenn „Built-in“ gewählt ist, einmalig |

Die Dienste sind kostenlos, aber nicht grenzenlos. Die Abstände in `config.js` deshalb nicht viel kleiner machen.
**Bevor du Ophan veröffentlichst oder verkaufst,** die Bedingungen jeder Quelle prüfen. OpenSky und Transitous erlauben zum Beispiel nur nicht-kommerzielle Nutzung, Transitous will außerdem offenen Quellcode und eine Kontaktadresse (`contact` in `einstellungen.json`).

## Ordner

- `electron.js` Fenster, `server/` holt und speichert die Daten, `web/` Oberfläche, `test/` Tests (`npm test`)
- `daten/` Zwischenspeicher, kann gelöscht werden (außer `daten/wachen.json` mit deinen Wachen und `daten/ki` mit Engine und eigenen Modellen)
- `einstellungen.json` dein Schlüssel, liegt nur auf diesem PC und wird von Git ignoriert
- `vorlagen/` Beispiel und Vorlage für eigene Programme
- In der installierten App liegen `daten` und `einstellungen.json` in `%APPDATA%\Ophan`
