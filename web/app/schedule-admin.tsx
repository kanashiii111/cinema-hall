"use client";
import Skeleton from "./skeleton";
import { useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { scheduleAPI } from "./auth";
import { ArrowLeft, Plus } from "lucide-react";
import "./schedule-admin.css";

type RecordId = { id: number; revision: string };
type Cinema = RecordId & { name: string; city: string; address: string };
type Row = { count: number; vip: boolean };
type Hall = RecordId & {
  name: string;
  cinema_id: number;
  capacity: number;
  locked: boolean;
  layout: Row[];
};
type Showing = RecordId & {
  movie_id: number;
  hall_id: number;
  starts_at: string;
  ends_at: string;
  base_price: string;
  booked: boolean;
  status: string;
};
type Data = {
  cinemas: Cinema[];
  halls: Hall[];
  shows: Showing[];
  movies: {
    id: number;
    title: string;
    duration_min: number;
    is_published: boolean;
  }[];
};
const titles = { screenings: "Сеансы", cinemas: "Кинотеатры", halls: "Залы" };
type Tab = keyof typeof titles;
const local = (iso: string) =>
  new Date(Date.parse(iso) + 3 * 3600000).toISOString().slice(0, 16);
const clock = (iso: string) => local(iso).slice(11);
const date = (iso: string) => local(iso).slice(0, 10);
const dayLabel = (iso: string) =>
  new Date(iso).toLocaleDateString("ru-RU", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "Europe/Kirov",
  });
const price = (s: string) =>
  Number(s).toLocaleString("ru-RU", { maximumFractionDigits: 2 }) + " ₽";
const locationName = (c: Cinema) => c.city + " · " + c.name;

export default function ScheduleAdmin({ userId }: { userId: number }) {
  const cache = useQueryClient();
  const { data, error, refetch, isFetching } = useQuery({
    queryKey: ["timetable", userId],
    queryFn: () => scheduleAPI<Data>("schedule"),
    gcTime: 0,
  });
  const [tab, select] = useState<Tab>("screenings");
  const [editing, edit] = useState<number | null>(null);
  const [notice, message] = useState("");
  const [venue, filter] = useState("");
  const [hall, room] = useState("");
  const [day, setDay] = useState("");
  const [from, setFrom] = useState("");
  function reset() {
    filter("");
    room("");
    setDay("");
    setFrom("");
  }
  function change(t: Tab) {
    select(t);
    message("");
    reset();
    edit(null);
  }
  if (error)
    return (
      <p role="alert">
        {error.message} <button onClick={() => refetch()}>Повторить</button>
      </p>
    );
  if (!data) return <Skeleton label="Загрузка расписания…" />;
  const { cinemas, halls, movies, shows } = data;
  if (editing !== null)
    return (
      <Editor
        data={data}
        tab={tab}
        id={editing}
        back={async (note) => {
          message(note);
          if (note) {
            reset();
            void cache.invalidateQueries({ queryKey: ["movies"] });
            void cache.invalidateQueries({ queryKey: ["screenings"] });
          }
          await refetch();
          edit(null);
        }}
      />
    );
  const venues = new Map(cinemas.map((c) => [c.id, locationName(c)]));
  const rooms = halls.filter((h) => !venue || h.cinema_id === Number(venue));
  const visible = shows.filter(
    (s) =>
      (!day || day === date(s.starts_at)) &&
      (!from || clock(s.starts_at) >= from) &&
      (!hall || s.hall_id === Number(hall)) &&
      rooms.some((h) => h.id === s.hall_id),
  );
  const needCinema = tab === "halls" && !cinemas.length;
  const needHall = tab === "screenings" && !halls.some((h) => h.capacity);
  const needMovie = tab === "screenings" && !movies.some((m) => m.is_published);
  const action = {
    cinemas: "Добавить кинотеатр",
    halls: "Добавить зал",
    screenings: "Добавить сеанс",
  }[tab];
  const button = (id: number) => (
    <button
      className="outline-btn"
      disabled={isFetching}
      onClick={() => edit(id)}
    >
      Изменить
    </button>
  );
  return (
    <>
      <div className="row">
        <h1 className="grow">{titles[tab]}</h1>
        <button
          className="primary row"
          disabled={isFetching || needCinema || needHall || needMovie}
          onClick={() => edit(0)}
        >
          <Plus size={17} />
          {action}
        </button>
      </div>
      <div className="row admin-tabs">
        {(Object.keys(titles) as Tab[]).map((t) => (
          <button key={t} aria-pressed={tab === t} onClick={() => change(t)}>
            {titles[t]}
          </button>
        ))}
      </div>
      {notice && <p role="status">{notice}</p>}
      {needCinema && <p>Сначала добавьте кинотеатр.</p>}
      {needHall && <p>Для сеанса создайте кинотеатр и зал с местами.</p>}
      {needMovie && <p>Опубликуйте фильм в разделе «Фильмы».</p>}
      {tab === "screenings" && (
        <>
          <div className="filters">
            <label>
              Дата
              <input
                type="date"
                value={day}
                onChange={(e) => setDay(e.target.value)}
              />
            </label>
            <label>
              Кинотеатр
              <select
                aria-label="Кинотеатр"
                value={venue}
                onChange={(e) => {
                  filter(e.target.value);
                  room("");
                }}
              >
                <option value="">Все кинотеатры</option>
                {cinemas.map((c) => (
                  <option key={c.id} value={c.id}>
                    {locationName(c)}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Зал
              <select
                aria-label="Зал"
                value={hall}
                onChange={(e) => room(e.target.value)}
              >
                <option value="">Все залы</option>
                {rooms.map((h) => (
                  <option key={h.id} value={h.id}>
                    {h.name} · {venues.get(h.cinema_id)}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Начало с (МСК)
              <input
                type="time"
                value={from}
                onChange={(e) => setFrom(e.target.value)}
              />
            </label>
          </div>
          {(venue || hall || day || from) && (
            <button className="back" onClick={reset}>
              Сбросить фильтры
            </button>
          )}
          {!visible.length && <p>Нет предстоящих сеансов.</p>}
        </>
      )}
      <div className="plan-list">
        {tab === "cinemas" &&
          cinemas.map((c) => (
            <article key={c.id}>
              <div className="grow">
                <h3>{c.name}</h3>
                <p>
                  {c.city}, {c.address}
                </p>
              </div>
              {button(c.id)}
            </article>
          ))}
        {tab === "halls" &&
          halls.map((h) => (
            <article key={h.id}>
              <div className="grow">
                <h3>{h.name}</h3>
                <p>
                  {venues.get(h.cinema_id)} · Мест: {h.capacity}
                </p>
              </div>
              {button(h.id)}
            </article>
          ))}
        {tab === "screenings" &&
          visible.map((s) => {
            const h = halls.find((h) => h.id === s.hall_id)!;
            const m = movies.find((m) => m.id === s.movie_id)!;
            return (
              <article key={s.id}>
                <div>
                  <b>
                    {clock(s.starts_at)} – {clock(s.ends_at)}
                  </b>
                  <p>{dayLabel(s.starts_at)}</p>
                </div>
                <div className="grow">
                  <h3>{m.title}</h3>
                  <p>
                    {venues.get(h.cinema_id)} · {h.name}
                  </p>
                </div>
                <strong>{price(s.base_price)}</strong>
                {s.status === "cancelled" ? (
                  <span>Отменён</span>
                ) : (
                  <>
                    {!m.is_published && <span>Скрыт</span>}
                    {button(s.id)}
                  </>
                )}
              </article>
            );
          })}
      </div>
    </>
  );
}

type Props = {
  data: Data;
  tab: Tab;
  id: number;
  back: (message: string) => Promise<void>;
};
function Editor({ data, tab, id, back }: Props) {
  const cinema = data.cinemas.find((c) => c.id === id);
  const hall = data.halls.find((h) => h.id === id);
  const show = data.shows.find((s) => s.id === id);
  const [busy, wait] = useState(false);
  const [error, fail] = useState("");
  const [confirm, ask] = useState(false);
  const [rows, layout] = useState<Row[]>(() =>
    tab === "halls" && hall?.layout.length
      ? hall.layout.map((r) => ({ count: r.count, vip: r.vip }))
      : Array.from({ length: 4 }, () => ({ count: 8, vip: false })),
  );
  const [venue, choose] = useState(
    tab === "halls"
      ? hall?.cinema_id
      : data.halls.find((h) => h.id === show?.hall_id)?.cinema_id,
  );
  const [movie, pick] = useState(show?.movie_id);
  const [start, begin] = useState(show ? local(show.starts_at) : "");
  const selected = data.movies.find((m) => m.id === movie);
  const original =
    show && local(show.starts_at) === start ? show.starts_at : null;
  const startsAt =
    original ||
    (start && Number.isFinite(Date.parse(start + "+03:00"))
      ? new Date(start + "+03:00").toISOString()
      : "");
  const end =
    selected && startsAt
      ? original && show && show.movie_id === movie
        ? show.ends_at
        : new Date(
            Date.parse(startsAt) + selected.duration_min * 60000,
          ).toISOString()
      : null;
  async function save(body: object, cancel = false) {
    wait(true);
    fail("");
    try {
      await scheduleAPI(
        tab + (id ? "/" + id : ""),
        cancel ? "DELETE" : id ? "PUT" : "POST",
        body,
      );
      await back(cancel ? "Сеанс отменён." : "Изменения сохранены.");
    } catch (e) {
      fail((e as Error).message);
    } finally {
      wait(false);
    }
  }
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    if (tab === "cinemas")
      return save({
        name: f.get("name"),
        city: f.get("city"),
        address: f.get("address"),
        revision: cinema?.revision,
      });
    if (tab === "halls")
      return save({
        name: f.get("name"),
        cinema_id: venue,
        rows: hall?.locked ? undefined : rows,
        revision: hall?.revision,
      });
    return save({
      movie_id: movie,
      hall_id: show?.booked ? show.hall_id : Number(f.get("hall")),
      starts_at: startsAt,
      base_price: String(f.get("price")).replace(",", "."),
      revision: show?.revision,
    });
  }
  return (
    <>
      <button className="back" disabled={busy} onClick={() => back("")}>
        <ArrowLeft size={16} />
        {titles[tab]}
      </button>
      <form className="planner card stack" onSubmit={submit}>
        <h1>
          {id
            ? "Редактирование"
            : {
                cinemas: "Новый кинотеатр",
                halls: "Новый зал",
                screenings: "Новый сеанс",
              }[tab]}
        </h1>
        <fieldset disabled={busy} className="stack">
          {tab === "cinemas" ? (
            <>
              <label>
                Название
                <input
                  name="name"
                  required
                  maxLength={120}
                  defaultValue={cinema?.name}
                />
              </label>
              <label>
                Город
                <input
                  name="city"
                  required
                  maxLength={80}
                  defaultValue={cinema?.city}
                />
              </label>
              <label>
                Адрес
                <input
                  name="address"
                  required
                  maxLength={255}
                  defaultValue={cinema?.address}
                />
              </label>
            </>
          ) : (
            <>
              {tab === "screenings" && (
                <label>
                  Фильм
                  <select
                    aria-label="Фильм"
                    required
                    value={movie ?? ""}
                    disabled={show?.booked}
                    onChange={(e) => pick(Number(e.target.value))}
                  >
                    <option disabled value="">
                      Выберите фильм
                    </option>
                    {data.movies
                      .filter((m) => m.is_published || m.id === show?.movie_id)
                      .map((m) => (
                        <option value={m.id} key={m.id}>
                          {m.title} · {m.duration_min} мин
                        </option>
                      ))}
                  </select>
                </label>
              )}
              <label>
                Кинотеатр
                <select
                  aria-label="Кинотеатр"
                  required
                  disabled={tab === "halls" ? !!id : show?.booked}
                  value={venue ?? ""}
                  onChange={(e) => choose(Number(e.target.value))}
                >
                  <option disabled value="">
                    Выберите кинотеатр
                  </option>
                  {data.cinemas.map((c) => (
                    <option key={c.id} value={c.id}>
                      {locationName(c)}
                    </option>
                  ))}
                </select>
              </label>
              {tab === "halls" ? (
                <>
                  <label>
                    Название зала
                    <input
                      name="name"
                      required
                      maxLength={60}
                      defaultValue={hall?.name}
                    />
                  </label>
                  <h2>
                    Схема зала · {rows.reduce((n, r) => n + r.count, 0)} мест
                  </h2>
                  {hall?.locked && (
                    <p>
                      Зал уже использован в расписании. Можно изменить только
                      название.
                    </p>
                  )}
                  <fieldset disabled={hall?.locked} className="layout-editor">
                    {rows.map((row, i) => (
                      <div key={i} className="row">
                        <label>
                          Ряд {i + 1}
                          <input
                            aria-label={"Мест в ряду " + (i + 1)}
                            type="number"
                            min={1}
                            max={100}
                            required
                            value={row.count || ""}
                            onChange={(e) =>
                              layout(
                                rows.map((r, j) =>
                                  i === j
                                    ? { ...r, count: Number(e.target.value) }
                                    : r,
                                ),
                              )
                            }
                          />
                        </label>
                        <label>
                          <input
                            type="checkbox"
                            checked={row.vip}
                            onChange={(e) =>
                              layout(
                                rows.map((r, j) =>
                                  i === j ? { ...r, vip: e.target.checked } : r,
                                ),
                              )
                            }
                          />{" "}
                          VIP
                        </label>
                        <button
                          type="button"
                          disabled={rows.length === 1}
                          onClick={() => layout(rows.filter((_, j) => i !== j))}
                        >
                          Убрать
                        </button>
                      </div>
                    ))}
                    <button
                      type="button"
                      disabled={rows.length >= 100}
                      onClick={() =>
                        layout([...rows, { ...rows[rows.length - 1] }])
                      }
                    >
                      + Добавить ряд
                    </button>
                  </fieldset>
                </>
              ) : (
                <>
                  <label>
                    Зал
                    <select
                      aria-label="Зал"
                      name="hall"
                      key={venue}
                      required
                      disabled={show?.booked}
                      defaultValue={show?.hall_id ?? ""}
                    >
                      <option disabled value="">
                        Выберите зал
                      </option>
                      {data.halls
                        .filter((h) => h.cinema_id === venue && h.capacity > 0)
                        .map((h) => (
                          <option key={h.id} value={h.id}>
                            {h.name} · {h.capacity} мест
                          </option>
                        ))}
                    </select>
                  </label>
                  <label>
                    Начало (МСК)
                    <input
                      type="datetime-local"
                      required
                      disabled={show?.booked}
                      value={start}
                      onChange={(e) => begin(e.target.value)}
                    />
                  </label>
                  {end && (
                    <p>
                      Окончание: {dayLabel(end)}, {clock(end)}
                    </p>
                  )}
                  <label>
                    Цена билета, ₽
                    <input
                      required
                      name="price"
                      inputMode="decimal"
                      placeholder="350,50"
                      defaultValue={show?.base_price}
                      pattern="[0-9]{1,8}([.,][0-9]{1,2})?"
                    />
                  </label>
                  {show?.booked && (
                    <p>
                      Есть заказы. Новая цена действует только на будущие
                      билеты.
                    </p>
                  )}
                </>
              )}
            </>
          )}
          {error && <p role="alert">{error}</p>}
          {!confirm ? (
            <div className="row">
              <button className="primary" type="submit">
                {busy ? "Сохранение…" : "Сохранить"}
              </button>
              {tab === "screenings" && show && !show.booked && (
                <button
                  type="button"
                  className="cancel-show"
                  onClick={() => ask(true)}
                >
                  Отменить сеанс
                </button>
              )}
            </div>
          ) : (
            <div className="row">
              <p>Сеанс исчезнет из расписания.</p>
              <button
                type="button"
                className="cancel-show"
                onClick={() => save({ revision: show?.revision }, true)}
              >
                Подтвердить отмену
              </button>
              <button type="button" onClick={() => ask(false)}>
                Назад
              </button>
            </div>
          )}
        </fieldset>
      </form>
    </>
  );
}
