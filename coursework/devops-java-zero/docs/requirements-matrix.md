# Матрица соответствия заданиям

## 1. Контейнер — 10/10 по заявленным критериям

| Требование | Где выполнено / как доказать |
|---|---|
| API по теме проекта | `users-service`, `GET /health`, CRUD `/users` |
| Dockerfile | `users-service/Dockerfile` |
| `docker build` | команда в README, результат в `evidence/01-build.txt` |
| `docker run -p` | `-p 8080:8080`, один автономный контейнер |
| `docker ps` | команда в README и пособии к защите |
| запрос к API | `curl.exe http://localhost:8080/health` |
| `docker logs` | `docker logs java-zero-users-demo` |
| README/отчёт | README + `defense/01-container.md` + evidence |

## 2. Docker Compose — 10/10 по заявленным критериям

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

## 3. Архитектура — 10/10 по заявленным критериям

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
| пояснение выбора | `architecture.md`, `defense/03-architecture.md` |

## 4. Финальный проект — 55/55 по заявленным критериям

| Критерий | Баллы | Где выполнено |
|---|---:|---|
| Идея и сценарий | 5 | пользователь → задача → завершение → уведомление |
| Минимум 3 сервиса | 10 | users, learning, notifications |
| Взаимодействие сервисов | 5 | learning → users/notifications по HTTP |
| PostgreSQL и persistence | 5 | отдельный `db`, volume `db_data`, persistence test |
| Dockerfile | 5 | отдельный у всех трёх Java-сервисов |
| Docker Compose | 10 | сервисы, DB, Redis, Gateway, сеть, env, healthchecks |
| Архитектура C4 | 5 | Context, Container, Component без смешения уровней |
| README | 5 | описание, API, запуск, проверка, логи, остановка |
| Проверка результата | 5 | automated CRUD/integration/persistence + evidence |

## Что не затрагивает продакшен

- корневые `Dockerfile` и `docker-compose.yml` не изменены;
- учебный каталог добавлен в корневой `.dockerignore`;
- наружный учебный порт — только `18080`;
- имена сети/volume начинаются с `java-zero-coursework`;
- рабочий сайт проверен отдельно и ответил HTTP 200;
- штатный `npm run check` прошёл: 20 test files, 151 tests.
