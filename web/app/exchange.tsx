"use client";
import Skeleton from "./skeleton";
import { useState, useRef, useEffect } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ticketAPI } from "./auth";
import type { Seat, Show } from "./schedule";

type Source = {
  screening_id: number;
  cinema_id: number;
  movie_id: number;
  title: string;
  cinema: string;
};
async function shows(id?: number): Promise<Show[]> {
  const r = await fetch("/api/v1/screenings" + (id ? "/" + id : ""), {
    cache: "no-store",
  });
  if (!r.ok) throw new Error("Не удалось загрузить расписание.");
  const data = await r.json();
  return id ? [data] : data;
}
const time = (v: string) =>
  new Date(v).toLocaleString("ru-RU", {
    timeZone: "Europe/Kirov",
    day: "numeric",
    month: "long",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
export function Exchange({
  source,
  ticket,
  done,
}: {
  source: Source;
  ticket: { id: number; row: number; number: number; price: string };
  done: (message: string) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [target, setTarget] = useState(source.screening_id);
  const [pick, choose] = useState<{
    seat: Seat;
    key: string;
    revision: string;
  }>();
  const [uncertain, recover] = useState(false);
  const [busy, wait] = useState(false);
  const [error, fail] = useState("");
  const cache = useQueryClient();
  useEffect(() => {
    const d = dialog.current!;
    d.showModal();
    return () => d.close();
  }, []);
  const list = useQuery({
    queryKey: ["exchangeShows"],
    queryFn: () => shows(),
    refetchInterval: 10000,
  });
  const plan = useQuery({
    queryKey: ["exchangeShows", target],
    queryFn: () => shows(target),
    refetchInterval: 10000,
  });
  const show = plan.data?.[0];
  const options = list.data
    ?.map((s) => (s.id === target && show ? show : s))
    .filter(
      (s) => s.movie_id === source.movie_id && s.cinema_id === source.cinema_id,
    );
  const changed = !!pick && pick.revision !== show?.revision;
  const validTarget = options?.some((s) => s.id === target) && !plan.error;

  const rows = new Map<number, Seat[]>();
  for (const seat of show?.seats ?? []) {
    if (!rows.has(seat.row)) rows.set(seat.row, []);
    rows.get(seat.row)!.push(seat);
  }
  const available = show?.seats?.some(
    (s) => s.id === pick?.seat.id && !s.occupied && !s.held,
  );
  async function submit() {
    if (
      !pick ||
      busy ||
      (!uncertain && (changed || !available || !validTarget))
    )
      return;
    wait(true);
    fail("");
    const send = () =>
      ticketAPI<{ order_id: number }>(
        "tickets/" + ticket.id + "/exchanges",
        "POST",
        {
          target_screening_id: target,
          target_seat_id: pick.seat.id,
          target_revision: pick.revision,
        },
        pick.key,
      );
    // Reuse both the key and the original revision, even if our own swap now occupies the seat.
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const result = await send();
        for (const name of ["tickets", "screenings", "exchangeShows"])
          void cache.invalidateQueries({ queryKey: [name] });
        done(
          "Билет обменён. Заказ №" +
            result.order_id +
            (target === source.screening_id
              ? ". QR остался прежним."
              : ". Новый QR доступен в списке билетов."),
        );
        return;
      } catch (e) {
        const { status, code, message } = e as Error & {
          status?: number;
          code?: string;
        };
        if (!status || status >= 500 || status === 408) {
          if (!attempt) continue;
          recover(true);
          fail(
            "Ответ не получен. Повторите подтверждение с теми же данными или проверьте «Мои билеты».",
          );
          void cache.invalidateQueries({ queryKey: ["tickets"] });
        } else {
          recover(false);
          if (code === "screening_changed") {
            choose(undefined);
            void list.refetch();
          }
          fail(message);
          void plan.refetch();
        }
        wait(false);
      }
    }
  }
  return (
    <dialog
      className="exchange"
      aria-label="Обмен билета"
      ref={dialog}
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) done("");
      }}
    >
      <div className="stack">
        <h2>
          {source.title} · {source.cinema}
        </h2>
        <p>
          Сейчас ряд {ticket.row}, место {ticket.number}. Билет действует до
          подтверждения. Выбор нового места не создаёт бронь.
        </p>
        <label>
          Сеанс
          <select
            disabled={busy || uncertain}
            value={target}
            onChange={(e) => {
              setTarget(Number(e.target.value));
              choose(undefined);
              fail("");
            }}
          >
            {!options?.some((s) => s.id === target) && (
              <option value={target} disabled>
                Выберите сеанс
              </option>
            )}
            {options?.map((s) => (
              <option key={s.id} value={s.id}>
                {time(s.starts_at)} · {s.hall} ·{" "}
                {s.id === source.screening_id ? ticket.price : s.base_price} ₽
              </option>
            ))}
          </select>
        </label>
        {(list.error || plan.error) && (
          <p role="alert">
            Не удалось загрузить сеансы.{" "}
            <button
              onClick={() => {
                void plan.refetch();
                void list.refetch();
              }}
            >
              Повторить
            </button>
          </p>
        )}
        {plan.isPending && <Skeleton label="Загрузка мест…" />}
        {show && (
          <section className="hall-map">
            <div className="screen">Экран</div>
            <div className="seat-plan">
              {Array.from(rows, ([row, seats]) => (
                <div className="seat-line" key={row}>
                  <small>Ряд {row}</small>
                  {seats.map((s) => {
                    const active = !changed && pick?.seat.id === s.id;
                    return (
                      <button
                        key={s.id}
                        style={{ gridColumn: s.number + 1 }}
                        disabled={
                          busy ||
                          uncertain ||
                          !validTarget ||
                          s.held ||
                          s.occupied
                        }
                        aria-pressed={active}
                        aria-label={
                          "Ряд " +
                          row +
                          ", место " +
                          s.number +
                          (s.occupied ? ", занято" : s.held ? ", бронь" : "")
                        }
                        className={
                          s.occupied
                            ? "occupied"
                            : s.held
                              ? "held"
                              : active
                                ? "picked"
                                : s.type
                        }
                        onClick={() => {
                          choose({
                            seat: s,
                            key: crypto.randomUUID(),
                            revision: show.revision,
                          });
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
              <span className="standard">Свободно</span>
              <span className="picked">Выбрано</span>
              <span className="held">Бронь</span>
              <span className="occupied">Занято</span>
            </div>
          </section>
        )}
        {pick && !uncertain && !busy && (
          <p role="status">
            {changed
              ? "Условия сеанса изменились. Проверьте время и цену и выберите место заново."
              : available
                ? "Новое место — ряд " +
                  pick.seat.row +
                  ", место " +
                  pick.seat.number
                : "Место больше недоступно. Выберите другое."}
          </p>
        )}
        {error && <p role="alert">{error}</p>}
        <div className="row">
          <button
            disabled={
              busy || (!uncertain && (!available || !validTarget || changed))
            }
            onClick={submit}
          >
            {uncertain ? "Повторить подтверждение" : "Подтвердить обмен"}
          </button>
          <button disabled={busy} onClick={() => done("")}>
            {uncertain ? "Закрыть" : "Отмена"}
          </button>
        </div>
      </div>
    </dialog>
  );
}
