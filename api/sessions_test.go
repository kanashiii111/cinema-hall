package main

import (
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

func TestSessionGuards(t *testing.T) {
	s := sessions{key: make([]byte, 32)}
	expired, err := s.sign(1, 1, time.Now().Add(-16*time.Minute))
	if err != nil {
		t.Fatal(err)
	}
	router := routes(nil)
	mountV1(router, registerHandler(nil), s, catalog{})
	for _, tc := range []struct {
		method, path, auth string
		code               int
	}{
		{"GET", "me", "", 401},
		{"GET", "me", "Bearer " + expired, 401},
		{"GET", "me", "Bearer invalid", 401},
		{"POST", "refresh", "", 401},
		{"POST", "login", "", 415},
		{"POST", "logout", "", 204},
	} {
		req := httptest.NewRequest(tc.method, "/api/v1/auth/"+tc.path, nil)
		req.Header.Set("Authorization", tc.auth)
		w := httptest.NewRecorder()
		router.ServeHTTP(w, req)
		if w.Code != tc.code {
			t.Errorf("%s: got %d, want %d", tc.path, w.Code, tc.code)
		}
	}
}

func TestRefreshCookie(t *testing.T) {
	for _, value := range []string{"token", ""} {
		w := httptest.NewRecorder()
		setRefresh(w, value)
		c := w.Result().Cookies()[0]
		if !c.HttpOnly || !c.Secure || c.SameSite != http.SameSiteStrictMode || c.Path != "/api/v1/auth" || (c.MaxAge < 0) != (value == "") {
			t.Fatal("incorrect refresh cookie")
		}
	}
}
