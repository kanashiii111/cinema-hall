package main

const scheduleSQL = `select s.*,m.title,h.name hall,c.name cinema,c.city,c.address,c.id cinema_id
from screenings s join movies m on s.movie_id=m.id join halls h on s.hall_id=h.id join cinemas c on h.cinema_id=c.id `

func schedule(q *request) (any, error) {
	return q.list(scheduleSQL + "where s.status='scheduled' and s.starts_at>now() and m.is_published order by starts_at")
}
