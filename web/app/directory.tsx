"use client";
import Skeleton from "./skeleton";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { scheduleAPI } from "./auth";
import "./analytics.css";

type Base = { id: number; email: string; created_at: string };
type Account = Base & {
  name: string;
  role: "admin" | "viewer";
  consent_pd_at: string;
};
type EventRow = Base & {
  entity: string;
  entity_id: number;
  action: string;
  details: null | {
    name: string;
    published?: boolean;
    price?: string;
    starts_at?: string;
    seats?: number;
    address?: string;
  };
};
type Entry = Account | EventRow;
const actions: Record<string, string> = {
  create: "Создание",
  update: "Изменение",
  cancel: "Отмена сеанса",
  poster: "Замена постера",
  check_in: "Проход по QR",
  return_approved: "Возврат одобрен",
  return_rejected: "Возврат отклонён",
};
const entities: Record<string, string> = {
  cinema: "Кинотеатр",
  hall: "Зал",
  screening: "Сеанс",
  movie: "Фильм",
  order: "Заказ",
  ticket_cancellation: "Заявка на возврат",
};
const roles = { admin: "Администратор", viewer: "Зритель" };
const format = new Intl.DateTimeFormat("ru-RU", {
  timeZone: "Europe/Kirov",
  dateStyle: "medium",
  timeStyle: "short",
});
const date = (value: string) => format.format(new Date(value));
const object = (e: EventRow) =>
  (entities[e.entity] ?? e.entity) + " №" + e.entity_id;
function Detail({ row }: { row: Entry }) {
  if ("role" in row)
    return (
      <>
        <h2>Карточка пользователя</h2>
        <strong>
          {row.name || "Имя не указано"} · {roles[row.role]}
        </strong>
        <p>{row.email}</p>
        <p>Регистрация · {date(row.created_at)}</p>
        <p>Согласие на обработку данных получено · {date(row.consent_pd_at)}</p>
      </>
    );
  const d = row.details;
  return (
    <>
      <h2>Подробности события</h2>
      <strong>
        {actions[row.action] ?? row.action} · {object(row)}
      </strong>
      <p>
        {date(row.created_at)} · {row.email}
      </p>
      {d && (
        <>
          <p>{d.name}</p>
          {d.address && <p>{d.address}</p>}
          {d.published !== undefined && (
            <p>{d.published ? "На афише" : "Черновик"}</p>
          )}
          {d.seats !== undefined && <p>Мест в зале · {d.seats}</p>}
          {d.starts_at && (
            <p>
              {date(d.starts_at)} · {d.price} ₽
            </p>
          )}
        </>
      )}
    </>
  );
}

export default function Directory({ audit }: { audit: boolean }) {
  const [filters, filter] = useState("");
  const [pages, setPages] = useState<number[]>([]);
  const [selected, select] = useState<number>();
  const resource = audit ? "audit" : "users";
  const before = pages.at(-1);
  const params = new URLSearchParams(filters);
  if (before) params.set("before", String(before));
  const {
    data = [],
    isPending,
    error,
    refetch,
  } = useQuery({
    queryKey: [resource, filters, before],
    gcTime: 0,
    retry: false,
    queryFn: () => scheduleAPI<Entry[]>(resource + "?" + params),
  });
  const rows = data.slice(0, 25);
  const current = rows.find((e) => e.id === selected);
  function change(next: number[]) {
    setPages(next);
    select(undefined);
  }
  return (
    <section className="analytics stack">
      <h1>{audit ? "Журнал аудита" : "Пользователи"}</h1>
      <form
        className="card report-filters"
        onReset={() => {
          filter("");
          change([]);
        }}
        onSubmit={(e) => {
          e.preventDefault();
          const query = new URLSearchParams();
          new FormData(e.currentTarget).forEach((v, k) => {
            if (v) query.set(k, String(v));
          });
          if (!before && filters === query.toString()) void refetch();
          filter(query.toString());
          change([]);
        }}
      >
        {audit ? (
          <>
            <label>
              С даты
              <input type="date" name="from" />
            </label>
            <label>
              По дату
              <input type="date" name="to" />
            </label>
            <label>
              Действие
              <select name="action" aria-label="Действие">
                <option value="">Все действия</option>
                {Object.entries(actions).map(([v, t]) => (
                  <option value={v} key={v}>
                    {t}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Администратор
              <input
                type="search"
                maxLength={255}
                name="admin"
                placeholder="Электронная почта"
              />
            </label>
          </>
        ) : (
          <>
            <label>
              Поиск
              <input
                type="search"
                name="q"
                maxLength={255}
                placeholder="Имя или электронная почта"
              />
            </label>
            <label>
              Роль
              <select name="role" aria-label="Роль">
                <option value="">Все роли</option>
                <option value="viewer">Зритель</option>
                <option value="admin">Администратор</option>
              </select>
            </label>
          </>
        )}
        <div className="row">
          <button>Найти</button>
          <button type="reset">Сбросить</button>
        </div>
      </form>
      {isPending ? (
        <Skeleton label="Загрузка…" />
      ) : error ? (
        <p role="alert">
          {error.message} <button onClick={() => refetch()}>Повторить</button>
        </p>
      ) : !rows.length ? (
        <p>Ничего не найдено.</p>
      ) : (
        <>
          {current && (
            <div className="card stack" aria-live="polite">
              <Detail row={current} />
              <button onClick={() => select(undefined)}>Закрыть</button>
            </div>
          )}
          <div className="report-table card">
            <table>
              <thead>
                <tr>
                  {(audit
                    ? ["Дата и время", "Администратор", "Действие", "Объект"]
                    : ["Имя", "Электронная почта", "Роль", "Регистрация"]
                  ).map((t) => (
                    <th key={t} scope="col">
                      {t}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <th scope="row">
                      <button
                        aria-expanded={selected === r.id}
                        onClick={() =>
                          select(selected === r.id ? undefined : r.id)
                        }
                      >
                        {"role" in r
                          ? r.name || "Пользователь №" + r.id
                          : date(r.created_at)}
                      </button>
                    </th>
                    <td>{r.email}</td>
                    {"role" in r ? (
                      <>
                        <td>{roles[r.role]}</td>
                        <td>{date(r.created_at)}</td>
                      </>
                    ) : (
                      <>
                        <td>{actions[r.action] ?? r.action}</td>
                        <td>
                          {object(r)} {r.details?.name}
                        </td>
                      </>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      <div className="row">
        <button disabled={!before} onClick={() => change(pages.slice(0, -1))}>
          Назад
        </button>
        Страница {pages.length + 1}
        <button
          disabled={data.length <= 25}
          onClick={() => change([...pages, rows[24].id])}
        >
          Далее
        </button>
        <small>Время кировское</small>
      </div>
    </section>
  );
}
