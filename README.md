<div align="center">

<img src="web/img/logo.png" width="96" alt="Ophan logo">

# Ophan

**The world, live, on one globe.**

Flights, ships, trains, satellites, weather warnings and public traffic cameras on a 3D globe for Windows, with on-device vehicle detection and an AI analyst that runs on your own PC.

</div>

![Ophan showing live traffic over Europe](docs/globe.jpg)

## What it does

- **Flights:** live aircraft worldwide. Filter by kind (passenger, cargo, business jet, helicopter, military …), airline, manufacturer, model, size, altitude and country. Most common models come with a scale drawing from above and from the side.
- **Ships, trains and buses:** vessels from AIS. Trains in Finland, the US and Canada by GPS, most other trains and buses calculated from timetables and live delays.
- **Satellites:** thousands of satellites calculated live from their orbits, with owner, operator and purpose where known.
- **Public cameras:** thousands of cameras published by road authorities and operators. Ophan draws boxes around vehicles, counts them and estimates their speed. You can zoom in, sharpen the picture and follow a vehicle within one camera.
- **Weather and warnings:** official severe weather alerts, earthquakes, storms, rain radar and the weather at any spot.
- **Earth data:** NASA and EUMETSAT satellite imagery, such as clouds, night lights, fires, snow and sea temperature.
- **AI analyst:** ask the map in plain language ("What is flying over Berlin right now?", "Show only Lufthansa"). It runs locally with Qwen 4 through llama.cpp. When it researches a topic, it searches the web.
- **Your own add-ons:** write small map scripts, or describe an idea and let the AI build one.

The app is available in English and German.

| Aircraft details with a scale drawing | Camera with vehicle detection |
|---|---|
| ![Aircraft details and drawing](docs/aircraft.jpg) | ![Traffic camera with detected vehicles](docs/camera.jpg) |

## Getting started

There is no ready-made download yet, so you run Ophan from source. You need Windows and [Node.js](https://nodejs.org) 22.12 or newer.

```
git clone https://github.com/Moris2255/ophan.git
cd ophan
npm install
npm start
```

To build your own installer, run `npm run exe`. You will find it in `dist/`.

Most layers work right away. A few sources, such as worldwide ships and some cameras, need a free key of your own. You can add it under **Settings → Sources**, where you will also find out how to get one. The vehicle detection model (115 MB) is downloaded the first time you open a camera. The AI analyst is optional and needs a much larger download.

## Good to know

- **Not for navigation or safety decisions.** Positions can be late, missing or wrong. Trains and buses without GPS are estimates.
- **Privacy:** vehicle detection and the AI model run on your PC, and camera pictures are never uploaded for analysis. To load data, Ophan contacts the public services listed in the app.
- **No surveillance of people:** no face recognition, no licence plates, no tracking across cameras.
- **Military aircraft** only show up if they openly broadcast their position, so this is never a complete picture.

## Data sources

Ophan is only possible thanks to open data, including OpenSky, adsb.lol, adsb.fi, tar1090-db, OpenFlights, adsbdb, Digitraffic, aisstream.io, Transitous, Amtraker, CelesTrak, the UCS Satellite Database, NASA GIBS, EUMETSAT, NWS, DWD, GDACS, USGS, Open-Meteo, RainViewer, OpenStreetMap, Natural Earth, Esri and many public road authorities. The full list is in the app and, in German, in [ANLEITUNG.md](ANLEITUNG.md).

Each source has its own terms. Some of them, such as OpenSky, Transitous and Open-Meteo, only allow non-commercial use. Please keep the built-in request intervals so these free services stay available to everyone.

Built with [CesiumJS](https://cesium.com/platform/cesiumjs/), [Electron](https://www.electronjs.org), [ONNX Runtime Web](https://onnxruntime.ai), [RF-DETR](https://github.com/roboflow/rf-detr), [Real-ESRGAN](https://github.com/xinntao/Real-ESRGAN), [llama.cpp](https://github.com/ggml-org/llama.cpp) and [Lucide](https://lucide.dev) icons.

## For developers

```
npm test        # run the tests
npm run web     # run without Electron at http://127.0.0.1:4173
```

The developer docs are in German: [AUFBAU.md](AUFBAU.md) explains how everything is put together, [PROGRAMME.md](PROGRAMME.md) how to write add-ons.
