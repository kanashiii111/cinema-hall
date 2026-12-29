#!/usr/bin/env bash
# Run only against the disposable Compose CI stack, after the browser tests.
set -euo pipefail
: "${GITHUB_ACTIONS:?CI only}"
test "$GITHUB_ACTIONS" = true
compose() { docker compose --env-file .env.example "$@"; }
db() { compose exec -T postgres sh -ec 'exec psql -XqAt -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB"' <<< "$1"; }
base=https://localhost:8443/api/v1
request() { curl -sS --cacert "$RUNNER_TEMP/root.crt" "$@"; }
login() { request -f --json "{\"email\":\"$1\",\"password\":\"$2\"}" "$base/auth/login" | jq -er .access_token; }
a=$(login boris@example.org viewer-password)
b=$(login anna@example.org viewer-password)
admin=$(login editor@example.org catalog-ci-password)
response="$RUNNER_TEMP/edge.json"
expect() {
  local expected=$1 actor=$2 method=$3 path=$4 data=${5:-} actual
  local flags=()
  if [[ -n "$data" ]]; then flags+=(--json "$data"); fi
  actual=$(request -o "$response" -w '%{http_code}' -H "Authorization: Bearer $actor" -X "$method" "${flags[@]}" "$base/$path")
  if [[ "$actual" != "$expected" ]]; then
    echo "$method $path: expected $expected, got $actual" >&2
    exit 1
  fi
}
show=$(db "INSERT INTO screenings(movie_id,hall_id,starts_at,ends_at,status,base_price)
 SELECT m.id,h.id,'2098-01-01 10:00Z','2098-01-01 12:00Z','scheduled',0
 FROM movies m CROSS JOIN halls h WHERE m.title='Орбита тишины' AND h.name='Зал 1' RETURNING id")
hall=$(db "SELECT hall_id FROM screenings WHERE id=$show")
seat=$(db "SELECT min(id) FROM seats WHERE hall_id=$hall")
other=$(db "SELECT min(id) FROM seats WHERE hall_id<>$hall")
single="{\"screening_id\":$show,\"seat_ids\":[$seat]}"
pair="{\"screening_id\":$show,\"seat_ids\":[$seat,$((seat+1))]}"
hold() {
  expect 200 "$a" POST holds "$pair"
  payload=$(jq -ec --argjson id "$show" '{screening_id:$id,checkout_id}' "$response")
}
scan() { expect "$1" "$admin" POST admin/orders/check-in "{\"qr_token\":\"$2\"}"; }
echo "Access, invalid input and mixed halls"
expect 401 "" POST holds "$single"
expect 403 "$admin" POST holds "$single"
expect 401 "" GET orders
expect 422 "$a" POST holds "{\"screening_id\":$show,\"seat_ids\":[]}"
expect 422 "$a" POST holds '{"screening_id":-1,"seat_ids":[1]}'
expect 400 "$a" POST holds '{"screening_id":1,"seat_ids":[1],"base_price":0}'
expect 400 "$a" POST holds '{"seat_ids":["bad"]}'
expect 409 "$a" POST holds "{\"screening_id\":$show,\"seat_ids\":[$seat,$other]}"
expect 422 "$a" DELETE holds '{}'
expect 422 "$a" POST orders '{}'
expect 409 "$a" POST holds '{"screening_id":999999,"seat_ids":[1]}'
test "$(db "SELECT count(*) FROM seat_holds WHERE screening_id=$show")" = 0

echo "Ownership, two tabs, expiry, release and stale confirmation"
hold
jq -e '.total=="0.00" and (.seat_ids|length)==2' "$response"
expect 409 "$a" POST holds "$single"
expect 204 "$b" DELETE holds "$payload"
expect 200 "$b" GET holds/$show
test "$(cat "$response")" = null
expect 409 "$b" POST holds "$single"
db "UPDATE seat_holds SET expires_at=now() WHERE screening_id=$show"
expect 409 "$a" POST orders "$payload"
expect 200 "$a" GET holds/$show
test "$(cat "$response")" = null
old=$payload
hold
expect 409 "$a" POST orders "$old"
expect 204 "$a" DELETE holds "$old"
expect 409 "$b" POST holds "$single"
expect 204 "$a" DELETE holds "$payload"
expect 409 "$a" POST orders "$payload"

echo "Price changes and removal from public catalog"
hold
expect 200 "$admin" GET admin/schedule
update=$(jq -ec --argjson id "$show" '.shows[]|select(.id==$id)|{movie_id,hall_id,starts_at,revision,base_price:"99999999.99"}' "$response")
expect 200 "$admin" PUT "admin/screenings/$show" "$update"
expect 409 "$a" POST orders "$payload"
hold
movie=$(jq -r .movie_id <<< "$update")
for state in false true; do
  expect 200 "$admin" GET admin/movies
  body=$(jq -ec --argjson id "$movie" --argjson state "$state" '.[]|select(.id==$id)|{title,description,genres,duration_min,rating,age_limit,revision,is_published:$state}' "$response")
  request -f -H "Authorization: Bearer $admin" -X PUT --form-string "movie=$body" "$base/admin/movies/$movie" >/dev/null
  if [[ "$state" == false ]];then
    expect 404 "$a" GET screenings/$show
    expect 409 "$a" POST holds "$pair"
  fi
done
expect 409 "$a" POST orders "$payload"
hold
expect 201 "$a" POST orders "$payload"
order=$(jq -er .id "$response")
expect 200 "$a" POST orders "$payload"
test "$(jq -r .id "$response")" = "$order"
test "$(db "SELECT total_amount FROM orders WHERE id=$order")" = 199999999.98
test "$(db "SELECT count(*) FROM order_status_changes WHERE order_id=$order")" = 1
test "$(db "SELECT count(*) FROM ticket_status_changes c JOIN tickets t ON c.ticket_id=t.id WHERE order_id=$order AND to_status='valid'")" = 2
echo "Ticket ownership, duplicate requests, rejection, partial return and check-in"
ticket=$(db "SELECT id FROM tickets WHERE order_id=$order AND seat_id<>$seat")
otherTicket=$(db "SELECT id FROM tickets WHERE order_id=$order AND seat_id=$seat")
path="tickets/$ticket/cancellations"
expect 404 "$b" POST "$path" '{}'
expect 201 "$a" POST "$path" '{"reason":"Смена планов"}'
decision="admin/cancellations/$(jq -er .id "$response")/decision"
expect 422 "$a" POST "$path" '{}'
expect 403 "$a" GET admin/cancellations
expect 200 "$admin" GET admin/cancellations
jq -e --argjson id "$order" '.[]|select(.order_id==$id)|.can_approve' "$response"
expect 200 "$admin" POST "$decision" '{"decision":"rejected"}'
expect 409 "$admin" POST "$decision" '{"decision":"approved"}'
expect 201 "$a" POST "$path" '{}'
expect 200 "$admin" POST "admin/cancellations/$(jq -er .id "$response")/decision" '{"decision":"approved"}'
test "$(db "SELECT status FROM tickets WHERE id=$ticket")" = cancelled
test "$(db "SELECT status FROM orders WHERE id=$order")" = confirmed
expect 201 "$a" POST "tickets/$otherTicket/cancellations" '{}'
pending=$(jq -er .id "$response")
released="{\"screening_id\":$show,\"seat_ids\":[$((seat+1))]}"
expect 200 "$b" POST holds "$released"
again=$(jq -ec --argjson id "$show" '{screening_id:$id,checkout_id}' "$response")
expect 201 "$b" POST orders "$again"
newOrder=$(jq -er .id "$response")
newTicket=$(db "SELECT id FROM tickets WHERE order_id=$newOrder")
expect 201 "$b" POST "tickets/$newTicket/cancellations" '{}'
second=$(jq -er .id "$response")
db "UPDATE screenings SET starts_at=now()+interval '29 minutes',ends_at=now()+interval '2 hours' WHERE id=$show"
expect 422 "$admin" POST "admin/cancellations/$second/decision" '{"decision":"approved"}'
db "UPDATE screenings SET starts_at='2098-01-01 10:00Z',ends_at='2098-01-01 12:00Z' WHERE id=$show"
expect 200 "$admin" POST "admin/cancellations/$second/decision" '{"decision":"approved"}'
test "$(db "SELECT status FROM orders WHERE id=$newOrder")" = cancelled
echo "QR with cancelled tickets, cancelled or ended shows, history and audit"
qr=$(db "SELECT qr_token FROM orders WHERE id=$order")
scan 404 nonexistent
scan 422 ""
db "UPDATE screenings SET status='cancelled' WHERE id=$show"
scan 422 "$qr"
expect 409 "$b" POST holds "$single"
db "UPDATE screenings SET status='scheduled',starts_at=now()-interval '2 hours',ends_at=now() WHERE id=$show"
scan 422 "$qr"
expect 200 "$a" GET orders
jq -e --argjson id "$order" '.[]|select(.id==$id)|.qr_token==null' "$response"
db "UPDATE screenings SET ends_at=now()+interval '1 hour' WHERE id=$show"
expect 409 "$b" POST holds "$single"
db "UPDATE orders SET status='cancelled' WHERE id=$order"
scan 422 "$qr"
db "UPDATE orders SET status='confirmed' WHERE id=$order; UPDATE tickets SET status='cancelled' WHERE order_id=$order"
scan 422 "$qr"
db "UPDATE tickets SET status='valid' WHERE order_id=$order AND seat_id=$seat"
scan 200 "$qr"
jq -e '.count==1' "$response"
test "$(db "SELECT status FROM ticket_cancellations WHERE id=$pending")" = withdrawn
expect 422 "$admin" POST "admin/cancellations/$pending/decision" '{"decision":"approved"}'
scan 409 "$qr"
test "$(db "SELECT count(*) FROM tickets WHERE order_id=$order AND status='cancelled'")" = 1
test "$(db "SELECT count(*) FROM ticket_status_changes c JOIN tickets t ON c.ticket_id=t.id WHERE order_id=$order AND to_status='used'")" = 1
test "$(db "SELECT count(*) FROM audit_log WHERE entity='order' AND entity_id=$order AND action='check_in'")" = 1
echo "Exchange contention, replay, pending cancellation and transfer"
future() {
 db "INSERT INTO screenings(movie_id,hall_id,starts_at,ends_at,status,base_price)
 SELECT movie_id,hall_id,'2098-02-$1 10:00Z','2098-02-$1 12:00Z','scheduled',455.50 FROM screenings WHERE id=$show RETURNING id"
}
src=$(future 01)
dst=$(future 02)
buy() {
 expect 200 "$1" POST holds "{\"screening_id\":$src,\"seat_ids\":[$2]}"
 expect 201 "$1" POST orders "$(jq -ec --argjson id "$src" '{screening_id:$id,checkout_id}' "$response")"
 db "SELECT id FROM tickets WHERE order_id=$(jq -er .id "$response")"
}
ta=$(buy "$a" "$seat")
tb=$(buy "$b" "$((seat+1))")
revision=$(db "SELECT xmin::text FROM screenings WHERE id=$dst")
swap() {
 request -o "$RUNNER_TEMP/$5.json" -w '%{http_code}' -H "Authorization: Bearer $1" -H "Idempotency-Key: $3" \
 --json "{\"target_screening_id\":$dst,\"target_seat_id\":$4,\"target_revision\":\"$revision\"}" "$base/tickets/$2/exchanges"
}
key=77777777-7777-4777-8777-777777777777
test "$(swap "$b" "$ta" "$key" "$seat" foreign)" = 404
test "$(swap "$a" "$ta" "$key" "$other" wrong)" = 422
expect 201 "$a" POST "tickets/$ta/cancellations" '{}'
test "$(swap "$a" "$ta" "$key" "$seat" pending)" = 422
expect 200 "$admin" POST "admin/cancellations/$(jq -er .id "$response")/decision" '{"decision":"rejected"}'
expect 200 "$b" POST holds "{\"screening_id\":$dst,\"seat_ids\":[$seat]}"
test "$(swap "$a" "$ta" "$key" "$seat" held)" = 409
jq -e '.code=="seat_unavailable"' "$RUNNER_TEMP/held.json"
expect 204 "$b" DELETE holds "$(jq -ec --argjson id "$dst" '{screening_id:$id,checkout_id}' "$response")"
db "UPDATE screenings SET starts_at=starts_at+interval '10 minutes' WHERE id=$dst"
test "$(swap "$a" "$ta" "$key" "$seat" stale)" = 409
jq -e '.code=="screening_changed"' "$RUNNER_TEMP/stale.json"
test "$(db "SELECT status FROM tickets WHERE id=$ta")" = valid
revision=$(db "SELECT xmin::text FROM screenings WHERE id=$dst")
swap "$a" "$ta" "$key" "$seat" left >"$RUNNER_TEMP/left.status" &
pid=$!
right=$(swap "$b" "$tb" "$key" "$seat" right)
wait "$pid"
left=$(cat "$RUNNER_TEMP/left.status")
if [[ $left == 201 && $right == 409 ]]; then
 winner=$a; oldTicket=$ta; loser=$tb; result=left
elif [[ $right == 201 && $left == 409 ]]; then
 winner=$b; oldTicket=$tb; loser=$ta; result=right
else
 echo "Exchange race: $left $right"; exit 1
fi
test "$(db "SELECT status FROM tickets WHERE id=$loser")" = valid
db "UPDATE screenings SET base_price=900 WHERE id=$dst"
test "$(swap "$winner" "$oldTicket" "$key" "$seat" replay)" = 200
cmp "$RUNNER_TEMP/$result.json" "$RUNNER_TEMP/replay.json"
test "$(swap "$winner" "$oldTicket" "$key" "$((seat+1))" conflict)" = 409
jq -e '.code=="idempotency_key_conflict"' "$RUNNER_TEMP/conflict.json"
replacement=$(jq -er .ticket_id "$RUNNER_TEMP/replay.json")
test "$(db "SELECT count(*) FROM tickets t JOIN orders o ON o.id=t.order_id JOIN tickets n ON n.id=$replacement JOIN orders r ON r.id=n.order_id
 WHERE t.id=$oldTicket AND t.status='exchanged' AND o.status='exchanged' AND n.status='valid' AND r.qr_token<>o.qr_token AND n.price=455.50 AND r.total_amount=n.price")" = 1
echo "Analytics: role, date boundaries, exchanged tickets and actual admissions"
report='admin/analytics?from=2098-02-01&to=2098-02-02'
expect 403 "$a" GET "$report"
expect 422 "$admin" GET 'admin/analytics?from=2098-02-02&to=2098-02-01'
expect 200 "$admin" GET "$report"
jq -e 'length==2 and all(.[]; .orders==1 and .tickets==1 and .visits==0 and (.amount|tonumber)==455.50)' "$response"
expect 200 "$admin" GET 'admin/analytics?from=2098-02-02&to=2098-02-02'
jq -e --argjson id "$dst" 'length==1 and .[0].id==$id' "$response"
echo "Admin access, user search, action filters and audit cursor"
expect 401 "" GET admin/users
expect 403 "$a" GET admin/users
expect 403 "$a" GET admin/audit
expect 422 "$admin" GET 'admin/users?role=unknown'
expect 422 "$admin" GET 'admin/audit?before=-1'
expect 422 "$admin" GET 'admin/audit?from=2026-02-30'
expect 200 "$admin" GET 'admin/users?role=viewer&q=BORIS%40example.org'
jq -e 'length==1 and .[0].email=="boris@example.org" and (.[0]|keys)==["consent_pd_at","created_at","email","id","name","role"]' "$response"
expect 200 "$admin" GET 'admin/audit?action=check_in&admin=editor%40example.org'
jq -e --argjson id "$order" 'all(.[]; .action=="check_in" and .email=="editor@example.org") and any(.[]; .entity_id==$id)' "$response"
before=$(jq -er '.[0].id' "$response")
expect 200 "$admin" GET "admin/audit?before=$before"
jq -e --argjson id "$before" 'length>0 and all(.[]; .id<$id)' "$response"
echo "Catalog: Kirov midnight belongs to exactly one day"
db "INSERT INTO screenings(movie_id,hall_id,starts_at,ends_at,status,base_price)
 VALUES ($movie,$hall,'2098-05-01 21:00Z','2098-05-01 23:00Z','scheduled',200),
        ($movie,$hall,'2098-05-02 21:00Z','2098-05-02 23:00Z','scheduled',300)"
expect 200 "" GET 'movies?date=2098-05-02'
jq -e '[.[].screenings[].base_price] == ["200.00"]' "$response"
echo "Ticket edge checks passed"
