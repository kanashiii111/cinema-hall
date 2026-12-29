package main

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"net/http"
	"strconv"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
)

type exchangeInput struct {
	Revision string `json:"target_revision"`
	Show     int64  `json:"target_screening_id"`
	Seat     int64  `json:"target_seat_id"`
}
type exchangeResult struct {
	ID     int64 `json:"id"`
	Order  int64 `json:"order_id"`
	Ticket int64 `json:"ticket_id"`
}

func exchangeConflict(w http.ResponseWriter, code, message string) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(409)
	_ = json.NewEncoder(w).Encode(map[string]string{"code": code, "error": message})
}

func (s catalog) exchange(w http.ResponseWriter, r *http.Request) {
	var p exchangeInput
	if !readBody(w, r, &p) {
		return
	}
	old, err := strconv.ParseInt(chi.URLParam(r, "id"), 10, 64)
	var key pgtype.UUID
	if err != nil || old < 1 || p.Show < 1 || p.Seat < 1 || !validText(p.Revision, 32) || key.Scan(r.Header.Get("Idempotency-Key")) != nil || !key.Valid {
		orderError(w, 422, "Укажите билет, сеанс, его версию, место и ключ запроса UUID.")
		return
	}
	ctx, user := r.Context(), current(r).ID
	tx, err := s.db.Begin(ctx)
	if err != nil {
		fail(w, 500)
		return
	}
	defer tx.Rollback(ctx)
	// Serialize retries before reading the result, even when the targets differ.
	if _, err = tx.Exec(ctx, `SELECT pg_advisory_xact_lock(hashtextextended($1::uuid::text,$2::bigint))`, key, user); err != nil {
		fail(w, 500)
		return
	}
	var result exchangeResult
	var same bool
	err = tx.QueryRow(ctx, `SELECT x.id,t.order_id,t.id,x.old_ticket_id=$3 AND t.screening_id=$4 AND t.seat_id=$5
 FROM ticket_exchanges x JOIN tickets t ON t.id=x.new_ticket_id WHERE x.user_id=$1 AND x.request_id=$2`, user, key, old, p.Show, p.Seat).Scan(&result.ID, &result.Order, &result.Ticket, &same)
	if err == nil {
		if !same {
			exchangeConflict(w, "idempotency_key_conflict", "Ключ уже использован для другого обмена.")
			return
		}
		respond(w, nil, result)
		return
	}
	if !errors.Is(err, pgx.ErrNoRows) {
		fail(w, 500)
		return
	}
	var source, order int64
	err = tx.QueryRow(ctx, `SELECT t.screening_id,t.order_id FROM tickets t JOIN orders o ON o.id=t.order_id WHERE t.id=$1 AND o.user_id=$2`, old, user).Scan(&source, &order)
	if errors.Is(err, pgx.ErrNoRows) {
		orderError(w, 404, "Билет не найден.")
		return
	}
	if err != nil {
		fail(w, 500)
		return
	}
	first, last := min(source, p.Show), max(source, p.Show)
	err = lockScreen(ctx, tx, first)
	if err == nil && first != last {
		err = lockScreen(ctx, tx, last)
	}
	if errors.Is(err, pgx.ErrNoRows) {
		orderError(w, 422, "Сеанс не найден.")
		return
	}
	if err != nil {
		fail(w, 500)
		return
	}
	var confirmed, valid, eligible, target, free, currentRevision bool
	err = tx.QueryRow(ctx, "SELECT status='confirmed' FROM orders WHERE id=$1 FOR UPDATE", order).Scan(&confirmed)
	if err == nil {
		err = tx.QueryRow(ctx, "SELECT status='valid' FROM tickets WHERE id=$1 FOR UPDATE", old).Scan(&valid)
	}
	if err != nil {
		fail(w, 500)
		return
	}
	err = tx.QueryRow(ctx, `SELECT a.status='scheduled' AND a.starts_at>=statement_timestamp()+interval '30 minutes'
 AND NOT EXISTS(SELECT 1 FROM ticket_cancellations WHERE ticket_id=$1 AND status='pending'),
 b.status='scheduled' AND b.starts_at>statement_timestamp() AND m.is_published AND a.movie_id=b.movie_id AND h.cinema_id=k.cinema_id
 AND EXISTS(SELECT 1 FROM seats WHERE hall_id=b.hall_id AND id=$4),
 NOT EXISTS(SELECT 1 FROM tickets WHERE screening_id=b.id AND seat_id=$4 AND status IN ('valid','used'))
 AND NOT EXISTS(SELECT 1 FROM seat_holds WHERE screening_id=b.id AND seat_id=$4 AND expires_at>statement_timestamp()),b.xmin::text=$5
 FROM screenings a JOIN halls h ON h.id=a.hall_id
 JOIN screenings b ON b.id=$3 JOIN halls k ON k.id=b.hall_id JOIN movies m ON m.id=b.movie_id WHERE a.id=$2`, old, source, p.Show, p.Seat, p.Revision).Scan(&eligible, &target, &free, &currentRevision)
	if err != nil {
		fail(w, 500)
		return
	}
	if !confirmed || !valid || !eligible {
		orderError(w, 422, "Проверьте статус билета и заявку на возврат. Обмен доступен за 30 минут до начала или раньше.")
		return
	}
	if !currentRevision {
		exchangeConflict(w, "screening_changed", "Условия сеанса изменились. Проверьте время и цену и выберите место заново.")
		return
	}
	if !target {
		orderError(w, 422, "Выберите доступный показ этого фильма в том же кинотеатре и место в его зале.")
		return
	}
	if !free {
		exchangeConflict(w, "seat_unavailable", "Место уже занято. Выберите другое.")
		return
	}
	result.Order = order
	if source != p.Show {
		err = tx.QueryRow(ctx, `INSERT INTO orders(user_id,screening_id,status,qr_token,created_at,total_amount)
 SELECT $1,id,'confirmed',$3,clock_timestamp(),base_price FROM screenings WHERE id=$2 RETURNING id`, user, p.Show, rand.Text()).Scan(&result.Order)
		if err == nil {
			_, err = tx.Exec(ctx, `INSERT INTO order_status_changes(order_id,to_status,changed_by,changed_at) VALUES($1,'confirmed',$2,clock_timestamp())`, result.Order, user)
		}
	}
	if err == nil {
		err = issueReplacement(ctx, tx, user, old, p, key, &result)
	}
	if err == nil && source != p.Show {
		_, err = tx.Exec(ctx, `WITH closed AS (UPDATE orders SET status='exchanged' WHERE id=$1 AND NOT EXISTS
 (SELECT 1 FROM tickets WHERE order_id=$1 AND status IN ('valid','used')) RETURNING id)
 INSERT INTO order_status_changes(order_id,from_status,to_status,changed_by,changed_at) SELECT id,'confirmed','exchanged',$2,clock_timestamp() FROM closed`, order, user)
	}
	if err != nil {
		orderFailure(w, err)
		return
	}
	if tx.Commit(ctx) != nil {
		fail(w, 500)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(201)
	_ = json.NewEncoder(w).Encode(result)
}

func issueReplacement(ctx context.Context, tx pgx.Tx, user, old int64, p exchangeInput, key pgtype.UUID, result *exchangeResult) error {
	err := tx.QueryRow(ctx, `INSERT INTO tickets(order_id,screening_id,hall_id,seat_id,status,issued_at,price)
 SELECT $1,s.id,s.hall_id,$3,'valid',clock_timestamp(),CASE WHEN t.screening_id=s.id THEN t.price ELSE s.base_price END
 FROM screenings s JOIN tickets t ON t.id=$4 WHERE s.id=$2 RETURNING id`, result.Order, p.Show, p.Seat, old).Scan(&result.Ticket)
	if err != nil {
		return err
	}
	if _, err = tx.Exec(ctx, "UPDATE tickets SET status='exchanged' WHERE id=$1", old); err != nil {
		return err
	}
	if _, err = tx.Exec(ctx, `INSERT INTO ticket_status_changes(ticket_id,from_status,to_status,changed_at,changed_by)
 VALUES($1,'valid','exchanged',clock_timestamp(),$3),($2,NULL,'valid',clock_timestamp(),$3)`, old, result.Ticket, user); err != nil {
		return err
	}
	return tx.QueryRow(ctx, `INSERT INTO ticket_exchanges(old_ticket_id,new_ticket_id,user_id,request_id,created_at)
 VALUES($1,$2,$3,$4,clock_timestamp()) RETURNING id`, old, result.Ticket, user, key).Scan(&result.ID)
}
