```bash
make up
```

On the first run, this creates `.env` from `.env.example`, builds the images, and starts the services.
Compose applies the SQL migrations in `api/migrations` after PostgreSQL is ready. The API starts once migrations succeed. To inspect the migration logs, run `docker compose logs migrate`.

- Web app: [http://localhost:3000](http://localhost:3000)
- API health check: [http://localhost:8080/api/health](http://localhost:8080/api/health)
