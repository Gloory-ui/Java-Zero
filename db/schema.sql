-- Java-Zero: PostgreSQL 16 schema for the self-hosted application.
--
-- The application authenticates users itself and connects directly through `pg`.
-- There are deliberately no Supabase auth, storage, role or RLS dependencies here.
-- This file is safe to run more than once on the same database.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- Accounts
-- ---------------------------------------------------------------------------

create table if not exists public.users (
  id uuid primary key default gen_random_uuid(),
  email text not null check (char_length(email) between 3 and 320),
  password_hash text check (password_hash is null or char_length(password_hash) <= 255),
  email_verified boolean not null default false,
  otp_code text check (otp_code is null or otp_code ~ '^[0-9a-f]{64}$'),
  otp_purpose text check (otp_purpose is null or otp_purpose in ('signup', 'reset')),
  otp_expires_at timestamptz,
  otp_attempts integer not null default 0 check (otp_attempts between 0 and 10),
  provider text not null check (provider in ('email', 'yandex')),
  display_name text check (display_name is null or char_length(display_name) <= 80),
  avatar_url text check (
    avatar_url is null
    or (char_length(avatar_url) <= 500 and avatar_url ~ '^https://[^"''()\s<>]+$')
  ),
  user_name text check (user_name is null or char_length(user_name) <= 80),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (
    (otp_code is null and otp_purpose is null and otp_expires_at is null)
    or (otp_code is not null and otp_purpose is not null and otp_expires_at is not null)
  )
);

create unique index if not exists users_email_lower_key on public.users (lower(email));

create table if not exists public.profiles (
  id uuid primary key references public.users (id) on delete cascade,
  display_name text check (display_name is null or char_length(display_name) <= 80),
  avatar_url text check (
    avatar_url is null
    or (char_length(avatar_url) <= 500 and avatar_url ~ '^https://[^"''()\s<>]+$')
  ),
  persona text not null default 'chill' check (persona in ('chill', 'dushny', 'bigtech')),
  streak integer not null default 0 check (streak between 0 and 100000),
  stats jsonb not null default '{}'::jsonb check (
    jsonb_typeof(stats) = 'object'
    and pg_column_size(stats) <= 2048
  ),
  sound boolean not null default true,
  last_stage text check (last_stage is null or char_length(last_stage) <= 120),
  handle text check (handle is null or handle ~ '^[a-z0-9_]{3,20}$'),
  bio text not null default '' check (char_length(bio) <= 160),
  accent text check (accent is null or accent ~ '^[a-z0-9_-]{1,24}$'),
  frame text check (frame is null or frame ~ '^[a-z0-9_-]{1,24}$'),
  banner text check (banner is null or banner ~ '^[a-z0-9_-]{1,24}$'),
  banner_url text check (
    banner_url is null
    or (char_length(banner_url) <= 500 and banner_url ~ '^https://[^"''()\s<>]+$')
  ),
  title text check (title is null or char_length(title) <= 60),
  showcase text[] not null default '{}'::text[] check (cardinality(showcase) <= 4),
  is_public boolean not null default true,
  -- These five values are the browser's cached summary. Public totals are
  -- calculated from progress rows by user_xp() and get_public_profile().
  xp_total integer not null default 0 check (xp_total between 0 and 10000000),
  level integer not null default 1 check (level between 1 and 999),
  stages_passed integer not null default 0 check (stages_passed between 0 and 10000),
  streak_days integer not null default 0 check (streak_days between 0 and 10000),
  best_streak integer not null default 0 check (best_streak between 0 and 10000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists profiles_handle_key on public.profiles (handle);

-- ---------------------------------------------------------------------------
-- Learning progress and gamification
-- ---------------------------------------------------------------------------

create table if not exists public.stage_progress (
  user_id uuid not null references public.users (id) on delete cascade,
  quest_id text not null check (quest_id ~ '^[a-z0-9_-]{1,40}$'),
  stage_id text not null check (stage_id ~ '^[a-z0-9_-]{1,60}$'),
  code text check (code is null or char_length(code) <= 20000),
  attempts text[] not null default '{}'::text[] check (cardinality(attempts) <= 20),
  fails integer not null default 0 check (fails between 0 and 100000),
  started_at timestamptz,
  passed_at timestamptz,
  hint_used boolean not null default false,
  cheat_used boolean not null default false,
  solution_viewed boolean not null default false,
  xp integer not null default 0 check (xp between 0 and 110),
  updated_at timestamptz not null default now(),
  primary key (user_id, quest_id, stage_id)
);

create index if not exists stage_progress_passed_at_idx
  on public.stage_progress (passed_at) where passed_at is not null;
create index if not exists stage_progress_user_updated_idx
  on public.stage_progress (user_id, updated_at desc);

create table if not exists public.achievements (
  user_id uuid not null references public.users (id) on delete cascade,
  achievement_id text not null check (achievement_id ~ '^[a-z0-9_]{1,40}$'),
  unlocked_at timestamptz not null default now(),
  xp integer not null default 0 check (xp between 0 and 300),
  primary key (user_id, achievement_id)
);

create index if not exists achievements_unlocked_at_idx
  on public.achievements (unlocked_at);

create table if not exists public.daily_quests (
  user_id uuid not null references public.users (id) on delete cascade,
  day date not null,
  quest_id text not null check (quest_id ~ '^[a-z0-9_]{1,40}$'),
  xp integer not null check (xp between 0 and 60),
  completed_at timestamptz not null default now(),
  received_at timestamptz not null default now(),
  primary key (user_id, day, quest_id)
);

create index if not exists daily_quests_completed_at_idx
  on public.daily_quests (completed_at);

-- The application synchronizes this catalog from the current course at server
-- startup. Keeping the schema seed-free also ensures removed KT1-KT3/group
-- content is not reintroduced into a new database.
create table if not exists public.xp_catalog (
  kind text not null check (kind in ('stage', 'achievement', 'daily')),
  id text not null check (char_length(id) between 1 and 120),
  xp integer not null check (xp between 0 and 1000),
  synced_at timestamptz not null default now(),
  primary key (kind, id)
);

-- ---------------------------------------------------------------------------
-- Administration and editable course content
-- ---------------------------------------------------------------------------

create table if not exists public.admins (
  user_id uuid primary key references public.users (id) on delete cascade,
  created_at timestamptz not null default now()
);

create table if not exists public.leaderboard_bans (
  user_id uuid primary key references public.users (id) on delete cascade,
  reason text not null default '' check (char_length(reason) <= 200),
  banned_by uuid references public.users (id) on delete set null,
  created_at timestamptz not null default now()
);

create table if not exists public.content_overrides (
  quest_id text not null check (quest_id ~ '^[a-z0-9_-]{1,40}$'),
  stage_id text not null default '' check (stage_id = '' or stage_id ~ '^[a-z0-9_-]{1,60}$'),
  field text not null check (field ~ '^[a-z][a-z0-9_.]{0,40}$'),
  value text not null check (char_length(value) <= 50000),
  updated_by uuid references public.users (id) on delete set null,
  updated_at timestamptz not null default now(),
  primary key (quest_id, stage_id, field)
);

-- ---------------------------------------------------------------------------
-- Shared triggers and application identity
-- ---------------------------------------------------------------------------

create or replace function public.touch_updated_at()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists users_touch on public.users;
create trigger users_touch before update on public.users
  for each row execute function public.touch_updated_at();

drop trigger if exists profiles_touch on public.profiles;
create trigger profiles_touch before update on public.profiles
  for each row execute function public.touch_updated_at();

drop trigger if exists stage_progress_touch on public.stage_progress;
create trigger stage_progress_touch before update on public.stage_progress
  for each row execute function public.touch_updated_at();

create or replace function public.daily_quests_received_at()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
begin
  if tg_op = 'INSERT' then
    new.received_at := now();
  else
    new.received_at := old.received_at;
  end if;
  return new;
end;
$$;

drop trigger if exists daily_quests_received_at on public.daily_quests;
create trigger daily_quests_received_at
  before insert or update on public.daily_quests
  for each row execute function public.daily_quests_received_at();

-- withUser() sets this transaction-local value before calling SQL functions.
create or replace function public.current_app_user_id()
returns uuid
language sql
stable
set search_path = pg_catalog
as $$
  select nullif(current_setting('app.current_user_id', true), '')::uuid;
$$;

create or replace function public.is_admin()
returns boolean
language sql
stable
set search_path = pg_catalog, public
as $$
  select exists (
    select 1 from public.admins where user_id = public.current_app_user_id()
  );
$$;

-- ---------------------------------------------------------------------------
-- Handles and public profile functions
-- ---------------------------------------------------------------------------

create or replace function public.make_handle(p_base text)
returns text
language plpgsql
volatile
set search_path = pg_catalog, public
as $$
declare
  slug text := lower(coalesce(p_base, ''));
  candidate text;
  tries integer := 0;
begin
  slug := replace(slug, 'щ', 'shch');
  slug := replace(slug, 'ж', 'zh');
  slug := replace(slug, 'ч', 'ch');
  slug := replace(slug, 'ш', 'sh');
  slug := replace(slug, 'ю', 'yu');
  slug := replace(slug, 'я', 'ya');
  slug := replace(slug, 'ё', 'yo');
  slug := replace(slug, 'х', 'kh');
  slug := replace(slug, 'ц', 'ts');
  slug := translate(slug, 'абвгдезийклмнопрстуфыэъь', 'abvgdeziyklmnoprstufye');
  slug := regexp_replace(slug, '[^a-z0-9]+', '_', 'g');
  slug := trim(both '_' from left(trim(both '_' from slug), 15));
  if length(slug) < 3 then
    slug := 'student';
  end if;

  candidate := slug;
  while exists (select 1 from public.profiles where handle = candidate) loop
    tries := tries + 1;
    candidate := case
      when tries <= 20 then slug || '_' || (1000 + floor(random() * 9000))::integer
      else 'student_' || substr(md5(random()::text), 1, 8)
    end;
  end loop;
  return candidate;
end;
$$;

create or replace function public.handle_available(p_handle text)
returns boolean
language sql
stable
set search_path = pg_catalog, public
as $$
  select coalesce(p_handle ~ '^[a-z0-9_]{3,20}$', false)
    and not exists (
      select 1
      from public.profiles
      where handle = p_handle
        and id is distinct from public.current_app_user_id()
    );
$$;

-- Only catalogued facts contribute to public experience. Browser-supplied XP
-- is capped by the current server-side catalog.
create or replace function public.user_xp(
  p_user uuid,
  p_since timestamptz default '-infinity'
)
returns bigint
language sql
stable
set search_path = pg_catalog, public
as $$
  select
    coalesce((
      select sum(least(sp.xp, c.xp))
      from public.stage_progress sp
      join public.xp_catalog c
        on c.kind = 'stage' and c.id = sp.quest_id || '/' || sp.stage_id
      where sp.user_id = p_user
        and sp.passed_at is not null
        and sp.passed_at >= p_since
    ), 0)::bigint
    + coalesce((
      select sum(c.xp)
      from public.achievements a
      join public.xp_catalog c
        on c.kind = 'achievement' and c.id = a.achievement_id
      where a.user_id = p_user and a.unlocked_at >= p_since
    ), 0)::bigint
    + coalesce((
      select sum(least(d.xp, c.xp))
      from (
        select
          dq.quest_id,
          dq.xp,
          row_number() over (partition by dq.day order by dq.completed_at) as n
        from public.daily_quests dq
        where dq.user_id = p_user
          and dq.completed_at >= p_since
          and dq.day between (dq.received_at at time zone 'utc')::date - 2
                         and (dq.received_at at time zone 'utc')::date + 1
      ) d
      join public.xp_catalog c on c.kind = 'daily' and c.id = d.quest_id
      where d.n <= 4
    ), 0)::bigint;
$$;

create or replace function public.get_public_profile(p_handle text)
returns jsonb
language sql
stable
set search_path = pg_catalog, public
as $$
  select jsonb_build_object(
    'handle', p.handle,
    'display_name', p.display_name,
    'avatar_url', p.avatar_url,
    'bio', p.bio,
    'accent', p.accent,
    'frame', p.frame,
    'banner', p.banner,
    'banner_url', p.banner_url,
    'is_public', p.is_public,
    'title', case when p.is_public then p.title end,
    'showcase', case when p.is_public then p.showcase else '{}'::text[] end,
    'xp_total', public.user_xp(p.id),
    'stages_passed', case when p.is_public then (
      select count(*)
      from public.stage_progress sp
      where sp.user_id = p.id and sp.passed_at is not null
    ) end,
    'streak_days', case when p.is_public then p.streak_days end,
    'best_streak', case when p.is_public then p.best_streak end,
    'created_at', p.created_at,
    'achievements', case when p.is_public then coalesce((
      select jsonb_agg(
        jsonb_build_object('id', a.achievement_id, 'at', a.unlocked_at)
        order by a.unlocked_at desc
      )
      from public.achievements a
      where a.user_id = p.id
    ), '[]'::jsonb) else '[]'::jsonb end
  )
  from public.profiles p
  where p.handle = p_handle;
$$;

create or replace function public.leaderboard(p_period text default 'all')
returns table (
  handle text,
  display_name text,
  avatar_url text,
  accent text,
  frame text,
  title text,
  is_public boolean,
  xp_total bigint,
  xp bigint
)
language sql
stable
set search_path = pg_catalog, public
as $$
  select ranked.handle,
         ranked.display_name,
         ranked.avatar_url,
         ranked.accent,
         ranked.frame,
         ranked.title,
         ranked.is_public,
         ranked.xp_total,
         ranked.xp
  from (
    select
      p.handle,
      p.display_name,
      p.avatar_url,
      p.accent,
      p.frame,
      case when p.is_public then p.title end as title,
      p.is_public,
      public.user_xp(p.id) as xp_total,
      public.user_xp(
        p.id,
        case
          when p_period = 'week' then now() - interval '7 days'
          else '-infinity'::timestamptz
        end
      ) as xp
    from public.profiles p
    where p.handle is not null
      and not exists (
        select 1 from public.leaderboard_bans b where b.user_id = p.id
      )
  ) ranked
  where ranked.xp > 0
  order by ranked.xp desc, ranked.handle
  limit 50;
$$;

create or replace function public.achievement_rarity()
returns table (achievement_id text, holders bigint, total bigint)
language sql
stable
set search_path = pg_catalog, public
as $$
  select
    a.achievement_id,
    count(*)::bigint as holders,
    (select count(*) from public.profiles)::bigint as total
  from public.achievements a
  group by a.achievement_id;
$$;

-- ---------------------------------------------------------------------------
-- Admin leaderboard and moderation
-- ---------------------------------------------------------------------------

create or replace function public.admin_leaderboard(
  p_search text default null,
  p_limit integer default 100
)
returns table (
  user_id uuid,
  handle text,
  display_name text,
  avatar_url text,
  created_at timestamptz,
  xp bigint,
  raw_xp bigint,
  stages_passed bigint,
  unknown_rows bigint,
  burst bigint,
  last_active timestamptz,
  banned boolean,
  ban_reason text
)
language plpgsql
stable
set search_path = pg_catalog, public
as $$
begin
  if not public.is_admin() then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  return query
  select
    p.id,
    p.handle,
    p.display_name,
    p.avatar_url,
    p.created_at,
    public.user_xp(p.id),
    coalesce((
      select sum(sp.xp) from public.stage_progress sp
      where sp.user_id = p.id and sp.passed_at is not null
    ), 0)::bigint
      + coalesce((select sum(a.xp) from public.achievements a where a.user_id = p.id), 0)::bigint
      + coalesce((select sum(dq.xp) from public.daily_quests dq where dq.user_id = p.id), 0)::bigint,
    (select count(*) from public.stage_progress sp where sp.user_id = p.id and sp.passed_at is not null),
    (select count(*) from public.stage_progress sp
       where sp.user_id = p.id
         and not exists (
           select 1 from public.xp_catalog c
           where c.kind = 'stage' and c.id = sp.quest_id || '/' || sp.stage_id
         ))
      + (select count(*) from public.achievements a
         where a.user_id = p.id
           and not exists (
             select 1 from public.xp_catalog c
             where c.kind = 'achievement' and c.id = a.achievement_id
           )),
    coalesce((
      select max(hourly.cnt)
      from (
        select count(*) as cnt
        from public.stage_progress sp
        where sp.user_id = p.id and sp.passed_at is not null
        group by date_trunc('hour', sp.passed_at)
      ) hourly
    ), 0),
    greatest(
      (select max(sp.updated_at) from public.stage_progress sp where sp.user_id = p.id),
      (select max(dq.completed_at) from public.daily_quests dq where dq.user_id = p.id)
    ),
    b.user_id is not null,
    coalesce(b.reason, '')
  from public.profiles p
  left join public.leaderboard_bans b on b.user_id = p.id
  where p_search is null
     or p_search = ''
     or p.handle ilike '%' || p_search || '%'
     or p.display_name ilike '%' || p_search || '%'
  order by 6 desc, p.handle
  limit greatest(1, least(coalesce(p_limit, 100), 500));
end;
$$;

create or replace function public.admin_set_leaderboard_ban(
  p_user uuid,
  p_banned boolean,
  p_reason text default ''
)
returns void
language plpgsql
set search_path = pg_catalog, public
as $$
begin
  if not public.is_admin() then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  if p_banned then
    insert into public.leaderboard_bans (user_id, reason, banned_by)
    values (
      p_user,
      left(coalesce(p_reason, ''), 200),
      public.current_app_user_id()
    )
    on conflict (user_id) do update
      set reason = excluded.reason,
          banned_by = excluded.banned_by,
          created_at = now();
  else
    delete from public.leaderboard_bans where user_id = p_user;
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- Admin statistics
-- ---------------------------------------------------------------------------

create or replace function public.admin_stats_events()
returns table (user_id uuid, at timestamptz)
language sql
stable
set search_path = pg_catalog, public
as $$
  select events.user_id, events.at
  from (
    select sp.user_id, sp.started_at as at from public.stage_progress sp
    union all
    select sp.user_id, sp.passed_at from public.stage_progress sp
    union all
    select sp.user_id, sp.updated_at from public.stage_progress sp
    union all
    select a.user_id, a.unlocked_at from public.achievements a
    union all
    select dq.user_id, dq.completed_at from public.daily_quests dq
  ) events
  where events.at is not null and events.at <= now() + interval '1 hour';
$$;

create or replace function public.admin_stats_stages()
returns setof public.stage_progress
language sql
stable
set search_path = pg_catalog, public
as $$
  select sp.*
  from public.stage_progress sp
  where exists (
    select 1
    from public.xp_catalog c
    where c.kind = 'stage' and c.id = sp.quest_id || '/' || sp.stage_id
  );
$$;

create or replace function public.admin_stats_tz(p_tz text)
returns text
language sql
stable
set search_path = pg_catalog, public
as $$
  select coalesce((
    select n.name
    from pg_catalog.pg_timezone_names n
    where n.name = p_tz
    limit 1
  ), 'UTC');
$$;

create or replace function public.admin_overview(p_days integer default 30)
returns jsonb
language plpgsql
stable
set search_path = pg_catalog, public
as $$
declare
  v_days integer := greatest(1, least(coalesce(p_days, 30), 366));
  v_now timestamptz := now();
  v_from timestamptz := now() - make_interval(days => v_days);
  v_prev timestamptz := now() - make_interval(days => 2 * v_days);
begin
  if not public.is_admin() then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  return (
    with events as (select * from public.admin_stats_events()),
         stages as (select * from public.admin_stats_stages())
    select jsonb_build_object(
      'days', v_days,
      'students', (select count(*) from public.profiles),
      'signups', (select count(*) from public.profiles p where p.created_at >= v_from),
      'signups_prev', (select count(*) from public.profiles p where p.created_at >= v_prev and p.created_at < v_from),
      'active', (select count(distinct events.user_id) from events where events.at >= v_from),
      'active_prev', (select count(distinct events.user_id) from events where events.at >= v_prev and events.at < v_from),
      'active_day', (select count(distinct events.user_id) from events where events.at >= v_now - interval '1 day'),
      'learners', (select count(distinct stages.user_id) from stages where stages.passed_at is not null),
      'stages_passed', (select count(*) from stages where stages.passed_at is not null),
      'stages_passed_period', (select count(*) from stages where stages.passed_at >= v_from),
      'stages_passed_prev', (select count(*) from stages where stages.passed_at >= v_prev and stages.passed_at < v_from),
      'generated_at', v_now
    )
  );
end;
$$;

create or replace function public.admin_activity(
  p_days integer default 30,
  p_bucket text default 'day',
  p_tz text default 'UTC'
)
returns table (bucket date, signups bigint, active bigint, passed bigint)
language plpgsql
stable
set search_path = pg_catalog, public
as $$
#variable_conflict use_column
declare
  v_days integer := greatest(1, least(coalesce(p_days, 30), 366));
  v_week boolean := p_bucket = 'week';
  v_tz text := public.admin_stats_tz(p_tz);
  v_today date := (now() at time zone public.admin_stats_tz(p_tz))::date;
  v_first date;
  v_from timestamptz;
begin
  if not public.is_admin() then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  v_first := v_today - (v_days - 1);
  if v_week then
    v_first := date_trunc('week', v_first)::date;
  end if;
  v_from := v_first::timestamp at time zone v_tz;

  return query
  with
    events as (
      select e.user_id, (e.at at time zone v_tz)::date as d
      from public.admin_stats_events() e
      where e.at >= v_from
    ),
    activity as (
      select case when v_week then date_trunc('week', events.d::timestamp)::date else events.d end as bk,
             count(distinct events.user_id) as n
      from events
      group by 1
    ),
    registrations as (
      select (p.created_at at time zone v_tz)::date as d
      from public.profiles p
      where p.created_at >= v_from
    ),
    registration_counts as (
      select case when v_week then date_trunc('week', registrations.d::timestamp)::date else registrations.d end as bk,
             count(*) as n
      from registrations
      group by 1
    ),
    completed as (
      select (st.passed_at at time zone v_tz)::date as d
      from public.admin_stats_stages() st
      where st.passed_at >= v_from and st.passed_at <= now() + interval '1 hour'
    ),
    completed_counts as (
      select case when v_week then date_trunc('week', completed.d::timestamp)::date else completed.d end as bk,
             count(*) as n
      from completed
      group by 1
    ),
    buckets as (
      select series::date as bk
      from generate_series(
        v_first::timestamp,
        v_today::timestamp,
        case when v_week then interval '1 week' else interval '1 day' end
      ) series
    )
  select
    buckets.bk,
    coalesce(registration_counts.n, 0)::bigint,
    coalesce(activity.n, 0)::bigint,
    coalesce(completed_counts.n, 0)::bigint
  from buckets
  left join registration_counts on registration_counts.bk = buckets.bk
  left join activity on activity.bk = buckets.bk
  left join completed_counts on completed_counts.bk = buckets.bk
  order by buckets.bk;
end;
$$;

create or replace function public.admin_funnel(p_idle_days integer default 14)
returns table (
  quest_id text,
  stage_id text,
  reached bigint,
  passed bigint,
  here_now bigint,
  stuck bigint,
  left_after bigint
)
language plpgsql
stable
set search_path = pg_catalog, public
as $$
#variable_conflict use_column
declare
  v_idle timestamptz := now() - make_interval(
    days => greatest(1, least(coalesce(p_idle_days, 14), 365))
  );
begin
  if not public.is_admin() then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  return query
  with
    stages as (select * from public.admin_stats_stages()),
    last_stage as (
      select distinct on (stages.user_id)
        stages.user_id,
        stages.quest_id as q,
        stages.stage_id as s
      from stages
      order by stages.user_id,
               greatest(stages.updated_at, coalesce(stages.passed_at, stages.updated_at)) desc
    ),
    last_seen as (
      select e.user_id, max(e.at) as at
      from public.admin_stats_events() e
      group by e.user_id
    )
  select
    stages.quest_id,
    stages.stage_id,
    count(*)::bigint,
    count(*) filter (where stages.passed_at is not null)::bigint,
    count(*) filter (where ls.user_id is not null and seen.at >= v_idle)::bigint,
    count(*) filter (
      where ls.user_id is not null and seen.at < v_idle and stages.passed_at is null
    )::bigint,
    count(*) filter (
      where ls.user_id is not null and seen.at < v_idle and stages.passed_at is not null
    )::bigint
  from stages
  left join last_stage ls
    on ls.user_id = stages.user_id and ls.q = stages.quest_id and ls.s = stages.stage_id
  left join last_seen seen on seen.user_id = stages.user_id
  group by stages.quest_id, stages.stage_id;
end;
$$;

create or replace function public.admin_hard_stages(
  p_limit integer default 10,
  p_min_students integer default 3
)
returns table (
  quest_id text,
  stage_id text,
  students bigint,
  passed bigint,
  fails_total bigint,
  fails_avg numeric,
  attempts_avg numeric,
  hint_used bigint,
  solution_viewed bigint
)
language plpgsql
stable
set search_path = pg_catalog, public
as $$
#variable_conflict use_column
begin
  if not public.is_admin() then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  return query
  select
    st.quest_id,
    st.stage_id,
    count(*)::bigint,
    count(*) filter (where st.passed_at is not null)::bigint,
    sum(least(st.fails, 100))::bigint,
    round(avg(least(st.fails, 100)), 1),
    round(avg(cardinality(st.attempts)), 1),
    count(*) filter (where st.hint_used)::bigint,
    count(*) filter (where st.solution_viewed)::bigint
  from public.admin_stats_stages() st
  group by st.quest_id, st.stage_id
  having count(*) >= greatest(1, coalesce(p_min_students, 3))
  order by
    avg(least(st.fails, 100)) desc,
    count(*) filter (where st.passed_at is not null)::numeric / count(*) asc,
    st.quest_id,
    st.stage_id
  limit greatest(1, least(coalesce(p_limit, 10), 50));
end;
$$;
