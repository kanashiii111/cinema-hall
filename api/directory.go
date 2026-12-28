package main

import (
	"encoding/json"
	"net/http"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
)

// Store the display name and relevant values at the time of the change.
func recordChange(r *http.Request, tx pgx.Tx, entity string, id int64) error {
	action := map[string]string{http.MethodPost: "create", http.MethodPut: "update", http.MethodDelete: "cancel"}[r.Method]
	snapshot := map[string]string{
		"movie":  `SELECT jsonb_build_object('name',title,'published',is_published) FROM movies WHERE id=$4`,
		"cinema": `SELECT jsonb_build_object('name',city||' · '||name,'address',address) FROM cinemas WHERE id=$4`,
		"hall": `SELECT jsonb_build_object('name',c.name||' · '||h.name,'seats',(SELECT count(*) FROM seats WHERE hall_id=h.id))
 FROM halls h JOIN cinemas c ON c.id=h.cinema_id WHERE h.id=$4`,
		"screening": `SELECT jsonb_build_object('name',m.title||' · '||c.name||' · '||h.name,'starts_at',s.starts_at,'price',s.base_price::text)
 FROM screenings s JOIN movies m ON m.id=s.movie_id JOIN halls h ON h.id=s.hall_id JOIN cinemas c ON c.id=h.cinema_id WHERE s.id=$4`,
	}[entity]
	_, err := tx.Exec(r.Context(), `INSERT INTO audit_log(admin_id,action,entity,entity_id,details,created_at)
 VALUES($1,$2,$3,$4,(`+snapshot+`),clock_timestamp())`, current(r).ID, action, entity, id)
	return err
}

func cursor(r *http.Request) (int64, bool) {
	v := r.URL.Query().Get("before")
	if v == "" {
		return 0, true
	}
	id, err := strconv.ParseInt(v, 10, 64)
	return id, err == nil && id > 0
}

func (s catalog) users(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	before, ok := cursor(r)
	role, term := q.Get("role"), strings.TrimSpace(q.Get("q"))
	if !ok || (role != "" && role != "viewer" && role != "admin") || !validFilter(term) {
		orderError(w, 422, "Проверьте параметры поиска.")
		return
	}
	var data json.RawMessage
	err := s.db.QueryRow(r.Context(), `SELECT coalesce(json_agg(item ORDER BY id DESC),'[]') FROM (
 SELECT id,coalesce(full_name,'') AS name,email,role,created_at,consent_pd_at FROM users
 WHERE ($1::bigint=0 OR id<$1) AND ($2::text='' OR role=$2)
 AND ($3::text='' OR strpos(lower(email),lower($3))>0 OR strpos(lower(full_name),lower($3))>0)
 ORDER BY id DESC LIMIT 26) item`, before, role, term).Scan(&data)
	respond(w, err, data)
}

func validFilter(s string) bool {
	return utf8.ValidString(s) && utf8.RuneCountInString(s) <= 255 && !strings.ContainsRune(s, 0)
}

func (s catalog) audit(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	before, ok := cursor(r)
	action, admin := q.Get("action"), strings.TrimSpace(q.Get("admin"))
	from, to := q.Get("from"), q.Get("to")
	for _, raw := range []string{from, to} {
		if raw != "" {
			d, e := time.Parse(time.DateOnly, raw)
			if e != nil || d.Year() == 0 {
				ok = false
			}
		}
	}
	if !ok || !validFilter(admin) || !validFilter(action) || (to != "" && from > to) {
		orderError(w, 422, "Проверьте период и фильтры журнала.")
		return
	}
	var data json.RawMessage
	err := s.db.QueryRow(r.Context(), `SELECT coalesce(json_agg(item ORDER BY id DESC),'[]') FROM (
 SELECT a.id,a.created_at,u.email,a.action,a.entity,a.entity_id,a.details
 FROM audit_log a JOIN users u ON u.id=a.admin_id
 WHERE ($1::bigint=0 OR a.id<$1) AND ($2::text='' OR action=$2)
 AND strpos(lower(u.email),lower($3::text))>0
 AND ($4::text='' OR a.created_at >= (nullif($4,'')::date::timestamp AT TIME ZONE 'Europe/Kirov'))
 AND ($5::text='' OR a.created_at < ((nullif($5,'')::date+1)::timestamp AT TIME ZONE 'Europe/Kirov'))
 ORDER BY a.id DESC LIMIT 26) item`, before, action, admin, from, to).Scan(&data)
	respond(w, err, data)
}
