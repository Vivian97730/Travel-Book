import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { ItineraryRepository } from "../itinerary/itineraryRepository";
import { Icon } from "../../components/Icon";
import {
  baselineForecast,
  homeForecastDates,
  loadTripForecast,
  planHomeForecast,
  type DayForecast,
  type ForecastDay,
  type TripForecastByDate,
} from "./tripForecastService";
import { weatherDescription } from "./weatherService";
import "./tripForecast.css";

const halfHour = 30 * 60_000;
const weekdays = ["日", "一", "二", "三", "四", "五", "六"];

export function TripForecast({ startDate, endDate, online, now, itinerary, returnCity, cacheRevision }: {
  startDate: string; endDate: string; online: boolean; now: Date;
  itinerary: Pick<ItineraryRepository, "getDay">; returnCity: string; cacheRevision: number;
}) {
  const [cityState, setCityState] = useState<{ itinerary: typeof itinerary; cities: Record<string, string> }>();
  useEffect(() => {
    let active = true;
    const dates = homeForecastDates(startDate, endDate);
    if (!dates.length) return;
    void Promise.all(dates.map(async (date) => {
      const day = await itinerary.getDay(date).catch(() => null);
      return [date, day?.city ?? ""] as const;
    })).then((entries) => { if (active) setCityState({ itinerary, cities: Object.fromEntries(entries) }); });
    return () => { active = false; };
  }, [startDate, endDate, itinerary, cacheRevision, online]);
  const cities = cityState?.itinerary === itinerary ? cityState.cities : undefined;
  const days = useMemo(() => planHomeForecast(startDate, endDate, cities, returnCity), [startDate, endDate, cities, returnCity]);
  const [data, setData] = useState<{ days: ForecastDay[]; values: TripForecastByDate }>();
  const interval = Math.floor(now.getTime() / halfHour);
  useEffect(() => {
    if (!online || !days.length || !cities) return;
    const abort = new AbortController();
    const timer = window.setTimeout(() => abort.abort(), 12_000);
    let active = true;
    const requestTime = new Date(interval * halfHour);
    void loadTripForecast(days, { now: requestTime, signal: abort.signal }).then((values) => {
      if (active) setData({ days, values });
    }).catch(() => {
      if (!active) return;
      const entries = Object.entries(baselineForecast(days, requestTime));
      setData({ days, values: Object.fromEntries(entries.map(([date, state]) => [date, state.status === "pending" ? { status: "unavailable" } : state])) });
    }).finally(() => window.clearTimeout(timer));
    return () => {
      active = false;
      window.clearTimeout(timer);
      abort.abort();
    };
  }, [cities, days, interval, online]);

  if (!days.length) return null;
  const baseline = baselineForecast(days, now);
  const display: TripForecastByDate = Object.fromEntries(days.map(({ date }): [string, DayForecast] => [
    date,
    !cities ? { status: "pending" }
      : baseline[date].status === "pending" && data?.days === days ? data.values[date] ?? baseline[date] : baseline[date],
  ]));
  return <TripForecastStrip days={days} values={display} online={online} today={deviceDate(now)} />;
}

function deviceDate(now: Date) {
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${now.getFullYear()}-${month}-${day}`;
}

function dayLabel(date: string) {
  const [, month, day] = date.split("-").map(Number);
  return `${month}/${day}`;
}

function degrees(value: number | null) {
  return value === null ? "—" : `${Math.round(value).toString().replace("-", "−")}°`;
}

export function TripForecastStrip({ days, values, online, today }: {
  days: readonly ForecastDay[]; values: TripForecastByDate; online: boolean; today?: string;
}) {
  const stripRef = useRef<HTMLUListElement>(null);
  const positioned = useRef(false);
  useLayoutEffect(() => {
    const strip = stripRef.current;
    if (!strip || positioned.current) return;
    positioned.current = true;
    const current = strip.querySelector('[aria-current="date"]');
    if (!current) return;
    // Keep yesterday at the left edge when possible; let the strip clamp at the ends.
    const anchor = current.previousElementSibling ?? current;
    strip.scrollLeft += anchor.getBoundingClientRect().left - strip.getBoundingClientRect().left;
  }, [days, today]);

  if (!days.length) return null;
  return <section className="trip-forecast" aria-labelledby="trip-forecast-title">
    <header className="trip-forecast-header">
      <h3 id="trip-forecast-title"><Icon name="calendar" size={17} />旅程天氣預報</h3>
      <span>{dayLabel(days[0].date)}–{dayLabel(days[days.length - 1].date)} · {days.length} 天</span>
    </header>
    <ul ref={stripRef} className="trip-forecast-days" tabIndex={0} aria-label="每日預報，可左右捲動" onKeyDown={(event) => {
      if (event.target !== event.currentTarget) return;
      const strip = event.currentTarget;
      if (event.key === "End" || event.key === "Home") {
        event.preventDefault();
        strip.scrollLeft = event.key === "End" ? strip.scrollWidth : 0;
      }
    }}>
      {days.map(({ date, city }) => <li key={date} className="trip-forecast-day" aria-current={date === today ? "date" : undefined}>
        <time dateTime={date}>{dayLabel(date)} <small>{weekdays[new Date(date).getUTCDay()]}</small></time>
        <span className="trip-forecast-city" title={city}>{city}</span>
        <DayDetails state={values[date] ?? { status: "pending" }} online={online} />
      </li>)}
    </ul>
    <footer className="trip-forecast-footer"><span>°C · 最低／最高 · Open-Meteo</span><span>左右滑看 {days.length} 天 <Icon name="chevron" size={12} /></span></footer>
  </section>;
}

function DayDetails({ state, online }: { state: DayForecast; online: boolean }) {
  if (state.status === "past") return <span className="trip-forecast-status">已過預報日期</span>;
  if (state.status === "upcoming") return <span className="trip-forecast-status">尚未提供</span>;
  if (!online) return <span className="trip-forecast-status">離線無法更新</span>;
  if (state.status === "unknownCity") return <span className="trip-forecast-status">無此城市預報</span>;
  if (state.status !== "ready") return <span className="trip-forecast-status">{state.status === "pending" ? "查詢中…" : "暫時無法取得"}</span>;
  const { low, high, feelsLow, feelsHigh, code } = state.values;
  return <>
    <ForecastIcon code={code} />
    <span className="trip-forecast-temp">{degrees(low)} / {degrees(high)}</span>
    <span className="trip-forecast-feels">體感 {degrees(feelsLow)} / {degrees(feelsHigh)}</span>
  </>;
}

function ForecastIcon({ code }: { code: number | null }) {
  const label = code === null ? "無天氣資料" : weatherDescription(code);
  const validCode = code !== null && (code <= 3 || [45, 48, 51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 71, 73, 75, 77, 80, 81, 82, 85, 86, 95, 96, 99].includes(code));
  if (!validCode) return <span className="trip-forecast-glyph" aria-label="無天氣資料">—</span>;
  const sun = code === 0 || code === 1;
  return <svg className={sun ? "trip-forecast-glyph is-sunny" : "trip-forecast-glyph"} viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" role="img" aria-label={label}>
    {sun ? <><circle cx="12" cy="12" r="4" /><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19m0-14-1.5 1.5m-11 11L5 19" /></> :
      <><path d="M7 16.5h10.3a3.7 3.7 0 0 0 .2-7.4 5.2 5.2 0 0 0-9.7-1.3A4.4 4.4 0 0 0 7 16.5Z" />
        {label === "下雪" && <path d="M8 20h.01m4 1h.01m4-1h.01" strokeWidth="2.5" />}
        {label === "有雨" && <path d="m9 19-1 2m5-2-1 2m5-2-1 2" />}
        {label === "有霧" && <path d="M6 20h12" />}
        {label === "雷雨" && <path d="m13 17-2 3h3l-2 3" />}
      </>}
  </svg>;
}
