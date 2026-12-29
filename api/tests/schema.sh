#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
db=$(docker run --rm -d --network none -e POSTGRES_HOST_AUTH_METHOD=trust "${DOCKER_HUB_MIRROR:-}postgres:16")
tmp=$(mktemp -d)
trap 'docker stop "$db" >/dev/null; rm -rf "$tmp"' EXIT
sql() { docker exec -i "$db" psql -XqAt -v ON_ERROR_STOP=1 -U postgres "$@"; }
migrate() {
  docker run --rm --network "container:$db" -v "$(realpath ../migrations):/migrations:ro" \
    "${DOCKER_HUB_MIRROR:-}migrate/migrate:v4.19.1" -path=/migrations \
    -database 'postgres://postgres@127.0.0.1:5432/postgres?sslmode=disable' "$@"
}
for i in {1..30}; do
  if docker exec "$db" pg_isready -h 127.0.0.1 -U postgres >/dev/null; then break; fi
  sleep 1
done
migrate goto 2
migrate down 1
sql <seed_v1.sql
if sql -v VERBOSITY=verbose <../migrations/000002_schema_constraints.up.sql 2>"$tmp/missing"; then
  echo "Unexpected upgrade without prices" >&2
  exit 1
fi
grep -q '23502.*base_price' "$tmp/missing"
sql <<'SQL'
ALTER TABLE screenings ADD COLUMN base_price numeric(10,2);
ALTER TABLE tickets ADD COLUMN price numeric(10,2);
ALTER TABLE orders ADD COLUMN total_amount numeric(10,2);
UPDATE screenings SET base_price=390;
UPDATE tickets SET price=390;
UPDATE orders SET total_amount=390;
SQL
migrate goto 2
sql <schema.sql

# Hold the first transaction until PostgreSQL confirms that the second is waiting.
race() {
  local first=$1 second=$2 code=$3 blocked="" pid
  mkfifo "$tmp/input"
  sql <"$tmp/input" >"$tmp/first" &
  pid=$!
  exec 3>"$tmp/input"
  echo "BEGIN; $first; SELECT 'ready';" >&3
  for i in {1..100}; do
    if grep -q ready "$tmp/first"; then break; fi
    sleep 0.1
  done
  grep -q ready "$tmp/first"
  sql -v VERBOSITY=verbose -c "SET application_name='challenger'; BEGIN; $second; COMMIT;" 3>&- 2>"$tmp/error" &
  local challenger=$!
  for i in {1..50}; do
    blocked=$(sql -c "SELECT count(*) FROM pg_stat_activity WHERE application_name='challenger' AND wait_event_type='Lock'")
    if [[ $blocked == 1 ]]; then break; fi
    sleep 0.1
  done
  echo 'COMMIT;' >&3
  exec 3>&-
  wait "$pid"
  unlink "$tmp/input"
  [[ $blocked == 1 ]]
  if wait "$challenger"; then echo "Concurrent write succeeded unexpectedly" >&2; exit 1; fi
  grep -q "$code" "$tmp/error" || { cat "$tmp/error"; exit 1; }
  echo "Concurrent conflict verified ($code)"
}

screening="INSERT INTO screenings(movie_id,hall_id,starts_at,ends_at,status,base_price)
  VALUES(1,1,'2030-01-02 10:00Z','2030-01-02 11:30Z','scheduled',390)"
race "$screening" "$screening" 23P01
ticket="INSERT INTO tickets(order_id,screening_id,hall_id,seat_id,status,issued_at,price)"
race "INSERT INTO orders(user_id,screening_id,status,qr_token,created_at,total_amount)
     VALUES (1,1,'confirmed','winner',now(),390);
   $ticket VALUES (currval('orders_id_seq'),1,1,2,'valid',now(),390)" \
  "INSERT INTO orders(user_id,screening_id,status,qr_token,created_at,total_amount)
     VALUES (1,1,'confirmed','loser',now(),780);
   $ticket VALUES (currval('orders_id_seq'),1,1,3,'valid',now(),390),
                  (currval('orders_id_seq'),1,1,2,'valid',now(),390)" 23505
[[ $(sql -c "SELECT count(*) FROM orders") == 2 ]]
[[ $(sql -c "SELECT count(*) FROM tickets WHERE seat_id=3") == 0 ]]
[[ $(sql -c "SELECT count(*) FROM tickets WHERE seat_id=2") == 1 ]]
migrate down 1
[[ $(sql -c "SELECT count(*) FROM tickets") == 2 ]]
migrate down 1
migrate goto 2
[[ $(sql -c "SELECT version FROM schema_migrations WHERE NOT dirty") == 2 ]]
migrate goto 3
migrate down 1
migrate goto 3
[[ $(sql -c "SELECT version FROM schema_migrations WHERE NOT dirty") == 3 ]]
migrate goto 4
migrate down 1
migrate goto 4
[[ $(sql -c "SELECT version FROM schema_migrations WHERE NOT dirty") == 4 ]]
migrate goto 5
migrate down 1
migrate goto 5
[[ $(sql -c "SELECT version FROM schema_migrations WHERE NOT dirty") == 5 ]]
migrate goto 6
migrate down 1
migrate goto 6
[[ $(sql -c "SELECT version FROM schema_migrations WHERE NOT dirty") == 6 ]]
[[ $(sql -c "SELECT count(*) FROM pg_indexes WHERE schemaname='public' AND indexname IN ('ix_cancellation_latest','ix_scheduled_start','ix_tickets_screening_report')") == 3 ]]
echo "Schema checks passed"
