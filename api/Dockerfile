FROM golang:1.26-alpine AS build
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY . .
RUN CGO_ENABLED=0 go build -o /out/api .

FROM alpine:3.23
RUN adduser -D -H -u 10001 api
COPY --from=build /out/api /usr/local/bin/api
USER 10001
EXPOSE 8080
ENTRYPOINT ["/usr/local/bin/api"]
