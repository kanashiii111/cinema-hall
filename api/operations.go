package main

import (
	"bufio"
	"context"
	"errors"
	"github.com/go-playground/validator/v10"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/redis/go-redis/v9"
	"golang.org/x/crypto/bcrypt"
	"net"
	"net/http"
	"os"
	"strings"
	"time"
)

func adminCommand(args []string) error {
	if len(args) != 2 || args[0] != "create-admin" {
		return errors.New("usage: api create-admin EMAIL < password-file")
	}
	email := strings.ToLower(strings.TrimSpace(args[1]))
	if validator.New().Var(email, "required,max=255,email") != nil {
		return errors.New("invalid email")
	}
	scanner := bufio.NewScanner(os.Stdin)
	if !scanner.Scan() || !validPassword(scanner.Text()) {
		return errors.New("invalid password on stdin")
	}
	hash, err := bcrypt.GenerateFromPassword(scanner.Bytes(), bcrypt.DefaultCost)
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	db, err := pgxpool.New(ctx, "")
	if err != nil {
		return err
	}
	defer db.Close()
	result, err := db.Exec(ctx, `INSERT INTO users(email,password_hash,role,notify_enabled,consent_pd_at,created_at)
 VALUES ($1,$2,'admin',false,now(),now()) ON CONFLICT(email) DO NOTHING`, email, string(hash))
	if err == nil && result.RowsAffected() == 0 {
		return errEmailTaken
	}
	return err
}

var countRequests = redis.NewScript(`
local n = redis.call('INCR', KEYS[1])
if n == 1 then redis.call('EXPIRE', KEYS[1], 60) end
return n
`)

func rateLimit(cache *redis.Client) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			// Caddy overwrites X-Real-IP. The API has no published host port.
			ip := net.ParseIP(r.Header.Get("X-Real-IP"))
			if ip == nil {
				host, _, _ := net.SplitHostPort(r.RemoteAddr)
				ip = net.ParseIP(host)
			}
			bucket, limit := "api", 120
			switch r.URL.Path {
			case "/api/v1/auth/login", "/api/v1/auth/register", "/api/v1/auth/password":
				bucket, limit = r.URL.Path, 10
			}
			key := "limit:" + bucket + ":" + digest(ip.String())
			n, err := countRequests.Run(r.Context(), cache, []string{key}).Int()
			if err != nil {
				fail(w, 503)
				return
			}
			if n > limit {
				w.Header().Set("Retry-After", "60")
				fail(w, 429)
				return
			}
			next.ServeHTTP(w, r)
		})
	}
}
