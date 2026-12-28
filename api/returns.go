package main

import (
	"encoding/json"
	"errors"
	"net/http"
	"strconv"
	"strings"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
)

func (s catalog) pending(w http.ResponseWriter, r *http.Request) {
	var data json.RawMessage
	err := s.db.QueryRow(r.Context(), `SELECT coalesce(json_agg(item ORDER BY item.id),'[]') FROM (
 SELECT x.id,x.reason,x.created_at,t.order_id,t.price::text price,m.title,s.starts_at,c.name cinema,c.city,h.name hall,
 p.row_no,p.seat_no,(s.starts_at>=now()+interval '30 minutes' AND t.status='valid') can_approve
 FROM ticket_cancellations x JOIN tickets t ON t.id=x.ticket_id
 JOIN seats p ON p.id=t.seat_id JOIN screenings s ON s.id=t.screening_id
 JOIN movies m ON m.id=s.movie_id JOIN halls h ON h.id=t.hall_id JOIN cinemas c ON c.id=h.cinema_id
 WHERE x.status='pending') item`).Scan(&data)
	respond(w, err, data)
}

func (s catalog) requestReturn(w http.ResponseWriter, r *http.Request) {
	var input struct {
		Reason string `json:"reason"`
	}
	if !readBody(w, r, &input) {
		return
	}
	s.processReturn(w, r, "", strings.TrimSpace(input.Reason))
}
func (s catalog) decideReturn(w http.ResponseWriter, r *http.Request) {
	var input struct {
		Decision string `json:"decision"`
		Comment  string `json:"comment"`
	}
	if !readBody(w, r, &input) {
		return
	}
	if input.Decision != "approved" && input.Decision != "rejected" {
		fail(w, 422)
		return
	}
	s.processReturn(w, r, input.Decision, strings.TrimSpace(input.Comment))
}

func (s catalog) processReturn(w http.ResponseWriter, r *http.Request, decision, note string) {
	id, err := strconv.ParseInt(chi.URLParam(r, "id"), 10, 64)
	if err != nil || id < 1 {
		fail(w, 400)
		return
	}
	if note != "" && !validText(note, 500) {
		orderError(w, 422, "Комментарий должен быть не длиннее 500 символов.")
		return
	}
	actor := current(r).ID
	ctx := r.Context()
	tx, err := s.db.Begin(ctx)
	if err != nil {
		fail(w, 500)
		return
	}
	defer tx.Rollback(ctx)
	var show, order, ticket int64
	if decision == "" {
		err = tx.QueryRow(ctx, `SELECT t.screening_id,t.order_id,t.id FROM tickets t JOIN orders o ON o.id=t.order_id
 WHERE t.id=$1 AND o.user_id=$2`, id, actor).Scan(&show, &order, &ticket)
	} else {
		err = tx.QueryRow(ctx, `SELECT t.screening_id,t.order_id,t.id FROM tickets t JOIN ticket_cancellations x ON x.ticket_id=t.id
 WHERE x.id=$1`, id).Scan(&show, &order, &ticket)
	}
	if errors.Is(err, pgx.ErrNoRows) {
		orderError(w, 404, "Билет или заявка не найдены.")
		return
	}
	if err != nil {
		fail(w, 500)
		return
	}
	// Same lock order as admission: screening, order, ticket, request.
	if err = lockScreen(ctx, tx, show); err != nil {
		orderFailure(w, err)
		return
	}
	var confirmed, valid, open bool
	if err = tx.QueryRow(ctx, "SELECT status='confirmed' FROM orders WHERE id=$1 FOR UPDATE", order).Scan(&confirmed); err != nil {
		fail(w, 500)
		return
	}
	if err = tx.QueryRow(ctx, "SELECT status='valid' FROM tickets WHERE id=$1 FOR UPDATE", ticket).Scan(&valid); err != nil {
		fail(w, 500)
		return
	}
	if decision != "rejected" {
		if !valid || !confirmed {
			orderError(w, 422, "Билет уже недействителен.")
			return
		}
		if err = tx.QueryRow(ctx, `SELECT starts_at>=clock_timestamp()+interval '30 minutes' FROM screenings WHERE id=$1`, show).Scan(&open); err != nil {
			fail(w, 500)
			return
		}
		if !open {
			orderError(w, 422, "До сеанса осталось меньше 30 минут.")
			return
		}
	}
	if decision == "" {
		err = tx.QueryRow(ctx, `INSERT INTO ticket_cancellations(ticket_id,status,reason,created_at)
 VALUES($1,'pending',nullif($2,''),clock_timestamp()) ON CONFLICT DO NOTHING RETURNING id`, ticket, note).Scan(&id)
		if errors.Is(err, pgx.ErrNoRows) {
			orderError(w, 422, "Заявка уже отправлена.")
			return
		}
	} else {
		result, e := tx.Exec(ctx, `UPDATE ticket_cancellations SET status=$1,processed_by=$2,decided_at=clock_timestamp(),decision_comment=nullif($3,'')
 WHERE id=$4 AND status='pending'`, decision, actor, note, id)
		if e != nil {
			fail(w, 500)
			return
		}
		if result.RowsAffected() != 1 {
			orderError(w, 409, "Заявка уже закрыта.")
			return
		}
		if decision == "approved" {
			_, err = tx.Exec(ctx, `WITH cancelled AS (UPDATE tickets SET status='cancelled' WHERE id=$1 RETURNING id)
 INSERT INTO ticket_status_changes(ticket_id,from_status,to_status,changed_at,changed_by)
 SELECT id,'valid','cancelled',clock_timestamp(),$2 FROM cancelled`, ticket, actor)
			if err == nil {
				_, err = tx.Exec(ctx, `WITH closed AS (UPDATE orders SET status='cancelled' WHERE id=$1
 AND NOT EXISTS(SELECT 1 FROM tickets WHERE order_id=$1 AND status IN ('valid','used')) RETURNING id)
 INSERT INTO order_status_changes(order_id,from_status,to_status,changed_at,changed_by)
 SELECT id,'confirmed','cancelled',clock_timestamp(),$2 FROM closed`, order, actor)
			}
		}
		if err == nil {
			_, err = tx.Exec(ctx, `INSERT INTO audit_log(admin_id,action,entity,entity_id,created_at)
 VALUES($1,$2,'ticket_cancellation',$3,clock_timestamp())`, actor, "return_"+decision, id)
		}
	}
	if err != nil || tx.Commit(ctx) != nil {
		fail(w, 500)
		return
	}
	if decision == "" {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(201)
		_ = json.NewEncoder(w).Encode(map[string]int64{"id": id})
		return
	}
	respond(w, nil, map[string]string{"status": decision})
}
