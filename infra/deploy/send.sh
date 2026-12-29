#!/usr/bin/env bash
set -euo pipefail
umask 077
: "${SSH_KEY:?}" "${SSH_KNOWN_HOSTS:?}" "${GH_TOKEN:?}"
[[ $TARGET == staging || $TARGET == production ]]
[[ $IMAGE_TAG =~ ^[a-f0-9]{40}-[0-9]+$ ]]
[[ $IMAGE_PREFIX =~ ^ghcr\.io/[a-z0-9._-]+/[a-z0-9._-]+$ ]]
[[ $GITHUB_ACTOR =~ ^[a-zA-Z0-9_.-]+(\[bot\])?$ ]]
[[ $SSH_USER =~ ^[a-z_][a-z0-9_-]*$ && $SSH_HOST =~ ^[a-zA-Z0-9][a-zA-Z0-9.-]*$ ]]
port=${SSH_PORT:-22}
[[ $port =~ ^[0-9]{1,5}$ ]]

tmp=$(mktemp -d)
trap 'rm -f "$tmp/key" "$tmp/hosts"; rmdir "$tmp"' EXIT
printf '%s\n' "$SSH_KEY" | tr -d '\r' > "$tmp/key"
printf '%s\n' "$SSH_KNOWN_HOSTS" > "$tmp/hosts"
unset SSH_KEY SSH_KNOWN_HOSTS
remote() {
  ssh -F /dev/null -i "$tmp/key" -p "$port" -o BatchMode=yes -o ConnectTimeout=20 \
    -o StrictHostKeyChecking=yes -o UserKnownHostsFile="$tmp/hosts" \
    -o IdentitiesOnly=yes "$SSH_USER@$SSH_HOST" "$@"
}

release="cinema-hall/$TARGET/$IMAGE_TAG"
tar -czf - compose.yaml compose.ghcr.yaml api/migrations infra/Caddyfile infra/monitoring infra/deploy/run.sh |
  remote "set -eu; umask 022; mkdir -p '$release'; tar -xzf - -C '$release'"
printf '%s\n' "$GH_TOKEN" |
  remote "cd '$release' && bash infra/deploy/run.sh '$TARGET' '$IMAGE_PREFIX' '$IMAGE_TAG' '$GITHUB_ACTOR'"
