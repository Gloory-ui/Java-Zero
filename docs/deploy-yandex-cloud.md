# Java-Zero: полный переезд в Yandex Cloud

Эта инструкция относится только к проекту **Java-Zero**. Ресурсы MeetMarket не используются и не изменяются.

Целевая схема:

- домен и DNS: Timeweb, поддомен `java.kogostore.ru`;
- приложение: Docker на отдельной ВМ Yandex Compute Cloud;
- база: новый пустой PostgreSQL 16 на той же ВМ;
- HTTPS: Caddy с автоматическим сертификатом Let's Encrypt;
- медиа: Yandex Object Storage;
- AI-ментор: Yandex AI Studio / YandexGPT;
- письма с кодами: `noreply@kogostore.ru` в Timeweb;
- вход через Яндекс: существующее OAuth-приложение Java-Zero.

## 1. Уже созданные ресурсы

Повторно их создавать не нужно.

| Ресурс | Значение |
|---|---|
| Облако | `java-zero` |
| ID облака | `b1gcabbhelejc9fp6nmm` |
| Каталог | `prod` |
| ID каталога | `b1g2ir348ctrhspcahs4` |
| Бакет | `java-zero-media-kogo` |
| Сервисный аккаунт хранилища | `java-zero-storage`, роль `storage.uploader` |
| Сервисный аккаунт AI | `java-zero-ai`, роль `ai.languageModels.user` |
| Домен сайта | `java.kogostore.ru` |
| Почтовый ящик | `noreply@kogostore.ru` |

Сохранённые секреты понадобятся в `.env`:

- ID и секрет статического ключа Object Storage;
- API-ключ `java-zero-ai`;
- пароль почтового ящика;
- ClientID и Client secret приложения Яндекс ID.

Не отправляйте эти значения в чат и не добавляйте `.env` в Git.

## 2. Создать SSH-ключ на Windows

Откройте PowerShell:

```powershell
ssh-keygen -t ed25519 -C "java-zero-yandex" -f "$env:USERPROFILE\.ssh\java_zero_yc"
```

На вопрос о парольной фразе можно нажать Enter два раза или задать пароль. Будут созданы:

- закрытый ключ `C:\Users\<имя>\.ssh\java_zero_yc` — никому не передавать;
- открытый ключ `C:\Users\<имя>\.ssh\java_zero_yc.pub` — его нужно вставить в настройки ВМ.

Показать открытый ключ:

```powershell
Get-Content "$env:USERPROFILE\.ssh\java_zero_yc.pub"
```

Скопируйте всю строку, начинающуюся с `ssh-ed25519`.

## 3. Создать виртуальную машину

1. В консоли Yandex Cloud выберите облако **java-zero**, каталог **prod**. Не выбирайте `meetmarket`.
2. Откройте **Compute Cloud → Виртуальные машины → Создать ВМ**.
3. Укажите:
   - имя: `java-zero-prod`;
   - зона: любая доступная зона с подсетью сети `default`;
   - образ: **Ubuntu 24.04 LTS**;
   - загрузочный сетевой HDD: 15 ГБ;
   - vCPU: 2, гарантированная доля 20%;
   - RAM: 2 ГБ.
4. В сетевых настройках выберите сеть `default`, подсеть выбранной зоны и публичный IPv4.
5. Логин: `ubuntu`.
6. Вставьте открытый SSH-ключ из `java_zero_yc.pub`.
7. Сервисный аккаунт для ВМ не нужен: приложение использует отдельные ключи с минимальными правами.
8. Создайте ВМ, дождитесь `Running` и скопируйте публичный IPv4.
9. Откройте **Virtual Private Cloud → IP-адреса**, найдите адрес ВМ и сделайте его статическим.

## 4. Настроить группу безопасности

В группе безопасности ВМ нужны входящие правила:

| Назначение | Протокол | Порт | Источник |
|---|---:|---:|---|
| SSH | TCP | `22` | ваш внешний IP `/32`; временно можно `0.0.0.0/0` |
| HTTP | TCP | `80` | `0.0.0.0/0` |
| HTTPS | TCP | `443` | `0.0.0.0/0` |

Исходящий доступ в интернет оставьте разрешённым: он нужен для GitHub, Docker Hub, SMTP, S3 и Yandex AI Studio.

Порт PostgreSQL `5432` наружу не открывайте. База доступна только приложению внутри Docker-сети.

## 5. Направить поддомен на ВМ в Timeweb

Корневой домен, `www`, MX-записи почты и сервер Timeweb не изменяйте.

1. Откройте Timeweb → **Домены и поддомены → kogostore.ru → DNS**.
2. Создайте или измените запись:
   - тип: `A`;
   - имя: `java`;
   - значение: статический публичный IPv4 ВМ;
   - TTL: `300` или значение по умолчанию.
3. Не создавайте `AAAA`, если у ВМ нет публичного IPv6.

Проверка с Windows:

```powershell
Resolve-DnsName java.kogostore.ru -Type A
```

В ответе должен появиться IP новой ВМ. DNS иногда обновляется не сразу; HTTPS запускайте после появления правильного IP.

## 6. Подключиться к ВМ и установить Docker

В PowerShell подставьте IP:

```powershell
ssh -i "$env:USERPROFILE\.ssh\java_zero_yc" ubuntu@<IP_ВМ>
```

При первом подключении напишите `yes`. На ВМ:

```bash
sudo apt-get update
sudo apt-get install -y ca-certificates curl git
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker "$USER"
exit
```

Подключитесь повторно и проверьте:

```bash
docker --version
docker compose version
```

Обе команды должны работать без `sudo`.

Для экономичной ВМ с 2 ГБ RAM добавьте 2 ГБ swap: он нужен в основном во время первой Docker-сборки.

```bash
sudo fallocate -l 2G /swapfile
sudo chmod 600 /swapfile
sudo mkswap /swapfile
sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
free -h
```

В выводе `free -h` строка `Swap` должна показывать примерно `2.0Gi`.

## 7. Скачать Java-Zero

На ВМ:

```bash
git clone https://github.com/Gloory-ui/Java-Zero.git java-zero
cd java-zero
cp .env.example .env
test -f db/schema.sql && echo "schema.sql найден"
```

## 8. Создать серверные секреты

На ВМ выполните команды по очереди и сохраните результаты:

```bash
openssl rand -hex 24
openssl rand -base64 48
```

- первое, шестнадцатеричное значение — `POSTGRES_PASSWORD`;
- второе — `JWT_SECRET`.

## 9. Заполнить `.env`

Откройте файл:

```bash
nano .env
```

Вставьте значения вместо угловых скобок:

```env
# PostgreSQL на этой же ВМ
POSTGRES_PASSWORD=<ПЕРВОЕ_ЗНАЧЕНИЕ_OPENSSL>
DATABASE_URL=
PG_POOL_MAX=15

# Сессии
JWT_SECRET=<ВТОРОЕ_ЗНАЧЕНИЕ_OPENSSL>

# Домен и HTTPS
NEXT_PUBLIC_SITE_URL=https://java.kogostore.ru
SITE_DOMAIN=java.kogostore.ru
SITE_INDEX=true

# AI-ментор: сервисный аккаунт java-zero-ai
YANDEX_AI_API_KEY=<СОХРАНЕННЫЙ_API_КЛЮЧ_YANDEX_AI>
YANDEX_FOLDER_ID=b1g2ir348ctrhspcahs4

# Почта Timeweb
SMTP_HOST=smtp.timeweb.ru
SMTP_PORT=465
SMTP_SECURE=true
SMTP_USER=noreply@kogostore.ru
SMTP_PASS=<ПАРОЛЬ_ПОЧТОВОГО_ЯЩИКА>
SMTP_FROM="Java-Zero <noreply@kogostore.ru>"

# Yandex Object Storage
S3_ENDPOINT=https://storage.yandexcloud.net
S3_REGION=ru-central1
S3_BUCKET=java-zero-media-kogo
S3_ACCESS_KEY_ID=<ID_СТАТИЧЕСКОГО_КЛЮЧА>
S3_SECRET_ACCESS_KEY=<СЕКРЕТ_СТАТИЧЕСКОГО_КЛЮЧА>
S3_PUBLIC_URL=https://storage.yandexcloud.net/java-zero-media-kogo

# Вход через Яндекс ID
NEXT_PUBLIC_YANDEX_CLIENT_ID=<CLIENT_ID>
YANDEX_CLIENT_ID=<ТОТ_ЖЕ_CLIENT_ID>
YANDEX_CLIENT_SECRET=<CLIENT_SECRET>

# Синхронизация очков курса с новой БД
XP_CATALOG_SYNC=1
```

Сохранение в `nano`: `Ctrl+O`, Enter, затем `Ctrl+X`.

Если сохранённый пароль почты или другой внешний секрет содержит `$` или `#`, заключите всё значение
в одинарные кавычки, например `SMTP_PASS='значение$с#символами'`. Команда
`docker compose config --quiet` ниже проверит синтаксис, не выводя секреты.

Ограничьте доступ:

```bash
chmod 600 .env
```

Проверьте наличие обязательных переменных, не печатая значения:

```bash
for name in POSTGRES_PASSWORD JWT_SECRET YANDEX_AI_API_KEY YANDEX_FOLDER_ID SMTP_PASS S3_ACCESS_KEY_ID S3_SECRET_ACCESS_KEY NEXT_PUBLIC_YANDEX_CLIENT_ID YANDEX_CLIENT_SECRET; do
  grep -q "^${name}=.." .env && echo "OK ${name}" || echo "НЕТ ${name}"
done
```

## 10. Проверить Яндекс ID

В OAuth-приложении Java-Zero должен быть URI:

```text
https://java.kogostore.ru/api/auth/yandex/callback
```

Для разработки можно дополнительно оставить:

```text
http://localhost:3000/api/auth/yandex/callback
```

ClientID в `NEXT_PUBLIC_YANDEX_CLIENT_ID` и `YANDEX_CLIENT_ID` должен принадлежать этому приложению. Client secret хранится только в `YANDEX_CLIENT_SECRET`.

## 11. Первый запуск

На ВМ из `~/java-zero`:

```bash
docker compose config --quiet
docker compose up -d --build
```

Первый запуск:

1. соберёт production-образ Next.js;
2. создаст пустую базу `javazero`;
3. применит `db/schema.sql`;
4. запустит приложение;
5. выпустит HTTPS-сертификат для `java.kogostore.ru`.

Проверьте:

```bash
docker compose ps
docker compose logs --tail=200 db app caddy
```

У `db` и `app` должен быть статус `healthy`, у `caddy` — `Up`.

## 12. Проверить сайт

Откройте `https://java.kogostore.ru` и проверьте:

1. сайт открывается по HTTPS;
2. отсутствуют раздел «Группа» и КТ1–КТ3;
3. регистрация отправляет шестизначный код;
4. вход по коду и вход через Яндекс работают;
5. профиль и прогресс сохраняются после обновления;
6. загружаются аватар и баннер;
7. изображение открывается с `storage.yandexcloud.net/java-zero-media-kogo/...`;
8. AI-ментор отвечает на странице этапа.

Проверка с ВМ:

```bash
curl -I https://java.kogostore.ru
```

## 13. Назначить первого администратора

Сначала зарегистрируйтесь на сайте. Затем:

```bash
cd ~/java-zero
docker compose exec db psql -U javazero -d javazero
```

В `psql`:

```sql
select id, email, user_name from users order by created_at desc;

insert into admins (user_id)
select id from users where lower(email) = lower('ВАША_ПОЧТА')
on conflict do nothing;

select u.email, u.user_name
from admins a
join users u on u.id = a.user_id;
```

Выход: `\q`. После нового входа откройте `https://java.kogostore.ru/admin`.

## 14. Резервные копии

```bash
mkdir -p "$HOME/backups/java-zero"
docker compose exec -T db pg_dump -U javazero -d javazero -Fc > "$HOME/backups/java-zero/javazero-$(date +%F-%H%M).dump"
ls -lh "$HOME/backups/java-zero"
```

Дамп периодически скачивайте с ВМ или копируйте в отдельный закрытый бакет. Публичный бакет медиа для базы не используйте.

## 15. Обновление проекта

```bash
cd ~/java-zero
git pull --ff-only
docker compose up -d --build
docker compose ps
```

Перед обновлением базы сделайте дамп. `docker compose down` сохраняет том базы, а `docker compose down -v` удаляет его. На production не используйте `-v`.

## 16. Частые ошибки

### Caddy не получает сертификат

- DNS должен показывать IP ВМ;
- порты `80` и `443` должны быть открыты;
- не должно быть ошибочной `AAAA`-записи;
- проверьте `docker compose logs --tail=200 caddy`.

### Письма не приходят

- проверьте вход в `noreply@kogostore.ru` через веб-почту Timeweb;
- нужны `smtp.timeweb.ru`, порт `465`, `SMTP_SECURE=true`;
- `SMTP_USER` и адрес в `SMTP_FROM` должны быть `noreply@kogostore.ru`;
- проверьте «Спам».

### AI-ментор не подключён

- проверьте `YANDEX_AI_API_KEY` и `YANDEX_FOLDER_ID`;
- каталог: `b1g2ir348ctrhspcahs4`;
- у `java-zero-ai` должна быть роль `ai.languageModels.user`;
- область ключа: `yc.ai.languageModels.execute`;
- после изменения `.env`: `docker compose up -d --force-recreate app`.

### Не загружаются изображения

- бакет: `java-zero-media-kogo`;
- у `java-zero-storage` должна быть роль `storage.uploader`;
- проверьте пару S3-ключей;
- объектам разрешено публичное чтение, список объектов остаётся закрытым.

### Таблиц базы нет

```bash
docker compose logs --tail=200 db
docker compose exec -T db psql -U javazero -d javazero < db/schema.sql
```

Вторая команда повторно применяет идемпотентную схему без удаления данных.

## 17. Что больше не используется

После успешной проверки production:

- Render для приложения не нужен;
- Supabase для базы и авторизации не нужен;
- Gemini и DeepSeek для AI-ментора не нужны;
- сервер Timeweb не используется: в Timeweb остаются только домен/DNS и почта.

Старые Render/Supabase-ресурсы удаляйте только после полной проверки сайта и сохранения нужных резервных копий.
