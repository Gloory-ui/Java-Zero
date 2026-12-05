# Java-Zero: учебный DevOps-контур

Это отдельная учебная система для четырёх заданий: **Контейнер**, **Docker Compose**,
**Архитектура** и **Финальный проект**. Она связана с темой Java-Zero, но не
заменяет и не перенастраивает работающий сайт.

## Изоляция от рабочего сайта

- все файлы находятся в `coursework/devops-java-zero`;
- используется отдельный Compose-проект `java-zero-coursework`;
- наружу открыт только локальный порт `18080`;
- база хранится в отдельном volume `java-zero-coursework-db-data`;
- корневые `Dockerfile` и `docker-compose.yml` продакшена не изменяются;
- учебные контейнеры не используются при развёртывании сайта в Yandex Cloud.

## Что реализовано

| Компонент | Ответственность | API |
|---|---|---|
| API Gateway (Nginx) | единая входная точка и маршрутизация | `http://localhost:18080` |
| users-service (Java 21) | CRUD пользователей | `/users` |
| learning-service (Java 21) | CRUD учебных задач и межсервисная логика | `/tasks` |
| notifications-service (Java 21) | хранение и логирование уведомлений | `/notifications` |
| PostgreSQL 16 | единая учебная база данных | только внутренняя сеть Compose |
| Redis 7 | кэш чтения отдельных учебных задач (TTL 120 секунд) | только внутренняя сеть Compose |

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

Откройте PowerShell в этой папке:

```powershell
cd C:\Kogo\Java-Zero\coursework\devops-java-zero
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

## Задание 1: отдельный Docker-контейнер

Для демонстрации одного контейнера соберите и запустите `users-service`. Endpoint
`/health` проверяет сам процесс и не требует базы данных:

```powershell
docker build -t java-zero-users:coursework .\users-service
docker run --name java-zero-users-demo --rm -d -p 8080:8080 java-zero-users:coursework
docker ps
curl.exe http://localhost:8080/health
docker logs java-zero-users-demo
docker stop java-zero-users-demo
```

`users-service/Dockerfile` содержит `FROM`, `WORKDIR`, `COPY`, `RUN`, `EXPOSE`,
`HEALTHCHECK` и `ENTRYPOINT`. Образ собирается в Maven-слое, а запускается в
облегчённом JRE-слое.

## Задание 2: Docker Compose + PostgreSQL

Файл `docker-compose.yml` запускает API и PostgreSQL как разные сервисы. Внутри
сети Compose хост базы называется `db`, а не `localhost`. `depends_on` с
`condition: service_healthy` не даёт API стартовать раньше готовности базы.

Именованный volume:

```yaml
volumes:
  db_data:
    name: java-zero-coursework-db-data
```

Поэтому обычный `docker compose down` удаляет контейнеры, но не данные. Команда
`docker compose down -v` удалит и volume — при демонстрации сохранения её не
использовать.

Команды проверки:

```powershell
docker compose up -d --build
docker compose ps
docker compose logs learning-service
docker compose down
docker compose up -d
curl.exe http://localhost:18080/tasks
```

## Задание 3: архитектура C4

Материалы находятся в `docs/architecture`:

- `architecture.drawio` — редактируемый исходник с тремя страницами;
- `01-context.png`, `02-container.png`, `03-component.png` — экспорт для просмотра;
- `architecture.pdf` — все уровни в одном PDF;
- `architecture.md` — описание уровней и решений.

## Задание 4: финальный проект

Требование «минимум 3 сервиса + PostgreSQL» выполняют три Java-сервиса выше.
У каждого отдельная папка, API, ответственность и Dockerfile. Nginx — единая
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

Данные сохранятся. Полностью удалить только учебные данные можно отдельной
командой `docker compose down -v`, но для проверки persistence она не подходит.

## Подготовка к защите

- [Задание 1 — Контейнер](docs/defense/01-container.md)
- [Задание 2 — Compose и PostgreSQL](docs/defense/02-compose.md)
- [Задание 3 — Архитектура C4](docs/defense/03-architecture.md)
- [Задание 4 — Финальный проект](docs/defense/04-final-project.md)
- [Короткая шпаргалка демонстрации](docs/defense/CHEATSHEET.md)
- [Матрица соответствия всем критериям](docs/requirements-matrix.md)
