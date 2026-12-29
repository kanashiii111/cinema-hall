package main

import (
	"encoding/json"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/minio/minio-go/v7"
	"net/http"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/go-chi/chi/v5"
)

// The network currently uses Kirov local time for the calendar day.
const movieSQL = `
SELECT m.id,m.title,m.description,m.trailer_url,m.poster_key,m.rating,m.age_limit,m.duration_min,
  m.is_published, CASE WHEN $6::boolean THEN m.xmin::text END AS revision,
  ARRAY(SELECT g.name FROM movie_genres mg JOIN genres g ON g.id=mg.genre_id
        WHERE mg.movie_id=m.id ORDER BY g.name) AS genres,
  coalesce(shows.items,'[]'::jsonb) AS screenings
FROM movies m
CROSS JOIN LATERAL (
 SELECT jsonb_agg(jsonb_build_object(
   'id',s.id,'starts_at',s.starts_at,'cinema_id',c.id,'cinema',c.name,
   'city',c.city,'address',c.address,'hall',h.name,'base_price',s.base_price::text
 ) ORDER BY s.starts_at,s.id) AS items
 FROM screenings s JOIN halls h ON h.id=s.hall_id JOIN cinemas c ON c.id=h.cinema_id
 WHERE s.movie_id=m.id AND s.status='scheduled' AND s.starts_at>now()
 AND ($4::bigint=0 OR c.id=$4)
 AND ($5::text='' OR (s.starts_at >= (NULLIF($5,'')::date::timestamp AT TIME ZONE 'Europe/Kirov')
      AND s.starts_at < ((NULLIF($5,'')::date+1)::timestamp AT TIME ZONE 'Europe/Kirov')))
) shows
WHERE (m.is_published OR $6) AND ($1::bigint=0 OR m.id=$1)
 AND strpos(lower(m.title),lower($2::text))>0
 AND ($3::text='' OR EXISTS (SELECT 1 FROM movie_genres mg JOIN genres g ON g.id=mg.genre_id
      WHERE mg.movie_id=m.id AND g.name=$3))
 AND (($4=0 AND $5='') OR shows.items IS NOT NULL)
ORDER BY m.title,m.id`

type catalog struct {
	db      *pgxpool.Pool
	storage *minio.Client
}

func (s catalog) upload(w http.ResponseWriter, r *http.Request) {
	id, err := strconv.ParseInt(chi.URLParam(r, "id"), 10, 64)
	if err != nil || id < 1 {
		fail(w, 400)
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, posterLimit+65536)
	if r.ParseMultipartForm(2<<20) != nil {
		fail(w, 400)
		return
	}
	defer r.MultipartForm.RemoveAll()
	files := r.MultipartForm.File["poster"]
	if len(files) != 1 {
		fail(w, 400)
		return
	}
	ctx := r.Context()
	key, status := s.storeFile(ctx, files[0], false)
	if status != 0 {
		fail(w, status)
		return
	}
	result, err := s.db.Exec(ctx, `WITH changed AS (UPDATE movies SET poster_key=$1 WHERE id=$2 RETURNING title)
 INSERT INTO audit_log(admin_id,action,entity,entity_id,details,created_at)
 SELECT $3,'poster','movie',$2,jsonb_build_object('name',title),clock_timestamp() FROM changed`, key, id, current(r).ID)
	if err != nil {
		fail(w, 500)
		return
	}
	if result.RowsAffected() == 0 {
		s.discard(key)
		fail(w, 404)
		return
	}
	respond(w, nil, map[string]string{"poster_key": key})
}

func (s catalog) movies(w http.ResponseWriter, r *http.Request) {
	s.list(w, r, false)
}

func (s catalog) adminList(w http.ResponseWriter, r *http.Request) {
	s.list(w, r, true)
}

func (s catalog) list(w http.ResponseWriter, r *http.Request, admin bool) {
	var id, cinema int64
	var err error
	if raw := chi.URLParam(r, "id"); raw != "" {
		id, err = strconv.ParseInt(raw, 10, 64)
		if err != nil || id <= 0 {
			fail(w, 404)
			return
		}
	}
	q := r.URL.Query()
	title, genre, date := strings.TrimSpace(q.Get("q")), q.Get("genre"), q.Get("date")
	if raw := q.Get("cinema"); raw != "" {
		cinema, err = strconv.ParseInt(raw, 10, 64)
		if err != nil || cinema <= 0 {
			fail(w, 400)
			return
		}
	}
	if date != "" {
		if t, e := time.Parse(time.DateOnly, date); e != nil || t.Year() == 0 {
			fail(w, 400)
			return
		}
	}
	if !utf8.ValidString(title+genre) || strings.ContainsRune(title+genre, 0) || utf8.RuneCountInString(title) > 200 || utf8.RuneCountInString(genre) > 60 {
		fail(w, 400)
		return
	}
	rows, err := s.db.Query(r.Context(), "SELECT row_to_json(movie) FROM ("+movieSQL+") movie", id, title, genre, cinema, date, admin)
	if err != nil {
		fail(w, 500)
		return
	}
	defer rows.Close()
	movies := []json.RawMessage{}
	for rows.Next() {
		var item json.RawMessage
		if err := rows.Scan(&item); err != nil {
			fail(w, 500)
			return
		}
		movies = append(movies, item)
	}
	if rows.Err() != nil {
		fail(w, 500)
		return
	}
	if id > 0 {
		if len(movies) == 0 {
			fail(w, 404)
			return
		}
		respond(w, nil, movies[0])
		return
	}
	respond(w, nil, movies)
}
