# Проверочный список проекта

## Запуск отдельного контейнера

| Требование | Где выполнено / как доказать |
|---|---|
| API по теме проекта | `users-service`, `GET /health`, CRUD `/users` |
| Dockerfile | `users-service/Dockerfile` |
| `docker build` | команда в README, результат в `evidence/01-build.txt` |
| `docker run -p` | `-p 8080:8080`, один автономный контейнер |
| `docker ps` | команда в README и руководстве по запуску |
| запрос к API | `curl.exe http://localhost:8080/health` |
| `docker logs` | `docker logs java-zero-users-demo` |
| Документация | README + `guides/01-container.md` + evidence |

## Docker Compose

| Требование | Где выполнено / как доказать |
|---|---|
| PostgreSQL отдельным сервисом | `docker-compose.yml`, сервис `db`, `postgres:16-alpine` |
| API подключается по имени `db` | `DB_HOST: db` |
| CRUD GET/POST/PUT/DELETE | `/users`, `/tasks`; `scripts/verify.ps1` |
| Dockerfile API | отдельный Dockerfile у каждого Java-сервиса |
| environment | все параметры БД и адреса сервисов в Compose |
| `depends_on` | зависимости с `condition: service_healthy` |
| named volume | `db_data:/var/lib/postgresql/data` |
| данные после перезапуска | `scripts/verify-persistence.ps1`, `evidence/04-persistence.txt` |
| `compose ps` и logs | evidence 02 и 05 |
| README/curl/Postman | README и импортируемая Postman-коллекция |

## Архитектура

| Требование | Где выполнено / как доказать |
|---|---|
| C4 Context | `architecture/01-context.*`, страница 1 drawio |
| C4 Container | `architecture/02-container.*`, страница 2 drawio |
| C4 Component | `architecture/03-component.*`, страница 3 drawio |
| PostgreSQL | виден на Container и Component |
| дополнительный компонент | реально работающий Redis 7 cache |
| входная точка | Nginx API Gateway |
| направления взаимодействия | стрелки HTTP/JSON, JDBC/SQL, RESP |
| редактируемый исходник | `architecture.drawio` |
| PNG/PDF | три PNG и `architecture.pdf` |
| пояснение выбора | `architecture.md`, `guides/03-architecture.md` |

## Полная система

| Проверка | Реализация |
|---|---|
| Сценарий | пользователь → задача → завершение → уведомление |
| Три сервиса | users, learning, notifications |
| Взаимодействие | learning → users/notifications по HTTP |
| PostgreSQL | отдельный `db`, volume `db_data`, persistence test |
| Dockerfile | отдельный у всех трёх Java-сервисов |
| Docker Compose | сервисы, DB, Redis, Gateway, сеть, env, healthchecks |
| Архитектура C4 | Context, Container, Component |
| README | описание, API, запуск, проверка, логи, остановка |
| Автопроверка | CRUD, интеграция сервисов и persistence |
