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
	"github.com/redis/go-redis/v9"
	"go.uber.org/zap"
)

func routes(check func(context.Context) error) chi.Router {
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
	return router
}

func mountV1(router chi.Router, register http.HandlerFunc, auth sessions, films catalog) {
	router.Route("/api/v1", func(v1 chi.Router) {
		v1.Get("/movies", films.movies)
		v1.Get("/movies/{id}", films.movies)
		v1.Get("/screenings", films.schedule)
		v1.Get("/screenings/{id}", films.schedule)
		v1.Post("/auth/register", register)
		v1.Post("/auth/login", auth.login)
		v1.Post("/auth/refresh", auth.refresh)
		v1.Post("/auth/logout", auth.logout)
		v1.Group(func(private chi.Router) {
			private.Use(auth.authenticate)
			private.Get("/auth/me", me)
			private.Patch("/auth/me", auth.updateProfile)
			private.Post("/auth/password", auth.changePassword)
			private.With(requireRole("viewer")).Post("/tickets/{id}/exchanges", films.exchange)
			private.Get("/orders", films.orders)
			private.With(requireRole("viewer")).Post("/tickets/{id}/cancellations", films.requestReturn)
			private.With(requireRole("viewer")).Post("/holds", films.hold)
			private.With(requireRole("viewer")).Delete("/holds", films.release)
			private.With(requireRole("viewer")).Get("/holds/{id}", films.myHold)
			private.With(requireRole("viewer")).Post("/orders", films.confirm)
			private.Route("/admin", func(admin chi.Router) {
				admin.Use(requireRole("admin"))
				admin.Get("/me", me)
				admin.Get("/analytics", films.analytics)
				admin.Get("/users", films.users)
				admin.Get("/audit", films.audit)
				admin.Get("/cancellations", films.pending)
				admin.Post("/cancellations/{id}/decision", films.decideReturn)
				admin.Post("/orders/check-in", films.checkIn)
				admin.Get("/schedule", films.editor)
				admin.Post("/cinemas", films.write("cinema", saveCinema))
				admin.Put("/cinemas/{id}", films.write("cinema", saveCinema))
				admin.Post("/halls", films.write("hall", saveHall))
				admin.Put("/halls/{id}", films.write("hall", saveHall))
				admin.Post("/screenings", films.write("screening", saveShow))
				admin.Put("/screenings/{id}", films.write("screening", saveShow))
				admin.Delete("/screenings/{id}", films.write("screening", saveShow))
				admin.Get("/movies", films.adminList)
				admin.Post("/movies", films.save)
				admin.Put("/movies/{id}", films.save)
				admin.Post("/movies/{id}/poster", films.upload)
			})
		})
	})
}

func main() {
	logger := zap.NewExample()
	address := os.Getenv("HTTP_ADDRESS")
	if address == "" {
		address = ":8080"
	}

	if len(os.Args) > 1 {
		if err := adminCommand(os.Args[1:]); err != nil {
			logger.Fatal("admin", zap.Error(err))
		}
		return
	}
	cache := redis.NewClient(&redis.Options{Addr: os.Getenv("REDIS_ADDRESS")})
	films, closeAll, check, err := connect(context.Background(), cache)
	if err != nil {
		logger.Fatal("configuration error", zap.Error(err))
	}
	defer closeAll()
	router := routes(check)
	auth := sessions{films.db, signingKey(), make(chan struct{}, 4)}
	router.Group(func(api chi.Router) {
		api.Use(rateLimit(cache))
		mountV1(api, registerHandler(viewerStore{films.db}.create), auth, films)
	})
	server := &http.Server{
		Addr:              address,
		Handler:           router,
		ReadHeaderTimeout: 5 * time.Second,
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	go auth.cleanup(ctx, logger)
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
