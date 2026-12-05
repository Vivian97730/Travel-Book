import { buildDateWindow } from "../itinerary/dateWindow";

const startDate = "2027-02-05";
const endDate = "2027-02-15";
const forecastDays = 16;
const maxPastDays = 92;
const dayMilliseconds = 86_400_000;

const destinations = {
  vienna: { label: "維也納", latitude: 48.2082, longitude: 16.3738, zone: "Europe/Vienna" },
  hallstatt: { label: "哈修塔特", latitude: 47.5622, longitude: 13.6493, zone: "Europe/Vienna" },
  salzburg: { label: "薩爾斯堡", latitude: 47.8095, longitude: 13.0550, zone: "Europe/Vienna" },
  budapest: { label: "布達佩斯", latitude: 47.4979, longitude: 19.0402, zone: "Europe/Budapest" },
  bratislava: { label: "布拉提斯拉瓦", latitude: 48.1486, longitude: 17.1077, zone: "Europe/Bratislava" },
  taoyuan: { label: "桃園", latitude: 25.0797, longitude: 121.2342, zone: "Asia/Taipei" },
} as const;
export type ForecastDestination = keyof typeof destinations;

const aliases: Record<ForecastDestination, readonly string[]> = {
  vienna: ["維也納", "Vienna", "Wien"],
  hallstatt: ["哈修塔特", "哈爾施塔特", "Hallstatt"],
  salzburg: ["薩爾斯堡", "Salzburg"],
  budapest: ["布達佩斯", "Budapest"],
  bratislava: ["布拉提斯拉瓦", "布拉迪斯拉發", "Bratislava"],
  taoyuan: ["桃園", "Taoyuan", "TPE"],
};

export interface ForecastDay {
  date: string;
  city: string;
  destination: ForecastDestination | null;
}
export interface ForecastTemperatures {
  low: number | null;
  high: number | null;
  feelsLow: number | null;
  feelsHigh: number | null;
  code: number | null;
}
export type DayForecast =
  | { status: "upcoming" | "pending" | "unavailable" | "unknownCity" }
  | { status: "ready"; values: ForecastTemperatures };
export type TripForecastByDate = Record<string, DayForecast>;

function destinationFor(city: string): ForecastDestination | null {
  const names = city.toLowerCase();
  const matches = (Object.keys(aliases) as ForecastDestination[])
    .map((key) => ({ key, first: Math.min(...aliases[key].map((name) => names.indexOf(name.toLowerCase())).filter((i) => i >= 0)),
      last: Math.max(...aliases[key].map((name) => names.lastIndexOf(name.toLowerCase()))) }))
    .filter(({ last }) => last >= 0)
    .sort((a, b) => a.last - b.last);
  const last = matches.at(-1);
  // "A → B → A" is a day trip: show the city being visited.
  if (last && last.first < last.last && matches.length === 2) return matches[0].key;
  return last?.key ?? null;
}

export function homeForecastDates(tripStart: string, tripEnd: string): string[] {
  return tripStart === startDate && tripEnd === endDate ? buildDateWindow(tripStart, tripEnd) : [];
}

export function planHomeForecast(
  tripStart: string, tripEnd: string, cities: Readonly<Record<string, string>> = {}, returnCity = "",
): ForecastDay[] {
  return homeForecastDates(tripStart, tripEnd).map((date) => {
    const city = cities[date]?.trim() ?? "";
    const cityForWeather = date === tripEnd && (!city || /返程|回程|返台|回台/.test(city)) && returnCity
      ? returnCity : city;
    const destination = destinationFor(cityForWeather);
    return { date, destination, city: destination ? destinations[destination].label : cityForWeather || "未設定城市" };
  });
}

const dailyFields = [
  "weather_code", "temperature_2m_min", "temperature_2m_max",
  "apparent_temperature_min", "apparent_temperature_max",
] as const;
type DailyField = typeof dailyFields[number];

function dayDifference(date: string, today: string): number {
  return (Date.parse(date) - Date.parse(today)) / dayMilliseconds;
}

function forecastWindow(days: readonly ForecastDay[], now: Date) {
  const todayByZone = new Map<string, string>();
  let pastDays = 0;
  const values = Object.fromEntries(days.map((day): [string, DayForecast] => {
    if (!day.destination) return [day.date, { status: "unknownCity" }];
    const zone = destinations[day.destination].zone;
    let today = todayByZone.get(zone);
    if (!today) {
      today = new Intl.DateTimeFormat("sv-SE", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
      todayByZone.set(zone, today);
    }
    const delta = dayDifference(day.date, today);
    if (delta < -maxPastDays) return [day.date, { status: "unavailable" }];
    if (delta >= forecastDays) return [day.date, { status: "upcoming" }];
    pastDays = Math.max(pastDays, -delta);
    return [day.date, { status: "pending" }];
  }));
  return { values, pastDays };
}

export function baselineForecast(days: readonly ForecastDay[], now: Date): TripForecastByDate {
  return forecastWindow(days, now).values;
}

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null ? value as Record<string, unknown> : undefined;
}

function readDaily(payload: unknown, date: string): DayForecast {
  const daily = record(record(payload)?.daily);
  if (!daily || !Array.isArray(daily.time)) return { status: "unavailable" };
  const index = daily.time.indexOf(date);
  if (index < 0) return { status: "unavailable" };

  function numberAt(list: unknown): number | null {
    const value: unknown = Array.isArray(list) ? list[index] : undefined;
    return typeof value === "number" && Number.isFinite(value) ? value : null;
  }
  function valueOf(field: DailyField) { return numberAt(daily?.[field]); }

  const values = {
    low: valueOf("temperature_2m_min"),
    high: valueOf("temperature_2m_max"),
    feelsLow: valueOf("apparent_temperature_min"),
    feelsHigh: valueOf("apparent_temperature_max"),
    code: valueOf("weather_code"),
  };
  return Object.values(values).some((value) => value !== null)
    ? { status: "ready", values }
    : { status: "unavailable" };
}

export async function loadTripForecast(
  days: readonly ForecastDay[],
  { now = new Date(), fetcher = fetch, signal }: {
    now?: Date; fetcher?: typeof fetch; signal?: AbortSignal;
  } = {},
): Promise<TripForecastByDate> {
  const { values: result, pastDays } = forecastWindow(days, now);
  const pending = days.filter((day): day is ForecastDay & { destination: ForecastDestination } =>
    day.destination !== null && result[day.date].status === "pending");
  if (!pending.length) return result;

  const keys = [...new Set(pending.map(({ destination }) => destination))];
  const query = new URLSearchParams({
    latitude: keys.map((key) => destinations[key].latitude).join(","),
    longitude: keys.map((key) => destinations[key].longitude).join(","),
    forecast_days: String(forecastDays),
    timezone: "auto",
    daily: dailyFields.join(","),
  });
  if (pastDays > 0) query.set("past_days", String(pastDays));

  try {
    const response = await fetcher(`https://api.open-meteo.com/v1/forecast?${query}`, { signal });
    if (!response.ok) throw new Error("FORECAST_UNAVAILABLE");
    const payload: unknown = await response.json();
    const results = Array.isArray(payload) ? payload : [payload];
    // A mismatched response could otherwise assign a city's data to a different city.
    if (results.length !== keys.length) throw new Error("FORECAST_LOCATION_MISMATCH");
    const byLocation = new Map(keys.map((key, i) => [key, results[i]]));
    for (const day of pending) result[day.date] = readDaily(byLocation.get(day.destination), day.date);
  } catch (error) {
    if (signal?.aborted) throw error;
    for (const day of pending) result[day.date] = { status: "unavailable" };
  }
  return result;
}
