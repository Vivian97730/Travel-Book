import { describe, expect, it, vi } from "vitest";
import { baselineForecast, loadTripForecast, planHomeForecast } from "./tripForecastService";

const days = planHomeForecast("2027-02-05", "2027-02-15", Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`2027-02-${String(i + 5).padStart(2, "0")}`, i === 2 ? "Vienna → Hallstatt" : i === 8 ? "維也納→布拉提斯拉瓦→維也納" : "Vienna"])), "桃園");
const recent = new Date("2027-02-04T12:00:00Z");

function daily(date: string[], low: (number | null)[], apparent: (number | null)[]) {
  return { daily: { time: date, temperature_2m_min: low, temperature_2m_max: [7, 9],
    apparent_temperature_min: apparent, apparent_temperature_max: [4, 6], weather_code: [0, 73] } };
}

describe("home trip forecast", () => {
  it("scopes the eleven cards to the approved travel dates and destinations", () => {
    expect(days.map(({ city }) => city)).toEqual([
      "維也納", "維也納", "哈修塔特", "維也納", "維也納", "維也納",
      "維也納", "維也納", "布拉提斯拉瓦", "維也納", "桃園",
    ]);
    expect(days[0].date).toBe("2027-02-05");
    expect(days[10].date).toBe("2027-02-15");
    expect(planHomeForecast("2027-02-01", "2027-02-15")).toEqual([]);
  });

  it("uses the authorized city list and does not send unsupported cities", async () => {
    const unknown = planHomeForecast("2027-02-05", "2027-02-15", { "2027-02-05": "Other destination" }).slice(0, 1);
    const fetcher = vi.fn<typeof fetch>();
    expect(unknown[0]).toMatchObject({ city: "Other destination", destination: null });
    expect((await loadTripForecast(unknown, { now: recent, fetcher }))["2027-02-05"].status).toBe("unknownCity");
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("does not call Open-Meteo before the forecast window or when every date is older than 92 local days", async () => {
    const fetcher = vi.fn<typeof fetch>();
    const future = await loadTripForecast(days, { now: new Date("2026-12-04T15:00:00Z"), fetcher });
    const past = await loadTripForecast(days, { now: new Date("2027-05-19T03:00:00Z"), fetcher });
    expect(Object.values(future).every(({ status }) => status === "upcoming")).toBe(true);
    expect(Object.values(past).every(({ status }) => status === "unavailable")).toBe(true);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("starts at local midnight 15 calendar days ahead, and uses destination time on the last day", () => {
    expect(baselineForecast(days, new Date("2027-01-20T22:59:00Z"))["2027-02-05"].status).toBe("upcoming");
    expect(baselineForecast(days, new Date("2027-01-20T23:00:00Z"))["2027-02-05"].status).toBe("pending");
    expect(baselineForecast(days, new Date("2027-05-18T15:59:00Z"))["2027-02-15"].status).toBe("pending");
    expect(baselineForecast(days, new Date("2027-05-18T16:00:00Z"))["2027-02-15"].status).toBe("unavailable");
  });

  it("batches cities without sending private itinerary data and reads each city's matching date", async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json([
      daily(["2027-02-05", "2027-02-06"], [-1, 1], [-5, null]),
      daily(["2027-02-07"], [-7], [-10]),
    ]));
    const result = await loadTripForecast(days.slice(0, 3), { now: recent, fetcher });
    const url = new URL(String(fetcher.mock.calls[0][0]));
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(url.origin).toBe("https://api.open-meteo.com");
    expect([...url.searchParams.keys()]).toEqual(["latitude", "longitude", "forecast_days", "timezone", "daily"]);
    expect(url.searchParams.get("latitude")).toBe("48.2082,47.5622");
    expect(url.searchParams.get("longitude")).toBe("16.3738,13.6493");
    expect(url.searchParams.get("forecast_days")).toBe("16");
    expect(url.searchParams.get("timezone")).toBe("auto");
    expect(url.searchParams.get("daily")).toContain("apparent_temperature_min,apparent_temperature_max");
    expect(result["2027-02-05"]).toEqual({ status: "ready", values: { code: 0, low: -1, high: 7, feelsLow: -5, feelsHigh: 4 } });
    expect(result["2027-02-06"]).toEqual({ status: "ready", values: { code: 73, low: 1, high: 9, feelsLow: null, feelsHigh: 6 } });
    expect(result["2027-02-07"]).toMatchObject({ status: "ready", values: { low: -7, feelsLow: -10 } });
  });

  it("requests only as many previous local days as needed and reads them without changing the card data", async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json([
      daily(["2027-02-05", "2027-02-06"], [-2, 1], [-7, -2]),
      daily(["2027-02-07"], [-4], [-8]),
    ]));
    const result = await loadTripForecast(days.slice(0, 3), { now: new Date("2027-02-06T12:00:00Z"), fetcher });
    expect(fetcher).toHaveBeenCalledTimes(1);
    const url = new URL(String(fetcher.mock.calls[0][0]));
    expect(url.searchParams.get("past_days")).toBe("1");
    expect(result["2027-02-05"]).toMatchObject({ status: "ready", values: { low: -2, feelsLow: -7 } });
    expect(result["2027-02-06"].status).toBe("ready");
    expect(result["2027-02-07"].status).toBe("ready");
  });

  it("still loads returned dates after the trip if they are within the destination's 92-day window", async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json(daily(["2027-02-15"], [14], [11])));
    const result = await loadTripForecast(days, { now: new Date("2027-05-18T15:59:00Z"), fetcher });
    const url = new URL(String(fetcher.mock.calls[0][0]));
    expect(url.searchParams.get("past_days")).toBe("92");
    expect(url.searchParams.get("latitude")).toBe("25.0797");
    expect(result["2027-02-14"].status).toBe("unavailable");
    expect(result["2027-02-15"]).toMatchObject({ status: "ready", values: { low: 14, feelsLow: 11 } });
  });

  it("accepts the single-city object and leaves dates beyond the horizon untouched", async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json(daily(["2027-02-05"], [0], [-4])));
    const result = await loadTripForecast(days, { now: new Date("2027-01-21T00:00:00Z"), fetcher });
    expect(result["2027-02-05"]).toMatchObject({ status: "ready", values: { low: 0 } });
    expect(result["2027-02-06"].status).toBe("upcoming");
  });

  it("isolates missing date data and does not substitute another city's values", async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json([
      daily(["2027-02-05"], [1], [-3]),
      {},
    ]));
    const result = await loadTripForecast(days.slice(0, 3), { now: recent, fetcher });
    expect(result["2027-02-05"].status).toBe("ready");
    expect(result["2027-02-06"].status).toBe("unavailable");
    expect(result["2027-02-07"].status).toBe("unavailable");
  });

  it("handles network failures without manufacturing values outside the window", async () => {
    const fetcher = vi.fn<typeof fetch>().mockRejectedValue(new Error("network failure"));
    const result = await loadTripForecast(days, { now: new Date("2027-01-21T00:00:00Z"), fetcher });
    expect(result["2027-02-05"].status).toBe("unavailable");
    expect(result["2027-02-06"].status).toBe("upcoming");
  });
});
