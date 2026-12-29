#!/usr/bin/env bash
# GitHub-hosted Ubuntu only. Real SSH on loopback, simulated Docker and HTTPS.
set -euo pipefail
[[ ${RUNNER_ENVIRONMENT:-} == github-hosted ]]
sandbox=$(mktemp -d "$HOME/ssh-test.XXXXXXXX")
cleanup() {
  if [[ -s $sandbox/pid ]]; then sudo kill "$(cat "$sandbox/pid")"; fi
  if [[ -f "$sandbox/sshd.log" ]]; then sudo tail -8 "$sandbox/sshd.log"; fi
  rm -rf -- "$sandbox"
}
trap cleanup EXIT
export TARGET=staging IMAGE_PREFIX=ghcr.io/example/cinema SSH_HOST=127.0.0.1 SSH_PORT=22222
export SSH_USER GH_TOKEN=test GITHUB_ACTOR=ci SSH_KEY SSH_KNOWN_HOSTS
SSH_USER=$(id -un)
ssh-keygen -q -t ed25519 -N '' -f "$sandbox/host"
ssh-keygen -q -t ed25519 -N '' -f "$sandbox/user"
SSH_KEY=$(cat "$sandbox/user")
SSH_KNOWN_HOSTS="[$SSH_HOST]:$SSH_PORT $(cat "$sandbox/host.pub")"
chmod 600 "$sandbox/user.pub"
cp .env.example "$sandbox/staging.env"
printf '\nJWT_SECRET=unit-test-secret\n' >> "$sandbox/staging.env"

cat > "$sandbox/command" <<'BASH'
#!/usr/bin/env bash
set -eu
export HOME
HOME=$(dirname "$0")
cd "$HOME"
export DEPLOY_CONFIG="$HOME/staging.env"
docker() {
  echo "$*" >> "$HOME/log"
  case "$1 $2" in
    'login ghcr.io') grep -qx test ;;
    'compose --env-file')
      if [[ $* == *'printenv SITE_HOST'* ]]; then echo example.org; fi ;;
  esac
}
curl() { cat "$HOME/ready"; }
export -f docker curl
exec bash -c "$SSH_ORIGINAL_COMMAND"
BASH
chmod 700 "$sandbox/command"
sudo mkdir -p /run/sshd
sudo /usr/sbin/sshd -E "$sandbox/sshd.log" -f /dev/null -h "$sandbox/host" -p "$SSH_PORT" \
  -o ListenAddress=127.0.0.1 -o "PidFile=$sandbox/pid" -o "AllowUsers=$SSH_USER" \
  -o UsePAM=yes -o AuthenticationMethods=publickey -o DisableForwarding=yes \
  -o "AuthorizedKeysFile=$sandbox/user.pub" -o "ForceCommand=$sandbox/command"

echo 204 > "$sandbox/ready"
base="$sandbox/cinema-hall/staging"
deploy() {
  IMAGE_TAG="$(printf '%040d' "$1")-$1" bash infra/deploy/send.sh
}
deploy 1
first=$(readlink "$base/current")
test -f "$base/current/infra/Caddyfile"
test -f "$base/current/api/migrations/000001_initial_schema.up.sql"
test -f "$base/current/infra/monitoring/dashboard.json"
test ! -e "$base/current/.env"
grep -q 'up --no-build' "$sandbox/log"
deploy 2
second=$(readlink "$base/current")
deploy 2
test "$(readlink "$base/previous")" = "$first"
echo 503 > "$sandbox/ready"
if deploy 3; then exit 1; fi
echo 204 > "$sandbox/ready"
test "$(readlink "$base/current")" = "$second"
if grep -q 'image rm' "$sandbox/log"; then exit 1; fi
deploy 3
test "$(readlink "$base/previous")" = "$second"
test "$(grep -c '^image rm ' "$sandbox/log")" = 4
for service in api web minio backup; do
  grep -Fxq "image rm $IMAGE_PREFIX/$service:$first" "$sandbox/log"
done
