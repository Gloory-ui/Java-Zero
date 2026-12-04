# Админка

Адрес — `/admin`. Вкладки: «Обзор» (статистика), «Лидерборд» (модерация), «Квесты» (правки текстов). Страница
закрыта от поиска; маршруты `/api/admin/*` проверяют JWT и наличие пользователя в `public.admins`.

## 1. Схема PostgreSQL

Все таблицы, индексы и функции создаёт единый файл `db/schema.sql`. При первом запуске пустого контейнера
PostgreSQL Docker Compose применяет его автоматически. Для уже созданной базы схема применяется вручную:

```bash
docker compose exec -T db psql -U javazero -d javazero < db/schema.sql
```

Файл идемпотентен: повторный запуск не удаляет пользователей и прогресс. Для подключения приложения требуется
`DATABASE_URL`; отдельный service-role ключ больше не используется.

## 2. Назначить администратора

Сначала зарегистрируйся на сайте, затем открой `psql`:

```bash
docker compose exec db psql -U javazero -d javazero
```

Подставь свой ник, как в адресе `/u/ник`:

```sql
insert into public.admins (user_id)
select id from public.profiles where handle = 'ваш_ник'
on conflict do nothing;

select p.handle
from public.admins a
join public.profiles p on p.id = a.user_id;
```

Снять права:

```sql
delete from public.admins
where user_id = (select id from public.profiles where handle = 'ник');
```

После изменения прав выйди и войди снова, затем открой `/admin`.

## 3. Честная таблица лидеров

Клиент синхронизирует пройденные этапы и достижения, но итоговый опыт лидерборда и публичного профиля
считается только по серверному каталогу `xp_catalog`. Настоящий этап даёт не больше заданного в каталоге XP,
а неизвестные идентификаторы не увеличивают рейтинг.

Каталог обновляется из `content/quests` при старте production-сервера через `instrumentation.ts`. Для этого
оставь `XP_CATALOG_SYNC=1`. Проверка на ВМ:

```bash
docker compose logs app | grep xp_catalog
```

Диагностика неизвестных этапов и достижений:

```sql
select sp.quest_id || '/' || sp.stage_id as stage, count(*)
from public.stage_progress sp
where sp.passed_at is not null
  and not exists (
    select 1 from public.xp_catalog c
    where c.kind = 'stage' and c.id = sp.quest_id || '/' || sp.stage_id
  )
group by 1
order by 2 desc;

select a.achievement_id, count(*)
from public.achievements a
where not exists (
  select 1 from public.xp_catalog c
  where c.kind = 'achievement' and c.id = a.achievement_id
)
group by 1
order by 2 desc;
```

## 4. Вкладки

- **Обзор** — ученики, активные пользователи, сданные этапы, активность по дням или неделям, воронка курса и
  трудные этапы. Активным считается пользователь, который открывал или сдавал этап, сохранял код, получал
  достижение или закрывал ежедневный квест.
- **Лидерборд** — опыт по каталогу и сохранённый клиентом опыт, неизвестные строки и слишком быстрые сдачи.
  Администратор может снять пользователя с рейтинга с причиной и вернуть обратно; прогресс не удаляется.
- **Квесты** — правки названий, теории, ошибок, подсказок и вопросов поверх файлов курса. «Вернуть из файла»
  удаляет правку. Код, тесты, варианты ответов и новые этапы меняются в репозитории и проверяются командой
  `npm run content:check`.

## 5. Быстрая проверка

1. Обычный пользователь получает `403` от `/api/admin/*`.
2. Пользователь из `public.admins` открывает все три вкладки.
3. Правка этапа видна после повторного открытия страницы.
4. Снятый с рейтинга пользователь исчезает из публичного лидерборда, но его прогресс остаётся.
5. После перезапуска приложения в логах есть успешная синхронизация `xp_catalog`.
