# Защита 1: Контейнер

## Что показать преподавателю

1. Исходный API `users-service` и endpoint `GET /health`.
2. `users-service/Dockerfile`.
3. Успешный `docker build`.
4. Запущенный контейнер и проброс `8080:8080`.
5. Ответ API, `docker ps` и `docker logs`.

## Что нужно понимать

- **Образ** — неизменяемый шаблон с приложением и его зависимостями.
- **Контейнер** — запущенный экземпляр образа.
- **Dockerfile** — рецепт сборки образа.
- `EXPOSE 8080` документирует внутренний порт, но сам его наружу не открывает.
- `-p 8080:8080` связывает порт компьютера с портом контейнера.
- `ENTRYPOINT` фиксирует основную программу контейнера. В проекте это
  `java -jar /app/app.jar`.
- Multi-stage build не переносит Maven и исходники в итоговый runtime-образ.

## Разбор Dockerfile своими словами

1. `FROM maven... AS builder` — слой сборки с Maven и JDK.
2. `WORKDIR /workspace` — рабочая папка сборки.
3. `COPY pom.xml` и `dependency:go-offline` — зависимости кэшируются отдельно.
4. `COPY src` и `mvn package` — компиляция fat JAR.
5. Второй `FROM eclipse-temurin...jre` — чистый слой запуска.
6. Создаётся непривилегированный пользователь `app`.
7. JAR копируется из builder-слоя.
8. `HEALTHCHECK` проверяет `/health`.
9. `ENTRYPOINT` всегда запускает Java-приложение.

`CMD` в этом Dockerfile не нужен: приложению не нужны параметры по умолчанию.
Главное отличие: `ENTRYPOINT` задаёт исполняемую программу, а `CMD` обычно задаёт
изменяемые аргументы или команду по умолчанию.

## Репетиция демонстрации

```powershell
cd C:\Kogo\Java-Zero\coursework\devops-java-zero
docker build -t java-zero-users:coursework .\users-service
docker run --name java-zero-users-demo --rm -d -p 8080:8080 java-zero-users:coursework
docker ps
curl.exe http://localhost:8080/health
docker logs java-zero-users-demo
docker stop java-zero-users-demo
```

Ожидайте JSON со статусом `ok`, строку контейнера в `docker ps` и строки
`GET /health` в логах.

## Возможные вопросы

**Почему `/health` работает без БД?**  Это liveness-проверка самого процесса для
первого задания. В Compose endpoint `/ready` отдельно проверяет PostgreSQL перед
тем, как сервис считается готовым принимать CRUD-запросы.

**Почему не копируем Maven в runtime?**  Maven нужен только при сборке. Без него
образ меньше и содержит меньше лишних компонентов.

**Что произойдёт без `-p`?**  Приложение будет доступно другим контейнерам в сети,
но не по `localhost:8080` на компьютере.

**Где посмотреть ошибку запуска?**  `docker logs java-zero-users-demo`.

**Как проверить процесс?**  `docker ps`; все контейнеры, включая остановленные,
показывает `docker ps -a`.

## Практика перед защитой

Без подсказки выполните: собрать образ, запустить контейнер, получить `/health`,
показать логи, остановить контейнер. Затем вслух объясните каждую строку
Dockerfile. Если можете сделать это два раза подряд — практическая часть готова.
