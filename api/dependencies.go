package main

import (
	"context"
	"errors"
	"os"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/minio/minio-go/v7"
	"github.com/minio/minio-go/v7/pkg/credentials"
	"github.com/redis/go-redis/v9"
)

func (a *app) connect(ctx context.Context) (func(), func(context.Context) error, error) {
	db, err := pgxpool.New(ctx, "")
	if err != nil {
		return nil, nil, err
	}
	storage, err := minio.New(os.Getenv("MINIO_ENDPOINT"), &minio.Options{
		Creds: credentials.NewStaticV4(os.Getenv("MINIO_ACCESS_KEY"), os.Getenv("MINIO_SECRET_KEY"), ""),
	})
	if err != nil {
		db.Close()
		return nil, nil, err
	}
	cache := redis.NewClient(&redis.Options{Addr: os.Getenv("REDIS_ADDRESS")})
	a.db, a.cache, a.storage = db, cache, storage
	closeAll := func() { db.Close(); _ = cache.Close() }
	check := func(parent context.Context) error {
		ctx, cancel := context.WithTimeout(parent, 3*time.Second)
		defer cancel()
		if err := db.Ping(ctx); err != nil {
			return err
		}
		if err := cache.Ping(ctx).Err(); err != nil {
			return err
		}
		ok, err := storage.BucketExists(ctx, "media")
		if err != nil {
			return err
		}
		if !ok {
			return errors.New("missing media bucket")
		}
		return nil
	}
	return closeAll, check, nil
}
