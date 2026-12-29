package main

import "testing"

func TestValidateMovie(t *testing.T) {
	m := movieInput{Title: "  Маяк  ", Description: "Описание", Genres: []string{"Драма", " драма "}, Age: 12, Duration: 90, Rating: 8.3}
	if !m.normalize() || m.Title != "Маяк" || len(m.Genres) != 1 {
		t.Fatal("normalization failed")
	}
	badURL := "javascript:alert(1)"
	for _, change := range []func(*movieInput){
		func(x *movieInput) { x.Title = " " },
		func(x *movieInput) { x.Trailer = &badURL },
		func(x *movieInput) { x.Age = 7 },
		func(x *movieInput) { x.Rating = 10.1 },
		func(x *movieInput) { x.Rating = 8.45 },
		func(x *movieInput) { x.Duration = 0 },
		func(x *movieInput) { x.Genres = nil },
	} {
		bad := m
		change(&bad)
		if bad.normalize() {
			t.Errorf("invalid input accepted: %+v", bad)
		}
	}
}
