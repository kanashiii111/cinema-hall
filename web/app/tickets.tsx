"use client";
import Skeleton from "./skeleton";

import { useState, useEffect, useRef } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { QRCodeSVG } from "qrcode.react";
import type { Show, Seat } from "./schedule";
import { ticketAPI, type User } from "./auth";
import { Login } from "./client";
import "./tickets.css";
import { Exchange } from "./exchange";
import { ReturnButton, type RequestState } from "./returns";

type Hold = {
  checkout_id: string;
  seat_ids: number[];
  expires_at: string;
  server_time: string;
  base_price: string;
  total: string;
};
type Ticket = {
  request: RequestState | null;
  id: number;
  row: number;
  number: number;
  price: string;
  status: "valid" | "cancelled" | "used" | "exchanged";
};
type Order = {
  screening_id: number;
  movie_id: number;
  cinema_id: number;
  created_at: string;
  return_open: boolean;
  id: number;
  qr_token: string | null;
  title: string;
  cinema: string;
  hall: string;
  city: string;
  address: string;
  starts_at: string;
  total: string;
  tickets: Ticket[];
};
const money = (price: string | number) =>
  Number(price).toLocaleString("ru-RU", { maximumFractionDigits: 2 }) + " ₽";
const labels = {
  valid: "Действует",
  used: "Использован",
  cancelled: "Отменён",
  exchanged: "Обменён",
};
const when = (value: string) =>
  new Date(value).toLocaleString("ru-RU", {
    dateStyle: "long",
    timeStyle: "short",
    timeZone: "Europe/Kirov",
  });
const place = (s: { row: number; number: number }) =>
  "Ряд " + s.row + ", место " + s.number;

function Countdown({
  expires,
  serverTime,
  refresh,
}: {
  expires: string;
  serverTime: string;
  refresh: () => void;
}) {
  const [seconds, time] = useState<number>();
  useEffect(() => {
    const deadline =
      performance.now() + Date.parse(expires) - Date.parse(serverTime);
    const tick = () => {
      const left = Math.max(
        0,
        Math.ceil((deadline - performance.now()) / 1000),
      );
      time(left);
      if (!left) {
        clearInterval(timer);
        refresh();
      }
    };
    const timer = setInterval(tick, 1000);
    tick();
    return () => clearInterval(timer);
  }, [expires, serverTime, refresh]);
  return (
    <strong>
      Бронь ·{" "}
      {seconds === undefined
        ? "…"
        : Math.floor(seconds / 60) +
          ":" +
          String(seconds % 60).padStart(2, "0")}
    </strong>
  );
}

export function SeatPicker({
  show,
  user,
  done,
}: {
  show: Show;
  user?: User | null;
  done: () => Promise<void>;
}) {
  const cache = useQueryClient();
  const key = ["hold", user?.id, show.id];
  const {
    data: hold,
    refetch,
    isLoading,
    error: holdError,
  } = useQuery({
    queryKey: key,
    queryFn: () => ticketAPI<Hold | null>("holds/" + show.id),
    enabled: user?.role === "viewer",
    gcTime: 0,
    refetchInterval: 6000,
  });
  const [chosen, choose] = useState<number[]>([]);
  const [busy, wait] = useState(false);
  const [error, fail] = useState("");
  const [login, enter] = useState(false);
  const [order, issued] = useState<number>();
  const rows = new Map<number, Seat[]>();
  const seats = show.seats ?? [];
  for (const seat of seats) {
    if (!rows.has(seat.row)) rows.set(seat.row, []);
    rows.get(seat.row)!.push(seat);
  }
  const selected = seats.filter((s) =>
    hold
      ? hold.seat_ids.includes(s.id)
      : chosen.includes(s.id) && !s.occupied && !s.held,
  );
  const ids = selected.map((s) => s.id);
  const conflict = !hold && ids.length !== chosen.length;
  async function action(name: "reserve" | "release" | "order") {
    if (busy || (name === "reserve" && conflict)) return;
    wait(true);
    fail("");
    const request = { screening_id: show.id, checkout_id: hold?.checkout_id };
    try {
      await cache.cancelQueries({ queryKey: key });
      if (name === "reserve") {
        const result = await ticketAPI<Hold>("holds", "POST", {
          screening_id: show.id,
          seat_ids: ids,
        });
        cache.setQueryData(key, result);
      } else {
        if (name === "release") await ticketAPI("holds", "DELETE", request);
        else {
          const result = await ticketAPI<{ id: number }>(
            "orders",
            "POST",
            request,
          );
          issued(result.id);
          void cache.invalidateQueries({ queryKey: ["tickets"] });
        }
        cache.setQueryData(key, null);
      }
      choose([]);
    } catch (e) {
      fail(
        name === "order" && !(e as { status?: number }).status
          ? "Не удалось получить подтверждение. Проверьте «Мои билеты» перед новым заказом."
          : (e as Error).message,
      );
      void refetch();
    } finally {
      wait(false);
      void cache.invalidateQueries({
        queryKey: ["screenings", String(show.id)],
      });
    }
  }
  if (order && user) return <Tickets user={user} only={order} />;
  if (!seats.length) return <p>Для этого зала ещё нет схемы.</p>;
  return (
    <>
      <section className="card hall-map" aria-label="Схема зала">
        <div className="screen">Экран</div>
        <div className="seat-plan">
          {Array.from(rows, ([n, items]) => (
            <div key={n} className="seat-line">
              <small>Ряд {n}</small>
              {items.map((s) => {
                const active = ids.includes(s.id);
                const state = active
                  ? "picked"
                  : s.occupied
                    ? "occupied"
                    : s.held
                      ? "held"
                      : s.type;
                return (
                  <button
                    key={s.id}
                    style={{ gridColumn: s.number + 1 }}
                    className={state}
                    aria-pressed={active}
                    aria-label={
                      place(s) +
                      (s.occupied
                        ? ", занято"
                        : s.held && !active
                          ? ", бронь"
                          : s.type === "vip"
                            ? ", VIP"
                            : "")
                    }
                    disabled={
                      !!hold ||
                      busy ||
                      s.held ||
                      s.occupied ||
                      isLoading ||
                      user?.role === "admin"
                    }
                    onClick={() => {
                      choose(
                        active ? ids.filter((i) => i !== s.id) : [...ids, s.id],
                      );
                      fail("");
                    }}
                  >
                    {s.number}
                  </button>
                );
              })}
            </div>
          ))}
        </div>
        <div className="legend">
          {Object.entries({
            standard: "Свободно",
            vip: "VIP",
            picked: "Выбрано",
            held: "Бронь",
            occupied: "Занято",
          }).map(([k, v]) => (
            <span className={k} key={k}>
              {v}
            </span>
          ))}
        </div>
      </section>
      {user?.role === "admin" ? (
        <p>Для заказа нужен аккаунт зрителя.</p>
      ) : (
        <section className="card stack checkout">
          {hold ? (
            <Countdown
              expires={hold.expires_at}
              serverTime={hold.server_time}
              refresh={refetch}
            />
          ) : (
            <p>
              Выберите места. На этапе оформления они закрепятся за вами на 5
              минут или до начала сеанса.
            </p>
          )}
          {conflict && (
            <div role="alert">
              Часть мест стала недоступна. Проверьте выбор.
              <button onClick={() => choose(ids)}>
                {ids.length ? "Оставить доступные места" : "Сбросить выбор"}
              </button>
            </div>
          )}
          {selected.length > 0 && (
            <>
              <div>
                {selected.map((s) => (
                  <div className="row" key={s.id}>
                    <span className="grow">
                      {place(s)} {s.type === "vip" ? "· VIP" : ""}
                    </span>
                    {money(hold?.base_price ?? show.base_price)}
                  </div>
                ))}
              </div>
              <h2>
                Итого{" "}
                {money(
                  hold?.total ??
                    (Math.round(Number(show.base_price) * 100) *
                      selected.length) /
                      100,
                )}
              </h2>
            </>
          )}
          {error && <p role="alert">{error}</p>}
          {holdError && <p role="alert">{holdError.message}</p>}
          {hold ? (
            <div className="row">
              <button
                className="primary"
                disabled={busy}
                onClick={() => action("order")}
              >
                Заказать
              </button>
              <button disabled={busy} onClick={() => action("release")}>
                Освободить места
              </button>
            </div>
          ) : (
            <button
              className="primary"
              disabled={
                conflict || !ids.length || busy || isLoading || !!holdError
              }
              onClick={() => (user ? action("reserve") : enter(true))}
            >
              {user ? "Перейти к оформлению" : "Войти для оформления"}
            </button>
          )}
        </section>
      )}
      {login && !user && (
        <Login
          done={async () => {
            await done();
            enter(false);
          }}
        />
      )}
    </>
  );
}

export function Tickets({ user, only }: { user: User; only?: number }) {
  const userId = user.id;
  const [filter, select] = useState(user.hide_history ? "active" : "all");
  const [visible, reveal] = useState<number>();
  const [exchange, open] = useState<{ source: Order; ticket: Ticket }>();
  const [message, notice] = useState("");
  const { data, error, isPending, refetch } = useQuery({
    queryKey: ["tickets", userId],
    queryFn: () => ticketAPI<Order[]>("orders"),
    gcTime: 0,
    refetchOnWindowFocus: true,
    refetchInterval: 15000,
  });
  return (
    <>
      <h1>{only ? "Заказ оформлен" : "Мои билеты"}</h1>
      {!only && (
        <>
          <div className="row admin-tabs">
            {[
              ["all", "Все заказы"],
              ["active", "Действующие"],
              ["past", "История"],
            ].map(([value, label]) => (
              <button
                key={value}
                aria-pressed={filter === value}
                onClick={() => select(value)}
              >
                {label}
              </button>
            ))}
          </div>
          <p>
            Заявку на возврат нужно подать и получить одобрение не позднее чем
            за 30 минут до сеанса.
          </p>
          {!!data?.length &&
            filter !== "all" &&
            !data.some(
              (o) => Boolean(o.qr_token) === (filter === "active"),
            ) && <p>В этом разделе пока нет заказов.</p>}
        </>
      )}
      {exchange && (
        <Exchange
          {...exchange}
          done={(m) => {
            open(undefined);
            notice(m);
          }}
        />
      )}
      {message && <p role="status">{message}</p>}
      {isPending && <Skeleton label="Загрузка билетов…" />}
      {error && (
        <p role="alert">
          {error.message}
          <button onClick={() => refetch()}>Повторить</button>
        </p>
      )}
      {data?.length === 0 && (
        <p>
          Билетов пока нет. <Link href="/schedule">К расписанию</Link>
        </p>
      )}
      {data
        ?.filter((o) =>
          only
            ? o.id === only
            : filter === "all" || Boolean(o.qr_token) === (filter === "active"),
        )
        .map((o) => (
          <article className="ticket card" key={o.id}>
            <div className="stack">
              <div>
                <small>
                  Заказ №{o.id} · {when(o.created_at)}
                </small>
                <h2>{o.title}</h2>
              </div>
              <div>
                <strong>{when(o.starts_at)}</strong>
                <p>
                  {o.cinema} · {o.hall}
                </p>
                <small>
                  {o.city}, {o.address}
                </small>
              </div>
              <div>
                {o.tickets.map((t) => (
                  <div key={t.id} className="row ticket-item">
                    <span className="grow">{place(t)}</span>
                    <small>
                      {t.status === "valid" && !o.qr_token
                        ? "Недействителен"
                        : labels[t.status]}
                    </small>
                    <b>{money(t.price)}</b>
                    {!only &&
                      o.return_open &&
                      t.status === "valid" &&
                      t.request?.status !== "pending" && (
                        <button
                          onClick={() => {
                            notice("");
                            open({ source: o, ticket: t });
                          }}
                        >
                          Обменять
                        </button>
                      )}
                    <ReturnButton
                      id={t.id}
                      request={t.request}
                      allowed={o.return_open && t.status === "valid"}
                    />
                  </div>
                ))}
              </div>
              <strong>
                {o.tickets.some(
                  (t) => t.status === "cancelled" || t.status === "exchanged",
                )
                  ? "Сумма при заказе"
                  : "Итого"}{" "}
                {money(o.total)}
              </strong>
            </div>
            {o.qr_token && o.tickets.some((t) => t.status === "valid") && (
              <div className="pass">
                {user.hide_qr && (
                  <button
                    onClick={() => reveal(visible === o.id ? undefined : o.id)}
                  >
                    {visible === o.id ? "Скрыть QR" : "Показать QR"}
                  </button>
                )}
                {(!user.hide_qr || visible === o.id) && (
                  <QRCodeSVG
                    value={o.qr_token}
                    size={192}
                    marginSize={4}
                    level="M"
                    title={"QR заказа " + o.id}
                  />
                )}
                <p>
                  Один код на все действующие билеты. Вход открывается за 30
                  минут до начала сеанса.
                </p>
              </div>
            )}
          </article>
        ))}
      {only && (
        <Link href="/tickets" className="back">
          Все билеты →
        </Link>
      )}
    </>
  );
}

type Admission = { title: string; hall: string; count: number; id: number };

export function Scanner() {
  const video = useRef<HTMLVideoElement>(null);
  const [camera, start] = useState(false);
  const [busy, wait] = useState(false);
  const [pass, setPass] = useState<Admission>();
  const [error, fail] = useState("");
  async function check(token: string) {
    wait(true);
    fail("");
    setPass(undefined);
    try {
      setPass(
        await ticketAPI<Admission>("admin/orders/check-in", "POST", {
          qr_token: token.trim(),
        }),
      );
    } catch (e) {
      fail((e as Error).message);
    } finally {
      wait(false);
    }
  }
  useEffect(() => {
    if (!camera) return;
    let closed = false;
    let stop: (() => void) | undefined;
    async function scan() {
      try {
        const { BrowserQRCodeReader } = await import("@zxing/browser");
        if (closed || !video.current) return;
        const controls = await new BrowserQRCodeReader().decodeFromVideoDevice(
          undefined,
          video.current,
          (result) => {
            if (result && !closed) {
              closed = true;
              start(false);
              void check(result.getText());
            }
          },
        );
        stop = () => controls.stop();
        if (closed) stop();
      } catch {
        if (!closed) {
          start(false);
          fail(
            "Камера недоступна. Проверьте разрешения или загрузите изображение.",
          );
        }
      }
    }
    void scan();
    return () => {
      closed = true;
      stop?.();
    };
  }, [camera]);
  async function photo(file: File) {
    const url = URL.createObjectURL(file);
    wait(true);
    setPass(undefined);
    fail("");
    try {
      const { BrowserQRCodeReader } = await import("@zxing/browser");
      const result = await new BrowserQRCodeReader().decodeFromImageUrl(url);
      await check(result.getText());
    } catch {
      fail("Не удалось прочитать QR-код.");
    } finally {
      URL.revokeObjectURL(url);
      wait(false);
    }
  }
  return (
    <section className="card stack scanner">
      <h1>Проверка билетов</h1>
      <p>
        Проход открыт за 30 минут до начала и до окончания сеанса. Сканирование
        сразу отмечает проход по всем действующим билетам заказа.
      </p>
      {camera && <video autoPlay muted playsInline ref={video} />}
      <button
        className="primary"
        disabled={busy}
        onClick={() => {
          fail("");
          setPass(undefined);
          start(!camera);
        }}
      >
        {camera ? "Остановить камеру" : "Сканировать камерой"}
      </button>
      <label>
        Изображение QR-кода
        <input
          type="file"
          disabled={busy || camera}
          accept="image/png,image/jpeg,image/webp"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (file) void photo(file);
          }}
        />
      </label>
      {busy && <p>Проверяем…</p>}
      {error && <p role="alert">{error}</p>}
      {pass && (
        <div role="status">
          <h2>Проход разрешён</h2>
          <p>
            Заказ №{pass.id} · {pass.title} · {pass.hall} · Билетов:{" "}
            {pass.count}
          </p>
        </div>
      )}
    </section>
  );
}
