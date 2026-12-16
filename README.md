# СинемаХолл

Курсовой проект веб-портала сети кинотеатров.

## Локальный запуск

Нужен Docker с Docker Compose. Скопируйте `.env.example` в `.env` и запустите:

```powershell
Copy-Item .env.example .env
docker compose up --build -d
```

- Веб-приложение открывается на [localhost:3000](http://localhost:3000).
- Проверка API доступна на [localhost:8080/api/health](http://localhost:8080/api/health).
- PostgreSQL, Redis и MinIO доступны сервисам по именам `postgres`, `redis` и `minio` внутри сети Compose.

Для остановки используйте `docker compose down`.

## Порядок работы

Изменения оформляются в ветках `feature/<фича>`. После локальных тестов и успешных проверок GitHub Actions ветка сливается в `dev`.
