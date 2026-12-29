BEGIN;
DROP TABLE seat_holds;
ALTER TABLE orders DROP COLUMN checkout_id;
COMMIT;
