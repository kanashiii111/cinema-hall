set -euo pipefail
umask 077
mc alias set local http://minio:9000 "$MINIO_ROOT_USER" "$MINIO_ROOT_PASSWORD" >/dev/null
case ${1:-schedule} in
  init)
    mc mb --ignore-existing local/media local/backups
    mc anonymous set download local/media
    mc admin user add local cinema-api "$MEDIA_PASSWORD" >/dev/null
    mc admin policy create local media /media.json
    mc admin policy attach local media --user cinema-api
    exit ;;
  once|schedule) ;;
  *) exit 2 ;;
esac

backup() (
  file=$(mktemp)
  trap 'rm -f "$file"' EXIT
  pg_dump -Fc -f "$file"
  pg_restore --list "$file" >/dev/null
  mc cp "$file" "local/backups/postgres/$(date -u +%Y%m%dT%H%M%SZ).dump"
  mc rm --recursive --force --older-than 30d local/backups/postgres/
)
backup
if [[ ${1:-schedule} == schedule ]]; then
  while sleep 86400; do backup; done
fi
