package main

import (
	"crypto/sha256"
	"encoding/hex"
	"github.com/golang-jwt/jwt/v5"
	"github.com/jackc/pgx/v5"
	"golang.org/x/crypto/bcrypt"
	"net/http"
	"strings"
	"time"
)

type identity struct {
	UID     int64
	Session string
	jwt.RegisteredClaims
}

func hash(s string) string { v := sha256.Sum256([]byte(s)); return hex.EncodeToString(v[:]) }
func (q *request) authorize(role string) error {
	c, e := q.r.Cookie("access")
	if e != nil {
		return unauthorized
	}
	var id identity
	_, e = jwt.ParseWithClaims(c.Value, &id, func(*jwt.Token) (any, error) { return q.secret, nil }, jwt.WithValidMethods([]string{"HS256"}), jwt.WithExpirationRequired())
	if e != nil {
		return unauthorized
	}
	var actual string
	e = q.db.QueryRow(q, "select role from users u join refresh_tokens t on user_id=u.id where u.id=$1 and token_hash=$2 and revoked_at is null and expires_at>now()", id.UID, id.Session).Scan(&actual)
	if e != nil {
		return unauthorized
	}
	if role == "admin" && actual != "admin" {
		return forbidden
	}
	q.uid = id.UID
	return nil
}
func (q *request) cookie(name, value string, seconds int) {
	http.SetCookie(q.w, &http.Cookie{Name: name, Value: value, Path: "/api", MaxAge: seconds, HttpOnly: true, Secure: true, SameSite: http.SameSiteLaxMode})
}
func (q *request) issue(id int64, old string) (any, error) {
	token := random()
	session := hash(token)
	_, e := q.transaction(func(tx pgx.Tx) error {
		if old != "" {
			err := tx.QueryRow(q, "update refresh_tokens set revoked_at=now() where token_hash=$1 and revoked_at is null and expires_at>now() returning user_id", hash(old)).Scan(&id)
			if err != nil {
				return unauthorized
			}
		}
		_, err := tx.Exec(q, "insert into refresh_tokens(user_id,token_hash,expires_at) values($1,$2,now()+interval '30 days')", id, session)
		return err
	})
	if e != nil {
		return nil, e
	}
	claims := identity{id, session, jwt.RegisteredClaims{ExpiresAt: jwt.NewNumericDate(time.Now().Add(15 * time.Minute))}}
	access, e := jwt.NewWithClaims(jwt.SigningMethodHS256, claims).SignedString(q.secret)
	if e != nil {
		return nil, e
	}
	q.cookie("access", access, 900)
	q.cookie("refresh", token, 30*86400)
	q.uid = id
	return me(q)
}

type credentialsInput struct {
	Email    string `validate:"required,email,max=255"`
	Password string `validate:"required,min=8,max=72"`
	Consent  bool
}

func signup(q *request) (any, error) {
	var c credentialsInput
	if q.read(&c) != nil || !c.Consent || len(c.Password) > 72 {
		return nil, invalid("Проверьте адрес, пароль (8–72 байта) и согласие")
	}
	h, e := bcrypt.GenerateFromPassword([]byte(c.Password), bcrypt.DefaultCost)
	if e != nil {
		return nil, e
	}
	var id int64
	e = q.db.QueryRow(q, "insert into users(email,password_hash,role,notify_enabled,consent_pd_at,created_at) values($1,$2,'viewer',false,now(),now()) returning id", strings.ToLower(c.Email), string(h)).Scan(&id)
	if e != nil {
		return nil, e
	}
	return q.issue(id, "")
}
func login(q *request) (any, error) {
	var c credentialsInput
	if e := q.read(&c); e != nil {
		return nil, e
	}
	var id int64
	var h string
	e := q.db.QueryRow(q, "select id,password_hash from users where email=$1", strings.ToLower(c.Email)).Scan(&id, &h)
	if e != nil || bcrypt.CompareHashAndPassword([]byte(h), []byte(c.Password)) != nil {
		return nil, problem{401, "Неверная почта или пароль"}
	}
	return q.issue(id, "")
}
func refresh(q *request) (any, error) {
	c, e := q.r.Cookie("refresh")
	if e != nil || c.Value == "" {
		return nil, unauthorized
	}
	return q.issue(0, c.Value)
}
func logout(q *request) (any, error) {
	if c, e := q.r.Cookie("refresh"); e == nil {
		if _, e = q.db.Exec(q, "update refresh_tokens set revoked_at=now() where token_hash=$1", hash(c.Value)); e != nil {
			return nil, e
		}
	}
	q.cookie("access", "", -1)
	q.cookie("refresh", "", -1)
	return true, nil
}
func me(q *request) (any, error) {
	return q.one("select id,email,role,full_name,phone,notify_enabled from users where id=$1", q.uid)
}
func profile(q *request) (any, error) {
	var p struct {
		Email  string `validate:"email,max=255"`
		Name   string `validate:"max=150"`
		Phone  string `validate:"max=20"`
		Notify bool
	}
	if e := q.read(&p); e != nil {
		return nil, e
	}
	_, e := q.db.Exec(q, "update users set email=$1,full_name=$2,phone=$3,notify_enabled=$4 where id=$5", strings.ToLower(p.Email), p.Name, p.Phone, p.Notify, q.uid)
	if e != nil {
		return nil, e
	}
	return me(q)
}
