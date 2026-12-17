BEGIN;

CREATE INDEX ix_orders_user ON orders (user_id);
DROP INDEX ix_orders_user_time;
DROP INDEX ix_screenings_movie_time;

ALTER TABLE ticket_status_changes DROP CONSTRAINT ticket_history_status_check;
ALTER TABLE order_status_changes DROP CONSTRAINT order_history_status_check;
ALTER TABLE ticket_cancellations
  DROP CONSTRAINT cancellations_time_check,
  DROP CONSTRAINT cancellations_decision_check,
  DROP CONSTRAINT cancellations_status_check;
ALTER TABLE tickets DROP COLUMN hall_id, DROP COLUMN price;
ALTER TABLE orders DROP COLUMN total_amount;
ALTER TABLE screenings
  DROP CONSTRAINT screenings_no_overlap,
  DROP CONSTRAINT screenings_id_hall_key,
  DROP CONSTRAINT screenings_status_check,
  DROP CONSTRAINT screenings_time_check,
  DROP COLUMN base_price;
ALTER TABLE seats
  DROP CONSTRAINT seats_id_hall_key,
  DROP CONSTRAINT seats_type_check,
  DROP CONSTRAINT seats_coordinates_check;
ALTER TABLE movies
  DROP CONSTRAINT movies_age_check,
  DROP CONSTRAINT movies_rating_check,
  DROP CONSTRAINT movies_duration_check;
ALTER TABLE users DROP CONSTRAINT users_role_check;

-- btree_gist may be shared with other schemas.
COMMIT;
