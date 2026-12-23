import { cached, get, report } from '../util.js';

report('open-meteo', { name: 'Open-Meteo', what: 'Weather at the map centre and the selection', every: 'every 10 min per place', link: 'https://open-meteo.com' });

report('open-meteo-air', { name: 'Open-Meteo Air Quality (Copernicus CAMS)', what: 'Air quality, fine dust and UV with the weather', every: 'every 30 min per place', link: 'https://open-meteo.com/en/docs/air-quality-api' });

const CURRENT = 'temperature_2m,apparent_temperature,relative_humidity_2m,precipitation,weather_code,cloud_cover,pressure_msl,wind_speed_10m,wind_direction_10m,wind_gusts_10m,visibility,is_day';

const num = (v) => (Number.isFinite(v) ? v : null);
export function cleanAir(c = {}) {
  const air = { aqi: num(c.european_aqi), pm25: num(c.pm2_5), pm10: num(c.pm10), uv: num(c.uv_index) };
  return air.aqi == null && air.uv == null && air.pm25 == null ? null : air;
}
async function airAt(la, lo) {
  try {
    const e = await cached(`air-${la}-${lo}`, 30 * 60e3, async () => cleanAir((await get(`https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${la}&longitude=${lo}&current=european_aqi,pm2_5,pm10,uv_index&timezone=auto`, { timeout: 8000 })).current), { retry: 60000 });
    report('open-meteo-air', { ok: !e.error, last: e.time, error: e.error?.message ?? null });
    return e.value ?? null;
  } catch (err) {
    report('open-meteo-air', { ok: false, error: err.message });
    return null;
  }
}

export async function weather(lat, lon) {
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) throw Object.assign(new Error('invalid position'), { code: 400 });
  const la = Math.round(lat * 10) / 10, lo = Math.round(lon * 10) / 10;
  const air = airAt(la, lo);
  try {
    const e = await cached(`weather-${la}-${lo}`, 10 * 60e3, async () => {
      const d = await get(`https://api.open-meteo.com/v1/forecast?latitude=${la}&longitude=${lo}&current=${CURRENT}&daily=sunrise,sunset,temperature_2m_max,temperature_2m_min&timezone=auto&forecast_days=1&wind_speed_unit=kmh`, { timeout: 10000 });
      const c = d.current, day = d.daily ?? {};
      return {
        temp: c.temperature_2m, feels: c.apparent_temperature, humidity: c.relative_humidity_2m, rain: c.precipitation,
        code: c.weather_code, clouds: c.cloud_cover, pressure: c.pressure_msl, wind: c.wind_speed_10m, windDir: c.wind_direction_10m,
        gusts: c.wind_gusts_10m, visibility: c.visibility, day: !!c.is_day, elevation: d.elevation,
        max: day.temperature_2m_max?.[0], min: day.temperature_2m_min?.[0], sunrise: day.sunrise?.[0], sunset: day.sunset?.[0],
        zone: d.timezone_abbreviation, offset: d.utc_offset_seconds, time: c.time,
      };
    }, { retry: 30000 });
    report('open-meteo', { ok: !e.error, last: e.time, error: e.error?.message ?? null });
    return { ...e.value, air: await Promise.race([air, new Promise((r) => setTimeout(r, 2500, null))]) };
  } catch (err) {
    report('open-meteo', { ok: false, error: err.message });
    throw err;
  }
}
