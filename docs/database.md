# База данных СинемаХолл

PostgreSQL 16, схема public, версия 6. Источник структуры — [миграции](../api/migrations). Идентификаторы id имеют тип bigint и генерируются базой. Время хранится в timestamptz, в интерфейсе используется Europe/Kirov. Цены в рублях с двумя знаками после запятой. Стрелки обозначают внешние ключи, без уточнения ссылки ведут на id.

## Связи

```mermaid
erDiagram
  users ||--o{ refresh_tokens : sessions
  users ||--o{ orders : places
  users ||--o{ seat_holds : reserves
  cinemas ||--o{ halls : contains
  halls ||--o{ seats : contains
  halls ||--o{ screenings : hosts
  movies ||--o{ screenings : shown
  movies ||--o{ movie_genres : classified
  genres ||--o{ movie_genres : includes
  screenings ||--o{ orders : booked
  screenings ||--o{ seat_holds : locks
  seats ||--o{ seat_holds : held
  orders ||--o{ tickets : issues
  seats ||--o{ tickets : assigned
  tickets ||--o{ ticket_cancellations : requests
  tickets ||--o| ticket_exchanges : original
  tickets ||--o| ticket_exchanges : replacement
  users ||--o{ ticket_exchanges : exchanges
  users ||--o{ audit_log : acts
  tickets ||--o{ ticket_status_changes : changes
  orders ||--o{ order_status_changes : changes
```

## Справочники и учётные записи

| Таблица | Поля и ограничения |
|---|---|
| users | id, уникальный email, password_hash, role (viewer или admin), необязательные full_name и phone. consent_pd_at — время согласия, created_at — регистрации. hide_qr и hide_history управляют отображением билетов. notify_enabled хранит старую настройку, рассылок нет |
| refresh_tokens | id, user_id → users, уникальный token_hash, expires_at — срок действия, revoked_at — время отзыва или NULL |
| cinemas | id, name, city, address — название, город, адрес |
| halls | id, cinema_id → cinemas, name — название зала |
| seats | id, hall_id → halls, положительные row_no и seat_no, seat_type (standard или vip). Координаты уникальны в зале |
| movies | id, title, description, trailer_url и poster_key (оба допускают NULL), rating от 0 до 10, age_limit ≥ 0, duration_min > 0, is_published — видимость на афише |
| genres | id, уникальное name |
| movie_genres | Составной первичный ключ из movie_id → movies и genre_id → genres |
| screenings | id, movie_id → movies, hall_id → halls, starts_at < ends_at, status (scheduled или cancelled), base_price numeric(10,2) ≥ 0. Для запланированных показов в одном зале исключено пересечение полуоткрытых интервалов [начало, конец) |

## Бронирование и история

| Таблица | Поля и ограничения |
|---|---|
| seat_holds | Первичный ключ (screening_id, seat_id), hall_id, user_id → users, checkout_id объединяет места, screening_revision хранит версию сеанса, expires_at задаёт срок. Бронь не выпускает билет |
| orders | id, user_id → users, screening_id → screenings, status (confirmed, cancelled, exchanged), уникальный qr_token, created_at, total_amount numeric(16,2) ≥ 0. Уникальный checkout_id допускает NULL для переноса на другой показ |
| tickets | id, order_id, screening_id → screenings, seat_id → seats, hall_id, status (valid, used, cancelled, exchanged), issued_at, price numeric(10,2) ≥ 0. Ссылка (order_id, screening_id) → orders(id, screening_id) не позволяет смешать показы |
| ticket_cancellations | id, ticket_id → tickets, processed_by → users, status, reason, decision_comment, created_at и decided_at. Только одна pending на билет. Для approved и rejected нужны сотрудник и время, для withdrawn сотрудник отсутствует |
| ticket_exchanges | id, old_ticket_id и new_ticket_id → tickets, user_id → users, request_id UUID, created_at. Старый и новый билеты различаются и уникальны в своих столбцах. Пара (user_id, request_id) уникальна |
| order_status_changes | id, order_id → orders, from_status, to_status, changed_at, changed_by → users, reason. Исходный статус при создании отсутствует |
| ticket_status_changes | id, ticket_id → tickets, from_status, to_status, changed_at, changed_by → users, reason. История сохраняется отдельно от текущего статуса |
| audit_log | id, admin_id → users, action, entity, entity_id, details jsonb, created_at. Тип объекта определяет смысл entity_id, общего внешнего ключа для разных таблиц нет |

В tickets и seat_holds составные ссылки (screening_id, hall_id) → screenings(id, hall_id) и (seat_id, hall_id) → seats(id, hall_id) связывают место с залом показа. Частичный уникальный индекс ux_tickets_screening_seat_active учитывает valid и used. Возврат или обмен снимает прежнее место с учёта. Для отчёта суммируются цены действующих и использованных билетов, исходный итог заказа сохраняется.

## Проверка и обслуживание

`make test-schema` поднимает отдельную БД, проверяет миграции в обе стороны и целостность данных. Служебная таблица schema_migrations содержит version и dirty. При обновлении существующей базы версии 1 перед миграцией 2 требуются фактические исторические цены. См. [разбор схемы](schema-review.md).

Миграция 6 добавляет индексы для последней заявки по билету, диапазона дат запланированных сеансов и выборки билетов с ценами по сеансу. Чтобы сравнить планы, выполните на копии базы с реальным распределением данных до и после обновления:

```sql
ANALYZE screenings;
ANALYZE tickets;
ANALYZE ticket_cancellations;
EXPLAIN (ANALYZE, BUFFERS) SELECT id FROM screenings
 WHERE status='scheduled' AND starts_at>=current_date AND starts_at<current_date+7;
EXPLAIN (ANALYZE, BUFFERS) SELECT status,decision_comment FROM ticket_cancellations
 WHERE ticket_id=1 ORDER BY id DESC LIMIT 1;
EXPLAIN (ANALYZE, BUFFERS) SELECT status,count(*),sum(price)
 FROM tickets WHERE screening_id=1 GROUP BY status;
```

Подставьте существующие ID. Сравнивайте время выполнения, число прочитанных блоков и фактическое число строк. На маленьких таблицах PostgreSQL может предпочесть последовательное чтение.
