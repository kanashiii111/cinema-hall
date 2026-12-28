package main

import (
	"context"
	"net/http/httptest"
	"strings"
	"testing"

	"golang.org/x/crypto/bcrypt"
)

func TestRegister(t *testing.T) {
	const valid = `{"email":" Viewer@Example.org ","password":"test-pass","consent_pd":true}`
	calls := 0
	handler := registerHandler(func(_ context.Context, email, hash string) error {
		calls++
		if email != "viewer@example.org" || bcrypt.CompareHashAndPassword([]byte(hash), []byte("test-pass")) != nil {
			t.Fatal("wrong email or password hash")
		}
		if calls > 1 {
			return errEmailTaken
		}
		return nil
	})
	router := routes(nil)
	mountV1(router, handler, sessions{}, catalog{})
	for _, path := range []string{"/api/auth/register", "/api/v2/auth/register"} {
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, httptest.NewRequest("POST", path, nil))
		if rec.Code != 404 {
			t.Errorf("%s: got %d, want 404", path, rec.Code)
		}
	}
	for _, tc := range []struct {
		body   string
		status int
	}{
		{valid, 201}, {valid, 409},
		{strings.Replace(valid, "true", "false", 1), 422},
		{strings.Replace(valid, "test-pass", "short", 1), 422},
		{strings.Replace(valid, "test-pass", strings.Repeat("я", 37), 1), 422},
		{strings.Replace(valid, "@", "", 1), 422},
		{strings.Replace(valid, "}", `,"role":"admin"}`, 1), 400},
		{valid + "{}", 400},
	} {
		req := httptest.NewRequest("POST", "/api/v1/auth/register", strings.NewReader(tc.body))
		req.Header.Set("Content-Type", "application/json")
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, req)
		if rec.Code != tc.status || (tc.status >= 400 && !strings.Contains(rec.Body.String(), `"error"`)) {
			t.Errorf("got %d, want %d", rec.Code, tc.status)
		}
	}
	if calls != 2 {
		t.Fatalf("unexpected database calls: %d", calls)
	}
}
