BEGIN;

CREATE TABLE seat_holds (
  screening_id bigint NOT NULL,
  hall_id bigint NOT NULL,
  seat_id bigint NOT NULL,
  user_id bigint NOT NULL REFERENCES users(id),
  checkout_id text NOT NULL,
  screening_revision text NOT NULL,
  expires_at timestamptz NOT NULL,
  PRIMARY KEY (screening_id,seat_id),
  FOREIGN KEY (screening_id,hall_id) REFERENCES screenings(id,hall_id),
  FOREIGN KEY (seat_id,hall_id) REFERENCES seats(id,hall_id)
);
CREATE INDEX ix_holds_expiry ON seat_holds(expires_at);
CREATE INDEX ix_holds_user ON seat_holds(user_id,screening_id);
ALTER TABLE orders ADD COLUMN checkout_id text UNIQUE;
COMMIT;
