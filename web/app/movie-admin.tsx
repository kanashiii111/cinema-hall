"use client";
import Skeleton from "./skeleton";
import { useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Plus, Pencil, Film } from "lucide-react";
import Link from "next/link";
import { adminMovies } from "./auth";
import { Poster, type Movie } from "./catalog";
import "./movie-admin.css";

type Entry = Movie & { revision: string; is_published: boolean };

export default function MovieAdmin({ userId }: { userId: number }) {
  const cache = useQueryClient();
  const [editing, edit] = useState<Entry | "new" | null>(null);
  const [query, search] = useState("");
  const [status, filter] = useState("all");
  const [notice, setNotice] = useState("");
  const { data, refetch, isPending, isFetching, error } = useQuery({
    queryKey: ["adminMovies", userId],
    queryFn: () => adminMovies<Entry[]>(),
    gcTime: 0,
  });
  function back() {
    edit(null);
    void refetch();
  }
  if (editing)
    return (
      <Editor
        movie={editing === "new" ? undefined : editing}
        close={back}
        saved={(published) => {
          setNotice(
            published
              ? "Изменения опубликованы на афише."
              : "Фильм сохранён в черновиках.",
          );
          search("");
          filter("all");
          void cache.invalidateQueries({ queryKey: ["movies"] });
          back();
        }}
      />
    );
  const list = isFetching
    ? undefined
    : data?.filter(
        (m) =>
          (status === "all" || m.is_published === (status === "public")) &&
          m.title.toLowerCase().includes(query.trim().toLowerCase()),
      );
  return (
    <>
      <div className="row">
        <div className="grow">
          <small>Управление кинотеатром</small>
          <h1>Фильмы</h1>
        </div>
        <button
          className="primary row"
          onClick={() => {
            setNotice("");
            edit("new");
          }}
        >
          <Plus size={18} />
          Добавить фильм
        </button>
      </div>
      <div className="row admin-filter">
        <input
          className="grow"
          type="search"
          aria-label="Поиск по названию"
          placeholder="Поиск по названию"
          value={query}
          onChange={(e) => search(e.target.value)}
        />
        <select
          aria-label="Статус"
          value={status}
          onChange={(e) => filter(e.target.value)}
        >
          <option value="all">Все фильмы</option>
          <option value="public">На афише</option>
          <option value="draft">Черновики</option>
        </select>
      </div>
      {notice && <p role="status">{notice}</p>}
      {isPending && <Skeleton label="Загрузка…" />}
      {error && (
        <p role="alert">
          {error.message} <button onClick={() => refetch()}>Повторить</button>
        </p>
      )}
      {list?.length === 0 && <p>Фильмов не найдено.</p>}
      <div className="movie-list">
        {list?.map((m) => (
          <article key={m.id}>
            <Poster movie={m} />
            <div>
              <h3>{m.title}</h3>
              <small>
                {m.genres.join(" · ")} · {m.duration_min} мин
              </small>
            </div>
            {m.is_published ? (
              <Link className="live" href={"/movies/" + m.id}>
                На афише ↗
              </Link>
            ) : (
              <small>Черновик</small>
            )}
            <button
              className="row"
              onClick={() => {
                setNotice("");
                edit(m);
              }}
            >
              <Pencil size={16} /> Изменить
            </button>
          </article>
        ))}
      </div>
    </>
  );
}

function Editor({
  movie: m,
  close,
  saved,
}: {
  movie?: Entry;
  close: () => void;
  saved: (published: boolean) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, fail] = useState("");
  const [mode, setMode] = useState(
    m?.trailer_url?.startsWith("/media/") ? "keep" : "url",
  );
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const publish =
      (e.nativeEvent as SubmitEvent).submitter?.getAttribute("value") ===
      "publish";
    if (!(e.nativeEvent as SubmitEvent).submitter || busy) return;
    setBusy(true);
    fail("");
    try {
      const data = new FormData();
      const poster = form.get("poster");
      const trailer = form.get("trailer");
      if (poster instanceof File && poster.size) {
        if (poster.size > 5 * 1024 * 1024)
          throw new Error("Постер должен быть до 5 МиБ.");
        data.set("poster", poster);
      }
      if (trailer instanceof File && trailer.size) {
        if (trailer.size > 100 * 1024 * 1024)
          throw new Error("Трейлер должен быть до 100 МиБ.");
        data.set("trailer", trailer);
      }
      data.set(
        "movie",
        JSON.stringify({
          title: form.get("title"),
          description: form.get("description"),
          genres: String(form.get("genres"))
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean),
          duration_min: Number(form.get("duration_min")),
          rating: Number(form.get("rating")),
          age_limit: Number(form.get("age_limit")),
          trailer_url:
            mode === "url" ? String(form.get("trailer_url")).trim() : undefined,
          remove_poster: form.has("remove"),
          revision: m?.revision,
          is_published: publish,
        }),
      );
      await adminMovies(m?.id, data);
      saved(publish);
    } catch (e) {
      fail((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <button className="back" disabled={busy} onClick={close}>
        <ArrowLeft size={16} /> Все фильмы
      </button>
      <h1>{m ? "Редактирование фильма" : "Новый фильм"}</h1>
      <form className="editor" onSubmit={submit}>
        <fieldset className="stack card" disabled={busy}>
          <h2>Карточка фильма</h2>
          <label>
            Название
            <input
              required
              name="title"
              maxLength={200}
              defaultValue={m?.title}
            />
          </label>
          <label>
            Описание
            <textarea
              required
              rows={6}
              name="description"
              maxLength={10000}
              defaultValue={m?.description}
            />
          </label>
          <label>
            Жанры через запятую
            <input
              required
              name="genres"
              placeholder="Драма, фантастика"
              defaultValue={m?.genres.join(", ")}
            />
          </label>
          <div className="numbers">
            <label>
              Длительность, мин
              <input
                name="duration_min"
                type="number"
                min={1}
                max={32767}
                required
                defaultValue={m?.duration_min}
              />
            </label>
            <label>
              Рейтинг
              <input
                name="rating"
                type="number"
                min={0}
                max={10}
                step="0.1"
                required
                defaultValue={m?.rating}
              />
            </label>
            <label>
              Возраст
              <select name="age_limit" defaultValue={m?.age_limit ?? 0}>
                {[0, 6, 12, 16, 18].map((age) => (
                  <option value={age} key={age}>
                    {age}+
                  </option>
                ))}
              </select>
            </label>
          </div>
        </fieldset>
        <fieldset className="stack card" disabled={busy}>
          <h2>Постер и трейлер</h2>
          {m?.poster_key ? (
            <>
              <Poster movie={m} />
              <label className="check">
                <input type="checkbox" name="remove" />
                Убрать текущий постер
              </label>
            </>
          ) : (
            <div className="upload-hint">
              <Film size={28} /> Горизонтальный постер 2:1
            </div>
          )}
          <label>
            Постер до 5 МиБ
            <input
              name="poster"
              type="file"
              accept="image/jpeg,image/png,image/webp"
            />
          </label>
          <label>
            Трейлер
            <select value={mode} onChange={(e) => setMode(e.target.value)}>
              {m?.trailer_url?.startsWith("/media/") && (
                <option value="keep">Оставить текущий</option>
              )}
              <option value="url">Ссылка или без трейлера</option>
              <option value="file">Загрузить видео</option>
            </select>
          </label>
          {mode === "url" && (
            <label>
              Ссылка на трейлер
              <input
                name="trailer_url"
                type="url"
                pattern="https://.+"
                placeholder="https://"
                maxLength={255}
                defaultValue={
                  m?.trailer_url?.startsWith("https://") ? m.trailer_url : ""
                }
              />
            </label>
          )}
          {mode === "file" && (
            <label>
              MP4 или WebM до 100 МиБ
              <input
                type="file"
                name="trailer"
                required
                accept="video/mp4,video/webm"
              />
            </label>
          )}
        </fieldset>
        {error && <p role="alert">{error}</p>}
        <div className="row editor-actions">
          <button
            className="primary"
            type="submit"
            value="publish"
            disabled={busy}
          >
            {busy
              ? "Сохранение…"
              : m?.is_published
                ? "Сохранить на афише"
                : "Опубликовать"}
          </button>
          <button
            className="outline-btn"
            type="submit"
            value="draft"
            disabled={busy}
          >
            {m?.is_published ? "Снять с афиши" : "Сохранить черновик"}
          </button>
        </div>
      </form>
    </>
  );
}
