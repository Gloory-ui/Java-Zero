# Вход и регистрация

Авторизация Java-Zero работает на собственных маршрутах Next.js и PostgreSQL. Supabase Auth больше не
используется. Пароли хэшируются на сервере, браузер получает короткоживущий access JWT и refresh-токен.

Доступны:

- ник или почта + пароль;
- регистрация и сброс пароля с 6-значным кодом из письма;
- вход через Яндекс ID.

GitHub и Google в текущей конфигурации отключены.

## Переменные окружения

```dotenv
DATABASE_URL=postgres://javazero:ПАРОЛЬ@db:5432/javazero
JWT_SECRET=<случайная строка не короче 32 символов>

SMTP_HOST=smtp.timeweb.ru
SMTP_PORT=465
SMTP_SECURE=true
SMTP_USER=<адрес ящика>
SMTP_PASS=<пароль приложения>
SMTP_FROM="Java-Zero <адрес ящика>"

NEXT_PUBLIC_SITE_URL=https://java.kogostore.ru
NEXT_PUBLIC_YANDEX_CLIENT_ID=<Client ID>
YANDEX_CLIENT_SECRET=<Client secret>
```

Без `DATABASE_URL` и `JWT_SECRET` аккаунты отключены. Без SMTP вход существующего пользователя работает, но
нельзя завершить регистрацию или восстановить пароль. Секреты должны оставаться только на сервере.

## Почтовый ящик

Для Java-Zero создан отдельный ящик `noreply@kogostore.ru` в Timeweb. Используются `smtp.timeweb.ru`, порт
`465` и TLS. `SMTP_FROM` укажи с тем же адресом, что и `SMTP_USER`.

После настройки зарегистрируй тестовый аккаунт и убедись, что код приходит, содержит ровно 6 цифр и не попадает
в спам.

## Приложение Яндекс ID

1. Открой [oauth.yandex.ru/client/new](https://oauth.yandex.ru/client/new), тип «Веб-сервисы».
2. Добавь Redirect URI `https://java.kogostore.ru/api/auth/yandex/callback`.
3. Для локальной разработки добавь `http://localhost:3000/api/auth/yandex/callback`.
4. Разреши доступ к адресу почты, логину/имени и портрету.
5. Запиши Client ID и Client secret в переменные окружения и перезапусти приложение.

## Как устроен поток

- `POST /api/auth/signup` создаёт неподтверждённого пользователя и отправляет код.
- `POST /api/auth/verify` проверяет код, подтверждает почту и возвращает токены.
- `POST /api/auth/login` принимает почту или ник и пароль.
- `POST /api/auth/reset` отправляет/проверяет код и сохраняет новый пароль.
- `POST /api/auth/refresh` обновляет пару токенов.
- `/api/auth/yandex` и `/api/auth/yandex/callback` выполняют OAuth-вход.
- `/api/sync` загружает и сохраняет прогресс вошедшего пользователя.

Сессия хранится в `localStorage` под ключом `java-zero-auth`. Защищённые запросы передают access-токен в
`Authorization: Bearer …`; при истечении приложение один раз обновляет его по refresh-токену.
