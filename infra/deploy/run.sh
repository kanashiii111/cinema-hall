#!/usr/bin/env bash
set -euo pipefail
target=$1
export IMAGE_PREFIX=$2 IMAGE_TAG=$3 COMPOSE_FILE=compose.yaml:compose.ghcr.yaml
actor=$4
config="${DEPLOY_CONFIG:-/etc/cinema-hall/$target.env}"
[[ $target == staging || $target == production ]]
[[ $PWD == "$HOME/cinema-hall/$target/$IMAGE_TAG" ]]
exec 9>../deploy.lock
flock -n 9 || { echo "Another deployment is running"; exit 1; }
for key in SITE_HOST HTTP_BIND HTTPS_BIND MEDIA_PASSWORD GRAFANA_PASSWORD POSTGRES_PASSWORD MINIO_ROOT_PASSWORD JWT_SECRET; do
  grep -Eq "^${key}=.+" "$config" || { echo "Missing $key in $config"; exit 1; }
done

export DOCKER_CONFIG
DOCKER_CONFIG=$(mktemp -d)
trap 'rm -f "$DOCKER_CONFIG/config.json"; rmdir "$DOCKER_CONFIG" || true' EXIT
stack() { docker compose --env-file "$config" -p "cinema-$target" "$@"; }
docker login ghcr.io -u "$actor" --password-stdin
stack config --quiet
stack pull api web minio backup
stack up --no-build --force-recreate -d --wait --wait-timeout 180
host=$(stack exec -T caddy printenv SITE_HOST)
curl --fail --silent --show-error --retry 12 --retry-delay 5 --retry-all-errors \
  --resolve "$host:443:127.0.0.1" "https://$host/api/ready" -o /dev/null -w '%{http_code}' | grep -qx 204

# Rotate only successful deployments. A retry must preserve the previous release.
current=$(readlink ../current || true)
if [[ $current != "$IMAGE_TAG" ]]; then
  if [[ -n $current ]]; then ln -sfnT "$current" ../previous; fi
  ln -sfnT "$IMAGE_TAG" ../current
fi
previous=$(readlink ../previous || true)
for dir in ../*/; do
  tag=$(basename "$dir")
  [[ $tag =~ ^[a-f0-9]{40}-[0-9]+$ ]] || continue
  [[ $tag != "$IMAGE_TAG" && $tag != "$previous" ]] || continue
  [[ -f "$dir/infra/deploy/run.sh" ]] || continue
  for service in api web minio backup; do
    image="$IMAGE_PREFIX/$service:$tag"
    if docker image inspect "$image" >/dev/null 2>&1; then
      docker image rm "$image" || echo "Retained $image"
    fi
  done
done
