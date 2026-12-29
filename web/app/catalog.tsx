"use client";
import Skeleton from "./skeleton";
import { useQuery } from "@tanstack/react-query";
import Image from "next/image";
import Link from "next/link";
import { useState } from "react";
import "./catalog.css";

type Screening = {
  id: number;
  starts_at: string;
  cinema_id: number;
  cinema: string;
  city: string;
  address: string;
  hall: string;
  base_price: string;
};
export type Movie = {
  id: number;
  title: string;
  genres: string[];
  rating: number;
  age_limit: number;
  duration_min: number;
  description: string;
  poster_key: string | null;
  trailer_url: string | null;
  screenings: Screening[];
};
const timeZone = "Europe/Kirov";
const date = new Intl.DateTimeFormat("sv-SE", { timeZone });
const stamp = new Intl.DateTimeFormat("ru-RU", {
  timeZone,
  month: "short",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});
const currency = new Intl.NumberFormat("ru-RU", {
  style: "currency",
  currency: "RUB",
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
});

async function load(id?: string): Promise<Movie[]> {
  const r = await fetch("/api/v1/movies" + (id ? "/" + id : ""), {
    cache: "no-store",
  });
  if (r.status === 404) return [];
  if (!r.ok) throw new Error();
  const data = await r.json();
  return id ? [data] : data;
}

export function Poster({ movie: m }: { movie: Movie }) {
  const [broken, setBroken] = useState(false);
  return (
    <div className={"poster tone" + (m.id % 3)}>
      {m.poster_key && !broken ? (
        <Image
          unoptimized
          fill
          alt=""
          src={
            "/media/" +
            m.poster_key.split("/").map(encodeURIComponent).join("/")
          }
          onError={() => setBroken(true)}
        />
      ) : (
        <div className="mountains" />
      )}
      <span>{m.age_limit}+</span>
    </div>
  );
}
function info(m: Movie) {
  return [...m.genres, m.duration_min + " мин"].join(" · ");
}
function price(s: Screening) {
  return currency.format(Number(s.base_price));
}
function Detail({ movie: m }: { movie: Movie }) {
  const url = m.trailer_url;
  return (
    <>
      <Link className="back" href="/">
        ← К афише
      </Link>
      <article className="detail">
        <Poster movie={m} />
        <div className="stack">
          <h1>{m.title}</h1>
          <p>
            {info(m)} · Рейтинг {m.rating.toFixed(1)} из 10
          </p>
          <div className="description">{m.description}</div>
          {url && (/^https:\/\//i.test(url) || url.startsWith("/media/")) && (
            <a
              className="back outline-btn"
              href={url}
              target="_blank"
              rel="noopener noreferrer"
            >
              Смотреть трейлер
            </a>
          )}
        </div>
      </article>
      <h2>Ближайшие сеансы</h2>
      {!m.screenings.length && <p>Сеансов пока нет.</p>}
      {m.screenings.map((s) => (
        <div key={s.id} id={"show-" + s.id} className="show">
          <strong>{stamp.format(new Date(s.starts_at))}</strong>
          <div>
            {s.cinema} · {s.hall}
            <p>
              {s.city}, {s.address}
            </p>
          </div>
          <Link className="outline-btn" href={"/seats/" + s.id}>
            {price(s)} · Схема зала
          </Link>
        </div>
      ))}
    </>
  );
}

export default function Catalog({ id }: { id?: string }) {
  const {
    data: movies,
    isPending,
    error,
    refetch,
  } = useQuery({
    queryKey: ["movies", id],
    queryFn: () => load(id),
    refetchInterval: 15000,
    refetchOnWindowFocus: true,
  });
  const [q, search] = useState("");
  const [genre, setGenre] = useState("");
  const [cinema, setCinema] = useState("");
  const [day, setDay] = useState("");
  if (isPending) return <Skeleton label="Загружаем афишу…" />;
  if (error)
    return (
      <p role="alert">
        Не удалось загрузить афишу.{" "}
        <button onClick={() => refetch()}>Повторить</button>
      </p>
    );
  if (id)
    return movies.length ? (
      <Detail movie={movies[0]} />
    ) : (
      <>
        <h1>Фильм не найден</h1>
        <Link href="/">К афише</Link>
      </>
    );
  const genres = Array.from(new Set(movies.flatMap((m) => m.genres))).sort();
  const cinemas = new Map(
    movies.flatMap((m) =>
      m.screenings.map(
        (s) => [String(s.cinema_id), s.city + " · " + s.cinema] as const,
      ),
    ),
  );
  const results = movies
    .filter(
      (m) =>
        m.title.toLowerCase().includes(q.trim().toLowerCase()) &&
        (!genre || m.genres.includes(genre)),
    )
    .map((m) => ({
      ...m,
      screenings: m.screenings.filter(
        (s) =>
          (!cinema || String(s.cinema_id) === cinema) &&
          (!day || date.format(new Date(s.starts_at)) === day),
      ),
    }))
    .filter((m) => (!cinema && !day) || m.screenings.length);
  return (
    <>
      <div>
        <h1>Афиша</h1>
        <p>Фильмы и ближайшие сеансы в кинотеатрах сети</p>
      </div>
      <div className="filters">
        <label>
          Поиск
          <input
            type="search"
            placeholder="Название фильма"
            value={q}
            onChange={(e) => search(e.target.value)}
          />
        </label>
        <label>
          Жанр
          <select value={genre} onChange={(e) => setGenre(e.target.value)}>
            <option value="">Все жанры</option>
            {genres.map((g) => (
              <option key={g}>{g}</option>
            ))}
          </select>
        </label>
        <label>
          Кинотеатр
          <select value={cinema} onChange={(e) => setCinema(e.target.value)}>
            <option value="">Все кинотеатры</option>
            {Array.from(cinemas, ([key, name]) => (
              <option key={key} value={key}>
                {name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Дата
          <input
            type="date"
            value={day}
            onChange={(e) => setDay(e.target.value)}
          />
        </label>
      </div>
      <div className="row">
        <h2>Сейчас в прокате</h2>
        {(genre || day || cinema || q) && (
          <button
            onClick={() => {
              setGenre("");
              setCinema("");
              setDay("");
              search("");
            }}
          >
            Сбросить фильтры
          </button>
        )}
      </div>
      {!results.length && (
        <p role="status">
          {movies.length
            ? "По этим фильтрам фильмов нет."
            : "Афиша пока пуста."}
        </p>
      )}
      <div className="films">
        {results.map((m) => (
          <article key={m.id}>
            <Link href={"/movies/" + m.id}>
              <Poster movie={m} />
              <h3>{m.title}</h3>
            </Link>
            <p>{info(m)}</p>
            <div className="row">
              {m.screenings.slice(0, 3).map((s) => (
                <Link
                  className="outline-btn"
                  key={s.id}
                  title={s.cinema}
                  href={"/seats/" + s.id}
                >
                  {stamp.format(new Date(s.starts_at))} · {price(s)}
                </Link>
              ))}
            </div>
          </article>
        ))}
      </div>
    </>
  );
}
