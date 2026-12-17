FROM golang:1.26-alpine AS client
RUN GOBIN=/out CGO_ENABLED=0 go install github.com/minio/mc@v0.0.0-20250813083541-7394ce0dd2a8
FROM postgres:16
COPY --from=client /out/mc /usr/local/bin/mc
COPY backup.sh /backup.sh
ENTRYPOINT ["bash", "/backup.sh"]
COPY media.json /media.json
