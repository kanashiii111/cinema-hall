#!/usr/bin/env bash
set -euo pipefail
compose() { docker compose --env-file .env.example "$@"; }
register() {
  curl --silent --show-error --cacert "$RUNNER_TEMP/root.crt" -o /dev/null -w '%{http_code}' \
    --json '{"email":"Registration@example.org","password":"ci-test-password","consent_pd":true}' \
    https://localhost:8443/api/v1/auth/register
}
test "$(register)" = 201
test "$(register)" = 409
auth=https://localhost:8443/api/v1/auth
jar="$RUNNER_TEMP/auth.cookies"
request() { curl -sS --cacert "$RUNNER_TEMP/root.crt" "$@"; }
status() { request -o /dev/null -w '%{http_code}' "$@"; }
login=$(request -f -c "$jar" --json '{"email":"registration@example.org","password":"ci-test-password"}' "$auth/login")
token=$(jq -er .access_token <<< "$login")
request -f -H "Authorization: Bearer $token" "$auth/me" | jq -e '.role == "viewer"'
cp "$jar" "$jar.old"
refreshed=$(request -f -b "$jar.old" -c "$jar" -X POST "$auth/refresh")
test "$(status -b "$jar.old" -X POST "$auth/refresh")" = 401
test "$(status -H "Authorization: Bearer $token" "$auth/me")" = 401
token=$(jq -er .access_token <<< "$refreshed")
test "$(status -H "Authorization: Bearer $token" "$auth/me")" = 200
test "$(status -b "$jar" -X POST "$auth/logout")" = 204
test "$(status -b "$jar" -X POST "$auth/refresh")" = 401
test "$(status -H "Authorization: Bearer $token" "$auth/me")" = 401

admin=https://localhost:8443/api/v1/admin/me
test "$(status "$admin")" = 401
viewer='{"email":"registration@example.org","password":"ci-test-password"}'
token=$(request -f -c "$jar" --json "$viewer" "$auth/login" | jq -er .access_token)
bearer="Authorization: Bearer $token"
test "$(status -H "$bearer" "$admin")" = 403
test "$(status -H "$bearer" https://localhost:8443/api/v1/admin/schedule)" = 403
test "$(status -H "$bearer" -X POST https://localhost:8443/api/v1/admin/screenings)" = 403
test "$(status -H "$bearer" https://localhost:8443/api/v1/admin/movies)" = 403
test "$(status -H "$bearer" -X POST https://localhost:8443/api/v1/admin/movies)" = 403
test "$(status -H "$bearer" -X PATCH --json '{"role":"admin"}' "$auth/me")" = 400
test "$(status -H "$bearer" -X PATCH --json '{"phone":"invalid"}' "$auth/me")" = 422
request -f -H "$bearer" -X PATCH --json '{"full_name":"Иван","phone":"+79990000000","notify_enabled":true}' "$auth/me" |
  jq -e '.full_name=="Иван" and .notify_enabled'
request -f -H "$bearer" -X PATCH --json '{"notify_enabled":false}' "$auth/me" |
  jq -e '.full_name=="Иван" and .phone=="+79990000000" and .notify_enabled==false'
second=$(request -f --json "$viewer" "$auth/login" | jq -er .access_token)
test "$(status -H "$bearer" --json '{"current_password":"bad","new_password":"new-password"}' "$auth/password")" = 403
test "$(status -H "$bearer" --json '{"current_password":"ci-test-password","new_password":"new-password"}' "$auth/password")" = 204
test "$(status -H "Authorization: Bearer $second" "$auth/me")" = 401
test "$(status -b "$jar" -X POST "$auth/refresh")" = 401
test "$(status --json "$viewer" "$auth/login")" = 401
test "$(status --json '{"email":"registration@example.org","password":"new-password"}' "$auth/login")" = 200

printf '%s\n' 'admin-ci-password' | compose exec -T api api create-admin admin-ci@example.org
token=$(request -f --json '{"email":"admin-ci@example.org","password":"admin-ci-password"}' "$auth/login" | jq -er .access_token)
request -f -H "Authorization: Bearer $token" "$admin" | jq -e '.role=="admin"'

movies=https://localhost:8443/api/v1/movies
id=$(request -f "$movies" | jq -er '.[0].id')
admin_movies=https://localhost:8443/api/v1/admin/movies
revision=$(request -f -H "Authorization: Bearer $token" "$admin_movies" | jq -er --argjson id "$id" '.[] | select(.id==$id) | .revision')
upload="https://localhost:8443/api/v1/admin/movies/$id/poster"
test "$(status -H "$bearer" -X POST "$upload")" = 401
poster="$RUNNER_TEMP/poster.png"
echo 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=' | base64 -d > "$poster"
key=$(request -f -H "Authorization: Bearer $token" -F "poster=@$poster" "$upload" | jq -er .poster_key)
request -f "$movies/$id" | jq -e --arg key "$key" '.poster_key==$key'
request -f "https://localhost:8443/media/$key" | cmp - "$poster"
stale=$(jq -nc --arg revision "$revision" '{revision:$revision,title:"Stale",description:"Old",genres:["Drama"],rating:7,age_limit:6,duration_min:85,is_published:false}')
test "$(status -H "Authorization: Bearer $token" -X PUT --form-string "movie=$stale" "$admin_movies/$id")" = 409
request -f "$movies/$id" | jq -e --arg key "$key" '.poster_key==$key and .title!="Stale"'

# Two administrators race for the same hall. Only one request can win.
api=https://localhost:8443/api/v1/admin
auth_header="Authorization: Bearer $token"
plan=$(request -f -H "$auth_header" "$api/schedule")
hall=$(jq -er '.halls[]|select(.name=="Синий")|.id' <<< "$plan")
screening=$(jq -nc --argjson movie "$id" --argjson hall "$hall" '{movie_id:$movie,hall_id:$hall,starts_at:"2099-04-10T16:30:00+03:00",base_price:"199.90"}')
test "$(status -H "$auth_header" --json "$(jq '.base_price="99.999"' <<< "$screening")" "$api/screenings")" = 422
status -H "$auth_header" --json "$screening" "$api/screenings" > "$RUNNER_TEMP/first" &
first=$!
status -H "$auth_header" --json "$screening" "$api/screenings" > "$RUNNER_TEMP/second" &
second=$!
wait "$first"
wait "$second"
codes=$(cat "$RUNNER_TEMP/first" "$RUNNER_TEMP/second")
[[ "$codes" == 200409 || "$codes" == 409200 ]]
saved=$(request -f -H "$auth_header" "$api/schedule" | jq -ec '.shows[]|select(.base_price=="199.90")')
target="$api/screenings/$(jq -er .id <<< "$saved")"
body=$(jq -c '{movie_id,hall_id,starts_at,revision,base_price:"225.00"}' <<< "$saved")
test "$(status -H "$auth_header" -X PUT --json "$body" "$target")" = 200
test "$(status -H "$auth_header" -X PUT --json "$body" "$target")" = 409

# A prior order locks structural changes, but future sales can have a new price.
db() {
  compose exec -T postgres sh -ec 'exec psql -XqAt -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB"'
}
show_id=$(jq -er .id <<< "$saved")
db <<SQL
INSERT INTO orders(user_id,screening_id,status,qr_token,created_at,total_amount)
SELECT id,$show_id,'confirmed','schedule-test',now(),225.00
FROM users WHERE email='registration@example.org';
SQL
revision=$(request -f -H "$auth_header" "$api/schedule" | jq -er --argjson id "$show_id" '.shows[]|select(.id==$id)|.revision')
body=$(jq -c --arg rev "$revision" '.revision=$rev | .base_price="300.00"' <<< "$body")
test "$(status -H "$auth_header" -X DELETE --json "$body" "$target")" = 409
test "$(status -H "$auth_header" -X PUT --json "$(jq '.starts_at="2099-05-01T14:00:00Z"' <<< "$body")" "$target")" = 409
test "$(status -H "$auth_header" -X PUT --json "$body" "$target")" = 200
test "$(db <<< "SELECT total_amount FROM orders WHERE qr_token='schedule-test'")" = 225.00

# Only committed changes appear in the journal. Later edits must preserve earlier prices.
test "$(db <<< "SELECT string_agg(action || '=' || (details->>'price'), ',' ORDER BY id) FROM audit_log WHERE entity='screening' AND entity_id=$show_id")" = 'create=199.90,update=225.00,update=300.00'

# Changing the client-supplied header must not bypass Caddy's limit.
for i in {1..11}; do
  code=$(status -H "X-Real-IP: 192.0.2.$i" --json '{}' "$auth/login")
  if [[ "$code" == 429 ]]; then break; fi
  test "$code" = 401
done
test "$code" = 429
