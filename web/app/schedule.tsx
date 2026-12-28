"use client";
import Link from "next/link";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import "./schedule.css";

type Seat = {
  row: number;
  number: number;
  type: "standard" | "vip";
  occupied: boolean;
};
type Show = {
  id: number;
  movie_id: number;
  hall_id: number;
  cinema_id: number;
  city: string;
  cinema: string;
  hall: string;
  title: string;
  address: string;
  starts_at: string;
  ends_at: string;
  base_price: string;
  age_limit: number;
  seats: Seat[] | null;
};

const timeZone = "Europe/Kirov";
const day = new Intl.DateTimeFormat("sv-SE", { timeZone });
const clock = new Intl.DateTimeFormat("ru-RU", {
  timeZone,
  hour: "2-digit",
  minute: "2-digit",
});
const short = new Intl.DateTimeFormat("ru-RU", {
  timeZone,
  day: "numeric",
  month: "short",
});
const rub = new Intl.NumberFormat("ru-RU", {
  style: "currency",
  currency: "RUB",
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
});

async function load(id?: string): Promise<Show[]> {
  const response = await fetch("/api/v1/screenings" + (id ? "/" + id : ""), {
    cache: "no-store",
  });
  if (response.status === 404) return [];
  if (!response.ok) throw new Error();
  const data = await response.json();
  return id ? [data] : data;
}

function Hall({ show: s }: { show: Show }) {
  const rows = new Map<number, Seat[]>();
  for (const seat of s.seats ?? []) {
    if (!rows.has(seat.row)) rows.set(seat.row, []);
    rows.get(seat.row)!.push(seat);
  }
  const start = new Date(s.starts_at);
  return (
    <>
      <Link className="back" href="/schedule">
        ← Расписание
      </Link>
      <div>
        <h1>
          {s.title} · {s.age_limit}+
        </h1>
        <p>
          {s.cinema}, {s.city}, {s.address} · {s.hall}
        </p>
      </div>
      <div className="row">
        <strong>
          {short.format(start)} · {clock.format(start)} –{" "}
          {clock.format(new Date(s.ends_at))}
        </strong>
        <span>Билет {rub.format(Number(s.base_price))}</span>
      </div>
      <section className="card hall-map" aria-label="Схема зала">
        {rows.size ? (
          <>
            <div className="screen">Экран</div>
            <div className="seat-plan">
              {Array.from(rows, ([n, seats]) => (
                <div key={n} className="seat-line">
                  <small>Ряд {n}</small>
                  {seats.map((seat) => (
                    <span
                      key={seat.number}
                      style={{ gridColumn: seat.number + 1 }}
                      className={seat.occupied ? "occupied" : seat.type}
                      title={
                        seat.occupied
                          ? "Занято"
                          : seat.type === "vip"
                            ? "VIP"
                            : "Стандарт"
                      }
                    >
                      {seat.number}
                    </span>
                  ))}
                </div>
              ))}
            </div>
            <p>Стандарт · VIP · Занятые места отмечены серым</p>
          </>
        ) : (
          <p>Для этого зала ещё нет схемы.</p>
        )}
      </section>
    </>
  );
}

export default function Schedule({ id }: { id?: string }) {
  const {
    data: all = [],
    isPending,
    error,
    refetch,
  } = useQuery({
    queryKey: ["screenings", id],
    queryFn: () => load(id),
    refetchInterval: 15000,
    refetchOnWindowFocus: true,
  });
  const [city, setCity] = useState(""),
    [cinema, setCinema] = useState(""),
    [hall, setHall] = useState(""),
    [date, setDate] = useState(""),
    [time, setTime] = useState("");
  if (isPending) return <p role="status">Загружаем расписание…</p>;
  if (error)
    return (
      <p role="alert">
        Не удалось загрузить расписание.{" "}
        <button onClick={() => refetch()}>Повторить</button>
      </p>
    );
  if (id)
    return all.length ? (
      <Hall show={all[0]} />
    ) : (
      <>
        <h1>Сеанс недоступен</h1>
        <Link href="/schedule">К расписанию</Link>
      </>
    );
  const region = all.filter((s) => !city || s.city === city);
  const venues = region.filter(
    (s) => !cinema || String(s.cinema_id) === cinema,
  );
  const shows = venues.filter(
    (s) =>
      (!hall || String(s.hall_id) === hall) &&
      (!date || day.format(new Date(s.starts_at)) === date) &&
      (!time || clock.format(new Date(s.starts_at)) >= time),
  );
  return (
    <>
      <div className="row schedule-head">
        <h1>Расписание</h1>
        <select
          aria-label="Город"
          value={city}
          onChange={(e) => {
            setCity(e.target.value);
            setCinema("");
            setHall("");
          }}
        >
          <option value="">Все города</option>
          {[...new Set(all.map((s) => s.city))].map((v) => (
            <option key={v}>{v}</option>
          ))}
        </select>
      </div>
      <div className="filters">
        <label>
          Дата
          <input
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
          />
        </label>
        <label>
          Кинотеатр
          <select
            aria-label="Кинотеатр"
            value={cinema}
            onChange={(e) => {
              setCinema(e.target.value);
              setHall("");
            }}
          >
            <option value="">Все кинотеатры</option>
            {[...new Map(region.map((s) => [s.cinema_id, s.cinema]))].map(
              ([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ),
            )}
          </select>
        </label>
        <label>
          Зал
          <select aria-label="Зал" value={hall} onChange={(e) => setHall(e.target.value)}>
            <option value="">Все залы</option>
            {[
              ...new Map(
                venues.map((s) => [
                  s.hall_id,
                  cinema ? s.hall : s.cinema + " · " + s.hall,
                ]),
              ),
            ].map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </label>
        <label>
          Начало с (МСК)
          <input
            type="time"
            value={time}
            onChange={(e) => setTime(e.target.value)}
          />
        </label>
      </div>
      {(city || cinema || hall || time || date) && (
        <button
          className="back"
          onClick={() => {
            setCity("");
            setCinema("");
            setHall("");
            setTime("");
            setDate("");
          }}
        >
          Сбросить фильтры
        </button>
      )}
      {!shows.length ? (
        <p role="status">Сеансов по этим фильтрам нет.</p>
      ) : (
        <table className="schedule">
          <thead>
            <tr>
              {["Время", "Фильм", "Кинотеатр", "Зал", "Цена", ""].map((h) => (
                <th key={h}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {shows.map((s) => (
              <tr key={s.id}>
                <td>
                  <strong>{clock.format(new Date(s.starts_at))}</strong>
                  <small>{short.format(new Date(s.starts_at))}</small>
                </td>
                <td>
                  <Link href={"/movies/" + s.movie_id}>{s.title}</Link>{" "}
                  <small>{s.age_limit}+</small>
                </td>
                <td>
                  {s.cinema}
                  <small>
                    {s.city}, {s.address}
                  </small>
                </td>
                <td>{s.hall}</td>
                <td>{rub.format(Number(s.base_price))}</td>
                <td>
                  <Link className="outline-btn" href={"/seats/" + s.id}>
                    Схема зала
                  </Link>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}
