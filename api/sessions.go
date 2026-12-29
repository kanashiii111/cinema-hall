package main

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"mime"
	"net/http"
	"os"
	"strconv"
	"strings"
	"time"

	"github.com/golang-jwt/jwt/v5"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"golang.org/x/crypto/bcrypt"
)

const accessTTL = 15 * time.Minute
const refreshTTL = 30 * 24 * time.Hour
const cookieName = "__Secure-refresh"

type sessions struct {
	db    *pgxpool.Pool
	key   []byte
	slots chan struct{}
}

func signingKey() []byte {
	key := []byte(os.Getenv("JWT_SECRET"))
	if len(key) == 0 {
		key = make([]byte, 32)
		rand.Read(key)
	}
	if len(key) < 32 {
		panic("JWT_SECRET must contain at least 32 bytes")
	}
	return key
}

func digest(value string) string {
	hash := sha256.Sum256([]byte(value))
	return hex.EncodeToString(hash[:])
}

func setRefresh(w http.ResponseWriter, value string) {
	age := int(refreshTTL.Seconds())
	if value == "" {
		age = -1
	}
	http.SetCookie(w, &http.Cookie{Name: cookieName, Value: value, Path: "/api/v1/auth", HttpOnly: true, Secure: true, SameSite: http.SameSiteStrictMode, MaxAge: age})
}

func respond(w http.ResponseWriter, err error, data any) {
	if errors.Is(err, pgx.ErrNoRows) {
		fail(w, 401)
		return
	}
	if err != nil {
		fail(w, 500)
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(data)
}

func (s sessions) login(w http.ResponseWriter, r *http.Request) {
	media, _, _ := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if media != "application/json" {
		fail(w, 415)
		return
	}
	var in struct{ Email, Password string }
	d := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096))
	d.DisallowUnknownFields()
	if d.Decode(&in) != nil || d.Decode(new(any)) != io.EOF {
		fail(w, 400)
		return
	}
	email := strings.ToLower(strings.TrimSpace(in.Email))
	if email == "" || len(in.Password) == 0 || len(in.Password) > 72 {
		fail(w, 401)
		return
	}
	select {
	case s.slots <- struct{}{}:
		defer func() { <-s.slots }()
	default:
		fail(w, 429)
		return
	}
	var id int64
	var hash string
	err := s.db.QueryRow(r.Context(), "SELECT id,password_hash FROM users WHERE email=$1", email).Scan(&id, &hash)
	if errors.Is(err, pgx.ErrNoRows) {
		// Perform bcrypt work for unknown addresses too.
		hash = "$2a$10$N9qo8uLOickgx2ZMRZoMyeIjZAgcfl7p92ldGxad68LJZdL17lhWy"
	} else if err != nil {
		fail(w, 500)
		return
	}
	if bcrypt.CompareHashAndPassword([]byte(hash), []byte(in.Password)) != nil || err != nil {
		fail(w, 401)
		return
	}
	s.issue(w, r, id, "", hash)
}

func (s sessions) refresh(w http.ResponseWriter, r *http.Request) {
	c, err := r.Cookie(cookieName)
	if err != nil || len(c.Value) != 64 {
		fail(w, 401)
		return
	}
	s.issue(w, r, 0, digest(c.Value), "")
}

type accessClaims struct {
	Session int64 `json:"sid"`
	jwt.RegisteredClaims
}

func (s sessions) sign(user, sid int64, now time.Time) (string, error) {
	claims := accessClaims{sid, jwt.RegisteredClaims{
		Subject: strconv.FormatInt(user, 10), IssuedAt: jwt.NewNumericDate(now), ExpiresAt: jwt.NewNumericDate(now.Add(accessTTL)),
	}}
	return jwt.NewWithClaims(jwt.SigningMethodHS256, claims).SignedString(s.key)
}

func (s sessions) issue(w http.ResponseWriter, r *http.Request, user int64, old, expectedHash string) {
	ctx := r.Context()
	tx, err := s.db.Begin(ctx)
	if err != nil {
		fail(w, 500)
		return
	}
	defer tx.Rollback(ctx)
	// Serialize token issuance with password changes, locking the user first.
	if old != "" {
		err = tx.QueryRow(ctx, "SELECT user_id FROM refresh_tokens WHERE token_hash=$1 AND revoked_at IS NULL AND expires_at>now()", old).Scan(&user)
		if err != nil {
			respond(w, err, nil)
			return
		}
	}
	var current string
	err = tx.QueryRow(ctx, "SELECT password_hash FROM users WHERE id=$1 FOR UPDATE", user).Scan(&current)
	if err != nil {
		respond(w, err, nil)
		return
	}
	if old == "" && current != expectedHash {
		fail(w, 401)
		return
	}
	if old != "" {
		// Only one concurrent refresh can consume this row.
		err = tx.QueryRow(ctx, `UPDATE refresh_tokens SET revoked_at=now()
 WHERE token_hash=$1 AND revoked_at IS NULL AND expires_at>now() RETURNING user_id`, old).Scan(&user)
		if err != nil {
			respond(w, err, nil)
			return
		}
	}
	raw := make([]byte, 32)
	rand.Read(raw)
	token := hex.EncodeToString(raw)
	now := time.Now()
	var sid int64
	err = tx.QueryRow(ctx, `INSERT INTO refresh_tokens(user_id,token_hash,expires_at)
 VALUES ($1,$2,$3) RETURNING id`, user, digest(token), now.Add(refreshTTL)).Scan(&sid)
	if err != nil {
		fail(w, 500)
		return
	}
	access, err := s.sign(user, sid, now)
	if err != nil || tx.Commit(ctx) != nil {
		fail(w, 500)
		return
	}
	setRefresh(w, token)
	respond(w, nil, map[string]any{"access_token": access, "expires_in": int(accessTTL.Seconds()), "token_type": "Bearer"})
}

func (s sessions) logout(w http.ResponseWriter, r *http.Request) {
	if c, err := r.Cookie(cookieName); err == nil {
		_, err = s.db.Exec(r.Context(), "UPDATE refresh_tokens SET revoked_at=now() WHERE token_hash=$1 AND revoked_at IS NULL", digest(c.Value))
		if err != nil {
			fail(w, 500)
			return
		}
	}
	setRefresh(w, "")
	w.WriteHeader(204)
}

func (s sessions) authenticate(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		raw, ok := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer ")
		if !ok {
			fail(w, 401)
			return
		}
		var claims accessClaims
		_, err := jwt.ParseWithClaims(raw, &claims, func(*jwt.Token) (any, error) { return s.key, nil },
			jwt.WithValidMethods([]string{"HS256"}), jwt.WithExpirationRequired())
		id, parseErr := strconv.ParseInt(claims.Subject, 10, 64)
		if err != nil || parseErr != nil || id <= 0 || claims.Session <= 0 {
			fail(w, 401)
			return
		}
		p := profile{ID: id}
		err = s.db.QueryRow(r.Context(), `SELECT u.email,u.role,coalesce(u.full_name,''),coalesce(u.phone,''),u.notify_enabled,u.hide_qr,u.hide_history
 FROM users u JOIN refresh_tokens t ON t.user_id=u.id
 WHERE u.id=$1 AND t.id=$2 AND t.revoked_at IS NULL AND t.expires_at>now()`, id, claims.Session).Scan(&p.Email, &p.Role, &p.Name, &p.Phone, &p.Notify, &p.HideQR, &p.HideHistory)
		if err != nil {
			respond(w, err, nil)
			return
		}
		next.ServeHTTP(w, r.WithContext(context.WithValue(r.Context(), identity{}, p)))
	})
}
