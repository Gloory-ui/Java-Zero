# Архитектура Java-Zero Coursework

## Назначение

Учебный контур позволяет создавать пользователей, назначать им учебные задачи,
менять статус задач и получать уведомления о завершении. Контур запускается
локально через Docker Compose и не является частью продакшен-сайта Java-Zero.

## C4 Level 1 — Context

Основной пользователь — студент или преподаватель. Он работает с Java-Zero
Coursework через браузер, Postman или curl. Система рассматривается как единый
«чёрный ящик»: принимает HTTP-запросы, управляет учебными сущностями и сохраняет
данные. Исходный код хранится в GitHub-репозитории Java-Zero. Продакшен-сайт
показан отдельно, чтобы явно зафиксировать отсутствие runtime-зависимости.

## C4 Level 2 — Container

- **API Gateway / Nginx** — единственная внешняя точка `localhost:18080`;
- **Users Service / Java 21** — CRUD пользователей;
- **Learning Service / Java 21** — CRUD задач и координация сценария;
- **Notifications Service / Java 21** — уведомления и их логирование;
- **PostgreSQL 16** — источник истины для всех учебных данных;
- **Redis 7** — необязательный для корректности кэш отдельных задач;
- **Docker network** — внутренняя сеть, где сервисы доступны по DNS-именам.

API Gateway маршрутизирует пути по сервисам. Learning Service проверяет
пользователя через Users Service и вызывает Notifications Service при статусе
`COMPLETED`. PostgreSQL не публикуется на хост. Redis хранит ключи `task:{id}` с
TTL 120 секунд; при ошибке кэша чтение выполняется из PostgreSQL.

## C4 Level 3 — Component: Learning Service

- **HTTP Handler** — принимает JSON и формирует HTTP-ответы;
- **Task Service** — проверяет входные данные и выполняет сценарий;
- **Task Repository** — изолирует JDBC/SQL;
- **Users HTTP Client** — проверяет существование пользователя;
- **Notifications HTTP Client** — отправляет событие завершения;
- **Redis Cache Adapter** — реализует cache-aside и инвалидацию.

Поток создания: Gateway → HTTP Handler → Task Service → Users Client → Users
Service; затем Task Repository → PostgreSQL.

Поток завершения: Gateway → HTTP Handler → Task Service → Task Repository;
после фиксации статуса Task Service → Notifications Client → Notifications
Service. Кэш задачи обновляется.

## Архитектурные решения

1. **Малые изолированные сервисы.** У каждого своя папка, процесс, образ и API.
2. **Один PostgreSQL для учебной работы.** Это соответствует заданию и упрощает
   запуск; границы ответственности всё равно показаны отдельными таблицами.
3. **API Gateway вместо Load Balancer.** Нужна маршрутизация разных URL к разным
   сервисам, а не распределение нагрузки между копиями одного сервиса.
4. **Redis как cache-aside.** Ускоряет повторное чтение, но не становится
   источником истины и не ломает API при недоступности.
5. **Environment-конфигурация.** Имена хостов, порты и параметры БД не зашиты в
   коде продакшен-значениями.
6. **Named volume.** Жизненный цикл данных PostgreSQL отделён от контейнера.

## Форматы

- `architecture.drawio` — редактируемый источник с тремя страницами;
- `01-context.svg` / `.png` — Context;
- `02-container.svg` / `.png` — Container;
- `03-component.svg` / `.png` — Component;
- `architecture.pdf` — три схемы в одном PDF.
