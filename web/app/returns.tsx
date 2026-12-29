"use client";
import Skeleton from "./skeleton";
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ticketAPI } from "./auth";

export type RequestState = {
  status: "pending" | "approved" | "rejected" | "withdrawn";
  comment: string | null;
};
const states = {
  pending: "Заявка на рассмотрении",
  approved: "Возврат одобрен",
  rejected: "Возврат отклонён",
  withdrawn: "Заявка закрыта",
};
export function ReturnButton({
  id,
  request,
  allowed,
}: {
  id: number;
  request: RequestState | null;
  allowed: boolean;
}) {
  const [open, toggle] = useState(false);
  const [reason, text] = useState("");
  const [error, fail] = useState("");
  const [busy, wait] = useState(false);
  const cache = useQueryClient();
  async function send() {
    wait(true);
    fail("");
    try {
      await ticketAPI("tickets/" + id + "/cancellations", "POST", { reason });
      toggle(false);
      text("");
    } catch (e) {
      fail((e as Error).message);
    } finally {
      await cache.invalidateQueries({ queryKey: ["tickets"] });
      wait(false);
    }
  }
  return (
    <>
      {request && (
        <small className="return-note">
          {states[request.status]}
          {request.comment && " · " + request.comment}
        </small>
      )}
      {allowed &&
        request?.status !== "pending" &&
        (!open ? (
          <button className="outline-btn" onClick={() => toggle(true)}>
            Вернуть билет
          </button>
        ) : (
          <div className="stack return-note">
            <p>
              До решения администратора билет действует. При проходе по QR
              заявка закроется.
            </p>
            <label>
              Причина (необязательно)
              <textarea
                maxLength={500}
                value={reason}
                onChange={(e) => text(e.target.value)}
              />
            </label>
            <div className="row">
              <button className="primary" disabled={busy} onClick={send}>
                Отправить заявку
              </button>
              <button disabled={busy} onClick={() => toggle(false)}>
                Назад
              </button>
            </div>
          </div>
        ))}
      {error && <p role="alert">{error}</p>}
    </>
  );
}

type Pending = {
  id: number;
  title: string;
  order_id: number;
  city: string;
  cinema: string;
  hall: string;
  starts_at: string;
  row_no: number;
  seat_no: number;
  reason: string | null;
  can_approve: boolean;
  price: string;
};
export function Returns() {
  const cache = useQueryClient();
  const { data, error, isPending, refetch } = useQuery({
    queryKey: ["returns"],
    queryFn: () => ticketAPI<Pending[]>("admin/cancellations"),
    refetchInterval: 15000,
    gcTime: 0,
  });
  const [busy, wait] = useState(false);
  const [message, notify] = useState("");
  const [problem, fail] = useState("");
  async function decide(id: number, decision: string, comment: string) {
    wait(true);
    notify("");
    fail("");
    try {
      await ticketAPI("admin/cancellations/" + id + "/decision", "POST", {
        decision,
        comment,
      });
      notify(
        decision === "approved"
          ? "Возврат одобрен. Место освобождено."
          : "Заявка отклонена.",
      );
      void cache.invalidateQueries({ queryKey: ["screenings"] });
    } catch (e) {
      fail((e as Error).message);
    } finally {
      await refetch();
      wait(false);
    }
  }
  return (
    <>
      <h1>Заявки на возврат</h1>
      {isPending && <Skeleton label="Загрузка…" />}
      {message && <p role="status">{message}</p>}
      {(error || problem) && <p role="alert">{error?.message || problem}</p>}
      {!data?.length && data && <p>Открытых заявок нет.</p>}
      {data?.map((x) => (
        <form
          key={x.id}
          className="card stack return-note"
          onSubmit={(e) => {
            e.preventDefault();
            const button = (e.nativeEvent as SubmitEvent).submitter;
            if (button instanceof HTMLButtonElement)
              void decide(
                x.id,
                button.value,
                String(new FormData(e.currentTarget).get("comment") ?? ""),
              );
          }}
        >
          <div>
            <small>
              Заявка №{x.id} · Заказ №{x.order_id}
            </small>
            <h2>{x.title}</h2>
            <p>
              {x.city} · {x.cinema} · {x.hall} ·{" "}
              {new Date(x.starts_at).toLocaleString("ru-RU", {
                timeZone: "Europe/Kirov",
              })}
            </p>
          </div>
          <b>
            Ряд {x.row_no}, место {x.seat_no} · {x.price} ₽
          </b>
          <p>{x.reason || "Причина не указана"}</p>
          <label>
            Комментарий зрителю
            <textarea name="comment" maxLength={500} />
          </label>
          {!x.can_approve && (
            <p>
              Срок возврата истёк или билет недействителен. Доступно только
              отклонение.
            </p>
          )}
          <div className="row">
            <button
              className="primary"
              type="submit"
              value="approved"
              disabled={busy || !x.can_approve}
            >
              Одобрить
            </button>
            <button
              className="outline-btn"
              type="submit"
              value="rejected"
              disabled={busy}
            >
              Отклонить
            </button>
          </div>
        </form>
      ))}
    </>
  );
}
