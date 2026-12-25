/** Open-Meteo (free, no API key) + simple clothing advice. */
export interface Weather {
  tempNow: number;
  tMax: number;
  tMin: number;
  rainChance: number; // percent
}

export async function fetchWeather(lat: number, lon: number, fetchFn: typeof fetch = fetch): Promise<Weather> {
  const url =
    `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}` +
    `&current=temperature_2m&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max` +
    `&timezone=auto&forecast_days=1`;
  const res = await fetchFn(url);
  if (!res.ok) throw new Error(`Open-Meteo HTTP ${res.status}`);
  const j = (await res.json()) as {
    current: { temperature_2m: number };
    daily: {
      temperature_2m_max: number[];
      temperature_2m_min: number[];
      precipitation_probability_max: number[];
    };
  };
  return {
    tempNow: j.current.temperature_2m,
    tMax: j.daily.temperature_2m_max[0],
    tMin: j.daily.temperature_2m_min[0],
    rainChance: j.daily.precipitation_probability_max?.[0] ?? 0,
  };
}

export function clothingAdvice(w: Weather): string {
  const t = w.tMax;
  let base: string;
  if (t <= 0) base = "Qalin kurtka, shapka va qo'lqop kiying";
  else if (t <= 10) base = "Issiq kurtka kiying";
  else if (t <= 18) base = "Yengil kurtka yoki sviter yetarli";
  else if (t <= 26) base = "Yengil kiyim, ko'ylak yoki futbolka";
  else base = "Juda issiq: yengil, ochiq rangli kiyim, suv olib oling";
  if (w.rainChance >= 50) base += "; yomg'ir ehtimoli yuqori, soyabon oling";
  return base + ".";
}

export function formatWeather(city: string, w: Weather): string {
  const r = (n: number) => Math.round(n);
  return (
    `🌤 ${city}: hozir ${r(w.tempNow)}°C, bugun ${r(w.tMin)}…${r(w.tMax)}°C, yomg'ir ehtimoli ${r(w.rainChance)}%\n` +
    `👕 ${clothingAdvice(w)}`
  );
}
