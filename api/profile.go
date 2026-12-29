package main

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"mime"
	"net/http"
	"regexp"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
	"go.uber.org/zap"
	"golang.org/x/crypto/bcrypt"
)

type identity struct{}
type profile struct {
	ID          int64  `json:"id"`
	Email       string `json:"email"`
	Role        string `json:"role"`
	Name        string `json:"full_name"`
	Phone       string `json:"phone"`
	HideQR      bool   `json:"hide_qr"`
	HideHistory bool   `json:"hide_history"`
	Notify      bool   `json:"notify_enabled"`
}

func current(r *http.Request) profile           { return r.Context().Value(identity{}).(profile) }
func me(w http.ResponseWriter, r *http.Request) { respond(w, nil, current(r)) }

func requireRole(role string) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if current(r).Role != role {
				fail(w, 403)
				return
			}
			next.ServeHTTP(w, r)
		})
	}
}

func fail(w http.ResponseWriter, status int) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(map[string]string{"error": http.StatusText(status)})
}

func readBody(w http.ResponseWriter, r *http.Request, dst any) bool {
	media, _, err := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if err != nil || media != "application/json" {
		fail(w, 415)
		return false
	}
	d := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096))
	d.DisallowUnknownFields()
	if d.Decode(dst) != nil || d.Decode(new(any)) != io.EOF {
		fail(w, 400)
		return false
	}
	return true
}

var phonePattern = regexp.MustCompile(`^\+?[0-9]{7,15}$`)

func (s sessions) updateProfile(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Name        *string `json:"full_name"`
		Phone       *string `json:"phone"`
		HideQR      *bool   `json:"hide_qr"`
		HideHistory *bool   `json:"hide_history"`
		Notify      *bool   `json:"notify_enabled"`
	}
	if !readBody(w, r, &in) {
		return
	}
	if in.Name == nil && in.Phone == nil && in.Notify == nil && in.HideQR == nil && in.HideHistory == nil {
		fail(w, 422)
		return
	}
	if in.Name != nil {
		*in.Name = strings.TrimSpace(*in.Name)
		if utf8.RuneCountInString(*in.Name) > 150 || strings.IndexFunc(*in.Name, unicode.IsControl) >= 0 {
			fail(w, 422)
			return
		}
	}
	if in.Phone != nil && *in.Phone != "" && !phonePattern.MatchString(*in.Phone) {
		fail(w, 422)
		return
	}
	p := current(r)
	err := s.db.QueryRow(r.Context(), `UPDATE users SET
 full_name=nullif(coalesce($2::text,full_name),''),
 phone=nullif(coalesce($3::text,phone),''),
 notify_enabled=coalesce($4,notify_enabled), hide_qr=coalesce($5,hide_qr), hide_history=coalesce($6,hide_history)
 WHERE id=$1 RETURNING coalesce(full_name,''),coalesce(phone,''),notify_enabled,hide_qr,hide_history`, p.ID, in.Name, in.Phone, in.Notify, in.HideQR, in.HideHistory).Scan(&p.Name, &p.Phone, &p.Notify, &p.HideQR, &p.HideHistory)
	respond(w, err, p)
}

func validPassword(p string) bool {
	return utf8.RuneCountInString(p) >= 8 && len(p) <= 72 && strings.TrimSpace(p) != ""
}

func (s sessions) changePassword(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Old string `json:"current_password"`
		New string `json:"new_password"`
	}
	if !readBody(w, r, &in) {
		return
	}
	if !validPassword(in.New) || in.New == in.Old || len(in.Old) > 72 {
		fail(w, 422)
		return
	}
	select {
	case s.slots <- struct{}{}:
		defer func() { <-s.slots }()
	default:
		fail(w, 429)
		return
	}
	ctx := r.Context()
	id := current(r).ID
	var hash string
	if err := s.db.QueryRow(ctx, "SELECT password_hash FROM users WHERE id=$1", id).Scan(&hash); err != nil {
		respond(w, err, nil)
		return
	}
	if bcrypt.CompareHashAndPassword([]byte(hash), []byte(in.Old)) != nil {
		fail(w, 403)
		return
	}
	next, err := bcrypt.GenerateFromPassword([]byte(in.New), bcrypt.DefaultCost)
	if err != nil {
		fail(w, 500)
		return
	}
	err = pgx.BeginFunc(ctx, s.db, func(tx pgx.Tx) error {
		result, err := tx.Exec(ctx, "UPDATE users SET password_hash=$1 WHERE id=$2 AND password_hash=$3", string(next), id, hash)
		if err != nil {
			return err
		}
		if result.RowsAffected() != 1 {
			return pgx.ErrNoRows
		}
		_, err = tx.Exec(ctx, "UPDATE refresh_tokens SET revoked_at=now() WHERE user_id=$1 AND revoked_at IS NULL", id)
		return err
	})
	if errors.Is(err, pgx.ErrNoRows) {
		fail(w, 409)
		return
	}
	if err != nil {
		fail(w, 500)
		return
	}
	setRefresh(w, "")
	w.WriteHeader(204)
}

func (s sessions) cleanup(ctx context.Context, logger *zap.Logger) {
	ticker := time.NewTicker(time.Hour)
	defer ticker.Stop()
	for {
		if _, err := s.db.Exec(ctx, "DELETE FROM seat_holds WHERE expires_at<=now()"); err != nil && ctx.Err() == nil {
			logger.Warn("hold cleanup", zap.Error(err))
		}
		if _, err := s.db.Exec(ctx, "DELETE FROM refresh_tokens WHERE expires_at<=now() OR revoked_at IS NOT NULL"); err != nil && ctx.Err() == nil {
			logger.Warn("session cleanup", zap.Error(err))
		}
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
	}
}
