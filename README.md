# CinemaHall

## Run locally

Install Docker with Docker Compose and GNU Make. From the repository root, run:

```bash
make up
```

On the first run, this creates `.env` from `.env.example`, builds the images, and starts the services.

- Web app: [http://localhost:3000](http://localhost:3000)
- API health check: [http://localhost:8080/api/health](http://localhost:8080/api/health)

To stop the services, run `make down`.
