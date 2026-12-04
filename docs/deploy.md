# Деплой в Yandex Cloud

Java-Zero развёрнут в отдельном облаке `java-zero` в Yandex Cloud. Основной адрес —
`https://java.kogostore.ru`; приложение, PostgreSQL, медиафайлы и AI-ментор больше не зависят от Render,
Supabase или Gemini.

Полная инструкция по созданию ресурсов, заполнению `.env`, первому запуску и настройке DNS находится в
[deploy-yandex-cloud.md](deploy-yandex-cloud.md).

## Состав продакшена

- приложение Next.js запускается в Docker;
- пользовательские данные хранятся в PostgreSQL, схема создаётся из `db/schema.sql`;
- аватары и баннеры загружаются в Yandex Object Storage по S3 API;
- AI-ментор обращается к Yandex AI Studio;
- Caddy принимает запросы на домене и выпускает TLS-сертификат;
- регистрационные и восстановительные коды отправляются через SMTP.

## Обязательные секреты

Не добавляй реальные значения в Git. Скопируй `.env.example` в `.env` на сервере и заполни как минимум:

```dotenv
POSTGRES_PASSWORD=
JWT_SECRET=
NEXT_PUBLIC_SITE_URL=https://java.kogostore.ru
SITE_DOMAIN=java.kogostore.ru
YANDEX_AI_API_KEY=
YANDEX_FOLDER_ID=
SMTP_HOST=
SMTP_USER=
SMTP_PASS=
SMTP_FROM=
S3_BUCKET=
S3_ACCESS_KEY_ID=
S3_SECRET_ACCESS_KEY=
S3_PUBLIC_URL=
NEXT_PUBLIC_YANDEX_CLIENT_ID=
YANDEX_CLIENT_SECRET=
```

## Проверки перед переключением DNS

```bash
npm ci
npm run check
npm run content:check
npm run build
```

После запуска проверь главную, этап курса, регистрацию и письмо с кодом, синхронизацию прогресса, загрузку
аватара, вход через Яндекс, админку и AI-ментора. Render и Supabase больше не участвуют в работе production;
старые ресурсы можно удалить после успешной проверки домена и резервной копии PostgreSQL.
