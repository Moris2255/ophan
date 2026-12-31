<div align="center">

<img src="web/img/logo.png" width="96" alt="Ophan logo">

# Ophan

**The world, live, on one globe.**

Flights, ships, trains, satellites, weather warnings and public traffic cameras on a 3D globe for Windows, with on-device vehicle detection and an AI analyst that runs on your own PC.

</div>

![Ophan showing live traffic over Europe](docs/globe.jpg)

## What it does

- **Flights:** live aircraft worldwide. Filter by kind (passenger, cargo, business jet, helicopter, military …), airline, manufacturer, model, size, altitude and country. Most common models come with a scale drawing from above and from the side. Select an aircraft to see its flown path, colored by altitude, with altitude and speed over time. **All flight paths** draws every aircraft at once as a net.
- **Ships, trains and buses:** vessels from AIS. Trains in Finland, the US and Canada by GPS, most other trains and buses calculated from timetables and live delays.
- **Satellites:** thousands of satellites calculated live from their orbits, with owner, operator and purpose where known.
- **Public cameras:** thousands of cameras published by road authorities and operators, more than 5,000 of them listed with live video. Ophan draws boxes around vehicles, counts them and estimates their speed. You can zoom in, sharpen the picture and follow a vehicle within one camera.
- **Weather and warnings:** official severe weather alerts, earthquakes, storms, rain radar, lightning of the last minutes, and the weather and air quality at any spot.
- **World events:** news of the last three days on the map, from conflicts, military and accidents to politics, culture and sports, gathered from Wikipedia and more than 30 newsrooms, each with a link to the article. Under "My interests" you choose how much you want to see of each topic. There are also award shows, tournaments and elections of the next seven days. Off until you switch it on. Strikes that at least two newsrooms report show up under the bell.
- **Rocket launches:** upcoming launches worldwide with date, countdown, launch pad and mission. During a launch a small window with the live video, the clock and the steps from liftoff to landing opens in the corner. It folds away with an arrow.
- **3D view:** mountains, islands and houses in 3D, switched on with one button.
- **Earth data:** images and measurements from NASA, EUMETSAT and NOAA, such as clouds, night lights, fires, snow, sea temperature, sea ice, floods, soil moisture and the chance of aurora.
- **AI analyst:** ask the map in plain language ("What is flying over Berlin right now?", "Show only Lufthansa"). It runs locally with Qwen 4 through llama.cpp. When it researches a topic, it searches the web.
- **Favourites and recordings:** keep anything on the map with a star, and save photos, videos or the last 20 seconds from a live camera.
- **Your own add-ons:** write small map scripts, or describe an idea and let the AI build one.

![New York in the 3D view](docs/3d.jpg)

The app is available in English and German.

| Aircraft details with a scale drawing | Camera with vehicle detection |
|---|---|
| ![Aircraft details and drawing](docs/aircraft.jpg) | ![Traffic camera with detected vehicles](docs/camera.jpg) |

## Getting started

Download the installer (`Ophan-Setup-….exe`) from the [latest release](https://github.com/Moris2255/ophan/releases/latest) and run it. You need 64-bit Windows 10 or 11.

The installer is not signed, so Windows may show a "Windows protected your PC" notice. If you downloaded it from this page, choose **More info → Run anyway**. Ophan tells you when a new version is out. To update, install it over the old one. You can turn the check off under **Settings → General**.

### Run from source

You need [Node.js](https://nodejs.org) 22.12 or newer.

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
- **Privacy:** vehicle detection and the AI model run on your PC, and camera pictures are never uploaded for analysis. To load data, Ophan contacts the public services listed in the app, and GitHub to look for a new version.
- **No surveillance of people:** no face recognition, no licence plates, no tracking across cameras.
- **Military aircraft** only show up if they openly broadcast their position, so this is never a complete picture. Their flight paths are not recorded or shown.
- **Flight paths** are recorded while Ophan runs and only for the current flight. Pale lines are estimates from the departure airport.

## Data sources

Ophan is only possible thanks to open data, including OpenSky, adsb.lol, adsb.fi, tar1090-db, Virtual Radar Server standing data, OpenFlights, adsbdb, Digitraffic, aisstream.io, Transitous, Amtraker, CelesTrak, SatNOGS DB (CC BY-SA 4.0), the UCS Satellite Database, NASA GIBS, EUMETSAT, NOAA (nowCOAST, Space Weather Prediction Center), NWS, DWD, GDACS, USGS, Open-Meteo, Copernicus CAMS, Launch Library 2, Wikipedia (CC BY-SA 4.0), Wikidata, RainViewer, OpenStreetMap, Natural Earth, Esri and many public road authorities. The full list is in the app under **Settings → Sources**.

Each source has its own terms. Some of them, such as OpenSky, Transitous and Open-Meteo, only allow non-commercial use. Please keep the built-in request intervals so these free services stay available to everyone.

Built with [CesiumJS](https://cesium.com/platform/cesiumjs/), [Electron](https://www.electronjs.org), [ONNX Runtime Web](https://onnxruntime.ai), [RF-DETR](https://github.com/roboflow/rf-detr), [Real-ESRGAN](https://github.com/xinntao/Real-ESRGAN), [llama.cpp](https://github.com/ggml-org/llama.cpp) and [Lucide](https://lucide.dev) icons (ISC licence).

## Licence

The code of Ophan is under the [MIT licence](LICENSE): you may use, change and share it freely. The libraries, models and data it uses keep their own licences and terms, as listed above.

## For developers

```
npm test        # run the tests
npm run web     # run without Electron at http://127.0.0.1:4173
```

