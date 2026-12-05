# Java-Zero: Docker-инфраструктура сервисов

Система управляет пользователями, задачами и уведомлениями. Она состоит из трёх
Java-сервисов, Nginx API Gateway, PostgreSQL и Redis и запускается одной командой
через Docker Compose.

## Что реализовано

| Компонент | Ответственность | API |
|---|---|---|
| API Gateway (Nginx) | единая входная точка и маршрутизация | `http://localhost:18080` |
| users-service (Java 21) | CRUD пользователей | `/users` |
| learning-service (Java 21) | CRUD задач и межсервисная логика | `/tasks` |
| notifications-service (Java 21) | хранение и логирование уведомлений | `/notifications` |
| PostgreSQL 16 | основная база данных | только внутренняя сеть Compose |
| Redis 7 | кэш чтения отдельных задач (TTL 120 секунд) | только внутренняя сеть Compose |

Сценарий взаимодействия: `learning-service` проверяет пользователя через HTTP в
`users-service`. При переводе задачи в `COMPLETED` он вызывает
`notifications-service`, который сохраняет уведомление в PostgreSQL.

## Требования

- Docker Desktop с запущенным Docker Engine;
- Docker Compose v2+ (`docker compose`);
- PowerShell 5+ для автоматической проверки либо `curl` для ручной проверки.

Maven и Java на компьютере устанавливать не обязательно: сборка выполняется в
multi-stage Dockerfile.

## Быстрый запуск

Откройте PowerShell в папке с `docker-compose.yml`:

```powershell
Copy-Item .env.example .env
docker compose up -d --build
docker compose ps
Invoke-RestMethod http://localhost:18080/health
```

Ожидается шесть контейнеров со статусом `healthy` и ответ:

```json
{"status":"ok","service":"api-gateway"}
```

Полная автоматическая проверка:

```powershell
.\scripts\verify.ps1
```

Проверка сохранения данных после пересоздания контейнеров:

```powershell
.\scripts\verify-persistence.ps1
```

## Ручная CRUD-проверка через curl

В PowerShell используйте именно `curl.exe`, чтобы не вызвать старый alias
`Invoke-WebRequest`:

```powershell
curl.exe http://localhost:18080/health

curl.exe -X POST http://localhost:18080/users `
  -H "Content-Type: application/json" `
  -d '{"name":"Абду","email":"abdu@example.test"}'

curl.exe http://localhost:18080/users

curl.exe -X PUT http://localhost:18080/users/1 `
  -H "Content-Type: application/json" `
  -d '{"name":"Абду Студент","email":"abdu@example.test"}'

curl.exe -X POST http://localhost:18080/tasks `
  -H "Content-Type: application/json" `
  -d '{"userId":1,"title":"Изучить Docker"}'

curl.exe -X PUT http://localhost:18080/tasks/1 `
  -H "Content-Type: application/json" `
  -d '{"title":"Изучить Docker","status":"COMPLETED"}'

curl.exe http://localhost:18080/notifications
curl.exe -X DELETE http://localhost:18080/tasks/1
```

Идентификаторы в командах замените на значения из ответов `POST`.

## API

| Метод | Путь | Назначение |
|---|---|---|
| GET | `/health` | здоровье API Gateway |
| GET | `/users` | список пользователей |
| GET | `/users/{id}` | один пользователь |
| POST | `/users` | создать пользователя |
| PUT | `/users/{id}` | обновить пользователя |
| DELETE | `/users/{id}` | удалить пользователя |
| GET | `/tasks` | список задач |
| GET | `/tasks/{id}` | одна задача |
| POST | `/tasks` | создать задачу для существующего пользователя |
| PUT | `/tasks/{id}` | обновить название и статус |
| DELETE | `/tasks/{id}` | удалить задачу |
| GET | `/notifications` | список уведомлений |
| POST | `/notifications` | создать уведомление (обычно вызывается сервисом) |
| DELETE | `/notifications/{id}` | удалить уведомление |

Статусы задачи: `NEW`, `IN_PROGRESS`, `COMPLETED`.

## Запуск одного Docker-контейнера

Для автономного запуска одного контейнера соберите `users-service`. Endpoint
`/health` проверяет сам процесс и не требует базы данных:

```powershell
docker build -t java-zero-users:local .\users-service
docker run --name java-zero-users-demo --rm -d -p 8080:8080 java-zero-users:local
docker ps
curl.exe http://localhost:8080/health
docker logs java-zero-users-demo
docker stop java-zero-users-demo
```

`users-service/Dockerfile` содержит `FROM`, `WORKDIR`, `COPY`, `RUN`, `EXPOSE`,
`HEALTHCHECK` и `ENTRYPOINT`. Образ собирается в Maven-слое, а запускается в
облегчённом JRE-слое.

## Docker Compose + PostgreSQL

Файл `docker-compose.yml` запускает API и PostgreSQL как разные сервисы. Внутри
сети Compose хост базы называется `db`, а не `localhost`. `depends_on` с
`condition: service_healthy` не даёт API стартовать раньше готовности базы.

Именованный volume:

```yaml
volumes:
  db_data:
    name: java-zero-db-data
```

Поэтому обычный `docker compose down` удаляет контейнеры, но не данные. Команда
`docker compose down -v` удалит и volume, поэтому для сохранения данных этот
флаг использовать не следует.

Команды проверки:

```powershell
docker compose up -d --build
docker compose ps
docker compose logs learning-service
docker compose down
docker compose up -d
curl.exe http://localhost:18080/tasks
```

## Архитектура C4

Материалы находятся в `docs/architecture`:

- `architecture.drawio` — редактируемый исходник с тремя страницами;
- `01-context.png`, `02-container.png`, `03-component.png` — экспорт для просмотра;
- `architecture.pdf` — все уровни в одном PDF;
- `architecture.md` — описание уровней и решений.

## Полная конфигурация сервисов

Система включает три Java-сервиса и PostgreSQL. У каждого сервиса отдельная
папка, API, ответственность и Dockerfile. Nginx — единая
входная точка. Взаимодействие сервисов реально проверяется сценарием в
`scripts/verify.ps1`, а сохранение данных — `scripts/verify-persistence.ps1`.
Redis — реально используемый дополнительный компонент: `learning-service`
кэширует `GET /tasks/{id}` на 120 секунд и сбрасывает/обновляет кэш при изменении.

## Логи и диагностика

```powershell
docker compose ps
docker compose logs
docker compose logs users-service
docker compose logs learning-service
docker compose logs notifications-service
docker compose logs api-gateway
docker compose logs db
```

Каждый Java-сервис пишет в stdout запуск, HTTP-запросы, изменения сущностей и
межсервисные вызовы. Docker Compose собирает этот вывод через `docker compose logs`.

## Остановка

```powershell
docker compose down
```

Данные сохранятся. Полностью удалить данные вместе с volume можно командой
`docker compose down -v`.

## Дополнительная документация

- [Запуск контейнера](docs/guides/01-container.md)
- [Compose и PostgreSQL](docs/guides/02-compose.md)
- [Архитектура C4](docs/guides/03-architecture.md)
- [Полная система](docs/guides/04-final-project.md)
- [Краткий справочник](docs/guides/QUICK_REFERENCE.md)
- [Проверочный список проекта](docs/project-checklist.md)
