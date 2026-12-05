import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { TripForecast, TripForecastStrip } from "./TripForecast";
import { planHomeForecast, type TripForecastByDate } from "./tripForecastService";

const days = planHomeForecast("2027-02-05", "2027-02-15");
const values: TripForecastByDate = {
  "2027-02-05": { status: "ready", values: { low: 0, high: 6, feelsLow: -3, feelsHigh: null, code: 73 } },
  "2027-02-06": { status: "upcoming" },
  "2027-02-07": { status: "unavailable" },
};

describe("homepage weather forecast strip", () => {
  it("shows all dates with keyboard scrolling and temperature separated from feels-like", () => {
    const html = renderToStaticMarkup(<TripForecastStrip days={days} values={values} online />);
    expect(html).toContain("旅程天氣預報");
    expect(html).toContain('tabindex="0"');
    expect(html.match(/<time /g)).toHaveLength(11);
    expect(html).toContain("2/5–2/15 · 11 天");
    expect(html).toContain("0° / 6°");
    expect(html).toContain("體感 −3° / —");
    expect(html).toContain('aria-label="下雪"');
    expect(html).toContain("尚未提供");
    expect(html).toContain("暫時無法取得");
  });

  it("marks only the device-local date, even before weather loads", () => {
    const trip = { startDate: "2027-02-05", endDate: "2027-02-15" };
    const props = { ...trip, itinerary: { getDay: async () => { throw new Error("offline"); } },
      online: true, returnCity: "桃園", cacheRevision: 0 };
    const first = renderToStaticMarkup(<TripForecast {...props} now={new Date(2027, 1, 5, 0, 1)} />);
    const later = renderToStaticMarkup(<TripForecast {...props} now={new Date(2027, 1, 9, 23, 59)} />);
    const outside = renderToStaticMarkup(<TripForecast {...props} now={new Date(2027, 1, 16)} />);
    expect(first.match(/aria-current="date"/g)).toHaveLength(1);
    expect(first).toContain('aria-current="date"><time dateTime="2027-02-05"');
    expect(later).toContain('aria-current="date"><time dateTime="2027-02-09"');
    expect(outside).not.toContain('aria-current="date"');
  });

  it("shows earlier temperatures in the same format, without a historical label", () => {
    const html = renderToStaticMarkup(<TripForecastStrip days={days} values={values} online today="2027-02-06" />);
    expect(html).toContain('dateTime="2027-02-05"');
    expect(html).toContain("0° / 6°");
    expect(html).toContain("體感 −3° / —");
    expect(html).not.toMatch(/歷史天氣|已過預報日期/);
  });

  it("does not display stale temperature as a fresh forecast when offline", () => {
    const html = renderToStaticMarkup(<TripForecastStrip days={days} values={values} online={false} />);
    expect(html).toContain("離線無法更新");
    expect(html).not.toContain("0° / 6°");
  });
});
