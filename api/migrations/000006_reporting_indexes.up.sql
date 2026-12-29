BEGIN;
CREATE INDEX ix_cancellation_latest ON ticket_cancellations(ticket_id,id DESC);
CREATE INDEX ix_scheduled_start ON screenings(starts_at,id) WHERE status='scheduled';
CREATE INDEX ix_tickets_screening_report ON tickets(screening_id) INCLUDE (order_id,status,price);
COMMIT;
