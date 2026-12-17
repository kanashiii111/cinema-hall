INSERT INTO cinemas (name,city,address) VALUES ('Cinema','City','Street');
INSERT INTO halls (cinema_id,name) VALUES (1,'A'),(1,'B');
INSERT INTO seats (hall_id,row_no,seat_no,seat_type)
VALUES (1,1,1,'standard'),(1,1,2,'vip'),(1,1,3,'standard'),(2,1,1,'standard');
INSERT INTO users (email,password_hash,role,notify_enabled,consent_pd_at,created_at)
VALUES ('viewer@example.org','test','viewer',false,now(),now()),
       ('admin@example.org','test','admin',false,now(),now());
INSERT INTO movies (title,description,rating,age_limit,duration_min,is_published)
VALUES ('Movie','Description',8.5,12,90,true);
INSERT INTO screenings (movie_id,hall_id,starts_at,ends_at,status)
VALUES (1,1,'2030-01-01 10:00Z','2030-01-01 11:30Z','scheduled');
INSERT INTO orders (user_id,screening_id,status,qr_token,created_at)
VALUES (1,1,'confirmed','first',now());
INSERT INTO tickets (order_id,screening_id,seat_id,status,issued_at)
VALUES (1,1,1,'valid',now());
