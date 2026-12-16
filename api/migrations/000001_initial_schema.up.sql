BEGIN;

CREATE TABLE cinemas (
  id BIGINT GENERATED ALWAYS AS IDENTITY,
  name VARCHAR(120) NOT NULL,
  city VARCHAR(80) NOT NULL,
  address VARCHAR(255) NOT NULL,
  PRIMARY KEY (id)
);

CREATE TABLE users (
  id BIGINT GENERATED ALWAYS AS IDENTITY,
  email VARCHAR(255) NOT NULL UNIQUE,
  password_hash VARCHAR(255) NOT NULL,
  role VARCHAR(16) NOT NULL,
  full_name VARCHAR(150),
  phone VARCHAR(20),
  notify_enabled BOOLEAN NOT NULL,
  consent_pd_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (id)
);

CREATE TABLE refresh_tokens (
  id BIGINT GENERATED ALWAYS AS IDENTITY,
  user_id BIGINT NOT NULL REFERENCES users(id),
  token_hash VARCHAR(64) NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  PRIMARY KEY (id)
);

CREATE TABLE halls (
  id BIGINT GENERATED ALWAYS AS IDENTITY,
  cinema_id BIGINT NOT NULL REFERENCES cinemas(id),
  name VARCHAR(60) NOT NULL,
  PRIMARY KEY (id)
);

CREATE TABLE seats (
  id BIGINT GENERATED ALWAYS AS IDENTITY,
  hall_id BIGINT NOT NULL REFERENCES halls(id),
  row_no SMALLINT NOT NULL,
  seat_no SMALLINT NOT NULL,
  seat_type VARCHAR(16) NOT NULL,
  PRIMARY KEY (id),
  UNIQUE (hall_id, row_no, seat_no)
);

CREATE TABLE genres (
  id BIGINT GENERATED ALWAYS AS IDENTITY,
  name VARCHAR(60) NOT NULL UNIQUE,
  PRIMARY KEY (id)
);

CREATE TABLE movies (
  id BIGINT GENERATED ALWAYS AS IDENTITY,
  title VARCHAR(200) NOT NULL,
  description TEXT NOT NULL,
  trailer_url VARCHAR(255),
  poster_key VARCHAR(255),
  rating NUMERIC(3,1) NOT NULL,
  age_limit SMALLINT NOT NULL,
  duration_min SMALLINT NOT NULL,
  is_published BOOLEAN NOT NULL,
  PRIMARY KEY (id)
);

CREATE TABLE movie_genres (
  movie_id BIGINT REFERENCES movies(id),
  genre_id BIGINT REFERENCES genres(id),
  PRIMARY KEY (movie_id, genre_id)
);

CREATE TABLE screenings (
  id BIGINT GENERATED ALWAYS AS IDENTITY,
  movie_id BIGINT NOT NULL REFERENCES movies(id),
  hall_id BIGINT NOT NULL REFERENCES halls(id),
  starts_at TIMESTAMPTZ NOT NULL,
  ends_at TIMESTAMPTZ NOT NULL,
  status VARCHAR(16) NOT NULL,
  PRIMARY KEY (id)
);

CREATE TABLE orders (
  id BIGINT GENERATED ALWAYS AS IDENTITY,
  user_id BIGINT NOT NULL REFERENCES users(id),
  screening_id BIGINT NOT NULL REFERENCES screenings(id),
  status VARCHAR(16) NOT NULL CHECK (status IN ('confirmed', 'cancelled', 'exchanged')),
  qr_token VARCHAR(64) NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (id),
  UNIQUE (id, screening_id)
);

CREATE TABLE order_status_changes (
  id BIGINT GENERATED ALWAYS AS IDENTITY,
  order_id BIGINT NOT NULL REFERENCES orders(id),
  from_status VARCHAR(16),
  to_status VARCHAR(16) NOT NULL,
  changed_at TIMESTAMPTZ NOT NULL,
  changed_by BIGINT REFERENCES users(id),
  reason TEXT,
  PRIMARY KEY (id)
);

CREATE TABLE tickets (
  id BIGINT GENERATED ALWAYS AS IDENTITY,
  order_id BIGINT NOT NULL,
  screening_id BIGINT NOT NULL REFERENCES screenings(id),
  seat_id BIGINT NOT NULL REFERENCES seats(id),
  status VARCHAR(16) NOT NULL CHECK (status IN ('valid', 'used', 'cancelled', 'exchanged')),
  issued_at TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (id),
  FOREIGN KEY (order_id, screening_id) REFERENCES orders(id, screening_id)
);

CREATE TABLE ticket_status_changes (
  id BIGINT GENERATED ALWAYS AS IDENTITY,
  ticket_id BIGINT NOT NULL REFERENCES tickets(id),
  from_status VARCHAR(16),
  to_status VARCHAR(16) NOT NULL,
  changed_at TIMESTAMPTZ NOT NULL,
  changed_by BIGINT REFERENCES users(id),
  reason TEXT,
  PRIMARY KEY (id)
);

CREATE TABLE ticket_cancellations (
  id BIGINT GENERATED ALWAYS AS IDENTITY,
  ticket_id BIGINT NOT NULL REFERENCES tickets(id),
  processed_by BIGINT REFERENCES users(id),
  status VARCHAR(16) NOT NULL,
  reason TEXT,
  decision_comment TEXT,
  created_at TIMESTAMPTZ NOT NULL,
  decided_at TIMESTAMPTZ,
  PRIMARY KEY (id)
);

CREATE TABLE audit_log (
  id BIGINT GENERATED ALWAYS AS IDENTITY,
  admin_id BIGINT NOT NULL REFERENCES users(id),
  action VARCHAR(64) NOT NULL,
  entity VARCHAR(64) NOT NULL,
  entity_id BIGINT,
  details JSONB,
  created_at TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (id)
);

CREATE TABLE ticket_exchanges (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  old_ticket_id BIGINT NOT NULL UNIQUE REFERENCES tickets(id),
  new_ticket_id BIGINT NOT NULL UNIQUE REFERENCES tickets(id),
  user_id BIGINT NOT NULL REFERENCES users(id),
  request_id UUID NOT NULL,
  created_at TIMESTAMPTZ NOT NULL,
  UNIQUE (user_id, request_id),
  CHECK (old_ticket_id <> new_ticket_id)
);

-- Заказ и обмен используют этот индекс. Выбор на схеме выполняется на клиенте.
CREATE UNIQUE INDEX ux_tickets_screening_seat_active
  ON tickets (screening_id, seat_id)
  WHERE status IN ('valid', 'used');

-- Одна открытая заявка на отмену на билет
CREATE UNIQUE INDEX ux_ticket_cancellations_pending
  ON ticket_cancellations (ticket_id)
  WHERE status = 'pending';

-- Перед записью заказа сервис проверяет, что все места относятся к залу сеанса.
-- Публикация и изменение сеансов блокируют запись зала до завершения проверки пересечений.
CREATE INDEX ix_screenings_hall_time ON screenings (hall_id, starts_at);
CREATE INDEX ix_tickets_order ON tickets (order_id);
CREATE INDEX ix_orders_user ON orders (user_id);
CREATE INDEX ix_orders_screening ON orders (screening_id);

COMMIT;
