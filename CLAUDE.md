# Ophan

Live-Weltkugel (Electron + Cesium) mit Flügen, Schiffen, Zügen, Satelliten und öffentlichen Kameras samt Fahrzeug-Erkennung.

**Vor jeder Änderung [AUFBAU.md](AUFBAU.md) lesen und sich daran halten.** Dort steht, wo was liegt, wie man Datenquellen, Ebenen, Kameras und Analyse einbaut, und welche Regeln gelten. Eigene Plug-ins: [PROGRAMME.md](PROGRAMME.md).

Kurz das Wichtigste:
- Antworten auf Deutsch, locker, ohne Fachchinesisch. Texte in der App auf Englisch mit `t('…')`, deutsche Fassung in `web/js/i18n.js`, kurz und einfach.
- `npm test` nach jeder Änderung. App-Tests mit Fenster nur unsichtbar (Fenster außerhalb des Bildschirms), nie den echten Bildschirm fernsteuern.
- Keine Schlüssel in Git, nur offizielle öffentliche Daten, Militärflugzeuge dürfen als eigene Art gezeigt und gefiltert werden, soweit sie ihre Position offen senden, aber keine eigenen Militär-Meldungen oder Bewegungsprofile (öffentliche Nachrichten und Berichte über Konflikte zusammenfassen und einzeichnen ist okay), keine Gesichter/Kennzeichen/Verfolgung über Kameras hinweg.
- Das Repository ist öffentlich: vor jedem Push prüfen, dass keine Schlüssel, echten Namen oder privaten Daten drin sind. `README.md` auf Englisch halten, ausführliche deutsche Anleitung in `ANLEITUNG.md`.
