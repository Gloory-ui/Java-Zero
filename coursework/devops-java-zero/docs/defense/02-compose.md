# Защита 2: Docker Compose и PostgreSQL

## Что показать преподавателю

1. `docker-compose.yml`: API, `db`, environment, сеть и `db_data`.
2. `docker compose up -d --build` и `docker compose ps`.
3. CRUD: GET, POST, PUT, DELETE.
4. Подключение Java API к хосту `db`, а не `localhost`.
5. `docker compose logs`.
6. Данные остаются после `docker compose down` и нового `up`.

## Что нужно понимать

- Compose описывает систему контейнеров декларативно в YAML.
- Все сервисы одной Compose-системы видят друг друга по имени сервиса через DNS.
- Внутри `learning-service` адрес БД — `db:5432`. `localhost` означал бы сам
  контейнер learning-service.
- `depends_on` задаёт зависимости запуска. Условие `service_healthy` ждёт
  успешного healthcheck, а не только запущенного процесса.
- Named volume живёт отдельно от контейнера, поэтому пересоздание контейнера БД
  не удаляет данные.
- Environment отделяет конфигурацию от кода.

## Репетиция демонстрации

```powershell
cd C:\Kogo\Java-Zero\coursework\devops-java-zero
Copy-Item .env.example .env -ErrorAction SilentlyContinue
docker compose up -d --build
docker compose ps
.\scripts\verify.ps1
docker compose logs --tail 30 learning-service
.\scripts\verify-persistence.ps1
```

В `docker compose ps` должны быть `db`, `redis`, три Java-сервиса и `api-gateway`.
Проверочный скрипт печатает строки `[PASS]`. Скрипт persistence запоминает id
задачи, пересоздаёт контейнеры и находит тот же id после запуска.

## Как вручную объяснить CRUD

- Create — `POST /users` и `POST /tasks`.
- Read — `GET /users`, `GET /tasks`.
- Update — `PUT /users/{id}`, `PUT /tasks/{id}`.
- Delete — `DELETE /users/{id}`, `DELETE /tasks/{id}`.

PostgreSQL работает отдельным сервисом на образе `postgres:16-alpine`. SQLite не
используется.

## Возможные вопросы

**Почему `depends_on` недостаточно без healthcheck?**  Процесс PostgreSQL может
быть запущен, пока база ещё инициализируется. Healthcheck проверяет готовность
принимать соединения.

**Что делает `docker compose down`?**  Останавливает и удаляет контейнеры и сеть,
но сохраняет named volume.

**Чем опасен `docker compose down -v`?**  Флаг `-v` удаляет named volume вместе с
данными. Для демонстрации сохранения его использовать нельзя.

**Где физически данные?**  Docker управляет volume
`java-zero-coursework-db-data`; внутри контейнера он подключён к
`/var/lib/postgresql/data`.

**Как посмотреть логи одного сервиса?**
`docker compose logs learning-service`.

**Почему пароль в `.env.example`?**  Это только локальная учебная конфигурация.
Реальный `.env` игнорируется Git. В продакшене секрет должен храниться в
секрет-хранилище/переменной окружения.

## Практика перед защитой

1. Создайте пользователя и задачу через curl.
2. Получите их через GET.
3. Обновите задачу.
4. Выполните `down`, затем `up -d`.
5. Снова сделайте GET и покажите ту же запись.
6. Откройте логи и найдите межсервисный вызов.
