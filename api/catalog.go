package main

import (
	"bytes"
	"encoding/json"
	"github.com/minio/minio-go/v7"
	"io"
	"net/http"
	"time"
)

const moviesSQL = `select m.*,coalesce(array_agg(g.name order by g.name) filter(where g.id is not null),'{}') genres
 from movies m left join movie_genres mg on mg.movie_id=m.id left join genres g on g.id=mg.genre_id `

func catalog(q *request) (any, error) {
	const key = "catalog:v1"
	if b, e := q.cache.Get(q, key).Bytes(); e == nil {
		return json.RawMessage(b), nil
	}
	items, e := q.list(moviesSQL + "where is_published group by m.id order by m.id")
	if e == nil {
		if b, err := json.Marshal(items); err == nil {
			q.cache.Set(q, key, b, 30*time.Second)
		}
	}
	return items, e
}
func upload(q *request) (any, error) {
	f, _, e := q.r.FormFile("poster")
	if e != nil {
		return nil, invalid("Выберите изображение до 5 МБ")
	}
	defer f.Close()
	b, e := io.ReadAll(f)
	if e != nil || len(b) > 5<<20 {
		return nil, invalid("Размер до 5 МБ")
	}
	mime := http.DetectContentType(b)
	ext := map[string]string{"image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp"}[mime]
	if ext == "" {
		return nil, invalid("Нужен JPEG, PNG или WebP")
	}
	key := "posters/" + random() + ext
	_, e = q.storage.PutObject(q, "media", key, bytes.NewReader(b), int64(len(b)), minio.PutObjectOptions{ContentType: mime})
	return key, e
}
