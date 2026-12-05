# Доказательства проверки

Проверки выполнены локально **5 декабря 2026 года** на Docker Engine 29.7.2 и
Docker Compose v5.5.0.

- `01-build.txt` — сборка Java-образов;
- `02-compose-ps.txt` — все контейнеры и health status;
- `03-crud-and-integration.txt` — CRUD и межсервисное взаимодействие;
- `04-persistence.txt` — сохранение PostgreSQL-данных после `down`/`up`;
- `05-logs.txt` — фрагмент логов Learning Service и Redis cache hit.
- `06-single-container.txt` — автономный `docker run`, API, `docker ps`, logs.

Это текстовый вариант подтверждения, разрешённый заданием. При необходимости на
защите те же команды можно выполнить вживую или сделать скриншоты терминала.
