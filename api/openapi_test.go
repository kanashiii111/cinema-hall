package main

import (
	"encoding/json"
	"net/http"
	"os"
	"strings"
	"testing"

	"github.com/go-chi/chi/v5"
)

func TestOpenAPIRoutes(t *testing.T) {
	data, err := os.ReadFile("../web/public/openapi.json")
	if err != nil {
		t.Fatal(err)
	}
	var spec struct {
		Paths map[string]map[string]json.RawMessage
	}
	if err = json.Unmarshal(data, &spec); err != nil {
		t.Fatal(err)
	}
	router := routes(nil)
	mountV1(router, func(http.ResponseWriter, *http.Request) {}, sessions{}, catalog{})
	err = chi.Walk(router, func(method, path string, _ http.Handler, _ ...func(http.Handler) http.Handler) error {
		if !strings.HasPrefix(path, "/api/") {
			return nil
		}
		methods := spec.Paths[path]
		if _, ok := methods[strings.ToLower(method)]; !ok {
			t.Errorf("missing operation: %s %s", method, path)
		}
		delete(methods, strings.ToLower(method))
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	for path, methods := range spec.Paths {
		for method := range methods {
			t.Errorf("unknown operation: %s %s", method, path)
		}
	}
}
