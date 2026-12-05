import { CacheControls, useCacheRevision } from "../cache/CacheContext";
import { useEffect, useMemo, useRef, useState } from "react";
import type { ItineraryRepository } from "../itinerary/itineraryRepository";
import { Icon } from "../../components/Icon";
import heroImage from "../../../dist/assets/hero-winter-pine.jpg";
import { formatDepartureCountdown, isDeparturePending } from "./countdown";
import type { HomeRepository } from "./homeRepository";
import type { FactIcon, FlightLeg, FlightSummary, TravelFact, TripHome, WeatherState } from "./types";
import { TripForecast } from "./TripForecast";
import { loadCurrentWeather, weatherDescription } from "./weatherService";

interface FactFormValue {
  id?: string;
  icon: FactIcon;
  title: string;
  content: string;
}

export interface HomeSaveFailure {
  kind: "conflict" | "retry";
  message: string;
  actionLabel: "重新載入" | "重試保存";
}

export function homeSaveFailureFor(error: unknown): HomeSaveFailure {
  const code = typeof error === "object" && error !== null && "code" in error
    ? error.code
    : error instanceof Error
      ? error.message
      : null;
  return code === "VERSION_CONFLICT"
    ? {
        kind: "conflict",
        message: "資料已由其他裝置更新，草稿仍保留；請重新載入最新小知識。",
        actionLabel: "重新載入",
      }
    : {
        kind: "retry",
        message: "目前無法儲存小知識，草稿仍保留；請稍後重試。",
        actionLabel: "重試保存",
      };
}

export function createEmptyFact(): FactFormValue {
  return { icon: "info", title: "", content: "" };
}

export function tripRangeText(home: Pick<TripHome, "dateLabel" | "durationLabel">): string {
  return `${home.dateLabel}・${home.durationLabel}`;
}

export function FlightDuration({ duration }: { duration: string }) {
  return <span>{duration}</span>;
}

export function FlightLegLabel({ city, time, stop, dayOffset }: { city: string; time: string; stop: boolean; dayOffset?: number }) {
  return <span>{stop && <>{city}<br /></>}{time}{dayOffset ? <small className="flight-day-offset">＋{dayOffset} 日</small> : null}</span>;
}

export function FlightCard({ flight }: { flight: FlightSummary }) {
  const { direction, duration, legs } = flight;
  const date = legs[0]?.dateLabel;
  const split = legs.length % 2 === 0
    && legs.every((leg, index) => index % 2 !== 0 || Boolean(leg.flightNumber));

  return <article className="flight-row">
    <span className="flight-direction"><Icon name="plane" size={20} /></span>
    <div>
      <div className="flight-title"><strong>{direction}{date && ` (${date})`}</strong><FlightDuration duration={duration} /></div>
      {split ? legs.map((departure, index) => index % 2 === 0 && (
        <div key={index}>
          {index > 0 && <p className="flight-transfer">{departure.city}轉機</p>}
          <div className="flight-leg">
            <strong>{departure.flightNumber}</strong>
            <div className="flight-route">
              <FlightAirport leg={departure} />
              <span className="flight-line" aria-hidden="true" />
              <FlightAirport leg={legs[index + 1]} />
            </div>
          </div>
        </div>
      )) : (
        <div className="flight-route flight-route-legacy">
          {legs.map((leg, index) => <div className="flight-segment" key={index}>
            {index > 0 && <span className="flight-line" aria-hidden="true" />}
            <div className="flight-airport">
              <strong>{leg.airport}</strong>
              <FlightLegLabel city={leg.city} time={leg.time} stop={index > 0 && index < legs.length - 1} dayOffset={leg.dayOffset} />
            </div>
          </div>)}
        </div>
      )}
    </div>
  </article>;
}

function FlightAirport({ leg }: { leg: FlightLeg }) {
  return <div className="flight-airport">
    <strong>{leg.city} {leg.airport}</strong>
    <span>{leg.terminal && `${leg.terminal} · `}{leg.time}</span>
    {leg.dayOffset ? <small className="flight-day-offset">＋{leg.dayOffset} 日</small> : null}
  </div>;
}

export function HomePage({ repository, online, tripDates, itinerary }: {
  repository: HomeRepository; online: boolean; tripDates?: { startDate: string; endDate: string };
  itinerary?: Pick<ItineraryRepository, "getDay">;
}) {
  const [loadFailed, setLoadFailed] = useState(false);
  const [home, setHome] = useState<TripHome | null>(null);
  const [facts, setFacts] = useState<TravelFact[]>([]);
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formValue, setFormValue] = useState<FactFormValue | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [saveFailure, setSaveFailure] = useState<HomeSaveFailure | null>(null);
  const [weather, setWeather] = useState<WeatherState>({ status: "idle" });
  const [now, setNow] = useState(() => new Date());
  const cacheRevision = useCacheRevision(editing || saving);
  const requestedWeather = useRef(false);
  const editButtonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    let active = true;
    setLoadFailed(false);
    repository.getTripHome().then((data) => {
      if (!active) return;
      setHome(data);
      setFacts(data.facts);
    }).catch(() => { if (active) { setHome(null); setLoadFailed(true); } });
    return () => { active = false; };
  }, [repository, online, cacheRevision]);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (requestedWeather.current || !online) return;
    requestedWeather.current = true;
    setWeather({ status: "loading" });
    loadCurrentWeather()
      .then((snapshot) => setWeather({ status: "ready", snapshot }))
      .catch((error: Error) => setWeather({ status: "error", message: error.message }));
  }, [online]);

  useEffect(() => {
    if (editing) editButtonRef.current?.focus();
  }, [editing]);

  const countdownVisible = isDeparturePending(now);
  const countdown = useMemo(() => formatDepartureCountdown(now), [now]);

  if (!home) {
    return <main id="main" className="screen"><p className="loading-state">{loadFailed ? (online ? "目前無法讀取旅程首頁。" : "此裝置沒有首頁快照。") : "正在載入旅程首頁⋯"}</p></main>;
  }

  function startEditing() {
    if (!online) return;
    setFacts(structuredClone(home!.facts));
    setEditing(true);
    setMessage(null);
    setSaveFailure(null);
  }

  async function saveFacts() {
    if (!online) return;
    if (facts.some((fact) => !fact.title.trim() || !fact.content.trim())) {
      setMessage("每張小知識都需要標題與內容。 ");
      return;
    }

    setSaving(true);
    setMessage(null);
    setSaveFailure(null);
    try {
      const saved = await repository.saveTravelFacts(facts, home!.version);
      setHome(saved);
      setFacts(saved.facts);
      setEditing(false);
      setMessage("旅途小知識已儲存。 ");
    } catch (caught) {
      setSaveFailure(homeSaveFailureFor(caught));
    } finally {
      setSaving(false);
    }
  }

  async function reloadAfterConflict() {
    if (!online) return;
    setSaving(true);
    try {
      const refreshed = await repository.getTripHome();
      setHome(refreshed);
      setFacts(refreshed.facts);
      setEditing(false);
      setSaveFailure(null);
    } catch {
      setSaveFailure({
        kind: "conflict",
        message: "目前無法重新載入最新小知識，草稿仍保留；請稍後再試。",
        actionLabel: "重新載入",
      });
    } finally {
      setSaving(false);
    }
  }

  function submitFact(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!formValue) return;
    const title = formValue.title.trim();
    const content = formValue.content.trim();
    if (!title || !content) return;

    if (formValue.id) {
      setFacts((current) => current.map((fact) => fact.id === formValue.id ? { ...fact, icon: formValue.icon, title, content } : fact));
    } else {
      setFacts((current) => [...current, { id: crypto.randomUUID(), icon: formValue.icon, title, content, sortOrder: current.length }]);
    }
    setFormValue(null);
  }

  function removeFact(id: string) {
    setFacts((current) => current.filter((fact) => fact.id !== id));
  }

  return (
    <>
    <main id="main" className="screen home-screen">
      <header className="page-heading"><div><p className="eyebrow">Trip overview</p><h1>旅程首頁</h1></div></header>
      <section className="home-grid">
        <article className="card hero-card home-hero">
          <img className="hero-illustration" src={heroImage} alt="" aria-hidden="true" />
          <div className="hero-veil" />
          <div className="hero-copy">
            <div className="hero-heading">
              <span className="trip-range">{tripRangeText(home)}</span>
              <h2 className="hero-title">{home.title}<small>{home.subtitle}</small></h2>
            </div>
            <div className="hero-details">
              <div className="hero-meta">
                {countdownVisible && <div className="hero-metric"><span>距離起飛</span><strong>{countdown}</strong></div>}
                <WeatherMetric state={weather} online={online} />
              </div>
              <p className="location-status"><Icon name="location" size={15} />{weatherStatus(weather, online)}</p>
            </div>
            {tripDates && itinerary && <TripForecast {...tripDates} itinerary={itinerary} online={online} now={now}
              cacheRevision={cacheRevision} returnCity={home.flights.find((flight) => flight.direction === "回程")?.legs.at(-1)?.city ?? ""} />}
          </div>
        </article>
        <section className="card section-card" aria-labelledby="flights-title">
          <div className="section-head"><div><h2 id="flights-title">航班資訊</h2><p>各段時間依機場當地時區顯示</p></div><Icon name="plane" size={23} /></div>
          <div className="flight-list">
            {home.flights.map((flight) => <FlightCard flight={flight} key={flight.direction} />)}
          </div>
        </section>
      </section>

      <section className="card section-card" aria-labelledby="facts-title">
        <div className="section-head">
          <div><h2 id="facts-title">旅途小知識</h2>{editing && <p>編輯中的內容會在按下儲存後生效。</p>}</div>
          <button ref={editButtonRef} className="icon-button" type="button" onClick={editing ? saveFacts : startEditing} disabled={saving || !online} aria-label={editing ? (saving ? "儲存中" : "完成小知識編輯") : "編輯旅途小知識"} aria-pressed={editing}><Icon name={editing ? "check" : "edit"} size={19} /></button>
        </div>
        {!online && <p className="inline-notice"><Icon name="info" size={16} />目前離線，旅途小知識僅供查看。</p>}
        {message && <p className="inline-notice" role="status">{message}</p>}
        <div className="fact-grid">
          {facts.map((fact) => (
            <article className="fact-card" key={fact.id}>
              <span className="fact-icon"><Icon name={fact.icon} size={22} /></span>
              <h3>{fact.title}</h3><p>{fact.content}</p>
              {editing && <div className="fact-actions"><button className="icon-button" type="button" onClick={() => setFormValue({ id: fact.id, icon: fact.icon, title: fact.title, content: fact.content })} aria-label={`編輯${fact.title}`}><Icon name="edit" size={16} /></button><button className="icon-button fact-delete" type="button" onClick={() => removeFact(fact.id)} aria-label={`移除${fact.title}`}><Icon name="trash" size={16} /></button></div>}
            </article>
          ))}
        </div>
        {editing && <button className="secondary-button add-fact-button" type="button" onClick={() => setFormValue(createEmptyFact())}><Icon name="plus" size={17} />新增小知識</button>}
      </section>

    <CacheControls online={online} blocked={editing || saving} />
    </main>
    {saveFailure && <HomeSaveRecovery
      failure={saveFailure}
      busy={saving}
      online={online}
      onRecover={saveFailure.kind === "conflict" ? reloadAfterConflict : saveFacts}
    />}
    {formValue && <FactDialog value={formValue} onChange={setFormValue} onClose={() => setFormValue(null)} onSubmit={submitFact} />}
    </>
  );
}

export function HomeSaveRecovery({ failure, busy, online, onRecover }: {
  failure: HomeSaveFailure;
  busy: boolean;
  online: boolean;
  onRecover(): void;
}) {
  return <section className="itinerary-save-error" aria-label="小知識保存狀態">
    <p role="alert">{failure.message}</p>
    <button className="primary-button" type="button" disabled={busy || !online} onClick={onRecover}>
      {busy ? "處理中" : failure.actionLabel}
    </button>
  </section>;
}

export function WeatherMetric({ state, online }: { state: WeatherState; online: boolean }) {
  if (!online) return <div className="hero-metric"><span>目前天氣</span><strong>離線無法更新</strong></div>;
  if (state.status === "ready") return <div className="hero-metric"><span>目前天氣</span><strong>{state.snapshot.placeLabel && `${state.snapshot.placeLabel} `}{Math.round(state.snapshot.temperature)}°C・{weatherDescription(state.snapshot.weatherCode)}</strong><span>今天 {state.snapshot.temperatureMin == null ? "—" : `${Math.round(state.snapshot.temperatureMin)}°C`} / {state.snapshot.temperatureMax == null ? "—" : `${Math.round(state.snapshot.temperatureMax)}°C`}</span></div>;
  if (state.status === "error") return <div className="hero-metric"><span>目前天氣</span><strong>暫時無法取得</strong></div>;
  return <div className="hero-metric"><span>目前天氣</span><strong>正在取得⋯</strong></div>;
}

function weatherStatus(state: WeatherState, online: boolean): string {
  if (!online) return "離線狀態；不會更新定位與天氣。";
  if (state.status === "ready") {
    const updated = new Intl.DateTimeFormat("zh-TW", { hour: "2-digit", minute: "2-digit" }).format(new Date(state.snapshot.updatedAt));
    return `天氣來源：${state.snapshot.source}・更新於 ${updated}`;
  }
  if (state.status === "error") return state.message;
  return "只會在進入首頁時取得一次目前位置，不會保存座標。";
}

export function FactDialog({ value, onChange, onClose, onSubmit }: { value: FactFormValue; onChange: (value: FactFormValue) => void; onClose: () => void; onSubmit: (event: React.FormEvent<HTMLFormElement>) => void }) {
  const dialogRef = useDialogAccessibility(onClose);
  return <div className="dialog-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}><section ref={dialogRef} className="dialog react-dialog" role="dialog" aria-modal="true" aria-labelledby="fact-dialog-title"><form className="dialog-form" onSubmit={onSubmit}><header className="dialog-head"><h2 id="fact-dialog-title">{value.id ? "編輯小知識" : "新增小知識"}</h2><button className="icon-button" type="button" onClick={onClose} aria-label="關閉"><Icon name="close" size={20} /></button></header><div className="field-group"><label htmlFor="fact-title">標題</label><input className="field" id="fact-title" data-dialog-initial-focus value={value.title} maxLength={40} required onChange={(event) => onChange({ ...value, title: event.target.value })} /></div><div className="field-group"><label htmlFor="fact-content">內容</label><textarea className="field" id="fact-content" value={value.content} maxLength={160} required onChange={(event) => onChange({ ...value, content: event.target.value })} /></div><div className="dialog-actions"><button className="secondary-button" type="button" onClick={onClose}>取消</button><button className="primary-button" type="submit">套用</button></div></form></section></div>;
}

function useDialogAccessibility(onClose: () => void) {
  const dialogRef = useRef<HTMLElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const focusableSelector = "button:not(:disabled), a[href], input:not(:disabled), textarea:not(:disabled), select:not(:disabled), [tabindex]:not([tabindex='-1'])";
    const focusable = () => [...dialog.querySelectorAll<HTMLElement>(focusableSelector)]
      .filter((element) => !element.hidden && element.getAttribute("aria-hidden") !== "true");

    (dialog.querySelector<HTMLElement>("[data-dialog-initial-focus]") ?? focusable()[0])?.focus();

    function handleKeyDown(event: KeyboardEvent) {
      if (!dialog?.contains(document.activeElement)) return;
      if (event.key === "Escape") {
        event.preventDefault();
        onCloseRef.current();
        return;
      }
      if (event.key !== "Tab") return;
      const elements = focusable();
      if (!elements.length) return;
      const first = elements[0];
      const last = elements[elements.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }

    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      previousFocus?.focus();
    };
  }, []);

  return dialogRef;
}
