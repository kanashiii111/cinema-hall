package main

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"mime"
	"net/http"
	"strings"

	"github.com/go-playground/validator/v10"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"golang.org/x/crypto/bcrypt"
)

type viewerStore struct{ db *pgxpool.Pool }

var errEmailTaken = errors.New("email already registered")

func (s viewerStore) create(ctx context.Context, email, hash string) error {
	var id int64
	err := s.db.QueryRow(ctx, `INSERT INTO users
 (email,password_hash,role,notify_enabled,consent_pd_at,created_at)
 VALUES ($1,$2,'viewer',false,now(),now())
 ON CONFLICT (email) DO NOTHING RETURNING id`, email, hash).Scan(&id)
	if errors.Is(err, pgx.ErrNoRows) {
		return errEmailTaken
	}
	return err
}

type registration struct {
	Email    string `json:"email" validate:"required,max=255,email"`
	Password string `json:"password" validate:"min=8"`
	Consent  bool   `json:"consent_pd" validate:"required"`
}

func registerHandler(create func(context.Context, string, string) error) http.HandlerFunc {
	validate := validator.New()
	slots := make(chan struct{}, 4)
	return func(w http.ResponseWriter, r *http.Request) {
		media, _, err := mime.ParseMediaType(r.Header.Get("Content-Type"))
		if err != nil || media != "application/json" {
			fail(w, 415)
			return
		}
		var input registration
		d := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096))
		d.DisallowUnknownFields()
		if d.Decode(&input) != nil || d.Decode(new(any)) != io.EOF {
			fail(w, 400)
			return
		}
		input.Email = strings.ToLower(strings.TrimSpace(input.Email))
		if validate.Struct(input) != nil || len(input.Password) > 72 || strings.TrimSpace(input.Password) == "" {
			fail(w, 422)
			return
		}
		select {
		case slots <- struct{}{}:
			defer func() { <-slots }()
		default:
			fail(w, 429)
			return
		}
		hash, err := bcrypt.GenerateFromPassword([]byte(input.Password), bcrypt.DefaultCost)
		if err == nil {
			err = create(r.Context(), input.Email, string(hash))
		}
		switch {
		case errors.Is(err, errEmailTaken):
			fail(w, 409)
		case err != nil:
			fail(w, 500)
		default:
			w.WriteHeader(201)
		}
	}
}
