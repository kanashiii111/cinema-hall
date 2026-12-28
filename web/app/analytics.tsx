"use client";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { scheduleAPI } from "./auth";
import "./analytics.css";

type Show = {
  id: number;
  starts_at: string;
  ended: boolean;
  cinema_id: number;
  cinema: string;
  city: string;
  hall: string;
  movie_id: number;
  title: string;
  capacity: number;
  orders: number;
  tickets: number;
  visits: number;
  cancelled: number;
  amount: string;
};
const zone = "Europe/Kirov";
const day = new Intl.DateTimeFormat("sv-SE", { timeZone: zone });
const clock = new Intl.DateTimeFormat("ru-RU", {
  timeZone: zone,
  dateStyle: "short",
  timeStyle: "short",
});
const rub = new Intl.NumberFormat("ru-RU", {
  style: "currency",
  currency: "RUB",
  minimumFractionDigits: 0,
});
const percent = new Intl.NumberFormat("ru-RU", {
  style: "percent",
  maximumFractionDigits: 1,
});
const cinema = (s: Show) => s.city + " · " + s.cinema;
const label = (s: Show) =>
  clock.format(new Date(s.starts_at)) +
  " · " +
  s.title +
  " · " +
  cinema(s) +
  " · " +
  s.hall;
function totals(rows: Show[]) {
  let orders = 0,
    tickets = 0,
    visits = 0,
    cancelled = 0,
    kopecks = 0,
    seats = 0,
    admitted = 0;
  for (const s of rows) {
    orders += s.orders;
    tickets += s.tickets;
    visits += s.visits;
    cancelled += s.cancelled;
    kopecks += Math.round(Number(s.amount) * 100);
    if (s.ended) {
      seats += s.capacity;
      admitted += s.visits;
    }
  }
  return [
    orders,
    tickets,
    visits,
    cancelled,
    seats,
    seats ? percent.format(admitted / seats) : "—",
    rub.format(kopecks / 100),
  ];
}
const metrics = [
  "Заказы",
  "Билеты",
  "Посещения",
  "Возвраты",
  "Мест на завершённых сеансах",
  "Заполняемость",
  "Сумма билетов",
];
const modes = ["Кинотеатры", "Фильмы", "Сеансы", "По дням"];
function Daily({ rows }: { rows: Show[] }) {
  const days = new Map<string, { tickets: number; visits: number }>();
  for (const row of rows) {
    const key = day.format(new Date(row.starts_at));
    const value = days.get(key) ?? { tickets: 0, visits: 0 };
    value.tickets += row.tickets;
    value.visits += row.visits;
    days.set(key, value);
  }
  const peak = Math.max(1, ...Array.from(days.values(), (d) => d.tickets));
  return (
    <section className="card stack">
      <h2>Билеты и посещения по дням</h2>
      <div className="day-chart">
        {Array.from(days, ([key, d]) => (
          <div key={key}>
            <time dateTime={key}>{key.split("-").reverse().join(".")}</time>
            <div aria-hidden="true">
              <i style={{ width: (d.tickets / peak) * 100 + "%" }} />
              <i style={{ width: (d.visits / peak) * 100 + "%" }} />
            </div>
            <span>
              Билеты {d.tickets} · Посещения {d.visits}
            </span>
          </div>
        ))}
      </div>
    </section>
  );
}
export default function Analytics({ summary = false }: { summary?: boolean }) {
  const columns = summary ? [0, 2, 3] : metrics.map((_, i) => i);
  const [from, start] = useState(() => day.format(Date.now() - 6 * 86400000));
  const [to, end] = useState(() => day.format(Date.now()));
  const [venue, setVenue] = useState("");
  const [movie, setMovie] = useState("");
  const [show, setShow] = useState("");
  const [mode, group] = useState(summary ? 1 : 0);
  const valid =
    !!from &&
    !!to &&
    from <= to &&
    Date.parse(to) - Date.parse(from) < 366 * 86400000;
  const {
    data = [],
    isLoading,
    error,
    refetch,
    isFetching,
  } = useQuery({
    queryKey: ["analytics", from, to],
    enabled: valid,
    gcTime: 0,
    retry: false,
    queryFn: () => scheduleAPI<Show[]>("analytics?from=" + from + "&to=" + to),
  });
  function reset() {
    setVenue("");
    setMovie("");
    setShow("");
  }
  const venues = new Map(data.map((s) => [s.cinema_id, cinema(s)]));
  const local = data.filter((s) => !venue || String(s.cinema_id) === venue);
  const films = new Map(local.map((s) => [s.movie_id, s.title]));
  const screenings = local.filter(
    (s) => !movie || String(s.movie_id) === movie,
  );
  const selected = screenings.filter((s) => !show || String(s.id) === show);
  const groups = new Map<string, { name: string; rows: Show[] }>();
  for (const s of selected) {
    const date = day.format(new Date(s.starts_at));
    const key = [String(s.cinema_id), String(s.movie_id), String(s.id), date][
      mode
    ];
    if (!groups.has(key))
      groups.set(key, {
        name: [
          cinema(s),
          s.title,
          label(s),
          date.split("-").reverse().join("."),
        ][mode],
        rows: [],
      });
    groups.get(key)!.rows.push(s);
  }
  return (
    <section className="analytics stack">
      <div className="row">
        <h1 className="grow">{summary ? "Сводка" : "Аналитика"}</h1>
        <button disabled={!valid || isFetching} onClick={() => refetch()}>
          Обновить
        </button>
      </div>
      <div className="card report-filters">
        <label>
          Сеансы с
          <input
            type="date"
            value={from}
            onChange={(e) => {
              start(e.target.value);
              reset();
            }}
          />
        </label>
        <label>
          По включительно
          <input
            type="date"
            value={to}
            onChange={(e) => {
              end(e.target.value);
              reset();
            }}
          />
        </label>
        <label>
          Кинотеатр
          <select
            value={venue}
            onChange={(e) => {
              reset();
              setVenue(e.target.value);
            }}
          >
            <option value="">Все кинотеатры</option>
            {Array.from(venues, ([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Фильм
          <select
            value={movie}
            onChange={(e) => {
              setMovie(e.target.value);
              setShow("");
            }}
          >
            <option value="">Все фильмы</option>
            {Array.from(films, ([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Сеанс
          <select value={show} onChange={(e) => setShow(e.target.value)}>
            <option value="">Все сеансы</option>
            {screenings.map((s) => (
              <option key={s.id} value={s.id}>
                {label(s)}
              </option>
            ))}
          </select>
        </label>
      </div>
      {!valid ? (
        <p role="alert">Выберите период от 1 до 366 дней.</p>
      ) : error ? (
        <p role="alert">{error.message}</p>
      ) : isLoading ? (
        <p>Загрузка статистики…</p>
      ) : !selected.length ? (
        <p>За этот период нет сеансов с выбранными фильтрами.</p>
      ) : (
        <>
          <div className="report-values">
            {totals(selected).map(
              (v, i) =>
                columns.includes(i) && (
                  <div className="card" key={metrics[i]}>
                    <small>{metrics[i]}</small>
                    <strong>{v}</strong>
                  </div>
                ),
            )}
          </div>
          <p>
            Заказы и сумма учитывают действующие и использованные билеты.
            Заполняемость — доля мест с отмеченным проходом на завершённых
            сеансах. Время кировское.
          </p>
          {summary ? (
            <h2>Заказы по фильмам</h2>
          ) : (
            <>
              <Daily rows={selected} />
              <div className="row admin-tabs">
                {modes.map((m, i) => (
                  <button
                    key={m}
                    aria-pressed={mode === i}
                    onClick={() => group(i)}
                  >
                    {m}
                  </button>
                ))}
              </div>
            </>
          )}{" "}
          <div className="report-table card">
            <table aria-label={modes[mode]}>
              <thead>
                <tr>
                  <th scope="col">{modes[mode]}</th>
                  {metrics.map(
                    (m, i) =>
                      columns.includes(i) && (
                        <th key={m} scope="col">
                          {m}
                        </th>
                      ),
                  )}
                </tr>
              </thead>
              <tbody>
                {Array.from(groups, ([id, g]) => (
                  <tr key={id}>
                    <th scope="row">{g.name}</th>
                    {totals(g.rows).map(
                      (v, i) =>
                        columns.includes(i) && <td key={metrics[i]}>{v}</td>,
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}
