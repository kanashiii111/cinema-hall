# СинемаХолл

## Локальный запуск

Нужны Docker с Compose и Make. Команда `make up` создаёт отсутствующий
`.env` из `.env.example`, собирает образы, запускает миграции и создаёт
бакеты MinIO. Локальные пароли из примера подходят только для разработки.

- [Портал](https://localhost/) доступен через Caddy на портах 80 и 443.
- [Проверка процесса](https://localhost/api/health) возвращает 200.
- [Готовность API](https://localhost/api/ready) возвращает 204 при доступности PostgreSQL, Redis и бакета media, при сбое возвращает 503.
- [Grafana](http://127.0.0.1:3300/d/cinema) доступна на хосте. Логин `admin`, начальный пароль из `GRAFANA_PASSWORD` (по умолчанию `local-grafana`). Prometheus собирает метрики API, Caddy и самого Prometheus каждые 15 секунд.

Caddy выпускает сертификат localhost своим локальным центром сертификации.
Для проверки без отключения TLS выполните

```bash
docker compose cp caddy:/data/caddy/pki/authorities/local/root.crt /tmp/cinema-root.crt
curl --cacert /tmp/cinema-root.crt https://localhost/api/health
```

Для браузера можно импортировать этот публичный корневой сертификат в локальное
хранилище доверенных центров. Закрытые ключи остаются в томе caddy_data.

Команды `make ps`, `make logs SERVICE=api`, `make down` показывают состояние,
открывают логи и останавливают стек с сохранением томов. После правок
конфигурации Caddy выполните `docker compose restart caddy`.

## Хранилище и восстановление

Публичные файлы бакета media доступны по пути `/media/<ключ>`. Используйте его
только для открытых материалов. Учётная запись cinema-api ограничена этим бакетом.
Бакет backups закрыт. При старте backup и каждые 24 часа создаётся архив pg_dump
в формате custom. После проверки оглавления и загрузки удаляются копии старше
30 дней из backups/postgres. Для внеочередной копии выполните `make backup`.

Пример восстановления в новую базу. Сначала получите список, затем замените
имя архива в команде. Если база уже существует, создание завершится ошибкой.

```bash
docker compose exec backup mc ls local/backups/postgres/
docker compose exec backup bash -euo pipefail -c '
  createdb cinema_restore
  mc cat local/backups/postgres/YYYYMMDDTHHMMSSZ.dump | pg_restore -e -d cinema_restore
  psql -d cinema_restore -c "SELECT * FROM schema_migrations"
'
```

MinIO и PostgreSQL используют разные тома одного хоста. Для защиты от потери
хоста нужна отдельная внешняя копия. Дампы PostgreSQL не включают медиафайлы.

## Staging и production

В GitHub Actions запустите CI вручную через Run workflow. Для staging выберите
ветку dev, для production — master. Деплой запускается после проверок API,
интерфейса и Compose. Обычные push и pull request запускают только проверки.

Для каждого окружения подготовьте отдельный сервер с Docker Compose, GitHub
Environment и выделенный доверенный self-hosted runner с метками linux и
staging либо production. Ограничьте доступ к runner и разрешённые ветки
окружения. На сервере создайте доступный runner файл
`/etc/cinema-hall/staging.env` либо `/etc/cinema-hall/production.env`
по образцу .env.example. Замените все пароли уникальными случайными значениями
до первого запуска. Настройте DNS и откройте TCP 80 и 443 для Caddy.

```dotenv
SITE_HOST=cinema.example.org
HTTP_BIND=0.0.0.0:80
HTTPS_BIND=0.0.0.0:443
```

Укажите собственный домен без схемы. Caddy автоматически получает публичный
сертификат. Grafana остаётся на loopback. Для удалённого доступа используйте
SSH-туннель. При деплое Compose пересоздаёт контейнеры с сохранением томов,
поэтому возможен короткий перерыв.
