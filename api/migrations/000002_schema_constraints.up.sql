BEGIN;

CREATE EXTENSION IF NOT EXISTS btree_gist;

-- A populated v1 installation must supply real historical prices before upgrading.
-- Never infer earlier ticket prices from today's screening price.
ALTER TABLE screenings ADD COLUMN IF NOT EXISTS base_price NUMERIC(10,2);
ALTER TABLE orders ADD COLUMN IF NOT EXISTS total_amount NUMERIC(10,2);
ALTER TABLE tickets ADD COLUMN IF NOT EXISTS price NUMERIC(10,2);

ALTER TABLE users ADD CONSTRAINT users_role_check CHECK (role IN ('viewer', 'admin'));

ALTER TABLE movies
  ADD CONSTRAINT movies_duration_check CHECK (duration_min > 0),
  ADD CONSTRAINT movies_rating_check CHECK (rating BETWEEN 0 AND 10),
  ADD CONSTRAINT movies_age_check CHECK (age_limit >= 0);

ALTER TABLE seats
  ADD CONSTRAINT seats_coordinates_check CHECK (row_no > 0 AND seat_no > 0),
  ADD CONSTRAINT seats_type_check CHECK (seat_type IN ('standard', 'vip')),
  ADD CONSTRAINT seats_id_hall_key UNIQUE (id, hall_id);

ALTER TABLE screenings
  ALTER COLUMN base_price SET NOT NULL,
  ADD CONSTRAINT screenings_price_check CHECK (base_price >= 0 AND base_price <> 'NaN'),
  ADD CONSTRAINT screenings_time_check CHECK (starts_at < ends_at),
  ADD CONSTRAINT screenings_status_check CHECK (status IN ('scheduled', 'cancelled')),
  ADD CONSTRAINT screenings_id_hall_key UNIQUE (id, hall_id),
  ADD CONSTRAINT screenings_no_overlap EXCLUDE USING gist
    (hall_id WITH =, tstzrange(starts_at, ends_at, '[)') WITH &&)
    WHERE (status = 'scheduled');

ALTER TABLE orders
  ALTER COLUMN total_amount SET NOT NULL,
  ADD CONSTRAINT orders_amount_check CHECK (total_amount >= 0 AND total_amount <> 'NaN');

ALTER TABLE tickets ADD COLUMN hall_id BIGINT;
UPDATE tickets t SET hall_id = s.hall_id FROM screenings s WHERE s.id = t.screening_id;

ALTER TABLE tickets
  ALTER COLUMN hall_id SET NOT NULL,
  ALTER COLUMN price SET NOT NULL,
  ADD CONSTRAINT tickets_price_check CHECK (price >= 0 AND price <> 'NaN'),
  ADD CONSTRAINT tickets_screening_hall_fk FOREIGN KEY (screening_id, hall_id)
    REFERENCES screenings (id, hall_id),
  ADD CONSTRAINT tickets_seat_hall_fk FOREIGN KEY (seat_id, hall_id)
    REFERENCES seats (id, hall_id);

ALTER TABLE ticket_cancellations
  ADD CONSTRAINT cancellations_status_check CHECK (status IN ('pending','approved','rejected','withdrawn')),
  ADD CONSTRAINT cancellations_decision_check CHECK (
    (status IN ('approved','rejected') AND processed_by IS NOT NULL AND decided_at IS NOT NULL)
    OR (status = 'pending' AND processed_by IS NULL AND decided_at IS NULL)
    OR (status = 'withdrawn' AND processed_by IS NULL)
  ),
  ADD CONSTRAINT cancellations_time_check CHECK (decided_at >= created_at);

ALTER TABLE order_status_changes ADD CONSTRAINT order_history_status_check CHECK (
  from_status IN ('confirmed','cancelled','exchanged') AND
  to_status IN ('confirmed','cancelled','exchanged')
);
ALTER TABLE ticket_status_changes ADD CONSTRAINT ticket_history_status_check CHECK (
  from_status IN ('valid','used','cancelled','exchanged') AND
  to_status IN ('valid','used','cancelled','exchanged')
);

CREATE INDEX ix_screenings_movie_time ON screenings (movie_id, starts_at)
  WHERE status = 'scheduled';
CREATE INDEX ix_orders_user_time ON orders (user_id, created_at DESC, id DESC);
DROP INDEX ix_orders_user;

COMMIT;
