package main

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

// Read all editor options from the same database snapshot.
const editorSQL = `SELECT json_build_object(
 'cinemas', coalesce((SELECT json_agg(c ORDER BY c.city,c.name,c.id) FROM
  (SELECT id,name,city,address,xmin::text revision FROM cinemas) c),'[]'),
 'halls', coalesce((SELECT json_agg(h ORDER BY h.cinema_id,h.name,h.id) FROM
  (SELECT id,name,cinema_id,xmin::text revision,
    (SELECT count(*) FROM seats WHERE hall_id=halls.id) capacity,
    coalesce((SELECT json_agg(layout ORDER BY layout.row_no) FROM
      (SELECT row_no,count(*) AS count,bool_and(seat_type='vip') AS vip
       FROM seats WHERE hall_id=halls.id GROUP BY row_no) layout),'[]') AS layout,
    EXISTS(SELECT 1 FROM screenings WHERE hall_id=halls.id) locked FROM halls) h),'[]'),
 'movies', coalesce((SELECT json_agg(m ORDER BY m.title,m.id) FROM
  (SELECT id,title,duration_min,is_published FROM movies) m),'[]'),
 'shows', coalesce((SELECT json_agg(s ORDER BY s.starts_at,s.id) FROM
  (SELECT id,movie_id,hall_id,starts_at,ends_at,base_price::text base_price,status,xmin::text revision,
    EXISTS(SELECT 1 FROM orders WHERE screening_id=screenings.id) booked
   FROM screenings WHERE starts_at>now()) s),'[]'))`

func (s catalog) editor(w http.ResponseWriter, r *http.Request) {
	var data json.RawMessage
	err := s.db.QueryRow(r.Context(), editorSQL).Scan(&data)
	respond(w, err, data)
}

type scheduleError string

func (e scheduleError) Error() string { return string(e) }

const stale scheduleError = "Данные изменились. Обновите список и повторите попытку."
const invalid scheduleError = "Проверьте поля формы."

type writeSchedule func(*http.Request, pgx.Tx, int64) (int64, error)

func (s catalog) write(entity string, fn writeSchedule) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var id int64
		var err error
		if r.Method != http.MethodPost {
			id, err = strconv.ParseInt(chi.URLParam(r, "id"), 10, 64)
			if err != nil || id < 1 {
				fail(w, 400)
				return
			}
		}
		ctx := r.Context()
		tx, err := s.db.Begin(ctx)
		if err != nil {
			fail(w, 500)
			return
		}
		defer tx.Rollback(ctx)
		id, err = fn(r, tx, id)
		if err == nil {
			err = recordChange(r, tx, entity, id)
		}
		if err == nil {
			err = tx.Commit(ctx)
		}
		if err == nil {
			respond(w, nil, map[string]int64{"id": id})
			return
		}
		var problem scheduleError
		var dbErr *pgconn.PgError
		switch {
		case errors.Is(err, pgx.ErrNoRows):
			problem = stale
		case errors.As(err, &dbErr) && dbErr.Code == "23P01":
			problem = "Зал занят в это время. Выберите другой зал или время."
		case errors.As(err, &dbErr) && dbErr.Code == "40P01":
			problem = stale
		case errors.As(err, &dbErr) && dbErr.Code == "23503":
			problem = "Объект используется или больше недоступен."
		case !errors.As(err, &problem):
			fail(w, 500)
			return
		}
		status := 409
		if problem == invalid {
			status = 422
		}
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(status)
		_ = json.NewEncoder(w).Encode(map[string]string{"error": problem.Error()})
	}
}

func decodeSchedule(r *http.Request, dst any) bool {
	d := json.NewDecoder(http.MaxBytesReader(nil, r.Body, 16384))
	d.DisallowUnknownFields()
	return d.Decode(dst) == nil && d.Decode(new(any)) == io.EOF
}

func saveCinema(r *http.Request, tx pgx.Tx, id int64) (int64, error) {
	var p struct{ Name, City, Address, Revision string }
	if !decodeSchedule(r, &p) {
		return 0, invalid
	}
	p.Name = strings.TrimSpace(p.Name)
	p.City = strings.TrimSpace(p.City)
	p.Address = strings.TrimSpace(p.Address)
	if !validText(p.Name, 120) || !validText(p.City, 80) || !validText(p.Address, 255) {
		return 0, invalid
	}
	ctx := r.Context()
	var err error
	if id == 0 {
		err = tx.QueryRow(ctx, "INSERT INTO cinemas(name,city,address) VALUES($1,$2,$3) RETURNING id", p.Name, p.City, p.Address).Scan(&id)
	} else {
		err = tx.QueryRow(ctx, "UPDATE cinemas SET name=$1,city=$2,address=$3 WHERE id=$4 AND xmin::text=$5 RETURNING id", p.Name, p.City, p.Address, id, p.Revision).Scan(&id)
	}
	return id, err
}

type seatRow struct {
	Count int  `json:"count"`
	VIP   bool `json:"vip"`
}

func saveHall(r *http.Request, tx pgx.Tx, id int64) (int64, error) {
	var p struct {
		Name, Revision string
		Cinema         int64 `json:"cinema_id"`
		Rows           []seatRow
	}
	if !decodeSchedule(r, &p) {
		return 0, invalid
	}
	p.Name = strings.TrimSpace(p.Name)
	if !validText(p.Name, 60) || p.Cinema <= 0 || len(p.Rows) > 100 || id == 0 && len(p.Rows) == 0 {
		return 0, invalid
	}
	ctx := r.Context()
	var err error
	if id == 0 {
		err = tx.QueryRow(ctx, "INSERT INTO halls(cinema_id,name) VALUES($1,$2) RETURNING id", p.Cinema, p.Name).Scan(&id)
	} else {
		var locked bool
		err = tx.QueryRow(ctx, "SELECT true FROM halls WHERE id=$1 AND cinema_id=$2 AND xmin::text=$3 FOR UPDATE", id, p.Cinema, p.Revision).Scan(&locked)
		if err != nil {
			return 0, err
		}
		if len(p.Rows) > 0 {
			err = tx.QueryRow(ctx, "SELECT EXISTS(SELECT 1 FROM screenings WHERE hall_id=$1)", id).Scan(&locked)
			if err != nil {
				return 0, err
			}
			if locked {
				return 0, scheduleError("Нельзя менять схему зала с сеансами.")
			}
			if _, err = tx.Exec(ctx, "DELETE FROM seats WHERE hall_id=$1", id); err != nil {
				return 0, err
			}
		}
		_, err = tx.Exec(ctx, "UPDATE halls SET name=$1 WHERE id=$2", p.Name, id)
	}
	if err != nil {
		return 0, err
	}
	for i, row := range p.Rows {
		if row.Count < 1 || row.Count > 100 {
			return 0, invalid
		}
		kind := "standard"
		if row.VIP {
			kind = "vip"
		}
		_, err = tx.Exec(ctx, `INSERT INTO seats(hall_id,row_no,seat_no,seat_type)
 SELECT $1,$2,n,$3 FROM generate_series(1,$4::int) n`, id, i+1, kind, row.Count)
		if err != nil {
			return 0, err
		}
	}
	return id, nil
}

var priceFormat = regexp.MustCompile(`^[0-9]{1,8}([.][0-9]{1,2})?$`)

type showInput struct {
	Movie    int64     `json:"movie_id"`
	Hall     int64     `json:"hall_id"`
	Start    time.Time `json:"starts_at"`
	Price    string    `json:"base_price"`
	Revision string    `json:"revision"`
}

func saveShow(r *http.Request, tx pgx.Tx, id int64) (int64, error) {
	var p showInput
	if !decodeSchedule(r, &p) {
		return 0, invalid
	}
	ctx := r.Context()
	cancel := r.Method == http.MethodDelete
	if !cancel && (!priceFormat.MatchString(p.Price) || p.Movie <= 0 || p.Hall <= 0 || !p.Start.After(time.Now())) {
		return 0, invalid
	}
	if id != 0 {
		var old showInput
		err := tx.QueryRow(ctx, `SELECT movie_id,hall_id,starts_at FROM screenings
 WHERE id=$1 AND xmin::text=$2 AND status='scheduled' AND starts_at>now() FOR UPDATE`, id, p.Revision).Scan(&old.Movie, &old.Hall, &old.Start)
		if err != nil {
			return 0, err
		}
		// A changed time, hall or price requires a new confirmation.
		if _, err = tx.Exec(ctx, "DELETE FROM seat_holds WHERE screening_id=$1", id); err != nil {
			return 0, err
		}
		if !cancel && p.Movie == old.Movie && p.Hall == old.Hall && p.Start.Equal(old.Start) {
			// Price changes never rewrite issued tickets or the original end time.
			_, err = tx.Exec(ctx, "UPDATE screenings SET base_price=$1::text::numeric WHERE id=$2", p.Price, id)
			return id, err
		}
		var booked bool
		if err = tx.QueryRow(ctx, "SELECT EXISTS(SELECT 1 FROM orders WHERE screening_id=$1)", id).Scan(&booked); err != nil {
			return 0, err
		}
		if booked {
			return 0, scheduleError("На сеанс оформляли заказы. Можно изменить только цену.")
		}
		if cancel {
			_, err = tx.Exec(ctx, "UPDATE screenings SET status='cancelled' WHERE id=$1", id)
			return id, err
		}
	}
	var duration int
	err := tx.QueryRow(ctx, `SELECT m.duration_min FROM movies m CROSS JOIN halls h
 WHERE m.id=$1 AND m.is_published AND h.id=$2 AND EXISTS(SELECT 1 FROM seats WHERE hall_id=h.id)
 FOR SHARE OF m,h`, p.Movie, p.Hall).Scan(&duration)
	if errors.Is(err, pgx.ErrNoRows) {
		return 0, scheduleError("Выберите опубликованный фильм и зал с местами.")
	}
	if err != nil {
		return 0, err
	}
	end := p.Start.Add(time.Duration(duration) * time.Minute)
	if id == 0 {
		err = tx.QueryRow(ctx, `INSERT INTO screenings(movie_id,hall_id,starts_at,ends_at,base_price,status)
 VALUES($1,$2,$3,$4,$5::text::numeric,'scheduled') RETURNING id`, p.Movie, p.Hall, p.Start, end, p.Price).Scan(&id)
	} else {
		_, err = tx.Exec(ctx, `UPDATE screenings SET movie_id=$1,hall_id=$2,starts_at=$3,ends_at=$4,base_price=$5::text::numeric WHERE id=$6`, p.Movie, p.Hall, p.Start, end, p.Price, id)
	}
	return id, err
}
