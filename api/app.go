package main

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"github.com/go-chi/chi/v5"
	"github.com/go-playground/validator/v10"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/minio/minio-go/v7"
	"github.com/redis/go-redis/v9"
	"log"
	"net/http"
	"os"
	"strings"
	"time"
)

type app struct {
	db      *pgxpool.Pool
	cache   *redis.Client
	storage *minio.Client
	secret  []byte
}

func random() string { b := make([]byte, 32); rand.Read(b); return hex.EncodeToString(b) }
func newApp() *app {
	key := os.Getenv("JWT_SECRET")
	if key == "" {
		key = random()
	}
	if len(key) < 32 {
		log.Fatal("JWT_SECRET must be at least 32 bytes")
	}
	return &app{secret: []byte(key)}
}

type problem struct {
	code    int
	message string
}

func (e problem) Error() string { return e.message }
func invalid(msg string) error  { return problem{422, msg} }
func conflict(msg string) error { return problem{409, msg} }

var unauthorized = problem{401, "Войдите в аккаунт"}
var forbidden = problem{403, "Нет доступа"}

type request struct {
	context.Context
	*app
	r   *http.Request
	w   http.ResponseWriter
	uid int64
}
type endpoint func(*request) (any, error)

var validate = validator.New()

func (q *request) read(v any) error {
	d := json.NewDecoder(q.r.Body)
	d.DisallowUnknownFields()
	if d.Decode(v) != nil || validate.Struct(v) != nil {
		return invalid("Проверьте заполнение полей")
	}
	return nil
}
func rows(ctx context.Context, db interface {
	Query(context.Context, string, ...any) (pgx.Rows, error)
}, sql string, args ...any) ([]map[string]any, error) {
	rr, err := db.Query(ctx, sql, args...)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rr, pgx.RowToMap)
}
func (q *request) list(sql string, args ...any) (any, error) { return rows(q, q.db, sql, args...) }
func (q *request) one(sql string, args ...any) (any, error) {
	rr, err := rows(q, q.db, sql, args...)
	if err != nil {
		return nil, err
	}
	if len(rr) == 0 {
		return nil, pgx.ErrNoRows
	}
	return rr[0], nil
}
func (q *request) transaction(fn func(pgx.Tx) error) (any, error) {
	err := pgx.BeginFunc(q, q.db, fn)
	return map[string]bool{"ok": true}, err
}
func respond(w http.ResponseWriter, data any, err error) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	if err != nil {
		p, ok := err.(problem)
		if !ok {
			p = problem{500, "Ошибка сервера"}
			var dbErr *pgconn.PgError
			if errors.Is(err, pgx.ErrNoRows) {
				p = problem{404, "Запись не найдена"}
			} else if errors.As(err, &dbErr) {
				switch dbErr.Code {
				case "23P01":
					p = problem{409, "В этом зале уже есть сеанс на выбранное время"}
				case "23505":
					p = problem{409, "Запись уже существует"}
				case "23503":
					p = problem{409, "Запись используется или связанная запись отсутствует"}
				case "23514", "23502", "22001", "22003", "22P02", "22000", "22007", "22008":
					p = problem{422, "Проверьте значения полей"}
				}
			}
			if p.code == 500 {
				log.Printf("request error: %v", err)
			}
		}
		w.WriteHeader(p.code)
		data = map[string]string{"error": p.message}
	}
	_ = json.NewEncoder(w).Encode(data)
}
func (a *app) handle(router chi.Router, method, path, role string, fn endpoint) {
	router.MethodFunc(method, "/api"+path, func(w http.ResponseWriter, r *http.Request) {
		ctx, cancel := context.WithTimeout(r.Context(), 15*time.Second)
		defer cancel()
		q := &request{ctx, a, r, w, 0}
		if method != "GET" {
			if r.Header.Get("Sec-Fetch-Site") == "cross-site" || r.Header.Get("X-Cinema") != "1" {
				respond(w, nil, forbidden)
				return
			}
			r.Body = http.MaxBytesReader(w, r.Body, 6<<20)
		}
		ip := strings.TrimSpace(strings.Split(r.Header.Get("X-Forwarded-For"), ",")[0])
		limit := int64(600)
		bucket := "all"
		if path == "/login" || path == "/register" {
			limit = 20
			bucket = "auth"
		}
		k := "limit:" + ip + ":" + bucket
		n, err := a.cache.Incr(ctx, k).Result()
		if err != nil {
			respond(w, nil, err)
			return
		}
		if n == 1 {
			a.cache.Expire(ctx, k, time.Minute)
		}
		if n > limit {
			respond(w, nil, problem{429, "Слишком много запросов. Попробуйте через минуту"})
			return
		}
		if role != "" {
			if err := q.authorize(role); err != nil {
				respond(w, nil, err)
				return
			}
		}
		data, err := fn(q)
		respond(w, data, err)
	})
}
func (a *app) register(r chi.Router) {
	a.handle(r, "GET", "/screenings", "", schedule)
	a.handle(r, "GET", "/movies", "", catalog)
	a.handle(r, "POST", "/admin/posters", "admin", upload)
	a.handle(r, "POST", "/register", "", signup)
	a.handle(r, "POST", "/login", "", login)
	a.handle(r, "POST", "/refresh", "", refresh)
	a.handle(r, "POST", "/logout", "", logout)
	a.handle(r, "GET", "/me", "user", me)
	a.handle(r, "PUT", "/me", "user", profile)
}
