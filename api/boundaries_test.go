package main

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/go-chi/chi/v5"
)

func TestAdmissionWindow(t *testing.T) {
	start := time.Date(2026, 12, 31, 23, 55, 0, 0, time.FixedZone("Kirov", 3*3600))
	end := start.Add(105 * time.Minute)
	open := start.Add(-30 * time.Minute)
	for _, tc := range []struct {
		name      string
		scheduled bool
		now       time.Time
		allowed   bool
	}{
		{"before opening", true, open.Add(-time.Nanosecond), false},
		{"exact opening", true, open.UTC(), true},
		{"start", true, start, true},
		{"cancelled", false, start, false},
		{"last instant", true, end.Add(-time.Nanosecond), true},
		{"end", true, end, false},
		{"expired", true, end.Add(time.Minute), false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			if (admissionError(tc.scheduled, tc.now, start, end) == "") != tc.allowed {
				t.Fatal("unexpected admission decision")
			}
		})
	}
}

func TestReservationInputs(t *testing.T) {
	for _, tc := range []struct {
		s  selection
		ok bool
	}{
		{selection{1, []int64{5, 1}}, true}, {selection{0, []int64{1}}, false},
		{selection{1, nil}, false}, {selection{1, []int64{0}}, false}, {selection{1, []int64{2, 3, 2}}, false},
	} {
		if validSelection(tc.s) != tc.ok {
			t.Errorf("selection %+v", tc.s)
		}
	}
	for _, tc := range []struct {
		p  checkout
		ok bool
	}{
		{checkout{1, strings.Repeat("a", 64)}, true}, {checkout{0, "key"}, false}, {checkout{1, ""}, false},
		{checkout{1, "a\x00b"}, false}, {checkout{1, strings.Repeat("a", 65)}, false},
	} {
		if tc.p.valid() != tc.ok {
			t.Errorf("checkout %+v", tc.p)
		}
	}
}

func TestRoleMatrix(t *testing.T) {
	for _, role := range []string{"viewer", "admin", ""} {
		for _, required := range []string{"viewer", "admin"} {
			h := requireRole(required)(http.HandlerFunc(me))
			req := httptest.NewRequest("GET", "/", nil)
			req = req.WithContext(context.WithValue(req.Context(), identity{}, profile{ID: 1, Role: role}))
			rec := httptest.NewRecorder()
			h.ServeHTTP(rec, req)
			want := 403
			if role == required {
				want = 200
			}
			if rec.Code != want || !json.Valid(rec.Body.Bytes()) || rec.Header().Get("Cache-Control") != "no-store" {
				t.Errorf("%q to %q: %d", role, required, rec.Code)
			}
		}
	}
}

// Each case must fail validation before the handler attempts to access a database.
func TestInvalidRequests(t *testing.T) {
	c, s := catalog{}, sessions{}
	for _, tc := range []struct {
		name       string
		handler    http.HandlerFunc
		path, body string
		status     int
	}{
		{"empty seats", c.hold, "/", `{"screening_id":1,"seat_ids":[]}`, 422},
		{"duplicate seats", c.hold, "/", `{"screening_id":1,"seat_ids":[2,2]}`, 422},
		{"missing checkout", c.confirm, "/", `{"screening_id":1}`, 422},
		{"release without show", c.release, "/", `{"checkout_id":"x"}`, 422},
		{"invalid hold", c.myHold, "/0", "", 400},
		{"empty QR", c.checkIn, "/", `{"qr_token":""}`, 422},
		{"missing revision", c.exchange, "/1", `{"target_screening_id":2,"target_seat_id":3}`, 422},
		{"bad ticket", c.exchange, "/0", `{"target_screening_id":2,"target_seat_id":3,"target_revision":"1"}`, 422},
		{"bad decision", c.decideReturn, "/1", `{"decision":"maybe"}`, 422},
		{"long reason", c.requestReturn, "/1", `{"reason":"` + strings.Repeat("я", 501) + `"}`, 422},
		{"invalid return", c.requestReturn, "/0", `{}`, 400},
		{"invalid date", c.movies, "/?date=2025-02-29", "", 400},
		{"invalid cinema", c.movies, "/?cinema=-2", "", 400},
		{"invalid movie", c.movies, "/bad", "", 404},
		{"invalid show", c.schedule, "/-1", "", 404},
		{"future range reversed", c.analytics, "/?from=2030-01-01&to=2029-01-01", "", 422},
		{"367 days", c.analytics, "/?from=2024-01-01&to=2025-01-01", "", 422},
		{"invalid role", c.users, "/?role=editor", "", 422},
		{"invalid cursor", c.users, "/?before=0", "", 422},
		{"invalid audit date", c.audit, "/?to=2026-02-30", "", 422},
		{"invalid audit range", c.audit, "/?from=2025-01-02&to=2025-01-01", "", 422},
		{"empty profile", s.updateProfile, "/", `{}`, 422},
		{"invalid phone", s.updateProfile, "/", `{"phone":"1234"}`, 422},
		{"long name", s.updateProfile, "/", `{"full_name":"` + strings.Repeat("я", 151) + `"}`, 422},
		{"same password", s.changePassword, "/", `{"current_password":"12345678","new_password":"12345678"}`, 422},
		{"empty login", s.login, "/", `{}`, 401},
		{"unknown property", s.login, "/", `{"extra":1}`, 400},
		{"trailing json", c.hold, "/", `{}{}`, 400},
		{"too large", c.hold, "/", strings.Repeat(" ", 4097) + "{}", 400},
	} {
		t.Run(tc.name, func(t *testing.T) {
			router := chi.NewRouter()
			router.HandleFunc("/", tc.handler)
			router.HandleFunc("/{id}", tc.handler)
			req := httptest.NewRequest("POST", tc.path, strings.NewReader(tc.body))
			req.Header.Set("Content-Type", "application/json")
			req.Header.Set("Idempotency-Key", "77777777-7777-4777-8777-777777777777")
			rec := httptest.NewRecorder()
			router.ServeHTTP(rec, req)
			if rec.Code != tc.status || !json.Valid(rec.Body.Bytes()) {
				t.Fatalf("got %d %s, expected %d", rec.Code, rec.Body, tc.status)
			}
		})
	}
}
