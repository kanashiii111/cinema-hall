package main

import (
	"encoding/json"
	"net/http"
	"time"
)

// One row per screening. Count seats separately so multiple tickets never inflate capacity.
const analyticsSQL = `
WITH capacity AS (SELECT hall_id,count(*) seats FROM seats GROUP BY hall_id)
SELECT coalesce(json_agg(report ORDER BY starts_at,id),'[]') FROM (
 SELECT s.id,s.starts_at,s.ends_at<=now() AS ended,c.id cinema_id,c.name cinema,c.city,
 h.name hall,m.id movie_id,m.title,coalesce(p.seats,0) capacity,
 count(DISTINCT t.order_id) FILTER (WHERE t.status IN ('valid','used')) AS orders,
 count(t.id) FILTER (WHERE t.status IN ('valid','used')) AS tickets,
 count(t.id) FILTER (WHERE t.status='used') AS visits,
 count(t.id) FILTER (WHERE t.status='cancelled') AS cancelled,
 coalesce(sum(t.price) FILTER (WHERE t.status IN ('valid','used')),0)::text AS amount
 FROM screenings s JOIN movies m ON m.id=s.movie_id JOIN halls h ON h.id=s.hall_id
 JOIN cinemas c ON c.id=h.cinema_id LEFT JOIN capacity p ON p.hall_id=h.id
 LEFT JOIN tickets t ON t.screening_id=s.id
 WHERE s.status='scheduled'
 AND s.starts_at>=($1::text::date::timestamp AT TIME ZONE 'Europe/Kirov')
 AND s.starts_at<(($2::text::date+1)::timestamp AT TIME ZONE 'Europe/Kirov')
 GROUP BY s.id,c.id,h.id,m.id,p.seats
) report`

func (s catalog) analytics(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	from, e1 := time.Parse(time.DateOnly, q.Get("from"))
	to, e2 := time.Parse(time.DateOnly, q.Get("to"))
	if e1 != nil || e2 != nil || from.Year() == 0 || to.Before(from) || to.Sub(from) >= 366*24*time.Hour {
		orderError(w, 422, "Выберите период от 1 до 366 дней.")
		return
	}
	var data json.RawMessage
	err := s.db.QueryRow(r.Context(), analyticsSQL, q.Get("from"), q.Get("to")).Scan(&data)
	respond(w, err, data)
}
