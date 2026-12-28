package main

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"io"
	"math"
	"mime/multipart"
	"net/http"
	"net/url"
	"sort"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
	"github.com/minio/minio-go/v7"
)

type movieInput struct {
	Title        string   `json:"title"`
	Description  string   `json:"description"`
	Genres       []string `json:"genres"`
	Duration     int      `json:"duration_min"`
	Age          int      `json:"age_limit"`
	Rating       float64  `json:"rating"`
	Published    bool     `json:"is_published"`
	Revision     string   `json:"revision"`
	Trailer      *string  `json:"trailer_url"`
	RemovePoster bool     `json:"remove_poster"`
}

func validText(s string, limit int) bool {
	return s != "" && !strings.ContainsRune(s, 0) && utf8.RuneCountInString(s) <= limit
}

func (m *movieInput) normalize() bool {
	m.Title = strings.TrimSpace(m.Title)
	m.Description = strings.TrimSpace(m.Description)
	if !validText(m.Title, 200) || !validText(m.Description, 10000) || m.Duration < 1 || m.Duration > 32767 || m.Rating < 0 || m.Rating > 10 || math.Round(m.Rating*10) != m.Rating*10 {
		return false
	}
	switch m.Age {
	case 0, 6, 12, 16, 18:
	default:
		return false
	}
	if m.Trailer != nil && *m.Trailer != "" {
		u, err := url.Parse(*m.Trailer)
		if err != nil || u.Scheme != "https" || u.Hostname() == "" || u.User != nil || len(*m.Trailer) > 255 {
			return false
		}
	}
	unique := map[string]bool{}
	genres := []string{}
	for _, g := range m.Genres {
		g = strings.TrimSpace(g)
		if !validText(g, 60) || strings.Contains(g, ",") {
			return false
		}
		if !unique[strings.ToLower(g)] {
			genres = append(genres, g)
			unique[strings.ToLower(g)] = true
		}
	}
	sort.Strings(genres)
	m.Genres = genres
	return len(genres) > 0 && len(genres) <= 20
}

const posterLimit = 5 << 20
const trailerLimit = 100 << 20

// ParseMultipartForm spills large files to disk. Stream those files to MinIO.
func (s catalog) storeFile(ctx context.Context, part *multipart.FileHeader, video bool) (string, int) {
	if part.Size == 0 || part.Size > trailerLimit || (!video && part.Size > posterLimit) {
		return "", 413
	}
	file, err := part.Open()
	if err != nil {
		return "", 500
	}
	defer file.Close()
	var header [512]byte
	n, err := io.ReadFull(file, header[:])
	if err != nil && !errors.Is(err, io.ErrUnexpectedEOF) {
		return "", 400
	}
	mime := http.DetectContentType(header[:n])
	ext := map[string]string{"image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp"}[mime]
	folder := "posters/"
	if video {
		folder = "trailers/"
		ext = map[string]string{"video/mp4": ".mp4", "video/webm": ".webm"}[mime]
	}
	if ext == "" {
		return "", 415
	}
	if _, err = file.Seek(0, io.SeekStart); err != nil {
		return "", 500
	}
	key := folder + rand.Text() + ext
	_, err = s.storage.PutObject(ctx, "media", key, file, part.Size, minio.PutObjectOptions{ContentType: mime})
	if err != nil {
		return "", 503
	}
	return key, 0
}

func (s catalog) discard(key string) {
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	_ = s.storage.RemoveObject(ctx, "media", key, minio.RemoveObjectOptions{})
}

func (s catalog) save(w http.ResponseWriter, r *http.Request) {
	var id int64
	var err error
	if r.Method == http.MethodPut {
		id, err = strconv.ParseInt(chi.URLParam(r, "id"), 10, 64)
		if err != nil || id < 1 {
			fail(w, 400)
			return
		}
	}
	r.Body = http.MaxBytesReader(w, r.Body, posterLimit+trailerLimit+(1<<20))
	if err = r.ParseMultipartForm(2 << 20); err != nil {
		fail(w, 400)
		return
	}
	defer r.MultipartForm.RemoveAll()
	var m movieInput
	dec := json.NewDecoder(strings.NewReader(r.FormValue("movie")))
	dec.DisallowUnknownFields()
	if dec.Decode(&m) != nil || dec.Decode(new(any)) != io.EOF {
		fail(w, 400)
		return
	}
	if !m.normalize() || id != 0 && m.Revision == "" {
		fail(w, 422)
		return
	}
	ctx := r.Context()
	var poster *string
	if m.RemovePoster {
		empty := ""
		poster = &empty
	}
	uploaded := []string{}
	defer func() {
		for _, key := range uploaded {
			s.discard(key)
		}
	}()
	for _, field := range []string{"poster", "trailer"} {
		files := r.MultipartForm.File[field]
		if len(files) == 0 {
			continue
		}
		if len(files) > 1 {
			fail(w, 400)
			return
		}
		key, status := s.storeFile(ctx, files[0], field == "trailer")
		if status != 0 {
			fail(w, status)
			return
		}
		uploaded = append(uploaded, key)
		if field == "poster" {
			poster = &key
		} else {
			path := "/media/" + key
			m.Trailer = &path
		}
	}
	tx, err := s.db.Begin(ctx)
	if err != nil {
		fail(w, 500)
		return
	}
	defer tx.Rollback(ctx)
	args := []any{m.Title, m.Description, m.Duration, m.Age, m.Rating, m.Published, poster, m.Trailer}
	var revision string
	if id == 0 {
		err = tx.QueryRow(ctx, `INSERT INTO movies(title,description,duration_min,age_limit,rating,is_published,poster_key,trailer_url)
 VALUES($1,$2,$3,$4,$5,$6,nullif($7::text,''),nullif($8::text,'')) RETURNING id,xmin::text`, args...).Scan(&id, &revision)
	} else {
		err = tx.QueryRow(ctx, `UPDATE movies SET title=$1,description=$2,duration_min=$3,age_limit=$4,rating=$5,is_published=$6,
 poster_key=nullif(coalesce($7::text,poster_key),''),trailer_url=nullif(coalesce($8::text,trailer_url),'')
 WHERE id=$9 AND xmin::text=$10 RETURNING xmin::text`, append(args, id, m.Revision)...).Scan(&revision)
		if errors.Is(err, pgx.ErrNoRows) {
			fail(w, 409)
			return
		}
		if err == nil {
			_, err = tx.Exec(ctx, "DELETE FROM movie_genres WHERE movie_id=$1", id)
		}
		if err == nil && !m.Published {
			_, err = tx.Exec(ctx, `DELETE FROM seat_holds b USING screenings s
 WHERE b.screening_id=s.id AND s.movie_id=$1`, id)
		}
	}
	if err != nil {
		fail(w, 500)
		return
	}
	for _, g := range m.Genres {
		_, err = tx.Exec(ctx, `INSERT INTO genres(name) VALUES($1) ON CONFLICT(name) DO NOTHING`, g)
		if err == nil {
			_, err = tx.Exec(ctx, `INSERT INTO movie_genres(movie_id,genre_id) SELECT $1,id FROM genres WHERE name=$2`, id, g)
		}
		if err != nil {
			fail(w, 500)
			return
		}
	}
	if err = recordChange(r, tx, "movie", id); err != nil {
		fail(w, 500)
		return
	}
	// An interrupted commit may have succeeded. Never delete referenced objects.
	uploaded = nil
	if tx.Commit(ctx) != nil {
		fail(w, 500)
		return
	}
	respond(w, nil, map[string]any{"id": id, "revision": revision})
}
