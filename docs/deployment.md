# Развёртывание и восстановление

Команды ниже рассчитаны на Bash в корне репозитория. Для запуска нужны Docker с Compose v2 и Make, для проверок HTTPS — curl. Настройки перечислены в [.env.example](../.env.example). При работе с GitHub Actions на целевом сервере используйте команду окружения из раздела «Деплой» вместо локального docker compose.

## Локальный стенд

```bash
test -f .env || cp .env.example .env
make config
make up
docker compose ps -a
docker compose logs migrate storage-init
```

Сервис migrate применяет SQL автоматически. API ожидает завершения миграций, инициализации MinIO и готовности Redis. Для migrate и storage-init нормален статус Exited (0). PostgreSQL и Redis доступны внутри сети Compose. Рабочие данные не требуют загрузки тестового каталога.

Для локального запуска проверьте в `.env` значения `HTTP_BIND=127.0.0.1:80` и `HTTPS_BIND=127.0.0.1:443`. Для нестандартных портов настройте `HTTPS_REDIRECT_ORIGIN` по [README](../README.md).

При локальном SITE_HOST=localhost Caddy выдаёт сертификат локального центра. Для проверки получите корневой сертификат именно этого стенда. Чтобы открыть портал в браузере без предупреждения, добавьте его в доверенные сертификаты тестового профиля.

```bash
cert=$(mktemp)
docker compose cp caddy:/data/caddy/pki/authorities/local/root.crt "$cert"
curl --cacert "$cert" -fsS https://localhost/api/health
curl --cacert "$cert" -fsS -o /dev/null -w '%{http_code}\n' https://localhost/api/ready
docker compose exec -T postgres sh -ec 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "SELECT version,dirty FROM schema_migrations"'
```

Ожидаются статус ok, HTTP 204 и версия 6 с dirty=false. Откройте [портал](https://localhost/), [интерактивную документацию](https://localhost/docs.html) и [Grafana](http://127.0.0.1:3300/). Первый администратор создаётся после получения согласия на обработку данных. Подставьте его почту.

```bash
read -rs -p 'Пароль: ' password
printf '%s\n' "$password" | docker compose exec -T api api create-admin admin@example.org
unset password
```

Проверьте вход на /admin. Заполните каталог по [руководству администратора](admin.md). Остановить локальный стенд с сохранением томов можно командой `make down`.

## Деплой

1. Подготовьте отдельный Linux-хост и self-hosted runner для каждого окружения. Укажите метки linux и staging либо production. Настройте одноимённые GitHub Environments и разрешённые ветки. Runner должен иметь доступ к Docker и конфигурации.
2. Создайте файл /etc/cinema-hall/staging.env или /etc/cinema-hall/production.env по образцу .env.example. Ограничьте доступ к нему. Замените POSTGRES_PASSWORD, MINIO_ROOT_PASSWORD, MEDIA_PASSWORD и GRAFANA_PASSWORD. Для JWT_SECRET сгенерируйте постоянное значение командой `openssl rand -hex 32`. Примерные пароли для стенда не подходят. Не коммитьте файл.
3. Направьте DNS на сервер. Укажите SITE_HOST без схемы, HTTP_BIND=0.0.0.0:80 и HTTPS_BIND=0.0.0.0:443. Обеспечьте вход на эти порты. Caddy получает сертификат домена. Grafana слушает loopback, для удалённого доступа используйте SSH-туннель.
4. Перед обновлением сохраните резервную копию. В GitHub Actions выберите CI → Run workflow. Для staging укажите dev, для production — master. После проверок runner GitHub публикует образы в GHCR. На VPS нужен Linux x86-64 и Docker Compose с поддержкой `!reset`. Runner скачивает образы через временный токен с правом `packages: read` и запускает их без сборки. При пересоздании возможен короткий простой. Push в dev или master публикует образы без деплоя.
5. На сервере выполните проверки из каталога развёрнутой версии. Замените staging и адрес на нужные значения.

```bash
target=staging
export COMPOSE_FILE=compose.yaml:compose.ghcr.yaml
export IMAGE_PREFIX=ghcr.io/kanashiii111/cinema-hall
# Скопируйте тег из Summary того запуска Actions, который выполнил деплой.
export IMAGE_TAG='<SHA>-<ID запуска>'
stack() { docker compose --env-file "/etc/cinema-hall/$target.env" -p "cinema-$target" "$@"; }
stack images
stack ps -a
stack logs --tail=100 migrate api caddy
curl -fsS https://cinema.example.org/api/health
curl -fsS -o /dev/null -w '%{http_code}\n' https://cinema.example.org/api/ready
```

## Копии и проверка восстановления

Сервис backup делает дамп PostgreSQL при запуске и раз в 24 часа. Хранение в закрытом бакете backups — 30 дней. На сервере замените docker compose на stack. Для проверки используйте новое имя БД и реальное имя дампа из списка.

```bash
docker compose run --rm --no-deps backup once
docker compose exec backup mc ls local/backups/postgres/
docker compose exec backup bash -euo pipefail -c '
  createdb cinema_restore
  mc cat local/backups/postgres/YYYYMMDDTHHMMSSZ.dump | pg_restore -e -d cinema_restore
  psql -d cinema_restore -c "SELECT * FROM schema_migrations"
  psql -d cinema_restore -c "SELECT count(*) FROM orders"
  psql -d cinema_restore -c "SELECT count(*) FROM tickets"
'
```

Сверьте версию схемы и контрольные количества на момент копирования. Отдельно копируйте бакет media и конфигурацию на независимое хранилище. В дампе есть ссылки на файлы, сами файлы в него не входят. Проверяйте открытие постеров и трейлеров на восстановленном стенде.

## Если обновление не прошло

При 503 проверьте состояние postgres, redis, minio, storage-init и migrate. Для ошибок сертификата проверьте DNS, привязки портов и логи caddy. При dirty=true остановите дальнейшее обновление и сопоставьте фактическую структуру с SQL прерванной миграции. Не меняйте версию схемы вслепую.

Для отката приложения используйте последнюю проверенную ревизию с совместимой схемой. При несовместимости сначала восстановите копию в отдельную базу и проверьте её на изолированном стенде. Перед переключением остановите запись, сохраните новые заказы и согласуйте восстановление изменений после даты дампа. После запуска повторите проверки готовности, входа и расписания.
