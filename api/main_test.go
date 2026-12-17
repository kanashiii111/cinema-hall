package main

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestHealth(t *testing.T) {
	response := httptest.NewRecorder()
	request := httptest.NewRequest(http.MethodGet, "/api/health", nil)
	routes(nil).ServeHTTP(response, request)

	if response.Code != http.StatusOK {
		t.Fatalf("status = %d, want %d", response.Code, http.StatusOK)
	}
	if response.Header().Get("Content-Type") != "application/json" {
		t.Fatal("health response must be JSON")
	}

	var health struct{ Status string }
	if err := json.Unmarshal(response.Body.Bytes(), &health); err != nil {
		t.Fatal(err)
	}
	if health.Status != "ok" {
		t.Fatalf("health = %q, want ok", health.Status)
	}
}

func TestReadiness(t *testing.T) {
	for _, tc := range []struct {
		err    error
		status int
	}{{nil, 204}, {errors.New("internal details"), 503}} {
		response := httptest.NewRecorder()
		routes(func(context.Context) error { return tc.err }).ServeHTTP(response, httptest.NewRequest("GET", "/api/ready", nil))
		if response.Code != tc.status || strings.Contains(response.Body.String(), "internal details") {
			t.Fatalf("unexpected response: %v", response)
		}
	}
}
