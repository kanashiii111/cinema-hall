FROM golang:1.26-alpine AS build
# MinIO upstream release RELEASE.2025-10-15T17-29-55Z.
RUN GOBIN=/out CGO_ENABLED=0 go install github.com/minio/minio@v0.0.0-20251015172955-9e49d5e7a648

FROM alpine:3.23
RUN adduser -D -H -u 10001 minio && mkdir /data && chown minio:minio /data
COPY --from=build /out/minio /usr/local/bin/minio
USER 10001
EXPOSE 9000
ENTRYPOINT ["/usr/local/bin/minio"]
