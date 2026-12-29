-- Fixture for an empty development database. Never run during migrations.
BEGIN;
INSERT INTO cinemas(name,city,address) VALUES ('Маяк','Киров','ул. Ленина, 10') RETURNING id AS cinema_id \gset
INSERT INTO halls(cinema_id,name) VALUES (:cinema_id,'Зал 1') RETURNING id AS hall_id \gset
INSERT INTO seats(hall_id,row_no,seat_no,seat_type)
SELECT :hall_id,r,n,CASE WHEN r=4 THEN 'vip' ELSE 'standard' END
FROM generate_series(1,4) r CROSS JOIN generate_series(1,8) n;
INSERT INTO genres(name) VALUES ('Фантастика') RETURNING id AS genre_id \gset
INSERT INTO movies(title,description,rating,age_limit,duration_min,is_published)
VALUES ('Орбита тишины','Радистка с орбитальной станции получает сообщение из будущего.',8.2,12,108,true)
RETURNING id AS movie_id \gset
INSERT INTO movie_genres VALUES (:movie_id,:genre_id);
INSERT INTO screenings(movie_id,hall_id,starts_at,ends_at,status,base_price)
VALUES (:movie_id,:hall_id,now()+interval '1 day',now()+interval '26 hours','scheduled',350.50),
       (:movie_id,:hall_id,now()+interval '2 days',now()+interval '50 hours','scheduled',420),
       (:movie_id,:hall_id,now()+interval '3 days',now()+interval '74 hours','cancelled',999);
INSERT INTO movies(title,description,rating,age_limit,duration_min,is_published)
VALUES ('Черновик','Не опубликовано',6,6,90,false);
COMMIT;
