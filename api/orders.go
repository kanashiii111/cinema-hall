package main

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

type selection struct {
	Show  int64   `json:"screening_id"`
	Seats []int64 `json:"seat_ids"`
}
type checkout struct {
	Show int64  `json:"screening_id"`
	Key  string `json:"checkout_id"`
}

func (p checkout) valid() bool {
	return p.Show > 0 && p.Key != "" && len(p.Key) <= 64 && !strings.ContainsRune(p.Key, 0)
}

func validSelection(p selection) bool {
	if p.Show < 1 || len(p.Seats) == 0 {
		return false
	}
	seen := map[int64]bool{}
	for _, id := range p.Seats {
		if id < 1 || seen[id] {
			return false
		}
		seen[id] = true
	}
	return true
}

func orderError(w http.ResponseWriter, code int, message string) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(code)
	_ = json.NewEncoder(w).Encode(map[string]string{"error": message})
}
func orderFailure(w http.ResponseWriter, err error) {
	var pg *pgconn.PgError
	if errors.Is(err, pgx.ErrNoRows) || errors.As(err, &pg) && pg.Code == "23505" {
		orderError(w, 409, "Сеанс или место уже недоступны. Обновите схему.")
		return
	}
	fail(w, 500)
}

// Booking and schedule changes always lock the screening first.
func lockScreen(ctx context.Context, tx pgx.Tx, id int64) error {
	var one int
	// Share-lock the film so hiding it cannot miss an in-flight reservation.
	return tx.QueryRow(ctx, `SELECT 1 FROM screenings s JOIN movies m ON m.id=s.movie_id
 WHERE s.id=$1 FOR UPDATE OF s FOR SHARE OF m`, id).Scan(&one)
}

const holdSQL = `SELECT json_build_object('checkout_id',b.checkout_id,'expires_at',b.expires_at,
 'server_time',statement_timestamp(),'base_price',s.base_price::text,
 'seat_ids',array_agg(b.seat_id ORDER BY b.seat_id),'total',sum(s.base_price)::text)
 FROM seat_holds b JOIN screenings s ON s.id=b.screening_id JOIN movies m ON m.id=s.movie_id
 WHERE b.user_id=$1 AND b.screening_id=$2 AND b.expires_at>statement_timestamp()
 AND s.status='scheduled' AND m.is_published AND b.screening_revision=s.xmin::text
 GROUP BY b.checkout_id,b.expires_at,s.base_price`

func (s catalog) myHold(w http.ResponseWriter, r *http.Request) {
	id, err := strconv.ParseInt(chi.URLParam(r, "id"), 10, 64)
	if err != nil || id < 1 {
		fail(w, 400)
		return
	}
	var data json.RawMessage
	err = s.db.QueryRow(r.Context(), holdSQL, current(r).ID, id).Scan(&data)
	if errors.Is(err, pgx.ErrNoRows) {
		respond(w, nil, nil)
		return
	}
	respond(w, err, data)
}

func (s catalog) hold(w http.ResponseWriter, r *http.Request) {
	var p selection
	if !readBody(w, r, &p) {
		return
	}
	if !validSelection(p) {
		fail(w, 422)
		return
	}
	ctx := r.Context()
	user := current(r).ID
	tx, err := s.db.Begin(ctx)
	if err != nil {
		fail(w, 500)
		return
	}
	defer tx.Rollback(ctx)
	if err = lockScreen(ctx, tx, p.Show); err != nil {
		orderFailure(w, err)
		return
	}
	_, err = tx.Exec(ctx, "DELETE FROM seat_holds WHERE screening_id=$1 AND expires_at<=clock_timestamp()", p.Show)
	if err != nil {
		fail(w, 500)
		return
	}
	var existing bool
	err = tx.QueryRow(ctx, "SELECT EXISTS(SELECT 1 FROM seat_holds WHERE screening_id=$1 AND user_id=$2)", p.Show, user).Scan(&existing)
	if err != nil {
		fail(w, 500)
		return
	}
	if existing {
		orderError(w, 409, "У вас уже есть бронь на этот сеанс.")
		return
	}
	result, err := tx.Exec(ctx, `INSERT INTO seat_holds(screening_id,hall_id,seat_id,user_id,checkout_id,screening_revision,expires_at)
 SELECT s.id,s.hall_id,p.id,$2,$3,s.xmin::text,least(s.starts_at,statement_timestamp()+interval '5 minutes')
 FROM screenings s JOIN seats p ON p.hall_id=s.hall_id JOIN movies m ON m.id=s.movie_id
 WHERE s.id=$1 AND m.is_published AND s.status='scheduled' AND s.starts_at>statement_timestamp()
 AND p.id=ANY($4::bigint[]) AND NOT EXISTS(SELECT 1 FROM tickets t WHERE t.screening_id=s.id AND t.seat_id=p.id AND t.status IN ('valid','used'))`, p.Show, user, rand.Text(), p.Seats)
	if err != nil {
		orderFailure(w, err)
		return
	}
	if result.RowsAffected() != int64(len(p.Seats)) {
		orderFailure(w, pgx.ErrNoRows)
		return
	}
	var data json.RawMessage
	if err = tx.QueryRow(ctx, holdSQL, user, p.Show).Scan(&data); err != nil {
		orderFailure(w, err)
		return
	}
	respond(w, tx.Commit(ctx), data)
}

func (s catalog) release(w http.ResponseWriter, r *http.Request) {
	var p checkout
	if !readBody(w, r, &p) {
		return
	}
	if !p.valid() {
		fail(w, 422)
		return
	}
	ctx := r.Context()
	var issued bool
	err := pgx.BeginFunc(ctx, s.db, func(tx pgx.Tx) error {
		if err := lockScreen(ctx, tx, p.Show); err != nil {
			if errors.Is(err, pgx.ErrNoRows) {
				return nil
			}
			return err
		}
		res, err := tx.Exec(ctx, "DELETE FROM seat_holds WHERE screening_id=$1 AND user_id=$2 AND checkout_id=$3", p.Show, current(r).ID, p.Key)
		if err == nil && res.RowsAffected() == 0 {
			return tx.QueryRow(ctx, "SELECT EXISTS(SELECT 1 FROM orders WHERE screening_id=$1 AND user_id=$2 AND checkout_id=$3)", p.Show, current(r).ID, p.Key).Scan(&issued)
		}
		return err
	})
	if err != nil {
		fail(w, 500)
		return
	}
	if issued {
		orderError(w, 409, "Заказ уже оформлен. Откройте «Мои билеты».")
		return
	}
	w.WriteHeader(204)
}

func (s catalog) confirm(w http.ResponseWriter, r *http.Request) {
	var p checkout
	if !readBody(w, r, &p) {
		return
	}
	if !p.valid() {
		fail(w, 422)
		return
	}
	ctx := r.Context()
	user := current(r).ID
	tx, err := s.db.Begin(ctx)
	if err != nil {
		fail(w, 500)
		return
	}
	defer tx.Rollback(ctx)
	if err = lockScreen(ctx, tx, p.Show); err != nil {
		orderFailure(w, err)
		return
	}
	var id int64
	err = tx.QueryRow(ctx, "SELECT id FROM orders WHERE user_id=$1 AND screening_id=$2 AND checkout_id=$3", user, p.Show, p.Key).Scan(&id)
	if err == nil {
		respond(w, nil, map[string]int64{"id": id})
		return
	}
	if !errors.Is(err, pgx.ErrNoRows) {
		fail(w, 500)
		return
	}
	// Consume the entire group in one statement. Rollback restores it on a database failure.
	var seats []int64
	err = tx.QueryRow(ctx, `WITH held AS (
 DELETE FROM seat_holds WHERE screening_id=$1 AND user_id=$2 AND checkout_id=$3
 RETURNING seat_id,screening_revision,expires_at)
 SELECT array_agg(b.seat_id) FROM held b JOIN screenings s ON s.id=$1
 JOIN movies m ON m.id=s.movie_id WHERE m.is_published AND s.status='scheduled' AND s.starts_at>statement_timestamp()
 GROUP BY s.id HAVING bool_and(b.expires_at>statement_timestamp() AND b.screening_revision=s.xmin::text)`, p.Show, user, p.Key).Scan(&seats)
	if errors.Is(err, pgx.ErrNoRows) {
		orderError(w, 409, "Бронь истекла или сеанс изменился. Выберите места заново.")
		return
	}
	if err != nil {
		fail(w, 500)
		return
	}
	err = tx.QueryRow(ctx, `INSERT INTO orders(user_id,screening_id,status,qr_token,created_at,total_amount,checkout_id)
 SELECT $1,id,'confirmed',$3,now(),base_price*$4::int,$5 FROM screenings WHERE id=$2 RETURNING id`, user, p.Show, rand.Text(), len(seats), p.Key).Scan(&id)
	if err == nil {
		_, err = tx.Exec(ctx, `INSERT INTO order_status_changes(order_id,to_status,changed_at,changed_by) VALUES($1,'confirmed',now(),$2)`, id, user)
	}
	if err == nil {
		_, err = tx.Exec(ctx, `WITH issued AS (
 INSERT INTO tickets(order_id,screening_id,hall_id,seat_id,status,issued_at,price)
 SELECT $1,id,hall_id,unnest($3::bigint[]),'valid',now(),base_price FROM screenings WHERE id=$2 RETURNING id)
 INSERT INTO ticket_status_changes(ticket_id,to_status,changed_at,changed_by) SELECT id,'valid',now(),$4 FROM issued`, id, p.Show, seats, user)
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
	_ = json.NewEncoder(w).Encode(map[string]int64{"id": id})
}

func (s catalog) orders(w http.ResponseWriter, r *http.Request) {
	var data json.RawMessage
	err := s.db.QueryRow(r.Context(), `SELECT coalesce(json_agg(item ORDER BY item.id DESC),'[]') FROM (
 SELECT o.id,o.status,CASE WHEN o.status='confirmed' AND s.status='scheduled' AND s.ends_at>now()
 AND EXISTS(SELECT 1 FROM tickets v WHERE v.order_id=o.id AND v.status='valid') THEN o.qr_token END AS qr_token,
 o.created_at,o.screening_id,s.movie_id,c.id cinema_id,o.total_amount::text AS total,m.title,s.starts_at,h.name AS hall,c.name AS cinema,c.city,c.address,
 (o.status='confirmed' AND s.status='scheduled' AND s.starts_at>=now()+interval '30 minutes') AS return_open,
 (SELECT json_agg(json_build_object('id',t.id,'row',p.row_no,'number',p.seat_no,'price',t.price::text,'status',t.status,
 'request',(SELECT json_build_object('status',x.status,'comment',x.decision_comment)
 FROM ticket_cancellations x WHERE x.ticket_id=t.id ORDER BY x.id DESC LIMIT 1))
 ORDER BY p.row_no,p.seat_no) FROM tickets t JOIN seats p ON p.id=t.seat_id WHERE t.order_id=o.id) AS tickets
 FROM orders o JOIN screenings s ON s.id=o.screening_id JOIN movies m ON m.id=s.movie_id
 JOIN halls h ON h.id=s.hall_id JOIN cinemas c ON c.id=h.cinema_id
 WHERE o.user_id=$1 AND EXISTS(SELECT 1 FROM tickets t WHERE t.order_id=o.id)) item`, current(r).ID).Scan(&data)
	respond(w, err, data)
}

func admissionError(scheduled bool, now, start, end time.Time) string {
	if !scheduled || !now.Before(end) {
		return "Проход по заказу недоступен."
	}
	if now.Before(start.Add(-30 * time.Minute)) {
		return "Проход откроется за 30 минут до начала сеанса."
	}
	return ""
}

func (s catalog) checkIn(w http.ResponseWriter, r *http.Request) {
	var p struct {
		Token string `json:"qr_token"`
	}
	if !readBody(w, r, &p) {
		return
	}
	if p.Token == "" || len(p.Token) > 64 || strings.ContainsRune(p.Token, 0) {
		fail(w, 422)
		return
	}
	ctx := r.Context()
	tx, err := s.db.Begin(ctx)
	if err != nil {
		fail(w, 500)
		return
	}
	defer tx.Rollback(ctx)
	var id int64
	var title, hall string
	var scheduled bool
	var start, end, now time.Time
	err = tx.QueryRow(ctx, `SELECT o.id,m.title,h.name,s.status='scheduled',s.starts_at,s.ends_at
 FROM orders o JOIN screenings s ON s.id=o.screening_id JOIN halls h ON h.id=s.hall_id
 JOIN movies m ON m.id=s.movie_id WHERE o.qr_token=$1 FOR UPDATE OF s`, p.Token).Scan(&id, &title, &hall, &scheduled, &start, &end)
	if errors.Is(err, pgx.ErrNoRows) {
		orderError(w, 404, "Билет не найден.")
		return
	}
	if err != nil {
		fail(w, 500)
		return
	}
	var confirmed bool
	err = tx.QueryRow(ctx, "SELECT status='confirmed' FROM orders WHERE id=$1 FOR UPDATE", id).Scan(&confirmed)
	if err != nil {
		fail(w, 500)
		return
	}
	if err = tx.QueryRow(ctx, "SELECT clock_timestamp()").Scan(&now); err != nil {
		fail(w, 500)
		return
	}
	if problem := admissionError(scheduled && confirmed, now, start, end); problem != "" {
		orderError(w, 422, problem)
		return
	}
	result, err := tx.Exec(ctx, `WITH admitted AS (UPDATE tickets SET status='used' WHERE order_id=$1 AND status='valid' RETURNING id)
 INSERT INTO ticket_status_changes(ticket_id,from_status,to_status,changed_at,changed_by)
 SELECT id,'valid','used',now(),$2 FROM admitted`, id, current(r).ID)
	if err != nil {
		fail(w, 500)
		return
	}
	if result.RowsAffected() == 0 {
		var used bool
		if tx.QueryRow(ctx, "SELECT EXISTS(SELECT 1 FROM tickets WHERE order_id=$1 AND status='used')", id).Scan(&used) != nil {
			fail(w, 500)
			return
		}
		if used {
			orderError(w, 409, "Проход уже отмечен.")
		} else {
			orderError(w, 422, "Действующих билетов нет.")
		}
		return
	}
	_, err = tx.Exec(ctx, `UPDATE ticket_cancellations SET status='withdrawn',decided_at=clock_timestamp(),
 decision_comment='Проход по билету отмечен' WHERE status='pending' AND ticket_id IN
 (SELECT id FROM tickets WHERE order_id=$1 AND status='used')`, id)
	if err != nil {
		fail(w, 500)
		return
	}
	_, err = tx.Exec(ctx, `INSERT INTO audit_log(admin_id,action,entity,entity_id,created_at) VALUES($1,'check_in','order',$2,now())`, current(r).ID, id)
	if err != nil {
		fail(w, 500)
		return
	}
	respond(w, tx.Commit(ctx), map[string]any{"id": id, "title": title, "hall": hall, "count": result.RowsAffected()})
}
