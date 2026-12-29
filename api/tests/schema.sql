BEGIN;
CREATE FUNCTION pg_temp.expect_error(statement text, expected text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  BEGIN
    EXECUTE statement;
  EXCEPTION WHEN OTHERS THEN
    IF SQLSTATE = expected THEN RETURN; END IF;
    RAISE;
  END;
  RAISE EXCEPTION 'Expected % from %', expected, statement;
END $$;

DO $$
BEGIN
  ASSERT EXISTS (SELECT FROM tickets WHERE hall_id=1 AND price=390);
  UPDATE screenings SET base_price=450;
  ASSERT (SELECT price FROM tickets)=390 AND (SELECT total_amount FROM orders)=390;
  PERFORM pg_temp.expect_error('UPDATE screenings SET base_price=-1','23514');
  PERFORM pg_temp.expect_error('UPDATE orders SET total_amount=''NaN''','23514');
  PERFORM pg_temp.expect_error('UPDATE tickets SET price=NULL','23502');
  PERFORM pg_temp.expect_error('UPDATE tickets SET price=-1','23514');
  PERFORM pg_temp.expect_error('UPDATE users SET role=''guest''','23514');
  PERFORM pg_temp.expect_error('UPDATE movies SET duration_min=0','23514');
  PERFORM pg_temp.expect_error('UPDATE movies SET rating=10.1','23514');
  PERFORM pg_temp.expect_error('UPDATE movies SET age_limit=-1','23514');
  PERFORM pg_temp.expect_error('UPDATE seats SET row_no=0','23514');
  PERFORM pg_temp.expect_error('UPDATE seats SET seat_no=-1','23514');
  PERFORM pg_temp.expect_error('UPDATE seats SET seat_type=''bad''','23514');
  PERFORM pg_temp.expect_error('UPDATE screenings SET ends_at=starts_at','23514');
  PERFORM pg_temp.expect_error('UPDATE screenings SET status=''bad''','23514');
  PERFORM pg_temp.expect_error('UPDATE tickets SET seat_id=4','23503');
  PERFORM pg_temp.expect_error('UPDATE tickets SET seat_id=4,hall_id=2','23503');
  PERFORM pg_temp.expect_error('UPDATE screenings SET hall_id=2','23503');

  INSERT INTO screenings (movie_id,hall_id,starts_at,ends_at,status,base_price) VALUES
    (1,1,'2030-01-01 11:30Z','2030-01-01 13:00Z','scheduled',0),
    (1,2,'2030-01-01 10:00Z','2030-01-01 11:30Z','scheduled',390),
    (1,1,'2030-01-01 10:00Z','2030-01-01 11:30Z','cancelled',390);
  PERFORM pg_temp.expect_error('UPDATE screenings SET status=''scheduled'' WHERE status=''cancelled''','23P01');
  PERFORM pg_temp.expect_error('UPDATE tickets SET screening_id=2','23503');

  INSERT INTO ticket_cancellations (ticket_id,status,created_at) VALUES (1,'pending',now());
  PERFORM pg_temp.expect_error('INSERT INTO ticket_cancellations (ticket_id,status,created_at) VALUES (1,''pending'',now())','23505');
  PERFORM pg_temp.expect_error('UPDATE ticket_cancellations SET status=''approved''','23514');
  PERFORM pg_temp.expect_error('UPDATE ticket_cancellations SET status=''bad''','23514');
  PERFORM pg_temp.expect_error('UPDATE ticket_cancellations SET decided_at=now()','23514');
  UPDATE ticket_cancellations SET status='approved',processed_by=2,decided_at=now();
  PERFORM pg_temp.expect_error('UPDATE ticket_cancellations SET decided_at=created_at-interval ''1 day''','23514');

  -- Same conditional update as check-in. A second scan must affect no tickets.
  UPDATE tickets SET status='used' WHERE order_id=1 AND status='valid';
  ASSERT FOUND;
  UPDATE tickets SET status='used' WHERE order_id=1 AND status='valid';
  ASSERT NOT FOUND;
  UPDATE tickets SET status='cancelled';
  INSERT INTO tickets (order_id,screening_id,hall_id,seat_id,status,issued_at,price)
    VALUES (1,1,1,1,'valid',now(),390);
  UPDATE tickets SET status='exchanged' WHERE status='valid';
  INSERT INTO tickets (order_id,screening_id,hall_id,seat_id,status,issued_at,price)
    VALUES (1,1,1,1,'used',now(),390);
  PERFORM pg_temp.expect_error('INSERT INTO tickets (order_id,screening_id,hall_id,seat_id,status,issued_at,price)
    VALUES (1,1,1,1,''valid'',now(),390)','23505');
  INSERT INTO ticket_status_changes (ticket_id,to_status,changed_at) VALUES (1,'valid',now());
  PERFORM pg_temp.expect_error('UPDATE ticket_status_changes SET to_status=''bad''','23514');
  INSERT INTO order_status_changes (order_id,to_status,changed_at) VALUES (1,'confirmed',now());
  PERFORM pg_temp.expect_error('UPDATE order_status_changes SET from_status=''bad''','23514');
END $$;
ROLLBACK;
