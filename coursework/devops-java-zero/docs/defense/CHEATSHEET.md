# Шпаргалка защиты

## Запуск

```powershell
cd C:\Kogo\Java-Zero\coursework\devops-java-zero
docker compose up -d --build
docker compose ps
```

## Автопроверка

```powershell
.\scripts\verify.ps1
.\scripts\verify-persistence.ps1
```

## Логи

```powershell
docker compose logs --tail 50
docker compose logs learning-service
```

## Пять фраз, которые надо помнить

1. Образ — шаблон, контейнер — его запущенный экземпляр.
2. `-p 18080:80` означает порт хоста : порт контейнера.
3. В Compose база доступна по имени `db`, а не `localhost`.
4. Named volume сохраняет PostgreSQL-данные после пересоздания контейнера.
5. C4: Context — люди и система; Container — запускаемые части; Component —
   внутренности одного сервиса.

## Безопасная остановка

```powershell
docker compose down
```

Не добавлять `-v`, если нужно сохранить данные для показа.
