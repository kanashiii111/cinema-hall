# СинемаХолл

[Зрителю](docs/viewer.md) · [Администратору](docs/admin.md) · [Развёртывание](docs/deployment.md) · [База данных](docs/database.md) · [Приёмка и нагрузка](docs/acceptance.md)

[Swagger UI](https://localhost/docs.html) доступен после запуска Compose. [OpenAPI 3.0](web/public/openapi.json) проверяется при сборке web. При изменении маршрутов обновите спецификацию, соответствие методов и путей проверяет Go-тест. Для входа выполните POST /api/v1/auth/login и вставьте значение access_token без префикса в Authorize. Try it out отправляет реальные запросы на текущий сервер.

## Запуск

Docker Compose v2, Make, Bash. Команды выполняются из корня репозитория.

```bash
make up
make ps
```

`make up` создаёт недостающий `.env` из `.env.example`, собирает образы, запускает миграции и инициализирует MinIO. Пароли из примера — только для локальной разработки.

Если `.env` уже существует, обновите его вручную. Для стандартных портов удалите `HTTPS_REDIRECT_ORIGIN`, если он задан, и укажите следующие значения.

```dotenv
HTTP_BIND=127.0.0.1:80
HTTPS_BIND=127.0.0.1:443
```

По умолчанию Caddy перенаправляет HTTP на `https://<SITE_HOST>`. Если порты заняты, задайте все три значения. Адрес редиректа указывайте без пути и завершающего слеша.

```dotenv
HTTP_BIND=127.0.0.1:8080
HTTPS_BIND=127.0.0.1:8443
HTTPS_REDIRECT_ORIGIN=https://localhost:8443
```

После изменения выполните `make up`. Для второго варианта откройте http://localhost:8080. Ссылки ниже рассчитаны на стандартные порты.

Grafana работает по HTTP. При ошибке Firefox `SSL_ERROR_RX_RECORD_TOO_LONG` откройте http://127.0.0.1:3300/ и проверьте, что браузер не заменил HTTP на HTTPS.

- [Приложение](https://localhost/) · [Grafana](http://127.0.0.1:3300/d/cinema) (`admin`, пароль из `GRAFANA_PASSWORD`)
- `GET /api/health` → `200` при работающем API
- `GET /api/ready` → `204`, если доступны PostgreSQL, Redis и бакет `media`, иначе `503`

| Задача | Команда |
| --- | --- |
| Смотреть логи API | `make logs SERVICE=api` |
| Проверить миграции | `docker compose logs migrate` |
| Перезапустить Caddy после правки Caddyfile | `make restart SERVICE=caddy` |
| Пересобрать API после правок | `docker compose up -d --build api` |
| Остановить стек с сохранением томов | `make down` |

## Проверки перед PR

Для локальных проверок нужны Go 1.26 и Node.js 22 с npm.

```bash
make setup        # .env и npm ci для web
make check        # Compose config, go vet, ESLint, go test, сборка Next.js
make test-schema  # миграции и конкурентные записи в отдельном PostgreSQL в Docker
```

Только Go-тесты — `make test`. Для одного теста — `(cd api && go test ./... -run '^TestRegister$' -v)`.

## API v1

### Афиша

`GET /api/v1/movies` — опубликованные фильмы. Фильтры — `q`, `genre`, `cinema` (ID), `date` (YYYY-MM-DD, Europe/Kirov). Карточка — `GET /api/v1/movies/{id}`.

Цена сеанса `base_price` передаётся строкой в рублях, например `"350.50"`. Для отчётов по заказам используйте `tickets.price` и `orders.total_amount` на момент заказа. Оплаты в приложении нет.

`POST /api/v1/admin/movies/{id}/poster` — Bearer администратора, multipart-поле `poster` (JPEG, PNG или WebP до 5 МиБ). URL файла — `/media/{poster_key}`.

Тестовые данные для пустой локальной БД после `make up` (однократно)

```bash
docker compose exec -T postgres sh -ec 'exec psql -X -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB"' < api/tests/catalog.sql
```

### Расписание

- `/schedule` — фильтры по городу, кинотеатру, залу, дате и нижней границе времени начала (МСК).
- `GET /api/v1/screenings` — будущие сеансы опубликованных фильмов в порядке начала. Отменённые показы исключены.
- `GET /api/v1/screenings/{id}` — сеанс со схемой зала, `held` означает бронь, `occupied` — выданный билет.

### Заказ и вход в зал

На `/seats/{id}` гость выбирает места и входит без потери выбора. При переходе к оформлению сервер бронирует весь набор на 5 минут, максимум до начала сеанса. Схема обновляется каждые 3 секунды. Оплаты нет. Кнопка «Заказать» выпускает билеты с одним QR-кодом на заказ.

Маршруты относительно `/api/v1` требуют Bearer.

| Метод и путь | Данные |
| --- | --- |
| POST `/holds` | `{"screening_id":1,"seat_ids":[1,2]}` → `checkout_id`, `expires_at`, `seat_ids`, `total` |
| GET `/holds/{screening_id}` | Активная бронь зрителя либо `null` |
| DELETE `/holds` | `screening_id` и `checkout_id`, освобождает места |
| POST `/orders` | Те же два поля. Первый запрос возвращает 201, повторный — 200 с тем же ID |
| GET `/orders` | Только заказы текущего пользователя, включая билеты и QR |
| POST `/admin/orders/check-in` | `{"qr_token":"…"}`, требуется администратор |
| GET `/admin/analytics?from=2026-12-01&to=2026-12-31` | Статистика по сеансам для `/admin/analytics`. Обе даты включительно по Кирову, до 366 дней |
| POST `/tickets/{id}/exchanges` | Заголовок `Idempotency-Key` (UUID), JSON `{"target_screening_id":1,"target_seat_id":2,"target_revision":"123"}` |
| POST `/tickets/{id}/cancellations` | Заявка владельца билета. Поле `reason` необязательно |
| GET `/admin/cancellations` | Открытые заявки для страницы `/admin/returns` |
| POST `/admin/cancellations/{id}/decision` | `{"decision":"approved"}` или `{"decision":"rejected","comment":"…"}` |

Обмен доступен за 30 минут до начала исходного сеанса или раньше, для того же фильма и кинотеатра. Выбор не бронирует место. На том же сеансе сохраняются цена и QR, на другом создаётся заказ по цене нового показа. Повтор запроса с тем же ключом возвращает 200 вместо 201. Берите `target_revision` из `revision` схемы целевого сеанса. При 409 проверяйте `code`. Для `screening_changed` заново загрузите сеанс и подтвердите новые условия, для `seat_unavailable` смените место. Код `idempotency_key_conflict` означает повтор ключа для другого билета, места или сеанса. При потере ответа повторите исходный запрос с тем же ключом и версией.

`PATCH /auth/me` принимает логические поля `hide_qr` и `hide_history`. Они управляют отображением QR и начальным фильтром заказов в интерфейсе.

Подать и одобрить заявку можно за 30 минут до начала сеанса или раньше. Место освобождается только после одобрения. При проходе по QR открытые заявки на использованные билеты закрываются автоматически.

Изменение сеанса или снятие фильма с публикации сбрасывает бронь. Код `409` означает конфликт мест, истёкшую бронь или попытку снять бронь после выпуска билета. При сетевом сбое проверьте «Мои билеты» на `/tickets` либо повторите подтверждение с тем же `checkout_id`.

В CI сценарии `web/tickets.spec.ts` проверяют выбор мест, конкурентные запросы и сканирование QR. Браузерные тесты билетов и скрипт `api/tests/ticket_edges.sh` меняют время и статусы записей в одноразовой тестовой БД Compose. Не запускайте их на рабочей БД.

Вход открывается за 30 минут до начала и закрывается в момент окончания сеанса. Вне окна API возвращает `422`. Сканер `/admin/scan` принимает изображение QR или видео с камеры по HTTPS. Успешное считывание сразу отмечает все действующие билеты заказа использованными. Повторный проход возвращает `409`.

### Управление расписанием

На `/admin/schedule` создайте кинотеатр, зал с рядами и сеанс для опубликованного фильма. Интерфейс использует МСК (UTC+3). Время окончания вычисляет сервер. Следующий показ разрешён с минуты окончания предыдущего.

Все маршруты ниже требуют Bearer администратора. Для PUT и DELETE передавайте в JSON поле `revision` из GET. При конфликте версий, пересечении показов или запрещённом изменении API возвращает `409`.

| Метод и путь относительно `/api/v1/admin` | Данные |
| --- | --- |
| `GET /schedule` | Кинотеатры, залы, фильмы и будущие сеансы |
| `POST /cinemas`, `PUT /cinemas/{id}` | `name`, `city`, `address` |
| `POST /halls`, `PUT /halls/{id}` | `cinema_id`, `name`, `rows` — массив вида `[{"count":8,"vip":false}]` |
| `POST /screenings`, `PUT /screenings/{id}` | `movie_id`, `hall_id`, `starts_at` (RFC 3339), `base_price` (строка, например `"350.50"`) |
| `DELETE /screenings/{id}` | Отмена с сохранением записи в БД |

У зала с историей сеансов можно изменить название, схему передавать нельзя. Для сеанса с заказами разрешено только изменение цены. Отменённые и начавшиеся показы недоступны для редактирования.

### Редактор фильмов

Редактор фильмов доступен на `/admin/movies`. После публикации API сразу возвращает карточку, открытая афиша обновляется каждые 15 секунд. Снятие с афиши сохраняет фильм и сеансы в БД.

| Метод | Маршрут | Результат |
| --- | --- | --- |
| GET | `/api/v1/admin/movies` | Все фильмы с `revision` |
| POST | `/api/v1/admin/movies` | Создание |
| PUT | `/api/v1/admin/movies/{id}` | Замена данных, при устаревшей `revision` ответ `409` |

Запись — `multipart/form-data`. Поле `movie` содержит JSON, файлы `poster` и `trailer` необязательны.

```json
{"title":"Маяк","description":"История смотрителя","genres":["Драма"],"duration_min":102,"rating":8.3,"age_limit":12,"is_published":false}
```

Для PUT добавьте `revision` из GET. Для снятия с афиши передайте `is_published: false`. Трейлер — MP4/WebM до 100 МиБ либо `trailer_url` с HTTPS. При редактировании пропущенные файлы сохраняются. Для удаления из карточки передайте `remove_poster: true` или `trailer_url: ""`. Бакет медиа публичный, в том числе для файлов черновиков.

### Регистрация

Базовый путь — `/api/v1`. Служебные маршруты `/api/health`, `/api/ready` и внутренний `/metrics` без версии.

Регистрация зрителя через локальный HTTPS с корневым сертификатом Caddy

```bash
docker compose cp caddy:/data/caddy/pki/authorities/local/root.crt /tmp/cinema-root.crt
curl -i --cacert /tmp/cinema-root.crt https://localhost/api/v1/auth/register \
  -H 'Content-Type: application/json' \
  -d '{"email":"viewer@example.org","password":"local-test-pass","consent_pd":true}'
```

Пароль — от 8 символов до 72 байт. Согласие обязательно. Роль `viewer` назначает сервер.

| Код | Результат |
| --- | --- |
| `201` | Пользователь создан |
| `400` | Некорректный JSON или лишнее поле |
| `409` | Почта уже зарегистрирована |
| `415` | Требуется `application/json` |
| `422` | Проверьте почту, пароль и согласие |
| `429` | Слишком много одновременных регистраций |

### Сессии

| Метод и путь | Вход | Ответ |
| --- | --- | --- |
| `POST /api/v1/auth/login` | JSON с `email` и `password` | `access_token`, `expires_in`, `token_type` и cookie |
| `POST /api/v1/auth/refresh` | Cookie | Новые JWT и cookie, предыдущая пара отзывается |
| `GET /api/v1/auth/me` | `Authorization: Bearer <JWT>` | `id`, `email`, `role` |
| `POST /api/v1/auth/logout` | Cookie | `204`, сессия отозвана |
| `PATCH /api/v1/auth/me` | Bearer, поля профиля | Обновлённый профиль |
| `POST /api/v1/auth/password` | Bearer, `current_password`, `new_password` | `204`, повторный вход на всех устройствах |
| `GET /api/v1/admin/me` | Bearer администратора | Профиль, для зрителя `403` |

### Админ-панель

`/admin` показывает сводку по фильмам. На `/admin/analytics` доступны фильтры, график по дням и детализация. Даты относятся к началу сеанса в Кирове. Заполняемость учитывает проходы и вместимость завершённых сеансов.

| Страница | GET относительно `/api/v1/admin` | Фильтры |
|---|---|---|
| `/admin/users` | `/users` | `q` по имени или почте, `role=viewer` или `admin` |
| `/admin/audit` | `/audit` | `admin` по почте, `action`, даты `from` и `to` включительно |

Оба списка доступны администратору для чтения. Ответ содержит до 26 строк по убыванию ID. Показывайте 25 строк, при наличии 26-й запрашивайте продолжение с `before`, равным ID 25-й строки. События редактора записываются в одной транзакции с изменением. Исторические действия до включения аудита редактора не восстанавливаются.

Поля профиля — `full_name` (до 150 символов), `phone` (7–15 цифр с необязательным `+`), `notify_enabled` (boolean). Пустая строка очищает имя или телефон. Пропущенные поля сохраняются.

Создание нового администратора после получения согласия на обработку данных (Bash). Существующая учётная запись не изменится.

```bash
read -rs -p 'Пароль: ' password
printf '%s\n' "$password" | docker compose exec -T api api create-admin admin@example.org
unset password
```

Redis ограничивает вход, регистрацию и смену пароля отдельно до 10 запросов за минуту на IP. Остальные маршруты v1 делят лимит 120. API принимает IP от Caddy, порт API напрямую не публикуйте. Ошибки обработчиков — JSON вида `{"error":"Unauthorized"}`.

JWT действует 15 минут. Refresh хранится в Secure HttpOnly cookie 30 дней с последнего обновления. Выполняйте один refresh за раз.

Без `JWT_SECRET` API генерирует ключ при старте. После перезапуска обновите JWT через refresh. Для постоянного ключа задайте в `.env` результат `openssl rand -hex 32`.

## Бэкапы PostgreSQL

`backup` запускает `pg_dump` при старте и каждые 24 часа. Срок хранения в закрытом бакете `backups` — 30 дней.

```bash
make backup
docker compose exec backup mc ls local/backups/postgres/
```

Для восстановления замените имя архива в примере. База `cinema_restore` должна отсутствовать.

```bash
docker compose exec backup bash -euo pipefail -c '
  createdb cinema_restore
  mc cat local/backups/postgres/YYYYMMDDTHHMMSSZ.dump | pg_restore -e -d cinema_restore
  psql -d cinema_restore -c "SELECT * FROM schema_migrations"
'
```

Бакет `media` публичный через `/media/<ключ>`. Дампы не содержат медиафайлов. PostgreSQL и MinIO находятся на одном хосте, поэтому храните внешнюю копию отдельно.

## Деплой

GitHub Actions собирает образы на Linux x86-64 и запускает интеграционные тесты с `compose.ghcr.yaml`. После успешных проверок на `dev` и `master` задание `publish` отправляет в GHCR те же образы без пересборки. В PR и ветках `feature/**` публикация отключена.

- Образы лежат в `ghcr.io/kanashiii111/cinema-hall/{api,web,minio,backup}`. Сервисы `storage-init` и `backup` используют один образ.
- Тег имеет формат `<полный SHA коммита>-<ID запуска Actions>`. Точные адреса есть в Summary запуска.
- Для публикации и загрузки используется временный `GITHUB_TOKEN`. Пароль GHCR в файле окружения не нужен.

Для деплоя откройте **GitHub Actions → CI → Run workflow**, выберите ветку и соответствующий `target`. После тестов и публикации runner на VPS скачает образы и выполнит `up --no-build`. Обычный push не обновляет VPS. Локальный `make up` по-прежнему собирает проект из исходников.

| Ветка | target / GitHub Environment | Метки runner | Конфигурация на сервере |
| --- | --- | --- | --- |
| `dev` | `staging` | `self-hosted, linux, staging` | `/etc/cinema-hall/staging.env` |
| `master` | `production` | `self-hosted, linux, production` | `/etc/cinema-hall/production.env` |

Для каждого окружения используйте отдельный Linux-сервер x86-64 с Docker, Compose с поддержкой `!reset` и выделенным runner. Ограничьте доступ к runner и разрешённые ветки в Environment. Проверьте доступ к GHCR и Docker Hub. [Проверка после деплоя](docs/deployment.md).

Перед первым запуском скопируйте `.env.example` в файл окружения, замените пароли и дайте runner доступ на чтение. Настройте DNS, откройте TCP 80 и 443 и укажите домен без схемы.

```dotenv
SITE_HOST=cinema.example.org
HTTP_BIND=0.0.0.0:80
HTTPS_BIND=0.0.0.0:443
```

Caddy получает сертификат автоматически. Grafana доступна через SSH-туннель. При пересоздании контейнеров возможен короткий простой.
