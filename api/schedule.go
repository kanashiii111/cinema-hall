package main

import (
	"encoding/json"
	"net/http"
	"strconv"

	"github.com/go-chi/chi/v5"
)

const scheduleSQL = `
SELECT s.id,s.xmin::text AS revision,s.movie_id,s.hall_id,s.starts_at,s.ends_at,s.base_price::text AS base_price,
 m.title,m.age_limit,h.name AS hall,c.name AS cinema,c.city,c.address,c.id AS cinema_id,
 CASE WHEN $1::bigint>0 THEN coalesce((
   SELECT json_agg(json_build_object('id',p.id,'row',p.row_no,'number',p.seat_no,'type',p.seat_type,
     'held',EXISTS(SELECT 1 FROM seat_holds b WHERE b.screening_id=s.id AND b.seat_id=p.id AND b.expires_at>now()),
     'occupied',EXISTS(SELECT 1 FROM tickets t WHERE t.screening_id=s.id AND t.seat_id=p.id
                       AND t.status IN ('valid','used'))) ORDER BY p.row_no,p.seat_no)
   FROM seats p WHERE p.hall_id=s.hall_id
 ),'[]'::json) END AS seats
FROM screenings s
JOIN movies m ON s.movie_id=m.id
JOIN halls h ON s.hall_id=h.id
JOIN cinemas c ON h.cinema_id=c.id
WHERE s.status='scheduled' AND s.starts_at>now() AND m.is_published
 AND ($1=0 OR s.id=$1)
ORDER BY s.starts_at,s.id`

func (s catalog) schedule(w http.ResponseWriter, r *http.Request) {
	var id int64
	if raw := chi.URLParam(r, "id"); raw != "" {
		n, err := strconv.ParseInt(raw, 10, 64)
		if err != nil || n < 1 {
			fail(w, 404)
			return
		}
		id = n
	}
	rows, err := s.db.Query(r.Context(), "SELECT row_to_json(showing) FROM ("+scheduleSQL+") showing", id)
	if err != nil {
		fail(w, 500)
		return
	}
	defer rows.Close()
	result := []json.RawMessage{}
	for rows.Next() {
		var row json.RawMessage
		if rows.Scan(&row) != nil {
			fail(w, 500)
			return
		}
		result = append(result, row)
	}
	if rows.Err() != nil {
		fail(w, 500)
		return
	}
	if id != 0 {
		if len(result) == 0 {
			fail(w, 404)
			return
		}
		respond(w, nil, result[0])
		return
	}
	respond(w, nil, result)
}
