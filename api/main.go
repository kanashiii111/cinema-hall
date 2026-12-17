package main

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/prometheus/client_golang/prometheus/promhttp"
	"go.uber.org/zap"
)

func routes(check func(context.Context) error, apps ...*app) http.Handler {
	router := chi.NewRouter()
	router.Handle("/metrics", promhttp.Handler())
	router.Get("/api/ready", func(w http.ResponseWriter, r *http.Request) {
		if check(r.Context()) != nil {
			http.Error(w, "unavailable", 503)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	})
	router.Get("/api/health", func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(struct {
			Status string `json:"status"`
		}{Status: "ok"})
	})
	if len(apps) > 0 {
		apps[0].register(router)
	}
	return router
}

func main() {
	logger := zap.NewExample()
	address := os.Getenv("HTTP_ADDRESS")
	if address == "" {
		address = ":8080"
	}

	a := newApp()
	closeAll, check, err := a.connect(context.Background())
	if err != nil {
		logger.Fatal("configuration error", zap.Error(err))
	}
	defer closeAll()
	server := &http.Server{
		Addr:              address,
		Handler:           routes(check, a),
		ReadHeaderTimeout: 5 * time.Second,
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	failed := make(chan error, 1)

	go func() {
		logger.Info("API listening", zap.String("address", address))
		failed <- server.ListenAndServe()
	}()

	select {
	case err := <-failed:
		if !errors.Is(err, http.ErrServerClosed) {
			logger.Error("API failed", zap.Error(err))
			os.Exit(1)
		}
	case <-ctx.Done():
		shutdown, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		if err := server.Shutdown(shutdown); err != nil {
			logger.Error("API shutdown failed", zap.Error(err))
			os.Exit(1)
		}
	}
}
